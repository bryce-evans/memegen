import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { test } from "node:test";
import type { IntegrationTemplate } from "@memegen/shared";
import { LogLevel, WebClient, type FilesCompleteUploadExternalResponse, type WebAPICallResult } from "@slack/web-api";
import { MemegenClient, type RenderedMedia } from "./memegen.ts";
import { TemplatePreviews } from "./previews.ts";

const template: IntegrationTemplate = { id: "11111111-1111-4111-8111-111111111111", name: "Example", kind: "single", imageUrl: "http://localhost/storage/assets/22222222-2222-4222-8222-222222222222/content", variations: [] };
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==", "base64");
const media: RenderedMedia = { data: png, filename: "preview.png", mime: "image/png" };
type UploadResponse = WebAPICallResult & { files: FilesCompleteUploadExternalResponse[] };

test("real SDK uploads a private image, extracts its nested file ID, and deduplicates shared asset URLs", async () => {
  let origin = ""; let downloads = 0; let allocations = 0;
  const uploaded: Buffer[] = [];
  const existing = new Set(["FUNRELATED"]);
  const deleted: string[] = [];
  const server = createServer(async (req, res) => {
    if (req.url?.startsWith("/storage/assets/")) {
      downloads++;
      assert.equal(req.headers.authorization, undefined);
      res.setHeader("Content-Type", "image/png"); res.end(png); return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = Buffer.concat(chunks);
    const params = new URLSearchParams(body.toString("utf8"));
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/api/files.getUploadURLExternal") {
      allocations++;
      assert.equal(Number(params.get("length")), png.length);
      res.end(JSON.stringify({ ok: true, upload_url: `${origin}/upload/FPRIVATE`, file_id: "FPRIVATE" }));
    } else if (req.url === "/upload/FPRIVATE") {
      const form = await new Request(`${origin}/upload/FPRIVATE`, { method: "POST", headers: { "Content-Type": req.headers["content-type"]! }, body }).formData();
      const file = form.get("body");
      assert.ok(file instanceof File);
      uploaded.push(Buffer.from(await file.arrayBuffer()));
      res.end("OK");
    } else if (req.url === "/api/files.completeUploadExternal") {
      assert.equal(params.has("channel_id"), false);
      assert.equal(params.has("channels"), false);
      assert.equal(params.has("initial_comment"), false);
      assert.deepEqual(JSON.parse(params.get("files")!), [{ id: "FPRIVATE", title: "Example" }]);
      existing.add("FPRIVATE");
      res.end(JSON.stringify({ ok: true, files: [{ id: "FPRIVATE" }] }));
    } else if (req.url === "/api/files.delete") {
      const id = params.get("file")!;
      deleted.push(id); existing.delete(id);
      res.end(JSON.stringify({ ok: true }));
    } else { res.statusCode = 404; res.end(JSON.stringify({ ok: false, error: "unexpected_endpoint" })); }
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test listener.");
  origin = `http://localhost:${address.port}`;
  const previews = new TemplatePreviews(new MemegenClient(origin, 1024), new WebClient("xoxb-test-credential", { slackApiUrl: `${origin}/api/`, retryConfig: { retries: 0 }, logLevel: LogLevel.ERROR }));
  try {
    const first = { ...template, imageUrl: `${origin}${new URL(template.imageUrl).pathname}` };
    assert.deepEqual(await Promise.all([previews.load(first), previews.load({ ...first, id: "33333333-3333-4333-8333-333333333333", name: "Variation" })]), ["FPRIVATE", "FPRIVATE"]);
    assert.equal(await previews.load(first), "FPRIVATE");
    assert.equal(downloads, 1); assert.equal(allocations, 1);
    assert.deepEqual(uploaded, [png]);
    assert.deepEqual(existing, new Set(["FUNRELATED", "FPRIVATE"]));
    await previews.close();
    assert.deepEqual(deleted, ["FPRIVATE"]);
    assert.deepEqual(existing, new Set(["FUNRELATED"]));
    assert.equal(await previews.load(first), null);
    assert.equal(downloads, 1);
  } finally {
    await previews.close();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test("close waits for a late upload and its deletion without revealing a stale file ID", async (t) => {
  const uploadStarted = Promise.withResolvers<void>();
  const upload = Promise.withResolvers<UploadResponse>();
  const deleteStarted = Promise.withResolvers<void>();
  const deletion = Promise.withResolvers<void>();
  const slack = new WebClient();
  const deleted: string[] = [];
  t.mock.method(slack.files, "uploadV2", async () => { uploadStarted.resolve(); return upload.promise; });
  t.mock.method(slack.files, "delete", async ({ file }: { file: string }) => { deleted.push(file); deleteStarted.resolve(); await deletion.promise; return { ok: true }; });
  const previews = new TemplatePreviews({ preview: async () => media }, slack);
  const loading = previews.load(template);
  await uploadStarted.promise;
  let closed = false;
  const closing = previews.close();
  const settled = closing.then(() => { closed = true; });
  assert.equal(previews.close(), closing);
  upload.resolve({ ok: true, files: [{ ok: true, files: [{ id: "FLATE" }] }] });
  await deleteStarted.promise;
  assert.equal(await loading, null);
  assert.equal(closed, false);
  assert.deepEqual(deleted, ["FLATE"]);
  deletion.resolve(); await settled;
  assert.equal(closed, true);
  await previews.close();
  assert.deepEqual(deleted, ["FLATE"]);
});

test("close during download prevents the upload and rejects future work", async (t) => {
  const download = Promise.withResolvers<RenderedMedia | null>();
  let downloads = 0;
  const slack = new WebClient();
  const upload = t.mock.method(slack.files, "uploadV2", async () => { throw new Error("Unexpected upload"); });
  const deletion = t.mock.method(slack.files, "delete", async () => { throw new Error("Unexpected deletion"); });
  const previews = new TemplatePreviews({ preview: async () => { downloads++; return download.promise; } }, slack);
  const loading = previews.load(template);
  const closing = previews.close();
  download.resolve(media);
  assert.equal(await loading, null); await closing;
  assert.equal(await previews.load({ ...template, imageUrl: `${template.imageUrl}/other` }), null);
  assert.equal(downloads, 1);
  assert.equal(upload.mock.callCount(), 0); assert.equal(deletion.mock.callCount(), 0);
});

test("unsupported previews are cached without allocating Slack files", async (t) => {
  let downloads = 0;
  const slack = new WebClient();
  const upload = t.mock.method(slack.files, "uploadV2", async () => { throw new Error("Unexpected upload"); });
  const deletion = t.mock.method(slack.files, "delete", async () => { throw new Error("Unexpected deletion"); });
  const previews = new TemplatePreviews({ preview: async () => { downloads++; return null; } }, slack);
  assert.deepEqual(await Promise.all([previews.load(template), previews.load(template)]), [null, null]);
  assert.equal(await previews.load(template), null);
  await previews.close();
  assert.equal(downloads, 1);
  assert.equal(upload.mock.callCount(), 0); assert.equal(deletion.mock.callCount(), 0);
});

test("malformed completion results fail safely but preserve every available ID for cleanup", async (t) => {
  const slack = new WebClient();
  const deleted: string[] = [];
  t.mock.method(slack.files, "uploadV2", async () => ({ ok: true, files: [{ ok: true, files: [{ id: "FFIRST" }] }, { ok: false, error: "sensitive upstream token", files: [{ id: "FSECOND" }] }] }));
  t.mock.method(slack.files, "delete", async ({ file }: { file: string }) => { deleted.push(file); return { ok: true }; });
  const previews = new TemplatePreviews({ preview: async () => media }, slack);
  await assert.rejects(previews.load(template), error => error instanceof Error && !error.message.includes("sensitive"));
  await previews.close();
  assert.deepEqual(new Set(deleted), new Set(["FFIRST", "FSECOND"]));
});

test("upload failures are sanitized and cleanup still deletes other successful loads", async (t) => {
  const slack = new WebClient();
  let uploads = 0;
  const deleted: string[] = [];
  t.mock.method(slack.files, "uploadV2", async () => {
    if (++uploads === 1) throw new Error("sensitive upstream xoxb-test-credential");
    return { ok: true, files: [{ ok: true, files: [{ id: "FSUCCESS" }] }] };
  });
  t.mock.method(slack.files, "delete", async ({ file }: { file: string }) => { deleted.push(file); return { ok: true }; });
  const previews = new TemplatePreviews({ preview: async () => media }, slack);
  await assert.rejects(previews.load(template), error => error instanceof Error && !error.message.includes("sensitive") && !error.message.includes("xoxb"));
  assert.equal(await previews.load({ ...template, imageUrl: `${template.imageUrl}/other` }), "FSUCCESS");
  await previews.close();
  assert.deepEqual(deleted, ["FSUCCESS"]);
});

test("a deletion failure does not skip other owned files or expose Slack payloads", async (t) => {
  const slack = new WebClient();
  let uploads = 0;
  const existing = new Set(["FUNRELATED"]);
  const attempted: string[] = [];
  t.mock.method(slack.files, "uploadV2", async () => {
    const id = `F${++uploads}`; existing.add(id);
    return { ok: true, files: [{ ok: true, files: [{ id }] }] };
  });
  t.mock.method(slack.files, "delete", async ({ file }: { file: string }) => {
    attempted.push(file);
    if (file === "F1") throw new Error("sensitive upstream xoxb-test-credential");
    existing.delete(file); return { ok: true };
  });
  const previews = new TemplatePreviews({ preview: async () => media }, slack);
  await previews.load(template);
  await previews.load({ ...template, imageUrl: `${template.imageUrl}/other` });
  await assert.rejects(previews.close(), error => error instanceof Error && !error.message.includes("sensitive") && !error.message.includes("xoxb"));
  assert.deepEqual(new Set(attempted), new Set(["F1", "F2"]));
  assert.deepEqual(existing, new Set(["FUNRELATED", "F1"]));
});
