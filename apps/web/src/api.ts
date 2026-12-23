import { AI_KEY_HEADER, ASSETS_QUERY_MAX_LIMIT, assetContentPath } from "@memegen/shared";
import type {
  AiEdit,
  AiEditFields,
  AiImageFields,
  Asset,
  AuthConfig,
  ApiAccessIssued,
  ApiAccessStatus,
  Comment,
  CreateMemeInput,
  CreateStickerInput,
  CreateTemplateInput,
  GallerySort,
  HotTemplate,
  LeaderboardEntry,
  LeaderboardSort,
  Meme,
  Page,
  Period,
  Sticker,
  Template,
  TemplateCount,
  TemplateKind,
  TemplateDuplicate,
  TemplateDependents,
  TemplateUsage,
  Tag,
  TagKind,
  TagSort,
  UpdateMemeInput,
  UpdateTemplateInput,
  UploadLimits,
  User,
  UserProfile,
  UserSummary,
} from "@memegen/shared";

/** Insecure dev identity only; never read or sent until the server confirms dev authentication. */
const USER_COOKIE = "memegen.user";
const USER_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;
let sessionVersion = 0;
let authMode: AuthConfig["mode"] | null = null;

export function setAuthMode(mode: AuthConfig["mode"] | null): void {
  authMode = mode;
  sessionVersion++;
  if (mode === "oidc") writeCookie(USER_COOKIE, null);
}

function readCookie(name: string): string | null {
  const prefix = `${name}=`;
  const entry = document.cookie.split("; ").find((c) => c.startsWith(prefix));
  return entry === undefined ? null : decodeURIComponent(entry.slice(prefix.length));
}

/** `null` deletes the cookie. */
function writeCookie(name: string, value: string | null): void {
  const lifetime = value === null ? "max-age=0" : `max-age=${USER_COOKIE_MAX_AGE}`;
  document.cookie = `${name}=${encodeURIComponent(value ?? "")}; ${lifetime}; path=/; SameSite=Lax`;
}

export function storedUser(): User | null {
  if (authMode !== "dev") return null;
  try {
    const raw = readCookie(USER_COOKIE);
    if (!raw) return null;
    return JSON.parse(raw) as User;
  } catch {
    writeCookie(USER_COOKIE, null);
    return null;
  }
}

export function storeUser(user: User | null): void {
  sessionVersion++;
  if (authMode === "dev") writeCookie(USER_COOKIE, user ? JSON.stringify(user) : null);
}

let onSessionRejected: () => void = () => {};

/** Called when an API request rejects the current session; AuthProvider returns to the sign-in gate. */
export function setSessionRejectedHandler(handler: () => void): void {
  onSessionRejected = handler;
}

export class ApiError extends Error {
  readonly status: number;
  readonly details: string[];
  constructor(status: number, message: string, details: string[] = []) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

interface RequestOptions {
  method?: string;
  json?: unknown;
  body?: BodyInit;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  rejectSession?: boolean;
  cache?: RequestCache;
}

async function send(url: string, opts: RequestOptions = {}): Promise<Response> {
  const headers = new Headers(opts.headers);
  const user = storedUser();
  const version = sessionVersion;
  if (user) headers.set("X-User-Id", user.id);
  let body = opts.body;
  if (opts.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(opts.json);
  }
  const res = await fetch(url, { method: opts.method ?? "GET", headers, body, signal: opts.signal, cache: opts.cache });
  if (!res.ok) {
    // Version checks prevent a stale request from ending a newer session.
    if (res.status === 401 && opts.rejectSession !== false && version === sessionVersion
      && (authMode === "oidc" || (user && storedUser()?.id === user.id))) {
      storeUser(null);
      onSessionRejected();
    }
    let message = `${res.status} ${res.statusText}`;
    let details: string[] = [];
    try {
      const data = (await res.json()) as { error?: unknown; details?: unknown };
      if (typeof data.error === "string") message = data.error;
      // Server errors carry `details: string[]` (validation issues or cap violations).
      if (Array.isArray(data.details)) details = data.details.map(String);
    } catch {
      // non-JSON error body (e.g. proxy failure); keep the status text
    }
    throw new ApiError(res.status, message, details);
  }
  return res;
}

export async function request<T>(url: string, opts: RequestOptions = {}): Promise<T> {
  const res = await send(url, opts);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const getApiAccess = () => request<ApiAccessStatus>("/api/me/api-access", { cache: "no-store" });
export const createApiAccess = (name: string) => request<ApiAccessIssued>("/api/me/api-access", { method: "POST", json: { name }, cache: "no-store" });
export const deleteApiAccess = (id: string) => request<void>(`/api/me/api-access/${id}`, { method: "DELETE", cache: "no-store" });

function qs(params: Record<string, string | number | null | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== "") sp.set(k, String(v));
  const s = sp.toString();
  return s ? `?${s}` : "";
}

/** Offset paging for list calls; omitted fields take the server's defaults. */
export interface PageParams {
  offset?: number;
  limit?: number;
}

// ---- storage --------------------------------------------------------------

export function contentUrl(asset: Pick<Asset, "contentPath">): string {
  return `/storage${asset.contentPath}`;
}

/** Content URL for an asset known only by id (fonts, image layers). */
export const assetUrl = (assetId: string) => contentUrl({ contentPath: assetContentPath(assetId) });

export const getLimits = () => request<UploadLimits>("/storage/limits");

export const listFonts = () => request<Page<Asset>>(`/storage/assets${qs({ kind: "font", limit: ASSETS_QUERY_MAX_LIMIT })}`);

export const getAsset = (id: string) => request<Asset>(`/storage/assets/${encodeURIComponent(id)}`);

export function uploadAsset(file: Blob, filename: string, name?: string, signal?: AbortSignal): Promise<Asset> {
  const form = new FormData();
  form.append("file", file, filename);
  if (name) form.append("name", name);
  return request<Asset>("/storage/assets", { method: "POST", body: form, signal });
}

export async function fetchAssetBlob(asset: Asset, signal?: AbortSignal): Promise<Blob> {
  const res = await send(contentUrl(asset), { signal });
  const blob = await res.blob();
  // Keep the stored mime so decoders/exporters see the right type even if the server omits it.
  return blob.type ? blob : new Blob([blob], { type: asset.mime });
}

// ---- api ------------------------------------------------------------------

export async function getAuthConfig(): Promise<AuthConfig> {
  const config = await request<AuthConfig>("/api/auth/config", { cache: "no-store", rejectSession: false });
  if (!config || !((config.mode === "dev" && config.loginUrl === null)
    || (config.mode === "oidc" && config.loginUrl === "/api/auth/login"))) {
    throw new Error("The server returned an invalid authentication configuration. Contact your administrator.");
  }
  return config;
}

export const getAuthSession = () =>
  request<{ user: User | null }>("/api/auth/session", { cache: "no-store" });

export const deleteSession = () =>
  request<void>("/api/session", { method: "DELETE", rejectSession: false });

export const createSession = (username: string) =>
  request<{ user: User }>("/api/session", { method: "POST", json: { username } });

export const getMe = () => request<UserProfile>("/api/me");

export const getUser = (username: string) => request<UserProfile>(`/api/users/${encodeURIComponent(username)}`);

export const getUserMemes = (username: string, { offset, limit }: PageParams = {}) =>
  request<Page<Meme>>(`/api/users/${encodeURIComponent(username)}/memes${qs({ offset, limit })}`);

/** Templates the user added (variations included), newest first; their owner also sees unlisted ones. */
export const getUserTemplates = (username: string, { offset, limit }: PageParams = {}) =>
  request<Page<Template>>(`/api/users/${encodeURIComponent(username)}/templates${qs({ offset, limit })}`);

export const listTemplates = ({ q, tag, kind, offset, limit }: PageParams & { q?: string; tag?: string; kind?: TemplateKind } = {}) =>
  request<Page<Template>>(`/api/templates${qs({ q, tag, kind, offset, limit })}`);

export const countTemplates = () => request<TemplateCount>("/api/templates/count");

export const getTemplate = (id: string) => request<Template>(`/api/templates/${id}`);

/** Templates that already use an uploaded image: the same file, or (with template search on) one that looks alike. */
export const findTemplateDuplicates = (assetId: string) =>
  request<TemplateDuplicate[]>(`/api/templates/duplicates${qs({ assetId })}`);

export const getHotTemplates = (period: Period) => request<HotTemplate[]>(`/api/templates/hot${qs({ period })}`);

export const getTemplateUsage = (id: string, period: Period) =>
  request<TemplateUsage>(`/api/templates/${id}/usage${qs({ period })}`);

/** Fields that only change together: all of them, or none. */
type Together<T, K extends keyof T> = Omit<T, K> & (Required<Pick<T, K>> | { [P in K]?: never });

export const createTemplate = (input: CreateTemplateInput) =>
  request<Template>("/api/templates", { method: "POST", json: input });

/**
 * Owner or admin: rename and/or replace the defaults (text boxes, or a multi-panel template's panels together
 * with its re-rendered cover; pack images can be added, never removed). Existing memes keep their own content.
 */
export const updateTemplate = (id: string, changes: Together<UpdateTemplateInput, "panels" | "assetId">) =>
  request<Template>(`/api/templates/${id}`, { method: "PATCH", json: changes });

export const deleteTemplate = (id: string) => request<void>(`/api/templates/${id}`, { method: "DELETE" });

/** Replace this template's direct base/community tag associations, not its parent's tags. Admin only. */
export const replaceTemplateTags = (id: string, tags: string[]) =>
  request<Template>(`/api/templates/${id}/tags`, { method: "PUT", json: { tags } });

/** All posts and drafts using a template or its immediate variations, regardless of visibility. Admin only. */
export const getTemplateDependents = (id: string, { offset, limit }: PageParams = {}) =>
  request<TemplateDependents>(`/api/admin/templates/${id}/memes${qs({ offset, limit })}`);

export const deleteTemplateDependents = (id: string) =>
  request<void>(`/api/admin/templates/${id}/memes`, { method: "DELETE" });

export const listTags = ({ q, kind, sort, limit }: { q?: string; kind?: TagKind; sort?: TagSort; limit?: number } = {}) =>
  request<Tag[]>(`/api/tags${qs({ q, kind, sort, limit })}`);

export const getTag = (slug: string) => request<Tag>(`/api/tags/${encodeURIComponent(slug)}`);

/** The sticker library: most posted first, then most saved, then newest. */
export const listStickers = ({ offset, limit }: PageParams = {}) =>
  request<Page<Sticker>>(`/api/stickers${qs({ offset, limit })}`);

/** An uploaded PNG (≤ `STICKER_MAX_DIMENSION` each edge) becomes a sticker. */
export const createSticker = (input: CreateStickerInput) =>
  request<Sticker>("/api/stickers", { method: "POST", json: input });

export const createMeme = (input: CreateMemeInput) => request<Meme>("/api/memes", { method: "POST", json: input });

export const getMeme = (id: string) => request<Meme>(`/api/memes/${id}`);

export const updateMeme = (id: string, input: Together<UpdateMemeInput, "layers" | "panels" | "outputAssetId">) =>
  request<Meme>(`/api/memes/${id}`, { method: "PATCH", json: input });

export const postMeme = (id: string) => request<Meme>(`/api/memes/${id}/post`, { method: "POST" });

export const deleteMeme = (id: string) => request<void>(`/api/memes/${id}`, { method: "DELETE" });

export const voteMeme = (id: string, value: -1 | 0 | 1) =>
  request<Meme>(`/api/memes/${id}/vote`, { method: "PUT", json: { value } });

export const getGallery = ({ period, sort, tag, q, offset, limit }: PageParams & { period: Period; sort: GallerySort; tag?: string; q?: string }) =>
  request<Page<Meme>>(`/api/gallery${qs({ period, sort, tag, q, offset, limit })}`);

export const getLeaderboard = (by: LeaderboardSort) => request<LeaderboardEntry[]>(`/api/leaderboard${qs({ by })}`);

/** Users whose names contain `q`, with their public stats. */
export const searchUsers = ({ q, offset, limit }: PageParams & { q: string }) => request<Page<UserSummary>>(`/api/users${qs({ q, offset, limit })}`);

/** Recent activity: memes the signed-in user voted on (either way), newest vote first. */
export const getMyActivity = ({ offset, limit }: PageParams = {}) =>
  request<Page<Meme>>(`/api/me/activity${qs({ offset, limit })}`);

/** Memes the signed-in user starred, most recently starred first. */
export const getMyFavorites = ({ offset, limit }: PageParams = {}) =>
  request<Page<Meme>>(`/api/me/favorites${qs({ offset, limit })}`);

export const favoriteMeme = (id: string, favorite: boolean) =>
  request<Meme>(`/api/memes/${id}/favorite`, { method: "PUT", json: { favorite } });

export const listComments = (memeId: string, { offset, limit }: PageParams = {}) =>
  request<Page<Comment>>(`/api/memes/${memeId}/comments${qs({ offset, limit })}`);

export const createComment = (memeId: string, body: string, parentId: string | null = null) =>
  request<Comment>(`/api/memes/${memeId}/comments`, { method: "POST", json: { body, parentId } });

export const deleteComment = (id: string) => request<void>(`/api/comments/${id}`, { method: "DELETE" });

/**
 * The prompt and background image go to `provider` (its `model`, else the server's default) with the user's own
 * `apiKey` (forwarded, never stored); resolves to the generated image. Nothing is saved until the caller uploads it.
 */
export async function generateAiImage({ provider, prompt, model }: AiImageFields, image: Blob, apiKey: string, signal?: AbortSignal): Promise<Blob> {
  const form = new FormData();
  form.append("provider", provider);
  form.append("prompt", prompt);
  if (model) form.append("model", model);
  form.append("image", image, "background");
  const res = await send("/api/ai/images", { method: "POST", body: form, headers: { [AI_KEY_HEADER]: apiKey }, signal });
  return res.blob();
}

/**
 * A `quick-creator/2` request (the user's directions and the template's text boxes) and optionally the still image go
 * to `provider` with the user's own `apiKey`; resolves to the agent's checked actions.
 * Nothing is stored.
 */
export async function requestAiEdit(
  { provider, model, request }: AiEditFields,
  image: Blob | null,
  apiKey: string,
  signal?: AbortSignal,
): Promise<AiEdit> {
  const form = new FormData();
  form.append("provider", provider);
  if (model) form.append("model", model);
  form.append("request", JSON.stringify(request));
  if (image) form.append("image", image, "image");
  const res = await send("/api/ai/edit", { method: "POST", body: form, headers: { [AI_KEY_HEADER]: apiKey }, signal });
  return (await res.json()) as AiEdit;
}
