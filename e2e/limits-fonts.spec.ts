import type { Asset, Meme, TextLayer } from "@memegen/shared";
import { expect, scoped, test } from "./test.ts";
import { readFileSync } from "node:fs";
import { apiGet, editFixture, fixture, memeIdFromUrl, signIn, stagePixels } from "./helpers.ts";
import { E2E_ENV } from "./environment.ts";

test("upload caps are enforced before upload, with the reason shown", async ({ page }) => {
  await page.goto("/");
  await signIn(page, scoped("rulebreaker"));
  await page.getByTestId("nav-create").click();
  await page.getByTestId("add-template").click();
  const input = page.getByTestId("new-template-file");
  await expect(input).toBeEnabled(); // waits for /storage/limits
  await input.setInputFiles(fixture("too-wide.gif"));
  await expect(page.getByTestId("new-template-error")).toContainText("1100x60");
  await expect(page.getByTestId("new-template-error")).toContainText("1024");
  await expect(page).toHaveURL(/\/create$/); // never reached the Template Editor
});

test("user font uploads are rejected while built-in fonts remain selectable", async ({ page, request }) => {
  const fontName = scoped("Built-in Font");
  const font = {
    name: "TitilliumWeb-Black.ttf",
    mimeType: "font/ttf",
    buffer: readFileSync(fixture("TitilliumWeb-Black.ttf")),
  };
  const seeded = await request.post(`${E2E_ENV.STORAGE_URL}/assets`, {
    headers: { "x-internal-token": E2E_ENV.INTERNAL_TOKEN },
    multipart: { file: font, name: fontName },
  });
  expect(seeded.status()).toBe(201);
  const installed = await seeded.json() as Asset;
  await editFixture(page, request, scoped("typographer"), "still.png");
  const rejected = await page.request.post("/storage/assets", {
    multipart: { file: { ...font, name: "disguised.png", mimeType: "image/png" } },
  });
  expect(rejected.status()).toBe(403);
  expect(await rejected.json()).toEqual({ error: "font uploads are not allowed" });
  await page.getByTestId("layer-item").first().getByTestId("layer-settings-toggle").click();
  await expect(page.getByTestId("font-upload")).toHaveCount(0);
  const picker = page.getByTestId("layer-font");
  const option = page.getByTestId(`font-option-${installed.id}`);
  // Baseline on the fallback family; the built-in font must visibly change the text.
  await picker.click();
  await page.getByTestId("font-option-fallback").click();
  const before = await stagePixels(page);
  await picker.press("Enter");
  await expect(option).toBeVisible();
  await expect(option).toHaveText(fontName);
  await expect(option).toHaveCSS("font-family", new RegExp(`mg-${installed.id}`));
  await expect.poll(() => page.evaluate((id) =>
    [...document.fonts].find((face) => face.family === `mg-${id}`)?.status, installed.id)).toBe("loaded");
  await option.press("Escape");
  await expect(picker).toBeFocused();
  await expect(option).toBeHidden();
  await picker.press("Enter");
  await option.press("Enter");
  await expect(option).toBeHidden();
  await expect(picker).toHaveCSS("font-family", new RegExp(`mg-${installed.id}`));
  await expect
    .poll(() => stagePixels(page))
    .not.toBe(before);
});

test("Comic Sans changes the preview and survives saving and re-editing", async ({ page, request }) => {
  const { user } = await editFixture(page, request, scoped("comic-sans"), "still.png");
  const item = page.getByTestId("layer-item").first();
  await item.getByTestId("layer-settings-toggle").click();
  const font = item.getByTestId("layer-font");
  await font.click();
  await item.getByTestId("font-option-arial").click();
  const arial = await stagePixels(page);
  await font.click();
  await expect(item.getByTestId("font-option-arial-bold")).toHaveCSS("font-weight", "700");
  await expect(item.getByTestId("font-option-comic-sans")).toHaveCSS("font-family", /Comic Sans/);
  await item.getByTestId("font-option-comic-sans").click();
  await expect(font).toHaveCSS("font-family", /Comic Sans/);
  await expect.poll(() => stagePixels(page)).not.toBe(arial);
  const comicSans = await stagePixels(page);

  await page.getByTestId("meme-title").fill("Comic Sans font");
  await page.getByTestId("save-draft").click();
  const id = await memeIdFromUrl(page);
  const meme = await apiGet<Meme>(request, `/api/memes/${id}`, user);
  expect((meme.layers[0] as TextLayer).systemFont).toBe("comic-sans");
  expect((meme.layers[0] as TextLayer).fontAssetId).toBeNull();

  await page.goto(`/create?meme=${id}`);
  await expect(page.getByTestId("stage-canvas")).toHaveAttribute("data-ready", "true");
  await item.getByTestId("layer-settings-toggle").click();
  await expect(font).toHaveAttribute("data-value", "comic-sans");
  await expect.poll(() => stagePixels(page)).toBe(comicSans);
});
