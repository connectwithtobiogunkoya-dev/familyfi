-- FamilyFi: grants for the PIN (identity step 2, migration 2)
--
-- Run after 20261214140000_pins.sql (Supabase only).
--
-- Nobody may read or change customer_pins directly, not even the service
-- role: only set_pin, check_pin and change_pin touch it, and they run
-- with their owner's rights. The three functions are for the service role
-- (the server) only. get_session keeps its grants from
-- 20261126120300_grants.sql.

revoke all on table public.customer_pins from public, anon, authenticated;
revoke all on table public.customer_pins from service_role;

revoke execute on function public.set_pin(uuid, text) from public, anon, authenticated;
grant execute on function public.set_pin(uuid, text) to service_role;

revoke execute on function public.check_pin(uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.check_pin(uuid, text, integer, integer) to service_role;

revoke execute on function public.change_pin(uuid, text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.change_pin(uuid, text, text, integer, integer) to service_role;
