-- FamilyFi: who may use the member payment reads (Slice 7, migration 12)
--
-- SUPABASE ONLY. It names Supabase's roles, which do not exist in an
-- ordinary Postgres:
--   public         everyone, including roles created in the future
--   anon           visitors who are not signed in to Supabase
--   authenticated  people signed in to Supabase directly
--   service_role   the secret key, held only by the server code
--
-- It needs 20261128160000_member_payment_reads.sql to have been run first.
--
-- After this file, only service_role can run the two reads: FamilyFi's
-- pages call them through the server, with the secret key, passing the
-- person from the session.


revoke execute on function public.get_member_payment(uuid, text)
  from public, anon, authenticated;
grant execute on function public.get_member_payment(uuid, text)
  to service_role;

revoke execute on function public.recent_member_payments(uuid, integer)
  from public, anon, authenticated;
grant execute on function public.recent_member_payments(uuid, integer)
  to service_role;
