-- FamilyFi: send_payment_by (Tier 2, migration 4)
--
-- The one way money leaves a household: a member sends a payment from the
-- Family Wallet or one of its pots to a payee at one of the six simulated
-- test banks. In one save it:
--   1. posts the money through post_transaction_by: the wallet or pot
--      down by the amount, the household's Payments out account up by the
--      same amount, so the entries sum to zero; and
--   2. writes the payment's details to outgoing_payments, naming that
--      transaction.
-- If anything fails, both are thrown away together.
--
-- It needs every earlier migration to have been run first, including
-- 20261213120000_payments_out_account.sql and
-- 20261213130000_outgoing_payments.sql. It runs in an ordinary Postgres:
-- no extensions are used. Who may call it is set in
-- 20261213140100_send_payment_function_grants.sql (Supabase only): the
-- service role only.
--
-- RULES
--   * It takes no household id. The household is found from the person's
--     membership (a customer belongs to at most one household).
--   * Every limit arrives as an argument; none is written in here.
--     "Per day" means the last 24 hours, for the household as a whole.
--   * The description is built here from the purpose, the payee's name,
--     the bank and the last 4 digits of the account number. Nothing
--     typed becomes the description except the payee's name.
--   * Posting goes through post_transaction_by only, so the maker is
--     recorded and a non-member is refused there too.
--   * The ceiling does not apply: money is leaving. The ledger's own rule
--     (no wallet or pot below zero) stays as a second guard behind the
--     balance check here.
--
-- THE LOCK (an advisory lock, let go when its save ends)
--   42075, <household>   one payment out at a time for a household, so
--                        two sends at the same instant cannot both pass
--                        the daily limits. post_transaction then takes its
--                        own account locks, after this one. No function
--                        takes these in another order.
--
-- HOW REFUSALS ARE TOLD APART
-- Every refusal starts with a short, stable code, then a colon, then a
-- plain sentence. The app reads only the code and shows its own sentence.
--   bad_request       a value is missing or not in the expected form
--                     (key, amount, purpose, bank, account number, name,
--                     narration or a limit)
--   writes_off        money movement is switched off
--   not_member        the person belongs to no household
--   bad_source        the account to pay from is not this household's
--                     wallet or one of its pots
--   familyfi_number   the account number belongs to a FamilyFi wallet or
--                     pot (sending inside FamilyFi is a later slice)
--   too_large         more than the most allowed in one payment
--   limit_count       the household has made the most payments allowed
--                     in 24 hours
--   limit_amount      this payment would take the household past the
--                     most it may send in 24 hours
--   not_enough        the wallet or pot does not hold enough
--   key_conflict      the key was already used for a different payment
--   broken_household  the household has no Payments out account
--
-- THE SAME KEY AGAIN
-- A payment sent again with the same key and exactly the same details
-- (the same person, account, amount, purpose, bank, account number, name
-- and narration) is a replay: nothing new is written, and the first
-- payment is reported with "replayed": true. The same key with any other
-- detail is key_conflict.


create function public.send_payment_by(
  p_customer_id uuid,
  p_from_account_id uuid,
  p_amount_kobo bigint,
  p_purpose text,
  p_bank text,
  p_account_number text,
  p_account_name text,
  p_narration text,
  p_idempotency_key text,
  p_writes_enabled boolean,
  p_max_per_payment_kobo bigint,
  p_max_sends_per_day integer,
  p_max_sent_per_day_kobo bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_narration text;
  v_household_id uuid;
  v_existing public.outgoing_payments;
  v_existing_from uuid;
  v_existing_tx uuid;
  v_count bigint;
  v_sent bigint;
  v_balance bigint;
  v_out_id uuid;
  v_purpose_label text;
  v_bank_name text;
  v_description text;
  v_result jsonb;
  v_transaction_id uuid;
  v_payment_id uuid;
begin
  -- -------------------------------------------------------------------
  -- 1. Every value in the expected form.
  -- -------------------------------------------------------------------
  v_name := btrim(p_account_name);
  v_narration := coalesce(btrim(p_narration), '');

  if p_customer_id is null
     or p_from_account_id is null
     or p_amount_kobo is null or p_amount_kobo <= 0
     or p_purpose is null or p_purpose not in ('rent', 'school_fees', 'groceries', 'utility', 'giving')
     or p_bank is null or p_bank not in ('harmattan', 'savannah', 'lagoon', 'baobab', 'kola', 'delta_mutual')
     or p_account_number is null or p_account_number !~ '^000[0-9]{7}$'
     or v_name is null or char_length(v_name) not between 1 and 60 or v_name ~ '[[:cntrl:]]'
     or char_length(v_narration) > 40 or v_narration !~ '^[A-Za-z0-9 .,-]*$'
     or p_idempotency_key is null
     or p_idempotency_key !~ '^out:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or p_writes_enabled is null
     or p_max_per_payment_kobo is null or p_max_per_payment_kobo < 1
     or p_max_sends_per_day is null or p_max_sends_per_day < 0
     or p_max_sent_per_day_kobo is null or p_max_sent_per_day_kobo < 0 then
    raise exception 'bad_request: A value is missing or not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;

  -- -------------------------------------------------------------------
  -- 2. The switch.
  -- -------------------------------------------------------------------
  if p_writes_enabled is distinct from true then
    raise exception 'writes_off: Money movement is switched off.'
      using errcode = 'object_not_in_prerequisite_state';
  end if;

  -- -------------------------------------------------------------------
  -- 3. The household, from the person only.
  -- -------------------------------------------------------------------
  select m.household_id into v_household_id
  from public.household_members m
  where m.customer_id = p_customer_id;

  if v_household_id is null then
    raise exception 'not_member: This person is not a member of any household.'
      using errcode = 'insufficient_privilege';
  end if;

  -- One payment out at a time for this household.
  perform pg_advisory_xact_lock(42075, hashtext(v_household_id::text));

  -- -------------------------------------------------------------------
  -- 4. The same key again: a replay, or a conflict.
  -- -------------------------------------------------------------------
  select t.id into v_existing_tx
  from public.transactions t
  where t.household_id = v_household_id
    and t.idempotency_key = p_idempotency_key;

  if v_existing_tx is not null then
    select op.* into v_existing
    from public.outgoing_payments op
    where op.transaction_id = v_existing_tx;

    select e.account_id into v_existing_from
    from public.entries e
    where e.transaction_id = v_existing_tx
      and e.amount_kobo < 0
    limit 1;

    if v_existing.id is not null
       and v_existing.created_by = p_customer_id
       and v_existing_from = p_from_account_id
       and v_existing.amount_kobo = p_amount_kobo
       and v_existing.purpose = p_purpose
       and v_existing.bank = p_bank
       and v_existing.account_number = p_account_number
       and v_existing.account_name = v_name
       and v_existing.narration = v_narration then
      return jsonb_build_object(
        'transaction_id', v_existing_tx,
        'payment_id', v_existing.id,
        'replayed', true
      );
    end if;

    raise exception 'key_conflict: This key was already used for a different payment.'
      using errcode = 'unique_violation';
  end if;

  -- -------------------------------------------------------------------
  -- 5. The account to pay from: this household's wallet or a pot.
  -- -------------------------------------------------------------------
  if not exists (
    select 1 from public.accounts a
    where a.id = p_from_account_id
      and a.household_id = v_household_id
      and a.kind in ('wallet', 'pot')
  ) then
    raise exception 'bad_source: Pay from this household''s wallet or one of its pots.'
      using errcode = 'invalid_parameter_value';
  end if;

  -- -------------------------------------------------------------------
  -- 6. The payee: never a FamilyFi account number.
  -- -------------------------------------------------------------------
  if exists (
    select 1 from public.account_numbers n
    where n.account_number = p_account_number
  ) then
    raise exception 'familyfi_number: That account number belongs to a FamilyFi account.'
      using errcode = 'check_violation';
  end if;

  -- -------------------------------------------------------------------
  -- 7. The limits.
  -- -------------------------------------------------------------------
  if p_amount_kobo > p_max_per_payment_kobo then
    raise exception 'too_large: More than the most allowed in one payment.'
      using errcode = 'program_limit_exceeded';
  end if;

  select count(*), coalesce(sum(op.amount_kobo), 0)::bigint
    into v_count, v_sent
  from public.outgoing_payments op
  where op.household_id = v_household_id
    and op.created_at > now() - interval '24 hours';

  if v_count >= p_max_sends_per_day then
    raise exception 'limit_count: This household has made the most payments allowed in 24 hours.'
      using errcode = 'program_limit_exceeded';
  end if;

  if v_sent + p_amount_kobo > p_max_sent_per_day_kobo then
    raise exception 'limit_amount: This payment would pass the most this household may send in 24 hours.'
      using errcode = 'program_limit_exceeded';
  end if;

  -- -------------------------------------------------------------------
  -- 8. Enough money. (The ledger's own rule checks again at the end of
  --    the save, so a Move money at the same instant cannot slip past.)
  -- -------------------------------------------------------------------
  select coalesce(sum(e.amount_kobo), 0)::bigint into v_balance
  from public.entries e
  where e.account_id = p_from_account_id;

  if v_balance < p_amount_kobo then
    raise exception 'not_enough: The account does not hold enough for this payment.'
      using errcode = 'check_violation';
  end if;

  -- -------------------------------------------------------------------
  -- 9. The other side: the household's Payments out account.
  -- -------------------------------------------------------------------
  select a.id into v_out_id
  from public.accounts a
  where a.household_id = v_household_id
    and a.kind = 'payments_out';

  if v_out_id is null then
    raise exception 'broken_household: This household has no Payments out account.'
      using errcode = 'data_exception';
  end if;

  -- -------------------------------------------------------------------
  -- 10. Post, then record the payment, in this same save.
  -- -------------------------------------------------------------------
  v_purpose_label := case p_purpose
    when 'rent' then 'Rent'
    when 'school_fees' then 'School fees'
    when 'groceries' then 'Groceries'
    when 'utility' then 'Utility'
    when 'giving' then 'Giving'
  end;
  v_bank_name := case p_bank
    when 'harmattan' then 'Harmattan Bank'
    when 'savannah' then 'Savannah Bank'
    when 'lagoon' then 'Lagoon Bank'
    when 'baobab' then 'Baobab Bank'
    when 'kola' then 'Kola Bank'
    when 'delta_mutual' then 'Delta Mutual'
  end;
  -- For example "Rent: sent to Ada Bello, Harmattan Bank ••••4567".
  v_description := v_purpose_label || ': sent to ' || v_name || ', ' || v_bank_name
    || ' ' || U&'\2022\2022\2022\2022' || right(p_account_number, 4);

  v_result := public.post_transaction_by(
    v_household_id,
    v_description,
    p_idempotency_key,
    jsonb_build_array(
      jsonb_build_object('account_id', p_from_account_id, 'amount_kobo', -p_amount_kobo),
      jsonb_build_object('account_id', v_out_id, 'amount_kobo', p_amount_kobo)
    ),
    p_customer_id
  );

  -- The key was checked above under the household lock, so this is never
  -- a replay; if it ever were, refuse rather than record it twice.
  if (v_result ->> 'replayed')::boolean then
    raise exception 'key_conflict: This key was already used for a different payment.'
      using errcode = 'unique_violation';
  end if;

  v_transaction_id := (v_result ->> 'transaction_id')::uuid;

  insert into public.outgoing_payments (
    transaction_id, household_id, created_by, purpose, bank,
    account_number, account_name, narration, amount_kobo
  )
  values (
    v_transaction_id, v_household_id, p_customer_id, p_purpose, p_bank,
    p_account_number, v_name, v_narration, p_amount_kobo
  )
  returning id into v_payment_id;

  return jsonb_build_object(
    'transaction_id', v_transaction_id,
    'payment_id', v_payment_id,
    'replayed', false
  );
end;
$$;
