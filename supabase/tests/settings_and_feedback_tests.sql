-- FamilyFi: Settings and feedback, tests (identity steps 4 and 5)
--
-- A self-checking test file, in the same style as sign_in_pin_tests.sql.
-- Run it once in the Supabase SQL editor ON A COPY of the database, after
-- every migration up to and including
-- 20261214170100_settings_and_feedback_grants.sql.
--
-- IT LEAVES NO TRACE. Everything below happens inside one database
-- transaction, and the file ends with a deliberate error that carries the
-- test report. That error also discards everything the file did.
--
-- WHAT THESE TESTS CANNOT CHECK
--   * Two feedback sends at the same instant: that needs two database
--     connections at once. The per-person lock is what stops them; test 9
--     shows the limit is kept one after another.
--   * What anon or authenticated may do at run time: this file runs as
--     the admin. Test 14 reads the granted rights instead.
--
-- THE TEST PEOPLE (made up, never the seed family)
--   Ada, Bola and Cara Okafor, made by create_household with access codes
--   and session tokens whose fingerprints the file knows. Ada and Cara set
--   a PIN; Bola never does.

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
  select encode(sha256(convert_to('settings-test-' || gen_random_uuid()::text, 'UTF8')), 'hex');
$$;

-- A fingerprint for a named code, token or PIN, the same every time.
create function pg_temp.named(p_name text) returns text language sql immutable as $$
  select encode(sha256(convert_to('settings-test-named-' || p_name, 'UTF8')), 'hex');
$$;

create temporary table made (who text primary key, customer_id uuid, household_id uuid) on commit drop;

do $$
declare
  v_result jsonb;
  v_who text;
begin
  foreach v_who in array array['ada', 'bola', 'cara'] loop
    -- The session create_household starts has no recorded start.
    v_result := public.create_household(
      initcap(v_who) || ' Okafor', '1990-01-01', 'wife', '00090009011', '00090009021', '', true,
      pg_temp.named(v_who || '-code'), 'test-encrypted-code', 1, pg_temp.h(), 1000, 100000, 100000,
      pg_temp.named(v_who || '-signup-token'), 30, 180);
    insert into made values (v_who, (v_result ->> 'customer_id')::uuid, (v_result ->> 'household_id')::uuid);
  end loop;
  perform public.set_pin((select m.customer_id from made m where m.who = 'ada'), pg_temp.named('ada-pin'));
  perform public.set_pin((select m.customer_id from made m where m.who = 'cara'), pg_temp.named('cara-pin'));
end $$;

create function pg_temp.id(p_who text) returns uuid language sql as $$
  select m.customer_id from made m where m.who = p_who;
$$;

create function pg_temp.pin_row(p_who text) returns public.customer_pins language sql as $$
  select p.* from public.customer_pins p where p.customer_id = pg_temp.id(p_who);
$$;

-- Sign in with the person's access code, with the given session token.
create function pg_temp.code_session(p_who text, p_token text) returns jsonb language sql as $$
  select public.sign_in_with_code(pg_temp.named(p_who || '-code'), pg_temp.named(p_token), pg_temp.h(), 5, 20, 30, 180);
$$;

create function pg_temp.reset(p_who text, p_token text, p_new_pin text) returns jsonb language sql as $$
  select public.reset_pin_with_access_code(pg_temp.id(p_who), pg_temp.named(p_token), pg_temp.named(p_new_pin));
$$;


-- ---------------------------------------------------------------------
-- A NEW PIN WITHOUT THE OLD ONE
-- ---------------------------------------------------------------------

-- Test 1: a session that began with the access code may set a new PIN
-- without the old one. It also clears a lock and the count.
do $$
declare
  v_result jsonb;
begin
  update public.customer_pins p set wrong_count = 3, locked_until = now() + interval '20 minutes'
  where p.customer_id = pg_temp.id('ada');
  perform pg_temp.code_session('ada', 'ada-code-token');
  v_result := pg_temp.reset('ada', 'ada-code-token', 'ada-new-pin');
  perform pg_temp.record('1. reset: a session begun with the access code sets a new PIN; the lock and count are cleared',
    v_result = '{"status": "changed"}'::jsonb
      and (pg_temp.pin_row('ada')).pin_hash = pg_temp.named('ada-new-pin')
      and (pg_temp.pin_row('ada')).wrong_count = 0
      and (pg_temp.pin_row('ada')).locked_until is null
      and public.check_pin(pg_temp.id('ada'), pg_temp.named('ada-new-pin'), 5, 30) ->> 'status' = 'ok',
    v_result::text);
exception when others then
  perform pg_temp.record('1. reset: a session begun with the access code sets a new PIN; the lock and count are cleared', false, sqlerrm);
end $$;

-- Test 2: a session that began with the PIN may not.
do $$
begin
  perform public.sign_in_with_pin(
    (select c.test_email from public.customers c where c.id = pg_temp.id('ada')),
    pg_temp.named('ada-new-pin'), pg_temp.named('ada-pin-token'), pg_temp.h(), 5, 20, 5, 30, 30, 180);
  if (select s.signed_in_with from public.sessions s where s.token_hash = pg_temp.named('ada-pin-token')) is distinct from 'pin' then
    raise exception 'the PIN session was not made';
  end if;
  perform pg_temp.reset('ada', 'ada-pin-token', 'other-pin');
  perform pg_temp.record('2. reset: a session begun with the PIN is refused', false, 'it was allowed');
exception when others then
  perform pg_temp.record('2. reset: a session begun with the PIN is refused',
    sqlerrm like 'not_allowed:%' and (pg_temp.pin_row('ada')).pin_hash = pg_temp.named('ada-new-pin'), sqlerrm);
end $$;

-- Test 3: a session with no recorded start (made by sign-up) may not.
select pg_temp.expect_refusal('3. reset: a session with no recorded start (sign-up) is refused',
  $q$select pg_temp.reset('ada', 'ada-signup-token', 'other-pin')$q$, 'not_allowed:');

-- Test 4: another person's access-code session, an ended one and an
-- unknown token are all refused.
do $$
declare
  v_failed text := '';
begin
  perform pg_temp.code_session('cara', 'cara-code-token');
  begin
    perform pg_temp.reset('ada', 'cara-code-token', 'other-pin');
    v_failed := v_failed || 'another person''s session was allowed; ';
  exception when others then
    if sqlerrm not like 'not_allowed:%' then v_failed := v_failed || sqlerrm || '; '; end if;
  end;
  update public.sessions s set ended_at = now() where s.token_hash = pg_temp.named('ada-code-token');
  begin
    perform pg_temp.reset('ada', 'ada-code-token', 'other-pin');
    v_failed := v_failed || 'an ended session was allowed; ';
  exception when others then
    if sqlerrm not like 'not_allowed:%' then v_failed := v_failed || sqlerrm || '; '; end if;
  end;
  begin
    perform pg_temp.reset('ada', 'no-such-token', 'other-pin');
    v_failed := v_failed || 'an unknown token was allowed; ';
  exception when others then
    if sqlerrm not like 'not_allowed:%' then v_failed := v_failed || sqlerrm || '; '; end if;
  end;
  perform pg_temp.record('4. reset: another person''s session, an ended one and an unknown token are refused',
    v_failed = '' and (pg_temp.pin_row('ada')).pin_hash = pg_temp.named('ada-new-pin'), nullif(v_failed, ''));
exception when others then
  perform pg_temp.record('4. reset: another person''s session, an ended one and an unknown token are refused', false, sqlerrm);
end $$;

-- Test 5: a person with no PIN gets no_pin, and nothing is made (Set your
-- PIN is the way to make the first one).
do $$
declare
  v_result jsonb;
begin
  perform pg_temp.code_session('bola', 'bola-code-token');
  v_result := pg_temp.reset('bola', 'bola-code-token', 'bola-pin');
  perform pg_temp.record('5. reset: a person with no PIN gets no_pin, and no PIN is made',
    v_result = '{"status": "no_pin"}'::jsonb and pg_temp.pin_row('bola') is null, v_result::text);
exception when others then
  perform pg_temp.record('5. reset: a person with no PIN gets no_pin, and no PIN is made', false, sqlerrm);
end $$;

-- Test 6: change_pin still needs the current PIN, and counts a wrong one.
do $$
declare
  v_result jsonb;
begin
  v_result := public.change_pin(pg_temp.id('cara'), pg_temp.named('not-cara-pin'), pg_temp.named('cara-new'), 5, 30);
  perform pg_temp.record('6. change: the current PIN is still needed, and a wrong one is counted',
    v_result ->> 'status' = 'wrong'
      and (pg_temp.pin_row('cara')).pin_hash = pg_temp.named('cara-pin')
      and (pg_temp.pin_row('cara')).wrong_count = 1,
    v_result::text);
exception when others then
  perform pg_temp.record('6. change: the current PIN is still needed, and a wrong one is counted', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- FEEDBACK
-- ---------------------------------------------------------------------

-- Test 7: feedback is saved with the person's own household, found by the
-- database.
do $$
declare
  v_result jsonb;
  v_row public.feedback;
begin
  v_result := public.submit_feedback(pg_temp.id('ada'), 'The pots are easy to follow.', 3);
  select * into v_row from public.feedback f where f.customer_id = pg_temp.id('ada') order by f.created_at desc limit 1;
  perform pg_temp.record('7. feedback: saved with the person''s own household',
    v_result = '{"status": "sent"}'::jsonb
      and v_row.household_id = (select m.household_id from made m where m.who = 'ada')
      and v_row.body = 'The pots are easy to follow.',
    v_result::text);
exception when others then
  perform pg_temp.record('7. feedback: saved with the person''s own household', false, sqlerrm);
end $$;

-- Test 8: exactly 1,000 characters is allowed; 1,001 is refused.
do $$
declare
  v_result jsonb;
begin
  v_result := public.submit_feedback(pg_temp.id('bola'), repeat('ọ', 1000), 3);
  perform pg_temp.record('8a. feedback: exactly 1,000 characters is saved', v_result = '{"status": "sent"}'::jsonb, v_result::text);
exception when others then
  perform pg_temp.record('8a. feedback: exactly 1,000 characters is saved', false, sqlerrm);
end $$;

select pg_temp.expect_refusal('8b. feedback: 1,001 characters is refused',
  format('select public.submit_feedback(%L, %L, 3)', pg_temp.id('bola'), repeat('a', 1001)),
  'feedback_too_long:');

-- Test 9: 3 a day: the fourth is answered limit, and not saved.
do $$
declare
  v_result jsonb;
  v_count bigint;
begin
  perform public.submit_feedback(pg_temp.id('cara'), 'One', 3);
  perform public.submit_feedback(pg_temp.id('cara'), 'Two', 3);
  perform public.submit_feedback(pg_temp.id('cara'), 'Three', 3);
  v_result := public.submit_feedback(pg_temp.id('cara'), 'Four', 3);
  select count(*) into v_count from public.feedback f where f.customer_id = pg_temp.id('cara');
  perform pg_temp.record('9. feedback: 3 a day; the fourth is limit, and not saved',
    v_result = '{"status": "limit"}'::jsonb and v_count = 3, v_result::text || ' ' || v_count);
exception when others then
  perform pg_temp.record('9. feedback: 3 a day; the fourth is limit, and not saved', false, sqlerrm);
end $$;

-- Test 10: messages from before today's Lagos midnight do not count.
do $$
declare
  v_result jsonb;
begin
  update public.feedback f
  set created_at = (((now() at time zone 'Africa/Lagos')::date)::timestamp at time zone 'Africa/Lagos') - interval '1 minute'
  where f.customer_id = pg_temp.id('cara');
  v_result := public.submit_feedback(pg_temp.id('cara'), 'A new day', 3);
  perform pg_temp.record('10. feedback: yesterday''s messages (Lagos time) do not count',
    v_result = '{"status": "sent"}'::jsonb, v_result::text);
exception when others then
  perform pg_temp.record('10. feedback: yesterday''s messages (Lagos time) do not count', false, sqlerrm);
end $$;

-- Test 11: an empty or blank message, and a person with no household, are
-- refused.
do $$
declare
  v_failed text := '';
  v_case text[];
begin
  foreach v_case slice 1 in array array[
    array[pg_temp.id('ada')::text, '', 'feedback_empty:'],
    array[pg_temp.id('ada')::text, '   ', 'feedback_empty:'],
    array[pg_temp.id('ada')::text, null, 'feedback_empty:'],
    array[gen_random_uuid()::text, 'Hello', 'not_member:']
  ] loop
    begin
      perform public.submit_feedback(v_case[1]::uuid, v_case[2], 3);
      v_failed := v_failed || 'allowed: ' || coalesce(v_case[2], 'null') || '; ';
    exception when others then
      if sqlerrm not like v_case[3] || '%' then v_failed := v_failed || sqlerrm || '; '; end if;
    end;
  end loop;
  perform pg_temp.record('11. feedback: empty, blank, and no household are refused', v_failed = '', nullif(v_failed, ''));
exception when others then
  perform pg_temp.record('11. feedback: empty, blank, and no household are refused', false, sqlerrm);
end $$;

-- Test 12: the table's own rule refuses an over-long or blank body, even
-- written directly.
select pg_temp.expect_refusal('12. rules: the table refuses a blank or over-long body',
  format($q$insert into public.feedback (customer_id, household_id, body) values (%L, %L, '  ')$q$,
    pg_temp.id('ada'), (select m.household_id from made m where m.who = 'ada')),
  'feedback_body_length');

-- Test 13: values made by the server in the wrong form are refused.
do $$
declare
  v_failed text := '';
  v_sql text;
begin
  foreach v_sql in array array[
    format('select public.reset_pin_with_access_code(%L, %L, %L)', pg_temp.id('ada'), 'short', pg_temp.h()),
    format('select public.reset_pin_with_access_code(%L, %L, %L)', pg_temp.id('ada'), pg_temp.h(), 'short'),
    format('select public.reset_pin_with_access_code(null, %L, %L)', pg_temp.h(), pg_temp.h()),
    format('select public.submit_feedback(null, %L, 3)', 'Hello'),
    format('select public.submit_feedback(%L, %L, 0)', pg_temp.id('ada'), 'Hello')
  ] loop
    begin
      execute v_sql;
      v_failed := v_failed || 'allowed: ' || v_sql || '; ';
    exception when others then
      if sqlerrm not like 'bad_request:%' then v_failed := v_failed || sqlerrm || '; '; end if;
    end;
  end loop;
  perform pg_temp.record('13. rules: a server value in the wrong form is a bad_request', v_failed = '', nullif(v_failed, ''));
exception when others then
  perform pg_temp.record('13. rules: a server value in the wrong form is a bad_request', false, sqlerrm);
end $$;

-- Test 14: the functions for the service role only; the table for nobody.
do $$
declare
  v_wrong text := '';
  v_role text;
  v_right text;
begin
  foreach v_role in array array['anon', 'authenticated'] loop
    if has_function_privilege(v_role, 'public.reset_pin_with_access_code(uuid, text, text)', 'execute') then v_wrong := v_wrong || v_role || ' reset; '; end if;
    if has_function_privilege(v_role, 'public.submit_feedback(uuid, text, integer)', 'execute') then v_wrong := v_wrong || v_role || ' feedback; '; end if;
  end loop;
  foreach v_role in array array['anon', 'authenticated', 'service_role'] loop
    foreach v_right in array array['select', 'insert', 'update', 'delete'] loop
      if has_table_privilege(v_role, 'public.feedback', v_right) then v_wrong := v_wrong || v_role || ' ' || v_right || ' feedback table; '; end if;
    end loop;
  end loop;
  if not (has_function_privilege('service_role', 'public.reset_pin_with_access_code(uuid, text, text)', 'execute')
          and has_function_privilege('service_role', 'public.submit_feedback(uuid, text, integer)', 'execute')) then
    v_wrong := v_wrong || 'service_role is missing a right; ';
  end if;
  perform pg_temp.record('14. grants: the functions for service_role only; the table for nobody',
    v_wrong = '', nullif(v_wrong, ''));
exception when others then
  perform pg_temp.record('14. grants: the functions for service_role only; the table for nobody', false, sqlerrm);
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

  raise exception E'TEST REPORT: % (% passed, % failed, % recorded, 15 expected). Nothing was saved.\n%',
    case when v_failed = 0 and v_total = 15 then 'ALL PASSED' else 'NOT ALL PASSED' end,
    v_passed, v_failed, v_total, v_report;
end $$;
