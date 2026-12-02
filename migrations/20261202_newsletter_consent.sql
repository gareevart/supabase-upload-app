begin;

-- No historical address is silently treated as confirmed. Keep all records and group memberships.
alter table public.subscribe add column newsletter_consent_id uuid;
alter table public.sent_mails add column newsletter_delivery_claimed_at timestamptz;
create unique index subscribe_newsletter_consent_idx on public.subscribe (newsletter_consent_id) where newsletter_consent_id is not null;
create index subscribe_newsletter_email_idx on public.subscribe (lower(btrim(email)));

drop policy if exists "Allow any visitor to insert data" on public.subscribe;
drop policy if exists "Allow public subscription inserts" on public.subscribe;
drop policy if exists "Enable insert for all users" on public.subscribe;
drop policy if exists "Users can insert their own subscription" on public.subscribe;
drop policy if exists "Enable update for users based on user_id" on public.subscribe;
drop policy if exists "Users can update own subscriptions" on public.subscribe;
revoke insert, update, delete on public.subscribe from anon;
-- Management already uses authenticated server handlers or the service role.
revoke insert, update, delete on public.subscribe from authenticated;
grant select, insert, update, delete on public.subscribe to service_role;

create schema if not exists newsletter_private;
revoke all on schema newsletter_private from public, anon, authenticated;
grant usage on schema newsletter_private to service_role;

create table newsletter_private.requests (
  token_hash text primary key,
  email text not null,
  ip_hash text not null,
  requested_at timestamptz not null default now(),
  consumed_at timestamptz
);
alter table newsletter_private.requests enable row level security;
revoke all on newsletter_private.requests from public, anon, authenticated;
grant select, insert, update, delete on newsletter_private.requests to service_role;

create function public.newsletter_request(p_email text, p_ip_hash text, p_token_hash text)
returns boolean language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(907012, 0);
  perform pg_advisory_xact_lock(907013, hashtext(p_email));
  delete from newsletter_private.requests where token_hash in (
    select token_hash from newsletter_private.requests
    where requested_at <= now() - interval '24 hours' for update skip locked
  );
  if exists (
    select 1 from public.subscribe s
    where lower(btrim(s.email)) = p_email
      and s.newsletter_consent_id is not null and s.is_active and s.subscribe_status
  ) or exists (
    select 1 from newsletter_private.requests where email = p_email
      and requested_at > now() - interval '5 minutes'
  ) or (select count(*) from newsletter_private.requests where email = p_email) >= 3
    or (select count(*) from newsletter_private.requests
        where ip_hash = p_ip_hash and requested_at > now() - interval '1 hour') >= 10
    or (select count(*) from newsletter_private.requests
        where requested_at > now() - interval '1 hour') >= 50 then
    return false;
  end if;
  insert into newsletter_private.requests (token_hash, email, ip_hash)
  values (p_token_hash, p_email, p_ip_hash);
  return true;
end;
$$;

create function public.newsletter_confirm(p_token_hash text)
returns boolean language plpgsql set search_path = '' as $$
declare
  v_email text;
  v_subscriber_id uuid;
begin
  select email into v_email from newsletter_private.requests
  where token_hash = p_token_hash;
  if v_email is null then return false; end if;
  perform pg_advisory_xact_lock(907013, hashtext(v_email));
  update newsletter_private.requests set consumed_at = now()
  where token_hash = p_token_hash and consumed_at is null
    and requested_at > now() - interval '24 hours';
  if not found then return false; end if;
  -- Coalesce historical case variants without deleting records or changing their group links.
  select s.id into v_subscriber_id from public.subscribe s
    where lower(btrim(s.email)) = v_email
    order by (s.newsletter_consent_id is not null) desc, (s.email = v_email) desc, s.id
    limit 1;
  if v_subscriber_id is null then
    insert into public.subscribe (email, mail, is_active, subscribe_status, newsletter_consent_id)
      values (v_email, v_email, true, true, gen_random_uuid())
      returning id into v_subscriber_id;
  else
    update public.subscribe
      set is_active = true, subscribe_status = true, subscribed_at = now(),
        subscribe_started_date = now(), unsubscribed_at = null,
        newsletter_consent_id = gen_random_uuid()
      where id = v_subscriber_id;
  end if;
  -- Existing record activation does not fire the legacy INSERT trigger.
  insert into public.group_subscribers(group_id, subscriber_id)
    select id, v_subscriber_id from public.broadcast_groups where is_default
    on conflict (group_id, subscriber_id) do nothing;
  update newsletter_private.requests set consumed_at = now()
    where email = v_email and consumed_at is null;
  return true;
end;
$$;

create function public.newsletter_optout(p_email text, p_consent_id uuid)
returns boolean language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(907013, hashtext(p_email));
  if p_consent_id is not null and not exists (
    select 1 from public.subscribe
      where lower(btrim(email)) = p_email and newsletter_consent_id = p_consent_id
  ) then return false; end if;
  update public.subscribe set is_active = false, subscribe_status = false,
    unsubscribed_at = coalesce(unsubscribed_at, now())
    where lower(btrim(email)) = p_email;
  update newsletter_private.requests set consumed_at = now()
    where email = p_email and consumed_at is null;
  return true;
end;
$$;

create function public.newsletter_recipients(p_emails text[])
returns table(email text, consent_id uuid)
language sql stable set search_path = '' as $$
  select distinct on (lower(btrim(s.email))) lower(btrim(s.email)), s.newsletter_consent_id
  from public.subscribe s
  where lower(btrim(s.email)) = any(p_emails) and s.newsletter_consent_id is not null
    and s.is_active and s.subscribe_status
  order by lower(btrim(s.email)), s.id;
$$;

create function public.newsletter_unsubscribe(p_consent_id uuid)
returns boolean language plpgsql set search_path = '' as $$
declare v_email text;
begin
  select lower(btrim(email)) into v_email from public.subscribe
    where newsletter_consent_id = p_consent_id;
  if v_email is null then return false; end if;
  return public.newsletter_optout(v_email, p_consent_id);
end;
$$;

-- All functions are security invoker and never callable with a browser key.
revoke all on function public.newsletter_request(text,text,text), public.newsletter_confirm(text),
  public.newsletter_optout(text,uuid), public.newsletter_recipients(text[]),
  public.newsletter_unsubscribe(uuid) from public, anon, authenticated;
grant execute on function public.newsletter_request(text,text,text), public.newsletter_confirm(text),
  public.newsletter_optout(text,uuid), public.newsletter_recipients(text[]),
  public.newsletter_unsubscribe(uuid) to service_role;

commit;
