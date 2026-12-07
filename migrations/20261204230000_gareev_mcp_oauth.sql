-- Dedicated opaque MCP credentials. No table or RPC privileges for browser clients.
create table public.gareev_mcp_grants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  client_id text not null,
  consent_hash text not null unique,
  pkce_challenge text,
  code_hash text unique,
  code_expires_at timestamptz not null default now() + interval '3 minutes',
  access_hash text unique,
  access_expires_at timestamptz,
  refresh_hash text unique,
  expires_at timestamptz not null default now() + interval '30 days'
);

alter table public.gareev_mcp_grants enable row level security;
revoke all on public.gareev_mcp_grants from public, anon, authenticated;
grant select, insert, update, delete on public.gareev_mcp_grants to service_role;

-- Check and consume an authorization code or refresh token in one atomic update.
create function public.rotate_gareev_mcp_grant(
  p_client text, p_old_hash text, p_challenge text, p_access_hash text, p_refresh_hash text
) returns boolean
language sql volatile security invoker set search_path = ''
as $$
  with rotated as (
    update public.gareev_mcp_grants g
       set code_hash = null, pkce_challenge = null, access_hash = p_access_hash,
           access_expires_at = statement_timestamp() + interval '10 minutes',
           refresh_hash = p_refresh_hash
     where g.client_id = p_client and g.expires_at > statement_timestamp()
       and ((p_challenge is not null and g.code_hash = p_old_hash and g.pkce_challenge = p_challenge
              and g.code_expires_at > statement_timestamp())
         or (p_challenge is null and g.refresh_hash = p_old_hash))
       and exists (select 1 from public.user_roles r where r.user_id = g.user_id and r.role = 'admin')
    returning 1
  )
  select exists (select 1 from rotated);
$$;
revoke all on function public.rotate_gareev_mcp_grant(text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.rotate_gareev_mcp_grant(text,text,text,text,text) to service_role;

create function public.revoke_gareev_mcp_grant(p_client text, p_hash text) returns void
language sql volatile security invoker set search_path = ''
as $$
  delete from public.gareev_mcp_grants
   where client_id = p_client and (access_hash = p_hash or refresh_hash = p_hash);
$$;
revoke all on function public.revoke_gareev_mcp_grant(text,text) from public, anon, authenticated;
grant execute on function public.revoke_gareev_mcp_grant(text,text) to service_role;
