// Tests for the payment flow page (internal), /ops/payments: the admin
// key, the cookie, the wrong-key limit, the data reader, the migration and
// its grants, the SQL test file, and the page.
//
// No database and no browser are used: the database is a stand-in, and the
// keys here are made up for these tests.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import type { Rpc, RpcAnswer } from "./auth-db-core.ts";
import {
  ageText,
  keyMatches,
  makeOpsCookie,
  OPS_LIMITS,
  OPS_TEXT,
  opsCookieIsValid,
  opsCookieOptions,
  opsKeyAttemptCall,
  opsPaymentFlowCall,
  readOpsFlow,
  readOpsKey,
  runOpsSignIn,
  type KeyAttemptResult,
} from "./ops-core.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const code = (text: string) => text.replace(/^\s*\/\/.*$/gm, "");

const KEY = "a".repeat(64);
const OTHER_KEY = "b".repeat(64);
const VISITOR = "c".repeat(64);
const NOW = Date.UTC(2026, 11, 14, 12, 0, 0);

function rpcAnswering(answer: RpcAnswer | (() => never)) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const rpc: Rpc = async (name, args) => {
    calls.push({ name, args });
    if (typeof answer === "function") {
      return answer();
    }
    return answer;
  };
  return { rpc, calls };
}

const form = (values: Record<string, string>) => ({ get: (name: string) => values[name] ?? null });

describe("the approved words", () => {
  it("are these", () => {
    assert.deepEqual(OPS_TEXT, {
      title: "Payment flow (internal)",
      notSetUp: "This page is not set up.",
      label: "Admin key",
      button: "Open",
      wrong: "That key is not right.",
      locked: "Too many tries. Please wait 15 minutes.",
      failed: "We could not load this right now. Please try again.",
      payments: "Payments (latest 50)",
      refusals: "Webhook refusals (last 24 hours)",
      totals: "Today's reconciliation",
      exceptions: "Exceptions",
      none: "None.",
      signOut: "Sign out",
    });
    assert.deepEqual(OPS_LIMITS, { maxWrong: 5, windowMinutes: 15, cookieMinutes: 30, payments: 50 });
  });

  it("no em dashes, and no fake or demo", () => {
    for (const path of [
      "lib/ops-core.ts",
      "lib/ops.ts",
      "app/ops/payments/page.tsx",
      "app/ops/payments/key-form.tsx",
      "app/ops/payments/actions.ts",
      "app/ops/payments/page.module.css",
      "supabase/migrations/20261214190000_ops_payment_flow.sql",
      "supabase/migrations/20261214190100_ops_payment_flow_grants.sql",
      "supabase/tests/ops_payment_flow_tests.sql",
    ]) {
      assert.doesNotMatch(read(path), /—|\bfake\b|\bdemo\b/i, path);
    }
  });
});

describe("the admin key", () => {
  it("must be 64 hexadecimal characters, or the page is closed", () => {
    assert.equal(readOpsKey(KEY), KEY);
    for (const bad of [undefined, "", "abc", "g".repeat(64), KEY + "a"]) {
      assert.equal(readOpsKey(bad), null, String(bad));
    }
  });

  it("is compared in constant time, through hashes of both", () => {
    assert.equal(keyMatches(KEY, KEY), true);
    assert.equal(keyMatches(` ${KEY} `, KEY), true);
    assert.equal(keyMatches(OTHER_KEY, KEY), false);
    assert.equal(keyMatches("", KEY), false);
    assert.equal(keyMatches(null, KEY), false);
    assert.equal(keyMatches("a".repeat(300), KEY), false);
    const source = code(read("lib/ops-core.ts"));
    assert.match(source, /return timingSafeEqual\(a, b\);/);
    assert.doesNotMatch(source, /typed\.trim\(\) === key|typed === key/);
  });
});

describe("the cookie", () => {
  it("lasts 30 minutes, signed with the admin key", () => {
    const value = makeOpsCookie(KEY, NOW);
    assert.match(value, /^\d{13}\.[0-9a-f]{64}$/);
    assert.equal(opsCookieIsValid(value, KEY, NOW), true);
    assert.equal(opsCookieIsValid(value, KEY, NOW + 29 * 60_000), true);
    assert.equal(opsCookieIsValid(value, KEY, NOW + 30 * 60_000), false);
  });

  it("a cookie from another key, a changed time or signature, or nonsense is refused", () => {
    const value = makeOpsCookie(KEY, NOW);
    const [time, signature] = value.split(".");
    assert.equal(opsCookieIsValid(value, OTHER_KEY, NOW), false);
    assert.equal(opsCookieIsValid(`${Number(time) + 60_000}.${signature}`, KEY, NOW), false);
    assert.equal(opsCookieIsValid(`${time}.${"0".repeat(64)}`, KEY, NOW), false);
    for (const bad of [undefined, "", "x", `${time}`, `${time}.${signature}x`]) {
      assert.equal(opsCookieIsValid(bad, KEY, NOW), false, String(bad));
    }
  });

  it("an end time further away than 30 minutes is refused, even if signed", () => {
    // Made as if 10 minutes from now: it would end 40 minutes away.
    assert.equal(opsCookieIsValid(makeOpsCookie(KEY, NOW + 10 * 60_000), KEY, NOW), false);
  });

  it("is HttpOnly, Secure, SameSite strict, for /ops only, for 30 minutes", () => {
    assert.deepEqual(opsCookieOptions(), { httpOnly: true, secure: true, sameSite: "strict", path: "/ops", maxAge: 1800 });
  });
});

describe("ops_key_attempt", () => {
  it("is called with the fingerprint, whether the key matched and the limits, never the key", async () => {
    const { rpc, calls } = rpcAnswering({ data: { status: "wrong" }, error: null, status: 200 });
    assert.equal(await opsKeyAttemptCall(VISITOR, false, rpc), "wrong");
    assert.deepEqual(calls, [
      { name: "ops_key_attempt", args: { p_visitor_hash: VISITOR, p_key_matched: false, p_max_wrong: 5, p_window_minutes: 15 } },
    ]);
  });

  it("reads every answer, and anything else is unknown", async () => {
    for (const status of ["open", "wrong", "locked"] as const) {
      assert.equal(await opsKeyAttemptCall(VISITOR, true, rpcAnswering({ data: { status }, error: null }).rpc), status);
    }
    assert.equal(await opsKeyAttemptCall(VISITOR, true, rpcAnswering({ data: { status: "yes" }, error: null }).rpc), "unknown");
    assert.equal(await opsKeyAttemptCall(VISITOR, true, rpcAnswering({ data: null, error: { message: "bad_request: x" } }).rpc), "unknown");
    const { rpc, calls } = rpcAnswering({ data: { status: "open" }, error: null });
    assert.equal(await opsKeyAttemptCall("short", true, rpc), "unknown");
    assert.equal(calls.length, 0);
  });
});

describe("the key form", () => {
  function deps(result: KeyAttemptResult, options: { key?: string | null; visitor?: string | null } = {}) {
    const seen: Array<[string, boolean]> = [];
    const cookies: string[] = [];
    return {
      seen,
      cookies,
      d: {
        opsKey: () => (options.key === undefined ? KEY : options.key),
        visitorHash: () => (options.visitor === undefined ? VISITOR : options.visitor),
        keyAttempt: async (visitor: string, matched: boolean) => (seen.push([visitor, matched]), result),
        setCookie: async (value: string) => {
          cookies.push(value);
        },
        now: () => NOW,
      },
    };
  }

  it("the right key, not locked: a signed cookie and no message", async () => {
    const s = deps("open");
    assert.deepEqual(await runOpsSignIn(form({ key: KEY }), s.d), { message: null });
    assert.deepEqual(s.seen, [[VISITOR, true]]);
    assert.equal(s.cookies.length, 1);
    assert.equal(opsCookieIsValid(s.cookies[0], KEY, NOW), true);
  });

  it("a wrong key: recorded, one sentence, no cookie", async () => {
    const s = deps("wrong");
    assert.deepEqual(await runOpsSignIn(form({ key: OTHER_KEY }), s.d), { message: OPS_TEXT.wrong });
    assert.deepEqual(s.seen, [[VISITOR, false]]);
    assert.equal(s.cookies.length, 0);
  });

  it("locked: refused even with the right key", async () => {
    const s = deps("locked");
    assert.deepEqual(await runOpsSignIn(form({ key: KEY }), s.d), { message: OPS_TEXT.locked });
    assert.equal(s.cookies.length, 0);
  });

  it("an 'open' answer for a wrong key never sets the cookie", async () => {
    const s = deps("open");
    assert.deepEqual(await runOpsSignIn(form({ key: OTHER_KEY }), s.d), { message: OPS_TEXT.failed });
    assert.equal(s.cookies.length, 0);
  });

  it("no admin key set: closed, and nothing is asked of the database", async () => {
    const s = deps("open", { key: null });
    assert.deepEqual(await runOpsSignIn(form({ key: KEY }), s.d), { message: OPS_TEXT.notSetUp });
    assert.equal(s.seen.length, 0);
  });

  it("no visitor key, or the database failing: the plain sentence", async () => {
    const noVisitor = deps("open", { visitor: null });
    assert.deepEqual(await runOpsSignIn(form({ key: KEY }), noVisitor.d), { message: OPS_TEXT.failed });
    assert.equal(noVisitor.seen.length, 0);
    assert.deepEqual(await runOpsSignIn(form({ key: KEY }), deps("unknown").d), { message: OPS_TEXT.failed });
  });

  it("never sends the key back", async () => {
    for (const result of ["open", "wrong", "locked", "unknown"] as const) {
      const state = await runOpsSignIn(form({ key: OTHER_KEY }), deps(result).d);
      assert.ok(!JSON.stringify(state).includes(OTHER_KEY));
    }
  });

  it("reads only the field 'key', and nothing logs", () => {
    const source = code(read("lib/ops-core.ts"));
    assert.deepEqual([...source.matchAll(/form\.get\("(\w+)"\)/g)].map((m) => m[1]), ["key"]);
    for (const path of ["lib/ops-core.ts", "lib/ops.ts", "app/ops/payments/actions.ts", "app/ops/payments/page.tsx"]) {
      assert.doesNotMatch(code(read(path)), /console\./, path);
    }
  });
});

const PAYMENT = {
  reference: "fp_9ZZZ0000000000000000000001",
  status: "succeeded",
  held_reason: null,
  amount_kobo: 250000,
  created_at: "2026-12-14T11:58:00Z",
  household_short: "d1000000",
  transaction_id: "d4000000-0000-4000-8000-000000000001",
  webhook_settled: true,
  gateway: {
    status: "succeeded",
    amount_kobo: 250000,
    created_at: "2026-12-14T11:58:10Z",
    expires_at: "2026-12-14T12:28:10Z",
    completed_at: "2026-12-14T11:58:40Z",
    events: [
      {
        event_id: "evt_9ZZZ0000000000000000000001",
        type: "payment.succeeded",
        created_at: "2026-12-14T11:58:40Z",
        deliveries: [
          { attempted_at: "2026-12-14T11:58:41Z", http_status: null, result: "no_answer" },
          { attempted_at: "2026-12-14T11:59:41Z", http_status: 200, result: "delivered" },
        ],
      },
    ],
  },
  webhooks: [{ event_id: "evt_9ZZZ0000000000000000000001", type: "payment.succeeded", outcome: "settled", received_at: "2026-12-14T11:59:41Z" }],
};

const FLOW = {
  generated_at: "2026-12-14T12:00:00Z",
  payments: [PAYMENT],
  refusals: { missing_signature: 0, bad_signature: 2, outside_window: 0, malformed: 1 },
  totals: {
    day: "2026-12-14",
    ledger_sum: 0,
    booked_from_payments: 250000,
    payments_succeeded: 250000,
    difference: 0,
    by_status: { pending: { count: 1, kobo: 75000 }, succeeded: { count: 1, kobo: 250000 }, failed: { count: 0, kobo: 0 }, abandoned: { count: 0, kobo: 0 }, held: { count: 0, kobo: 0 } },
    legacy_add_money: { count: 0, kobo: 0 },
    payments_out: { count: 0, kobo: 0 },
  },
  exceptions: [
    { kind: "paid_not_booked", reference: "fp_9ZZZ0000000000000000000003", household_short: "d1000000", amount_kobo: 50000, age_seconds: 130, note: "Paid but not booked: held, money movement was switched off." },
  ],
};

describe("reading the page's data", () => {
  it("copies each part field by field", () => {
    const flow = readOpsFlow(FLOW);
    assert.ok(flow !== null);
    assert.equal(flow.payments[0].reference, PAYMENT.reference);
    assert.equal(flow.payments[0].amountKobo, BigInt(250000));
    assert.equal(flow.payments[0].gateway?.events[0].deliveries[1].httpStatus, 200);
    assert.equal(flow.payments[0].webhooks[0].outcome, "settled");
    assert.deepEqual(flow.refusals, [
      { reason: "missing_signature", count: 0 },
      { reason: "bad_signature", count: 2 },
      { reason: "outside_window", count: 0 },
      { reason: "malformed", count: 1 },
    ]);
    assert.deepEqual(flow.totals[0], { label: "Day", value: "2026-12-14" });
    assert.deepEqual(flow.totals[2], { label: "Booked from payments", value: "₦2,500.00" });
    assert.deepEqual(flow.totals[5], { label: "pending: count, amount", value: "1, ₦750.00" });
    assert.equal(flow.exceptions[0].ageSeconds, 130);
  });

  it("drops anything extra, such as a name or a whole id", () => {
    const extra = {
      ...FLOW,
      payments: [{ ...PAYMENT, full_name: "Ada Okafor", phone: "00090009013", household_id: "d1000000-0000-4000-8000-000000000001" }],
    };
    const text = JSON.stringify(readOpsFlow(extra), (_k, v) => (typeof v === "bigint" ? v.toString() : v));
    assert.ok(!text.includes("Ada Okafor"));
    assert.ok(!text.includes("00090009013"));
    assert.ok(!text.includes("d1000000-0000-4000-8000-000000000001"));
  });

  it("anything not as expected gives null, and the page's plain sentence", () => {
    for (const bad of [
      null,
      [],
      { ...FLOW, payments: "x" },
      { ...FLOW, payments: [{ ...PAYMENT, reference: "Ada Okafor" }] },
      { ...FLOW, payments: [{ ...PAYMENT, household_short: "d1000000-0000-4000-8000-000000000001" }] },
      { ...FLOW, payments: [{ ...PAYMENT, amount_kobo: 1.5 }] },
      { ...FLOW, payments: Array(51).fill(PAYMENT) },
      { ...FLOW, refusals: { bad_signature: -1 } },
      { ...FLOW, exceptions: [{ ...FLOW.exceptions[0], note: "x".repeat(201) }] },
    ]) {
      assert.equal(readOpsFlow(bad), null);
    }
  });

  it("calls ops_payment_flow for the latest 50", async () => {
    const { rpc, calls } = rpcAnswering({ data: FLOW, error: null, status: 200 });
    assert.ok((await opsPaymentFlowCall(rpc)) !== null);
    assert.deepEqual(calls, [{ name: "ops_payment_flow", args: { p_limit: 50 } }]);
    assert.equal(await opsPaymentFlowCall(rpcAnswering({ data: null, error: { message: "x" } }).rpc), null);
  });

  it("ages read plainly", () => {
    assert.equal(ageText(45), "45 s");
    assert.equal(ageText(130), "2 min");
    assert.equal(ageText(3 * 3600 + 5 * 60), "3 h 5 min");
    assert.equal(ageText(3 * 86400), "3 d");
  });
});

describe("the migration", () => {
  const MIGRATION = read("supabase/migrations/20261214190000_ops_payment_flow.sql");
  const GRANTS = read("supabase/migrations/20261214190100_ops_payment_flow_grants.sql");
  const fn = (name: string) => {
    const start = MIGRATION.indexOf(`create function public.${name}(`);
    return MIGRATION.slice(start, MIGRATION.indexOf("\n$$;", start));
  };

  it("adds ops_key_failed to the kinds, keeping the others", () => {
    assert.match(MIGRATION, /check \(kind in \('sign_up', 'sign_in_failed', 'invite_failed', 'ops_key_failed'\)\);/);
  });

  it("ops_key_attempt counts under the visitor lock before it records, and never takes a key", () => {
    const body = fn("ops_key_attempt");
    assert.doesNotMatch(body, /p_key\b|p_key_hash|admin/i);
    const lock = body.indexOf("pg_advisory_xact_lock(42077, hashtext(p_visitor_hash))");
    const countAt = body.indexOf("select count(*) into v_count");
    const insert = body.indexOf("insert into public.auth_attempts");
    assert.ok(lock > 0 && lock < countAt && countAt < insert);
    assert.match(body, /if v_count >= p_max_wrong then\s+return jsonb_build_object\('status', 'locked'\);/);
  });

  it("the lock number is used nowhere else", () => {
    for (const file of ["20261214180000_add_a_pot.sql", "20261214160000_sign_in_with_pin.sql", "20261127130000_invite_functions.sql"]) {
      assert.doesNotMatch(read(`supabase/migrations/${file}`), /42077/, file);
    }
  });

  it("ops_payment_flow only reads, and returns no personal details", () => {
    const body = fn("ops_payment_flow");
    assert.match(body, /^create function public\.ops_payment_flow\(p_limit integer\)\nreturns jsonb\nlanguage plpgsql\nstable\nsecurity definer/);
    assert.doesNotMatch(body, /\b(insert|update|delete)\b/i);
    assert.doesNotMatch(body, /customers|full_name|phone|nin|bvn|test_email|access_code|checkout_token|\bbody\b|visitor_hash/i);
    assert.match(body, /'household_short', left\(p\.household_id::text, 8\)/);
    assert.match(body, /'household_short', left\(e\.household_id::text, 8\)/);
    assert.match(body, /where g\.merchant_reference = p\.reference/);
    assert.match(body, /p_limit < 1 or p_limit > 50/);
    assert.match(body, /'totals', public\.reconciliation_totals\(v_today\)/);
  });

  it("grants: the service role only", () => {
    for (const sig of ["public.ops_key_attempt(text, boolean, integer, integer)", "public.ops_payment_flow(integer)"]) {
      assert.ok(GRANTS.includes(`revoke execute on function ${sig}\n  from public, anon, authenticated;`), sig);
      assert.ok(GRANTS.includes(`grant execute on function ${sig}\n  to service_role;`), sig);
    }
  });
});

describe("the SQL test file", () => {
  const SQL = read("supabase/tests/ops_payment_flow_tests.sql");

  it("runs in one transaction and expects 24 results", () => {
    assert.match(SQL, /^begin;$/m);
    assert.match(SQL, /24 expected\)/);
    assert.match(SQL, /v_total = 24/);
    const names = [...SQL.matchAll(/(?:record|expect_refusal)\('(\d+[a-z]?)\. /g)].map((m) => m[1]);
    assert.deepEqual(names, ["1", "2", "3", "4", "5", "6", "7", "8a", "8b", "8c", "9", "10", "11", "12", "13", "14a", "14b", "14c", "15", "16a", "16b", "16c", "16d", "17"]);
    assert.doesNotMatch(SQL, /Adeyemi/);
  });
});

describe("the page and its actions", () => {
  const PAGE = code(read("app/ops/payments/page.tsx"));

  it("sits outside /app, is built fresh, and is not listed by search engines", () => {
    assert.match(PAGE, /await connection\(\);/);
    assert.match(PAGE, /robots: \{ index: false, follow: false \}/);
    assert.doesNotMatch(PAGE, /requirePin|getSession/);
  });

  it("is closed with no admin key, asks for the key without the cookie, and reads only after both", () => {
    const closed = PAGE.indexOf("if (getOpsKey() === null)");
    const gate = PAGE.indexOf("if (!(await opsSignedIn()))");
    const readAt = PAGE.indexOf("await readOpsPaymentFlow()");
    assert.ok(closed > 0 && closed < gate && gate < readAt);
  });

  it("the key box is a password box, and the actions never return the key", () => {
    assert.match(read("app/ops/payments/key-form.tsx"), /type="password"/);
    const actions = code(read("app/ops/payments/actions.ts"));
    assert.match(actions, /^"use server";/);
    assert.match(actions, /const state = await signInToOps\(form\);/);
  });

  it("OPS_ADMIN_KEY is listed in .env.example with no value", () => {
    assert.match(read(".env.example"), /^OPS_ADMIN_KEY=$/m);
  });
});
