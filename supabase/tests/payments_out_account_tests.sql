-- FamilyFi: Payments out account tests (Tier 2, migration 2)
--
-- A self-checking test file, in the same style as payment_tests.sql. Run
-- it once in the Supabase SQL editor ON A COPY of the database, after
-- every migration up to and including
-- 20261213120100_payments_out_account_grants.sql.
--
-- IT LEAVES NO TRACE. Everything below happens inside one database
-- transaction, and the file ends with a deliberate error that carries the
-- test report. That error also discards everything the file did.
--
-- The ledger's own end-of-save rules (every transaction sums to zero, no
-- wallet or pot below zero) normally run only when a save finishes. Here
-- the save never finishes, so the tests that need them say
-- "set constraints all immediate", which runs them on the spot, and then
-- "set constraints all deferred" to put things back.
--
-- WHAT THESE TESTS CANNOT CHECK
--   * What anon or authenticated may do at run time: this file runs as
--     the admin. Test 12 reads the granted rights instead.
--
-- THE TEST HOUSEHOLDS (made up, never the seed family)
--   Household A   e1000000-0000-4000-8000-000000000001
--     owner A1    e2000000-0000-4000-8000-000000000001
--     bank        e3000000-0000-4000-8000-000000000001
--     wallet      e3000000-0000-4000-8000-000000000002
--     pot         e3000000-0000-4000-8000-000000000003
--     payments out e3000000-0000-4000-8000-000000000004
--   Household B   e1000000-0000-4000-8000-000000000002  (no accounts yet)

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

insert into public.households (id, name) values
  ('e1000000-0000-4000-8000-000000000001', 'Payout Test Household A'),
  ('e1000000-0000-4000-8000-000000000002', 'Payout Test Household B');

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

insert into public.customers (
  id, full_name, phone, date_of_birth, role, nin, bvn,
  verification_status, verification_method, verified_at, test_terms_accepted_at,
  test_contact_digits, test_email
) values
  ('e2000000-0000-4000-8000-000000000001', 'Test Owner A', '00080000001', '1990-01-01', 'wife', '00080000011', '00080000021', 'verified', 'simulated', now(), now(), pg_temp.contact_digits(1), pg_temp.contact_email(1));

insert into public.household_members (household_id, customer_id, member_role) values
  ('e1000000-0000-4000-8000-000000000001', 'e2000000-0000-4000-8000-000000000001', 'owner');

insert into public.accounts (id, household_id, name, kind) values
  ('e3000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'Test Bank',    'bank_source'),
  ('e3000000-0000-4000-8000-000000000002', 'e1000000-0000-4000-8000-000000000001', 'Test Wallet',  'wallet'),
  ('e3000000-0000-4000-8000-000000000003', 'e1000000-0000-4000-8000-000000000001', 'Test Pot',     'pot'),
  ('e3000000-0000-4000-8000-000000000004', 'e1000000-0000-4000-8000-000000000001', 'Payments out', 'payments_out');


-- ---------------------------------------------------------------------
-- THE KIND RULE
-- ---------------------------------------------------------------------

-- Test 1: a payments_out account is accepted (household A's, above).
do $$
begin
  perform pg_temp.record('1. kind: a payments_out account can be created',
    exists (select 1 from public.accounts where id = 'e3000000-0000-4000-8000-000000000004' and kind = 'payments_out'),
    null);
end $$;

-- Test 2: any other new word is still refused.
select pg_temp.expect_refusal('2. kind: an unknown kind is still refused',
  $q$insert into public.accounts (household_id, name, kind) values ('e1000000-0000-4000-8000-000000000002', 'Savings', 'savings')$q$,
  'accounts_kind_allowed');

-- Test 3: a second Payments out account in one household is refused.
select pg_temp.expect_refusal('3. one per household: a second payments_out account is refused',
  $q$insert into public.accounts (household_id, name, kind) values ('e1000000-0000-4000-8000-000000000001', 'Payments out 2', 'payments_out')$q$,
  'accounts_one_payments_out_per_household');

-- Test 4: another household may have its own.
do $$
begin
  insert into public.accounts (household_id, name, kind)
  values ('e1000000-0000-4000-8000-000000000002', 'Payments out', 'payments_out');
  perform pg_temp.record('4. one per household: household B may have its own', true, null);
exception when others then
  perform pg_temp.record('4. one per household: household B may have its own', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- ACCOUNT NUMBERS
-- ---------------------------------------------------------------------

-- Test 5: a Payments out account can never have an account number.
select pg_temp.expect_refusal('5. no NUBAN: a payments_out account cannot have an account number',
  $q$insert into public.account_numbers (account_id, account_number) values ('e3000000-0000-4000-8000-000000000004', '0009999991')$q$,
  'Only a wallet or a pot has one');

-- Test 6: the bank account still cannot have one, with the old message.
select pg_temp.expect_refusal('6. no NUBAN: a bank_source account still cannot have one',
  $q$insert into public.account_numbers (account_id, account_number) values ('e3000000-0000-4000-8000-000000000001', '0009999992')$q$,
  'A bank_source account cannot have an account number');

-- Test 7: a wallet still can.
do $$
begin
  insert into public.account_numbers (account_id, account_number)
  values ('e3000000-0000-4000-8000-000000000002', public.new_account_number());
  perform pg_temp.record('7. no NUBAN: a wallet still gets an account number', true, null);
exception when others then
  perform pg_temp.record('7. no NUBAN: a wallet still gets an account number', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- EVERY HOUSEHOLD HAS ONE
-- ---------------------------------------------------------------------

-- Test 8: every household that existed before this file (and so went
-- through the migration) has exactly one Payments out account.
do $$
declare
  v_missing bigint;
  v_extra bigint;
begin
  select count(*) into v_missing
  from public.households h
  where not exists (select 1 from public.accounts a where a.household_id = h.id and a.kind = 'payments_out');
  select count(*) into v_extra
  from (
    select a.household_id from public.accounts a where a.kind = 'payments_out'
    group by a.household_id having count(*) > 1
  ) x;
  perform pg_temp.record('8. migration: every household has exactly one Payments out account',
    v_missing = 0 and v_extra = 0, format('missing %s, more than one %s', v_missing, v_extra));
end $$;

-- Test 9: a new sign-up gets one, with no number; its wallet and pots
-- still get theirs. (Limits passed high, so none is reached.)
do $$
declare
  v_result jsonb;
  v_household uuid;
  v_out bigint;
  v_out_numbered bigint;
  v_numbered bigint;
begin
  v_result := public.create_household(
    'Test Payout Signup', '00080009001', '1990-01-01', 'wife', '00080009011', '00080009021',
    'Payout Signup household', true,
    repeat('a', 64), 'test-encrypted-code', 1, repeat('b', 64), 1000, 100000, 100000,
    repeat('c', 64), 30, 180);
  v_household := (v_result ->> 'household_id')::uuid;
  select count(*) into v_out from public.accounts a where a.household_id = v_household and a.kind = 'payments_out' and a.name = 'Payments out';
  select count(*) into v_out_numbered from public.accounts a join public.account_numbers n on n.account_id = a.id
    where a.household_id = v_household and a.kind = 'payments_out';
  select count(*) into v_numbered from public.accounts a join public.account_numbers n on n.account_id = a.id
    where a.household_id = v_household and a.kind in ('wallet', 'pot');
  perform pg_temp.record('9. create_household: a new household gets one Payments out account, with no number',
    v_out = 1 and v_out_numbered = 0 and v_numbered = 4,
    format('payments out %s, numbered %s, wallet and pots numbered %s', v_out, v_out_numbered, v_numbered));
exception when others then
  perform pg_temp.record('9. create_household: a new household gets one Payments out account, with no number', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- THE CEILING, ADD MONEY AND MOVE MONEY
-- ---------------------------------------------------------------------

-- Test 10: Add money still books (bank to wallet), then Move money still
-- works (wallet to pot), and both still sum to zero.
do $$
declare
  v_settle jsonb;
  v_wallet bigint;
  v_pot bigint;
begin
  perform public.create_payment_intent('e2000000-0000-4000-8000-000000000001', 500000, pg_temp.ref(1), 200000000, 100000000, 20, 3, 24);
  perform public.attach_gateway_payment('e2000000-0000-4000-8000-000000000001', pg_temp.ref(1), 'gw-payout-test-1');
  v_settle := public.settle_payment(pg_temp.evt(1), 'payment.succeeded', pg_temp.ref(1), 500000, 'NGN', true, 200000000);

  perform public.post_transaction_by(
    'e1000000-0000-4000-8000-000000000001', 'Move money to Test Pot', 'move-payout-test-1',
    jsonb_build_array(
      jsonb_build_object('account_id', 'e3000000-0000-4000-8000-000000000002', 'amount_kobo', -200000),
      jsonb_build_object('account_id', 'e3000000-0000-4000-8000-000000000003', 'amount_kobo', 200000)),
    'e2000000-0000-4000-8000-000000000001');

  set constraints all immediate;
  set constraints all deferred;

  select balance_kobo into v_wallet from public.account_balances where account_id = 'e3000000-0000-4000-8000-000000000002';
  select balance_kobo into v_pot from public.account_balances where account_id = 'e3000000-0000-4000-8000-000000000003';
  perform pg_temp.record('10. still works: Add money books and Move money moves, both summing to zero',
    v_wallet = 300000 and v_pot = 200000, format('settle %s; wallet %s, pot %s', v_settle::text, v_wallet, v_pot));
exception when others then
  perform pg_temp.record('10. still works: Add money books and Move money moves, both summing to zero', false, sqlerrm);
end $$;

-- Test 11: money in Payments out never counts towards the ceiling. A
-- posting from the wallet into Payments out (made by hand here, as
-- send_payment_by will in a later migration) lowers what the household
-- holds by exactly that amount.
do $$
declare
  v_before bigint;
  v_after bigint;
begin
  v_before := public.payment_household_balance('e1000000-0000-4000-8000-000000000001');
  perform public.post_transaction_by(
    'e1000000-0000-4000-8000-000000000001', 'Test: sent out', 'out-test-ceiling-1',
    jsonb_build_array(
      jsonb_build_object('account_id', 'e3000000-0000-4000-8000-000000000002', 'amount_kobo', -100000),
      jsonb_build_object('account_id', 'e3000000-0000-4000-8000-000000000004', 'amount_kobo', 100000)),
    'e2000000-0000-4000-8000-000000000001');
  set constraints all immediate;
  set constraints all deferred;
  v_after := public.payment_household_balance('e1000000-0000-4000-8000-000000000001');
  perform pg_temp.record('11. ceiling: Payments out is not counted in what the household holds',
    v_before - v_after = 100000, format('before %s, after %s', v_before, v_after));
exception when others then
  perform pg_temp.record('11. ceiling: Payments out is not counted in what the household holds', false, sqlerrm);
end $$;

-- Test 12: Profile lists only the wallet and pots, never Payments out.
do $$
declare
  v_profile jsonb;
begin
  v_profile := public.get_profile('e2000000-0000-4000-8000-000000000001');
  perform pg_temp.record('12. hidden: get_profile does not list the Payments out account',
    v_profile is not null and position('Payments out' in (v_profile -> 'accounts')::text) = 0,
    (v_profile -> 'accounts')::text);
exception when others then
  perform pg_temp.record('12. hidden: get_profile does not list the Payments out account', false, sqlerrm);
end $$;

-- Test 13: only the service role may run create_household.
do $$
declare
  v_sig text := 'public.create_household(text, text, date, text, text, text, text, boolean, text, text, integer, text, integer, integer, integer, text, integer, integer)';
begin
  perform pg_temp.record('13. grants: only service_role may run create_household',
    has_function_privilege('service_role', v_sig, 'execute')
      and not has_function_privilege('anon', v_sig, 'execute')
      and not has_function_privilege('authenticated', v_sig, 'execute'),
    null);
exception when others then
  perform pg_temp.record('13. grants: only service_role may run create_household', false, sqlerrm);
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

  raise exception E'TEST REPORT: % (% passed, % failed, % recorded, 13 expected). Nothing was saved.\n%',
    case when v_failed = 0 and v_total = 13 then 'ALL PASSED' else 'NOT ALL PASSED' end,
    v_passed, v_failed, v_total, v_report;
end $$;
