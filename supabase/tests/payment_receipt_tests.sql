-- FamilyFi: get_payment_receipt tests (UI Batch B, the receipt after a send)
--
-- A self-checking test file, in the same style as send_payment_tests.sql.
-- Run it once in the Supabase SQL editor ON A COPY of the database, after
-- every migration up to and including
-- 20261214130100_payment_receipt_grants.sql.
--
-- IT LEAVES NO TRACE. Everything below happens inside one database
-- transaction, and the file ends with a deliberate error that carries the
-- test report. That error also discards everything the file did.
--
-- WHAT THESE TESTS CANNOT CHECK
--   * What anon or authenticated may do at run time: this file runs as
--     the admin. Test 13 reads the granted rights instead.
--
-- THE TEST HOUSEHOLDS (made up, never the seed family)
--   Household A   d1000000-0000-4000-8000-000000000001
--     owner A1    d2000000-0000-4000-8000-000000000001
--     partner A2  d2000000-0000-4000-8000-000000000002
--     bank d3..01, wallet d3..02, Rent pot d3..03, Payments out d3..04
--   Household B   d1000000-0000-4000-8000-000000000002
--     owner B1    d2000000-0000-4000-8000-000000000003
--     bank d3..11, wallet d3..12, Payments out d3..14
--   Nobody        d2000000-0000-4000-8000-000000000004  (no household)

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
  ('d1000000-0000-4000-8000-000000000001', 'Receipt Test Household A'),
  ('d1000000-0000-4000-8000-000000000002', 'Receipt Test Household B');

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
  ('d2000000-0000-4000-8000-000000000003', 'Test Owner B',   '00070000003', '1990-01-01', 'wife',    '00070000013', '00070000023', 'verified', 'simulated', now(), now(), pg_temp.contact_digits(3), pg_temp.contact_email(3)),
  ('d2000000-0000-4000-8000-000000000004', 'Test Nobody',    '00070000004', '1990-01-01', 'wife',    '00070000014', '00070000024', 'verified', 'simulated', now(), now(), pg_temp.contact_digits(4), pg_temp.contact_email(4));

insert into public.household_members (household_id, customer_id, member_role) values
  ('d1000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000001', 'owner'),
  ('d1000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000002', 'partner'),
  ('d1000000-0000-4000-8000-000000000002', 'd2000000-0000-4000-8000-000000000003', 'owner');

insert into public.accounts (id, household_id, name, kind) values
  ('d3000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', 'Test Bank',    'bank_source'),
  ('d3000000-0000-4000-8000-000000000002', 'd1000000-0000-4000-8000-000000000001', 'Test Wallet',  'wallet'),
  ('d3000000-0000-4000-8000-000000000003', 'd1000000-0000-4000-8000-000000000001', 'Rent',         'pot'),
  ('d3000000-0000-4000-8000-000000000004', 'd1000000-0000-4000-8000-000000000001', 'Payments out', 'payments_out'),
  ('d3000000-0000-4000-8000-000000000011', 'd1000000-0000-4000-8000-000000000002', 'Test Bank',    'bank_source'),
  ('d3000000-0000-4000-8000-000000000012', 'd1000000-0000-4000-8000-000000000002', 'Test Wallet',  'wallet'),
  ('d3000000-0000-4000-8000-000000000014', 'd1000000-0000-4000-8000-000000000002', 'Payments out', 'payments_out');

-- One two-entry posting, made by a named member.
create function pg_temp.post(p_household uuid, p_from uuid, p_to uuid, p_amount bigint, p_key text, p_by uuid)
returns jsonb language sql as $$
  select public.post_transaction_by(
    p_household, 'Test: ' || p_key, p_key,
    jsonb_build_array(
      jsonb_build_object('account_id', p_from, 'amount_kobo', -p_amount),
      jsonb_build_object('account_id', p_to, 'amount_kobo', p_amount)),
    p_by);
$$;

-- One send, with the plan's limits.
create function pg_temp.send(
  p_customer uuid, p_from uuid, p_amount bigint, p_key text,
  p_purpose text, p_bank text, p_number text, p_name text, p_narration text
) returns jsonb language sql as $$
  select public.send_payment_by(p_customer, p_from, p_amount, p_purpose, p_bank, p_number, p_name, p_narration,
                                p_key, true, 100000000, 20, 200000000);
$$;

create function pg_temp.counts() returns text language sql as $$
  select format('%s transactions, %s entries, %s payments out',
    (select count(*) from public.transactions),
    (select count(*) from public.entries),
    (select count(*) from public.outgoing_payments));
$$;

-- Money in for both wallets, a move from A's wallet to A's Rent pot, then
-- three payments out: A1 from the wallet, A2 from the Rent pot (no
-- narration), and B1 from B's wallet.
select pg_temp.post('d1000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000002', 5000000, 'seed-receipt-a', 'd2000000-0000-4000-8000-000000000001');
select pg_temp.post('d1000000-0000-4000-8000-000000000002', 'd3000000-0000-4000-8000-000000000011', 'd3000000-0000-4000-8000-000000000012', 5000000, 'seed-receipt-b', 'd2000000-0000-4000-8000-000000000003');
select pg_temp.post('d1000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000002', 'd3000000-0000-4000-8000-000000000003', 300000, 'move-receipt-1', 'd2000000-0000-4000-8000-000000000001');

create temporary table sent (label text primary key, transaction_id uuid not null) on commit drop;

insert into sent (label, transaction_id)
select 'a1', (pg_temp.send('d2000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000002', 250000,
  'out:00000000-0000-4000-8000-000000000001', 'school_fees', 'savannah', '0001234567', 'Ada Bello', 'Term 2 fees') ->> 'transaction_id')::uuid;
insert into sent (label, transaction_id)
select 'a2', (pg_temp.send('d2000000-0000-4000-8000-000000000002', 'd3000000-0000-4000-8000-000000000003', 100000,
  'out:00000000-0000-4000-8000-000000000002', 'rent', 'harmattan', '0007654321', 'Bayo Lagos', '') ->> 'transaction_id')::uuid;
insert into sent (label, transaction_id)
select 'b1', (pg_temp.send('d2000000-0000-4000-8000-000000000003', 'd3000000-0000-4000-8000-000000000012', 50000,
  'out:00000000-0000-4000-8000-000000000003', 'giving', 'kola', '0001112223', 'Chi Okoro', 'Gift') ->> 'transaction_id')::uuid;

insert into sent (label, transaction_id)
select 'move', t.id from public.transactions t
where t.household_id = 'd1000000-0000-4000-8000-000000000001' and t.idempotency_key = 'move-receipt-1';

create function pg_temp.tx(p_label text) returns uuid language sql as $$
  select transaction_id from sent where label = p_label;
$$;

create function pg_temp.receipt(p_customer uuid, p_label text) returns jsonb language sql as $$
  select public.get_payment_receipt(p_customer, pg_temp.tx(p_label));
$$;


-- ---------------------------------------------------------------------
-- WHAT THE RECEIPT SAYS
-- ---------------------------------------------------------------------

do $$
declare
  v jsonb := pg_temp.receipt('d2000000-0000-4000-8000-000000000001', 'a1');
begin
  perform pg_temp.record('1. the sender reads their payment: every field as sent',
    v ->> 'amount_kobo' = '250000'
      and v ->> 'purpose' = 'school_fees'
      and v ->> 'payee_name' = 'Ada Bello'
      and v ->> 'bank' = 'savannah'
      and v ->> 'account_ending' = '4567'
      and v ->> 'narration' = 'Term 2 fees',
    v::text);
exception when others then
  perform pg_temp.record('1. the sender reads their payment: every field as sent', false, sqlerrm);
end $$;

do $$
declare
  v jsonb := pg_temp.receipt('d2000000-0000-4000-8000-000000000001', 'a1');
begin
  perform pg_temp.record('2. the time and statement line are the transaction''s own',
    (v ->> 'created_at')::timestamptz = (select t.created_at from public.transactions t where t.id = pg_temp.tx('a1'))
      and v ->> 'statement_line' = (select t.description from public.transactions t where t.id = pg_temp.tx('a1'))
      and v ->> 'statement_line' like 'School fees: sent to Ada Bello, Savannah Bank %4567',
    v::text);
exception when others then
  perform pg_temp.record('2. the time and statement line are the transaction''s own', false, sqlerrm);
end $$;

do $$
declare
  v jsonb := pg_temp.receipt('d2000000-0000-4000-8000-000000000001', 'a1');
  v_keys text;
begin
  select string_agg(k, ',' order by k) into v_keys from jsonb_object_keys(v) k;
  perform pg_temp.record('3. exactly the receipt''s fields: no id, no full account number',
    v_keys = 'account_ending,amount_kobo,bank,created_at,narration,payee_name,purpose,statement_line'
      and position('0001234567' in v::text) = 0
      and position('d1000000' in v::text) = 0
      and position('d2000000' in v::text) = 0
      and position(pg_temp.tx('a1')::text in v::text) = 0,
    v_keys);
exception when others then
  perform pg_temp.record('3. exactly the receipt''s fields: no id, no full account number', false, sqlerrm);
end $$;

do $$
declare
  v jsonb := pg_temp.receipt('d2000000-0000-4000-8000-000000000001', 'a2');
begin
  perform pg_temp.record('4. the partner''s payment from a pot, read by the owner: no narration is an empty string',
    v ->> 'narration' = ''
      and v ->> 'purpose' = 'rent'
      and v ->> 'account_ending' = '4321',
    coalesce(v::text, 'null'));
exception when others then
  perform pg_temp.record('4. the partner''s payment from a pot, read by the owner: no narration is an empty string', false, sqlerrm);
end $$;

do $$
begin
  perform pg_temp.record('5. the partner reads the owner''s payment too (same household)',
    pg_temp.receipt('d2000000-0000-4000-8000-000000000002', 'a1') = pg_temp.receipt('d2000000-0000-4000-8000-000000000001', 'a1'),
    null);
exception when others then
  perform pg_temp.record('5. the partner reads the owner''s payment too (same household)', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- ONLY YOUR OWN HOUSEHOLD'S PAYMENTS OUT
-- ---------------------------------------------------------------------

do $$
begin
  perform pg_temp.record('6. another household''s member gets null, both ways round',
    pg_temp.receipt('d2000000-0000-4000-8000-000000000003', 'a1') is null
      and pg_temp.receipt('d2000000-0000-4000-8000-000000000001', 'b1') is null
      and pg_temp.receipt('d2000000-0000-4000-8000-000000000003', 'b1') is not null,
    null);
exception when others then
  perform pg_temp.record('6. another household''s member gets null, both ways round', false, sqlerrm);
end $$;

do $$
begin
  perform pg_temp.record('7. a person with no household gets null',
    pg_temp.receipt('d2000000-0000-4000-8000-000000000004', 'a1') is null,
    null);
exception when others then
  perform pg_temp.record('7. a person with no household gets null', false, sqlerrm);
end $$;

do $$
begin
  perform pg_temp.record('8. a move between the wallet and a pot is not a payment out: null',
    pg_temp.receipt('d2000000-0000-4000-8000-000000000001', 'move') is null,
    null);
exception when others then
  perform pg_temp.record('8. a move between the wallet and a pot is not a payment out: null', false, sqlerrm);
end $$;

do $$
begin
  perform pg_temp.record('9. an unknown transaction, or an unknown person, gives null',
    public.get_payment_receipt('d2000000-0000-4000-8000-000000000001', 'd9000000-0000-4000-8000-000000000009') is null
      and public.get_payment_receipt('d9000000-0000-4000-8000-000000000009', pg_temp.tx('a1')) is null,
    null);
exception when others then
  perform pg_temp.record('9. an unknown transaction, or an unknown person, gives null', false, sqlerrm);
end $$;

select pg_temp.expect_refusal('10. a missing person is refused (bad_request)',
  'select public.get_payment_receipt(null, ''d9000000-0000-4000-8000-000000000009'')', 'bad_request:');
select pg_temp.expect_refusal('11. a missing transaction is refused (bad_request)',
  'select public.get_payment_receipt(''d2000000-0000-4000-8000-000000000001'', null)', 'bad_request:');


-- ---------------------------------------------------------------------
-- IT ONLY READS, AND WHO MAY CALL IT
-- ---------------------------------------------------------------------

do $$
declare
  v_before text := pg_temp.counts();
begin
  perform pg_temp.receipt('d2000000-0000-4000-8000-000000000001', 'a1');
  perform pg_temp.receipt('d2000000-0000-4000-8000-000000000003', 'a1');
  perform pg_temp.record('12. reading writes nothing, and the function is marked stable',
    pg_temp.counts() = v_before
      and (select p.provolatile from pg_proc p where p.oid = 'public.get_payment_receipt(uuid, uuid)'::regprocedure) = 's'
      and (select p.prosecdef from pg_proc p where p.oid = 'public.get_payment_receipt(uuid, uuid)'::regprocedure),
    v_before);
exception when others then
  perform pg_temp.record('12. reading writes nothing, and the function is marked stable', false, sqlerrm);
end $$;

do $$
declare
  v_sig text := 'public.get_payment_receipt(uuid, uuid)';
begin
  perform pg_temp.record('13. grants: only service_role may read a receipt',
    has_function_privilege('service_role', v_sig, 'execute')
      and not has_function_privilege('anon', v_sig, 'execute')
      and not has_function_privilege('authenticated', v_sig, 'execute'),
    null);
exception when others then
  perform pg_temp.record('13. grants: only service_role may read a receipt', false, sqlerrm);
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
