import { panelExportSize, type HeadlessRenderRequest, type HeadlessRenderResult } from "@memegen/shared";
import { decodeMedia } from "./decode.ts";
import { exportMeme, type ExportResult } from "./export.ts";
import { ensureLayerFonts } from "./fonts.ts";
import { ensureLayerImages, loadAssetImages } from "./images.ts";
import { exportPanels, panelSetGrid } from "./panels.ts";


const assetUrl = (id: string) => `/assets/${id}`;

async function render(request: HeadlessRenderRequest): Promise<HeadlessRenderResult> {
  const { layers, panels, limits } = request;
  let output: ExportResult;
  if (panels) {
    const images = await loadAssetImages([...new Set(panels.panels.map((panel) => panel.assetId))], assetUrl);
    output = await exportPanels(panels, images, panelExportSize(panelSetGrid(panels, images), limits));
  } else {
    const [, images] = await Promise.all([ensureLayerFonts(layers, assetUrl), ensureLayerImages(layers, assetUrl)]);
    const response = await fetch(assetUrl(request.sourceAssetId));
    if (!response.ok) throw new Error("Source media is unavailable");
    const media = await decodeMedia(await response.blob(), request.kind);
    try {
      output = await exportMeme(media, layers, images, limits);
    } finally {
      media.dispose();
    }
  }
  if (output.blob.size > limits.maxBytes) throw new Error("Rendered media exceeds the upload byte limit");
  const bytes = new Uint8Array(await output.blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { base64: btoa(binary) };
}

declare global {
  var memegenHeadlessRender: (request: HeadlessRenderRequest) => Promise<HeadlessRenderResult>;
}
globalThis.memegenHeadlessRender = render;
