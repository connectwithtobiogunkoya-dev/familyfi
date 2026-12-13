-- FamilyFi: who may call the functions in
-- 20261214160000_sign_in_with_pin.sql (Supabase only).
--
-- Run it straight after that migration. sign_in_with_pin is for the
-- service role only (the server). sign_in_with_code and get_session were
-- replaced in place, so they keep their grants; they are set again here
-- so this file says the whole story.

revoke execute on function public.sign_in_with_pin(
  text, text, text, text, integer, integer, integer, integer, integer, integer
) from public, anon, authenticated;
grant execute on function public.sign_in_with_pin(
  text, text, text, text, integer, integer, integer, integer, integer, integer
) to service_role;

revoke execute on function public.sign_in_with_code(
  text, text, text, integer, integer, integer, integer
) from public, anon, authenticated;
grant execute on function public.sign_in_with_code(
  text, text, text, integer, integer, integer, integer
) to service_role;

revoke execute on function public.get_session(text) from public, anon, authenticated;
grant execute on function public.get_session(text) to service_role;
