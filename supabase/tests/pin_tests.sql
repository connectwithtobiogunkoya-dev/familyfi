-- FamilyFi: PIN tests (identity step 2, migration 2)
--
-- A self-checking test file, in the same style as send_payment_tests.sql.
-- Run it once in the Supabase SQL editor ON A COPY of the database, after
-- every migration up to and including 20261214140100_pins_grants.sql.
--
-- IT LEAVES NO TRACE. Everything below happens inside one database
-- transaction, and the file ends with a deliberate error that carries the
-- test report. That error also discards everything the file did.
--
-- WHAT THESE TESTS CANNOT CHECK
--   * Two tries for one person at the same instant. That needs two
--     database connections at once, so the row lock is NOT proven here.
--   * Time passing: everything happens inside one save, so now() never
--     moves. Test 9 moves the lock into the past by hand instead.
--   * What anon or authenticated may do at run time: this file runs as
--     the admin. Test 17 reads the granted rights instead.
--   * The hashing: it happens in the app, so these tests use made-up
--     64-character hashes.
--
-- THE TEST HOUSEHOLD (made up, never the seed family)
--   Household P   a1000000-0000-4000-8000-0000000000a1
--     owner P1    a2000000-0000-4000-8000-0000000000a1
--     partner P2  a2000000-0000-4000-8000-0000000000a2
--   Nobody        a2000000-0000-4000-8000-0000000000a3  (no household)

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


-- The test email and 4 digits every customer needs (identity step 1). The
-- digits are picked when the file runs, so they can never clash with a
-- real customer on the copy: never digits already used, never the last 4
-- of a phone 0000000dddd, and never digits already given to another test
-- customer here. Test customer n keeps the same digits for both columns,
-- and the email is test.customer.dddd@familyfi.test.
create temporary table test_contact_given (
  n integer primary key,
  digits text not null unique
) on commit drop;

create function pg_temp.contact_digits(p_n integer) returns text language plpgsql as $$
declare
  v_digits text;
begin
  select g.digits into v_digits from test_contact_given g where g.n = p_n;
  if v_digits is null then
    select d.digits into v_digits
    from (select lpad(s::text, 4, '0') as digits from generate_series(0, 9999) s) d
    where not exists (select 1 from public.customers c where c.test_contact_digits = d.digits)
      and not exists (select 1 from public.customers c where c.phone ~ '^0000000[0-9]{4}$' and right(c.phone, 4) = d.digits)
      and not exists (select 1 from test_contact_given g where g.digits = d.digits)
    order by d.digits
    limit 1;
    if v_digits is null then
      raise exception 'Setup: no free test digits are left for the test customers.';
    end if;
    insert into test_contact_given (n, digits) values (p_n, v_digits);
  end if;
  return v_digits;
end;
$$;

create function pg_temp.contact_email(p_n integer) returns text language sql as $$
  select 'test.customer.' || pg_temp.contact_digits(p_n) || '@familyfi.test';
$$;

insert into public.households (id, name) values
  ('a1000000-0000-4000-8000-0000000000a1', 'PIN Test Household');

insert into public.customers (
  id, full_name, phone, date_of_birth, role, nin, bvn,
  verification_status, verification_method, verified_at, test_terms_accepted_at,
  test_contact_digits, test_email
) values
  ('a2000000-0000-4000-8000-0000000000a1', 'Test Owner P',   '00040000001', '1990-01-01', 'wife',    '00040000011', '00040000021', 'verified', 'simulated', now(), now(), pg_temp.contact_digits(1), pg_temp.contact_email(1)),
  ('a2000000-0000-4000-8000-0000000000a2', 'Test Partner P', '00040000002', '1990-01-01', 'husband', '00040000012', '00040000022', 'verified', 'simulated', now(), now(), pg_temp.contact_digits(2), pg_temp.contact_email(2)),
  ('a2000000-0000-4000-8000-0000000000a3', 'Test Nobody P',  '00040000003', '1990-01-01', 'wife',    '00040000013', '00040000023', 'verified', 'simulated', now(), now(), pg_temp.contact_digits(3), pg_temp.contact_email(3));

insert into public.household_members (household_id, customer_id, member_role) values
  ('a1000000-0000-4000-8000-0000000000a1', 'a2000000-0000-4000-8000-0000000000a1', 'owner'),
  ('a1000000-0000-4000-8000-0000000000a1', 'a2000000-0000-4000-8000-0000000000a2', 'partner');

-- A made-up 64-character hash, different for each n.
create function pg_temp.h(n integer) returns text language sql as $$
  select repeat('a', 60) || lpad(n::text, 4, '0');
$$;

-- The app's limits: 5 wrong tries, then 30 minutes.
create function pg_temp.check(p_customer uuid, p_hash text) returns jsonb language sql as $$
  select public.check_pin(p_customer, p_hash, 5, 30);
$$;

create function pg_temp.pin_row(p_customer uuid) returns public.customer_pins language sql as $$
  select * from public.customer_pins p where p.customer_id = p_customer;
$$;


-- ---------------------------------------------------------------------
-- SETTING THE FIRST PIN
-- ---------------------------------------------------------------------

do $$
declare
  v jsonb := public.set_pin('a2000000-0000-4000-8000-0000000000a1', pg_temp.h(1));
begin
  perform pg_temp.record('1. set_pin stores the hash, with no wrong tries and no lock',
    v ->> 'status' = 'set'
      and (pg_temp.pin_row('a2000000-0000-4000-8000-0000000000a1')).pin_hash = pg_temp.h(1)
      and (pg_temp.pin_row('a2000000-0000-4000-8000-0000000000a1')).wrong_count = 0
      and (pg_temp.pin_row('a2000000-0000-4000-8000-0000000000a1')).locked_until is null,
    v::text);
exception when others then
  perform pg_temp.record('1. set_pin stores the hash, with no wrong tries and no lock', false, sqlerrm);
end $$;

do $$
begin
  perform public.set_pin('a2000000-0000-4000-8000-0000000000a1', pg_temp.h(2));
  perform pg_temp.record('2. a second set_pin is refused (pin_already_set), and the first PIN stays', false, 'it was allowed');
exception when others then
  perform pg_temp.record('2. a second set_pin is refused (pin_already_set), and the first PIN stays',
    sqlerrm like 'pin_already_set:%' and (pg_temp.pin_row('a2000000-0000-4000-8000-0000000000a1')).pin_hash = pg_temp.h(1),
    sqlerrm);
end $$;

select pg_temp.expect_refusal('3. set_pin for a person with no household is refused (not_member)',
  format('select public.set_pin(%L, %L)', 'a2000000-0000-4000-8000-0000000000a3', pg_temp.h(3)), 'not_member:');
select pg_temp.expect_refusal('4. set_pin with a hash not in shape is refused (bad_request)',
  format('select public.set_pin(%L, %L)', 'a2000000-0000-4000-8000-0000000000a2', '1234'), 'bad_request:');


-- ---------------------------------------------------------------------
-- CHECKING A PIN, AND THE LOCK
-- ---------------------------------------------------------------------

do $$
begin
  perform pg_temp.record('5. the right PIN is ok',
    pg_temp.check('a2000000-0000-4000-8000-0000000000a1', pg_temp.h(1)) ->> 'status' = 'ok', null);
exception when others then
  perform pg_temp.record('5. the right PIN is ok', false, sqlerrm);
end $$;

do $$
declare
  v1 jsonb := pg_temp.check('a2000000-0000-4000-8000-0000000000a1', pg_temp.h(9));
  v2 jsonb := pg_temp.check('a2000000-0000-4000-8000-0000000000a1', pg_temp.h(9));
begin
  perform pg_temp.record('6. each wrong PIN is counted and saved, with the tries left',
    v1 ->> 'status' = 'wrong' and (v1 ->> 'tries_left')::int = 4
      and v2 ->> 'status' = 'wrong' and (v2 ->> 'tries_left')::int = 3
      and (pg_temp.pin_row('a2000000-0000-4000-8000-0000000000a1')).wrong_count = 2,
    v1::text || ' ' || v2::text);
exception when others then
  perform pg_temp.record('6. each wrong PIN is counted and saved, with the tries left', false, sqlerrm);
end $$;

do $$
declare
  v jsonb := pg_temp.check('a2000000-0000-4000-8000-0000000000a1', pg_temp.h(1));
begin
  perform pg_temp.record('7. a right PIN resets the count',
    v ->> 'status' = 'ok' and (pg_temp.pin_row('a2000000-0000-4000-8000-0000000000a1')).wrong_count = 0, v::text);
exception when others then
  perform pg_temp.record('7. a right PIN resets the count', false, sqlerrm);
end $$;

do $$
declare
  v jsonb;
  r public.customer_pins;
begin
  for i in 1..4 loop
    perform pg_temp.check('a2000000-0000-4000-8000-0000000000a1', pg_temp.h(9));
  end loop;
  v := pg_temp.check('a2000000-0000-4000-8000-0000000000a1', pg_temp.h(9));
  r := pg_temp.pin_row('a2000000-0000-4000-8000-0000000000a1');
  perform pg_temp.record('8. the fifth wrong PIN in a row locks PIN entry for 30 minutes',
    v ->> 'status' = 'locked'
      and r.locked_until = now() + interval '30 minutes'
      and r.wrong_count = 0,
    v::text);
exception when others then
  perform pg_temp.record('8. the fifth wrong PIN in a row locks PIN entry for 30 minutes', false, sqlerrm);
end $$;

do $$
declare
  v_right jsonb := pg_temp.check('a2000000-0000-4000-8000-0000000000a1', pg_temp.h(1));
  v_wrong jsonb := pg_temp.check('a2000000-0000-4000-8000-0000000000a1', pg_temp.h(9));
  r public.customer_pins := pg_temp.pin_row('a2000000-0000-4000-8000-0000000000a1');
begin
  perform pg_temp.record('9. while locked, even the right PIN is refused, and nothing is counted',
    v_right ->> 'status' = 'locked' and v_wrong ->> 'status' = 'locked'
      and r.wrong_count = 0 and r.locked_until = now() + interval '30 minutes',
    v_right::text);
exception when others then
  perform pg_temp.record('9. while locked, even the right PIN is refused, and nothing is counted', false, sqlerrm);
end $$;

do $$
declare
  v jsonb;
begin
  update public.customer_pins p set locked_until = now() - interval '1 minute'
  where p.customer_id = 'a2000000-0000-4000-8000-0000000000a1';
  v := pg_temp.check('a2000000-0000-4000-8000-0000000000a1', pg_temp.h(1));
  perform pg_temp.record('10. once the lock has passed, the right PIN is ok and the lock is cleared',
    v ->> 'status' = 'ok' and (pg_temp.pin_row('a2000000-0000-4000-8000-0000000000a1')).locked_until is null, v::text);
exception when others then
  perform pg_temp.record('10. once the lock has passed, the right PIN is ok and the lock is cleared', false, sqlerrm);
end $$;

do $$
begin
  perform pg_temp.record('11. a person with no PIN gets no_pin, and nothing is made',
    pg_temp.check('a2000000-0000-4000-8000-0000000000a2', pg_temp.h(1)) ->> 'status' = 'no_pin'
      and pg_temp.pin_row('a2000000-0000-4000-8000-0000000000a2') is null,
    null);
exception when others then
  perform pg_temp.record('11. a person with no PIN gets no_pin, and nothing is made', false, sqlerrm);
end $$;

-- Each call must be refused with bad_request; the count of refusals is the test.
create function pg_temp.refused_bad_request(p_sql text) returns boolean language plpgsql as $$
begin
  execute p_sql;
  return false;
exception when others then
  return sqlerrm like 'bad_request:%';
end;
$$;

do $$
begin
  perform pg_temp.record('12. check_pin with limits or a hash not in shape is refused (bad_request)',
    pg_temp.refused_bad_request(format('select public.check_pin(%L, %L, 0, 30)', 'a2000000-0000-4000-8000-0000000000a1', pg_temp.h(1)))
      and pg_temp.refused_bad_request(format('select public.check_pin(%L, %L, 5, 0)', 'a2000000-0000-4000-8000-0000000000a1', pg_temp.h(1)))
      and pg_temp.refused_bad_request(format('select public.check_pin(%L, %L, 5, 30)', 'a2000000-0000-4000-8000-0000000000a1', '1234'))
      and pg_temp.refused_bad_request(format('select public.change_pin(%L, %L, %L, 5, 30)', 'a2000000-0000-4000-8000-0000000000a1', pg_temp.h(1), 'x')),
    null);
end $$;


-- ---------------------------------------------------------------------
-- CHANGING A PIN
-- ---------------------------------------------------------------------

do $$
declare
  v jsonb := public.change_pin('a2000000-0000-4000-8000-0000000000a1', pg_temp.h(9), pg_temp.h(5), 5, 30);
  r public.customer_pins := pg_temp.pin_row('a2000000-0000-4000-8000-0000000000a1');
begin
  perform pg_temp.record('13. change_pin with the wrong current PIN is counted, and changes nothing',
    v ->> 'status' = 'wrong' and r.pin_hash = pg_temp.h(1) and r.wrong_count = 1, v::text);
exception when others then
  perform pg_temp.record('13. change_pin with the wrong current PIN is counted, and changes nothing', false, sqlerrm);
end $$;

do $$
declare
  v jsonb := public.change_pin('a2000000-0000-4000-8000-0000000000a1', pg_temp.h(1), pg_temp.h(5), 5, 30);
begin
  perform pg_temp.record('14. change_pin with the right current PIN replaces it: the new one works, the old one does not',
    v ->> 'status' = 'changed'
      and (pg_temp.pin_row('a2000000-0000-4000-8000-0000000000a1')).wrong_count = 0
      and pg_temp.check('a2000000-0000-4000-8000-0000000000a1', pg_temp.h(5)) ->> 'status' = 'ok'
      and pg_temp.check('a2000000-0000-4000-8000-0000000000a1', pg_temp.h(1)) ->> 'status' = 'wrong',
    v::text);
exception when others then
  perform pg_temp.record('14. change_pin with the right current PIN replaces it: the new one works, the old one does not', false, sqlerrm);
end $$;

do $$
declare
  v jsonb;
begin
  update public.customer_pins p set locked_until = now() + interval '30 minutes'
  where p.customer_id = 'a2000000-0000-4000-8000-0000000000a1';
  v := public.change_pin('a2000000-0000-4000-8000-0000000000a1', pg_temp.h(5), pg_temp.h(6), 5, 30);
  perform pg_temp.record('15. change_pin while locked is refused, and the PIN stays',
    v ->> 'status' = 'locked' and (pg_temp.pin_row('a2000000-0000-4000-8000-0000000000a1')).pin_hash = pg_temp.h(5), v::text);
exception when others then
  perform pg_temp.record('15. change_pin while locked is refused, and the PIN stays', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- THE SESSION, AND WHO MAY DO WHAT
-- ---------------------------------------------------------------------

do $$
declare
  v_owner jsonb;
  v_partner jsonb;
begin
  insert into public.sessions (customer_id, token_hash, idle_expires_at, absolute_expires_at) values
    ('a2000000-0000-4000-8000-0000000000a1', repeat('b', 64), now() + interval '30 days', now() + interval '180 days'),
    ('a2000000-0000-4000-8000-0000000000a2', repeat('c', 64), now() + interval '30 days', now() + interval '180 days');
  v_owner := public.get_session(repeat('b', 64));
  v_partner := public.get_session(repeat('c', 64));
  perform pg_temp.record('16. get_session says who has a PIN, and gives the test email',
    (v_owner ->> 'has_pin')::boolean = true
      and (v_partner ->> 'has_pin')::boolean = false
      and v_owner ->> 'test_email' = pg_temp.contact_email(1)
      and v_partner ->> 'test_email' = pg_temp.contact_email(2)
      and v_owner ->> 'household_id' = 'a1000000-0000-4000-8000-0000000000a1'
      and position(pg_temp.h(5) in v_owner::text) = 0,
    v_owner::text);
exception when others then
  perform pg_temp.record('16. get_session says who has a PIN, and gives the test email', false, sqlerrm);
end $$;

do $$
begin
  perform pg_temp.record('17. grants: the three functions are for service_role only; nobody may touch the table',
    has_function_privilege('service_role', 'public.set_pin(uuid, text)', 'execute')
      and not has_function_privilege('anon', 'public.set_pin(uuid, text)', 'execute')
      and not has_function_privilege('authenticated', 'public.set_pin(uuid, text)', 'execute')
      and has_function_privilege('service_role', 'public.check_pin(uuid, text, integer, integer)', 'execute')
      and not has_function_privilege('anon', 'public.check_pin(uuid, text, integer, integer)', 'execute')
      and not has_function_privilege('authenticated', 'public.check_pin(uuid, text, integer, integer)', 'execute')
      and has_function_privilege('service_role', 'public.change_pin(uuid, text, text, integer, integer)', 'execute')
      and not has_function_privilege('anon', 'public.change_pin(uuid, text, text, integer, integer)', 'execute')
      and not has_function_privilege('authenticated', 'public.change_pin(uuid, text, text, integer, integer)', 'execute')
      and not has_table_privilege('service_role', 'public.customer_pins', 'select')
      and not has_table_privilege('anon', 'public.customer_pins', 'select')
      and not has_table_privilege('authenticated', 'public.customer_pins', 'select')
      and not has_table_privilege('service_role', 'public.customer_pins', 'update')
      and has_function_privilege('service_role', 'public.get_session(text)', 'execute')
      and not has_function_privilege('anon', 'public.get_session(text)', 'execute'),
    null);
exception when others then
  perform pg_temp.record('17. grants: the three functions are for service_role only; nobody may touch the table', false, sqlerrm);
end $$;

do $$
declare
  v_columns text;
begin
  select string_agg(column_name, ',' order by column_name) into v_columns
  from information_schema.columns
  where table_schema = 'public' and table_name = 'customer_pins';
  perform pg_temp.record('18. the table holds only the hash, the count and the lock (row security on)',
    v_columns = 'customer_id,locked_until,pin_hash,set_at,wrong_count'
      and (select c.relrowsecurity from pg_class c where c.oid = 'public.customer_pins'::regclass),
    v_columns);
exception when others then
  perform pg_temp.record('18. the table holds only the hash, the count and the lock (row security on)', false, sqlerrm);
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

  raise exception E'TEST REPORT: % (% passed, % failed, % recorded, 18 expected). Nothing was saved.\n%',
    case when v_failed = 0 and v_total = 18 then 'ALL PASSED' else 'NOT ALL PASSED' end,
    v_passed, v_failed, v_total, v_report;
end $$;
