-- FamilyFi: the test email and phone shown on the form, tests
--
-- A self-checking test file, in the same style as pin_tests.sql. Run it
-- once in the Supabase SQL editor ON A COPY of the database, after every
-- migration up to and including
-- 20261214150100_form_contact_digits_grants.sql.
--
-- IT LEAVES NO TRACE. Everything below happens inside one database
-- transaction, and the file ends with a deliberate error that carries the
-- test report. That error also discards everything the file did.
--
-- WHAT THESE TESTS CANNOT CHECK
--   * Two sign-ups sending the same digits at the same instant: that needs
--     two database connections at once. The sign-up lock and the unique
--     rule on customers.test_contact_digits are what stop it.
--   * What anon or authenticated may do at run time: this file runs as
--     the admin. Test 12 reads the granted rights instead.
--
-- THE TEST PEOPLE (made up, never the seed family)
--   Three owners made by create_household (Ada, Bola and Kemi Okafor) and
--   a partner for each made by join_household. Free digits are picked at
--   run time with pick_test_contact_digits, so the file never clashes with
--   customers already in the copy.

begin;

-- ---------------------------------------------------------------------
-- SETUP
-- ---------------------------------------------------------------------

create temporary table test_results (
  id integer generated always as identity,
  test_name text not null,
  result text not null,
  detail text
) on commit drop;

create function pg_temp.record(p_name text, p_ok boolean, p_detail text) returns void language sql as $$
  insert into test_results (test_name, result, detail)
  values (p_name, case when p_ok then 'pass' else 'FAIL' end, p_detail);
$$;

-- A 64-character fingerprint no other row has.
create function pg_temp.h() returns text language sql volatile as $$
  select encode(sha256(convert_to('form-digits-test-' || gen_random_uuid()::text, 'UTF8')), 'hex');
$$;

-- Who was made, for later tests.
create temporary table made (who text primary key, customer_id uuid, household_id uuid) on commit drop;

-- A sign-up with the given digits (null leaves the argument out).
create function pg_temp.sign_up(p_who text, p_name text, p_digits text, p_send boolean) returns public.customers language plpgsql as $$
declare
  v_result jsonb;
  v_customer public.customers;
begin
  if p_send then
    v_result := public.create_household(
      p_name, '1990-01-01', 'wife', '00090009011', '00090009021', '', true,
      pg_temp.h(), 'test-encrypted-code', 1, pg_temp.h(), 1000, 100000, 100000,
      pg_temp.h(), 30, 180, p_digits);
  else
    -- Exactly what the app sent before this change: no digits argument.
    v_result := public.create_household(
      p_full_name => p_name, p_date_of_birth => '1990-01-01', p_role => 'wife',
      p_nin => '00090009011', p_bvn => '00090009021', p_household_name => '',
      p_test_terms_accepted => true, p_code_hash => pg_temp.h(),
      p_code_encrypted => 'test-encrypted-code', p_key_version => 1,
      p_visitor_hash => pg_temp.h(), p_max_signups_per_visitor => 1000,
      p_max_customers_per_day => 100000, p_max_customers_total => 100000,
      p_token_hash => pg_temp.h(), p_idle_days => 30, p_absolute_days => 180);
  end if;
  insert into made values (p_who, (v_result ->> 'customer_id')::uuid, (v_result ->> 'household_id')::uuid);
  select * into v_customer from public.customers c where c.id = (v_result ->> 'customer_id')::uuid;
  return v_customer;
end;
$$;

-- A partner joining p_owner's household with the given digits.
create function pg_temp.join(p_owner text, p_name text, p_digits text, p_send boolean) returns public.customers language plpgsql as $$
declare
  v_invite text := pg_temp.h();
  v_result jsonb;
  v_customer public.customers;
begin
  perform public.create_invite((select m.customer_id from made m where m.who = p_owner), v_invite, 'test-encrypted-invite', 1, 10);
  if p_send then
    v_result := public.join_household(
      p_name, '1988-02-02', 'husband', '00090009012', '00090009022', true,
      v_invite, pg_temp.h(), 'test-encrypted-code', 1, pg_temp.h(),
      1000, 100000, 100000, 5, 20, pg_temp.h(), 30, 180, p_digits);
  else
    v_result := public.join_household(
      p_full_name => p_name, p_date_of_birth => '1988-02-02', p_role => 'husband',
      p_nin => '00090009012', p_bvn => '00090009022', p_test_terms_accepted => true,
      p_invite_hash => v_invite, p_code_hash => pg_temp.h(),
      p_code_encrypted => 'test-encrypted-code', p_key_version => 1,
      p_visitor_hash => pg_temp.h(), p_max_signups_per_visitor => 1000,
      p_max_customers_per_day => 100000, p_max_customers_total => 100000,
      p_max_wrong_invites_per_15_minutes => 5, p_max_wrong_invites_per_24_hours => 20,
      p_token_hash => pg_temp.h(), p_idle_days => 30, p_absolute_days => 180);
  end if;
  if v_result ->> 'status' <> 'joined' then
    raise exception 'join did not happen: %', v_result::text;
  end if;
  select * into v_customer from public.customers c where c.id = (v_result ->> 'customer_id')::uuid;
  return v_customer;
end;
$$;

-- A customer's phone and email are made from their own digits and name.
create function pg_temp.contact_ok(p_customer public.customers, p_local text) returns boolean language sql as $$
  select p_customer.phone = '0000000' || p_customer.test_contact_digits
     and p_customer.test_email = p_local || '.' || p_customer.test_contact_digits || '@familyfi.test'
     and p_customer.test_contact_digits ~ '^[0-9]{4}$';
$$;


-- ---------------------------------------------------------------------
-- THE HELPER
-- ---------------------------------------------------------------------

-- Test 1: free, well-formed digits are kept as they are.
do $$
declare
  v_free text := public.pick_test_contact_digits();
begin
  perform pg_temp.record('1. choose: free 4 digits are kept',
    public.choose_test_contact_digits(v_free) = v_free, v_free);
exception when others then
  perform pg_temp.record('1. choose: free 4 digits are kept', false, sqlerrm);
end $$;

-- Test 2: digits another customer has give new, free digits.
do $$
declare
  v_taken text := (select c.test_contact_digits from public.customers c limit 1);
  v_new text;
begin
  v_new := public.choose_test_contact_digits(v_taken);
  perform pg_temp.record('2. choose: digits a customer has give new, free ones',
    v_new ~ '^[0-9]{4}$' and v_new <> v_taken
      and not exists (select 1 from public.customers c where c.test_contact_digits = v_new),
    v_taken || ' -> ' || v_new);
exception when others then
  perform pg_temp.record('2. choose: digits a customer has give new, free ones', false, sqlerrm);
end $$;

-- Test 3: digits that are the last 4 of a typed phone 0000000dddd give new
-- ones. (Only checked when the copy has such a phone; otherwise the rule
-- is read from the helper's own text.)
do $$
declare
  v_typed text := (select right(c.phone, 4) from public.customers c
                   where c.phone ~ '^0000000[0-9]{4}$' and c.test_contact_digits <> right(c.phone, 4) limit 1);
  v_new text;
begin
  if v_typed is null then
    perform pg_temp.record('3. choose: the last 4 of a typed phone give new ones (rule read from the helper)',
      pg_get_functiondef('public.choose_test_contact_digits(text)'::regprocedure) like '%right(c.phone, 4) = p_digits%', 'no typed phone in this copy');
  else
    v_new := public.choose_test_contact_digits(v_typed);
    perform pg_temp.record('3. choose: the last 4 of a typed phone give new ones',
      v_new ~ '^[0-9]{4}$' and v_new <> v_typed, v_typed || ' -> ' || v_new);
  end if;
exception when others then
  perform pg_temp.record('3. choose: the last 4 of a typed phone give new ones', false, sqlerrm);
end $$;

-- Test 4: anything that is not exactly 4 digits gives new, free digits.
do $$
declare
  v_bad text;
  v_new text;
  v_failed text := '';
begin
  foreach v_bad in array array['123', '12345', '12a4', '', ' 123', '１２３４'] loop
    v_new := public.choose_test_contact_digits(v_bad);
    if v_new !~ '^[0-9]{4}$' or v_new = v_bad
       or exists (select 1 from public.customers c where c.test_contact_digits = v_new) then
      v_failed := v_failed || quote_literal(v_bad) || ' -> ' || coalesce(v_new, 'null') || '; ';
    end if;
  end loop;
  v_new := public.choose_test_contact_digits(null);
  if v_new !~ '^[0-9]{4}$' then
    v_failed := v_failed || 'null -> ' || coalesce(v_new, 'null') || '; ';
  end if;
  perform pg_temp.record('4. choose: malformed or missing digits give new, free ones', v_failed = '', nullif(v_failed, ''));
exception when others then
  perform pg_temp.record('4. choose: malformed or missing digits give new, free ones', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- SIGN-UP
-- ---------------------------------------------------------------------

-- Test 5: free digits from the form are used; the email is made from the
-- name and those digits.
do $$
declare
  v_free text := public.pick_test_contact_digits();
  v_customer public.customers;
begin
  v_customer := pg_temp.sign_up('ada', 'Ada Okafor', v_free, true);
  perform pg_temp.record('5. sign-up: the form''s free digits are used, and the email is made from the name',
    v_customer.test_contact_digits = v_free and pg_temp.contact_ok(v_customer, 'ada.okafor'),
    v_free || ' | ' || v_customer.test_email);
exception when others then
  perform pg_temp.record('5. sign-up: the form''s free digits are used, and the email is made from the name', false, sqlerrm);
end $$;

-- Test 6: digits already taken (Ada's) are replaced by new ones.
do $$
declare
  v_taken text := (select c.test_contact_digits from public.customers c where c.id = (select m.customer_id from made m where m.who = 'ada'));
  v_customer public.customers;
begin
  v_customer := pg_temp.sign_up('bola', 'Bola Okafor', v_taken, true);
  perform pg_temp.record('6. sign-up: taken digits are replaced by new ones',
    v_customer.test_contact_digits <> v_taken and pg_temp.contact_ok(v_customer, 'bola.okafor'),
    v_taken || ' -> ' || v_customer.test_email);
exception when others then
  perform pg_temp.record('6. sign-up: taken digits are replaced by new ones', false, sqlerrm);
end $$;

-- Test 7: a caller that leaves the digits out (the app before this
-- change) still signs up, with new digits.
do $$
declare
  v_customer public.customers;
begin
  v_customer := pg_temp.sign_up('kemi', 'Kemi Okafor', null, false);
  perform pg_temp.record('7. sign-up: leaving the digits out still works, with new digits',
    pg_temp.contact_ok(v_customer, 'kemi.okafor'), v_customer.test_email);
exception when others then
  perform pg_temp.record('7. sign-up: leaving the digits out still works, with new digits', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- JOIN
-- ---------------------------------------------------------------------

-- Test 8: free digits from the Join form are used.
do $$
declare
  v_free text := public.pick_test_contact_digits();
  v_customer public.customers;
begin
  v_customer := pg_temp.join('ada', 'Chidi Okafor', v_free, true);
  perform pg_temp.record('8. join: the form''s free digits are used, and the email is made from the name',
    v_customer.test_contact_digits = v_free and pg_temp.contact_ok(v_customer, 'chidi.okafor'),
    v_free || ' | ' || v_customer.test_email);
exception when others then
  perform pg_temp.record('8. join: the form''s free digits are used, and the email is made from the name', false, sqlerrm);
end $$;

-- Test 9: malformed digits on Join give new ones.
do $$
declare
  v_customer public.customers;
begin
  v_customer := pg_temp.join('bola', 'Dayo Okafor', '12a4', true);
  perform pg_temp.record('9. join: malformed digits give new ones',
    v_customer.test_contact_digits <> '12a4' and pg_temp.contact_ok(v_customer, 'dayo.okafor'),
    v_customer.test_email);
exception when others then
  perform pg_temp.record('9. join: malformed digits give new ones', false, sqlerrm);
end $$;

-- Test 10: a caller that leaves the digits out still joins, with new
-- digits.
do $$
declare
  v_customer public.customers;
begin
  v_customer := pg_temp.join('kemi', 'Emeka Okafor', null, false);
  perform pg_temp.record('10. join: leaving the digits out still works, with new digits',
    pg_temp.contact_ok(v_customer, 'emeka.okafor'), v_customer.test_email);
exception when others then
  perform pg_temp.record('10. join: leaving the digits out still works, with new digits', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- THE FUNCTIONS AND WHO MAY CALL THEM
-- ---------------------------------------------------------------------

-- Test 11: there is one create_household and one join_household, each
-- with the new last argument.
do $$
begin
  perform pg_temp.record('11. one create_household and one join_household, each with p_test_contact_digits last',
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'create_household') = 1
      and (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'join_household') = 1
      and to_regprocedure('public.create_household(text, date, text, text, text, text, boolean, text, text, integer, text, integer, integer, integer, text, integer, integer, text)') is not null
      and to_regprocedure('public.join_household(text, date, text, text, text, boolean, text, text, text, integer, text, integer, integer, integer, integer, integer, text, integer, integer, text)') is not null,
    null);
exception when others then
  perform pg_temp.record('11. one create_household and one join_household, each with p_test_contact_digits last', false, sqlerrm);
end $$;

-- Test 12: sign-up and join for the service role only; the helper for
-- nobody.
do $$
declare
  v_create text := 'public.create_household(text, date, text, text, text, text, boolean, text, text, integer, text, integer, integer, integer, text, integer, integer, text)';
  v_join text := 'public.join_household(text, date, text, text, text, boolean, text, text, text, integer, text, integer, integer, integer, integer, integer, text, integer, integer, text)';
  v_wrong text := '';
  v_role text;
begin
  foreach v_role in array array['anon', 'authenticated'] loop
    if has_function_privilege(v_role, v_create, 'execute') then v_wrong := v_wrong || v_role || ' create; '; end if;
    if has_function_privilege(v_role, v_join, 'execute') then v_wrong := v_wrong || v_role || ' join; '; end if;
  end loop;
  foreach v_role in array array['anon', 'authenticated', 'service_role'] loop
    if has_function_privilege(v_role, 'public.choose_test_contact_digits(text)', 'execute') then v_wrong := v_wrong || v_role || ' choose; '; end if;
  end loop;
  if not (has_function_privilege('service_role', v_create, 'execute')
          and has_function_privilege('service_role', v_join, 'execute')) then
    v_wrong := v_wrong || 'service_role is missing a right; ';
  end if;
  perform pg_temp.record('12. grants: sign-up and join for service_role only; the helper for nobody',
    v_wrong = '', nullif(v_wrong, ''));
exception when others then
  perform pg_temp.record('12. grants: sign-up and join for service_role only; the helper for nobody', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- RESULTS
-- ---------------------------------------------------------------------
-- The SQL editor shows only the LAST thing a file does, so the report is
-- delivered as a deliberate error message. The error also throws the whole
-- save away: no trace is left. Read the red message as the report.
do $$
declare
  v_report text;
  v_passed bigint;
  v_failed bigint;
  v_total bigint;
begin
  select count(*) filter (where result = 'pass'),
         count(*) filter (where result <> 'pass'),
         count(*)
    into v_passed, v_failed, v_total
  from test_results;

  select string_agg(format('[%s] %s%s', result, test_name,
                           case when result = 'pass' then '' else ' -> ' || coalesce(detail, '') end),
                    E'\n' order by id)
    into v_report
  from test_results;

  raise exception E'TEST REPORT: % (% passed, % failed, % recorded, 12 expected). Nothing was saved.\n%',
    case when v_failed = 0 and v_total = 12 then 'ALL PASSED' else 'NOT ALL PASSED' end,
    v_passed, v_failed, v_total, v_report;
end $$;
