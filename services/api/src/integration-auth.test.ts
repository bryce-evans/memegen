import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Hono } from "hono";
import type { ApiAccessIssued } from "@memegen/shared";
import { HeaderAuthProvider, installAuth, installErrorHandler, registerAuthRoutes, type Env, type Sql } from "@memegen/server-kit";
import { freshTestDb } from "@memegen/server-kit/testing";
import { integrationAuth, register } from "./integration-auth.ts";

let sql: Sql;
let app: Hono<Env>;
let alice: string;
let bob: string;
const origin = "http://localhost:5173";
const legacyToken = `mg_${randomBytes(32).toString("base64url")}`;
const legacyCreatedAt = new Date("2025-01-02T03:04:05.000Z");

before(async () => {
  sql = await freshTestDb();
  [alice, bob] = (await sql<{ id: string }[]>`insert into users (username) values ('token-alice'), ('token-bob') returning id`).map((row) => row.id) as [string, string];
  await sql`drop table api_access`;
  await sql.unsafe(await readFile(new URL("../../../db/migrations/024_api_access.sql", import.meta.url), "utf8"));
  await sql`insert into api_access (user_id, token_hash, created_at)
    values (${alice}, ${createHash("sha256").update(legacyToken).digest("hex")}, ${legacyCreatedAt})`;
  await sql.unsafe(await readFile(new URL("../../../db/migrations/025_named_api_tokens.sql", import.meta.url), "utf8"));
  await sql`drop table api_analytics_events`;
  await sql`drop function record_api_token_creation()`;
  await sql`alter table analytics_metadata drop column api_tracking_started_at`;
  await sql.begin(async (tx) => {
    await tx.unsafe(await readFile(new URL("../../../db/migrations/026_api_analytics.sql", import.meta.url), "utf8"));
  });
  app = new Hono<Env>();
  installErrorHandler(app);
  const auth = new HeaderAuthProvider(sql);
  installAuth(app, integrationAuth(sql, auth));
  registerAuthRoutes(app, auth);
  const previous = process.env.PUBLIC_ORIGIN;
  process.env.PUBLIC_ORIGIN = origin;
  try { register(app, sql); }
  finally { if (previous === undefined) delete process.env.PUBLIC_ORIGIN; else process.env.PUBLIC_ORIGIN = previous; }
  // Exercise middleware identity at all three allowed method/path pairs independently of rendering.
  app.get('/api/search', (c) => c.json(c.get('user')));
  app.get('/api/format', (c) => c.json(c.get('user')));
  app.post('/api/post', (c) => c.json(c.get('user')));
  app.all('/api/templates', (c) => c.json(c.get('user')));
});
after(async () => { await sql.end(); });

async function issue(userId = alice, name = "Test token"): Promise<ApiAccessIssued> {
  const response = await app.request('/api/me/api-access', { method: 'POST', headers: { origin, 'x-user-id': userId, 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return await response.json() as ApiAccessIssued;
}

test('management requires browser authentication and exact Origin even in dev', async () => {
  for (const [path, method] of [['/api/me/api-access', 'GET'], ['/api/me/api-access', 'POST'], [`/api/me/api-access/${randomUUID()}`, 'DELETE']]) {
    const response = await app.request(path!, { method, headers: { origin } });
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  for (const [path, method] of [['/api/me/api-access', 'POST'], [`/api/me/api-access/${randomUUID()}`, 'DELETE']]) {
    for (const badOrigin of [undefined, 'null', `${origin}/`, `${origin}.evil.test`]) {
      const headers: Record<string, string> = { 'x-user-id': alice };
      if (badOrigin !== undefined) headers.origin = badOrigin;
      const response = await app.request(path!, { method, headers });
      assert.equal(response.status, 403);
      assert.equal(response.headers.get('cache-control'), 'no-store');
    }
  }
});

test('migration preserves existing credentials and timestamps', async () => {
  const response = await app.request('/api/me/api-access', { headers: { 'x-user-id': alice } });
  const { items } = await response.json() as { items: ApiAccessIssued[] };
  assert.equal(items.length, 1);
  assert.deepEqual(items[0], { id: items[0]!.id, name: 'Existing token', createdAt: legacyCreatedAt.toISOString() });
  assert.match(items[0]!.id, /^[0-9a-f-]{36}$/);
  assert.equal((await app.request('/api/search', { headers: { authorization: `Bearer ${legacyToken}` } })).status, 200);
  const events = await sql<{ kind: string; happened_at: Date }[]>`select kind, happened_at from api_analytics_events`;
  assert.deepEqual([...events], [{ kind: "token_created", happened_at: legacyCreatedAt }]);
});

test('named tokens remain concurrently valid and deletion is owner-only and selective', async () => {
  const first = await issue(alice, 'First');
  const second = await issue(alice, 'Second');
  const other = await issue(bob, 'Other');
  assert.notEqual(first.token, second.token);
  const [stored] = await sql<{ token_hash: string }[]>`select token_hash from api_access where id = ${first.id}`;
  assert.equal(stored!.token_hash, createHash('sha256').update(first.token).digest('hex'));
  const status = await app.request('/api/me/api-access', { headers: { 'x-user-id': alice } });
  const { items } = await status.json() as { items: ApiAccessIssued[] };
  assert.equal(status.headers.get('cache-control'), 'no-store');
  assert.deepEqual(items.filter((item) => item.id === first.id), [{ id: first.id, name: 'First', createdAt: first.createdAt }]);
  assert.ok(items.every((item) => Object.keys(item).sort().join(',') === 'createdAt,id,name'));
  assert.ok(!items.some((item) => item.id === other.id));
  for (const token of [legacyToken, first.token, second.token, other.token]) {
    assert.equal((await app.request('/api/search', { headers: { authorization: `Bearer ${token}` } })).status, 200);
  }
  const resolved = await app.request('/api/search', { headers: { authorization: `Bearer ${second.token}`, 'x-user-id': bob } });
  assert.equal((await resolved.json() as { id: string }).id, alice);
  const remove = (id: string, userId: string) => app.request(`/api/me/api-access/${id}`, { method: 'DELETE', headers: { origin, 'x-user-id': userId } });
  assert.equal((await remove(first.id, bob)).status, 404);
  assert.equal((await remove(randomUUID(), alice)).status, 404);
  assert.equal((await app.request('/api/search', { headers: { authorization: `Bearer ${first.token}` } })).status, 200);
  const removed = await remove(first.id, alice);
  assert.equal(removed.status, 204);
  assert.equal(await removed.text(), '');
  assert.equal(removed.headers.get('cache-control'), 'no-store');
  assert.equal((await remove(first.id, alice)).status, 404);
  assert.equal((await app.request('/api/search', { headers: { authorization: `Bearer ${first.token}` } })).status, 401);
  for (const token of [legacyToken, second.token, other.token]) {
    assert.equal((await app.request('/api/search', { headers: { authorization: `Bearer ${token}` } })).status, 200);
  }
  assert.equal((await remove(other.id, bob)).status, 204);
  assert.deepEqual(await (await app.request('/api/me/api-access', { headers: { 'x-user-id': bob } })).json(), { items: [] });
  assert.equal((await app.request('/api/me/api-access', { method: 'DELETE', headers: { origin, 'x-user-id': alice } })).status, 404);
});

test('creation validates strict names and deletion validates UUID parameters', async () => {
  const headers = { origin, 'x-user-id': alice, 'content-type': 'application/json' };
  for (const body of ['{', JSON.stringify({}), JSON.stringify({ name: '' }), JSON.stringify({ name: '  ' }), JSON.stringify({ name: 'a'.repeat(101) }), JSON.stringify({ name: 123 }), JSON.stringify({ name: 'Name', extra: true })]) {
    const response = await app.request('/api/me/api-access', { method: 'POST', headers, body });
    assert.equal(response.status, 400);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  assert.equal((await issue(alice, '  Trimmed  ')).name, 'Trimmed');
  assert.equal((await issue(alice, 'a'.repeat(100))).name, 'a'.repeat(100));
  assert.equal((await app.request('/api/me/api-access/not-a-uuid', { method: 'DELETE', headers })).status, 400);
});

test('bearer authorization never falls back to browser identity or reaches old routes', async () => {
  const { id, token } = await issue();
  const headers = { authorization: `Bearer ${token}`, 'x-user-id': alice, origin };
  for (const [path, method] of [['/api/search', 'GET'], ['/api/format', 'GET'], ['/api/post', 'POST']]) {
    assert.equal((await app.request(path!, { method, headers })).status, 200);
    for (const authorization of [undefined, 'Bearer invalid']) {
      const browser: Record<string, string> = { 'x-user-id': alice, origin };
      if (authorization) browser.authorization = authorization;
      assert.equal((await app.request(path!, { method, headers: browser })).status, 401);
    }
  }
  for (const [path, method] of [['/api/search', 'HEAD'], ['/api/search', 'POST'], ['/api/post', 'GET'], ['/api/search/', 'GET'], ['/api/format/extra', 'GET'], ['/api/templates', 'GET'], ['/api/templates', 'POST'], ['/api/me/api-access', 'GET'], ['/api/me/api-access', 'POST'], [`/api/me/api-access/${id}`, 'DELETE'], ['/api/session', 'DELETE'], ['/assets', 'POST'], ['/api/auth/session', 'GET']]) {
    assert.equal((await app.request(path!, { method, headers })).status, 401, `${method} ${path}`);
  }
  assert.equal((await app.request('/api/session', { method: 'DELETE', headers: { 'x-user-id': alice } })).status, 204);
  assert.equal((await app.request('/api/search', { headers: { authorization: `Bearer ${token}` } })).status, 200);
  await sql`update users set is_admin = true where id = ${alice}`;
  assert.equal((await (await app.request('/api/search', { headers })).json() as { isAdmin: boolean }).isAdmin, true);
  const deleted = await issue(bob);
  const deletedSibling = await issue(bob);
  await sql`delete from users where id = ${bob}`;
  for (const credential of [deleted, deletedSibling]) {
    assert.equal((await app.request('/api/search', { headers: { authorization: `Bearer ${credential.token}` } })).status, 401);
  }
  assert.equal((await sql`select id from api_access where user_id = ${bob}`).length, 0);
  assert.equal((await app.request('/api/search', { headers: { authorization: `Bearer ${token}` } })).status, 200);
});
