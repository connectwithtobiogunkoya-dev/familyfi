-- FamilyFi: sign in with the test email and PIN, tests (identity step 3)
--
-- A self-checking test file, in the same style as pin_tests.sql. Run it
-- once in the Supabase SQL editor ON A COPY of the database, after every
-- migration up to and including
-- 20261214160100_sign_in_with_pin_grants.sql.
--
-- IT LEAVES NO TRACE. Everything below happens inside one database
-- transaction, and the file ends with a deliberate error that carries the
-- test report. That error also discards everything the file did.
--
-- WHAT THESE TESTS CANNOT CHECK
--   * Two sign-ins at the same instant: that needs two database
--     connections at once. The per-visitor lock and check_pin's row lock
--     are what stop them; test 7 shows the count is kept.
--   * How long each answer takes: the app hashes the PIN for every email,
--     known or not, before it asks.
--   * What anon or authenticated may do at run time: this file runs as
--     the admin. Test 14 reads the granted rights instead.
--
-- THE TEST PEOPLE (made up, never the seed family)
--   Ada Okafor and Bola Okafor, made by create_household with access
--   codes whose fingerprints the file knows. Ada sets a PIN; Bola never
--   does. Every test uses its own visitor, so one test's wrong
--   tries never reach another's limit.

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

-- A 64-character fingerprint no other row has.
create function pg_temp.h() returns text language sql volatile as $$
  select encode(sha256(convert_to('sign-in-pin-test-' || gen_random_uuid()::text, 'UTF8')), 'hex');
$$;

-- A fingerprint for a named test visitor or PIN, the same every time.
create function pg_temp.named(p_name text) returns text language sql immutable as $$
  select encode(sha256(convert_to('sign-in-pin-test-named-' || p_name, 'UTF8')), 'hex');
$$;

create temporary table made (who text primary key, customer_id uuid, household_id uuid, email text) on commit drop;

do $$
declare
  v_result jsonb;
  v_who text;
  v_name text;
begin
  foreach v_who in array array['ada', 'bola'] loop
    v_name := initcap(v_who) || ' Okafor';
    v_result := public.create_household(
      v_name, '1990-01-01', 'wife', '00090009011', '00090009021', '', true,
      pg_temp.named(v_who || '-code'), 'test-encrypted-code', 1, pg_temp.h(), 1000, 100000, 100000,
      pg_temp.h(), 30, 180);
    insert into made
    select v_who, (v_result ->> 'customer_id')::uuid, (v_result ->> 'household_id')::uuid, c.test_email
    from public.customers c where c.id = (v_result ->> 'customer_id')::uuid;
  end loop;
  perform public.set_pin((select m.customer_id from made m where m.who = 'ada'), pg_temp.named('right'));
end $$;

-- Sign in as a named visitor, with the app's limits (5 and 20 per
-- visitor; 5 wrong PINs, then 30 minutes).
create function pg_temp.sign_in(p_email text, p_pin text, p_visitor text, p_token text default null) returns jsonb language sql as $$
  select public.sign_in_with_pin(
    p_email, pg_temp.named(p_pin), coalesce(p_token, pg_temp.h()), pg_temp.named(p_visitor),
    5, 20, 5, 30, 30, 180);
$$;

create function pg_temp.email(p_who text) returns text language sql as $$
  select m.email from made m where m.who = p_who;
$$;

create function pg_temp.pin_row(p_who text) returns public.customer_pins language sql as $$
  select p.* from public.customer_pins p where p.customer_id = (select m.customer_id from made m where m.who = p_who);
$$;

create function pg_temp.failures(p_visitor text) returns bigint language sql as $$
  select count(*) from public.auth_attempts a
  where a.kind = 'sign_in_failed' and a.visitor_hash = pg_temp.named(p_visitor);
$$;


-- ---------------------------------------------------------------------
-- SIGNING IN
-- ---------------------------------------------------------------------

-- Test 1: the right email and PIN sign in. The session is Ada's, began
-- with the PIN, and get_session says so.
do $$
declare
  v_token text := pg_temp.h();
  v_result jsonb;
  v_session jsonb;
begin
  v_result := pg_temp.sign_in(pg_temp.email('ada'), 'right', 'visitor-1', v_token);
  v_session := public.get_session(v_token);
  perform pg_temp.record('1. sign-in: the right email and PIN sign in, and the session began with the PIN',
    v_result ->> 'status' = 'signed_in'
      and (v_result ->> 'customer_id')::uuid = (select m.customer_id from made m where m.who = 'ada')
      and (v_result ->> 'household_id')::uuid = (select m.household_id from made m where m.who = 'ada')
      and (select s.signed_in_with from public.sessions s where s.token_hash = v_token) = 'pin'
      and v_session ->> 'signed_in_with' = 'pin'
      and (v_session ->> 'has_pin')::boolean
      and pg_temp.failures('visitor-1') = 0,
    v_result::text || ' | ' || coalesce(v_session::text, 'no session'));
exception when others then
  perform pg_temp.record('1. sign-in: the right email and PIN sign in, and the session began with the PIN', false, sqlerrm);
end $$;

-- Test 2: the email is matched whatever its capitals and outer spaces.
do $$
declare
  v_result jsonb;
begin
  v_result := pg_temp.sign_in('  ' || upper(pg_temp.email('ada')) || ' ', 'right', 'visitor-2');
  perform pg_temp.record('2. sign-in: capitals and outer spaces in the email do not matter',
    v_result ->> 'status' = 'signed_in', v_result::text);
exception when others then
  perform pg_temp.record('2. sign-in: capitals and outer spaces in the email do not matter', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- ONE ANSWER FOR EVERY FAILURE
-- ---------------------------------------------------------------------

-- Test 3: a wrong PIN gives no_match, and is counted twice: once against
-- the account (shared with Send), once against the visitor. No session.
do $$
declare
  v_token text := pg_temp.h();
  v_result jsonb;
begin
  v_result := pg_temp.sign_in(pg_temp.email('ada'), 'wrong', 'visitor-3', v_token);
  perform pg_temp.record('3. wrong PIN: no_match, one wrong try for the account and one for the visitor',
    v_result = '{"status": "no_match"}'::jsonb
      and (pg_temp.pin_row('ada')).wrong_count = 1
      and pg_temp.failures('visitor-3') = 1
      and not exists (select 1 from public.sessions s where s.token_hash = v_token),
    v_result::text);
exception when others then
  perform pg_temp.record('3. wrong PIN: no_match, one wrong try for the account and one for the visitor', false, sqlerrm);
end $$;

-- Test 4: an unknown email gives exactly the same answer as a wrong PIN,
-- and is counted against the visitor.
do $$
declare
  v_unknown jsonb;
  v_empty jsonb;
  v_null jsonb;
begin
  v_unknown := pg_temp.sign_in('nobody.0000@familyfi.test', 'right', 'visitor-4');
  v_empty := pg_temp.sign_in('', 'right', 'visitor-4');
  v_null := public.sign_in_with_pin(null, pg_temp.named('right'), pg_temp.h(), pg_temp.named('visitor-4'), 5, 20, 5, 30, 30, 180);
  perform pg_temp.record('4. unknown email: exactly the answer a wrong PIN gives, and counted',
    v_unknown = '{"status": "no_match"}'::jsonb
      and v_empty = v_unknown and v_null = v_unknown
      and pg_temp.failures('visitor-4') = 3,
    v_unknown::text || ' ' || v_empty::text || ' ' || v_null::text);
exception when others then
  perform pg_temp.record('4. unknown email: exactly the answer a wrong PIN gives, and counted', false, sqlerrm);
end $$;

-- Test 5: an account with no PIN gives the same answer.
do $$
declare
  v_result jsonb;
begin
  v_result := pg_temp.sign_in(pg_temp.email('bola'), 'right', 'visitor-5');
  perform pg_temp.record('5. no PIN set: the same no_match',
    v_result = '{"status": "no_match"}'::jsonb and pg_temp.failures('visitor-5') = 1, v_result::text);
exception when others then
  perform pg_temp.record('5. no PIN set: the same no_match', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- THE PER-ACCOUNT LOCK, SHARED WITH SEND
-- ---------------------------------------------------------------------

-- Test 6: a right PIN resets the account's count (test 3 left it at 1).
do $$
declare
  v_result jsonb;
begin
  v_result := pg_temp.sign_in(pg_temp.email('ada'), 'right', 'visitor-6');
  perform pg_temp.record('6. lock: a right PIN at sign-in resets the count',
    v_result ->> 'status' = 'signed_in' and (pg_temp.pin_row('ada')).wrong_count = 0,
    v_result::text);
exception when others then
  perform pg_temp.record('6. lock: a right PIN at sign-in resets the count', false, sqlerrm);
end $$;

-- Test 7: Send's wrong tries and sign-in's share one count: 4 wrong at
-- Send (check_pin) and 1 wrong at sign-in lock the account. Each sign-in
-- try comes from a new visitor, so no visitor limit is reached.
do $$
declare
  v_ada uuid := (select m.customer_id from made m where m.who = 'ada');
  v_result jsonb;
  n integer;
begin
  for n in 1..4 loop
    perform public.check_pin(v_ada, pg_temp.named('wrong'), 5, 30);
  end loop;
  v_result := pg_temp.sign_in(pg_temp.email('ada'), 'wrong', 'visitor-7a');
  perform pg_temp.record('7. lock: 4 wrong at Send and 1 at sign-in lock the account for 30 minutes',
    v_result = '{"status": "no_match"}'::jsonb
      and (pg_temp.pin_row('ada')).locked_until between now() + interval '29 minutes' and now() + interval '31 minutes',
    v_result::text || ' ' || coalesce((pg_temp.pin_row('ada')).locked_until::text, 'not locked'));
exception when others then
  perform pg_temp.record('7. lock: 4 wrong at Send and 1 at sign-in lock the account for 30 minutes', false, sqlerrm);
end $$;

-- Test 8: while locked, even the right PIN gives the same no_match, no
-- session is made, and Send is locked too.
do $$
declare
  v_token text := pg_temp.h();
  v_result jsonb;
  v_send jsonb;
begin
  v_result := pg_temp.sign_in(pg_temp.email('ada'), 'right', 'visitor-8', v_token);
  v_send := public.check_pin((select m.customer_id from made m where m.who = 'ada'), pg_temp.named('right'), 5, 30);
  perform pg_temp.record('8. lock: while locked the right PIN gives the same no_match; Send is locked too',
    v_result = '{"status": "no_match"}'::jsonb
      and not exists (select 1 from public.sessions s where s.token_hash = v_token)
      and v_send ->> 'status' = 'locked'
      and pg_temp.failures('visitor-8') = 1,
    v_result::text || ' ' || v_send::text);
exception when others then
  perform pg_temp.record('8. lock: while locked the right PIN gives the same no_match; Send is locked too', false, sqlerrm);
end $$;

-- Test 9: once the lock has run out, the right PIN signs in again.
do $$
declare
  v_result jsonb;
begin
  update public.customer_pins p set locked_until = now() - interval '1 second'
  where p.customer_id = (select m.customer_id from made m where m.who = 'ada');
  v_result := pg_temp.sign_in(pg_temp.email('ada'), 'right', 'visitor-9');
  perform pg_temp.record('9. lock: after the lock runs out, the right PIN signs in',
    v_result ->> 'status' = 'signed_in', v_result::text);
exception when others then
  perform pg_temp.record('9. lock: after the lock runs out, the right PIN signs in', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- THE PER-VISITOR LIMITS, SHARED WITH THE ACCESS CODE
-- ---------------------------------------------------------------------

-- Test 10: after 5 failures from one visitor (3 wrong access codes and 2
-- unknown emails), even the right PIN gives too_many_attempts, and
-- nothing is looked up: the account's count does not move.
do $$
declare
  v_result jsonb;
  v_before integer := (pg_temp.pin_row('ada')).wrong_count;
  n integer;
begin
  for n in 1..3 loop
    perform public.sign_in_with_code(pg_temp.h(), pg_temp.h(), pg_temp.named('visitor-10'), 5, 20, 30, 180);
  end loop;
  perform pg_temp.sign_in('nobody.0001@familyfi.test', 'right', 'visitor-10');
  perform pg_temp.sign_in('nobody.0002@familyfi.test', 'right', 'visitor-10');
  v_result := pg_temp.sign_in(pg_temp.email('ada'), 'right', 'visitor-10');
  perform pg_temp.record('10. visitor: 5 failures by access code or PIN, then too_many_attempts with nothing looked up',
    v_result = '{"status": "too_many_attempts"}'::jsonb
      and pg_temp.failures('visitor-10') = 5
      and (pg_temp.pin_row('ada')).wrong_count = v_before,
    v_result::text);
exception when others then
  perform pg_temp.record('10. visitor: 5 failures by access code or PIN, then too_many_attempts with nothing looked up', false, sqlerrm);
end $$;

-- Test 11: the access code still signs in, and its session is marked as
-- having begun with the access code.
do $$
declare
  v_code text := pg_temp.named('bola-code');
  v_token text := pg_temp.h();
  v_result jsonb;
begin
  v_result := public.sign_in_with_code(v_code, v_token, pg_temp.named('visitor-11'), 5, 20, 30, 180);
  perform pg_temp.record('11. access code: still signs in, and the session began with the access code',
    v_result ->> 'status' = 'signed_in'
      and (select s.signed_in_with from public.sessions s where s.token_hash = v_token) = 'access_code'
      and public.get_session(v_token) ->> 'signed_in_with' = 'access_code',
    v_result::text);
exception when others then
  perform pg_temp.record('11. access code: still signs in, and the session began with the access code', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- RULES AND RIGHTS
-- ---------------------------------------------------------------------

-- Test 12: a value made by the server in the wrong form is refused.
do $$
declare
  v_failed text := '';
  v_sql text;
begin
  foreach v_sql in array array[
    format('select public.sign_in_with_pin(%L, %L, %L, %L, 5, 20, 5, 30, 30, 180)', 'a@familyfi.test', 'short', pg_temp.h(), pg_temp.h()),
    format('select public.sign_in_with_pin(%L, %L, %L, %L, 5, 20, 5, 30, 30, 180)', 'a@familyfi.test', pg_temp.h(), 'short', pg_temp.h()),
    format('select public.sign_in_with_pin(%L, %L, %L, %L, 5, 20, 5, 30, 30, 180)', 'a@familyfi.test', pg_temp.h(), pg_temp.h(), null),
    format('select public.sign_in_with_pin(%L, %L, %L, %L, 0, 20, 5, 30, 30, 180)', 'a@familyfi.test', pg_temp.h(), pg_temp.h(), pg_temp.h()),
    format('select public.sign_in_with_pin(%L, %L, %L, %L, 5, 20, 21, 30, 30, 180)', 'a@familyfi.test', pg_temp.h(), pg_temp.h(), pg_temp.h()),
    format('select public.sign_in_with_pin(%L, %L, %L, %L, 5, 20, 5, 0, 30, 180)', 'a@familyfi.test', pg_temp.h(), pg_temp.h(), pg_temp.h())
  ] loop
    begin
      execute v_sql;
      v_failed := v_failed || 'allowed: ' || v_sql || '; ';
    exception when others then
      if sqlerrm not like 'bad_request:%' then
        v_failed := v_failed || sqlerrm || '; ';
      end if;
    end;
  end loop;
  perform pg_temp.record('12. rules: a server value in the wrong form is a bad_request', v_failed = '', nullif(v_failed, ''));
exception when others then
  perform pg_temp.record('12. rules: a server value in the wrong form is a bad_request', false, sqlerrm);
end $$;

-- Test 13: a session may only have begun with the access code or the PIN.
select pg_temp.expect_refusal('13. rules: signed_in_with is access_code, pin or empty',
  format($q$update public.sessions set signed_in_with = 'password' where customer_id = %L$q$,
    (select m.customer_id from made m where m.who = 'ada')),
  'sessions_signed_in_with_allowed');

-- Test 14: only the service role may sign in with a PIN; anon and
-- authenticated may call none of the three functions.
do $$
declare
  v_pin text := 'public.sign_in_with_pin(text, text, text, text, integer, integer, integer, integer, integer, integer)';
  v_code text := 'public.sign_in_with_code(text, text, text, integer, integer, integer, integer)';
  v_wrong text := '';
  v_role text;
begin
  foreach v_role in array array['anon', 'authenticated'] loop
    if has_function_privilege(v_role, v_pin, 'execute') then v_wrong := v_wrong || v_role || ' pin; '; end if;
    if has_function_privilege(v_role, v_code, 'execute') then v_wrong := v_wrong || v_role || ' code; '; end if;
    if has_function_privilege(v_role, 'public.get_session(text)', 'execute') then v_wrong := v_wrong || v_role || ' session; '; end if;
  end loop;
  if not (has_function_privilege('service_role', v_pin, 'execute')
          and has_function_privilege('service_role', v_code, 'execute')
          and has_function_privilege('service_role', 'public.get_session(text)', 'execute')) then
    v_wrong := v_wrong || 'service_role is missing a right; ';
  end if;
  perform pg_temp.record('14. grants: sign-in and sessions for service_role only',
    v_wrong = '', nullif(v_wrong, ''));
exception when others then
  perform pg_temp.record('14. grants: sign-in and sessions for service_role only', false, sqlerrm);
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
