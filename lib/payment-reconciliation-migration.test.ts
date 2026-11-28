// Source checks on the Slice 7 reconciliation migration and its grants, in
// the same style as the other migration checks.
//
// Run with:  npm test
//
// This does not run the SQL. It reads the files and fails if a rule the
// plan depends on has gone missing.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (path: string) => readFileSync(new URL(`../supabase/${path}`, import.meta.url), "utf8");
const SQL = read("migrations/20261128130000_payment_reconciliation.sql");
const GRANTS = read("migrations/20261128130100_payment_reconciliation_grants.sql");
const TESTS = read("tests/payment_tests.sql");
const stripComments = (text: string) => text.replace(/--.*$/gm, "");
const CODE = stripComments(SQL);
const GRANTS_CODE = stripComments(GRANTS);
const flat = (text: string) => text.replace(/\s+/g, " ").replace(/\( /g, "(").replace(/ \)/g, ")");

const KINDS = [
  "paid_not_booked",
  "booked_not_paid",
  "amount_mismatch",
  "duplicate_booking",
  "long_pending",
  "late_success",
  "success_after_failure",
  "failure_after_success",
  "unknown_reference",
  "untraced_add_money",
  "message_not_finished",
];

describe("the reconciliation migration", () => {
  it("creates exactly the view and the totals function, and changes nothing else", () => {
    const views = [...CODE.matchAll(/create view public\.([a-z_]+)/g)].map((m) => m[1]);
    const functions = [...CODE.matchAll(/create function public\.([a-z_]+)\(/g)].map((m) => m[1]);
    assert.deepEqual(views, ["reconciliation_exceptions"]);
    assert.deepEqual(functions, ["reconciliation_totals"]);
    assert.ok(!/create or replace|alter (function|table|view)|drop |create table|create trigger/i.test(CODE));
  });

  it("only reads: no insert, update, delete, truncate, merge or copy", () => {
    assert.ok(!/\b(insert|update|delete|truncate|merge|copy)\b/i.test(CODE));
    assert.ok(!/for update/i.test(CODE));
  });

  it("touches no gw_ table", () => {
    assert.ok(!/\bgw_/.test(CODE));
  });

  it("writes every table and function as public.<name>", () => {
    const withoutText = CODE.replace(/'(?:[^']|'')*'/g, "''").replace(/is distinct from/g, "");
    for (const match of withoutText.matchAll(/\b(from|join)\s+([a-z_."]+)/gi)) {
      const target = match[2];
      if (/^(wallet_in|said_succeeded)$/.test(target)) continue; // the view's own steps
      assert.ok(target.startsWith("public."), `${match[1]} ${target}`);
    }
  });

  it("lists all eleven kinds, each once as a kind", () => {
    for (const kind of KINDS) {
      assert.ok(new RegExp(`select '${kind}'`).test(CODE), kind);
    }
    const listed = [...CODE.matchAll(/select '([a-z_]+)'/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(listed)].sort(), [...KINDS].sort());
  });

  it("gives the plan's columns and no names or makers", () => {
    assert.match(CODE, /as kind,\s+p\.reference,\s+p\.household_id,\s+p\.amount_kobo,\s+now\(\) - coalesce\(p\.held_at, p\.created_at\) as age,/);
    assert.match(CODE, /end as note/);
    const view = CODE.slice(CODE.indexOf("create view"), CODE.indexOf("create function"));
    assert.ok(!/full_name|created_by|customers|nin|bvn|phone/.test(view));
  });

  it("long_pending uses the plan's 1 hour", () => {
    assert.match(CODE, /p\.status = 'pending'\s+and p\.created_at < now\(\) - interval '1 hour'/);
  });

  it("legacy postings are keyed add- or seed-, and untraced ones are none of pay:, add- and seed-", () => {
    assert.match(CODE, /not like 'pay:%'\s+and w\.idempotency_key not like 'add-%'\s+and w\.idempotency_key not like 'seed-%'/);
    assert.match(CODE, /\(t\.idempotency_key like 'add-%' or t\.idempotency_key like 'seed-%'\)/);
  });

  it("the view runs with the caller's rights", () => {
    assert.match(CODE, /create view public\.reconciliation_exceptions\s+with \(security_invoker = true\)/);
  });

  it("reconciliation_totals takes a day, uses Lagos days, and gives the plan's fields", () => {
    assert.match(CODE, /create function public\.reconciliation_totals\(p_day date\)\s+returns jsonb/);
    assert.match(CODE, /p_day::timestamp at time zone 'Africa\/Lagos'/);
    assert.match(CODE, /\(p_day \+ 1\)::timestamp at time zone 'Africa\/Lagos'/);
    for (const field of ["day", "ledger_sum", "booked_from_payments", "payments_succeeded", "difference", "by_status", "legacy_add_money"]) {
      assert.match(CODE, new RegExp(`'${field}', `), field);
    }
    assert.match(CODE, /'difference', v_succeeded - v_booked/);
    assert.match(CODE, /set search_path = ''/);
    assert.ok(!/security definer/.test(CODE), "not security definer");
  });

  it("counts each status by its own time column", () => {
    for (const [status, column] of [
      ["pending", "created_at"],
      ["succeeded", "succeeded_at"],
      ["failed", "failed_at"],
      ["abandoned", "abandoned_at"],
      ["held", "held_at"],
    ]) {
      assert.match(CODE, new RegExp(`when '${status}' then p\\.${column}`), status);
    }
  });

  it("has no forbidden words, no em dashes and no single-dollar blocks", () => {
    for (const text of [SQL, GRANTS]) {
      assert.ok(!/fake/i.test(text), "forbidden word 1");
      assert.ok(!/demo/i.test(text), "forbidden word 2");
      assert.ok(!text.includes("—"), "em dash");
      // A body opened with "as $" or "do $", or closed with "end $;"
      // (one dollar sign), makes Postgres reject the whole file.
      assert.ok(!/\b(as|do|end) \$(?!\$)/.test(text), "single dollar sign");
    }
  });
});

describe("the reconciliation grants", () => {
  const grants = flat(GRANTS_CODE);

  it("takes the view from public, anon, authenticated and service_role", () => {
    assert.ok(grants.includes("revoke all on public.reconciliation_exceptions from public, anon, authenticated, service_role;"));
  });

  it("takes the function from public, anon, authenticated and service_role, with its exact type", () => {
    assert.ok(grants.includes("revoke execute on function public.reconciliation_totals(date) from public, anon, authenticated, service_role;"));
  });

  it("grants nothing to anyone", () => {
    assert.ok(!/\bgrant\b/i.test(GRANTS_CODE));
  });
});

describe("the real-database checks for reconciliation", () => {
  it("cover the view's kinds and the totals", () => {
    for (const name of [
      "30. reconciliation: a held payment appears",
      "31. reconciliation: a stale pending payment appears as long_pending",
      "32. reconciliation: a cleanly booked payment does not appear",
      "33. totals: booked payments give difference 0",
      "34. reconciliation: a bank-to-wallet posting without a payment appears as untraced_add_money",
      "35. reconciliation: a legacy add- posting is counted as legacy_add_money",
      "36. reconciliation: the out-of-order cases and the unknown reference appear",
      "37. reconciliation: no message is left unfinished",
      "38. reconciliation: a seed- posting is counted as legacy_add_money, not listed as untraced_add_money",
      "39. reconciliation: a pay: posting with no payment appears as booked_not_paid",
    ]) {
      assert.ok(TESTS.includes(name), name);
    }
  });

  it("the check that breaks the totals on purpose is the last to read them", () => {
    // Check 39 posts a 'pay:' booking with no payment, so the day's totals
    // are wrong after it. Every later check must leave the totals alone.
    const breaking = TESTS.indexOf("perform pg_temp.record('39. ");
    assert.ok(breaking !== -1, "check 39 is there");
    const afterwards = TESTS.slice(TESTS.indexOf("end $$;", breaking));
    assert.ok(!afterwards.includes("reconciliation_totals"), "no later check reads the totals");
    assert.ok(!afterwards.includes("reconciliation_exceptions"), "no later check reads the view");
  });

  it("the report expects 60 tests (the step 8a checks are 48 to 60)", () => {
    assert.match(TESTS, /% recorded, 60 expected\)/);
    assert.match(TESTS, /v_total = 60 then/);
  });
});
