// Source checks on the Slice 7 payment tables migration and its grants, in
// the same style as lib/household-invites-migration.test.ts.
//
// Run with:  npm test
//
// This does not run the SQL. It reads the files and fails if a rule the
// plan depends on has gone missing, or if the payment company's tables
// gain any link to FamilyFi's ledger, accounts, households or customers.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (name: string) => readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8");
const SQL = read("20261127160000_payment_tables.sql");
const GRANTS = read("20261127160100_payment_tables_grants.sql");
const stripComments = (text: string) => text.replace(/--.*$/gm, "");
const CODE = stripComments(SQL);
const GRANTS_CODE = stripComments(GRANTS);

const TABLES = [
  "payment_intents",
  "payment_webhook_events",
  "payment_webhook_rejections",
  "gw_payments",
  "gw_events",
  "gw_deliveries",
];
const GW_TABLES = ["gw_payments", "gw_events", "gw_deliveries"];
const CROCKFORD = "[0-9ABCDEFGHJKMNPQRSTVWXYZ]";

// The text of one create table statement.
function tableOf(name: string): string {
  const start = CODE.indexOf(`create table public.${name} (`);
  assert.ok(start !== -1, `${name} not found`);
  const end = CODE.indexOf("\n);", start);
  return CODE.slice(start, end);
}

// The body of one function.
function bodyOf(name: string): string {
  const start = CODE.indexOf(`create function public.${name}(`);
  const end = CODE.indexOf("$$;", start);
  assert.ok(start !== -1 && end > start, `${name} not found`);
  return CODE.slice(start, end);
}

describe("the payment tables migration", () => {
  it("creates exactly the six tables, and alters no existing table", () => {
    const created = [...CODE.matchAll(/create table public\.([a-z_]+) \(/g)].map((m) => m[1]);
    assert.deepEqual(created, TABLES);
    assert.ok(!/alter table public\.(?!payment_intents|payment_webhook_events|payment_webhook_rejections|gw_payments|gw_events|gw_deliveries)/.test(CODE));
    for (const altered of CODE.matchAll(/alter table public\.([a-z_]+)/g)) {
      assert.ok(TABLES.includes(altered[1]), altered[1]);
    }
    assert.ok(!/drop |create or replace/i.test(CODE));
  });

  it("creates no function the app calls: only the five rule functions", () => {
    const functions = [...CODE.matchAll(/create function public\.([a-z_]+)\(/g)].map((m) => m[1]).sort();
    assert.deepEqual(functions, [
      "gw_payment_changes_are_limited",
      "payment_intent_changes_are_limited",
      "payment_intent_starts_pending",
      "payment_webhook_event_changes_are_limited",
      "payment_webhook_rejection_delete_only_when_old",
    ]);
    assert.ok(!/security definer/i.test(CODE));
  });

  it("payment_intents has every planned column", () => {
    const table = tableOf("payment_intents");
    for (const column of [
      "id uuid primary key",
      "reference text not null",
      "household_id uuid not null references public.households (id)",
      "created_by uuid not null references public.customers (id)",
      "amount_kobo bigint not null",
      "currency text not null default 'NGN'",
      "status text not null default 'pending'",
      "held_reason text,",
      "gateway_payment_id text,",
      "transaction_id uuid references public.transactions (id)",
      "ledger_key text generated always as ('pay:' || reference) stored",
      "created_at timestamptz not null default now()",
      "succeeded_at timestamptz,",
      "failed_at timestamptz,",
      "abandoned_at timestamptz,",
      "held_at timestamptz,",
    ]) {
      assert.ok(table.includes(column), column);
    }
  });

  it("payment_intents has the planned rules", () => {
    const table = tableOf("payment_intents");
    for (const rule of [
      "unique (reference)",
      `check (reference ~ '^fp_${CROCKFORD}{26}$')`,
      "unique (ledger_key)",
      "check (amount_kobo > 0)",
      "check (currency = 'NGN')",
      "check (status in ('pending', 'succeeded', 'failed', 'abandoned', 'held'))",
      "check (held_reason is null or held_reason in ('ceiling', 'writes_off', 'amount_mismatch'))",
      "check (status <> 'held' or (held_reason is not null and held_at is not null))",
      "check ((status = 'succeeded') = (transaction_id is not null))",
      "check ((status = 'succeeded') = (succeeded_at is not null))",
    ]) {
      assert.ok(table.includes(rule), rule);
    }
  });

  it("the member who starts a payment must belong to its household, and it starts pending", () => {
    const body = bodyOf("payment_intent_starts_pending");
    assert.match(body, /m\.household_id = new\.household_id/);
    assert.match(body, /m\.customer_id = new\.created_by/);
    assert.match(body, /new\.status <> 'pending'/);
    assert.match(CODE, /create trigger payment_intents_starts_pending\s+before insert on public\.payment_intents/);
  });

  it("the status may move only along the planned arrows", () => {
    const body = bodyOf("payment_intent_changes_are_limited");
    assert.match(body, /old\.status = 'pending'\s+and new\.status in \('succeeded', 'failed', 'abandoned', 'held'\)/);
    assert.match(body, /old\.status = 'abandoned' and new\.status in \('succeeded', 'held', 'failed'\)/);
    assert.match(body, /old\.status = 'failed'\s+and new\.status in \('succeeded', 'held'\)/);
    assert.match(body, /old\.status = 'held'\s+and new\.status = 'succeeded'/);
    assert.ok(!/old\.status = 'succeeded'/.test(body), "success must be final");
    assert.match(body, /t\.idempotency_key = 'pay:' \|\| new\.reference/);
    assert.match(body, /t\.household_id = new\.household_id/);
  });

  it("no BEFORE trigger on payment_intents reads new.ledger_key", () => {
    // ledger_key is a stored generated column. Postgres computes it only
    // after the BEFORE triggers have run, so new.ledger_key is null inside
    // them, and any check against it would refuse every genuine booking.
    // These triggers must work the key out themselves, as 'pay:' ||
    // new.reference (the reference never changes, so it is the same value).
    for (const name of ["payment_intent_changes_are_limited", "payment_intent_starts_pending"]) {
      assert.ok(!/new\.ledger_key/.test(bodyOf(name)), `${name} reads new.ledger_key`);
    }
  });

  it("webhook events: a unique event id, the two types, one change of outcome", () => {
    const table = tableOf("payment_webhook_events");
    assert.ok(table.includes("unique (event_id)"));
    assert.ok(table.includes(`check (event_id ~ '^evt_${CROCKFORD}{26}$')`));
    assert.ok(table.includes("check (type in ('payment.succeeded', 'payment.failed'))"));
    assert.ok(table.includes("check (outcome in ('received', 'settled', 'held', 'failed', 'ignored', 'unknown_reference'))"));
    const body = bodyOf("payment_webhook_event_changes_are_limited");
    assert.match(body, /if old\.outcome <> 'received' then/);
  });

  it("refused webhooks: fingerprint only, four reasons, cleared only after 7 days", () => {
    const table = tableOf("payment_webhook_rejections");
    assert.ok(table.includes("check (visitor_hash ~ '^[0-9a-f]{64}$')"));
    assert.ok(table.includes("check (reason in ('missing_signature', 'bad_signature', 'outside_window', 'malformed'))"));
    assert.match(bodyOf("payment_webhook_rejection_delete_only_when_old"), /interval '7 days'/);
  });

  it("the payment company's tables have their own ids and rules", () => {
    const payments = tableOf("gw_payments");
    assert.ok(payments.includes(`check (checkout_token ~ '^ct_${CROCKFORD}{26}$')`));
    assert.ok(payments.includes("unique (merchant_reference)"));
    assert.ok(payments.includes("check (expires_at = created_at + interval '30 minutes')"));
    assert.ok(payments.includes("check (status in ('pending', 'succeeded', 'failed', 'abandoned'))"));
    const events = tableOf("gw_events");
    assert.ok(events.includes("payment_id uuid not null references public.gw_payments (id)"));
    assert.ok(events.includes("unique (payment_id)"));
    assert.ok(events.includes("check (octet_length(body) between 2 and 10240)"));
    const deliveries = tableOf("gw_deliveries");
    assert.ok(deliveries.includes("event_id text not null references public.gw_events (id)"));
    assert.ok(deliveries.includes("check (result in ('delivered', 'http_error', 'no_answer'))"));
    assert.match(bodyOf("gw_payment_changes_are_limited"), /now\(\) > old\.expires_at/);
  });

  it("no gw_ table links to the ledger, accounts, households, customers or FamilyFi's payments", () => {
    for (const name of GW_TABLES) {
      const table = tableOf(name);
      for (const reference of table.matchAll(/references public\.([a-z_]+)/g)) {
        assert.ok(reference[1].startsWith("gw_"), `${name} references ${reference[1]}`);
      }
      assert.ok(!/household|customer|transaction|account|entries|payment_intents/.test(table), name);
    }
    assert.ok(!/household|customer|transaction|account|entries|payment_intents/.test(bodyOf("gw_payment_changes_are_limited")));
  });

  it("no table can be deleted from or wiped, except old refusals", () => {
    for (const name of TABLES) {
      assert.match(CODE, new RegExp(`before truncate on public\\.${name}\\b`), `${name} truncate`);
    }
    for (const name of ["payment_intents", "payment_webhook_events", "gw_payments"]) {
      assert.match(CODE, new RegExp(`create trigger ${name}_no_delete\\s+before delete on public\\.${name}`), name);
    }
    for (const name of ["gw_events", "gw_deliveries"]) {
      assert.match(CODE, new RegExp(`before update or delete on public\\.${name}`), name);
    }
    assert.match(CODE, /create trigger payment_webhook_rejections_delete_only_when_old\s+before delete/);
  });

  it("Row Level Security is on for all six, with no policies", () => {
    for (const name of TABLES) {
      assert.match(CODE, new RegExp(`alter table public\\.${name} enable row level security;`), name);
    }
    assert.ok(!/create policy/i.test(CODE));
  });

  it("stores no card or personal payment details", () => {
    assert.ok(!/card|pan\b|cvv|expiry_month|account_number/i.test(CODE));
  });

  it("has no forbidden words and no em dashes", () => {
    for (const text of [SQL, GRANTS]) {
      assert.ok(!/fake/i.test(text), "forbidden word 1");
      assert.ok(!/demo/i.test(text), "forbidden word 2");
      assert.ok(!text.includes("—"), "em dash");
    }
  });
});

describe("the payment tables grants", () => {
  it("every table is taken from public, anon and authenticated, then from service_role", () => {
    for (const name of TABLES) {
      assert.match(GRANTS_CODE, new RegExp(`revoke all on table public\\.${name} from public, anon, authenticated;`), name);
      assert.match(GRANTS_CODE, new RegExp(`revoke all on table public\\.${name} from service_role;`), name);
    }
  });

  it("service_role gets only what each table allows, and never delete or truncate", () => {
    for (const name of ["payment_intents", "payment_webhook_events", "gw_payments"]) {
      assert.match(GRANTS_CODE, new RegExp(`grant select, insert, update on table public\\.${name} to service_role;`), name);
    }
    for (const name of ["payment_webhook_rejections", "gw_events", "gw_deliveries"]) {
      assert.match(GRANTS_CODE, new RegExp(`grant select, insert on table public\\.${name} to service_role;`), name);
    }
    assert.ok(!/grant[^;]*(delete|truncate|all)/i.test(GRANTS_CODE));
    assert.ok(!/to (anon|authenticated|public)/.test(GRANTS_CODE));
  });

  it("the row counters and rule functions are taken from public, anon and authenticated", () => {
    for (const sequence of ["payment_webhook_events_id_seq", "payment_webhook_rejections_id_seq", "gw_deliveries_id_seq"]) {
      assert.match(GRANTS_CODE, new RegExp(`revoke all on sequence public\\.${sequence} from public, anon, authenticated;`), sequence);
    }
    for (const name of [
      "payment_intent_starts_pending",
      "payment_intent_changes_are_limited",
      "payment_webhook_event_changes_are_limited",
      "payment_webhook_rejection_delete_only_when_old",
      "gw_payment_changes_are_limited",
    ]) {
      assert.match(GRANTS_CODE, new RegExp(`revoke execute on function public\\.${name}\\(\\)\\s+from public, anon, authenticated;`), name);
    }
  });
});
