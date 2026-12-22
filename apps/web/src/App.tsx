import { lazy, Suspense, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { BrowserRouter, Link, NavLink, Route, Routes, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  AppShell,
  Button,
  Dropdown,
  EmptyState,
  Header,
  Icon,
  LinkButton,
  NavItem,
  NavList,
  Sidebar,
  SidebarSection,
  SkinProvider,
  Spinner,
  Text,
  TextField,
  Wordmark,
  useNarrowScreen,
  useSkinFavicon,
} from "@memegen/ui";
import { AuthProvider, useAuth, useUser } from "./auth.tsx";
import { GalleryFilters, feedKindFor } from "./components/feed.tsx";
import { ErrorView } from "./components/common.tsx";
import { TagSidebar } from "./components/tagNav.tsx";
import { useBackHotkeys } from "./backHotkeys.ts";
import { useStoredDarkMode } from "./darkMode.ts";
import { DEV_MODE } from "./mode.ts";
import { Editor } from "./pages/Editor.tsx";
import { Popular, Recent, Search } from "./pages/Gallery.tsx";
import { Leaderboard } from "./pages/Leaderboard.tsx";
import { MemeDetail } from "./pages/MemeDetail.tsx";
import { Profile } from "./pages/Profile.tsx";
import { SignIn } from "./pages/SignIn.tsx";
import { AnalyticsPage } from "./pages/Analytics.tsx";
import { Status } from "./pages/Status.tsx";
import { TagPage } from "./pages/TagPage.tsx";
import { useAction } from "./useAction.ts";
import { FeedbackWidget } from "./components/FeedbackWidget.tsx";

const BRAND = "memegen";
/** Prod pins this skin (`?skin=` and stored choices ignored); dev lets the sign-in page's dev tools switch it. */
const SKIN = "painted";
const Docs = DEV_MODE ? lazy(() => import("./pages/Docs.tsx")) : null;

/** The header search's placeholder: one picked at random when the page loads, kept until the next load. */
const SEARCH_PLACEHOLDERS = [
  "all your memes are belong to us",
  "one does not simply search...",
  "much search. very meme. wow.",
  "a meme a day...",
  "whatcha lookin' for?",
  "tell me without telling me",
  "it's giving...",
  "IYKYK...",
  "hello there...",
  "show me what you got",
  "sir, this is a search bar",
  "what's the meme, precious?",
  "I need this for... reasons",
  "*aggressively searches*",
  "chat, is this real?",
  "gimme the good stuff",
  "y'all got any more of them templates",
];
const SEARCH_PLACEHOLDER = SEARCH_PLACEHOLDERS[Math.floor(Math.random() * SEARCH_PLACEHOLDERS.length)]!;

/**
 * Site search in the header: submitting opens `/search?q=` (keeping the shown type, on that page); there the box
 * shows the current query.
 */
function SiteSearch() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const current = pathname === "/search" ? (params.get("q") ?? "") : "";
  const [value, setValue] = useState(current);
  useEffect(() => setValue(current), [current]);

  function submit(e: FormEvent) {
    e.preventDefault();
    const q = value.trim();
    const type = pathname === "/search" ? params.get("type") : null;
    if (q) navigate(`/search?${new URLSearchParams(type ? { q, type } : { q })}`);
  }

  return (
    <form role="search" className="site-search" onSubmit={submit}>
      <TextField
        type="search"
        placeholder={SEARCH_PLACEHOLDER}
        aria-label="Search memes"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        data-testid="meme-search"
      />
    </form>
  );
}

/** The user's profile entry: in the side column, or on narrow screens in the account dropdown. */
function ProfileNavItem() {
  const user = useUser();
  return (
    <NavItem as={NavLink} to={`/u/${user.username}`} icon={<Icon name="user" />} data-testid="nav-profile">
      Profile
    </NavItem>
  );
}

function SiteHeader({ center = <SiteSearch /> }: { center?: ReactNode }) {
  const user = useUser();
  const { signOut } = useAuth();
  const narrow = useNarrowScreen();
  const { busy, error, run } = useAction();
  return (
    <Header
      brand={
        <Link to="/">
          <Wordmark text={BRAND} />
        </Link>
      }
      center={center}
      accountButtonProps={{ "data-testid": "account-button" }}
    >
      <Text as="span" size="sm">
        Signed in as{" "}
        <Link to={`/u/${user.username}`} data-testid="current-user">
          {user.username}
        </Link>
      </Text>
      {narrow && <ProfileNavItem />}
      <Button size="sm" onClick={() => void run(signOut)} disabled={busy} data-testid="sign-out">
        Sign out
      </Button>
      {error !== null && <ErrorView error={error} testId="sign-out-error" />}
    </Header>
  );
}

/** The gallery pages; Profile joins them only in the wide side column. */
function GalleryNavItems() {
  return (
    <>
      <NavItem as={NavLink} to="/recent" icon={<Icon name="clock" />} data-testid="nav-recent">
        Recent
      </NavItem>
      <NavItem as={NavLink} to="/" end icon={<Icon name="flame" />} data-testid="nav-popular">
        Popular
      </NavItem>
      <NavItem as={NavLink} to="/leaderboard" icon={<Icon name="chart" />} data-testid="nav-leaderboard">
        Leaderboard
      </NavItem>
    </>
  );
}

/** Wide screens: Create, the pages, feed filters, and tags. Narrow screens: one row of Create and a Gallery dropdown. */
function SideColumn() {
  const { pathname } = useLocation();
  const feedKind = feedKindFor(pathname);
  const narrow = useNarrowScreen();
  const create = (
    <LinkButton
      as={NavLink}
      to="/create"
      variant="special"
      icon={<Icon name="plus" />}
      className="sidebar-action"
      data-testid="nav-create"
    >
      Create
    </LinkButton>
  );
  if (narrow) {
    return (
      <Sidebar>
        {create}
        <Dropdown label="Gallery" buttonProps={{ className: "sidebar-action", "data-testid": "gallery-menu" }}>
          <nav aria-label="Pages">
            <NavList>
              <GalleryNavItems />
            </NavList>
          </nav>
        </Dropdown>
      </Sidebar>
    );
  }
  return (
    <Sidebar>
      {create}
      <SidebarSection as="nav" aria-label="Pages">
        <NavList>
          <GalleryNavItems />
          <ProfileNavItem />
        </NavList>
      </SidebarSection>
      {feedKind && <GalleryFilters kind={feedKind} placement="sidebar" />}
      <TagSidebar />
    </Sidebar>
  );
}

/** Setup documentation is public in dev; other URLs keep their existing sign-in gate. */
function Root() {
  const { user, error, retry } = useAuth();
  const { pathname } = useLocation();
  // The tab icon is the wordmark's first letter, drawn in the skin's wordmark style.
  useSkinFavicon(BRAND[0]!);
  useStoredDarkMode(user?.id ?? null);
  useBackHotkeys();
  const authError = user && error !== null ? (
    <>
      <ErrorView error={error} testId="auth-refresh-error" />
      <Button onClick={retry} data-testid="auth-refresh-retry">Retry authentication</Button>
    </>
  ) : null;
  if (Docs && /^\/docs\/?$/i.test(pathname)) {
    const title = <Text as="span" className="docs-header-title" data-testid="docs-header-title">The Docs</Text>;
    const header = user ? <SiteHeader center={title} /> : (
      <Header brand={<Link to="/"><Wordmark text={BRAND} /></Link>} center={title}>
        <LinkButton as={Link} to="/" data-testid="docs-sign-in">Sign in</LinkButton>
      </Header>
    );
    return (
      <Suspense fallback={<Spinner label="Loading documentation…" />}>
        <Docs header={header}>{authError}</Docs>
      </Suspense>
    );
  }
  if (!user) return <SignIn brand={BRAND} />;
  return (
    <AppShell header={<SiteHeader />} sidebar={<SideColumn />}>
      {authError}
      <Routes>
        <Route path="/" element={<Popular />} />
        <Route path="/recent" element={<Recent />} />
        <Route path="/leaderboard" element={<Leaderboard />} />
        <Route path="/m/:id" element={<MemeDetail />} />
        <Route path="/u/:username" element={<Profile />} />
        <Route path="/create" element={<Editor />} />
        <Route path="/t/:slug" element={<TagPage />} />
        <Route path="/search" element={<Search />} />
        <Route path="/status" element={<Status />} />
        <Route path="/analytics" element={<AnalyticsPage />} />
        <Route path="*" element={<EmptyState icon={<Icon name="search" />} title="Page not found." />} />
      </Routes>
    </AppShell>
  );
}

export default function App() {
  return (
    <SkinProvider locked={DEV_MODE ? undefined : SKIN} fallback={SKIN}>
      <AuthProvider>
        <BrowserRouter>
          <Root />
          <FeedbackWidget />
        </BrowserRouter>
      </AuthProvider>
    </SkinProvider>
  );
}
