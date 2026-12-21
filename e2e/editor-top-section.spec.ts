import { readFileSync } from "node:fs";
import { ASSETS_QUERY_MAX_LIMIT, type Asset, type Meme, type Page, type TextLayer } from "@memegen/shared";
import { expect, scoped, test } from "./test.ts";
import { apiGet, download, dragLayer, editFixture, fixture, memeIdFromUrl, outputPixel, pngSize, stagePixels } from "./helpers.ts";
import { E2E_ENV } from "./environment.ts";

/** Stage canvas height / width (the width itself follows the aspect, so compare ratios). */
const stageAspect = (page: import("@playwright/test").Page) =>
  page.getByTestId("stage-canvas").evaluate((c) => (c as HTMLCanvasElement).height / (c as HTMLCanvasElement).width);

test("top section: dark and light themes preserve text colors, save, export, and switch off", async ({ page, request }) => {
  // Keep the preview below its 68vh cap so band-height changes do not also change canvas raster resolution.
  await page.setViewportSize({ width: 1280, height: 1200 });
  const { user } = await editFixture(page, request, scoped("captioner"), "still.png"); // 640x480
  const items = page.getByTestId("layer-item");
  const toggle = page.getByTestId("top-section-toggle");
  await expect(items).toHaveCount(2);
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  expect(await stageAspect(page)).toBeCloseTo(480 / 640, 2);

  // On: the band's text is layer 0.
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(items).toHaveCount(3);
  await expect(items.first()).toHaveAttribute("data-top-section", "true");
  await expect(items.first()).toHaveClass(/selected/);

  // Its settings size the band.
  let shown = await stagePixels(page);
  await items.first().getByTestId("layer-settings-toggle").click();
  const settings = items.first();
  await settings.getByTestId("top-section-height").fill("10");
  await expect.poll(() => stageAspect(page)).toBeCloseTo((480 + 64) / 640, 2);
  const fontNames = await settings.getByTestId(/^font-option-/).allTextContents();
  expect(fontNames.filter((name) => name === "Arial")).toEqual(["Arial"]);
  expect(fontNames.slice(0, 2)).toEqual(["Arial", "Arial Bold"]);
  expect(fontNames).toEqual([...fontNames].sort((a, b) => a.localeCompare(b)));
  const dark = settings.getByTestId("top-section-dark");
  const lightTheme = settings.getByTestId("top-section-light");
  const corner = () => page.getByTestId("stage-canvas").evaluate((c) =>
    [...(c as HTMLCanvasElement).getContext("2d")!.getImageData(2, 2, 1, 1).data]);
  await expect(dark).toHaveAttribute("aria-pressed", "true");
  await expect(settings.getByTestId("layer-align-left")).toHaveAttribute("aria-pressed", "true");
  const initialSize = await settings.getByTestId("layer-font-size").inputValue();
  const inkWidth = () => page.getByTestId("stage-canvas").evaluate((element) => {
    const canvas = element as HTMLCanvasElement;
    const height = Number((document.querySelector('[data-testid="top-section-height"]') as HTMLInputElement).value) / 100;
    const pixels = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, 2 * Math.round(canvas.width * height / 2)).data;
    let left = canvas.width, right = -1;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i]! > 200 && pixels[i + 1]! > 200 && pixels[i + 2]! > 200) {
        const x = (i / 4) % canvas.width;
        left = Math.min(left, x);
        right = Math.max(right, x);
      }
    }
    return (right - left + 1) / canvas.width;
  });
  await expect(settings.getByTestId("layer-color")).toHaveValue("#ffffff");
  await expect.poll(corner).toEqual([0, 0, 0, 255]);
  const originalInkWidth = await inkWidth();
  await lightTheme.click();
  await expect(lightTheme).toHaveAttribute("aria-pressed", "true");
  await expect(dark).toHaveAttribute("aria-pressed", "false");
  await expect(settings.getByTestId("layer-color")).toHaveValue("#000000");
  await expect.poll(corner).toEqual([255, 255, 255, 255]);
  await dark.click();
  await expect(settings.getByTestId("layer-color")).toHaveValue("#ffffff");
  await settings.getByTestId("top-section-height").fill("5");
  await expect.poll(() => stageAspect(page)).toBeCloseTo((480 + 32) / 640, 2);
  await expect(dark).toHaveAttribute("aria-pressed", "true");
  await expect(settings.getByTestId("layer-font-size")).toHaveValue(initialSize);
  await expect.poll(inkWidth).toBeCloseTo(originalInkWidth, 2);
  await items.first().getByTestId("top-section-height").fill("30");
  await expect.poll(() => stageAspect(page)).toBeCloseTo((480 + 192) / 640, 2);
  await expect(settings.getByTestId("layer-font-size")).toHaveValue(initialSize);
  await expect.poll(inkWidth).toBeCloseTo(originalInkWidth, 2);
  await expect.poll(() => stagePixels(page)).not.toBe(shown);
  await items.first().getByTestId("layer-text").fill("when the build passes");
  await expect.poll(() => stageAspect(page)).toBeCloseTo((480 + 192) / 640, 2);

  // More lines grow the band by their height (same padding); the text never shrinks to fit it.
  await items.first().getByTestId("layer-text").fill("when the build passes on the first try ".repeat(5).trim());
  await expect.poll(() => stageAspect(page)).toBeGreaterThan((480 + 192) / 640);
  await items.first().getByTestId("layer-text").fill("when the build passes");
  await expect.poll(() => stageAspect(page)).toBeCloseTo((480 + 192) / 640, 2);

  await page.getByTestId("meme-title").fill("E2E top section");
  await page.getByTestId("save-draft").click();
  const id = await memeIdFromUrl(page);
  const meme = await apiGet<Meme>(request, `/api/memes/${id}`, user);
  const first = meme.layers[0] as TextLayer;
  expect([first.type, first.text, first.topSection]).toEqual(["text", "when the build passes", { height: 0.3, fontHeight: 0.1, dark: true }]);
  expect(Math.round(first.fontSize * 64)).toBe(Number(initialSize));
  expect(first.systemFont).toBe("arial");

  // The exported band has the same dimensions and black background as the preview.
  const output = await download(request, meme.outputAsset);
  const size = pngSize(output);
  expect(size.height / size.width).toBeCloseTo((480 + 192) / 640, 2);
  expect(await outputPixel(page, meme.outputAsset, { x: 2, y: 2 })).toEqual([0, 0, 0, 255]);

  // Re-editing restores it; switching it off removes the band and its text.
  await page.goto(`/create?meme=${id}`);
  await expect(page.getByTestId("stage-canvas")).toHaveAttribute("data-ready", "true");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await items.first().getByTestId("layer-settings-toggle").click();
  await expect(dark).toHaveAttribute("aria-pressed", "true");
  await expect(settings.getByTestId("top-section-height")).toHaveValue("30");
  await expect(settings.getByTestId("layer-font-size")).toHaveValue(initialSize);
  await expect(settings.getByTestId("layer-font")).toHaveAttribute("data-value", "arial");
  await settings.getByTestId("layer-text").fill("BIG");
  await settings.getByTestId("layer-font-size").press("Home");
  await expect(settings.getByTestId("layer-font-size")).toHaveValue("8");
  await settings.getByTestId("layer-font-size").press("End");
  await settings.getByTestId("top-section-height").fill("5");
  await lightTheme.click();
  await page.getByTestId("save-draft").click();
  await memeIdFromUrl(page);
  const light = await apiGet<Meme>(request, `/api/memes/${id}`, user);
  expect((light.layers[0] as TextLayer).topSection?.dark).toBe(false);
  expect((light.layers[0] as TextLayer).fontSize).toBe(1.5);
  const largeOutput = pngSize(await download(request, light.outputAsset));
  expect(largeOutput.height / largeOutput.width).toBeGreaterThan((480 + 32) / 640);
  expect(await outputPixel(page, light.outputAsset, { x: 2, y: 2 })).toEqual([255, 255, 255, 255]);
  await page.goto(`/create?meme=${id}`);
  await expect(page.getByTestId("stage-canvas")).toHaveAttribute("data-ready", "true");
  await items.first().getByTestId("layer-settings-toggle").click();
  await expect(dark).toHaveAttribute("aria-pressed", "false");
  await expect(lightTheme).toHaveAttribute("aria-pressed", "true");
  await expect(settings.getByTestId("layer-font-size")).toHaveValue("96");
  shown = await stagePixels(page);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(items).toHaveCount(2);
  await expect(items.and(page.locator('[data-top-section="true"]'))).toHaveCount(0);
  await expect.poll(() => stageAspect(page)).toBeCloseTo(480 / 640, 2);
});

test("top section: a layer on the media drags all the way up through a band taller than half the media", async ({ page, request }) => {
  await editFixture(page, request, scoped("bandDragger"), "still.png"); // 640x480
  const items = page.getByTestId("layer-item");
  await page.getByTestId("top-section-toggle").click();
  await items.first().getByTestId("layer-settings-toggle").click();
  await items.first().getByTestId("top-section-height").fill("100"); // ≥ 640px band (its text may wrap): ≥ 1.33 media heights
  await expect.poll(() => stageAspect(page)).toBeGreaterThanOrEqual((480 + 640) / 640 - 0.01);

  // Layer 1 is the media's top text; drag its center to the canvas's top edge (the old -0.5 floor stopped it 400px of
  // canvas below that).
  const canvas = (await page.getByTestId("stage-canvas").boundingBox())!;
  const box = (await page.getByTestId("layer-box").nth(1).boundingBox())!;
  await dragLayer(page, 1, 0, canvas.y - (box.y + box.height / 2));
  await expect
    .poll(async () => {
      const moved = (await page.getByTestId("layer-box").nth(1).boundingBox())!;
      return moved.y + moved.height / 2 - canvas.y;
    })
    .toBeLessThan(2);
});

test("caption presets are ordered and monochrome styles follow the theme without recoloring greentext", async ({ page, request }) => {
  // This spec must not depend on the style-presets spec installing its font first.
  const fonts = await apiGet<Page<Asset>>(request, `/storage/assets?kind=font&limit=${ASSETS_QUERY_MAX_LIMIT}`);
  if (!fonts.items.some((font) => font.name === "Noto Sans Bold")) {
    const response = await request.post(`${E2E_ENV.STORAGE_URL}/assets`, {
      headers: { "x-internal-token": E2E_ENV.INTERNAL_TOKEN },
      multipart: { file: { name: "NotoSans-Bold.ttf", mimeType: "font/ttf", buffer: readFileSync(fixture("NotoSans-Bold.ttf")) }, name: "Noto Sans Bold" },
    });
    expect(response.status()).toBe(201);
  }
  await editFixture(page, request, scoped("arial-theme"), "still.png");
  await page.getByTestId("top-section-toggle").click();
  const item = page.getByTestId("layer-item").first();
  await item.getByTestId("layer-settings-toggle").click();
  await expect.poll(() => item.getByTestId(/^layer-preset-(?!sample-)/).evaluateAll((elements) =>
    elements.map((element) => element.getAttribute("data-testid")))).toEqual([
      "layer-preset-arial", "layer-preset-black", "layer-preset-greentext",
    ]);
  const arial = item.getByTestId("layer-preset-arial");
  const light = item.getByTestId("top-section-light");
  const dark = item.getByTestId("top-section-dark");
  const color = item.getByTestId("layer-color");
  const sample = item.getByTestId("layer-preset-sample-arial");
  const otherSwatches = () => item.getByTestId("layer-preset-sample-greentext").evaluateAll((elements) =>
    elements.map((element) => {
      const style = getComputedStyle(element);
      return [style.color, style.webkitTextStroke];
    }));
  const swatchBackgrounds = () => item.getByTestId(/^layer-preset-sample-/).evaluateAll((elements) =>
    [...new Set(elements.map((element) => getComputedStyle(element).backgroundColor))]);
  await expect(arial).toHaveAttribute("aria-pressed", "true");
  await expect(sample).toHaveCSS("color", "rgb(255, 255, 255)");
  await expect.poll(swatchBackgrounds).toEqual(["rgb(0, 0, 0)"]);
  const fixedSwatches = await otherSwatches();

  await item.getByTestId("layer-text").fill("Keep this caption");
  await item.getByTestId("layer-style").selectOption("upper");
  await item.getByTestId("layer-font-size").fill("40");
  await expect(arial).toHaveAttribute("aria-pressed", "true");
  await light.click();
  await expect(arial).toHaveAttribute("aria-pressed", "true");
  await expect(color).toHaveValue("#000000");
  await expect(sample).toHaveCSS("color", "rgb(0, 0, 0)");
  await expect.poll(swatchBackgrounds).toEqual(["rgb(255, 255, 255)"]);
  expect(await otherSwatches()).toEqual(fixedSwatches);
  await dark.click();
  await expect(color).toHaveValue("#ffffff");
  await expect.poll(swatchBackgrounds).toEqual(["rgb(0, 0, 0)"]);
  await expect(item.getByTestId("layer-style")).toHaveValue("upper");
  await expect(item.getByTestId("layer-font-size")).toHaveValue("40");

  const bold = item.getByTestId("layer-preset-black");
  const boldSample = item.getByTestId("layer-preset-sample-black");
  await expect(boldSample).toHaveCSS("color", "rgb(255, 255, 255)");
  await bold.click();
  await expect(color).toHaveValue("#ffffff");
  await expect(bold).toHaveAttribute("aria-pressed", "true");
  await light.click();
  await expect(boldSample).toHaveCSS("color", "rgb(0, 0, 0)");
  await expect(color).toHaveValue("#000000");
  await expect(bold).toHaveAttribute("aria-pressed", "true");
  await dark.click();
  await expect(color).toHaveValue("#ffffff");
  await expect(bold).toHaveAttribute("aria-pressed", "true");

  // Regular Arial greentext is not the monochrome Arial preset.
  await item.getByTestId("layer-preset-greentext").click();
  await light.click();
  await expect(color).toHaveValue("#789922");
  await expect(item.getByTestId("layer-preset-greentext")).toHaveAttribute("aria-pressed", "true");
  await arial.click();
  await expect(color).toHaveValue("#000000");
  await expect(arial).toHaveAttribute("aria-pressed", "true");
  await dark.click();
  await expect(color).toHaveValue("#ffffff");

  // Editing any font/fill/outline setting clears selection and stops automatic recoloring.
  for (const [field, value] of [
    ["layer-font", "arial-bold"], ["layer-color", "#123456"],
    ["layer-stroke-color", "#123456"], ["layer-stroke-width", "5"],
  ]) {
    await arial.click();
    if (field === "layer-font") {
      await item.getByTestId("layer-font").click();
      await item.getByTestId(`font-option-${value}`).click();
    } else await item.getByTestId(field!).fill(value!);
    await expect(arial).toHaveAttribute("aria-pressed", "false");
    const customColor = await color.inputValue();
    await light.click();
    await expect(color).toHaveValue(customColor);
    await expect(arial).toHaveAttribute("aria-pressed", "false");
    await dark.click();
    await expect(color).toHaveValue(customColor);
  }
});
