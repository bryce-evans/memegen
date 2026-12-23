import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { once } from "node:events";
import { test } from "node:test";
import { MemegenClient, MemegenError, type GeneratedMeme } from "./memegen.ts";
import type { IntegrationTemplate } from "@memegen/shared";

const id = "11111111-1111-4111-8111-111111111111";
const assetId = "22222222-2222-4222-8222-222222222222";
async function serve(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<{ origin: string; close: () => Promise<void> }> {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test listener.");
  return { origin: `http://127.0.0.1:${address.port}`, close: async () => { server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); } };
}

test("client authenticates, searches, formats, publishes once, and downloads without bearer", async () => {
  let origin = ""; let posts = 0;
  const server = await serve((req, res) => {
    const template = { id, name: "Example", kind: "single", imageUrl: `${origin}/storage/assets/${assetId}/content`, variations: [] };
    if (req.url?.startsWith("/storage/")) {
      assert.equal(req.headers.authorization, undefined);
      res.setHeader("Content-Type", "image/png"); res.end(Buffer.from([1, 2, 3])); return;
    }
    assert.equal(req.headers.authorization, "Bearer test-credential");
    res.setHeader("Content-Type", "application/json");
    if (req.url?.startsWith("/api/search?")) res.end(JSON.stringify({ items: [template] }));
    else if (req.url?.startsWith("/api/format?")) res.end(JSON.stringify({ template, boxes: [{ index: 0, id: "caption", name: "Top", text: "Placeholder" }] }));
    else if (req.url === "/api/post") {
      posts++;
      req.resume();
      req.on("end", () => {
        res.statusCode = 201;
        res.end(JSON.stringify({ meme: { id, title: "Caption", outputAsset: { id: assetId, filename: "meme.png", mime: "image/png", sizeBytes: 3, contentPath: `/assets/${assetId}/content` } }, url: `${origin}/m/${id}`, imageUrl: template.imageUrl }));
      });
    } else { res.statusCode = 404; res.end("{}"); }
  }); origin = server.origin;
  try {
    const client = new MemegenClient(origin, 100);
    await client.verify("test-credential");
    const templates = await client.search("test-credential", "Example");
    assert.equal(templates[0]?.id, id);
    const format = await client.format("test-credential", { id, name: "Example" });
    assert.deepEqual(format.boxes, [{ index: 0, id: "caption", name: "Top", text: "Placeholder" }]);
    const meme = await client.post("test-credential", { template: "Example", templateId: id, texts: ["Caption", "Extra preserved for server"] });
    assert.deepEqual((await client.download(meme)).data, Buffer.from([1, 2, 3]));
    assert.equal(posts, 1);
  } finally { await server.close(); }
});

test("client sanitizes authentication failures and never follows redirects", async () => {
  let destinationHits = 0; let mode = "auth"; let postCount = 0;
  const destination = await serve((_req, res) => { destinationHits++; res.end("unexpected"); });
  const server = await serve((req, res) => {
    if (req.method === "POST") postCount++;
    if (mode === "auth") { res.statusCode = 401; res.end("sensitive upstream body test-credential"); }
    else { res.statusCode = 307; res.setHeader("Location", destination.origin); res.end(); }
  });
  try {
    const client = new MemegenClient(server.origin, 100);
    await assert.rejects(client.verify("test-credential"), error => error instanceof MemegenError && error.status === 401 && !error.message.includes("test-credential") && !error.message.includes("sensitive"));
    mode = "redirect";
    await assert.rejects(client.search("test-credential", "Example"), error => error instanceof MemegenError && error.status === 307);
    await assert.rejects(client.post("test-credential", { template: "Example", texts: [] }), MemegenError);
    assert.equal(postCount, 1); assert.equal(destinationHits, 0);
  } finally { await server.close(); await destination.close(); }
});

test("client rejects foreign media URLs, media redirects, excessive bytes, and inconsistent publication IDs", async () => {
  let mode = "large"; let requests = 0;
  const server = await serve((req, res) => {
    requests++;
    if (req.url === "/api/post") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ meme: { id, title: "Title", outputAsset: { id: assetId, filename: "meme.png", mime: "image/png", sizeBytes: 3, contentPath: `/assets/${assetId}/content` } }, url: `${server.origin}/m/${assetId}`, imageUrl: `${server.origin}/storage/assets/${assetId}/content` }));
    } else if (mode === "redirect") { res.statusCode = 302; res.setHeader("Location", "http://127.0.0.1:1/"); res.end(); }
    else { res.setHeader("Content-Type", "image/png"); res.write(Buffer.alloc(6)); res.end(Buffer.alloc(6)); }
  });
  try {
    const client = new MemegenClient(server.origin, 10);
    const meme: GeneratedMeme = { id, url: `${server.origin}/m/${id}`, imageUrl: "http://127.0.0.1:1/storage/assets/" + assetId + "/content", title: "Title", filename: "meme.png", mime: "image/png", sizeBytes: 3 };
    await assert.rejects(client.download(meme), MemegenError); assert.equal(requests, 0);
    meme.imageUrl = `${server.origin}/storage/assets/${assetId}/content`;
    await assert.rejects(client.download(meme), error => error instanceof MemegenError && error.status === 413);
    mode = "redirect";
    await assert.rejects(client.download(meme), error => error instanceof MemegenError && error.status === 302);
    await assert.rejects(client.post("test-credential", { template: "Example", texts: [] }), error => error instanceof MemegenError && error.status === 502);
  } finally { await server.close(); }
});

test("preview downloads supported image bytes from localhost without API credentials", async () => {
  const images = [
    { mime: "image/png", extension: "png", data: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==", "base64") },
    { mime: "image/jpeg", extension: "jpg", data: Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCdABmX/9k=", "base64") },
    { mime: "image/gif", extension: "gif", data: Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64") },
  ];
  let image = images[0]!;
  const server = await serve((req, res) => {
    if (req.url?.startsWith("/api/search?")) {
      assert.equal(req.headers.authorization, "Bearer test-credential");
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ items: [{ id, name: "Example", kind: "single", imageUrl: `${origin}/storage/assets/${assetId}/content`, variations: [] }] }));
    } else {
      assert.equal(req.headers.authorization, undefined);
      assert.equal(req.headers.cookie, undefined);
      assert.equal(req.url, `/storage/assets/${assetId}/content`);
      res.setHeader("Content-Type", `${image.mime.toUpperCase()}; charset=binary`);
      res.end(image.data);
    }
  });
  const origin = server.origin.replace("127.0.0.1", "localhost");
  try {
    const client = new MemegenClient(origin, 1024);
    const [template] = await client.search("test-credential", "Example");
    for (const value of images) {
      image = value;
      const preview = await client.preview(template!);
      assert.deepEqual(preview, { data: image.data, filename: `template-${assetId}.${image.extension}`, mime: image.mime });
    }
  } finally { await server.close(); }
});

test("preview rejects unsafe destinations before requesting them and never follows redirects", async () => {
  let sourceHits = 0; let destinationHits = 0;
  const destination = await serve((_req, res) => { destinationHits++; res.end("sensitive upstream payload"); });
  const server = await serve((_req, res) => { sourceHits++; res.statusCode = 307; res.setHeader("Location", `${destination.origin}/storage/assets/${assetId}/content`); res.end("test-credential"); });
  try {
    const client = new MemegenClient(server.origin, 1024);
    const imageUrl = `${server.origin}/storage/assets/${assetId}/content`;
    const template: IntegrationTemplate = { id, name: "Example", kind: "single", imageUrl, variations: [] };
    for (const unsafe of [
      `${destination.origin}/storage/assets/${assetId}/content`,
      imageUrl.replace("http://", "http://test-credential@"),
      `${imageUrl}?token=test-credential`,
      `${imageUrl}#test-credential`,
      `${server.origin}/api/search`,
      `${server.origin}/storage/assets/not-an-asset/content`,
      `${server.origin}/storage/assets/${assetId}%2Fcontent`,
    ]) await assert.rejects(client.preview({ ...template, imageUrl: unsafe }), error => error instanceof MemegenError && error.status === 502);
    assert.equal(sourceHits, 0);
    await assert.rejects(client.preview(template), error => error instanceof MemegenError && error.status === 307 && !error.message.includes("test-credential"));
    assert.equal(sourceHits, 1); assert.equal(destinationHits, 0);
  } finally { await server.close(); await destination.close(); }
});

test("preview declines unsupported media and enforces declared and streamed media limits", async () => {
  let mode = "image/webp";
  const server = await serve((_req, res) => {
    if (mode === "declared") { res.setHeader("Content-Type", "image/png"); res.setHeader("Content-Length", "11"); res.end(Buffer.alloc(11)); }
    else if (mode === "streamed") { res.setHeader("Content-Type", "image/png"); res.write(Buffer.alloc(6)); res.end(Buffer.alloc(6)); }
    else if (mode === "empty") { res.setHeader("Content-Type", "image/png"); res.end(); }
    else if (mode === "missing") res.end("sensitive upstream payload");
    else { res.setHeader("Content-Type", mode); res.end(Buffer.alloc(100)); }
  });
  try {
    const client = new MemegenClient(server.origin, 10);
    const template: IntegrationTemplate = { id, name: "Example", kind: "single", imageUrl: `${server.origin}/storage/assets/${assetId}/content`, variations: [] };
    for (mode of ["image/webp", "video/mp4", "video/webm", "image/svg+xml", "text/html"]) assert.equal(await client.preview(template), null);
    for (mode of ["declared", "streamed"]) await assert.rejects(client.preview(template), error => error instanceof MemegenError && error.status === 413);
    for (mode of ["empty", "missing"]) await assert.rejects(client.preview(template), error => error instanceof MemegenError && error.status === 502 && !error.message.includes("sensitive"));
  } finally { await server.close(); }
});

test("preview bounds stalled body reads and sanitizes upstream failures", async (t) => {
  let mode = "failure";
  const server = await serve((_req, res) => {
    if (mode === "failure") { res.statusCode = 503; res.end("secret upstream token"); }
    else { res.setHeader("Content-Type", "image/png"); res.write(Buffer.from([1])); }
  });
  try {
    const client = new MemegenClient(server.origin, 1024);
    const template: IntegrationTemplate = { id, name: "Example", kind: "single", imageUrl: `${server.origin}/storage/assets/${assetId}/content`, variations: [] };
    await assert.rejects(client.preview(template), error => error instanceof MemegenError && error.status === 503 && !error.message.includes("secret"));
    // AbortSignal.timeout uses the runtime clock, outside node:test's mocked timers.
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    t.mock.method(AbortSignal, "timeout", () => timeout(30));
    mode = "stalled";
    await assert.rejects(client.preview(template), error => error instanceof MemegenError && error.status === 0 && error.message.includes("timeout"));
  } finally { await server.close(); }
});

test("search can finish after the former dropdown acknowledgement deadline", async (t) => {
  const incoming = Promise.withResolvers<ServerResponse>();
  const server = await serve((_req, res) => { incoming.resolve(res); });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(AbortSignal, "timeout", (delay: number) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException("Timed out", "TimeoutError")), delay);
    return controller.signal;
  });
  try {
    const client = new MemegenClient(server.origin, 1024);
    const search = client.search("test-credential", "slow");
    const response = await incoming.promise;
    t.mock.timers.tick(1800);
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ items: [{ id, name: "Slow search", kind: "single", imageUrl: `${server.origin}/storage/assets/${assetId}/content`, variations: [] }] }));
    assert.equal((await search)[0]?.name, "Slow search");
  } finally { await server.close(); }
});

test("search rejects unsafe image destinations in nested variations", async () => {
  const server = await serve((_req, res) => {
    const template = { id, name: "Example", kind: "single", imageUrl: `${server.origin}/storage/assets/${assetId}/content`, variations: [] };
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ items: [{ ...template, variations: [{ ...template, imageUrl: "https://elsewhere.invalid/storage/assets/" + assetId + "/content" }] }] }));
  });
  try { await assert.rejects(new MemegenClient(server.origin, 1024).search("test-credential", "Example"), error => error instanceof MemegenError && error.status === 502); }
  finally { await server.close(); }
});
