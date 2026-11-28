-- FamilyFi: who may use the payment company's functions (Slice 7, migration 10)
--
-- SUPABASE ONLY. It names Supabase's roles, which do not exist in an
-- ordinary Postgres:
--   public         everyone, including roles created in the future
--   anon           visitors who are not signed in to Supabase
--   authenticated  people signed in to Supabase directly
--   service_role   the secret key, held only by the server code
--
-- It needs 20261128150000_gateway_functions.sql to have been run first.
--
-- After this file, only service_role can run the six gw_ functions: the
-- payment company's pages call them through the server, with the secret
-- key.


revoke execute on function public.gw_create_payment(text, text, bigint, text)
  from public, anon, authenticated;
grant execute on function public.gw_create_payment(text, text, bigint, text)
  to service_role;

revoke execute on function public.gw_get_checkout(text)
  from public, anon, authenticated;
grant execute on function public.gw_get_checkout(text)
  to service_role;

revoke execute on function public.gw_get_payment(uuid)
  from public, anon, authenticated;
grant execute on function public.gw_get_payment(uuid)
  to service_role;

revoke execute on function public.gw_complete_payment(text, text, text)
  from public, anon, authenticated;
grant execute on function public.gw_complete_payment(text, text, text)
  to service_role;

revoke execute on function public.gw_get_event(text)
  from public, anon, authenticated;
grant execute on function public.gw_get_event(text)
  to service_role;

revoke execute on function public.gw_record_delivery(text, integer)
  from public, anon, authenticated;
grant execute on function public.gw_record_delivery(text, integer)
  to service_role;
