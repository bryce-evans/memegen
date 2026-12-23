import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { DEFAULT_LIMITS, newImageLayer, topBottomLayers, type ApiAccessIssued, type AuthSession, type CreateTemplateInput, type IntegrationFormat, type IntegrationSearchResult, type Page, type Template, type User } from "@memegen/shared";
import { HeaderAuthProvider, type Sql } from "@memegen/server-kit";
import { portFromEnv } from "@memegen/server-kit/ports";
import { encodePng, freshTestDb } from "@memegen/server-kit/testing";
import { AssetStore, LocalStorageProvider, staticProviders } from "@memegen/storage";
import { createApiApp, type ApiApp } from "./app.ts";
import type { TemplateSearch } from "./search.ts";

let sql: Sql;
let dir: string;
let store: AssetStore;
let app: ApiApp;
let owner: User;
let token: string;
let semanticIds: string[] = [];
const origin = new URL(process.env.PUBLIC_ORIGIN || `http://localhost:${portFromEnv(process.env, "WEB_PORT", 5173)}`).origin;
const search: TemplateSearch = {
  text: async (_q, limit, candidates) => semanticIds.filter((id) => candidates.some((candidate) => candidate.templateId === id))
    .slice(0, limit).map((templateId) => ({ templateId, score: 3 })),
  similar: async () => [],
};

before(async () => {
  sql = await freshTestDb();
  dir = await mkdtemp(join(tmpdir(), "memegen-integration-"));
  store = new AssetStore(sql, staticProviders(new LocalStorageProvider(dir)), DEFAULT_LIMITS);
  app = createApiApp(sql, new HeaderAuthProvider(sql), undefined, search);
});
after(async () => { await sql.end(); await rm(dir, { recursive: true, force: true }); });
beforeEach(async () => {
  await sql`truncate users, assets, api_analytics_events cascade`;
  semanticIds = [];
  const response = await app.request("/api/session", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "integration-owner" }) });
  const session: AuthSession = await response.json();
  assert.ok(session.user);
  owner = session.user;
  const issued = await app.request("/api/me/api-access", { method: "POST", headers: { "x-user-id": owner.id, origin, "content-type": "application/json" }, body: JSON.stringify({ name: "Integration test" }) });
  assert.equal(issued.status, 201);
  token = ((await issued.json()) as ApiAccessIssued).token;
});

async function template(name: string, options: Partial<CreateTemplateInput> = {}): Promise<Template> {
  const asset = await store.upload({ data: encodePng(8, 8), filename: "template.png", ownerId: owner.id });
  const response = await app.request("/api/templates", {
    method: "POST", headers: { "x-user-id": owner.id, "content-type": "application/json" },
    body: JSON.stringify({ name, assetId: asset.id, defaultLayers: topBottomLayers(), ...options }),
  });
  assert.equal(response.status, 201, await response.clone().text());
  return await response.json() as Template;
}
async function call(path: string, body?: unknown): Promise<Response> {
  return app.request(path, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test("integration search returns app-ranked top k and preserves semantic fallback and visibility", async () => {
  const exact = await template("Homer bushes");
  await template("Homer bushes retreat");
  await template("Bushes reaction", { tags: ["homer"] });
  const unlisted = await template("Unlisted shiba", { isPublic: false });
  const [other] = await sql<{ id: string }[]>`insert into users (username) values ('another-owner') returning id`;
  await sql`update templates set owner_id = ${other!.id} where id = ${unlisted.id}`;
  semanticIds = [unlisted.id, exact.id];
  const response = await call("/api/search?q=homer%20bushes&k=2");
  assert.equal(response.status, 200);
  const result = await response.json() as IntegrationSearchResult;
  const appResponse = await app.request("/api/templates?q=homer%20bushes&limit=2", { headers: { "x-user-id": owner.id } });
  const expected = await appResponse.json() as Page<Template>;
  assert.deepEqual(result.items.map((item) => item.id), expected.items.map((item) => item.id));
  assert.equal(result.items[0]!.id, exact.id);
  const fallback = await call("/api/search?q=canine&k=10");
  assert.deepEqual(((await fallback.json()) as IntegrationSearchResult).items.map((item) => item.id), [exact.id]);
  for (const query of ["q=", "q=dog&k=0", "q=dog&k=49", "q=dog&k=1.5"]) assert.equal((await call(`/api/search?${query}`)).status, 400);
  assert.equal((await call("/api/search?q=unmatched")).status, 200);
  assert.equal((await app.request("/api/search?q=homer")).status, 401);
  assert.equal((await call("/api/format?template=Homer%20bushes")).status, 200);
  const [events] = await sql<{ count: number }[]>`select count(*)::int as count from api_analytics_events where kind = 'search'`;
  assert.equal(events!.count, 3);
});

test("format names existing text layers in replacement order, excluding image layers and without creating boxes", async () => {
  const sticker = await store.upload({ data: encodePng(4, 4), filename: "sticker.png", ownerId: owner.id });
  const layers = topBottomLayers();
  const made = await template("Named boxes", { defaultLayers: [layers[0]!, newImageLayer(sticker.id), layers[1]!] });
  const response = await call("/api/format?template=nAmEd%20BoXeS");
  assert.equal(response.status, 200);
  assert.deepEqual(((await response.json()) as IntegrationFormat).boxes, [
    { index: 0, id: layers[0]!.id, name: "Top text", text: "TOP TEXT" },
    { index: 1, id: layers[1]!.id, name: "Bottom text", text: "BOTTOM TEXT" },
  ]);
  await template("No boxes", { defaultLayers: [] });
  assert.deepEqual(((await (await call("/api/format?template=No%20boxes")).json()) as IntegrationFormat).boxes, []);
  await template("Named boxes");
  assert.equal((await call("/api/format?template=Named%20boxes")).status, 409);
  const disambiguated = await call(`/api/format?template=Named%20boxes&templateId=${made.id}`);
  assert.equal(((await disambiguated.json()) as IntegrationFormat).template.id, made.id);
  assert.equal((await call(`/api/format?template=Wrong&templateId=${made.id}`)).status, 404);
});

test("format exposes default panel captions rather than adding media layers", async () => {
  const image = await store.upload({ data: encodePng(4, 4), filename: "panel.png", ownerId: owner.id });
  await template("Panel pack", {
    defaultLayers: [], panels: {
      layout: "vertical", packAssetIds: [image.id],
      defaultPanels: [{ id: "first", assetId: image.id, text: "first placeholder" }, { id: "second", assetId: image.id, text: "second placeholder" }],
    },
  });
  const result = await (await call("/api/format?template=Panel%20pack")).json() as IntegrationFormat;
  assert.deepEqual(result.boxes, [
    { index: 0, id: "first", name: "Panel 1", text: "first placeholder" },
    { index: 1, id: "second", name: "Panel 2", text: "second placeholder" },
  ]);
});

test("post rejects layout/upload fields, oversized captions and missing templates before creating any meme", async () => {
  await template("Fixed layout");
  for (const body of [
    { template: "Fixed layout", texts: [], layers: [] },
    { template: "Fixed layout", texts: [], outputAssetId: crypto.randomUUID() },
    { template: "Fixed layout", texts: ["x".repeat(2001)] },
    { template: "Fixed layout", texts: [], title: " " },
    { template: "Fixed layout" },
    { template: "Fixed layout", texts: [123] },
  ]) assert.equal((await call("/api/post", body)).status, 400);
  assert.equal((await call("/api/post", { template: "Missing", texts: [] })).status, 404);
  assert.equal((await call("/api/post", { template: "Fixed layout", texts: ["x".repeat(600_000)] })).status, 413);
  const [count] = await sql<{ count: number }[]>`select count(*)::int as count from memes`;
  assert.equal(count!.count, 0);
  const [events] = await sql<{ count: number }[]>`select count(*)::int as count from api_analytics_events where kind = 'post'`;
  assert.equal(events!.count, 0);
});
