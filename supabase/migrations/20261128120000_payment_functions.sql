-- FamilyFi: the payment functions (Slice 7, migration 3)
--
-- This file adds FamilyFi's side of paying through the simulated payment
-- company:
--   * create_payment_intent     start a payment for a member's household
--   * attach_gateway_payment    record the payment company's id for it
--   * settle_payment            the webhook's one save: record the message,
--                               then book the money or park it as held
--   * release_held_payment      try a held payment again (SQL editor only)
--   * expire_pending_payments   turn old pending payments into abandoned
-- and two private helpers that only settle_payment and
-- release_held_payment use (no role is given the right to call them).
--
-- It needs every earlier migration to have been run first, including
-- 20261127160000_payment_tables.sql and the made-by migration
-- (post_transaction_by).
--
-- It runs in an ordinary Postgres: no extensions are used. Who may call
-- these functions is set in 20261128120100_payment_functions_grants.sql
-- (Supabase only).
--
-- RULES FOR EVERY FUNCTION HERE
--   * None takes a household id. A function acting for a person takes the
--     person's id, and the household is found from their membership.
--     settle_payment and release_held_payment find the household from the
--     payment itself.
--   * None reads or writes any gw_ table: those belong to the payment
--     company.
--   * None deletes anything.
--   * Every limit arrives as a number argument; none is written in here.
--     ("In 24 hours" is what "per day" means, as for the sign-up and
--     invite limits; the number of payments allowed in it is passed in.)
--   * The ledger key is always built here as 'pay:' || reference. It is
--     never read from payment_intents.ledger_key in a trigger (a stored
--     generated column is not yet available to a BEFORE trigger).
--   * Every booking happens in the same save as the payment's own update:
--     if anything fails, both are thrown away together.
--
-- THE LOCKS (advisory locks, each let go when its save ends)
--   42073, <household>   one payment change at a time for a household
--                        (new in this file)
--   settle_payment and release_held_payment lock the payment's row first,
--   then the household; create_payment_intent takes only the household
--   lock and never waits for a payment's row. post_transaction then takes
--   its own account locks, after the household lock. No function takes
--   these in another order, so two saves can never wait for each other
--   for ever.


-- ---------------------------------------------------------------------
-- PRIVATE HELPERS
-- ---------------------------------------------------------------------

-- payment_household_balance: what the household's wallet and pots hold
-- together, in kobo, from the ledger entries. The bank account is not
-- counted. Read only.
create function public.payment_household_balance(p_household_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(e.amount_kobo), 0)::bigint
  from public.entries e
  join public.accounts a on a.id = e.account_id
  where a.household_id = p_household_id
    and a.kind in ('wallet', 'pot');
$$;

-- payment_book_or_hold: for a payment whose amount has already been
-- checked, either books it or parks it as held. The caller must already
-- hold the payment's row lock and its household lock.
--   writes off                    -> held, reason writes_off
--   would pass the ceiling        -> held, reason ceiling
--   otherwise                     -> booked: bank to wallet, through
--                                    post_transaction_by, with the member
--                                    who started it as maker and the key
--                                    'pay:' || reference; then succeeded
-- Gives back 'settled' or 'held'.
--
-- The entries are exactly those today's instant Add money posts: the
-- household's bank account down by the amount, its wallet up by the same
-- amount, each a JSON whole number, described "Add money to the wallet".
create function public.payment_book_or_hold(
  p_payment_id uuid,
  p_writes_enabled boolean,
  p_ceiling_kobo bigint
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_household_id uuid;
  v_created_by uuid;
  v_reference text;
  v_amount bigint;
  v_bank_id uuid;
  v_wallet_id uuid;
  v_count integer;
  v_result jsonb;
begin
  select p.household_id, p.created_by, p.reference, p.amount_kobo
    into v_household_id, v_created_by, v_reference, v_amount
  from public.payment_intents p
  where p.id = p_payment_id;

  -- Money movement switched off: the money is safe, but not booked yet.
  if p_writes_enabled is distinct from true then
    update public.payment_intents p
    set status = 'held',
        held_reason = 'writes_off',
        held_at = coalesce(p.held_at, now())
    where p.id = p_payment_id;
    return 'held';
  end if;

  -- The ceiling: what the wallet and pots hold now, plus this payment.
  if public.payment_household_balance(v_household_id) + v_amount > p_ceiling_kobo then
    update public.payment_intents p
    set status = 'held',
        held_reason = 'ceiling',
        held_at = coalesce(p.held_at, now())
    where p.id = p_payment_id;
    return 'held';
  end if;

  -- The household's one bank account and one wallet. Anything else is a
  -- broken household: refuse, so the whole save (and the event) is thrown
  -- away and the payment company tries again later.
  select count(*), min(a.id::text)::uuid into v_count, v_bank_id
  from public.accounts a
  where a.household_id = v_household_id and a.kind = 'bank_source';
  if v_count <> 1 then
    raise exception 'bad_state: The household does not have exactly one bank account.'
      using errcode = 'invalid_parameter_value';
  end if;

  select count(*), min(a.id::text)::uuid into v_count, v_wallet_id
  from public.accounts a
  where a.household_id = v_household_id and a.kind = 'wallet';
  if v_count <> 1 then
    raise exception 'bad_state: The household does not have exactly one wallet.'
      using errcode = 'invalid_parameter_value';
  end if;

  -- Book it. post_transaction_by records the maker and applies every
  -- ledger rule; the key 'pay:' || reference means it can never be booked
  -- twice.
  v_result := public.post_transaction_by(
    v_household_id,
    'Add money to the wallet',
    'pay:' || v_reference,
    jsonb_build_array(
      jsonb_build_object('account_id', v_bank_id, 'amount_kobo', -v_amount),
      jsonb_build_object('account_id', v_wallet_id, 'amount_kobo', v_amount)
    ),
    v_created_by
  );

  update public.payment_intents p
  set status = 'succeeded',
      succeeded_at = now(),
      transaction_id = (v_result ->> 'transaction_id')::uuid
  where p.id = p_payment_id;

  return 'settled';
end;
$$;


-- ---------------------------------------------------------------------
-- STARTING A PAYMENT
-- ---------------------------------------------------------------------

-- create_payment_intent: a member starts a payment into their
-- household's wallet.
--
-- What it is given:
--   p_customer_id            the member, from their session
--   p_amount_kobo            how much, in whole kobo
--   p_reference              the new reference the server made
--   p_ceiling_kobo           the household ceiling
--   p_max_per_payment_kobo   the most one payment may be
--   p_max_attempts_per_day   payments one household may start in 24 hours
--   p_max_pending            payments one household may have waiting
--   p_expire_after_hours     how old a waiting payment of this household
--                            must be to be turned into abandoned first
--
-- In this order: the values are checked; the household is found from the
-- member's own membership; the household lock is taken; this household's
-- own pending payments older than p_expire_after_hours become abandoned
-- (one update, in the same save); then the limits and the ceiling are
-- checked, and the payment is added as pending. Other households'
-- payments are never touched. A refusal after the expiry throws the
-- expiry away too, as it is part of the same save.
--
-- A stale payment whose row a webhook is settling at that moment is
-- skipped (skip locked), not waited for: settle_payment locks the row
-- before the household, so waiting here would deadlock. That payment is
-- being settled, so it stops being pending when that save ends.
--
-- The ceiling check counts what the wallet and pots hold now, plus every
-- other pending payment, plus this one, so two open payments cannot
-- together go over it. (It is checked again when the money arrives.)
--
-- What it gives back: {"reference": "fp_...", "amount_kobo": <amount>}
--
-- Refusals (at the start of the message, before the colon):
--   bad_request       a value is missing or not in the expected form, or
--                     the amount is not between 1 kobo and the maximum
--   not_member        the person belongs to no household
--   limit_attempts    the household started too many payments in 24 hours
--   too_many_pending  the household has too many payments waiting
--   ceiling           the payment would take the household over the ceiling
create function public.create_payment_intent(
  p_customer_id uuid,
  p_amount_kobo bigint,
  p_reference text,
  p_ceiling_kobo bigint,
  p_max_per_payment_kobo bigint,
  p_max_attempts_per_day integer,
  p_max_pending integer,
  p_expire_after_hours integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_household_id uuid;
  v_count bigint;
  v_pending_total bigint;
begin
  if p_customer_id is null
     or p_reference is null or p_reference !~ '^fp_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$' then
    raise exception 'bad_request: A value made by the server is not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;

  if p_ceiling_kobo is null or p_ceiling_kobo < 0
     or p_max_per_payment_kobo is null or p_max_per_payment_kobo < 1
     or p_max_attempts_per_day is null or p_max_attempts_per_day < 0
     or p_max_pending is null or p_max_pending < 0
     or p_expire_after_hours is null or p_expire_after_hours < 0 then
    raise exception 'bad_request: A limit is not a whole number in the allowed range.'
      using errcode = 'invalid_parameter_value';
  end if;

  if p_amount_kobo is null or p_amount_kobo < 1 or p_amount_kobo > p_max_per_payment_kobo then
    raise exception 'bad_request: The amount is not between 1 kobo and the most one payment may be.'
      using errcode = 'invalid_parameter_value';
  end if;

  -- The member's own household.
  select m.household_id into v_household_id
  from public.household_members m
  where m.customer_id = p_customer_id;

  if v_household_id is null then
    raise exception 'not_member: The person belongs to no household.'
      using errcode = 'insufficient_privilege';
  end if;

  -- One payment change at a time for this household.
  perform pg_advisory_xact_lock(42073, hashtext(v_household_id::text));

  -- This household's own stale waiting payments stop blocking new ones.
  update public.payment_intents p
  set status = 'abandoned',
      abandoned_at = now()
  where p.id in (
    select s.id
    from public.payment_intents s
    where s.household_id = v_household_id
      and s.status = 'pending'
      and s.created_at < now() - make_interval(hours => p_expire_after_hours)
    for update skip locked
  );

  select count(*) into v_count
  from public.payment_intents p
  where p.household_id = v_household_id
    and p.created_at > now() - interval '24 hours';
  if v_count >= p_max_attempts_per_day then
    raise exception 'limit_attempts: This household has started too many payments in the last 24 hours.'
      using errcode = 'program_limit_exceeded';
  end if;

  select count(*), coalesce(sum(p.amount_kobo), 0) into v_count, v_pending_total
  from public.payment_intents p
  where p.household_id = v_household_id
    and p.status = 'pending';
  if v_count >= p_max_pending then
    raise exception 'too_many_pending: This household already has too many payments waiting.'
      using errcode = 'program_limit_exceeded';
  end if;

  if public.payment_household_balance(v_household_id) + v_pending_total + p_amount_kobo > p_ceiling_kobo then
    raise exception 'ceiling: This payment would take the household over its ceiling.'
      using errcode = 'program_limit_exceeded';
  end if;

  -- The payment's own rules check it starts as pending and that the member
  -- belongs to the household.
  insert into public.payment_intents (reference, household_id, created_by, amount_kobo)
  values (p_reference, v_household_id, p_customer_id, p_amount_kobo);

  return jsonb_build_object(
    'reference', p_reference,
    'amount_kobo', p_amount_kobo
  );
end;
$$;


-- ---------------------------------------------------------------------
-- RECORDING THE PAYMENT COMPANY'S ID
-- ---------------------------------------------------------------------

-- attach_gateway_payment: records the payment company's own id for a
-- payment, once its checkout has been created.
--   p_customer_id         the member, from their session
--   p_reference           the payment
--   p_gateway_payment_id  the payment company's id for it
--
-- What it gives back:
--   {"status": "attached"}   the id is now recorded
--   {"status": "unchanged"}  the same id was already recorded: a harmless
--                            repeat
--
-- Refusals (at the start of the message, before the colon):
--   bad_request         a value is missing or not in the expected form
--   not_found           no such payment in this person's household
--   not_pending         the payment is no longer pending, and has no id
--   gateway_id_differs  the payment already has a different id
create function public.attach_gateway_payment(
  p_customer_id uuid,
  p_reference text,
  p_gateway_payment_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment_id uuid;
  v_status text;
  v_existing text;
begin
  if p_customer_id is null
     or p_reference is null or p_reference !~ '^fp_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$'
     or p_gateway_payment_id is null or char_length(p_gateway_payment_id) not between 1 and 100 then
    raise exception 'bad_request: A value made by the server is not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;

  -- The payment, only if it belongs to this person's own household.
  select p.id, p.status, p.gateway_payment_id
    into v_payment_id, v_status, v_existing
  from public.payment_intents p
  join public.household_members m
    on m.household_id = p.household_id
   and m.customer_id = p_customer_id
  where p.reference = p_reference
  for update of p;

  if v_payment_id is null then
    raise exception 'not_found: That payment was not found for this person.'
      using errcode = 'no_data_found';
  end if;

  if v_existing is not null then
    if v_existing = p_gateway_payment_id then
      return jsonb_build_object('status', 'unchanged');
    end if;
    raise exception 'gateway_id_differs: That payment already has a different payment company id.'
      using errcode = 'unique_violation';
  end if;

  if v_status <> 'pending' then
    raise exception 'not_pending: That payment is no longer pending.'
      using errcode = 'restrict_violation';
  end if;

  update public.payment_intents p
  set gateway_payment_id = p_gateway_payment_id
  where p.id = v_payment_id;

  return jsonb_build_object('status', 'attached');
end;
$$;


-- ---------------------------------------------------------------------
-- THE WEBHOOK'S ONE SAVE
-- ---------------------------------------------------------------------

-- settle_payment: called by FamilyFi's webhook, only after the message's
-- signature has been checked. In ONE save:
--   1. The message is recorded as received. If its event id was seen
--      before: {"status": "duplicate"}, and nothing else changes.
--   2. The payment is found by its reference and its row locked. None:
--      the message's outcome is recorded as unknown_reference, and
--      {"status": "unknown_reference"}.
--   3. The household lock is taken (42073).
--   4. The message is applied, by its type and the payment's status:
--
--      payment.succeeded:
--        pending, abandoned or failed  -> the amount and currency must
--             match FamilyFi's own record exactly (otherwise held,
--             amount_mismatch); then writes on (otherwise held,
--             writes_off); then within the ceiling (otherwise held,
--             ceiling); then booked, and succeeded. A late success on an
--             abandoned or failed payment is still taken: money that
--             arrived is never lost.
--        succeeded or held  -> ignored: never booked twice
--      payment.failed:
--        pending or abandoned  -> failed
--        failed, succeeded or held  -> ignored; a booking is never undone
--
--   5. The message's outcome is recorded, and given back:
--      {"status": "settled" | "held" | "failed" | "ignored"}
--
-- What it is given:
--   p_event_id, p_event_type, p_reference, p_amount_kobo, p_currency
--                     the five fields of the signed message
--   p_writes_enabled  FamilyFi's money movement switch, read by the app
--   p_ceiling_kobo    the household ceiling
-- Who the money is for, who started it and how much it is for come only
-- from FamilyFi's own payment record, never from the message.
--
-- Outcomes are given back, never raised, so the message's row is always
-- kept. Only a value that is not in the expected form is refused
-- (bad_request); and if the ledger itself refuses a booking, the whole
-- save, the message's row included, is thrown away, so nothing is
-- half-done and the payment company can try again.
create function public.settle_payment(
  p_event_id text,
  p_event_type text,
  p_reference text,
  p_amount_kobo bigint,
  p_currency text,
  p_writes_enabled boolean,
  p_ceiling_kobo bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event_row bigint;
  v_payment_id uuid;
  v_household_id uuid;
  v_status text;
  v_amount bigint;
  v_currency text;
  v_outcome text;
begin
  if p_event_id is null or p_event_id !~ '^evt_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$'
     or p_event_type is null or p_event_type not in ('payment.succeeded', 'payment.failed')
     or p_reference is null or p_reference !~ '^fp_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$'
     or p_amount_kobo is null
     or p_currency is null
     or p_writes_enabled is null
     or p_ceiling_kobo is null or p_ceiling_kobo < 0 then
    raise exception 'bad_request: A value is not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;

  -- 1. Record the message. A second delivery of the same message adds
  --    nothing here, and so changes nothing at all.
  insert into public.payment_webhook_events (event_id, reference, type)
  values (p_event_id, p_reference, p_event_type)
  on conflict (event_id) do nothing
  returning id into v_event_row;

  if v_event_row is null then
    return jsonb_build_object('status', 'duplicate');
  end if;

  -- 2. The payment, its row locked.
  select p.id, p.household_id
    into v_payment_id, v_household_id
  from public.payment_intents p
  where p.reference = p_reference
  for update;

  if v_payment_id is null then
    update public.payment_webhook_events w
    set outcome = 'unknown_reference'
    where w.id = v_event_row;
    return jsonb_build_object('status', 'unknown_reference');
  end if;

  -- 3. One payment change at a time for this household.
  perform pg_advisory_xact_lock(42073, hashtext(v_household_id::text));

  select p.status, p.amount_kobo, p.currency
    into v_status, v_amount, v_currency
  from public.payment_intents p
  where p.id = v_payment_id;

  -- 4. Apply the message.
  if p_event_type = 'payment.succeeded' then
    if v_status in ('succeeded', 'held') then
      v_outcome := 'ignored';
    elsif p_amount_kobo <> v_amount or p_currency <> v_currency then
      update public.payment_intents p
      set status = 'held',
          held_reason = 'amount_mismatch',
          held_at = coalesce(p.held_at, now())
      where p.id = v_payment_id;
      v_outcome := 'held';
    else
      v_outcome := public.payment_book_or_hold(v_payment_id, p_writes_enabled, p_ceiling_kobo);
    end if;
  else
    if v_status in ('pending', 'abandoned') then
      update public.payment_intents p
      set status = 'failed',
          failed_at = now()
      where p.id = v_payment_id;
      v_outcome := 'failed';
    else
      v_outcome := 'ignored';
    end if;
  end if;

  -- 5. Record what was done.
  update public.payment_webhook_events w
  set outcome = v_outcome,
      payment_id = v_payment_id
  where w.id = v_event_row;

  return jsonb_build_object('status', v_outcome);
end;
$$;


-- ---------------------------------------------------------------------
-- RELEASING A HELD PAYMENT (SQL EDITOR ONLY)
-- ---------------------------------------------------------------------

-- release_held_payment: tries a held payment again, with the same checks
-- as settle_payment. Run by hand from the SQL editor; the app never calls
-- it.
--   p_reference       the payment
--   p_writes_enabled  whether money movement is on now
--   p_ceiling_kobo    the household ceiling
--
-- What it gives back:
--   {"status": "settled"}            booked now, and succeeded
--   {"status": "held"}               still blocked; the reason is updated
--                                    to what blocks it now
--   {"status": "not_held"}           the payment is not held
--   {"status": "unknown_reference"}  no such payment
-- A payment held because the amount did not match is never booked here:
-- it needs a person to look, so it stays held and gives back "held".
-- Only a value that is not in the expected form is refused (bad_request).
create function public.release_held_payment(
  p_reference text,
  p_writes_enabled boolean,
  p_ceiling_kobo bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment_id uuid;
  v_household_id uuid;
  v_status text;
  v_reason text;
begin
  if p_reference is null or p_reference !~ '^fp_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$'
     or p_writes_enabled is null
     or p_ceiling_kobo is null or p_ceiling_kobo < 0 then
    raise exception 'bad_request: A value is not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;

  select p.id, p.household_id
    into v_payment_id, v_household_id
  from public.payment_intents p
  where p.reference = p_reference
  for update;

  if v_payment_id is null then
    return jsonb_build_object('status', 'unknown_reference');
  end if;

  perform pg_advisory_xact_lock(42073, hashtext(v_household_id::text));

  select p.status, p.held_reason into v_status, v_reason
  from public.payment_intents p
  where p.id = v_payment_id;

  if v_status <> 'held' then
    return jsonb_build_object('status', 'not_held');
  end if;

  if v_reason = 'amount_mismatch' then
    return jsonb_build_object('status', 'held');
  end if;

  return jsonb_build_object('status', public.payment_book_or_hold(v_payment_id, p_writes_enabled, p_ceiling_kobo));
end;
$$;


-- ---------------------------------------------------------------------
-- EXPIRING OLD PENDING PAYMENTS
-- ---------------------------------------------------------------------

-- expire_pending_payments: turns every pending payment older than the
-- given number of hours into abandoned, and gives back how many. The plan
-- uses 24. Called by the return page and the reconciliation report, so no
-- scheduler is needed. A payment that a webhook is settling at the same
-- moment is left alone: its row is locked, and once that save ends it is
-- no longer pending.
create function public.expire_pending_payments(p_older_than_hours integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_older_than_hours is null or p_older_than_hours < 0 then
    raise exception 'bad_request: The number of hours must be a whole number of 0 or more.'
      using errcode = 'invalid_parameter_value';
  end if;

  update public.payment_intents p
  set status = 'abandoned',
      abandoned_at = now()
  where p.status = 'pending'
    and p.created_at < now() - make_interval(hours => p_older_than_hours);

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
