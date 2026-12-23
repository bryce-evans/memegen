-- Aggregate API history intentionally retains no user, token, query, or content.
alter table analytics_metadata
  add column api_tracking_started_at timestamptz not null default statement_timestamp();

create table api_analytics_events (
  kind text not null check (kind in ('token_created', 'search', 'post')),
  happened_at timestamptz not null default statement_timestamp()
);
create index api_analytics_events_happened_at on api_analytics_events (happened_at);

-- Serialize the retained-token backfill with issuance; revoked historical tokens
-- and integration activity before this migration cannot be reconstructed.
lock table api_access in share row exclusive mode;
insert into api_analytics_events (kind, happened_at)
  select 'token_created', created_at from api_access;

create function record_api_token_creation() returns trigger language plpgsql as $$
begin
  insert into api_analytics_events (kind, happened_at) values ('token_created', new.created_at);
  return new;
end;
$$;
create trigger api_access_analytics_created after insert on api_access
  for each row execute function record_api_token_creation();
