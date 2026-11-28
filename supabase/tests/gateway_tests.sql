-- FamilyFi: the payment company's function tests (Slice 7, step 7a)
--
-- A self-checking test file, in the same style as payment_tests.sql. Run it
-- once in the Supabase SQL editor, after every migration up to and
-- including 20261128150100_gateway_functions_grants.sql.
--
-- IT LEAVES NO TRACE. Everything below happens inside one database
-- transaction, and the file ends with a deliberate error that carries the
-- test report. That error also discards everything the file did: no test
-- payment, no test message and no test delivery stays behind.
--
-- WHAT THESE TESTS CANNOT CHECK
--   * Two presses on the same checkout at the same instant. That needs two
--     separate database connections working at once. The row lock (for
--     update) in gw_complete_payment is NOT proven by this file.
--   * What anon or authenticated may actually do. This file runs as the
--     admin; test 42 reads the grants instead.
--   * The pages, the signing and the sending. They come in step 7b.
--
-- HOW EACH TEST WORKS
--   * A test that must be REFUSED tries it. If the database refuses it with
--     the code we expect, the test records "pass"; otherwise "FAIL".
--   * A test that must WORK does it and checks the outcome.
--   * Times: everything here happens inside one save, so now() never moves.
--     The tests about an expired checkout add payments whose creation time
--     is set 40 minutes back, so their 30 minutes have run out.
--
-- THE TEST VALUES (made up)
--   Checkout tokens  "ct_" and the test number padded with zeros
--   Message ids      "evt_" and the test number padded with zeros
--   References       "gwtest-" and the test number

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

-- A checkout token, message id or reference for test value n. Zeros and
-- digits are in the Crockford alphabet.
create function pg_temp.ct(n integer) returns text language sql as $$
  select 'ct_' || lpad(n::text, 26, '0');
$$;
create function pg_temp.evt(n integer) returns text language sql as $$
  select 'evt_' || lpad(n::text, 26, '0');
$$;
create function pg_temp.mref(n integer) returns text language sql as $$
  select 'gwtest-' || n::text;
$$;

-- The time a message made now carries, in whole Unix seconds.
create function pg_temp.now_seconds() returns bigint language sql as $$
  select floor(extract(epoch from now()))::bigint;
$$;

-- The exact message text the payment company must store.
create function pg_temp.expected_body(p_event text, p_type text, p_reference text, p_amount bigint)
returns text language sql as $$
  select '{"id":"' || p_event
      || '","type":"' || p_type
      || '","created":' || pg_temp.now_seconds()::text
      || ',"data":{"reference":"' || p_reference
      || '","amount_kobo":' || p_amount::text
      || ',"currency":"NGN"}}';
$$;

-- How many rows every FamilyFi table holds, to show at the end that none
-- of the six functions touched one.
create function pg_temp.familyfi_counts() returns jsonb language sql as $$
  select jsonb_build_object(
    'households',                 (select count(*) from public.households),
    'customers',                  (select count(*) from public.customers),
    'household_members',          (select count(*) from public.household_members),
    'household_invites',          (select count(*) from public.household_invites),
    'accounts',                   (select count(*) from public.accounts),
    'account_numbers',            (select count(*) from public.account_numbers),
    'transactions',               (select count(*) from public.transactions),
    'entries',                    (select count(*) from public.entries),
    'sessions',                   (select count(*) from public.sessions),
    'access_codes',               (select count(*) from public.access_codes),
    'auth_attempts',              (select count(*) from public.auth_attempts),
    'payment_intents',            (select count(*) from public.payment_intents),
    'payment_webhook_events',     (select count(*) from public.payment_webhook_events),
    'payment_webhook_rejections', (select count(*) from public.payment_webhook_rejections)
  );
$$;

create temporary table familyfi_before on commit drop as
  select pg_temp.familyfi_counts() as counts;

-- The six functions, by name.
create function pg_temp.six() returns text[] language sql as $$
  select array['gw_create_payment', 'gw_get_checkout', 'gw_get_payment',
               'gw_complete_payment', 'gw_get_event', 'gw_record_delivery'];
$$;

-- Records one result.
create function pg_temp.record(p_name text, p_ok boolean, p_detail text) returns void language sql as $$
  insert into test_results (test_name, result, detail)
  values (p_name, case when coalesce(p_ok, false) then 'pass' else 'FAIL' end, p_detail);
$$;

-- Runs a statement that must be refused with the given code.
create function pg_temp.expect_refusal(p_name text, p_sql text, p_code text) returns void language plpgsql as $$
begin
  execute p_sql;
  perform pg_temp.record(p_name, false, 'it was allowed');
exception
  when others then
    perform pg_temp.record(p_name, sqlerrm like p_code || ':%', sqlerrm);
end;
$$;

-- An expired checkout: made 40 minutes ago, so it ran out 10 minutes ago.
create function pg_temp.add_expired(n integer, p_amount bigint) returns void language sql as $$
  insert into public.gw_payments (checkout_token, merchant_reference, amount_kobo, currency, created_at, expires_at)
  values (pg_temp.ct(n), pg_temp.mref(n), p_amount, 'NGN',
          now() - interval '40 minutes', now() - interval '10 minutes');
$$;


-- ---------------------------------------------------------------------
-- CREATING A PAYMENT
-- ---------------------------------------------------------------------

do $$
declare
  v_result jsonb;
  v_row public.gw_payments;
begin
  v_result := public.gw_create_payment(pg_temp.ct(1), pg_temp.mref(1), 250000, 'NGN');
  select * into v_row from public.gw_payments where checkout_token = pg_temp.ct(1);
  perform pg_temp.record('1. create: a payment starts pending, for 30 minutes, with the id given back',
    v_result ->> 'status' = 'created'
      and (v_result ->> 'id')::uuid = v_row.id
      and v_row.merchant_reference = pg_temp.mref(1)
      and v_row.amount_kobo = 250000
      and v_row.currency = 'NGN'
      and v_row.status = 'pending'
      and v_row.completed_at is null
      and v_row.expires_at = v_row.created_at + interval '30 minutes',
    v_result::text);
exception when others then
  perform pg_temp.record('1. create: a payment starts pending, for 30 minutes, with the id given back', false, sqlerrm);
end $$;

do $$
declare
  v_result jsonb;
begin
  v_result := public.gw_create_payment(pg_temp.ct(2), pg_temp.mref(1), 250000, 'NGN');
  perform pg_temp.record('2. create: a reference already used gives duplicate_reference, and nothing new',
    v_result = jsonb_build_object('status', 'duplicate_reference')
      and (select count(*) from public.gw_payments where merchant_reference = pg_temp.mref(1)) = 1
      and not exists (select 1 from public.gw_payments where checkout_token = pg_temp.ct(2)),
    v_result::text);
exception when others then
  perform pg_temp.record('2. create: a reference already used gives duplicate_reference, and nothing new', false, sqlerrm);
end $$;

select pg_temp.expect_refusal('3. create: a token not in the expected form is refused (bad_request)',
  $q$select public.gw_create_payment('ct_short', pg_temp.mref(90), 250000, 'NGN')$q$,
  'bad_request');
select pg_temp.expect_refusal('4. create: an amount of 0 is refused (bad_request)',
  $q$select public.gw_create_payment(pg_temp.ct(91), pg_temp.mref(91), 0, 'NGN')$q$,
  'bad_request');
select pg_temp.expect_refusal('5. create: an amount over 100,000,000 kobo is refused (bad_request)',
  $q$select public.gw_create_payment(pg_temp.ct(92), pg_temp.mref(92), 100000001, 'NGN')$q$,
  'bad_request');
select pg_temp.expect_refusal('6. create: a currency other than NGN is refused (bad_request)',
  $q$select public.gw_create_payment(pg_temp.ct(93), pg_temp.mref(93), 250000, 'USD')$q$,
  'bad_request');
select pg_temp.expect_refusal('7. create: a reference with a space in it is refused (bad_request)',
  $q$select public.gw_create_payment(pg_temp.ct(94), 'gw test', 250000, 'NGN')$q$,
  'bad_request');


-- ---------------------------------------------------------------------
-- THE CHECKOUT WHILE IT WAITS
-- ---------------------------------------------------------------------

do $$
declare
  v_result jsonb;
begin
  v_result := public.gw_get_checkout(pg_temp.ct(1));
  perform pg_temp.record('8. checkout: a waiting payment shows its amount, not expired, and never its reference',
    v_result = jsonb_build_object('status', 'found', 'payment_status', 'pending',
                                  'amount_kobo', 250000, 'expired', false)
      and not (v_result ? 'merchant_reference'),
    v_result::text);
exception when others then
  perform pg_temp.record('8. checkout: a waiting payment shows its amount, not expired, and never its reference', false, sqlerrm);
end $$;

do $$
declare
  v_result jsonb;
begin
  v_result := public.gw_get_checkout(pg_temp.ct(99));
  perform pg_temp.record('9. checkout: an unknown token gives not_found',
    v_result = jsonb_build_object('status', 'not_found'), v_result::text);
exception when others then
  perform pg_temp.record('9. checkout: an unknown token gives not_found', false, sqlerrm);
end $$;

select pg_temp.expect_refusal('10. checkout: a token not in the expected form is refused (bad_request)',
  $q$select public.gw_get_checkout('ct_' || repeat('I', 26))$q$,
  'bad_request');

do $$
declare
  v_result jsonb;
begin
  v_result := public.gw_get_event(pg_temp.ct(1));
  perform pg_temp.record('11. message: a waiting payment has no message (no_event)',
    v_result = jsonb_build_object('status', 'no_event'), v_result::text);
exception when others then
  perform pg_temp.record('11. message: a waiting payment has no message (no_event)', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- A SUCCESS
-- ---------------------------------------------------------------------

do $$
declare
  v_result jsonb;
  v_row public.gw_payments;
begin
  v_result := public.gw_complete_payment(pg_temp.ct(1), 'succeeded', pg_temp.evt(1));
  select * into v_row from public.gw_payments where checkout_token = pg_temp.ct(1);
  perform pg_temp.record('12. complete: a success completes the payment and stores one payment.succeeded message',
    v_result = jsonb_build_object('status', 'completed', 'outcome', 'succeeded',
                                  'merchant_reference', pg_temp.mref(1), 'event_id', pg_temp.evt(1))
      and v_row.status = 'succeeded'
      and v_row.completed_at = now()
      and (select count(*) from public.gw_events where payment_id = v_row.id) = 1
      and (select type from public.gw_events where id = pg_temp.evt(1)) = 'payment.succeeded',
    v_result::text);
exception when others then
  perform pg_temp.record('12. complete: a success completes the payment and stores one payment.succeeded message', false, sqlerrm);
end $$;

do $$
declare
  v_body text;
begin
  select body into v_body from public.gw_events where id = pg_temp.evt(1);
  perform pg_temp.record('13. message: the stored text is exactly the compact message, in the plan''s key order',
    v_body = pg_temp.expected_body(pg_temp.evt(1), 'payment.succeeded', pg_temp.mref(1), 250000),
    v_body);
exception when others then
  perform pg_temp.record('13. message: the stored text is exactly the compact message, in the plan''s key order', false, sqlerrm);
end $$;

do $$
declare
  v_message jsonb;
  v_keys text[];
  v_data_keys text[];
begin
  select body::jsonb into v_message from public.gw_events where id = pg_temp.evt(1);
  select array_agg(k order by k) into v_keys from jsonb_object_keys(v_message) k;
  select array_agg(k order by k) into v_data_keys from jsonb_object_keys(v_message -> 'data') k;
  perform pg_temp.record('14. message: it reads back as the stored payment''s values, with exactly the expected keys',
    v_message = jsonb_build_object(
        'id', pg_temp.evt(1),
        'type', 'payment.succeeded',
        'created', pg_temp.now_seconds(),
        'data', jsonb_build_object('reference', pg_temp.mref(1), 'amount_kobo', 250000, 'currency', 'NGN'))
      and v_keys = array['created', 'data', 'id', 'type']
      and v_data_keys = array['amount_kobo', 'currency', 'reference']
      and jsonb_typeof(v_message -> 'created') = 'number'
      and jsonb_typeof(v_message -> 'data' -> 'amount_kobo') = 'number',
    v_message::text);
exception when others then
  perform pg_temp.record('14. message: it reads back as the stored payment''s values, with exactly the expected keys', false, sqlerrm);
end $$;

do $$
declare
  v_body text;
begin
  select body into v_body from public.gw_events where id = pg_temp.evt(1);
  perform pg_temp.record('15. message: no spaces or line breaks, and within 10 KB',
    v_body !~ '\s' and octet_length(v_body) <= 10240,
    octet_length(v_body)::text || ' bytes');
exception when others then
  perform pg_temp.record('15. message: no spaces or line breaks, and within 10 KB', false, sqlerrm);
end $$;

do $$
declare
  v_result jsonb;
begin
  v_result := public.gw_complete_payment(pg_temp.ct(1), 'failed', pg_temp.evt(2));
  perform pg_temp.record('16. complete: a second choice gives already_completed with the first outcome, and no second message',
    v_result = jsonb_build_object('status', 'already_completed', 'outcome', 'succeeded',
                                  'merchant_reference', pg_temp.mref(1))
      and (select status from public.gw_payments where checkout_token = pg_temp.ct(1)) = 'succeeded'
      and (select count(*) from public.gw_events e
           join public.gw_payments g on g.id = e.payment_id
           where g.checkout_token = pg_temp.ct(1)) = 1
      and not exists (select 1 from public.gw_events where id = pg_temp.evt(2)),
    v_result::text);
exception when others then
  perform pg_temp.record('16. complete: a second choice gives already_completed with the first outcome, and no second message', false, sqlerrm);
end $$;

do $$
declare
  v_result jsonb;
begin
  v_result := public.gw_get_checkout(pg_temp.ct(1));
  perform pg_temp.record('17. checkout: a finished payment gives its reference, for the Return link',
    v_result = jsonb_build_object('status', 'found', 'payment_status', 'succeeded',
                                  'amount_kobo', 250000, 'expired', false,
                                  'merchant_reference', pg_temp.mref(1)),
    v_result::text);
exception when others then
  perform pg_temp.record('17. checkout: a finished payment gives its reference, for the Return link', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- A DECLINE AND A CLOSE
-- ---------------------------------------------------------------------

do $$
declare
  v_result jsonb;
  v_body text;
begin
  perform public.gw_create_payment(pg_temp.ct(3), pg_temp.mref(3), 75000, 'NGN');
  v_result := public.gw_complete_payment(pg_temp.ct(3), 'failed', pg_temp.evt(3));
  select body into v_body from public.gw_events where id = pg_temp.evt(3);
  perform pg_temp.record('18. complete: a decline stores one payment.failed message with the same exact text form',
    v_result = jsonb_build_object('status', 'completed', 'outcome', 'failed',
                                  'merchant_reference', pg_temp.mref(3), 'event_id', pg_temp.evt(3))
      and (select status from public.gw_payments where checkout_token = pg_temp.ct(3)) = 'failed'
      and (select type from public.gw_events where id = pg_temp.evt(3)) = 'payment.failed'
      and v_body = pg_temp.expected_body(pg_temp.evt(3), 'payment.failed', pg_temp.mref(3), 75000),
    v_result::text);
exception when others then
  perform pg_temp.record('18. complete: a decline stores one payment.failed message with the same exact text form', false, sqlerrm);
end $$;

do $$
declare
  v_result jsonb;
  v_event jsonb;
  v_checkout jsonb;
begin
  perform public.gw_create_payment(pg_temp.ct(4), pg_temp.mref(4), 60000, 'NGN');
  v_result := public.gw_complete_payment(pg_temp.ct(4), 'abandoned', null);
  v_event := public.gw_get_event(pg_temp.ct(4));
  v_checkout := public.gw_get_checkout(pg_temp.ct(4));
  perform pg_temp.record('19. complete: closing without paying makes no message, and the checkout then gives its reference',
    v_result = jsonb_build_object('status', 'completed', 'outcome', 'abandoned',
                                  'merchant_reference', pg_temp.mref(4), 'event_id', null)
      and (select status from public.gw_payments where checkout_token = pg_temp.ct(4)) = 'abandoned'
      and not exists (select 1 from public.gw_events e
                      join public.gw_payments g on g.id = e.payment_id
                      where g.checkout_token = pg_temp.ct(4))
      and v_event = jsonb_build_object('status', 'no_event')
      and v_checkout ->> 'payment_status' = 'abandoned'
      and v_checkout ->> 'merchant_reference' = pg_temp.mref(4),
    v_result::text || ' ' || v_event::text || ' ' || v_checkout::text);
exception when others then
  perform pg_temp.record('19. complete: closing without paying makes no message, and the checkout then gives its reference', false, sqlerrm);
end $$;

do $$
begin
  perform public.gw_create_payment(pg_temp.ct(5), pg_temp.mref(5), 50000, 'NGN');
end $$;

select pg_temp.expect_refusal('20. complete: closing with a message id is refused (bad_request)',
  $q$select public.gw_complete_payment(pg_temp.ct(5), 'abandoned', pg_temp.evt(5))$q$,
  'bad_request');
select pg_temp.expect_refusal('21. complete: a success with no message id is refused (bad_request)',
  $q$select public.gw_complete_payment(pg_temp.ct(5), 'succeeded', null)$q$,
  'bad_request');
select pg_temp.expect_refusal('22. complete: a message id not in the expected form is refused (bad_request)',
  $q$select public.gw_complete_payment(pg_temp.ct(5), 'succeeded', 'evt_short')$q$,
  'bad_request');
select pg_temp.expect_refusal('23. complete: an outcome other than succeeded, failed or abandoned is refused (bad_request)',
  $q$select public.gw_complete_payment(pg_temp.ct(5), 'refunded', pg_temp.evt(5))$q$,
  'bad_request');

do $$
declare
  v_result jsonb;
begin
  v_result := public.gw_complete_payment(pg_temp.ct(98), 'succeeded', pg_temp.evt(98));
  perform pg_temp.record('24. complete: an unknown token gives not_found, and the refused tries above changed nothing',
    v_result = jsonb_build_object('status', 'not_found')
      and not exists (select 1 from public.gw_events where id in (pg_temp.evt(5), pg_temp.evt(98)))
      and (select status from public.gw_payments where checkout_token = pg_temp.ct(5)) = 'pending',
    v_result::text);
exception when others then
  perform pg_temp.record('24. complete: an unknown token gives not_found, and the refused tries above changed nothing', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- AN EXPIRED CHECKOUT
-- ---------------------------------------------------------------------

do $$
declare
  v_result jsonb;
  v_row public.gw_payments;
begin
  perform pg_temp.add_expired(6, 40000);
  v_result := public.gw_complete_payment(pg_temp.ct(6), 'succeeded', pg_temp.evt(6));
  select * into v_row from public.gw_payments where checkout_token = pg_temp.ct(6);
  perform pg_temp.record('25. expired: a success after 30 minutes gives expired, stays pending, and makes no message',
    v_result = jsonb_build_object('status', 'expired')
      and v_row.status = 'pending'
      and v_row.completed_at is null
      and not exists (select 1 from public.gw_events where payment_id = v_row.id),
    v_result::text);
exception when others then
  perform pg_temp.record('25. expired: a success after 30 minutes gives expired, stays pending, and makes no message', false, sqlerrm);
end $$;

do $$
declare
  v_result jsonb;
begin
  v_result := public.gw_complete_payment(pg_temp.ct(6), 'failed', pg_temp.evt(7));
  perform pg_temp.record('26. expired: a decline after 30 minutes gives expired too',
    v_result = jsonb_build_object('status', 'expired')
      and (select status from public.gw_payments where checkout_token = pg_temp.ct(6)) = 'pending'
      and not exists (select 1 from public.gw_events where id = pg_temp.evt(7)),
    v_result::text);
exception when others then
  perform pg_temp.record('26. expired: a decline after 30 minutes gives expired too', false, sqlerrm);
end $$;

do $$
declare
  v_result jsonb;
begin
  v_result := public.gw_get_checkout(pg_temp.ct(6));
  perform pg_temp.record('27. expired: the checkout shows expired, still pending, and never its reference',
    v_result = jsonb_build_object('status', 'found', 'payment_status', 'pending',
                                  'amount_kobo', 40000, 'expired', true)
      and not (v_result ? 'merchant_reference'),
    v_result::text);
exception when others then
  perform pg_temp.record('27. expired: the checkout shows expired, still pending, and never its reference', false, sqlerrm);
end $$;

do $$
declare
  v_result jsonb;
begin
  v_result := public.gw_complete_payment(pg_temp.ct(6), 'abandoned', null);
  perform pg_temp.record('28. expired: closing an expired checkout is still allowed, with no message',
    v_result = jsonb_build_object('status', 'completed', 'outcome', 'abandoned',
                                  'merchant_reference', pg_temp.mref(6), 'event_id', null)
      and (select status from public.gw_payments where checkout_token = pg_temp.ct(6)) = 'abandoned'
      and public.gw_get_event(pg_temp.ct(6)) = jsonb_build_object('status', 'no_event'),
    v_result::text);
exception when others then
  perform pg_temp.record('28. expired: closing an expired checkout is still allowed, with no message', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- THE STORED MESSAGE AND ITS DELIVERIES
-- ---------------------------------------------------------------------

do $$
declare
  v_result jsonb;
begin
  v_result := public.gw_get_event(pg_temp.ct(1));
  perform pg_temp.record('29. message: the stored message comes back with its id, the same text, and 0 sends',
    v_result = jsonb_build_object('status', 'found', 'event_id', pg_temp.evt(1),
                                  'body', (select body from public.gw_events where id = pg_temp.evt(1)),
                                  'sends', 0),
    v_result::text);
exception when others then
  perform pg_temp.record('29. message: the stored message comes back with its id, the same text, and 0 sends', false, sqlerrm);
end $$;

do $$
declare
  v_result jsonb;
begin
  v_result := public.gw_record_delivery(pg_temp.evt(1), 200);
  perform pg_temp.record('30. delivery: a 200 answer is delivered, 1 send',
    v_result = jsonb_build_object('status', 'recorded', 'result', 'delivered', 'sends', 1),
    v_result::text);
exception when others then
  perform pg_temp.record('30. delivery: a 200 answer is delivered, 1 send', false, sqlerrm);
end $$;

do $$
declare
  v_result jsonb;
begin
  v_result := public.gw_record_delivery(pg_temp.evt(1), 401);
  perform pg_temp.record('31. delivery: a 401 answer is http_error, 2 sends',
    v_result = jsonb_build_object('status', 'recorded', 'result', 'http_error', 'sends', 2),
    v_result::text);
exception when others then
  perform pg_temp.record('31. delivery: a 401 answer is http_error, 2 sends', false, sqlerrm);
end $$;

do $$
declare
  v_result jsonb;
begin
  v_result := public.gw_record_delivery(pg_temp.evt(1), 503);
  perform pg_temp.record('32. delivery: a 503 answer is http_error, 3 sends',
    v_result = jsonb_build_object('status', 'recorded', 'result', 'http_error', 'sends', 3),
    v_result::text);
exception when others then
  perform pg_temp.record('32. delivery: a 503 answer is http_error, 3 sends', false, sqlerrm);
end $$;

do $$
declare
  v_result jsonb;
  v_event jsonb;
begin
  v_result := public.gw_record_delivery(pg_temp.evt(1), null);
  v_event := public.gw_get_event(pg_temp.ct(1));
  perform pg_temp.record('33. delivery: no answer (null) is no_answer, 4 sends, and the message counts 4 sends',
    v_result = jsonb_build_object('status', 'recorded', 'result', 'no_answer', 'sends', 4)
      and (v_event ->> 'sends')::integer = 4
      and (select http_status from public.gw_deliveries
           where event_id = pg_temp.evt(1) order by id desc limit 1) is null,
    v_result::text || ' ' || v_event::text);
exception when others then
  perform pg_temp.record('33. delivery: no answer (null) is no_answer, 4 sends, and the message counts 4 sends', false, sqlerrm);
end $$;

select pg_temp.expect_refusal('34. delivery: a status code of 99 is refused (bad_request)',
  $q$select public.gw_record_delivery(pg_temp.evt(1), 99)$q$,
  'bad_request');
select pg_temp.expect_refusal('35. delivery: a status code of 600 is refused (bad_request)',
  $q$select public.gw_record_delivery(pg_temp.evt(1), 600)$q$,
  'bad_request');
select pg_temp.expect_refusal('36. delivery: a message id not in the expected form is refused (bad_request)',
  $q$select public.gw_record_delivery('evt_short', 200)$q$,
  'bad_request');

do $$
declare
  v_result jsonb;
begin
  v_result := public.gw_record_delivery(pg_temp.evt(97), 200);
  perform pg_temp.record('37. delivery: an unknown message gives not_found, and nothing is recorded',
    v_result = jsonb_build_object('status', 'not_found')
      and not exists (select 1 from public.gw_deliveries where event_id = pg_temp.evt(97))
      and (select count(*) from public.gw_deliveries where event_id = pg_temp.evt(1)) = 4,
    v_result::text);
exception when others then
  perform pg_temp.record('37. delivery: an unknown message gives not_found, and nothing is recorded', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- THE MERCHANT'S LOOKUP
-- ---------------------------------------------------------------------

do $$
declare
  v_id uuid;
  v_result jsonb;
begin
  select id into v_id from public.gw_payments where checkout_token = pg_temp.ct(3);
  v_result := public.gw_get_payment(v_id);
  perform pg_temp.record('38. lookup: the merchant gets its payment by the payment company''s id',
    v_result = jsonb_build_object('status', 'found', 'id', v_id,
                                  'merchant_reference', pg_temp.mref(3), 'amount_kobo', 75000,
                                  'currency', 'NGN', 'payment_status', 'failed'),
    v_result::text);
exception when others then
  perform pg_temp.record('38. lookup: the merchant gets its payment by the payment company''s id', false, sqlerrm);
end $$;

do $$
declare
  v_result jsonb;
begin
  v_result := public.gw_get_payment('f9000000-0000-4000-8000-000000000099');
  perform pg_temp.record('39. lookup: an unknown id gives not_found',
    v_result = jsonb_build_object('status', 'not_found'), v_result::text);
exception when others then
  perform pg_temp.record('39. lookup: an unknown id gives not_found', false, sqlerrm);
end $$;


-- ---------------------------------------------------------------------
-- THE RULES ACROSS ALL SIX
-- ---------------------------------------------------------------------

do $$
declare
  v_waiting_hidden boolean;
  v_finished_shown boolean;
begin
  -- Every waiting test payment, expired or not, hides its reference.
  select bool_and(not (public.gw_get_checkout(g.checkout_token) ? 'merchant_reference'))
    into v_waiting_hidden
  from public.gw_payments g
  where g.merchant_reference like 'gwtest-%' and g.status = 'pending';

  -- Every finished test payment gives it.
  select bool_and(public.gw_get_checkout(g.checkout_token) ->> 'merchant_reference' = g.merchant_reference)
    into v_finished_shown
  from public.gw_payments g
  where g.merchant_reference like 'gwtest-%' and g.status <> 'pending';

  perform pg_temp.record('40. reference: no waiting payment ever gives its reference, and every finished one does',
    v_waiting_hidden and v_finished_shown,
    'waiting hidden ' || coalesce(v_waiting_hidden::text, 'none') || ', finished shown ' || coalesce(v_finished_shown::text, 'none'));
exception when others then
  perform pg_temp.record('40. reference: no waiting payment ever gives its reference, and every finished one does', false, sqlerrm);
end $$;

do $$
declare
  v_found bigint;
  v_shaped bigint;
  v_other_tables text;
  v_locks bigint;
begin
  select count(*) into v_found
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = any (pg_temp.six());

  select count(*) into v_shaped
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = any (pg_temp.six())
    and p.prosecdef
    and exists (select 1 from unnest(p.proconfig) c
                where c in ('search_path=""', 'search_path='''''));

  select string_agg(distinct m[1], ', ') into v_other_tables
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  cross join lateral regexp_matches(p.prosrc, 'public\.([a-z_]+)', 'g') m
  where n.nspname = 'public' and p.proname = any (pg_temp.six())
    and m[1] not like 'gw\_%';

  select count(*) into v_locks
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = any (pg_temp.six())
    and p.prosrc ~* 'advisory';

  perform pg_temp.record('41. the six: one of each, all security definer with an empty search_path, only gw_ tables, no advisory lock',
    v_found = 6 and v_shaped = 6 and v_other_tables is null and v_locks = 0,
    format('found %s, shaped %s, other names %s, advisory %s', v_found, v_shaped, coalesce(v_other_tables, 'none'), v_locks));
exception when others then
  perform pg_temp.record('41. the six: one of each, all security definer with an empty search_path, only gw_ tables, no advisory lock', false, sqlerrm);
end $$;

do $$
declare
  v_signatures text[] := array[
    'public.gw_create_payment(text, text, bigint, text)',
    'public.gw_get_checkout(text)',
    'public.gw_get_payment(uuid)',
    'public.gw_complete_payment(text, text, text)',
    'public.gw_get_event(text)',
    'public.gw_record_delivery(text, integer)'
  ];
  v_wrong text;
begin
  select string_agg(s, ', ') into v_wrong
  from unnest(v_signatures) s
  where has_function_privilege('anon', s, 'execute')
     or has_function_privilege('authenticated', s, 'execute')
     or not has_function_privilege('service_role', s, 'execute');

  perform pg_temp.record('42. grants: only service_role may run the six; anon and authenticated may not',
    v_wrong is null, coalesce(v_wrong, 'all six as expected'));
exception when others then
  perform pg_temp.record('42. grants: only service_role may run the six; anon and authenticated may not', false, sqlerrm);
end $$;

do $$
declare
  v_after jsonb;
  v_before jsonb;
begin
  select counts into v_before from familyfi_before;
  v_after := pg_temp.familyfi_counts();
  perform pg_temp.record('43. FamilyFi: every FamilyFi table holds the same rows as at the start',
    v_after = v_before, v_after::text);
exception when others then
  perform pg_temp.record('43. FamilyFi: every FamilyFi table holds the same rows as at the start', false, sqlerrm);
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

  raise exception E'TEST REPORT: % (% passed, % failed, % recorded, 43 expected). Nothing was saved.\n%',
    case when v_failed = 0 and v_total = 43 then 'ALL PASSED' else 'NOT ALL PASSED' end,
    v_passed, v_failed, v_total, v_report;
end $$;
