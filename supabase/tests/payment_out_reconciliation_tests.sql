-- FamilyFi: reconciliation for payments out, tests (Tier 2, migration 5)
--
-- A self-checking test file, in the same style as payment_tests.sql. Run
-- it once in the Supabase SQL editor ON A COPY of the database, after
-- every migration up to and including
-- 20261213150100_payment_out_reconciliation_grants.sql.
--
-- IT LEAVES NO TRACE. Everything below happens inside one database
-- transaction, and the file ends with a deliberate error that carries the
-- test report. That error also discards everything the file did.
--
-- The copy may hold real households with their own exceptions, so every
-- check on the view looks only at this file's test household. The day's
-- totals are compared before and after, so other payments that day do not
-- matter.
--
-- THE TEST HOUSEHOLD (made up, never the seed family)
--   Household R   b1000000-0000-4000-8000-000000000001
--     owner R1    b2000000-0000-4000-8000-000000000001
--     bank b3..01, wallet b3..02, Rent pot b3..03, Payments out b3..04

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
  ('b1000000-0000-4000-8000-000000000001', 'Reconciliation Out Test Household');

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
  ('b2000000-0000-4000-8000-000000000001', 'Test Owner R', '00050000001', '1990-01-01', 'wife', '00050000011', '00050000021', 'verified', 'simulated', now(), now(), pg_temp.contact_digits(1), pg_temp.contact_email(1));

insert into public.household_members (household_id, customer_id, member_role) values
  ('b1000000-0000-4000-8000-000000000001', 'b2000000-0000-4000-8000-000000000001', 'owner');

insert into public.accounts (id, household_id, name, kind) values
  ('b3000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'Test Bank',    'bank_source'),
  ('b3000000-0000-4000-8000-000000000002', 'b1000000-0000-4000-8000-000000000001', 'Test Wallet',  'wallet'),
  ('b3000000-0000-4000-8000-000000000003', 'b1000000-0000-4000-8000-000000000001', 'Rent',         'pot'),
  ('b3000000-0000-4000-8000-000000000004', 'b1000000-0000-4000-8000-000000000001', 'Payments out', 'payments_out');

-- One two-entry posting, made by the owner.
create function pg_temp.post(p_from uuid, p_to uuid, p_amount bigint, p_key text)
returns jsonb language sql as $$
  select public.post_transaction_by(
    'b1000000-0000-4000-8000-000000000001', 'Test: ' || p_key, p_key,
    jsonb_build_array(
      jsonb_build_object('account_id', p_from, 'amount_kobo', -p_amount),
      jsonb_build_object('account_id', p_to, 'amount_kobo', p_amount)),
    'b2000000-0000-4000-8000-000000000001');
$$;

-- Money in: N50,000 to the wallet, keyed 'seed-' so it is a legacy
-- posting and not an exception of its own.
select pg_temp.post('b3000000-0000-4000-8000-000000000001', 'b3000000-0000-4000-8000-000000000002', 5000000, 'seed-recon-out-test');

-- The exceptions for the test household only.
create function pg_temp.exceptions(p_kind text) returns bigint language sql as $$
  select count(*) from public.reconciliation_exceptions x
  where x.household_id = 'b1000000-0000-4000-8000-000000000001' and x.kind = p_kind;
$$;

-- Today, on a Lagos clock.
create function pg_temp.today() returns date language sql as $$
  select (now() at time zone 'Africa/Lagos')::date;
$$;

create temporary table totals_before on commit drop as
  select public.reconciliation_totals(pg_temp.today()) as totals;


-- ---------------------------------------------------------------------
-- A CLEAN PAYMENT OUT
-- ---------------------------------------------------------------------

-- Test 1: a payment sent through send_payment_by is not an exception of
-- any kind.
do $$
declare
  v_any bigint;
begin
  perform public.send_payment_by(
    'b2000000-0000-4000-8000-000000000001', 'b3000000-0000-4000-8000-000000000002', 120000,
    'rent', 'kola', '0001112223', 'Ada Bello', '', 'out:00000000-0000-4000-8000-000000000001',
    true, 100000000, 20, 200000000);
  select count(*) into v_any from public.reconciliation_exceptions x
  where x.household_id = 'b1000000-0000-4000-8000-000000000001';
  perform pg_temp.record('1. clean: a payment sent through send_payment_by is not an exception',
    v_any = 0, format('%s exceptions', v_any));
exception when others then
  perform pg_temp.record('1. clean: a payment sent through send_payment_by is not an exception', false, sqlerrm);
end $$;

-- Test 2: the day's totals count it under payments_out, and the ledger
-- still sums to zero.
do $$
declare
  v_before jsonb := (select totals from totals_before);
  v_after jsonb := public.reconciliation_totals(pg_temp.today());
begin
  perform pg_temp.record('2. totals: payments_out gains 1 payment of N1,200; the ledger still sums to 0',
    (v_after -> 'payments_out' ->> 'count')::bigint = (v_before -> 'payments_out' ->> 'count')::bigint + 1
      and (v_after -> 'payments_out' ->> 'kobo')::bigint = (v_before -> 'payments_out' ->> 'kobo')::bigint + 120000
      and (v_after ->> 'ledger_sum')::bigint = 0,
    v_after::text);
exception when others then
  perform pg_temp.record('2. totals: payments_out gains 1 payment of N1,200; the ledger still sums to 0', false, sqlerrm);
end $$;

-- Test 3: every total that was there before is still there.
do $$
declare
  v_after jsonb := public.reconciliation_totals(pg_temp.today());
begin
  perform pg_temp.record('3. totals: every earlier total is still given',
    v_after ?& array['day', 'ledger_sum', 'booked_from_payments', 'payments_succeeded', 'difference', 'by_status', 'legacy_add_money', 'payments_out'],
    v_after::text);
exception when others then
  perform pg_temp.record('3. totals: every earlier total is still given', false, sqlerrm);
end $$;

-- Test 4: Move money and the legacy money in are not exceptions either.
do $$
begin
  perform pg_temp.post('b3000000-0000-4000-8000-000000000002', 'b3000000-0000-4000-8000-000000000003', 100000, 'move-recon-out-test');
  perform pg_temp.record('4. clean: Move money and a seed posting are not exceptions',
    (select count(*) from public.reconciliation_exceptions x where x.household_id = 'b1000000-0000-4000-8000-000000000001') = 0,
    null);
exception when others then
  perform pg_temp.record('4. clean: Move money and a seed posting are not exceptions', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- HAND-MADE UNTRACED POSTINGS
-- ---------------------------------------------------------------------

-- Test 5: a posting into Payments out made by hand, with no payment
-- record, is flagged once.
do $$
begin
  perform pg_temp.post('b3000000-0000-4000-8000-000000000002', 'b3000000-0000-4000-8000-000000000004', 30000, 'out:00000000-0000-4000-8000-000000000005');
  perform pg_temp.record('5. untraced: a posting into Payments out with no payment record is flagged',
    pg_temp.exceptions('untraced_payment_out') = 1
      and exists (select 1 from public.reconciliation_exceptions x
                  where x.household_id = 'b1000000-0000-4000-8000-000000000001'
                    and x.kind = 'untraced_payment_out'
                    and x.reference = 'out:00000000-0000-4000-8000-000000000005'
                    and x.amount_kobo = 30000
                    and x.note = 'Money went to Payments out without a payment record.'),
    format('%s flagged', pg_temp.exceptions('untraced_payment_out')));
exception when others then
  perform pg_temp.record('5. untraced: a posting into Payments out with no payment record is flagged', false, sqlerrm);
end $$;

-- Test 6: a payment record whose posting is for a different amount is
-- flagged too (written straight into the table, as only an admin could).
do $$
declare
  v_tx uuid;
begin
  v_tx := (pg_temp.post('b3000000-0000-4000-8000-000000000002', 'b3000000-0000-4000-8000-000000000004', 40000, 'out:00000000-0000-4000-8000-000000000006') ->> 'transaction_id')::uuid;
  insert into public.outgoing_payments (transaction_id, household_id, created_by, purpose, bank, account_number, account_name, narration, amount_kobo)
  values (v_tx, 'b1000000-0000-4000-8000-000000000001', 'b2000000-0000-4000-8000-000000000001', 'rent', 'kola', '0001112223', 'Ada Bello', '', 45000);
  perform pg_temp.record('6. untraced: a payment record with no matching posting is flagged',
    exists (select 1 from public.reconciliation_exceptions x
            where x.household_id = 'b1000000-0000-4000-8000-000000000001'
              and x.kind = 'untraced_payment_out'
              and x.reference = 'out:00000000-0000-4000-8000-000000000006'
              and x.amount_kobo = 45000
              and x.note = 'A payment record has no matching posting into Payments out.'),
    format('%s flagged', pg_temp.exceptions('untraced_payment_out')));
exception when others then
  perform pg_temp.record('6. untraced: a payment record with no matching posting is flagged', false, sqlerrm);
end $$;

-- Test 7: the clean payment from test 1 is still not flagged; only the
-- two hand-made ones are.
do $$
begin
  perform pg_temp.record('7. untraced: only the two hand-made postings are flagged',
    pg_temp.exceptions('untraced_payment_out') = 2
      and not exists (select 1 from public.reconciliation_exceptions x
                      where x.household_id = 'b1000000-0000-4000-8000-000000000001'
                        and x.reference = 'out:00000000-0000-4000-8000-000000000001'),
    format('%s flagged', pg_temp.exceptions('untraced_payment_out')));
exception when others then
  perform pg_temp.record('7. untraced: only the two hand-made postings are flagged', false, sqlerrm);
end $$;

-- Test 8: payments out never touch the bank account, so they are never
-- untraced_add_money.
do $$
begin
  perform pg_temp.record('8. untraced_add_money stays quiet for payments out',
    pg_temp.exceptions('untraced_add_money') = 0, null);
exception when others then
  perform pg_temp.record('8. untraced_add_money stays quiet for payments out', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- THE VIEW'S SHAPE, AND WHO MAY USE BOTH TOOLS
-- ---------------------------------------------------------------------

-- Test 9: the view keeps its six columns, in order, with their types.
do $$
declare
  v_columns text;
begin
  select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attnum)
    into v_columns
  from pg_attribute a
  where a.attrelid = 'public.reconciliation_exceptions'::regclass
    and a.attnum > 0 and not a.attisdropped;
  perform pg_temp.record('9. shape: the view keeps its six columns',
    v_columns = 'kind text, reference text, household_id uuid, amount_kobo bigint, age interval, note text',
    v_columns);
exception when others then
  perform pg_temp.record('9. shape: the view keeps its six columns', false, sqlerrm);
end $$;

-- Test 10: no role used by the app may read the view or run the totals.
do $$
declare
  v_wrong text;
begin
  select string_agg(r, ', ') into v_wrong
  from (values ('anon'), ('authenticated'), ('service_role')) as roles(r)
  where has_table_privilege(r, 'public.reconciliation_exceptions', 'select')
     or has_function_privilege(r, 'public.reconciliation_totals(date)', 'execute');
  perform pg_temp.record('10. grants: anon, authenticated and service_role may use neither tool',
    v_wrong is null, coalesce(v_wrong, 'none'));
exception when others then
  perform pg_temp.record('10. grants: anon, authenticated and service_role may use neither tool', false, sqlerrm);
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

  raise exception E'TEST REPORT: % (% passed, % failed, % recorded, 10 expected). Nothing was saved.\n%',
    case when v_failed = 0 and v_total = 10 then 'ALL PASSED' else 'NOT ALL PASSED' end,
    v_passed, v_failed, v_total, v_report;
end $$;
