import { AppShell, CardTitle, Dropdown, Icon, LinkButton, NavItem, NavList, PageHeader, Panel, Sidebar, SidebarSection, Stack, Text, useNarrowScreen } from "@memegen/ui";
import { Fragment, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import allTheThings from "../assets/all-the-things.webp";
import datBoi from "../assets/intro/dat-boi.png";
import productionChecklist from "../assets/production-checklist.webp";
import "../styles/docs.css";

interface DocsSection {
  id: string;
  label: string;
  subsections?: readonly (readonly [string, string])[];
}

const sections: readonly DocsSection[] = [
  { id: "overview", label: "Overview" },
  {
    id: "library",
    label: "Library",
    subsections: [
      ["library-catalog", "Catalog Overview"],
      ["library-ratings", "Risk Ratings"],
      ["library-filtering", "Browsing and Filtering"],
    ],
  },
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
      ["requirements-server", "Server Sizing"],
      ["requirements-storage", "Storage and Database"],
      ["requirements-costs", "Costs and Services"],
    ],
  },
  { id: "setup", label: "Local Setup" },
  { id: "commands", label: "Everyday Commands" },
  {
    id: "settings",
    label: "Settings",
    subsections: [
      ["mode", "Deployment Mode"],
      ["authentication", "Authentication and OIDC"],
      ["storage", "Media Storage"],
      ["search", "Semantic Template Search"],
      ["flags", "Flags and Content Reports"],
      ["aiAgent", "AI Agent Provider"],
      ["aiImage", "AI Image Generator"],
      ["integrations", "Integrations and Services"],
    ],
  },
  { id: "production", label: "Production Checklist" },
  { id: "feedback", label: "Verify Connectors" },
  {
    id: "legal",
    label: "Legal and Privacy",
    subsections: [
      ["legal-rights", "Media Rights"],
      ["legal-privacy", "Privacy Policy"],
      ["legal-retention", "Retention and Requests"],
    ],
  },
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
  return <Text className="docs-setting"><strong>{name}</strong>: {children}</Text>;
}

const exampleMedia = {
  "3 Spiderman Pointing": "https://i.imgflip.com/3igo27.png",
  "Actual Advice Mallard": "https://i.imgflip.com/t2sg.jpg",
  "Doge": "https://raw.githubusercontent.com/jacebrowning/memegen/a8b34146192d9a8fccc9f0d57b73aa947cbdd72d/templates/doge/default.jpg",
  "Drake Hotline Bling": "https://i.imgflip.com/30b1gx.jpg",
  "10 Guy": "https://raw.githubusercontent.com/jacebrowning/memegen/a8b34146192d9a8fccc9f0d57b73aa947cbdd72d/templates/tenguy/default.jpg",
  "Always Has Been": "https://raw.githubusercontent.com/jacebrowning/memegen/a8b34146192d9a8fccc9f0d57b73aa947cbdd72d/templates/astronaut/default.png",
  "1950s Middle Finger": "https://i.imgflip.com/2knl.jpg",
  "Dating Site Murderer": "https://raw.githubusercontent.com/jacebrowning/memegen/a8b34146192d9a8fccc9f0d57b73aa947cbdd72d/templates/dsm/default.jpg",
  "adonitology": "https://cdn.magicmeme.com/templates/adonitology.jpg",
};

function ExampleLink({ name }: { name: keyof typeof exampleMedia }) {
  return <CardTitle as="a" href={exampleMedia[name]} target="_blank" rel="noopener noreferrer" className="docs-inline-example" data-testid="docs-inline-example">{name}</CardTitle>;
}

function RiskExample({ rating, title, children }: { rating: number; title: keyof typeof exampleMedia; children: ReactNode }) {
  const src = exampleMedia[title];
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const pixelated = rating === 5;
  useEffect(() => {
    if (!pixelated) return;
    const image = new Image();
    image.referrerPolicy = "no-referrer";
    image.onload = () => {
      const canvas = canvasRef.current;
      const context = canvas?.getContext("2d");
      if (!canvas || !context) {
        setStatus("error");
        return;
      }
      // Never attach the original image: only a heavily downsampled canvas reaches the page.
      const scale = 24 / Math.max(image.naturalWidth, image.naturalHeight);
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      setStatus("ready");
    };
    image.onerror = () => setStatus("error");
    image.src = src;
    return () => {
      image.onload = null;
      image.onerror = null;
    };
  }, [pixelated, src]);
  return (
    <Stack className="docs-risk-example" data-testid={`docs-risk-example-${rating}`}>
      {children}
      <CardTitle as="a" href={src} target="_blank" rel="noopener noreferrer" className="docs-risk-preview docs-risk-link" data-testid={`docs-risk-link-${rating}`}>
        {pixelated ? (
          <canvas ref={canvasRef} className="docs-risk-pixelated" role="img" aria-label={`${title}: pixelated rating-5 preview`} hidden={status !== "ready"} data-testid="docs-risk-pixelated" data-ready={status === "ready"} />
        ) : (
          <img src={src} alt={title} loading="lazy" referrerPolicy="no-referrer" hidden={status === "error"} onLoad={() => setStatus("ready")} onError={() => setStatus("error")} data-testid={`docs-risk-image-${rating}`} />
        )}
        {status === "error" && <Text as="span" tone="muted">Preview unavailable</Text>}
        {pixelated && status === "loading" && <Text as="span" tone="muted">Loading pixelated preview…</Text>}
        <Text as="span">{title}</Text>
      </CardTitle>
    </Stack>
  );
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
              <Text as="li"><strong>Get started:</strong> run <code>/meme</code>. If no token is saved, a private modal guides you to sign in to Memegen, create a token in <strong>Profile → API Keys → API tokens</strong>, and paste it into that modal—not a channel message. Once connected, use <code>/meme cat</code> to choose a template and fill its captions.</Text>
              <Text as="li"><strong>Publish to your channel:</strong> the bot calls the Meme API’s backend engine and uploads the rendered image, GIF, or video. The Memegen post is public, including when used from a private Slack channel.</Text>
              <Text as="li"><strong>Run separately:</strong> the bot uses Slack Socket Mode with outbound HTTPS/WebSocket access and a running Memegen stack. Other integrations can use the same Meme API.</Text>
            </Text>
          </Panel>
        </Stack>
      </Stack>}

      {section.id === "library" && <Stack data-testid="docs-library">
        <PageHeader title="Library: 1000+ templates" />
        <Stack gap="sm">
          <Panel variant="inset" id="library-catalog" className="docs-section docs-library-catalog" data-testid="docs-section-library-catalog">
            <span className="docs-library-art" aria-hidden="true">
              <img src={allTheThings} alt="" draggable={false} width={338} height={287} data-testid="docs-library-all-the-things" />
            </span>
            <PageHeader level={2} title="Catalog Overview" />
            <Text>The compendium is the complete list of <strong>1,452 reusable meme templates</strong> in <code>library/MANIFEST.json</code>, from Doge and Success Kid to Drake Hotline Bling and Galaxy Brain. Browse the full list in the standalone library preview before importing templates.</Text>
            <Text>The catalog includes <strong>694 comment layouts, 514 impact layouts, 196 label layouts, 43 subtitle layouts, and 5 editable panel packs</strong>. Each entry provides:</Text>
            <Text as="ul" className="docs-list">
              <Text as="li"><strong>Name and identifier:</strong> the template’s display title and stable catalog slug.</Text>
              <Text as="li"><strong>Media and source:</strong> a link to the original image or GIF and a provenance link, with an optional remote image preview.</Text>
              <Text as="li"><strong>Search tags:</strong> subjects, characters, formats, and other keywords for finding the template.</Text>
              <Text as="li"><strong>Risk rating and reasons:</strong> an editorial score from 1 to 5 plus descriptive tags explaining its content or context.</Text>
              <Text as="li"><strong>Layout and default captions:</strong> editable placeholder text and its placement, with applicable font, styling, and animation-timing settings. Panel packs provide crop regions, panel order, and captions, plus extra image choices where available.</Text>
            </Text>
            <Text>The catalog total is not your installation’s template count: imports depend on enabled sources, risk cutoff, and media availability, while uploaded templates and variations can add more.</Text>
          </Panel>
          <Panel variant="inset" id="library-ratings" className="docs-section" data-testid="docs-section-library-ratings">
            <PageHeader level={2} title="Risk Ratings" />
            <Text>Each entry has an editorial score from 1 to 5 and separate rating-reason tags. Most templates are office-appropriate in the 1-3 range.</Text>
            <RiskExample rating={1} title="Actual Advice Mallard">
              <Text><strong>1. Family Friendly:</strong> 458 templates. Child-appropriate content. Examples: <ExampleLink name="3 Spiderman Pointing" /> and <ExampleLink name="Actual Advice Mallard" />. Typical reasons include <code>child-friendly</code>, <code>cartoon</code>, and <code>animal</code>.</Text>
            </RiskExample>
            <RiskExample rating={2} title="Drake Hotline Bling">
              <Text><strong>2. General Audience:</strong> 718 templates. Mild language, humor, or innuendo. Examples: <ExampleLink name="Doge" /> and <ExampleLink name="Drake Hotline Bling" />, rated for <code>general-audience</code> and <code>reaction</code> respectively.</Text>
            </RiskExample>
            <RiskExample rating={3} title="10 Guy">
              <Text><strong>3. Mature Themes:</strong> 205 templates. Politics, smoking, drugs, or other mature context. Examples: <ExampleLink name="10 Guy" /> (<code>drugs</code>) and <ExampleLink name="Always Has Been" /> (<code>violence</code>, <code>weapon</code>).</Text>
            </RiskExample>
            <RiskExample rating={4} title="Dating Site Murderer">
              <Text><strong>4. Strong Themes:</strong> 60 templates. Offensive content, bad language, strong suggestiveness, or realistic violence. Examples: <ExampleLink name="1950s Middle Finger" /> (<code>language</code>) and <ExampleLink name="Dating Site Murderer" /> (<code>review-needed</code>).</Text>
            </RiskExample>
            <RiskExample rating={5} title="adonitology">
              <Text><strong>5. Not Appropriate.</strong> 11 templates. The guideline covers explicit sex, nudity, or gore; some entries are conservatively held here pending review. These entries are primarily retained as an editorial blocklist of content inappropriate for memegen. They are not recommended for use. A 5 rating is material that is simply not appropriate for most audiences. Example: <ExampleLink name="adonitology" /> is rated for <code>nudity</code>. Preview pixelated for this audience, view original at your own risk.</Text>
            </RiskExample>
            <Text><strong>Work view includes ratings 1–3: 1,381 catalog entries.</strong> It means potentially appropriate, not guaranteed safe for every workplace. Individual editorial scores override broad category guidelines; reason tags do not automatically set a score. <code>review-needed</code> means unresolved context, not confirmed explicit imagery. Ratings are not exhaustive visual certification and do not rate users’ newly written captions.</Text>
          </Panel>
          <Panel variant="inset" id="library-filtering" className="docs-section" data-testid="docs-section-library-filtering">
            <PageHeader level={2} title="Browsing and Filtering" />
            <Text>From the repository root, start the development-only, loopback preview:</Text>
            <Commands>{`./run.sh config/dev.env library serve`}</Commands>
            <Text>Open <code>http://127.0.0.1:8088/</code>. Browsing does not seed the database or save image files. Alternatively, open <code>library/index.html</code> and choose the neighboring <code>MANIFEST.json</code> for offline metadata browsing.</Text>
            <Text as="ul" className="docs-list">
              <Text as="li"><strong>Risk:</strong> defaults to <strong>Work view (1–3)</strong>. Choose an exact score or <strong>All ratings</strong> to inspect excluded entries.</Text>
              <Text as="li"><strong>Rating tag:</strong> select an exact reason such as <code>politics</code>, <code>language</code>, or <code>review-needed</code>.</Text>
              <Text as="li"><strong>Template tag:</strong> type or choose an exact subject or collection tag. Matching ignores case and surrounding whitespace. Use <code>oldschool</code> with <strong>All ratings</strong> to explore the classic collection regardless of its risk scores.</Text>
              <Text as="li"><strong>Layout:</strong> choose <code>impact</code>, <code>comment</code>, <code>subtitle</code>, <code>labels</code>, or <code>panels</code>. For example, <code>panels</code> with search text <code>Galaxy Brain</code> finds its editable pack.</Text>
              <Text as="li"><strong>Search:</strong> case-insensitive text matching across titles, slugs, template tags, rating reasons, and default captions. All filters combine; clear restrictive filters when no results appear.</Text>
            </Text>
            <Text>Uncheck <strong>Load remote image previews</strong> for metadata-only browsing. <strong>Show placeholder text</strong> on a card renders its default captions; this needs the local server and, for media captions, fonts from <code>library download</code>.</Text>
            <Text><strong>Choose What Gets Seeded</strong></Text>
            <Text>Gallery filters only change the preview. To change imports, set <code>SEED_MAX_RISK</code> in your configuration to an integer from 1 to 5, then rerun <code>seed</code>. The default <code>SEED_MAX_RISK=3</code> admits scores 1–3; <code>1</code> admits only score 1, and <code>5</code> admits every score.</Text>
            <Commands>{`./run.sh config/dev.env seed`}</Commands>
            <Text>Reseeding preserves existing IDs, media, and saved memes. Lowering the ceiling unlists over-ceiling managed templates; it does not delete them, block direct links, or moderate existing posts. The main app searches imported templates by name and tags; the standalone preview’s risk controls are not app-wide content filters.</Text>
          </Panel>
        </Stack>
      </Stack>}

      {section.id === "architecture" && <Stack data-testid="docs-architecture">
        <PageHeader title="Architecture and Service Ports" />
        <Stack gap="sm">
          <Text>The React app renders previews and exports in your browser. Integration generation uses the same renderer in sandboxed Chrome on the API host; Node never decodes or encodes frames.</Text>
          <Text><code>apps/web</code> uses <code>@memegen/ui</code> and <code>packages/render</code>. Shared contracts, layout, and limits live in <code>packages/shared</code>; configuration, authentication, Postgres, and migrations in <code>packages/server-kit</code>.</Text>
          <Setting name="Web :5173">The development Vite server proxies /api to the API and /storage to storage. The built web server defaults to :8080 when <code>WEB_PORT</code> is unset.</Setting>
          <Setting name="API :4000">Users, templates, memes, votes, comments, tags, statistics, feedback, the stateless AI proxy, and bearer-authenticated template search/format/meme publication for integrations.</Setting>
          <Setting name="Storage :4001">Immutable media bytes, upload validation, and local/S3 providers. API and storage share PostgreSQL (normally :5432).</Setting>
          <Setting name="Search :4002 (optional)">CLIP/FAISS template search, reached only by the API over internal HTTP. It embeds template images; it never renders memes. Keep this port private.</Setting>
          <Text>Set listener ports with <code>WEB_PORT</code>, <code>API_PORT</code>, <code>STORAGE_PORT</code>, and <code>SEARCH_PORT</code>. Use <code>API_URL</code>, <code>STORAGE_URL</code>, and <code>SEARCH_URL</code> for separate hosts. The web proxy never exposes search or <code>/internal</code> routes.</Text>
        </Stack>
      </Stack>}

      {section.id === "requirements" && <Stack data-testid="docs-requirements">
        <PageHeader title="Deployment Requirements and Budget" />
        <Stack gap="sm">
          <Text tone="muted">Suggested starting sizes; adjust after measuring your workload.</Text>
          <Panel variant="inset" id="requirements-server" className="docs-section" data-testid="docs-section-requirements-server">
            <PageHeader level={2} title="Server Sizing" />
            <Text as="ul" className="docs-list">
              <Text as="li">Linux host for long-running <code>Node.js 24.2+</code> processes; Bun for builds and API rendering.</Text>
              <Text as="li">Start with <strong>2 vCPUs, 4 GB RAM, and 40 GB SSD</strong> for low traffic, local PostgreSQL, browser-side creation, and search disabled.</Text>
              <Text as="li">Allow <strong>4 vCPUs and 8 GB RAM or more</strong> for optional search or API/Slack rendering. Search downloads ~600 MB plus caches. Rendering needs sandboxed Chrome; each API process admits two concurrent jobs.</Text>
            </Text>
          </Panel>
          <Panel variant="inset" id="requirements-storage" className="docs-section" data-testid="docs-section-requirements-storage">
            <PageHeader level={2} title="Storage and Database" />
            <Text as="ul" className="docs-list">
              <Text as="li">Dedicated PostgreSQL 14+ database, local or managed; choose a supported release and keep access private.</Text>
              <Text as="li">Durable local media volume or S3-compatible bucket. Reserve space for the OS, app, browser, database, media growth, and snapshot work.</Text>
              <Text as="li">10,000 files averaging 5 MB use ~50 GB. Media remains after post deletion. Back up database and media off-host; test restores.</Text>
            </Text>
          </Panel>
          <Panel variant="inset" id="requirements-costs" className="docs-section" data-testid="docs-section-requirements-costs">
            <PageHeader level={2} title="Costs and Required Services" />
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
        <PageHeader title="Local Setup: Clone → Configure → Seed → Start" />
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
          <Commands highlight>{`./run.sh config/dev.env setup`}</Commands>
          <Text><code>setup</code> installs dependencies, creates databases, and applies migrations.</Text>
          <PageHeader level={2} title="Set Up the Library" />
          <Text>Keep these library settings in <code>config/dev.env</code>. The checkout provides pinned originals and fonts; the manifest supplies the full catalog. Choose a <code>SEED_MAX_RISK</code> ceiling from 1 to 5 before importing: the default below includes ratings 1–3.</Text>
          <Commands highlight>{`SEED_TEMPLATES_FROM=demo/jacebrowning-memegen
SEED_TEMPLATE_MANIFEST=library/MANIFEST.json
SEED_MAX_RISK=3`}</Commands>
          <Commands highlight>{`./run.sh config/dev.env library download
bunx playwright install chromium`}</Commands>
          <Text><code>library download</code> fetches the pinned checkout and fonts. Chromium is needed to import editable panel packs and render sample content. On Linux, use <code>bunx playwright install --with-deps chromium</code> if browser system libraries are missing.</Text>
          <Text>Optionally inspect the catalog before seeding:</Text>
          <Commands highlight>{`./run.sh config/dev.env library serve`}</Commands>
          <Text>Open <code>http://127.0.0.1:8088/</code> to preview templates and filter ratings, tags, or layouts. Preview filters do not change your import cutoff. Press Ctrl+C to stop the preview, then import:</Text>
          <Commands highlight>{`./run.sh config/dev.env seed`}</Commands>
          <Text><code>seed</code> imports allowed templates, downloads remaining manifest media, and creates any configured sample content. Re-running it preserves existing imports and IDs. Lowering the risk ceiling unlists affected managed templates rather than deleting saved memes.</Text>
          <LinkButton as={Link} to={{ pathname, search, hash: "#library" }} variant="quiet" data-testid="docs-setup-library-guide">Library Catalog, Ratings, and Filters</LinkButton>
          <PageHeader level={2} title="Start the App" />
          <Commands highlight>{`./run.sh config/dev.env dev`}</Commands>
          <Text>Open <code>http://localhost:5173</code> and sign in with any username. <code>AUTH_MODE=dev</code> allows passwordless impersonation: trusted local use only. With <code>SEED_SAMPLE=true</code>, <code>bae</code> is an admin.</Text>
          <Text>Press Ctrl+C to stop. Next time, start Postgres and run <code>dev</code> without reseeding. Uploads live in <code>.data/storage</code>; downloaded sources in <code>demo/</code>.</Text>
          <Text><code>SEARCH_ENABLED=false</code> skips the initial ~600 MB search download; name/tag search still works. No AI key is needed.</Text>
        </Stack>
      </Stack>}

      {section.id === "commands" && <Stack data-testid="docs-commands">
        <PageHeader title="Everyday Commands and Tests" />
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
        <PageHeader title="Major Settings and Their Boundaries" />
        <Stack gap="sm">
          <Panel variant="inset" id="mode" className="docs-section" data-testid="docs-section-mode">
            <PageHeader level={2} title="Deployment Mode" />
              <Text><code>MODE=dev</code> enables local tools and this guide. <code>MODE=prod</code> omits the guide from the web build and returns 404 for <code>/docs</code>. Rebuild whenever <code>MODE</code> changes.</Text>
              <Text>Locally, set <code>MODE=dev</code> in <code>config/dev.env</code> and run <code>./run.sh config/dev.env dev</code>. For deployment, copy <code>config/prod.env.example</code> to a private file, keep <code>MODE=prod</code>, configure services, then run <code>deployment</code>, <code>setup</code>, and <code>start</code> with that file. <code>start</code> rebuilds the client.</Text>
              <Text>Production rejects dev authentication, sample seeding, reset, and tests. Configure OIDC, HTTPS, a dedicated database, strong <code>INTERNAL_TOKEN</code>, durable storage, and verified feedback using the Production checklist.</Text>
          </Panel>
          <Panel variant="inset" id="authentication" className="docs-section" data-testid="docs-section-authentication">
            <PageHeader level={2} title="Authentication and OIDC" />
              <Text><code>AUTH_MODE=dev</code> allows passwordless username impersonation only in trusted local <code>MODE=dev</code>. Production requires <code>AUTH_MODE=oidc</code>, using a confidential web client, discovery, authorization code + PKCE, and server-side sessions. The browser reads the selected authentication mode from the API.</Text>
              <Text>Create a confidential client with your OIDC provider. Set <code>PUBLIC_ORIGIN</code>, <code>OIDC_ISSUER_URL</code>, <code>OIDC_CLIENT_ID</code>, and <code>OIDC_CLIENT_SECRET</code> in the private server config. Register exactly <code>PUBLIC_ORIGIN/api/auth/callback</code> as the redirect URI, enable openid, and configure allowed users/groups and MFA at the provider. Keep the client secret server-side.</Text>
              <Text>Use HTTPS for the public origin and identity endpoints; development loopback permits HTTP. Run <code>deployment</code>, restart, and verify login/logout. Discovery failure stops startup. <code>AUTH_SESSION_TTL_SECONDS</code> defaults to 604800 (7 days), range 1–2592000. Logout revokes the local session; provider SSO remains active.</Text>
          <Setting name="Database and roles"><code>DATABASE_URL</code> is application data; <code>TEST_DATABASE_URL</code>, <code>E2E_DATABASE_URL</code>, and <code>SNAPSHOT_TEST_DATABASE_URL</code> must target separate disposable databases. Migrations in db/migrations are append-only. OIDC accounts are keyed by verified issuer + subject, never auto-linked by username/email. New users are not admins; a trusted database operator grants the local role. Follow docs/OPERATIONS.md for deliberate existing-account linking.</Setting>
          </Panel>
          <Panel variant="inset" id="storage" className="docs-section" data-testid="docs-section-storage">
            <PageHeader level={2} title="Media Storage" />
              <Text>Storage retains immutable uploaded and rendered media. <code>STORAGE_PROVIDER=local</code> writes to <code>LOCAL_STORAGE_DIR</code> (default .data/storage). For deployment, set an explicit directory on a durable, writable, backed-up volume; do not rely on an ephemeral container filesystem.</Text>
              <Text>Alternatively select <code>STORAGE_PROVIDER=s3</code>, provision a bucket, and set <code>S3_BUCKET</code> and <code>S3_REGION</code>. <code>S3_ENDPOINT</code> supports compatible services such as R2 or MinIO. Configure an AWS role/default credentials or both <code>S3_ACCESS_KEY_ID</code> and <code>S3_SECRET_ACCESS_KEY</code>; never only one explicit credential. Keep credentials server-side.</Text>
              <Text>Run <code>deployment</code>, restart, and verify an image upload/download. Back up PostgreSQL and media; test restore. Changing providers leaves existing assets with their original provider. Unlisted media remains accessible by direct link.</Text>
          <Setting name="Upload caps"><code>MAX_UPLOAD_BYTES</code> defaults to 20 MB. <code>MAX_IMAGE_DIMENSION</code> defaults to 4096 px, <code>MAX_GIF_DIMENSION</code> to 1024 px, and <code>MAX_VIDEO_DIMENSION</code> to 1920 px (longest edge). <code>MAX_GIF_FRAMES</code> defaults to 500 and <code>MAX_VIDEO_FRAMES</code> to 1800. Shared defaults are prechecked by the browser and enforced by storage on every write, including rendered output.</Setting>
          </Panel>
          <Panel variant="inset" id="search" className="docs-section" data-testid="docs-section-search">
            <PageHeader level={2} title="Semantic Template Search" />
              <Text>Optional semantic search finds template images by their content and identifies visually similar uploads. Set <code>SEARCH_ENABLED=true</code> and start the runner to launch the CLIP/FAISS sidecar on <code>SEARCH_PORT</code> (default 4002). Its first start downloads roughly 600 MB; persist <code>SEARCH_DATA_DIR</code> (default .data/search) for the model and embedding cache.</Text>
              <Text><code>SEARCH_MODEL</code> selects a compatible transformers.js CLIP export; <code>SEARCH_URL</code> selects a separate sidecar. Keep it private with the API's internal token. Verify a natural-language query or duplicate-image lookup after startup.</Text>
              <Text><code>SEARCH_ENABLED=false</code> disables the sidecar. Name/tag search and byte-identical duplicate checks remain. Unavailable semantic search falls back to names/tags; videos always use names/tags. AI provider keys are independent.</Text>
          </Panel>
          <Panel variant="inset" id="flags" className="docs-section" data-testid="docs-section-flags">
            <PageHeader level={2} title="Flags and Content Reports" />
              <Text>Signed-in users can flag a meme or template in place. Reports share the <code>FEEDBACK_PROVIDER</code> connector and destination; configure it through Verify Connectors.</Text>
              <Text>Open a meme/template, choose its flag control, select sex, drugs, violence, gore, or other, add details, and submit. Reports attach no automatic screenshots; the server resolves the target and reporter.</Text>
              <Text>With operator approval, submit an identified setup report and verify its target, reason, and details at the destination before opening access. Delivery errors preserve the draft; retry is manual.</Text>
          </Panel>
          <Panel variant="inset" id="aiAgent" className="docs-section" data-testid="docs-section-aiAgent">
            <PageHeader level={2} title="AI Agent Provider (Bring Your Own Key)" />
              <Text>The optional Agent Provider turns directions into meme-edit actions. Shared deployment credentials are unsupported, so Status shows “Not configured.” Use a personal key.</Text>
              <Text>In your Profile → API Keys, select OpenAI, Gemini, or Anthropic, enter your key, and choose a model if needed. Verify with an AI edit. Manual creation works without AI.</Text>
              <Text><code>OPENAI_TEXT_MODEL</code>, <code>GEMINI_TEXT_MODEL</code>, and <code>ANTHROPIC_TEXT_MODEL</code> set suggested model names. <code>OPENAI_BASE_URL</code>, <code>GEMINI_BASE_URL</code>, and <code>ANTHROPIC_BASE_URL</code> can target a gateway. User settings and keys stay in browser localStorage; the API forwards each request with X-AI-Key and does not persist the key or result. Use a trusted browser and account with access to the chosen provider/model.</Text>
          </Panel>
          <Panel variant="inset" id="aiImage" className="docs-section" data-testid="docs-section-aiImage">
            <PageHeader level={2} title="AI Image Generator (Bring Your Own Key)" />
              <Text>The optional Image Generator creates or edits images through OpenAI or Gemini. Shared deployment credentials are unsupported; Status shows “Not configured.”</Text>
              <Text>In your Profile → API Keys, choose an Image Generator, enter your key, and optionally select a supported model. Verify with an image request. Normal uploads and manual edits work without AI.</Text>
              <Text><code>OPENAI_IMAGE_MODEL</code> and <code>GEMINI_IMAGE_MODEL</code> set default model names, and the corresponding <code>BASE_URL</code> settings support gateways. Personal keys/settings remain in browser localStorage; the stateless API proxy neither stores the keys nor saves generated images. Only results explicitly kept by the user become ordinary uploads, subject to storage byte, dimension, and frame caps.</Text>
          </Panel>
          <Panel variant="inset" id="integrations" className="docs-section" data-testid="docs-section-integrations">
            <PageHeader level={2} title="Integrations and Services" />
          <Setting name="Meme integration API">Create a named token in Profile → API Keys → API tokens; store the once-shown secret in your integration backend. Keep it out of Slack messages and browser storage. Tokens remain active after logout; deleting one revokes that credential. <code>GET /api/search</code> takes <code>q</code>/<code>k</code>; <code>GET /api/format</code> takes a template name; <code>POST /api/post</code> takes <code>template</code>/<code>texts</code>. Only existing captions change: missing values become empty, extras are dropped, and posts are public. The separate Slack bot must acknowledge commands before rendering.</Setting>
          <Text><code>INTERNAL_TOKEN</code> protects internal service routes; API rendering requires matching nonempty values on API and storage. <code>INTRO</code> selects the build-time sign-in animation. Feedback connector options and receipt verification are detailed in the Verify Connectors tab.</Text>
          </Panel>
        </Stack>
      </Stack>}

      {section.id === "production" && <Stack data-testid="docs-production">
        <PageHeader title="Production Setup Checklist" />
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
          <Setting name="2. Identity and HTTPS">Provision the OIDC client, register https://memes.example.com/api/auth/callback for the example origin, and restrict users/groups and require MFA at the provider as appropriate. Terminate HTTPS at a reverse proxy to <code>WEB_PORT</code>, preserving Cookie, Set-Cookie, Origin, and Authorization. Keep API, storage, and search ports private.</Setting>
          <Setting name="3. Secrets and feedback">Generate <code>INTERNAL_TOKEN</code> with openssl rand -hex 32 (production requires at least 32 characters). Keep credentials outside Git/chat. Confirm the feedback destination with the operator and configure one of the connectors in the Verify Connectors tab; do not silently disable feedback.</Setting>
          <Commands>{`./run.sh /secure/path/memegen.env deployment
./run.sh /secure/path/memegen.env setup
./run.sh /secure/path/memegen.env start`}</Commands>
          <Text><code>deployment</code> validates local settings; <code>setup</code> also enforces them. <code>start</code> builds, migrates, and runs services. Verify SSO login/logout, an upload, feedback/report receipt, and backup/restore before opening access. OIDC discovery failure stops services.</Text>
          <Text>Status shows configuration availability. Persist the model/cache directory for optional search; AI uses personal keys. Production builds omit <code>/docs</code> and its navigation.</Text>
          <img src={productionChecklist} alt="To-do list: setup memegen, crossed out." className="docs-production-art" width={736} height={413} loading="lazy" data-testid="docs-production-checklist-art" />
        </Stack>
      </Stack>}

      {section.id === "feedback" && <Stack data-testid="docs-section-feedback">
        <PageHeader title="Verify Connectors" />
        <Stack gap="sm">
          <Text>Set <code>FEEDBACK_PROVIDER</code> to <code>email</code>, <code>slack</code>, or <code>webhook</code> for feedback and reports. Production requires a destination; <code>disabled</code> is dev-only. Confirm the operator’s destination before entering credentials.</Text>
          <Text>Submission requires sign-in and an exact browser Origin match. Set <code>PUBLIC_ORIGIN</code> when local browsing uses a hostname other than <code>http://localhost:WEB_PORT</code>. With your config, run <code>deployment --options</code> for choices, then <code>deployment</code> to validate locally, and restart services.</Text>
          <Setting name="Email">Set <code>SMTP_HOST</code>, <code>SMTP_PORT</code>, <code>SMTP_SECURE</code>, <code>FEEDBACK_EMAIL_FROM</code>, and <code>FEEDBACK_EMAIL_TO</code> (one sender/recipient each). If authentication is required, set both <code>SMTP_USER</code> and <code>SMTP_PASSWORD</code>. Production uses implicit TLS (465, true) or required STARTTLS (587, false); screenshots are MIME attachments.</Setting>
          <Setting name="Slack">Set <code>FEEDBACK_SLACK_BOT_TOKEN</code> and <code>FEEDBACK_SLACK_CHANNEL</code>. Install a bot with chat:write and files:write, and invite it to the channel. Screenshots upload privately in the message thread; an incoming webhook alone cannot upload them.</Setting>
          <Setting name="HTTPS webhook">Set <code>FEEDBACK_WEBHOOK_URL</code> and optionally <code>FEEDBACK_WEBHOOK_TOKEN</code> for bearer authentication. The JSON payload contains kind, message, path, user, and screenshots with base64 content; reports also include target and reason. Delivery needs a 2xx response without an explicit failure in its JSON response.</Setting>
          <Text>With operator approval, send an identified setup message and report through the signed-in app. Verify both at the destination before opening access.</Text>
          <Text>Limits: 4,000 characters and two PNG/JPEG/WebP screenshots, up to 2 MiB each. Capture omits form fields, API key settings, and feedback controls. Review/remove screenshots for other visible personal information. Reports attach no screenshots automatically; feedback images go directly to the connector.</Text>
          <Text>Delivery is synchronous; errors preserve the draft. Retry is manual. Partial Slack failures may leave text delivered without screenshots: check receipt before retrying. The operator controls destination retention and access.</Text>
        </Stack>
      </Stack>}

      {section.id === "legal" && <Stack data-testid="docs-legal">
        <PageHeader title="Legal and Privacy Policy" />
        <Text>This section describes memegen’s content rights and data handling. Each deployment’s operator is responsible for its public terms, privacy notice, contact details, and retention rules. This development-only guide is not available to production visitors.</Text>
        <Stack gap="sm">
          <Panel variant="inset" id="legal-rights" className="docs-section" data-testid="docs-section-legal-rights">
            <PageHeader level={2} title="Media Rights" />
            <Text>Templates, artwork, fonts, and user uploads may have separate copyright, trademark, or license terms. Source links record provenance; source availability and catalog inclusion do not grant redistribution rights.</Text>
            <Text>Upload, publish, or redistribute content only when you have the necessary rights or another lawful basis. Review source and font terms before deploying, exporting, or sharing snapshots. Risk ratings describe audience suitability, not ownership or permission.</Text>
            <Text>Direct copyright or other rights concerns to the deployment operator, identifying the content and the relevant rights or source.</Text>
          </Panel>
          <Panel variant="inset" id="legal-privacy" className="docs-section" data-testid="docs-section-legal-privacy">
            <PageHeader level={2} title="Privacy Policy" />
            <Text><strong>Accounts and content:</strong> the application stores account identifiers, usernames, content and editing metadata, comments, votes, favorites, and uploaded media to provide its features. OIDC sign-in links the provider’s issuer and subject to an account and uses a session cookie. Provider access, ID, and refresh tokens are not persisted.</Text>
            <Text><strong>Visibility:</strong> public posts appear in feeds. Unlisted content and drafts still open by direct link, and media remains publicly addressable. Unlisted is not a privacy control; do not upload confidential material on that assumption. Integration API posts are public, even when initiated from a private Slack channel.</Text>
            <Text><strong>Browser storage and AI:</strong> preferences and personal AI provider keys/settings use browser storage. AI requests pass through the API to the selected provider with the user’s key and request content. The proxy does not persist those keys or results; explicitly kept results become normal stored uploads. The selected provider’s own policies apply.</Text>
            <Text><strong>Feedback and integrations:</strong> submitted feedback and reports send reporter identity, message or report details, and any attached screenshots to the operator’s email, Slack, or webhook destination. Review screenshots before sending. Slack integrations also send their search previews and published output to Slack. Connector and provider retention rules apply to those copies.</Text>
            <Text><strong>Usage records and external requests:</strong> successful sign-ins record user IDs and UTC dates for admin-only analytics. Deletion audit records retain actor/resource details and timestamps. Remote image previews contact their source hosts; hosting, identity, and other configured services may maintain their own logs under their policies.</Text>
          </Panel>
          <Panel variant="inset" id="legal-retention" className="docs-section" data-testid="docs-section-legal-retention">
            <PageHeader level={2} title="Retention and Requests" />
            <Text>Deleting a post or template does not automatically erase its stored media. Backups, connector copies, and append-only audit records have separate retention; audit history survives account and content deletion. Logging out ends the application session but does not revoke integration API tokens or sign out of the identity provider.</Text>
            <Text>Contact the deployment operator for privacy questions, access or deletion requests, and the retention rules that apply to that installation. Operators must publish their contact and policy information outside this dev-only guide and address requests under applicable law, including retained backups and third-party copies.</Text>
          </Panel>
        </Stack>
      </Stack>}
    </Stack>
    </AppShell>
  );
}
