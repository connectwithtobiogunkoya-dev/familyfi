-- FamilyFi: Settings and feedback (identity steps 4 and 5, migration 4)
--
-- It needs every earlier migration to have been run first, up to and
-- including 20261214160100_sign_in_with_pin_grants.sql. It runs in an
-- ordinary Postgres: no extensions are used. Who may call what is set in
-- 20261214170100_settings_and_feedback_grants.sql (Supabase only): the
-- functions are for the service role only, and nobody may read or write
-- the table directly.
--
-- What it does:
--   1. reset_pin_with_access_code: a new PIN without the old one, for a
--      session that began with the access code (the way back in for a
--      forgotten PIN). The database checks the session itself, by the
--      fingerprint of its token: it must be live, belong to the person,
--      and have signed_in_with = 'access_code'. A session that began with
--      the PIN, or with no recorded start (sign-up, Join, or one made
--      before migration 3), must use change_pin and give the current PIN.
--   2. feedback: one row per message (customer, household, up to 1,000
--      characters, created at). The household is found from the person,
--      never passed in.
--   3. submit_feedback: at most p_max_per_day messages per person each
--      Lagos calendar day (3 in the app), counted under a per-person lock
--      so two sends at the same instant cannot both slip under the limit.
--
-- HOW REFUSALS ARE TOLD APART
-- Every refusal starts with a short, stable code, then a colon, then a
-- plain sentence. The app reads only the code and shows its own sentence.
--   bad_request          a value is missing or not in the expected form
--   not_member           the person belongs to no household
--   not_allowed          the session may not set a PIN without the old one
--   feedback_empty       the message has no text
--   feedback_too_long    the message is over 1,000 characters
--
-- Answers that are not refusals:
--   reset_pin_with_access_code   changed / no_pin
--   submit_feedback              sent / limit (nothing was saved)


-- ---------------------------------------------------------------------
-- 1. A NEW PIN WITHOUT THE OLD ONE, AFTER SIGNING IN WITH THE ACCESS CODE
-- ---------------------------------------------------------------------

create function public.reset_pin_with_access_code(
  p_customer_id uuid,
  p_token_hash text,
  p_new_pin_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_customer_id is null
     or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
     or p_new_pin_hash is null or p_new_pin_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'bad_request: A value is missing or not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;

  -- The session must be live, the person's own, and have begun with the
  -- access code. Anything else is refused, the same way.
  if not exists (
    select 1 from public.sessions s
    where s.token_hash = p_token_hash
      and s.customer_id = p_customer_id
      and s.ended_at is null
      and now() < s.idle_expires_at
      and now() < s.absolute_expires_at
      and s.signed_in_with = 'access_code'
  ) then
    raise exception 'not_allowed: This session must give the current PIN to change it.'
      using errcode = 'insufficient_privilege';
  end if;

  -- The same row lock as check_pin, so a reset and a try at the same
  -- instant cannot cross.
  perform 1 from public.customer_pins p
  where p.customer_id = p_customer_id
  for update;

  if not found then
    return jsonb_build_object('status', 'no_pin');
  end if;

  -- The new PIN, a fresh count, and no lock: the access code is the way
  -- back in after a lock too.
  update public.customer_pins p
  set pin_hash = p_new_pin_hash, set_at = now(), wrong_count = 0, locked_until = null
  where p.customer_id = p_customer_id;

  return jsonb_build_object('status', 'changed');
end;
$$;


-- ---------------------------------------------------------------------
-- 2. THE FEEDBACK TABLE
-- ---------------------------------------------------------------------

create table public.feedback (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id),
  household_id uuid not null references public.households (id),
  body text not null,
  created_at timestamptz not null default now(),

  -- Rule: some text, and at most 1,000 characters.
  constraint feedback_body_length
    check (char_length(body) between 1 and 1000 and btrim(body) <> '')
);

create index feedback_customer_created_at
  on public.feedback (customer_id, created_at);

alter table public.feedback enable row level security;


-- ---------------------------------------------------------------------
-- 3. SEND FEEDBACK
-- ---------------------------------------------------------------------

create function public.submit_feedback(
  p_customer_id uuid,
  p_body text,
  p_max_per_day integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_household_id uuid;
  v_lagos_midnight timestamptz;
  v_count bigint;
begin
  if p_customer_id is null
     or p_max_per_day is null or p_max_per_day not between 1 and 100 then
    raise exception 'bad_request: A value is missing or not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;

  if p_body is null or btrim(p_body) = '' then
    raise exception 'feedback_empty: The message has no text.'
      using errcode = 'check_violation';
  end if;

  if char_length(p_body) > 1000 then
    raise exception 'feedback_too_long: The message is over 1,000 characters.'
      using errcode = 'check_violation';
  end if;

  -- The household comes from the person, never from the caller.
  select m.household_id into v_household_id
  from public.household_members m
  where m.customer_id = p_customer_id;

  if v_household_id is null then
    raise exception 'not_member: The person belongs to no household.'
      using errcode = 'insufficient_privilege';
  end if;

  -- One send at a time for each person, until this save ends. (42073 is
  -- simply the number FamilyFi uses to name these locks.)
  perform pg_advisory_xact_lock(42073, hashtext(p_customer_id::text));

  v_lagos_midnight := ((now() at time zone 'Africa/Lagos')::date)::timestamp at time zone 'Africa/Lagos';

  select count(*) into v_count
  from public.feedback f
  where f.customer_id = p_customer_id
    and f.created_at >= v_lagos_midnight;

  if v_count >= p_max_per_day then
    return jsonb_build_object('status', 'limit');
  end if;

  insert into public.feedback (customer_id, household_id, body)
  values (p_customer_id, v_household_id, p_body);

  return jsonb_build_object('status', 'sent');
end;
$$;
