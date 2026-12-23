# memegen architecture

High-level system design: modules, how they connect, and the decisions that shape them. Setup and tests: [DEV_SETUP.md](DEV_SETUP.md). Deployment and maintenance: [docs/OPERATIONS.md](docs/OPERATIONS.md). Rules for changing the repo: [AGENTS.md](AGENTS.md). Exact types live in `packages/shared`; this doc names them but does not repeat them.

## System overview

memegen is a React SPA backed by two small Node services, an optional search sidecar, and Postgres. Media work (decode, composite, encode) uses the browser renderer: locally for the app, or in server-hosted headless Chrome for integration API requests. Node services store, validate, index, and orchestrate.

```mermaid
flowchart LR
  subgraph Browser
    web[apps/web] --> ui[packages/ui]
    web --> render[packages/render]
    web --> shared[packages/shared]
    render --> shared
  end
  web -- /storage --> storage[services/storage :4001]
  web -- /api --> api[services/api :4000]
  slack[Slack] -- Socket Mode --> bot[bot: /meme]
  bot -- bearer HTTP --> api
  api -- provider HTTP --> ai{{AI providers: openai / gemini / anthropic}}
  api -- template captions --> chrome[Isolated headless Chrome]
  chrome --> render
  api -- rendered media, internal HTTP --> storage
  storage --> pg[(Postgres)]
  api -- internal HTTP --> search[services/search :4002, optional]
  search --> pg
  search -- asset bytes --> storage
  api --> pg
  storage --> prov{{StorageProvider: local / s3}}
```

## Modules

| module | runs in | responsibility | depends on |
|---|---|---|---|
| `packages/shared` | browser + Node | Types, zod schemas, upload limits, pure layout/animation/panel logic, AI spec | — |
| `packages/render` | browser only | Decode → composite → encode for images, GIFs, video | shared |
| `packages/ui` | browser | Skinnable components and design tokens | — |
| `packages/server-kit` | Node | Config, Postgres, migrations, `AuthProvider`, HTTP helpers, asset rows, test helpers | shared |
| `services/storage` | Node | Asset upload/serve, content sniffing, probing, caps, storage providers | server-kit, shared |
| `services/api` | Node + isolated Chrome jobs | Users, templates, memes, votes, comments, tags, stickers, stats, AI proxy, integration API | server-kit, shared; render as browser build resource |
| `services/search` | Node | Optional sidecar: CLIP embeddings of template images in a FAISS index (natural-language search, duplicate checks) | server-kit, shared |
| `apps/web` | browser | SPA: editor, template browser, gallery, profiles | ui, render, shared |
| `bot/` | Node | Single-workspace Slack `/meme`, private account linking, caption modals, file delivery | shared; integration API over HTTP |
| `db/migrations` | Postgres | Append-only schema, applied in filename order | — |
| `scripts/` | Node/Bun | `run.sh` supervisor, seeds, snapshots, prod web server | all |
| `library/` | tooling + browser inspector | Built-in corpus, reviewed registry policy, ingestion, font descriptors, standalone preview | shared, server-kit; render in browser only |
| `intro-video/` | offline Bun + Chromium + FFmpeg | Promotional video graphics, soundtrack, and assembly; source-only Git allowlist with separately backed-up media | web row layout, UI skin assets, recorded footage |
| `e2e/` | Playwright | Browser specs against isolated DB and ports | — |

The README links to approved distribution assets in `docs/videos/`: MP4s use Git LFS, while the PNG preview uses regular Git for direct README rendering. These published copies are refreshed explicitly after review; production media and intermediate outputs under `intro-video/` remain ignored and require separate backups.

Dependency rules:

- `packages/shared` is the single source of truth for wire contracts. Request bodies and editor data derive from zod schemas; response interfaces describe the public row mappings. Internal search requests/responses are schema-validated at the HTTP boundary.
- Node servers never execute `packages/render`. The API resolves its `headless` entry only as a Bun browser-build resource; its protocol lives in shared. API runtime code never imports `services/storage` (tests may, as a dev dependency); shared asset-row access lives in `server-kit`.
- Nothing imports `services/search`: the API reaches it over HTTP (`services/api/src/search.ts`), and it reads asset bytes over storage's HTTP API.
- Web `pages/` import from `components/`, never from each other.
- `scripts/check-boundaries.ts`, run by `typecheck`, enforces runtime workspace dependency directions, browser-compatible imports, public package entry points, and page independence. Integration tests may compose services.

## Key decisions

### Rendering uses one browser implementation

- App previews and exports remain client-side. The integration API hosts the same renderer in isolated headless Chrome, so a bot does not need an open app tab. Node never decodes or encodes frames. `packages/render` handles stills (canvas → PNG/JPEG), GIFs (`gifuct-js` → `gifenc`), and MP4/MOV (`mediabunny`/WebCodecs → H.264, audio passed through).
- Preview equals output: the editor stage, loop preview, and every export use the same `layoutText`/`drawText` (shared) and `composeFrame` (render). The stage's handles and transparency checkerboard are DOM/CSS over the canvas, so its Preview box (beside a template's title) just drops them to show the finished meme.
- Layout is stored in fractions of the media, so it is resolution-independent; text is rasterized at the size shown or exported.
- Text alignment uses the full configured box width, not the measured line width, so short/small captions stay against the chosen left or right edge in preview and export.
- Text layers may select `systemFont: "system" | "arial" | "arial-bold" | "comic-sans"` with a null `fontAssetId`. `system` uses the device's system sans stack; the Arial variants use Arial at the selected weight with Helvetica/sans-serif fallbacks. Comic Sans uses installed `Comic Sans MS` or `Comic Sans`, falling back to the device's cursive family when neither is available; no proprietary font files are distributed. Preview and export use the same font resolution, and saved layers retain the selection. Stored font assets take precedence. New top headers use regular Arial. Yellow editor presets select Arial Bold; greentext selects regular Arial. Choosing a stored font clears the system selection.
- Trade-off: app export speed depends on the client; API generation consumes server CPU/memory. API jobs launch sandboxed Chrome, allow only immutable template asset IDs through a synthetic origin, block external browser requests, and close their browser in `finally`. A process admits two concurrent jobs, rejects excess work with 503, and applies a 120-second deadline. Bun caches the browser bundle in memory. Stored fonts load from storage; system-font fallback can differ between a user's OS and the server.
- One exception, not rendering: the search sidecar decodes template images (a GIF's first frame) to embed them. It never encodes or serves media.

### Template search is an optional sidecar

- `services/search` runs only with `SEARCH_ENABLED=true`. It loads CLIP (`Xenova/clip-vit-base-patch32` via transformers.js / ONNX Runtime, downloaded into `SEARCH_DATA_DIR` on first start) and keeps every image/GIF template's unit-length embedding in a FAISS inner-product index (cosine similarity). Videos are found by name and tags only.
- Postgres stays the source of truth: every request first syncs the index with `templates`, embedding only images it hasn't seen and adding or removing only the templates that changed (no rebuild per change). Embeddings are keyed by the asset's sha256 and cached on disk, so restarts, snapshot loads, and re-uploads cost nothing. No migration or trigger is involved.
- The index (`services/search/src/vector-index.ts`) is exact brute force up to `EXACT_LIMIT` (50k) vectors, about 2 ms a query at that size, and an HNSW graph past it. Exact stays the default because HNSW misses some true top-20 text matches even on a few hundred templates (text queries sit off the image distribution the graph is built from); image-to-image (duplicate) lookups keep full recall. Neither FAISS index deletes by key, so removals are tombstones that searches skip; the index is rebuilt from live vectors once tombstones pass a quarter of them, and when it crosses `EXACT_LIMIT`. faiss-node can't set HNSW's `efSearch`, so recall is tuned by fetching at least 64 candidates.
- Text search: the query is embedded as the mean of several captions ("a photo of a dog", …), each image's similarity to a neutral caption is subtracted (busy, text-heavy images otherwise top every query), and matches are scored by z-score across the library. The subtraction is folded into the query (`query − baseline`), and the library's mean and spread come from running first and second moments of the vectors (O(d²) per query, exact), so only the top matches are scored. A query returns nothing unless its best match reaches `TEXT_MIN_TOP_Z`, then every match from `TEXT_MIN_Z`. Thresholds are starting points in `services/search/src/catalog.ts`.
- `GET /api/templates?q=` requires every whitespace-separated query word to match the template's name or inherited tags (case-insensitive substring matching across fields). Exact names rank first, then full-name phrases, then other all-word matches, with recency and ID breaking ties. Image search is a fallback only when no text matches exist, so semantic suggestions cannot broaden a successful refinement or crowd out exact names. An image match on a variation finds its top-level template; visibility and filters apply to both paths.
- Duplicates: `GET /api/templates/duplicates` lists templates with the same bytes (always), then image matches at cosine ≥ `DUPLICATE_MIN_SIMILARITY` (0.92: re-encodes and resizes score above, different pictures of one subject below). The Template Editor shows them before a new template is saved.
- `library duplicates` audits seeded images/GIFs with the same CLIP catalog and reports cosine ≥ 0.97 without mutating template identities or visibility. It distinguishes byte-identical media, same-family variants, and public cross-family candidates. CLIP decoding explicitly produces RGB pixels, including grayscale-alpha sources that the upstream loader cannot convert.
- Search is an extra: when the sidecar is off, slow, or failing, the API logs it and falls back to tags and names (text queries time out after 3 s).
- The transport is plain JSON over HTTP behind `X-Internal-Token`, like `/internal/*`; no web proxy forwards to it.

### Storage is pluggable and immutable

- `StorageProvider` (`put`/`get`/`delete`) with a registry; built-ins `local` and `s3`. Each asset row records its provider and key, so providers coexist.
- Asset content is immutable and served with Range support and immutable caching.
- Content type is sniffed from magic bytes, never trusted from the client.
- Upload caps (size, dimensions, frames per kind) default in `packages/shared/src/limits.ts`, take env overrides in `server-kit/src/config.ts`, are pre-checked by the client, and enforced by storage on every write, including rendered outputs. Probing is pure JS (no server ffmpeg).
- Scalar asset foreign keys and trigger-maintained `template_asset_references`/`meme_asset_references` protect every persisted image, font, and panel reference, including JSON content. Native FK locking arbitrates concurrent saves/deletes. Storage returns 409 for in-use deletion and removes provider bytes only after metadata deletion succeeds.

### Derived data lives in the database

Triggers keep derived state consistent across every write path (API, seeds, snapshot restore): template `kind`, default owners, vote tallies, usage logs (`template_uses`, `sticker_uses`), and hierarchy/reply-depth limits. Views handle tag inheritance. Consequence: snapshots are `pg_dump`s, not row replays.

API authoring commands own the transaction for a complete create/update/post, including tags and the author vote. Tag helpers use that transaction rather than committing independently. Database triggers still own derived state across all writers.

### Access rules are defined once

- Listing rules live in `services/api/src/rows.ts`, with the JS form `isListed` in shared. Meme visibility is `public | unlisted`; templates retain `isPublic`, where false means unlisted. All records, including drafts, open by direct link without ownership checks; media remains publicly addressable. Unlisted is a discovery preference, not confidentiality. Content mutation requires ownership or a server-resolved admin role; public discovery/social actions require a posted public meme, and related template variations remain listing-filtered. Public statistics retain their posted-only definition.
- Auth goes only through `AuthProvider` (`server-kit/src/auth.ts`), installed per service via `installAuth`; routes read `c.get("user")`. API and storage use the same configured provider. `AUTH_MODE=oidc` uses `openid-client` discovery and authorization code + S256 PKCE, state, nonce, and signed ID-token validation. Login requests only `openid`; provider access/ID/refresh tokens are never persisted or sent to the browser. `AUTH_MODE=dev` retains insecure username/header login exclusively with `MODE=dev`; production cannot select it or fall back to it.
- OIDC identities are keyed by verified issuer + subject in `auth_identities`. New identities get a unique generated username and no admin privileges; profile usernames/emails never claim existing accounts. Linking an existing account is an explicit trusted-operator action. `users.is_admin` defaults to false and stays database-owned; every authenticated request reads the current role. The browser fetches `/api/auth/config` before choosing its login UI, restores OIDC identity via `/api/auth/session`, and refreshes on focus. Browser-stored dev identities are discarded in OIDC mode.
- `auth_sessions` stores SHA-256 hashes of random 32-byte tokens, user IDs, and absolute expiration. HTTPS sessions use `__Host-memegen_session` (`Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/`, no Domain); loopback development uses a separate nonsecure cookie. Login rotates the current session; logout deletes it and clears the cookie, but does not log out of the identity provider. Expired sessions never authenticate and are pruned on login. Ten-minute `auth_login_transactions` store hashed state/browser binding, PKCE verifier, nonce, and a validated local return route; callbacks atomically consume them before exchanging a code.
- OIDC browser state-changing requests require an exact `Origin` match to `PUBLIC_ORIGIN` on both API and storage. Intended internal bearer routes and the three bearer-only integration routes retain separate authorization. Authentication responses are not cacheable; callback destinations come from configured origin rather than forwarded Host/proto headers. Production requires HTTPS for public origin, issuer, and discovered endpoints; HTTP is allowed only for development loopback. Auth startup fails closed on missing settings or discovery failures.
- Admin controls are separate from owner-only controls on post and template details. Admins can edit, publish, change visibility, and remove other users' content and delete comments. Template tag replacement is admin-only and preserves inherited tag provenance. The admin template review lists all dependent memes, including drafts, unlisted posts, and uses of variations, with individual and explicitly confirmed bulk removal. Template deletion returns 409 while dependents remain; it never implicitly deletes their posts. Template locks serialize dependency removal and template deletion against concurrent references. Removing posts/templates leaves stored media assets intact.
- Moderation stays on the entity's own controls; there is no standalone `/admin` page or global resource-deletion browser. Account deletion requires owned resources cleared first and protects self, the built-in account, and the last admin; account removals serialize before actor locking. Referenced assets return actionable 409s. Storage metadata deletion commits before provider-byte removal; a provider cleanup failure explicitly reports that metadata was already removed. The read-only admin audit API remains available independently of the statistics UI.
- Migration 020 adds append-only `admin_audit`. `deletionTransaction` reloads and locks the current actor/role and sets transaction-local audit context. Database triggers capture hard deletions, cascades, and comment soft deletions in the same transaction, including bulk removals. Records retain actor ID/name, action, resource kind/ID, label, a limited non-secret snapshot, and time; actor/target IDs deliberately have no foreign keys. UPDATE/DELETE/TRUNCATE are rejected and there are no API mutators. Database owners/superusers remain trusted because they can alter triggers/schema.
- Internal-only data (e.g. `negativeHScore`) is served under `/internal/*` behind `X-Internal-Token`, which no web proxy forwards.

### Integration API replaces existing template captions

- Signed-in users create named, independently deletable tokens from Profile → API Keys. The compact API tokens panel contains a name/create form, name/date/delete rows, and a one-time copy display; deletion requires confirmation. Migration 025 gives the migration-024 credentials UUID identities and names, preserving existing credentials as “Existing token”. Names are trimmed, 1–100 characters. Only the SHA-256 secret hash is stored, alongside identity, owner, name, and creation time, with account-deletion cascade. The random 32-byte secret stays in component memory only and is omitted from feedback capture. Logout/session expiry do not revoke tokens; deleting a token immediately revokes only that credential. Browser management requires exact Origin even in dev.
- `integrationAuth` wraps the configured `AuthProvider`: only `GET /api/search`, `GET /api/format`, and `POST /api/post` accept its bearer credentials. Browser cookies alone cannot use these routes, and a bearer cannot inherit browser privileges or authorize other API/storage routes. No integration upload, template mutation, or new-box endpoint exists.
- Search calls the app's existing `browseTemplates` with raw `q` (1–200 characters) and `k` (default 10, maximum 48), returning up to k ranked roots and their visible variations. Format/post require an exact case-insensitive template name, with search visibility (public or owned). Missing names return 404; ambiguous names return 409 and require the matching `templateId` from search.
- Format returns ordered `{index, id, name, text}` boxes: existing text layers, skipping image layers, or the template's default panel captions. Names reuse editor labels; unnamed legacy layers use their existing numbered labels. Blank templates return no boxes—generation never invents them.
- Post accepts `{template, templateId?, texts, title?}` only, caps the JSON body at 512 KiB, and replaces captions in format order. Extra strings are discarded, missing strings become `""`, and assigned captions retain the 2,000-character cap. Existing images, fonts, placement, styles, animation, and panel layout stay unchanged. A supplied title must be nonblank; otherwise it derives from assigned nonblank captions, or the template name, capped at 200 characters.
- After real rendering, the API sends bytes to storage's fail-closed internal upload endpoint. Storage attributes the output to the caller, sniffs content, and enforces ordinary caps. Browser/API meme creation share `meme-authoring.ts`, including the author upvote and database-derived usage. Integration posts are public and return 201 with `{meme, url, imageUrl}`; both URLs use configured `PUBLIC_ORIGIN` (dev defaults to localhost:WEB_PORT). `imageUrl` serves the rendered media, including GIF/video.
- This is a synchronous service API; the separate `bot/` process owns Slack interactions and delivery. There is no API job queue, automatic retry, or idempotency key; blindly retrying a timed-out publication can duplicate a post.

### Slack bot is an independent Socket Mode client

- `bot/` uses Slack Bolt and an outbound authenticated Socket Mode connection: no public request URL, signing-secret endpoint, event-history scopes, or incoming message subscriptions. `bot/manifest.yaml` registers `/meme`, interactivity, and only `commands`, `chat:write`, and `files:write` bot scopes. An app-level token separately needs `connections:write`.
- A single workspace installation is verified through `auth.test`. Interaction sessions bind the verified workspace, Slack user, and originating channel. Users enter their own Memegen token in a private modal, never in the slash-command text. The local SQLite vault encrypts tokens with AES-256-GCM and a separately configured random key; per-record associated data binds the workspace/user. SDK logs discard raw arguments because modal payloads can contain secrets.
- `/meme <search text>` acknowledges immediately, then opens ranked image cards without a separate search form. Search and format use the existing integration contracts: roots followed by their variations, deduplicated by ID, up to 100 results, five per page. Server-issued page/selection handles bind the current session and are consumed before acknowledgement. Native Tab moves through result buttons and Slack's modal controls; Enter on a result opens the named caption fields without publishing. Bare `/meme` shows usage; `connect`, `disconnect`, and `help` remain commands.
- Search previews download bounded PNG/JPEG/GIF bytes from validated same-origin asset URLs without bearer credentials, then privately upload to Slack with no channel sharing. Slack file references work even when Memegen runs on localhost. Visible pages load sequentially and reuse uploads by immutable image URL within the session; unsupported formats or failed downloads are labelled unavailable but remain selectable. Slack processes uploaded image metadata asynchronously, so only its specific image-not-ready validation error gets bounded view-update retries; uploads and publication are never retried. Owned preview files are deleted best-effort on selection, close, expiry, disconnect, or graceful shutdown, including uploads finishing during close. Abrupt termination or Slack deletion failures can leave private preview files behind.
- Caption inputs retain their existing order; publication is explicit. Slow rendering runs after Slack acknowledgement, then downloads the returned bounded media and uploads it with Slack's external-upload API. Memegen tokens are never sent to Slack's file-upload endpoint or to returned arbitrary URLs.
- The bot has no durable render queue. Interaction state expires and is lost on restart; credentials persist. Generation is not automatically retried, and an upload failure after publication reports the existing post rather than generating another. Public Memegen publication and Slack file sharing are separate side effects; private Slack channels do not make Memegen posts private.
- `MEMEGEN_URL` is an operator-configured HTTPS origin, defaulting to `PUBLIC_ORIGIN`; only development permits loopback HTTP. Run the bot separately from the web/API stack. Its private vault and `BOT_TOKEN_KEY` need their own secure backup; application database snapshots do not include them.


### Feedback is a deployment connector

- `packages/shared/src/feedback.ts` owns feedback/report schemas and caps: 4,000 message characters, two PNG/JPEG/WebP screenshots of at most 2 MiB each, 6 MiB total multipart request. `/api/feedback/config` exposes availability only. Submission requires an authenticated user and exact configured Origin, even in dev; the fallback dev origin is `http://localhost:WEB_PORT`.
- The API bounds streamed bytes before multipart parsing, validates screenshot types through shared byte sniffing, renames files, and resolves report targets through existing direct-link access rules. Feedback kinds are bug/suggestion/hug; reports reference a meme/template and sex/drugs/violence/gore/other reason with optional text. Paths omit queries/fragments; reporter identity comes only from `AuthProvider`.
- `FEEDBACK_PROVIDER` selects email (SMTP/MIME attachments), Slack (bot message plus external file uploads in its thread), or a generic HTTPS webhook (JSON/base64 images, optional bearer token). Pure configuration validation runs at deployment preflight and API startup; production cannot disable the connector. Destinations/credentials are server-side, never selected by submitters or returned in errors.
- Delivery is synchronous and acknowledged only after the connector succeeds; failures return 502 or unconfigured 503 and preserve the browser draft. There is no queue or automatic retry, and multi-step Slack failures may leave partial delivery. Screenshots are not persisted as public assets or stored in a feedback table; retention belongs to the configured destination.
- The always-present feedback launcher offers a small Bug/Suggestion/Hug menu. Signed-in users get an automatic pre-dialog viewport capture, with form fields, private-marked regions, API key settings, iframes, and feedback UI omitted; screenshots are previewable/removable before explicit submission. Capture failure permits manual upload/text-only feedback. Signed-out users see a sign-in requirement without capture. Flag post/template buttons open an in-place reason/details modal using the same connector, without screenshots or route changes. Closing preserves the draft for that target and signed-in user; successful delivery followed by Done clears it. The former `/report/:kind/:id` page route is removed.

### Admin analytics uses UTC daily sign-ins and retained content

- Migration 021 adds `daily_user_logins`, keyed by UTC date and user UUID, plus a singleton `analytics_metadata` row recording when login tracking was installed. Successful dev sign-ins and verified OIDC callbacks insert in their authentication transaction with conflict deduplication. Session restoration, page requests, and failed sign-ins never count; this is unique sign-ins, not daily active users.
- Login history retains only date/UUID, not names, tokens, IPs, or request details. The UUID deliberately has no user foreign key so account deletion does not rewrite historical unique counts. No public endpoint exposes these rows; the admin API returns aggregates only.
- `GET /api/admin/analytics?days=7|30|90` defaults to 30 inclusive UTC calendar days and returns ascending, zero-filled daily buckets plus site-wide totals in one database snapshot. It requires the current server-resolved admin role and sets `Cache-Control: no-store`; no `negativeHScore` or account secrets are returned.
- Posts use `posted_at`, include public and unlisted posts, and exclude drafts. Templates use creation time and include variations/unlisted templates but exclude every template owned by the reserved `memegen` account. New-user/user totals exclude that account too. Comments exclude soft-deleted rows; storage totals sum all retained asset bytes, including assets left after content deletion.
- Content metrics describe records still retained, not lifetime creation events; deletions reduce both totals and the corresponding historical content buckets. Sign-in history cannot be reconstructed before tracking began: plots leave gaps for untracked dates, accessible details show “Not tracked”, and the first tracking day and today may be partial.
- An admin sees Admin immediately after API Keys on their own full-width profile (`?tab=admin`), with Docs (dev-only), Analytics, and Status links above the statistics: 7/30/90-day controls, totals with human-readable storage units, and responsive daily line plots with accessible per-date details. Plots use a shared count scale across five series and preserve untracked sign-in gaps. Other profiles/nonadmins do not render it or request analytics; server authorization independently protects the endpoint. Admin is not a sidebar or account-menu entry, and the old `?tab=analytics` selection falls back to Profile.
- Each plot repeats the shared count scale as small right-side labels aligned with its top, middle, and zero grid lines. The chart has no shared-scale caption; the UTC date range and accessible date-axis label remain.
- Daily plots show the nearest date, series name, and exact count on hover, with a vertical date guide; untracked sign-ins say “Not tracked”, distinct from zero. Hover tooltips follow the pointer with a small offset and flip at viewport edges; keyboard tooltips remain anchored to the plot. Each plot is keyboard-focusable: Left/Right select adjacent dates and Home/End select the range endpoints. Tooltips reuse the UI top-layer tooltip, while expandable daily data remains available for touch and assistive technology.

### Deployment status and analytics

- Admin-only `/status` and `/analytics` pages are linked at the top of Profile → Admin, alongside dev-only Docs, on desktop and narrow screens. These links are absent from the sidebar and Gallery menu. Nonadmins receive an access-required view without requesting deployment data. The existing profile Admin analytics remains below the links.
- `GET /api/admin/status` returns only mode, authentication mode, an allowlisted storage provider label, and connection availability. Feedback and flag/report delivery reflect the same installed connector and show red “Not configured” badges when absent. Semantic search and deployment-provided AI agent/image-generator defaults are optional; AI defaults remain unconfigured because the current proxy uses each user's own keys. Secrets, URLs, destination addresses, and provider credentials are never returned. Configuration is not proof of connectivity or successful delivery; production connector validation remains mandatory.
- Deployment setting labels have short hover/focus tooltips bounded to a maximum 3:1 width-to-height ratio. In dev, tooltips end with “click for more” and each label links to its matching `/docs` section; there are no separate help icons or dropdowns. Production labels are not links and show “run dev mode for more info”.
- `GET /api/admin/analytics/summary` computes today, the last 7 days, the last 30 days, and all-time aggregates on each page load in one database snapshot, with a database-clock `asOf` cutoff and UTC date bounds; no scheduled job, cached response, or stored rollup is used. All finite windows include today; future records are excluded. Users count retained accounts created in the window, posts use publication time and exclude drafts, and templates use creation time with the same built-in exclusions and visibility conventions as admin analytics.
- Unique sign-ins deduplicate user IDs across each entire window, not by summing daily uniques. Tracking starts at migration 021; even all-time sign-in counts cannot reconstruct earlier history. Content/account deletions reduce their retained counts, while login history survives account deletion. Both deployment APIs require the current server-resolved admin role, return aggregates/configuration only, and set `Cache-Control: no-store`.
- `/docs` is a dev-only, publicly readable setup/configuration guide, including before sign-in. Admins can open it from Profile → Admin or the setting labels on Status. It contains static instructions, never live environment values; anchored settings sections scroll into view after lazy loading. The production build omits the page and its content/styles, and both Vite and the built web server return 404 for direct documentation requests outside dev mode.
- On `/docs`, both signed-in and signed-out readers get a documentation shell: “The Docs” replaces header search and aligns with the documentation text's left edge, an SVG left-arrow Home link replaces Create, and the sidebar contains section links instead of application navigation or trending tags. Narrow screens put the title below the brand/account row and keep Home beside a Contents dropdown. Section links preserve the route/query and mark the selected hash; Home restores the normal app or sign-in shell.

### AI is a stateless proxy

- The API forwards requests to the user's chosen provider with the user's own key (`X-AI-Key`) and stores nothing. Kept results re-enter as ordinary uploads, so caps, sniffing, and the template flow are unchanged.
- Providers are adapters in `services/api/src/ai/` behind `AiProvider` (text edits) and `AiImageProvider` (image edits), selected via a registry.
- Text edits use a versioned spec (`AI_EDIT_SPEC` in `packages/shared/src/ai.ts`): the model returns a list of actions (`UPDATE_IMAGE`, `ADD_TEXT`), which the server normalizes and the browser applies.
- Provider errors map to 422/429/502, never 401 (which the client treats as its own session ending).
- Provider keys and settings stay in the browser (`localStorage`).

### UI is skinnable

- All SPA UI is built from `@memegen/ui`; app styles read design tokens. `apps/web/src/styles.css` is the ordered entry point for feature-owned styles in `styles/`: shared app controls, intros, cards, statistics, Creator, shell layout, detail/profile, and editor.
- A skin is token overrides plus optional component replacements and layout hints. Only one arrangement renders at a time, so test IDs stay unique. Generic controls/tokens belong in UI; feature layout and presentation belong in web. See `packages/ui/README.md`.
- Dark mode is a per-skin variant (`Skin.dark`). Dark mode and card layout preferences are stored per user in web; UI owns applying the skin, not preference persistence.
- Built-in skins are `painted` (default, also production-locked), `basic`, and `google`. Painted alone uses the standout action gradient; other skins render those actions as ordinary primary buttons (Google's Create remains red). Google uses flat Material-inspired Google colors and neutral outline/filled vote icons. Card layout defaults to below-image details for Google and hover details otherwise; explicit per-user browser preferences take precedence.
- Profile tabs span the unused right rail. Post titles show a filled star only while favorited; the labeled Favorite toggle lives beside votes. Compact Share/Download actions align to the title. Painted's header-only SVG background is scaled by 20%, independent of font size and the sign-in logo.
- Active sidebar navigation retains its filled highlight without a left-edge stripe. Hot-template cards show posted count plus the shared flame icon; favorites use the same favorite color token on cards, detail toggles, and title stars.
- Unknown SPA routes keep the normal header/sidebar for signed-in users and show bundled not-found artwork above “Page not found”. Signed-out visitors see the existing sign-in screen at their requested URL; dev login retains the route and OIDC sends its path, query, and fragment as the validated `returnTo`, so authentication returns to the same destination.
- Media-editor text layers offer Quick Styles for common meme typography. The pencil exposes only typography (font, text size, fill, outline, alignment, case), top-section height when applicable, and animation on timed media. Text placement, box dimensions, and rotation use the canvas drag handles rather than numeric controls. Presets preserve text and placement. Text opacity is always 1, including old saved layers and animation keyframes; image-layer opacity is unchanged. Fonts remain selectable from stored assets, but user uploads reject font bytes; internal installation ingestion remains available.
- New top sections default to a black band, white left-aligned Arial text, 12% one-line height (minimum 5%, maximum 100% of media width), and text size 38.4% of a fixed 10%-width reference (about 22 px on 568-pixel-wide media). The text box is centered at `(0.5, 0.5)` with 92% width: left-aligned captions have proportional 4% side padding, and the line block remains vertically centered as wrapped lines grow the band. `topSection.fontHeight` persists the independent font reference: resizing the band preserves glyph size, outline thickness, and wrapping. Older sections retain their original height as the font reference when first resized. `topSection.dark` persists with the layer; absent flags on older saved sections retain a white band and their original typography, except for the explicit seeded-template migration below. Theme changes recolor text only while the plain Arial or unoutlined Noto Sans Bold preset is selected; other fonts, custom colors, and outlines remain unchanged. Preview and every export share the same layout and band-color selection.
- The top-section Text size control uses native-media pixels, starting at 8 px. Its upper bound is 150% of the independent font-height reference, triple the previous 50% limit (96 px for a new section on 640-pixel-wide media). Other media text-layer controls share the increased 150% size cap; panel captions retain their own limits. A section's band grows to fit oversized text as well as extra wrapped lines, without shrinking the selected font. The height control is labeled simply “Top section height.”
- Selected top-section text has four corner resize handles. Horizontal movement changes wrapping width; vertical movement changes the bounded minimum band height, preserving font size and the independent font-height reference. Extra wrapped lines still grow the band automatically. Caption gestures snapshot display scale, retain normalized vertical placement, and use the same persisted layers for preview and export; ordinary text-box resizing remains unchanged.
- The layer header's edit pencil sits immediately before its ordering arrows. Presets are hidden until editing opens, where **Quick Styles** is first, followed by a wrapping row of Font, Case, and Align controls; canvas manipulation instructions are omitted. Top-section **Theme** sits in a right-aligned column beside Quick Styles; its label is left-aligned with the equally sized icon buttons below, which align with the preset swatches. A dark-gray sun on white selects light, and a light-gray moon on dark selects dark. The active choice has a selection ring; both buttons expose their pressed state. Preset swatches wrap on narrow screens.
- The font selector is an alphabetized dropdown, with each option and the selected value rendered in its own font, including Arial Bold's weight. Labels stay on one line; the Font field sizes to its content, with neighboring controls wrapping on narrow screens. Stored fonts load through the same asset loader and family names as the canvas; system-font stacks are shared with the renderer. The scrollable menu uses UI dropdown/button components rather than native platform options that may ignore font styling. Font-load failures are shown. Older top sections without an explicit font select the single Arial option rather than adding a duplicate fallback choice.
- Quick Styles starts with plain Arial (regular weight, no outline, as typed), selected by default for new top sections. All top-section swatch backgrounds follow the section theme: black in dark theme, white in light theme. Arial and unoutlined Noto Sans Bold change their text color to match: white in dark theme and black in light theme. Other presets retain their text and outline colors: uppercase Impact, yellow caption, saturated yellow (`#ffff00`, Arial Bold, thin black outline), greentext (`#789922`, regular Arial, no outline, `>A` preview), and thin-outlined white sans serif. Clicking a preset applies it and highlights it with a selection ring. Selection matches font, fill, and outline only: caption, casing, size, and placement edits retain it; font/fill/outline customization that no longer matches clears it and stops automatic recoloring. Matching persisted typography restores selection on re-edit without a separate preset identifier. Presets preserve text, size, and placement. Kalam is excluded from new font selections, but retained assets render existing captions; a currently selected legacy Kalam option is disabled.
- Top-section Quick Styles includes, in order, plain Arial, unoutlined Noto Sans Bold, and greentext. Greentext is caption-only. Impact, both yellow styles, and outlined white Noto Sans are available only for text over the media; unoutlined Noto Sans Bold remains black over media. These shortcuts do not rewrite existing typography, and manual font/color/outline controls remain available.
- Empty tag inputs require two deliberate Backspace/Delete presses per removable tag: select with a visible focus outline, then remove. Key repeats cannot advance deletion; typing, blur, and other interactions clear selection.
- Media and panel editors retain separate workspace models. Quick Creator exposes manual caption fields from the same structured draft used for preview, download, AI updates, publication, and full-editor handoff. Editing or clearing a caption preserves its placement, styling, timing, and panel image/layout. Selecting another template resets the composition and AI directions. Panel packs remain editable rather than becoming flattened covers.
- Quick Creator downloads require neither a provider key nor a title and render locally without uploading or creating records. Publication requires a nonblank title, but no prior AI update. Publish remains clickable with an empty title: clicking it marks the Title label red and the input invalid without rendering, uploading, or creating records; entering a nonblank title clears the warning. Both actions reuse the full editor's export pipeline and configured limits; cancellation suppresses a pending download/publication. Generated images become new templates only on publication or full-editor handoff, retaining the existing new-template confirmation flow for the latter.
- Quick Creator starts in template selection: the random suggestion is only a preview, and caption controls, modes, title, download, and publish stay hidden until a search result is selected. Hovering or keyboard-focusing a result previews it on the left without changing the selected draft. Selection hides the result row and slides the search field right, revealing Quick, AI, and Full editor on the left of the same toolbar row; the selected template name remains in the search field on the right. Clicking or focusing that field expands it across the row and hides the mode toggle and editing controls again. Reduced-motion preferences disable the slide. Returning to the selected template preserves its captions and AI directions. Quick shows manual caption fields in a height-capped list: two complete editors and the beginning of a third remain visible, with later captions reachable by scrolling or keyboard focus. Short lists use only their content height; the title and actions stay outside the scroll region. AI replaces those fields with one prompt for caption and background-image changes, or provider setup when no Agent Provider is configured. Image edits use the configured Image Generator; panel packs retain caption-only AI editing without flattening their composition. Switching Quick/AI preserves the draft, title, and prompt. Full editor opens the complete current draft and typed title directly; the preview opens it only after selection.
- Quick Creator spans the gallery content width and caps its aspect-preserving preview at 28rem. Narrow layouts do not reserve empty space up to that cap. Focusing its template search transfers control to the user immediately, so a delayed random starting-template response cannot replace text during entry.
- Create's Upload cards are whole-card keyboard-accessible controls with a light-blue hover/focus glow. Each opens a modal accepting clipboard files (⌘V/Ctrl+V), drag-and-drop, or file selection through existing media prechecks and limits. Valid selections have local previews and individual remove controls; nothing is uploaded until explicit confirmation. Multi-panel selections accumulate across inputs up to the pack cap; single templates and stickers replace their previous selection. Invalid additions leave the current selection intact. Closing or removing previews releases their local object URLs without storing media.
  Templates accept one image/GIF/video; stickers accept one capped PNG; packs accept still images. Confirmation uploads only the remaining selection, then opens the editor (or adds the sticker). New packs retain their image order in `?newPanels=` asset IDs, so reloading retains the uploaded pack. The modal also offers the editor's image-sheet splitter.
- Escape, Delete, and Backspace dismiss the Upload modal and restore focus to its card without navigating back. As with the close button, the modal remains open while an upload is in progress.
- Upload modal headings pair decorative, non-draggable character cutouts with their existing accessible titles: Doge for templates, Meme Man for multi-panel, and Trollface for stickers. Headlines stay left-aligned; larger characters sit on the right, clear of the close button, and peek over the upload area's top edge. Meme Man is mirrored to face left toward the title, scaled down, and raised slightly so his neck remains visible. A non-interactive, clipped frame hides their lower halves without growing the header or showing through translucent skins. Desktop dialogs gain 100px of width; artwork shrinks on narrow screens. Images are bundled locally, with no dependency on seeded templates or third-party requests: Doge reuses the intro artwork; Meme Man is cropped from the downloaded `jacebrowning/memegen/templates/stonks/default.png`; Trollface comes from the catalog's [Troll Face source](https://imgflip.com/meme/Troll-Face).
- A multi-panel template's in-progress composition may contain zero panels, including after removing the last panel. Removing an unsaved pack image also removes every panel referencing it; a new template can therefore empty its entire pack and rebuild it. Saving or updating stays disabled until at least one panel remains, and persisted schemas still reject empty templates. Previously saved pack images remain protected because existing memes can reference them.
- Panel-template authoring accepts whole-image uploads or a local sheet splitter. A drawn rectangle is stored in integer source-image pixels, independent of display scale; numeric fields provide keyboard/precision input. Shared `propagatedCrops` repeats right/down by crop extent plus a nonnegative pixel gap, excludes partial trailing rectangles, and rejects pack-capacity overflow without truncation. The browser previews numbered regions, validates source and every encoded PNG against upload caps, then uploads only the confirmed crops through existing storage and pack APIs. The original sheet and crop recipe are not persisted; resulting assets are immutable reusable pack images. Replacement/cancel releases decoded resources, and cancellation before applying performs no upload.
- App back hotkeys yield to text inputs, dialogs, dropdowns, and modifiers. `useBackGuard` protects unpublished meme editing against those hotkeys; it does not intercept the browser Back button.
- Comment bodies remain plain text in storage. Display recognizes HTTP/HTTPS URLs and bare domains (defaulting to HTTPS), including in existing comments and replies, without consuming surrounding punctuation. Links open in a new tab with `noopener noreferrer nofollow ugc`; HTML remains escaped and non-web URL schemes remain text.
- The standalone library inspector is tooling, not SPA UI. It deliberately supports offline `file://` metadata browsing without React or the UI package.

### Migrations are the schema version

Migrations are append-only and never edited once applied. Snapshots record their applied migrations; loading restores the snapshot schema, then migrates forward.

Migration 017 backfills JSON asset references and fails closed if existing content points at missing assets. Repair such content explicitly before retrying; migration never silently drops layers or substitutes fonts.

Migration 022 consolidates installed font choices: saved text references to Noto Sans Hebrew Bold move to Noto Sans Bold before the redundant asset metadata is removed. Titillium Web SemiBold displays as Titillium Web without changing its bytes or asset ID; Titillium Web Black remains distinct.

Migration 023 updates top-section defaults only on `memegen`-owned templates with `jb/` or `online/` seed slugs, including seeded variations: 12% band height, 10% font reference, 38.4% font size within that reference, left alignment, and a centered 92%-width box. It preserves caption text, fonts, colors/themes, timing, layer order, other layers, and panels. User-owned templates, deleted-user templates without seed provenance, and saved memes are unchanged. Future catalog imports share the same defaults; ordinary reseeding still does not overwrite stored layouts.

## Data model

```mermaid
erDiagram
  users ||--o{ assets : owns
  users ||--o{ templates : owns
  templates ||--o{ templates : "variations (one level)"
  templates ||--o{ template_pack_assets : "multi-panel pack"
  templates ||--o{ memes : "made from"
  users ||--o{ memes : owns
  memes ||--o{ votes : ""
  memes ||--o{ favorites : ""
  memes ||--o{ comments : "replies one level"
  tags }o--o{ templates : template_tags
  tags }o--o{ memes : meme_tags
  stickers }o--|| assets : ""
```

- **Asset**: stored bytes (`image | gif | video | font`). All media, fonts, outputs, and stickers are assets.
- **Template**: base media plus default layers. `kind` is `single`, `gif` (GIF or video), or `multi` (a reusable image pack for user-customizable panel count, repetition, order, and layout). `multi` describes composition freedom, not the number of frames visible in a source image: fixed-format sequences such as Anakin/Padmé remain ordinary media templates. A pack's default panels are a starting arrangement, not a required count or one-use-per-image restriction. New media enters the system only as a template. Built-ins belong to the reserved `memegen` user.
- **Meme**: always made from a template; stores its own layers (or panels), source, and rendered output asset, so it can be re-edited. New memes and title edits need a non-blank title (`createMemeSchema`/`updateMemeSchema`); the editor and Quick Creator start it empty and require the user to enter it before saving or publishing, never deriving it from the template name. Memes saved before that may still be untitled and show as "Untitled". Saved = row exists; posted = `posted_at` set; listed = posted and public.
- **Layer**: discriminated union `text | image` sharing placement, opacity, a visibility window, and keyframes. Animation rules are pure functions in `packages/shared/src/animation.ts`.
- **Tag**: `topic | team`; memes inherit their template's tags, variations roll up to the parent.
- **Votes/stats**: one ±1 vote per user per meme; user stats and leaderboard share one SQL definition; badges are computed client-side from public stats. Each badge is one stat's tier (`BadgeDef.stat`, `.tier`, via `badgeFor`): a star in the tier's color (`--ui-color-tier-*`) follows that stat's figure everywhere (leaderboard, user search, profile), and profile stat tiles take the tier's color as their outline. The leaderboard's stat column headings are its sort buttons; `LEADERBOARD_SORTS` is in column order.

## Interfaces

All JSON unless noted. Errors: `{ error: string, details?: string[] }`. Shapes are the types in `packages/shared`.

### web (`:5173` in dev; built server defaults to `:8080`)

| route | purpose |
|---|---|
| `GET /docs` | Dev-only HTML/SPA setup and configuration guide; readable before sign-in. Settings anchors: `#mode`, `#authentication`, `#storage`, `#feedback`, `#flags`, `#search`, `#aiAgent`, `#aiImage`. Unavailable outside `MODE=dev` (HTTP 404, no client route/navigation or documentation bundle). |


### storage (`:4001`, web proxy `/storage`)

| route | purpose |
|---|---|
| `GET /health` | liveness |
| `GET /limits` | `UploadLimits` |
| `GET /providers` | default and available providers |
| `POST /assets` | multipart upload → `Asset`; 413/422 with cap violations |
| `GET /assets`, `GET /assets/:id` | list (by `kind`) / fetch `Asset` |
| `GET /assets/:id/content` | bytes, Range supported |
| `DELETE /assets/:id` | owner, admin, or internal token; 409 with reference details if in use; admin deletion audited |
| `POST /internal/rendered/:id` | raw rendered media → owned `Asset`; existing user ID, configured `X-Internal-Token` required, sniffing/caps enforced; no integration bearer access |

### api (`:4000`, web proxy `/api`)

| area | routes |
|---|---|
| health | `GET /health` |
| auth/session/me | `GET /api/auth/config`, `GET /api/auth/session`, `GET /api/auth/login`, `GET /api/auth/callback` (last two OIDC-only), `POST /api/session` (dev-only), `DELETE /api/session`, `GET /api/me`, `GET /api/me/activity`, `GET /api/me/favorites` |
| integration access | `GET/POST /api/me/api-access` (browser-only named-token list/create; secret returned only on creation), `DELETE /api/me/api-access/:id` (delete one owned token) |
| integration | `GET /api/search?q=&k=`, `GET /api/format?template=&templateId=`, `POST /api/post` (bearer-only template search, named placeholders, rendered public publication) |
| users | `GET /api/users`, `GET /api/users/:username`, `GET /api/users/:username/memes`, `GET /api/users/:username/templates`, `GET /api/leaderboard` |
| templates | `GET/POST /api/templates` (`q` matches all words across names/tags, exact names first; images as fallback), `GET /api/templates/count`, `GET /api/templates/hot`, `GET /api/templates/duplicates`, `GET/PATCH/DELETE /api/templates/:id`, `GET /api/templates/:id/usage`, `POST/PUT /api/templates/:id/tags` (`PUT` admin-only) |
| admin | `GET/DELETE /api/admin/templates/:id/memes` (review/remove dependencies), `GET /api/admin/audit` (read-only), `DELETE /api/admin/tags/:id`, `DELETE /api/admin/stickers/:id`, `DELETE /api/admin/users/:id` |
| admin analytics | `GET /api/admin/analytics?days=7\|30\|90` (admin-only daily metrics and current totals; default 30 days) |
| deployment | `GET /api/admin/status` (safe configuration/connector availability), `GET /api/admin/analytics/summary` (on-demand today/7-day/30-day/all-time aggregates); both admin-only |
| memes | `POST /api/memes`, `GET/PATCH/DELETE /api/memes/:id`, `POST /api/memes/:id/post`, `PUT /api/memes/:id/vote`, `PUT /api/memes/:id/favorite` |
| comments | `GET/POST /api/memes/:id/comments`, `DELETE /api/comments/:id` |
| gallery | `GET /api/gallery` (period, sort, tag, search) |
| tags | `GET/POST /api/tags`, `GET /api/tags/:slug` |
| stickers | `GET/POST /api/stickers` |
| AI | `POST /api/ai/edit` (spec actions), `POST /api/ai/images` (image bytes); multipart, `X-AI-Key`, nothing stored |
| feedback | `GET /api/feedback/config` (availability), `POST /api/feedback` (authenticated multipart payload/screenshots → synchronous connector delivery; also content reports) |
| internal | `GET /internal/users/:username/stats` (`X-Internal-Token`) |

API layout: `app.ts` wires auth and errors; each `routes/*.ts` exports `register(app, …)`. Browser and integration creation share `meme-authoring.ts`; other authoring transaction boundaries stay with their routes. Guards live in `access.ts`, row mapping/listing predicates in `rows.ts`, transactional tag writes in `tags.ts`, template browse/search/duplicate queries in `template-queries.ts`, and usage analytics in `template-usage.ts`.

### search (`:4002`, optional, API only)

| route | purpose |
|---|---|
| `GET /health` | liveness and indexed template count |
| `POST /search` | `{ q, limit, candidates }` → `SearchHits` (z-scores), `X-Internal-Token` |
| `POST /similar` | `{ assetId, limit, candidates }` → `SearchHits` (cosine), `X-Internal-Token` |

`candidates` contains API-authorized `{ templateId, groupId }` pairs. The API owns visibility, filters, and variation-to-root grouping; the sidecar expands its ranked neighbor window until the requested number of eligible groups is found or the index is exhausted. Limits apply after eligibility/grouping, so hidden records and repeated variations cannot consume all result slots. The adapter validates `SearchHits`; malformed responses use the existing optional-search fallback.

## Runtime and config

- Node ≥ 24.2 runs server `.ts` via type stripping; Hono for HTTP; `postgres` (porsager) for SQL. Bun installs and runs scripts; Vite builds the web app.
- API rendering requires Bun at runtime, Playwright with installed Google Chrome and working OS sandbox support, reachable storage, and matching nonempty `INTERNAL_TOKEN` values. `STORAGE_URL` selects remote storage when needed. No Chrome process starts until a generation request arrives.
- `run.sh <config> <command>` is the single entry point; configs are literal `KEY=value` files.
- `config/prod.env.example` is the deployment connector checklist: OIDC, PostgreSQL, local/S3 media, feedback/report delivery, public HTTPS, and internal token; semantic search and user-supplied AI are optional. `run.sh <config> deployment --options` shows connector choices and setup links; `deployment` validates local settings without network calls or printing secrets. `setup` validates before install/database changes; `start` validates before build/start. These checks do not certify connector credentials, connectivity, actual delivery, or backups.
- `scripts/run.ts` supervises migrate → storage → API → (search, when `SEARCH_ENABLED=true`) → web. The process list (`scripts/services.ts`) is shared with Playwright.
- Listener port parsing is environment-pure (`server-kit/ports`); process topology reads its supplied environment, not import-time global configuration. Test environment/port ownership lives in `e2e/environment.ts`.
- In prod, `scripts/serve-web.ts` serves the SPA and proxies `/api` and `/storage` (never `/internal`).
- `MODE` is baked into the web build; anything other than `dev` builds as prod. `MODE=prod` refuses destructive and dev-only commands and requires real secrets.
- `INTRO` (`basic` | `party` | `nyan`, default `basic`) is baked into the web build the same way and picks the sign-in page's intro; `vite.config.ts` fails the build on any other value. In dev, the sign-in page's dev tools preview the others (kept in `localStorage`, ignored in prod, like skins). Nyan cat is two images, the cat alone and one repeatable wave of rainbow: the rainbow is fixed in place and revealed behind the cat as it flies, so it can run any length and never slides.

## Data sets and snapshots

- One zip format (`scripts/snapshot.ts`) serves prod backups, the dev sample, and starter content: a manifest, a `pg_dump`, and asset bytes.
- Saves are read-only and consistent (one `repeatable read` transaction). Loads target a clean system, verify everything first, then restore and migrate.
- Datasets are committed as code, not dumps: mock (e2e), sample (dev), starter (shipped). Their memes are rendered at seed time by `@memegen/render` in headless Chromium.
- The sample seed requires `MODE=dev` before database access and upserts the local `bae` administrator before checking whether sample content already exists. Repeat runs preserve the account ID/name and re-grant its role; normal sign-in, starter seeding, and production do not bootstrap administrators.
- `library/` owns the built-in corpus, reviewed policy, ingestion, font vocabulary, and standalone inspector. `MANIFEST.json` holds canonical metadata/defaults; `REGISTRY_POLICY.json` holds terminal duplicate targets and rated aliases, not a second score table. Unknown checkout roots fail closed.
- One `library/seed.ts` coordinator owns argument/config resolution, registry loading, database lifetime, migration, and pre/final reconciliation. `import-checkout.ts` owns local fonts/root/variation acquisition; `import-manifest.ts` owns remote acquisition and byte deduplication. Source-specific conversion remains separate. Both sources can be independently disabled; disabling both skips reconciliation.
- Reconciliation runs even after partial import failure. It changes listing eligibility and seed-owned tags, never existing IDs, assets, default layers, variants, or saved memes. Over-ceiling/retired templates become unlisted, not inaccessible by direct link. Custom manifests cannot lower reviewed risks; aliases cannot bypass the configured risk ceiling. Imports remain resumable.
- Manifest media layouts compile to ordinary shared layers; `layout: "panels"` recipes compile normalized source-sheet crop regions and captions to the existing native panel contract. Ingestion crops still images in a lazy Playwright Chromium browser, exports individual PNG assets plus a native JPEG cover, then atomically inserts the template and ordered unique pack assets. Gallery and import share browser crop geometry; both use the real panel renderer. Flat and native panel identities remain distinct even when they share source bytes. `fonts.ts` owns browser-safe source/display/role descriptors; downloader, importers, preview, and server derive their font mappings from it. No server rendering or alternative editor contract is introduced.
- Panel recipes may declare `panels.additionalImages` as named standalone still-image URLs with provenance links. Browser validation enforces stillness and caps without re-encoding originals. These choices are excluded from default composition. Reseeding managed packs atomically appends missing assets while preserving cover/defaults, existing order/membership, and saved memes; advisory transaction locking serializes library imports. A normalized download-URL hash in the original asset filename makes completed uploads reusable after failure or on reseed. URL changes add immutable choices, not replacements; no API or database contract changes are required.
- Reviewed duplicate consolidation retains the higher-resolution canonical media and retires alternate discovery identities through terminal registry aliases. Blank is a single 2048×2048 pure-white JPEG with an empty text layer. Galaxy Brain discovery uses only its reusable four-image crop pack; former fixed sheets are unlisted without converting their rows or existing memes to panel content.
- The library server is loopback-only and serves a fixed allowlist of inspector data/code/fonts. The offline viewer validates enough to inspect metadata, not to certify an importable manifest; strict validation belongs to ingestion. Media/fonts remain outside the repository.
- Corpus editorial policy, source pinning, font/layout details, gallery operation, and maintenance commands live in [library/README.md](library/README.md), rather than being repeated here.

## Testing

- `node --test`: shared logic and service behavior via `app.request()` against a fresh `memegen_test`.
- Playwright application tests: real servers on separate ports against a fresh `memegen_e2e`, in branded Chrome (needed for H.264 in WebCodecs). AI calls hit a local stub (`startAiStub`). The search sidecar runs for real, with the model and embedding cache shared with dev.
- The standalone library project (`playwright.library.config.ts`) uses the real browser renderer and local fixtures, without app servers, database setup, or search. `scripts/e2e.ts` resolves test selection before infrastructure startup and runs both configs for the default command; an empty combined selection fails.
- Destructive test setup shares `assertDisposableDatabase`: exact dedicated database names, no main-database name collision, no target-override URL options, and no prod resets. E2E storage has an exact dedicated-directory guard. Snapshot tests validate both targets before resetting either.
- Search: API tests inject a `TemplateSearch` to pin ranking, visibility, and duplicate merging; sidecar tests run the real CLIP model against the test database.
