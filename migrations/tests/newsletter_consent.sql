-- Run only against a disposable Postgres database with the application schema
-- and 20261202_newsletter_consent.sql applied. The transaction rolls all fixtures back.
begin;

do $$
begin
  if has_table_privilege('anon', 'public.subscribe', 'INSERT')
    or has_table_privilege('authenticated', 'public.subscribe', 'UPDATE')
    or has_function_privilege('anon', 'public.newsletter_confirm(text)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.newsletter_recipients(text[])', 'EXECUTE')
  then raise exception 'browser has an unexpected newsletter write/read permission'; end if;
end $$;

set local role service_role;

do $$
declare
  address constant text := 'newsletter-regression@example.test';
  variant constant text := 'Newsletter-Regression@example.test';
  legacy constant text := 'newsletter-legacy@example.test';
  cid uuid;
begin
  insert into public.subscribe(email, mail, is_active, subscribe_status) values
    (legacy, legacy, true, true), (variant, variant, false, false);

  if exists (select from public.newsletter_recipients(array[legacy,address]))
  then raise exception 'unconfirmed addresses eligible for a broadcast'; end if;

  if not public.newsletter_request(address, 'ip1', 'regression-confirmation')
  then raise exception 'first request was throttled'; end if;
  if public.newsletter_request(address, 'ip2', 'regression-blocked-repeat')
  then raise exception 'repeat request should be throttled across IPs'; end if;
  if exists (select from public.newsletter_recipients(array[address]))
  then raise exception 'address eligible before confirmation'; end if;

  if not public.newsletter_confirm('regression-confirmation')
  then raise exception 'could not confirm'; end if;
  if public.newsletter_confirm('regression-confirmation')
  then raise exception 'token reused'; end if;
  select consent_id into strict cid from public.newsletter_recipients(array[address]);
  if (select count(*) from public.subscribe where lower(btrim(email)) = address) <> 1
  then raise exception 'confirmation created a second case variant'; end if;
  if not public.newsletter_unsubscribe(cid) or not public.newsletter_unsubscribe(cid)
  then raise exception 'unsubscribe should be idempotent'; end if;
  if exists (select from public.newsletter_recipients(array[address]))
  then raise exception 'unsubscribed address was eligible'; end if;

  update newsletter_private.requests set requested_at = now() - interval '6 minutes'
    where token_hash = 'regression-confirmation';
  if not public.newsletter_request(address, 'ip1', 'regression-reconfirmation')
    or not public.newsletter_confirm('regression-reconfirmation')
  then raise exception 'could not subscribe again'; end if;
  if public.newsletter_unsubscribe(cid)
  then raise exception 'old link applies to new consent'; end if;

  if not public.newsletter_request('expiry@example.test', 'ip1', 'regression-expired')
  then raise exception 'could not start expiry test'; end if;
  update newsletter_private.requests set requested_at = now() - interval '25 hours'
    where token_hash = 'regression-expired';
  if public.newsletter_confirm('regression-expired')
  then raise exception 'expired token confirmed'; end if;

  if not public.newsletter_request('cancel@example.test', 'ip1', 'regression-cancelled')
    or not public.newsletter_optout('cancel@example.test', null)
  then raise exception 'could not cancel a pending confirmation'; end if;
  if public.newsletter_confirm('regression-cancelled')
  then raise exception 'cancelled token confirmed'; end if;
end $$;

rollback;
