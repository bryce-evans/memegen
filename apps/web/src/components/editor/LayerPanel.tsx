import { useEffect, useMemo, useRef, useState } from "react";
import { fitTextBox, loadFont, type DecodedMedia } from "@memegen/render";
import {
  canMoveLayer,
  fontFamilyFor,
  IMAGE_ACCEPT,
  IMAGE_WIDTH_MAX,
  IMAGE_WIDTH_MIN,
  isPlainArialStyle,
  layerLabel,
  layerLabels,
  layerPosition,
  layerStateAt,
  LAYER_NAME_MAX_LENGTH,
  resizeImage,
  setTopSectionDark,
  setTopSectionHeight,
  TEXT_ALIGNS,
  TEXT_FONT_SIZE_MAX,
  TEXT_MAX_LENGTH,
  TEXT_STYLES,
  TOP_SECTION_FONT_MIN_PX,
  TOP_SECTION_HEIGHT_MAX,
  TOP_SECTION_HEIGHT_MIN,
  topSectionFontHeight,
  topSectionLayer,
  type Asset,
  type Sticker,
  type ImageLayer,
  type Layer,
  type Placement,
  type TextLayer,
  type TextStyle,
} from "@memegen/shared";
import {
  Badge,
  Button,
  ColorField,
  cx,
  Field,
  FileButton,
  Icon,
  IconButton,
  Inline,
  Panel,
  SegmentedControl,
  SelectField,
  Slider,
  Text,
  TextArea,
  TextField,
} from "@memegen/ui";
import { assetUrl } from "../../api.ts";
import { ErrorView } from "../common.tsx";
import { AnimationPanel, WindowFields } from "./AnimationPanel.tsx";
import { FontField } from "./FontField.tsx";
import { PlacementFields } from "./PlacementFields.tsx";
import { StickerPicker } from "./StickerPicker.tsx";

type LayerUpdate = (layer: Layer) => Layer;

export interface LayerPanelProps {
  /** Template editor: layer names are editable (they label the boxes for everyone who uses the template). */
  nameable: boolean;
  media: DecodedMedia;
  layers: Layer[];
  selectedId: string | null;
  frame: number;
  fonts: Asset[];
  /** An image is being checked and uploaded (from the Image button or a paste). */
  addingImage: boolean;
  onSelect: (id: string | null) => void;
  onAdd: () => void;
  /** Add `file` as an image layer (checked against the image caps, then uploaded). */
  onAddImage: (file: File) => void;
  /** Add a library sticker as an image layer (its asset is already stored). */
  onAddSticker: (sticker: Sticker) => void;
  onRemove: (id: string) => void;
  onMoveOrder: (id: string, delta: -1 | 1) => void;
  /** Switch the top section (a white band above the media with its own text layer, kept first) on or off. */
  onTopSection: (on: boolean) => void;
  /** Replace a layer by applying `update` to its latest state. */
  onUpdate: (id: string, update: LayerUpdate) => void;
  /** Move/fade a layer at the current frame (the editor clamps, allowing for the top section's band). */
  onPlace: (id: string, patch: Placement) => void;
  onSeek: (frame: number) => void;
  /** Focus this text layer's text field, caret at the end (its stage box was pressed); each request is a new object. */
  editText: { id: string } | null;
}

const STYLE_LABELS: Record<TextStyle, string> = { upper: "UPPER", lower: "lower", none: "As typed", mock: "mOcK" };

type PresetStyle = Pick<TextLayer, "fontAssetId" | "systemFont" | "color" | "strokeColor" | "strokeWidth" | "textStyle">;

const STYLE_PRESETS = [
  { id: "arial", label: "Arial default", sample: "Aa", font: "Arial", color: "#ffffff", strokeWidth: 0, textStyle: "none" },
  { id: "impact", label: "Impact uppercase", sample: "AA", font: "Impact", color: "#ffffff", strokeWidth: 0.08, textStyle: "upper" },
  { id: "caption", label: "Yellow caption", sample: "Aa", font: "Arial Bold", color: "#f5f2a6", strokeWidth: 0.05, textStyle: "none" },
  { id: "bright-yellow", label: "Bright yellow Arial", sample: "Aa", font: "Arial Bold", color: "#ffff00", strokeWidth: 0.05, textStyle: "none" },
  { id: "white", label: "White sans serif with thin outline", sample: "Aa", font: "Noto Sans Bold", color: "#ffffff", strokeWidth: 0.05, textStyle: "none" },
  { id: "black", label: "Black sans serif without outline", sample: "Aa", font: "Noto Sans Bold", color: "#000000", strokeWidth: 0, textStyle: "none" },
  { id: "greentext", label: "4chan greentext", sample: ">A", font: "Arial", color: "#789922", strokeWidth: 0, textStyle: "none" },
] as const;

export function LayerPanel(props: LayerPanelProps) {
  const { nameable, media, layers, selectedId, frame, fonts, addingImage, editText, onSelect, onAdd, onAddImage, onAddSticker, onRemove, onMoveOrder, onTopSection, onUpdate, onPlace, onSeek } =
    props;
  const [openId, setOpenId] = useState<string | null>(null);
  const [pickingSticker, setPickingSticker] = useState(false);
  const [presetFontError, setPresetFontError] = useState<unknown>(null);
  const presets = useMemo(() => STYLE_PRESETS.map((preset) => {
    const systemFont = preset.font === "Arial Bold" ? "arial-bold" : preset.font === "Arial" ? "arial" : undefined;
    const fontAssetId = systemFont ? null : fonts.find((font) => font.name.toLowerCase() === preset.font.toLowerCase())?.id ?? null;
    const style: PresetStyle = { fontAssetId, systemFont, color: preset.color, strokeColor: "#000000", strokeWidth: preset.strokeWidth, textStyle: preset.textStyle };
    return { ...preset, style, available: preset.id !== "impact" || fontAssetId !== null };
  }), [fonts]);
  const boldFontAssetId = presets.find(({ id }) => id === "black")!.style.fontAssetId ?? undefined;
  const textFields = useRef(new Map<string, HTMLTextAreaElement>());
  const topSection = topSectionLayer(layers);
  const labels = layerLabels(layers);

  useEffect(() => {
    let cancelled = false;
    setPresetFontError(null);
    const ids = new Set(presets.flatMap(({ style }) => style.fontAssetId ? [style.fontAssetId] : []));
    void Promise.all([...ids].map((id) => loadFont(id, assetUrl(id)))).catch((error: unknown) => {
      if (!cancelled) setPresetFontError(error);
    });
    return () => { cancelled = true; };
  }, [presets]);

  useEffect(() => {
    const field = editText && textFields.current.get(editText.id);
    if (!field) return;
    // No scroll: the press may be the start of a stage drag, and typing scrolls the caret into view anyway.
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
  }, [editText]);

  return (
    <Panel heading="Layers" className="layer-panel">
      {/* One row under the heading: the add buttons (a group named "Add layer", so each reads as adding), then the
          Top section toggle. */}
      <Inline className="layer-panel-actions" gap="xs">
        <Inline role="group" aria-label="Add layer" gap="xs" wrap={false}>
          <Button size="sm" icon={<Icon name="plus" />} data-testid="add-layer" onClick={onAdd}>
            Text
          </Button>
          <FileButton
            size="sm"
            icon={<Icon name="upload" />}
            accept={IMAGE_ACCEPT}
            disabled={addingImage}
            title="Add an image layer (or paste one anywhere in the editor)"
            data-testid="add-image-file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) onAddImage(file);
            }}
          >
            {addingImage ? "Adding…" : "Image"}
          </FileButton>
          <Button size="sm" icon={<Icon name="plus" />} title="Add a sticker from the library" data-testid="add-sticker" onClick={() => setPickingSticker(true)}>
            Sticker
          </Button>
        </Inline>
        <Button
          size="sm"
          pressed={topSection !== null}
          title="A caption band above the media with its own text (Arial)"
          data-testid="top-section-toggle"
          onClick={() => onTopSection(topSection === null)}
        >
          Top section
        </Button>
      </Inline>
      <StickerPicker open={pickingSticker} onClose={() => setPickingSticker(false)} onPick={onAddSticker} />
      <ol className="layer-list">
        {layers.map((layer, i) => {
          const open = layer.id === openId;
          const settingsId = `layer-settings-${layer.id}`;
          // The top section's text is pinned as layer 0 (`canMoveLayer`).
          const pinned = layer === topSection;
          const name = labels[i]!;
          const settingsToggle = (
            <IconButton
              size="sm"
              variant="quiet"
              label={open ? "Hide layer settings" : "Edit layer settings"}
              aria-expanded={open}
              aria-controls={settingsId}
              data-testid="layer-settings-toggle"
              onClick={() => {
                setOpenId(open ? null : layer.id);
                onSelect(layer.id);
              }}
            >
              <Icon name="edit" />
            </IconButton>
          );
          return (
            <li
              key={layer.id}
              data-testid="layer-item"
              data-layer-id={layer.id}
              data-layer-type={layer.type}
              data-top-section={pinned ? "true" : undefined}
              className={cx("layer-row", layer.id === selectedId && "selected")}
            >
              <Panel
                variant="inset"
                heading={nameable ? undefined : name}
                headingActions={
                  <>
                    {nameable && (
                      <TextField
                        size="sm"
                        aria-label={`Layer ${i + 1} name`}
                        className="layer-name-input"
                        data-testid="layer-name-input"
                        value={layer.name ?? ""}
                        placeholder={layerLabel({ type: layer.type }, layerPosition(layers, i))}
                        maxLength={LAYER_NAME_MAX_LENGTH}
                        onChange={(e) => {
                          const value = e.target.value;
                          onUpdate(layer.id, (l) => ({ ...l, name: value }));
                        }}
                      />
                    )}
                    <div className="layer-card-actions">
                      {layer.keyframes.length > 0 && <Badge>anim</Badge>}
                      {settingsToggle}
                      <IconButton
                        size="sm"
                        variant="quiet"
                        onClick={() => onMoveOrder(layer.id, -1)}
                        disabled={!canMoveLayer(layers, layer.id, -1)}
                        label="Move back (drawn behind)"
                      >
                        <Icon name="up" />
                      </IconButton>
                      <IconButton
                        size="sm"
                        variant="quiet"
                        onClick={() => onMoveOrder(layer.id, 1)}
                        disabled={!canMoveLayer(layers, layer.id, 1)}
                        label="Move forward (drawn on top)"
                      >
                        <Icon name="down" />
                      </IconButton>
                      <IconButton
                        size="sm"
                        variant="quiet"
                        className="danger-icon"
                        data-testid="layer-remove"
                        onClick={() => onRemove(layer.id)}
                        label="Remove layer"
                      >
                        <Icon name="close" />
                      </IconButton>
                    </div>
                  </>
                }
                className="layer-card"
              >
                {layer.type === "text" ? (
                  <TextArea
                    aria-label={`${name} text`}
                    rows={1}
                    className="layer-row-text"
                    data-testid="layer-text"
                    ref={(el) => {
                      if (el) textFields.current.set(layer.id, el);
                      else textFields.current.delete(layer.id);
                    }}
                    value={layer.text}
                    maxLength={TEXT_MAX_LENGTH}
                    onFocus={() => onSelect(layer.id)}
                    // ⌘⌫ / ⌘⌦ removes the whole text box instead of clearing its text. Pressing a box on the stage
                    // focuses this field, so this also covers boxes selected there.
                    onKeyDown={(e) => {
                      if (!e.metaKey || (e.key !== "Backspace" && e.key !== "Delete")) return;
                      e.preventDefault();
                      onRemove(layer.id);
                    }}
                    onChange={(e) => {
                      const text = e.target.value;
                      onUpdate(layer.id, (l) => (l.type === "text" ? { ...l, text } : l));
                    }}
                  />
                ) : (
                  <Button variant="quiet" className="layer-image-button" aria-label={`Select ${name}`} data-testid="layer-image" onClick={() => onSelect(layer.id)}>
                    <img className="layer-image-thumb" src={assetUrl(layer.assetId)} alt="" />
                  </Button>
                )}
                {/* GIF/video: the selected layer (focusing its text selects it) shows when it starts and stops; the
                    settings' Animation panel shows the same rows, so they appear here only while it is closed. */}
                {media.kind !== "image" && layer.id === selectedId && !open && (
                  <div className="layer-window" data-testid="layer-window">
                    <WindowFields layer={layer} media={media} onChange={(update) => onUpdate(layer.id, update)} onSeek={onSeek} />
                  </div>
                )}
                {open && (
                  <div id={settingsId} className="layer-settings" data-testid="layer-settings">
                    {layer.type === "text" && (
                      <div className="layer-style-options" data-testid="layer-style-heading">
                      <Field as="div" label="Quick Styles">
                      <Inline className="layer-style-presets" gap="xs" role="group" aria-label={`${name} text style`}>
                        {presets.map(({ id, label, sample, style: presetStyle, available }) => {
                          if (layer.topSection && (id === "impact" || id === "caption" || id === "bright-yellow" || id === "white")) return null;
                          if (!layer.topSection && id === "greentext") return null;
                          const style = (id === "arial" || id === "black") && layer.topSection
                            ? { ...presetStyle, color: layer.topSection.dark ? "#ffffff" : "#000000" }
                            : presetStyle;
                          const presetLabel = id === "black" && layer.topSection ? "Bold sans serif without outline" : label;
                          return (
                          <Button
                            key={id}
                            className="layer-style-preset"
                            aria-label={presetLabel}
                            title={available ? presetLabel : "The Impact font is not installed"}
                            data-testid={`layer-preset-${id}`}
                            disabled={!available}
                            pressed={available && (id === "arial" ? isPlainArialStyle(layer) : (
                              layer.fontAssetId === style.fontAssetId && layer.systemFont === style.systemFont
                              && layer.color === style.color && layer.strokeColor === style.strokeColor
                              && layer.strokeWidth === style.strokeWidth
                            ))}
                            onClick={() => {
                              onSelect(layer.id);
                              onUpdate(layer.id, (current) => current.type === "text" ? { ...current, ...style } : current);
                            }}
                          >
                            <span
                              aria-hidden="true"
                              className="layer-style-sample"
                              data-testid={`layer-preset-sample-${id}`}
                              style={{
                                fontFamily: style.systemFont ? "Arial, Helvetica, sans-serif" : style.fontAssetId ? `"${fontFamilyFor(style.fontAssetId)}"` : "sans-serif",
                                fontWeight: style.systemFont === "arial-bold" ? "bold" : undefined,
                                background: (layer.topSection ? layer.topSection.dark : id === "arial") ? "var(--ui-color-art-bg)" : undefined,
                                color: style.color,
                                WebkitTextStroke: `${style.strokeWidth}em ${style.strokeColor}`,
                              }}
                            >
                              {sample}
                            </span>
                          </Button>
                          );
                        })}
                      </Inline>
                      </Field>
                        {layer.topSection && (
                          <Field as="div" label="Theme" className="layer-theme-field">
                          <Inline className="layer-style-presets" gap="xs" wrap={false} role="group" aria-label="Theme">
                            <IconButton
                              size="sm"
                              label="Light theme"
                              className="layer-style-preset"
                              style={{ color: "var(--ui-color-theme-light-icon)", background: "var(--ui-color-theme-light-bg)" }}
                              pressed={!layer.topSection.dark}
                              data-testid="top-section-light"
                              onClick={() => onUpdate(layer.id, (l) => l.type === "text" ? setTopSectionDark(l, false, boldFontAssetId) : l)}
                            >
                              <Icon name="sun" />
                            </IconButton>
                            <IconButton
                              size="sm"
                              label="Dark theme"
                              className="layer-style-preset"
                              style={{ color: "var(--ui-color-theme-dark-icon)", background: "var(--ui-color-theme-dark-bg)" }}
                              pressed={Boolean(layer.topSection.dark)}
                              data-testid="top-section-dark"
                              onClick={() => onUpdate(layer.id, (l) => l.type === "text" ? setTopSectionDark(l, true, boldFontAssetId) : l)}
                            >
                              <Icon name="moon" />
                            </IconButton>
                          </Inline>
                          </Field>
                        )}
                      </div>
                    )}
                    {layer.type === "text" ? (
                      <TextLayerSettings
                        layer={layer}
                        media={media}
                        frame={frame}
                        fonts={fonts}
                        onChange={(update) => onUpdate(layer.id, update)}
                        onPlace={(patch) => onPlace(layer.id, patch)}
                        onSeek={onSeek}
                      />
                    ) : (
                      <ImageLayerSettings
                        layer={layer}
                        media={media}
                        frame={frame}
                        onChange={(update) => onUpdate(layer.id, update)}
                        onPlace={(patch) => onPlace(layer.id, patch)}
                        onSeek={onSeek}
                      />
                    )}
                  </div>
                )}
              </Panel>
            </li>
          );
        })}
      </ol>
      {presetFontError !== null && <ErrorView error={presetFontError} testId="preset-font-error" />}
      {layers.length === 0 && <Text tone="muted">No layers. Add text or an image (or paste one) to start.</Text>}
    </Panel>
  );
}

interface SettingsProps<L extends Layer> {
  layer: L;
  media: DecodedMedia;
  frame: number;
  onChange: (update: LayerUpdate) => void;
  onPlace: (patch: Placement) => void;
  onSeek: (frame: number) => void;
}

/** What every layer kind shares: rotation, placement, and (animated media) the visibility window and keyframes. */
function CommonSettings({ layer, media, frame, onChange, onPlace, onSeek }: SettingsProps<Layer>) {
  const t = media.times[frame] ?? 0;
  return (
    <>
      <Slider
        label={`Rotation ${layer.angle}°`}
        min={-180}
        max={180}
        step={1}
        value={layer.angle}
        data-testid="layer-angle"
        onChange={(e) => {
          const angle = Number(e.target.value);
          onChange((l) => ({ ...l, angle }));
        }}
      />
      <PlacementFields state={layerStateAt(layer, t)} animated={layer.keyframes.length > 0} onPlace={onPlace} />
      {media.kind !== "image" && <AnimationPanel layer={layer} media={media} frame={frame} onChange={onChange} onSeek={onSeek} />}
    </>
  );
}

/** Essential typography; placement, box size, and rotation are edited directly on the canvas. */
function TextLayerSettings(props: SettingsProps<TextLayer> & { fonts: Asset[] }) {
  const { layer, media, fonts, onChange, frame, onSeek } = props;
  const set = (patch: Partial<TextLayer>) => onChange((l) => (l.type === "text" ? { ...l, ...patch } : l));
  const section = layer.topSection;
  const fontReferencePx = section ? topSectionFontHeight(layer, media.width) : 100;

  return (
    <div className="layer-settings-fields">
      <div className="layer-typography-row">
        <FontField
          value={layer.fontAssetId ?? layer.systemFont ?? null}
          fonts={fonts}
          fallbackFont={section ? "arial" : undefined}
          onChange={(font) => set(font === "system" || font === "arial-bold" || font === "arial" || font === "comic-sans" ? { fontAssetId: null, systemFont: font } : { fontAssetId: font, systemFont: undefined })}
        />
        <SelectField
          label="Case"
          data-testid="layer-style"
          value={layer.textStyle}
          onChange={(e) => set({ textStyle: e.target.value as TextStyle })}
        >
          {TEXT_STYLES.map((s) => (
            <option key={s} value={s}>
              {STYLE_LABELS[s]}
            </option>
          ))}
        </SelectField>
        <Field as="div" label="Align">
          <SegmentedControl
            aria-label="Align"
            size="sm"
            value={layer.align}
            onChange={(align) => set({ align })}
            options={TEXT_ALIGNS.map((a) => ({
              value: a,
              label: <Icon name={`align-${a}`} label={`Align ${a}`} />,
              title: `Align ${a}`,
              testId: `layer-align-${a}`,
            }))}
          />
        </Field>
      </div>
      {section && (
          <Slider
            label="Top section height"
            min={TOP_SECTION_HEIGHT_MIN * 100}
            max={TOP_SECTION_HEIGHT_MAX * 100}
            step={1}
            value={Math.round(section.height * 100)}
            data-testid="top-section-height"
            onChange={(e) => {
              const height = Number(e.target.value) / 100;
              onChange((l) => l.type === "text" ? setTopSectionHeight(l, height) : l);
            }}
          />
      )}

      {/* Text shrinks to fit its box, so raising the max size also grows the box tall enough to show it. */}
      <Slider
        label="Text size"
        min={section ? TOP_SECTION_FONT_MIN_PX : 1}
        max={TEXT_FONT_SIZE_MAX * fontReferencePx}
        step={section ? 1 : 0.5}
        value={section ? Math.round(layer.fontSize * fontReferencePx) : layer.fontSize * 100}
        data-testid="layer-font-size"
        onChange={(e) => {
          const fontSize = Number(e.target.value) / fontReferencePx;
          onChange((l) => (l.type === "text" ? fitTextBox({ ...l, fontSize }, media) : l));
        }}
      />

      <div className="field-row">
        <ColorField label="Color" data-testid="layer-color" value={layer.color.slice(0, 7)} onChange={(e) => set({ color: e.target.value })} />
        <ColorField label="Outline" data-testid="layer-stroke-color" value={layer.strokeColor.slice(0, 7)} onChange={(e) => set({ strokeColor: e.target.value })} />
        <Slider
          label="Outline width"
          className="grow"
          data-testid="layer-stroke-width"
          min={0}
          max={30}
          step={1}
          value={Math.round(layer.strokeWidth * 100)}
          onChange={(e) => set({ strokeWidth: Number(e.target.value) / 100 })}
        />
      </div>

      {media.kind !== "image" && <AnimationPanel layer={layer} media={media} frame={frame} onChange={onChange} onSeek={onSeek} />}
    </div>
  );
}

/** An image layer's size (its height follows the image), then the shared settings. */
function ImageLayerSettings(props: SettingsProps<ImageLayer>) {
  const { layer, onChange } = props;
  return (
    <div className="layer-settings-fields">
      <Slider
        label={`Width ${Math.round(layer.width * 100)}% of the media`}
        min={IMAGE_WIDTH_MIN * 100}
        max={IMAGE_WIDTH_MAX * 100}
        step={1}
        value={Math.round(layer.width * 100)}
        data-testid="image-layer-width"
        onChange={(e) => {
          const width = Number(e.target.value) / 100;
          onChange((l) => (l.type === "image" ? resizeImage(l, width) : l));
        }}
      />
      <CommonSettings {...props} />
    </div>
  );
}
