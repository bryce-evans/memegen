import { z } from "zod";
import type { UploadLimits } from "./limits.ts";
import type { Asset, Layer, MediaKind, PanelSet } from "./types.ts";

/** Browser-only renderer protocol; Node only bundles the browser entry. */
export interface HeadlessRenderRequest {
  sourceAssetId: string;
  kind: MediaKind;
  layers: Layer[];
  panels: PanelSet | null;
  limits: UploadLimits;
}
export interface HeadlessRenderResult { base64: string }

const positiveInteger = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const mediaLimit = z.object({ maxDimension: positiveInteger });
export const renderStorageLimitsSchema: z.ZodType<UploadLimits> = z.object({
  maxBytes: positiveInteger,
  image: mediaLimit,
  gif: mediaLimit.extend({ maxFrames: positiveInteger }),
  video: mediaLimit.extend({ maxFrames: positiveInteger }),
});

/** Validate storage's response before accepting its output as a render result. */
export const renderedAssetSchema: z.ZodType<Asset> = z.object({
  id: z.uuid(),
  kind: z.enum(["image", "gif", "video"]),
  mime: z.string().min(1),
  filename: z.string(),
  sizeBytes: positiveInteger,
  provider: z.string().min(1),
  ownerId: z.uuid(),
  width: positiveInteger,
  height: positiveInteger,
  durationMs: z.number().nonnegative().nullable(),
  frameCount: positiveInteger.nullable(),
  fps: z.number().nonnegative().nullable(),
  name: z.string(),
  createdAt: z.iso.datetime(),
  contentPath: z.string().regex(/^\/assets\/[0-9a-f-]{36}\/content$/),
});
