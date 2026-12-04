import { layoutText, type TextContext, type TextLayout } from "./text.ts";
import type { Layer, TextLayer } from "./types.ts";

/**
 * Top section: a band above the media holding one text layer (the layer with `topSection`, kept first), like a
 * caption meme. The band lives in the layers themselves, so memes, template defaults, the editor, and every exporter
 * get it without a separate field.
 *
 * `topSection.height` is the band for one line of text. Font size uses the independent `fontHeight` reference
 * (the original height for older layers), so changing the band does not scale the text. Text wraps at its box
 * width and never shrinks for height; each extra line grows the band. The text's x/y are fractions of the actual band.
 */

/** One-line band height as a fraction of the media width. */
export const TOP_SECTION_HEIGHT_DEFAULT = 0.12;
export const TOP_SECTION_HEIGHT_MIN = 0.05;
export const TOP_SECTION_HEIGHT_MAX = 1;
/** Fixed font-height reference, independent of the default band height. */
export const TOP_SECTION_FONT_HEIGHT_DEFAULT = 0.10;
/** Default text size as a fraction of the top section's independent font-height reference. */
export const TOP_SECTION_FONT_SIZE_DEFAULT = 0.384;
/** Smallest selectable top-section font size at the media's native resolution. */
export const TOP_SECTION_FONT_MIN_PX = 8;

/**
 * Lowest anchor y. A layer on the media may sit in the band above it, which is `band / mediaHeight` media heights
 * tall: up to the media's aspect ratio for a one-line band of full width, plus any extra lines.
 */
export const ANCHOR_Y_MIN = -10;

/** The top section's text layer, or null when the meme has no top section. */
export function topSectionLayer(layers: readonly Layer[]): TextLayer | null {
  return layers.find((l): l is TextLayer => l.type === "text" && l.topSection !== undefined) ?? null;
}

/** Match the Arial preset using only font, fill, and outline, independent of casing and placement. */
export function isPlainArialStyle(layer: TextLayer): boolean {
  const color = layer.topSection && !layer.topSection.dark ? "#000000" : "#ffffff";
  return layer.fontAssetId === null && layer.systemFont === "arial"
    && layer.color === color && layer.strokeColor === "#000000" && layer.strokeWidth === 0;
}

/** Plain Arial and the supplied bold font follow the band theme; custom colors and outlines stay fixed. */
export function setTopSectionDark(layer: TextLayer, dark: boolean, boldFontAssetId?: string): TextLayer {
  if (!layer.topSection || Boolean(layer.topSection.dark) === dark) return layer;
  const plainBold = boldFontAssetId !== undefined && layer.fontAssetId === boldFontAssetId
    && layer.systemFont === undefined && layer.color === (layer.topSection.dark ? "#ffffff" : "#000000")
    && layer.strokeColor === "#000000" && layer.strokeWidth === 0;
  return {
    ...layer,
    topSection: { ...layer.topSection, dark },
    color: isPlainArialStyle(layer) || plainBold ? (dark ? "#ffffff" : "#000000") : layer.color,
  };
}

/** Capture the original font scale before resizing, including for sections saved before fontHeight existed. */
export function setTopSectionHeight(layer: TextLayer, height: number): TextLayer {
  const section = layer.topSection;
  if (!section || section.height === height) return layer;
  return {
    ...layer,
    topSection: { ...section, height, fontHeight: section.fontHeight ?? section.height },
  };
}

/** Even pixel count, so video encoders accept the frame. */
const even = (px: number) => 2 * Math.round(px / 2);

/** Fixed pixel reference for top-section font sizing, independent of the current band height. */
export function topSectionFontHeight(layer: TextLayer, width: number): number {
  const height = layer.topSection?.fontHeight ?? layer.topSection?.height ?? 0;
  return Math.max(TOP_SECTION_FONT_MIN_PX, even(height * width));
}

/**
 * The top section's text laid out on a canvas `width` px wide, and the band it needs: the one-line height plus the
 * height of every extra line.
 */
export function layoutTopSection(ctx: TextContext, layer: TextLayer, width: number): { layout: TextLayout; bandPx: number } {
  const basePx = even((layer.topSection?.height ?? 0) * width);
  const layout = layoutText(ctx, layer, width, topSectionFontHeight(layer, width));
  const oneLine = Math.ceil(layout.lineHeightPx) + layout.pad * 2;
  return { layout, bandPx: even(Math.max(basePx, oneLine) + Math.max(0, layout.height - oneLine)) };
}

/** Band height in pixels on a canvas `width` px wide (even); 0 without a top section. */
export function topSectionPx(ctx: TextContext, layers: readonly Layer[], width: number): number {
  const layer = topSectionLayer(layers);
  return layer ? layoutTopSection(ctx, layer, width).bandPx : 0;
}

/** Full canvas height for media `mediaHeight` px tall on a canvas `width` px wide: the band plus the media. */
export function composedHeight(ctx: TextContext, layers: readonly Layer[], width: number, mediaHeight: number): number {
  return mediaHeight + topSectionPx(ctx, layers, width);
}

/** The rectangle a layer's x/y fractions refer to on a `width`×`height` canvas whose band is `bandPx` tall. */
export interface LayerArea {
  top: number;
  width: number;
  height: number;
}

export function layerArea(layer: Layer, width: number, height: number, bandPx: number): LayerArea {
  if (layer.type === "text" && layer.topSection) return { top: 0, width, height: bandPx };
  return { top: bandPx, width, height: height - bandPx };
}

/** Canvas above a layer's area, in heights of that area: the band for layers on the media, 0 for the band's text. */
export function layerAbove(layer: Layer, width: number, height: number, bandPx: number): number {
  const area = layerArea(layer, width, height, bandPx);
  return area.height > 0 ? area.top / area.height : 0;
}

/** `list` with item `id` swapped with its neighbor `delta` away; `list` itself when there is no such neighbor. */
export function moveById<T extends { id: string }>(list: T[], id: string, delta: -1 | 1): T[] {
  const i = list.findIndex((item) => item.id === id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
}

/** Whether layer `id` can move `delta` places: the top section's text is pinned as layer 0, so it never moves and nothing moves above it. */
export function canMoveLayer(layers: readonly Layer[], id: string, delta: -1 | 1): boolean {
  const i = layers.findIndex((l) => l.id === id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= layers.length) return false;
  const section = topSectionLayer(layers);
  return layers[i] !== section && layers[j] !== section;
}

/** `layers` with layer `id` moved `delta` places (later layers draw on top), when `canMoveLayer` allows it. */
export function moveLayer(layers: Layer[], id: string, delta: -1 | 1): Layer[] {
  return canMoveLayer(layers, id, delta) ? moveById(layers, id, delta) : layers;
}
