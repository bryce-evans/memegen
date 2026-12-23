import { AppShell, Dropdown, Icon, LinkButton, NavItem, NavList, PageHeader, Panel, Sidebar, SidebarSection, Stack, Text, useNarrowScreen } from "@memegen/ui";
import { Fragment, useEffect } from "react";
import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import datBoi from "../assets/intro/dat-boi.png";
import "../styles/docs.css";

interface DocsSection {
  id: string;
  label: string;
  subsections?: readonly (readonly [string, string])[];
}

const sections: readonly DocsSection[] = [
  { id: "overview", label: "Overview" },
  {
    id: "interfaces",
    label: "Interfaces",
    subsections: [
      ["interfaces-web", "Web"],
      ["interfaces-api", "API"],
      ["interfaces-slack", "Slack"],
    ],
  },
  { id: "architecture", label: "Architecture" },
  {
    id: "requirements",
    label: "Requirements",
    subsections: [
      ["requirements-server", "Server sizing"],
      ["requirements-storage", "Storage and database"],
      ["requirements-costs", "Costs and services"],
    ],
  },
  { id: "setup", label: "Local setup" },
  { id: "commands", label: "Everyday commands" },
  {
    id: "settings",
    label: "Settings",
    subsections: [
      ["mode", "Deployment mode"],
      ["authentication", "Authentication and OIDC"],
      ["storage", "Media storage"],
      ["search", "Semantic template search"],
      ["flags", "Flags and content reports"],
      ["aiAgent", "AI Agent Provider"],
      ["aiImage", "AI Image Generator"],
      ["integrations", "Integrations and services"],
    ],
  },
  { id: "production", label: "Production checklist" },
  { id: "feedback", label: "Verify feedback" },
];

function DocsSidebar({ section, anchor }: { section: DocsSection; anchor: string }) {
  const { pathname, search } = useLocation();
  const narrow = useNarrowScreen();
  const contents = (
    <SidebarSection as="nav" className="docs-contents" aria-label="Table of contents" data-testid="docs-contents">
      <NavList>
        {sections.map(({ id, label, subsections }) => (
          <Fragment key={id}>
            <NavItem
              as={Link}
              to={{ pathname, search, hash: `#${id}` }}
              active={section.id === id}
              aria-current={section.id === id ? "location" : undefined}
              aria-expanded={subsections ? section.id === id : undefined}
              aria-controls={subsections && section.id === id ? `docs-subsections-${id}` : undefined}
              trailing={subsections ? <Icon name="chevron" className={section.id === id ? undefined : "docs-collapsed-chevron"} /> : undefined}
              data-testid={`docs-link-${id}`}
            >
              {label}
            </NavItem>
            {subsections && section.id === id && (
              <NavList id={`docs-subsections-${id}`} className="docs-subsections" data-testid={`docs-subsections-${id}`}>
                {subsections.map(([subId, subLabel]) => (
                  <NavItem
                    key={subId}
                    as={Link}
                    to={{ pathname, search, hash: `#${subId}` }}
                    active={anchor === subId}
                    aria-current={anchor === subId ? "location" : undefined}
                    data-testid={`docs-link-${subId}`}
                  >
                    {subLabel}
                  </NavItem>
                ))}
              </NavList>
            )}
          </Fragment>
        ))}
      </NavList>
    </SidebarSection>
  );
  return (
    <Sidebar className="docs-sidebar" data-testid="docs-sidebar">
      <LinkButton as={Link} to="/" variant="special" icon={<Icon name="up" className="docs-home-icon" />} className="sidebar-action" data-testid="docs-home">
        Home
      </LinkButton>
      {narrow ? (
        <Dropdown label="Contents" buttonProps={{ className: "sidebar-action", "data-testid": "docs-contents-menu" }}>
          {contents}
        </Dropdown>
      ) : contents}
    </Sidebar>
  );
}

const shellCommands = new Set(["git", "cd", "brew", "export", "pg_isready", "docker", "./run.sh", "bunx"]);
const shellActions = new Set(["clone", "install", "services", "start", "run", "exec", "setup", "library", "download", "playwright", "chromium", "seed", "dev"]);

function Commands({ children, highlight = false }: { children: string; highlight?: boolean }) {
  const content = highlight ? children.split(/(\s+)/).map((token, index) => {
    const assignment = /^([A-Z][A-Z0-9_]*=)(.*)$/.exec(token);
    if (assignment) return (
      <Fragment key={index}>
        <strong className="docs-code-keyword">{assignment[1]}</strong>
        <strong className="docs-code-value">{assignment[2]}</strong>
      </Fragment>
    );
    const className = shellCommands.has(token) ? "docs-code-keyword"
      : shellActions.has(token) || /^--?[\w-]+$/.test(token) ? "docs-code-value" : undefined;
    return className ? <strong key={index} className={className}>{token}</strong> : token;
  }) : children;
  return <Text as="div" className="docs-commands"><code>{content}</code></Text>;
}

function Setting({ name, children }: { name: string; children: ReactNode }) {
  return <Text className="docs-setting"><strong>{name}</strong> — {children}</Text>;
}

/** Curated public instructions only: never read environment values or deployment status here. */
export default function Docs({ header, children }: { header: ReactNode; children?: ReactNode }) {
  const { pathname, search, hash, key } = useLocation();
  const anchor = hash.slice(1);
  const section = sections.find(({ id, subsections }) => id === anchor || subsections?.some(([id]) => id === anchor)) ?? sections[0]!;
  useEffect(() => {
    if (section.id === "overview" || anchor === section.id) window.scrollTo({ top: 0 });
    else document.getElementById(anchor || section.id)?.scrollIntoView({ block: "start" });
  }, [anchor, section.id, key]);
  return (
    <AppShell className="docs-shell" header={header} sidebar={<DocsSidebar section={section} anchor={anchor} />}>
      {children}
    <Stack className="docs-page" data-testid="docs-page">
      {section.id === "overview" && <Stack className="docs-overview" gap="sm" data-testid="docs-overview">
        <Text as="div" className="docs-overview-intro">
          <span className="docs-overview-art" aria-hidden="true">
            <img src={datBoi} alt="" draggable={false} width={198} height={373} data-testid="docs-overview-dat-boi" />
          </span>
          <PageHeader title="Welcome to memegen" />
          <Text>A self-hosted meme workshop and community gallery. Turn templates or uploads into images, GIFs, videos, and multi-panel memes. Edit and export in your browser; share, vote, comment, and save favorites.</Text>
          <Setting name="Optional extras">Semantic search, AI captions and images with your own keys, plus a meme API and Slack bot. Manual creation needs no AI key.</Setting>
          <Setting name="For deployment">A Linux server running Node.js 24.2+, PostgreSQL, durable media storage, HTTPS, and OIDC sign-in. Requirements covers server sizing and costs.</Setting>
          <Setting name="Time">Estimated 15–30 minutes for local setup with prerequisites installed; template, browser, and optional search-model downloads may add time.</Setting>
          <Setting name="Local fast path">Clone → start Postgres → configure → setup → download templates → install Chromium → seed → dev. Development sign-in has no passwords; keep it private.</Setting>
        </Text>
        <LinkButton as={Link} to={{ pathname, search, hash: "#setup" }} variant="primary" data-testid="docs-overview-setup">Start local setup</LinkButton>
      </Stack>}

      {section.id === "interfaces" && <Stack data-testid="docs-interfaces">
        <PageHeader title="Interfaces" />
        <Stack gap="sm">
          <Panel variant="inset" id="interfaces-web" className="docs-section" data-testid="docs-section-interfaces-web">
            <PageHeader level={2} title="Web" />
            <Text as="ul" className="docs-list">
              <Text as="li"><strong>Create and share:</strong> edit templates or uploads into images, GIFs, videos, and multi-panel memes. Browse the gallery, vote, comment, and save favorites.</Text>
              <Text as="li"><strong>Browser engine:</strong> previews and exports run on your device using the same renderer. Optional semantic search and AI editing help find templates and create captions or images.</Text>
              <Text as="li"><strong>Backend storage:</strong> PostgreSQL stores accounts, templates, posts, and community data. The storage service validates and keeps media in a durable local volume or S3-compatible bucket.</Text>
            </Text>
          </Panel>
          <Panel variant="inset" id="interfaces-api" className="docs-section" data-testid="docs-section-interfaces-api">
            <PageHeader level={2} title="API" />
            <Text as="ul" className="docs-list">
              <Text as="li"><strong>Automate creation:</strong> search templates, read their caption fields, and publish memes from scripts or integrations using a personal API token.</Text>
              <Text as="li"><strong>Backend engine:</strong> the API runs the shared browser renderer in sandboxed Chrome on the server. Generated media goes through the storage service; callers receive share and media URLs.</Text>
              <Text as="li"><strong>Public output:</strong> integration posts are public. Create tokens in <strong>Profile → API Keys → API tokens</strong> and keep them in your integration’s secret store.</Text>
            </Text>
            <Commands>{`GET  /api/search
GET  /api/format
POST /api/post`}</Commands>
          </Panel>
          <Panel variant="inset" id="interfaces-slack" className="docs-section" data-testid="docs-section-interfaces-slack">
            <PageHeader level={2} title="Slack" />
            <Text as="ul" className="docs-list">
              <Text as="li"><strong>Create from Slack:</strong> connect your account with <code>/meme connect</code>, search with <code>/meme Drake</code>, choose a template, and fill its captions.</Text>
              <Text as="li"><strong>Publish to your channel:</strong> the bot calls the Meme API’s backend engine and uploads the rendered image, GIF, or video. The Memegen post is public, including when used from a private Slack channel.</Text>
              <Text as="li"><strong>Run separately:</strong> the bot uses Slack Socket Mode with outbound HTTPS/WebSocket access and a running Memegen stack. Other integrations can use the same Meme API.</Text>
            </Text>
          </Panel>
        </Stack>
      </Stack>}

      {section.id === "architecture" && <Stack data-testid="docs-architecture">
        <PageHeader title="Architecture and service ports" />
        <Stack gap="sm">
          <Text>The React app renders previews and exports in your browser. Integration generation uses the same renderer in sandboxed Chrome on the API host; Node never decodes or encodes frames.</Text>
          <Text><code>apps/web</code> uses <code>@memegen/ui</code> and <code>packages/render</code>. Shared contracts, layout, and limits live in <code>packages/shared</code>; configuration, authentication, Postgres, and migrations in <code>packages/server-kit</code>.</Text>
          <Setting name="Web :5173">The development Vite server proxies /api to the API and /storage to storage. The built web server defaults to :8080 when WEB_PORT is unset.</Setting>
          <Setting name="API :4000">Users, templates, memes, votes, comments, tags, statistics, feedback, the stateless AI proxy, and bearer-authenticated template search/format/meme publication for integrations.</Setting>
          <Setting name="Storage :4001">Immutable media bytes, upload validation, and local/S3 providers. API and storage share PostgreSQL (normally :5432).</Setting>
          <Setting name="Search :4002 (optional)">CLIP/FAISS template search, reached only by the API over internal HTTP. It embeds template images; it never renders memes. Keep this port private.</Setting>
          <Text>Set listener ports with <code>WEB_PORT</code>, <code>API_PORT</code>, <code>STORAGE_PORT</code>, and <code>SEARCH_PORT</code>. Use <code>API_URL</code>, <code>STORAGE_URL</code>, and <code>SEARCH_URL</code> for separate hosts. The web proxy never exposes search or <code>/internal</code> routes.</Text>
        </Stack>
      </Stack>}

      {section.id === "requirements" && <Stack data-testid="docs-requirements">
        <PageHeader title="Deployment requirements and budget" />
        <Stack gap="sm">
          <Text tone="muted">Suggested starting sizes; adjust after measuring your workload.</Text>
          <Panel variant="inset" id="requirements-server" className="docs-section" data-testid="docs-section-requirements-server">
            <PageHeader level={2} title="Server sizing" />
            <Text as="ul" className="docs-list">
              <Text as="li">Linux host for long-running <code>Node.js 24.2+</code> processes; Bun for builds and API rendering.</Text>
              <Text as="li">Start with <strong>2 vCPUs, 4 GB RAM, and 40 GB SSD</strong> for low traffic, local PostgreSQL, browser-side creation, and search disabled.</Text>
              <Text as="li">Allow <strong>4 vCPUs and 8 GB RAM or more</strong> for optional search or API/Slack rendering. Search downloads ~600 MB plus caches. Rendering needs sandboxed Chrome; each API process admits two concurrent jobs.</Text>
            </Text>
          </Panel>
          <Panel variant="inset" id="requirements-storage" className="docs-section" data-testid="docs-section-requirements-storage">
            <PageHeader level={2} title="Storage and database" />
            <Text as="ul" className="docs-list">
              <Text as="li">Dedicated PostgreSQL 14+ database, local or managed; choose a supported release and keep access private.</Text>
              <Text as="li">Durable local media volume or S3-compatible bucket. Reserve space for the OS, app, browser, database, media growth, and snapshot work.</Text>
              <Text as="li">10,000 files averaging 5 MB use ~50 GB. Media remains after post deletion. Back up database and media off-host; test restores.</Text>
            </Text>
          </Panel>
          <Panel variant="inset" id="requirements-costs" className="docs-section" data-testid="docs-section-requirements-costs">
            <PageHeader level={2} title="Costs and required services" />
            <Text as="ul" className="docs-list">
              <Text as="li">At time of writing, roughly <strong>US$25/month</strong> for a 2-vCPU/4-GB VM or <strong>US$50/month</strong> for 4 vCPUs/8 GB. VM-only prices and included disk vary by provider and region.</Text>
              <Text as="li">Add managed database, storage/requests, backups, domain, identity/feedback, and egress charges. 100,000 downloads averaging 5 MB use ~500 GB of transfer.</Text>
              <Text as="li">Production requires HTTPS, OIDC, and a working email, Slack, or HTTPS feedback destination. Expose only the web entry point; allow outbound provider connections and downloads.</Text>
              <Text as="li">AI usage is billed to users’ provider keys. The optional Slack bot runs as a separate process.</Text>
            </Text>
          </Panel>
        </Stack>
      </Stack>}

      {section.id === "setup" && <Stack data-testid="docs-setup">
        <PageHeader title="Local setup: clone → configure → seed → start" />
        <Stack gap="sm">
          <Commands highlight>{`git clone https://github.com/bryce-evans/memegen.git
cd memegen`}</Commands>
          <Text>Start PostgreSQL before setup. On macOS, one option is:</Text>
          <Commands highlight>{`brew install postgresql@16
export PATH="$(brew --prefix postgresql@16)/bin:$PATH"
brew services start postgresql@16
pg_isready`}</Commands>
          <Text>Alternatively, use a trusted local Docker database (install PostgreSQL client tools on the host too). This passwordless configuration must not be publicly exposed:</Text>
          <Commands highlight>{`docker run -d --name memegen-pg \\
  -p 127.0.0.1:5432:5432 \\
  -e POSTGRES_HOST_AUTH_METHOD=trust \\
  -v memegen-pg-data:/var/lib/postgresql/data postgres:16
docker exec memegen-pg pg_isready -U postgres`}</Commands>
          <Text>Edit <code>config/dev.env</code> for your database role. Docker uses the values below; Homebrew typically uses your OS username instead of <code>postgres</code>.</Text>
          <Commands highlight>{`MODE=dev
AUTH_MODE=dev
DATABASE_URL=postgres://postgres@localhost:5432/memegen
TEST_DATABASE_URL=postgres://postgres@localhost:5432/memegen_test
E2E_DATABASE_URL=postgres://postgres@localhost:5432/memegen_e2e
SNAPSHOT_TEST_DATABASE_URL=postgres://postgres@localhost:5432/memegen_snapshot_test`}</Commands>
          <Text>Keep all four database names distinct. Tests recreate their dedicated databases: never use production credentials or application data in a test URL. Keep secrets out of committed files.</Text>
          <Commands highlight>{`./run.sh config/dev.env setup
./run.sh config/dev.env library download
bunx playwright install chromium
./run.sh config/dev.env seed
./run.sh config/dev.env dev`}</Commands>
          <Text><code>setup</code> installs dependencies, creates databases, and migrates. <code>library download</code> fetches pinned originals/fonts; <code>seed</code> imports templates and sample content. Linux may need <code>bunx playwright install --with-deps chromium</code>.</Text>
          <Text><code>SEED_MAX_RISK=3</code> includes ratings 1–3. Re-seeding preserves existing imports and IDs. Source availability does not grant redistribution rights.</Text>
          <Text>Open <code>http://localhost:5173</code> and sign in with any username. <code>AUTH_MODE=dev</code> allows passwordless impersonation: trusted local use only. With <code>SEED_SAMPLE=true</code>, <code>bae</code> is an admin.</Text>
          <Text>Press Ctrl+C to stop. Next time, start Postgres and run <code>dev</code> without reseeding. Uploads live in <code>.data/storage</code>; downloaded sources in <code>demo/</code>.</Text>
          <Text><code>SEARCH_ENABLED=false</code> skips the initial ~600 MB search download; name/tag search still works. No AI key is needed.</Text>
        </Stack>
      </Stack>}

      {section.id === "commands" && <Stack data-testid="docs-commands">
        <PageHeader title="Everyday commands and tests" />
        <Stack gap="sm">
          <Commands>{`./run.sh config/dev.env dev
./run.sh config/dev.env migrate
./run.sh config/dev.env typecheck
./run.sh config/dev.env test
./run.sh config/dev.env e2e
./run.sh config/dev.env e2e docs.spec.ts
./run.sh config/dev.env e2e --project=library
./run.sh config/dev.env config
./run.sh config/dev.env deployment --options
./run.sh config/dev.env deployment`}</Commands>
          <Text>Run <code>typecheck</code>, <code>test</code>, and <code>e2e</code> serially. Rerun <code>setup</code> after dependency changes. <code>config</code> masks secrets; <code>deployment</code> validates settings without contacting connectors.</Text>
          <Text>Before application e2e, run <code>bunx playwright install chrome</code> and generate the ignored <code>e2e/fixtures</code> media/fonts using <code>DEV_SETUP.md</code>. <code>E2E_CHANNEL=chromium</code> lacks video-test codecs.</Text>
          <Text>Unit and application browser suites use the real CLIP model and may download it even with app search disabled. Browser storage is isolated in <code>.data/e2e-storage</code>. The library-only suite needs no app stack or database.</Text>
          <Commands>{`./run.sh config/dev.env snapshot save .data/snapshots/sample.zip --label sample
./run.sh config/dev.env snapshot load .data/snapshots/sample.zip --replace`}</Commands>
          <Text><strong>Destructive commands:</strong> <code>snapshot load --replace</code> replaces local data; <code>reset</code> deletes the dev database contents and local media before reseeding. Production refuses tests, e2e, reset, and replacement restores. Snapshots may contain private user data; keep them out of Git.</Text>
          <Text>If setup fails, check Postgres readiness/permissions, client tools on <code>PATH</code>, Chromium, and port conflicts. Missing templates/fonts usually need <code>library download</code> before <code>seed</code>.</Text>
        </Stack>
      </Stack>}

      {section.id === "settings" && <Stack data-testid="docs-settings">
        <PageHeader title="Major settings and their boundaries" />
        <Stack gap="sm">
          <Panel variant="inset" id="mode" className="docs-section" data-testid="docs-section-mode">
            <PageHeader level={2} title="Deployment mode" />
              <Text><code>MODE=dev</code> enables local tools and this guide. <code>MODE=prod</code> omits the guide from the web build and returns 404 for <code>/docs</code>. Rebuild whenever <code>MODE</code> changes.</Text>
              <Text>Locally, set <code>MODE=dev</code> in <code>config/dev.env</code> and run <code>./run.sh config/dev.env dev</code>. For deployment, copy <code>config/prod.env.example</code> to a private file, keep <code>MODE=prod</code>, configure services, then run <code>deployment</code>, <code>setup</code>, and <code>start</code> with that file. <code>start</code> rebuilds the client.</Text>
              <Text>Production rejects dev authentication, sample seeding, reset, and tests. Configure OIDC, HTTPS, a dedicated database, strong <code>INTERNAL_TOKEN</code>, durable storage, and verified feedback using the Production checklist.</Text>
          </Panel>
          <Panel variant="inset" id="authentication" className="docs-section" data-testid="docs-section-authentication">
            <PageHeader level={2} title="Authentication and OIDC" />
              <Text>AUTH_MODE=dev allows passwordless username impersonation only in trusted local MODE=dev. Production requires AUTH_MODE=oidc, using a confidential web client, discovery, authorization code + PKCE, and server-side sessions. The browser reads the selected authentication mode from the API.</Text>
              <Text>Create a confidential client with your OIDC provider. Set PUBLIC_ORIGIN, OIDC_ISSUER_URL, OIDC_CLIENT_ID, and OIDC_CLIENT_SECRET in the private server config. Register exactly PUBLIC_ORIGIN/api/auth/callback as the redirect URI, enable openid, and configure allowed users/groups and MFA at the provider. Keep the client secret server-side.</Text>
              <Text>Use HTTPS for the public origin and identity endpoints; development loopback permits HTTP. Run <code>deployment</code>, restart, and verify login/logout. Discovery failure stops startup. <code>AUTH_SESSION_TTL_SECONDS</code> defaults to 604800 (7 days), range 1–2592000. Logout revokes the local session; provider SSO remains active.</Text>
          <Setting name="Database and roles">DATABASE_URL is application data; TEST_DATABASE_URL, E2E_DATABASE_URL, and SNAPSHOT_TEST_DATABASE_URL must target separate disposable databases. Migrations in db/migrations are append-only. OIDC accounts are keyed by verified issuer + subject, never auto-linked by username/email. New users are not admins; a trusted database operator grants the local role. Follow docs/OPERATIONS.md for deliberate existing-account linking.</Setting>
          </Panel>
          <Panel variant="inset" id="storage" className="docs-section" data-testid="docs-section-storage">
            <PageHeader level={2} title="Media storage" />
              <Text>Storage retains immutable uploaded and rendered media. STORAGE_PROVIDER=local writes to LOCAL_STORAGE_DIR (default .data/storage). For deployment, set an explicit directory on a durable, writable, backed-up volume; do not rely on an ephemeral container filesystem.</Text>
              <Text>Alternatively select STORAGE_PROVIDER=s3, provision a bucket, and set S3_BUCKET and S3_REGION. S3_ENDPOINT supports compatible services such as R2 or MinIO. Configure an AWS role/default credentials or both S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY; never only one explicit credential. Keep credentials server-side.</Text>
              <Text>Run <code>deployment</code>, restart, and verify an image upload/download. Back up PostgreSQL and media; test restore. Changing providers leaves existing assets with their original provider. Unlisted media remains accessible by direct link.</Text>
          <Setting name="Upload caps">MAX_UPLOAD_BYTES defaults to 20 MB. MAX_IMAGE_DIMENSION defaults to 4096 px, MAX_GIF_DIMENSION to 1024 px, and MAX_VIDEO_DIMENSION to 1920 px (longest edge). MAX_GIF_FRAMES defaults to 500 and MAX_VIDEO_FRAMES to 1800. Shared defaults are prechecked by the browser and enforced by storage on every write, including rendered output.</Setting>
          </Panel>
          <Panel variant="inset" id="search" className="docs-section" data-testid="docs-section-search">
            <PageHeader level={2} title="Semantic template search" />
              <Text>Optional semantic search finds template images by their content and identifies visually similar uploads. Set SEARCH_ENABLED=true and start the runner to launch the CLIP/FAISS sidecar on SEARCH_PORT (default 4002). Its first start downloads roughly 600 MB; persist SEARCH_DATA_DIR (default .data/search) for the model and embedding cache.</Text>
              <Text><code>SEARCH_MODEL</code> selects a compatible transformers.js CLIP export; <code>SEARCH_URL</code> selects a separate sidecar. Keep it private with the API's internal token. Verify a natural-language query or duplicate-image lookup after startup.</Text>
              <Text><code>SEARCH_ENABLED=false</code> disables the sidecar. Name/tag search and byte-identical duplicate checks remain. Unavailable semantic search falls back to names/tags; videos always use names/tags. AI provider keys are independent.</Text>
          </Panel>
          <Panel variant="inset" id="flags" className="docs-section" data-testid="docs-section-flags">
            <PageHeader level={2} title="Flags and content reports" />
              <Text>Signed-in users can flag a meme or template in place. Reports share the <code>FEEDBACK_PROVIDER</code> connector and destination; configure it through Verify feedback.</Text>
              <Text>Open a meme/template, choose its flag control, select sex, drugs, violence, gore, or other, add details, and submit. Reports attach no automatic screenshots; the server resolves the target and reporter.</Text>
              <Text>With operator approval, submit an identified setup report and verify its target, reason, and details at the destination before opening access. Delivery errors preserve the draft; retry is manual.</Text>
          </Panel>
          <Panel variant="inset" id="aiAgent" className="docs-section" data-testid="docs-section-aiAgent">
            <PageHeader level={2} title="AI Agent Provider (bring your own key)" />
              <Text>The optional Agent Provider turns directions into meme-edit actions. Shared deployment credentials are unsupported, so Status shows “Not configured.” Use a personal key.</Text>
              <Text>In your Profile → API Keys, select OpenAI, Gemini, or Anthropic, enter your key, and choose a model if needed. Verify with an AI edit. Manual creation works without AI.</Text>
              <Text>OPENAI_TEXT_MODEL, GEMINI_TEXT_MODEL, and ANTHROPIC_TEXT_MODEL set suggested model names. OPENAI_BASE_URL, GEMINI_BASE_URL, and ANTHROPIC_BASE_URL can target a gateway. User settings and keys stay in browser localStorage; the API forwards each request with X-AI-Key and does not persist the key or result. Use a trusted browser and account with access to the chosen provider/model.</Text>
          </Panel>
          <Panel variant="inset" id="aiImage" className="docs-section" data-testid="docs-section-aiImage">
            <PageHeader level={2} title="AI Image Generator (bring your own key)" />
              <Text>The optional Image Generator creates or edits images through OpenAI or Gemini. Shared deployment credentials are unsupported; Status shows “Not configured.”</Text>
              <Text>In your Profile → API Keys, choose an Image Generator, enter your key, and optionally select a supported model. Verify with an image request. Normal uploads and manual edits work without AI.</Text>
              <Text>OPENAI_IMAGE_MODEL and GEMINI_IMAGE_MODEL set default model names, and the corresponding BASE_URL settings support gateways. Personal keys/settings remain in browser localStorage; the stateless API proxy neither stores the keys nor saves generated images. Only results explicitly kept by the user become ordinary uploads, subject to storage byte, dimension, and frame caps.</Text>
          </Panel>
          <Panel variant="inset" id="integrations" className="docs-section" data-testid="docs-section-integrations">
            <PageHeader level={2} title="Integrations and services" />
          <Setting name="Meme integration API">Create a named token in Profile → API Keys → API tokens; store the once-shown secret in your integration backend. Keep it out of Slack messages and browser storage. Tokens remain active after logout; deleting one revokes that credential. <code>GET /api/search</code> takes <code>q</code>/<code>k</code>; <code>GET /api/format</code> takes a template name; <code>POST /api/post</code> takes <code>template</code>/<code>texts</code>. Only existing captions change: missing values become empty, extras are dropped, and posts are public. The separate Slack bot must acknowledge commands before rendering.</Setting>
          <Text>INTERNAL_TOKEN protects internal service routes; API rendering requires matching nonempty values on API and storage. INTRO selects the build-time sign-in animation. Feedback connector options and receipt verification are detailed in the Verify feedback tab.</Text>
          </Panel>
        </Stack>
      </Stack>}

      {section.id === "production" && <Stack data-testid="docs-production">
        <PageHeader title="Production setup checklist" />
        <Stack gap="sm">
          <Text>Deployment operators: copy <code>config/prod.env.example</code> to a private file and securely replace the example values below. Run these commands only for your intended deployment.</Text>
          <Commands>{`cp config/prod.env.example /secure/path/memegen.env
chmod 600 /secure/path/memegen.env
./run.sh /secure/path/memegen.env deployment --options`}</Commands>
          <Commands>{`MODE=prod
AUTH_MODE=oidc
PUBLIC_ORIGIN=https://memes.example.com
OIDC_ISSUER_URL=https://identity.example.com
OIDC_CLIENT_ID=REPLACE_WITH_CLIENT_ID
OIDC_CLIENT_SECRET=REPLACE_WITH_PRIVATE_SECRET
DATABASE_URL=postgres://APP_ROLE:REPLACE_WITH_PASSWORD@DB_HOST/memegen
INTERNAL_TOKEN=REPLACE_WITH_RANDOM_TOKEN
STORAGE_PROVIDER=local
LOCAL_STORAGE_DIR=/var/lib/memegen/storage
FEEDBACK_PROVIDER=webhook
FEEDBACK_WEBHOOK_URL=https://feedback.example.com/REPLACE_WITH_ENDPOINT
SEARCH_ENABLED=false`}</Commands>
          <Setting name="1. Database and media">Provision a dedicated PostgreSQL database and durable local storage or an S3 bucket. Plan backups of the database and every stored asset. Do not reuse development/test databases or enable sample data.</Setting>
          <Setting name="2. Identity and HTTPS">Provision the OIDC client, register https://memes.example.com/api/auth/callback for the example origin, and restrict users/groups and require MFA at the provider as appropriate. Terminate HTTPS at a reverse proxy to WEB_PORT, preserving Cookie, Set-Cookie, Origin, and Authorization. Keep API, storage, and search ports private.</Setting>
          <Setting name="3. Secrets and feedback">Generate INTERNAL_TOKEN with openssl rand -hex 32 (production requires at least 32 characters). Keep credentials outside Git/chat. Confirm the feedback destination with the operator and configure one of the connectors in the Verify feedback tab; do not silently disable feedback.</Setting>
          <Commands>{`./run.sh /secure/path/memegen.env deployment
./run.sh /secure/path/memegen.env setup
./run.sh /secure/path/memegen.env start`}</Commands>
          <Text><code>deployment</code> validates local settings; <code>setup</code> also enforces them. <code>start</code> builds, migrates, and runs services. Verify SSO login/logout, an upload, feedback/report receipt, and backup/restore before opening access. OIDC discovery failure stops services.</Text>
          <Text>Status shows configuration availability. Persist the model/cache directory for optional search; AI uses personal keys. Production builds omit <code>/docs</code> and its navigation.</Text>
        </Stack>
      </Stack>}

      {section.id === "feedback" && <Stack data-testid="docs-section-feedback">
        <PageHeader title="Configure and verify feedback delivery" />
        <Stack gap="sm">
          <Text>Set <code>FEEDBACK_PROVIDER</code> to <code>email</code>, <code>slack</code>, or <code>webhook</code> for feedback and reports. Production requires a destination; <code>disabled</code> is dev-only. Confirm the operator’s destination before entering credentials.</Text>
          <Text>Submission requires sign-in and an exact browser Origin match. Set <code>PUBLIC_ORIGIN</code> when local browsing uses a hostname other than <code>http://localhost:WEB_PORT</code>. With your config, run <code>deployment --options</code> for choices, then <code>deployment</code> to validate locally, and restart services.</Text>
          <Setting name="Email">Set SMTP_HOST, SMTP_PORT, SMTP_SECURE, FEEDBACK_EMAIL_FROM, and FEEDBACK_EMAIL_TO (one sender/recipient each). If authentication is required, set both SMTP_USER and SMTP_PASSWORD. Production uses implicit TLS (465, true) or required STARTTLS (587, false); screenshots are MIME attachments.</Setting>
          <Setting name="Slack">Set FEEDBACK_SLACK_BOT_TOKEN and FEEDBACK_SLACK_CHANNEL. Install a bot with chat:write and files:write, and invite it to the channel. Screenshots upload privately in the message thread; an incoming webhook alone cannot upload them.</Setting>
          <Setting name="HTTPS webhook">Set FEEDBACK_WEBHOOK_URL and optionally FEEDBACK_WEBHOOK_TOKEN for bearer authentication. The JSON payload contains kind, message, path, user, and screenshots with base64 content; reports also include target and reason. Delivery needs a 2xx response without an explicit failure in its JSON response.</Setting>
          <Text>With operator approval, send an identified setup message and report through the signed-in app. Verify both at the destination before opening access.</Text>
          <Text>Limits: 4,000 characters and two PNG/JPEG/WebP screenshots, up to 2 MiB each. Capture omits form fields, API key settings, and feedback controls. Review/remove screenshots for other visible personal information. Reports attach no screenshots automatically; feedback images go directly to the connector.</Text>
          <Text>Delivery is synchronous; errors preserve the draft. Retry is manual. Partial Slack failures may leave text delivered without screenshots: check receipt before retrying. The operator controls destination retention and access.</Text>
        </Stack>
      </Stack>}
    </Stack>
    </AppShell>
  );
}
