-- FamilyFi: who may use the webhook refusal functions (Slice 7, migration 8)
--
-- SUPABASE ONLY. It names Supabase's roles, which do not exist in an
-- ordinary Postgres:
--   public         everyone, including roles created in the future
--   anon           visitors who are not signed in to Supabase
--   authenticated  people signed in to Supabase directly
--   service_role   the secret key, held only by FamilyFi's server code
--
-- It needs 20261128140000_webhook_rejection_functions.sql to have been run
-- first.
--
-- After this file, only service_role can run the two functions: the
-- webhook calls them through FamilyFi's server, with the secret key.


-- ---------------------------------------------------------------------
-- check_webhook_sender
-- ---------------------------------------------------------------------

revoke execute on function public.check_webhook_sender(text, integer)
  from public, anon, authenticated;
grant execute on function public.check_webhook_sender(text, integer)
  to service_role;


-- ---------------------------------------------------------------------
-- record_webhook_rejection
-- ---------------------------------------------------------------------

revoke execute on function public.record_webhook_rejection(text, text, integer)
  from public, anon, authenticated;
grant execute on function public.record_webhook_rejection(text, text, integer)
  to service_role;
