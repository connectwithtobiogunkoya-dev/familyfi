-- FamilyFi: grants for the Payments out account (Tier 2, migration 2)
--
-- Run after 20261213120000_payments_out_account.sql (Supabase only).
--
-- The migration adds no new table and no new function. It recreates
-- create_household with "create or replace", which keeps its grants; they
-- are stated again here so that the rule is written down beside the
-- change: only the service role (the server) may create a household.
-- The account-number trigger's function is never called directly by
-- anyone, so it is given to no role.

revoke execute on function public.create_household(
  text, text, date, text, text, text, text, boolean, text, text, integer, text, integer, integer, integer,
  text, integer, integer
) from public, anon, authenticated;
grant execute on function public.create_household(
  text, text, date, text, text, text, text, boolean, text, text, integer, text, integer, integer, integer,
  text, integer, integer
) to service_role;

revoke execute on function public.account_number_not_for_bank_source()
  from public, anon, authenticated;
