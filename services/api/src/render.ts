import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { chromium, type Browser } from "playwright";
import { config, HttpError, idParam, parse, searchConfig } from "@memegen/server-kit";
import { renderedAssetSchema, renderStorageLimitsSchema, type Asset, type HeadlessRenderRequest, type HeadlessRenderResult, type Layer, type PanelSet, type Template } from "@memegen/shared";

export type MemeRenderer = (template: Template, content: { layers: Layer[]; panels: PanelSet | null }, ownerId: string) => Promise<Asset>;

export interface MemeRendererOptions {
  storageUrl?: string;
  internalToken?: string;
  /** Per-request deadline, including bundling, asset loading, and upload. */
  timeoutMs?: number;
  /** Reject excess requests rather than building an unbounded queue. */
  maxConcurrent?: number;
}

const ORIGIN = "http://memegen-render.localhost";
const execute = promisify(execFile);
let bundle: Promise<Buffer> | undefined;

async function browserBundle(): Promise<Buffer> {
  if (!bundle) {
    bundle = (async () => {
      const directory = await mkdtemp(join(tmpdir(), "memegen-api-render-"));
      try {
        await execute("bun", ["build", fileURLToPath(import.meta.resolve("@memegen/render/headless")), "--target=browser", "--format=esm", `--outdir=${directory}`], {
          timeout: 30_000, maxBuffer: 1024 * 1024,
        });
        return await readFile(join(directory, "headless.js"));
      } catch {
        throw new HttpError(503, "Browser renderer build unavailable; install Bun and the render workspace dependencies");
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    })();
    bundle.catch(() => { bundle = undefined; });
  }
  return bundle;
}

async function boundedBytes(response: Response, maxBytes: number): Promise<Buffer> {
  if (Number(response.headers.get("content-length") ?? 0) > maxBytes) {
    await response.body?.cancel();
    throw new HttpError(413, "Render asset exceeds the storage byte limit");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new HttpError(502, "Storage returned no content");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new HttpError(413, "Render asset exceeds the storage byte limit");
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks, size);
  } finally {
    reader.releaseLock();
  }
}

async function storageJson(response: Response, maxBytes: number): Promise<unknown> {
  const bytes = await boundedBytes(response, maxBytes);
  try { return JSON.parse(bytes.toString()); }
  catch { throw new HttpError(502, "Storage returned invalid JSON"); }
}

/** Each request gets a fresh Chrome process/context; only immutable template assets can enter it. */
export function createMemeRenderer(options: MemeRendererOptions = {}): MemeRenderer {
  const storageUrl = (options.storageUrl ?? searchConfig.storageUrl).replace(/\/$/, "");
  const internalToken = options.internalToken ?? config.internalToken;
  const timeoutMs = options.timeoutMs ?? 120_000;
  const maxConcurrent = options.maxConcurrent ?? 2;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || !Number.isSafeInteger(maxConcurrent) || maxConcurrent < 1) {
    throw new Error("Renderer timeoutMs and maxConcurrent must be positive integers");
  }
  let active = 0;
  return async (template, content, ownerId) => {
    if (!internalToken) throw new HttpError(503, "API rendering requires INTERNAL_TOKEN on API and storage");
    if (active >= maxConcurrent) throw new HttpError(503, "Renderer is busy; try again later");
    parse(idParam, { id: ownerId });
    const allowed = new Set([template.asset.id, ...(template.panels?.pack.map((asset) => asset.id) ?? [])]);
    for (const layer of template.defaultLayers) {
      if (layer.type === "image") allowed.add(layer.assetId);
      else if (layer.fontAssetId) allowed.add(layer.fontAssetId);
    }
    for (const id of allowed) parse(idParam, { id });
    const requested = content.layers.flatMap((layer) => layer.type === "image" ? [layer.assetId] : layer.fontAssetId ? [layer.fontAssetId] : []);
    requested.push(...(content.panels?.panels.map((panel) => panel.assetId) ?? []));
    if (requested.some((id) => !allowed.has(id))) throw new HttpError(400, "Render content must use this template's assets");
    if (Boolean(content.panels) !== Boolean(template.panels)) throw new HttpError(400, "Render content does not match the template kind");

    active++;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const { signal } = controller;
    let browser: Browser | undefined;
    const storage = async (path: string, init: RequestInit = {}) => {
      try {
        return await fetch(`${storageUrl}${path}`, { ...init, redirect: "error", signal });
      } catch {
        throw new HttpError(502, "Rendering storage is unavailable");
      }
    };
    try {
      const response = await storage("/limits");
      if (!response.ok) throw new HttpError(502, "Rendering storage limits are unavailable");
      const parsedLimits = renderStorageLimitsSchema.safeParse(await storageJson(response, 16 * 1024));
      if (!parsedLimits.success) throw new HttpError(502, "Storage returned invalid upload limits");
      const limits = parsedLimits.data;
      const script = await browserBundle();
      signal.throwIfAborted();
      try {
        // Chrome, not Playwright's codec-limited headless shell, supplies H.264 WebCodecs.
        browser = await chromium.launch({ channel: "chrome", headless: true, chromiumSandbox: true, timeout: Math.min(timeoutMs, 30_000) });
      } catch {
        throw new HttpError(503, "Headless Chrome unavailable; install Chrome with Playwright and enable its sandbox");
      }
      signal.throwIfAborted();
      const context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: false });
      context.setDefaultTimeout(Math.min(timeoutMs, 30_000));
      await context.routeWebSocket("**/*", (socket) => socket.close());
      let assetFailure: unknown;
      await context.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== ORIGIN || request.method() !== "GET" || url.search) return route.abort("blockedbyclient");
        if (url.pathname === "/") return route.fulfill({
          contentType: "text/html",
          headers: { "content-security-policy": "default-src 'none'; script-src 'self'; connect-src 'self'; img-src 'self' blob:; font-src 'self'; media-src blob:; base-uri 'none'; form-action 'none'" },
          body: '<!doctype html><script type="module" src="/render.js"></script>',
        });
        if (url.pathname === "/render.js") return route.fulfill({ contentType: "text/javascript", body: script });
        const id = url.pathname.startsWith("/assets/") ? url.pathname.slice("/assets/".length) : "";
        if (!allowed.has(id)) return route.abort("blockedbyclient");
        try {
          const asset = await storage(`/assets/${id}/content`);
          if (!asset.ok) throw new HttpError(502, "A template asset is unavailable from storage");
          await route.fulfill({ contentType: asset.headers.get("content-type") ?? "application/octet-stream", body: await boundedBytes(asset, limits.maxBytes) });
        } catch (error) {
          assetFailure = error;
          await route.abort("failed").catch(() => {});
        }
      });
      const page = await context.newPage();
      const render = async (): Promise<HeadlessRenderResult> => {
        await page.goto(`${ORIGIN}/`);
        await page.waitForFunction(() => typeof globalThis.memegenHeadlessRender === "function");
        if (template.asset.kind === "font") throw new HttpError(400, "A font cannot be rendered as media");
        const request: HeadlessRenderRequest = { sourceAssetId: template.asset.id, kind: template.asset.kind, ...content, limits };
        return page.evaluate((input) => globalThis.memegenHeadlessRender(input), request);
      };
      let abort: (() => void) | undefined;
      let output: HeadlessRenderResult;
      try {
        signal.throwIfAborted();
        output = await Promise.race([
          render(),
          new Promise<never>((_, reject) => {
            abort = () => reject(new HttpError(504, "Media rendering timed out"));
            signal.addEventListener("abort", abort, { once: true });
          }),
        ]);
      } catch (error) {
        if (assetFailure) throw assetFailure;
        if (error instanceof HttpError) throw error;
        throw new HttpError(422, "Media rendering failed; check template media and configured upload limits");
      } finally {
        if (abort) signal.removeEventListener("abort", abort);
      }
      const data = Buffer.from(output.base64, "base64");
      if (data.byteLength > limits.maxBytes) throw new HttpError(413, "Rendered media exceeds the upload byte limit");
      const uploaded = await storage(`/internal/rendered/${ownerId}`, {
        method: "POST", headers: { "x-internal-token": internalToken, "content-type": "application/octet-stream" }, body: data,
      });
      if (!uploaded.ok) {
        await uploaded.body?.cancel();
        if (uploaded.status === 413 || uploaded.status === 422) throw new HttpError(uploaded.status, "Rendered media exceeds storage limits or is invalid");
        throw new HttpError(502, "Storage rejected rendered media; verify its internal token and availability");
      }
      const parsedAsset = renderedAssetSchema.safeParse(await storageJson(uploaded, 64 * 1024));
      if (!parsedAsset.success || parsedAsset.data.ownerId !== ownerId) throw new HttpError(502, "Storage returned invalid rendered asset metadata");
      return parsedAsset.data;
    } catch (error) {
      if (signal.aborted) throw new HttpError(504, "Media rendering timed out");
      throw error;
    } finally {
      clearTimeout(timer);
      controller.abort();
      try {
        await browser?.close();
      } finally {
        active--;
      }
    }
  };
}
