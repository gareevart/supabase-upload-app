-- Access via the cookie-authenticated Workspace route only.
create table public.workspace_project_backups (
    user_id uuid not null references auth.users(id) on delete cascade,
    environment text not null check (environment in ('production', 'preview')),
    revision uuid not null,
    backup jsonb not null check (jsonb_typeof(backup) = 'object' and octet_length(backup::text) <= 4198400),
    updated_at timestamptz not null default now(),
    primary key (user_id, environment)
);

alter table public.workspace_project_backups enable row level security;
revoke all on table public.workspace_project_backups from public, anon, authenticated;
grant select, insert, update on table public.workspace_project_backups to service_role;
