-- Public content grants cannot be interpreted as administrator credentials,
-- even by an older deployment or after an account's role changes.
create table public.gareev_mcp_reader_grants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  client_id text not null,
  consent_hash text not null unique,
  code_hash text unique,
  pkce_challenge text,
  code_expires_at timestamptz not null default now() + interval '3 minutes',
  access_hash text unique,
  access_expires_at timestamptz,
  refresh_hash text unique,
  expires_at timestamptz not null default now() + interval '30 days'
);
create index gareev_mcp_reader_user on public.gareev_mcp_reader_grants(user_id);
create index gareev_mcp_reader_expiry on public.gareev_mcp_reader_grants(expires_at);
alter table public.gareev_mcp_reader_grants enable row level security;
revoke all on public.gareev_mcp_reader_grants from public, anon, authenticated;
grant select, insert, update, delete on public.gareev_mcp_reader_grants to service_role;
