-- FamilyFi: payment reconciliation (Slice 7, migration 5)
--
-- It needs every migration up to and including
-- 20261128120100_payment_functions_grants.sql to have been run first.
--
-- Two read-only tools for the Supabase SQL editor, never for the app:
--
--   * reconciliation_exceptions   a view: one row per payment, message or
--                                 ledger posting that needs a person to look
--   * reconciliation_totals(day)  a function: one Lagos day's totals, and
--                                 the check that payments marked succeeded
--                                 match the 'pay:' bookings, to the kobo
--
-- Both only read. Neither adds, changes or removes a row. Neither looks at
-- the payment company's own gw_ tables: comparing with the payment
-- company's side comes in a later slice. Until then, "the payment company
-- says it succeeded" means FamilyFi's own record of a signed
-- payment.succeeded message in payment_webhook_events.
--
-- They can show every household's data, so they are for the SQL editor
-- only (the grants file takes them from public, anon and authenticated).
--
-- How a posting is recognised:
--   * a payment's booking has the key 'pay:' || reference
--   * legacy postings are never listed as exceptions, only counted in
--     reconciliation_totals: Add money from before the switch to payments
--     (keys starting 'add-', made by lib/moves-core.ts) and the seed
--     household's opening postings (keys starting 'seed-', from seed.sql)
--   * "bank to wallet" means a transaction with an entry on the household's
--     bank_source account and an entry on its wallet


-- ---------------------------------------------------------------------
-- reconciliation_exceptions
-- ---------------------------------------------------------------------

-- One row per problem. A payment with two problems (for example, held for
-- a different amount: paid but not booked, and an amount mismatch) has
-- one row for each.
--
-- Columns:
--   kind          which problem (the eleven kinds below)
--   reference     the payment reference, when there is one
--   household_id  the household, when it is known
--   amount_kobo   FamilyFi's amount, when there is one
--   age           how long ago the problem started
--   note          a short fixed sentence
--
-- No names, and not the person who started the payment.
--
-- The kinds:
--   paid_not_booked        a signed success message arrived, but the
--                          payment is not succeeded (held, pending, failed
--                          or abandoned), or it is succeeded but its
--                          booking is not its own 'pay:' transaction
--   booked_not_paid        a 'pay:' transaction with no payment, or whose
--                          payment is not succeeded, is booked by another
--                          transaction, or has no signed success message
--   amount_mismatch        held for a different amount or currency, or the
--                          wallet received a different amount from the
--                          payment's own
--   duplicate_booking      more than one transaction for one payment
--   long_pending           pending for more than 1 hour
--   late_success           succeeded after it had been abandoned
--   success_after_failure  succeeded after it had failed
--   failure_after_success  a failure message, ignored, for a succeeded payment
--   unknown_reference      a signed message for a payment FamilyFi never made
--   untraced_add_money     a bank-to-wallet posting keyed neither 'pay:',
--                          'add-' nor 'seed-'
--   message_not_finished   a message still at "received" (a safety net:
--                          settle_payment records the outcome in the same
--                          save, so this should always be empty)
create view public.reconciliation_exceptions
with (security_invoker = true)
as
with
  -- Each transaction's movement into the household's wallet, and whether it
  -- came out of the household's bank.
  wallet_in as (
    select t.id as transaction_id,
           t.household_id,
           t.idempotency_key,
           t.created_at,
           coalesce(sum(e.amount_kobo) filter (where a.kind = 'wallet'), 0)::bigint as wallet_kobo,
           bool_or(a.kind = 'bank_source') as from_bank,
           bool_or(a.kind = 'wallet') as to_wallet
    from public.transactions t
    join public.entries e on e.transaction_id = t.id
    join public.accounts a on a.id = e.account_id
    group by t.id, t.household_id, t.idempotency_key, t.created_at
  ),
  -- Payments the payment company has said, in a signed message, succeeded.
  said_succeeded as (
    select distinct ev.payment_id
    from public.payment_webhook_events ev
    where ev.type = 'payment.succeeded'
      and ev.payment_id is not null
  )

-- paid_not_booked
select 'paid_not_booked'::text as kind,
       p.reference,
       p.household_id,
       p.amount_kobo,
       now() - coalesce(p.held_at, p.created_at) as age,
       case
         when p.status = 'held' and p.held_reason = 'ceiling'
           then 'Paid but not booked: held, the household ceiling was reached.'
         when p.status = 'held' and p.held_reason = 'writes_off'
           then 'Paid but not booked: held, money movement was switched off.'
         when p.status = 'held' and p.held_reason = 'amount_mismatch'
           then 'Paid but not booked: held, the amount or currency was different.'
         when p.status = 'succeeded'
           then 'Paid, but the booking is not this payment''s own transaction.'
         else 'Paid but not booked: the payment is not marked succeeded.'
       end as note
from public.payment_intents p
join said_succeeded s on s.payment_id = p.id
where p.status <> 'succeeded'
   or not exists (
     select 1 from public.transactions t
     where t.id = p.transaction_id
       and t.household_id = p.household_id
       and t.idempotency_key = p.ledger_key
   )

union all

-- booked_not_paid
select 'booked_not_paid',
       substr(w.idempotency_key, 5),
       w.household_id,
       p.amount_kobo,
       now() - w.created_at,
       case
         when p.id is null then 'Booked, but FamilyFi has no such payment.'
         when p.status <> 'succeeded' then 'Booked, but the payment is not marked succeeded.'
         when p.transaction_id is distinct from w.transaction_id then 'Booked, but the payment names another transaction.'
         else 'Booked, but no signed success message was recorded.'
       end
from wallet_in w
left join public.payment_intents p
  on p.ledger_key = w.idempotency_key
 and p.household_id = w.household_id
where w.idempotency_key like 'pay:%'
  and (
    p.id is null
    or p.status <> 'succeeded'
    or p.transaction_id is distinct from w.transaction_id
    or not exists (select 1 from said_succeeded s where s.payment_id = p.id)
  )

union all

-- amount_mismatch: held for a different amount
select 'amount_mismatch',
       p.reference,
       p.household_id,
       p.amount_kobo,
       now() - p.held_at,
       'Held: the payment company reported a different amount or currency.'
from public.payment_intents p
where p.status = 'held'
  and p.held_reason = 'amount_mismatch'

union all

-- amount_mismatch: the wallet received a different amount
select 'amount_mismatch',
       p.reference,
       p.household_id,
       p.amount_kobo,
       now() - w.created_at,
       'Booked, but the wallet received a different amount from the payment''s own.'
from public.payment_intents p
join wallet_in w
  on w.transaction_id = p.transaction_id
where p.status = 'succeeded'
  and w.wallet_kobo <> p.amount_kobo

union all

-- duplicate_booking
select 'duplicate_booking',
       p.reference,
       p.household_id,
       p.amount_kobo,
       now() - min(t.created_at),
       'More than one transaction carries this payment''s key.'
from public.payment_intents p
join public.transactions t on t.idempotency_key = p.ledger_key
group by p.id, p.reference, p.household_id, p.amount_kobo
having count(*) > 1

union all

-- long_pending
select 'long_pending',
       p.reference,
       p.household_id,
       p.amount_kobo,
       now() - p.created_at,
       'Still waiting for the payment company after more than 1 hour.'
from public.payment_intents p
where p.status = 'pending'
  and p.created_at < now() - interval '1 hour'

union all

-- late_success
select 'late_success',
       p.reference,
       p.household_id,
       p.amount_kobo,
       now() - p.succeeded_at,
       'Succeeded after it had been abandoned: the money arrived late.'
from public.payment_intents p
where p.status = 'succeeded'
  and p.abandoned_at is not null

union all

-- success_after_failure
select 'success_after_failure',
       p.reference,
       p.household_id,
       p.amount_kobo,
       now() - p.succeeded_at,
       'Succeeded after a failure message: the money did arrive.'
from public.payment_intents p
where p.status = 'succeeded'
  and p.failed_at is not null

union all

-- failure_after_success
select 'failure_after_success',
       p.reference,
       p.household_id,
       p.amount_kobo,
       now() - ev.received_at,
       'A failure message came after the payment was booked. The booking stands; check it.'
from public.payment_webhook_events ev
join public.payment_intents p on p.id = ev.payment_id
where ev.type = 'payment.failed'
  and ev.outcome = 'ignored'
  and p.status = 'succeeded'

union all

-- unknown_reference
select 'unknown_reference',
       ev.reference,
       null::uuid,
       null::bigint,
       now() - ev.received_at,
       'A signed message named a payment FamilyFi never made.'
from public.payment_webhook_events ev
where ev.outcome = 'unknown_reference'

union all

-- untraced_add_money
select 'untraced_add_money',
       null::text,
       w.household_id,
       w.wallet_kobo,
       now() - w.created_at,
       'Money went from the bank to the wallet without a payment.'
from wallet_in w
where w.from_bank
  and w.to_wallet
  and w.idempotency_key not like 'pay:%'
  and w.idempotency_key not like 'add-%'
  and w.idempotency_key not like 'seed-%'

union all

-- message_not_finished
select 'message_not_finished',
       ev.reference,
       p.household_id,
       p.amount_kobo,
       now() - ev.received_at,
       'A message was recorded but never given an outcome.'
from public.payment_webhook_events ev
left join public.payment_intents p on p.id = ev.payment_id
where ev.outcome = 'received';


-- ---------------------------------------------------------------------
-- reconciliation_totals
-- ---------------------------------------------------------------------

-- reconciliation_totals: one Lagos calendar day's totals, from midnight to
-- midnight on a Lagos clock (the zone lib/lagos-time.ts uses).
--
-- What it gives back (one jsonb object, amounts in kobo):
--   day                   the day asked for
--   ledger_sum            every ledger entry made that day; must be 0
--   booked_from_payments  what 'pay:' transactions put into wallets that day
--   payments_succeeded    the amounts of payments marked succeeded that day
--   difference            payments_succeeded - booked_from_payments; must
--                         be 0
--   by_status             for each status, {"count", "kobo"}, each counted
--                         by its own time: pending by when it was started,
--                         succeeded by succeeded_at, failed by failed_at,
--                         abandoned by abandoned_at, held by held_at
--   legacy_add_money      {"count", "kobo"}: bank-to-wallet postings that
--                         day keyed 'add-' (Add money from before the
--                         switch) or 'seed-' (the seed household)
--
-- Refusals: bad_request if no day is given.
create function public.reconciliation_totals(p_day date)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_start timestamptz;
  v_end timestamptz;
  v_ledger_sum bigint;
  v_booked bigint;
  v_succeeded bigint;
  v_by_status jsonb;
  v_legacy jsonb;
begin
  if p_day is null then
    raise exception 'bad_request: A day is needed.'
      using errcode = 'invalid_parameter_value';
  end if;

  -- Midnight to midnight on a Lagos clock.
  v_start := p_day::timestamp at time zone 'Africa/Lagos';
  v_end := (p_day + 1)::timestamp at time zone 'Africa/Lagos';

  select coalesce(sum(e.amount_kobo), 0)::bigint into v_ledger_sum
  from public.entries e
  join public.transactions t on t.id = e.transaction_id
  where t.created_at >= v_start and t.created_at < v_end;

  select coalesce(sum(e.amount_kobo), 0)::bigint into v_booked
  from public.entries e
  join public.transactions t on t.id = e.transaction_id
  join public.accounts a on a.id = e.account_id
  where t.created_at >= v_start and t.created_at < v_end
    and t.idempotency_key like 'pay:%'
    and a.kind = 'wallet';

  select coalesce(sum(p.amount_kobo), 0)::bigint into v_succeeded
  from public.payment_intents p
  where p.status = 'succeeded'
    and p.succeeded_at >= v_start and p.succeeded_at < v_end;

  select jsonb_object_agg(s.status, jsonb_build_object('count', s.n, 'kobo', s.kobo))
  into v_by_status
  from (
    select st.status,
           count(p.id) as n,
           coalesce(sum(p.amount_kobo), 0)::bigint as kobo
    from (values ('pending'), ('succeeded'), ('failed'), ('abandoned'), ('held')) as st (status)
    left join public.payment_intents p
      on p.status = st.status
     and case st.status
           when 'pending' then p.created_at
           when 'succeeded' then p.succeeded_at
           when 'failed' then p.failed_at
           when 'abandoned' then p.abandoned_at
           when 'held' then p.held_at
         end >= v_start
     and case st.status
           when 'pending' then p.created_at
           when 'succeeded' then p.succeeded_at
           when 'failed' then p.failed_at
           when 'abandoned' then p.abandoned_at
           when 'held' then p.held_at
         end < v_end
    group by st.status
  ) s;

  select jsonb_build_object('count', count(*), 'kobo', coalesce(sum(x.wallet_kobo), 0)::bigint)
  into v_legacy
  from (
    select t.id,
           sum(e.amount_kobo) filter (where a.kind = 'wallet') as wallet_kobo
    from public.transactions t
    join public.entries e on e.transaction_id = t.id
    join public.accounts a on a.id = e.account_id
    where t.created_at >= v_start and t.created_at < v_end
      and (t.idempotency_key like 'add-%' or t.idempotency_key like 'seed-%')
    group by t.id
    having bool_or(a.kind = 'bank_source') and bool_or(a.kind = 'wallet')
  ) x;

  return jsonb_build_object(
    'day', p_day,
    'ledger_sum', v_ledger_sum,
    'booked_from_payments', v_booked,
    'payments_succeeded', v_succeeded,
    'difference', v_succeeded - v_booked,
    'by_status', v_by_status,
    'legacy_add_money', v_legacy
  );
end;
$$;
