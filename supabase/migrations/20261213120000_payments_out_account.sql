-- FamilyFi: the Payments out account (Tier 2, migration 2)
--
-- Money sent out of FamilyFi needs somewhere to go inside the ledger, so
-- that every transfer stays double-entry. The household's bank account
-- cannot be that place: the reconciliation check untraced_add_money flags
-- any posting between the bank account and the wallet. So each household
-- gets one new account of a new kind, payments_out, named "Payments out":
--   * money only ever arrives in it (send_payment_by, a later migration);
--   * it has no account number (the account-number trigger now refuses
--     one for any kind except wallet and pot);
--   * it is never shown: the app reads only wallet and pot accounts;
--   * it never counts towards the household ceiling: the ceiling counts
--     only wallet and pot accounts (payment_household_balance), unchanged.
--
-- It needs every earlier migration to have been run first. The app change
-- that accepts and ignores a payments_out account (lib/moves.ts) is
-- already live, so Move money keeps working once this runs.
--
-- WHAT THIS FILE DOES, IN ORDER
--   1. Widens the account kind rule to allow 'payments_out'.
--   2. Allows at most one Payments out account per household.
--   3. Teaches the account-number trigger that only a wallet or a pot may
--      have an account number.
--   4. Adds a Payments out account to every existing household that has
--      none (the retired Adeyemi household included: it is harmless, and
--      keeps the rule "every household has one" simple).
--   5. Recreates create_household so every new sign-up gets one too. Only
--      one block is added (marked "Payments out"); everything else is
--      exactly as in 20261126120100_create_household.sql. "create or
--      replace" keeps the function's grants; the _grants file states them
--      again anyway.
--
-- It runs in an ordinary Postgres: no extensions are used.


-- ---------------------------------------------------------------------
-- 1. The account kind rule
-- ---------------------------------------------------------------------

alter table public.accounts
  drop constraint accounts_kind_allowed;

-- Rule: the kind must be one of the four allowed words, nothing else.
alter table public.accounts
  add constraint accounts_kind_allowed
    check (kind in ('wallet', 'pot', 'bank_source', 'payments_out'));


-- ---------------------------------------------------------------------
-- 2. One Payments out account per household
-- ---------------------------------------------------------------------

-- Rule: a household can have only one payments_out account.
create unique index accounts_one_payments_out_per_household
  on public.accounts (household_id)
  where kind = 'payments_out';


-- ---------------------------------------------------------------------
-- 3. Account numbers: only a wallet or a pot
-- ---------------------------------------------------------------------

-- The trigger keeps its name (account_numbers_not_for_bank_source) and
-- its function's name; only the rule inside widens: an account number is
-- refused for any kind except wallet and pot. A kind can never change
-- (accounts_identity_fixed), so checking when the number is added is
-- enough.
create or replace function public.account_number_not_for_bank_source()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind text;
begin
  select a.kind into v_kind
  from public.accounts a
  where a.id = new.account_id;

  if v_kind is null then
    raise exception
      'Account % does not exist.', new.account_id
      using errcode = 'foreign_key_violation';
  end if;

  if v_kind = 'bank_source' then
    raise exception
      'A bank_source account cannot have an account number.'
      using errcode = 'check_violation';
  end if;

  if v_kind not in ('wallet', 'pot') then
    raise exception
      'A % account cannot have an account number. Only a wallet or a pot has one.', v_kind
      using errcode = 'check_violation';
  end if;

  return new;
end;
$$;


-- ---------------------------------------------------------------------
-- 4. A Payments out account for every existing household
-- ---------------------------------------------------------------------

-- Stop with a clear message if any household already has an account
-- called "Payments out" of another kind: the name must stay unique in a
-- household, and nothing should be guessed.
do $$
begin
  if exists (
    select 1 from public.accounts a
    where a.name = 'Payments out' and a.kind <> 'payments_out'
  ) then
    raise exception
      'A household already has an account called "Payments out" that is not a payments_out account. Nothing was changed.'
      using errcode = 'unique_violation';
  end if;
end $$;

insert into public.accounts (household_id, name, kind)
select h.id, 'Payments out', 'payments_out'
from public.households h
where not exists (
  select 1 from public.accounts a
  where a.household_id = h.id and a.kind = 'payments_out'
);


-- ---------------------------------------------------------------------
-- 5. create_household: new sign-ups get a Payments out account too
-- ---------------------------------------------------------------------

create or replace function public.create_household(
  p_full_name text,
  p_phone text,
  p_date_of_birth date,
  p_role text,
  p_nin text,
  p_bvn text,
  p_household_name text,
  p_test_terms_accepted boolean,
  p_code_hash text,
  p_code_encrypted text,
  p_key_version integer,
  p_visitor_hash text,
  p_max_signups_per_visitor integer,
  p_max_customers_per_day integer,
  p_max_customers_total integer,
  p_token_hash text,
  p_idle_days integer,
  p_absolute_days integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_full_name text;
  v_household_name text;
  v_words text[];
  v_lagos_today date;
  v_lagos_midnight timestamptz;
  v_count bigint;
  v_household_id uuid;
  v_customer_id uuid;
  v_bank_id uuid;
  v_wallet_id uuid;
  v_rent_id uuid;
  v_school_id uuid;
  v_groceries_id uuid;
  v_session_id uuid;
begin
  -- -------------------------------------------------------------------
  -- 1. Check the typed details again. The server has already checked
  --    them; checking here as well means a mistake in the app can never
  --    store something it should not.
  -- -------------------------------------------------------------------
  v_full_name := btrim(coalesce(p_full_name, ''));
  if char_length(v_full_name) < 2 or char_length(v_full_name) > 100 then
    raise exception 'bad_details: The full name must be 2 to 100 characters.'
      using errcode = 'check_violation';
  end if;

  if p_phone is null or p_phone !~ '^000[0-9]{8}$' then
    raise exception 'bad_details: The phone must be a test number: 11 digits starting with 000.'
      using errcode = 'check_violation';
  end if;

  if p_nin is null or p_nin !~ '^000[0-9]{8}$' then
    raise exception 'bad_details: The NIN must be a test number: 11 digits starting with 000.'
      using errcode = 'check_violation';
  end if;

  if p_bvn is null or p_bvn !~ '^000[0-9]{8}$' then
    raise exception 'bad_details: The BVN must be a test number: 11 digits starting with 000.'
      using errcode = 'check_violation';
  end if;

  if p_role is null or p_role not in ('husband', 'wife') then
    raise exception 'bad_details: The role must be husband or wife.'
      using errcode = 'check_violation';
  end if;

  if p_test_terms_accepted is distinct from true then
    raise exception 'bad_details: The test-terms box must be ticked.'
      using errcode = 'check_violation';
  end if;

  -- Today's date as it is on a calendar in Lagos.
  v_lagos_today := (now() at time zone 'Africa/Lagos')::date;

  if p_date_of_birth is null or p_date_of_birth < date '1900-01-01' or p_date_of_birth > v_lagos_today then
    raise exception 'bad_details: The date of birth must be a real past date.'
      using errcode = 'check_violation';
  end if;

  -- The simulated identity check: a NIN or BVN ending in 99 fails.
  if p_nin ~ '99$' or p_bvn ~ '99$' then
    raise exception 'not_verified: The simulated identity check did not pass.'
      using errcode = 'check_violation';
  end if;

  -- 18 or over: born on or before this date 18 years ago, in Lagos.
  -- (Someone born on 29 February turns 18 on 1 March in a year that has
  -- no 29 February.)
  if p_date_of_birth > (v_lagos_today - interval '18 years')::date then
    raise exception 'under_18: The person must be 18 or over.'
      using errcode = 'check_violation';
  end if;

  -- The household name: at most 60 characters. When it is left empty, it
  -- becomes "<last word of the full name> household".
  v_household_name := btrim(coalesce(p_household_name, ''));
  if char_length(v_household_name) > 60 then
    raise exception 'bad_details: The household name must be at most 60 characters.'
      using errcode = 'check_violation';
  end if;
  if v_household_name = '' then
    v_words := regexp_split_to_array(v_full_name, '\s+');
    v_household_name := left(v_words[array_length(v_words, 1)], 50) || ' household';
  end if;

  -- -------------------------------------------------------------------
  -- 2. Check the values the server made, and the limits.
  -- -------------------------------------------------------------------
  if p_code_hash is null or p_code_hash !~ '^[0-9a-f]{64}$'
     or p_code_encrypted is null or char_length(p_code_encrypted) = 0
     or p_key_version is null or p_key_version < 1
     or p_visitor_hash is null or p_visitor_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'bad_request: A value made by the server is not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;

  if p_max_signups_per_visitor is null or p_max_signups_per_visitor < 0
     or p_max_customers_per_day is null or p_max_customers_per_day < 0
     or p_max_customers_total is null or p_max_customers_total < 0 then
    raise exception 'bad_request: Every limit must be a whole number of 0 or more.'
      using errcode = 'invalid_parameter_value';
  end if;

  -- The first session's values, with the same rules start_session uses:
  -- a 64-character fingerprint, at least 1 idle day, and an absolute
  -- length no shorter than the idle length.
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
     or p_idle_days is null or p_idle_days < 1
     or p_absolute_days is null or p_absolute_days < p_idle_days then
    raise exception 'bad_request: A session value is not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;

  -- -------------------------------------------------------------------
  -- 3. Take the sign-up lock, then count.
  --    Only one sign-up at a time gets past this line; the others wait
  --    here until it has finished. Without it, two sign-ups at the same
  --    instant could both count "2 of 3" and both go through. The lock is
  --    let go automatically when this save ends. (4207100 is simply the
  --    number FamilyFi uses to name this lock.)
  -- -------------------------------------------------------------------
  perform pg_advisory_xact_lock(4207100);

  select count(*) into v_count
  from public.auth_attempts a
  where a.kind = 'sign_up'
    and a.visitor_hash = p_visitor_hash
    and a.created_at > now() - interval '24 hours';
  if v_count >= p_max_signups_per_visitor then
    raise exception 'limit_visitor: This visitor has reached the sign-up limit for now.'
      using errcode = 'program_limit_exceeded';
  end if;

  -- "Today" is the calendar day in Lagos, from midnight.
  v_lagos_midnight := v_lagos_today::timestamp at time zone 'Africa/Lagos';
  select count(*) into v_count
  from public.customers c
  where c.created_at >= v_lagos_midnight;
  if v_count >= p_max_customers_per_day then
    raise exception 'limit_daily: Today''s sign-up limit has been reached.'
      using errcode = 'program_limit_exceeded';
  end if;

  -- Customers are counted, not households, so households with no
  -- customer (such as the retired Adeyemi family) do not count.
  select count(*) into v_count
  from public.customers c;
  if v_count >= p_max_customers_total then
    raise exception 'limit_total: The total sign-up limit has been reached.'
      using errcode = 'program_limit_exceeded';
  end if;

  if exists (select 1 from public.access_codes ac where ac.code_hash = p_code_hash) then
    raise exception 'code_taken: That access code is already in use.'
      using errcode = 'unique_violation';
  end if;

  -- -------------------------------------------------------------------
  -- 4. Create everything.
  -- -------------------------------------------------------------------
  insert into public.households (name)
  values (v_household_name)
  returning id into v_household_id;

  insert into public.customers (
    full_name, phone, date_of_birth, role, nin, bvn,
    verification_status, verification_method, verified_at, test_terms_accepted_at
  )
  values (
    v_full_name, p_phone, p_date_of_birth, p_role, p_nin, p_bvn,
    'verified', 'simulated', now(), now()
  )
  returning id into v_customer_id;

  insert into public.household_members (household_id, customer_id, member_role)
  values (v_household_id, v_customer_id, 'owner');

  insert into public.accounts (household_id, name, kind)
  values (v_household_id, 'Hearth Bank', 'bank_source')
  returning id into v_bank_id;

  insert into public.accounts (household_id, name, kind)
  values (v_household_id, 'Family Wallet', 'wallet')
  returning id into v_wallet_id;

  insert into public.accounts (household_id, name, kind)
  values (v_household_id, 'Rent', 'pot')
  returning id into v_rent_id;

  insert into public.accounts (household_id, name, kind)
  values (v_household_id, 'School fees', 'pot')
  returning id into v_school_id;

  insert into public.accounts (household_id, name, kind)
  values (v_household_id, 'Groceries', 'pot')
  returning id into v_groceries_id;

  -- The household's Payments out account (Tier 2): the other side of every
  -- payment sent out of FamilyFi. It has no account number, is never
  -- shown, and never counts towards the ceiling.
  insert into public.accounts (household_id, name, kind)
  values (v_household_id, 'Payments out', 'payments_out');

  -- One account number for the wallet and each pot. The bank account
  -- gets none (and the account_numbers table refuses one for it).
  insert into public.account_numbers (account_id, account_number)
  values (v_wallet_id, public.new_account_number());
  insert into public.account_numbers (account_id, account_number)
  values (v_rent_id, public.new_account_number());
  insert into public.account_numbers (account_id, account_number)
  values (v_school_id, public.new_account_number());
  insert into public.account_numbers (account_id, account_number)
  values (v_groceries_id, public.new_account_number());

  insert into public.access_codes (customer_id, code_hash, code_encrypted, key_version)
  values (v_customer_id, p_code_hash, p_code_encrypted, p_key_version);

  -- -------------------------------------------------------------------
  -- 5. Count this sign-up, and clear counter rows older than 7 days.
  -- -------------------------------------------------------------------
  insert into public.auth_attempts (kind, visitor_hash)
  values ('sign_up', p_visitor_hash);

  perform public.clean_up_auth_attempts();

  -- -------------------------------------------------------------------
  -- 6. Sign the person in: their first session, in this same save, with
  --    the same lengths start_session would give.
  -- -------------------------------------------------------------------
  insert into public.sessions (customer_id, token_hash, idle_expires_at, absolute_expires_at)
  values (
    v_customer_id,
    p_token_hash,
    now() + make_interval(days => p_idle_days),
    now() + make_interval(days => p_absolute_days)
  )
  returning id into v_session_id;

  -- All balances start at ₦0.00: there are no entries yet.
  return jsonb_build_object(
    'customer_id', v_customer_id,
    'household_id', v_household_id,
    'session_id', v_session_id
  );
end;
$$;
