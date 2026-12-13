-- FamilyFi: payment tests (Slice 7)
--
-- A self-checking test file, in the same style as ledger_tests.sql. Run it
-- once in the Supabase SQL editor, after every migration up to and
-- including 20261128160100_member_payment_reads_grants.sql.
--
-- IT LEAVES NO TRACE. Everything below happens inside one database
-- transaction, and the file ends with a deliberate error that carries the
-- test report. That error also discards everything the file did: no test
-- household, no test payment and no test money stays behind.
--
-- WHAT THESE TESTS CANNOT CHECK
--   * Two webhooks for the same payment at the same instant. That needs two
--     separate database connections working at once. The row lock and the
--     household lock are NOT proven by this file.
--   * What anon or authenticated may do. This file runs as the admin.
--   * Anything about the payment company's gw_ tables: these functions
--     never touch them.
--
-- HOW EACH TEST WORKS
--   * A test that must be REFUSED tries it. If the database refuses it with
--     the code we expect, the test records "pass"; otherwise "FAIL".
--   * A test that must WORK does it and checks the outcome.
--   * Times: everything here happens inside one save, so now() never moves.
--     The tests about old pending payments add payments whose creation
--     time is set 25 hours back.
--
-- THE TEST HOUSEHOLDS (made up, never the seed family)
--   Household A   f1000000-0000-4000-8000-000000000001
--     owner A1    f2000000-0000-4000-8000-000000000001
--     partner A2  f2000000-0000-4000-8000-000000000002
--     bank        f3000000-0000-4000-8000-000000000001
--     wallet      f3000000-0000-4000-8000-000000000002
--     pot         f3000000-0000-4000-8000-000000000003
--   Household B   f1000000-0000-4000-8000-000000000002
--     owner B1    f2000000-0000-4000-8000-000000000003
--   Nobody        f2000000-0000-4000-8000-000000000004  (no household)
--
-- THE LIMITS PASSED IN (the plan's numbers)
--   ceiling 200,000,000 kobo; most per payment 100,000,000 kobo;
--   20 attempts in 24 hours; 3 pending at once; waiting payments older
--   than 24 hours are turned into abandoned first. Some tests pass other
--   numbers on purpose, to reach a limit quickly; each says so.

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

-- A reference or event id for test n: the prefix and n, padded with zeros
-- to 26 characters (zeros and digits are in the Crockford alphabet).
create function pg_temp.ref(n integer) returns text language sql as $$
  select 'fp_' || lpad(n::text, 26, '0');
$$;
create function pg_temp.evt(n integer) returns text language sql as $$
  select 'evt_' || lpad(n::text, 26, '0');
$$;

insert into public.households (id, name) values
  ('f1000000-0000-4000-8000-000000000001', 'Payment Test Household A'),
  ('f1000000-0000-4000-8000-000000000002', 'Payment Test Household B');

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
  ('f2000000-0000-4000-8000-000000000001', 'Test Owner A',   '00090000001', '1990-01-01', 'wife',    '00090000011', '00090000021', 'verified', 'simulated', now(), now(), pg_temp.contact_digits(1), pg_temp.contact_email(1)),
  ('f2000000-0000-4000-8000-000000000002', 'Test Partner A', '00090000002', '1990-01-01', 'husband', '00090000012', '00090000022', 'verified', 'simulated', now(), now(), pg_temp.contact_digits(2), pg_temp.contact_email(2)),
  ('f2000000-0000-4000-8000-000000000003', 'Test Owner B',   '00090000003', '1990-01-01', 'wife',    '00090000013', '00090000023', 'verified', 'simulated', now(), now(), pg_temp.contact_digits(3), pg_temp.contact_email(3)),
  ('f2000000-0000-4000-8000-000000000004', 'Test Nobody',    '00090000004', '1990-01-01', 'wife',    '00090000014', '00090000024', 'verified', 'simulated', now(), now(), pg_temp.contact_digits(4), pg_temp.contact_email(4));

insert into public.household_members (household_id, customer_id, member_role) values
  ('f1000000-0000-4000-8000-000000000001', 'f2000000-0000-4000-8000-000000000001', 'owner'),
  ('f1000000-0000-4000-8000-000000000001', 'f2000000-0000-4000-8000-000000000002', 'partner'),
  ('f1000000-0000-4000-8000-000000000002', 'f2000000-0000-4000-8000-000000000003', 'owner');

insert into public.accounts (id, household_id, name, kind) values
  ('f3000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 'Test Bank',   'bank_source'),
  ('f3000000-0000-4000-8000-000000000002', 'f1000000-0000-4000-8000-000000000001', 'Test Wallet', 'wallet'),
  ('f3000000-0000-4000-8000-000000000003', 'f1000000-0000-4000-8000-000000000001', 'Test Pot',    'pot');

-- The wallet and pots of household A, in kobo.
create function pg_temp.balance_a() returns bigint language sql as $$
  select public.payment_household_balance('f1000000-0000-4000-8000-000000000001');
$$;

-- How many ledger transactions carry this payment's key.
create function pg_temp.bookings(p_reference text) returns bigint language sql as $$
  select count(*) from public.transactions t
  where t.household_id = 'f1000000-0000-4000-8000-000000000001'
    and t.idempotency_key = 'pay:' || p_reference;
$$;

-- Records one result.
create function pg_temp.record(p_name text, p_ok boolean, p_detail text) returns void language sql as $$
  insert into test_results (test_name, result, detail)
  values (p_name, case when p_ok then 'pass' else 'FAIL' end, p_detail);
$$;

-- Runs a statement that must be refused with the given code.
create function pg_temp.expect_refusal(p_name text, p_sql text, p_code text) returns void language plpgsql as $$
begin
  execute p_sql;
  perform pg_temp.record(p_name, false, 'it was allowed');
exception
  when others then
    perform pg_temp.record(p_name, sqlerrm like p_code || ':%' or sqlerrm like '%' || p_code || '%', sqlerrm);
end;
$$;


-- ---------------------------------------------------------------------
-- create_payment_intent
-- ---------------------------------------------------------------------

-- Test 1: a member starts a payment; it is pending, for their household.
do $$
declare
  v_result jsonb;
  v_row public.payment_intents;
begin
  v_result := public.create_payment_intent(
    'f2000000-0000-4000-8000-000000000001', 100000, pg_temp.ref(1),
    200000000, 100000000, 20, 3, 24);
  select * into v_row from public.payment_intents where reference = pg_temp.ref(1);
  perform pg_temp.record('1. create: a member starts a pending payment for their own household',
    v_result ->> 'reference' = pg_temp.ref(1)
      and (v_result ->> 'amount_kobo')::bigint = 100000
      and v_row.status = 'pending'
      and v_row.household_id = 'f1000000-0000-4000-8000-000000000001'
      and v_row.created_by = 'f2000000-0000-4000-8000-000000000001'
      and v_row.currency = 'NGN',
    v_result::text);
exception when others then
  perform pg_temp.record('1. create: a member starts a pending payment for their own household', false, sqlerrm);
end $$;

-- Tests 2 to 5: refusals.
select pg_temp.expect_refusal('2. create: someone with no household is refused (not_member)',
  $q$select public.create_payment_intent('f2000000-0000-4000-8000-000000000004', 100000, pg_temp.ref(90), 200000000, 100000000, 20, 3, 24)$q$,
  'not_member');
select pg_temp.expect_refusal('3. create: an amount of 0 is refused (bad_request)',
  $q$select public.create_payment_intent('f2000000-0000-4000-8000-000000000001', 0, pg_temp.ref(91), 200000000, 100000000, 20, 3, 24)$q$,
  'bad_request');
select pg_temp.expect_refusal('4. create: an amount over the maximum is refused (bad_request)',
  $q$select public.create_payment_intent('f2000000-0000-4000-8000-000000000001', 100000001, pg_temp.ref(92), 200000000, 100000000, 20, 3, 24)$q$,
  'bad_request');
-- A ceiling of 150,000 passed on purpose: 100,000 is already pending, so
-- 100,000 more would pass it.
select pg_temp.expect_refusal('5. create: the ceiling counts other pending payments (ceiling)',
  $q$select public.create_payment_intent('f2000000-0000-4000-8000-000000000001', 100000, pg_temp.ref(93), 150000, 100000000, 20, 3, 24)$q$,
  'ceiling');

-- Test 6: the attempts limit. One payment was started in 24 hours, and the
-- limit passed on purpose is 1.
select pg_temp.expect_refusal('6. create: over the attempts limit is refused (limit_attempts)',
  $q$select public.create_payment_intent('f2000000-0000-4000-8000-000000000001', 100000, pg_temp.ref(94), 200000000, 100000000, 1, 3, 24)$q$,
  'limit_attempts');

-- Payments 2 and 3, so three are pending; then a fourth is refused.
select public.create_payment_intent('f2000000-0000-4000-8000-000000000001', 100000, pg_temp.ref(2), 200000000, 100000000, 20, 3, 24);
select public.create_payment_intent('f2000000-0000-4000-8000-000000000001', 100000, pg_temp.ref(3), 200000000, 100000000, 20, 3, 24);
select pg_temp.expect_refusal('7. create: a fourth pending payment is refused (too_many_pending)',
  $q$select public.create_payment_intent('f2000000-0000-4000-8000-000000000001', 100000, pg_temp.ref(95), 200000000, 100000000, 20, 3, 24)$q$,
  'too_many_pending');


-- ---------------------------------------------------------------------
-- attach_gateway_payment
-- ---------------------------------------------------------------------

do $$
declare
  v_first jsonb;
  v_again jsonb;
begin
  v_first := public.attach_gateway_payment('f2000000-0000-4000-8000-000000000001', pg_temp.ref(1), 'gw-test-1');
  v_again := public.attach_gateway_payment('f2000000-0000-4000-8000-000000000001', pg_temp.ref(1), 'gw-test-1');
  perform pg_temp.record('8. attach: the id is recorded once; the same id again is unchanged',
    v_first ->> 'status' = 'attached' and v_again ->> 'status' = 'unchanged'
      and (select gateway_payment_id from public.payment_intents where reference = pg_temp.ref(1)) = 'gw-test-1',
    v_first::text || ' ' || v_again::text);
exception when others then
  perform pg_temp.record('8. attach: the id is recorded once; the same id again is unchanged', false, sqlerrm);
end $$;

select pg_temp.expect_refusal('9. attach: a different id is refused (gateway_id_differs)',
  $q$select public.attach_gateway_payment('f2000000-0000-4000-8000-000000000001', pg_temp.ref(1), 'gw-test-other')$q$,
  'gateway_id_differs');
select pg_temp.expect_refusal('10. attach: another household''s member cannot touch it (not_found)',
  $q$select public.attach_gateway_payment('f2000000-0000-4000-8000-000000000003', pg_temp.ref(2), 'gw-test-2')$q$,
  'not_found');


-- ---------------------------------------------------------------------
-- settle_payment: a success, and repeats
-- ---------------------------------------------------------------------

do $$
declare
  v_before bigint := pg_temp.balance_a();
  v_result jsonb;
  v_row public.payment_intents;
  v_tx public.transactions;
begin
  v_result := public.settle_payment(pg_temp.evt(1), 'payment.succeeded', pg_temp.ref(1), 100000, 'NGN', true, 200000000);
  select * into v_row from public.payment_intents where reference = pg_temp.ref(1);
  select * into v_tx from public.transactions where id = v_row.transaction_id;
  perform pg_temp.record('11. settle: a success books bank to wallet once, by the starter, keyed pay:<reference>',
    v_result ->> 'status' = 'settled'
      and v_row.status = 'succeeded'
      and v_tx.idempotency_key = 'pay:' || pg_temp.ref(1)
      and v_tx.created_by = 'f2000000-0000-4000-8000-000000000001'
      and v_tx.description = 'Add money to the wallet'
      and pg_temp.balance_a() = v_before + 100000
      and pg_temp.bookings(pg_temp.ref(1)) = 1
      and (select outcome from public.payment_webhook_events where event_id = pg_temp.evt(1)) = 'settled',
    v_result::text);
exception when others then
  perform pg_temp.record('11. settle: a success books bank to wallet once, by the starter, keyed pay:<reference>', false, sqlerrm);
end $$;

do $$
declare
  v_result jsonb;
begin
  v_result := public.settle_payment(pg_temp.evt(1), 'payment.succeeded', pg_temp.ref(1), 100000, 'NGN', true, 200000000);
  perform pg_temp.record('12. settle: the same event again is a duplicate and changes nothing',
    v_result ->> 'status' = 'duplicate' and pg_temp.bookings(pg_temp.ref(1)) = 1,
    v_result::text);
exception when others then
  perform pg_temp.record('12. settle: the same event again is a duplicate and changes nothing', false, sqlerrm);
end $$;

do $$
declare
  v_result jsonb;
begin
  v_result := public.settle_payment(pg_temp.evt(2), 'payment.succeeded', pg_temp.ref(1), 100000, 'NGN', true, 200000000);
  perform pg_temp.record('13. settle: a second success under a new id is ignored; still one booking',
    v_result ->> 'status' = 'ignored' and pg_temp.bookings(pg_temp.ref(1)) = 1,
    v_result::text);
exception when others then
  perform pg_temp.record('13. settle: a second success under a new id is ignored; still one booking', false, sqlerrm);
end $$;

do $$
declare
  v_result jsonb;
begin
  v_result := public.settle_payment(pg_temp.evt(3), 'payment.failed', pg_temp.ref(1), 100000, 'NGN', true, 200000000);
  perform pg_temp.record('14. settle: a failure after a success is ignored; the booking stays',
    v_result ->> 'status' = 'ignored'
      and (select status from public.payment_intents where reference = pg_temp.ref(1)) = 'succeeded'
      and pg_temp.bookings(pg_temp.ref(1)) = 1,
    v_result::text);
exception when others then
  perform pg_temp.record('14. settle: a failure after a success is ignored; the booking stays', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- settle_payment: held payments, and release
-- ---------------------------------------------------------------------

do $$
declare
  v_result jsonb;
  v_release jsonb;
begin
  v_result := public.settle_payment(pg_temp.evt(4), 'payment.succeeded', pg_temp.ref(2), 99999, 'NGN', true, 200000000);
  v_release := public.release_held_payment(pg_temp.ref(2), true, 200000000);
  perform pg_temp.record('15. settle: a different amount is held (amount_mismatch) and release leaves it held',
    v_result ->> 'status' = 'held'
      and v_release ->> 'status' = 'held'
      and (select status || '/' || held_reason from public.payment_intents where reference = pg_temp.ref(2)) = 'held/amount_mismatch'
      and pg_temp.bookings(pg_temp.ref(2)) = 0,
    v_result::text || ' ' || v_release::text);
exception when others then
  perform pg_temp.record('15. settle: a different amount is held (amount_mismatch) and release leaves it held', false, sqlerrm);
end $$;

do $$
declare
  v_result jsonb;
  v_before bigint;
  v_release jsonb;
begin
  v_result := public.settle_payment(pg_temp.evt(5), 'payment.succeeded', pg_temp.ref(3), 100000, 'NGN', false, 200000000);
  v_before := pg_temp.balance_a();
  v_release := public.release_held_payment(pg_temp.ref(3), true, 200000000);
  perform pg_temp.record('16. settle: writes off holds it (writes_off); release with writes on books it once',
    v_result ->> 'status' = 'held'
      and v_release ->> 'status' = 'settled'
      and (select status from public.payment_intents where reference = pg_temp.ref(3)) = 'succeeded'
      and pg_temp.balance_a() = v_before + 100000
      and pg_temp.bookings(pg_temp.ref(3)) = 1,
    v_result::text || ' ' || v_release::text);
exception when others then
  perform pg_temp.record('16. settle: writes off holds it (writes_off); release with writes on books it once', false, sqlerrm);
end $$;

do $$
declare
  v_result jsonb;
  v_still jsonb;
  v_release jsonb;
begin
  perform public.create_payment_intent('f2000000-0000-4000-8000-000000000001', 100000, pg_temp.ref(4), 200000000, 100000000, 20, 3, 24);
  -- A ceiling of 1 kobo passed on purpose, so the money cannot fit.
  v_result := public.settle_payment(pg_temp.evt(6), 'payment.succeeded', pg_temp.ref(4), 100000, 'NGN', true, 1);
  v_still := public.release_held_payment(pg_temp.ref(4), true, 1);
  v_release := public.release_held_payment(pg_temp.ref(4), true, 200000000);
  perform pg_temp.record('17. settle: over the ceiling holds it (ceiling); release when it fits books it',
    v_result ->> 'status' = 'held'
      and v_still ->> 'status' = 'held'
      and v_release ->> 'status' = 'settled'
      and pg_temp.bookings(pg_temp.ref(4)) = 1,
    v_result::text || ' ' || v_still::text || ' ' || v_release::text);
exception when others then
  perform pg_temp.record('17. settle: over the ceiling holds it (ceiling); release when it fits books it', false, sqlerrm);
end $$;

do $$
declare
  v_result jsonb;
begin
  v_result := public.release_held_payment(pg_temp.ref(1), true, 200000000);
  perform pg_temp.record('18. release: a payment that is not held gives not_held',
    v_result ->> 'status' = 'not_held', v_result::text);
exception when others then
  perform pg_temp.record('18. release: a payment that is not held gives not_held', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- settle_payment: failures, late successes, unknown payments
-- ---------------------------------------------------------------------

do $$
declare
  v_failed jsonb;
  v_success jsonb;
begin
  perform public.create_payment_intent('f2000000-0000-4000-8000-000000000001', 100000, pg_temp.ref(5), 200000000, 100000000, 20, 3, 24);
  v_failed := public.settle_payment(pg_temp.evt(7), 'payment.failed', pg_temp.ref(5), 100000, 'NGN', true, 200000000);
  v_success := public.settle_payment(pg_temp.evt(8), 'payment.succeeded', pg_temp.ref(5), 100000, 'NGN', true, 200000000);
  perform pg_temp.record('19. settle: a failure fails it; a success after it is still taken',
    v_failed ->> 'status' = 'failed'
      and v_success ->> 'status' = 'settled'
      and pg_temp.bookings(pg_temp.ref(5)) = 1,
    v_failed::text || ' ' || v_success::text);
exception when others then
  perform pg_temp.record('19. settle: a failure fails it; a success after it is still taken', false, sqlerrm);
end $$;

do $$
declare
  v_expired integer;
  v_success jsonb;
begin
  -- A payment started 25 hours ago, set directly so its time is in the past.
  insert into public.payment_intents (reference, household_id, created_by, amount_kobo, created_at)
  values (pg_temp.ref(6), 'f1000000-0000-4000-8000-000000000001', 'f2000000-0000-4000-8000-000000000001', 100000, now() - interval '25 hours');
  v_expired := public.expire_pending_payments(24);
  v_success := public.settle_payment(pg_temp.evt(9), 'payment.succeeded', pg_temp.ref(6), 100000, 'NGN', true, 200000000);
  perform pg_temp.record('20. expire: an old pending payment becomes abandoned; a late success is still taken',
    v_expired >= 1
      and v_success ->> 'status' = 'settled'
      and (select abandoned_at is not null and status = 'succeeded' from public.payment_intents where reference = pg_temp.ref(6)),
    v_expired::text || ' ' || v_success::text);
exception when others then
  perform pg_temp.record('20. expire: an old pending payment becomes abandoned; a late success is still taken', false, sqlerrm);
end $$;

do $$
declare
  v_result jsonb;
begin
  v_result := public.settle_payment(pg_temp.evt(10), 'payment.succeeded', pg_temp.ref(999), 100000, 'NGN', true, 200000000);
  perform pg_temp.record('21. settle: an unknown reference is recorded as such and changes nothing else',
    v_result ->> 'status' = 'unknown_reference'
      and (select outcome = 'unknown_reference' and payment_id is null from public.payment_webhook_events where event_id = pg_temp.evt(10)),
    v_result::text);
exception when others then
  perform pg_temp.record('21. settle: an unknown reference is recorded as such and changes nothing else', false, sqlerrm);
end $$;

select pg_temp.expect_refusal('22. settle: an event id not in the expected form is refused (bad_request)',
  $q$select public.settle_payment('evt_x', 'payment.succeeded', pg_temp.ref(1), 100000, 'NGN', true, 200000000)$q$,
  'bad_request');


-- ---------------------------------------------------------------------
-- The partner, and the table rules
-- ---------------------------------------------------------------------

do $$
declare
  v_result jsonb;
begin
  perform public.create_payment_intent('f2000000-0000-4000-8000-000000000002', 100000, pg_temp.ref(7), 200000000, 100000000, 20, 3, 24);
  v_result := public.settle_payment(pg_temp.evt(11), 'payment.succeeded', pg_temp.ref(7), 100000, 'NGN', true, 200000000);
  perform pg_temp.record('23. settle: a partner''s payment is booked with the partner as maker',
    v_result ->> 'status' = 'settled'
      and (select t.created_by from public.transactions t
           where t.idempotency_key = 'pay:' || pg_temp.ref(7)) = 'f2000000-0000-4000-8000-000000000002',
    v_result::text);
exception when others then
  perform pg_temp.record('23. settle: a partner''s payment is booked with the partner as maker', false, sqlerrm);
end $$;

select pg_temp.expect_refusal('24. rules: a succeeded payment cannot go back to pending',
  $q$update public.payment_intents set status = 'pending', succeeded_at = null, transaction_id = null where reference = pg_temp.ref(1)$q$,
  'cannot move');
select pg_temp.expect_refusal('25. rules: a payment cannot be deleted',
  $q$delete from public.payment_intents where reference = pg_temp.ref(1)$q$,
  'not allowed');


-- ---------------------------------------------------------------------
-- create_payment_intent: this household's stale waiting payments
-- ---------------------------------------------------------------------

-- A payment of household A's started 25 hours ago, still pending.
-- Test 26 passes a pending limit of 1 on purpose: without the expiry, the
-- stale payment would block the new one.
do $$
declare
  v_result jsonb;
begin
  insert into public.payment_intents (reference, household_id, created_by, amount_kobo, created_at)
  values (pg_temp.ref(30), 'f1000000-0000-4000-8000-000000000001', 'f2000000-0000-4000-8000-000000000001', 100000, now() - interval '25 hours');
  v_result := public.create_payment_intent('f2000000-0000-4000-8000-000000000001', 100000, pg_temp.ref(31), 200000000, 100000000, 20, 1, 24);
  perform pg_temp.record('26. create: a stale pending payment is abandoned first and no longer blocks a new one',
    v_result ->> 'reference' = pg_temp.ref(31)
      and (select status = 'abandoned' and abandoned_at is not null from public.payment_intents where reference = pg_temp.ref(30))
      and (select status from public.payment_intents where reference = pg_temp.ref(31)) = 'pending',
    v_result::text);
exception when others then
  perform pg_temp.record('26. create: a stale pending payment is abandoned first and no longer blocks a new one', false, sqlerrm);
end $$;

-- Payment 31 is pending and fresh; with a pending limit of 1 (on purpose)
-- another is refused.
select pg_temp.expect_refusal('27. create: a fresh pending payment still counts (too_many_pending)',
  $q$select public.create_payment_intent('f2000000-0000-4000-8000-000000000001', 100000, pg_temp.ref(32), 200000000, 100000000, 20, 1, 24)$q$,
  'too_many_pending');

-- A payment of household B's started 25 hours ago. Household A starts a
-- payment; B's stays pending.
do $$
declare
  v_result jsonb;
begin
  insert into public.payment_intents (reference, household_id, created_by, amount_kobo, created_at)
  values (pg_temp.ref(33), 'f1000000-0000-4000-8000-000000000002', 'f2000000-0000-4000-8000-000000000003', 100000, now() - interval '25 hours');
  v_result := public.create_payment_intent('f2000000-0000-4000-8000-000000000001', 100000, pg_temp.ref(34), 200000000, 100000000, 20, 3, 24);
  perform pg_temp.record('28. create: another household''s stale payment is untouched',
    v_result ->> 'reference' = pg_temp.ref(34)
      and (select status = 'pending' and abandoned_at is null from public.payment_intents where reference = pg_temp.ref(33)),
    v_result::text);
exception when others then
  perform pg_temp.record('28. create: another household''s stale payment is untouched', false, sqlerrm);
end $$;

-- One save: a stale payment of household A's, then a start that is
-- refused by the ceiling (1 kobo, on purpose). The refusal throws the
-- expiry away too, so the stale payment is still pending.
do $$
declare
  v_refused text;
begin
  insert into public.payment_intents (reference, household_id, created_by, amount_kobo, created_at)
  values (pg_temp.ref(35), 'f1000000-0000-4000-8000-000000000001', 'f2000000-0000-4000-8000-000000000001', 100000, now() - interval '25 hours');
  begin
    perform public.create_payment_intent('f2000000-0000-4000-8000-000000000001', 100000, pg_temp.ref(36), 1, 100000000, 20, 3, 24);
    v_refused := 'it was allowed';
  exception when others then
    v_refused := sqlerrm;
  end;
  perform pg_temp.record('29. create: the expiry and the new payment are one save; a refusal undoes both',
    v_refused like 'ceiling:%'
      and (select status = 'pending' and abandoned_at is null from public.payment_intents where reference = pg_temp.ref(35))
      and not exists (select 1 from public.payment_intents where reference = pg_temp.ref(36)),
    v_refused);
exception when others then
  perform pg_temp.record('29. create: the expiry and the new payment are one save; a refusal undoes both', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- Reconciliation
-- ---------------------------------------------------------------------
-- By now: payment 2 is held (amount_mismatch); payments 33 (household B)
-- and 35 have been pending for 25 hours; payment 7 was booked cleanly;
-- payment 1 had a failure after its success; payment 5 succeeded after a
-- failure; payment 6 succeeded after being abandoned; event 10 named an
-- unknown reference.

-- How many view rows of one kind name this reference.
create function pg_temp.exceptions(p_kind text, p_reference text) returns bigint language sql as $$
  select count(*) from public.reconciliation_exceptions x
  where x.kind = p_kind and x.reference = p_reference;
$$;

-- Today on a Lagos clock.
create function pg_temp.lagos_today() returns date language sql as $$
  select (now() at time zone 'Africa/Lagos')::date;
$$;

do $$
begin
  perform pg_temp.record('30. reconciliation: a held payment appears as paid_not_booked and amount_mismatch',
    pg_temp.exceptions('paid_not_booked', pg_temp.ref(2)) = 1
      and pg_temp.exceptions('amount_mismatch', pg_temp.ref(2)) = 1,
    null);
exception when others then
  perform pg_temp.record('30. reconciliation: a held payment appears as paid_not_booked and amount_mismatch', false, sqlerrm);
end $$;

do $$
begin
  perform pg_temp.record('31. reconciliation: a stale pending payment appears as long_pending; a fresh one does not',
    pg_temp.exceptions('long_pending', pg_temp.ref(35)) = 1
      and pg_temp.exceptions('long_pending', pg_temp.ref(33)) = 1
      and pg_temp.exceptions('long_pending', pg_temp.ref(31)) = 0,
    null);
exception when others then
  perform pg_temp.record('31. reconciliation: a stale pending payment appears as long_pending; a fresh one does not', false, sqlerrm);
end $$;

do $$
begin
  perform pg_temp.record('32. reconciliation: a cleanly booked payment does not appear',
    not exists (select 1 from public.reconciliation_exceptions x where x.reference = pg_temp.ref(7)),
    null);
exception when others then
  perform pg_temp.record('32. reconciliation: a cleanly booked payment does not appear', false, sqlerrm);
end $$;

do $$
declare
  v_totals jsonb;
begin
  v_totals := public.reconciliation_totals(pg_temp.lagos_today());
  perform pg_temp.record('33. totals: booked payments give difference 0, and the ledger sums to 0',
    (v_totals ->> 'difference')::bigint = 0
      and (v_totals ->> 'ledger_sum')::bigint = 0
      and (v_totals ->> 'payments_succeeded')::bigint >= 600000
      and (v_totals -> 'by_status' -> 'succeeded' ->> 'count')::bigint >= 6,
    v_totals::text);
exception when others then
  perform pg_temp.record('33. totals: booked payments give difference 0, and the ledger sums to 0', false, sqlerrm);
end $$;

-- A bank-to-wallet posting with a key that is neither 'pay:' nor 'add-'.
do $$
begin
  perform public.post_transaction_by(
    'f1000000-0000-4000-8000-000000000001', 'Test posting without a payment', 'test-untraced-1',
    jsonb_build_array(
      jsonb_build_object('account_id', 'f3000000-0000-4000-8000-000000000001', 'amount_kobo', -50000),
      jsonb_build_object('account_id', 'f3000000-0000-4000-8000-000000000002', 'amount_kobo', 50000)),
    'f2000000-0000-4000-8000-000000000001');
  perform pg_temp.record('34. reconciliation: a bank-to-wallet posting without a payment appears as untraced_add_money',
    exists (select 1 from public.reconciliation_exceptions x
            where x.kind = 'untraced_add_money'
              and x.household_id = 'f1000000-0000-4000-8000-000000000001'
              and x.amount_kobo = 50000),
    null);
exception when others then
  perform pg_temp.record('34. reconciliation: a bank-to-wallet posting without a payment appears as untraced_add_money', false, sqlerrm);
end $$;

-- A legacy Add money posting, keyed 'add-' like lib/moves-core.ts.
do $$
declare
  v_totals jsonb;
begin
  perform public.post_transaction_by(
    'f1000000-0000-4000-8000-000000000001', 'Add money to the wallet', 'add-f4000000-0000-4000-8000-000000000001',
    jsonb_build_array(
      jsonb_build_object('account_id', 'f3000000-0000-4000-8000-000000000001', 'amount_kobo', -70000),
      jsonb_build_object('account_id', 'f3000000-0000-4000-8000-000000000002', 'amount_kobo', 70000)),
    'f2000000-0000-4000-8000-000000000001');
  v_totals := public.reconciliation_totals(pg_temp.lagos_today());
  perform pg_temp.record('35. reconciliation: a legacy add- posting is counted as legacy_add_money, not listed',
    not exists (select 1 from public.reconciliation_exceptions x
                where x.household_id = 'f1000000-0000-4000-8000-000000000001'
                  and x.amount_kobo = 70000)
      and (v_totals -> 'legacy_add_money' ->> 'count')::bigint >= 1
      and (v_totals -> 'legacy_add_money' ->> 'kobo')::bigint >= 70000
      and (v_totals ->> 'difference')::bigint = 0,
    v_totals::text);
exception when others then
  perform pg_temp.record('35. reconciliation: a legacy add- posting is counted as legacy_add_money, not listed', false, sqlerrm);
end $$;

do $$
begin
  perform pg_temp.record('36. reconciliation: the out-of-order cases and the unknown reference appear',
    pg_temp.exceptions('failure_after_success', pg_temp.ref(1)) = 1
      and pg_temp.exceptions('success_after_failure', pg_temp.ref(5)) = 1
      and pg_temp.exceptions('late_success', pg_temp.ref(6)) = 1
      and pg_temp.exceptions('unknown_reference', pg_temp.ref(999)) = 1,
    null);
exception when others then
  perform pg_temp.record('36. reconciliation: the out-of-order cases and the unknown reference appear', false, sqlerrm);
end $$;

do $$
begin
  perform pg_temp.record('37. reconciliation: no message is left unfinished, and no payment is booked twice',
    not exists (select 1 from public.reconciliation_exceptions x where x.kind = 'message_not_finished')
      and not exists (select 1 from public.reconciliation_exceptions x
                      where x.kind = 'duplicate_booking'
                        and x.household_id in ('f1000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000002')),
    null);
exception when others then
  perform pg_temp.record('37. reconciliation: no message is left unfinished, and no payment is booked twice', false, sqlerrm);
end $$;

-- A seed household's opening posting, keyed 'seed-' like seed.sql.
do $$
declare
  v_totals jsonb;
begin
  perform public.post_transaction_by(
    'f1000000-0000-4000-8000-000000000001', 'Test opening posting', 'seed-test-1',
    jsonb_build_array(
      jsonb_build_object('account_id', 'f3000000-0000-4000-8000-000000000001', 'amount_kobo', -60000),
      jsonb_build_object('account_id', 'f3000000-0000-4000-8000-000000000002', 'amount_kobo', 60000)),
    'f2000000-0000-4000-8000-000000000001');
  v_totals := public.reconciliation_totals(pg_temp.lagos_today());
  perform pg_temp.record('38. reconciliation: a seed- posting is counted as legacy_add_money, not listed as untraced_add_money',
    not exists (select 1 from public.reconciliation_exceptions x
                where x.kind = 'untraced_add_money'
                  and x.household_id = 'f1000000-0000-4000-8000-000000000001'
                  and x.amount_kobo = 60000)
      and (v_totals -> 'legacy_add_money' ->> 'count')::bigint >= 2
      and (v_totals -> 'legacy_add_money' ->> 'kobo')::bigint >= 130000
      and (v_totals ->> 'difference')::bigint = 0,
    v_totals::text);
exception when others then
  perform pg_temp.record('38. reconciliation: a seed- posting is counted as legacy_add_money, not listed as untraced_add_money', false, sqlerrm);
end $$;

-- Last, because it breaks the day's totals on purpose: a 'pay:' posting
-- for a payment FamilyFi never made.
do $$
declare
  v_totals jsonb;
begin
  perform public.post_transaction_by(
    'f1000000-0000-4000-8000-000000000001', 'Add money to the wallet', 'pay:' || pg_temp.ref(40),
    jsonb_build_array(
      jsonb_build_object('account_id', 'f3000000-0000-4000-8000-000000000001', 'amount_kobo', -80000),
      jsonb_build_object('account_id', 'f3000000-0000-4000-8000-000000000002', 'amount_kobo', 80000)),
    'f2000000-0000-4000-8000-000000000001');
  v_totals := public.reconciliation_totals(pg_temp.lagos_today());
  perform pg_temp.record('39. reconciliation: a pay: posting with no payment appears as booked_not_paid, and the difference shows it',
    pg_temp.exceptions('booked_not_paid', pg_temp.ref(40)) = 1
      and (v_totals ->> 'difference')::bigint = -80000
      and (v_totals ->> 'ledger_sum')::bigint = 0,
    v_totals::text);
exception when others then
  perform pg_temp.record('39. reconciliation: a pay: posting with no payment appears as booked_not_paid, and the difference shows it', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- Refused webhook requests (the sender limit)
-- ---------------------------------------------------------------------
-- These come after check 39 because they never read the day's totals.
-- Made-up sender fingerprints, 64 lowercase hex characters each. A limit
-- of 3 is passed on purpose, to reach it quickly (the plan's is 30).

create function pg_temp.sender(n integer) returns text language sql as $$
  select lpad(to_hex(n), 64, 'e');
$$;

do $$
declare
  v_result jsonb;
begin
  v_result := public.check_webhook_sender(pg_temp.sender(1), 3);
  perform pg_temp.record('40. sender limit: a sender with no refusals is allowed',
    v_result ->> 'status' = 'allowed', v_result::text);
exception when others then
  perform pg_temp.record('40. sender limit: a sender with no refusals is allowed', false, sqlerrm);
end $$;

do $$
declare
  v_first jsonb;
  v_second jsonb;
  v_third jsonb;
  v_under jsonb;
begin
  v_first := public.record_webhook_rejection(pg_temp.sender(1), 'bad_signature', 3);
  v_second := public.record_webhook_rejection(pg_temp.sender(1), 'malformed', 3);
  v_under := public.check_webhook_sender(pg_temp.sender(1), 3);
  v_third := public.record_webhook_rejection(pg_temp.sender(1), 'outside_window', 3);
  perform pg_temp.record('41. sender limit: recording counts, and says over_limit once the sender reaches the limit',
    v_first ->> 'status' = 'recorded' and (v_first ->> 'over_limit')::boolean = false
      and (v_second ->> 'over_limit')::boolean = false
      and v_under ->> 'status' = 'allowed'
      and (v_third ->> 'over_limit')::boolean = true
      and (select count(*) from public.payment_webhook_rejections where visitor_hash = pg_temp.sender(1)) = 3,
    v_first::text || ' ' || v_second::text || ' ' || v_under::text || ' ' || v_third::text);
exception when others then
  perform pg_temp.record('41. sender limit: recording counts, and says over_limit once the sender reaches the limit', false, sqlerrm);
end $$;

do $$
declare
  v_result jsonb;
begin
  v_result := public.check_webhook_sender(pg_temp.sender(1), 3);
  perform pg_temp.record('42. sender limit: a sender at the limit is over_limit',
    v_result ->> 'status' = 'over_limit', v_result::text);
exception when others then
  perform pg_temp.record('42. sender limit: a sender at the limit is over_limit', false, sqlerrm);
end $$;

do $$
declare
  v_check jsonb;
  v_record jsonb;
begin
  v_check := public.check_webhook_sender(pg_temp.sender(2), 3);
  v_record := public.record_webhook_rejection(pg_temp.sender(2), 'missing_signature', 3);
  perform pg_temp.record('43. sender limit: another sender is unaffected',
    v_check ->> 'status' = 'allowed' and (v_record ->> 'over_limit')::boolean = false,
    v_check::text || ' ' || v_record::text);
exception when others then
  perform pg_temp.record('43. sender limit: another sender is unaffected', false, sqlerrm);
end $$;

select pg_temp.expect_refusal('44. sender limit: a fingerprint not in the expected form is refused (bad_request)',
  $q$select public.check_webhook_sender(upper(pg_temp.sender(3)), 3)$q$,
  'bad_request');
select pg_temp.expect_refusal('45. sender limit: a reason not on the list is refused (bad_request)',
  $q$select public.record_webhook_rejection(pg_temp.sender(3), 'too_old', 3)$q$,
  'bad_request');

-- Three refusals from 16 minutes ago, set directly so their time is in the
-- past.
do $$
declare
  v_check jsonb;
  v_record jsonb;
begin
  insert into public.payment_webhook_rejections (visitor_hash, reason, created_at)
  select pg_temp.sender(4), 'bad_signature', now() - interval '16 minutes'
  from generate_series(1, 3);
  v_check := public.check_webhook_sender(pg_temp.sender(4), 3);
  v_record := public.record_webhook_rejection(pg_temp.sender(4), 'bad_signature', 3);
  perform pg_temp.record('46. sender limit: refusals older than 15 minutes do not count',
    v_check ->> 'status' = 'allowed' and (v_record ->> 'over_limit')::boolean = false,
    v_check::text || ' ' || v_record::text);
exception when others then
  perform pg_temp.record('46. sender limit: refusals older than 15 minutes do not count', false, sqlerrm);
end $$;

-- A refusal from 8 days ago, and one from 6 days ago.
do $$
declare
  v_record jsonb;
begin
  insert into public.payment_webhook_rejections (visitor_hash, reason, created_at) values
    (pg_temp.sender(5), 'malformed', now() - interval '8 days'),
    (pg_temp.sender(5), 'malformed', now() - interval '6 days');
  v_record := public.record_webhook_rejection(pg_temp.sender(5), 'malformed', 3);
  perform pg_temp.record('47. sender limit: recording clears refusals older than 7 days, and only those',
    v_record ->> 'status' = 'recorded'
      and (select count(*) from public.payment_webhook_rejections where visitor_hash = pg_temp.sender(5)) = 2
      and not exists (select 1 from public.payment_webhook_rejections
                      where visitor_hash = pg_temp.sender(5) and created_at < now() - interval '7 days'),
    v_record::text);
exception when others then
  perform pg_temp.record('47. sender limit: recording clears refusals older than 7 days, and only those', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- A member reads their own household's payments (step 8a)
-- ---------------------------------------------------------------------
-- These come after check 39 because they never read the day's totals.
-- By now household A's payment 2 is held (amount_mismatch, 100,000 kobo).
-- Household C is new here, with three payments started 3, 2 and 1 hours
-- ago, so the list's order is known.
--   Household C   f1000000-0000-4000-8000-000000000003
--     owner C1    f2000000-0000-4000-8000-000000000005

insert into public.households (id, name) values
  ('f1000000-0000-4000-8000-000000000003', 'Payment Test Household C');

insert into public.customers (
  id, full_name, phone, date_of_birth, role, nin, bvn,
  verification_status, verification_method, verified_at, test_terms_accepted_at,
  test_contact_digits, test_email
) values
  ('f2000000-0000-4000-8000-000000000005', 'Test Owner C', '00090000005', '1990-01-01', 'wife', '00090000015', '00090000025', 'verified', 'simulated', now(), now(), pg_temp.contact_digits(5), pg_temp.contact_email(5));

insert into public.household_members (household_id, customer_id, member_role) values
  ('f1000000-0000-4000-8000-000000000003', 'f2000000-0000-4000-8000-000000000005', 'owner');

insert into public.payment_intents (reference, household_id, created_by, amount_kobo, created_at) values
  (pg_temp.ref(60), 'f1000000-0000-4000-8000-000000000003', 'f2000000-0000-4000-8000-000000000005', 60000, now() - interval '3 hours'),
  (pg_temp.ref(61), 'f1000000-0000-4000-8000-000000000003', 'f2000000-0000-4000-8000-000000000005', 61000, now() - interval '2 hours'),
  (pg_temp.ref(62), 'f1000000-0000-4000-8000-000000000003', 'f2000000-0000-4000-8000-000000000005', 62000, now() - interval '1 hour');

-- How many rows every table these reads could touch holds, to show at the
-- end that the reads wrote nothing.
create function pg_temp.table_counts() returns jsonb language sql as $$
  select jsonb_build_object(
    'households',                 (select count(*) from public.households),
    'customers',                  (select count(*) from public.customers),
    'household_members',          (select count(*) from public.household_members),
    'accounts',                   (select count(*) from public.accounts),
    'transactions',               (select count(*) from public.transactions),
    'entries',                    (select count(*) from public.entries),
    'payment_intents',            (select count(*) from public.payment_intents),
    -- Every payment's status and held reason, as one fingerprint, so a
    -- change to any row shows too.
    'payment_states',             (select md5(coalesce(string_agg(p.reference || ':' || p.status || ':' || coalesce(p.held_reason, ''), ',' order by p.reference), ''))
                                   from public.payment_intents p),
    'payment_webhook_events',     (select count(*) from public.payment_webhook_events),
    'payment_webhook_rejections', (select count(*) from public.payment_webhook_rejections),
    'gw_payments',                (select count(*) from public.gw_payments),
    'gw_events',                  (select count(*) from public.gw_events),
    'gw_deliveries',              (select count(*) from public.gw_deliveries)
  );
$$;

create temporary table reads_before on commit drop as
  select pg_temp.table_counts() as counts;

do $$
declare
  v_owner jsonb;
  v_partner jsonb;
begin
  v_owner := public.get_member_payment('f2000000-0000-4000-8000-000000000001', pg_temp.ref(2));
  v_partner := public.get_member_payment('f2000000-0000-4000-8000-000000000002', pg_temp.ref(2));
  perform pg_temp.record('48. member read: the owner and the partner each find their household''s payment, with its held reason',
    v_owner = jsonb_build_object('status', 'found', 'payment_status', 'held',
                                 'held_reason', 'amount_mismatch', 'amount_kobo', 100000)
      and v_partner = v_owner,
    v_owner::text);
exception when others then
  perform pg_temp.record('48. member read: the owner and the partner each find their household''s payment, with its held reason', false, sqlerrm);
end $$;

do $$
declare
  v_result jsonb;
begin
  v_result := public.get_member_payment('f2000000-0000-4000-8000-000000000005', pg_temp.ref(62));
  perform pg_temp.record('49. member read: a waiting payment is found with no held reason',
    v_result = jsonb_build_object('status', 'found', 'payment_status', 'pending',
                                  'held_reason', null, 'amount_kobo', 62000),
    v_result::text);
exception when others then
  perform pg_temp.record('49. member read: a waiting payment is found with no held reason', false, sqlerrm);
end $$;

do $$
declare
  v_other jsonb;
  v_c jsonb;
begin
  v_other := public.get_member_payment('f2000000-0000-4000-8000-000000000003', pg_temp.ref(2));
  v_c := public.get_member_payment('f2000000-0000-4000-8000-000000000005', pg_temp.ref(2));
  perform pg_temp.record('50. member read: another household''s payment gives not_found',
    v_other = jsonb_build_object('status', 'not_found')
      and v_c = jsonb_build_object('status', 'not_found'),
    v_other::text || ' ' || v_c::text);
exception when others then
  perform pg_temp.record('50. member read: another household''s payment gives not_found', false, sqlerrm);
end $$;

do $$
declare
  v_result jsonb;
begin
  v_result := public.get_member_payment('f2000000-0000-4000-8000-000000000001', pg_temp.ref(999));
  perform pg_temp.record('51. member read: an unknown reference gives not_found',
    v_result = jsonb_build_object('status', 'not_found'), v_result::text);
exception when others then
  perform pg_temp.record('51. member read: an unknown reference gives not_found', false, sqlerrm);
end $$;

do $$
declare
  v_one jsonb;
  v_list jsonb;
begin
  v_one := public.get_member_payment('f2000000-0000-4000-8000-000000000004', pg_temp.ref(2));
  v_list := public.recent_member_payments('f2000000-0000-4000-8000-000000000004', 20);
  perform pg_temp.record('52. member read: a person with no household gets not_found and an empty list',
    v_one = jsonb_build_object('status', 'not_found')
      and v_list = '[]'::jsonb,
    v_one::text || ' ' || v_list::text);
exception when others then
  perform pg_temp.record('52. member read: a person with no household gets not_found and an empty list', false, sqlerrm);
end $$;

do $$
declare
  v_list jsonb;
begin
  v_list := public.recent_member_payments('f2000000-0000-4000-8000-000000000005', 2);
  perform pg_temp.record('53. recent: the limit is kept, newest first, each with exactly reference, amount and status',
    v_list = jsonb_build_array(
      jsonb_build_object('reference', pg_temp.ref(62), 'amount_kobo', 62000, 'status', 'pending'),
      jsonb_build_object('reference', pg_temp.ref(61), 'amount_kobo', 61000, 'status', 'pending')),
    v_list::text);
exception when others then
  perform pg_temp.record('53. recent: the limit is kept, newest first, each with exactly reference, amount and status', false, sqlerrm);
end $$;

do $$
declare
  v_list jsonb;
begin
  v_list := public.recent_member_payments('f2000000-0000-4000-8000-000000000005', 20);
  perform pg_temp.record('54. recent: only the person''s own household''s payments, all of them below the limit',
    jsonb_array_length(v_list) = 3
      and (select array_agg(item ->> 'reference' order by ord)
           from jsonb_array_elements(v_list) with ordinality as t(item, ord))
          = array[pg_temp.ref(62), pg_temp.ref(61), pg_temp.ref(60)],
    v_list::text);
exception when others then
  perform pg_temp.record('54. recent: only the person''s own household''s payments, all of them below the limit', false, sqlerrm);
end $$;

do $$
declare
  v_list jsonb;
  v_item jsonb;
begin
  v_list := public.recent_member_payments('f2000000-0000-4000-8000-000000000001', 20);
  select item into v_item
  from jsonb_array_elements(v_list) as t(item)
  where item ->> 'reference' = pg_temp.ref(2);
  perform pg_temp.record('55. recent: a held payment shows as held, with no held reason (only the single read gives it)',
    v_item = jsonb_build_object('reference', pg_temp.ref(2), 'amount_kobo', 100000, 'status', 'held')
      and not exists (select 1 from jsonb_array_elements(v_list) as t(item)
                      where item ? 'held_reason' or item ->> 'reference' like 'fp_0000000000000000000000006%'),
    coalesce(v_item::text, 'not in the list'));
exception when others then
  perform pg_temp.record('55. recent: a held payment shows as held, with no held reason (only the single read gives it)', false, sqlerrm);
end $$;

select pg_temp.expect_refusal('56. recent: a limit of 0 is refused (bad_request)',
  $q$select public.recent_member_payments('f2000000-0000-4000-8000-000000000001', 0)$q$,
  'bad_request');
select pg_temp.expect_refusal('57. recent: a limit of 21 is refused (bad_request)',
  $q$select public.recent_member_payments('f2000000-0000-4000-8000-000000000001', 21)$q$,
  'bad_request');
select pg_temp.expect_refusal('58. member read: a reference not in the expected form is refused (bad_request)',
  $q$select public.get_member_payment('f2000000-0000-4000-8000-000000000001', 'fp_short')$q$,
  'bad_request');

do $$
declare
  v_wrong text;
begin
  select string_agg(s, ', ') into v_wrong
  from unnest(array['public.get_member_payment(uuid, text)', 'public.recent_member_payments(uuid, integer)']) s
  where has_function_privilege('anon', s, 'execute')
     or has_function_privilege('authenticated', s, 'execute')
     or not has_function_privilege('service_role', s, 'execute');
  perform pg_temp.record('59. member read: only service_role may run the two reads; anon and authenticated may not',
    v_wrong is null, coalesce(v_wrong, 'both as expected'));
exception when others then
  perform pg_temp.record('59. member read: only service_role may run the two reads; anon and authenticated may not', false, sqlerrm);
end $$;

do $$
declare
  v_shaped bigint;
  v_before jsonb;
  v_after jsonb;
begin
  select count(*) into v_shaped
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname in ('get_member_payment', 'recent_member_payments')
    and p.provolatile = 's'
    and p.prosecdef
    and exists (select 1 from unnest(p.proconfig) c where c in ('search_path=""', 'search_path='''''))
    and p.prosrc !~* 'advisory|insert|update|delete';
  select counts into v_before from reads_before;
  v_after := pg_temp.table_counts();
  perform pg_temp.record('60. member read: both reads are stable and write nothing; every table holds the same rows',
    v_shaped = 2 and v_after = v_before,
    format('shaped %s; %s', v_shaped, v_after::text));
exception when others then
  perform pg_temp.record('60. member read: both reads are stable and write nothing; every table holds the same rows', false, sqlerrm);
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

  raise exception E'TEST REPORT: % (% passed, % failed, % recorded, 60 expected). Nothing was saved.\n%',
    case when v_failed = 0 and v_total = 60 then 'ALL PASSED' else 'NOT ALL PASSED' end,
    v_passed, v_failed, v_total, v_report;
end $$;
