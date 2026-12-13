-- FamilyFi: grants for the test email and phone (identity step 1)
--
-- Run after 20261214120000_test_contact.sql (Supabase only).
--
-- The new create_household and join_household take no phone, so their
-- argument lists are new: they are given to the service role only, as
-- before. get_profile is stated again ("create or replace" keeps its
-- grants). The two helpers are called only from inside those functions,
-- so no role used by the app may call them.

revoke execute on function public.create_household(
  text, date, text, text, text, text, boolean, text, text, integer, text,
  integer, integer, integer, text, integer, integer
) from public, anon, authenticated;
grant execute on function public.create_household(
  text, date, text, text, text, text, boolean, text, text, integer, text,
  integer, integer, integer, text, integer, integer
) to service_role;

revoke execute on function public.join_household(
  text, date, text, text, text, boolean, text, text, text, integer, text,
  integer, integer, integer, integer, integer, text, integer, integer
) from public, anon, authenticated;
grant execute on function public.join_household(
  text, date, text, text, text, boolean, text, text, text, integer, text,
  integer, integer, integer, integer, integer, text, integer, integer
) to service_role;

revoke execute on function public.get_profile(uuid)
  from public, anon, authenticated;
grant execute on function public.get_profile(uuid)
  to service_role;

revoke execute on function public.test_email_for(text, text)
  from public, anon, authenticated, service_role;
revoke execute on function public.pick_test_contact_digits()
  from public, anon, authenticated, service_role;
