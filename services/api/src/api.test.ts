import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import {
  DEFAULT_LIMITS,
  newPanel,
  PANEL_FONT_SIZE_DEFAULT,
  newImageLayer,
  newTextLayer,
  type Comment,
  type HotTemplate,
  type LeaderboardEntry,
  type Meme,
  type Page,
  type Panel,
  type PanelLayout,
  type PanelSet,
  type Sticker,
  type Template,
  type Tag,
  type TemplateCount,
  type TemplateDependents,
  type TemplateUsage,
  type User,
  type UserProfile,
  type UserSummary,
} from "@memegen/shared";
import { config, findAssetRow, HeaderAuthProvider, HttpError, type Sql } from "@memegen/server-kit";
import { encodePng, freshTestDb } from "@memegen/server-kit/testing";
import { AssetStore, LocalStorageProvider, staticProviders } from "@memegen/storage";
import { createApiApp, type ApiApp } from "./app.ts";

let sql: Sql;
let dir: string;
let store: AssetStore;
let app: ApiApp;

before(async () => {
  sql = await freshTestDb();
  dir = await mkdtemp(join(tmpdir(), "memegen-api-"));
  store = new AssetStore(sql, staticProviders(new LocalStorageProvider(dir)), DEFAULT_LIMITS);
  app = createApiApp(sql, new HeaderAuthProvider(sql));
});

after(async () => {
  await sql.end();
  await rm(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await sql`truncate users, assets cascade`;
});

let pngCounter = 0;
/** Unique PNG (4x4 unless sized) so each upload is a distinct file. */
function png(width = 4, height = 4): Uint8Array {
  return encodePng(width, height, new Uint8Array(width * height * 3).fill(++pngCounter % 256));
}

async function call<T>(method: string, path: string, user: User | null, body?: unknown): Promise<{ status: number; body: T }> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (user) headers["x-user-id"] = user.id;
  const res = await app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: res.status === 204 ? (null as T) : ((await res.json()) as T) };
}

async function signIn(username: string): Promise<User> {
  return (await call<{ user: User }>("POST", "/api/session", null, { username })).body.user;
}

/** A fresh image uploaded by `owner`; returns its asset id. */
async function upload(owner: User, filename = "t.png"): Promise<string> {
  return (await store.upload({ data: png(), filename, ownerId: owner.id })).id;
}

/** A template (public unless `isPublic: false`) from a fresh image, owned by `owner`. */
async function makeTemplate(
  owner: User,
  {
    name = "Base",
    ...rest
  }: {
    name?: string;
    parentId?: string;
    isPublic?: boolean;
    tags?: string[];
    panels?: { layout: PanelLayout; packAssetIds: string[]; defaultPanels: Panel[] };
  } = {},
): Promise<Template> {
  const res = await call<Template>("POST", "/api/templates", owner, { name, assetId: await upload(owner), ...rest });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
}

/** A meme by `owner` (posted and public by default), from `templateId` or else a new template of theirs. */
async function makeMeme(
  owner: User,
  opts: { templateId?: string; title?: string; post?: boolean; visibility?: "public" | "unlisted"; tags?: string[]; panels?: PanelSet } = {},
): Promise<Meme> {
  const res = await call<Meme>("POST", "/api/memes", owner, {
    title: opts.title ?? "A meme",
    templateId: opts.templateId ?? (await makeTemplate(owner)).id,
    outputAssetId: await upload(owner, "o.png"),
    layers: opts.panels ? [] : [newTextLayer()],
    panels: opts.panels,
    visibility: opts.visibility ?? "public",
    post: opts.post ?? true,
    tags: opts.tags,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
}

async function setScore(memeId: string, score: number) {
  await sql`update memes set upvotes = ${Math.max(score, 0)}, downvotes = ${Math.max(-score, 0)} where id = ${memeId}`;
}

test("session is find-or-create by case-insensitive username", async () => {
  const a = await signIn("Alice");
  const b = await signIn("alice");
  assert.equal(a.id, b.id);
  assert.equal(b.username, "Alice");
});

test("the reserved memegen account can't sign in and authors templates inserted without an owner", async () => {
  assert.equal((await call("POST", "/api/session", null, { username: "MemeGen" })).status, 400);
  const alice = await signIn("alice");
  const [row] = await sql<{ id: string }[]>`
    insert into templates (name, asset_id, owner_id) values ('Builtin', ${await upload(alice)}, null) returning id`;
  const builtin = await call<Template>("GET", `/api/templates/${row!.id}`, null);
  assert.equal(builtin.body.owner.username, "memegen");
  assert.equal((await call("PATCH", `/api/templates/${row!.id}`, alice, { name: "Mine" })).status, 403);
});

test("stats: h-score and secret negative h-score over posted memes only", async () => {
  const alice = await signIn("alice");
  for (const score of [3, 3, 1, -2, -2, -2, 0]) await setScore((await makeMeme(alice)).id, score);
  await setScore((await makeMeme(alice, { post: false })).id, 50); // drafts don't count

  const pub = await call<{ stats: Record<string, number> }>("GET", "/api/users/alice", null);
  assert.deepEqual(pub.body.stats, { memeCount: 7, highScore: 3, hScore: 2 });
  assert.equal("negativeHScore" in pub.body.stats, false);

  const internal = await app.request("/internal/users/alice/stats", {
    headers: { "x-internal-token": config.internalToken },
  });
  assert.equal(((await internal.json()) as Record<string, number>).negativeHScore, 2);
});

test("h-score boundary: h memes with score exactly h", async () => {
  const bob = await signIn("bob");
  for (const score of [3, 3, 3, 2]) await setScore((await makeMeme(bob)).id, score);
  const res = await call<{ stats: { hScore: number } }>("GET", "/api/users/bob", null);
  assert.equal(res.body.stats.hScore, 3);
});

test("profiles count the public templates a user added, variations included", async () => {
  const alice = await signIn("alice");
  const base = await makeTemplate(alice);
  await makeTemplate(alice, { name: "Tweak", parentId: base.id });
  await makeTemplate(alice, { name: "Hidden", isPublic: false });
  await signIn("bob");

  const count = async (path: string, viewer: User | null) =>
    (await call<UserProfile>("GET", path, viewer)).body.templateCount;
  assert.equal(await count("/api/users/alice", null), 2);
  assert.equal(await count("/api/me", alice), 2);
  assert.equal(await count("/api/users/bob", null), 0);
});

test("a user's templates: variations included, newest first; unlisted ones listed only for their owner", async () => {
  const alice = await signIn("alice");
  const bob = await signIn("bob");
  const base = await makeTemplate(alice);
  const tweak = await makeTemplate(alice, { name: "Tweak", parentId: base.id });
  const hidden = await makeTemplate(alice, { name: "Hidden", isPublic: false });
  await makeTemplate(bob, { name: "Not hers" });

  const names = async (viewer: User | null) =>
    (await call<Page<Template>>("GET", "/api/users/alice/templates", viewer)).body.items.map((t) => t.name);
  assert.deepEqual(await names(alice), [hidden.name, tweak.name, base.name]);
  assert.deepEqual(await names(bob), [tweak.name, base.name]);
  assert.deepEqual(await names(null), [tweak.name, base.name]);
  assert.equal((await call("GET", "/api/users/nobody/templates", null)).status, 404);
});

test("leaderboard: posters only, ordered by the chosen stat with tie-breaks, public stats only", async () => {
  const alice = await signIn("alice");
  const bob = await signIn("bob");
  const carol = await signIn("carol");
  const dave = await signIn("dave");
  for (const score of [3, 3, 1, -1]) await setScore((await makeMeme(alice)).id, score);
  await setScore((await makeMeme(bob)).id, 10);
  for (const score of [2, 2, 0, 0, -3]) await setScore((await makeMeme(carol)).id, score);
  await setScore((await makeMeme(dave, { post: false })).id, 50); // drafts only: not on the board

  const board = async (by: string) => (await call<LeaderboardEntry[]>("GET", `/api/leaderboard?by=${by}`, null)).body;
  // hScore: alice and carol tie at 2; alice's higher high score breaks it.
  const byH = await board("hScore");
  assert.deepEqual(
    byH.map((e) => [e.rank, e.user.username, e.stats]),
    [
      [1, "alice", { memeCount: 4, highScore: 3, hScore: 2 }],
      [2, "carol", { memeCount: 5, highScore: 2, hScore: 2 }],
      [3, "bob", { memeCount: 1, highScore: 10, hScore: 1 }],
    ],
  );
  assert.equal(byH.some((e) => "negativeHScore" in e.stats), false);
  assert.deepEqual((await board("highScore")).map((e) => e.user.username), ["bob", "alice", "carol"]);
  assert.deepEqual((await board("memeCount")).map((e) => e.user.username), ["carol", "alice", "bob"]);
  assert.deepEqual((await board("hScore&limit=1")).map((e) => e.user.username), ["alice"]);
});

test("user search: names containing q, exact then prefix matches first, then by h-score; public stats, zeros before posting", async () => {
  const pal = await signIn("pal");
  const opal = await signIn("Opal");
  const palette = await signIn("palette");
  await signIn("bob");
  for (const score of [2, 2]) await setScore((await makeMeme(opal)).id, score);
  await setScore((await makeMeme(palette)).id, 1);
  await makeMeme(pal, { post: false });

  const search = async (query: string) => (await call<Page<UserSummary>>("GET", `/api/users?${query}`, null)).body;
  const found = await search("q=PAL");
  assert.deepEqual(
    found.items.map((u) => [u.username, u.stats]),
    [
      ["pal", { memeCount: 0, highScore: 0, hScore: 0 }],
      ["palette", { memeCount: 1, highScore: 1, hScore: 1 }],
      ["Opal", { memeCount: 2, highScore: 2, hScore: 2 }],
    ],
  );
  assert.equal(found.items.some((u) => "negativeHScore" in u.stats), false);
  assert.deepEqual(found.items[0]!.id, pal.id);
  // LIKE wildcards match literally; paging works as everywhere.
  assert.deepEqual((await search("q=p_l")).items, []);
  const first = await search("q=pal&limit=2");
  assert.deepEqual([first.items.map((u) => u.username), first.nextOffset], [["pal", "palette"], 2]);
  assert.deepEqual((await search("q=pal&offset=2")).items.map((u) => u.username), ["Opal"]);
});

test("templates allow exactly one level of variations", async () => {
  const alice = await signIn("alice");
  const parent = await makeTemplate(alice);
  const variation = await makeTemplate(alice, { name: "Tweak", parentId: parent.id });
  const nested = await call("POST", "/api/templates", alice, {
    name: "Nested",
    assetId: await upload(alice),
    parentId: variation.id,
  });
  assert.equal(nested.status, 400);

  const list = await call<Page<Template>>("GET", "/api/templates", null);
  assert.deepEqual(list.body.items.map((t) => [t.name, t.variations.map((v) => v.name)]), [["Base", ["Tweak"]]]);

  // The DB trigger also guards direct writes: a parent with variations can't become a variation.
  const other = await makeTemplate(alice, { name: "Other" });
  await assert.rejects(sql`update templates set parent_id = ${other.id} where id = ${parent.id}`, /has variations/);
});

test("template browsing: top-level templates newest first; the count matches what the viewer can browse", async () => {
  const alice = await signIn("alice");
  const bob = await signIn("bob");
  const old = await makeTemplate(alice, { name: "Aardvark" });
  const mid = await makeTemplate(alice, { name: "Zebra" });
  await makeTemplate(alice, { name: "Tweak", parentId: old.id });
  const hidden = await makeTemplate(alice, { name: "Mine", isPublic: false });
  for (const [id, hours] of [[old.id, 3], [mid.id, 2], [hidden.id, 1]] as const) {
    await sql`update templates set created_at = now() - ${hours + " hours"}::interval where id = ${id}`;
  }

  const names = async (viewer: User | null) =>
    (await call<Page<Template>>("GET", "/api/templates", viewer)).body.items.map((t) => t.name);
  const count = async (viewer: User | null) => (await call<TemplateCount>("GET", "/api/templates/count", viewer)).body.count;
  assert.deepEqual(await names(alice), ["Mine", "Zebra", "Aardvark"]);
  assert.deepEqual(await names(bob), ["Zebra", "Aardvark"]);
  assert.deepEqual([await count(alice), await count(bob), await count(null)], [3, 2, 2]);
});

test("unlisted memes and drafts open by link but stay out of public lists and social actions", async () => {
  const alice = await signIn("alice");
  const eve = await signIn("eve");
  const unlisted = await makeMeme(alice, { visibility: "unlisted" });
  const unlistedDraft = await makeMeme(alice, { visibility: "unlisted", post: false });
  const draft = await makeMeme(alice, { post: false });
  const pub = await makeMeme(alice);

  for (const viewer of [null, eve, alice]) {
    for (const meme of [unlisted, unlistedDraft, draft]) {
      const opened = await call<Meme>("GET", `/api/memes/${meme.id}`, viewer);
      assert.equal(opened.status, 200);
      assert.equal(opened.body.id, meme.id);
      assert.equal(opened.body.visibility, meme.visibility);
    }
  }
  for (const viewer of [null, eve]) {
    const gallery = await call<Page<Meme>>("GET", "/api/gallery?period=all", viewer);
    assert.deepEqual(gallery.body.items.map((m) => m.id), [pub.id]);
    const profile = await call<Page<Meme>>("GET", "/api/users/alice/memes", viewer);
    assert.deepEqual(profile.body.items.map((m) => m.id), [pub.id]);
  }
  const asOwner = await call<Page<Meme>>("GET", "/api/users/alice/memes", alice);
  assert.deepEqual(new Set(asOwner.body.items.map((m) => m.id)), new Set([unlisted.id, unlistedDraft.id, draft.id, pub.id]));
  for (const viewer of [eve, alice]) {
    assert.equal((await call("PUT", `/api/memes/${unlisted.id}/vote`, viewer, { value: 1 })).status, 400);
    assert.equal((await call("PUT", `/api/memes/${unlisted.id}/favorite`, viewer, { favorite: true })).status, 400);
    assert.equal((await call("POST", `/api/memes/${unlisted.id}/comments`, viewer, { body: "A comment" })).status, 400);
  }
  assert.equal((await call("PATCH", `/api/memes/${unlisted.id}`, eve, { title: "Not mine" })).status, 403);
  assert.equal((await call("DELETE", `/api/memes/${unlisted.id}`, eve)).status, 403);
});

test("unlisted templates and variations open by link without leaking into browse results", async () => {
  const alice = await signIn("alice");
  const bob = await signIn("bob");
  const listed = await makeTemplate(alice);
  const unlisted = await makeTemplate(alice, { name: "Unlisted", isPublic: false });
  const variation = await makeTemplate(alice, { name: "Unlisted variation", parentId: listed.id, isPublic: false });
  for (const viewer of [null, bob]) {
    for (const template of [unlisted, variation]) {
      const opened = await call<Template>("GET", `/api/templates/${template.id}`, viewer);
      assert.equal(opened.status, 200);
      assert.equal(opened.body.id, template.id);
      assert.equal(opened.body.isPublic, false);
    }
    const browsed = await call<Page<Template>>("GET", "/api/templates", viewer);
    assert.deepEqual(browsed.body.items.map((t) => t.id), [listed.id]);
    assert.deepEqual(browsed.body.items[0]!.variations, []);
    const root = await call<Template>("GET", `/api/templates/${listed.id}`, viewer);
    assert.deepEqual(root.body.variations, []);
  }
  const remix = await makeMeme(bob, { templateId: unlisted.id });
  assert.equal(remix.templateId, unlisted.id);
  assert.equal((await call("PATCH", `/api/templates/${unlisted.id}`, bob, { name: "Not mine" })).status, 403);
  assert.equal((await call("DELETE", `/api/templates/${unlisted.id}`, bob)).status, 403);
});

test("votes: one per user, switchable, removable; drafts can't be voted on", async () => {
  const alice = await signIn("alice");
  const bob = await signIn("bob");
  const meme = await makeMeme(alice);
  const vote = (u: User, value: number) => call<Meme>("PUT", `/api/memes/${meme.id}/vote`, u, { value });

  assert.deepEqual([meme.score, meme.myVote], [1, 1]); // posting cast the author's upvote
  assert.equal((await vote(bob, 1)).body.score, 2);
  assert.equal((await vote(bob, 1)).body.score, 2);
  const switched = (await vote(bob, -1)).body;
  assert.deepEqual([switched.upvotes, switched.downvotes, switched.myVote], [1, 1, -1]);
  assert.equal((await vote(alice, -1)).body.score, -2);
  const cleared = (await vote(bob, 0)).body;
  assert.deepEqual([cleared.score, cleared.myVote], [-1, 0]);

  const draft = await makeMeme(alice, { post: false });
  assert.equal((await call("PUT", `/api/memes/${draft.id}/vote`, bob, { value: 1 })).status, 400);
});

test("posting casts the author's upvote once, only when the meme is listed", async () => {
  const alice = await signIn("alice");
  const draft = await makeMeme(alice, { post: false });
  assert.deepEqual([draft.upvotes, draft.myVote], [0, 0]);

  const post = (id: string) => call<Meme>("POST", `/api/memes/${id}/post`, alice);
  const posted = (await post(draft.id)).body;
  assert.deepEqual([posted.upvotes, posted.myVote], [1, 1]);
  // Taking it back sticks: posting again changes nothing.
  await call("PUT", `/api/memes/${draft.id}/vote`, alice, { value: 0 });
  const again = (await post(draft.id)).body;
  assert.deepEqual([again.upvotes, again.myVote], [0, 0]);

  // An unlisted meme isn't listed, so it takes no votes, the author's included: posted at creation or later.
  const unlistedDraft = await makeMeme(alice, { visibility: "unlisted", post: false });
  for (const unlisted of [await makeMeme(alice, { visibility: "unlisted" }), (await post(unlistedDraft.id)).body]) {
    assert.deepEqual([unlisted.upvotes, unlisted.myVote], [0, 0]);
  }
});

test("recent activity: liked and disliked memes together, newest vote first, only memes still visible", async () => {
  const alice = await signIn("alice");
  const bob = await signIn("bob");
  const older = await makeMeme(alice);
  const newer = await makeMeme(alice);
  const hidden = await makeMeme(alice);
  const disliked = await makeMeme(alice);
  const own = await makeMeme(bob);
  await makeMeme(alice); // never voted on: not activity
  const vote = (memeId: string, value: number) => call("PUT", `/api/memes/${memeId}/vote`, bob, { value });
  for (const m of [older, newer, hidden, own]) await vote(m.id, 1);
  await vote(disliked.id, -1);
  for (const [memeId, hours] of [[older.id, 4], [disliked.id, 3], [own.id, 2], [newer.id, 1]] as const) {
    await sql`update votes set created_at = now() - ${hours + " hours"}::interval where meme_id = ${memeId}`;
  }
  await call("PATCH", `/api/memes/${hidden.id}`, alice, { visibility: "unlisted" });

  const activity = (await call<Page<Meme>>("GET", "/api/me/activity", bob)).body.items;
  assert.deepEqual(
    activity.map((m) => [m.id, m.myVote]),
    [
      [newer.id, 1],
      [own.id, 1],
      [disliked.id, -1],
      [older.id, 1],
    ],
  );
  assert.equal((await call("GET", "/api/me/activity", null)).status, 401);
});

test("favorites: star and unstar posted public memes; newest first; separate from votes", async () => {
  const alice = await signIn("alice");
  const bob = await signIn("bob");
  const first = await makeMeme(alice);
  const second = await makeMeme(alice);
  const draft = await makeMeme(alice, { post: false });
  const star = (memeId: string, favorite: boolean) => call<Meme>("PUT", `/api/memes/${memeId}/favorite`, bob, { favorite });

  const starred = await star(first.id, true);
  assert.deepEqual([starred.status, starred.body.favorited, starred.body.myVote], [200, true, 0]);
  assert.equal((await star(first.id, true)).status, 200); // idempotent
  await star(second.id, true);
  await sql`update favorites set created_at = now() - interval '1 hour' where meme_id = ${first.id}`;
  assert.equal((await call("PUT", `/api/memes/${draft.id}/favorite`, alice, { favorite: true })).status, 400);

  const favorites = async () => (await call<Page<Meme>>("GET", "/api/me/favorites", bob)).body.items.map((m) => m.id);
  assert.deepEqual(await favorites(), [second.id, first.id]);
  assert.equal((await call<Meme>("GET", `/api/memes/${first.id}`, alice)).body.favorited, false); // per viewer

  await star(second.id, false);
  assert.deepEqual(await favorites(), [first.id]);
  assert.equal((await call("GET", "/api/me/favorites", null)).status, 401);
  assert.equal((await call("PUT", `/api/memes/${first.id}/favorite`, null, { favorite: true })).status, 401);
});

test("gallery: period windows by post time, best sorts by score", async () => {
  const alice = await signIn("alice");
  const recentLow = await makeMeme(alice);
  const recentHigh = await makeMeme(alice);
  const lastWeek = await makeMeme(alice);
  await setScore(recentLow.id, 1);
  await setScore(recentHigh.id, 5);
  await setScore(lastWeek.id, 100);
  await sql`update memes set posted_at = now() - interval '3 days' where id = ${lastWeek.id}`;

  const ids = async (q: string) => (await call<Page<Meme>>("GET", `/api/gallery?${q}`, null)).body.items.map((m) => m.id);
  assert.deepEqual(await ids("period=day&sort=best"), [recentHigh.id, recentLow.id]);
  assert.deepEqual(await ids("period=week&sort=best"), [lastWeek.id, recentHigh.id, recentLow.id]);
  assert.deepEqual(await ids("period=week&sort=new"), [recentHigh.id, recentLow.id, lastWeek.id]);
});

test("memes need a title, an existing template, and an output uploaded by the author", async () => {
  const alice = await signIn("alice");
  const eve = await signIn("eve");
  const template = await makeTemplate(alice);
  const aliceOutput = await upload(alice, "o.png");
  const eveOutput = await upload(eve, "o.png");
  const create = (body: Record<string, unknown>) => call<Meme>("POST", "/api/memes", eve, { title: "A meme", layers: [], ...body });
  assert.equal((await create({ templateId: template.id, outputAssetId: aliceOutput })).status, 403);
  assert.equal((await create({ outputAssetId: eveOutput })).status, 400); // no template
  assert.equal((await create({ sourceAssetId: eveOutput, outputAssetId: eveOutput })).status, 400);
  assert.equal((await create({ templateId: crypto.randomUUID(), outputAssetId: eveOutput })).status, 404);
  for (const title of [undefined, "", "   "]) {
    assert.equal((await create({ title, templateId: template.id, outputAssetId: eveOutput })).status, 400, `title ${JSON.stringify(title)}`);
  }
  const made = await create({ templateId: template.id, outputAssetId: eveOutput });
  assert.equal(made.status, 201);
  // A title can change but not be cleared.
  assert.equal((await call("PATCH", `/api/memes/${made.body.id}`, eve, { title: " " })).status, 400);
  assert.equal((await call<Meme>("PATCH", `/api/memes/${made.body.id}`, eve, { title: "Renamed" })).body.title, "Renamed");

  // A template in use can't be deleted (nor can its parent, which would take the variation with it).
  assert.equal((await call("DELETE", `/api/templates/${template.id}`, alice)).status, 409);
  const unused = await makeTemplate(alice, { name: "Unused" });
  assert.equal((await call("DELETE", `/api/templates/${unused.id}`, alice)).status, 204);
});

test("image layers: stored in order with text layers, need an existing still image, and pin it in storage", async () => {
  const alice = await signIn("alice");
  const template = await makeTemplate(alice);
  const sticker = await upload(alice);
  const layers = [newTextLayer({ text: "top" }), newImageLayer(sticker, { width: 0.4 }), newTextLayer({ text: "bottom" })];
  const create = async (body: Record<string, unknown>) =>
    call<Meme>("POST", "/api/memes", alice, { title: "Layered", templateId: template.id, outputAssetId: await upload(alice, "o.png"), ...body });
  const made = await create({ layers });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.deepEqual(made.body.layers, layers);
  assert.deepEqual((await call<Meme>("GET", `/api/memes/${made.body.id}`, null)).body.layers, layers);

  const animated = await upload(alice);
  await sql`update assets set kind = 'gif' where id = ${animated}`;
  assert.equal((await create({ layers: [newImageLayer(crypto.randomUUID())] })).status, 400);
  assert.equal((await create({ layers: [newImageLayer(animated)] })).status, 400);
  const badEdit = await call("PATCH", `/api/memes/${made.body.id}`, alice, {
    layers: [newImageLayer(animated)],
    outputAssetId: made.body.outputAsset.id,
  });
  assert.equal(badEdit.status, 400);
  assert.deepEqual((await call<Meme>("GET", `/api/memes/${made.body.id}`, null)).body.layers, layers);

  const defaults = [newImageLayer(sticker), newTextLayer()];
  const withImage = await call<Template>("POST", "/api/templates", alice, { name: "Sticker", assetId: await upload(alice), defaultLayers: defaults });
  assert.equal(withImage.status, 201, JSON.stringify(withImage.body));
  assert.deepEqual(withImage.body.defaultLayers, defaults);
  const badDefaults = await call("PATCH", `/api/templates/${template.id}`, alice, { defaultLayers: [newImageLayer(animated)] });
  assert.equal(badDefaults.status, 400);

  // An image only a layer uses is still in use: by the meme, and (once the meme is gone) by a template's defaults.
  const inUse = (err: unknown) => err instanceof HttpError && err.status === 409;
  await assert.rejects(store.delete((await findAssetRow(sql, sticker))!), inUse);
  assert.equal((await call("DELETE", `/api/memes/${made.body.id}`, alice)).status, 204);
  await assert.rejects(store.delete((await findAssetRow(sql, sticker))!), inUse);
  assert.equal((await call("DELETE", `/api/templates/${withImage.body.id}`, alice)).status, 204);
  await store.delete((await findAssetRow(sql, sticker))!);
});

test("stickers: your own PNG up to 512x512 joins the library; bigger, reused, or someone else's is refused", async () => {
  const alice = await signIn("alice");
  const bob = await signIn("bob");
  const sized = async (owner: User, width: number, height: number) =>
    (await store.upload({ data: png(width, height), filename: "s.png", ownerId: owner.id })).id;

  const edge = await sized(alice, 512, 512);
  const made = await call<Sticker>("POST", "/api/stickers", alice, { name: "Deal with it", assetId: edge });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.deepEqual([made.body.name, made.body.owner.username, made.body.asset.id], ["Deal with it", "alice", edge]);

  const tall = await call<{ details: string[] }>("POST", "/api/stickers", alice, { name: "Tall", assetId: await sized(alice, 100, 513) });
  assert.equal(tall.status, 422);
  assert.deepEqual(tall.body.details, ["sticker is 100x513, max is 512x512"]);
  assert.equal((await call("POST", "/api/stickers", alice, { name: "Again", assetId: edge })).status, 409);
  assert.equal((await call("POST", "/api/stickers", bob, { name: "Mine", assetId: await sized(alice, 8, 8) })).status, 403);
  assert.equal((await call("POST", "/api/stickers", null, { name: "Anon", assetId: await sized(alice, 8, 8) })).status, 401);

  // Anyone can list the library (unused ones newest first); built-ins (no owner) belong to `memegen`.
  await sql`insert into stickers (name, asset_id) values ('Builtin', ${await sized(bob, 16, 16)})`;
  const list = await call<Page<Sticker>>("GET", "/api/stickers", null);
  assert.deepEqual(
    list.body.items.map((s) => [s.name, s.owner.username]),
    [
      ["Builtin", "memegen"],
      ["Deal with it", "alice"],
    ],
  );

  // Storage keeps a sticker's image.
  await assert.rejects(store.delete((await findAssetRow(sql, edge))!), (err) => err instanceof HttpError && err.status === 409);
});

test("sticker usage: saves and posts count once per meme however often it places a sticker; the library ranks by it", async () => {
  const alice = await signIn("alice");
  const sticker = async (name: string) =>
    (await call<Sticker>("POST", "/api/stickers", alice, { name, assetId: await upload(alice) })).body;
  const popular = await sticker("Popular");
  const saved = await sticker("Saved");
  const fresh = await sticker("Fresh"); // newest, never used
  const template = await makeTemplate(alice);
  const meme = async (stickers: Sticker[], post: boolean) => {
    const res = await call<Meme>("POST", "/api/memes", alice, {
      title: "Sticker meme",
      templateId: template.id,
      outputAssetId: await upload(alice, "o.png"),
      layers: stickers.map((s) => newImageLayer(s.asset.id)),
      visibility: "public",
      post,
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body;
  };
  const counts = async () =>
    (await call<Page<Sticker>>("GET", "/api/stickers", null)).body.items.map((s) => [s.name, s.useCount, s.savedCount]);

  // Placed three times in one posted meme: one save, one post.
  await meme([popular, popular, popular], true);
  // A draft counts as saved, not posted.
  const draft = await meme([saved], false);
  assert.deepEqual(await counts(), [
    ["Popular", 1, 1],
    ["Saved", 0, 1],
    ["Fresh", 0, 0],
  ]);

  // Posting the draft, then adding a sticker to it afterwards, both count; re-saving the same layers doesn't.
  assert.equal((await call("POST", `/api/memes/${draft.id}/post`, alice)).status, 200);
  const layers = [newImageLayer(saved.asset.id), newImageLayer(fresh.asset.id), newImageLayer(fresh.asset.id)];
  for (let i = 0; i < 2; i++) {
    const patch = await call("PATCH", `/api/memes/${draft.id}`, alice, { layers, outputAssetId: await upload(alice, "o.png") });
    assert.equal(patch.status, 200, JSON.stringify(patch.body));
  }
  await meme([saved], true);
  // Ties (Popular and Fresh: one post and one save each) go newest first.
  assert.deepEqual(await counts(), [
    ["Saved", 2, 2],
    ["Fresh", 1, 1],
    ["Popular", 1, 1],
  ]);
});

test("multi-panel templates: an ordered still-image pack; memes must fill panels from it", async () => {
  const alice = await signIn("alice");
  const pack = [await upload(alice), await upload(alice), await upload(alice)];
  const defaultPanels = [newPanel(pack[2]!, "small"), newPanel(pack[0]!, "big")];
  const template = await makeTemplate(alice, { name: "Brain", panels: { layout: "vertical", packAssetIds: pack, defaultPanels } });
  assert.deepEqual(template.defaultLayers, []);
  assert.equal(template.panels?.layout, "vertical");
  // Omitted style fields default to the grid on, unmirrored, and the default caption size.
  assert.equal(template.panels?.grid, true);
  assert.equal(template.panels?.mirror, false);
  assert.equal(template.panels?.fontSize, PANEL_FONT_SIZE_DEFAULT);
  assert.deepEqual(template.panels?.pack.map((a) => a.id), pack);
  assert.deepEqual(template.panels?.defaultPanels, defaultPanels);
  const plain = await makeTemplate(alice, { name: "Plain" });
  assert.equal(plain.panels, null);

  const stranger = await upload(alice);
  const missing = crypto.randomUUID();
  for (const [packAssetIds, panel] of [[pack, stranger], [[missing], missing]] as const) {
    const bad = await call("POST", "/api/templates", alice, {
      name: "Bad",
      assetId: pack[0],
      panels: { layout: "vertical", packAssetIds, defaultPanels: [newPanel(panel)] },
    });
    assert.equal(bad.status, 400, JSON.stringify(bad.body));
  }

  const panels: PanelSet = {
    layout: "horizontal",
    grid: false,
    mirror: true,
    fontSize: 0.2,
    panels: [newPanel(pack[1]!, "a"), newPanel(pack[1]!, "b")],
  };
  const meme = await makeMeme(alice, { templateId: template.id, panels });
  assert.deepEqual(meme.panels, panels);
  assert.deepEqual(meme.layers, []);
  assert.deepEqual((await call<Meme>("GET", `/api/memes/${meme.id}`, null)).body.panels, panels);
  assert.equal((await makeMeme(alice)).panels, null);

  const createMeme = (templateId: string, body: Record<string, unknown>) =>
    call("POST", "/api/memes", alice, { title: "Panel meme", templateId, outputAssetId: pack[0], layers: [], ...body });
  assert.equal((await createMeme(template.id, {})).status, 400); // panels required
  assert.equal((await createMeme(template.id, { panels: { layout: "vertical", panels: [newPanel(stranger)] } })).status, 400);
  assert.equal((await createMeme(plain.id, { panels })).status, 400);
  assert.equal((await createMeme(template.id, { panels: { ...panels, fontSize: 0.5 } })).status, 400); // past PANEL_FONT_SIZE_MAX

  const edit = (body: Record<string, unknown>) =>
    call<Meme>("PATCH", `/api/memes/${meme.id}`, alice, { layers: [], outputAssetId: meme.outputAsset.id, ...body });
  assert.equal((await edit({})).status, 400);
  assert.equal((await edit({ panels: { layout: "vertical", panels: [newPanel(stranger)] } })).status, 400);
  const edited: PanelSet = { layout: "vertical", grid: true, mirror: false, fontSize: 0.05, panels: [newPanel(pack[2]!, "c")] };
  const patched = await edit({ panels: edited });
  assert.equal(patched.status, 200, JSON.stringify(patched.body));
  assert.deepEqual(patched.body.panels, edited);

  // Pack images, even ones no meme uses yet, can't be deleted from storage under the template.
  await assert.rejects(store.delete((await findAssetRow(sql, pack[1]!))!), (err) => err instanceof HttpError && err.status === 409);
});

test("multi-panel template edits: the pack grows and reorders but never loses images", async () => {
  const alice = await signIn("alice");
  const pack = [await upload(alice), await upload(alice)];
  const template = await makeTemplate(alice, {
    panels: { layout: "vertical", packAssetIds: pack, defaultPanels: [newPanel(pack[0]!)] },
  });
  const added = await upload(alice);
  const cover = await upload(alice);
  const patch = (id: string, body: Record<string, unknown>) => call<Template>("PATCH", `/api/templates/${id}`, alice, body);

  const defaultPanels = [newPanel(added, "new"), newPanel(pack[1]!, "old")];
  const grown = await patch(template.id, {
    assetId: cover,
    panels: { layout: "horizontal", grid: false, mirror: true, fontSize: 0.25, packAssetIds: [added, pack[1], pack[0]], defaultPanels },
  });
  assert.equal(grown.status, 200, JSON.stringify(grown.body));
  assert.equal(grown.body.asset.id, cover);
  assert.equal(grown.body.panels?.layout, "horizontal");
  assert.equal(grown.body.panels?.grid, false);
  assert.equal(grown.body.panels?.mirror, true);
  assert.equal(grown.body.panels?.fontSize, 0.25);
  assert.deepEqual(grown.body.panels?.pack.map((a) => a.id), [added, pack[1], pack[0]]);
  assert.deepEqual(grown.body.panels?.defaultPanels, defaultPanels);

  const dropped = await patch(template.id, {
    assetId: cover,
    panels: { layout: "horizontal", packAssetIds: [added, pack[1]], defaultPanels },
  });
  assert.equal(dropped.status, 400);
  assert.deepEqual((await call<Template>("GET", `/api/templates/${template.id}`, null)).body.panels?.pack.length, 3);
  assert.equal((await patch(template.id, { defaultLayers: [newTextLayer()] })).status, 400);

  const plain = await makeTemplate(alice, { name: "Plain" });
  const onPlain = await patch(plain.id, {
    assetId: cover,
    panels: { layout: "vertical", packAssetIds: [added], defaultPanels: [newPanel(added)] },
  });
  assert.equal(onPlain.status, 400);
});

test("templates are classified by kind at creation, keep it on edit, and the list filters by it", async () => {
  const alice = await signIn("alice");
  const single = await makeTemplate(alice, { name: "Kind single" });
  const pack = [await upload(alice)];
  const multi = await makeTemplate(alice, {
    name: "Kind multi",
    panels: { layout: "vertical", packAssetIds: pack, defaultPanels: [newPanel(pack[0]!)] },
  });
  // GIFs and videos share the animated editor; the API tests can only make PNGs, so mark one as a GIF.
  const animated = await upload(alice);
  await sql`update assets set kind = 'gif' where id = ${animated}`;
  const gif = (await call<Template>("POST", "/api/templates", alice, { name: "Kind gif", assetId: animated })).body;
  assert.deepEqual([single.kind, multi.kind, gif.kind], ["single", "multi", "gif"]);

  // A multi-panel template's cover is an image, yet it stays multi when edited.
  const edited = await call<Template>("PATCH", `/api/templates/${multi.id}`, alice, {
    assetId: await upload(alice),
    panels: { layout: "horizontal", packAssetIds: pack, defaultPanels: [newPanel(pack[0]!)] },
  });
  assert.equal(edited.body.kind, "multi");

  const names = async (kind?: string) =>
    (await call<Page<Template>>("GET", `/api/templates?q=Kind${kind ? `&kind=${kind}` : ""}`, alice)).body.items.map((t) => t.name);
  assert.deepEqual(await names(), ["Kind gif", "Kind multi", "Kind single"]);
  assert.deepEqual(await names("single"), ["Kind single"]);
  assert.deepEqual(await names("multi"), ["Kind multi"]);
  assert.deepEqual(await names("gif"), ["Kind gif"]);
  assert.equal((await call("GET", "/api/templates?kind=video", alice)).status, 400);
});

test("template usage: variations roll up to the parent, history survives deletion, windows apply", async () => {
  const alice = await signIn("alice");
  const base = await makeTemplate(alice);
  const tweak = await makeTemplate(alice, { name: "Tweak", parentId: base.id });
  const cold = await makeTemplate(alice, { name: "Cold" });

  await makeMeme(alice, { templateId: base.id });
  const fromVariation = await makeMeme(alice, { templateId: tweak.id, post: false });
  await makeMeme(alice, { templateId: tweak.id, post: false });
  const old = await makeMeme(alice, { templateId: cold.id });
  await sql`update template_uses set created_at = now() - interval '20 days' where meme_id = ${old.id}`;

  // Posting later records a 'posted' use; deleting the meme keeps its history.
  await call("POST", `/api/memes/${fromVariation.id}/post`, alice);
  await call("DELETE", `/api/memes/${fromVariation.id}`, alice);

  const hot = await call<HotTemplate[]>("GET", "/api/templates/hot?period=week", null);
  assert.deepEqual(hot.body.map((h) => [h.template.name, h.uses, h.posts]), [["Base", 3, 2]]);
  const month = await call<HotTemplate[]>("GET", "/api/templates/hot?period=month", null);
  assert.deepEqual(month.body.map((h) => h.template.name), ["Base", "Cold"]);

  const detail = (await call<Template>("GET", `/api/templates/${base.id}`, null)).body;
  assert.equal(detail.useCount, 3);
  assert.equal(detail.variations[0]!.useCount, 2);

  const usage = (await call<TemplateUsage>("GET", `/api/templates/${base.id}/usage?period=week`, null)).body;
  assert.equal(usage.bucket, "day");
  assert.equal(usage.points.length, 8);
  assert.deepEqual(usage.points.at(-1)!, { at: usage.points.at(-1)!.at, uses: 3, posts: 2 });
});

test("tags: normalized, inherited from templates (and variations), filter templates and gallery", async () => {
  const alice = await signIn("alice");
  const bob = await signIn("bob");
  const team = await call<Tag>("POST", "/api/tags", alice, { name: "Google Memes!", kind: "team" });
  assert.deepEqual([team.status, team.body.slug, team.body.kind], [201, "google-memes", "team"]);
  assert.equal((await call("POST", "/api/tags", alice, { name: "google memes" })).status, 409);

  const base = await makeTemplate(alice);
  const variation = await makeTemplate(alice, { name: "Scene", parentId: base.id, tags: ["Movie", "movie", "Brand New"] });
  assert.deepEqual(variation.tags, ["brand-new", "movie"]);
  const plain = await makeTemplate(alice, { name: "Plain" });

  const fromScene = await makeMeme(alice, { templateId: variation.id });
  const teamMeme = await makeMeme(alice, { templateId: plain.id, tags: ["google-memes"] });
  await makeMeme(alice, { templateId: variation.id, visibility: "unlisted" });
  assert.deepEqual(fromScene.tags, []);
  assert.deepEqual(teamMeme.tags, ["google-memes"]);

  const galleryIds = async (tag: string) =>
    (await call<Page<Meme>>("GET", `/api/gallery?period=all&tag=${tag}`, null)).body.items.map((m) => m.id);
  assert.deepEqual(await galleryIds("movie"), [fromScene.id]);
  assert.deepEqual(await galleryIds("google-memes"), [teamMeme.id]);

  const templates = await call<Page<Template>>("GET", "/api/templates?tag=movie", null);
  assert.deepEqual(templates.body.items.map((t) => t.name), ["Base"]);

  const movie = (await call<Tag>("GET", "/api/tags/movie", null)).body;
  assert.deepEqual([movie.templateCount, movie.memeCount], [1, 1]);
  const teamTags = await call<Tag[]>("GET", "/api/tags?kind=team", null);
  assert.deepEqual(teamTags.body.map((t) => t.slug), ["google-memes"]);
  // A query with no letters or digits has an empty slug: it matches by name only, not every tag.
  assert.deepEqual((await call<Tag[]>("GET", "/api/tags?q=!", null)).body.map((t) => t.slug), ["google-memes"]);
  assert.deepEqual((await call<Tag[]>("GET", "/api/tags?q=!!", null)).body, []);

  // Creation tags are base tags; anyone signed in adds more on top, and base tags stay base.
  assert.deepEqual([variation.baseTags, plain.baseTags], [["brand-new", "movie"], []]);
  const added = await call<Template>("POST", `/api/templates/${variation.id}/tags`, bob, { tags: ["Oldschool", "movie"] });
  assert.equal(added.status, 200);
  assert.deepEqual(added.body.tags, ["brand-new", "movie", "oldschool"]);
  assert.deepEqual(added.body.baseTags, ["brand-new", "movie"]);
  const again = (await call<Template>("GET", `/api/templates/${variation.id}`, null)).body;
  assert.deepEqual([again.tags, again.baseTags], [added.body.tags, added.body.baseTags]);
  assert.equal((await call("POST", `/api/templates/${plain.id}/tags`, bob, { tags: ["!!!"] })).status, 400);
  assert.equal((await call("POST", `/api/templates/${plain.id}/tags`, null, { tags: ["x"] })).status, 401);
});

test("tags by memes: only meme use counts (not templates); tags on no meme are left out", async () => {
  const alice = await signIn("alice");
  for (const name of ["A", "B", "C"]) await makeTemplate(alice, { name, tags: ["trend-templated"] });
  const plain = await makeTemplate(alice, { name: "Untagged" });
  for (const tag of ["trend-memed", "trend-memed", "trend-once"]) await makeMeme(alice, { templateId: plain.id, tags: [tag] });
  const slugs = async (sort: string) => (await call<Tag[]>("GET", `/api/tags?q=trend&sort=${sort}`, null)).body.map((t) => t.slug);
  assert.deepEqual(await slugs("uses"), ["trend-templated", "trend-memed", "trend-once"]);
  assert.deepEqual(await slugs("memes"), ["trend-memed", "trend-once"]);
  assert.equal((await call("GET", "/api/tags?sort=hot", null)).status, 400);
});

test("gallery search: title, template or parent template name, own or template tags, author; listed memes only", async () => {
  const alice = await signIn("alice");
  const bob = await signIn("bob");
  const base = await makeTemplate(alice, { name: "Distracted Boyfriend" });
  const tweak = await makeTemplate(alice, { name: "Scene", parentId: base.id, tags: ["Movie"] });
  const fromBase = await makeMeme(alice, { templateId: base.id, title: "monday" });
  const fromTweak = await makeMeme(bob, { templateId: tweak.id, title: "tuesday", tags: ["work-life"] });
  await makeMeme(alice, { templateId: base.id, title: "hidden", visibility: "unlisted" });
  await makeMeme(alice, { templateId: base.id, title: "draft", post: false });

  const search = async (q: string) =>
    (await call<Page<Meme>>("GET", `/api/gallery?period=all&sort=new&q=${encodeURIComponent(q)}`, null)).body.items
      .map((m) => m.id)
      .sort();
  const both = [fromBase.id, fromTweak.id].sort();
  assert.deepEqual(await search("distracted"), both); // the variation's meme matches its parent's name
  assert.deepEqual(await search("scene"), [fromTweak.id]);
  assert.deepEqual(await search("MONDAY"), [fromBase.id]);
  assert.deepEqual(await search("movie"), [fromTweak.id]); // template tag, not on the meme itself
  assert.deepEqual(await search("work life"), [fromTweak.id]); // own tag, matched by slug
  assert.deepEqual(await search("bob"), [fromTweak.id]);
  assert.deepEqual(await search("100%"), []); // LIKE wildcards are literal
  assert.deepEqual(await search("nothing-matches"), []);
});

test("comments: one level of replies on posted public memes, author or meme owner deletes, with placeholders", async () => {
  const alice = await signIn("alice");
  const bob = await signIn("bob");
  const carol = await signIn("carol");
  const meme = await makeMeme(alice);
  const post = (u: User | null, body: Record<string, unknown>, memeId = meme.id) =>
    call<Comment>("POST", `/api/memes/${memeId}/comments`, u, body);

  const top = await post(bob, { body: "  first!  " });
  assert.equal(top.status, 201);
  assert.deepEqual(
    [top.body.body, top.body.parentId, top.body.author.username, top.body.deleted],
    ["first!", null, "bob", false],
  );
  const reply = await post(alice, { body: "thanks", parentId: top.body.id });
  assert.deepEqual([reply.status, reply.body.parentId], [201, top.body.id]);
  assert.equal((await post(bob, { body: "nested", parentId: reply.body.id })).status, 400);
  const elsewhere = (await post(bob, { body: "elsewhere" }, (await makeMeme(alice)).id)).body;
  assert.equal((await post(bob, { body: "cross-meme", parentId: elsewhere.id })).status, 400);
  assert.equal((await post(bob, { body: "early" }, (await makeMeme(alice, { post: false })).id)).status, 400);
  assert.equal((await post(null, { body: "anon" })).status, 401);
  const second = (await post(alice, { body: "second" })).body;

  const list = async () => (await call<Page<Comment>>("GET", `/api/memes/${meme.id}/comments`, null)).body.items;
  const commentCount = async () => (await call<Meme>("GET", `/api/memes/${meme.id}`, null)).body.commentCount;
  assert.deepEqual(
    (await list()).map((c) => [c.body, c.replies.map((r) => r.body)]),
    [["first!", ["thanks"]], ["second", []]],
  );
  assert.equal(await commentCount(), 3);

  // Neither author nor meme owner.
  assert.equal((await call("DELETE", `/api/comments/${top.body.id}`, carol)).status, 403);
  assert.equal((await call("DELETE", `/api/comments/${reply.body.id}`, bob)).status, 403);
  // The meme's owner may delete bob's comment; it has a reply, so it stays as a placeholder.
  assert.equal((await call("DELETE", `/api/comments/${top.body.id}`, alice)).status, 204);
  const [placeholder] = await list();
  assert.deepEqual(
    [placeholder!.id, placeholder!.deleted, placeholder!.body, placeholder!.replies.map((r) => r.id)],
    [top.body.id, true, "", [reply.body.id]],
  );
  assert.equal(await commentCount(), 2);
  // Its last reply goes, and the placeholder goes with it.
  assert.equal((await call("DELETE", `/api/comments/${reply.body.id}`, alice)).status, 204);
  assert.deepEqual((await list()).map((c) => c.id), [second.id]);
  assert.equal(await commentCount(), 1);
  assert.equal((await call("DELETE", `/api/comments/${top.body.id}`, bob)).status, 404);
});

/** Fail a late database write without replacing the domain implementation under test. */
async function rejectingWrites(table: "template_tags" | "meme_tags" | "votes", run: () => Promise<void>): Promise<void> {
  await sql`create function api_test_reject_write() returns trigger language plpgsql as $$
    begin raise exception 'injected write failure' using errcode = '23514'; end $$`;
  try {
    await sql`create trigger api_test_reject_write before insert on ${sql(table)}
      for each row execute function api_test_reject_write()`;
    await run();
  } finally {
    await sql`drop trigger if exists api_test_reject_write on ${sql(table)}`;
    await sql`drop function api_test_reject_write()`;
  }
}

test("template creation rolls back the template, pack, and newly-created tags when tagging fails", async () => {
  const alice = await signIn("alice");
  const assetId = await upload(alice);
  await rejectingWrites("template_tags", async () => {
    const result = await call("POST", "/api/templates", alice, {
      name: "Atomic pack", assetId, tags: ["rollback-template-tag"],
      panels: { layout: "vertical", packAssetIds: [assetId], defaultPanels: [newPanel(assetId)] },
    });
    assert.equal(result.status, 400);
    assert.equal((await sql`select id from templates where name = 'Atomic pack'`).length, 0);
    assert.equal((await sql`select template_id from template_pack_assets`).length, 0);
    assert.equal((await sql`select id from tags where slug = 'rollback-template-tag'`).length, 0);
  });
});

test("posted meme creation rolls back tags and usage when the author vote fails", async () => {
  const alice = await signIn("alice");
  const template = await makeTemplate(alice);
  const outputAssetId = await upload(alice);
  await rejectingWrites("votes", async () => {
    const result = await call("POST", "/api/memes", alice, {
      title: "Atomic meme", templateId: template.id, outputAssetId, layers: [],
      post: true, tags: ["rollback-meme-tag"],
    });
    assert.equal(result.status, 400);
    assert.equal((await sql`select id from memes`).length, 0);
    assert.equal((await sql`select template_id from template_uses`).length, 0);
    assert.equal((await sql`select id from tags where slug = 'rollback-meme-tag'`).length, 0);
  });
});

test("meme update failure preserves its fields and previous tags", async () => {
  const alice = await signIn("alice");
  const meme = await makeMeme(alice, { title: "Before", tags: ["before"] });
  await rejectingWrites("meme_tags", async () => {
    const result = await call("PATCH", `/api/memes/${meme.id}`, alice, {
      title: "After", visibility: "unlisted", tags: ["rollback-update-tag"],
    });
    assert.equal(result.status, 400);
    const saved = (await call<Meme>("GET", `/api/memes/${meme.id}`, alice)).body;
    assert.deepEqual([saved.title, saved.visibility, saved.tags, saved.updatedAt], ["Before", "public", ["before"], meme.updatedAt]);
    assert.equal((await sql`select id from tags where slug = 'rollback-update-tag'`).length, 0);
  });
});

test("web publication records its channel independently of client fields and preserves it on edits", async () => {
  const alice = await signIn("alice");
  const template = await makeTemplate(alice);
  const created = await call<Meme>("POST", "/api/memes", alice, {
    title: "Web origin", templateId: template.id, outputAssetId: await upload(alice),
    layers: [], post: true, visibility: "unlisted", postedVia: "api",
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.postedVia, "web");
  const edited = await call<Meme>("PATCH", `/api/memes/${created.body.id}`, alice, {
    title: "Edited", visibility: "public", postedVia: "api",
  });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.postedVia, "web");
  const saved = (await call<Meme>("GET", `/api/memes/${created.body.id}`, null)).body;
  assert.equal(saved.postedVia, "web");
  const gallery = (await call<Page<Meme>>("GET", "/api/gallery", null)).body;
  assert.equal(gallery.items.find((meme) => meme.id === saved.id)?.postedVia, "web");

  // Historical publications have no reliable channel; posting again must not invent one.
  await sql`update memes set posted_via = null where id = ${saved.id}`;
  const historical = await call<Meme>("POST", `/api/memes/${saved.id}/post`, alice);
  assert.equal(historical.status, 200);
  assert.equal(historical.body.postedVia, null);
  assert.equal(historical.body.postedAt, saved.postedAt);
});

test("failed posting stays a draft and retries with exactly one author vote and posted usage", async () => {
  const alice = await signIn("alice");
  const meme = await makeMeme(alice, { post: false });
  assert.equal(meme.postedVia, null);
  await rejectingWrites("votes", async () => {
    assert.equal((await call("POST", `/api/memes/${meme.id}/post`, alice)).status, 400);
    const saved = (await call<Meme>("GET", `/api/memes/${meme.id}`, alice)).body;
    assert.deepEqual([saved.postedAt, saved.postedVia, saved.upvotes, saved.myVote], [null, null, 0, 0]);
    assert.equal((await sql`select template_id from template_uses where meme_id = ${meme.id} and kind = 'posted'`).length, 0);
  });
  const posted = await call<Meme>("POST", `/api/memes/${meme.id}/post`, alice);
  assert.equal(posted.status, 200);
  assert.ok(posted.body.postedAt);
  assert.equal(posted.body.postedVia, "web");
  assert.deepEqual([posted.body.upvotes, posted.body.myVote], [1, 1]);
  const repeated = await call<Meme>("POST", `/api/memes/${meme.id}/post`, alice);
  assert.equal(repeated.body.postedAt, posted.body.postedAt);
  assert.equal(repeated.body.postedVia, "web");
  assert.deepEqual([repeated.body.upvotes, repeated.body.myVote], [1, 1]);
  const uses = await sql<{ count: number }[]>`select count(*)::int as count from template_uses where meme_id = ${meme.id} and kind = 'posted'`;
  assert.equal(uses[0]!.count, 1);
});

async function makeAdmin(): Promise<User> {
  const user = await signIn("moderator");
  await sql`update users set is_admin = true where id = ${user.id}`;
  return (await call<UserProfile>("GET", "/api/me", user)).body.user;
}

test("admin role is database-owned, cannot be spoofed, and refreshes on every session and request", async () => {
  const response = await app.request("/api/session", {
    method: "POST",
    headers: { "content-type": "application/json", "x-is-admin": "true", "x-user-role": "admin" },
    body: JSON.stringify({ username: "pretender", isAdmin: true, is_admin: true, role: "admin" }),
  });
  assert.equal(response.status, 200);
  const { user } = await response.json() as { user: User };
  assert.equal(user.isAdmin, false);
  const path = `/api/admin/templates/${crypto.randomUUID()}/memes`;
  const spoofed = await app.request(path, {
    headers: { "x-user-id": user.id, "x-is-admin": "true", "x-user-role": "admin" },
  });
  assert.equal(spoofed.status, 403);
  assert.equal((await call<UserProfile>("GET", "/api/me", { ...user, isAdmin: true })).body.user.isAdmin, false);
  await sql`update users set is_admin = true where id = ${user.id}`;
  assert.equal((await call<UserProfile>("GET", "/api/me", user)).body.user.isAdmin, true);
  assert.equal((await signIn("PRETENDER")).isAdmin, true);
  assert.equal((await call("GET", path, user)).status, 404);
  await sql`update users set is_admin = false where id = ${user.id}`;
  assert.equal((await call<UserProfile>("GET", "/api/me", user)).body.user.isAdmin, false);
  assert.equal((await signIn("pretender")).isAdmin, false);
  assert.equal((await call("GET", path, user)).status, 403);
});

test("ordinary users cannot moderate other owners or use admin routes even on their own templates", async () => {
  const owner = await signIn("owner");
  const stranger = await signIn("stranger");
  const template = await makeTemplate(owner);
  const meme = await makeMeme(owner, { templateId: template.id });
  const comment = (await call<Comment>("POST", `/api/memes/${meme.id}/comments`, owner, { body: "Author comment" })).body;
  const mutations: [string, string, unknown?][] = [
    ["PATCH", `/api/templates/${template.id}`, { name: "Taken over", isAdmin: true }],
    ["DELETE", `/api/templates/${template.id}`],
    ["PATCH", `/api/memes/${meme.id}`, { title: "Taken over", tags: ["bad"], isAdmin: true }],
    ["DELETE", `/api/memes/${meme.id}`],
    ["POST", `/api/memes/${meme.id}/post`],
    ["DELETE", `/api/comments/${comment.id}`],
  ];
  for (const [method, path, body] of mutations) {
    assert.equal((await call(method, path, stranger, body)).status, 403, `${method} ${path}`);
  }
  const privileged: [string, string, unknown?][] = [
    ["GET", `/api/admin/templates/${template.id}/memes`],
    ["DELETE", `/api/admin/templates/${template.id}/memes`],
    ["PUT", `/api/templates/${template.id}/tags`, { tags: ["replace"] }],
  ];
  for (const [method, path, body] of privileged) {
    for (const user of [owner, stranger]) assert.equal((await call(method, path, user, body)).status, 403);
    assert.equal((await call(method, path, null, body)).status, 401);
  }
  assert.equal((await call("GET", "/api/admin/templates/not-an-id/memes", stranger)).status, 403);
  const unchanged = (await call<Meme>("GET", `/api/memes/${meme.id}`, owner)).body;
  assert.equal(unchanged.title, meme.title);
  assert.equal(unchanged.commentCount, 1);
});

test("admins edit any template and meme without taking authorship or bypassing output uploader checks", async () => {
  const owner = await signIn("owner");
  const admin = await makeAdmin();
  const template = await makeTemplate(owner);
  const draft = await makeMeme(owner, { templateId: template.id, post: false });
  const layers = [newTextLayer({ text: "Moderated content" })];
  const updatedTemplate = await call<Template>("PATCH", `/api/templates/${template.id}`, admin, {
    name: "Moderated template", defaultLayers: layers, isPublic: false,
  });
  assert.equal(updatedTemplate.status, 200);
  assert.deepEqual(updatedTemplate.body.owner, template.owner);
  assert.deepEqual(updatedTemplate.body.defaultLayers, layers);
  assert.equal(updatedTemplate.body.name, "Moderated template");
  assert.equal(updatedTemplate.body.isPublic, false);
  assert.equal((await call("PATCH", `/api/memes/${draft.id}`, admin, {
    layers, outputAssetId: draft.outputAsset.id,
  })).status, 403);
  const outputAssetId = await upload(admin);
  const edited = await call<Meme>("PATCH", `/api/memes/${draft.id}`, admin, {
    title: "Moderated meme", layers, outputAssetId, tags: ["reviewed"],
  });
  assert.equal(edited.status, 200);
  assert.deepEqual(edited.body.owner, draft.owner);
  assert.deepEqual(edited.body.layers, layers);
  assert.deepEqual(edited.body.tags, ["reviewed"]);
  assert.equal(edited.body.title, "Moderated meme");
  assert.equal(edited.body.outputAsset.id, outputAssetId);
  const posted = await call<Meme>("POST", `/api/memes/${draft.id}/post`, admin);
  assert.equal(posted.status, 200);
  assert.ok(posted.body.postedAt);
  assert.deepEqual([posted.body.upvotes, posted.body.myVote, posted.body.owner.id], [1, 0, owner.id]);
  assert.equal((await call<Meme>("GET", `/api/memes/${draft.id}`, owner)).body.myVote, 1);
  assert.equal((await call<Meme>("POST", `/api/memes/${draft.id}/post`, admin)).body.upvotes, 1);
  assert.equal((await call("DELETE", `/api/memes/${draft.id}`, admin)).status, 204);
  assert.equal((await call("GET", `/api/memes/${draft.id}`, owner)).status, 404);
  assert.ok(await findAssetRow(sql, outputAssetId));
  const [builtin] = await sql<{ id: string }[]>`
    insert into templates (name, asset_id) values ('Builtin', ${await upload(owner)}) returning id`;
  const changedBuiltin = await call<Template>("PATCH", `/api/templates/${builtin!.id}`, admin, { name: "Reviewed builtin" });
  assert.equal(changedBuiltin.status, 200);
  assert.equal(changedBuiltin.body.owner.username, "memegen");
  const system = (await call<UserProfile>("GET", "/api/users/memegen", admin)).body.user;
  assert.equal(system.isAdmin, false);
  assert.equal((await call("DELETE", `/api/templates/${builtin!.id}`, admin)).status, 204);
});

test("admin direct-tag replacement preserves retained provenance and inherited tags and rolls back atomically", async () => {
  const owner = await signIn("owner");
  const contributor = await signIn("contributor");
  const admin = await makeAdmin();
  const parent = await makeTemplate(owner, { tags: ["inherited"] });
  const variation = await makeTemplate(owner, { parentId: parent.id, tags: ["keep-base", "remove-base"] });
  await call("POST", `/api/templates/${variation.id}/tags`, contributor, { tags: ["keep-community", "remove-community"] });
  const meme = await makeMeme(owner, { templateId: variation.id });
  const result = await call<Template>("PUT", `/api/templates/${variation.id}/tags`, admin, {
    tags: ["keep-base", "keep-community", "admin-added"],
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.tags, ["admin-added", "keep-base", "keep-community"]);
  assert.deepEqual(result.body.baseTags, ["keep-base"]);
  assert.deepEqual(result.body.owner, variation.owner);
  const provenance = await sql<{ slug: string; base: boolean; added_by: string }[]>`
    select g.slug, tt.base, tt.added_by from template_tags tt join tags g on g.id = tt.tag_id
    where tt.template_id = ${variation.id} order by g.slug`;
  assert.deepEqual([...provenance], [
    { slug: "admin-added", base: false, added_by: admin.id },
    { slug: "keep-base", base: true, added_by: owner.id },
    { slug: "keep-community", base: false, added_by: contributor.id },
  ]);
  assert.equal((await sql<{ created_by: string }[]>`select created_by from tags where slug = 'admin-added'`)[0]!.created_by, admin.id);
  assert.deepEqual((await call<Template>("GET", `/api/templates/${parent.id}`, admin)).body.tags, ["inherited"]);
  await rejectingWrites("template_tags", async () => {
    assert.equal((await call("PUT", `/api/templates/${variation.id}/tags`, admin, { tags: ["rollback-admin-tag"] })).status, 400);
    assert.deepEqual((await call<Template>("GET", `/api/templates/${variation.id}`, admin)).body.tags, result.body.tags);
    assert.equal((await sql`select id from tags where slug = 'rollback-admin-tag'`).length, 0);
  });
  const cleared = await call<Template>("PUT", `/api/templates/${variation.id}/tags`, admin, { tags: [] });
  assert.deepEqual(cleared.body.tags, []);
  assert.deepEqual(cleared.body.baseTags, []);
  const inherited = (await call<Page<Meme>>("GET", "/api/gallery?tag=inherited&period=all", null)).body.items;
  assert.deepEqual(inherited.map((item) => item.id), [meme.id]);
});

test("admin comment deletion retains parent tombstones until the last reply is removed", async () => {
  const owner = await signIn("owner");
  const author = await signIn("author");
  const admin = await makeAdmin();
  const meme = await makeMeme(owner);
  const parent = (await call<Comment>("POST", `/api/memes/${meme.id}/comments`, author, { body: "Remove me" })).body;
  const reply = (await call<Comment>("POST", `/api/memes/${meme.id}/comments`, owner, { body: "Keep thread", parentId: parent.id })).body;
  assert.equal((await call("DELETE", `/api/comments/${parent.id}`, admin)).status, 204);
  const thread = (await call<Page<Comment>>("GET", `/api/memes/${meme.id}/comments`, null)).body.items;
  assert.equal(thread[0]!.id, parent.id);
  assert.equal(thread[0]!.deleted, true);
  assert.equal(thread[0]!.body, "");
  assert.deepEqual(thread[0]!.replies.map((item) => [item.id, item.body]), [[reply.id, "Keep thread"]]);
  assert.equal((await call<Meme>("GET", `/api/memes/${meme.id}`, null)).body.commentCount, 1);
  assert.equal((await call("DELETE", `/api/comments/${reply.id}`, admin)).status, 204);
  assert.deepEqual((await call<Page<Comment>>("GET", `/api/memes/${meme.id}/comments`, null)).body.items, []);
  assert.equal((await call<Meme>("GET", `/api/memes/${meme.id}`, null)).body.commentCount, 0);
});

test("template cleanup reviews every dependent deterministically, deletes explicitly, and preserves unrelated content and assets", async () => {
  const owner = await signIn("owner");
  const other = await signIn("other");
  const admin = await makeAdmin();
  const base = await makeTemplate(owner);
  const variation = await makeTemplate(other, { parentId: base.id, isPublic: false });
  const unrelated = await makeMeme(other, { title: "Unrelated" });
  const direct = await makeMeme(owner, { templateId: base.id });
  const draft = await makeMeme(other, { templateId: variation.id, post: false });
  const unlisted = await makeMeme(other, { templateId: variation.id, visibility: "unlisted" });
  const ids = [direct.id, draft.id, unlisted.id].sort();
  await sql`update memes set created_at = '2025-01-01' where id in ${sql(ids)}`;
  const path = `/api/admin/templates/${base.id}/memes`;
  assert.equal((await call("DELETE", `/api/templates/${base.id}`, admin)).status, 409);
  assert.equal((await call("DELETE", `/api/templates/${variation.id}`, admin)).status, 409);
  const first = (await call<TemplateDependents>("GET", `${path}?limit=2`, admin)).body;
  assert.equal(first.total, 3);
  assert.deepEqual(first.items.map((item) => item.id), ids.slice(0, 2));
  assert.equal(first.nextOffset, 2);
  const last = (await call<TemplateDependents>("GET", `${path}?limit=2&offset=2`, admin)).body;
  assert.equal(last.total, 3);
  assert.deepEqual(last.items.map((item) => item.id), ids.slice(2));
  assert.equal(last.nextOffset, null);
  const past = (await call<TemplateDependents>("GET", `${path}?offset=10`, admin)).body;
  assert.deepEqual(past, { items: [], total: 3, nextOffset: null });
  const variationOnly = (await call<TemplateDependents>("GET", `/api/admin/templates/${variation.id}/memes`, admin)).body;
  assert.deepEqual(variationOnly.items.map((item) => item.id), [draft.id, unlisted.id].sort());
  assert.equal(variationOnly.total, 2);
  assert.equal((await call("DELETE", `/api/memes/${direct.id}`, admin)).status, 204);
  assert.equal((await call("DELETE", `/api/templates/${base.id}`, admin)).status, 409);
  assert.equal((await call("DELETE", path, admin)).status, 204);
  assert.deepEqual((await call<TemplateDependents>("GET", path, admin)).body, { items: [], total: 0, nextOffset: null });
  assert.equal((await call("GET", `/api/templates/${base.id}`, admin)).status, 200);
  assert.equal((await call("GET", `/api/templates/${variation.id}`, admin)).status, 200);
  assert.equal((await call("DELETE", `/api/templates/${base.id}`, admin)).status, 204);
  assert.equal((await call("GET", `/api/templates/${variation.id}`, admin)).status, 404);
  assert.deepEqual((await call<Meme>("GET", `/api/memes/${unrelated.id}`, other)).body, unrelated);
  assert.equal((await call("GET", `/api/templates/${unrelated.templateId}`, other)).status, 200);
  for (const asset of [base.asset, variation.asset, direct.outputAsset, draft.outputAsset, unlisted.outputAsset, unrelated.outputAsset]) {
    assert.ok(await findAssetRow(sql, asset.id), `asset metadata remains: ${asset.id}`);
  }
  assert.equal((await sql`select meme_id from meme_asset_references where meme_id in ${sql(ids)}`).length, 0);
  assert.equal((await sql`select template_id from template_asset_references where template_id in ${sql([base.id, variation.id])}`).length, 0);
  assert.equal((await call("GET", path, admin)).status, 404);
});

/** Wait for observed PostgreSQL lock contention, rather than assuming a competing request has started. */
async function waitForBlockedBy(pid: number): Promise<void> {
  for (let attempt = 0; attempt < 500; attempt++) {
    const [row] = await sql<{ blocked: boolean }[]>`
      select exists(select 1 from pg_stat_activity where ${pid} = any(pg_blocking_pids(pid))) as blocked`;
    if (row!.blocked) return;
  }
  assert.fail("competing moderation operation did not reach the database lock");
}

test("bulk cleanup waits for concurrent variation creation and includes its committed memes", async () => {
  const owner = await signIn("owner");
  const admin = await makeAdmin();
  const base = await makeTemplate(owner);
  const output = await upload(owner);
  const ready = Promise.withResolvers<number>();
  const release = Promise.withResolvers<void>();
  const writing = sql.begin(async (tx) => {
    const [connection] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
    const [variation] = await tx<{ id: string }[]>`
      insert into templates (name, owner_id, parent_id, asset_id, is_public)
      values ('Concurrent variation', ${owner.id}, ${base.id}, ${base.asset.id}, false) returning id`;
    await tx`insert into memes (owner_id, template_id, source_asset_id, output_asset_id, title)
      values (${owner.id}, ${variation!.id}, ${base.asset.id}, ${output}, 'Concurrent draft')`;
    ready.resolve(connection!.pid);
    await release.promise;
    return variation!.id;
  });
  void writing.catch(ready.reject);
  const pid = await ready.promise;
  const deleting = call("DELETE", `/api/admin/templates/${base.id}/memes`, admin);
  try {
    await waitForBlockedBy(pid);
  } finally {
    release.resolve();
  }
  const variationId = await writing;
  assert.equal((await deleting).status, 204);
  assert.equal((await sql`select id from memes where template_id = ${variationId}`).length, 0);
  assert.equal((await call("GET", `/api/templates/${variationId}`, admin)).status, 200);
  assert.ok(await findAssetRow(sql, output));
});

test("a concurrent dependent save makes template deletion return 409 and retains its references", async () => {
  const owner = await signIn("owner");
  const admin = await makeAdmin();
  const template = await makeTemplate(owner);
  const output = await upload(owner);
  const ready = Promise.withResolvers<number>();
  const release = Promise.withResolvers<void>();
  const writing = sql.begin(async (tx) => {
    const [connection] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
    const [meme] = await tx<{ id: string }[]>`
      insert into memes (owner_id, template_id, source_asset_id, output_asset_id, title)
      values (${owner.id}, ${template.id}, ${template.asset.id}, ${output}, 'Concurrent draft') returning id`;
    ready.resolve(connection!.pid);
    await release.promise;
    return meme!.id;
  });
  void writing.catch(ready.reject);
  const pid = await ready.promise;
  const deleting = call("DELETE", `/api/templates/${template.id}`, admin);
  try {
    await waitForBlockedBy(pid);
  } finally {
    release.resolve();
  }
  const memeId = await writing;
  assert.equal((await deleting).status, 409);
  assert.equal((await call<Meme>("GET", `/api/memes/${memeId}`, owner)).body.templateId, template.id);
  assert.equal((await call("GET", `/api/templates/${template.id}`, owner)).status, 200);
  assert.ok(await findAssetRow(sql, output));
});
