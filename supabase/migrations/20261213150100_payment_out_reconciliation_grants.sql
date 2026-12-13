-- FamilyFi: grants for reconciliation of payments out (Tier 2, migration 5)
--
-- Run after 20261213150000_payment_out_reconciliation.sql (Supabase only).
--
-- "create or replace" keeps the existing grants, so nothing changes; they
-- are stated again here. Both tools can show every household's data, so
-- they are for the SQL editor only: no role used by the app may read the
-- view or run the function.

revoke all on public.reconciliation_exceptions
  from public, anon, authenticated, service_role;
revoke execute on function public.reconciliation_totals(date)
  from public, anon, authenticated, service_role;
