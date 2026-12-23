import { z } from "zod";
import { integrationPostSchema, integrationSearchSchema, integrationTemplateSchema, type IntegrationFormat, type IntegrationPostInput, type IntegrationTemplate } from "@memegen/shared";

export interface GeneratedMeme { id: string; url: string; imageUrl: string; title: string; filename: string; mime: string; sizeBytes: number }
export interface RenderedMedia { data: Buffer; filename: string; mime: string }
export class MemegenError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.name = "MemegenError"; this.status = status; }
}
const messages: Record<number, string> = {
  400: "Memegen rejected the request. Check the template and captions.",
  401: "Your Memegen token is invalid or revoked. Connect again.",
  403: "Your Memegen account cannot access this resource.",
  404: "The Memegen template or media is no longer available.",
  409: "The template name is ambiguous. Select a template from search.",
  413: "The meme request or rendered media is too large.",
  422: "Memegen could not render these captions or this template.",
  429: "Memegen is busy. Try again later.",
};
const invalid = () => new MemegenError(502, "Memegen returned an invalid response.");
const uuid = z.uuid();
const templateSchema: z.ZodType<IntegrationTemplate> = z.lazy(() => z.object({
  id: uuid, name: z.string().min(1), kind: z.enum(["single", "multi", "gif"]), imageUrl: z.url(), variations: z.array(templateSchema),
}));
const searchSchema = z.object({ items: z.array(templateSchema).max(48) });
const formatSchema = z.object({ template: templateSchema, boxes: z.array(z.object({ index: z.number().int().nonnegative(), id: z.string().min(1), name: z.string(), text: z.string() })) });
const postSchema = z.object({ meme: z.object({ id: uuid, title: z.string(), outputAsset: z.object({ id: uuid, filename: z.string().min(1).max(255).regex(/^[^/\\\x00-\x1f\x7f]+$/), mime: z.enum(["image/png", "image/jpeg", "image/gif", "image/webp", "video/mp4", "video/webm"]), sizeBytes: z.number().int().positive(), contentPath: z.string() }) }), url: z.url(), imageUrl: z.url() });
const JSON_LIMIT = 2 * 1024 * 1024;

async function bounded(response: Response, limit: number): Promise<Buffer> {
  const declared = response.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > limit)) { await response.body?.cancel(); throw new MemegenError(413, "Memegen returned an oversized response."); }
  if (!response.body) throw invalid();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) { await reader.cancel(); throw new MemegenError(413, "Memegen returned an oversized response."); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks, length);
}

export class MemegenClient {
  private readonly origin: string;
  private readonly maxMediaBytes: number;
  constructor(url: string, maxMediaBytes: number) {
    const parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) throw new Error("Memegen URL must be an HTTP(S) origin.");
    if (!Number.isSafeInteger(maxMediaBytes) || maxMediaBytes < 1) throw new Error("Media limit must be a positive integer.");
    this.origin = parsed.origin; this.maxMediaBytes = maxMediaBytes;
  }
  private url(value: string, path?: string): URL {
    let parsed: URL;
    try { parsed = new URL(value); } catch { throw invalid(); }
    if (parsed.origin !== this.origin || parsed.username || parsed.password || parsed.search || parsed.hash || (path !== undefined && parsed.pathname !== path)) throw invalid();
    return parsed;
  }
  private asset(value: string): URL {
    const url = this.url(value);
    const match = /^\/storage\/assets\/([^/]+)\/content$/.exec(url.pathname);
    if (!match || !uuid.safeParse(match[1]).success) throw invalid();
    return url;
  }
  private template(value: IntegrationTemplate): void {
    this.asset(value.imageUrl);
    for (const child of value.variations) this.template(child);
  }
  private async request<T>(path: string, token: string, schema: z.ZodType<T>, timeout: number, body?: string): Promise<T> {
    try {
      const response = await fetch(`${this.origin}${path}`, { method: body === undefined ? "GET" : "POST", headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, body, redirect: "manual", signal: AbortSignal.timeout(timeout) });
      if (!response.ok) { await response.body?.cancel(); throw new MemegenError(response.status, messages[response.status] ?? (response.status >= 500 ? "Memegen is unavailable. Try again later." : "Memegen rejected the request or attempted a redirect.")); }
      if (!response.headers.get("content-type")?.toLowerCase().startsWith("application/json")) { await response.body?.cancel(); throw invalid(); }
      const bytes = await bounded(response, JSON_LIMIT);
      const result = schema.safeParse(JSON.parse(bytes.toString("utf8")));
      if (!result.success) throw invalid();
      return result.data;
    } catch (error) {
      if (error instanceof MemegenError) throw error;
      if (error instanceof SyntaxError || error instanceof RangeError) throw invalid();
      throw new MemegenError(0, body === undefined ? "Could not reach Memegen before the timeout. Try again later." : "Memegen publication could not be confirmed. Check Memegen before publishing again; it may already exist.");
    }
  }
  private async find(token: string, q: string, k: number, timeout: number): Promise<IntegrationTemplate[]> {
    const input = integrationSearchSchema.safeParse({ q, k });
    if (!input.success) throw new MemegenError(400, "Enter a search query of 1–200 characters.");
    const result = await this.request(`/api/search?${new URLSearchParams({ q: input.data.q, k: String(input.data.k) })}`, token, searchSchema, timeout);
    for (const item of result.items) this.template(item);
    return result.items;
  }
  async verify(token: string): Promise<void> { await this.find(token, "meme", 1, 10_000); }
  async search(token: string, q: string, k = 10): Promise<IntegrationTemplate[]> { return this.find(token, q, k, 10_000); }
  async format(token: string, template: { id: string; name: string }): Promise<IntegrationFormat> {
    const input = integrationTemplateSchema.safeParse({ template: template.name, templateId: template.id });
    if (!input.success) throw new MemegenError(400, "Select a valid Memegen template.");
    const result = await this.request(`/api/format?${new URLSearchParams(input.data as Record<string, string>)}`, token, formatSchema, 10_000);
    this.template(result.template);
    if (result.template.id !== template.id || result.template.name.toLowerCase() !== input.data.template.toLowerCase() || result.boxes.some((box, index) => box.index !== index) || new Set(result.boxes.map(box => box.id)).size !== result.boxes.length) throw invalid();
    return result;
  }
  async post(token: string, input: IntegrationPostInput): Promise<GeneratedMeme> {
    const parsed = integrationPostSchema.safeParse(input);
    if (!parsed.success) throw new MemegenError(400, "Check the template, title, and captions.");
    const body = JSON.stringify(parsed.data);
    if (Buffer.byteLength(body) > 512 * 1024) throw new MemegenError(413, messages[413]!);
    const result = await this.request("/api/post", token, postSchema, 150_000, body);
    const { meme } = result;
    const asset = meme.outputAsset;
    const path = `/storage/assets/${asset.id}/content`;
    this.url(result.url, `/m/${meme.id}`); this.url(result.imageUrl, path);
    if (asset.contentPath !== `/assets/${asset.id}/content`) throw invalid();
    return { id: meme.id, url: result.url, imageUrl: result.imageUrl, title: meme.title, filename: asset.filename, mime: asset.mime, sizeBytes: asset.sizeBytes };
  }
  async preview(template: IntegrationTemplate): Promise<RenderedMedia | null> {
    const url = this.asset(template.imageUrl);
    try {
      const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(30_000) });
      if (!response.ok) { await response.body?.cancel(); throw new MemegenError(response.status, messages[response.status] ?? "Could not download the template preview."); }
      const mime = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
      if (!mime) { await response.body?.cancel(); throw invalid(); }
      const extension = mime === "image/png" ? "png" : mime === "image/jpeg" ? "jpg" : mime === "image/gif" ? "gif" : null;
      if (!extension) { await response.body?.cancel(); return null; }
      const data = await bounded(response, this.maxMediaBytes);
      if (data.length === 0) throw invalid();
      return { data, filename: `template-${url.pathname.split("/")[3]}.${extension}`, mime };
    } catch (error) { if (error instanceof MemegenError) throw error; throw new MemegenError(0, "Could not download the template preview before the timeout."); }
  }
  async download(meme: GeneratedMeme): Promise<RenderedMedia> {
    if (meme.sizeBytes > this.maxMediaBytes) throw new MemegenError(413, "The published meme is too large to upload to Slack.");
    const url = this.asset(meme.imageUrl);
    try {
      const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(30_000) });
      if (!response.ok) { await response.body?.cancel(); throw new MemegenError(response.status, messages[response.status] ?? "Could not download the published meme."); }
      if (response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== meme.mime) { await response.body?.cancel(); throw invalid(); }
      const data = await bounded(response, this.maxMediaBytes);
      if (data.length !== meme.sizeBytes) throw invalid();
      return { data, filename: meme.filename, mime: meme.mime };
    } catch (error) { if (error instanceof MemegenError) throw error; throw new MemegenError(0, "Could not download the published meme before the timeout."); }
  }
}
