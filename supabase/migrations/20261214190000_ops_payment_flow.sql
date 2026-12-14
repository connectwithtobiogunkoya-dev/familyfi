-- FamilyFi: the payment flow page (internal), /ops/payments
--
-- What this file does:
--   * auth_attempts gains one more kind, ops_key_failed: one row for each
--     wrong admin key typed on /ops/payments, by visitor fingerprint only.
--   * ops_key_attempt: counts a visitor's wrong keys under a lock and
--     records a new wrong one, so the page can refuse after 5 in 15
--     minutes. It never sees the key: the app compares the key itself, in
--     constant time, and passes only whether it matched.
--   * ops_payment_flow: ONE READ-ONLY function returning everything the
--     page shows. It changes nothing.
--
-- What ops_payment_flow returns, and what it never returns:
--   payments     the latest Add money payments (payment_intents), newest
--                first, at most p_limit (1 to 50). Each with its reference,
--                status, held reason, amount, created time, the first 8
--                characters of its household id, its ledger transaction id
--                and whether the webhook settled it. Under it: the Hearth
--                Pay payment with the same reference (status, amount and
--                times), its message (id, type, time) and each delivery
--                (time, HTTP status, result), and FamilyFi's record of
--                each webhook message received for that reference (event
--                id, type, outcome, time).
--   refusals     webhook requests refused in the last 24 hours, counted by
--                reason (all four reasons, 0 included).
--   totals       reconciliation_totals for today on a Lagos clock.
--   exceptions   reconciliation_exceptions (at most 100, oldest first):
--                kind, reference, short household id, amount, age in
--                seconds and the fixed note.
-- Never: a name, phone, email, date of birth, NIN, BVN, access code,
-- checkout token, message body, visitor fingerprint, customer id or a whole
-- household id. Send (outgoing payments) is not listed: it has no Hearth
-- Pay payment or webhook; its totals are in reconciliation_totals.
--
-- Rights are set in 20261214190100_ops_payment_flow_grants.sql.


-- ---------------------------------------------------------------------
-- auth_attempts: one more kind
-- ---------------------------------------------------------------------
-- The same rule as in 20261127120000_household_invites.sql, with
-- ops_key_failed added.
alter table public.auth_attempts
  drop constraint auth_attempts_kind_allowed,
  add constraint auth_attempts_kind_allowed
    check (kind in ('sign_up', 'sign_in_failed', 'invite_failed', 'ops_key_failed'));


-- ---------------------------------------------------------------------
-- ops_key_attempt
-- ---------------------------------------------------------------------
--
-- ops_key_attempt(p_visitor_hash, p_key_matched, p_max_wrong,
-- p_window_minutes) answers one of:
--   {"status": "open"}    the key matched and the visitor is not locked out
--   {"status": "wrong"}   the key did not match; this try is recorded
--   {"status": "locked"}  the visitor already has p_max_wrong wrong keys in
--                         the last p_window_minutes; nothing is recorded,
--                         and even the right key is refused
-- and refuses with bad_request for a fingerprint not in the right form or
-- limits out of range.
--
-- The visitor's lock (42077 and the fingerprint) makes the count and the
-- new row one step, so many tries at once cannot slip past the limit.
create function public.ops_key_attempt(
  p_visitor_hash text,
  p_key_matched boolean,
  p_max_wrong integer,
  p_window_minutes integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_visitor_hash is null or p_visitor_hash !~ '^[0-9a-f]{64}$'
     or p_key_matched is null
     or p_max_wrong is null or p_max_wrong < 1 or p_max_wrong > 20
     or p_window_minutes is null or p_window_minutes < 1 or p_window_minutes > 1440 then
    raise exception 'bad_request: A value is not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;

  perform pg_advisory_xact_lock(42077, hashtext(p_visitor_hash));

  select count(*) into v_count
  from public.auth_attempts a
  where a.kind = 'ops_key_failed'
    and a.visitor_hash = p_visitor_hash
    and a.created_at > now() - make_interval(mins => p_window_minutes);

  if v_count >= p_max_wrong then
    return jsonb_build_object('status', 'locked');
  end if;

  if p_key_matched then
    return jsonb_build_object('status', 'open');
  end if;

  insert into public.auth_attempts (kind, visitor_hash)
  values ('ops_key_failed', p_visitor_hash);
  return jsonb_build_object('status', 'wrong');
end;
$$;


-- ---------------------------------------------------------------------
-- ops_payment_flow
-- ---------------------------------------------------------------------
--
-- Read only ("stable"): it changes nothing, and a statement inside it
-- that tried would fail. It runs as its owner, so it can read the
-- reconciliation tools, which no role may run directly.
create function public.ops_payment_flow(p_limit integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Africa/Lagos')::date;
  v_payments jsonb;
  v_refusals jsonb;
  v_exceptions jsonb;
begin
  if p_limit is null or p_limit < 1 or p_limit > 50 then
    raise exception 'bad_request: The limit must be 1 to 50.'
      using errcode = 'invalid_parameter_value';
  end if;

  select coalesce(jsonb_agg(x.row order by x.created_at desc, x.id desc), '[]'::jsonb)
  into v_payments
  from (
    select p.id,
           p.created_at,
           jsonb_build_object(
             'reference', p.reference,
             'status', p.status,
             'held_reason', p.held_reason,
             'amount_kobo', p.amount_kobo,
             'created_at', p.created_at,
             'household_short', left(p.household_id::text, 8),
             'transaction_id', p.transaction_id,
             'webhook_settled', exists (
               select 1 from public.payment_webhook_events w
               where w.reference = p.reference and w.outcome = 'settled'
             ),
             'gateway', (
               select jsonb_build_object(
                        'status', g.status,
                        'amount_kobo', g.amount_kobo,
                        'created_at', g.created_at,
                        'expires_at', g.expires_at,
                        'completed_at', g.completed_at,
                        'events', coalesce((
                          select jsonb_agg(
                                   jsonb_build_object(
                                     'event_id', ge.id,
                                     'type', ge.type,
                                     'created_at', ge.created_at,
                                     'deliveries', coalesce((
                                       select jsonb_agg(
                                                jsonb_build_object(
                                                  'attempted_at', d.attempted_at,
                                                  'http_status', d.http_status,
                                                  'result', d.result
                                                )
                                                order by d.attempted_at, d.id
                                              )
                                       from public.gw_deliveries d
                                       where d.event_id = ge.id
                                     ), '[]'::jsonb)
                                   )
                                   order by ge.created_at
                                 )
                          from public.gw_events ge
                          where ge.payment_id = g.id
                        ), '[]'::jsonb)
                      )
               from public.gw_payments g
               where g.merchant_reference = p.reference
             ),
             'webhooks', coalesce((
               select jsonb_agg(
                        jsonb_build_object(
                          'event_id', w.event_id,
                          'type', w.type,
                          'outcome', w.outcome,
                          'received_at', w.received_at
                        )
                        order by w.received_at, w.id
                      )
               from public.payment_webhook_events w
               where w.reference = p.reference
             ), '[]'::jsonb)
           ) as row
    from public.payment_intents p
    order by p.created_at desc, p.id desc
    limit p_limit
  ) x;

  select jsonb_object_agg(r.reason, r.n)
  into v_refusals
  from (
    select reasons.reason, count(wr.id) as n
    from (values ('missing_signature'), ('bad_signature'), ('outside_window'), ('malformed')) as reasons (reason)
    left join public.payment_webhook_rejections wr
      on wr.reason = reasons.reason
     and wr.created_at > now() - interval '24 hours'
    group by reasons.reason
  ) r;

  select coalesce(jsonb_agg(
           jsonb_build_object(
             'kind', e.kind,
             'reference', e.reference,
             'household_short', left(e.household_id::text, 8),
             'amount_kobo', e.amount_kobo,
             'age_seconds', floor(extract(epoch from e.age))::bigint,
             'note', e.note
           )
           order by e.age desc
         ), '[]'::jsonb)
  into v_exceptions
  from (
    select * from public.reconciliation_exceptions
    order by age desc
    limit 100
  ) e;

  return jsonb_build_object(
    'generated_at', now(),
    'payments', v_payments,
    'refusals', v_refusals,
    'totals', public.reconciliation_totals(v_today),
    'exceptions', v_exceptions
  );
end;
$$;
