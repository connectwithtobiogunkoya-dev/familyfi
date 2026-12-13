-- FamilyFi: grants for get_payment_receipt (UI Batch B)
--
-- Run after 20261214130000_payment_receipt.sql (Supabase only).
--
-- Only the service role (the server) may read a receipt. anon and
-- authenticated may not, and nor may public, which they inherit.

revoke execute on function public.get_payment_receipt(uuid, uuid) from public, anon, authenticated;
grant execute on function public.get_payment_receipt(uuid, uuid) to service_role;
