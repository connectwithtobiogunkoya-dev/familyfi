-- FamilyFi: outgoing_payments table tests (Tier 2, migration 3)
--
-- A self-checking test file, in the same style as payment_tests.sql. Run
-- it once in the Supabase SQL editor ON A COPY of the database, after
-- every migration up to and including
-- 20261213130100_outgoing_payments_grants.sql.
--
-- IT LEAVES NO TRACE. Everything below happens inside one database
-- transaction, and the file ends with a deliberate error that carries the
-- test report. That error also discards everything the file did.
--
-- These tests write rows straight into the table, the way someone going
-- around send_payment_by would, to prove the table's own rules refuse
-- anything wrong. send_payment_by itself is tested in
-- send_payment_tests.sql.
--
-- WHAT THESE TESTS CANNOT CHECK
--   * What anon or authenticated may do at run time: this file runs as
--     the admin. The last tests read the granted rights instead.
--
-- THE TEST HOUSEHOLDS (made up, never the seed family)
--   Household A   d1000000-0000-4000-8000-000000000001
--     owner A1    d2000000-0000-4000-8000-000000000001
--     partner A2  d2000000-0000-4000-8000-000000000002
--     bank, wallet, payments out  d3...01, d3...02, d3...04
--   Household B   d1000000-0000-4000-8000-000000000002
--     owner B1    d2000000-0000-4000-8000-000000000003
--     bank, wallet, payments out  d3...11, d3...12, d3...14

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
  ('d1000000-0000-4000-8000-000000000001', 'Outgoing Test Household A'),
  ('d1000000-0000-4000-8000-000000000002', 'Outgoing Test Household B');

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
  ('d2000000-0000-4000-8000-000000000001', 'Test Owner A',   '00070000001', '1990-01-01', 'wife',    '00070000011', '00070000021', 'verified', 'simulated', now(), now(), pg_temp.contact_digits(1), pg_temp.contact_email(1)),
  ('d2000000-0000-4000-8000-000000000002', 'Test Partner A', '00070000002', '1990-01-01', 'husband', '00070000012', '00070000022', 'verified', 'simulated', now(), now(), pg_temp.contact_digits(2), pg_temp.contact_email(2)),
  ('d2000000-0000-4000-8000-000000000003', 'Test Owner B',   '00070000003', '1990-01-01', 'wife',    '00070000013', '00070000023', 'verified', 'simulated', now(), now(), pg_temp.contact_digits(3), pg_temp.contact_email(3));

insert into public.household_members (household_id, customer_id, member_role) values
  ('d1000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001', 'owner'),
  ('d1000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000002', 'partner'),
  ('d1000000-0000-4000-8000-000000000002', 'd2000000-0000-4000-8000-000000000003', 'owner');

insert into public.accounts (id, household_id, name, kind) values
  ('d3000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', 'Test Bank',    'bank_source'),
  ('d3000000-0000-4000-8000-000000000002', 'd1000000-0000-4000-8000-000000000001', 'Test Wallet',  'wallet'),
  ('d3000000-0000-4000-8000-000000000004', 'd1000000-0000-4000-8000-000000000001', 'Payments out', 'payments_out'),
  ('d3000000-0000-4000-8000-000000000011', 'd1000000-0000-4000-8000-000000000002', 'Test Bank',    'bank_source'),
  ('d3000000-0000-4000-8000-000000000012', 'd1000000-0000-4000-8000-000000000002', 'Test Wallet',  'wallet'),
  ('d3000000-0000-4000-8000-000000000014', 'd1000000-0000-4000-8000-000000000002', 'Payments out', 'payments_out');

-- Money in, then three postings out of each wallet, each made by a
-- named member, so rows have a transaction to point at.
--   A1: out-1, out-2   A2: out-3   B1: out-4
create function pg_temp.post(p_household uuid, p_from uuid, p_to uuid, p_amount bigint, p_key text, p_by uuid)
returns uuid language plpgsql as $$
begin
  return (public.post_transaction_by(
    p_household, 'Test: ' || p_key, p_key,
    jsonb_build_array(
      jsonb_build_object('account_id', p_from, 'amount_kobo', -p_amount),
      jsonb_build_object('account_id', p_to, 'amount_kobo', p_amount)),
    p_by) ->> 'transaction_id')::uuid;
end;
$$;

create temporary table tx (name text primary key, id uuid not null) on commit drop;

insert into tx values
  ('in-a',  pg_temp.post('d1000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000002', 1000000, 'seed-out-test-a', 'd2000000-0000-4000-8000-000000000001')),
  ('in-b',  pg_temp.post('d1000000-0000-4000-8000-000000000002', 'd3000000-0000-4000-8000-000000000011', 'd3000000-0000-4000-8000-000000000012', 1000000, 'seed-out-test-b', 'd2000000-0000-4000-8000-000000000003')),
  ('out-1', pg_temp.post('d1000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000002', 'd3000000-0000-4000-8000-000000000004', 10000, 'out:test-1', 'd2000000-0000-4000-8000-000000000001')),
  ('out-2', pg_temp.post('d1000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000002', 'd3000000-0000-4000-8000-000000000004', 20000, 'out:test-2', 'd2000000-0000-4000-8000-000000000001')),
  ('out-3', pg_temp.post('d1000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000002', 'd3000000-0000-4000-8000-000000000004', 30000, 'out:test-3', 'd2000000-0000-4000-8000-000000000002')),
  ('out-4', pg_temp.post('d1000000-0000-4000-8000-000000000002', 'd3000000-0000-4000-8000-000000000012', 'd3000000-0000-4000-8000-000000000014', 40000, 'out:test-4', 'd2000000-0000-4000-8000-000000000003'));

-- An insert into outgoing_payments for transaction p_tx, with every value
-- given as SQL text, so a test can change just one.
create function pg_temp.row_sql(
  p_tx text,
  p_household text default '''d1000000-0000-4000-8000-000000000001''',
  p_by text default '''d2000000-0000-4000-8000-000000000001''',
  p_purpose text default '''rent''',
  p_bank text default '''harmattan''',
  p_number text default '''0001234567''',
  p_name text default '''Ada Bello''',
  p_narration text default '''April rent''',
  p_amount text default '10000'
) returns text language sql as $$
  select format(
    'insert into public.outgoing_payments (transaction_id, household_id, created_by, purpose, bank, account_number, account_name, narration, amount_kobo) values ((select id from tx where name = %L), %s, %s, %s, %s, %s, %s, %s, %s)',
    p_tx, p_household, p_by, p_purpose, p_bank, p_number, p_name, p_narration, p_amount);
$$;


-- ---------------------------------------------------------------------
-- A GOOD ROW
-- ---------------------------------------------------------------------

-- Test 1: a row with every value right is saved.
do $$
begin
  execute pg_temp.row_sql('out-1');
  perform pg_temp.record('1. a row with every value right is saved',
    exists (select 1 from public.outgoing_payments where transaction_id = (select id from tx where name = 'out-1')), null);
exception when others then
  perform pg_temp.record('1. a row with every value right is saved', false, sqlerrm);
end $$;

-- Test 2: an empty narration is fine, and is the default.
do $$
begin
  execute pg_temp.row_sql('out-2', p_narration => '''''', p_amount => '20000', p_purpose => '''giving''', p_bank => '''delta_mutual''');
  perform pg_temp.record('2. an empty narration is accepted', true, null);
exception when others then
  perform pg_temp.record('2. an empty narration is accepted', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- EACH RULE REFUSES
-- ---------------------------------------------------------------------

select pg_temp.expect_refusal('3. one row per transaction: a second row for the same transaction is refused',
  pg_temp.row_sql('out-1'), 'outgoing_payments_transaction_unique');
select pg_temp.expect_refusal('4. purpose: anything outside the five is refused',
  pg_temp.row_sql('out-3', p_by => '''d2000000-0000-4000-8000-000000000002''', p_purpose => '''holm'''), 'outgoing_payments_purpose_allowed');
select pg_temp.expect_refusal('5. bank: anything outside the six test banks is refused',
  pg_temp.row_sql('out-3', p_by => '''d2000000-0000-4000-8000-000000000002''', p_bank => '''gtbank'''), 'outgoing_payments_bank_allowed');
select pg_temp.expect_refusal('6. account number: a real-looking number (not starting 000) is refused',
  pg_temp.row_sql('out-3', p_by => '''d2000000-0000-4000-8000-000000000002''', p_number => '''0123456789'''), 'outgoing_payments_account_number_is_test_number');
select pg_temp.expect_refusal('7. account number: 9 digits are refused',
  pg_temp.row_sql('out-3', p_by => '''d2000000-0000-4000-8000-000000000002''', p_number => '''000123456'''), 'outgoing_payments_account_number_is_test_number');
select pg_temp.expect_refusal('8. account name: an empty name is refused',
  pg_temp.row_sql('out-3', p_by => '''d2000000-0000-4000-8000-000000000002''', p_name => ''''''), 'outgoing_payments_account_name_shape');
select pg_temp.expect_refusal('9. account name: 61 characters are refused',
  pg_temp.row_sql('out-3', p_by => '''d2000000-0000-4000-8000-000000000002''', p_name => quote_literal(repeat('A', 61))), 'outgoing_payments_account_name_shape');
select pg_temp.expect_refusal('10. account name: spaces at either end are refused',
  pg_temp.row_sql('out-3', p_by => '''d2000000-0000-4000-8000-000000000002''', p_name => ''' Ada Bello'''), 'outgoing_payments_account_name_shape');
select pg_temp.expect_refusal('11. narration: 41 characters are refused',
  pg_temp.row_sql('out-3', p_by => '''d2000000-0000-4000-8000-000000000002''', p_narration => quote_literal(repeat('a', 41))), 'outgoing_payments_narration_shape');
select pg_temp.expect_refusal('12. narration: a character outside letters, digits, spaces and . , - is refused',
  pg_temp.row_sql('out-3', p_by => '''d2000000-0000-4000-8000-000000000002''', p_narration => '''rent@home'''), 'outgoing_payments_narration_shape');
select pg_temp.expect_refusal('13. amount: zero is refused',
  pg_temp.row_sql('out-3', p_by => '''d2000000-0000-4000-8000-000000000002''', p_amount => '0'), 'outgoing_payments_amount_positive');
select pg_temp.expect_refusal('14. amount: a negative amount is refused',
  pg_temp.row_sql('out-3', p_by => '''d2000000-0000-4000-8000-000000000002''', p_amount => '-5'), 'outgoing_payments_amount_positive');
select pg_temp.expect_refusal('15. transaction: one that does not exist is refused',
  replace(pg_temp.row_sql('out-3'), '(select id from tx where name = ''out-3'')', '''00000000-0000-4000-8000-000000000000'''), 'does not exist');


-- ---------------------------------------------------------------------
-- THE ROW MUST MATCH ITS TRANSACTION
-- ---------------------------------------------------------------------

select pg_temp.expect_refusal('16. match: a row naming another household''s transaction is refused',
  pg_temp.row_sql('out-4'), 'belongs to another household');
select pg_temp.expect_refusal('17. match: a row naming a different sender from the transaction''s maker is refused',
  pg_temp.row_sql('out-3'), 'made by someone else');
select pg_temp.expect_refusal('18. match: a sender from another household is refused',
  pg_temp.row_sql('out-4', p_household => '''d1000000-0000-4000-8000-000000000002''', p_by => '''d2000000-0000-4000-8000-000000000001'''), 'made by someone else');

-- Test 19: the partner's own transaction, with the partner as sender, is fine.
do $$
begin
  execute pg_temp.row_sql('out-3', p_by => '''d2000000-0000-4000-8000-000000000002''', p_amount => '30000');
  perform pg_temp.record('19. match: the partner''s own transaction, sent by the partner, is saved', true, null);
exception when others then
  perform pg_temp.record('19. match: the partner''s own transaction, sent by the partner, is saved', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- NEVER EDITED OR DELETED
-- ---------------------------------------------------------------------

select pg_temp.expect_refusal('20. a row cannot be edited',
  $q$update public.outgoing_payments set amount_kobo = 1 where transaction_id = (select id from tx where name = 'out-1')$q$, 'is not allowed');
select pg_temp.expect_refusal('21. a row cannot be deleted',
  $q$delete from public.outgoing_payments where transaction_id = (select id from tx where name = 'out-1')$q$, 'is not allowed');


-- ---------------------------------------------------------------------
-- GRANTS
-- ---------------------------------------------------------------------

-- Test 22: anon and authenticated have no right at all; the service role
-- may only read.
do $$
declare
  v_wrong text;
begin
  select string_agg(r || ' ' || p, ', ') into v_wrong
  from (values ('anon'), ('authenticated')) as roles(r)
  cross join (values ('select'), ('insert'), ('update'), ('delete')) as privs(p)
  where has_table_privilege(r, 'public.outgoing_payments', p);
  perform pg_temp.record('22. grants: anon and authenticated have no right on the table',
    v_wrong is null, coalesce(v_wrong, 'none'));
exception when others then
  perform pg_temp.record('22. grants: anon and authenticated have no right on the table', false, sqlerrm);
end $$;

do $$
begin
  perform pg_temp.record('23. grants: the service role may read, and may not write',
    has_table_privilege('service_role', 'public.outgoing_payments', 'select')
      and not has_table_privilege('service_role', 'public.outgoing_payments', 'insert')
      and not has_table_privilege('service_role', 'public.outgoing_payments', 'update')
      and not has_table_privilege('service_role', 'public.outgoing_payments', 'delete'),
    null);
exception when others then
  perform pg_temp.record('23. grants: the service role may read, and may not write', false, sqlerrm);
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

  raise exception E'TEST REPORT: % (% passed, % failed, % recorded, 23 expected). Nothing was saved.\n%',
    case when v_failed = 0 and v_total = 23 then 'ALL PASSED' else 'NOT ALL PASSED' end,
    v_passed, v_failed, v_total, v_report;
end $$;
