import assert from "node:assert/strict";
import { test } from "node:test";
import { interpolate, layerStateAt, upsertKeyframe } from "./animation.ts";
import { layerLabels, layerPosition, newImageLayer, newTextLayer, newTopSectionLayer } from "./defaults.ts";
import { DEFAULT_LIMITS, IMAGE_WIDTH_MAX, IMAGE_WIDTH_MIN, limitViolations, STILL_EXPORT_MIN_EDGE, stillExportSize } from "./limits.ts";
import { drawText, growTextBox, layoutText, mockCase, MIN_FONT_PX, type TextContext } from "./text.ts";
import { layerSchema, layersSchema, sessionSchema } from "./schema.ts";
import { canMoveLayer, composedHeight, layerArea, layoutTopSection, moveById, moveLayer, setTopSectionDark, setTopSectionHeight, topSectionFontHeight, topSectionPx } from "./section.ts";
import { badgeFor } from "./badges.ts";
import { panelGrid, panelRules } from "./panels.ts";
import { gifFrameDelayMs } from "./media.ts";
import { aiEditTarget, aiImageUpdate, applyAiEdit, type AiEdit } from "./ai.ts";

const kf = (t: number, x: number, opacity = 1) => ({ t, x, y: 0.5, opacity });

test("interpolate clamps before the first and after the last keyframe", () => {
  const frames = [kf(1, 0.2), kf(3, 0.6)];
  assert.equal(interpolate(frames, 0, "x"), 0.2);
  assert.equal(interpolate(frames, 5, "x"), 0.6);
  assert.equal(interpolate(frames, 3, "x"), 0.6);
});

test("interpolate is linear between keyframes", () => {
  const frames = [kf(0, 0), kf(2, 1, 0), kf(4, 0.5, 1)];
  assert.equal(interpolate(frames, 1, "x"), 0.5);
  assert.equal(interpolate(frames, 1, "opacity"), 0.5);
  assert.equal(interpolate(frames, 3, "x"), 0.75);
});

test("layerStateAt uses static position without keyframes and honors the visibility window inclusively", () => {
  const layer = newTextLayer({ x: 0.3, y: 0.7, start: 1, end: 2 });
  assert.deepEqual(layerStateAt(layer, 1), { x: 0.3, y: 0.7, opacity: 1, visible: true });
  assert.equal(layerStateAt(layer, 2).visible, true);
  assert.equal(layerStateAt(layer, 0.99).visible, false);
  assert.equal(layerStateAt(layer, 2.01).visible, false);
});

test("upsertKeyframe replaces a keyframe at the same time and keeps order", () => {
  const out = upsertKeyframe([kf(0, 0), kf(2, 1)], kf(1, 0.5));
  assert.deepEqual(out.map((k) => k.t), [0, 1, 2]);
  const replaced = upsertKeyframe(out, kf(1.00001, 0.9));
  assert.deepEqual(replaced.map((k) => k.x), [0, 0.9, 1]);
});

test("limitViolations: at the cap passes, one over fails, per kind", () => {
  const L = DEFAULT_LIMITS;
  assert.deepEqual(limitViolations(L.maxBytes, null, L), []);
  assert.equal(limitViolations(L.maxBytes + 1, null, L).length, 1);
  const gif = { kind: "gif" as const, width: L.gif.maxDimension, height: 10, frameCount: L.gif.maxFrames };
  assert.deepEqual(limitViolations(1, gif, L), []);
  assert.equal(limitViolations(1, { ...gif, frameCount: L.gif.maxFrames + 1 }, L).length, 1);
  assert.equal(limitViolations(1, { ...gif, height: L.gif.maxDimension + 1 }, L).length, 1);
  // A 4096px still image is fine, but the same size as a gif is not.
  assert.deepEqual(limitViolations(1, { kind: "image", width: 4096, height: 4096, frameCount: 1 }, L), []);
  assert.equal(limitViolations(1, { kind: "gif", width: 4096, height: 4096, frameCount: 1 }, L).length, 1);
});

test("mockCase alternates letters only", () => {
  assert.equal(mockCase("hello, world"), "hElLo, WoRlD");
});

/** Monospace fake: every character is 0.5em wide. */
function fakeCtx(): TextContext {
  let px = 10;
  const ctx = {
    get font() {
      return `${px}px x`;
    },
    set font(v: string) {
      px = parseFloat(v);
    },
    measureText: (s: string) => ({ width: s.length * px * 0.5 }),
  };
  return ctx as unknown as TextContext;
}

test("layoutText wraps at the box width and shrinks until the text fits the box", () => {
  const layer = newTextLayer({ text: "one two three four five six", fontSize: 0.2, maxWidth: 1, maxHeight: 0.2, strokeWidth: 0 });
  const layout = layoutText(fakeCtx(), layer, 200, 200);
  assert.ok(layout.width <= 200 && layout.height <= 40, `box ${layout.width}x${layout.height}`);
  assert.ok(layout.fontPx < 40, "shrunk below the max size");
  assert.equal(layout.overflow, false);
  assert.equal(layout.lines.join(" "), "ONE TWO THREE FOUR FIVE SIX");
});

test("small text aligns against its box edges rather than its measured line width", () => {
  for (const align of ["left", "center", "right"] as const) {
    const ctx = fakeCtx();
    const positions: number[] = [];
    Object.assign(ctx, {
      save() {}, restore() {}, translate() {},
      fillText(_text: string, x: number) { positions.push(x); },
    });
    const layer = newTextLayer({ text: "Hi", align, fontSize: 0.05, maxWidth: 0.8, strokeWidth: 0 });
    const layout = layoutText(ctx, layer, 200, 200);
    drawText(ctx, layer, layout, 100, 100);
    assert.deepEqual(positions, [align === "left" ? -79 : align === "right" ? 79 : 0]);
  }
});

test("layoutText reports overflow when even the minimum size does not fit", () => {
  const layer = newTextLayer({ text: "x".repeat(500), maxWidth: 0.1, maxHeight: 0.01, strokeWidth: 0 });
  const layout = layoutText(fakeCtx(), layer, 100, 100);
  assert.equal(layout.fontPx, MIN_FONT_PX);
  assert.equal(layout.overflow, true);
});

test("growTextBox makes the box just tall enough for the full max size, never shorter, at most the media height", () => {
  const ctx = fakeCtx();
  const layer = newTextLayer({ text: "one two three four five six", fontSize: 0.2, maxWidth: 1, maxHeight: 0.2, strokeWidth: 0 });
  const grown = growTextBox(ctx, layer, 200, 200);
  assert.ok(grown.maxHeight > layer.maxHeight);
  assert.equal(layoutText(ctx, grown, 200, 200).fontPx, 40, "shown at the full max size");
  assert.ok(layoutText(ctx, { ...grown, maxHeight: grown.maxHeight - 0.01 }, 200, 200).fontPx < 40, "no taller than needed");
  // Already tall enough: unchanged. Too long for any box: capped at the media height.
  assert.equal(growTextBox(ctx, { ...layer, maxHeight: 0.97 }, 200, 200).maxHeight, 0.97);
  assert.equal(growTextBox(ctx, { ...layer, text: "word ".repeat(200) }, 200, 200).maxHeight, 1);

  // A box at the top edge grows downward so it stays on the media, keyframes too; one already hanging off is left be.
  const top = growTextBox(ctx, { ...layer, y: 0.1, keyframes: [{ t: 0, x: 0.5, y: 0.1, opacity: 1 }] }, 200, 200);
  assert.deepEqual([top.y, top.keyframes[0]!.y], [top.maxHeight / 2, top.maxHeight / 2]);
  assert.equal(growTextBox(ctx, { ...layer, y: 0.05 }, 200, 200).y, 0.05);
});

test("layerSchema sorts keyframes and rejects inverted windows, for text and image layers alike", () => {
  for (const layer of [newTextLayer({ keyframes: [kf(2, 0), kf(1, 0)] }), newImageLayer(crypto.randomUUID(), { keyframes: [kf(2, 0), kf(1, 0)] })]) {
    assert.deepEqual(layerSchema.parse(layer).keyframes.map((k) => k.t), [1, 2]);
    assert.equal(layerSchema.safeParse({ ...layer, start: 3, end: 1 }).success, false);
  }
});

test("layerSchema requires a known type and that type's fields", () => {
  const text = newTextLayer();
  assert.equal(layerSchema.safeParse({ ...text, type: undefined }).success, false);
  assert.equal(layerSchema.safeParse({ ...text, type: "image" }).success, false); // no assetId/width
  assert.equal(layerSchema.safeParse({ ...newImageLayer(crypto.randomUUID()), type: "video" }).success, false);
});

test("imageLayerSchema accepts widths from IMAGE_WIDTH_MIN to IMAGE_WIDTH_MAX, nothing outside", () => {
  const image = newImageLayer(crypto.randomUUID());
  const ok = (width: number) => layerSchema.safeParse({ ...image, width }).success;
  assert.deepEqual([IMAGE_WIDTH_MIN, IMAGE_WIDTH_MAX].map(ok), [true, true]);
  assert.deepEqual([IMAGE_WIDTH_MIN / 2, IMAGE_WIDTH_MAX + 0.01].map(ok), [false, false]);
});

test("badges: only the highest reached tier per stat shows, at exact thresholds", () => {
  const ids = (memeCount: number, highScore: number, hScore: number) => {
    const stats = { memeCount, highScore, hScore };
    return (["memeCount", "highScore", "hScore"] as const).flatMap((stat) => badgeFor(stats, stat)?.id ?? []);
  };
  assert.deepEqual(ids(2, 9, 1), []);
  assert.deepEqual(ids(3, 10, 2), ["memeCount-bronze", "highScore-bronze", "hScore-bronze"]);
  assert.deepEqual(ids(9, 24, 4), ["memeCount-bronze", "highScore-bronze", "hScore-bronze"]);
  assert.deepEqual(ids(10, 25, 5), ["memeCount-silver", "highScore-silver", "hScore-silver"]);
  assert.deepEqual(ids(50, 100, 20), ["memeCount-platinum", "highScore-platinum", "hScore-platinum"]);
  assert.deepEqual(ids(1000, 249, 30), ["memeCount-diamond", "highScore-platinum", "hScore-diamond"]);
});

test("sessionSchema rejects the reserved system username in any case", () => {
  assert.equal(sessionSchema.safeParse({ username: "MemeGen" }).success, false);
  assert.equal(sessionSchema.safeParse({ username: "memegen2" }).success, true);
});

test("panelGrid mirror swaps each caption and image without changing the grid's size", () => {
  const vertical = panelGrid("vertical", true, [1, 0.5]);
  assert.deepEqual([vertical.width, vertical.height], [2, 1.5]);
  assert.deepEqual(vertical.cells[1], { text: { x: 1, y: 1, width: 1, height: 0.5 }, image: { x: 0, y: 1, width: 1, height: 0.5 } });
  const horizontal = panelGrid("horizontal", true, [1, 0.5]);
  assert.deepEqual([horizontal.width, horizontal.height], [3, 1.5]);
  assert.deepEqual(horizontal.cells[1], { text: { x: 1, y: 1, width: 2, height: 0.5 }, image: { x: 1, y: 0, width: 2, height: 1 } });
});

test("panelRules draws only inner dividers: caption | image and between panels, never the outer border", () => {
  // Vertical, two rows: the caption/image divider (one per row) and one rule across between the rows.
  assert.deepEqual(new Set(panelRules(panelGrid("vertical", false, [1, 0.5])).map((r) => `${r.x1},${r.y1}-${r.x2},${r.y2}`)), new Set(["1,0-1,1", "1,1-1,1.5", "0,1-1,1", "1,1-2,1"]));
  // Horizontal, mirrored: images on top, one rule under them per column, and one between the columns (both halves).
  assert.deepEqual(new Set(panelRules(panelGrid("horizontal", true, [1, 1])).map((r) => `${r.x1},${r.y1}-${r.x2},${r.y2}`)), new Set(["0,1-1,1", "1,1-2,1", "1,1-1,1.5", "1,0-1,1"]));
  // A single panel's only rule is its caption/image divider.
  assert.deepEqual(panelRules(panelGrid("vertical", false, [1])), [{ x1: 1, y1: 0, x2: 1, y2: 1 }]);
});

test("stillExportSize upscales small stills to the minimum edge, keeps larger ones, never passes the cap", () => {
  assert.equal(STILL_EXPORT_MIN_EDGE, 1200);
  assert.deepEqual(stillExportSize(600, 450, DEFAULT_LIMITS), { width: 1200, height: 900 });
  assert.deepEqual(stillExportSize(300, 600, DEFAULT_LIMITS), { width: 600, height: 1200 });
  assert.deepEqual(stillExportSize(2000, 1000, DEFAULT_LIMITS), { width: 2000, height: 1000 });
  const tight = { ...DEFAULT_LIMITS, image: { maxDimension: 800 } };
  assert.deepEqual(stillExportSize(400, 200, tight), { width: 800, height: 400 });
  assert.deepEqual(stillExportSize(800, 600, tight), { width: 800, height: 600 });
});

test("gifFrameDelayMs plays delays under 20 ms as 100 ms and keeps the rest", () => {
  assert.equal(gifFrameDelayMs(0), 100);
  assert.equal(gifFrameDelayMs(19), 100);
  assert.equal(gifFrameDelayMs(20), 20);
  assert.equal(gifFrameDelayMs(70), 70);
});

test("top section: the band is its one-line height plus every extra line of text, so the padding stays fixed", () => {
  // fakeCtx is monospace (0.5em); 0.25 of 640 = 160px band, font 0.15 × 160 = 24px, 48 characters per line.
  const section = { ...newTopSectionLayer(), topSection: { height: 0.25 }, fontSize: 0.15, text: "one line" };
  const caption = newTextLayer();
  const layers = [section, caption];
  const ctx = fakeCtx();
  assert.equal(topSectionPx(ctx, layers, 640), 160);
  assert.equal(topSectionPx(ctx, layers, 641), 160); // 160.25 → even, for video encoders
  assert.equal(topSectionPx(ctx, [caption], 640), 0);
  assert.equal(composedHeight(ctx, layers, 640, 480), 640);

  // A second line (font 24px, line height 27.6px) adds its height and nothing more: 58px of text instead of 30.
  const twoLines = [{ ...section, text: Array(8).fill("abcdefghi").join(" ") }, caption];
  const { layout, bandPx } = layoutTopSection(ctx, twoLines[0]!, 640);
  assert.deepEqual([layout.lines.length, layout.fontPx, bandPx], [2, 24, 188]);

  // The band's text is placed in the band; everything else in the media below it.
  assert.deepEqual(layerArea(section, 640, 668, 188), { top: 0, width: 640, height: 188 });
  assert.deepEqual(layerArea(caption, 640, 668, 188), { top: 188, width: 640, height: 480 });

  // One top section at most, within its height range.
  assert.equal(layersSchema.safeParse(layers).success, true);
  assert.equal(layersSchema.safeParse([section, { ...section, id: "second" }]).success, false);
  assert.equal(layersSchema.safeParse([{ ...section, topSection: { height: 0.05 } }]).success, true);
  assert.equal(layersSchema.safeParse([{ ...section, topSection: { height: 0.049 } }]).success, false);
});

test("new section text keeps a proportional left inset and stays vertically centered as lines grow", () => {
  for (const width of [320, 641, 1280]) {
    for (const text of ["Readable caption", "First line\nSecond line\nThird line"]) {
      const section = { ...newTopSectionLayer(), text };
      const ctx = fakeCtx();
      let cx = 0, cy = 0;
      const positions: { x: number; y: number }[] = [];
      Object.assign(ctx, {
        save() {}, restore() {},
        translate(x: number, y: number) { cx = x; cy = y; },
        fillText(_text: string, x: number, y: number) { positions.push({ x: cx + x, y: cy + y }); },
      });
      const { layout, bandPx } = layoutTopSection(ctx, section, width);
      drawText(ctx, section, layout, section.x * width, section.y * bandPx);
      assert.equal(ctx.textAlign, "left");
      assert.deepEqual(layout.lines, text.split("\n"));
      for (const position of positions) {
        assert.ok(Math.abs(position.x - width * 0.04 - layout.pad) < 1e-9);
      }
      const midpoint = (positions[0]!.y + positions.at(-1)!.y) / 2;
      assert.ok(Math.abs(midpoint - bandPx / 2) <= 0.5, "line block stays centered within pixel rounding");
      assert.ok(Math.abs(layout.fontPx / width - 0.0384) < 0.002, "text remains readable at each source size");
    }
  }
});

test("section height changes preserve glyph size, outline, and wrapping for new and older sections", () => {
  for (const section of [
    { ...newTopSectionLayer(), text: "A caption with words that wrap across several lines. ".repeat(8), strokeWidth: 0.05 },
    { ...newTopSectionLayer(), topSection: { height: 0.3 }, fontSize: 0.4, text: "Legacy caption", strokeWidth: 0.1 },
  ]) {
    const original = layoutTopSection(fakeCtx(), section, 641).layout;
    let resized = section;
    for (const height of [0.05, 1, 0.17, 0.3]) {
      resized = setTopSectionHeight(resized, height);
      const parsed = layerSchema.parse(resized);
      assert.ok(parsed.type === "text");
      const actual = layoutTopSection(fakeCtx(), parsed, 641).layout;
      assert.equal(actual.fontPx, original.fontPx);
      assert.equal(actual.strokePx, original.strokePx);
      assert.deepEqual(actual.lines, original.lines);
      assert.equal(actual.width, original.width);
      assert.equal(actual.height, original.height);
    }
    const enlarged = layoutTopSection(fakeCtx(), { ...resized, fontSize: resized.fontSize * 1.3 }, 641).layout;
    assert.ok(enlarged.fontPx > original.fontPx);
  }
});

test("large section text keeps its chosen size and fits inside the band at the minimum height", () => {
  const layer = {
    ...newTopSectionLayer(),
    topSection: { height: 0.05, fontHeight: 0.1, dark: true },
    fontSize: 1.5,
    text: "BIG\nTEXT",
  };
  const parsed = layerSchema.parse(layer);
  assert.ok(parsed.type === "text");
  const { layout, bandPx } = layoutTopSection(fakeCtx(), parsed, 640);
  assert.equal(layout.fontPx, 96);
  assert.deepEqual(layout.lines, ["BIG", "TEXT"]);
  assert.ok(bandPx >= layout.height);
  assert.equal(layerSchema.safeParse({ ...layer, fontSize: 1.501 }).success, false);
});

test("the eight-pixel section text minimum stays fixed across source dimensions and band heights", () => {
  for (const width of [100, 640, 1280]) {
    const section = { ...newTopSectionLayer(), text: "Hi" };
    section.fontSize = 8 / topSectionFontHeight(section, width);
    for (const height of [0.05, 1]) {
      const parsed = layerSchema.parse(setTopSectionHeight(section, height));
      assert.ok(parsed.type === "text");
      assert.equal(layoutTopSection(fakeCtx(), parsed, width).layout.fontPx, 8);
    }
  }
});

test("plain Arial follows the section theme across repeated transitions and saved layers", () => {
  const layer = newTopSectionLayer();
  const light = setTopSectionDark(layer, false);
  assert.deepEqual(light, { ...layer, topSection: { ...layer.topSection, dark: false }, color: "#000000" });
  assert.equal(setTopSectionDark(light, false), light);
  const restored = layerSchema.parse(JSON.parse(JSON.stringify(light)));
  assert.ok(restored.type === "text");
  assert.deepEqual(setTopSectionDark(restored, true), layer);
  const edited = { ...layer, text: "New caption", textStyle: "upper" as const, fontSize: 0.5, x: 0.3, y: 0.4 };
  assert.deepEqual(setTopSectionDark(edited, false), { ...edited, topSection: { ...edited.topSection, dark: false }, color: "#000000" });
  const legacy = { ...light, topSection: { height: 0.2 } };
  assert.equal(setTopSectionDark(legacy, true).color, "#ffffff");
  const ordinary = newTextLayer();
  assert.equal(setTopSectionDark(ordinary, true), ordinary);
});

test("plain bold captions follow the theme after reload without recoloring custom typography or other fonts", () => {
  const fontAssetId = crypto.randomUUID();
  const { systemFont: _systemFont, ...base } = newTopSectionLayer();
  const layer = { ...base, fontAssetId };
  const light = setTopSectionDark(layer, false, fontAssetId);
  assert.equal(light.color, "#000000");
  const restored = layerSchema.parse(JSON.parse(JSON.stringify(light)));
  assert.ok(restored.type === "text");
  assert.deepEqual(setTopSectionDark(restored, true, fontAssetId), layer);
  for (const patch of [
    { color: "#789922" }, { strokeWidth: 0.05 }, { strokeColor: "#123456" },
    { fontAssetId: crypto.randomUUID() },
  ]) {
    const custom = { ...layer, ...patch };
    const changed = setTopSectionDark(custom, false, fontAssetId);
    assert.deepEqual(changed, { ...custom, topSection: { ...custom.topSection, dark: false } });
  }
});

test("section themes preserve other typography, custom colors, and outlines", () => {
  const base = newTopSectionLayer();
  for (const patch of [
    { color: "#789922" }, // Greentext uses regular Arial too.
    { color: "#66332280", strokeColor: "#336699cc" },
    { color: "#ffff00", systemFont: "arial-bold" as const, strokeWidth: 0.05 },
    { strokeWidth: 0.08 },
    { fontAssetId: crypto.randomUUID() },
    { strokeColor: "#ffffff" },
    { systemFont: "system" as const },
  ]) {
    const layer = { ...base, ...patch };
    const light = setTopSectionDark(layer, false);
    assert.deepEqual(light, { ...layer, topSection: { ...layer.topSection, dark: false } });
    assert.deepEqual(setTopSectionDark(light, true), layer);
  }
});

test("layer order: the top section's text stays layer 0, nothing moves above it, and moves stop at the ends", () => {
  const [section, a, b] = [newTopSectionLayer(), newTextLayer(), newImageLayer("asset")];
  const layers = [section, a, b];
  assert.equal(canMoveLayer(layers, section.id, 1), false);
  assert.equal(canMoveLayer(layers, a.id, -1), false);
  assert.equal(canMoveLayer(layers, b.id, 1), false);
  assert.equal(canMoveLayer(layers, "missing", 1), false);
  assert.equal(moveLayer(layers, a.id, -1), layers);
  assert.deepEqual(moveLayer(layers, a.id, 1), [section, b, a]);
  assert.deepEqual(moveLayer(layers, b.id, -1), [section, b, a]);

  // Without a top section the first layer moves like any other.
  assert.deepEqual(moveLayer([a, b], b.id, -1), [b, a]);
  // The swap itself is generic (panels use it) and leaves its input alone.
  const list = [{ id: "x" }, { id: "y" }];
  assert.deepEqual(moveById(list, "x", 1), [{ id: "y" }, { id: "x" }]);
  assert.deepEqual(list, [{ id: "x" }, { id: "y" }]);
  assert.equal(moveById(list, "x", -1), list);
});

test("unnamed layers keep their numbers when the top section is switched on", () => {
  const [text, image] = [newTextLayer({ name: "" }), newImageLayer("asset", { name: "" })];
  assert.deepEqual(layerLabels([text, image]), ["Text 1", "Image 2"]);
  const withBand = [newTopSectionLayer(), text, image];
  assert.deepEqual(layerLabels(withBand), ["Top section", "Text 1", "Image 2"]);
  assert.equal(layerPosition(withBand, 2), 1);
  assert.deepEqual(layerLabels([{ ...text, name: "Caption" }]), ["Caption"]);
});

test("an agent's ADD_TEXTs change only box text and fonts, the top section's included; placement, timing, and other layers stay", () => {
  const font = crypto.randomUUID();
  const band = { ...newTopSectionLayer(), text: "nobody:" };
  const top = newTextLayer({ name: "Top text", text: "TOP", x: 0.3, y: 0.15, maxWidth: 0.5, start: 1, end: 2, keyframes: [kf(1, 0.3)] });
  const bottom = newTextLayer({ name: "Bottom text", text: "BOTTOM", y: 0.9 });
  const sticker = newImageLayer("asset");
  const layers = [band, top, bottom, sticker];
  assert.deepEqual(aiEditTarget(layers, layerLabels(layers)), {
    boxes: [
      { id: band.id, label: "Top section", text: "nobody:", fontId: null, x: band.x, y: band.y },
      { id: top.id, label: "Top text", text: "TOP", fontId: null, x: 0.3, y: 0.15 },
      { id: bottom.id, label: "Bottom text", text: "BOTTOM", fontId: null, x: 0.5, y: 0.9 },
    ],
  });

  const edit: AiEdit = {
    actions: [
      { action: "UPDATE_IMAGE", prompt: "add a hat" },
      { action: "ADD_TEXT", text: "new top", position: top.id, style: { fontId: font } },
      { action: "ADD_TEXT", text: "", position: bottom.id, style: null },
      { action: "ADD_TEXT", text: "nobody at all:", position: band.id, style: null },
      { action: "ADD_TEXT", text: "a new box", position: "ghost", style: null },
    ],
  };
  // "" blanks a box; the band stays a band; unknown positions add nothing; UPDATE_IMAGE is the caller's.
  assert.deepEqual(applyAiEdit(layers, edit), [{ ...band, text: "nobody at all:" }, { ...top, text: "new top", fontAssetId: font }, { ...bottom, text: "" }, sticker]);
  assert.equal(aiImageUpdate(edit), "add a hat");
  assert.equal(aiImageUpdate({ actions: [] }), null);
  assert.deepEqual(applyAiEdit(layers, { actions: [] }), layers);
});
