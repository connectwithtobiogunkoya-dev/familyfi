-- FamilyFi: test email and phone, tests (identity step 1, migration 1)
--
-- A self-checking test file, in the same style as payment_tests.sql. Run
-- it once in the Supabase SQL editor ON A COPY of the database, after
-- every migration up to and including
-- 20261214120100_test_contact_grants.sql.
--
-- IT LEAVES NO TRACE. Everything below happens inside one database
-- transaction, and the file ends with a deliberate error that carries the
-- test report. That error also discards everything the file did, even
-- the thousands of test customers test 12 makes.
--
-- WHAT THESE TESTS CANNOT CHECK
--   * Two sign-ups picking digits at the same instant: that needs two
--     database connections at once. The sign-up lock and the unique rule
--     are what stop it; test 9 proves the unique rule.
--   * That existing customers' typed phones were left exactly as they
--     were: this file only sees the database after the migration. Test 2
--     checks that every customer still has a test phone.
--   * What anon or authenticated may do at run time: this file runs as
--     the admin. Test 14 reads the granted rights instead.
--
-- THE TEST PEOPLE (made up, never the seed family)
--   Ada Okafor, made by create_household; then her partner, made by
--   join_household. Test 12 adds plain test customers named "Test Fill".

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

-- Runs a statement that must be refused with a message containing p_text.
create function pg_temp.expect_refusal(p_name text, p_sql text, p_text text) returns void language plpgsql as $$
begin
  execute p_sql;
  perform pg_temp.record(p_name, false, 'it was allowed');
exception
  when others then
    perform pg_temp.record(p_name, sqlerrm like '%' || p_text || '%', sqlerrm);
end;
$$;

create function pg_temp.ref(n integer) returns text language sql as $$
  select 'fp_' || lpad(n::text, 26, '0');
$$;
create function pg_temp.evt(n integer) returns text language sql as $$
  select 'evt_' || lpad(n::text, 26, '0');
$$;

-- What create_household and join_household gave back, for later tests.
create temporary table made (who text primary key, customer_id uuid, household_id uuid) on commit drop;


-- ---------------------------------------------------------------------
-- EXISTING CUSTOMERS
-- ---------------------------------------------------------------------

-- Test 1: every customer has 4 digits and a test email, and the email
-- carries their own digits.
do $$
declare
  v_missing bigint;
  v_wrong bigint;
begin
  select count(*) filter (where c.test_contact_digits is null or c.test_email is null),
         count(*) filter (where c.test_email not like '%.' || c.test_contact_digits || '@familyfi.test')
    into v_missing, v_wrong
  from public.customers c;
  perform pg_temp.record('1. existing: every customer has digits and an email with those digits',
    v_missing = 0 and v_wrong = 0, format('%s missing, %s not matching', v_missing, v_wrong));
exception when others then
  perform pg_temp.record('1. existing: every customer has digits and an email with those digits', false, sqlerrm);
end $$;

-- Test 2: every phone is still a test number, and no customer's digits
-- are the last 4 of another customer's typed phone 0000000dddd.
do $$
declare
  v_bad_phone bigint;
  v_clash bigint;
begin
  select count(*) into v_bad_phone from public.customers c where c.phone !~ '^000[0-9]{8}$';
  select count(*) into v_clash
  from public.customers c
  join public.customers other on other.id <> c.id
  where other.phone ~ '^0000000[0-9]{4}$'
    and right(other.phone, 4) = c.test_contact_digits
    and other.phone <> '0000000' || other.test_contact_digits;
  perform pg_temp.record('2. existing: phones are still test numbers, and no digits clash with a typed phone',
    v_bad_phone = 0 and v_clash = 0, format('%s bad phones, %s clashes', v_bad_phone, v_clash));
exception when others then
  perform pg_temp.record('2. existing: phones are still test numbers, and no digits clash with a typed phone', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- THE EMAIL FROM A NAME
-- ---------------------------------------------------------------------

do $$
declare
  v_cases text[][] := array[
    ['Ada Okafor',          '1234', 'ada.okafor.1234@familyfi.test'],
    ['Ada Ngozi Okafor',    '1234', 'ada.okafor.1234@familyfi.test'],
    ['  ADA   okafor  ',    '0001', 'ada.okafor.0001@familyfi.test'],
    ['Adébáyọ̀ Okafor',     '0002', 'adebayo.okafor.0002@familyfi.test'],
    ['Ada-Obi O''Neill',    '0003', 'adaobi.oneill.0003@familyfi.test'],
    ['Ada',                 '0042', 'ada.0042@familyfi.test'],
    ['Ada 123',             '0042', 'ada.0042@familyfi.test'],
    ['123 456',             '0042', 'member.0042@familyfi.test'],
    ['李 雷',               '9999', 'member.9999@familyfi.test']
  ];
  v_failed text := '';
  v_got text;
  v_index integer;
begin
  for v_index in 1..array_length(v_cases, 1) loop
    v_got := public.test_email_for(v_cases[v_index][1], v_cases[v_index][2]);
    if v_got is distinct from v_cases[v_index][3] then
      v_failed := v_failed || format('%s gave %s; ', v_cases[v_index][1], v_got);
    end if;
  end loop;
  perform pg_temp.record('3. email: first and last words, a to z only; one word; no letters gives member',
    v_failed = '', nullif(v_failed, ''));
exception when others then
  perform pg_temp.record('3. email: first and last words, a to z only; one word; no letters gives member', false, sqlerrm);
end $$;

-- Test 4: each part is cut to 30 letters, so the email always fits the
-- column's rule.
do $$
declare
  v_email text := public.test_email_for(repeat('a', 45) || ' ' || repeat('b', 45), '0005');
begin
  perform pg_temp.record('4. email: each part is at most 30 letters',
    v_email = repeat('a', 30) || '.' || repeat('b', 30) || '.0005@familyfi.test', v_email);
exception when others then
  perform pg_temp.record('4. email: each part is at most 30 letters', false, sqlerrm);
end $$;

select pg_temp.expect_refusal('5. email: digits that are not exactly 4 are refused',
  $q$select public.test_email_for('Ada Okafor', '123')$q$, 'bad_request');


-- ---------------------------------------------------------------------
-- SIGN-UP AND JOIN
-- ---------------------------------------------------------------------

-- Test 6: create_household takes no phone. The new customer's phone is
-- "0000000" and their digits, their email is made from their name, and
-- get_profile gives both. The household still gets its accounts.
do $$
declare
  v_result jsonb;
  v_customer public.customers;
  v_profile jsonb;
  v_accounts bigint;
begin
  v_result := public.create_household(
    'Ada Okafor', '1990-01-01', 'wife', '00090009011', '00090009021',
    'Okafor household', true,
    repeat('a', 64), 'test-encrypted-code', 1, repeat('b', 64), 1000, 100000, 100000,
    repeat('c', 64), 30, 180);
  insert into made values ('owner', (v_result ->> 'customer_id')::uuid, (v_result ->> 'household_id')::uuid);
  select * into v_customer from public.customers c where c.id = (v_result ->> 'customer_id')::uuid;
  v_profile := public.get_profile(v_customer.id);
  select count(*) into v_accounts from public.accounts a where a.household_id = (v_result ->> 'household_id')::uuid;
  perform pg_temp.record('6. sign-up: no phone is taken; the phone and email are made from 4 new digits',
    v_customer.phone = '0000000' || v_customer.test_contact_digits
      and v_customer.test_email = 'ada.okafor.' || v_customer.test_contact_digits || '@familyfi.test'
      and v_profile ->> 'test_email' = v_customer.test_email
      and (v_profile ->> 'phone_is_test_contact')::boolean
      and v_profile ->> 'phone' = v_customer.phone
      and v_accounts = 6,
    format('%s %s | %s', v_customer.phone, v_customer.test_email, v_profile::text));
exception when others then
  perform pg_temp.record('6. sign-up: no phone is taken; the phone and email are made from 4 new digits', false, sqlerrm);
end $$;

-- Test 7: join_household takes no phone either. The partner gets their
-- own digits, different from the owner's.
do $$
declare
  v_owner uuid := (select m.customer_id from made m where m.who = 'owner');
  v_result jsonb;
  v_partner public.customers;
  v_owner_digits text;
begin
  perform public.create_invite(v_owner, repeat('d', 64), 'test-encrypted-invite', 1, 10);
  v_result := public.join_household(
    'Chidi Okafor', '1988-02-02', 'husband', '00090009012', '00090009022', true,
    repeat('d', 64), repeat('e', 64), 'test-encrypted-code-2', 1, repeat('f', 64),
    1000, 100000, 100000, 5, 20, repeat('0', 64), 30, 180);
  insert into made values ('partner', (v_result ->> 'customer_id')::uuid, (v_result ->> 'household_id')::uuid);
  select * into v_partner from public.customers c where c.id = (v_result ->> 'customer_id')::uuid;
  select c.test_contact_digits into v_owner_digits from public.customers c where c.id = v_owner;
  perform pg_temp.record('7. join: no phone is taken; the partner gets their own digits',
    v_result ->> 'status' = 'joined'
      and v_partner.phone = '0000000' || v_partner.test_contact_digits
      and v_partner.test_email = 'chidi.okafor.' || v_partner.test_contact_digits || '@familyfi.test'
      and v_partner.test_contact_digits <> v_owner_digits,
    v_result::text);
exception when others then
  perform pg_temp.record('7. join: no phone is taken; the partner gets their own digits', false, sqlerrm);
end $$;

-- Test 8: the old versions, which took a phone, are gone.
do $$
begin
  perform pg_temp.record('8. the old create_household and join_household (with a phone) are gone',
    to_regprocedure('public.create_household(text, text, date, text, text, text, text, boolean, text, text, integer, text, integer, integer, integer, text, integer, integer)') is null
      and to_regprocedure('public.join_household(text, text, date, text, text, text, boolean, text, text, text, integer, text, integer, integer, integer, integer, integer, text, integer, integer)') is null
      and to_regprocedure('public.create_household(text, date, text, text, text, text, boolean, text, text, integer, text, integer, integer, integer, text, integer, integer)') is not null
      and to_regprocedure('public.join_household(text, date, text, text, text, boolean, text, text, text, integer, text, integer, integer, integer, integer, integer, text, integer, integer)') is not null,
    null);
exception when others then
  perform pg_temp.record('8. the old create_household and join_household (with a phone) are gone', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- THE COLUMNS' RULES
-- ---------------------------------------------------------------------

-- A plain test customer, with the given digits and email.
create function pg_temp.insert_customer(p_digits text, p_email text, p_phone text default '00090000001') returns void language sql as $$
  insert into public.customers (
    full_name, phone, date_of_birth, role, nin, bvn,
    verification_status, verification_method, verified_at, test_terms_accepted_at,
    test_contact_digits, test_email
  ) values (
    'Test Fill', p_phone, '1990-01-01', 'wife', '00090000011', '00090000021',
    'verified', 'simulated', now(), now(), p_digits, p_email
  );
$$;

select pg_temp.expect_refusal('9. rules: two customers can never share digits',
  format($q$select pg_temp.insert_customer(%L, %L)$q$,
    (select c.test_contact_digits from public.customers c where c.id = (select m.customer_id from made m where m.who = 'owner')),
    'other.' || (select c.test_contact_digits from public.customers c where c.id = (select m.customer_id from made m where m.who = 'owner')) || '@familyfi.test'),
  'customers_test_contact_digits_unique');

-- Test 10: the email must be in the shape and carry the person's own
-- digits; neither may be empty.
do $$
declare
  v_free text := public.pick_test_contact_digits();
  v_failed text := '';
  v_case text[];
begin
  foreach v_case slice 1 in array array[
    [v_free, 'Ada.' || v_free || '@familyfi.test'],
    [v_free, 'ada.' || v_free || '@familyfi.com'],
    [v_free, 'ada.0000x@familyfi.test'],
    [v_free, 'ada.okafor.' || (case when v_free = '0000' then '0001' else '0000' end) || '@familyfi.test'],
    [v_free, 'adaokafor' || v_free || '@familyfi.test'],
    ['12345', 'ada.12345@familyfi.test'],
    [v_free, null],
    [null, 'ada.' || v_free || '@familyfi.test']
  ] loop
    begin
      perform pg_temp.insert_customer(v_case[1], v_case[2]);
      v_failed := v_failed || format('%s %s was allowed; ', v_case[1], v_case[2]);
    exception when others then
      null;
    end;
  end loop;
  perform pg_temp.record('10. rules: a wrong email shape, wrong digits or an empty value is refused', v_failed = '', nullif(v_failed, ''));
exception when others then
  perform pg_temp.record('10. rules: a wrong email shape, wrong digits or an empty value is refused', false, sqlerrm);
end $$;

-- Test 11: customers still cannot be changed: the guard is back on.
select pg_temp.expect_refusal('11. customers still cannot be changed after the fill',
  format($q$update public.customers set full_name = 'Changed' where id = %L$q$, (select m.customer_id from made m where m.who = 'owner')),
  'is not allowed');


-- ---------------------------------------------------------------------
-- PICKING THE DIGITS
-- ---------------------------------------------------------------------

-- Test 12: with every 4 digits taken but two, and one of those two the
-- end of a typed phone 0000000dddd, the pick gives the other one.
do $$
declare
  v_free text[];
  v_typed text;
  v_left text;
  v_own text;
  v_got text;
begin
  select array_agg(d order by d) into v_free
  from (select lpad(n::text, 4, '0') as d from generate_series(0, 9999) n) x
  where d not in (select c.test_contact_digits from public.customers c
                  union select right(c.phone, 4) from public.customers c where c.phone ~ '^0000000[0-9]{4}$');
  v_typed := v_free[1];
  v_left := v_free[2];
  v_own := v_free[3];
  -- A customer whose typed phone ends in v_typed, with digits v_own.
  perform pg_temp.insert_customer(v_own, 'member.' || v_own || '@familyfi.test', '0000000' || v_typed);
  -- Every other free digits taken, except v_left.
  insert into public.customers (
    full_name, phone, date_of_birth, role, nin, bvn,
    verification_status, verification_method, verified_at, test_terms_accepted_at,
    test_contact_digits, test_email
  )
  select 'Test Fill', '00090000001', '1990-01-01', 'wife', '00090000011', '00090000021',
         'verified', 'simulated', now(), now(), d, 'member.' || d || '@familyfi.test'
  from unnest(v_free[4:]) as d;
  v_got := public.pick_test_contact_digits();
  perform pg_temp.record('12. pick: never another customer''s digits, nor the end of a typed phone',
    v_got = v_left, format('typed %s, left %s, own %s, picked %s', v_typed, v_left, v_own, v_got));
  -- The last free digits are now used, for test 13.
  perform pg_temp.insert_customer(v_left, 'member.' || v_left || '@familyfi.test');
exception when others then
  perform pg_temp.record('12. pick: never another customer''s digits, nor the end of a typed phone', false, sqlerrm);
end $$;

select pg_temp.expect_refusal('13. pick: with none left, it stops with contacts_exhausted',
  $q$select public.pick_test_contact_digits()$q$, 'contacts_exhausted');


-- ---------------------------------------------------------------------
-- WHO MAY CALL WHAT
-- ---------------------------------------------------------------------

do $$
declare
  v_create text := 'public.create_household(text, date, text, text, text, text, boolean, text, text, integer, text, integer, integer, integer, text, integer, integer)';
  v_join text := 'public.join_household(text, date, text, text, text, boolean, text, text, text, integer, text, integer, integer, integer, integer, integer, text, integer, integer)';
  v_wrong text := '';
  v_role text;
begin
  foreach v_role in array array['anon', 'authenticated'] loop
    if has_function_privilege(v_role, v_create, 'execute') then v_wrong := v_wrong || v_role || ' create; '; end if;
    if has_function_privilege(v_role, v_join, 'execute') then v_wrong := v_wrong || v_role || ' join; '; end if;
    if has_function_privilege(v_role, 'public.get_profile(uuid)', 'execute') then v_wrong := v_wrong || v_role || ' profile; '; end if;
  end loop;
  foreach v_role in array array['anon', 'authenticated', 'service_role'] loop
    if has_function_privilege(v_role, 'public.test_email_for(text, text)', 'execute') then v_wrong := v_wrong || v_role || ' email; '; end if;
    if has_function_privilege(v_role, 'public.pick_test_contact_digits()', 'execute') then v_wrong := v_wrong || v_role || ' pick; '; end if;
  end loop;
  if not (has_function_privilege('service_role', v_create, 'execute')
          and has_function_privilege('service_role', v_join, 'execute')
          and has_function_privilege('service_role', 'public.get_profile(uuid)', 'execute')) then
    v_wrong := v_wrong || 'service_role is missing a right; ';
  end if;
  perform pg_temp.record('14. grants: sign-up, join and the profile for service_role only; the helpers for nobody',
    v_wrong = '', nullif(v_wrong, ''));
exception when others then
  perform pg_temp.record('14. grants: sign-up, join and the profile for service_role only; the helpers for nobody', false, sqlerrm);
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

  raise exception E'TEST REPORT: % (% passed, % failed, % recorded, 14 expected). Nothing was saved.\n%',
    case when v_failed = 0 and v_total = 14 then 'ALL PASSED' else 'NOT ALL PASSED' end,
    v_passed, v_failed, v_total, v_report;
end $$;
