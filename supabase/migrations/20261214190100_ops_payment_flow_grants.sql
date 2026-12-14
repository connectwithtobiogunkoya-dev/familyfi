-- FamilyFi: the payment flow page (internal), rights
--
-- Both functions run only for the server's service role. The browser can
-- never call them, and anon and authenticated have no right to either.

revoke execute on function public.ops_key_attempt(text, boolean, integer, integer)
  from public, anon, authenticated;
grant execute on function public.ops_key_attempt(text, boolean, integer, integer)
  to service_role;

revoke execute on function public.ops_payment_flow(integer)
  from public, anon, authenticated;
grant execute on function public.ops_payment_flow(integer)
  to service_role;
