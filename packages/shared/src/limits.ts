import type { MediaKind } from "./types.ts";

export interface MediaLimit {
  /** Longest edge in pixels. */
  maxDimension: number;
  /** Max decoded frames; only for animated kinds. */
  maxFrames?: number;
}

export interface UploadLimits {
  maxBytes: number;
  image: MediaLimit;
  gif: Required<MediaLimit>;
  video: Required<MediaLimit>;
}

export const DEFAULT_LIMITS: UploadLimits = {
  maxBytes: 20 * 1024 * 1024,
  image: { maxDimension: 4096 },
  gif: { maxDimension: 1024, maxFrames: 500 },
  video: { maxDimension: 1920, maxFrames: 1800 },
};

/** Characters in one text layer. */
export const TEXT_MAX_LENGTH = 2000;
/** Maximum text font size as a fraction of its media or top-section font-height reference. */
export const TEXT_FONT_SIZE_MAX = 1.5;
/** Characters in a text layer's name ("Top text", "Panel 1"). */
export const LAYER_NAME_MAX_LENGTH = 40;
/** An image layer's drawn width, as a fraction of the media width (the height follows the image). */
export const IMAGE_WIDTH_MIN = 0.02;
export const IMAGE_WIDTH_MAX = 2;
/** A text layer's box (`maxWidth`, `maxHeight`), as a fraction of the media's width or height. */
export const TEXT_BOX_MIN = 0.05;
export const TEXT_BOX_MAX = 1;
/** Characters in one comment. */
export const COMMENT_MAX_LENGTH = 2000;
/** Characters in a meme title. */
export const MEME_TITLE_MAX_LENGTH = 200;
/** Characters in a template name. */
export const TEMPLATE_NAME_MAX_LENGTH = 120;
/** Characters in a tag name (and a tag search). */
export const TAG_NAME_MAX_LENGTH = 60;
/** Tags on one meme or template. */
export const MAX_TAGS = 20;
/** Panels in one multi-panel meme or template default. */
export const MAX_PANELS = 12;
/** Images in one multi-panel template's pack. */
export const MAX_PACK_IMAGES = 24;
/** Stickers are PNGs (they need transparency) at most this many pixels on each edge. */
export const STICKER_MAX_DIMENSION = 512;
export const STICKER_MIME = "image/png";

/** Why a file can't be a sticker (wrong type or too big); empty when it can. Client pre-check and API alike. */
export function stickerViolations(file: { mime: string; width: number | null; height: number | null }): string[] {
  const errors: string[] = [];
  if (file.mime !== STICKER_MIME) errors.push(`stickers must be PNG, got ${file.mime || "an unknown type"}`);
  const { width, height } = file;
  if (width === null || height === null) errors.push("sticker size is unknown");
  else if (width > STICKER_MAX_DIMENSION || height > STICKER_MAX_DIMENSION) {
    errors.push(`sticker is ${width}x${height}, max is ${STICKER_MAX_DIMENSION}x${STICKER_MAX_DIMENSION}`);
  }
  return errors;
}

/**
 * Still memes export at least this long on their longest edge (never past the image cap): small templates are
 * upscaled so the text is rasterized sharply. GIFs and videos keep their native size (frame/size caps).
 */
export const STILL_EXPORT_MIN_EDGE = 1200;

/** Pixel size for a still export of a `width`×`height` source under `limits`. */
export function stillExportSize(width: number, height: number, limits: UploadLimits): { width: number; height: number } {
  const longest = Math.max(width, height);
  const target = Math.min(Math.max(longest, STILL_EXPORT_MIN_EDGE), limits.image.maxDimension);
  const scale = Math.max(1, target / longest);
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

export interface MediaFacts {
  kind: MediaKind;
  width: number;
  height: number;
  frameCount: number | null;
}

/** Human-readable violations; empty when the file fits. */
export function limitViolations(sizeBytes: number, media: MediaFacts | null, limits: UploadLimits): string[] {
  const errors: string[] = [];
  if (sizeBytes > limits.maxBytes) {
    errors.push(`file is ${formatMB(sizeBytes)}, max is ${formatMB(limits.maxBytes)}`);
  }
  if (!media) return errors;
  const limit: MediaLimit = limits[media.kind];
  const longest = Math.max(media.width, media.height);
  if (longest > limit.maxDimension) {
    errors.push(`${media.kind} is ${media.width}x${media.height}, longest edge max is ${limit.maxDimension}px`);
  }
  if (limit.maxFrames !== undefined && media.frameCount !== null && media.frameCount > limit.maxFrames) {
    errors.push(`${media.kind} has ${media.frameCount} frames, max is ${limit.maxFrames}`);
  }
  return errors;
}

/** Byte counts as shown to users ("20.0 MB"), in hints and violation messages alike. */
export function formatMB(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
