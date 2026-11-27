-- FamilyFi: payments through a simulated payment company (Slice 7, migration 1)
--
-- This file adds the tables and rules for Add money through the simulated
-- payment company, "Hearth Pay (simulated test payments)". It creates no
-- functions that the app calls: those come in the next file. Nothing here
-- moves money.
--
-- It needs every earlier migration to have been run first (it links to
-- households, customers and transactions).
--
-- It runs in an ordinary Postgres: no extensions are used. Who may use
-- these tables is set in 20261127160100_payment_tables_grants.sql (Supabase
-- only).
--
-- TWO SIDES, KEPT APART
--   FamilyFi's side (the merchant):  payment_intents,
--                                    payment_webhook_events,
--                                    payment_webhook_rejections
--   The payment company's side:      gw_payments, gw_events, gw_deliveries
-- The gw_ tables behave like another company's database. They have no
-- link at all to the ledger, accounts, households or customers: they know
-- only their own ids and the merchant's reference, as plain text.
--
-- No card numbers or personal payment details are ever stored. There are
-- no columns for them.
--
-- Like the ledger, no row here is ever edited freely or deleted. Each
-- table allows only the few changes written beside it.


-- ---------------------------------------------------------------------
-- FAMILYFI: PAYMENT INTENTS
-- ---------------------------------------------------------------------

-- payment_intents: one row for every attempt to add money through the
-- payment company.
--   reference           FamilyFi's own reference for the attempt: "fp_" and
--                       26 characters from the Crockford base-32 alphabet
--                       (128 random bits), so it cannot be guessed
--   household_id        whose wallet the money is for, from the session
--   created_by          the member who started it, from the session
--   amount_kobo         how much, in whole kobo
--   currency            always NGN
--   status              pending, succeeded, failed, abandoned or held
--   held_reason         why money that arrived could not be booked yet:
--                       ceiling, writes_off or amount_mismatch
--   gateway_payment_id  the payment company's own id for it, set once
--   transaction_id      the ledger transaction that booked it, set exactly
--                       when it succeeded
--   ledger_key          the ledger idempotency key for it, always
--                       "pay:" and the reference, made by the database
--   created_at and the *_at times: each set once, never changed
create table public.payment_intents (
  id uuid primary key default gen_random_uuid(),
  reference text not null,
  household_id uuid not null references public.households (id),
  created_by uuid not null references public.customers (id),
  amount_kobo bigint not null,
  currency text not null default 'NGN',
  status text not null default 'pending',
  held_reason text,
  gateway_payment_id text,
  transaction_id uuid references public.transactions (id),
  ledger_key text generated always as ('pay:' || reference) stored,
  created_at timestamptz not null default now(),
  succeeded_at timestamptz,
  failed_at timestamptz,
  abandoned_at timestamptz,
  held_at timestamptz,

  -- Rule: every reference is different.
  constraint payment_intents_reference_unique
    unique (reference),

  -- Rule: a reference is "fp_" and 26 Crockford base-32 characters (the
  -- digits and capital letters, without I, L, O and U).
  constraint payment_intents_reference_format
    check (reference ~ '^fp_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$'),

  -- Rule: one payment can never share a ledger key with another, so it can
  -- never be booked twice. (The ledger also refuses a second transaction
  -- with the same key in one household.)
  constraint payment_intents_ledger_key_unique
    unique (ledger_key),

  -- Rule: money is whole kobo above zero. (The column is a whole number;
  -- the most for one payment is checked by the function that creates it,
  -- with the number passed in, like every other limit.)
  constraint payment_intents_amount_positive
    check (amount_kobo > 0),

  -- Rule: naira only.
  constraint payment_intents_currency_ngn
    check (currency = 'NGN'),

  -- Rule: the status is one of the five words.
  constraint payment_intents_status_allowed
    check (status in ('pending', 'succeeded', 'failed', 'abandoned', 'held')),

  -- Rule: a held reason is one of the three words.
  constraint payment_intents_held_reason_allowed
    check (held_reason is null or held_reason in ('ceiling', 'writes_off', 'amount_mismatch')),

  -- Rule: a held payment always says why, and when it was held.
  constraint payment_intents_held_has_reason
    check (status <> 'held' or (held_reason is not null and held_at is not null)),

  -- Rule: a reason is only ever recorded with the time it was held. (Once
  -- a held payment is booked, its reason stays as a record.)
  constraint payment_intents_reason_has_time
    check (held_reason is null or held_at is not null),

  -- Rule: a payment is booked (has a ledger transaction) exactly when it
  -- has succeeded.
  constraint payment_intents_booked_when_succeeded
    check ((status = 'succeeded') = (transaction_id is not null)),

  -- Rule: each status that has a time carries it; a success time means it
  -- succeeded, and success is final.
  constraint payment_intents_succeeded_has_time
    check ((status = 'succeeded') = (succeeded_at is not null)),
  constraint payment_intents_failed_has_time
    check (status <> 'failed' or failed_at is not null),
  constraint payment_intents_abandoned_has_time
    check (status <> 'abandoned' or abandoned_at is not null),

  -- Rule: nothing happens to a payment before it was created.
  constraint payment_intents_times_after_created
    check (
      (succeeded_at is null or succeeded_at >= created_at)
      and (failed_at is null or failed_at >= created_at)
      and (abandoned_at is null or abandoned_at >= created_at)
      and (held_at is null or held_at >= created_at)
    ),

  -- Rule: a gateway id, once there, is never empty.
  constraint payment_intents_gateway_id_not_empty
    check (gateway_payment_id is null or char_length(gateway_payment_id) between 1 and 100)
);

-- Rule: no two payments point at the same payment company payment.
create unique index payment_intents_gateway_payment_id_unique
  on public.payment_intents (gateway_payment_id)
  where gateway_payment_id is not null;

-- Rule: one ledger transaction books at most one payment.
create unique index payment_intents_transaction_id_unique
  on public.payment_intents (transaction_id)
  where transaction_id is not null;

-- Lookup aids: a household's recent payments (the daily limit, the
-- "Recent payments" list), and pending payments by age (for expiry).
create index payment_intents_household_created_idx
  on public.payment_intents (household_id, created_at);
create index payment_intents_status_created_idx
  on public.payment_intents (status, created_at);

-- Rule: payments can never be deleted or truncated.
create trigger payment_intents_no_delete
  before delete on public.payment_intents
  for each row
  execute function public.row_change_is_not_allowed();

create trigger payment_intents_no_truncate
  before truncate on public.payment_intents
  for each statement
  execute function public.row_change_is_not_allowed();

-- Rule: a new payment starts as pending, with nothing yet decided, and the
-- member who started it must belong to its household.
create function public.payment_intent_starts_pending()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status <> 'pending'
     or new.held_reason is not null
     or new.transaction_id is not null
     or new.succeeded_at is not null
     or new.failed_at is not null
     or new.abandoned_at is not null
     or new.held_at is not null then
    raise exception
      'A new payment must start as pending, with nothing yet decided.'
      using errcode = 'restrict_violation';
  end if;

  if not exists (
    select 1
    from public.household_members m
    where m.household_id = new.household_id
      and m.customer_id = new.created_by
  ) then
    raise exception
      'not_member: The person starting this payment is not a member of its household.'
      using errcode = 'insufficient_privilege';
  end if;

  return new;
end;
$$;

create trigger payment_intents_starts_pending
  before insert on public.payment_intents
  for each row
  execute function public.payment_intent_starts_pending();

-- Rule: a payment can change only in these ways.
--
--   Its status may move only along these arrows:
--     pending    -> succeeded, failed, abandoned, held
--     abandoned  -> succeeded, held, failed    (money that arrives late is
--                                               still taken)
--     failed     -> succeeded, held            (a success after a failure
--                                               means money did arrive)
--     held       -> succeeded                  (released)
--     succeeded  -> nothing: success is final
--   Everything else is refused, including any move back to pending.
--
--   While held, its reason may change (a release that is still blocked,
--   for another reason). The reason is kept as a record once it is booked.
--
--   The payment company's id may be set once, and never changed.
--   The ledger transaction may be set once, when it succeeds, and must be a
--   transaction of the same household with this payment's ledger key.
--   Each time (succeeded_at, failed_at, abandoned_at, held_at) is set once
--   and never changed or cleared.
--   Nothing else may ever change: not the reference, household, member,
--   amount, currency or creation time.
create function public.payment_intent_changes_are_limited()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id
     or new.reference is distinct from old.reference
     or new.household_id is distinct from old.household_id
     or new.created_by is distinct from old.created_by
     or new.amount_kobo is distinct from old.amount_kobo
     or new.currency is distinct from old.currency
     or new.created_at is distinct from old.created_at then
    raise exception
      'A payment''s reference, household, member, amount, currency and creation time cannot be changed.'
      using errcode = 'restrict_violation';
  end if;

  -- The status: only along the allowed arrows.
  if new.status is distinct from old.status and not (
       (old.status = 'pending'   and new.status in ('succeeded', 'failed', 'abandoned', 'held'))
    or (old.status = 'abandoned' and new.status in ('succeeded', 'held', 'failed'))
    or (old.status = 'failed'    and new.status in ('succeeded', 'held'))
    or (old.status = 'held'      and new.status = 'succeeded')
  ) then
    raise exception
      'A payment cannot move from % to %.', old.status, new.status
      using errcode = 'restrict_violation';
  end if;

  -- The held reason: set when it becomes held, changed only while it stays
  -- held, and kept once it is booked.
  if new.held_reason is distinct from old.held_reason then
    if new.status <> 'held' or new.held_reason is null then
      raise exception
        'A payment''s held reason can only be set or changed while it is held.'
        using errcode = 'restrict_violation';
    end if;
  end if;

  -- The payment company's id: set once.
  if old.gateway_payment_id is not null and new.gateway_payment_id is distinct from old.gateway_payment_id then
    raise exception
      'A payment''s payment company id is set once and never changed.'
      using errcode = 'restrict_violation';
  end if;

  -- The ledger transaction: set once, to a transaction of the same
  -- household with this payment's own ledger key. The key is worked out
  -- here as 'pay:' || new.reference, not read from new.ledger_key:
  -- ledger_key is a stored generated column, and Postgres has not
  -- computed it yet when a BEFORE trigger runs, so new.ledger_key is null
  -- here. The reference can never change, so this is the same value.
  if old.transaction_id is not null and new.transaction_id is distinct from old.transaction_id then
    raise exception
      'A payment''s ledger transaction is set once and never changed.'
      using errcode = 'restrict_violation';
  end if;
  if old.transaction_id is null and new.transaction_id is not null and not exists (
    select 1
    from public.transactions t
    where t.id = new.transaction_id
      and t.household_id = new.household_id
      and t.idempotency_key = 'pay:' || new.reference
  ) then
    raise exception
      'A payment can only be booked by a transaction of its own household with its own ledger key.'
      using errcode = 'restrict_violation';
  end if;

  -- Each time: set once, never changed or cleared.
  if (old.succeeded_at is not null and new.succeeded_at is distinct from old.succeeded_at)
     or (old.failed_at is not null and new.failed_at is distinct from old.failed_at)
     or (old.abandoned_at is not null and new.abandoned_at is distinct from old.abandoned_at)
     or (old.held_at is not null and new.held_at is distinct from old.held_at) then
    raise exception
      'A payment''s times are set once and never changed.'
      using errcode = 'restrict_violation';
  end if;

  return new;
end;
$$;

create trigger payment_intents_changes_limited
  before update on public.payment_intents
  for each row
  execute function public.payment_intent_changes_are_limited();


-- ---------------------------------------------------------------------
-- FAMILYFI: WEBHOOK EVENTS RECEIVED
-- ---------------------------------------------------------------------

-- payment_webhook_events: one row for every message from the payment
-- company that passed the signature check.
--   event_id     the payment company's id for the message: "evt_" and 26
--                Crockford base-32 characters. Unique, so the same
--                message delivered twice is refused the second time.
--   reference    the payment it is about, as the message said
--   type         payment.succeeded or payment.failed
--   payment_id   FamilyFi's payment it matched, or null if none did
--   outcome      what FamilyFi did with it: first "received", then once
--                settled, held, failed, ignored or unknown_reference
--   received_at  when it arrived
create table public.payment_webhook_events (
  id bigint generated always as identity primary key,
  event_id text not null,
  reference text not null,
  type text not null,
  payment_id uuid references public.payment_intents (id),
  outcome text not null default 'received',
  received_at timestamptz not null default now(),

  -- Rule: every message is recorded once. A second delivery of the same
  -- message is refused here, and so changes nothing.
  constraint payment_webhook_events_event_id_unique
    unique (event_id),

  -- Rule: an event id is "evt_" and 26 Crockford base-32 characters.
  constraint payment_webhook_events_event_id_format
    check (event_id ~ '^evt_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$'),

  -- Rule: a reference has FamilyFi's own form, even if it matches nothing.
  constraint payment_webhook_events_reference_format
    check (reference ~ '^fp_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$'),

  -- Rule: the type is one of the two messages.
  constraint payment_webhook_events_type_allowed
    check (type in ('payment.succeeded', 'payment.failed')),

  -- Rule: the outcome is one of these words.
  constraint payment_webhook_events_outcome_allowed
    check (outcome in ('received', 'settled', 'held', 'failed', 'ignored', 'unknown_reference')),

  -- Rule: a message that matched no payment says so (unknown_reference,
  -- with no payment), and every other final outcome names its payment.
  constraint payment_webhook_events_unknown_has_no_payment
    check (outcome <> 'unknown_reference' or payment_id is null),
  constraint payment_webhook_events_outcome_has_payment
    check (outcome in ('received', 'unknown_reference') or payment_id is not null)
);

create index payment_webhook_events_payment_idx
  on public.payment_webhook_events (payment_id);

-- Rule: events can never be deleted or truncated.
create trigger payment_webhook_events_no_delete
  before delete on public.payment_webhook_events
  for each row
  execute function public.row_change_is_not_allowed();

create trigger payment_webhook_events_no_truncate
  before truncate on public.payment_webhook_events
  for each statement
  execute function public.row_change_is_not_allowed();

-- Rule: a new event starts as "received", matched to no payment yet.
-- Afterwards, its outcome can change once, from "received" to its final
-- word, and its payment can be set once at the same time. Nothing else
-- about it ever changes.
create function public.payment_webhook_event_changes_are_limited()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.outcome <> 'received' or new.payment_id is not null then
      raise exception
        'A new webhook event must start as received, matched to no payment yet.'
        using errcode = 'restrict_violation';
    end if;
    return new;
  end if;

  if new.id is distinct from old.id
     or new.event_id is distinct from old.event_id
     or new.reference is distinct from old.reference
     or new.type is distinct from old.type
     or new.received_at is distinct from old.received_at then
    raise exception
      'A webhook event''s id, reference, type and arrival time cannot be changed.'
      using errcode = 'restrict_violation';
  end if;

  if old.outcome <> 'received' then
    raise exception
      'A webhook event''s outcome is decided once and never changed.'
      using errcode = 'restrict_violation';
  end if;

  if new.outcome = 'received' then
    raise exception
      'A webhook event''s outcome can only change to its final word.'
      using errcode = 'restrict_violation';
  end if;

  return new;
end;
$$;

create trigger payment_webhook_events_changes_limited
  before insert or update on public.payment_webhook_events
  for each row
  execute function public.payment_webhook_event_changes_are_limited();


-- ---------------------------------------------------------------------
-- FAMILYFI: WEBHOOK REQUESTS REFUSED
-- ---------------------------------------------------------------------

-- payment_webhook_rejections: one row for every webhook request refused
-- before anything was changed. Used for the limit on refused requests.
-- The sender is recorded only as a fingerprint of its address (the same
-- kind as auth_attempts), never the address itself.
--   reason  missing_signature, bad_signature, outside_window or malformed
create table public.payment_webhook_rejections (
  id bigint generated always as identity primary key,
  visitor_hash text not null,
  reason text not null,
  created_at timestamptz not null default now(),

  -- Rule: the fingerprint is exactly 64 lowercase hexadecimal characters.
  constraint payment_webhook_rejections_visitor_hash_format
    check (visitor_hash ~ '^[0-9a-f]{64}$'),

  -- Rule: the reason is one of the four words.
  constraint payment_webhook_rejections_reason_allowed
    check (reason in ('missing_signature', 'bad_signature', 'outside_window', 'malformed'))
);

-- Lookup aid: counting one sender's recent refusals is fast.
create index payment_webhook_rejections_visitor_idx
  on public.payment_webhook_rejections (visitor_hash, created_at);

-- Rule: a refusal is never changed, and never wiped in one go.
create trigger payment_webhook_rejections_no_update
  before update on public.payment_webhook_rejections
  for each row
  execute function public.row_change_is_not_allowed();

create trigger payment_webhook_rejections_no_truncate
  before truncate on public.payment_webhook_rejections
  for each statement
  execute function public.row_change_is_not_allowed();

-- Rule: like auth_attempts, a refusal may be cleared once it is older than
-- 7 days (the limit only looks back 15 minutes), and never before.
create function public.payment_webhook_rejection_delete_only_when_old()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.created_at >= now() - interval '7 days' then
    raise exception
      'A refused webhook request can only be cleared once it is older than 7 days.'
      using errcode = 'restrict_violation';
  end if;
  return old;
end;
$$;

create trigger payment_webhook_rejections_delete_only_when_old
  before delete on public.payment_webhook_rejections
  for each row
  execute function public.payment_webhook_rejection_delete_only_when_old();


-- ---------------------------------------------------------------------
-- THE PAYMENT COMPANY: PAYMENTS
-- ---------------------------------------------------------------------

-- gw_payments: the payment company's own record of each payment a
-- merchant asked for. It knows nothing about FamilyFi's households,
-- members or ledger: only the merchant's reference, as text.
--   checkout_token      the random token in the checkout page's address:
--                       "ct_" and 26 Crockford base-32 characters
--   merchant_reference  the merchant's reference for it, as plain text
--   amount_kobo, currency
--   status              pending, succeeded, failed or abandoned
--   expires_at          30 minutes after it was created: after that the
--                       checkout page accepts no payment
--   completed_at        when the tester chose an outcome
create table public.gw_payments (
  id uuid primary key default gen_random_uuid(),
  checkout_token text not null,
  merchant_reference text not null,
  amount_kobo bigint not null,
  currency text not null default 'NGN',
  status text not null default 'pending',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 minutes'),
  completed_at timestamptz,

  constraint gw_payments_checkout_token_unique
    unique (checkout_token),
  constraint gw_payments_checkout_token_format
    check (checkout_token ~ '^ct_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$'),

  -- Rule: one payment per merchant reference.
  constraint gw_payments_merchant_reference_unique
    unique (merchant_reference),
  -- Rule: the merchant's reference is short plain text: letters, digits,
  -- underscores and hyphens.
  constraint gw_payments_merchant_reference_format
    check (merchant_reference ~ '^[A-Za-z0-9_-]{1,64}$'),

  constraint gw_payments_amount_positive
    check (amount_kobo > 0),
  constraint gw_payments_currency_ngn
    check (currency = 'NGN'),
  constraint gw_payments_status_allowed
    check (status in ('pending', 'succeeded', 'failed', 'abandoned')),

  -- Rule: a checkout lasts exactly 30 minutes.
  constraint gw_payments_lasts_30_minutes
    check (expires_at = created_at + interval '30 minutes'),

  -- Rule: a payment is completed exactly when it is no longer pending.
  constraint gw_payments_completed_when_not_pending
    check ((status = 'pending') = (completed_at is null)),
  constraint gw_payments_completed_after_created
    check (completed_at is null or completed_at >= created_at)
);

create trigger gw_payments_no_delete
  before delete on public.gw_payments
  for each row
  execute function public.row_change_is_not_allowed();

create trigger gw_payments_no_truncate
  before truncate on public.gw_payments
  for each statement
  execute function public.row_change_is_not_allowed();

-- Rule: a new payment starts as pending. Afterwards it can change once,
-- from pending to succeeded, failed or abandoned, with its completion time.
-- Succeeded and failed are only possible before it expires; closing it
-- (abandoned) is possible at any time. Nothing else ever changes.
create function public.gw_payment_changes_are_limited()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'pending' or new.completed_at is not null then
      raise exception
        'A new payment must start as pending.'
        using errcode = 'restrict_violation';
    end if;
    return new;
  end if;

  if new.id is distinct from old.id
     or new.checkout_token is distinct from old.checkout_token
     or new.merchant_reference is distinct from old.merchant_reference
     or new.amount_kobo is distinct from old.amount_kobo
     or new.currency is distinct from old.currency
     or new.created_at is distinct from old.created_at
     or new.expires_at is distinct from old.expires_at then
    raise exception
      'A payment''s token, reference, amount, currency and times cannot be changed.'
      using errcode = 'restrict_violation';
  end if;

  if old.status <> 'pending' then
    raise exception
      'A completed payment cannot be changed.'
      using errcode = 'restrict_violation';
  end if;

  if new.status in ('succeeded', 'failed') and now() > old.expires_at then
    raise exception
      'This checkout has expired, so it can no longer be paid or declined.'
      using errcode = 'restrict_violation';
  end if;

  return new;
end;
$$;

create trigger gw_payments_changes_limited
  before insert or update on public.gw_payments
  for each row
  execute function public.gw_payment_changes_are_limited();


-- ---------------------------------------------------------------------
-- THE PAYMENT COMPANY: EVENTS
-- ---------------------------------------------------------------------

-- gw_events: the messages the payment company sends to the merchant, one
-- per completed payment (closing without paying sends none).
--   id          "evt_" and 26 Crockford base-32 characters
--   payment_id  the payment company's own payment
--   type        payment.succeeded or payment.failed
--   body        the exact message text, so a resend is the same bytes
--               (the signature is made fresh, with a new time, each send)
create table public.gw_events (
  id text primary key,
  payment_id uuid not null references public.gw_payments (id),
  type text not null,
  body text not null,
  created_at timestamptz not null default now(),

  constraint gw_events_id_format
    check (id ~ '^evt_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$'),
  constraint gw_events_type_allowed
    check (type in ('payment.succeeded', 'payment.failed')),

  -- Rule: one message per payment.
  constraint gw_events_one_per_payment
    unique (payment_id),

  -- Rule: a message is short: at most 10 KB, as the webhook accepts.
  constraint gw_events_body_size
    check (octet_length(body) between 2 and 10240)
);

-- Rule: messages are never changed, deleted or wiped.
create trigger gw_events_no_update_or_delete
  before update or delete on public.gw_events
  for each row
  execute function public.row_change_is_not_allowed();

create trigger gw_events_no_truncate
  before truncate on public.gw_events
  for each statement
  execute function public.row_change_is_not_allowed();


-- ---------------------------------------------------------------------
-- THE PAYMENT COMPANY: DELIVERY ATTEMPTS
-- ---------------------------------------------------------------------

-- gw_deliveries: one row for every attempt to send a message to the
-- merchant's webhook.
--   http_status  the status code the merchant answered, or null if there
--                was no answer (a timeout or a network failure)
--   result       delivered (a 2xx answer), http_error (any other answer)
--                or no_answer
create table public.gw_deliveries (
  id bigint generated always as identity primary key,
  event_id text not null references public.gw_events (id),
  attempted_at timestamptz not null default now(),
  http_status integer,
  result text not null,

  constraint gw_deliveries_result_allowed
    check (result in ('delivered', 'http_error', 'no_answer')),
  constraint gw_deliveries_status_range
    check (http_status is null or http_status between 100 and 599),

  -- Rule: the result agrees with the status code.
  constraint gw_deliveries_result_matches_status
    check (
      (result = 'no_answer' and http_status is null)
      or (result = 'delivered' and http_status between 200 and 299)
      or (result = 'http_error' and http_status is not null and http_status not between 200 and 299)
    )
);

create index gw_deliveries_event_idx
  on public.gw_deliveries (event_id, attempted_at);

-- Rule: delivery attempts are never changed, deleted or wiped.
create trigger gw_deliveries_no_update_or_delete
  before update or delete on public.gw_deliveries
  for each row
  execute function public.row_change_is_not_allowed();

create trigger gw_deliveries_no_truncate
  before truncate on public.gw_deliveries
  for each statement
  execute function public.row_change_is_not_allowed();


-- ---------------------------------------------------------------------
-- ACCESS: LOCKED BY DEFAULT
-- ---------------------------------------------------------------------

-- Row Level Security on, with no access policies, exactly as for every
-- other table. Nothing can be read or written through the public API.
alter table public.payment_intents enable row level security;
alter table public.payment_webhook_events enable row level security;
alter table public.payment_webhook_rejections enable row level security;
alter table public.gw_payments enable row level security;
alter table public.gw_events enable row level security;
alter table public.gw_deliveries enable row level security;
