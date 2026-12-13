-- FamilyFi: who may call the functions in
-- 20261214150000_form_contact_digits.sql (Supabase only).
--
-- Run it straight after that migration. As before: create_household and
-- join_household for the service role only (the server), and the helper
-- for nobody: only the two functions, which run with their owner's
-- rights, ever call it.

revoke execute on function public.create_household(
  text, date, text, text, text, text, boolean, text, text, integer, text,
  integer, integer, integer, text, integer, integer, text
) from public, anon, authenticated;
grant execute on function public.create_household(
  text, date, text, text, text, text, boolean, text, text, integer, text,
  integer, integer, integer, text, integer, integer, text
) to service_role;

revoke execute on function public.join_household(
  text, date, text, text, text, boolean, text, text, text, integer, text,
  integer, integer, integer, integer, integer, text, integer, integer, text
) from public, anon, authenticated;
grant execute on function public.join_household(
  text, date, text, text, text, boolean, text, text, text, integer, text,
  integer, integer, integer, integer, integer, text, integer, integer, text
) to service_role;

revoke execute on function public.choose_test_contact_digits(text)
  from public, anon, authenticated, service_role;
