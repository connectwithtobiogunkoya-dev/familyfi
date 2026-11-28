-- FamilyFi: who may use the payment functions (Slice 7, migration 4)
--
-- SUPABASE ONLY. It names Supabase's roles, which do not exist in an
-- ordinary Postgres:
--   public         everyone, including roles created in the future
--   anon           visitors who are not signed in to Supabase
--   authenticated  people signed in to Supabase directly
--   service_role   the secret key, held only by FamilyFi's server code
--
-- It needs 20261128120000_payment_functions.sql to have been run first.
--
-- After this file, only service_role can run the five payment functions.
-- A visitor can start a payment, and the payment company can report one,
-- only by asking FamilyFi's server, which calls them with the secret key.
-- The two private helpers can be run by nobody directly, not even
-- service_role: only the payment functions themselves use them.


-- ---------------------------------------------------------------------
-- create_payment_intent
-- ---------------------------------------------------------------------

revoke execute on function public.create_payment_intent(uuid, bigint, text, bigint, bigint, integer, integer, integer)
  from public, anon, authenticated;
grant execute on function public.create_payment_intent(uuid, bigint, text, bigint, bigint, integer, integer, integer)
  to service_role;


-- ---------------------------------------------------------------------
-- attach_gateway_payment
-- ---------------------------------------------------------------------

revoke execute on function public.attach_gateway_payment(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.attach_gateway_payment(uuid, text, text)
  to service_role;


-- ---------------------------------------------------------------------
-- settle_payment
-- ---------------------------------------------------------------------

revoke execute on function public.settle_payment(text, text, text, bigint, text, boolean, bigint)
  from public, anon, authenticated;
grant execute on function public.settle_payment(text, text, text, bigint, text, boolean, bigint)
  to service_role;


-- ---------------------------------------------------------------------
-- release_held_payment
-- ---------------------------------------------------------------------

revoke execute on function public.release_held_payment(text, boolean, bigint)
  from public, anon, authenticated;
grant execute on function public.release_held_payment(text, boolean, bigint)
  to service_role;


-- ---------------------------------------------------------------------
-- expire_pending_payments
-- ---------------------------------------------------------------------

revoke execute on function public.expire_pending_payments(integer)
  from public, anon, authenticated;
grant execute on function public.expire_pending_payments(integer)
  to service_role;


-- ---------------------------------------------------------------------
-- The private helpers: nobody, not even service_role
-- ---------------------------------------------------------------------

revoke execute on function public.payment_household_balance(uuid)
  from public, anon, authenticated, service_role;
revoke execute on function public.payment_book_or_hold(uuid, boolean, bigint)
  from public, anon, authenticated, service_role;
