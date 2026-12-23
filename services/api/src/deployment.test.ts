import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import type { DeploymentStats, DeploymentStatus } from "@memegen/shared";
import { HeaderAuthProvider, type Sql } from "@memegen/server-kit";
import { freshTestDb } from "@memegen/server-kit/testing";
import { createApiApp, type ApiApp } from "./app.ts";
import { createFeedbackConnector } from "./feedback.ts";
import { templateSearch } from "./search.ts";

let sql: Sql;
let api: ApiApp;
let adminId: string;
before(async () => {
  sql = await freshTestDb();
  api = createApiApp(sql, new HeaderAuthProvider(sql));
});
after(async () => { await sql.end(); });
beforeEach(async () => {
  await sql`truncate users, assets, daily_user_logins, api_analytics_events cascade`;
  const [admin] = await sql<{ id: string }[]>`insert into users (username, is_admin, created_at)
    values ('deployment_admin', true, '2000-01-01T00:00:00Z') returning id`;
  adminId = admin!.id;
});
async function get<T>(path: string, app = api): Promise<T> {
  const response = await app.request(path, { headers: { "x-user-id": adminId } });
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(response.headers.get("cache-control"), "no-store");
  return await response.json() as T;
}
function day(date: string, offset: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
}
async function content(ownerId: string, createdAt: string) {
  const [asset] = await sql<{ id: string }[]>`insert into assets
    (kind, mime, name, filename, size_bytes, sha256, provider, storage_key, owner_id, width, height)
    values ('image', 'image/png', 'Deployment', 'deployment.png', 123, 'deployment-hash', 'local', ${randomUUID()}, ${ownerId}, 2, 2) returning id`;
  const [template] = await sql<{ id: string }[]>`insert into templates (name, asset_id, owner_id, created_at, is_public)
    values ('Unlisted template', ${asset!.id}, ${ownerId}, ${createdAt}, false) returning id`;
  const [meme] = await sql<{ id: string }[]>`insert into memes
    (title, template_id, source_asset_id, output_asset_id, owner_id, created_at, posted_at, visibility)
    values ('Unlisted post', ${template!.id}, ${asset!.id}, ${asset!.id}, ${ownerId}, '2000-01-01T00:00:00Z', ${createdAt}, 'unlisted') returning id`;
  return { asset: asset!.id, template: template!.id, meme: meme!.id };
}

test("deployment endpoints require the current admin role, not caller-supplied roles", async () => {
  const [ordinary] = await sql<{ id: string }[]>`insert into users (username) values ('ordinary') returning id`;
  for (const path of ["/api/admin/status", "/api/admin/analytics/summary"]) {
    assert.equal((await api.request(path)).status, 401);
    assert.equal((await api.request(path, { headers: { "x-user-id": ordinary!.id, "x-is-admin": "true" } })).status, 403);
    await get(path);
  }
  await sql`update users set is_admin = false where id = ${adminId}`;
  for (const path of ["/api/admin/status", "/api/admin/analytics/summary"]) {
    const response = await api.request(path, { headers: { "x-user-id": adminId } });
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
});

test("status distinguishes required delivery from optional search and BYOK-only AI without leaking configuration", async () => {
  const destination = "https://private.example.test/feedback-destination";
  const token = "private-webhook-token";
  const searchUrl = "https://private-search.example.test/internal";
  const providerName = "private-auth-provider-name";
  const originalStorage = process.env.STORAGE_PROVIDER;
  const originalSearch = process.env.SEARCH_ENABLED;
  try {
    for (const configured of [false, true]) {
      // Deliberately oppose the environment flag: status must reflect the injected connector.
      process.env.SEARCH_ENABLED = String(!configured);
      process.env.STORAGE_PROVIDER = configured ? "s3" : "local";
      const baseAuth = new HeaderAuthProvider(sql);
      const app = createApiApp(sql, {
        name: providerName, mode: baseAuth.mode, resolve: (c) => baseAuth.resolve(c),
      }, undefined, configured ? templateSearch(searchUrl) : null, createFeedbackConnector(configured
        ? { provider: "webhook", url: destination, token }
        : { provider: "disabled" }));
      const status = await get<DeploymentStatus>("/api/admin/status", app);
      assert.deepEqual(status, {
        mode: "dev", authentication: "dev", storage: configured ? "s3" : "local",
        connections: [
          { id: "feedback", configured, required: true },
          { id: "flags", configured, required: true },
          { id: "search", configured, required: false },
          { id: "aiAgent", configured: false, required: false },
          { id: "aiImage", configured: false, required: false },
        ],
      });
      for (const secret of [destination, token, searchUrl, providerName]) {
        assert.equal(JSON.stringify(status).includes(secret), false);
      }
    }
    process.env.STORAGE_PROVIDER = "https://private-storage.example.test/secret";
    const app = createApiApp(sql, new HeaderAuthProvider(sql));
    const status = await get<DeploymentStatus>("/api/admin/status", app);
    assert.equal(status.storage, "unknown");
    assert.equal(JSON.stringify(status).includes(process.env.STORAGE_PROVIDER), false);
  } finally {
    if (originalStorage === undefined) delete process.env.STORAGE_PROVIDER; else process.env.STORAGE_PROVIDER = originalStorage;
    if (originalSearch === undefined) delete process.env.SEARCH_ENABLED; else process.env.SEARCH_ENABLED = originalSearch;
  }
});

test("stats use inclusive UTC windows, publication time, exact cutoff and distinct identities across days", async () => {
  const initial = await get<DeploymentStats>("/api/admin/analytics/summary");
  const today = initial.asOf.slice(0, 10);
  const timestamps = [
    `${day(today, -1)}T23:00:00-01:00`, // Exactly today's UTC boundary.
    `${today}T00:00:00+00:01`, // Yesterday in UTC, despite today's written date.
    `${day(today, -6)}T00:00:00Z`,
    `${day(today, -7)}T23:59:59.999Z`,
    `${day(today, -29)}T00:00:00Z`,
    `${day(today, -30)}T23:59:59.999Z`,
    `${day(today, -89)}T00:00:00Z`, // Exactly the 90-day window's UTC boundary.
    `${day(today, -90)}T23:59:59.999Z`, // Immediately before the 90-day window.
    `${today}T23:59:59.999Z`, // Future even though it has today's UTC date.
    `${day(today, 1)}T00:00:00Z`,
  ];
  for (const [index, timestamp] of timestamps.entries()) {
    const [user] = await sql<{ id: string }[]>`insert into users (username, created_at)
      values (${`creator_${index}`}, ${timestamp}) returning id`;
    await content(user!.id, timestamp);
    for (const kind of ["token_created", "search", "post"]) {
      await sql`insert into api_analytics_events (kind, happened_at) values (${kind}, ${timestamp})`;
    }
  }
  for (const offsets of [[0, -1, -6, -7, -29, -30], [-6, -29], [-29, -30], [-30], [-89, -90], [-90], [1]]) {
    const userId = randomUUID();
    for (const offset of offsets) {
      await sql`insert into daily_user_logins (date, user_id) values (${day(today, offset)}::date, ${userId})`;
    }
  }
  const beforeRequest = Date.now();
  const report = await get<DeploymentStats>("/api/admin/analytics/summary");
  const afterRequest = Date.now();
  assert.equal(report.timezone, "UTC");
  assert.ok(Date.parse(report.asOf) >= beforeRequest && Date.parse(report.asOf) <= afterRequest);
  assert.equal(report.loginTrackingStartedAt, initial.loginTrackingStartedAt);
  assert.equal(report.apiTrackingStartedAt, initial.apiTrackingStartedAt);
  assert.deepEqual(report.periods, [
    { id: "day", from: today, to: today, users: 1, uniqueLogins: 1, posts: 1, templates: 1, apiTokensCreated: 1, apiSearches: 1, apiPosts: 1 },
    { id: "week", from: day(today, -6), to: today, users: 3, uniqueLogins: 2, posts: 3, templates: 3, apiTokensCreated: 3, apiSearches: 3, apiPosts: 3 },
    { id: "month", from: day(today, -29), to: today, users: 5, uniqueLogins: 3, posts: 5, templates: 5, apiTokensCreated: 5, apiSearches: 5, apiPosts: 5 },
    { id: "quarter", from: day(today, -89), to: today, users: 7, uniqueLogins: 5, posts: 7, templates: 7, apiTokensCreated: 7, apiSearches: 7, apiPosts: 7 },
    { id: "allTime", from: null, to: today, users: 9, uniqueLogins: 6, posts: 8, templates: 8, apiTokensCreated: 8, apiSearches: 8, apiPosts: 8 },
  ]);
  assert.equal(JSON.stringify(report).includes("negativeHScore"), false);
});

test("stats retain unlisted variations and historical logins but exclude built-in accounts/templates, drafts and removed content", async () => {
  const initial = await get<DeploymentStats>("/api/admin/analytics/summary");
  const today = initial.asOf.slice(0, 10);
  const timestamp = `${today}T00:00:00Z`;
  const [owner] = await sql<{ id: string }[]>`insert into users (username, created_at) values ('departing', ${timestamp}) returning id`;
  const [builtin] = await sql<{ id: string }[]>`insert into users (username, created_at) values ('MeMeGeN', ${timestamp}) returning id`;
  const f = await content(owner!.id, timestamp);
  const [variation] = await sql<{ id: string }[]>`insert into templates (name, asset_id, owner_id, parent_id, created_at, is_public)
    values ('Unlisted variation', ${f.asset}, ${owner!.id}, ${f.template}, ${timestamp}, false) returning id`;
  const [root] = await sql<{ id: string }[]>`insert into templates (name, asset_id, owner_id, created_at)
    values ('Builtin', ${f.asset}, ${builtin!.id}, ${timestamp}) returning id`;
  const [builtinVariation] = await sql<{ id: string }[]>`insert into templates (name, asset_id, owner_id, parent_id, created_at)
    values ('Builtin variation', ${f.asset}, ${builtin!.id}, ${root!.id}, ${timestamp}) returning id`;
  const [draft] = await sql<{ id: string }[]>`insert into memes (title, template_id, source_asset_id, output_asset_id, owner_id)
    values ('Draft', ${f.template}, ${f.asset}, ${f.asset}, ${owner!.id}) returning id`;
  await sql`insert into daily_user_logins (date, user_id) values (${today}::date, ${owner!.id}), (${day(today, -1)}::date, ${owner!.id})`;
  const report = await get<DeploymentStats>("/api/admin/analytics/summary");
  for (const { id, users, uniqueLogins, posts, templates } of report.periods) {
    assert.deepEqual({ users, uniqueLogins, posts, templates }, {
      users: id === "allTime" ? 2 : 1, uniqueLogins: 1, posts: 1, templates: 2,
    });
  }
  for (const path of [
    `/api/memes/${f.meme}`, `/api/memes/${draft!.id}`,
    `/api/templates/${variation!.id}`, `/api/templates/${f.template}`,
    `/api/templates/${builtinVariation!.id}`, `/api/templates/${root!.id}`,
  ]) {
    const response = await api.request(path, { method: "DELETE", headers: { "x-user-id": adminId } });
    assert.equal(response.status, 204, await response.clone().text());
  }
  await sql`delete from assets where id = ${f.asset}`;
  const removed = await api.request(`/api/admin/users/${owner!.id}`, { method: "DELETE", headers: { "x-user-id": adminId } });
  assert.equal(removed.status, 204, await removed.clone().text());
  const afterDeletion = await get<DeploymentStats>("/api/admin/analytics/summary");
  for (const { id, users, uniqueLogins, posts, templates } of afterDeletion.periods) {
    assert.deepEqual({ users, uniqueLogins, posts, templates }, {
      users: id === "allTime" ? 1 : 0, uniqueLogins: 1, posts: 0, templates: 0,
    });
  }
});
