import { TOP_SECTION_FONT_HEIGHT_DEFAULT, TOP_SECTION_FONT_SIZE_DEFAULT, TOP_SECTION_HEIGHT_DEFAULT, topSectionLayer } from "./section.ts";
import type { ImageLayer, Layer, TextLayer } from "./types.ts";

export function newTextLayer(partial: Partial<Omit<TextLayer, "type">> = {}): TextLayer {
  return {
    type: "text",
    id: crypto.randomUUID(),
    text: "TOP TEXT",
    fontAssetId: null,
    fontSize: 1 / 9,
    color: "#ffffff",
    strokeColor: "#000000",
    strokeWidth: 0.08,
    align: "center",
    maxWidth: 0.96,
    maxHeight: 0.2,
    textStyle: "upper",
    angle: 0,
    x: 0.5,
    y: 0.1,
    start: null,
    end: null,
    ...partial,
    opacity: 1,
    keyframes: partial.keyframes?.map((keyframe) => keyframe.opacity === 1 ? keyframe : { ...keyframe, opacity: 1 }) ?? [],
  };
}

/** The top section's text: theme-aware plain Arial, left-aligned in a black band above the media. */
export function newTopSectionLayer(mediaWidth: number): TextLayer {
  return newTextLayer({
    name: "Top section",
    text: "Top section text",
    systemFont: "arial",
    topSection: { height: TOP_SECTION_HEIGHT_DEFAULT, fontHeight: TOP_SECTION_FONT_HEIGHT_DEFAULT, dark: true },
    // Text size uses a fixed height reference; extra wrapped lines grow the band without scaling the font.
    // maxHeight is unused: band text never shrinks for height.
    fontSize: TOP_SECTION_FONT_SIZE_DEFAULT,
    color: "#ffffff",
    strokeColor: "#000000",
    align: "left",
    strokeWidth: 0,
    textStyle: "none",
    maxWidth: 0.92,
    maxHeight: 1,
    // Store the eight-native-pixel nudge as fractions so preview and export share placement.
    x: 0.5 - 8 / mediaWidth,
    y: 0.5 - 8 / (2 * Math.round(TOP_SECTION_HEIGHT_DEFAULT * mediaWidth / 2)),
  });
}

/** An image layer centered on the media, `width` (fraction of media width) wide. */
export function newImageLayer(assetId: string, partial: Partial<Omit<ImageLayer, "type" | "assetId">> = {}): ImageLayer {
  return {
    type: "image",
    id: crypto.randomUUID(),
    assetId,
    width: 0.4,
    angle: 0,
    x: 0.5,
    y: 0.5,
    opacity: 1,
    start: null,
    end: null,
    keyframes: [],
    ...partial,
  };
}

/** The classic two-box meme: captions near the top and bottom edges. */
export function topBottomLayers(top = "TOP TEXT", bottom = "BOTTOM TEXT", fontAssetId: string | null = null): TextLayer[] {
  return [
    newTextLayer({ name: "Top text", text: top, y: 0.1, fontAssetId }),
    newTextLayer({ name: "Bottom text", text: bottom, y: 0.9, fontAssetId }),
  ];
}

/** A layer's editor label: its name, or "Text N"/"Image N" by position (1-based) for layers stored before names. */
export function layerLabel(layer: Pick<Layer, "name"> & { type?: Layer["type"] }, index: number): string {
  return layer.name || `${layer.type === "image" ? "Image" : "Text"} ${index + 1}`;
}

/**
 * The position `layerLabel` numbers layer `index` by: its index without the top section's text (which is always
 * named and pinned first), so unnamed layers keep their numbers when the band is switched on or off.
 */
export function layerPosition(layers: readonly Layer[], index: number): number {
  const section = topSectionLayer(layers);
  return section && layers[index] !== section ? index - 1 : index;
}

/** Every layer's editor label, in order: the Layers panel, timeline tracks, and stage all name layers with these. */
export function layerLabels(layers: readonly Layer[]): string[] {
  return layers.map((layer, i) => layerLabel(layer, layerPosition(layers, i)));
}
