import type { APIRequestContext } from "@playwright/test";
import { newImageLayer, topBottomLayers, type ApiAccessIssued, type Asset, type IntegrationFormat, type IntegrationPostResult, type Template, type User } from "@memegen/shared";
import { encodePng } from "@memegen/server-kit/testing";
import { apiGet, apiPost, apiTemplate, apiUpload, apiUser, download, probeStreams, signIn } from "./helpers.ts";
import { expect, scoped, test } from "./test.ts";

async function createToken(request: APIRequestContext, user: User, origin: string): Promise<string> {
  const response = await request.post("/api/me/api-access", { headers: { "x-user-id": user.id, origin }, data: { name: "Integration tests" } });
  expect(response.status()).toBe(201);
  const issued: ApiAccessIssued = await response.json();
  return issued.token;
}
async function post(request: APIRequestContext, token: string, template: Template, texts: string[]): Promise<IntegrationPostResult> {
  const response = await request.post("/api/post", {
    headers: { authorization: `Bearer ${token}` }, data: { template: template.name, templateId: template.id, texts }, timeout: 120_000,
  });
  expect(response.status(), await response.text()).toBe(201);
  const result: IntegrationPostResult = await response.json();
  expect(result.meme.postedAt).not.toBeNull();
  expect(result.meme.postedVia).toBe("api");
  expect(result.meme.visibility).toBe("public");
  expect(result.meme.upvotes).toBe(1);
  return result;
}

test("API captions render into a real public meme, preserve layers, fill missing text and discard extras", async ({ page, request }) => {
  const username = scoped("api-render");
  await page.goto("/");
  await signIn(page, username);
  const user = await apiUser(request, username);
  const token = await createToken(request, user, new URL(page.url()).origin);
  const form = new FormData();
  form.set("file", new File([new Uint8Array(encodePng(200, 100))], "black.png", { type: "image/png" }));
  const asset = await apiPost<Asset>(request, "/storage/assets", user, form);
  const sticker = await apiUpload(request, user, "sticker.png");
  const captions = topBottomLayers();
  const image = newImageLayer(sticker.id, { x: 0.9, y: 0.5, width: 0.1 });
  const template = await apiTemplate(request, user, { name: scoped("API fixed boxes"), assetId: asset.id, defaultLayers: [captions[0]!, image, captions[1]!] });
  const formatResponse = await request.get(`/api/format?template=${encodeURIComponent(template.name)}`, { headers: { authorization: `Bearer ${token}` } });
  expect(formatResponse.status()).toBe(200);
  const format: IntegrationFormat = await formatResponse.json();
  expect(format.boxes.map((box) => box.name)).toEqual(["Top text", "Bottom text"]);
  const made = await post(request, token, template, ["TOP ONLY"]);
  expect(made.meme.owner.id).toBe(user.id);
  expect(made.meme.outputAsset.ownerId).toBe(user.id);
  expect(made.meme.layers).toEqual([{ ...captions[0], text: "TOP ONLY" }, image, { ...captions[1], text: "" }]);
  expect(made.meme.title).toBe("TOP ONLY");
  expect(made.url).toBe(`${new URL(page.url()).origin}/m/${made.meme.id}`);
  expect(made.imageUrl).toBe(`${new URL(page.url()).origin}/storage${made.meme.outputAsset.contentPath}`);
  const saved = await apiGet<IntegrationPostResult["meme"]>(request, `/api/memes/${made.meme.id}`, user);
  expect(saved.postedVia).toBe("api");
  const reposted = await apiPost<IntegrationPostResult["meme"]>(request, `/api/memes/${made.meme.id}/post`, user, {}, 200);
  expect(reposted.postedVia).toBe("api");
  expect(reposted.postedAt).toBe(made.meme.postedAt);
  await page.goto(made.url);
  await expect(page.getByTestId("meme-media")).toBeVisible();
  const pixels = await page.evaluate(async (url) => {
    const image = await createImageBitmap(await (await fetch(url)).blob());
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    let topWhite = 0;
    let bottomWhite = 0;
    for (let pixel = 0; pixel < image.width * image.height; pixel++) {
      const offset = pixel * 4;
      if (data[offset]! > 240 && data[offset + 1]! > 240 && data[offset + 2]! > 240) {
        if (Math.floor(pixel / image.width) < image.height / 2) topWhite++;
        else bottomWhite++;
      }
    }
    return { topWhite, bottomWhite };
  }, made.imageUrl);
  expect(pixels.topWhite).toBeGreaterThan(100);
  expect(pixels.bottomWhite).toBe(0);
  const extra = await post(request, token, template, ["ONE", "TWO", "discarded", "x".repeat(2001)]);
  expect(extra.meme.layers).toEqual([{ ...captions[0], text: "ONE" }, image, { ...captions[1], text: "TWO" }]);
  expect((await apiGet<Template>(request, `/api/templates/${template.id}`, user)).defaultLayers).toEqual(template.defaultLayers);
  const empty = await apiTemplate(request, user, { name: scoped("API no boxes"), assetId: asset.id, defaultLayers: [] });
  const unchanged = await post(request, token, empty, ["must not create a box"]);
  expect(unchanged.meme.layers).toEqual([]);
  expect(unchanged.meme.title).toBe(empty.name);
});

test("API generation preserves GIF/video frames and audio, and multi-panel layout", async ({ page, request }) => {
  test.setTimeout(240_000);
  const username = scoped("api-media");
  await page.goto("/");
  await signIn(page, username);
  const user = await apiUser(request, username);
  const token = await createToken(request, user, new URL(page.url()).origin);
  for (const file of ["anim.gif", "clip.mp4"]) {
    const template = await apiTemplate(request, user, { file, name: scoped(`API ${file}`), defaultLayers: topBottomLayers() });
    const made = await post(request, token, template, ["Animated caption"]);
    expect(made.meme.outputAsset.kind).toBe(template.asset.kind);
    expect(made.meme.outputAsset.frameCount).toBe(template.asset.frameCount);
    const streams = probeStreams(await download(request, made.meme.outputAsset), file === "anim.gif" ? ".gif" : ".mp4");
    expect(streams.video).toBe(template.asset.frameCount);
    if (file === "clip.mp4") expect(streams.audio).toBeGreaterThan(0);
  }
  const panelImage = await apiUpload(request, user, "panel-b.jpg");
  const panel = await apiTemplate(request, user, {
    name: scoped("API panel layout"), assetId: panelImage.id, defaultLayers: [],
    panels: { layout: "horizontal", grid: false, mirror: true, fontSize: 0.2, packAssetIds: [panelImage.id],
      defaultPanels: [{ id: "first", assetId: panelImage.id, text: "placeholder one" }, { id: "second", assetId: panelImage.id, text: "placeholder two" }] },
  });
  const made = await post(request, token, panel, ["First panel"]);
  expect(made.meme.layers).toEqual([]);
  expect(made.meme.panels).toEqual({ layout: "horizontal", grid: false, mirror: true, fontSize: 0.2,
    panels: [{ id: "first", assetId: panelImage.id, text: "First panel" }, { id: "second", assetId: panelImage.id, text: "" }] });
  expect(made.meme.outputAsset.kind).toBe("image");
  await page.goto(made.url);
  await expect(page.getByTestId("meme-media")).toBeVisible();
});

test("public web proxy does not expose the internal rendered-media upload", async ({ request }) => {
  for (const path of ["/storage/internal/rendered/00000000-0000-4000-8000-000000000000", "/storage/%69nternal/rendered/00000000-0000-4000-8000-000000000000"]) {
    expect((await request.post(path)).status()).toBe(404);
  }
});
