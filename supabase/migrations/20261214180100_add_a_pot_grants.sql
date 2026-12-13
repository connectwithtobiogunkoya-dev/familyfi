-- FamilyFi: Add a pot, rights
--
-- create_pot runs only for the server's service role, like every other
-- FamilyFi function: the browser can never call it. get_household_members
-- was replaced with "create or replace", which keeps its rights; they are
-- set again here anyway, so this file states them in full.

revoke execute on function public.create_pot(uuid, text, integer)
  from public, anon, authenticated;
grant execute on function public.create_pot(uuid, text, integer)
  to service_role;

revoke execute on function public.get_household_members(uuid)
  from public, anon, authenticated;
grant execute on function public.get_household_members(uuid)
  to service_role;
