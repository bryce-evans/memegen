import type { DeploymentStats } from "@memegen/shared";
import type { Sql } from "@memegen/server-kit";
import { requireAdmin, type ApiApp } from "../access.ts";

interface StatsRow {
  as_of: Date;
  login_tracking_started_at: Date;
  periods: DeploymentStats["periods"];
}

export function register(app: ApiApp, sql: Sql): void {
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
          ('month', 2, b.today - 29), ('allTime', 3, null::date)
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
      ), counts as (
        select p.id, p.position, p.first_day, p.today,
          count(*) filter (where e.kind = 'user') as users,
          count(distinct e.user_id) filter (where e.kind = 'login') as logins,
          count(*) filter (where e.kind = 'post') as posts,
          count(*) filter (where e.kind = 'template') as templates
        from periods p left join events e on e.happened_at <= p.as_of
          and (p.starts_at is null or e.happened_at >= p.starts_at)
        group by p.id, p.position, p.first_day, p.today
      )
      select b.as_of, metadata.login_tracking_started_at,
        (select json_agg(json_build_object(
          'id', id, 'from', first_day::text, 'to', today::text,
          'users', users, 'uniqueLogins', logins, 'posts', posts, 'templates', templates
        ) order by position) from counts) as periods
      from bounds b cross join analytics_metadata metadata`;
    return c.json({
      timezone: "UTC", asOf: row!.as_of.toISOString(),
      loginTrackingStartedAt: row!.login_tracking_started_at.toISOString(),
      periods: row!.periods,
    } satisfies DeploymentStats);
  });
}
