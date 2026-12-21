import { useEffect, useRef, useState, type ComponentPropsWithoutRef, type FocusEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { IMAGE_ACCEPT, MAX_PACK_IMAGES, MEDIA_ACCEPT, PERIODS, STICKER_ACCEPT, STICKER_MAX_DIMENSION, supportedTypeForFile, type Period, type Sticker, type Template, type TemplateKind, type UploadLimits } from "@memegen/shared";
import { Button, cx, Dialog, EmptyState, FileButton, Icon, IconButton, LinkButton, Panel, SegmentedControl, Spinner, Text, TextField } from "@memegen/ui";
import { createSticker, getHotTemplates, listTemplates, uploadAsset } from "../api.ts";
import { nameFromFile, precheckMedia, precheckSticker, precheckStillImage } from "../media.ts";
import { useAction } from "../useAction.ts";
import { useAsync } from "../useAsync.ts";
import { useDebounced } from "../useDebounced.ts";
import { usePaged } from "../usePaged.ts";
import { ErrorView, MediaView } from "./common.tsx";
import allYourBase from "../assets/create/all-your-base.mp4";
import allYourBasePoster from "../assets/create/all-your-base-poster.jpg";
import bigBrain1 from "../assets/create/big-brain-1.mp4";
import bigBrain1Poster from "../assets/create/big-brain-1-poster.jpg";
import bigBrain2 from "../assets/create/big-brain-2.mp4";
import bigBrain2Poster from "../assets/create/big-brain-2-poster.jpg";
import bigBrain3 from "../assets/create/big-brain-3.mp4";
import bigBrain3Poster from "../assets/create/big-brain-3-poster.jpg";
import dealWithIt from "../assets/create/deal-with-it.png";
import memeMan from "../assets/create/meme-man.webp";
import trollface from "../assets/create/trollface.webp";
import doge from "../assets/intro/doge.png";
import stickerPhoto from "../assets/create/shantanu.jpg";
import { PERIOD_LABELS } from "../format.ts";
import { TemplateGrid, useTemplateSearchPlaceholder } from "./templates.tsx";

type KindFilter = TemplateKind | "all";

const KIND_OPTIONS: { value: KindFilter; label: string; title: string; testId: string }[] = [
  { value: "all", label: "All", title: "Every template", testId: "template-kind-all" },
  { value: "single", label: "Single", title: "One image with text boxes", testId: "template-kind-single" },
  { value: "multi", label: "Multi-panel", title: "Panels filled from an image pack", testId: "template-kind-multi" },
  { value: "gif", label: "GIF", title: "GIFs and videos", testId: "template-kind-gif" },
];

/**
 * All templates: a kind filter beside the heading and a debounced name search under it, loading more as the list end
 * scrolls into view.
 */
export function TemplateBrowser({ search, onSearchChange }: { search: string; onSearchChange: (search: string) => void }) {
  const [kind, setKind] = useState<KindFilter>("all");
  const q = useDebounced(search.trim(), 300);
  const filterKind = kind === "all" ? undefined : kind;
  const list = usePaged<Template>(`${kind}:${q}`, (offset) => listTemplates({ q, kind: filterKind, offset }));
  const placeholder = useTemplateSearchPlaceholder();

  return (
    <Panel
      heading="All templates"
      headingActions={<SegmentedControl<KindFilter> aria-label="Template kind" size="sm" options={KIND_OPTIONS} value={kind} onChange={setKind} />}
      className="template-start"
    >
      <TextField
        type="search"
        className="template-start-search"
        placeholder={placeholder}
        value={search}
        onChange={(e) => onSearchChange(e.target.value)}
        aria-label="Search templates"
        data-testid="template-search"
      />
      <TemplateGrid
        list={list}
        empty={<EmptyState icon={<Icon name="search" />} title="No templates found." />}
        paging="sentinel"
        data-testid="template-grid"
        data-query={q}
        data-kind={kind}
      />
    </Panel>
  );
}

export function HotTemplates() {
  const [period, setPeriod] = useState<Period>("week");
  const { data: items, error, loading } = useAsync(period, () => getHotTemplates(period));

  return (
    <Panel
      className="hot"
      heading={
        <>
          <Icon name="flame" className="hot-icon" /> Hot
        </>
      }
      headingActions={
        <SegmentedControl
          aria-label="Hot period"
          size="sm"
          value={period}
          onChange={setPeriod}
          options={PERIODS.map((p) => ({ value: p, label: PERIOD_LABELS[p], testId: `hot-period-${p}` }))}
        />
      }
    >
      {error !== null && <ErrorView error={error} />}
      {loading && <Spinner label="Loading…" />}
      {items?.length === 0 && <EmptyState icon={<Icon name="flame" />} title="No templates used in this period yet." />}
      {items && items.length > 0 && (
        <div className="hot-row">
          {items.map(({ template, posts }) => (
            <Link
              key={template.id}
              to={`/create?template=${template.id}`}
              className="hot-card"
              data-testid="hot-template"
              data-template-id={template.id}
              title={`Use “${template.name}”`}
            >
              <MediaView asset={template.asset} alt={template.name} />
              <span className="hot-name">{template.name}</span>
              <Text as="span" size="sm" tone="muted" aria-label={`${posts} ${posts === 1 ? "post" : "posts"}`}>
                <span data-testid="hot-posts">{posts}</span> <Icon name="flame" className="hot-icon" />
              </Text>
            </Link>
          ))}
        </div>
      )}
    </Panel>
  );
}

/** Expanding brain, smallest first: the stack's top two fall away on hover, leaving the last one looping. */
const BRAINS = [
  { src: bigBrain1, poster: bigBrain1Poster },
  { src: bigBrain2, poster: bigBrain2Poster },
  { src: bigBrain3, poster: bigBrain3Poster },
];

/**
 * Card art that plays only while the pointer (or focus) is on its card, never under reduced motion, and goes back to
 * its first frame after. `video` is a callback ref, so one hook can drive several videos.
 */
function useHoverPlayback() {
  const videos = useRef(new Set<HTMLVideoElement>());
  const play = () => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const v of videos.current) void v.play().catch(() => {});
  };
  const stop = () => {
    for (const v of videos.current) {
      v.pause();
      v.currentTime = 0;
    }
  };
  return {
    video: (el: HTMLVideoElement) => {
      videos.current.add(el);
      return () => void videos.current.delete(el);
    },
    cardProps: {
      onPointerEnter: play,
      onPointerLeave: stop,
      onFocus: play,
      onBlur: (e: FocusEvent<HTMLElement>) => {
        if (!e.currentTarget.contains(e.relatedTarget)) stop();
      },
    },
  };
}

type UploadKind = "template" | "panels" | "sticker";

/** The three upload entry points share a modal; every input method uses the same media checks. */
export function AddContent({ limits }: { limits: UploadLimits | null }) {
  const [kind, setKind] = useState<UploadKind | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (kind === null) opener.current?.focus();
  }, [kind]);
  function open(kind: UploadKind, button: HTMLButtonElement) {
    opener.current = button;
    setKind(kind);
  }
  const templateArt = useHoverPlayback();
  const brains = useHoverPlayback();

  return (
    <Panel heading="Upload" className="add-content">
      <div className="add-content-cards">
        <UploadTile
          className="add-card--art"
          data-testid="add-template"
          onClick={(e) => open("template", e.currentTarget)}
          {...templateArt.cardProps}
          media={<video ref={templateArt.video} src={allYourBase} poster={allYourBasePoster} muted loop playsInline preload="none" aria-hidden />}
          title={
            <>
              <Icon name="image" /> Template
            </>
          }
          aria-haspopup="dialog"
        >
          <Text as="span" size="sm" tone="muted">
            Upload a base template.
            <br />
            Images, GIFs, and short videos supported.
          </Text>
        </UploadTile>
        <UploadTile
          className="add-card--brains"
          data-testid="add-panels"
          onClick={(e) => open("panels", e.currentTarget)}
          {...brains.cardProps}
          media={
            // Expanding brain, smallest on top: on hover the top two come loose and fall away, one after the other.
            <span className="brain-stack" aria-hidden>
              {BRAINS.map(({ src, poster }, i) => (
                <video key={src} ref={brains.video} className={`brain brain-${i + 1}`} src={src} poster={poster} muted loop playsInline preload="none" />
              ))}
            </span>
          }
          title={
            <>
              <Icon name="grid" /> Multi-panel
            </>
          }
          aria-haspopup="dialog"
        >
          <Text as="span" size="sm" tone="muted">
            Template packs for flexible use.
          </Text>
        </UploadTile>
        <UploadTile
          className="add-card--sticker"
          data-testid="add-sticker"
          onClick={(e) => open("sticker", e.currentTarget)}
          media={
            // The photo fills the tile's width and is cropped at the bottom to the other tiles' 16:9; the glasses sit
            // on the photo itself, so their placement survives the crop.
            <span className="sticker-art" aria-hidden>
              <span className="sticker-art-photo">
                <img src={stickerPhoto} alt="" />
                <img src={dealWithIt} alt="" className="sticker-art-glasses" />
              </span>
            </span>
          }
          title={
            <>
              <Icon name="star" /> Sticker
            </>
          }
          aria-haspopup="dialog"
        >
          <Text as="span" size="sm" tone="muted">
            A PNG up to {STICKER_MAX_DIMENSION}×{STICKER_MAX_DIMENSION}px that anyone can add to a meme.
          </Text>
        </UploadTile>
      </div>
      {kind && <UploadDialog kind={kind} limits={limits} onClose={() => setKind(null)} />}
    </Panel>
  );
}

interface SelectedUpload {
  file: File;
  url: string;
}

function UploadDialog({ kind, limits, onClose }: { kind: UploadKind; limits: UploadLimits | null; onClose: () => void }) {
  const navigate = useNavigate();
  const { busy, error, run, setError } = useAction();
  const working = useRef(false);
  const urls = useRef(new Set<string>());
  const [selection, setSelection] = useState<SelectedUpload[]>([]);
  const [confirming, setConfirming] = useState(false);
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [addedSticker, setAddedSticker] = useState<Sticker | null>(null);
  const panels = kind === "panels";
  const sticker = kind === "sticker";
  const accept = panels ? IMAGE_ACCEPT : sticker ? STICKER_ACCEPT : MEDIA_ACCEPT;
  const heading = panels ? "Upload a multi-panel template" : sticker ? "Upload a sticker" : "New Template";

  useEffect(() => {
    const active = urls.current;
    return () => {
      for (const url of active) URL.revokeObjectURL(url);
      active.clear();
    };
  }, []);

  function release(items: SelectedUpload[]) {
    for (const { url } of items) {
      URL.revokeObjectURL(url);
      urls.current.delete(url);
    }
  }

  function selectFiles(files: File[]) {
    if (!files.length || !limits || working.current) return;
    working.current = true;
    setAddedSticker(null);
    void run(async (signal) => {
      try {
        if (!panels && files.length !== 1) throw new Error("Choose one file at a time.");
        if (panels && selection.length + files.length > MAX_PACK_IMAGES) throw new Error(`Choose at most ${MAX_PACK_IMAGES} images for a pack.`);
        // Validate the entire addition before changing the selection; nothing is uploaded yet.
        for (const file of files) {
          signal.throwIfAborted();
          if (sticker) await precheckSticker(file, limits);
          else if (panels) await precheckStillImage(file, limits);
          else (await precheckMedia(file, limits)).dispose();
        }
        signal.throwIfAborted();
        const incoming = files.map((file) => {
          const url = URL.createObjectURL(file);
          urls.current.add(url);
          return { file, url };
        });
        if (!panels) release(selection);
        setSelection(panels ? [...selection, ...incoming] : incoming);
      } finally {
        working.current = false;
      }
    });
  }

  function remove(item: SelectedUpload) {
    if (working.current) return;
    release([item]);
    setSelection((previous) => previous.filter((selected) => selected.url !== item.url));
    setError(null);
  }

  function confirm() {
    if (!selection.length || !limits || working.current) return;
    working.current = true;
    setConfirming(true);
    void run(async (signal) => {
      try {
        const assets = [];
        for (const { file } of selection) {
          signal.throwIfAborted();
          assets.push(await uploadAsset(file, file.name, undefined, signal));
        }
        signal.throwIfAborted();
        if (sticker) {
          const added = await createSticker({ name: nameFromFile(selection[0]!.file.name) || "Sticker", assetId: assets[0]!.id });
          signal.throwIfAborted();
          setAddedSticker(added);
          release(selection);
          setSelection([]);
        } else {
          navigate(panels
            ? `/create?newPanels=${assets.map((asset) => asset.id).join(",")}`
            : `/create?newTemplate=${assets[0]!.id}`);
        }
      } finally {
        working.current = false;
        setConfirming(false);
      }
    });
  }

  function close() {
    if (!working.current) onClose();
  }

  return (
    <Dialog
      open
      onClose={close}
      heading={
        <>
          <span className={cx("upload-dialog-character-frame", panels && "upload-dialog-character-frame--meme-man")} aria-hidden="true">
            <img className="upload-dialog-character" src={panels ? memeMan : sticker ? trollface : doge}
              alt="" draggable={false} width={144} height={144} data-testid="upload-dialog-character" />
          </span>
          <span>{heading}</span>
        </>
      }
      className="upload-dialog"
      data-testid="upload-dialog"
      aria-busy={busy}
      onKeyDown={(e) => {
        if (e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.nativeEvent.isComposing) return;
        if (e.key !== "Escape" && e.key !== "Delete" && e.key !== "Backspace") return;
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
      onPaste={(e) => {
        const files = [...e.clipboardData.files];
        if (!files.length) return;
        e.preventDefault();
        e.stopPropagation();
        selectFiles(files);
      }}
      onDragEnter={(e) => {
        e.preventDefault();
        dragDepth.current++;
        setDragging(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = busy || !limits ? "none" : "copy";
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        if (--dragDepth.current <= 0) {
          dragDepth.current = 0;
          setDragging(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        dragDepth.current = 0;
        setDragging(false);
        selectFiles([...e.dataTransfer.files]);
      }}
    >
      <Panel className="upload-dropzone" data-testid="upload-dropzone" data-dragging={dragging}>
        <Icon name="upload" />
        <Text>Paste from your clipboard or drag and drop {panels ? "images" : "a file"} here.</Text>
        <Text size="sm" tone="muted">
          {panels ? `Choose up to ${MAX_PACK_IMAGES} still images.` : sticker
            ? `PNG only, up to ${STICKER_MAX_DIMENSION}×${STICKER_MAX_DIMENSION}px.`
            : "Images, GIFs, and short videos supported."}
        </Text>
        <FileButton
          icon={<Icon name="upload" />}
          accept={accept}
          multiple={panels}
          disabled={busy || !limits}
          data-testid={panels ? "new-panels-file" : sticker ? "new-sticker-file" : "new-template-file"}
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = "";
            selectFiles(files);
          }}
        >
          {busy ? confirming ? "Uploading…" : "Checking files…" : selection.length ? panels ? "Add more files" : "Replace file" : panels ? "Choose files" : "Choose file"}
        </FileButton>
        {!limits && <Spinner label="Loading upload limits…" />}
      </Panel>
      {selection.length > 0 && (
        <>
          <Text size="sm" tone="muted">
            {panels ? `${selection.length} / ${MAX_PACK_IMAGES} images selected. Add more or remove any below.` : "Review your selection below."}
          </Text>
          <ul className="upload-previews">
            {selection.map((item) => (
              <li key={item.url} data-testid="upload-preview" data-filename={item.file.name}>
                <Panel variant="inset" className="upload-preview-card">
                  {supportedTypeForFile(item.file.name, item.file.type)?.kind === "video"
                    ? <video src={item.url} controls preload="metadata" data-testid="upload-preview-media" aria-label={item.file.name} />
                    : <img src={item.url} alt={item.file.name} data-testid="upload-preview-media" />}
                  <div className="upload-preview-details">
                    <Text as="span" size="sm">{item.file.name}</Text>
                    <IconButton size="sm" variant="quiet" label={`Remove ${item.file.name}`} disabled={busy}
                      data-testid="upload-remove" onClick={() => remove(item)}>
                      <Icon name="close" />
                    </IconButton>
                  </div>
                </Panel>
              </li>
            ))}
          </ul>
        </>
      )}
      {error !== null && <ErrorView error={error} testId={sticker ? "new-sticker-error" : "new-template-error"} />}
      {addedSticker && (
        <Text size="sm" role="status" data-testid="new-sticker-added" data-sticker-id={addedSticker.id}>
          Added sticker “{addedSticker.name}”. Add it to a meme with the Sticker button in the editor’s Layers panel.
        </Text>
      )}
      <div className="upload-actions">
        {panels && (
          <LinkButton as={Link} to="/create?newPanels" data-testid="new-panel-template" aria-disabled={busy}
            onClick={(e) => { if (working.current) e.preventDefault(); }}>
            Open the editor to split an image sheet
          </LinkButton>
        )}
        <Button variant="primary" className="upload-submit" data-testid="upload-confirm" disabled={busy || !limits || selection.length === 0} onClick={confirm}>
          {confirming ? "Uploading…" : "Upload"}
        </Button>
      </div>
    </Dialog>
  );
}

/** The entire Upload tile is a native, keyboard-accessible button, with no nested controls. */
function UploadTile({
  media,
  title,
  className,
  children,
  ...rest
}: { media: ReactNode; title: ReactNode } & Omit<ComponentPropsWithoutRef<"button">, "title">) {
  return (
    <Button variant="quiet" className={cx("add-card", className)} {...rest}>
      <span className="add-card-media">{media}</span>
      <span className="add-card-body">
        <span className="add-card-title">{title}</span>
        {children}
      </span>
    </Button>
  );
}
