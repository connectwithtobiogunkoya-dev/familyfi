-- FamilyFi: the payment company's own functions (Slice 7, migration 9)
--
-- It needs every migration up to and including
-- 20261128140100_webhook_rejection_functions_grants.sql to have been run
-- first. The gw_ tables themselves are in 20261127160000_payment_tables.sql.
--
-- These belong to the simulated payment company, Hearth Pay, not to
-- FamilyFi. They read and write only the payment company's own gw_ tables
-- (gw_payments, gw_events, gw_deliveries) and never a FamilyFi table: no
-- ledger, no household, no person, no FamilyFi payment.
--
--   * gw_create_payment    a merchant starts a payment
--   * gw_get_checkout      what the checkout page shows
--   * gw_get_payment       a merchant asks what happened to its payment
--   * gw_complete_payment  the tester chooses an outcome; for a success or a
--                          decline, the message is made in the same save
--   * gw_get_event         the stored message, to send it again
--   * gw_record_delivery   one attempt to send a message
--
-- The checkout functions (gw_get_checkout, gw_complete_payment) give the
-- merchant's reference only once the payment is no longer pending, so a
-- waiting checkout page never holds it; the page uses it only to build the
-- "Return to FamilyFi" link.
--
-- The 30 minutes is decided here, from the stored expires_at. No advisory
-- lock is used: completing a payment locks its row (for update), so two
-- presses at the same moment make one message.


-- ---------------------------------------------------------------------
-- gw_create_payment
-- ---------------------------------------------------------------------

-- gw_create_payment: a merchant starts a payment.
--
-- What it is given:
--   p_checkout_token      "ct_" and 26 Crockford base-32 characters, made
--                         by the payment company's server
--   p_merchant_reference  the merchant's reference: 1 to 64 letters,
--                         digits, underscores or hyphens
--   p_amount_kobo         1 to 100,000,000 kobo
--   p_currency            NGN
--
-- What it gives back:
--   {"status": "created", "id": <the payment company's id>}
--   {"status": "duplicate_reference"}  a payment with this reference exists
--
-- Refusals (at the start of the message, before the colon):
--   bad_request  a value is missing or not in the expected form
create function public.gw_create_payment(
  p_checkout_token text,
  p_merchant_reference text,
  p_amount_kobo bigint,
  p_currency text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_checkout_token is null or p_checkout_token !~ '^ct_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$' then
    raise exception 'bad_request: The checkout token is not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;
  if p_merchant_reference is null or p_merchant_reference !~ '^[A-Za-z0-9_-]{1,64}$' then
    raise exception 'bad_request: The merchant reference is not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;
  if p_amount_kobo is null or p_amount_kobo < 1 or p_amount_kobo > 100000000 then
    raise exception 'bad_request: The amount is not between 1 and 100,000,000 kobo.'
      using errcode = 'invalid_parameter_value';
  end if;
  if p_currency is null or p_currency <> 'NGN' then
    raise exception 'bad_request: The currency is not NGN.'
      using errcode = 'invalid_parameter_value';
  end if;

  insert into public.gw_payments (checkout_token, merchant_reference, amount_kobo, currency)
  values (p_checkout_token, p_merchant_reference, p_amount_kobo, p_currency)
  on conflict (merchant_reference) do nothing
  returning id into v_id;

  if v_id is null then
    return jsonb_build_object('status', 'duplicate_reference');
  end if;
  return jsonb_build_object('status', 'created', 'id', v_id);
end;
$$;


-- ---------------------------------------------------------------------
-- gw_get_checkout
-- ---------------------------------------------------------------------

-- gw_get_checkout: what the checkout page shows. Read only.
--
-- What it gives back:
--   {"status": "not_found"}
--   {"status": "found", "payment_status": "pending" | "succeeded" |
--    "failed" | "abandoned", "amount_kobo": <amount>, "expired": true |
--    false, "merchant_reference": <only when no longer pending>}
--
-- "expired" is true once now is past the stored expires_at.
--
-- Refusals (at the start of the message, before the colon):
--   bad_request  the token is not in the expected form
create function public.gw_get_checkout(p_checkout_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_payment public.gw_payments;
  v_answer jsonb;
begin
  if p_checkout_token is null or p_checkout_token !~ '^ct_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$' then
    raise exception 'bad_request: The checkout token is not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;

  select * into v_payment
  from public.gw_payments g
  where g.checkout_token = p_checkout_token;

  if v_payment.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;

  v_answer := jsonb_build_object(
    'status', 'found',
    'payment_status', v_payment.status,
    'amount_kobo', v_payment.amount_kobo,
    'expired', now() > v_payment.expires_at
  );
  if v_payment.status <> 'pending' then
    v_answer := v_answer || jsonb_build_object('merchant_reference', v_payment.merchant_reference);
  end if;
  return v_answer;
end;
$$;


-- ---------------------------------------------------------------------
-- gw_get_payment
-- ---------------------------------------------------------------------

-- gw_get_payment: the merchant asks what happened to one of its payments,
-- by the payment company's own id. Read only. The merchant made the
-- reference itself, so it is given back here.
--
-- What it gives back:
--   {"status": "not_found"}
--   {"status": "found", "id", "merchant_reference", "amount_kobo",
--    "currency", "payment_status"}
--
-- Refusals: none (a missing id is simply not found).
create function public.gw_get_payment(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_payment public.gw_payments;
begin
  select * into v_payment
  from public.gw_payments g
  where g.id = p_id;

  if v_payment.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;

  return jsonb_build_object(
    'status', 'found',
    'id', v_payment.id,
    'merchant_reference', v_payment.merchant_reference,
    'amount_kobo', v_payment.amount_kobo,
    'currency', v_payment.currency,
    'payment_status', v_payment.status
  );
end;
$$;


-- ---------------------------------------------------------------------
-- gw_complete_payment
-- ---------------------------------------------------------------------

-- gw_complete_payment: the tester chooses an outcome on the checkout page.
--
-- What it is given:
--   p_checkout_token  the token from the page's address
--   p_outcome         succeeded, failed or abandoned
--   p_event_id        for succeeded or failed: the new message's id,
--                     "evt_" and 26 Crockford base-32 characters, made by
--                     the payment company's server. For abandoned: null
--                     (closing without paying sends no message).
--
-- In this order, in one save: the values are checked; the payment's row is
-- locked (for update), so two presses at the same moment are taken one
-- after the other; a payment already finished gives already_completed; a
-- success or decline after the stored expires_at gives expired (closing is
-- still allowed); then the payment is completed and, for a success or a
-- decline, its one message is stored.
--
-- The message is built here, from the stored payment, as compact text in
-- the plan's exact key order (section F), and stored once:
--   {"id":"evt_...","type":"payment.succeeded","created":<unix seconds>,
--    "data":{"reference":"...","amount_kobo":<amount>,"currency":"NGN"}}
-- Every value has a fixed form (the tables' own rules), so nothing in it
-- needs escaping.
--
-- What it gives back:
--   {"status": "not_found"}
--   {"status": "expired"}
--   {"status": "already_completed", "outcome", "merchant_reference"}
--   {"status": "completed", "outcome", "merchant_reference", "event_id"}
--     (event_id is null after closing)
--
-- Refusals (at the start of the message, before the colon):
--   bad_request  a value is missing or not in the expected form
create function public.gw_complete_payment(
  p_checkout_token text,
  p_outcome text,
  p_event_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment public.gw_payments;
  v_type text;
  v_body text;
begin
  if p_checkout_token is null or p_checkout_token !~ '^ct_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$' then
    raise exception 'bad_request: The checkout token is not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;
  if p_outcome is null or p_outcome not in ('succeeded', 'failed', 'abandoned') then
    raise exception 'bad_request: The outcome is not succeeded, failed or abandoned.'
      using errcode = 'invalid_parameter_value';
  end if;
  if p_outcome = 'abandoned' and p_event_id is not null then
    raise exception 'bad_request: Closing without paying sends no message, so it takes no message id.'
      using errcode = 'invalid_parameter_value';
  end if;
  if p_outcome <> 'abandoned'
     and (p_event_id is null or p_event_id !~ '^evt_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$') then
    raise exception 'bad_request: The message id is not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;

  -- One choice at a time for this payment.
  select * into v_payment
  from public.gw_payments g
  where g.checkout_token = p_checkout_token
  for update;

  if v_payment.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;

  if v_payment.status <> 'pending' then
    return jsonb_build_object(
      'status', 'already_completed',
      'outcome', v_payment.status,
      'merchant_reference', v_payment.merchant_reference
    );
  end if;

  if p_outcome in ('succeeded', 'failed') and now() > v_payment.expires_at then
    return jsonb_build_object('status', 'expired');
  end if;

  update public.gw_payments g
  set status = p_outcome,
      completed_at = now()
  where g.id = v_payment.id;

  if p_outcome = 'abandoned' then
    return jsonb_build_object(
      'status', 'completed',
      'outcome', p_outcome,
      'merchant_reference', v_payment.merchant_reference,
      'event_id', null
    );
  end if;

  v_type := 'payment.' || p_outcome;
  v_body := format(
    '{"id":"%s","type":"%s","created":%s,"data":{"reference":"%s","amount_kobo":%s,"currency":"%s"}}',
    p_event_id,
    v_type,
    floor(extract(epoch from now()))::bigint,
    v_payment.merchant_reference,
    v_payment.amount_kobo,
    v_payment.currency
  );

  insert into public.gw_events (id, payment_id, type, body)
  values (p_event_id, v_payment.id, v_type, v_body);

  return jsonb_build_object(
    'status', 'completed',
    'outcome', p_outcome,
    'merchant_reference', v_payment.merchant_reference,
    'event_id', p_event_id
  );
end;
$$;


-- ---------------------------------------------------------------------
-- gw_get_event
-- ---------------------------------------------------------------------

-- gw_get_event: the payment's stored message, so "Send the message again"
-- sends the same id and the same bytes. Read only. "sends" is how many
-- attempts gw_deliveries holds for it, for the page's limit of 10.
--
-- What it gives back:
--   {"status": "not_found"}  no payment with this token
--   {"status": "no_event"}   the payment has no message (still pending, or
--                            closed without paying)
--   {"status": "found", "event_id", "body", "sends"}
--
-- Refusals (at the start of the message, before the colon):
--   bad_request  the token is not in the expected form
create function public.gw_get_event(p_checkout_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_payment_id uuid;
  v_event public.gw_events;
  v_sends bigint;
begin
  if p_checkout_token is null or p_checkout_token !~ '^ct_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$' then
    raise exception 'bad_request: The checkout token is not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;

  select g.id into v_payment_id
  from public.gw_payments g
  where g.checkout_token = p_checkout_token;

  if v_payment_id is null then
    return jsonb_build_object('status', 'not_found');
  end if;

  select * into v_event
  from public.gw_events e
  where e.payment_id = v_payment_id;

  if v_event.id is null then
    return jsonb_build_object('status', 'no_event');
  end if;

  select count(*) into v_sends
  from public.gw_deliveries d
  where d.event_id = v_event.id;

  return jsonb_build_object(
    'status', 'found',
    'event_id', v_event.id,
    'body', v_event.body,
    'sends', v_sends
  );
end;
$$;


-- ---------------------------------------------------------------------
-- gw_record_delivery
-- ---------------------------------------------------------------------

-- gw_record_delivery: one attempt to send a message to the merchant.
--
-- What it is given:
--   p_event_id     the message's id
--   p_http_status  the status code the merchant answered, 100 to 599, or
--                  null if there was no answer (a timeout or a network
--                  failure)
--
-- The result: null is no_answer; 200 to 299 is delivered; anything else is
-- http_error.
--
-- What it gives back:
--   {"status": "not_found"}  no message with this id
--   {"status": "recorded", "result", "sends"}  sends counts this attempt
--
-- Refusals (at the start of the message, before the colon):
--   bad_request  the id or the status code is not in the expected form
create function public.gw_record_delivery(
  p_event_id text,
  p_http_status integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result text;
  v_sends bigint;
begin
  if p_event_id is null or p_event_id !~ '^evt_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$' then
    raise exception 'bad_request: The message id is not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;
  if p_http_status is not null and (p_http_status < 100 or p_http_status > 599) then
    raise exception 'bad_request: The status code is not between 100 and 599.'
      using errcode = 'invalid_parameter_value';
  end if;

  if not exists (select 1 from public.gw_events e where e.id = p_event_id) then
    return jsonb_build_object('status', 'not_found');
  end if;

  v_result := case
    when p_http_status is null then 'no_answer'
    when p_http_status between 200 and 299 then 'delivered'
    else 'http_error'
  end;

  insert into public.gw_deliveries (event_id, http_status, result)
  values (p_event_id, p_http_status, v_result);

  select count(*) into v_sends
  from public.gw_deliveries d
  where d.event_id = p_event_id;

  return jsonb_build_object('status', 'recorded', 'result', v_result, 'sends', v_sends);
end;
$$;
