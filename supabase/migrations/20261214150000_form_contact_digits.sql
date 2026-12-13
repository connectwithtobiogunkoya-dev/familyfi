-- FamilyFi: the test email and phone shown on the form (migration 3 of
-- the identity plan's contact work)
--
-- It needs every earlier migration to have been run first, up to and
-- including 20261214140100_pins_grants.sql. Who may call the functions is
-- set in 20261214150100_form_contact_digits_grants.sql (Supabase only).
--
-- What it does:
--   1. A helper, choose_test_contact_digits: the 4 digits the sign-up or
--      Join form showed, when they are exactly 4 digits and still free
--      (no customer has them, and they are not the last 4 of any typed
--      phone 0000000dddd); otherwise 4 new ones from
--      pick_test_contact_digits. Free means exactly what
--      pick_test_contact_digits means by it.
--   2. create_household and join_household take one more argument at the
--      end, p_test_contact_digits, which may be left out (null). They are
--      exactly as in 20261214120000_test_contact.sql otherwise. The email
--      is still made here, by test_email_for, from the full name and the
--      digits finally used: the form's email is never read.
--
-- Because the new argument may be left out, a caller that does not send
-- it (the app before this change) still reaches the new versions and gets
-- new digits, exactly as before. The old versions are dropped, so there is
-- only ever one create_household and one join_household.


-- ---------------------------------------------------------------------
-- 1. The helper
-- ---------------------------------------------------------------------

-- choose_test_contact_digits: the given digits when they are well formed
-- and free, otherwise new ones. The caller must already hold the sign-up
-- lock (4207100); create_household and join_household both do. Even
-- without it, the unique rule on customers.test_contact_digits would
-- refuse a second copy.
create function public.choose_test_contact_digits(p_digits text)
returns text
language plpgsql
volatile
set search_path = ''
as $$
begin
  if p_digits is not null
     and p_digits ~ '^[0-9]{4}$'
     and not exists (
       select 1 from public.customers c where c.test_contact_digits = p_digits
     )
     and not exists (
       select 1 from public.customers c
       where c.phone ~ '^0000000[0-9]{4}$' and right(c.phone, 4) = p_digits
     ) then
    return p_digits;
  end if;
  return public.pick_test_contact_digits();
end;
$$;


-- ---------------------------------------------------------------------
-- 2. create_household and join_household take the form's digits
-- ---------------------------------------------------------------------

drop function public.create_household(
  text, date, text, text, text, text, boolean, text, text, integer, text,
  integer, integer, integer, text, integer, integer
);
drop function public.join_household(
  text, date, text, text, text, boolean, text, text, text, integer, text,
  integer, integer, integer, integer, integer, text, integer, integer
);

-- create_household: exactly as in 20261214120000_test_contact.sql, except
-- for p_test_contact_digits (see choose_test_contact_digits).
create function public.create_household(
  p_full_name text,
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
  p_absolute_days integer,
  p_test_contact_digits text default null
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
  v_digits text;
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

  -- The test email and phone: the 4 digits the form showed, if they are
  -- well formed and still free; otherwise new ones. Under the sign-up
  -- lock taken above, so two sign-ups can never end up with the same
  -- ones. The email is always made here from the name and the digits,
  -- never read from the form.
  v_digits := public.choose_test_contact_digits(p_test_contact_digits);

  insert into public.customers (
    full_name, phone, date_of_birth, role, nin, bvn,
    verification_status, verification_method, verified_at, test_terms_accepted_at,
    test_contact_digits, test_email
  )
  values (
    v_full_name, '0000000' || v_digits, p_date_of_birth, p_role, p_nin, p_bvn,
    'verified', 'simulated', now(), now(),
    v_digits, public.test_email_for(v_full_name, v_digits)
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

-- join_household: exactly as in 20261214120000_test_contact.sql, except
-- for p_test_contact_digits (see choose_test_contact_digits).
create function public.join_household(
  p_full_name text,
  p_date_of_birth date,
  p_role text,
  p_nin text,
  p_bvn text,
  p_test_terms_accepted boolean,
  p_invite_hash text,
  p_code_hash text,
  p_code_encrypted text,
  p_key_version integer,
  p_visitor_hash text,
  p_max_signups_per_visitor integer,
  p_max_customers_per_day integer,
  p_max_customers_total integer,
  p_max_wrong_invites_per_15_minutes integer,
  p_max_wrong_invites_per_24_hours integer,
  p_token_hash text,
  p_idle_days integer,
  p_absolute_days integer,
  p_test_contact_digits text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_full_name text;
  v_lagos_today date;
  v_lagos_midnight timestamptz;
  v_count bigint;
  v_wrong_15_minutes bigint;
  v_wrong_24_hours bigint;
  v_invite_id uuid;
  v_household_id uuid;
  v_used_at timestamptz;
  v_voided_at timestamptz;
  v_expires_at timestamptz;
  v_customer_id uuid;
  v_digits text;
  v_session_id uuid;
begin
  -- -------------------------------------------------------------------
  -- 0. The values the server made, and the limits.
  -- -------------------------------------------------------------------
  if p_invite_hash is null or p_invite_hash !~ '^[0-9a-f]{64}$'
     or p_code_hash is null or p_code_hash !~ '^[0-9a-f]{64}$'
     or p_code_encrypted is null or char_length(p_code_encrypted) = 0
     or p_key_version is null or p_key_version < 1
     or p_visitor_hash is null or p_visitor_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'bad_request: A value made by the server is not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;

  if p_max_signups_per_visitor is null or p_max_signups_per_visitor < 0
     or p_max_customers_per_day is null or p_max_customers_per_day < 0
     or p_max_customers_total is null or p_max_customers_total < 0
     or p_max_wrong_invites_per_15_minutes is null or p_max_wrong_invites_per_15_minutes < 1
     or p_max_wrong_invites_per_24_hours is null or p_max_wrong_invites_per_24_hours < 1 then
    raise exception 'bad_request: A limit is not a whole number in the allowed range.'
      using errcode = 'invalid_parameter_value';
  end if;

  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
     or p_idle_days is null or p_idle_days < 1
     or p_absolute_days is null or p_absolute_days < p_idle_days then
    raise exception 'bad_request: A session value is not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;

  -- -------------------------------------------------------------------
  -- 1. The wrong-invite limit for this visitor, checked before the code
  --    is even looked at, so a visitor over the limit learns nothing.
  --    The same per-visitor lock as sign_in_with_code.
  -- -------------------------------------------------------------------
  perform pg_advisory_xact_lock(42071, hashtext(p_visitor_hash));

  perform public.clean_up_auth_attempts();

  select
    count(*) filter (where a.created_at > now() - interval '15 minutes'),
    count(*) filter (where a.created_at > now() - interval '24 hours')
    into v_wrong_15_minutes, v_wrong_24_hours
  from public.auth_attempts a
  where a.kind = 'invite_failed'
    and a.visitor_hash = p_visitor_hash
    and a.created_at > now() - interval '24 hours';

  if v_wrong_15_minutes >= p_max_wrong_invites_per_15_minutes
     or v_wrong_24_hours >= p_max_wrong_invites_per_24_hours then
    return jsonb_build_object('status', 'too_many_attempts');
  end if;

  -- -------------------------------------------------------------------
  -- 2. The invite. First only which household it belongs to; then the
  --    household lock; then the invite's row, locked, read again. Taking
  --    the household lock first keeps the lock order the same as
  --    create_invite's, so the two can never wait for each other.
  -- -------------------------------------------------------------------
  select i.household_id into v_household_id
  from public.household_invites i
  where i.code_hash = p_invite_hash;

  if v_household_id is null then
    insert into public.auth_attempts (kind, visitor_hash)
    values ('invite_failed', p_visitor_hash);
    return jsonb_build_object('status', 'invite_not_valid');
  end if;

  perform pg_advisory_xact_lock(42072, hashtext(v_household_id::text));

  select i.id, i.used_at, i.voided_at, i.expires_at
    into v_invite_id, v_used_at, v_voided_at, v_expires_at
  from public.household_invites i
  where i.code_hash = p_invite_hash
  for update;

  if v_invite_id is null
     or v_used_at is not null
     or v_voided_at is not null
     or v_expires_at <= now() then
    insert into public.auth_attempts (kind, visitor_hash)
    values ('invite_failed', p_visitor_hash);
    return jsonb_build_object('status', 'invite_not_valid');
  end if;

  -- -------------------------------------------------------------------
  -- 3. The sign-up limits, counted exactly as create_household counts
  --    them, under the same sign-up lock.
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

  v_lagos_today := (now() at time zone 'Africa/Lagos')::date;
  v_lagos_midnight := v_lagos_today::timestamp at time zone 'Africa/Lagos';
  select count(*) into v_count
  from public.customers c
  where c.created_at >= v_lagos_midnight;
  if v_count >= p_max_customers_per_day then
    raise exception 'limit_daily: Today''s sign-up limit has been reached.'
      using errcode = 'program_limit_exceeded';
  end if;

  select count(*) into v_count
  from public.customers c;
  if v_count >= p_max_customers_total then
    raise exception 'limit_total: The total sign-up limit has been reached.'
      using errcode = 'program_limit_exceeded';
  end if;

  -- -------------------------------------------------------------------
  -- 4. The household must not have a partner already.
  -- -------------------------------------------------------------------
  if exists (
    select 1
    from public.household_members m
    where m.household_id = v_household_id
      and m.member_role = 'partner'
  ) then
    insert into public.auth_attempts (kind, visitor_hash)
    values ('invite_failed', p_visitor_hash);
    return jsonb_build_object('status', 'invite_not_valid');
  end if;

  -- -------------------------------------------------------------------
  -- 5. The typed details, checked again exactly as create_household
  --    checks them, and the access code. Either role is allowed.
  -- -------------------------------------------------------------------
  v_full_name := btrim(coalesce(p_full_name, ''));
  if char_length(v_full_name) < 2 or char_length(v_full_name) > 100 then
    raise exception 'bad_details: The full name must be 2 to 100 characters.'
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
  if p_date_of_birth > (v_lagos_today - interval '18 years')::date then
    raise exception 'under_18: The person must be 18 or over.'
      using errcode = 'check_violation';
  end if;

  if exists (select 1 from public.access_codes ac where ac.code_hash = p_code_hash) then
    raise exception 'code_taken: That access code is already in use.'
      using errcode = 'unique_violation';
  end if;

  -- -------------------------------------------------------------------
  -- 6. Create everything, in this one save.
  -- -------------------------------------------------------------------
  -- The test email and phone: the 4 digits the form showed, if they are
  -- well formed and still free; otherwise new ones. Under the sign-up
  -- lock taken above, so two sign-ups can never end up with the same
  -- ones. The email is always made here from the name and the digits,
  -- never read from the form.
  v_digits := public.choose_test_contact_digits(p_test_contact_digits);

  insert into public.customers (
    full_name, phone, date_of_birth, role, nin, bvn,
    verification_status, verification_method, verified_at, test_terms_accepted_at,
    test_contact_digits, test_email
  )
  values (
    v_full_name, '0000000' || v_digits, p_date_of_birth, p_role, p_nin, p_bvn,
    'verified', 'simulated', now(), now(),
    v_digits, public.test_email_for(v_full_name, v_digits)
  )
  returning id into v_customer_id;

  -- The one-partner index refuses this if a partner somehow got in first.
  insert into public.household_members (household_id, customer_id, member_role)
  values (v_household_id, v_customer_id, 'partner');

  insert into public.access_codes (customer_id, code_hash, code_encrypted, key_version)
  values (v_customer_id, p_code_hash, p_code_encrypted, p_key_version);

  insert into public.auth_attempts (kind, visitor_hash)
  values ('sign_up', p_visitor_hash);

  insert into public.sessions (customer_id, token_hash, idle_expires_at, absolute_expires_at)
  values (
    v_customer_id,
    p_token_hash,
    now() + make_interval(days => p_idle_days),
    now() + make_interval(days => p_absolute_days)
  )
  returning id into v_session_id;

  -- The invite is used, by this partner, and its locked copy is cleared.
  -- The invite's own rules check that this person is now a partner of
  -- the same household.
  update public.household_invites i
  set used_at = now(),
      used_by = v_customer_id,
      code_encrypted = null,
      key_version = null
  where i.id = v_invite_id;

  -- -------------------------------------------------------------------
  -- 7. Done.
  -- -------------------------------------------------------------------
  return jsonb_build_object(
    'status', 'joined',
    'customer_id', v_customer_id,
    'household_id', v_household_id,
    'session_id', v_session_id
  );
end;
$$;
