-- FamilyFi: send_payment_by tests (Tier 2, migration 4)
--
-- A self-checking test file, in the same style as payment_tests.sql. Run
-- it once in the Supabase SQL editor ON A COPY of the database, after
-- every migration up to and including
-- 20261213140100_send_payment_function_grants.sql.
--
-- IT LEAVES NO TRACE. Everything below happens inside one database
-- transaction, and the file ends with a deliberate error that carries the
-- test report. That error also discards everything the file did.
--
-- The ledger's own end-of-save rules (every transaction sums to zero, no
-- wallet or pot below zero) normally run only when a save finishes. The
-- tests that need them say "set constraints all immediate", which runs
-- them on the spot, then "set constraints all deferred".
--
-- WHAT THESE TESTS CANNOT CHECK
--   * Two sends for one household at the same instant. That needs two
--     database connections at once, so the household lock (42075) is NOT
--     proven here.
--   * What anon or authenticated may do at run time: this file runs as
--     the admin. Test 30 reads the granted rights instead.
--   * Times: everything here happens inside one save, so now() never
--     moves and every payment is "within 24 hours".
--
-- THE TEST HOUSEHOLDS (made up, never the seed family)
--   Household A   c1000000-0000-4000-8000-000000000001
--     owner A1    c2000000-0000-4000-8000-000000000001
--     partner A2  c2000000-0000-4000-8000-000000000002
--     bank c3..01, wallet c3..02, Rent pot c3..03, Groceries pot c3..05,
--     Payments out c3..04
--   Household B   c1000000-0000-4000-8000-000000000002
--     owner B1    c2000000-0000-4000-8000-000000000003
--     bank c3..11, wallet c3..12, Rent pot c3..13, Payments out c3..14
--   Household C   c1000000-0000-4000-8000-000000000003  (no Payments out)
--     owner C1    c2000000-0000-4000-8000-000000000005
--     bank c3..21, wallet c3..22
--   Nobody        c2000000-0000-4000-8000-000000000004  (no household)
--
-- THE LIMITS PASSED IN (the plan's numbers, unless a test says otherwise)
--   most per payment 100,000,000 kobo (N1,000,000); 20 payments and
--   200,000,000 kobo (N2,000,000) per household in 24 hours.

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
  ('c1000000-0000-4000-8000-000000000001', 'Send Test Household A'),
  ('c1000000-0000-4000-8000-000000000002', 'Send Test Household B'),
  ('c1000000-0000-4000-8000-000000000003', 'Send Test Household C');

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
  ('c2000000-0000-4000-8000-000000000001', 'Test Owner A',   '00060000001', '1990-01-01', 'wife',    '00060000011', '00060000021', 'verified', 'simulated', now(), now(), pg_temp.contact_digits(1), pg_temp.contact_email(1)),
  ('c2000000-0000-4000-8000-000000000002', 'Test Partner A', '00060000002', '1990-01-01', 'husband', '00060000012', '00060000022', 'verified', 'simulated', now(), now(), pg_temp.contact_digits(2), pg_temp.contact_email(2)),
  ('c2000000-0000-4000-8000-000000000003', 'Test Owner B',   '00060000003', '1990-01-01', 'wife',    '00060000013', '00060000023', 'verified', 'simulated', now(), now(), pg_temp.contact_digits(3), pg_temp.contact_email(3)),
  ('c2000000-0000-4000-8000-000000000004', 'Test Nobody',    '00060000004', '1990-01-01', 'wife',    '00060000014', '00060000024', 'verified', 'simulated', now(), now(), pg_temp.contact_digits(4), pg_temp.contact_email(4)),
  ('c2000000-0000-4000-8000-000000000005', 'Test Owner C',   '00060000005', '1990-01-01', 'wife',    '00060000015', '00060000025', 'verified', 'simulated', now(), now(), pg_temp.contact_digits(5), pg_temp.contact_email(5));

insert into public.household_members (household_id, customer_id, member_role) values
  ('c1000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000001', 'owner'),
  ('c1000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000002', 'partner'),
  ('c1000000-0000-4000-8000-000000000002', 'c2000000-0000-4000-8000-000000000003', 'owner'),
  ('c1000000-0000-4000-8000-000000000003', 'c2000000-0000-4000-8000-000000000005', 'owner');

insert into public.accounts (id, household_id, name, kind) values
  ('c3000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000001', 'Test Bank',    'bank_source'),
  ('c3000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-000000000001', 'Test Wallet',  'wallet'),
  ('c3000000-0000-4000-8000-000000000003', 'c1000000-0000-4000-8000-000000000001', 'Rent',         'pot'),
  ('c3000000-0000-4000-8000-000000000005', 'c1000000-0000-4000-8000-000000000001', 'Groceries',    'pot'),
  ('c3000000-0000-4000-8000-000000000004', 'c1000000-0000-4000-8000-000000000001', 'Payments out', 'payments_out'),
  ('c3000000-0000-4000-8000-000000000011', 'c1000000-0000-4000-8000-000000000002', 'Test Bank',    'bank_source'),
  ('c3000000-0000-4000-8000-000000000012', 'c1000000-0000-4000-8000-000000000002', 'Test Wallet',  'wallet'),
  ('c3000000-0000-4000-8000-000000000013', 'c1000000-0000-4000-8000-000000000002', 'Rent',         'pot'),
  ('c3000000-0000-4000-8000-000000000014', 'c1000000-0000-4000-8000-000000000002', 'Payments out', 'payments_out'),
  ('c3000000-0000-4000-8000-000000000021', 'c1000000-0000-4000-8000-000000000003', 'Test Bank',    'bank_source'),
  ('c3000000-0000-4000-8000-000000000022', 'c1000000-0000-4000-8000-000000000003', 'Test Wallet',  'wallet');

-- FamilyFi numbers for A's wallet and B's wallet. Real ones come from a
-- random 9-digit serial, so few start with 000 and those are refused as
-- bad_request before the FamilyFi check is reached. These two are fixed,
-- and start with 000, so tests 16 and 17 reach the FamilyFi check itself.
insert into public.account_numbers (account_id, account_number) values
  ('c3000000-0000-4000-8000-000000000002', '0009990001'),
  ('c3000000-0000-4000-8000-000000000012', '0009990002');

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

-- Money in: N50,000 to each wallet (C too), then N3,000 from A's wallet
-- to A's Rent pot.
select pg_temp.post('c1000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000002', 5000000, 'seed-send-test-a', 'c2000000-0000-4000-8000-000000000001');
select pg_temp.post('c1000000-0000-4000-8000-000000000002', 'c3000000-0000-4000-8000-000000000011', 'c3000000-0000-4000-8000-000000000012', 5000000, 'seed-send-test-b', 'c2000000-0000-4000-8000-000000000003');
select pg_temp.post('c1000000-0000-4000-8000-000000000003', 'c3000000-0000-4000-8000-000000000021', 'c3000000-0000-4000-8000-000000000022', 5000000, 'seed-send-test-c', 'c2000000-0000-4000-8000-000000000005');
select pg_temp.post('c1000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000002', 'c3000000-0000-4000-8000-000000000003', 300000, 'move-send-test-1', 'c2000000-0000-4000-8000-000000000001');

-- The key for test payment n.
create function pg_temp.key(n integer) returns text language sql as $$
  select 'out:00000000-0000-4000-8000-' || lpad(n::text, 12, '0');
$$;

-- One send, with the plan's limits unless given.
create function pg_temp.send(
  p_customer uuid,
  p_from uuid,
  p_amount bigint,
  p_key text,
  p_purpose text default 'rent',
  p_bank text default 'harmattan',
  p_number text default '0001234567',
  p_name text default 'Ada Bello',
  p_narration text default '',
  p_writes boolean default true,
  p_max_per bigint default 100000000,
  p_max_count integer default 20,
  p_max_sum bigint default 200000000
) returns jsonb language sql as $$
  select public.send_payment_by(p_customer, p_from, p_amount, p_purpose, p_bank, p_number, p_name, p_narration,
                                p_key, p_writes, p_max_per, p_max_count, p_max_sum);
$$;

create function pg_temp.balance(p_account uuid) returns bigint language sql as $$
  select coalesce(sum(e.amount_kobo), 0)::bigint from public.entries e where e.account_id = p_account;
$$;

-- What the tables hold, to prove a refusal wrote nothing.
create function pg_temp.counts() returns text language sql as $$
  select format('%s transactions, %s entries, %s payments out',
    (select count(*) from public.transactions),
    (select count(*) from public.entries),
    (select count(*) from public.outgoing_payments));
$$;

-- A refusal with exactly this code, that also leaves every table as it was.
create function pg_temp.expect_clean_refusal(p_name text, p_sql text, p_code text) returns void language plpgsql as $$
declare
  v_before text := pg_temp.counts();
begin
  execute p_sql;
  perform pg_temp.record(p_name, false, 'it was allowed');
exception when others then
  perform pg_temp.record(p_name,
    sqlerrm like p_code || ':%' and pg_temp.counts() = v_before,
    sqlerrm || ' | ' || pg_temp.counts());
end;
$$;


-- ---------------------------------------------------------------------
-- A PAYMENT GOES OUT
-- ---------------------------------------------------------------------

-- Test 1: the owner sends N1,000 from the wallet. One transaction, one
-- row, with every detail and the built description. The narration's
-- spaces at either end are trimmed.
do $$
declare
  v_result jsonb;
  v_row public.outgoing_payments;
  v_tx public.transactions;
begin
  v_result := pg_temp.send('c2000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000002', 100000, pg_temp.key(1),
                           p_narration => '  April rent  ');
  select * into v_row from public.outgoing_payments where id = (v_result ->> 'payment_id')::uuid;
  select * into v_tx from public.transactions where id = (v_result ->> 'transaction_id')::uuid;
  perform pg_temp.record('1. send: a member sends from the wallet; the row and the description are right',
    (v_result ->> 'replayed')::boolean = false
      and v_row.transaction_id = v_tx.id
      and v_row.household_id = 'c1000000-0000-4000-8000-000000000001'
      and v_row.created_by = 'c2000000-0000-4000-8000-000000000001'
      and v_row.purpose = 'rent' and v_row.bank = 'harmattan'
      and v_row.account_number = '0001234567' and v_row.account_name = 'Ada Bello'
      and v_row.narration = 'April rent' and v_row.amount_kobo = 100000
      and v_tx.idempotency_key = pg_temp.key(1)
      and v_tx.created_by = 'c2000000-0000-4000-8000-000000000001'
      and v_tx.description = 'Rent: sent to Ada Bello, Harmattan Bank ' || U&'\2022\2022\2022\2022' || '4567',
    v_result::text || ' | ' || coalesce(v_tx.description, 'no transaction'));
exception when others then
  perform pg_temp.record('1. send: a member sends from the wallet; the row and the description are right', false, sqlerrm);
end $$;

-- Test 2: its entries sum to zero: the wallet down, Payments out up, and
-- the ledger's end-of-save rules pass.
do $$
declare
  v_sum bigint;
  v_entries bigint;
begin
  select coalesce(sum(e.amount_kobo), 0), count(*) into v_sum, v_entries
  from public.entries e
  join public.transactions t on t.id = e.transaction_id
  where t.idempotency_key = pg_temp.key(1);
  set constraints all immediate;
  set constraints all deferred;
  perform pg_temp.record('2. sums to zero: two entries adding up to 0; wallet N46,000, Payments out N1,000',
    v_entries = 2 and v_sum = 0
      and pg_temp.balance('c3000000-0000-4000-8000-000000000002') = 4600000
      and pg_temp.balance('c3000000-0000-4000-8000-000000000004') = 100000,
    format('%s entries summing to %s; wallet %s; payments out %s', v_entries, v_sum,
      pg_temp.balance('c3000000-0000-4000-8000-000000000002'), pg_temp.balance('c3000000-0000-4000-8000-000000000004')));
exception when others then
  perform pg_temp.record('2. sums to zero: two entries adding up to 0; wallet N46,000, Payments out N1,000', false, sqlerrm);
end $$;

-- Test 3: the partner sends N500 from the Rent pot.
do $$
declare
  v_result jsonb;
begin
  v_result := pg_temp.send('c2000000-0000-4000-8000-000000000002', 'c3000000-0000-4000-8000-000000000003', 50000, pg_temp.key(3),
                           p_purpose => 'school_fees', p_bank => 'delta_mutual', p_number => '0009876543', p_name => 'Bright Stars School');
  set constraints all immediate;
  set constraints all deferred;
  perform pg_temp.record('3. send: the partner sends from a pot',
    pg_temp.balance('c3000000-0000-4000-8000-000000000003') = 250000
      and exists (select 1 from public.transactions t where t.id = (v_result ->> 'transaction_id')::uuid
                  and t.description = 'School fees: sent to Bright Stars School, Delta Mutual ' || U&'\2022\2022\2022\2022' || '6543'),
    v_result::text);
exception when others then
  perform pg_temp.record('3. send: the partner sends from a pot', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- THE SAME KEY AGAIN
-- ---------------------------------------------------------------------

-- Test 4: exactly the same payment again is a replay: nothing new.
do $$
declare
  v_before text := pg_temp.counts();
  v_first uuid;
  v_again jsonb;
begin
  select op.id into v_first from public.outgoing_payments op
  where op.transaction_id = (select t.id from public.transactions t where t.idempotency_key = pg_temp.key(1));
  v_again := pg_temp.send('c2000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000002', 100000, pg_temp.key(1),
                          p_narration => 'April rent');
  perform pg_temp.record('4. replay: the same payment again writes nothing and reports the first one',
    (v_again ->> 'replayed')::boolean and (v_again ->> 'payment_id')::uuid = v_first and pg_temp.counts() = v_before,
    v_again::text || ' | ' || pg_temp.counts());
exception when others then
  perform pg_temp.record('4. replay: the same payment again writes nothing and reports the first one', false, sqlerrm);
end $$;

select pg_temp.expect_clean_refusal('5. replay: the same key with a different amount is refused',
  format($q$select pg_temp.send('c2000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000002', 100001, %L, p_narration => 'April rent')$q$, pg_temp.key(1)),
  'key_conflict');
select pg_temp.expect_clean_refusal('6. replay: the same key from the other member is refused',
  format($q$select pg_temp.send('c2000000-0000-4000-8000-000000000002', 'c3000000-0000-4000-8000-000000000002', 100000, %L, p_narration => 'April rent')$q$, pg_temp.key(1)),
  'key_conflict');
select pg_temp.expect_clean_refusal('7. replay: the same key with a different payee is refused',
  format($q$select pg_temp.send('c2000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000002', 100000, %L, p_name => 'Someone Else', p_narration => 'April rent')$q$, pg_temp.key(1)),
  'key_conflict');


-- ---------------------------------------------------------------------
-- WHO, AND FROM WHERE
-- ---------------------------------------------------------------------

select pg_temp.expect_clean_refusal('8. overdraft: more than the pot holds is refused',
  format($q$select pg_temp.send('c2000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000003', 250001, %L)$q$, pg_temp.key(8)),
  'not_enough');
select pg_temp.expect_clean_refusal('9. overdraft: an empty pot cannot send',
  format($q$select pg_temp.send('c2000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000005', 1, %L)$q$, pg_temp.key(9)),
  'not_enough');
select pg_temp.expect_clean_refusal('10. source: another household''s pot is refused',
  format($q$select pg_temp.send('c2000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000013', 100, %L)$q$, pg_temp.key(10)),
  'bad_source');
select pg_temp.expect_clean_refusal('11. source: another household''s wallet is refused',
  format($q$select pg_temp.send('c2000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000012', 100, %L)$q$, pg_temp.key(11)),
  'bad_source');
select pg_temp.expect_clean_refusal('12. source: the household''s own bank account is refused',
  format($q$select pg_temp.send('c2000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000001', 100, %L)$q$, pg_temp.key(12)),
  'bad_source');
select pg_temp.expect_clean_refusal('13. source: the household''s own Payments out account is refused',
  format($q$select pg_temp.send('c2000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000004', 100, %L)$q$, pg_temp.key(13)),
  'bad_source');
select pg_temp.expect_clean_refusal('14. non-member: a person with no household is refused',
  format($q$select pg_temp.send('c2000000-0000-4000-8000-000000000004', 'c3000000-0000-4000-8000-000000000002', 100, %L)$q$, pg_temp.key(14)),
  'not_member');
select pg_temp.expect_clean_refusal('15. writes off: nothing is sent while money movement is switched off',
  format($q$select pg_temp.send('c2000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000002', 100, %L, p_writes => false)$q$, pg_temp.key(15)),
  'writes_off');


-- ---------------------------------------------------------------------
-- THE PAYEE
-- ---------------------------------------------------------------------

select pg_temp.expect_clean_refusal('16. FamilyFi number: the household''s own wallet number is refused',
  format($q$select pg_temp.send('c2000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000002', 100, %L, p_number => %L)$q$,
    pg_temp.key(16), (select n.account_number from public.account_numbers n where n.account_id = 'c3000000-0000-4000-8000-000000000002')),
  'familyfi_number');
select pg_temp.expect_clean_refusal('17. FamilyFi number: another household''s wallet number is refused',
  format($q$select pg_temp.send('c2000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000002', 100, %L, p_number => %L)$q$,
    pg_temp.key(17), (select n.account_number from public.account_numbers n where n.account_id = 'c3000000-0000-4000-8000-000000000012')),
  'familyfi_number');
select pg_temp.expect_clean_refusal('18. bad request: a real-looking account number is refused',
  format($q$select pg_temp.send('c2000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000002', 100, %L, p_number => '0123456789')$q$, pg_temp.key(18)),
  'bad_request');
select pg_temp.expect_clean_refusal('19. bad request: a key not in the out:<uuid> form is refused',
  $q$select pg_temp.send('c2000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000002', 100, 'move-19')$q$,
  'bad_request');
select pg_temp.expect_clean_refusal('20. bad request: a purpose outside the five is refused',
  format($q$select pg_temp.send('c2000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000002', 100, %L, p_purpose => 'holm')$q$, pg_temp.key(20)),
  'bad_request');
select pg_temp.expect_clean_refusal('21. bad request: a 61-character payee name is refused',
  format($q$select pg_temp.send('c2000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000002', 100, %L, p_name => repeat('A', 61))$q$, pg_temp.key(21)),
  'bad_request');
select pg_temp.expect_clean_refusal('22. bad request: a narration with a character outside the allowed set is refused',
  format($q$select pg_temp.send('c2000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000002', 100, %L, p_narration => 'rent@home')$q$, pg_temp.key(22)),
  'bad_request');


-- ---------------------------------------------------------------------
-- THE LIMITS
-- ---------------------------------------------------------------------
-- Household A has made 2 payments so far (N1,000 and N500): N1,500.

select pg_temp.expect_clean_refusal('23. too large: more than the most per payment is refused',
  format($q$select pg_temp.send('c2000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000002', 100001, %L, p_max_per => 100000)$q$, pg_temp.key(23)),
  'too_large');
select pg_temp.expect_clean_refusal('24. count limit: with 2 payments made and a limit of 2, a third is refused',
  format($q$select pg_temp.send('c2000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000002', 100, %L, p_max_count => 2)$q$, pg_temp.key(24)),
  'limit_count');
select pg_temp.expect_clean_refusal('25. amount limit: N1,500 sent and a limit of N2,000, so N501 more is refused',
  format($q$select pg_temp.send('c2000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000002', 50100, %L, p_max_sum => 200000)$q$, pg_temp.key(25)),
  'limit_amount');

-- Test 26: exactly up to the amount limit is allowed (N500 more makes
-- N2,000), and the limits are per household: B is not counted with A.
do $$
declare
  v_a jsonb;
  v_b jsonb;
begin
  v_a := pg_temp.send('c2000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000002', 50000, pg_temp.key(26), p_max_sum => 200000);
  v_b := pg_temp.send('c2000000-0000-4000-8000-000000000003', 'c3000000-0000-4000-8000-000000000012', 100000, pg_temp.key(126), p_max_count => 3, p_max_sum => 200000);
  perform pg_temp.record('26. limits: exactly the amount limit is allowed, and another household is counted on its own',
    (v_a ->> 'replayed')::boolean = false and (v_b ->> 'replayed')::boolean = false, v_a::text || ' | ' || v_b::text);
exception when others then
  perform pg_temp.record('26. limits: exactly the amount limit is allowed, and another household is counted on its own', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- A HOUSEHOLD WITH NO PAYMENTS OUT ACCOUNT
-- ---------------------------------------------------------------------

select pg_temp.expect_clean_refusal('27. broken household: no Payments out account, so nothing is sent',
  format($q$select pg_temp.send('c2000000-0000-4000-8000-000000000005', 'c3000000-0000-4000-8000-000000000022', 100, %L)$q$, pg_temp.key(27)),
  'broken_household');


-- ---------------------------------------------------------------------
-- EVERYTHING STILL ADDS UP; MOVE MONEY AND ADD MONEY STILL WORK
-- ---------------------------------------------------------------------

-- Test 28: the four payments out each have exactly their own posting into
-- their household's Payments out, and every transaction balances.
do $$
declare
  v_rows bigint;
  v_bad bigint;
begin
  select count(*) into v_rows
  from public.outgoing_payments op
  where op.household_id in ('c1000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000002');
  select count(*) into v_bad
  from public.outgoing_payments op
  where op.household_id in ('c1000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000002')
    and not exists (
      select 1 from public.entries e
      join public.accounts a on a.id = e.account_id
      where e.transaction_id = op.transaction_id
        and a.kind = 'payments_out'
        and a.household_id = op.household_id
        and e.amount_kobo = op.amount_kobo
    );
  set constraints all immediate;
  set constraints all deferred;
  perform pg_temp.record('28. every payment out has its own posting, and every transaction balances',
    v_rows = 4 and v_bad = 0, format('%s rows, %s without their posting', v_rows, v_bad));
exception when others then
  perform pg_temp.record('28. every payment out has its own posting, and every transaction balances', false, sqlerrm);
end $$;

-- Test 29: Add money (through the payment company's settle) and Move
-- money (wallet to pot) still work beside payments out.
do $$
declare
  v_wallet_before bigint := pg_temp.balance('c3000000-0000-4000-8000-000000000012');
  v_settle jsonb;
begin
  perform public.create_payment_intent('c2000000-0000-4000-8000-000000000003', 250000, pg_temp.ref(29), 200000000, 100000000, 20, 3, 24);
  perform public.attach_gateway_payment('c2000000-0000-4000-8000-000000000003', pg_temp.ref(29), 'gw-send-test-29');
  v_settle := public.settle_payment(pg_temp.evt(29), 'payment.succeeded', pg_temp.ref(29), 250000, 'NGN', true, 200000000);
  perform pg_temp.post('c1000000-0000-4000-8000-000000000002', 'c3000000-0000-4000-8000-000000000012', 'c3000000-0000-4000-8000-000000000013', 50000, 'move-send-test-29', 'c2000000-0000-4000-8000-000000000003');
  set constraints all immediate;
  set constraints all deferred;
  perform pg_temp.record('29. still works: Add money books and Move money moves',
    pg_temp.balance('c3000000-0000-4000-8000-000000000012') = v_wallet_before + 250000 - 50000
      and pg_temp.balance('c3000000-0000-4000-8000-000000000013') = 50000,
    v_settle::text);
exception when others then
  perform pg_temp.record('29. still works: Add money books and Move money moves', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- WHO MAY CALL IT, AND HOW IT IS BUILT
-- ---------------------------------------------------------------------

do $$
declare
  v_sig text := 'public.send_payment_by(uuid, uuid, bigint, text, text, text, text, text, text, boolean, bigint, integer, bigint)';
begin
  perform pg_temp.record('30. grants: only service_role may send a payment',
    has_function_privilege('service_role', v_sig, 'execute')
      and not has_function_privilege('anon', v_sig, 'execute')
      and not has_function_privilege('authenticated', v_sig, 'execute'),
    null);
exception when others then
  perform pg_temp.record('30. grants: only service_role may send a payment', false, sqlerrm);
end $$;

do $$
declare
  v_ok bigint;
begin
  select count(*) into v_ok
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'send_payment_by'
    and p.prosecdef
    and exists (select 1 from unnest(p.proconfig) c where c in ('search_path=""', 'search_path='''''))
    and p.prosrc ~ 'public\.post_transaction_by\('
    and p.prosrc !~ 'public\.post_transaction\('
    and p.prosrc ~ 'pg_advisory_xact_lock\(42075,';
  perform pg_temp.record('31. shape: runs as its owner with an empty search path, posts only through post_transaction_by, takes lock 42075',
    v_ok = 1, format('%s matching', v_ok));
exception when others then
  perform pg_temp.record('31. shape: runs as its owner with an empty search path, posts only through post_transaction_by, takes lock 42075', false, sqlerrm);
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

  raise exception E'TEST REPORT: % (% passed, % failed, % recorded, 31 expected). Nothing was saved.\n%',
    case when v_failed = 0 and v_total = 31 then 'ALL PASSED' else 'NOT ALL PASSED' end,
    v_passed, v_failed, v_total, v_report;
end $$;
