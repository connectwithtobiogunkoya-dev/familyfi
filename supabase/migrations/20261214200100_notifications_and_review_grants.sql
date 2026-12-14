-- FamilyFi: notifications and the monthly review, grants
--
-- Run after 20261214200000_notifications_and_review.sql.
--
-- notification_reads is read and written only through the functions: no
-- role may touch the table directly. The private helper
-- household_ledger_events is for those functions only, so no role may run
-- it. The three functions the app calls are for the service role only.

revoke all on table public.notification_reads
  from public, anon, authenticated, service_role;

revoke execute on function public.household_ledger_events(uuid, timestamptz, timestamptz)
  from public, anon, authenticated, service_role;

revoke execute on function public.household_notifications(uuid, integer)
  from public, anon, authenticated;
grant execute on function public.household_notifications(uuid, integer)
  to service_role;

revoke execute on function public.mark_notifications_opened(uuid)
  from public, anon, authenticated;
grant execute on function public.mark_notifications_opened(uuid)
  to service_role;

revoke execute on function public.household_month_review(uuid, date)
  from public, anon, authenticated;
grant execute on function public.household_month_review(uuid, date)
  to service_role;
