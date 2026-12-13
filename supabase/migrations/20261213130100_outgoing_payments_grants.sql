-- FamilyFi: grants for the outgoing_payments table (Tier 2, migration 3)
--
-- Run after 20261213130000_outgoing_payments.sql (Supabase only).
--
-- Nobody outside the server may touch the table: every right is taken
-- from anon and authenticated (and from public, which they inherit). The
-- service role may only read it. Rows are written only by
-- send_payment_by (the next migration), which runs with its owner's
-- rights, so the server never needs to insert, edit or delete directly.

revoke all on table public.outgoing_payments from public, anon, authenticated;
revoke all on table public.outgoing_payments from service_role;
grant select on table public.outgoing_payments to service_role;

-- The row check is never called directly by anyone.
revoke execute on function public.outgoing_payment_matches_transaction()
  from public, anon, authenticated;
