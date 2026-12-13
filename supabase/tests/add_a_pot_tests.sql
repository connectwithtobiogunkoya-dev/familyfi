-- FamilyFi: Add a pot, tests
--
-- A self-checking test file, in the same style as
-- settings_and_feedback_tests.sql. Run it once in the Supabase SQL editor
-- ON A COPY of the database, after every migration up to and including
-- 20261214180100_add_a_pot_grants.sql.
--
-- IT LEAVES NO TRACE. Everything below happens inside one database
-- transaction, and the file ends with a deliberate error that carries the
-- test report. That error also discards everything the file did.
--
-- WHAT THESE TESTS CANNOT CHECK
--   * Two members adding a pot at the same instant: that needs two
--     database connections at once. The household lock is what stops
--     them; test 4 shows the limit is kept one after another.
--   * What anon or authenticated may do at run time: this file runs as
--     the admin. Test 12 reads the granted rights instead.
--
-- THE TEST PEOPLE (made up, never the seed family)
--   Ada and Bola Okafor, each with their own household made by
--   create_household.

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
  select encode(sha256(convert_to('pot-test-' || gen_random_uuid()::text, 'UTF8')), 'hex');
$$;

create temporary table made (who text primary key, customer_id uuid, household_id uuid) on commit drop;

do $$
declare
  v_result jsonb;
  v_who text;
begin
  foreach v_who in array array['ada', 'bola'] loop
    v_result := public.create_household(
      initcap(v_who) || ' Okafor', '1990-01-01', 'wife', '00090009012', '00090009022', '', true,
      pg_temp.h(), 'test-encrypted-code', 1, pg_temp.h(), 1000, 100000, 100000,
      pg_temp.h(), 30, 180);
    insert into made values (v_who, (v_result ->> 'customer_id')::uuid, (v_result ->> 'household_id')::uuid);
  end loop;
end $$;

create function pg_temp.id(p_who text) returns uuid language sql as $$
  select m.customer_id from made m where m.who = p_who;
$$;

create function pg_temp.household(p_who text) returns uuid language sql as $$
  select m.household_id from made m where m.who = p_who;
$$;

-- Add a pot for a person, with the app's limit of 6.
create function pg_temp.add(p_who text, p_name text) returns jsonb language sql as $$
  select public.create_pot(pg_temp.id(p_who), p_name, 6);
$$;

create function pg_temp.pots(p_who text) returns integer language sql as $$
  select count(*)::integer from public.accounts a
  where a.household_id = pg_temp.household(p_who) and a.kind = 'pot';
$$;

create function pg_temp.account(p_who text, p_name text) returns uuid language sql as $$
  select a.id from public.accounts a
  where a.household_id = pg_temp.household(p_who) and a.name = p_name;
$$;

create function pg_temp.bank(p_who text) returns uuid language sql as $$
  select a.id from public.accounts a
  where a.household_id = pg_temp.household(p_who) and a.kind = 'bank_source';
$$;

-- One two-entry posting, made by the person.
create function pg_temp.post(p_who text, p_from uuid, p_to uuid, p_amount bigint, p_key text)
returns jsonb language sql as $$
  select public.post_transaction_by(
    pg_temp.household(p_who), 'Test: ' || p_key, p_key,
    jsonb_build_array(
      jsonb_build_object('account_id', p_from, 'amount_kobo', -p_amount),
      jsonb_build_object('account_id', p_to, 'amount_kobo', p_amount)),
    pg_temp.id(p_who));
$$;

create function pg_temp.balance(p_account uuid) returns bigint language sql as $$
  select coalesce(sum(e.amount_kobo), 0)::bigint from public.entries e where e.account_id = p_account;
$$;


-- ---------------------------------------------------------------------
-- ADDING A POT
-- ---------------------------------------------------------------------

-- Test 1: a member adds a pot. It is a pot of their own household, with a
-- 10-digit test account number and a balance of N0.00.
do $$
declare
  v_result jsonb;
  v_pot uuid;
  v_number text;
begin
  v_result := pg_temp.add('ada', 'Holiday');
  v_pot := pg_temp.account('ada', 'Holiday');
  select n.account_number into v_number from public.account_numbers n where n.account_id = v_pot;
  perform pg_temp.record('1. a member adds a pot with an account number and N0.00',
    v_result = '{"status": "added"}'::jsonb
      and v_pot is not null
      and (select a.kind from public.accounts a where a.id = v_pot) = 'pot'
      and v_number ~ '^[0-9]{10}$'
      and pg_temp.balance(v_pot) = 0
      and pg_temp.pots('ada') = 4,
    v_result::text || ' ' || coalesce(v_number, 'no number'));
end $$;

-- Test 2: the name is trimmed, and a run of spaces becomes one.
do $$
declare
  v_result jsonb;
begin
  v_result := pg_temp.add('ada', '  School   run ');
  perform pg_temp.record('2. the name is trimmed and its spaces made single',
    v_result = '{"status": "added"}'::jsonb and pg_temp.account('ada', 'School run') is not null,
    v_result::text);
end $$;

-- Test 3: a name already used in the household, ignoring capitals, is
-- refused, for a pot or any other account. Nothing is added.
do $$
declare
  v_ok boolean := true;
  v_name text;
begin
  foreach v_name in array array['holiday', 'RENT', 'school RUN', 'family wallet', 'Payments out', 'hearth bank'] loop
    v_ok := v_ok and pg_temp.add('ada', v_name) = '{"status": "name_taken"}'::jsonb;
  end loop;
  perform pg_temp.record('3. a name in use, ignoring capitals, is refused',
    v_ok and pg_temp.pots('ada') = 5, 'pots: ' || pg_temp.pots('ada'));
end $$;

-- Test 4: at 6 pots, counting Rent, School fees and Groceries, the next is
-- refused and nothing is added.
do $$
declare
  v_sixth jsonb;
  v_seventh jsonb;
begin
  v_sixth := pg_temp.add('ada', 'Car 2');
  v_seventh := pg_temp.add('ada', 'Gifts');
  perform pg_temp.record('4. at most 6 pots per household',
    v_sixth = '{"status": "added"}'::jsonb
      and v_seventh = '{"status": "limit"}'::jsonb
      and pg_temp.pots('ada') = 6
      and pg_temp.account('ada', 'Gifts') is null,
    v_sixth::text || ' ' || v_seventh::text);
end $$;

-- Test 5: another household may use the same name; each household has its
-- own count.
do $$
declare
  v_result jsonb;
begin
  v_result := pg_temp.add('bola', 'Holiday');
  perform pg_temp.record('5. another household may use the same name',
    v_result = '{"status": "added"}'::jsonb and pg_temp.pots('bola') = 4 and pg_temp.pots('ada') = 6,
    v_result::text);
end $$;

-- Test 6: names that are not 1 to 24 letters A to Z, digits and spaces are
-- refused.
select pg_temp.expect_refusal('6a. an empty name is refused', $q$ select pg_temp.add('bola', '') $q$, 'pot_name_invalid');
select pg_temp.expect_refusal('6b. a name of spaces is refused', $q$ select pg_temp.add('bola', '    ') $q$, 'pot_name_invalid');
select pg_temp.expect_refusal('6c. no name is refused', $q$ select pg_temp.add('bola', null) $q$, 'pot_name_invalid');
select pg_temp.expect_refusal('6d. 25 letters are refused', $q$ select pg_temp.add('bola', repeat('a', 25)) $q$, 'pot_name_invalid');
select pg_temp.expect_refusal('6e. an accented letter is refused', $q$ select pg_temp.add('bola', 'Ọja') $q$, 'pot_name_invalid');
select pg_temp.expect_refusal('6f. a mark is refused', $q$ select pg_temp.add('bola', 'Rent!') $q$, 'pot_name_invalid');
select pg_temp.expect_refusal('6g. a tab is refused', $q$ select pg_temp.add('bola', 'a' || chr(9) || 'b') $q$, 'pot_name_invalid');

-- Test 7: exactly 24 characters, digits included, are allowed.
do $$
declare
  v_result jsonb;
begin
  v_result := pg_temp.add('bola', 'Abcdefghij 0123456789 XY');
  perform pg_temp.record('7. 24 letters, digits and spaces are allowed',
    v_result = '{"status": "added"}'::jsonb, v_result::text);
end $$;

-- Test 8: someone with no household, and values out of range, are refused.
select pg_temp.expect_refusal('8a. someone with no household is refused', $q$ select public.create_pot(gen_random_uuid(), 'Holiday', 6) $q$, 'not_member');
select pg_temp.expect_refusal('8b. no person is refused', $q$ select public.create_pot(null, 'Holiday', 6) $q$, 'bad_request');
select pg_temp.expect_refusal('8c. a limit below 3 is refused', $q$ select public.create_pot(pg_temp.id('bola'), 'Holiday 2', 2) $q$, 'bad_request');
select pg_temp.expect_refusal('8d. a limit above 20 is refused', $q$ select public.create_pot(pg_temp.id('bola'), 'Holiday 2', 21) $q$, 'bad_request');
select pg_temp.expect_refusal('8e. no limit is refused', $q$ select public.create_pot(pg_temp.id('bola'), 'Holiday 2', null) $q$, 'bad_request');


-- ---------------------------------------------------------------------
-- MOVING MONEY STILL WORKS
-- ---------------------------------------------------------------------

-- Test 9: money moves into and out of a new pot through
-- post_transaction_by, and the balances are the sums of the entries.
do $$
declare
  v_wallet uuid := pg_temp.account('ada', 'Family Wallet');
  v_pot uuid := pg_temp.account('ada', 'Holiday');
begin
  -- Money in, keyed 'seed-' so it is a legacy posting.
  perform pg_temp.post('ada', pg_temp.bank('ada'), v_wallet, 500000, 'seed-pot-test-in');
  perform pg_temp.post('ada', v_wallet, v_pot, 200000, 'pot-test-move-1');
  perform pg_temp.post('ada', v_pot, v_wallet, 50000, 'pot-test-move-2');
  perform pg_temp.record('9. money moves into and out of a new pot',
    pg_temp.balance(v_pot) = 150000 and pg_temp.balance(v_wallet) = 350000,
    pg_temp.balance(v_pot)::text || ' ' || pg_temp.balance(v_wallet)::text);
end $$;

-- Test 10: a new pot cannot go below N0.00, like any other.
select pg_temp.expect_refusal('10. a new pot cannot go below N0.00',
  $q$ select pg_temp.post('ada', pg_temp.account('ada', 'Holiday'), pg_temp.account('ada', 'Family Wallet'), 150001, 'pot-test-overdraw') $q$,
  'Not enough money');

-- Test 11: moving money with a new pot makes no reconciliation exception.
do $$
declare
  v_count bigint;
begin
  select count(*) into v_count from public.reconciliation_exceptions x
  where x.household_id = pg_temp.household('ada');
  perform pg_temp.record('11. moves with a new pot make no reconciliation exception', v_count = 0, v_count::text);
end $$;


-- ---------------------------------------------------------------------
-- MEMBERS AND RIGHTS
-- ---------------------------------------------------------------------

-- Test 12: get_household_members gives the family role, and only names
-- and roles.
do $$
declare
  v_members jsonb := public.get_household_members(pg_temp.id('ada'));
begin
  perform pg_temp.record('12. members come with their family role',
    jsonb_array_length(v_members) = 1
      and v_members -> 0 = jsonb_build_object('full_name', 'Ada Okafor', 'member_role', 'owner', 'family_role', 'wife', 'is_you', true),
    v_members::text);
end $$;

-- Test 13: only the service role may run the functions.
do $$
declare
  v_ok boolean := true;
  v_fn text;
begin
  foreach v_fn in array array['public.create_pot(uuid, text, integer)', 'public.get_household_members(uuid)'] loop
    v_ok := v_ok
      and has_function_privilege('service_role', v_fn, 'execute')
      and not has_function_privilege('anon', v_fn, 'execute')
      and not has_function_privilege('authenticated', v_fn, 'execute');
  end loop;
  perform pg_temp.record('13. only the service role may run them', v_ok, null);
end $$;


-- ---------------------------------------------------------------------
-- THE REPORT
-- ---------------------------------------------------------------------
-- The report is delivered as a deliberate error message. The error also
-- throws the whole save away: no trace is left. Read the red message as
-- the report.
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

  raise exception E'TEST REPORT: % (% passed, % failed, % recorded, 23 expected). Nothing was saved.\n%',
    case when v_failed = 0 and v_total = 23 then 'ALL PASSED' else 'NOT ALL PASSED' end,
    v_passed, v_failed, v_total, v_report;
end $$;
