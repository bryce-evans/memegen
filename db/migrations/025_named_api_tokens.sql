alter table api_access
  add column id uuid not null default gen_random_uuid(),
  add column name text not null default 'Existing token';

alter table api_access
  drop constraint api_access_pkey,
  add primary key (id),
  alter column name drop default;

create index api_access_user_id_idx on api_access (user_id);
