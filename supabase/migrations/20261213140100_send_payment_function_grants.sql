-- FamilyFi: grants for send_payment_by (Tier 2, migration 4)
--
-- Run after 20261213140000_send_payment_function.sql (Supabase only).
--
-- Only the service role (the server) may send a payment. anon and
-- authenticated may not, and nor may public, which they inherit.

revoke execute on function public.send_payment_by(
  uuid, uuid, bigint, text, text, text, text, text, text, boolean, bigint, integer, bigint
) from public, anon, authenticated;
grant execute on function public.send_payment_by(
  uuid, uuid, bigint, text, text, text, text, text, text, boolean, bigint, integer, bigint
) to service_role;
