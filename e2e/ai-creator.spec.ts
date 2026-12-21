import { readFileSync } from "node:fs";
import { AI_PROVIDERS, newTextLayer, type AiProviderId, type Asset, type Meme, type Template, type TextLayer } from "@memegen/shared";
import { AI_STUB_KEY, AI_STUB_REFUSE, AI_STUB_RESULT } from "@memegen/server-kit/testing";
import type { Locator, Page } from "@playwright/test";
import { expect, scoped, test } from "./test.ts";
import { apiGet, apiTemplate, apiUpload, apiUser, download, memeIdFromUrl, pngSize, signIn } from "./helpers.ts";

/** Search the Creator for a template by its (unique) name and pick it. */
async function pickTemplate(creator: Locator, template: Template, ai = true): Promise<void> {
  await creator.getByTestId("ai-template-search").fill(template.name);
  await creator.locator(`[data-testid="ai-template-option"][data-template-id="${template.id}"]`).click();
  await expect(creator.getByTestId("ai-canvas")).toHaveAttribute("data-template-id", template.id);
  await expect(creator.getByTestId("ai-canvas")).toHaveAttribute("data-ready", "true");
  await creator.getByTestId(ai ? "creator-tab-ai" : "creator-tab-quick").click();
}

/** Set the Agent Provider (`text`) or Image Generator (`image`) through the profile's API Keys tab (already open). */
async function setAi(page: Page, role: "text" | "image", config: { provider: AiProviderId; key: string }): Promise<void> {
  const panel = page.getByTestId("ai-agents");
  const button = panel.getByTestId(`ai-role-${role}`);
  await button.click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await panel.getByTestId("ai-config-provider").selectOption(config.provider);
  await panel.getByTestId("ai-config-key").fill(config.key);
  await panel.getByTestId("ai-config-save").click();
  await expect(button).toContainText(`: ${AI_PROVIDERS.find((p) => p.id === config.provider)!.label}`);
}

/** Click Update and wait for the canvas to draw that Update (the `n`th since the template was picked). */
async function update(creator: Locator, n: number): Promise<void> {
  await creator.getByTestId("ai-update").click();
  await expect(creator.getByTestId("ai-canvas")).toHaveAttribute("data-updates", String(n));
  await expect(creator.getByTestId("ai-canvas")).toHaveAttribute("data-ready", "true");
}


test("Creator: AI set in the profile; the Agent Provider rewrites the template's own boxes, the Image Generator edits the image into a new template", async ({ page, request }) => {
  const username = scoped("aiartist");
  const owner = await apiUser(request, username);
  const template = await apiTemplate(request, owner, { name: scoped("ai-mod-base") });
  await page.goto("/create");
  await signIn(page, username);
  const creator = page.getByTestId("ai-creator");

  // AI setup is optional: manual captions and download remain available without a provider.
  await pickTemplate(creator, template, false);
  await expect(creator.getByTestId("creator-caption").first()).toBeEnabled();
  await expect(creator.getByTestId("creator-download")).toBeEnabled();
  await expect(creator.getByTestId("ai-full-editor")).toBeEnabled();
  await creator.getByTestId("creator-tab-ai").click();
  await expect(creator.getByTestId("creator-caption")).toHaveCount(0);
  await creator.getByTestId("creator-ai-settings").click();
  await expect(page.getByTestId("profile-tab-ai")).toHaveAttribute("aria-pressed", "true");

  // Both settings start unset and survive a reload.
  const panel = page.getByTestId("ai-agents");
  await expect(panel.getByTestId("ai-role-image")).toHaveText("Image Generator: UNSET");
  await expect(panel.getByTestId("ai-role-text")).toHaveText("Agent Provider: UNSET");
  await setAi(page, "text", { provider: "gemini", key: "not-a-real-key" });
  await setAi(page, "image", { provider: "openai", key: AI_STUB_KEY });
  // Claude writes edits but doesn't generate images: it's offered for the Agent Provider only.
  const claude = panel.getByTestId("ai-config-provider").locator('option[value="anthropic"]');
  await expect(claude).toHaveCount(0);
  await panel.getByTestId("ai-role-text").click();
  await expect(claude).toHaveCount(1);
  await page.reload();
  await expect(panel.getByTestId("ai-role-text")).toHaveText("Agent Provider: Google Gemini");
  await expect(panel.getByTestId("ai-role-image")).toHaveText("Image Generator: OpenAI");

  await page.getByTestId("nav-create").click();
  await pickTemplate(creator, template);
  await creator.getByTestId("ai-describe").fill("Top text: when the build passes\nBottom text: first try\ntop section: nobody:\nmod: put a party hat on it");
  await expect(creator.getByTestId("ai-no-agent")).toBeHidden();

  // A key the provider rejects shows its reason, and the user stays signed in.
  await creator.getByTestId("ai-update").click();
  await expect(creator.getByTestId("ai-error")).toContainText("API key not valid");
  await expect(page.getByTestId("current-user")).toContainText(username);

  // Saving without typing a key keeps the stored one.
  await page.goto(`/u/${username}?tab=ai`);
  await setAi(page, "text", { provider: "openai", key: AI_STUB_KEY });
  await panel.getByTestId("ai-role-image").click();
  await expect(panel.getByTestId("ai-config-key")).toHaveValue("");
  await panel.getByTestId("ai-config-save").click();

  // Update draws the agent's text on the edited image; Full editor uploads it as a new template named after its
  // prompt, the text in the template's own boxes. The template has no top section, and the agent can't add one: that
  // line is dropped.
  await page.getByTestId("nav-create").click();
  await pickTemplate(creator, template);
  const directions = "Top text: when the build passes\nBottom text: first try\ntop section: nobody:\nmod: put a party hat on it";
  await creator.getByTestId("ai-describe").fill(directions);
  await update(creator, 1);
  await creator.getByTestId("creator-tab-quick").click();
  await expect(creator.getByTestId("creator-caption").nth(0)).toHaveValue("when the build passes");
  await expect(creator.getByTestId("ai-describe")).toHaveCount(0);
  await creator.getByTestId("creator-tab-ai").click();
  await expect(creator.getByTestId("ai-describe")).toHaveValue(directions);
  await creator.getByTestId("ai-title").fill("My generated-image draft");
  await expect(page).toHaveURL(/\/create$/);
  await creator.getByTestId("ai-full-editor").click();
  await expect(page).toHaveURL(/\/create\?newTemplate=[0-9a-f-]{36}$/);
  await expect(page.getByTestId("stage-canvas")).toHaveAttribute("data-ready", "true");
  await expect(page.getByTestId("template-name")).toHaveValue("put a party hat on it");
  const items = page.getByTestId("layer-item");
  await expect(items).toHaveCount(2);
  await expect(page.getByTestId("layer-text").nth(0)).toHaveValue("when the build passes");
  await expect(page.getByTestId("layer-text").nth(1)).toHaveValue("first try");
  await expect(items.first()).not.toHaveAttribute("data-top-section", "true");
  const assetId = new URL(page.url()).searchParams.get("newTemplate")!;
  const asset = await apiGet<Asset>(request, `/storage/assets/${assetId}`);
  expect([asset.kind, asset.width, asset.height]).toEqual(["image", AI_STUB_RESULT.width, AI_STUB_RESULT.height]);
  await page.getByTestId("template-save").click();
  await page.getByTestId("template-confirm").click();
  await expect(page).toHaveURL(/\/create\?template=[0-9a-f-]{36}$/);
  await expect(page.getByTestId("meme-title")).toHaveValue("My generated-image draft");
  await expect(page.getByTestId("layer-text").nth(0)).toHaveValue("when the build passes");

  // Without an Image Generator, the agent isn't offered UPDATE_IMAGE: the text still lands, on the template itself.
  await page.goto(`/u/${username}?tab=ai`);
  await panel.getByTestId("ai-role-image").click();
  await panel.getByTestId("ai-config-clear").click();
  await expect(panel.getByTestId("ai-role-image")).toHaveText("Image Generator: UNSET");
  await page.getByTestId("nav-create").click();
  await pickTemplate(creator, template);
  await creator.getByTestId("ai-describe").fill(directions);
  await update(creator, 1);
  await creator.getByTestId("ai-full-editor").click();
  await expect(page).toHaveURL(new RegExp(`/create\\?template=${template.id}$`));
  await expect(page.getByTestId("stage-canvas")).toHaveAttribute("data-ready", "true");
  await expect(page.getByTestId("layer-text").nth(0)).toHaveValue("when the build passes");
  await expect(page.getByTestId("layer-text").nth(1)).toHaveValue("first try");
});

test("Creator: Update with text-only directions from Claude fills the template's own boxes, never adding one, and builds on itself", async ({ page, request }) => {
  const username = scoped("aicaptioner");
  const owner = await apiUser(request, username);
  const template = await apiTemplate(request, owner, { name: scoped("ai-pick") });
  await page.goto(`/u/${username}?tab=ai`);
  await signIn(page, username);
  await setAi(page, "text", { provider: "anthropic", key: AI_STUB_KEY });
  await page.getByTestId("nav-create").click();
  const creator = page.getByTestId("ai-creator");
  await pickTemplate(creator, template);

  // A provider refusal is shown; the page stays put.
  await creator.getByTestId("ai-describe").fill(`nope ${AI_STUB_REFUSE}`);
  await creator.getByTestId("ai-update").click();
  await expect(creator.getByTestId("ai-error")).toContainText("Claude");
  await expect(page).toHaveURL(/\/create$/);

  // AI cannot add boxes; a manual correction between AI updates must survive a change to the other caption.
  await creator.getByTestId("ai-describe").fill("me reading the docs\nme after reading the docs\nsame bug");
  await update(creator, 1);
  await creator.getByTestId("creator-tab-quick").click();
  await creator.getByTestId("creator-caption").nth(0).fill("My manual correction");
  await creator.getByTestId("creator-tab-ai").click();
  await creator.getByTestId("ai-describe").fill("Bottom text: same bug");
  await update(creator, 3);
  await creator.getByTestId("ai-title").fill("My continued caption draft");
  await creator.getByTestId("ai-canvas").click();
  await expect(page).toHaveURL(new RegExp(`/create\\?template=${template.id}$`));
  await expect(page.getByTestId("stage-canvas")).toHaveAttribute("data-ready", "true");
  await expect(page.getByTestId("layer-text")).toHaveCount(2);
  await expect(page.getByTestId("layer-text").nth(0)).toHaveValue("My manual correction");
  await expect(page.getByTestId("layer-text").nth(1)).toHaveValue("same bug");
  await expect(page.getByTestId("meme-title")).toHaveValue("My continued caption draft");

  // Without an Update, Full editor opens the template with its own text boxes, whatever was typed.
  await page.goto("/create");
  await pickTemplate(creator, template);
  await creator.getByTestId("ai-describe").fill("not sent");
  await creator.getByTestId("ai-title").fill("Title before any Update");
  await creator.getByTestId("ai-full-editor").click();
  await expect(page).toHaveURL(new RegExp(`/create\\?template=${template.id}$`));
  await expect(page.getByTestId("stage-canvas")).toHaveAttribute("data-ready", "true");
  await expect(page.getByTestId("layer-text").nth(0)).toHaveValue("TOP TEXT");
  await expect(page.getByTestId("meme-title")).toHaveValue("Title before any Update");
});

test("Creator: Publish posts the updated meme directly, an edited image saved as a new template first", async ({ page, request }) => {
  const username = scoped("aipublisher");
  const owner = await apiUser(request, username);
  const template = await apiTemplate(request, owner, { name: scoped("ai-publish-base"), tags: ["office"] });
  await page.goto(`/u/${username}?tab=ai`);
  await signIn(page, username);
  await setAi(page, "text", { provider: "openai", key: AI_STUB_KEY });
  await setAi(page, "image", { provider: "gemini", key: AI_STUB_KEY });
  await page.getByTestId("nav-create").click();
  const creator = page.getByTestId("ai-creator");
  await pickTemplate(creator, template);
  // Nothing typed (just the placeholder), or the current captions themselves, isn't sent as AI instructions.
  await expect(creator.getByTestId("ai-describe")).toHaveValue("");
  await expect(creator.getByTestId("ai-update")).toBeDisabled();
  await creator.getByTestId("ai-describe").fill("Top text: TOP TEXT\nBottom text: BOTTOM TEXT");
  await expect(creator.getByTestId("ai-update")).toBeDisabled();
  await creator.getByTestId("ai-describe").fill("Top text: when the build passes\nBottom text: first try\nmod: put a party hat on it");

  await update(creator, 1);
  await expect(creator.getByTestId("ai-title")).toHaveValue("");
  await creator.getByTestId("ai-publish").click();
  await expect(creator.getByTestId("ai-title")).toHaveAttribute("aria-invalid", "true");
  await creator.getByTestId("ai-title").fill("   ");
  await creator.getByTestId("ai-publish").click();
  await expect(creator.getByTestId("ai-title")).toHaveAttribute("aria-invalid", "true");
  await creator.getByTestId("ai-title").fill("  First try, party hat edition  ");
  await expect(creator.getByTestId("ai-title")).not.toHaveAttribute("aria-invalid", "true");
  await creator.getByTestId("ai-publish").click();
  const meme = await apiGet<Meme>(request, `/api/memes/${await memeIdFromUrl(page)}`, owner);
  const made = await apiGet<Template>(request, `/api/templates/${meme.templateId}`, owner);
  expect([made.name, made.tags, meme.title, meme.tags, meme.visibility]).toEqual([
    "put a party hat on it",
    ["office"],
    "First try, party hat edition",
    ["office"],
    "public",
  ]);
  expect(meme.postedAt).not.toBeNull();
  expect(meme.layers.map((l) => (l as TextLayer).text)).toEqual(["when the build passes", "first try"]);
  expect(made.defaultLayers.map((l) => (l as TextLayer).text)).toEqual(["when the build passes", "first try"]);
  expect([meme.outputAsset.kind, meme.sourceAsset.width, meme.sourceAsset.height]).toEqual(["image", AI_STUB_RESULT.width, AI_STUB_RESULT.height]);
});

test("Creator: the canvas is capped in height; a template that would pass it scales down at its own aspect", async ({ page, request }) => {
  const username = scoped("aicanvas");
  const owner = await apiUser(request, username);
  // Stack the Creator's columns so the square preview is wider than its height cap.
  const template = await apiTemplate(request, owner, { name: scoped("ai-square"), file: "panel-a.jpg" });
  await page.setViewportSize({ width: 760, height: 1000 });
  await page.goto("/create");
  await signIn(page, username);
  const creator = page.getByTestId("ai-creator");
  await pickTemplate(creator, template);
  const canvas = creator.getByTestId("ai-canvas");
  const box = (await canvas.boundingBox())!;
  const cap = await canvas.evaluate((el) => parseFloat(getComputedStyle(el).maxHeight));
  const column = await canvas.evaluate((el) => el.parentElement!.clientWidth);
  expect(column).toBeGreaterThan(cap);
  expect(box.height).toBeCloseTo(cap, 0);
  expect(box.width).toBeCloseTo(box.height, 0);
});

test("Creator: panel defaults, cumulative caption edits, title handoff and publish retain the panel composition", async ({ page, request }) => {
  const username = scoped("aipanels");
  const owner = await apiUser(request, username);
  const pack = await Promise.all(["panel-a.jpg", "panel-b.jpg"].map((file) => apiUpload(request, owner, file)));
  const template = await apiTemplate(request, owner, {
    name: scoped("ai-panel-defaults"),
    panels: {
      layout: "horizontal", grid: false, mirror: true, fontSize: 0.07,
      packAssetIds: pack.map((asset) => asset.id),
      defaultPanels: pack.map((asset, index) => ({ id: `panel-${index}`, assetId: asset.id, text: index === 0 ? "before" : "after" })),
    },
  });
  await page.goto(`/u/${username}?tab=ai`);
  await signIn(page, username);
  await setAi(page, "text", { provider: "openai", key: AI_STUB_KEY });
  await setAi(page, "image", { provider: "openai", key: AI_STUB_KEY });
  await page.getByTestId("nav-create").click();
  const creator = page.getByTestId("ai-creator");
  await pickTemplate(creator, template);
  const canvas = creator.getByTestId("ai-canvas");
  const ratio = await canvas.evaluate((node: HTMLCanvasElement) => node.width / node.height);
  expect(ratio).toBeCloseTo(14 / 9, 1);
  await creator.getByTestId("ai-title").fill("Panel title before Update");
  await creator.getByTestId("ai-full-editor").click();
  await expect(page.getByTestId("meme-title")).toHaveValue("Panel title before Update");
  await expect(page.getByTestId("panel-text").nth(0)).toHaveValue("before");
  await expect(page.getByTestId("layout-horizontal")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("panel-grid")).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("panel-mirror")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("panel-font-size")).toHaveValue("7");

  await page.goto("/create");
  await pickTemplate(creator, template);
  const pixels = () => canvas.evaluate((node: HTMLCanvasElement) => node.toDataURL());
  const original = await pixels();
  await creator.getByTestId("ai-describe").fill("Panel 1: first caption\nPanel 2: second caption\nmod: flatten the pack");
  await update(creator, 1);
  await expect.poll(pixels).not.toBe(original);
  await creator.getByTestId("ai-describe").fill("Panel 2: revised caption");
  await update(creator, 2);
  await creator.getByTestId("ai-title").fill("Continued panels");
  await creator.getByTestId("ai-full-editor").click();
  await expect(page).toHaveURL(new RegExp(`/create\\?template=${template.id}$`));
  await expect(page.getByTestId("meme-title")).toHaveValue("Continued panels");
  await expect(page.getByTestId("panel-text").nth(0)).toHaveValue("first caption");
  await expect(page.getByTestId("panel-text").nth(1)).toHaveValue("revised caption");
  await page.getByTestId("save-draft").click();
  const continued = await apiGet<Meme>(request, `/api/memes/${await memeIdFromUrl(page)}`, owner);
  expect(continued.panels).toMatchObject({ layout: "horizontal", grid: false, mirror: true, fontSize: 0.07 });
  expect(continued.panels!.panels.map((panel) => [panel.assetId, panel.text])).toEqual([[pack[0]!.id, "first caption"], [pack[1]!.id, "revised caption"]]);
  expect(continued.layers).toEqual([]);

  await page.goto("/create");
  await pickTemplate(creator, template);
  await creator.getByTestId("ai-describe").fill("Panel 1: posted first\nPanel 2: posted second");
  await update(creator, 1);
  await creator.getByTestId("ai-title").fill("Published panels");
  await creator.getByTestId("ai-publish").click();
  const published = await apiGet<Meme>(request, `/api/memes/${await memeIdFromUrl(page)}`, owner);
  expect(published.templateId).toBe(template.id);
  expect(published.title).toBe("Published panels");
  expect(published.postedAt).not.toBeNull();
  expect(published.layers).toEqual([]);
  expect(published.panels).toMatchObject({ layout: "horizontal", grid: false, mirror: true, fontSize: 0.07 });
  expect(published.panels!.panels.map((panel) => [panel.assetId, panel.text])).toEqual([[pack[0]!.id, "posted first"], [pack[1]!.id, "posted second"]]);
  expect(published.outputAsset).toMatchObject({ width: 1400, height: 900 });
});

test("Creator: caption updates and responsive resize keep the decoded GIF source", async ({ page, request }) => {
  const username = scoped("aipreview");
  const owner = await apiUser(request, username);
  const template = await apiTemplate(request, owner, { name: scoped("ai-gif-preview"), file: "anim.gif" });
  await page.goto(`/u/${username}?tab=ai`);
  await signIn(page, username);
  await setAi(page, "text", { provider: "openai", key: AI_STUB_KEY });
  await page.getByTestId("nav-create").click();
  const creator = page.getByTestId("ai-creator");
  await pickTemplate(creator, template);
  let sourceRequests = 0;
  await page.route(`**/storage/assets/${template.asset.id}/content`, async (route) => {
    sourceRequests++;
    await route.continue();
  });
  await creator.getByTestId("ai-describe").fill("Top text: decoded only once");
  await update(creator, 1);
  const canvas = creator.getByTestId("ai-canvas");
  const before = await canvas.evaluate((node: HTMLCanvasElement) => node.width);
  await page.setViewportSize({ width: 700, height: 1000 });
  await expect.poll(() => canvas.evaluate((node: HTMLCanvasElement) => node.width)).not.toBe(before);
  expect(sourceRequests).toBe(0);
});

test("Quick Creator: previews are tentative until selection and searching again preserves the selected draft", async ({ page, request }) => {
  const username = scoped("choosepreview");
  const owner = await apiUser(request, username);
  const prefix = scoped("preview-choice");
  const image = await apiTemplate(request, owner, {
    name: `${prefix} image`,
    defaultLayers: [newTextLayer({ text: "Original image caption" })],
  });
  const panels = await apiTemplate(request, owner, {
    name: `${prefix} panels`,
    panels: {
      layout: "vertical", grid: true, mirror: false, fontSize: 0.07,
      packAssetIds: [image.asset.id],
      defaultPanels: [
        { id: "first", assetId: image.asset.id, text: "First panel" },
        { id: "second", assetId: image.asset.id, text: "Second panel" },
      ],
    },
  });
  await page.goto("/create");
  await signIn(page, username);
  const creator = page.getByTestId("ai-creator");
  const search = creator.getByTestId("ai-template-search");
  const canvas = creator.getByTestId("ai-canvas");
  const captions = creator.getByTestId("creator-caption");
  const imageOption = creator.locator(`[data-testid="ai-template-option"][data-template-id="${image.id}"]`);
  const panelOption = creator.locator(`[data-testid="ai-template-option"][data-template-id="${panels.id}"]`);
  await expect(creator).toHaveAttribute("aria-busy", "false");
  for (const id of ["creator-tabs", "creator-caption", "ai-title", "creator-download", "ai-publish"]) {
    await expect(creator.getByTestId(id)).toHaveCount(0);
  }
  await search.fill(prefix);
  await imageOption.hover();
  await expect(canvas).toHaveAttribute("data-template-id", image.id);
  await expect(canvas).toHaveAttribute("data-ready", "true");
  await expect(canvas).toHaveAttribute("role", "img");
  const imagePixels = await canvas.evaluate((node: HTMLCanvasElement) => node.toDataURL());
  await panelOption.hover();
  await expect(canvas).toHaveAttribute("data-template-id", panels.id);
  await expect(canvas).toHaveAttribute("data-ready", "true");
  expect(await canvas.evaluate((node: HTMLCanvasElement) => node.toDataURL())).not.toBe(imagePixels);
  await expect(captions).toHaveCount(0);
  await imageOption.focus();
  await expect(canvas).toHaveAttribute("data-template-id", image.id);
  await imageOption.press("Enter");
  await expect(creator.getByTestId("ai-template-results")).toHaveCount(0);
  await expect(captions).toHaveCount(1);
  await expect(creator.getByTestId("creator-download")).toBeEnabled();
  await captions.first().fill("Keep this draft");
  await creator.getByTestId("ai-title").fill("Keep this title");
  const toolbar = creator.getByTestId("creator-toolbar");
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect.poll(() => toolbar.evaluate((node) => node.getAnimations().length)).toBe(0);
    const row = (await toolbar.boundingBox())!;
    const field = (await search.boundingBox())!;
    const tabs = (await creator.getByTestId("creator-tabs").boundingBox())!;
    const full = (await creator.getByTestId("ai-full-editor").boundingBox())!;
    expect(tabs.x).toBeCloseTo(row.x, 0);
    expect(tabs.y + tabs.height / 2).toBeCloseTo(field.y + field.height / 2, 0);
    expect(full.x + full.width).toBeLessThanOrEqual(field.x);
    expect(field.width).toBeGreaterThan(40);
    expect(field.x + field.width).toBeLessThanOrEqual(row.x + row.width + 1);
    await search.click();
    await expect(creator.getByTestId("creator-tabs")).toHaveCount(0);
    await expect.poll(() => search.evaluate((node) => node.getBoundingClientRect().width)).toBeCloseTo(row.width, 0);
    await imageOption.click();
    await expect(captions.first()).toHaveValue("Keep this draft");
  }
  await page.setViewportSize({ width: 1280, height: 1000 });
  await search.fill(prefix);
  await panelOption.hover();
  await expect(canvas).toHaveAttribute("data-template-id", panels.id);
  await expect(creator.getByTestId("creator-download")).toHaveCount(0);
  await search.hover();
  await expect(canvas).toHaveAttribute("data-template-id", image.id);
  await expect(canvas).toHaveAttribute("data-updates", "1");
  await imageOption.click();
  await expect(captions.first()).toHaveValue("Keep this draft");
  await expect(creator.getByTestId("ai-title")).toHaveValue("Keep this title");
  await search.fill(prefix);
  await panelOption.click();
  await expect(creator.getByTestId("ai-template-results")).toHaveCount(0);
  await expect(captions).toHaveCount(2);
  await expect(captions.first()).toHaveValue("First panel");
  await expect(captions.last()).toHaveValue("Second panel");
});

test("Quick Creator: keyless captions preview, download without a title, switch templates and continue editing", async ({ page, request }) => {
  const username = scoped("manualcreator");
  const owner = await apiUser(request, username);
  const template = await apiTemplate(request, owner, { name: scoped("manual-captions") });
  const other = await apiTemplate(request, owner, { name: scoped("manual-other"), file: "panel-a.jpg" });
  await page.goto("/create");
  await signIn(page, username);
  const creator = page.getByTestId("ai-creator");
  await pickTemplate(creator, template, false);
  const captions = creator.getByTestId("creator-caption");
  const canvas = creator.getByTestId("ai-canvas");
  const pixels = () => canvas.evaluate((node: HTMLCanvasElement) => node.toDataURL());
  const before = await pixels();
  const writes: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && /^\/(?:api|storage)\//.test(new URL(req.url()).pathname)) writes.push(req.url());
  });
  await captions.nth(0).fill("No key, just captions");
  await captions.nth(1).fill("");
  await expect.poll(pixels).not.toBe(before);
  await creator.getByTestId("creator-tab-ai").click();
  await expect(captions).toHaveCount(0);
  await expect(creator.getByTestId("ai-no-agent")).toBeVisible();
  await creator.getByTestId("creator-tab-quick").click();
  await expect(captions.nth(0)).toHaveValue("No key, just captions");
  await expect(captions.nth(1)).toHaveValue("");
  await creator.getByTestId("ai-publish").click();
  await expect(creator.getByTestId("ai-title")).toHaveAttribute("aria-invalid", "true");
  const [quickDownload] = await Promise.all([
    page.waitForEvent("download"),
    creator.getByTestId("creator-download").click(),
  ]);
  const quickBytes = readFileSync((await quickDownload.path())!);
  expect(pngSize(quickBytes)).toEqual({ width: 1200, height: 900 });
  expect(writes).toEqual([]);
  await expect(page).toHaveURL(/\/create$/);
  await creator.getByTestId("ai-title").fill("Manual draft");
  await expect(creator.getByTestId("ai-title")).not.toHaveAttribute("aria-invalid", "true");
  await creator.getByTestId("ai-full-editor").click();
  await expect(page.getByTestId("stage-canvas")).toHaveAttribute("data-ready", "true");
  await expect(page.getByTestId("layer-text").nth(0)).toHaveValue("No key, just captions");
  await expect(page.getByTestId("layer-text").nth(1)).toHaveValue("");
  await expect(page.getByTestId("meme-title")).toHaveValue("Manual draft");
  const [editorDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId("download-export").click(),
  ]);
  expect(readFileSync((await editorDownload.path())!)).toEqual(quickBytes);

  await page.goto("/create");
  await pickTemplate(creator, template, false);
  await captions.nth(0).fill("Must not leak to another template");
  await pickTemplate(creator, other, false);
  await expect(captions.nth(0)).toHaveValue("TOP TEXT");
  await expect(captions.nth(1)).toHaveValue("BOTTOM TEXT");
  await captions.nth(0).fill("Published without AI");
  await creator.getByTestId("ai-title").fill("Manual publication");
  await creator.getByTestId("ai-publish").click();
  const published = await apiGet<Meme>(request, `/api/memes/${await memeIdFromUrl(page)}`, owner);
  expect(published.templateId).toBe(other.id);
  expect(published.layers.filter((layer) => layer.type === "text").map((layer) => layer.text)).toEqual(["Published without AI", "BOTTOM TEXT"]);
  expect(published.postedAt).not.toBeNull();
});

test("Quick Creator: long caption lists scroll without hiding later edits or growing the card", async ({ page, request }) => {
  const username = scoped("scrollcaptions");
  const owner = await apiUser(request, username);
  const short = await apiTemplate(request, owner, { name: scoped("two-captions") });
  const long = await apiTemplate(request, owner, {
    name: scoped("many-captions"),
    assetId: short.asset.id,
    defaultLayers: Array.from({ length: 5 }, (_, index) => newTextLayer({ id: `caption-${index}`, text: `Caption ${index + 1}` })),
  });
  await page.goto("/create");
  await signIn(page, username);
  const creator = page.getByTestId("ai-creator");
  const list = creator.getByTestId("creator-quick-panel");
  const captions = creator.getByTestId("creator-caption");
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await pickTemplate(creator, short, false);
    expect(await list.evaluate((node) => node.scrollHeight <= node.clientHeight)).toBe(true);
    await pickTemplate(creator, long, false);
    const bounds = await captions.evaluateAll((nodes) => {
      const container = nodes[0]!.closest('[data-testid="creator-quick-panel"]')!;
      const listRect = container.getBoundingClientRect();
      return nodes.map((node) => {
        const rect = node.getBoundingClientRect();
        return { top: rect.top - listRect.top, bottom: rect.bottom - listRect.top, limit: listRect.height };
      });
    });
    expect(bounds[0]!.top).toBeGreaterThanOrEqual(0);
    expect(bounds[1]!.bottom).toBeLessThanOrEqual(bounds[1]!.limit);
    expect(bounds[2]!.top).toBeLessThan(bounds[2]!.limit);
    expect(bounds[2]!.bottom).toBeGreaterThan(bounds[2]!.limit);
    expect(bounds[3]!.top).toBeGreaterThan(bounds[3]!.limit);
    const height = (await creator.boundingBox())!.height;
    await captions.first().focus();
    for (let index = 0; index < 4; index++) await page.keyboard.press("Tab");
    await expect(captions.last()).toBeFocused();
    expect(await list.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
    await captions.last().fill("Edited beyond the fold");
    await expect(creator.getByTestId("ai-canvas")).toHaveAttribute("data-ready", "true");
    expect((await creator.boundingBox())!.height).toBeCloseTo(height, 0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await creator.getByTestId("ai-full-editor").click();
  await expect(page.getByTestId("layer-text").last()).toHaveValue("Edited beyond the fold");
});

test("Quick Creator: keyless panel captions download and publish without flattening their editable composition", async ({ page, request }) => {
  const username = scoped("manualpanels");
  const owner = await apiUser(request, username);
  const pack = await Promise.all(["panel-a.jpg", "panel-b.jpg"].map((file) => apiUpload(request, owner, file)));
  const template = await apiTemplate(request, owner, {
    name: scoped("manual-panel-pack"),
    panels: {
      layout: "horizontal", grid: false, mirror: true, fontSize: 0.07,
      packAssetIds: pack.map((asset) => asset.id),
      defaultPanels: pack.map((asset, index) => ({ id: `manual-${index}`, assetId: asset.id, text: index === 0 ? "before" : "after" })),
    },
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/create");
  await signIn(page, username);
  const creator = page.getByTestId("ai-creator");
  await pickTemplate(creator, template, false);
  const canvas = creator.getByTestId("ai-canvas");
  const pixels = () => canvas.evaluate((node: HTMLCanvasElement) => node.toDataURL());
  const original = await pixels();
  await creator.getByTestId("creator-caption").nth(0).fill("Before the quick editor");
  await creator.getByTestId("creator-caption").nth(1).fill("");
  await expect.poll(pixels).not.toBe(original);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const [file] = await Promise.all([page.waitForEvent("download"), creator.getByTestId("creator-download").click()]);
  const bytes = readFileSync((await file.path())!);
  await creator.getByTestId("ai-title").fill("Manual panel composition");
  await creator.getByTestId("ai-full-editor").click();
  await expect(page.getByTestId("panel-text").nth(0)).toHaveValue("Before the quick editor");
  await expect(page.getByTestId("panel-text").nth(1)).toHaveValue("");
  await expect(page.getByTestId("layout-horizontal")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("panel-mirror")).toHaveAttribute("aria-pressed", "true");
  await page.goto("/create");
  await pickTemplate(creator, template, false);
  await creator.getByTestId("creator-caption").nth(0).fill("Before the quick editor");
  await creator.getByTestId("creator-caption").nth(1).fill("");
  await creator.getByTestId("ai-title").fill("Manual panel composition");
  await creator.getByTestId("ai-publish").click();
  const published = await apiGet<Meme>(request, `/api/memes/${await memeIdFromUrl(page)}`, owner);
  expect(published.templateId).toBe(template.id);
  expect(published.layers).toEqual([]);
  expect(published.panels).toEqual({
    layout: "horizontal", grid: false, mirror: true, fontSize: 0.07,
    panels: [
      { id: "manual-0", assetId: pack[0]!.id, text: "Before the quick editor" },
      { id: "manual-1", assetId: pack[1]!.id, text: "" },
    ],
  });
  expect(await download(request, published.outputAsset)).toEqual(bytes);
});
