-- FamilyFi: sign in with the test email and PIN (identity step 3,
-- migration 3)
--
-- It needs every earlier migration to have been run first, up to and
-- including 20261214150100_form_contact_digits_grants.sql. It runs in an
-- ordinary Postgres: no extensions are used. Who may call what is set in
-- 20261214160100_sign_in_with_pin_grants.sql (Supabase only).
--
-- What it does:
--   1. sessions.signed_in_with: how a session began. 'access_code' or
--      'pin'; empty for a session made by sign-up or Join. A session that
--      began with the access code may set a new PIN without the old one
--      (Settings, identity step 4).
--   2. sign_in_with_code: exactly as in
--      20261126120200_sign_in_and_sessions.sql, except that it marks its
--      session 'access_code'. Same arguments, same answers, same grants.
--   3. sign_in_with_pin: the test email and the PIN's hash.
--        * The per-visitor limits are the access code's, through
--          auth_attempts: one count of wrong sign-ins, whichever way they
--          were tried, under the same per-visitor lock. A visitor over a
--          limit is told so before anything is looked up.
--        * The per-account lock is check_pin's, on customer_pins: Send and
--          sign-in share one count of wrong tries, and the same 30-minute
--          lock after 5. A right PIN resets it.
--        * An unknown email, a wrong PIN, an account with no PIN and a
--          locked account all give exactly the same answer, no_match, and
--          each counts against the visitor.
--   4. get_session: as in 20261214140000_pins.sql, plus signed_in_with.
--
-- The app hashes the PIN (scrypt, salted with HMAC of the test email
-- under PIN_HASH_KEY) before it asks, for every email, known or not; the
-- database never sees a PIN.
--
-- HOW REFUSALS ARE TOLD APART
--   bad_request   a value made by the server is missing or not in the
--                 expected form (never anything the visitor typed)
-- Answers that are not refusals (they must be saved, so they are not
-- errors): sign_in_with_pin answers with a status:
--   signed_in           with customer_id and household_id
--   no_match            the email and PIN did not sign anyone in
--   too_many_attempts   this visitor is over a limit; nothing was looked up
--   no_household        the person belongs to no household


-- ---------------------------------------------------------------------
-- 1. HOW A SESSION BEGAN
-- ---------------------------------------------------------------------

alter table public.sessions
  add column signed_in_with text;

alter table public.sessions
  add constraint sessions_signed_in_with_allowed
    check (signed_in_with is null or signed_in_with in ('access_code', 'pin'));


-- ---------------------------------------------------------------------
-- 2. SIGN IN WITH THE ACCESS CODE: now marks the session
-- ---------------------------------------------------------------------

create or replace function public.sign_in_with_code(
  p_code_hash text,
  p_token_hash text,
  p_visitor_hash text,
  p_max_wrong_per_15_minutes integer,
  p_max_wrong_per_24_hours integer,
  p_idle_days integer,
  p_absolute_days integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wrong_15_minutes bigint;
  v_wrong_24_hours bigint;
  v_customer_id uuid;
  v_household_id uuid;
begin
  if p_code_hash is null or p_code_hash !~ '^[0-9a-f]{64}$'
     or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
     or p_visitor_hash is null or p_visitor_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'bad_request: A value made by the server is not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;

  if p_max_wrong_per_15_minutes is null or p_max_wrong_per_15_minutes < 1
     or p_max_wrong_per_24_hours is null or p_max_wrong_per_24_hours < 1 then
    raise exception 'bad_request: Every limit must be a whole number of 1 or more.'
      using errcode = 'invalid_parameter_value';
  end if;

  -- One sign-in at a time for each visitor, so two attempts at the same
  -- instant cannot both slip under the limit. Other visitors are not held
  -- up. (42071 is simply the number FamilyFi uses to name these locks.)
  perform pg_advisory_xact_lock(42071, hashtext(p_visitor_hash));

  -- Clear counter rows older than 7 days.
  perform public.clean_up_auth_attempts();

  -- Is this visitor over a wrong-code limit? Checked before the code is
  -- even looked at, so an over-the-limit visitor learns nothing about
  -- whether the code was right.
  select
    count(*) filter (where a.created_at > now() - interval '15 minutes'),
    count(*) filter (where a.created_at > now() - interval '24 hours')
    into v_wrong_15_minutes, v_wrong_24_hours
  from public.auth_attempts a
  where a.kind = 'sign_in_failed'
    and a.visitor_hash = p_visitor_hash
    and a.created_at > now() - interval '24 hours';

  if v_wrong_15_minutes >= p_max_wrong_per_15_minutes
     or v_wrong_24_hours >= p_max_wrong_per_24_hours then
    return jsonb_build_object('status', 'too_many_attempts');
  end if;

  -- Whose code is it?
  select ac.customer_id into v_customer_id
  from public.access_codes ac
  where ac.code_hash = p_code_hash;

  if v_customer_id is null then
    -- A wrong code. Count it, and keep the count: this function returns
    -- normally, so the row below is saved.
    insert into public.auth_attempts (kind, visitor_hash)
    values ('sign_in_failed', p_visitor_hash);
    return jsonb_build_object('status', 'wrong_code');
  end if;

  select m.household_id into v_household_id
  from public.household_members m
  where m.customer_id = v_customer_id;

  if v_household_id is null then
    return jsonb_build_object('status', 'no_household');
  end if;

  perform public.start_session(v_customer_id, p_token_hash, p_idle_days, p_absolute_days);

  -- New: the session remembers that it began with the access code, so
  -- the person may set a new PIN without the old one.
  update public.sessions s
  set signed_in_with = 'access_code'
  where s.token_hash = p_token_hash;

  return jsonb_build_object(
    'status', 'signed_in',
    'customer_id', v_customer_id,
    'household_id', v_household_id
  );
end;
$$;


-- ---------------------------------------------------------------------
-- 3. SIGN IN WITH THE TEST EMAIL AND PIN
-- ---------------------------------------------------------------------

create function public.sign_in_with_pin(
  p_test_email text,
  p_pin_hash text,
  p_token_hash text,
  p_visitor_hash text,
  p_max_wrong_per_15_minutes integer,
  p_max_wrong_per_24_hours integer,
  p_max_wrong_pin integer,
  p_lock_minutes integer,
  p_idle_days integer,
  p_absolute_days integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wrong_15_minutes bigint;
  v_wrong_24_hours bigint;
  v_customer_id uuid;
  v_household_id uuid;
  v_check jsonb;
begin
  -- Only the values the server makes are checked here. The typed email
  -- is never refused: anything that is not a customer's test email is
  -- simply no_match, like a wrong PIN.
  if p_pin_hash is null or p_pin_hash !~ '^[0-9a-f]{64}$'
     or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
     or p_visitor_hash is null or p_visitor_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'bad_request: A value made by the server is not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;

  if p_max_wrong_per_15_minutes is null or p_max_wrong_per_15_minutes < 1
     or p_max_wrong_per_24_hours is null or p_max_wrong_per_24_hours < 1
     or p_max_wrong_pin is null or p_max_wrong_pin not between 1 and 20
     or p_lock_minutes is null or p_lock_minutes not between 1 and 1440 then
    raise exception 'bad_request: Every limit must be a whole number in its range.'
      using errcode = 'invalid_parameter_value';
  end if;

  -- One sign-in at a time for each visitor: the same lock as
  -- sign_in_with_code, so the two ways of signing in share it.
  perform pg_advisory_xact_lock(42071, hashtext(p_visitor_hash));

  perform public.clean_up_auth_attempts();

  -- Is this visitor over a limit? The same count as sign_in_with_code:
  -- every wrong sign-in, by access code or by PIN. Checked before the
  -- email is looked up, so an over-the-limit visitor learns nothing, and
  -- no account's count moves.
  select
    count(*) filter (where a.created_at > now() - interval '15 minutes'),
    count(*) filter (where a.created_at > now() - interval '24 hours')
    into v_wrong_15_minutes, v_wrong_24_hours
  from public.auth_attempts a
  where a.kind = 'sign_in_failed'
    and a.visitor_hash = p_visitor_hash
    and a.created_at > now() - interval '24 hours';

  if v_wrong_15_minutes >= p_max_wrong_per_15_minutes
     or v_wrong_24_hours >= p_max_wrong_per_24_hours then
    return jsonb_build_object('status', 'too_many_attempts');
  end if;

  -- Whose email is it? Test emails are stored in lowercase.
  select c.id into v_customer_id
  from public.customers c
  where c.test_email = lower(btrim(coalesce(p_test_email, '')));

  -- The PIN: check_pin's row lock, count and 30-minute lock, shared with
  -- Send. While locked, nothing is compared.
  if v_customer_id is not null then
    v_check := public.check_pin(v_customer_id, p_pin_hash, p_max_wrong_pin, p_lock_minutes);
  end if;

  if v_customer_id is null or v_check ->> 'status' <> 'ok' then
    -- An unknown email, a wrong PIN, no PIN or a locked account: one
    -- answer, and one count against the visitor. This function returns
    -- normally, so the count, and check_pin's, are saved.
    insert into public.auth_attempts (kind, visitor_hash)
    values ('sign_in_failed', p_visitor_hash);
    return jsonb_build_object('status', 'no_match');
  end if;

  select m.household_id into v_household_id
  from public.household_members m
  where m.customer_id = v_customer_id;

  if v_household_id is null then
    return jsonb_build_object('status', 'no_household');
  end if;

  perform public.start_session(v_customer_id, p_token_hash, p_idle_days, p_absolute_days);

  update public.sessions s
  set signed_in_with = 'pin'
  where s.token_hash = p_token_hash;

  return jsonb_build_object(
    'status', 'signed_in',
    'customer_id', v_customer_id,
    'household_id', v_household_id
  );
end;
$$;


-- ---------------------------------------------------------------------
-- 4. THE SESSION ALSO SAYS HOW IT BEGAN
-- ---------------------------------------------------------------------
-- get_session, as in 20261214140000_pins.sql, plus signed_in_with. Its
-- grants are unchanged: create or replace keeps them.

create or replace function public.get_session(p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session_id uuid;
  v_last_used_at timestamptz;
  v_idle_expires_at timestamptz;
  v_absolute_expires_at timestamptz;
  v_customer_id uuid;
  v_household_id uuid;
  v_household_name text;
  v_full_name text;
  v_role text;
  v_test_email text;
  v_signed_in_with text;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return null;
  end if;

  select s.id, s.last_used_at, s.idle_expires_at, s.absolute_expires_at,
         s.customer_id, m.household_id, h.name, c.full_name, c.role, c.test_email,
         s.signed_in_with
    into v_session_id, v_last_used_at, v_idle_expires_at, v_absolute_expires_at,
         v_customer_id, v_household_id, v_household_name, v_full_name, v_role, v_test_email,
         v_signed_in_with
  from public.sessions s
  join public.customers c on c.id = s.customer_id
  join public.household_members m on m.customer_id = s.customer_id
  join public.households h on h.id = m.household_id
  where s.token_hash = p_token_hash
    and s.ended_at is null
    and now() < s.idle_expires_at
    and now() < s.absolute_expires_at;

  if v_session_id is null then
    return null;
  end if;

  if v_last_used_at < now() - interval '1 hour' then
    update public.sessions s
    set last_used_at = now(),
        idle_expires_at = least(now() + (v_idle_expires_at - v_last_used_at), v_absolute_expires_at)
    where s.id = v_session_id;
  end if;

  return jsonb_build_object(
    'customer_id', v_customer_id,
    'household_id', v_household_id,
    'household_name', v_household_name,
    'full_name', v_full_name,
    'role', v_role,
    'test_email', v_test_email,
    'has_pin', exists (select 1 from public.customer_pins p where p.customer_id = v_customer_id),
    'signed_in_with', v_signed_in_with
  );
end;
$$;
