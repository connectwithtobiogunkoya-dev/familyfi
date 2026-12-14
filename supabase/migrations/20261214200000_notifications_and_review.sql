-- FamilyFi: notifications and the monthly review
--
-- WHAT THIS FILE DOES
--   1. Adds notification_reads: one row per person, the moment they last
--      opened the notifications list. Nothing else is stored: every
--      notification is read from the ledger and the existing tables.
--   2. Adds household_ledger_events, a private helper that sorts the
--      household's transactions into "money added" and "money moved",
--      by the kinds of the accounts each touches (never by description):
--        * money added: an entry on the household's bank account and a
--          positive entry on its wallet; the amount is the wallet entry;
--        * money moved: every entry on the household's wallet or pots;
--          the amount is the money that arrived, counted once.
--      Payments sent are read from outgoing_payments, which keeps the
--      purpose. No role may run the helper; the functions below can.
--   3. Adds household_notifications(p_customer_id, p_limit): the person's
--      household's last p_limit (1 to 20) events, newest first: money
--      added, payment sent (with purpose and amount), money moved, a
--      partner joined, a pot added. The three starting pots are not
--      events: they are made with the wallet, at the same moment, so only
--      pots made later count. It also says whether anything is newer than
--      the person's last open of the list.
--   4. Adds mark_notifications_opened(p_customer_id): records that the
--      person opened the list now.
--   5. Adds household_month_review(p_customer_id, p_month): for the Lagos
--      calendar month holding p_month, the money sent out by purpose
--      (largest first), the money added and the money moved.
--
-- The household is always the person's own, found from the person; the
-- app passes the person from the session. A person in no household gets
-- null. Each answer holds no NIN, BVN, phone, email, access code or
-- account number; the only name is a partner's, which the household
-- already sees on Home.
--
-- Grants are in 20261214200100_notifications_and_review_grants.sql: the
-- three functions are for the service role only.


-- ---------------------------------------------------------------------
-- 1. The per-person "last opened" store
-- ---------------------------------------------------------------------

create table public.notification_reads (
  customer_id uuid primary key references public.customers (id),
  last_opened_at timestamptz not null
);

alter table public.notification_reads enable row level security;


-- ---------------------------------------------------------------------
-- 2. The private helper: money added and money moved
-- ---------------------------------------------------------------------

create function public.household_ledger_events(
  p_household_id uuid,
  p_from timestamptz,
  p_to timestamptz
)
returns table (
  kind text,
  event_key text,
  happened_at timestamptz,
  amount_kobo bigint,
  from_name text,
  to_name text
)
language sql
stable
security definer
set search_path = ''
as $$
  with tx as (
    select
      t.id,
      t.created_at,
      bool_or(a.kind = 'bank_source') as has_bank,
      bool_and(a.kind in ('wallet', 'pot')) as only_own,
      count(*) as entry_count,
      sum(e.amount_kobo) filter (where a.kind = 'wallet' and e.amount_kobo > 0) as into_wallet,
      sum(e.amount_kobo) filter (where e.amount_kobo > 0) as arrived,
      (array_agg(a.name order by e.amount_kobo asc, a.name))[1] as out_name,
      (array_agg(a.name order by e.amount_kobo desc, a.name))[1] as in_name
    from public.transactions t
    join public.entries e on e.transaction_id = t.id
    join public.accounts a on a.id = e.account_id
    where a.household_id = p_household_id
      and t.created_at >= p_from
      and t.created_at < p_to
    group by t.id, t.created_at
  )
  select 'money_added', tx.id::text, tx.created_at, tx.into_wallet::bigint, null::text, null::text
  from tx
  where tx.has_bank and tx.into_wallet > 0
  union all
  select 'money_moved', tx.id::text, tx.created_at, tx.arrived::bigint, tx.out_name, tx.in_name
  from tx
  where tx.only_own and tx.entry_count >= 2 and tx.arrived > 0;
$$;


-- ---------------------------------------------------------------------
-- 3. The notifications list
-- ---------------------------------------------------------------------

create function public.household_notifications(p_customer_id uuid, p_limit integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_household_id uuid;
  v_wallet_made timestamptz;
  v_last_opened timestamptz;
  v_events jsonb;
begin
  if p_limit is null or p_limit < 1 or p_limit > 20 then
    raise exception 'bad_request: The limit must be 1 to 20.'
      using errcode = 'P0001';
  end if;

  select m.household_id into v_household_id
  from public.household_members m
  where m.customer_id = p_customer_id;

  if v_household_id is null then
    return null;
  end if;

  select min(a.created_at) into v_wallet_made
  from public.accounts a
  where a.household_id = v_household_id and a.kind = 'wallet';

  select r.last_opened_at into v_last_opened
  from public.notification_reads r
  where r.customer_id = p_customer_id;

  with events as (
    select l.kind, l.event_key, l.happened_at, l.amount_kobo,
           null::text as purpose, l.from_name, l.to_name, null::text as name
    from public.household_ledger_events(v_household_id, '-infinity', 'infinity') l
    union all
    select 'payment_sent', o.id::text, o.created_at, o.amount_kobo,
           o.purpose, null, null, null
    from public.outgoing_payments o
    where o.household_id = v_household_id
    union all
    select 'partner_joined', m.customer_id::text, m.joined_at, null,
           null, null, null, c.full_name
    from public.household_members m
    join public.customers c on c.id = m.customer_id
    where m.household_id = v_household_id and m.member_role = 'partner'
    union all
    select 'pot_added', a.id::text, a.created_at, null,
           null, null, null, a.name
    from public.accounts a
    where a.household_id = v_household_id
      and a.kind = 'pot'
      and a.created_at > v_wallet_made
  ),
  latest as (
    select *
    from events
    order by happened_at desc, event_key desc
    limit p_limit
  )
  select coalesce(
           jsonb_agg(
             jsonb_strip_nulls(jsonb_build_object(
               'kind', kind,
               'key', kind || ':' || event_key,
               'at', happened_at,
               'amount_kobo', amount_kobo,
               'purpose', purpose,
               'from_name', from_name,
               'to_name', to_name,
               'name', name
             ))
             order by happened_at desc, event_key desc
           ),
           '[]'::jsonb)
  into v_events
  from latest;

  return jsonb_build_object(
    'events', v_events,
    'last_opened_at', v_last_opened,
    'has_new', exists (
      select 1
      from jsonb_array_elements(v_events) x
      where v_last_opened is null or (x ->> 'at')::timestamptz > v_last_opened
    )
  );
end;
$$;


-- ---------------------------------------------------------------------
-- 4. Opening the list
-- ---------------------------------------------------------------------

create function public.mark_notifications_opened(p_customer_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.household_members m where m.customer_id = p_customer_id
  ) then
    return null;
  end if;

  insert into public.notification_reads (customer_id, last_opened_at)
  values (p_customer_id, now())
  on conflict (customer_id) do update
    set last_opened_at = greatest(public.notification_reads.last_opened_at, excluded.last_opened_at);

  return jsonb_build_object('opened_at', now());
end;
$$;


-- ---------------------------------------------------------------------
-- 5. The monthly review
-- ---------------------------------------------------------------------

create function public.household_month_review(p_customer_id uuid, p_month date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_household_id uuid;
  v_month timestamp;
  v_from timestamptz;
  v_to timestamptz;
  v_spent jsonb;
begin
  if p_month is null then
    raise exception 'bad_request: The month is missing.'
      using errcode = 'P0001';
  end if;

  select m.household_id into v_household_id
  from public.household_members m
  where m.customer_id = p_customer_id;

  if v_household_id is null then
    return null;
  end if;

  -- The month's first and next first midnight, on a Lagos clock.
  v_month := date_trunc('month', p_month::timestamp);
  v_from := v_month at time zone 'Africa/Lagos';
  v_to := (v_month + interval '1 month') at time zone 'Africa/Lagos';

  select coalesce(
           jsonb_agg(jsonb_build_object('purpose', s.purpose, 'kobo', s.kobo)
                     order by s.kobo desc, s.purpose),
           '[]'::jsonb)
  into v_spent
  from (
    select o.purpose, sum(o.amount_kobo)::bigint as kobo
    from public.outgoing_payments o
    where o.household_id = v_household_id
      and o.created_at >= v_from
      and o.created_at < v_to
    group by o.purpose
  ) s;

  return jsonb_build_object(
    'month', to_char(v_month, 'YYYY-MM-DD'),
    'spent', v_spent,
    'spent_kobo', (
      select coalesce(sum((x ->> 'kobo')::bigint), 0) from jsonb_array_elements(v_spent) x
    ),
    'money_in_kobo', (
      select coalesce(sum(l.amount_kobo), 0)::bigint
      from public.household_ledger_events(v_household_id, v_from, v_to) l
      where l.kind = 'money_added'
    ),
    'money_moved_kobo', (
      select coalesce(sum(l.amount_kobo), 0)::bigint
      from public.household_ledger_events(v_household_id, v_from, v_to) l
      where l.kind = 'money_moved'
    )
  );
end;
$$;
