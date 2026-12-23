import { Link, useParams, useSearchParams } from "react-router-dom";
import type { Meme, Page, Template, UserProfile } from "@memegen/shared";
import { EmptyState, Field, Icon, Inline, LinkButton, PageHeader, Panel, SegmentedControl, Spinner, Stack, Stat, StatGroup, Text, useSkin } from "@memegen/ui";
import { getMyActivity, getMyFavorites, getUser, getUserMemes, getUserTemplates, type PageParams } from "../api.ts";
import { useUser } from "../auth.tsx";
import { AiAgentsPanel } from "../components/ai/Settings.tsx";
import { Analytics } from "../components/Analytics.tsx";
import { ApiAccessPanel } from "../components/ApiAccessPanel.tsx";
import { ErrorView } from "../components/common.tsx";
import { MemeFeed } from "../components/memes.tsx";
import { TemplateGrid } from "../components/templates.tsx";
import { TieredStat } from "../components/users.tsx";
import { useCardLayout, type CardLayout } from "../cardLayout.ts";
import { useDarkModeSetting } from "../darkMode.ts";
import { useAsync } from "../useAsync.ts";
import { usePaged } from "../usePaged.ts";
import { DEV_MODE } from "../mode.ts";

/**
 * Two tab groups under the name: the account (Profile, owner settings/API keys, and admin), then the
 * content (Memes and Templates are public; Favorites and Recent activity (votes) are the owner's own).
 */
const ACCOUNT_TABS = ["profile", "settings", "ai", "admin"] as const;
const PUBLIC_CONTENT_TABS = ["memes", "templates"] as const;
const CONTENT_TABS = [...PUBLIC_CONTENT_TABS, "favorites", "activity"] as const;
type ProfileTab = (typeof ACCOUNT_TABS)[number] | (typeof CONTENT_TABS)[number];
type MemeTab = Exclude<ProfileTab, "profile" | "ai" | "settings" | "admin" | "templates">;
const TAB_LABELS: Record<ProfileTab, string> = {
  profile: "Profile",
  ai: "API Keys",
  settings: "Settings",
  admin: "Admin",
  memes: "Memes",
  templates: "Templates",
  favorites: "Favorites",
  activity: "Recent activity",
};
const LOADERS: Record<Exclude<MemeTab, "memes">, (page: PageParams) => Promise<Page<Meme>>> = {
  favorites: getMyFavorites,
  activity: getMyActivity,
};

export function Profile() {
  const { username = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const user = useUser();
  const { data: profile, error } = useAsync(username, () => getUser(username));
  const isOwner = user.username === username;
  const accountTabs: readonly ProfileTab[] = isOwner ? ACCOUNT_TABS.filter((t) => t !== "admin" || user.isAdmin) : ["profile"];
  const contentTabs: readonly ProfileTab[] = isOwner ? CONTENT_TABS : PUBLIC_CONTENT_TABS;
  const tabParam = params.get("tab");
  const tab: ProfileTab = [...accountTabs, ...contentTabs].find((t) => t === tabParam) ?? "profile";
  const show = (next: ProfileTab) => setParams(next === "profile" ? {} : { tab: next });
  const options = (tabs: readonly ProfileTab[]) => tabs.map((t) => ({ value: t, label: TAB_LABELS[t], testId: `profile-tab-${t}` }));

  if (error !== null) return <ErrorView error={error} />;

  return (
    <section className="profile-page">
      <header className="profile-head">
        <PageHeader title={`@${username}`} />
        <nav className="profile-nav" aria-label="Profile sections">
          <SegmentedControl aria-label="Account" value={tab} onChange={show} options={options(accountTabs)} />
          <SegmentedControl aria-label="Content" value={tab} onChange={show} options={options(contentTabs)} />
        </nav>
      </header>
      {tab === "profile" ? (
        profile ? <ProfileOverview profile={profile} /> : <Spinner label="Loading…" />
      ) : tab === "ai" ? (
        <Stack><ApiAccessPanel key={user.id} /><AiAgentsPanel /></Stack>
      ) : tab === "settings" ? (
        <ProfileSettings userId={user.id} />
      ) : tab === "admin" ? (
        <Stack>
          <Inline role="navigation" aria-label="Admin pages" data-testid="profile-admin-links">
            <LinkButton as={Link} to="/status" data-testid="nav-status">Status</LinkButton>
            <LinkButton as={Link} to="?tab=admin" variant="primary" aria-current="page" data-testid="nav-analytics">Analytics</LinkButton>
            {DEV_MODE && <LinkButton as={Link} to="/docs" data-testid="nav-docs">Docs</LinkButton>}
          </Inline>
          <Analytics />
        </Stack>
      ) : tab === "templates" ? (
        <ProfileTemplates username={username} editable={isOwner} />
      ) : (
        <ProfileMemes username={username} tab={tab} />
      )}
    </section>
  );
}

/** Stats (tiered ones outlined and starred in their tier's color) and join date. */
function ProfileOverview({ profile }: { profile: UserProfile }) {
  return (
    <div data-testid="profile-overview">
      <StatGroup className="profile-stats">
        <TieredStat stats={profile.stats} stat="memeCount" testId="stat-meme-count" />
        <TieredStat stats={profile.stats} stat="highScore" testId="stat-high-score" />
        <TieredStat stats={profile.stats} stat="hScore" testId="stat-h-score" />
        <Stat
          label="Templates"
          hint="Public templates this user added, variations included"
          value={profile.templateCount}
          valueProps={{ "data-testid": "stat-template-count" }}
        />
      </StatGroup>
      <Text tone="muted">Joined {new Date(profile.user.createdAt).toLocaleDateString()}</Text>
    </div>
  );
}

const CARD_LAYOUT_OPTIONS: { value: CardLayout; label: string; testId: string }[] = [
  { value: "below", label: "Google-style", testId: "card-layout-below" },
  { value: "hover", label: "On hover", testId: "card-layout-hover" },
];

/** The owner's browser-local settings: dark mode (for skins that have a dark variant) and the feeds' card layout. */
function ProfileSettings({ userId }: { userId: string }) {
  const { hasDark } = useSkin();
  const dark = useDarkModeSetting(userId);
  const cards = useCardLayout(userId);
  return (
    <Panel heading="Appearance" data-testid="profile-settings">
      <div className="profile-settings">
        {hasDark && (
          <Field as="div" label="Dark mode">
            <SegmentedControl
              aria-label="Dark mode"
              value={dark.on ? "dark" : "light"}
              onChange={(value) => dark.set(value === "dark")}
              options={[
                { value: "light", label: "Light", testId: "dark-mode-off" },
                { value: "dark", label: "Dark", testId: "dark-mode-on" },
              ]}
            />
          </Field>
        )}
        <Field as="div" label="Card layout" description="Google-style shows each meme's info below it; On hover shows it over the image.">
          <SegmentedControl aria-label="Card layout" value={cards.layout} onChange={cards.set} options={CARD_LAYOUT_OPTIONS} />
        </Field>
      </div>
      <Text size="sm" tone="muted">
        Saved in this browser for your account.
      </Text>
    </Panel>
  );
}

function ProfileMemes({ username, tab }: { username: string; tab: MemeTab }) {
  const memes = usePaged<Meme>(`${username}:${tab}`, (offset) =>
    tab === "memes" ? getUserMemes(username, { offset }) : LOADERS[tab]({ offset }),
  );
  return <MemeFeed list={memes} data-tab={tab} />;
}

/** Templates the user added; on their own profile each one opens in the template editor. */
function ProfileTemplates({ username, editable }: { username: string; editable: boolean }) {
  const templates = usePaged<Template>(username, (offset) => getUserTemplates(username, { offset }));
  return (
    <TemplateGrid
      list={templates}
      editable={editable}
      empty={<EmptyState icon={<Icon name="image" />} title="No templates yet." />}
      paging="button"
      data-testid="profile-templates"
    />
  );
}
