import type { DeploymentStats, DeploymentStatus } from "@memegen/shared";
import type { AuthProvider, Sql } from "@memegen/server-kit";
import { requireAdmin, type ApiApp } from "../access.ts";
import type { FeedbackConnector } from "../feedback.ts";
import type { TemplateSearch } from "../search.ts";

interface StatsRow {
  as_of: Date;
  login_tracking_started_at: Date;
  api_tracking_started_at: Date;
  periods: DeploymentStats["periods"];
}

export function register(
  app: ApiApp, sql: Sql, auth: AuthProvider, search: TemplateSearch | null, feedback: FeedbackConnector,
): void {
  // Capture only allowlisted labels, never provider names, destinations, or credentials.
  const storage = process.env.STORAGE_PROVIDER || "local";
  const status: DeploymentStatus = {
    mode: process.env.MODE === "dev" ? "dev" : "prod",
    authentication: auth.mode,
    storage: storage === "local" || storage === "s3" ? storage : "unknown",
    connections: [
      { id: "feedback", configured: feedback.enabled, required: true },
      { id: "flags", configured: feedback.enabled, required: true },
      { id: "search", configured: search !== null, required: false },
      // The proxy supports BYOK; it does not supply default agents or server credentials.
      { id: "aiAgent", configured: false, required: false },
      { id: "aiImage", configured: false, required: false },
    ],
  };
  app.get("/api/admin/status", (c) => {
    c.header("Cache-Control", "no-store");
    requireAdmin(c);
    return c.json(status);
  });

  app.get("/api/admin/analytics/summary", async (c) => {
    c.header("Cache-Control", "no-store");
    requireAdmin(c);
    // All windows and counts share one statement snapshot and one database clock value.
    // A timestamp cutoff excludes future records, including later on the current UTC day.
    const [row] = await sql<StatsRow[]>`
      with clock as (
        select statement_timestamp() as as_of
      ), bounds as (
        select as_of, (as_of at time zone 'UTC')::date as today from clock
      ), periods as (
        select v.id, v.position, v.first_day, b.today, b.as_of,
          v.first_day::timestamp at time zone 'UTC' as starts_at
        from bounds b cross join lateral (values
          ('day', 0, b.today), ('week', 1, b.today - 6),
          ('month', 2, b.today - 29), ('quarter', 3, b.today - 89), ('allTime', 4, null::date)
        ) as v(id, position, first_day)
      ), events as (
        select u.created_at as happened_at, 'user' as kind, null::uuid as user_id
          from users u where lower(u.username) <> 'memegen'
        union all
        select m.posted_at, 'post', null::uuid from memes m where m.posted_at is not null
        union all
        select t.created_at, 'template', null::uuid
          from templates t join users u on u.id = t.owner_id where lower(u.username) <> 'memegen'
        union all
        select l.date::timestamp at time zone 'UTC', 'login', l.user_id from daily_user_logins l
        union all
        select a.happened_at, 'api_' || a.kind, null::uuid from api_analytics_events a
      ), counts as (
        select p.id, p.position, p.first_day, p.today,
          count(*) filter (where e.kind = 'user') as users,
          count(distinct e.user_id) filter (where e.kind = 'login') as logins,
          count(*) filter (where e.kind = 'post') as posts,
          count(*) filter (where e.kind = 'template') as templates,
          count(*) filter (where e.kind = 'api_token_created') as api_tokens_created,
          count(*) filter (where e.kind = 'api_search') as api_searches,
          count(*) filter (where e.kind = 'api_post') as api_posts
        from periods p left join events e on e.happened_at <= p.as_of
          and (p.starts_at is null or e.happened_at >= p.starts_at)
        group by p.id, p.position, p.first_day, p.today
      )
      select b.as_of, metadata.login_tracking_started_at, metadata.api_tracking_started_at,
        (select json_agg(json_build_object(
          'id', id, 'from', first_day::text, 'to', today::text,
          'users', users, 'uniqueLogins', logins, 'posts', posts, 'templates', templates,
          'apiTokensCreated', api_tokens_created, 'apiSearches', api_searches, 'apiPosts', api_posts
        ) order by position) from counts) as periods
      from bounds b cross join analytics_metadata metadata`;
    return c.json({
      timezone: "UTC", asOf: row!.as_of.toISOString(),
      loginTrackingStartedAt: row!.login_tracking_started_at.toISOString(),
      apiTrackingStartedAt: row!.api_tracking_started_at.toISOString(),
      periods: row!.periods,
    } satisfies DeploymentStats);
  });
}
