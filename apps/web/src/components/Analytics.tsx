import { useState } from "react";
import { formatMB, type AdminAnalytics, type DeploymentStats } from "@memegen/shared";
import { Button, EmptyState, LineChart, Panel, SegmentedControl, Spinner, Stack, Stat, StatGroup, Text, type LineChartSeries } from "@memegen/ui";
import { request } from "../api.ts";
import { useAsync } from "../useAsync.ts";
import { ErrorView } from "./common.tsx";

type AnalyticsDays = "7" | "30" | "90";
const RANGE_OPTIONS: { value: AnalyticsDays; label: string; testId: string }[] = [
  { value: "7", label: "7 days", testId: "analytics-range-7" },
  { value: "30", label: "30 days", testId: "analytics-range-30" },
  { value: "90", label: "90 days", testId: "analytics-range-90" },
];
const ACTIVITY_SERIES: LineChartSeries[] = [
  { key: "uniqueLogins", label: "Unique sign-ins" },
  { key: "posts", label: "Posts" },
  { key: "templates", label: "Templates" },
  { key: "newUsers", label: "New users" },
  { key: "comments", label: "Comments" },
  { key: "apiTokensCreated", label: "API tokens created" },
  { key: "apiSearches", label: "API searches" },
  { key: "apiPosts", label: "API posts" },
];
const PERIOD_LABELS: Record<DeploymentStats["periods"][number]["id"], string> = {
  day: "Today",
  week: "Last 7 days",
  month: "Last 30 days",
  allTime: "All time",
};

export function Analytics() {
  const [days, setDays] = useState<AnalyticsDays>("30");
  const [attempt, setAttempt] = useState(0);
  const { data, error, loading } = useAsync(`${days}:${attempt}`, async () => {
    const [activity, summary] = await Promise.all([
      request<AdminAnalytics>(`/api/admin/analytics?days=${days}`, { cache: "no-store" }),
      request<DeploymentStats>("/api/admin/analytics/summary", { cache: "no-store" }),
    ]);
    return { activity, summary };
  });
  return (
    <Stack className="analytics" data-testid="analytics-panel" aria-busy={loading}>
      <Panel heading="Site analytics" headingActions={
        <SegmentedControl aria-label="Analytics date range" value={days} onChange={setDays} options={RANGE_OPTIONS} />
      }>
        <Text tone="muted">Daily activity uses UTC calendar days, including today. Today is still in progress.</Text>
      </Panel>
      {loading ? <Spinner data-testid="analytics-loading" label="Loading analytics…" /> : error !== null ? (
        <Stack>
          <ErrorView error={error} testId="analytics-error" />
          <Button data-testid="analytics-retry" onClick={() => setAttempt((value) => value + 1)}>Retry</Button>
        </Stack>
      ) : data ? (
        <>
          <AnalyticsData data={data.activity} />
          <AnalyticsSummary data={data.summary} />
        </>
      ) : null}
    </Stack>
  );
}

function AnalyticsData({ data }: { data: AdminAnalytics }) {
  const trackingDay = data.loginTrackingStartedAt.slice(0, 10);
  const apiTrackingDay = data.apiTrackingStartedAt.slice(0, 10);
  const storageBytes = data.totals.storageBytes;
  const storageSize = storageBytes >= 1024 ** 3
    ? `${(storageBytes / 1024 ** 3).toFixed(1)} GB`
    : storageBytes >= 1024 ** 2 ? formatMB(storageBytes) : `${(storageBytes / 1024).toFixed(1)} KB`;
  return (
    <>
      <Panel heading="Current totals">
        <StatGroup className="analytics-totals">
          <Stat label="Users" value={data.totals.users} valueProps={{ "data-testid": "analytics-total-users" }} />
          <Stat label="Posted memes" value={data.totals.posts} valueProps={{ "data-testid": "analytics-total-posts" }} />
          <Stat label="Added templates" value={data.totals.templates} valueProps={{ "data-testid": "analytics-total-templates" }} />
          <Stat label="Drafts" value={data.totals.drafts} valueProps={{ "data-testid": "analytics-total-drafts" }} />
          <Stat label="Comments" value={data.totals.comments} valueProps={{ "data-testid": "analytics-total-comments" }} />
          <Stat label="Stored assets" value={storageSize} valueProps={{ "data-testid": "analytics-total-storageBytes", title: `${storageBytes.toLocaleString()} bytes` }} />
        </StatGroup>
        <Text size="sm" tone="muted" data-testid="analytics-content-note">
          Totals are site-wide, not limited to the selected dates. Content counts reflect records still retained, not lifetime creation totals.
          Posts include public and unlisted posted memes, with drafts counted separately. Templates include variations and unlisted templates,
          excluding the built-in @memegen library. User counts exclude @memegen. Comments exclude soft-deleted comments.
          Storage includes the bytes of all stored assets, including assets left after content deletion.
        </Text>
      </Panel>
      <Panel heading="API activity">
        <StatGroup className="analytics-totals">
          <Stat label="API tokens created" value={data.totals.apiTokensCreated} valueProps={{ "data-testid": "analytics-total-apiTokensCreated" }} />
          <Stat label="Users with active API tokens" value={data.totals.activeApiTokenUsers} valueProps={{ "data-testid": "analytics-total-activeApiTokenUsers" }} />
          <Stat label="API searches" value={data.totals.apiSearches} valueProps={{ "data-testid": "analytics-total-apiSearches" }} />
          <Stat label="API posts" value={data.totals.apiPosts} valueProps={{ "data-testid": "analytics-total-apiPosts" }} />
        </StatGroup>
        <Text size="sm" tone="muted">
          Site-wide recorded lifetime events, not limited to the selected dates. Creation and successful search/post counts survive token revocation,
          account deletion, and content deletion. Active token users is a current count of distinct users with at least one unrevoked token,
          not recent usage or a historical activity series.
        </Text>
        <Text size="sm" tone="muted">
          API tracking began {data.apiTrackingStartedAt} (UTC). Tokens retained at migration were backfilled; previously revoked tokens and earlier
          searches/posts cannot be recovered. Earlier chart dates appear as gaps, not zero activity; the first tracked day may be partial.
          Only successful integration searches (including no matches) and committed integration posts count, not browser activity, format requests,
          unauthorized requests, or errors.
        </Text>
      </Panel>
      <Panel heading="Daily activity">
        <Text data-testid="analytics-date-range">{data.from} – {data.to} (UTC)</Text>
        <Text size="sm" tone="muted" data-testid="analytics-tracking-note">
          Unique sign-ins count each user once per UTC day after a successful sign-in, not session checks or page views; @memegen is excluded.
          Tracking began {data.loginTrackingStartedAt} (UTC). Earlier dates are not tracked and appear as gaps; the first tracked day may be partial.
          Posts use their posting date; templates, new users, and comments use their creation date. These content counts reflect retained records.
        </Text>
        {data.daily.length === 0 ? <EmptyState data-testid="analytics-empty" title="No daily data available." /> : (
          <LineChart
            data-testid="analytics-chart"
            label="Daily activity chart"
            axisLabel="UTC calendar days"
            series={ACTIVITY_SERIES}
            data={data.daily.map((day) => ({
              label: day.date,
              values: {
                uniqueLogins: day.date < trackingDay ? null : day.uniqueLogins,
                posts: day.posts,
                templates: day.templates,
                newUsers: day.newUsers,
                comments: day.comments,
                apiTokensCreated: day.date < apiTrackingDay ? null : day.apiTokensCreated,
                apiSearches: day.date < apiTrackingDay ? null : day.apiSearches,
                apiPosts: day.date < apiTrackingDay ? null : day.apiPosts,
              },
            }))}
          />
        )}
      </Panel>
    </>
  );
}

function AnalyticsSummary({ data }: { data: DeploymentStats }) {
  return (
    <Panel heading="Time-window summaries" data-testid="analytics-summary">
      <Stack>
        <Text size="sm" tone="muted" data-testid="stats-as-of">As of {data.asOf} (UTC)</Text>
        {data.periods.map((period) => (
          <Panel key={period.id} variant="inset" heading={PERIOD_LABELS[period.id]} data-testid={`stats-period-${period.id}`}>
            <Text size="sm" tone="muted">{period.from ? `${period.from} – ${period.to}` : `All time through ${period.to}`} (UTC)</Text>
            <StatGroup className="deployment-metrics">
              <Stat label={period.id === "allTime" ? "All-time users" : "New users"} value={period.users} valueProps={{ "data-testid": `stats-${period.id}-users` }} />
              <Stat label="Unique sign-ins" value={period.uniqueLogins} valueProps={{ "data-testid": `stats-${period.id}-uniqueLogins` }} />
              <Stat label="Posts" value={period.posts} valueProps={{ "data-testid": `stats-${period.id}-posts` }} />
              <Stat label="Templates" value={period.templates} valueProps={{ "data-testid": `stats-${period.id}-templates` }} />
              <Stat label="API tokens created" value={period.apiTokensCreated} valueProps={{ "data-testid": `stats-${period.id}-apiTokensCreated` }} />
              <Stat label="API searches" value={period.apiSearches} valueProps={{ "data-testid": `stats-${period.id}-apiSearches` }} />
              <Stat label="API posts" value={period.apiPosts} valueProps={{ "data-testid": `stats-${period.id}-apiPosts` }} />
            </StatGroup>
          </Panel>
        ))}
        <Text size="sm" tone="muted" data-testid="stats-tracking-note">
          Unique sign-ins count distinct users across each entire window, not a sum of daily counts. Only successful sign-ins count;
          session checks and page views do not. This is not daily active users (DAU).
          Tracking began {data.loginTrackingStartedAt} (UTC). Earlier sign-ins were not tracked, including in All time;
          the first tracked day and today may be partial.
        </Text>
        <Text size="sm" tone="muted">
          API event tracking began {data.apiTrackingStartedAt} (UTC). Windows include only recorded events and retained-token backfill;
          previously revoked tokens and earlier searches/posts are unknown, including in All time. The first tracked day and today may be partial.
          API event counts survive deletions. Current active token users is shown only in API activity, not in historical windows.
        </Text>
        <Text size="sm" tone="muted" data-testid="stats-content-note">
          New users counts retained accounts created during each window; All-time users counts currently retained accounts.
          Posts use their posting date and include public and unlisted posted memes, but not drafts.
          Templates use their creation date and include variations and unlisted templates.
          User and template counts exclude the built-in @memegen account and its template library; unique sign-ins exclude @memegen too.
          These are retained content and account counts, not lifetime creation events: deletions reduce those counts, while historical sign-in counts remain.
        </Text>
      </Stack>
    </Panel>
  );
}
