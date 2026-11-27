-- FamilyFi: who may use the payment tables (Slice 7, migration 2)
--
-- SUPABASE ONLY. It names Supabase's roles, which do not exist in an
-- ordinary Postgres:
--   public         everyone, including roles created in the future
--   anon           visitors who are not signed in to Supabase
--   authenticated  people signed in to Supabase directly
--   service_role   the secret key, held only by FamilyFi's server code
--
-- It needs 20261127160000_payment_tables.sql to have been run first.
--
-- After this file:
--   * anon and authenticated have nothing on any payment table: no
--     reading, adding, changing or removing.
--   * service_role may read and add rows, and change only the tables whose
--     rows are allowed to change (the rules in the tables file still decide
--     how). It is never given delete or truncate on any of them.
--   * The app will reach these tables only through the functions in the
--     next migration.


-- ---------------------------------------------------------------------
-- FAMILYFI'S TABLES
-- ---------------------------------------------------------------------

-- payment_intents: read, add, and the allowed changes of status.
revoke all on table public.payment_intents from public, anon, authenticated;
revoke all on table public.payment_intents from service_role;
grant select, insert, update on table public.payment_intents to service_role;

-- payment_webhook_events: read, add, and the one change of outcome.
revoke all on table public.payment_webhook_events from public, anon, authenticated;
revoke all on table public.payment_webhook_events from service_role;
grant select, insert, update on table public.payment_webhook_events to service_role;

-- payment_webhook_rejections: read and add only. Old rows are cleared by a
-- function in the next migration, not by service_role directly.
revoke all on table public.payment_webhook_rejections from public, anon, authenticated;
revoke all on table public.payment_webhook_rejections from service_role;
grant select, insert on table public.payment_webhook_rejections to service_role;


-- ---------------------------------------------------------------------
-- THE PAYMENT COMPANY'S TABLES
-- ---------------------------------------------------------------------

-- gw_payments: read, add, and the one change from pending.
revoke all on table public.gw_payments from public, anon, authenticated;
revoke all on table public.gw_payments from service_role;
grant select, insert, update on table public.gw_payments to service_role;

-- gw_events and gw_deliveries: read and add only; never changed.
revoke all on table public.gw_events from public, anon, authenticated;
revoke all on table public.gw_events from service_role;
grant select, insert on table public.gw_events to service_role;

revoke all on table public.gw_deliveries from public, anon, authenticated;
revoke all on table public.gw_deliveries from service_role;
grant select, insert on table public.gw_deliveries to service_role;


-- ---------------------------------------------------------------------
-- ROW COUNTERS
-- ---------------------------------------------------------------------

-- Three tables number their rows with a counter (a sequence). Nothing on
-- those counters for anon or authenticated, as for auth_attempts.
revoke all on sequence public.payment_webhook_events_id_seq from public, anon, authenticated;
revoke all on sequence public.payment_webhook_rejections_id_seq from public, anon, authenticated;
revoke all on sequence public.gw_deliveries_id_seq from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- RULE FUNCTIONS
-- ---------------------------------------------------------------------

-- These run only as triggers, so nobody needs to call them directly. The
-- right is taken from public, anon and authenticated. service_role may
-- still hold it through Supabase's own defaults; that is harmless, because
-- Postgres refuses to run a trigger function except as a trigger.
revoke execute on function public.payment_intent_starts_pending()
  from public, anon, authenticated;
revoke execute on function public.payment_intent_changes_are_limited()
  from public, anon, authenticated;
revoke execute on function public.payment_webhook_event_changes_are_limited()
  from public, anon, authenticated;
revoke execute on function public.payment_webhook_rejection_delete_only_when_old()
  from public, anon, authenticated;
revoke execute on function public.gw_payment_changes_are_limited()
  from public, anon, authenticated;
