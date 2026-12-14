-- FamilyFi: the payment flow page (internal), tests
--
-- A self-checking test file, in the same style as add_a_pot_tests.sql.
-- Run it once in the Supabase SQL editor ON A COPY of the database, after
-- every migration up to and including
-- 20261214190100_ops_payment_flow_grants.sql.
--
-- IT LEAVES NO TRACE. Everything below happens inside one database
-- transaction, and the file ends with a deliberate error that carries the
-- test report. That error also discards everything the file did.
--
-- WHAT THESE TESTS CANNOT CHECK
--   * Many wrong keys at the same instant: that needs several database
--     connections at once. The visitor lock is what stops them; test 14
--     shows the limit is kept one after another.
--   * What anon or authenticated may do at run time: this file runs as
--     the admin. Test 17 reads the granted rights instead.
--   * Rows already on the copy: the counts are compared before and after,
--     and the test payments are the newest, so other rows do not matter.
--
-- THE TEST PEOPLE (made up, never the seed family)
--   Ada Okafor, with her own household made by create_household, and two
--   Add money payments: A paid through Hearth Pay and settled by the
--   webhook, and B still pending with no Hearth Pay payment yet.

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
  select encode(sha256(convert_to('ops-test-' || gen_random_uuid()::text, 'UTF8')), 'hex');
$$;

-- References, checkout tokens and message ids in the right forms, made
-- for this file only.
create function pg_temp.ref(n integer) returns text language sql as $$
  select 'fp_9ZZZ' || lpad(n::text, 22, '0');
$$;
create function pg_temp.ct(n integer) returns text language sql as $$
  select 'ct_9ZZZ' || lpad(n::text, 22, '0');
$$;
create function pg_temp.evt(n integer) returns text language sql as $$
  select 'evt_9ZZZ' || lpad(n::text, 22, '0');
$$;

create temporary table made (customer_id uuid, household_id uuid) on commit drop;

do $$
declare
  v_result jsonb;
begin
  v_result := public.create_household(
    'Ada Okafor', '1990-01-01', 'wife', '00090009013', '00090009023', '', true,
    pg_temp.h(), 'test-encrypted-code', 1, pg_temp.h(), 1000, 100000, 100000,
    pg_temp.h(), 30, 180);
  insert into made values ((v_result ->> 'customer_id')::uuid, (v_result ->> 'household_id')::uuid);
end $$;

create function pg_temp.customer() returns uuid language sql as $$ select m.customer_id from made m; $$;
create function pg_temp.household() returns uuid language sql as $$ select m.household_id from made m; $$;

-- Payment A: started 2 minutes ago, paid at Hearth Pay, its message sent
-- twice (no answer, then delivered), and settled by the webhook.
-- Payment B: started 1 minute ago, still pending.
do $$
begin
  insert into public.payment_intents (reference, household_id, created_by, amount_kobo, created_at)
  values (pg_temp.ref(1), pg_temp.household(), pg_temp.customer(), 250000, now() - interval '2 minutes'),
         (pg_temp.ref(2), pg_temp.household(), pg_temp.customer(), 75000, now() - interval '1 minute');
  perform public.gw_create_payment(pg_temp.ct(1), pg_temp.ref(1), 250000, 'NGN');
  perform public.gw_complete_payment(pg_temp.ct(1), 'succeeded', pg_temp.evt(1));
  insert into public.gw_deliveries (event_id, attempted_at, http_status, result) values
    (pg_temp.evt(1), now(), null, 'no_answer'),
    (pg_temp.evt(1), now() + interval '1 second', 200, 'delivered');
  perform public.settle_payment(pg_temp.evt(1), 'payment.succeeded', pg_temp.ref(1), 250000, 'NGN', true, 100000000000);
end $$;

-- The answer, and each test payment in it.
create temporary table flow (answer jsonb) on commit drop;
insert into flow select public.ops_payment_flow(50);

create function pg_temp.answer() returns jsonb language sql as $$ select f.answer from flow f; $$;
create function pg_temp.payment(p_ref text) returns jsonb language sql as $$
  select x from jsonb_array_elements(pg_temp.answer() -> 'payments') x where x ->> 'reference' = p_ref;
$$;
create function pg_temp.position(p_ref text) returns bigint language sql as $$
  select t.n from jsonb_array_elements(pg_temp.answer() -> 'payments') with ordinality as t (x, n)
  where t.x ->> 'reference' = p_ref;
$$;


-- ---------------------------------------------------------------------
-- THE PAYMENTS
-- ---------------------------------------------------------------------

-- Test 1: the answer has its five parts.
do $$
begin
  perform pg_temp.record('1. the answer has its five parts',
    (select array_agg(k order by k) from jsonb_object_keys(pg_temp.answer()) k)
      = array['exceptions', 'generated_at', 'payments', 'refusals', 'totals'],
    (select string_agg(k, ',') from jsonb_object_keys(pg_temp.answer()) k));
end $$;

-- Test 2: newest first, at most 50.
do $$
begin
  perform pg_temp.record('2. newest first, at most 50',
    pg_temp.position(pg_temp.ref(2)) < pg_temp.position(pg_temp.ref(1))
      and jsonb_array_length(pg_temp.answer() -> 'payments') <= 50,
    pg_temp.position(pg_temp.ref(2))::text || ' ' || pg_temp.position(pg_temp.ref(1))::text);
end $$;

-- Test 3: a settled payment, with its short household id and ledger
-- transaction.
do $$
declare
  v jsonb := pg_temp.payment(pg_temp.ref(1));
begin
  perform pg_temp.record('3. a settled payment shows its status, amount, short household and transaction',
    v ->> 'status' = 'succeeded'
      and (v ->> 'amount_kobo')::bigint = 250000
      and v ->> 'household_short' = left(pg_temp.household()::text, 8)
      and (v ->> 'transaction_id')::uuid = (select p.transaction_id from public.payment_intents p where p.reference = pg_temp.ref(1))
      and (v -> 'webhook_settled')::boolean
      and v ? 'created_at',
    v::text);
end $$;

-- Test 4: under it, the Hearth Pay payment, its message and both
-- deliveries, in order.
do $$
declare
  g jsonb := pg_temp.payment(pg_temp.ref(1)) -> 'gateway';
begin
  perform pg_temp.record('4. the Hearth Pay payment, its message and each delivery',
    g ->> 'status' = 'succeeded'
      and jsonb_array_length(g -> 'events') = 1
      and g -> 'events' -> 0 ->> 'event_id' = pg_temp.evt(1)
      and g -> 'events' -> 0 ->> 'type' = 'payment.succeeded'
      and jsonb_array_length(g -> 'events' -> 0 -> 'deliveries') = 2
      and g -> 'events' -> 0 -> 'deliveries' -> 0 ->> 'result' = 'no_answer'
      and g -> 'events' -> 0 -> 'deliveries' -> 0 -> 'http_status' = 'null'::jsonb
      and g -> 'events' -> 0 -> 'deliveries' -> 1 ->> 'result' = 'delivered'
      and (g -> 'events' -> 0 -> 'deliveries' -> 1 ->> 'http_status')::integer = 200,
    g::text);
end $$;

-- Test 5: FamilyFi's record of the webhook message, settled.
do $$
declare
  w jsonb := pg_temp.payment(pg_temp.ref(1)) -> 'webhooks';
begin
  perform pg_temp.record('5. the webhook message received, and its outcome',
    jsonb_array_length(w) = 1
      and w -> 0 ->> 'event_id' = pg_temp.evt(1)
      and w -> 0 ->> 'outcome' = 'settled',
    w::text);
end $$;

-- Test 6: a pending payment has no Hearth Pay payment, no webhook and no
-- transaction yet.
do $$
declare
  v jsonb := pg_temp.payment(pg_temp.ref(2));
begin
  perform pg_temp.record('6. a pending payment: nothing under it yet',
    v ->> 'status' = 'pending'
      and v -> 'gateway' = 'null'::jsonb
      and v -> 'webhooks' = '[]'::jsonb
      and v -> 'transaction_id' = 'null'::jsonb
      and not (v -> 'webhook_settled')::boolean,
    v::text);
end $$;

-- Test 7: the limit is kept.
do $$
begin
  perform pg_temp.record('7. a limit of 1 gives one payment, the newest',
    jsonb_array_length(public.ops_payment_flow(1) -> 'payments') = 1
      and public.ops_payment_flow(1) -> 'payments' -> 0 ->> 'reference' = pg_temp.ref(2),
    null);
end $$;

-- Test 8: a limit outside 1 to 50 is refused.
select pg_temp.expect_refusal('8a. a limit of 0 is refused', $q$ select public.ops_payment_flow(0) $q$, 'bad_request');
select pg_temp.expect_refusal('8b. a limit of 51 is refused', $q$ select public.ops_payment_flow(51) $q$, 'bad_request');
select pg_temp.expect_refusal('8c. no limit is refused', $q$ select public.ops_payment_flow(null) $q$, 'bad_request');


-- ---------------------------------------------------------------------
-- REFUSALS, TOTALS AND EXCEPTIONS
-- ---------------------------------------------------------------------

-- Test 9: refusals in the last 24 hours, by reason. One from 25 hours ago
-- does not count.
do $$
declare
  v_before jsonb := pg_temp.answer() -> 'refusals';
  v_after jsonb;
begin
  insert into public.payment_webhook_rejections (visitor_hash, reason, created_at) values
    (pg_temp.h(), 'bad_signature', now()),
    (pg_temp.h(), 'bad_signature', now()),
    (pg_temp.h(), 'malformed', now()),
    (pg_temp.h(), 'bad_signature', now() - interval '25 hours');
  v_after := public.ops_payment_flow(1) -> 'refusals';
  perform pg_temp.record('9. refusals in the last 24 hours, by reason',
    (select count(*) from jsonb_object_keys(v_after)) = 4
      and (v_after ->> 'bad_signature')::bigint - (v_before ->> 'bad_signature')::bigint = 2
      and (v_after ->> 'malformed')::bigint - (v_before ->> 'malformed')::bigint = 1
      and (v_after ->> 'outside_window')::bigint = (v_before ->> 'outside_window')::bigint
      and (v_after ->> 'missing_signature')::bigint = (v_before ->> 'missing_signature')::bigint,
    v_before::text || ' ' || v_after::text);
end $$;

-- Test 10: the totals are today's, on a Lagos clock.
do $$
begin
  perform pg_temp.record('10. the totals are today''s reconciliation totals',
    pg_temp.answer() -> 'totals' = public.reconciliation_totals((now() at time zone 'Africa/Lagos')::date),
    pg_temp.answer() -> 'totals' ->> 'day');
end $$;

-- Test 11: a held payment shows as an exception, with only its six parts.
do $$
declare
  v_ex jsonb;
  v_one jsonb;
begin
  insert into public.payment_intents (reference, household_id, created_by, amount_kobo)
  values (pg_temp.ref(3), pg_temp.household(), pg_temp.customer(), 50000);
  -- Settled with money movement off: paid at Hearth Pay, held, not booked.
  perform public.settle_payment(pg_temp.evt(3), 'payment.succeeded', pg_temp.ref(3), 50000, 'NGN', false, 100000000000);
  v_ex := public.ops_payment_flow(1) -> 'exceptions';
  select x into v_one from jsonb_array_elements(v_ex) x where x ->> 'reference' = pg_temp.ref(3);
  perform pg_temp.record('11. an exception shows kind, reference, short household, amount, age and note only',
    v_one ->> 'kind' = 'paid_not_booked'
      and v_one ->> 'household_short' = left(pg_temp.household()::text, 8)
      and (v_one ->> 'amount_kobo')::bigint = 50000
      and (select array_agg(k order by k) from jsonb_object_keys(v_one) k)
            = array['age_seconds', 'amount_kobo', 'household_short', 'kind', 'note', 'reference']
      and not exists (
        select 1 from jsonb_array_elements(v_ex) x
        where (select count(*) from jsonb_object_keys(x)) <> 6
      ),
    coalesce(v_one::text, 'not found'));
end $$;

-- Test 12: no names, phones, emails, NIN, BVN, access codes, checkout
-- tokens, message bodies or whole ids anywhere in the answer.
do $$
declare
  v_text text := public.ops_payment_flow(50)::text;
  v_customer public.customers;
begin
  select * into v_customer from public.customers c where c.id = pg_temp.customer();
  perform pg_temp.record('12. no personal details, tokens, bodies or whole ids',
    position(v_customer.full_name in v_text) = 0
      and position(v_customer.phone in v_text) = 0
      and position(v_customer.nin in v_text) = 0
      and position(v_customer.bvn in v_text) = 0
      and position(v_customer.test_email in v_text) = 0
      and position(pg_temp.customer()::text in v_text) = 0
      and position(pg_temp.household()::text in v_text) = 0
      and position(pg_temp.ct(1) in v_text) = 0
      and position('"data"' in v_text) = 0,
    null);
end $$;

-- Test 13: the page's function only reads.
do $$
begin
  perform pg_temp.record('13. ops_payment_flow is read only (stable)',
    (select p.provolatile from pg_proc p where p.oid = 'public.ops_payment_flow(integer)'::regprocedure) = 's',
    null);
end $$;


-- ---------------------------------------------------------------------
-- WRONG KEYS
-- ---------------------------------------------------------------------

-- Test 14: 5 wrong keys are recorded; then even the right key is refused
-- for that visitor, while another visitor gets in.
do $$
declare
  v_visitor text := pg_temp.h();
  v_other text := pg_temp.h();
  v_ok boolean := true;
  v_i integer;
begin
  for v_i in 1..5 loop
    v_ok := v_ok and public.ops_key_attempt(v_visitor, false, 5, 15) = '{"status": "wrong"}'::jsonb;
  end loop;
  perform pg_temp.record('14a. five wrong keys are each recorded',
    v_ok and (select count(*) from public.auth_attempts a where a.kind = 'ops_key_failed' and a.visitor_hash = v_visitor) = 5,
    null);
  perform pg_temp.record('14b. after five, even the right key is refused and nothing more is recorded',
    public.ops_key_attempt(v_visitor, true, 5, 15) = '{"status": "locked"}'::jsonb
      and public.ops_key_attempt(v_visitor, false, 5, 15) = '{"status": "locked"}'::jsonb
      and (select count(*) from public.auth_attempts a where a.kind = 'ops_key_failed' and a.visitor_hash = v_visitor) = 5,
    null);
  perform pg_temp.record('14c. another visitor with the right key gets in, and nothing is recorded',
    public.ops_key_attempt(v_other, true, 5, 15) = '{"status": "open"}'::jsonb
      and not exists (select 1 from public.auth_attempts a where a.visitor_hash = v_other),
    null);
end $$;

-- Test 15: wrong keys older than 15 minutes do not count.
do $$
declare
  v_visitor text := pg_temp.h();
begin
  insert into public.auth_attempts (kind, visitor_hash, created_at)
  select 'ops_key_failed', v_visitor, now() - interval '16 minutes' from generate_series(1, 5);
  perform pg_temp.record('15. wrong keys older than 15 minutes do not count',
    public.ops_key_attempt(v_visitor, true, 5, 15) = '{"status": "open"}'::jsonb, null);
end $$;

-- Test 16: values out of form are refused.
select pg_temp.expect_refusal('16a. a fingerprint not in form is refused', $q$ select public.ops_key_attempt('abc', true, 5, 15) $q$, 'bad_request');
select pg_temp.expect_refusal('16b. no answer on the key is refused', $q$ select public.ops_key_attempt(pg_temp.h(), null, 5, 15) $q$, 'bad_request');
select pg_temp.expect_refusal('16c. a limit of 0 is refused', $q$ select public.ops_key_attempt(pg_temp.h(), true, 0, 15) $q$, 'bad_request');
select pg_temp.expect_refusal('16d. a window of 0 is refused', $q$ select public.ops_key_attempt(pg_temp.h(), true, 5, 0) $q$, 'bad_request');


-- ---------------------------------------------------------------------
-- RIGHTS
-- ---------------------------------------------------------------------

-- Test 17: only the service role may run either function.
do $$
declare
  v_ok boolean := true;
  v_fn text;
begin
  foreach v_fn in array array['public.ops_key_attempt(text, boolean, integer, integer)', 'public.ops_payment_flow(integer)'] loop
    v_ok := v_ok
      and has_function_privilege('service_role', v_fn, 'execute')
      and not has_function_privilege('anon', v_fn, 'execute')
      and not has_function_privilege('authenticated', v_fn, 'execute');
  end loop;
  perform pg_temp.record('17. only the service role may run them', v_ok, null);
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

  raise exception E'TEST REPORT: % (% passed, % failed, % recorded, 24 expected). Nothing was saved.\n%',
    case when v_failed = 0 and v_total = 24 then 'ALL PASSED' else 'NOT ALL PASSED' end,
    v_passed, v_failed, v_total, v_report;
end $$;
