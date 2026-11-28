// Source checks on the Slice 7 payment functions migration, its grants and
// its real-database test file, in the same style as the other migration
// checks.
//
// Run with:  npm test
//
// This does not run the SQL. It reads the files and fails if a rule the
// plan depends on has gone missing.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (path: string) => readFileSync(new URL(`../supabase/${path}`, import.meta.url), "utf8");
const SQL = read("migrations/20261128120000_payment_functions.sql");
const GRANTS = read("migrations/20261128120100_payment_functions_grants.sql");
const TESTS = read("tests/payment_tests.sql");
const stripComments = (text: string) => text.replace(/--.*$/gm, "");
const CODE = stripComments(SQL);
const GRANTS_CODE = stripComments(GRANTS);

const PUBLIC_FUNCTIONS = [
  "create_payment_intent",
  "attach_gateway_payment",
  "settle_payment",
  "release_held_payment",
  "expire_pending_payments",
];
const HELPERS = ["payment_household_balance", "payment_book_or_hold"];

// The arguments of one function, as [name, type] pairs.
function argumentsOf(name: string): Array<[string, string]> {
  const match = CODE.match(new RegExp(`create function public\\.${name}\\(([^)]*)\\)\\s*returns`));
  assert.ok(match, `${name} not found`);
  return match[1]
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => {
      const [argName, type] = part.split(/\s+/);
      return [argName, type];
    });
}

// The body of one function, from "create function" to its closing "$$;".
function bodyOf(name: string): string {
  const start = CODE.indexOf(`create function public.${name}(`);
  const end = CODE.indexOf("$$;", start);
  assert.ok(start !== -1 && end > start, `${name} body not found`);
  return CODE.slice(start, end);
}

describe("the payment functions migration", () => {
  it("creates exactly the five functions and the two helpers, and changes nothing else", () => {
    const created = [...CODE.matchAll(/create function public\.([a-z_]+)\(/g)].map((m) => m[1]).sort();
    assert.deepEqual(created, [...PUBLIC_FUNCTIONS, ...HELPERS].sort());
    assert.ok(!/create or replace|alter (function|table)|drop /i.test(CODE));
  });

  for (const name of [...PUBLIC_FUNCTIONS, ...HELPERS]) {
    it(`${name}: security definer with an empty search_path`, () => {
      assert.match(bodyOf(name), /security definer\s+set search_path = ''/);
    });

    it(`${name}: touches no gw_ table, and deletes nothing`, () => {
      const body = bodyOf(name);
      assert.ok(!/\bgw_/.test(body), "gw_ table");
      assert.ok(!/\bdelete\b|\btruncate\b/i.test(body), "delete");
    });

    it(`${name}: no limit number is written in`, () => {
      const body = bodyOf(name);
      assert.ok(!/200000000|100000000|\b20\b|1000000/.test(body), "a limit number");
      // The only number compared with directly is 0 or 1 (and the lock's).
      for (const match of body.matchAll(/[<>]=?\s*(\d+)/g)) {
        assert.ok(["0", "1"].includes(match[1]), `compared with ${match[1]}`);
      }
    });
  }

  it("no function takes a household id", () => {
    for (const name of [...PUBLIC_FUNCTIONS, "payment_book_or_hold"]) {
      assert.ok(!argumentsOf(name).some(([argName]) => /household/.test(argName)), name);
    }
  });

  it("create_payment_intent takes the person and the plan's numbers, in the plan's order", () => {
    assert.deepEqual(argumentsOf("create_payment_intent"), [
      ["p_customer_id", "uuid"],
      ["p_amount_kobo", "bigint"],
      ["p_reference", "text"],
      ["p_ceiling_kobo", "bigint"],
      ["p_max_per_payment_kobo", "bigint"],
      ["p_max_attempts_per_day", "integer"],
      ["p_max_pending", "integer"],
      ["p_expire_after_hours", "integer"],
    ]);
  });

  it("create_payment_intent first abandons only this household's stale pending payments, under the lock", () => {
    const body = bodyOf("create_payment_intent");
    const expiry = body.match(/update public\.payment_intents p\s+set status = 'abandoned',\s+abandoned_at = now\(\)\s+where p\.id in \(([\s\S]*?)\);/);
    assert.ok(expiry, "the expiry update");
    assert.match(expiry[1], /s\.household_id = v_household_id/);
    assert.match(expiry[1], /s\.status = 'pending'/);
    assert.match(expiry[1], /s\.created_at < now\(\) - make_interval\(hours => p_expire_after_hours\)/);
    assert.match(expiry[1], /for update skip locked/);
    assert.equal([...body.matchAll(/update public\.payment_intents/g)].length, 1, "one update");
    const lockAt = body.indexOf("pg_advisory_xact_lock(42073");
    const expiryAt = body.indexOf("set status = 'abandoned'");
    assert.ok(lockAt !== -1 && expiryAt > lockAt, "after the household lock");
    assert.ok(expiryAt < body.indexOf("limit_attempts"), "before the attempts count");
    assert.ok(expiryAt < body.indexOf("too_many_pending"), "before the pending count");
    assert.ok(expiryAt < body.indexOf("'ceiling: "), "before the ceiling");
  });

  it("no hours number is written into the SQL for the expiry", () => {
    for (const name of ["create_payment_intent", "expire_pending_payments"]) {
      const body = bodyOf(name);
      assert.ok(!/make_interval\(hours => \d/.test(body), name);
      // "24 hours" is allowed only as the attempt limit's window and its sentence.
      const withoutAttemptWindow = body
        .replace("interval '24 hours'", "")
        .replace("too many payments in the last 24 hours", "");
      assert.ok(!/\b(24|25|48)\b/.test(withoutAttemptWindow), `${name}: an hours number`);
    }
  });

  it("create_payment_intent raises the plan's refusals and counts pending payments in the ceiling", () => {
    const body = bodyOf("create_payment_intent");
    for (const code of ["bad_request", "not_member", "limit_attempts", "too_many_pending", "ceiling"]) {
      assert.match(body, new RegExp(`raise exception '${code}: `), code);
    }
    assert.match(body, /payment_household_balance\(v_household_id\) \+ v_pending_total \+ p_amount_kobo > p_ceiling_kobo/);
    assert.ok(body.indexOf("household_members") < body.indexOf("pg_advisory_xact_lock(42073"));
    assert.ok(body.indexOf("pg_advisory_xact_lock(42073") < body.indexOf("limit_attempts"));
  });

  it("attach_gateway_payment takes the plan's three arguments and checks the person's household", () => {
    assert.deepEqual(argumentsOf("attach_gateway_payment"), [
      ["p_customer_id", "uuid"],
      ["p_reference", "text"],
      ["p_gateway_payment_id", "text"],
    ]);
    const body = bodyOf("attach_gateway_payment");
    assert.match(body, /m\.customer_id = p_customer_id/);
    assert.match(body, /'status', 'unchanged'/);
    assert.match(body, /raise exception 'gateway_id_differs: /);
  });

  it("settle_payment takes the plan's arguments", () => {
    assert.deepEqual(argumentsOf("settle_payment"), [
      ["p_event_id", "text"],
      ["p_event_type", "text"],
      ["p_reference", "text"],
      ["p_amount_kobo", "bigint"],
      ["p_currency", "text"],
      ["p_writes_enabled", "boolean"],
      ["p_ceiling_kobo", "bigint"],
    ]);
  });

  it("settle_payment records the event first, then locks the row, then the household", () => {
    const body = bodyOf("settle_payment");
    const insertAt = body.indexOf("insert into public.payment_webhook_events");
    const rowLockAt = body.indexOf("for update");
    const householdLockAt = body.indexOf("pg_advisory_xact_lock(42073, hashtext(v_household_id::text))");
    assert.ok(insertAt !== -1 && rowLockAt > insertAt && householdLockAt > rowLockAt);
    assert.match(body, /on conflict \(event_id\) do nothing/);
    assert.match(body, /'status', 'duplicate'/);
    assert.match(body, /'status', 'unknown_reference'/);
  });

  it("settle_payment returns result words and never raises an outcome", () => {
    const body = bodyOf("settle_payment");
    const raised = [...body.matchAll(/raise exception '([a-z_]+):/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(raised)], ["bad_request"]);
    assert.match(body, /p_amount_kobo <> v_amount or p_currency <> v_currency/);
    assert.match(body, /held_reason = 'amount_mismatch'/);
  });

  it("the booking is built with 'pay:' || reference, never from ledger_key", () => {
    const body = bodyOf("payment_book_or_hold");
    assert.match(body, /'pay:' \|\| v_reference/);
    assert.match(body, /public\.post_transaction_by\(/);
    assert.match(body, /'Add money to the wallet'/);
    assert.match(body, /'amount_kobo', -v_amount\),\s+jsonb_build_object\('account_id', v_wallet_id, 'amount_kobo', v_amount\)/);
    assert.ok(!/ledger_key/.test(CODE), "no function reads ledger_key");
    assert.ok(!/new\./.test(CODE), "no function reads NEW");
    assert.ok(!/public\.post_transaction\(/.test(CODE), "never the old post_transaction");
  });

  it("the holds are in the plan's order: writes, then the ceiling", () => {
    const body = bodyOf("payment_book_or_hold");
    assert.ok(body.indexOf("'writes_off'") < body.indexOf("'ceiling'"));
    assert.ok(body.indexOf("'ceiling'") < body.indexOf("post_transaction_by"));
  });

  it("release_held_payment never books an amount mismatch, and returns words", () => {
    const body = bodyOf("release_held_payment");
    assert.match(body, /if v_reason = 'amount_mismatch' then\s+return jsonb_build_object\('status', 'held'\);/);
    assert.match(body, /'status', 'not_held'/);
    assert.match(body, /payment_book_or_hold\(/);
  });

  it("expire_pending_payments takes the hours as a number and gives back a count", () => {
    assert.deepEqual(argumentsOf("expire_pending_payments"), [["p_older_than_hours", "integer"]]);
    assert.match(bodyOf("expire_pending_payments"), /returns integer/);
    assert.match(bodyOf("expire_pending_payments"), /make_interval\(hours => p_older_than_hours\)/);
  });

  it("has no forbidden words and no em dashes", () => {
    for (const text of [SQL, GRANTS, TESTS]) {
      assert.ok(!/fake/i.test(text), "forbidden word 1");
      assert.ok(!/demo/i.test(text), "forbidden word 2");
      assert.ok(!text.includes("—"), "em dash");
    }
  });
});

describe("the payment functions grants", () => {
  const flat = GRANTS_CODE.replace(/\s+/g, " ").replace(/\( /g, "(").replace(/ \)/g, ")");

  for (const name of PUBLIC_FUNCTIONS) {
    it(`${name}: revoked from public, anon and authenticated, granted to service_role, with its exact types`, () => {
      const signature = `public.${name}(${argumentsOf(name).map(([, type]) => type).join(", ")})`;
      assert.ok(flat.includes(`revoke execute on function ${signature} from public, anon, authenticated;`), signature);
      assert.ok(flat.includes(`grant execute on function ${signature} to service_role;`), signature);
    });
  }

  it("never grants to anon, authenticated or public", () => {
    assert.ok(!/grant[^;]*to[^;]*(anon|authenticated|public)/i.test(GRANTS_CODE));
    const granted = [...GRANTS_CODE.matchAll(/grant execute on function public\.([a-z_]+)\(/g)].map((m) => m[1]);
    assert.deepEqual(granted, PUBLIC_FUNCTIONS);
  });

  it("the helpers are taken from everyone, service_role included", () => {
    for (const name of HELPERS) {
      const signature = `public.${name}(${argumentsOf(name).map(([, type]) => type).join(", ")})`;
      assert.ok(flat.includes(`revoke execute on function ${signature} from public, anon, authenticated, service_role;`), signature);
    }
  });
});

describe("the real-database test file", () => {
  it("runs in one transaction and ends with the report that throws everything away", () => {
    assert.match(TESTS, /^begin;$/m);
    assert.match(TESTS, /raise exception E'TEST REPORT: %/);
    assert.match(TESTS, /29 expected/);
    assert.match(TESTS, /v_total = 29 then/);
  });

  it("numbers its 29 tests 1 to 29", () => {
    const numbers = [...TESTS.matchAll(/'(\d+)\. [a-z]/g)].map((m) => Number(m[1]));
    assert.deepEqual([...new Set(numbers)].sort((a, b) => a - b), Array.from({ length: 29 }, (_, i) => i + 1));
  });

  // A block opened with "do $" or closed with "end $;" (one dollar sign)
  // makes Postgres reject the whole file. It slipped in once, when a
  // JavaScript replace turned "$$" into "$".
  it("every do block opens with do $$ and closes with end $$;", () => {
    for (const [name, text] of [["payment_tests.sql", TESTS], ["ledger_tests.sql", read("tests/ledger_tests.sql")]]) {
      assert.ok(!/\bdo \$(?!\$)/.test(text), `${name}: do $ without a second dollar sign`);
      assert.ok(!/\bend \$(?!\$)/.test(text), `${name}: end $ without a second dollar sign`);
    }
  });

  it("passes the expiry hours to every create_payment_intent call", () => {
    const calls = [...TESTS.matchAll(/create_payment_intent\(([^)]*\))?[^)]*\)/g)].map((m) => m[0]);
    assert.ok(calls.length >= 15, `${calls.length} calls`);
    for (const call of calls) assert.ok(/, 24\)$/.test(call.replace(/\s+/g, " ")), call);
  });

  it("checks the stale-payment expiry inside create_payment_intent", () => {
    for (const name of [
      "26. create: a stale pending payment is abandoned first",
      "27. create: a fresh pending payment still counts",
      "28. create: another household''s stale payment is untouched",
      "29. create: the expiry and the new payment are one save",
    ]) {
      assert.ok(TESTS.includes(name), name);
    }
  });
});
