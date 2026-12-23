import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createRequire } from "node:module";
import { DEFAULT_LIMITS, type Asset, type UploadLimits } from "@memegen/shared";
import { config, HeaderAuthProvider, type Env, type Sql } from "@memegen/server-kit";
import type * as Gifenc from "gifenc";
import type { Hono } from "hono";
import { encodePng, freshTestDb } from "@memegen/server-kit/testing";
import { AssetStore } from "./assets.ts";
import { createStorageApp } from "./app.ts";
import { readGifInfo } from "./gif.ts";
import { LocalStorageProvider } from "./providers/local.ts";
import { staticProviders } from "./providers/registry.ts";

const { applyPalette, GIFEncoder, quantize } = createRequire(import.meta.url)("gifenc") as typeof Gifenc;

function gif(width: number, height: number, delaysMs: number[]): Uint8Array {
  const enc = GIFEncoder();
  const rgba = new Uint8Array(width * height * 4).fill(200);
  const palette = quantize(rgba, 4);
  for (const delay of delaysMs) {
    enc.writeFrame(applyPalette(rgba, palette), width, height, { palette, delay });
  }
  enc.finish();
  return enc.bytes();
}

const limits: UploadLimits = {
  ...DEFAULT_LIMITS,
  maxBytes: 200_000,
  image: { maxDimension: 300 },
  gif: { maxDimension: 64, maxFrames: 3 },
};

let sql: Sql;
let dir: string;
let store: AssetStore;
let app: Hono<Env>;

before(async () => {
  sql = await freshTestDb();
  dir = await mkdtemp(join(tmpdir(), "memegen-storage-"));
  store = new AssetStore(sql, staticProviders(new LocalStorageProvider(dir)), limits);
  app = createStorageApp(store, new HeaderAuthProvider(sql));
});

after(async () => {
  await sql.end();
  await rm(dir, { recursive: true, force: true });
});

async function upload(data: Uint8Array, filename: string) {
  const form = new FormData();
  form.set("file", new File([data as BlobPart], filename));
  return app.request("/assets", { method: "POST", body: form });
}

test("readGifInfo counts frames and treats sub-20ms delays as 100ms like browsers", () => {
  const info = readGifInfo(gif(8, 6, [50, 0, 200]));
  assert.deepEqual(info, { width: 8, height: 6, frameCount: 3, durationMs: 50 + 100 + 200 });
});

test("upload stores metadata from the bytes, ignoring the client filename extension", async () => {
  const res = await upload(encodePng(300, 120), "not-really.gif");
  assert.equal(res.status, 201);
  const asset = (await res.json()) as Asset;
  assert.equal(asset.kind, "image");
  assert.equal(asset.mime, "image/png");
  assert.deepEqual([asset.width, asset.height], [300, 120]);

  const content = await app.request(asset.contentPath);
  assert.equal(content.headers.get("content-type"), "image/png");
  assert.equal((await content.arrayBuffer()).byteLength, asset.sizeBytes);
});

test("upload rejects media over the per-kind dimension and frame caps", async () => {
  const tooWide = await upload(encodePng(301, 10), "a.png");
  assert.equal(tooWide.status, 422);
  assert.match(((await tooWide.json()) as { details: string[] }).details[0]!, /longest edge max is 300px/);

  assert.equal((await upload(gif(64, 64, [100, 100, 100]), "ok.gif")).status, 201);
  const tooManyFrames = await upload(gif(16, 16, [100, 100, 100, 100]), "long.gif");
  assert.equal(tooManyFrames.status, 422);
  assert.match(((await tooManyFrames.json()) as { details: string[] }).details[0]!, /4 frames, max is 3/);
});

test("upload rejects files over the byte cap and unknown types", async () => {
  const big = await upload(new Uint8Array(limits.maxBytes + 1), "big.bin");
  assert.equal(big.status, 413);
  assert.equal((await upload(new TextEncoder().encode("just some text, not media"), "x.txt")).status, 415);
});

test("public uploads reject every font signature regardless of filename or claimed MIME", async () => {
  const signatures = [
    new Uint8Array([0, 1, 0, 0]),
    ...["true", "OTTO", "ttcf", "wOFF", "wOF2"].map((tag) => new TextEncoder().encode(tag)),
  ];
  const [user] = await sql<{ id: string }[]>`insert into users (username) values ('font-uploader') returning id`;
  for (const signature of signatures) {
    const data = new Uint8Array(12);
    data.set(signature);
    const identities: Record<string, string>[] = [{}, { "x-user-id": user!.id }, { "x-internal-token": "invalid-token" }];
    for (const headers of identities) {
      const form = new FormData();
      form.set("file", new File([data as BlobPart], "image.png", { type: "image/png" }));
      const response = await app.request("/assets", { method: "POST", body: form, headers });
      assert.equal(response.status, 403);
      assert.deepEqual(await response.json(), { error: "font uploads are not allowed" });
    }
  }
  const rows = await sql<{ count: number }[]>`select count(*)::int as count from assets where filename = 'image.png' and kind = 'font'`;
  assert.equal(rows[0]!.count, 0);
});

test("internal font ingestion remains listable and serves the original bytes", async () => {
  const data = new Uint8Array(12);
  data.set([0, 1, 0, 0]);
  const font = await store.uploadOnce({ data, filename: "builtin.ttf", name: "Built-in", ownerId: null });
  assert.equal(font.kind, "font");
  assert.equal((await store.uploadOnce({ data, filename: "builtin.ttf", ownerId: null })).id, font.id);
  const listing = await app.request("/assets?kind=font");
  assert.ok((await listing.json() as { items: Asset[] }).items.some((asset) => asset.id === font.id));
  const content = await app.request(font.contentPath);
  assert.equal(content.headers.get("content-type"), "font/ttf");
  assert.deepEqual(new Uint8Array(await content.arrayBuffer()), data);
});

test("content supports byte ranges", async () => {
  const asset = (await (await upload(encodePng(10, 10), "r.png")).json()) as Asset;
  const res = await app.request(asset.contentPath, { headers: { range: "bytes=1-3" } });
  assert.equal(res.status, 206);
  assert.equal(res.headers.get("content-range"), `bytes 1-3/${asset.sizeBytes}`);
  assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], [0x50, 0x4e, 0x47]);
  const bad = await app.request(asset.contentPath, { headers: { range: `bytes=${asset.sizeBytes}-` } });
  assert.equal(bad.status, 416);
});

test("content is 404 when the row exists but its bytes are gone", async () => {
  const asset = (await (await upload(encodePng(10, 10), "gone.png")).json()) as Asset;
  const [row] = await sql<{ storage_key: string }[]>`select storage_key from assets where id = ${asset.id}`;
  await rm(join(dir, row!.storage_key));
  assert.equal((await app.request(asset.contentPath)).status, 404);
  assert.equal((await app.request(`/assets/${crypto.randomUUID()}/content`)).status, 404);
});

test("uploadOnce reuses the asset with the same bytes and uploads new bytes", async () => {
  const first = await store.uploadOnce({ data: encodePng(7, 3), filename: "a.png", ownerId: null });
  const again = await store.uploadOnce({ data: encodePng(7, 3), filename: "b.png", ownerId: null });
  assert.equal(again.id, first.id);
  const other = await store.uploadOnce({ data: encodePng(3, 7), filename: "c.png", ownerId: null });
  assert.notEqual(other.id, first.id);
});

test("internal rendered uploads require a configured service secret and preserve the attributed owner and storage caps", async () => {
  const previousToken = config.internalToken;
  const secret = crypto.randomUUID();
  const [owner, other] = await sql<{ id: string }[]>`
    insert into users (username) values ('render-owner'), ('render-other') returning id`;
  const path = `/internal/rendered/${owner!.id}`;
  const png = encodePng(12, 8);
  try {
    config.internalToken = "";
    assert.equal((await app.request(path, {
      method: "POST", headers: { "x-internal-token": secret }, body: png as BodyInit,
    })).status, 403);
    config.internalToken = secret;
    assert.equal((await app.request(path, { method: "POST", headers: { authorization: `Bearer ${secret}` }, body: png as BodyInit })).status, 401);
    const identities: Record<string, string>[] = [{}, { "x-user-id": owner!.id }, { "x-internal-token": "incorrect" }];
    for (const headers of identities) {
      assert.equal((await app.request(path, { method: "POST", headers, body: png as BodyInit })).status, 403);
    }
    const headers = { "x-internal-token": secret, "x-user-id": other!.id, "content-type": "text/plain" };
    const result = await app.request(path, { method: "POST", headers, body: png as BodyInit });
    assert.equal(result.status, 201);
    const asset = await result.json() as Asset;
    assert.equal(asset.ownerId, owner!.id);
    assert.equal(asset.filename, "meme.png");
    assert.equal(asset.mime, "image/png");
    assert.deepEqual([asset.width, asset.height], [12, 8]);
    assert.deepEqual(Buffer.from(await (await app.request(asset.contentPath)).arrayBuffer()), Buffer.from(png));
    assert.equal((await app.request(`/internal/rendered/${crypto.randomUUID()}`, {
      method: "POST", headers, body: png as BodyInit,
    })).status, 404);
    assert.equal((await app.request(path, {
      method: "POST", headers, body: encodePng(301, 10) as BodyInit,
    })).status, 422);
    assert.equal((await app.request(path, {
      method: "POST", headers, body: gif(16, 16, [100, 100, 100, 100]) as BodyInit,
    })).status, 422);
    // No Content-Length: the streaming bound must enforce the cap before probing.
    assert.equal((await app.request(path, {
      method: "POST", headers, body: new Uint8Array(limits.maxBytes + 1),
    })).status, 413);
    assert.equal((await app.request(path, {
      method: "POST", headers, body: new Uint8Array([0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    })).status, 415);
  } finally {
    config.internalToken = previousToken;
  }
});
