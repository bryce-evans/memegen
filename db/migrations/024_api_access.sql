-- Integration credentials outlive browser sessions; only their SHA-256 hashes are stored.
create table api_access (
  user_id uuid primary key references users(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now()
);
