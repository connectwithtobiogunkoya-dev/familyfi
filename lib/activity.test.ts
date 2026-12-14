// Tests for notifications (the bell's list) and the Monthly review on
// Home: the sentences, the readers, the pie's shapes, the migration, its
// grants and its SQL test file, and how Home and the bell use them.
//
// No database is used: the database is a stand-in.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import type { Rpc, RpcAnswer } from "./auth-db-core.ts";
import { monthReviewCall, piePaths, PURPOSE_COLOUR, readMonthReview, REVIEW_TEXT, wholePercents } from "./month-review-core.ts";
import { markOpenedCall, NOTIFY_TEXT, notificationsCall, readNotifications } from "./notifications-core.ts";
import { PALETTE, PALETTE_DARK } from "./palette.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const code = (text: string) => text.replace(/^\s*\/\/.*$/gm, "");

const CUSTOMER = "c1000000-0000-4000-8000-000000000001";
const ID = (n: number) => `d${n}000000-0000-4000-8000-000000000001`;

function rpcAnswering(answer: RpcAnswer) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const rpc: Rpc = async (name, args) => {
    calls.push({ name, args });
    return answer;
  };
  return { rpc, calls };
}

const AT = "2026-12-14T11:00:00+00:00";
const EVENTS = [
  { kind: "money_added", key: `money_added:${ID(1)}`, at: AT, amount_kobo: 250000 },
  { kind: "payment_sent", key: `payment_sent:${ID(2)}`, at: AT, amount_kobo: 5000000, purpose: "rent" },
  { kind: "money_moved", key: `money_moved:${ID(3)}`, at: AT, amount_kobo: 1000000, from_name: "Family Wallet", to_name: "Rent" },
  { kind: "partner_joined", key: `partner_joined:${ID(4)}`, at: AT, name: "Tunde Okafor" },
  { kind: "pot_added", key: `pot_added:${ID(5)}`, at: AT, name: "Holiday" },
];

describe("notifications", () => {
  it("the approved words", () => {
    assert.equal(NOTIFY_TEXT.title, "Notifications");
    assert.equal(NOTIFY_TEXT.empty, "No notifications yet.");
    assert.equal(NOTIFY_TEXT.failed, "We could not load this right now. Please try again.");
  });

  it("each kind of event is one approved sentence, with its Lagos time", () => {
    const read = readNotifications({ events: EVENTS, has_new: true, last_opened_at: null });
    assert.ok(read !== null);
    assert.deepEqual(
      read.items.map((i) => i.text),
      [
        "Money added: ₦2,500.00",
        "Payment sent: Rent, ₦50,000.00",
        "Money moved: ₦10,000.00 from Family Wallet to Rent",
        "Tunde Okafor joined the household.",
        "Pot added: Holiday",
      ],
    );
    assert.equal(read.items[0].when, "14 December 2026, 12:00");
    assert.equal(read.hasNew, true);
  });

  it("anything not as expected gives null, and the bell's plain sentence", () => {
    for (const bad of [
      null,
      { events: EVENTS },
      { events: [{ ...EVENTS[0], kind: "money_taken" }], has_new: false },
      { events: [{ ...EVENTS[1], purpose: "holiday" }], has_new: false },
      { events: [{ ...EVENTS[0], amount_kobo: 1.5 }], has_new: false },
      { events: [{ ...EVENTS[0], key: "x" }], has_new: false },
      { events: [{ ...EVENTS[0], at: "soon" }], has_new: false },
      { events: Array(21).fill(EVENTS[0]), has_new: false },
    ]) {
      assert.equal(readNotifications(bad), null, JSON.stringify(bad).slice(0, 60));
    }
  });

  it("asks for the last 20 for the person, and records an open", async () => {
    const list = rpcAnswering({ data: { events: [], has_new: false, last_opened_at: null }, error: null });
    assert.deepEqual(await notificationsCall(CUSTOMER, list.rpc), { items: [], hasNew: false });
    assert.deepEqual(list.calls, [{ name: "household_notifications", args: { p_customer_id: CUSTOMER, p_limit: 20 } }]);
    const mark = rpcAnswering({ data: { opened_at: AT }, error: null });
    assert.equal(await markOpenedCall(CUSTOMER, mark.rpc), true);
    assert.deepEqual(mark.calls, [{ name: "mark_notifications_opened", args: { p_customer_id: CUSTOMER } }]);
    assert.equal(await markOpenedCall(CUSTOMER, rpcAnswering({ data: null, error: { message: "x" } }).rpc), false);
  });

  it("the bell shows the dot only when something is new, and opening records it through its action", () => {
    const bell = code(read("app/app/notifications-bell.tsx"));
    assert.match(bell, /\{hasNew \? <span className=\{styles\.bellDot\} aria-hidden="true" \/> : null\}/);
    assert.match(bell, /aria-label=\{hasNew \? NOTIFY_TEXT\.labelNew : NOTIFY_TEXT\.label\}/);
    assert.match(bell, /if \(opening && hasNew\) \{\s*setHasNew\(false\);\s*startTransition\(\(\) => markNotificationsOpenedAction\(\)\);/);
    const action = code(read("app/app/notifications/actions.ts"));
    assert.match(action, /^"use server";/);
    assert.match(action, /await markNotificationsOpened\(person\.customerId\);/);
    assert.doesNotMatch(action, /form|household_id|householdId/);
  });
});

const REVIEW = {
  month: "2026-12-01",
  spent: [
    { purpose: "groceries", kobo: 7500000 },
    { purpose: "rent", kobo: 5000000 },
    { purpose: "giving", kobo: 2500000 },
  ],
  spent_kobo: 15000000,
  money_in_kobo: 25000000,
  money_moved_kobo: 1000000,
};

describe("the Monthly review", () => {
  it("the approved words", () => {
    assert.deepEqual(
      [REVIEW_TEXT.heading, REVIEW_TEXT.chartLabel, REVIEW_TEXT.empty, REVIEW_TEXT.moneyIn, REVIEW_TEXT.moneyMoved],
      ["This month", "Money sent out by purpose", "No spending yet this month.", "Money in", "Money moved"],
    );
  });

  it("slices in the fixed purpose order; the list largest first; shares add up to 100", () => {
    const review = readMonthReview(REVIEW);
    assert.ok(review !== null);
    assert.equal(review.monthLabel, "December 2026");
    assert.deepEqual(review.slices.map((s) => s.purpose), ["rent", "groceries", "giving"]);
    assert.deepEqual(
      review.byAmount.map((s) => s.text),
      ["Groceries: 50%, ₦75,000.00", "Rent: 33%, ₦50,000.00", "Giving: 17%, ₦25,000.00"],
    );
    assert.equal(review.moneyIn, "₦250,000.00");
    assert.equal(review.moneyMoved, "₦10,000.00");
  });

  it("whole shares always add up to 100", () => {
    assert.deepEqual(wholePercents([BigInt(1), BigInt(1), BigInt(1)]), [34, 33, 33]);
    assert.deepEqual(wholePercents([BigInt(999), BigInt(1)]), [100, 0]);
    assert.deepEqual(wholePercents([BigInt(0)]), [0]);
  });

  it("an empty month has no slices", () => {
    const review = readMonthReview({ ...REVIEW, spent: [], spent_kobo: 0 });
    assert.ok(review !== null);
    assert.equal(review.slices.length, 0);
  });

  it("anything not as expected gives null", () => {
    for (const bad of [
      null,
      { ...REVIEW, month: "2026-12-14" },
      { ...REVIEW, spent: [{ purpose: "holiday", kobo: 1 }] },
      { ...REVIEW, spent: [{ purpose: "rent", kobo: 0 }] },
      { ...REVIEW, spent: [{ purpose: "rent", kobo: 1 }, { purpose: "rent", kobo: 2 }] },
      { ...REVIEW, money_in_kobo: -1 },
    ]) {
      assert.equal(readMonthReview(bad), null);
    }
  });

  it("asks for the Lagos day's month, for the person", async () => {
    const { rpc, calls } = rpcAnswering({ data: REVIEW, error: null });
    assert.ok((await monthReviewCall(CUSTOMER, "2026-12-14", rpc)) !== null);
    assert.deepEqual(calls, [{ name: "household_month_review", args: { p_customer_id: CUSTOMER, p_month: "2026-12-14" } }]);
  });

  it("the pie: one path a slice, a whole circle for one slice, clockwise from the top", () => {
    const paths = piePaths([{ kobo: BigInt(1) }, { kobo: BigInt(1) }]);
    assert.equal(paths[0].d, "M 50 50 L 50.000 2.000 A 48 48 0 0 1 50.000 98.000 Z");
    assert.deepEqual(piePaths([{ kobo: BigInt(5) }]), [{ d: null }]);
    const large = piePaths([{ kobo: BigInt(3) }, { kobo: BigInt(1) }]);
    assert.match(large[0].d ?? "", / 0 1 1 /);
  });

  it("each purpose has its own chart colour in both themes, and the page draws no package", () => {
    assert.deepEqual(Object.values(PURPOSE_COLOUR), [
      "var(--ff-chart-rent)",
      "var(--ff-chart-school-fees)",
      "var(--ff-chart-groceries)",
      "var(--ff-chart-utility)",
      "var(--ff-chart-giving)",
    ]);
    for (const name of ["chartRent", "chartSchoolFees", "chartGroceries", "chartUtility", "chartGiving"] as const) {
      assert.match(PALETTE[name], /^#[0-9A-F]{6}$/);
      assert.match(PALETTE_DARK[name], /^#[0-9A-F]{6}$/);
    }
    const section = read("app/app/month-review.tsx");
    assert.match(section, /<svg className=\{styles\.pie\} viewBox="0 0 100 100" aria-hidden="true" focusable="false">/);
    assert.doesNotMatch(section, /from "(?!\.\.?\/)/);
    assert.match(read("app/app/month-review.module.css"), /\.slice \{\s*stroke: var\(--ff-card\);\s*stroke-width: 2px;/);
  });

  it("Home reads both for the person from the session, after requirePin, and shows the review after the pots", () => {
    const home = code(read("app/app/page.tsx"));
    assert.match(home, /await Promise\.all\(\[readNotifications\(person\.customerId\), readMonthReview\(person\.customerId\)\]\)/);
    assert.ok(home.indexOf("await requirePin()") < home.indexOf("readNotifications("));
    assert.ok(home.indexOf('data-guide="pots"') < home.indexOf("<MonthReviewSection review={review} />"));
  });
});

describe("the migration", () => {
  const SQL = read("supabase/migrations/20261214200000_notifications_and_review.sql");
  const GRANTS = read("supabase/migrations/20261214200100_notifications_and_review_grants.sql");

  it("one small store for the last open, and no event table", () => {
    assert.match(SQL, /create table public\.notification_reads \(\n  customer_id uuid primary key references public\.customers \(id\),\n  last_opened_at timestamptz not null\n\);/);
    assert.equal((SQL.match(/create table/g) ?? []).length, 1);
    assert.match(SQL, /alter table public\.notification_reads enable row level security;/);
  });

  it("the reads only read; money is classed by account kinds, not by description", () => {
    for (const name of ["household_ledger_events", "household_notifications", "household_month_review"]) {
      const start = SQL.indexOf(`create function public.${name}(`);
      const body = SQL.slice(start, SQL.indexOf("\n$$;", start));
      assert.match(body, /\nstable\nsecurity definer\nset search_path = ''/, name);
      assert.doesNotMatch(body, /\b(insert|update|delete)\b/i, name);
      assert.doesNotMatch(body, /nin|bvn|phone|test_email|access_code|account_number/i, name);
    }
    assert.doesNotMatch(SQL, /description (=|like)/i);
    assert.match(SQL, /bool_or\(a\.kind = 'bank_source'\) as has_bank/);
    assert.match(SQL, /bool_and\(a\.kind in \('wallet', 'pot'\)\) as only_own/);
  });

  it("the starting pots are not events; the month is a Lagos calendar month", () => {
    assert.match(SQL, /and a\.created_at > v_wallet_made/);
    assert.match(SQL, /v_from := v_month at time zone 'Africa\/Lagos';/);
    assert.match(SQL, /p_limit < 1 or p_limit > 20/);
  });

  it("grants: the service role only, and the helper and table for no role", () => {
    assert.ok(GRANTS.includes("revoke all on table public.notification_reads\n  from public, anon, authenticated, service_role;"));
    assert.ok(GRANTS.includes("revoke execute on function public.household_ledger_events(uuid, timestamptz, timestamptz)\n  from public, anon, authenticated, service_role;"));
    for (const sig of ["public.household_notifications(uuid, integer)", "public.mark_notifications_opened(uuid)", "public.household_month_review(uuid, date)"]) {
      assert.ok(GRANTS.includes(`revoke execute on function ${sig}\n  from public, anon, authenticated;`), sig);
      assert.ok(GRANTS.includes(`grant execute on function ${sig}\n  to service_role;`), sig);
    }
  });

  it("the SQL test file runs in one transaction and expects 23 results", () => {
    const tests = read("supabase/tests/notifications_and_review_tests.sql");
    assert.match(tests, /^begin;$/m);
    assert.match(tests, /v_total = 23/);
    const names = [...tests.matchAll(/(?:record|expect_refusal)\('(\d+[a-z]?)\. /g)].map((m) => m[1]);
    assert.deepEqual(names, ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12a", "12b", "12c", "13", "14", "15", "16", "17", "18", "19", "20", "21"]);
    assert.doesNotMatch(tests, /Adeyemi/);
  });

  it("no em dashes, and no fake or demo", () => {
    for (const path of [
      "supabase/migrations/20261214200000_notifications_and_review.sql",
      "supabase/migrations/20261214200100_notifications_and_review_grants.sql",
      "supabase/tests/notifications_and_review_tests.sql",
      "lib/notifications-core.ts",
      "lib/month-review-core.ts",
      "lib/activity.ts",
      "app/app/notifications-bell.tsx",
      "app/app/month-review.tsx",
      "app/app/month-review.module.css",
      "app/app/notifications/actions.ts",
    ]) {
      assert.doesNotMatch(read(path), /—|\bfake\b|\bdemo\b/i, path);
    }
  });
});
