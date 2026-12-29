-- "default" is a pointer to the legacy row, never a second copy. Old and new
-- editors keep using the same file revision, even across a web rollback.
create table public.workspace_projects (
    user_id uuid not null references auth.users(id) on delete cascade,
    environment text not null check (environment in ('production', 'preview')),
    id text not null check (id = 'default' or id ~ '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'),
    name text check (length(name) between 1 and 80 and btrim(name) = name),
    kind text not null check (kind in ('react', 'html', 'other')),
    revision uuid not null,
    backup jsonb check (jsonb_typeof(backup) = 'object' and octet_length(backup::text) <= 4198400),
    collaboration jsonb check (jsonb_typeof(collaboration) = 'object' and octet_length(collaboration::text) < 351000),
    updated_at timestamptz not null default now(),
    deleted_at timestamptz,
    primary key (user_id, environment, id),
    check ((id = 'default' and backup is null and collaboration is null)
        or (id <> 'default' and backup is not null and name is not null))
);

alter table public.workspace_projects enable row level security;
revoke all on public.workspace_projects from public, anon, authenticated;
grant select, insert, update on public.workspace_projects to service_role;
create unique index workspace_project_active_name on public.workspace_projects
    (user_id, environment, lower(name)) where deleted_at is null;

create function public.workspace_legacy_kind(payload jsonb) returns text
    language sql immutable security invoker set search_path = '' as $$
    select case
      when bool_or(file->>'name' ~ '(^|/)package[.]json$' and file->>'content' ~ '"react"[[:space:]]*:') then 'react'
      when bool_or(file->>'name' ~* '[.]html?$') then 'html'
      else 'other' end
    from jsonb_array_elements(case when jsonb_typeof(payload#>'{workspace,files}') = 'array'
        then payload#>'{workspace,files}' else '[]'::jsonb end) as file
$$;
revoke execute on function public.workspace_legacy_kind(jsonb) from public, anon, authenticated;
grant execute on function public.workspace_legacy_kind(jsonb) to service_role;

create function public.track_first_workspace_project() returns trigger
    language plpgsql security invoker set search_path = '' as $$
begin
    insert into public.workspace_projects as p (user_id, environment, id, kind, revision, updated_at)
    values (new.user_id, new.environment, 'default', public.workspace_legacy_kind(new.backup), new.revision, new.updated_at)
    on conflict (user_id, environment, id) do update set
        kind = excluded.kind, revision = excluded.revision, updated_at = excluded.updated_at
        where p.deleted_at is null;
    if not found then
        raise exception 'Project has been removed' using errcode = '23505';
    end if;
    return new;
end
$$;
revoke execute on function public.track_first_workspace_project() from public, anon, authenticated;
grant execute on function public.track_first_workspace_project() to service_role;
create trigger track_first_workspace_project after insert or update on public.workspace_project_backups
    for each row execute function public.track_first_workspace_project();

create trigger workspace_project_collaboration after update on public.workspace_projects
    for each row when (new.id <> 'default') execute function public.notify_workspace_collaboration();

insert into public.workspace_projects (user_id, environment, id, kind, revision, updated_at)
select user_id, environment, 'default', public.workspace_legacy_kind(backup), revision, updated_at
from public.workspace_project_backups
on conflict (user_id, environment, id) do nothing;
