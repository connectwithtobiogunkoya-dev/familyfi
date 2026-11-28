-- FamilyFi: the limit on refused webhook requests (Slice 7, migration 7)
--
-- It needs every migration up to and including
-- 20261128130100_payment_reconciliation_grants.sql to have been run first.
--
-- The webhook refuses a request that is unsigned, wrongly signed, outside
-- the time window or not in the expected form. Each refusal is one row in
-- payment_webhook_rejections, under a fingerprint of the sender's address
-- (the same HMAC fingerprint sign-in uses; never the address itself). A
-- sender with too many refusals in 15 minutes is answered 429 before
-- anything else is checked (docs/slice-7-plan.md, sections F and L).
--
-- Two functions:
--   * check_webhook_sender      is this sender over the limit? (read only)
--   * record_webhook_rejection  record one refusal, and say whether the
--                               sender is now over the limit
--
-- The 15 minutes is written here, as the sign-in limits write theirs; the
-- maximum (the plan's 30) is passed in. Neither function touches a gw_
-- table. The only rows ever deleted are refusals older than 7 days, as
-- auth_attempts are cleared (the table's own rule refuses anything
-- younger).
--
-- The lock: 42074, per sender (pg_advisory_xact_lock(42074,
-- hashtext(visitor_hash))). Numbers already used elsewhere: 42071 (a
-- visitor, for sign-in and joining), 4207100 (sign-up totals), 42072 (a
-- household's invites), 42073 (a household's payments).


-- ---------------------------------------------------------------------
-- check_webhook_sender
-- ---------------------------------------------------------------------

-- check_webhook_sender: is this sender over the limit?
--
-- What it is given:
--   p_visitor_hash  the sender's fingerprint: 64 lowercase hex characters
--   p_max_refused   the most refusals one sender may have in 15 minutes
--
-- It counts the sender's refusals in the last 15 minutes. At or above the
-- maximum is over the limit. Read only: it adds, changes and removes
-- nothing.
--
-- What it gives back: {"status": "allowed"} or {"status": "over_limit"}
--
-- Refusals (at the start of the message, before the colon):
--   bad_request  the fingerprint or the maximum is not in the expected form
create function public.check_webhook_sender(
  p_visitor_hash text,
  p_max_refused integer
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_count bigint;
begin
  if p_visitor_hash is null or p_visitor_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'bad_request: The sender fingerprint is not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;
  if p_max_refused is null or p_max_refused < 0 then
    raise exception 'bad_request: The limit is not a whole number of 0 or more.'
      using errcode = 'invalid_parameter_value';
  end if;

  select count(*) into v_count
  from public.payment_webhook_rejections r
  where r.visitor_hash = p_visitor_hash
    and r.created_at > now() - interval '15 minutes';

  if v_count >= p_max_refused then
    return jsonb_build_object('status', 'over_limit');
  end if;
  return jsonb_build_object('status', 'allowed');
end;
$$;


-- ---------------------------------------------------------------------
-- record_webhook_rejection
-- ---------------------------------------------------------------------

-- record_webhook_rejection: records one refused request.
--
-- What it is given:
--   p_visitor_hash  the sender's fingerprint: 64 lowercase hex characters
--   p_reason        missing_signature, bad_signature, outside_window or
--                   malformed
--   p_max_refused   the most refusals one sender may have in 15 minutes
--
-- In this order: the values are checked; the sender's lock is taken (so
-- two refusals from one sender at the same moment are counted one after
-- the other); refusals older than 7 days are cleared, as auth_attempts
-- are; the refusal is recorded; then the sender's refusals in the last 15
-- minutes, this one included, are counted. At or above the maximum is over
-- the limit, the same rule as check_webhook_sender.
--
-- What it gives back: {"status": "recorded", "over_limit": true | false}
--
-- Refusals (at the start of the message, before the colon):
--   bad_request  the fingerprint, reason or maximum is not in the expected
--                form
create function public.record_webhook_rejection(
  p_visitor_hash text,
  p_reason text,
  p_max_refused integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count bigint;
begin
  if p_visitor_hash is null or p_visitor_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'bad_request: The sender fingerprint is not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;
  if p_reason is null
     or p_reason not in ('missing_signature', 'bad_signature', 'outside_window', 'malformed') then
    raise exception 'bad_request: The reason is not one of the four allowed.'
      using errcode = 'invalid_parameter_value';
  end if;
  if p_max_refused is null or p_max_refused < 0 then
    raise exception 'bad_request: The limit is not a whole number of 0 or more.'
      using errcode = 'invalid_parameter_value';
  end if;

  -- One refusal at a time for this sender.
  perform pg_advisory_xact_lock(42074, hashtext(p_visitor_hash));

  -- Refusals older than 7 days are no longer needed (the limit looks back
  -- 15 minutes); the table's own rule refuses clearing anything younger.
  delete from public.payment_webhook_rejections r
  where r.created_at < now() - interval '7 days';

  insert into public.payment_webhook_rejections (visitor_hash, reason)
  values (p_visitor_hash, p_reason);

  select count(*) into v_count
  from public.payment_webhook_rejections r
  where r.visitor_hash = p_visitor_hash
    and r.created_at > now() - interval '15 minutes';

  return jsonb_build_object(
    'status', 'recorded',
    'over_limit', v_count >= p_max_refused
  );
end;
$$;
