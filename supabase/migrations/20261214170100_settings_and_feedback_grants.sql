-- FamilyFi: who may call what in
-- 20261214170000_settings_and_feedback.sql (Supabase only).
--
-- Run it straight after that migration. The two functions are for the
-- service role only (the server). Nobody may read or write the feedback
-- table directly: the owner reads it in the Supabase dashboard.

revoke all on table public.feedback from public, anon, authenticated;
revoke all on table public.feedback from service_role;

revoke execute on function public.reset_pin_with_access_code(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.reset_pin_with_access_code(uuid, text, text)
  to service_role;

revoke execute on function public.submit_feedback(uuid, text, integer)
  from public, anon, authenticated;
grant execute on function public.submit_feedback(uuid, text, integer)
  to service_role;
