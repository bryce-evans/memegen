import { useState } from "react";
import type { DeploymentStats } from "@memegen/shared";
import { Button, EmptyState, PageHeader, Panel, Spinner, Stack, Stat, StatGroup, Text } from "@memegen/ui";
import { request } from "../api.ts";
import { useUser } from "../auth.tsx";
import { ErrorView } from "../components/common.tsx";
import { useAsync } from "../useAsync.ts";

const PERIOD_LABELS: Record<DeploymentStats["periods"][number]["id"], string> = {
  day: "Today",
  week: "Last 7 days",
  month: "Last 30 days",
  allTime: "All time",
};

export function AnalyticsPage() {
  const user = useUser();
  if (!user.isAdmin) {
    return (
      <Stack data-testid="stats-page" aria-busy={false}>
        <PageHeader title="Deployment analytics" />
        <EmptyState data-testid="stats-forbidden" title="Admin access required" description="Only administrators can view deployment statistics." />
      </Stack>
    );
  }
  return <AdminStats key={user.id} />;
}

function AdminStats() {
  const [attempt, setAttempt] = useState(0);
  const { data, error, loading } = useAsync(String(attempt), () =>
    request<DeploymentStats>("/api/admin/analytics/summary", { cache: "no-store" }),
  );
  return (
    <Stack className="deployment-page" data-testid="stats-page" aria-busy={loading}>
      <PageHeader title="Deployment analytics" />
      <Text tone="muted">UTC calendar days: the last 7 and 30 days both include today. Today is still in progress.</Text>
      {loading ? <Spinner data-testid="stats-loading" label="Loading deployment statistics…" /> : error !== null ? (
        <Stack>
          <ErrorView error={error} testId="stats-error" />
          <Button data-testid="stats-retry" onClick={() => setAttempt((value) => value + 1)}>Retry</Button>
        </Stack>
      ) : data ? (
        <>
          <Text size="sm" tone="muted" data-testid="stats-as-of">As of {data.asOf} (UTC)</Text>
          {data.periods.map((period) => (
            <Panel key={period.id} heading={PERIOD_LABELS[period.id]} data-testid={`stats-period-${period.id}`}>
              <Text size="sm" tone="muted">{period.from ? `${period.from} – ${period.to}` : `All time through ${period.to}`} (UTC)</Text>
              <StatGroup className="deployment-metrics">
                <Stat label={period.id === "allTime" ? "All-time users" : "New users"} value={period.users} valueProps={{ "data-testid": `stats-${period.id}-users` }} />
                <Stat label="Unique sign-ins" value={period.uniqueLogins} valueProps={{ "data-testid": `stats-${period.id}-uniqueLogins` }} />
                <Stat label="Posts" value={period.posts} valueProps={{ "data-testid": `stats-${period.id}-posts` }} />
                <Stat label="Templates" value={period.templates} valueProps={{ "data-testid": `stats-${period.id}-templates` }} />
              </StatGroup>
            </Panel>
          ))}
          <Panel heading="How these counts work">
            <Stack gap="sm">
              <Text size="sm" tone="muted" data-testid="stats-tracking-note">
                Unique sign-ins count distinct users across each entire window, not a sum of daily counts. Only successful sign-ins count;
                session checks and page views do not. This is not daily active users (DAU).
                Tracking began {data.loginTrackingStartedAt} (UTC). Earlier sign-ins were not tracked, including in All time;
                the first tracked day and today may be partial.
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
        </>
      ) : null}
    </Stack>
  );
}
