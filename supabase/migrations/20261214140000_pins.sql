-- FamilyFi: the 4-digit PIN (identity step 2, migration 2)
--
-- Each person has one PIN. They set it right after sign-up or Join, or the
-- first time an existing account signs in, and it guards Send. Sign-in
-- with the test email and PIN follows in migration 3.
--
-- It needs every earlier migration to have been run first, including
-- 20261214120000_test_contact.sql. It runs in an ordinary Postgres: no
-- extensions are used. Who may call what is set in
-- 20261214140100_pins_grants.sql (Supabase only): the functions are for
-- the service role only, and nobody may read the table directly.
--
-- WHAT IS STORED
-- Never the PIN. The app hashes it with scrypt, salted per person with a
-- secret server key (PIN_HASH_KEY), and sends only the 64-character hash.
-- A 4-digit PIN has only 10,000 values, so the hash alone could not
-- protect it: the secret key and the lock below do. The database compares
-- hashes and keeps the count; it never sees a PIN.
--
-- THE LOCK
-- Wrong tries in a row are counted per person, under a row lock, so two
-- tries at the same instant cannot both slip past the count. After the
-- most wrong tries allowed (an argument, 5 in the app), PIN entry is
-- locked for a number of minutes (an argument, 30 in the app) and the
-- count starts again. While locked, nothing is compared. A right PIN
-- resets the count. Send now, and sign-in later, share the same count.
--
-- HOW REFUSALS ARE TOLD APART
-- Every refusal starts with a short, stable code, then a colon, then a
-- plain sentence. The app reads only the code and shows its own sentence.
--   bad_request       a value is missing or not in the expected form
--   not_member        the person belongs to no household
--   pin_already_set   set_pin was called for a person who has a PIN
--
-- Answers that are not refusals (they must be saved, so they are not
-- errors): check_pin and change_pin answer with a status:
--   ok / changed      the PIN was right (and, for change_pin, replaced)
--   wrong             the PIN was not right; tries_left says how many
--                     are left before the lock
--   locked            PIN entry is locked; nothing was compared
--   no_pin            this person has not set a PIN


-- ---------------------------------------------------------------------
-- 1. THE TABLE
-- ---------------------------------------------------------------------

create table public.customer_pins (
  customer_id uuid primary key references public.customers (id),
  pin_hash text not null,
  set_at timestamptz not null default now(),
  wrong_count integer not null default 0,
  locked_until timestamptz,

  constraint customer_pins_hash_shape
    check (pin_hash ~ '^[0-9a-f]{64}$'),
  constraint customer_pins_wrong_count_range
    check (wrong_count between 0 and 100)
);

alter table public.customer_pins enable row level security;


-- ---------------------------------------------------------------------
-- 2. SET THE FIRST PIN
-- ---------------------------------------------------------------------

create function public.set_pin(
  p_customer_id uuid,
  p_pin_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_customer_id is null or p_pin_hash is null or p_pin_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'bad_request: A value is missing or not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;

  if not exists (select 1 from public.household_members m where m.customer_id = p_customer_id) then
    raise exception 'not_member: This person does not belong to a household.'
      using errcode = 'insufficient_privilege';
  end if;

  -- One PIN per person. A second set_pin, even at the same instant, finds
  -- the row and is refused.
  insert into public.customer_pins (customer_id, pin_hash)
  values (p_customer_id, p_pin_hash)
  on conflict (customer_id) do nothing;

  if not found then
    raise exception 'pin_already_set: This person already has a PIN.'
      using errcode = 'unique_violation';
  end if;

  return jsonb_build_object('status', 'set');
end;
$$;


-- ---------------------------------------------------------------------
-- 3. CHECK A PIN
-- ---------------------------------------------------------------------

create function public.check_pin(
  p_customer_id uuid,
  p_pin_hash text,
  p_max_wrong integer,
  p_lock_minutes integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pin public.customer_pins;
  v_wrong integer;
begin
  if p_customer_id is null
     or p_pin_hash is null or p_pin_hash !~ '^[0-9a-f]{64}$'
     or p_max_wrong is null or p_max_wrong not between 1 and 20
     or p_lock_minutes is null or p_lock_minutes not between 1 and 1440 then
    raise exception 'bad_request: A value is missing or not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;

  -- The row lock: one try at a time for this person, until the save ends.
  select * into v_pin
  from public.customer_pins p
  where p.customer_id = p_customer_id
  for update;

  if not found then
    return jsonb_build_object('status', 'no_pin');
  end if;

  if v_pin.locked_until is not null and v_pin.locked_until > now() then
    return jsonb_build_object('status', 'locked');
  end if;

  if v_pin.pin_hash = p_pin_hash then
    update public.customer_pins p
    set wrong_count = 0, locked_until = null
    where p.customer_id = p_customer_id;
    return jsonb_build_object('status', 'ok');
  end if;

  v_wrong := v_pin.wrong_count + 1;
  if v_wrong >= p_max_wrong then
    update public.customer_pins p
    set wrong_count = 0, locked_until = now() + make_interval(mins => p_lock_minutes)
    where p.customer_id = p_customer_id;
    return jsonb_build_object('status', 'locked');
  end if;

  update public.customer_pins p
  set wrong_count = v_wrong, locked_until = null
  where p.customer_id = p_customer_id;
  return jsonb_build_object('status', 'wrong', 'tries_left', p_max_wrong - v_wrong);
end;
$$;


-- ---------------------------------------------------------------------
-- 4. CHANGE A PIN (the current PIN is needed, and counted)
-- ---------------------------------------------------------------------

create function public.change_pin(
  p_customer_id uuid,
  p_current_pin_hash text,
  p_new_pin_hash text,
  p_max_wrong integer,
  p_lock_minutes integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_check jsonb;
begin
  if p_new_pin_hash is null or p_new_pin_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'bad_request: A value is missing or not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;

  -- The same check, the same count and the same row lock as check_pin.
  v_check := public.check_pin(p_customer_id, p_current_pin_hash, p_max_wrong, p_lock_minutes);
  if v_check ->> 'status' <> 'ok' then
    return v_check;
  end if;

  update public.customer_pins p
  set pin_hash = p_new_pin_hash, set_at = now(), wrong_count = 0, locked_until = null
  where p.customer_id = p_customer_id;

  return jsonb_build_object('status', 'changed');
end;
$$;


-- ---------------------------------------------------------------------
-- 5. THE SESSION ALSO SAYS WHO HAS A PIN, AND THE TEST EMAIL
-- ---------------------------------------------------------------------
-- get_session, as in 20261126120200_sign_in_and_sessions.sql, with two
-- more fields: test_email (the app salts the PIN with it) and has_pin
-- (the app sends anyone without one to Set your PIN). Its grants are
-- unchanged: create or replace keeps them.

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
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return null;
  end if;

  select s.id, s.last_used_at, s.idle_expires_at, s.absolute_expires_at,
         s.customer_id, m.household_id, h.name, c.full_name, c.role, c.test_email
    into v_session_id, v_last_used_at, v_idle_expires_at, v_absolute_expires_at,
         v_customer_id, v_household_id, v_household_name, v_full_name, v_role, v_test_email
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
    'has_pin', exists (select 1 from public.customer_pins p where p.customer_id = v_customer_id)
  );
end;
$$;
