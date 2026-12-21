# Product roadmap

## Direction

Build on memegen as a self-hosted meme community where creations remain editable and reusable. Strengthen reliable creation, remixing, sharing, and return visits before adding more basic editor tools or AI providers.

This roadmap comes from a source/architecture review and a local browser walkthrough of the gallery, Quick Creator, and full editor. Priorities are product judgments, not measured user demand. Existing strengths include layered image/GIF/video editing, animation, reusable panel packs, browser rendering, semantic template search, optional AI, votes, comments, favorites, and moderation.

## Priorities

### 1. Recoverable editing sessions and undo/redo

Status: planned.

- Persist structured local checkpoints and offer restoration after reload/crash.
- Add undo/redo for layers, text styling, panels, and animation; coalesce each drag into one operation.
- Distinguish local recovery from server-saved drafts and published content.
- Recovery must not require rendering or uploading. Existing Save draft renders before persistence; the review observed an unsaved caption revert after reload.
- Begin with browser-local recovery; cross-device synchronization is a separate decision.

### 2. Keyless Quick Creator

Status: implemented.

Make manual creation the default, with AI assistance optional rather than the primary input model.

Scope:
- Expose editable caption fields for the selected media or panel template.
- Update the existing preview immediately using the same structured draft and renderer as the full editor.
- Download directly without an API key, title, or opening the full editor.
- Keep title requirements for publishing; permit publishing manually edited content without an AI update.
- Preserve complete captions, layout, styles, media, and title when continuing in the full editor.
- Keep AI assistance available as an opt-in action operating on the current draft.
- Reuse existing browser export, upload limits, cancellation, and error handling. Do not introduce server rendering or a second composition model.

Acceptance:
- With no provider configured, select a template, edit captions, see the preview change, and download from Quick Creator.
- Cover media and multi-panel templates, including clearing captions and switching templates.
- Downloads do not upload media or publish posts.
- Manual edits survive full-editor handoff and publication.
- AI remains usable and does not discard manual edits outside its requested changes.
- Browser coverage exercises the new user flow; verify desktop and narrow-screen presentation.

Implementation:
- `apps/web/src/components/ai.tsx` owns one draft for manual captions, optional AI, download, publication, and editor handoff.
- `apps/web/src/components/ai/Preview.tsx` renders that draft without independently generating default captions/fonts.
- `e2e/ai-creator.spec.ts` covers keyless media/panel creation, clearing and switching captions, matching exports, publication, handoff, and mixed manual/AI edits.
- Browser smoke checks exercised caption preview, untitled image/panel downloads, panel handoff, and desktop/390px presentation.
- Verification passed through `./run.sh config/dev.env`: typecheck, 214 unit/integration tests, and 99 browser tests (10 library + 89 application). The browser run also logged ResizeObserver loop notifications; no test failed.

### 3. Full-composition remixing

Status: planned.

- Add Remix of a published composition and Duplicate of one's own work, preserving layers/panels.
- Keep existing template reuse as a separate action.
- Record source-post attribution and expose related remixes.
- Define attribution behavior for removed/delisted sources before implementation.

### 4. Rich link previews and native sharing

Status: planned.

- Serve post-specific Open Graph metadata for published public posts, with canonical URLs and existing rendered images/posters.
- Support native sharing with clipboard fallback.
- Define preview/indexing rules for unlisted content and drafts explicitly.
- No server media renderer is needed; reuse stored outputs.

### 5. Reply notifications, then following

Status: planned.

- Start with comments on one's posts and replies to one's comments, with unread/read state, direct discussion links, and thread muting.
- Preserve existing vote activity rather than relabeling it as notifications.
- Later add followed creators/tags and a chronological Following feed.
- Defer algorithmic recommendations and noisy per-vote notifications.

### 6. Phone-first editing controls

Status: planned; pair with creation work when practical.

- Keep selected-layer controls near the canvas using a sticky toolbar or bottom sheet.
- Increase transform-handle touch targets and provide focused placement/zoom controls.
- Collapse template metadata/usage statistics out of the primary editing path.
- The reviewed 390px layout fit horizontally, but metadata separated the canvas from caption inputs below the initial viewport. Validate gestures on real touch devices, not only viewport emulation.

## Second-wave opportunities

- Export controls: explicit dimensions, format/quality, and output-size feedback using existing encoders.
- Named collections: organize existing favorites into reaction sets or inspiration boards.
- Moderation cases: assignment/status/resolution if existing external feedback destinations no longer suffice.
- Community challenges: curated prompts or template-of-the-week events using existing templates, tags, and voting.

## Constraints and sequencing

Recommended sequence: recovery, keyless creation, remixing, rich sharing, reply notifications. Current implementation starts with priority 2 by explicit choice.

Unlisted is not private. Drafts and unlisted content remain direct-link accessible, and assets are publicly addressable. A confidential-team product would require authorization for content and assets, not merely listing filters; move true privacy ahead of social features for that audience.

Defer additional AI providers, real-time collaboration, and server rendering unless user evidence justifies them.
