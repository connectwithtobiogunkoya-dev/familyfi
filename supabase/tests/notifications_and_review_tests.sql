-- FamilyFi: notifications and the monthly review, tests
--
-- A self-checking test file, in the same style as ops_payment_flow_tests.sql.
-- Run it once in the Supabase SQL editor ON A COPY of the database, after
-- every migration up to and including
-- 20261214200100_notifications_and_review_grants.sql.
--
-- IT LEAVES NO TRACE. Everything below happens inside one database
-- transaction, and the file ends with a deliberate error that carries the
-- test report. That error also discards everything the file did.
--
-- WHAT THESE TESTS CANNOT CHECK
--   * Events at different moments: inside one transaction every row gets
--     the same now(), and ledger rows cannot be changed. So "newest first"
--     is checked as the order the answer promises (time, then key), and
--     the month's edges by asking for last month, which must be empty.
--     The test pot's created_at is moved one minute on, so it is later
--     than the wallet, as it always is in real use.
--   * What anon or authenticated may do at run time: this file runs as
--     the admin. Test 20 reads the granted rights instead.
--
-- THE TEST PEOPLE (made up, never the seed family)
--   Ada Okafor, with her own household: money added, a move from the
--   wallet to Rent, two payments sent (Rent and Groceries), a pot added
--   (Holiday), and Tunde Okafor joining as her partner.
--   Bola Okafor, with a household of her own and money added, to show
--   neither household sees the other's.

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
  select encode(sha256(convert_to('notify-test-' || gen_random_uuid()::text, 'UTF8')), 'hex');
$$;

create temporary table made (who text, customer_id uuid, household_id uuid) on commit drop;

do $$
declare
  v_result jsonb;
  v_who text;
begin
  foreach v_who in array array['ada', 'bola'] loop
    v_result := public.create_household(
      initcap(v_who) || ' Okafor', '1990-01-01', 'wife', '00090009013', '00090009023', '', true,
      pg_temp.h(), 'test-encrypted-code', 1, pg_temp.h(), 1000, 100000, 100000,
      pg_temp.h(), 30, 180);
    insert into made values (v_who, (v_result ->> 'customer_id')::uuid, (v_result ->> 'household_id')::uuid);
  end loop;
end $$;

create function pg_temp.customer(p_who text) returns uuid language sql as $$
  select m.customer_id from made m where m.who = p_who;
$$;
create function pg_temp.household(p_who text) returns uuid language sql as $$
  select m.household_id from made m where m.who = p_who;
$$;
create function pg_temp.account(p_who text, p_kind text, p_name text) returns uuid language sql as $$
  select a.id from public.accounts a
  where a.household_id = pg_temp.household(p_who) and a.kind = p_kind and (p_name is null or a.name = p_name);
$$;

do $$
declare
  v_invite text := pg_temp.h();
  v_result jsonb;
  v_holiday jsonb;
begin
  -- Ada: money added (2,500.00), then 1,000.00 moved to Rent.
  perform public.post_transaction_by(
    pg_temp.household('ada'), 'Add money to the wallet', 'notify-test:add:' || gen_random_uuid(),
    jsonb_build_array(
      jsonb_build_object('account_id', pg_temp.account('ada', 'bank_source', null), 'amount_kobo', -250000),
      jsonb_build_object('account_id', pg_temp.account('ada', 'wallet', null), 'amount_kobo', 250000)),
    pg_temp.customer('ada'));
  perform public.post_transaction_by(
    pg_temp.household('ada'), 'Move money from Family Wallet to Rent', 'notify-test:move:' || gen_random_uuid(),
    jsonb_build_array(
      jsonb_build_object('account_id', pg_temp.account('ada', 'wallet', null), 'amount_kobo', -100000),
      jsonb_build_object('account_id', pg_temp.account('ada', 'pot', 'Rent'), 'amount_kobo', 100000)),
    pg_temp.customer('ada'));

  -- Ada: two payments sent from the wallet, Rent 600.00 and Groceries 300.00.
  perform public.send_payment_by(pg_temp.customer('ada'), pg_temp.account('ada', 'wallet', null), 60000,
    'rent', 'kola', '0001112223', 'Ada Bello', '', 'out:' || gen_random_uuid(), true, 100000000, 20, 200000000);
  perform public.send_payment_by(pg_temp.customer('ada'), pg_temp.account('ada', 'wallet', null), 30000,
    'groceries', 'kola', '0001112223', 'Ada Bello', '', 'out:' || gen_random_uuid(), true, 100000000, 20, 200000000);

  -- Ada: a pot added, made a minute after the wallet (see the note above).
  v_holiday := public.create_pot(pg_temp.customer('ada'), 'Holiday', 10);
  update public.accounts set created_at = now() + interval '1 minute'
  where household_id = pg_temp.household('ada') and name = 'Holiday';

  -- Tunde joins Ada's household.
  perform public.create_invite(pg_temp.customer('ada'), v_invite, 'test-encrypted-invite', 1, 10);
  v_result := public.join_household(
    p_full_name => 'Tunde Okafor', p_date_of_birth => '1988-02-02', p_role => 'husband',
    p_nin => '00090009012', p_bvn => '00090009022', p_test_terms_accepted => true,
    p_invite_hash => v_invite, p_code_hash => pg_temp.h(),
    p_code_encrypted => 'test-encrypted-code', p_key_version => 1,
    p_visitor_hash => pg_temp.h(), p_max_signups_per_visitor => 1000,
    p_max_customers_per_day => 100000, p_max_customers_total => 100000,
    p_max_wrong_invites_per_15_minutes => 5, p_max_wrong_invites_per_24_hours => 20,
    p_token_hash => pg_temp.h(), p_idle_days => 30, p_absolute_days => 180);
  if v_result ->> 'status' <> 'joined' then
    raise exception 'the test partner did not join: %', v_result ->> 'status';
  end if;

  -- Bola: money added (7,777.00) in her own household.
  perform public.post_transaction_by(
    pg_temp.household('bola'), 'Add money to the wallet', 'notify-test:add:' || gen_random_uuid(),
    jsonb_build_array(
      jsonb_build_object('account_id', pg_temp.account('bola', 'bank_source', null), 'amount_kobo', -777700),
      jsonb_build_object('account_id', pg_temp.account('bola', 'wallet', null), 'amount_kobo', 777700)),
    pg_temp.customer('bola'));
end $$;

-- The answers, read before anyone opens the list.
create temporary table answers (name text primary key, answer jsonb) on commit drop;
insert into answers values
  ('ada', public.household_notifications(pg_temp.customer('ada'), 20)),
  ('bola', public.household_notifications(pg_temp.customer('bola'), 20)),
  ('ada_two', public.household_notifications(pg_temp.customer('ada'), 2)),
  ('ada_month', public.household_month_review(pg_temp.customer('ada'), (now() at time zone 'Africa/Lagos')::date)),
  ('ada_last_month', public.household_month_review(pg_temp.customer('ada'), ((now() at time zone 'Africa/Lagos') - interval '1 month')::date)),
  ('bola_month', public.household_month_review(pg_temp.customer('bola'), (now() at time zone 'Africa/Lagos')::date));

create function pg_temp.answer(p_name text) returns jsonb language sql as $$
  select a.answer from answers a where a.name = p_name;
$$;
create function pg_temp.events(p_name text, p_kind text) returns jsonb language sql as $$
  select coalesce(jsonb_agg(x), '[]'::jsonb)
  from jsonb_array_elements(pg_temp.answer(p_name) -> 'events') x
  where x ->> 'kind' = p_kind;
$$;


-- ---------------------------------------------------------------------
-- NOTIFICATIONS
-- ---------------------------------------------------------------------

-- Test 1: the answer has its three parts.
do $$
begin
  perform pg_temp.record('1. the notifications answer has its three parts',
    (select array_agg(k order by k) from jsonb_object_keys(pg_temp.answer('ada')) k)
      = array['events', 'has_new', 'last_opened_at'],
    (select string_agg(k, ',') from jsonb_object_keys(pg_temp.answer('ada')) k));
end $$;

-- Test 2: six events of the five kinds, and the starting pots are not "added".
do $$
begin
  perform pg_temp.record('2. six events: added, moved, two sent, partner, one pot (not the starting three)',
    jsonb_array_length(pg_temp.events('ada', 'money_added')) = 1
      and jsonb_array_length(pg_temp.events('ada', 'money_moved')) = 1
      and jsonb_array_length(pg_temp.events('ada', 'payment_sent')) = 2
      and jsonb_array_length(pg_temp.events('ada', 'partner_joined')) = 1
      and pg_temp.events('ada', 'pot_added') @> '[{"name": "Holiday"}]'
      and jsonb_array_length(pg_temp.events('ada', 'pot_added')) = 1
      and jsonb_array_length(pg_temp.answer('ada') -> 'events') = 6,
    (pg_temp.answer('ada') -> 'events')::text);
end $$;

-- Test 3: money added carries its amount and nothing else.
do $$
declare
  v jsonb := pg_temp.events('ada', 'money_added') -> 0;
begin
  perform pg_temp.record('3. money added: 250000 kobo, with a time and a key',
    (v ->> 'amount_kobo')::bigint = 250000
      and (select array_agg(k order by k) from jsonb_object_keys(v) k) = array['amount_kobo', 'at', 'key', 'kind'],
    v::text);
end $$;

-- Test 4: money moved, counted once, from the wallet to Rent.
do $$
declare
  v jsonb := pg_temp.events('ada', 'money_moved') -> 0;
begin
  perform pg_temp.record('4. money moved: 100000 kobo from Family Wallet to Rent',
    (v ->> 'amount_kobo')::bigint = 100000 and v ->> 'from_name' = 'Family Wallet' and v ->> 'to_name' = 'Rent',
    v::text);
end $$;

-- Test 5: payments sent, each with its purpose and amount.
do $$
begin
  perform pg_temp.record('5. payments sent: rent 60000 and groceries 30000',
    pg_temp.events('ada', 'payment_sent') @> '[{"purpose": "rent", "amount_kobo": 60000}, {"purpose": "groceries", "amount_kobo": 30000}]',
    pg_temp.events('ada', 'payment_sent')::text);
end $$;

-- Test 6: the partner, by name.
do $$
begin
  perform pg_temp.record('6. the partner joined: Tunde Okafor',
    pg_temp.events('ada', 'partner_joined') -> 0 ->> 'name' = 'Tunde Okafor',
    pg_temp.events('ada', 'partner_joined')::text);
end $$;

-- Test 7: newest first (time, then key), and the limit is kept.
do $$
begin
  perform pg_temp.record('7. newest first, and a limit of 2 gives the first 2',
    not exists (
      select 1
      from jsonb_array_elements(pg_temp.answer('ada') -> 'events') with ordinality a (x, n)
      join jsonb_array_elements(pg_temp.answer('ada') -> 'events') with ordinality b (y, m) on m = n + 1
      where ((a.x ->> 'at')::timestamptz, a.x ->> 'key') < ((b.y ->> 'at')::timestamptz, b.y ->> 'key'))
      and pg_temp.answer('ada_two') -> 'events'
          = jsonb_build_array(pg_temp.answer('ada') -> 'events' -> 0, pg_temp.answer('ada') -> 'events' -> 1),
    (pg_temp.answer('ada_two') -> 'events')::text);
end $$;

-- Test 8: each household sees only its own.
do $$
begin
  perform pg_temp.record('8. each household sees only its own events',
    pg_temp.answer('bola') -> 'events' @> '[{"kind": "money_added", "amount_kobo": 777700}]'
      and jsonb_array_length(pg_temp.answer('bola') -> 'events') = 1
      and position('777700' in pg_temp.answer('ada')::text) = 0,
    (pg_temp.answer('bola') -> 'events')::text);
end $$;

-- Test 9: never opened, so everything is new.
do $$
begin
  perform pg_temp.record('9. never opened: has_new is true and last_opened_at is null',
    (pg_temp.answer('ada') ->> 'has_new')::boolean
      and pg_temp.answer('ada') -> 'last_opened_at' = 'null'::jsonb,
    pg_temp.answer('ada')::text);
end $$;

-- Test 10: opening the list stores the moment for that person only.
do $$
declare
  v_opened jsonb := public.mark_notifications_opened(pg_temp.customer('ada'));
  v_after jsonb := public.household_notifications(pg_temp.customer('ada'), 20);
  v_bola jsonb := public.household_notifications(pg_temp.customer('bola'), 20);
begin
  perform pg_temp.record('10. after opening: nothing is newer, for Ada only',
    v_opened ? 'opened_at'
      and not (v_after ->> 'has_new')::boolean
      and (v_after ->> 'last_opened_at')::timestamptz = now()
      and (v_bola ->> 'has_new')::boolean
      and (select count(*) from public.notification_reads r where r.customer_id = pg_temp.customer('ada')) = 1,
    v_after::text);
end $$;

-- Test 11: a person in no household gets null from all three.
do $$
declare
  v_nobody uuid := gen_random_uuid();
begin
  perform pg_temp.record('11. a person in no household gets null, and nothing is stored',
    public.household_notifications(v_nobody, 20) is null
      and public.mark_notifications_opened(v_nobody) is null
      and public.household_month_review(v_nobody, current_date) is null
      and not exists (select 1 from public.notification_reads r where r.customer_id = v_nobody),
    null);
end $$;

-- Test 12: the limit must be 1 to 20.
select pg_temp.expect_refusal('12a. a limit of 0 is refused',
  format('select public.household_notifications(%L, 0)', pg_temp.customer('ada')), 'bad_request');
select pg_temp.expect_refusal('12b. a limit of 21 is refused',
  format('select public.household_notifications(%L, 21)', pg_temp.customer('ada')), 'bad_request');
select pg_temp.expect_refusal('12c. no limit is refused',
  format('select public.household_notifications(%L, null)', pg_temp.customer('ada')), 'bad_request');

-- Test 13: no personal details beyond the partner's name.
do $$
declare
  v_text text := pg_temp.answer('ada')::text || pg_temp.answer('ada_month')::text;
begin
  perform pg_temp.record('13. no NIN, BVN, phone, email, account number or customer id',
    position('0009000901' in v_text) = 0
      and position('@familyfi.test' in v_text) = 0
      and v_text !~ '"[0-9]{10}"'
      and position(pg_temp.customer('ada')::text in v_text) = 0
      and position('0001112223' in v_text) = 0
      and position('Ada Bello' in v_text) = 0,
    null);
end $$;


-- ---------------------------------------------------------------------
-- THE MONTHLY REVIEW
-- ---------------------------------------------------------------------

-- Test 14: the review has its five parts.
do $$
begin
  perform pg_temp.record('14. the review has its five parts',
    (select array_agg(k order by k) from jsonb_object_keys(pg_temp.answer('ada_month')) k)
      = array['money_in_kobo', 'money_moved_kobo', 'month', 'spent', 'spent_kobo'],
    pg_temp.answer('ada_month')::text);
end $$;

-- Test 15: this Lagos month, by purpose, largest first.
do $$
declare
  v jsonb := pg_temp.answer('ada_month');
begin
  perform pg_temp.record('15. this month: rent then groceries, 90000 spent, 250000 in, 100000 moved',
    v -> 'spent' = '[{"purpose": "rent", "kobo": 60000}, {"purpose": "groceries", "kobo": 30000}]'::jsonb
      and (v ->> 'spent_kobo')::bigint = 90000
      and (v ->> 'money_in_kobo')::bigint = 250000
      and (v ->> 'money_moved_kobo')::bigint = 100000
      and v ->> 'month' = to_char(date_trunc('month', (now() at time zone 'Africa/Lagos')), 'YYYY-MM-DD'),
    v::text);
end $$;

-- Test 16: last month is empty.
do $$
declare
  v jsonb := pg_temp.answer('ada_last_month');
begin
  perform pg_temp.record('16. last month: nothing spent, added or moved',
    v -> 'spent' = '[]'::jsonb
      and (v ->> 'spent_kobo')::bigint = 0
      and (v ->> 'money_in_kobo')::bigint = 0
      and (v ->> 'money_moved_kobo')::bigint = 0,
    v::text);
end $$;

-- Test 17: the month must be given.
select pg_temp.expect_refusal('17. no month is refused',
  format('select public.household_month_review(%L, null)', pg_temp.customer('ada')), 'bad_request');

-- Test 18: each household's review is its own.
do $$
declare
  v jsonb := pg_temp.answer('bola_month');
begin
  perform pg_temp.record('18. Bola''s month: 777700 in, nothing spent or moved',
    (v ->> 'money_in_kobo')::bigint = 777700 and v -> 'spent' = '[]'::jsonb and (v ->> 'money_moved_kobo')::bigint = 0,
    v::text);
end $$;


-- ---------------------------------------------------------------------
-- THE RULES
-- ---------------------------------------------------------------------

-- Test 19: the two reads only read; opening the list writes.
do $$
begin
  perform pg_temp.record('19. the reads are stable, opening is volatile',
    (select p.provolatile from pg_proc p where p.oid = 'public.household_notifications(uuid, integer)'::regprocedure) = 's'
      and (select p.provolatile from pg_proc p where p.oid = 'public.household_month_review(uuid, date)'::regprocedure) = 's'
      and (select p.provolatile from pg_proc p where p.oid = 'public.household_ledger_events(uuid, timestamptz, timestamptz)'::regprocedure) = 's'
      and (select p.provolatile from pg_proc p where p.oid = 'public.mark_notifications_opened(uuid)'::regprocedure) = 'v',
    null);
end $$;

-- Test 20: the service role only; the helper and the table for no role.
do $$
declare
  v_ok boolean := true;
  v_fn text;
  v_role text;
begin
  foreach v_fn in array array['public.household_notifications(uuid, integer)', 'public.mark_notifications_opened(uuid)', 'public.household_month_review(uuid, date)'] loop
    v_ok := v_ok and has_function_privilege('service_role', v_fn, 'execute');
    foreach v_role in array array['anon', 'authenticated'] loop
      v_ok := v_ok and not has_function_privilege(v_role, v_fn, 'execute');
    end loop;
  end loop;
  foreach v_role in array array['anon', 'authenticated', 'service_role'] loop
    v_ok := v_ok
      and not has_function_privilege(v_role, 'public.household_ledger_events(uuid, timestamptz, timestamptz)', 'execute')
      and not has_table_privilege(v_role, 'public.notification_reads', 'select, insert, update, delete');
  end loop;
  perform pg_temp.record('20. grants: the three functions for the service role only; the helper and the table for no role',
    v_ok, null);
end $$;

-- Test 21: the table has row level security on.
do $$
begin
  perform pg_temp.record('21. notification_reads has row level security on',
    (select c.relrowsecurity from pg_class c where c.oid = 'public.notification_reads'::regclass),
    null);
end $$;


-- ---------------------------------------------------------------------
-- THE REPORT (an error on purpose, so nothing is saved)
-- ---------------------------------------------------------------------

do $$
declare
  v_pass integer;
  v_fail integer;
  v_total integer;
  v_lines text;
begin
  select count(*) filter (where result = 'pass'), count(*) filter (where result <> 'pass'), count(*)
  into v_pass, v_fail, v_total
  from test_results;

  select string_agg(result || '  ' || test_name || coalesce('  (' || left(detail, 300) || ')', ''), E'\n' order by id)
  into v_lines
  from test_results;

  if v_fail = 0 and v_total = 23 then
    raise exception E'TEST REPORT: ALL PASSED (% passed, % failed, % recorded, 23 expected). Nothing was saved.\n%',
      v_pass, v_fail, v_total, v_lines;
  end if;
  raise exception E'TEST REPORT: SOMETHING FAILED (% passed, % failed, % recorded, 23 expected). Nothing was saved.\n%',
    v_pass, v_fail, v_total, v_lines;
end $$;
