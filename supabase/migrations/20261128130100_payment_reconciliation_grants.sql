-- FamilyFi: who may use the reconciliation tools (Slice 7, migration 6)
--
-- SUPABASE ONLY. It names Supabase's roles, which do not exist in an
-- ordinary Postgres:
--   public         everyone, including roles created in the future
--   anon           visitors who are not signed in to Supabase
--   authenticated  people signed in to Supabase directly
--   service_role   the secret key, held only by FamilyFi's server code
--
-- It needs 20261128130000_payment_reconciliation.sql to have been run first.
--
-- Supabase gives new objects in the public schema to anon, authenticated
-- and service_role by default. The reconciliation view and function can
-- show every household's data, so they are taken from public, anon and
-- authenticated here, and from service_role too, explicitly: the app
-- never reads them. The SQL editor runs as the database owner, which
-- keeps them.


-- ---------------------------------------------------------------------
-- reconciliation_exceptions
-- ---------------------------------------------------------------------

revoke all on public.reconciliation_exceptions
  from public, anon, authenticated, service_role;


-- ---------------------------------------------------------------------
-- reconciliation_totals
-- ---------------------------------------------------------------------

revoke execute on function public.reconciliation_totals(date)
  from public, anon, authenticated, service_role;
