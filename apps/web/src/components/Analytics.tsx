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
const WEB_ACTIVITY_SERIES: LineChartSeries[] = [
  { key: "uniqueLogins", label: "Unique sign-ins" },
  { key: "posts", label: "Posts" },
  { key: "templates", label: "Templates" },
  { key: "newUsers", label: "New users" },
  { key: "comments", label: "Comments" },
];
const API_ACTIVITY_SERIES: LineChartSeries[] = [
  { key: "apiTokensCreated", label: "API tokens created" },
  { key: "apiSearches", label: "API searches" },
  { key: "apiPosts", label: "API posts" },
];
const RANGE_PERIODS: Record<AnalyticsDays, DeploymentStats["periods"][number]["id"]> = {
  "7": "week",
  "30": "month",
  "90": "quarter",
};

export function Analytics() {
  const [attempt, setAttempt] = useState(0);
  const { data, error, loading } = useAsync(String(attempt), async () => {
    const [activity, summary] = await Promise.all([
      request<AdminAnalytics>("/api/admin/analytics?days=90", { cache: "no-store" }),
      request<DeploymentStats>("/api/admin/analytics/summary", { cache: "no-store" }),
    ]);
    return { activity, summary };
  });
  return (
    <Stack className="analytics" data-testid="analytics-panel" aria-busy={loading}>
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
  const dailyData = data.daily.map((day) => ({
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
  }));
  const storageBytes = data.totals.storageBytes;
  const storageSize = storageBytes >= 1024 ** 3
    ? `${(storageBytes / 1024 ** 3).toFixed(1)} GB`
    : storageBytes >= 1024 ** 2 ? formatMB(storageBytes) : `${(storageBytes / 1024).toFixed(1)} KB`;
  return (
    <>
      <Panel heading="Site totals" data-testid="analytics-site-totals">
        <StatGroup className="analytics-totals">
          <Stat label="Users" value={data.totals.users} valueProps={{ "data-testid": "analytics-total-users" }} />
          <Stat label="Posted memes" value={data.totals.posts} valueProps={{ "data-testid": "analytics-total-posts" }} />
          <Stat label="Added templates" value={data.totals.templates} valueProps={{ "data-testid": "analytics-total-templates" }} />
          <Stat label="Drafts" value={data.totals.drafts} valueProps={{ "data-testid": "analytics-total-drafts" }} />
          <Stat label="Comments" value={data.totals.comments} valueProps={{ "data-testid": "analytics-total-comments" }} />
          <Stat label="Stored assets" value={storageSize} valueProps={{ "data-testid": "analytics-total-storageBytes", title: `${storageBytes.toLocaleString()} bytes` }} />
        </StatGroup>
      </Panel>
      <Panel heading="API activity">
        <StatGroup className="analytics-totals">
          <Stat label="API tokens created" value={data.totals.apiTokensCreated} valueProps={{ "data-testid": "analytics-total-apiTokensCreated" }} />
          <Stat label="Users with active API tokens" value={data.totals.activeApiTokenUsers} valueProps={{ "data-testid": "analytics-total-activeApiTokenUsers" }} />
          <Stat label="API searches" value={data.totals.apiSearches} valueProps={{ "data-testid": "analytics-total-apiSearches" }} />
          <Stat label="API posts" value={data.totals.apiPosts} valueProps={{ "data-testid": "analytics-total-apiPosts" }} />
        </StatGroup>
      </Panel>
      <Panel heading="Daily activity: last 90 days">
        <Text data-testid="analytics-date-range">{data.from} – {data.to} (UTC)</Text>
        {data.daily.length === 0 ? <EmptyState data-testid="analytics-empty" title="No daily data available." /> : (
          <Stack>
            <Panel variant="inset" heading="Web" data-testid="analytics-web-section">
              <Text size="sm" tone="muted" data-testid="analytics-tracking-note">
                Unique sign-ins count each user once per UTC day after a successful sign-in.
              </Text>
              <LineChart
                data-testid="analytics-web-chart"
                label="Daily Web activity chart"
                axisLabel="UTC calendar days"
                series={WEB_ACTIVITY_SERIES}
                data={dailyData}
              />
            </Panel>
            <Panel variant="inset" heading="API" data-testid="analytics-api-section">
              <LineChart
                data-testid="analytics-api-chart"
                label="Daily API activity chart"
                axisLabel="UTC calendar days"
                series={API_ACTIVITY_SERIES}
                data={dailyData}
              />
            </Panel>
          </Stack>
        )}
      </Panel>
    </>
  );
}

function AnalyticsSummary({ data }: { data: DeploymentStats }) {
  const [days, setDays] = useState<AnalyticsDays>("30");
  return (
    <Panel heading="Time-window summaries" data-testid="analytics-summary" headingActions={
      <SegmentedControl aria-label="Summary date range" value={days} onChange={setDays} options={RANGE_OPTIONS} />
    }>
      <Stack>
        <Text size="sm" tone="muted" data-testid="stats-as-of">As of {data.asOf} (UTC)</Text>
        {data.periods.map((period) => period.id === RANGE_PERIODS[days] ? (
          <Panel key={period.id} variant="inset" heading={`Last ${days} days`} data-testid={`stats-period-${period.id}`}>
            <Text size="sm" tone="muted">{period.from} – {period.to} (UTC)</Text>
            <StatGroup className="deployment-metrics">
              <Stat label="New users" value={period.users} valueProps={{ "data-testid": `stats-${period.id}-users` }} />
              <Stat label="Unique sign-ins" value={period.uniqueLogins} valueProps={{ "data-testid": `stats-${period.id}-uniqueLogins` }} />
              <Stat label="Posts" value={period.posts} valueProps={{ "data-testid": `stats-${period.id}-posts` }} />
              <Stat label="Templates" value={period.templates} valueProps={{ "data-testid": `stats-${period.id}-templates` }} />
              <Stat label="API tokens created" value={period.apiTokensCreated} valueProps={{ "data-testid": `stats-${period.id}-apiTokensCreated` }} />
              <Stat label="API searches" value={period.apiSearches} valueProps={{ "data-testid": `stats-${period.id}-apiSearches` }} />
              <Stat label="API posts" value={period.apiPosts} valueProps={{ "data-testid": `stats-${period.id}-apiPosts` }} />
            </StatGroup>
          </Panel>
        ) : null)}
      </Stack>
    </Panel>
  );
}
