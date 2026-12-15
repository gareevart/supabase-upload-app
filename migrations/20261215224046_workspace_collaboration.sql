alter table public.workspace_project_backups
    add column collaboration jsonb
    check (collaboration is null or
        (jsonb_typeof(collaboration) = 'object' and octet_length(collaboration::text) < 351000));

-- The browser can receive an invalidation only for its own account. Clients
-- cannot send messages to these topics. File contents are never broadcast.
create policy "receive own workspace revision" on realtime.messages
    for select to authenticated using (
        extension = 'broadcast' and
        (select realtime.topic()) in (
            'workspace-file:' || (select auth.uid())::text || ':preview',
            'workspace-file:' || (select auth.uid())::text || ':production'
        )
    );

create function public.notify_workspace_collaboration() returns trigger
    language plpgsql security invoker set search_path = '' as $$
begin
    if new.revision is distinct from old.revision and
        (new.collaboration is not null or old.collaboration is not null) then
        perform realtime.send(
            jsonb_build_object('revision', new.revision),
            'changed',
            'workspace-file:' || new.user_id::text || ':' || new.environment,
            true
        );
    end if;
    return new;
end
$$;
revoke execute on function public.notify_workspace_collaboration() from public, anon, authenticated;
grant execute on function public.notify_workspace_collaboration() to service_role;
create trigger workspace_collaboration_revision after update of revision on public.workspace_project_backups
    for each row execute function public.notify_workspace_collaboration();
