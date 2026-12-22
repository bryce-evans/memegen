import { AppShell, Dropdown, Icon, LinkButton, NavItem, NavList, PageHeader, Panel, Sidebar, SidebarSection, Stack, Text, useNarrowScreen } from "@memegen/ui";
import { useEffect } from "react";
import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import "../styles/docs.css";

const sections = [
  ["architecture", "Architecture"],
  ["requirements", "Requirements"],
  ["setup", "Local setup"],
  ["commands", "Everyday commands"],
  ["settings", "Settings"],
  ["production", "Production checklist"],
  ["feedback", "Verify feedback"],
] as const;

function DocsSidebar() {
  const { pathname, search, hash } = useLocation();
  const narrow = useNarrowScreen();
  const contents = (
    <SidebarSection as="nav" aria-label="Table of contents" data-testid="docs-contents">
      <NavList>
        {sections.map(([id, label]) => (
          <NavItem
            key={id}
            as={Link}
            to={{ pathname, search, hash: `#${id}` }}
            active={hash === `#${id}`}
            aria-current={hash === `#${id}` ? "location" : undefined}
            data-testid={`docs-link-${id}`}
          >
            {label}
          </NavItem>
        ))}
      </NavList>
    </SidebarSection>
  );
  return (
    <Sidebar data-testid="docs-sidebar">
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

function Commands({ children }: { children: string }) {
  return <Text as="div" className="docs-commands"><code>{children}</code></Text>;
}

function Setting({ name, children }: { name: string; children: ReactNode }) {
  return <Text><strong>{name}</strong> — {children}</Text>;
}

/** Curated public instructions only: never read environment values or deployment status here. */
export default function Docs({ header, children }: { header: ReactNode; children?: ReactNode }) {
  const { hash, key } = useLocation();
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: "start" });
  }, [hash, key]);
  return (
    <AppShell className="docs-shell" header={header} sidebar={<DocsSidebar />}>
      {children}
    <Stack className="docs-page" data-testid="docs-page">
      <PageHeader title="Project documentation" />
      <Text tone="muted">Development-only setup and configuration guide. All examples are placeholders, not this server’s configuration. No sign-in is required to read this page.</Text>

      <Panel id="architecture" heading="Architecture and service ports" data-testid="docs-architecture">
        <Stack gap="sm">
          <Text>The React SPA in apps/web uses @memegen/ui and packages/render. Media decoding, composition, preview, and export run in the browser, not on the servers. packages/shared owns contracts, layout, and limits; packages/server-kit owns server configuration, authentication, Postgres, and migrations.</Text>
          <Setting name="Web :5173">The development Vite server proxies /api to the API and /storage to storage. The built web server defaults to :8080 when WEB_PORT is unset.</Setting>
          <Setting name="API :4000">Users, templates, memes, votes, comments, tags, statistics, feedback, and the stateless AI proxy.</Setting>
          <Setting name="Storage :4001">Immutable media bytes, upload validation, and local/S3 providers. API and storage share PostgreSQL (normally :5432).</Setting>
          <Setting name="Search :4002 (optional)">CLIP/FAISS template search, reached only by the API over internal HTTP. It embeds template images; it never renders memes. Keep this port private.</Setting>
          <Text>WEB_PORT, API_PORT, STORAGE_PORT, and SEARCH_PORT change listener ports. API_URL, STORAGE_URL, and SEARCH_URL support services on separate hosts. The web proxy never forwards /internal routes or exposes the search service.</Text>
        </Stack>
      </Panel>

      <Panel id="requirements" heading="Requirements" data-testid="docs-requirements">
        <Stack gap="sm">
          <Text>Bun 1.3+, Node.js 24.2+, Git, and PostgreSQL 14+. Install psql, createdb, pg_dump, and pg_restore on PATH; the PostgreSQL client tools must be at least as new as the server. The local setup role needs permission to create databases.</Text>
          <Text>Use Bun for workspace dependencies, not npm or yarn. Internet access is needed for dependencies, templates, browser binaries, and the optional search model. Video export needs a Chromium-based browser, Safari 17+, or Firefox 130+ with WebCodecs.</Text>
          <Text>Browser tests also need Google Chrome, ffmpeg, ffprobe, and the generated fixtures described in DEV_SETUP.md. Playwright Chromium is used to seed panel templates and sample memes; branded Chrome is used by the application tests for H.264/AAC.</Text>
        </Stack>
      </Panel>

      <Panel id="setup" heading="Local setup: clone → configure → seed → start" data-testid="docs-setup">
        <Stack gap="sm">
          <Commands>{`git clone https://github.com/bryce-evans/memegen.git
cd memegen`}</Commands>
          <Text>Start PostgreSQL before setup. On macOS, one option is:</Text>
          <Commands>{`brew install postgresql@16
export PATH="$(brew --prefix postgresql@16)/bin:$PATH"
brew services start postgresql@16
pg_isready`}</Commands>
          <Text>Alternatively, use a trusted local Docker database (install PostgreSQL client tools on the host too). This passwordless configuration must not be publicly exposed:</Text>
          <Commands>{`docker run -d --name memegen-pg \\
  -p 127.0.0.1:5432:5432 \\
  -e POSTGRES_HOST_AUTH_METHOD=trust \\
  -v memegen-pg-data:/var/lib/postgresql/data postgres:16
docker exec memegen-pg pg_isready -U postgres`}</Commands>
          <Text>Edit config/dev.env for your local database role. The Docker example uses these values; a Homebrew installation typically uses your OS username instead of postgres:</Text>
          <Commands>{`MODE=dev
AUTH_MODE=dev
DATABASE_URL=postgres://postgres@localhost:5432/memegen
TEST_DATABASE_URL=postgres://postgres@localhost:5432/memegen_test
E2E_DATABASE_URL=postgres://postgres@localhost:5432/memegen_e2e
SNAPSHOT_TEST_DATABASE_URL=postgres://postgres@localhost:5432/memegen_snapshot_test`}</Commands>
          <Text>Keep all four database names distinct. Tests recreate their dedicated databases: never use production credentials or application data in a test URL. Keep secrets out of committed files.</Text>
          <Commands>{`./run.sh config/dev.env setup
./run.sh config/dev.env library download
bunx playwright install chromium
./run.sh config/dev.env seed
./run.sh config/dev.env dev`}</Commands>
          <Text>setup installs dependencies, creates missing databases, and migrates. library download retrieves pinned originals and fonts; seed imports selected templates and sample content. Linux may need bunx playwright install --with-deps chromium. The default SEED_MAX_RISK=3 includes ratings 1–3, not the entire catalog. Re-seeding preserves existing imports and IDs; source availability does not grant redistribution rights.</Text>
          <Text>Open http://localhost:5173 and sign in with any username. AUTH_MODE=dev has no passwords and allows impersonation: use it only on a trusted local machine. With SEED_SAMPLE=true, the sample account bae is an admin. Press Ctrl+C to stop the stack; next time, start Postgres and run dev again without reseeding.</Text>
          <Text>Local uploads default to .data/storage; downloaded sources live in demo/. Search downloads about 600 MB on first use; SEARCH_ENABLED=false skips it while name/tag search continues. No AI key is required to run the app.</Text>
        </Stack>
      </Panel>

      <Panel id="commands" heading="Everyday commands and tests" data-testid="docs-commands">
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
          <Text>Run typecheck, test, and e2e serially. setup should be run again after dependency changes. config masks secrets; deployment validates local settings without making connector calls. The library-only browser suite needs neither the application stack nor its database.</Text>
          <Text>Before application e2e, install Chrome with bunx playwright install chrome and generate the ignored e2e/fixtures media/fonts using DEV_SETUP.md. E2E_CHANNEL=chromium lacks codecs required by the video tests. Unit and application browser suites use the real CLIP model and can download it even when app search is disabled. Browser storage is isolated under .data/e2e-storage.</Text>
          <Commands>{`./run.sh config/dev.env snapshot save .data/snapshots/sample.zip --label sample
./run.sh config/dev.env snapshot load .data/snapshots/sample.zip --replace`}</Commands>
          <Text>Warning: snapshot load --replace replaces local data. reset deletes the development database contents and local media before reseeding. Production refuses test, e2e, reset, and replacement restores. Snapshots can contain private user data; keep them out of Git.</Text>
          <Text>If setup fails, check Postgres readiness and role permissions, host client tools on PATH, Chromium installation, and port conflicts. Missing templates/fonts usually need library download before seed.</Text>
        </Stack>
      </Panel>

      <Panel id="settings" heading="Major settings and their boundaries" data-testid="docs-settings">
        <Stack gap="sm">
          <Panel variant="inset" id="mode" heading="Deployment mode" data-testid="docs-section-mode">
            <Stack gap="sm">
              <Text>MODE=dev enables local tooling and this documentation route. MODE=prod removes documentation from the web build and rejects /docs at the HTTP boundary. Mode is baked into the client build, not selected by a URL or browser preference.</Text>
              <Text>For a local checkout, set MODE=dev in config/dev.env and run ./run.sh config/dev.env dev. For deployment, copy config/prod.env.example to a private operator-chosen file, retain MODE=prod, configure its required services, then run deployment, setup, and start with that file. start rebuilds the client. Rebuild whenever MODE changes.</Text>
              <Text>Production refuses development authentication, sample seeding, reset, and tests. Mode is not a substitute for authentication: production also needs OIDC, HTTPS, a dedicated database, a strong INTERNAL_TOKEN, durable storage, and a verified feedback destination. Follow the production checklist below.</Text>
            </Stack>
          </Panel>
          <Panel variant="inset" id="authentication" heading="Authentication and OIDC" data-testid="docs-section-authentication">
            <Stack gap="sm">
              <Text>AUTH_MODE=dev allows passwordless username impersonation only in trusted local MODE=dev. Production requires AUTH_MODE=oidc, using a confidential web client, discovery, authorization code + PKCE, and server-side sessions. The browser reads the selected authentication mode from the API.</Text>
              <Text>Create a confidential client with your OIDC provider. Set PUBLIC_ORIGIN, OIDC_ISSUER_URL, OIDC_CLIENT_ID, and OIDC_CLIENT_SECRET in the private server config. Register exactly PUBLIC_ORIGIN/api/auth/callback as the redirect URI, enable openid, and configure allowed users/groups and MFA at the provider. Keep the client secret server-side.</Text>
              <Text>Production requires HTTPS for the public origin and identity endpoints; HTTP is allowed only for development loopback. Run the deployment preflight and restart services, then verify login and logout in the browser. Discovery failure stops startup rather than enabling dev login. AUTH_SESSION_TTL_SECONDS defaults to 604800 (7 days), with a range of 1–2592000. Logout revokes the local app session, not the provider’s SSO session.</Text>
            </Stack>
          </Panel>
          <Setting name="Database and roles">DATABASE_URL is application data; TEST_DATABASE_URL, E2E_DATABASE_URL, and SNAPSHOT_TEST_DATABASE_URL must target separate disposable databases. Migrations in db/migrations are append-only. OIDC accounts are keyed by verified issuer + subject, never auto-linked by username/email. New users are not admins; a trusted database operator grants the local role. Follow docs/OPERATIONS.md for deliberate existing-account linking.</Setting>
          <Panel variant="inset" id="storage" heading="Media storage" data-testid="docs-section-storage">
            <Stack gap="sm">
              <Text>Storage retains immutable uploaded and rendered media. STORAGE_PROVIDER=local writes to LOCAL_STORAGE_DIR (default .data/storage). For deployment, set an explicit directory on a durable, writable, backed-up volume; do not rely on an ephemeral container filesystem.</Text>
              <Text>Alternatively select STORAGE_PROVIDER=s3, provision a bucket, and set S3_BUCKET and S3_REGION. S3_ENDPOINT supports compatible services such as R2 or MinIO. Configure an AWS role/default credentials or both S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY; never only one explicit credential. Keep credentials server-side.</Text>
              <Text>Run deployment to validate settings, then restart services and upload/download an image to verify actual storage access. Back up both PostgreSQL and media bytes and test restore. Existing asset rows retain their provider when the default changes; selecting another provider does not migrate existing bytes. Unlisted media is not confidential: direct links remain accessible.</Text>
            </Stack>
          </Panel>
          <Setting name="Upload caps">MAX_UPLOAD_BYTES defaults to 20 MB. MAX_IMAGE_DIMENSION defaults to 4096 px, MAX_GIF_DIMENSION to 1024 px, and MAX_VIDEO_DIMENSION to 1920 px (longest edge). MAX_GIF_FRAMES defaults to 500 and MAX_VIDEO_FRAMES to 1800. Shared defaults are prechecked by the browser and enforced by storage on every write, including rendered output.</Setting>
          <Panel variant="inset" id="search" heading="Semantic template search" data-testid="docs-section-search">
            <Stack gap="sm">
              <Text>Optional semantic search finds template images by their content and identifies visually similar uploads. Set SEARCH_ENABLED=true and start the runner to launch the CLIP/FAISS sidecar on SEARCH_PORT (default 4002). Its first start downloads roughly 600 MB; persist SEARCH_DATA_DIR (default .data/search) for the model and embedding cache.</Text>
              <Text>SEARCH_MODEL selects a compatible transformers.js CLIP export; SEARCH_URL points the API at a separate sidecar. Keep the sidecar private and its internal token consistent with the API. After startup, try a natural-language template query or duplicate-image lookup to verify the model and asset access, not just its configured status.</Text>
              <Text>Set SEARCH_ENABLED=false to omit the sidecar. Name/tag search and byte-identical duplicate checks remain; unavailable semantic search also falls back to names/tags. Videos are found only by names/tags, not image embeddings. Search is optional in production and unrelated to AI provider keys.</Text>
            </Stack>
          </Panel>
          <Panel variant="inset" id="flags" heading="Flags and content reports" data-testid="docs-section-flags">
            <Stack gap="sm">
              <Text>Flags let signed-in users report a meme or template in place, without opening another route. They use exactly the same FEEDBACK_PROVIDER connector as feedback; there is no separate report destination or flags credential. A missing feedback connector also means reports are not configured.</Text>
              <Text>Configure email, Slack, or HTTPS webhook using the feedback section below. In the application, open a meme or template, choose its flag control, select sex, drugs, violence, gore, or other, add any necessary details, and explicitly submit. Reports attach no automatic screenshots; the server resolves the target and reporter identity.</Text>
              <Text>With operator approval, submit an identified setup report and verify its target, reason, and details arrive at the chosen destination before opening access. Preflight and the Status page are not delivery tests. Delivery errors preserve the draft; there is no automatic retry queue.</Text>
            </Stack>
          </Panel>
          <Panel variant="inset" id="aiAgent" heading="AI Agent Provider (bring your own key)" data-testid="docs-section-aiAgent">
            <Stack gap="sm">
              <Text>The optional Agent Provider turns a user’s directions into structured meme-edit actions. Deployment-wide agent credentials/defaults are not implemented: Status correctly shows them as not configured even when a user has supplied a working personal key. Do not add a shared server API secret to try to change that badge.</Text>
              <Text>Sign in, open your own Profile → API Keys, choose an Agent Provider (OpenAI, Gemini, or Anthropic), and enter that provider’s personal API key. Choose a model if needed, then use an AI editing flow to verify the provider accepts your key and requested model. Ordinary manual creation requires no AI key.</Text>
              <Text>OPENAI_TEXT_MODEL, GEMINI_TEXT_MODEL, and ANTHROPIC_TEXT_MODEL set suggested model names. OPENAI_BASE_URL, GEMINI_BASE_URL, and ANTHROPIC_BASE_URL can target a gateway. User settings and keys stay in browser localStorage; the API forwards each request with X-AI-Key and does not persist the key or result. Use a trusted browser and account with access to the chosen provider/model.</Text>
            </Stack>
          </Panel>
          <Panel variant="inset" id="aiImage" heading="AI Image Generator (bring your own key)" data-testid="docs-section-aiImage">
            <Stack gap="sm">
              <Text>The optional Image Generator creates or edits image content through OpenAI or Gemini. There is currently no deployment-wide image-generator credential/default: the unconfigured deployment badge is expected and does not report whether an individual user’s key works.</Text>
              <Text>Sign in, open your own Profile → API Keys, choose an Image Generator, enter your personal provider key, and select a supported image model if needed. Try an image-generation/edit request to verify permissions and provider availability. Keys are not needed for normal uploads or manual editing.</Text>
              <Text>OPENAI_IMAGE_MODEL and GEMINI_IMAGE_MODEL set default model names, and the corresponding BASE_URL settings support gateways. Personal keys/settings remain in browser localStorage; the stateless API proxy neither stores the keys nor saves generated images. Only results explicitly kept by the user become ordinary uploads, subject to storage byte, dimension, and frame caps.</Text>
            </Stack>
          </Panel>
          <Text>INTERNAL_TOKEN protects internal service routes; INTRO selects the build-time sign-in animation. Feedback connector options and receipt verification are detailed below.</Text>
        </Stack>
      </Panel>

      <Panel id="production" heading="Production setup checklist" data-testid="docs-production">
        <Stack gap="sm">
          <Text>These are operator instructions, not commands to run against a live deployment during local verification. Start with the checked-in config/prod.env.example and a private operator-chosen file. Every value below is a placeholder; replace it securely before use.</Text>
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
          <Setting name="2. Identity and HTTPS">Provision the OIDC client, register https://memes.example.com/api/auth/callback for the example origin, and restrict users/groups and require MFA at the provider as appropriate. Terminate HTTPS at a reverse proxy to WEB_PORT, preserving Cookie, Set-Cookie, and Origin. Keep API, storage, and search ports private.</Setting>
          <Setting name="3. Secrets and feedback">Generate INTERNAL_TOKEN with openssl rand -hex 32 (production requires at least 32 characters). Keep credentials outside Git/chat. Confirm the feedback destination with the operator and configure one of the connectors below; do not silently disable feedback.</Setting>
          <Commands>{`./run.sh /secure/path/memegen.env deployment
./run.sh /secure/path/memegen.env setup
./run.sh /secure/path/memegen.env start`}</Commands>
          <Text>deployment is only a configuration preflight, not proof of credentials, connectivity, or delivery. setup also validates deployment settings; start builds the web app, migrates, and starts services. Verify SSO login/logout, an upload, feedback/report receipt, and backup/restore before opening access. OIDC discovery failure stops services rather than falling back to dev login.</Text>
          <Text>Admin Status reports safe configuration availability, not secrets or proof of delivery. Optional semantic search needs a persisted model/cache directory. Optional AI remains BYOK. This /docs page and its navigation are not part of a production build.</Text>
        </Stack>
      </Panel>

      <Panel id="feedback" heading="Configure and verify feedback delivery" data-testid="docs-section-feedback">
        <Stack gap="sm">
          <Text>Feedback offers bug, suggestion, and hug messages. Set FEEDBACK_PROVIDER=email, slack, or webhook to choose one connector shared with flags/reports. disabled is permitted only in development; production requires a real destination. Confirm the operator’s destination before entering any credentials, then select the matching settings below.</Text>
          <Text>Submission requires sign-in and an exact matching browser Origin. Set PUBLIC_ORIGIN explicitly when local browsing uses a hostname other than http://localhost:WEB_PORT. Run deployment --options to inspect connector choices and deployment to validate settings using the operator-chosen config, then restart services. Neither command contacts the destination.</Text>
          <Setting name="Email">Set SMTP_HOST, SMTP_PORT, SMTP_SECURE, FEEDBACK_EMAIL_FROM, and FEEDBACK_EMAIL_TO (one sender/recipient each). If authentication is required, set both SMTP_USER and SMTP_PASSWORD. Production uses implicit TLS (465, true) or required STARTTLS (587, false); screenshots are MIME attachments.</Setting>
          <Setting name="Slack">Set FEEDBACK_SLACK_BOT_TOKEN and FEEDBACK_SLACK_CHANNEL. Install a bot with chat:write and files:write, and invite it to the channel. Screenshots upload privately in the message thread; an incoming webhook alone cannot upload them.</Setting>
          <Setting name="HTTPS webhook">Set FEEDBACK_WEBHOOK_URL and optionally FEEDBACK_WEBHOOK_TOKEN for bearer authentication. The JSON payload contains kind, message, path, user, and screenshots with base64 content; reports also include target and reason. Delivery needs a 2xx response without an explicit failure in its JSON response.</Setting>
          <Text>With operator approval, send a clearly identified setup feedback message through the signed-in application and verify receipt at the chosen destination. Check an approved report too: flags and feedback use the same connector. A successful deployment check or green Status badge does not prove delivery.</Text>
          <Text>Feedback permits 4,000 text characters and up to two PNG/JPEG/WebP screenshots, at most 2 MiB each. Automatic capture omits form fields, API key settings, and feedback controls, but other visible personal information may remain: review/remove screenshots before submitting. Reports attach no screenshots automatically. Screenshots are delivered to the connector, not public media storage.</Text>
          <Text>Delivery is synchronous. Failure preserves the draft and is not success; there is no automatic retry queue. A partial Slack failure may already have posted text before screenshot upload fails. Verify actual receipt before retrying, and let the operator set destination retention and access controls.</Text>
        </Stack>
      </Panel>
      <Text size="sm" tone="muted">Repository references: DEV_SETUP.md for full platform setup and fixture commands; docs/OPERATIONS.md for deployment, identity linking, backups, and maintenance; ARCH.md for module boundaries and route contracts. This page contains no live environment values.</Text>
    </Stack>
    </AppShell>
  );
}
