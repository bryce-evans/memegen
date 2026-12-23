import { z } from "zod";
import { layerLabels } from "./defaults.ts";
import { MEME_TITLE_MAX_LENGTH, TEMPLATE_NAME_MAX_LENGTH } from "./limits.ts";
import type { Layer, Meme, PanelSet, Template, TemplateKind } from "./types.ts";

export const integrationSearchSchema = z.object({
  q: z.string().trim().min(1).max(200),
  k: z.coerce.number().int().min(1).max(48).default(10),
}).strict();

/** Names are exact, case-insensitive; an ID disambiguates duplicate names. */
export const integrationTemplateSchema = z.object({
  template: z.string().trim().min(1).max(TEMPLATE_NAME_MAX_LENGTH),
  templateId: z.uuid().optional(),
}).strict();

export const integrationPostSchema = integrationTemplateSchema.extend({
  // Only captions assigned to existing boxes are length-validated. Extras are discarded.
  texts: z.array(z.string()),
  title: z.string().trim().min(1).max(MEME_TITLE_MAX_LENGTH).optional(),
});
export type IntegrationPostInput = z.input<typeof integrationPostSchema>;

export interface IntegrationTemplate {
  id: string;
  name: string;
  kind: TemplateKind;
  imageUrl: string;
  variations: IntegrationTemplate[];
}
export interface IntegrationSearchResult { items: IntegrationTemplate[] }
export interface IntegrationTextBox {
  /** Zero-based position in the POST texts array. */
  index: number;
  id: string;
  name: string;
  text: string;
}
export interface IntegrationFormat {
  template: IntegrationTemplate;
  boxes: IntegrationTextBox[];
}
export interface IntegrationPostResult {
  meme: Meme;
  url: string;
  imageUrl: string;
}

/** Existing placeholders only: no generated fallback boxes on blank templates. */
export function templateTextBoxes(template: Template): IntegrationTextBox[] {
  if (template.panels) {
    return template.panels.defaultPanels.map((panel, index) => ({
      index, id: panel.id, name: `Panel ${index + 1}`, text: panel.text,
    }));
  }
  const labels = layerLabels(template.defaultLayers);
  return template.defaultLayers.flatMap((layer, index) => layer.type === "text"
    ? [{ id: layer.id, name: labels[index]!, text: layer.text }]
    : []).map((box, index) => ({ ...box, index }));
}

/** Replace captions in format order, preserving every other template property. */
export function replaceTemplateTexts(template: Template, texts: readonly string[]): { layers: Layer[]; panels: PanelSet | null } {
  if (template.panels) {
    const { layout, grid, mirror, fontSize, defaultPanels } = template.panels;
    return {
      layers: [],
      panels: { layout, grid, mirror, fontSize, panels: defaultPanels.map((panel, index) => ({ ...panel, text: texts[index] ?? "" })) },
    };
  }
  let index = 0;
  return {
    layers: template.defaultLayers.map((layer) => layer.type === "text" ? { ...layer, text: texts[index++] ?? "" } : layer),
    panels: null,
  };
}
