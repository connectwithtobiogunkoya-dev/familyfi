-- FamilyFi: a member reads their own household's payments (Slice 7, migration 11)
--
-- It needs every migration up to and including
-- 20261128150100_gateway_functions_grants.sql to have been run first.
--
-- Two read-only functions for the return page and the "Recent payments"
-- list on Add money (docs/slice-7-plan.md, sections H and K). Like every
-- FamilyFi payment function, neither takes a household id: each finds the
-- person's household inside the database, from the person, so a payment
-- of another household can never be read.
--
--   * get_member_payment      one payment, by its reference
--   * recent_member_payments  the household's latest payments
--
-- Both are stable: they write nothing, take no lock and touch no gw_
-- table. Only get_member_payment gives a held payment's reason; the list
-- gives the amount, the status and the reference only.


-- ---------------------------------------------------------------------
-- get_member_payment
-- ---------------------------------------------------------------------

-- get_member_payment: one of the person's household's payments.
--
-- What it is given:
--   p_customer_id  the signed-in person, from their session
--   p_reference    the payment's reference, "fp_" and 26 characters
--
-- What it gives back:
--   {"status": "not_found"}  the person has no household, or the
--                            reference is unknown, or it is another
--                            household's (the same answer for all three)
--   {"status": "found", "payment_status": <pending | succeeded | failed |
--    abandoned | held>, "held_reason": <ceiling | writes_off |
--    amount_mismatch, or null>, "amount_kobo": <the stored amount>}
--
-- Refusals (at the start of the message, before the colon):
--   bad_request  a value made by the server is missing or not in the
--                expected form
create function public.get_member_payment(
  p_customer_id uuid,
  p_reference text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_household_id uuid;
  v_payment public.payment_intents;
begin
  if p_customer_id is null
     or p_reference is null or p_reference !~ '^fp_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$' then
    raise exception 'bad_request: A value made by the server is not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;

  -- The member's own household.
  select m.household_id into v_household_id
  from public.household_members m
  where m.customer_id = p_customer_id;

  if v_household_id is null then
    return jsonb_build_object('status', 'not_found');
  end if;

  -- The reference AND the household: another household's payment is
  -- simply not found.
  select * into v_payment
  from public.payment_intents p
  where p.reference = p_reference
    and p.household_id = v_household_id;

  if v_payment.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;

  return jsonb_build_object(
    'status', 'found',
    'payment_status', v_payment.status,
    'held_reason', v_payment.held_reason,
    'amount_kobo', v_payment.amount_kobo
  );
end;
$$;


-- ---------------------------------------------------------------------
-- recent_member_payments
-- ---------------------------------------------------------------------

-- recent_member_payments: the person's household's latest payments.
--
-- What it is given:
--   p_customer_id  the signed-in person, from their session
--   p_limit        how many, 1 to 20 (the app passes 5)
--
-- What it gives back: a list, newest first (by when each was started; the
-- reference breaks a tie), each item exactly
--   {"reference", "amount_kobo", "status"}
-- A person with no household gets an empty list.
--
-- Refusals (at the start of the message, before the colon):
--   bad_request  the person is missing, or the limit is not 1 to 20
create function public.recent_member_payments(
  p_customer_id uuid,
  p_limit integer
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_household_id uuid;
  v_list jsonb;
begin
  if p_customer_id is null then
    raise exception 'bad_request: A value made by the server is not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 20 then
    raise exception 'bad_request: The limit is not between 1 and 20.'
      using errcode = 'invalid_parameter_value';
  end if;

  -- The member's own household.
  select m.household_id into v_household_id
  from public.household_members m
  where m.customer_id = p_customer_id;

  if v_household_id is null then
    return '[]'::jsonb;
  end if;

  select coalesce(
           jsonb_agg(
             jsonb_build_object('reference', r.reference, 'amount_kobo', r.amount_kobo, 'status', r.status)
             order by r.created_at desc, r.reference desc
           ),
           '[]'::jsonb
         )
    into v_list
  from (
    select p.reference, p.amount_kobo, p.status, p.created_at
    from public.payment_intents p
    where p.household_id = v_household_id
    order by p.created_at desc, p.reference desc
    limit p_limit
  ) r;

  return v_list;
end;
$$;
