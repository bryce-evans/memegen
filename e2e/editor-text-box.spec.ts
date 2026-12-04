import type { Meme, TextLayer } from "@memegen/shared";
import { expect, scoped, test } from "./test.ts";
import { apiGet, download, editFixture, memeIdFromUrl, pngSize } from "./helpers.ts";

test("text boxes: raising the max size grows the box to show it; corner handles resize the box", async ({ page, request }) => {
  const { user } = await editFixture(page, request, scoped("boxer"), "still.png");
  const layer = page.getByTestId("layer-item").first();
  const textBox = page.getByTestId("layer-box").first();
  await layer.getByTestId("layer-settings-toggle").click();
  await expect(layer.getByTestId("text-box-height")).toHaveCount(0);
  await expect(layer.getByTestId("text-box-width")).toHaveCount(0);

  // Text shrinks to fit its box, so a larger max size would change nothing unless the box grows with it.
  const small = (await textBox.boundingBox())!;
  await layer.getByTestId("layer-font-size").fill("20");
  await expect.poll(async () => (await textBox.boundingBox())!.height).toBeGreaterThan(small.height * 1.5);

  // The selected text layer shows its box with corner handles; dragging one resizes the box about the opposite corner.
  await textBox.click();
  const frame = page.getByTestId("text-box-frame");
  await expect(frame).toBeVisible();
  const before = (await frame.boundingBox())!;
  const handle = (await frame.getByTestId("text-box-handle").and(page.locator('[data-corner="se"]')).boundingBox())!;
  const from = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - before.width / 2, from.y + 40, { steps: 5 });
  await page.mouse.up();
  const after = (await frame.boundingBox())!;
  expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(after.width - before.width / 2)).toBeLessThanOrEqual(2);
  expect(Math.abs(after.height - (before.height + 40))).toBeLessThanOrEqual(2);
  const stage = (await page.getByTestId("stage-canvas").boundingBox())!;
  const boxHeight = after.height / stage.height;

  await page.getByTestId("meme-title").fill("E2E text box");
  await page.getByTestId("save-draft").click();
  const id = await memeIdFromUrl(page);
  const saved = (await apiGet<Meme>(request, `/api/memes/${id}`, user)).layers[0] as TextLayer;
  expect(saved.fontSize).toBe(0.2);
  expect(saved.maxWidth).toBeCloseTo(0.48, 1);
  expect(saved.maxHeight).toBeCloseTo(boxHeight, 1);
});

test("caption boxes: corner drags wrap text and resize the band without changing font size, then survive export and re-edit", async ({ page, request }) => {
  // Avoid the stage's viewport-height cap so wrapping does not also change its displayed width.
  await page.setViewportSize({ width: 1280, height: 1600 });
  const { user } = await editFixture(page, request, scoped("caption-boxer"), "still.png");
  await page.getByTestId("top-section-toggle").click();
  const item = page.getByTestId("layer-item").first();
  await item.getByTestId("layer-settings-toggle").click();
  // Make the one-line glyph height exceed the stored minimum, as well as testing extra wrapped-line growth.
  await item.getByTestId("layer-font-size").fill("40");
  await item.getByTestId("top-section-height").fill("5");
  const frame = page.getByTestId("text-box-frame");
  await expect(frame.getByTestId("text-box-handle")).toHaveCount(4);
  const emptyHeight = (await frame.boundingBox())!.height;
  await item.getByTestId("layer-text").fill("one two three four five six seven eight nine ten ".repeat(2).trim());
  await expect.poll(async () => (await frame.boundingBox())!.height).toBeGreaterThan(emptyHeight);
  const fontSize = await item.getByTestId("layer-font-size").inputValue();
  const initialHeight = Number(await item.getByTestId("top-section-height").inputValue());
  const canvas = page.getByTestId("stage-canvas");
  const before = (await frame.boundingBox())!;
  const stageBefore = (await canvas.boundingBox())!;
  const anchorY = (before.y + before.height / 2 - stageBefore.y) / before.height;
  const corner = frame.getByTestId("text-box-handle").and(page.locator('[data-corner="se"]'));
  const start = (await corner.boundingBox())!;
  const from = { x: start.x + start.width / 2, y: start.y + start.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - before.width / 2, from.y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => Math.abs((await frame.boundingBox())!.width - before.width / 2)).toBeLessThanOrEqual(2);
  await expect.poll(async () => (await frame.boundingBox())!.height).toBeGreaterThan(before.height + 10);
  const wrapped = (await frame.boundingBox())!;
  expect(Math.abs(wrapped.x - before.x)).toBeLessThanOrEqual(2);
  await expect(item.getByTestId("layer-font-size")).toHaveValue(fontSize);
  await expect(item.getByTestId("top-section-height")).toHaveValue(String(initialHeight));

  // Vertical corner movement changes the minimum band height, not the ignored maxHeight or font reference.
  const stageWrapped = (await canvas.boundingBox())!;
  const lower = (await corner.boundingBox())!;
  const lowerFrom = { x: lower.x + lower.width / 2, y: lower.y + lower.height / 2 };
  await page.mouse.move(lowerFrom.x, lowerFrom.y);
  await page.mouse.down();
  await page.mouse.move(lowerFrom.x, lowerFrom.y);
  await expect(item.getByTestId("top-section-height")).toHaveValue(String(initialHeight));
  const stationary = (await frame.boundingBox())!;
  expect(Math.abs(stationary.y - wrapped.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(stationary.height - wrapped.height)).toBeLessThanOrEqual(1);
  await page.mouse.move(lowerFrom.x, lowerFrom.y + stageWrapped.width / 10, { steps: 5 });
  await page.mouse.up();
  const resizedHeight = Number(await item.getByTestId("top-section-height").inputValue());
  expect(resizedHeight).toBeGreaterThan(initialHeight + 10);
  await expect(item.getByTestId("layer-font-size")).toHaveValue(fontSize);
  await expect.poll(async () => (await frame.boundingBox())!.height).toBeGreaterThan(wrapped.height + stageWrapped.width * 0.08);
  const resized = (await frame.boundingBox())!;
  expect(resized.height - wrapped.height).toBeLessThanOrEqual(stageWrapped.width * 0.12);
  const stageResized = (await canvas.boundingBox())!;
  const widthFraction = resized.width / stageResized.width;
  const previewAspect = stageResized.height / stageResized.width;
  expect((resized.y + resized.height / 2 - stageResized.y) / resized.height).toBeCloseTo(anchorY, 2);

  await page.getByTestId("meme-title").fill("E2E resized caption");
  await page.getByTestId("save-draft").click();
  const id = await memeIdFromUrl(page);
  const meme = await apiGet<Meme>(request, `/api/memes/${id}`, user);
  const saved = meme.layers[0] as TextLayer;
  expect(saved.maxWidth).toBeCloseTo(widthFraction, 2);
  expect(Math.round(saved.topSection!.height * 100)).toBe(resizedHeight);
  expect(saved.y).toBeCloseTo(anchorY, 2);
  expect(Math.round(saved.fontSize * saved.topSection!.fontHeight! * 640)).toBe(Number(fontSize));
  for (const value of [saved.maxWidth, saved.maxHeight, saved.topSection!.height, saved.topSection!.fontHeight!]) {
    expect(Number.isFinite(value)).toBe(true);
    expect(value).toBeGreaterThan(0);
    expect(value).toBeLessThanOrEqual(1);
  }
  const output = pngSize(await download(request, meme.outputAsset));

  await page.goto(`/create?meme=${id}`);
  await expect(canvas).toHaveAttribute("data-ready", "true");
  await item.getByTestId("layer-settings-toggle").click();
  await item.getByTestId("layer-text").click();
  await expect(item.getByTestId("layer-font-size")).toHaveValue(fontSize);
  await expect(item.getByTestId("top-section-height")).toHaveValue(String(resizedHeight));
  await expect(frame.getByTestId("text-box-handle")).toHaveCount(4);
  await expect.poll(async () => (await frame.boundingBox())!.width / (await canvas.boundingBox())!.width).toBeCloseTo(widthFraction, 2);
  await expect.poll(async () => {
    const stage = (await canvas.boundingBox())!;
    return stage.height / stage.width;
  }).toBeCloseTo(previewAspect, 2);

  // Compare at the export's raster size: font/line-height rounding differs across resolutions.
  await canvas.evaluate((element, width) => {
    (element as HTMLCanvasElement).style.width = `${width / window.devicePixelRatio}px`;
  }, output.width);
  await expect.poll(() => canvas.evaluate((element) => [
    (element as HTMLCanvasElement).width, (element as HTMLCanvasElement).height,
  ])).toEqual([output.width, output.height]);
});

test("text boxes: the selected box's handle rotates it; ⌘⌫ removes the box rather than clearing its text", async ({ page, request }) => {
  await editFixture(page, request, scoped("boxturner"), "still.png");
  const items = page.getByTestId("layer-item");
  const count = await items.count();
  const layer = items.first();
  const layerId = (await layer.getAttribute("data-layer-id"))!;
  const textBox = page.getByTestId("layer-box").first();
  await layer.getByTestId("layer-settings-toggle").click();

  await textBox.click();
  const box = (await textBox.boundingBox())!;
  const mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const knob = (await page.getByTestId("text-box-rotate-handle").boundingBox())!;
  await page.mouse.move(knob.x + knob.width / 2, knob.y + knob.height / 2);
  await page.mouse.down();
  await page.mouse.move(mid.x + 150, mid.y, { steps: 5 }); // from straight above the center to its right: +90°
  await page.mouse.up();
  await expect.poll(async () => {
    const rotated = (await textBox.boundingBox())!;
    return Math.abs(rotated.height - box.width);
  }).toBeLessThanOrEqual(2);

  // Pressing the box focuses its text; ⌘⌫ there removes the whole layer.
  await textBox.click();
  await expect(layer.getByTestId("layer-text")).toBeFocused();
  await page.keyboard.press("Meta+Backspace");
  await expect(items).toHaveCount(count - 1);
  await expect(page.locator(`[data-testid="layer-item"][data-layer-id="${layerId}"]`)).toHaveCount(0);
});

test("preview: the box beside the template's title hides every box and handle, and unchecking brings them back", async ({ page, request }) => {
  await editFixture(page, request, scoped("previewer"), "still.png");
  const stage = page.getByTestId("stage");
  const boxes = page.getByTestId("layer-box");
  const count = await boxes.count();
  await boxes.first().click();
  await expect(page.getByTestId("text-box-frame")).toBeVisible();

  const preview = page.getByTestId("template-details").getByTestId("stage-preview");
  await preview.check();
  await expect(stage).toHaveAttribute("data-preview", "true");
  await expect(boxes).toHaveCount(0);
  await expect(page.getByTestId("text-box-frame")).toHaveCount(0);
  await expect(page.getByTestId("stage-canvas")).toHaveAttribute("data-ready", "true");

  // Unchecked, editing picks up where it left off: the same boxes, the selected one still framed.
  await preview.uncheck();
  await expect(stage).not.toHaveAttribute("data-preview");
  await expect(boxes).toHaveCount(count);
  await expect(page.getByTestId("text-box-frame")).toBeVisible();
});
