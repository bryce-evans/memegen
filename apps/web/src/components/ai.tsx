import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { decodeMedia, ensureLayerFonts, ensureLayerImages, exportMeme, exportPanels, loadAssetImages, panelSetGrid } from "@memegen/render";
import { extensionForMime, MAX_TAGS, MEME_TITLE_MAX_LENGTH, panelExportSize, TEXT_MAX_LENGTH, type Asset, type Template, type UploadLimits } from "@memegen/shared";
import { Button, Icon, Inline, Panel, SegmentedControl, Spinner, Stack, Text, TextArea, TextField } from "@memegen/ui";
import { assetUrl, countTemplates, createTemplate, fetchAssetBlob, getLimits, listFonts, listTemplates, uploadAsset } from "../api.ts";
import { useAiSettings } from "../aiSettings.ts";
import { useUser } from "../auth.tsx";
import { downloadBlob, fileSlug, nameFromFile } from "../media.ts";
import { useAction } from "../useAction.ts";
import { useAsync } from "../useAsync.ts";
import { useDebounced } from "../useDebounced.ts";
import { ErrorView, MediaView } from "./common.tsx";
import { defaultFontId, type EditorDraft } from "../memeDraft.ts";
import { publishMeme } from "../publishMeme.ts";
import { draftTarget, initialDraft, updateDraft, type CreatorDraft, type DraftImage } from "./ai/draft.ts";
import { TemplateCanvas } from "./ai/Preview.tsx";
import { useTemplateSearchPlaceholder } from "./templates.tsx";


/** Template search results shown under the Creator's search field. */
const PICKER_LIMIT = 6;

/** Current captions are not new AI directions. */
function startingText(current: CreatorDraft): string {
  return draftTarget(current).boxes.map((box) => `${box.label}: ${box.text.replace(/\s*\n\s*/g, " ")}`).join("\n");
}

/** Every browsable template has an editable draft, including panel packs. */
async function randomTemplate(): Promise<Template | null> {
  const { count } = await countTemplates();
  if (!count) return null;
  return (await listTemplates({ offset: Math.floor(Math.random() * count), limit: 1 })).items[0] ?? null;
}


type Action = "update" | "editor" | "publish" | "download";

/** Manual captions, preview and export share a complete draft with optional AI assistance and the full editor. */
export function AiCreator() {
  const user = useUser();
  const navigate = useNavigate();
  const { settings } = useAiSettings(user.id);
  const agent = settings.text;
  const [search, setSearch] = useState("");
  const [source, setSource] = useState<Template | null>(null);
  const [draft, setDraft] = useState<CreatorDraft | null>(null);
  const [description, setDescription] = useState("");
  const [title, setTitle] = useState("");
  const [mode, setMode] = useState<"quick" | "ai">("quick");
  const [step, setStep] = useState("");
  const [action, setAction] = useState<Action | null>(null);
  const q = useDebounced(search.trim(), 300);
  const results = useAsync(`ai-templates:${q}`, () => (q ? listTemplates({ q, limit: PICKER_LIMIT }) : Promise.resolve(null)));
  const start = useAsync("ai-random-template", randomTemplate);
  const searchPlaceholder = useTemplateSearchPlaceholder();
  const fonts = useAsync("creator-fonts", listFonts);
  const current = useMemo(() => draft ?? (source && (source.kind === "multi" || fonts.data)
    ? initialDraft(source, defaultFontId(fonts.data?.items ?? []))
    : null), [draft, source, fonts.data]);
  const boxes = current ? draftTarget(current).boxes : [];
  const initial = current ? startingText(current) : "";
  const create = useAction();
  const words = description.trim();
  const canUpdate = current !== null && agent !== null && words !== "" && words !== initial.trim();

  // Focus hands control to the user before typing starts; a late random template must not change their field.
  const touched = useRef(false);

  function choose(template: Template) {
    setSource(template);
    setDraft(null);
    setSearch(template.name);
    setDescription("");
    create.setError(null);
  }

  // Begin with the random template, unless the user got there first.
  const random = start.data;
  useEffect(() => {
    if (random && !touched.current) choose(random);
  }, [random]);

  function editCaption(id: string, text: string) {
    if (!current || create.busy) return;
    setDraft(current.kind === "panels"
      ? { ...current, updates: current.updates + 1, panels: { ...current.panels, panels: current.panels.panels.map((panel) => panel.id === id ? { ...panel, text } : panel) } }
      : { ...current, updates: current.updates + 1, layers: current.layers.map((layer) => layer.id === id && layer.type === "text" ? { ...layer, text } : layer) });
  }


  /** Upload an edited image as new media, named after its prompt. */
  function uploadImage({ blob, prompt }: DraftImage, signal: AbortSignal): Promise<Asset> {
    setStep("Uploading…");
    return uploadAsset(blob, `${fileSlug(prompt)}${extensionForMime(blob.type) ?? ".png"}`, undefined, signal);
  }

  /** Continue the complete draft, including titles entered before the first Update. */
  async function openEditor(from: Template, current: CreatorDraft, signal: AbortSignal) {
    const handoff: EditorDraft = current.kind === "panels"
      ? { kind: "panels", panels: current.panels, title }
      : { kind: "media", layers: current.layers, title };
    const state = { draft: handoff };
    if (current.kind === "panels" || !current.image) return navigate(`/create?template=${from.id}`, { state });
    const asset = await uploadImage(current.image, signal);
    if (!signal.aborted) navigate(`/create?newTemplate=${asset.id}`, { state });
  }

  /** Download and publication render the same draft; rendering alone never uploads or creates records. */
  async function render(from: Template, content: CreatorDraft, limits: UploadLimits, signal: AbortSignal) {
    setStep("Rendering…");
    signal.throwIfAborted();
    if (content.kind === "panels") {
      const images = await loadAssetImages(from.panels!.pack.map((asset) => asset.id), assetUrl);
      signal.throwIfAborted();
      return exportPanels(content.panels, images, panelExportSize(panelSetGrid(content.panels, images), limits));
    }
    const { layers, image } = content;
    const kind = image ? "image" : from.asset.kind;
    if (kind === "font") throw new Error("template asset is a font, not media");
    const media = await decodeMedia(image?.blob ?? (await fetchAssetBlob(from.asset, signal)), kind);
    try {
      const [, images] = await Promise.all([ensureLayerFonts(layers, assetUrl), ensureLayerImages(layers, assetUrl)]);
      signal.throwIfAborted();
      return await exportMeme(media, layers, images, limits, {
        signal, onProgress: (progress) => setStep(`Rendering… ${Math.round(progress * 100)}%`),
      });
    } finally {
      media.dispose();
    }
  }

  /** Generated media becomes a new template only when publishing or continuing in the full editor. */
  async function publish(from: Template, current: CreatorDraft, signal: AbortSignal): Promise<string> {
    const limits = await getLimits();
    const out = await render(from, current, limits, signal);
    signal.throwIfAborted();
    let template = from;
    if (current.kind === "media" && current.image) {
      const uploaded = await uploadImage(current.image, signal);
      signal.throwIfAborted();
      template = await createTemplate({ name: nameFromFile(uploaded.filename), assetId: uploaded.id, defaultLayers: current.layers, tags: from.tags });
      signal.throwIfAborted();
    }
    const meme = await publishMeme({
      output: out,
      content: current.kind === "panels" ? { layers: [], panels: current.panels } : { layers: current.layers, panels: null },
      target: { templateId: template.id }, title, visibility: "public", post: true,
      tags: template.tags.slice(0, MAX_TAGS), limits, signal, progress: setStep,
    });
    return meme.id;
  }

  function run(to: Action) {
    if (!source || !current || create.busy || (to === "publish" && !title.trim())) return;
    const from = source;
    setAction(to);
    setStep("Working…");
    void create.run(async (signal) => {
      signal.throwIfAborted();
      if (to === "update") {
        const next = await updateDraft(from, current, words, settings, signal, setStep);
        if (!signal.aborted) setDraft(next);
      } else if (to === "editor") {
        await openEditor(from, current, signal);
      } else if (to === "download") {
        const out = await render(from, current, await getLimits(), signal);
        if (!signal.aborted) downloadBlob(out.blob, `${fileSlug(title)}${out.extension}`);
      } else {
        const memeId = await publish(from, current, signal);
        if (!signal.aborted) navigate(`/m/${memeId}`);
      }
    });
  }

  /** The running action's button shows its step. */
  const label = (of: Action, idle: string) => (create.busy && action === of ? step : idle);

  return (
    <Panel heading="Quick Creator" className="ai-creator" data-testid="ai-creator" aria-busy={start.loading}>
      <div className="ai-creator-body">
        <div className="ai-creator-preview">
          {source && current ? (
            <TemplateCanvas template={source} draft={current} onOpen={create.busy ? null : () => run("editor")} />
          ) : start.error !== null ? (
            <ErrorView error={start.error} />
          ) : source && fonts.error !== null ? (
            <ErrorView error={fonts.error} />
          ) : start.loading || (source && fonts.loading) ? (
            <Spinner label="Picking a template…" />
          ) : (
            <Text tone="muted">{start.data ? "Pick a template." : "No templates yet."}</Text>
          )}
        </div>
        <Stack className="ai-creator-form">
          <TextField
            type="search"
            label="Template"
            placeholder={searchPlaceholder}
            value={search}
            disabled={create.busy}
            onFocus={() => { touched.current = true; }}
            onChange={(e) => {
              touched.current = true;
              setSearch(e.target.value);
            }}
            data-testid="ai-template-search"
          />
          {/* Always rendered, one result row tall, so results arriving or clearing never move the form below. */}
          <div className="ai-template-results" data-testid="ai-template-results">
            {results.error !== null && <ErrorView error={results.error} />}
            {results.data && results.data.items.length === 0 && (
              <Text size="sm" tone="muted">
                No templates match “{q}”.
              </Text>
            )}
            {results.data && results.data.items.length > 0 && (
              <div className="ai-template-options">
                {results.data.items.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className="ai-template-option"
                    title={`Use “${t.name}”`}
                    aria-pressed={t.id === source?.id}
                    onClick={() => choose(t)}
                    disabled={create.busy}
                    data-testid="ai-template-option"
                    data-template-id={t.id}
                  >
                    <MediaView asset={t.asset} alt={t.name} />
                    <span className="ai-template-option-name">{t.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <SegmentedControl<"quick" | "ai" | "editor">
            aria-label="Creator mode"
            value={mode}
            onChange={(next) => next === "editor" ? run("editor") : setMode(next)}
            options={[
              { value: "quick", label: "Quick", testId: "creator-tab-quick", disabled: create.busy },
              { value: "ai", label: "AI", testId: "creator-tab-ai", disabled: create.busy },
              { value: "editor", label: label("editor", "Full editor"), testId: "ai-full-editor", disabled: !current || create.busy },
            ]}
            data-testid="creator-tabs"
          />
          {mode === "quick" ? (
            <Stack data-testid="creator-quick-panel">
              {boxes.map((box) => (
                <TextArea
                  key={box.id}
                  label={box.label}
                  rows={2}
                  maxLength={TEXT_MAX_LENGTH}
                  value={box.text}
                  disabled={create.busy}
                  onChange={(event) => editCaption(box.id, event.target.value)}
                  data-testid="creator-caption"
                  data-box-id={box.id}
                />
              ))}
              {current && boxes.length === 0 && <Text tone="muted">This template has no captions. Add text in the full editor.</Text>}
            </Stack>
          ) : (
            <Stack data-testid="creator-ai-panel">
              {agent ? (
                <>
                  <TextArea
                    label="What should AI create or change?"
                    rows={3}
                    maxLength={TEXT_MAX_LENGTH}
                    value={description}
                    placeholder="Write a meme about Monday mornings and change the background to an office on Mars."
                    disabled={create.busy}
                    onChange={(event) => setDescription(event.target.value)}
                    data-testid="ai-describe"
                  />
                  <Text size="sm" tone="muted">
                    {current?.kind === "panels"
                      ? "Describe the captions for each panel in one prompt. Panel images and layout stay unchanged."
                      : "Use one prompt to write or revise captions and change the background image. Image changes require an Image Generator in API Keys."}
                  </Text>
                  <Button icon={<Icon name="sparkle" />} disabled={!canUpdate || create.busy} onClick={() => run("update")} data-testid="ai-update">
                    {label("update", "Apply AI changes")}
                  </Button>
                </>
              ) : (
                <Text tone="muted" data-testid="ai-no-agent">
                  <Link to={`/u/${encodeURIComponent(user.username)}?tab=ai`} data-testid="creator-ai-settings">Configure AI providers</Link> to write captions and edit images with one prompt. Quick mode and downloads need no API key.
                </Text>
              )}
            </Stack>
          )}
          <TextField
            label="Title (required to publish)"
            value={title}
            maxLength={MEME_TITLE_MAX_LENGTH}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Add a title"
            disabled={create.busy}
            data-testid="ai-title"
          />
          <Inline justify="between">
            <Inline>
              <Button icon={<Icon name="down" />} disabled={!current || create.busy} onClick={() => run("download")} data-testid="creator-download">
                {label("download", "Download")}
              </Button>
              {create.busy && (
                <Button variant="quiet" onClick={create.cancel} data-testid="ai-cancel">
                  Cancel
                </Button>
              )}
            </Inline>
            <Button variant="primary" disabled={!current || !title.trim() || create.busy} onClick={() => run("publish")} data-testid="ai-publish">
              {label("publish", "Publish")}
            </Button>
          </Inline>
          {create.error !== null && <ErrorView error={create.error} testId="ai-error" />}
        </Stack>
      </div>
    </Panel>
  );
}

