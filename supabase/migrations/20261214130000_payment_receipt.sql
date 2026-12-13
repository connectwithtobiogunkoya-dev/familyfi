-- FamilyFi: get_payment_receipt (UI Batch B, the receipt after a send)
--
-- Reads one payment out, for the receipt screen shown straight after
-- Confirm. It reads only; it writes nothing.
--
-- It needs every earlier migration to have been run first, including
-- 20261213130000_outgoing_payments.sql. It runs in an ordinary Postgres:
-- no extensions are used. Who may call it is set in
-- 20261214130100_payment_receipt_grants.sql (Supabase only): the service
-- role only.
--
-- RULES
--   * It takes no household id. The household is found from the person's
--     own membership (a customer belongs to at most one household), so a
--     person can read only their own household's payments. Both members
--     of a household may read its payments.
--   * A transaction that is not a payment out of that household gives
--     null, the same answer as one that does not exist, so nothing can
--     be learnt about other households.
--   * The full account number never leaves: only its last 4 digits.
--   * No id of any kind is in the answer.
--
-- THE ANSWER (an object, or null)
--   amount_kobo      whole kobo, as text
--   purpose          rent, school_fees, groceries, utility or giving
--   payee_name       the payee's name, as checked when it was sent
--   bank             the simulated bank's code, for example harmattan
--   account_ending   the last 4 digits of the payee's account number
--   narration        the narration, or an empty string
--   created_at       when the money moved (the transaction's time)
--   statement_line   the transaction's description, exactly as it shows
--                    on the wallet's or pot's statement
--
-- HOW REFUSALS ARE TOLD APART
--   bad_request      the person or the transaction is missing


create function public.get_payment_receipt(
  p_customer_id uuid,
  p_transaction_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_household_id uuid;
  v_receipt jsonb;
begin
  if p_customer_id is null or p_transaction_id is null then
    raise exception 'bad_request: A value is missing or not in the expected form.'
      using errcode = 'invalid_parameter_value';
  end if;

  -- The person's own household, from their membership only.
  select m.household_id into v_household_id
  from public.household_members m
  where m.customer_id = p_customer_id;

  if v_household_id is null then
    return null;
  end if;

  -- The payment, only if it is this household's.
  select jsonb_build_object(
    'amount_kobo', p.amount_kobo::text,
    'purpose', p.purpose,
    'payee_name', p.account_name,
    'bank', p.bank,
    'account_ending', right(p.account_number, 4),
    'narration', p.narration,
    'created_at', t.created_at,
    'statement_line', t.description
  )
  into v_receipt
  from public.outgoing_payments p
  join public.transactions t on t.id = p.transaction_id
  where p.transaction_id = p_transaction_id
    and p.household_id = v_household_id
    and t.household_id = v_household_id;

  return v_receipt;
end;
$$;
