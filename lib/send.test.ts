// Tests for Send money's Confirm step (Tier 2): lib/send-core.ts and
// lib/send-db-core.ts, with stand-ins for the switch, the session, the
// accounts and the database, plus source checks on lib/sends.ts.
//
// Run with:  npm test
//
// No database is called: every database answer here is a stand-in.

import assert from "node:assert/strict";
import type { PinCheck } from "./pin-core.ts";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { describe, it } from "node:test";

import { MAX_AMOUNT_KOBO } from "./amount.ts";
import { errorSentence } from "./errors.ts";
import { lookUpTestName, sendRefusalSentence, type PayFromAccount } from "./pay-core.ts";
import {
  SEND_DATABASE_CODES,
  SEND_LIMITS,
  receiptPath,
  readSendKey,
  runSend,
  sendOutcomeCode,
  sendOutcomeSentence,
  type SendDeps,
  type SendPaymentArgs,
  type SendPaymentResult,
} from "./send-core.ts";
import { sendArgsInShape, sendPaymentCall, type Rpc } from "./send-db-core.ts";

// The transaction id a sent payment's answer carries in these tests.
const SENT_TX = "d4000000-0000-4000-8000-0000000000aa";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const HOUSEHOLD = "c1000000-0000-4000-8000-000000000001";
const OTHER_HOUSEHOLD = "c1000000-0000-4000-8000-000000000099";
const PERSON = "c2000000-0000-4000-8000-000000000001";
const OTHER_PERSON = "c2000000-0000-4000-8000-000000000099";
const WALLET = "c3000000-0000-4000-8000-000000000001";
const RENT = "c3000000-0000-4000-8000-000000000002";
const KEY = "0f0e0d0c-0b0a-4908-8706-050403020100";
const NUMBER = "0001234567";

const ACCOUNTS: PayFromAccount[] = [
  { account_id: WALLET, name: "Family Wallet", kind: "wallet", balance_kobo: "500000" },
  { account_id: RENT, name: "Rent", kind: "pot", balance_kobo: "100000" },
];

const GOOD: Record<string, string> = {
  purpose: "rent",
  bank: "harmattan",
  accountNumber: NUMBER,
  narration: "March rent",
  amount: "2,500",
  payFrom: WALLET,
  sendKey: KEY,
  pin: "2580",
};

function form(fields: Record<string, string | undefined>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    if (value !== undefined) {
      data.set(name, value);
    }
  }
  return data;
}

type Harness = { deps: SendDeps; calls: string[]; sent: SendPaymentArgs[]; loadedFor: string[]; logs: string[] };

function harness(options: {
  writes?: boolean;
  session?: { householdId: string; customerId: string; hasPin?: boolean } | null;
  answers?: (SendPaymentResult | "throw")[];
  loadFails?: boolean;
  pinAnswer?: PinCheck | "throw";
} = {}): Harness {
  const calls: string[] = [];
  const sent: SendPaymentArgs[] = [];
  const loadedFor: string[] = [];
  const logs: string[] = [];
  const answers = [...(options.answers ?? [{ status: "sent", replayed: false, transactionId: SENT_TX }])];
  const session =
    options.session === undefined
      ? { householdId: HOUSEHOLD, customerId: PERSON, hasPin: true, testEmail: "ada.okafor.1234@familyfi.test" }
      : options.session === null
        ? null
        : { hasPin: true, testEmail: "ada.okafor.1234@familyfi.test", ...options.session };
  const deps: SendDeps = {
    writesEnabled: () => {
      calls.push("writesEnabled");
      return options.writes ?? true;
    },
    getSession: async () => {
      calls.push("getSession");
      return session === null ? null : ({ ...session } as never);
    },
    loadAccounts: async (householdId) => {
      calls.push("loadAccounts");
      loadedFor.push(householdId);
      if (options.loadFails) {
        throw new Error("could not read");
      }
      return householdId === HOUSEHOLD ? ACCOUNTS : [];
    },
    sendPayment: async (args) => {
      calls.push("sendPayment");
      sent.push(args);
      const answer = answers.shift() ?? { status: "sent", replayed: false, transactionId: SENT_TX };
      if (answer === "throw") {
        throw new Error("network");
      }
      return answer;
    },
    checkPin: async (_person, pin) => {
      calls.push(`checkPin:${pin}`);
      const answer = options.pinAnswer ?? { status: "ok" };
      if (answer === "throw") {
        throw new Error("down");
      }
      return answer;
    },
    logError: (line) => logs.push(line),
  };
  return { deps, calls, sent, loadedFor, logs };
}

describe("SEND_LIMITS, in one place", () => {
  it("₦1,000,000 per payment, 20 sends and ₦2,000,000 per household per 24 hours", () => {
    assert.equal(SEND_LIMITS.maxPerPaymentKobo, BigInt(100000000));
    assert.equal(SEND_LIMITS.maxPerPaymentKobo, MAX_AMOUNT_KOBO);
    assert.equal(SEND_LIMITS.maxSendsPerDay, 20);
    assert.equal(SEND_LIMITS.maxSentPerDayKobo, BigInt(200000000));
  });

  it("no other file writes the limits' numbers for Send", () => {
    for (const path of ["lib/send-db-core.ts", "lib/sends.ts", "app/app/pay/send/actions.ts"]) {
      assert.ok(!/200000000|maxSendsPerDay: 20|p_max_sends_per_day: 20/.test(read(path)), path);
    }
  });
});

describe("readSendKey", () => {
  it("gives out:<uuid>, lowercase", () => {
    assert.equal(readSendKey(KEY), `out:${KEY}`);
    assert.equal(readSendKey(KEY.toUpperCase()), `out:${KEY}`);
  });

  it("refuses anything that is not a UUID", () => {
    for (const value of [undefined, null, "", "move-1", `out:${KEY}`, `${KEY} `, 12]) {
      assert.equal(readSendKey(value), null, String(value));
    }
  });
});

describe("every refusal has its sentence", () => {
  const EXPECTED: Record<(typeof SEND_DATABASE_CODES)[number], string> = {
    writes_off: errorSentence("writes_off"),
    too_large: sendRefusalSentence("too_large"),
    not_enough: sendRefusalSentence("not_enough"),
    bad_source: sendRefusalSentence("bad_source"),
    limit_count: "You have made too many payments today. Please try again tomorrow.",
    limit_amount: "You have reached today's sending limit of ₦2,000,000.",
    familyfi_number: "That is a FamilyFi account number. Sending to another FamilyFi household is not open yet.",
    bad_request: sendRefusalSentence("unknown"),
    not_member: sendRefusalSentence("unknown"),
    key_conflict: sendRefusalSentence("unknown"),
    broken_household: sendRefusalSentence("unknown"),
  };

  for (const code of SEND_DATABASE_CODES) {
    it(`${code}`, () => {
      assert.equal(sendOutcomeSentence(sendOutcomeCode(code)), EXPECTED[code]);
    });
  }

  it("the existing sentences are the ones already shown", () => {
    assert.equal(sendOutcomeSentence("writes_off"), "Money movement is paused right now. Please try again later.");
    assert.equal(sendOutcomeSentence("too_large"), "The most you can send at once is ₦1,000,000.");
    assert.equal(sendOutcomeSentence("not_enough"), "There isn't enough money there to send that amount.");
    assert.equal(sendOutcomeSentence("bad_source"), "Choose the wallet or one of your pots to pay from.");
  });

  it("anything else is the unknown sentence", () => {
    for (const value of ["", "holm", undefined, "limit_count: You have", "LIMIT_COUNT"]) {
      assert.equal(sendOutcomeSentence(sendOutcomeCode(value)), sendRefusalSentence("unknown"));
    }
  });

  it("no sentence has an em dash", () => {
    for (const code of [...SEND_DATABASE_CODES, "unknown"]) {
      assert.ok(!sendOutcomeSentence(sendOutcomeCode(code)).includes("—"));
    }
  });
});

describe("runSend: the order of steps", () => {
  it("a good Confirm: switch, session, accounts, then send_payment_by, and on to Home", async () => {
    const run = harness();
    assert.deepEqual(await runSend(form(GOOD), run.deps), { kind: "redirect", path: receiptPath(SENT_TX) });
    assert.equal(receiptPath(SENT_TX), `/app/pay/receipt/${SENT_TX}`);
    assert.deepEqual(run.calls, ["writesEnabled", "getSession", "checkPin:2580", "loadAccounts", "sendPayment"]);
    assert.deepEqual(run.sent, [
      {
        customerId: PERSON,
        fromAccountId: WALLET,
        amountKobo: BigInt(250000),
        purpose: "rent",
        bank: "harmattan",
        accountNumber: NUMBER,
        accountName: lookUpTestName(NUMBER),
        narration: "March rent",
        idempotencyKey: `out:${KEY}`,
        writesEnabled: true,
      },
    ]);
  });

  it("a replay goes to Home with the same notice", async () => {
    const run = harness({ answers: [{ status: "sent", replayed: true, transactionId: SENT_TX }] });
    assert.deepEqual(await runSend(form(GOOD), run.deps), { kind: "redirect", path: receiptPath(SENT_TX) });
  });

  it("writes off: nothing else is called, not even the session", async () => {
    const run = harness({ writes: false });
    assert.deepEqual(await runSend(form(GOOD), run.deps), { kind: "refused", message: errorSentence("writes_off") });
    assert.deepEqual(run.calls, ["writesEnabled"]);
  });

  it("no session: to /sign-in, and no accounts or database call", async () => {
    const run = harness({ session: null });
    assert.deepEqual(await runSend(form(GOOD), run.deps), { kind: "redirect", path: "/sign-in" });
    assert.deepEqual(run.calls, ["writesEnabled", "getSession"]);
  });

  it("a missing or bad key: refused before the accounts are read", async () => {
    for (const sendKey of [undefined, "", "move-1", `out:${KEY}`]) {
      const run = harness();
      assert.deepEqual(await runSend(form({ ...GOOD, sendKey }), run.deps), { kind: "refused", message: sendRefusalSentence("unknown") });
      assert.deepEqual(run.calls, ["writesEnabled", "getSession"], String(sendKey));
    }
  });

  it("the accounts cannot be read: refused, nothing sent", async () => {
    const run = harness({ loadFails: true });
    assert.deepEqual(await runSend(form(GOOD), run.deps), { kind: "refused", message: sendRefusalSentence("unknown") });
    assert.deepEqual(run.calls, ["writesEnabled", "getSession", "checkPin:2580", "loadAccounts"]);
  });

  it("the review's checks run again: each refusal stops before send_payment_by", async () => {
    const cases: [Record<string, string | undefined>, string][] = [
      [{ purpose: "holm" }, sendRefusalSentence("bad_purpose")],
      [{ bank: "" }, sendRefusalSentence("bad_bank")],
      [{ accountNumber: "1234567890" }, sendRefusalSentence("bad_account_number")],
      [{ narration: "rent@home" }, sendRefusalSentence("bad_narration")],
      [{ amount: "abc" }, sendRefusalSentence("bad_amount")],
      [{ amount: "1,000,000.01" }, sendRefusalSentence("too_large")],
      [{ payFrom: "c3000000-0000-4000-8000-000000000099" }, sendRefusalSentence("bad_source")],
      [{ payFrom: WALLET, amount: "5,000.01" }, sendRefusalSentence("not_enough")],
    ];
    for (const [change, message] of cases) {
      const run = harness();
      const outcome = await runSend(form({ ...GOOD, ...change }), run.deps);
      assert.equal(outcome.kind === "refused" && outcome.message, message, JSON.stringify(change));
      assert.ok(!run.calls.includes("sendPayment"), JSON.stringify(change));
    }
  });

  it("a pot with too little offers to move money into it", async () => {
    const run = harness();
    assert.deepEqual(await runSend(form({ ...GOOD, payFrom: RENT, amount: "1,000.01" }), run.deps), {
      kind: "refused",
      message: sendRefusalSentence("not_enough"),
      topUp: { accountId: RENT, name: "Rent" },
    });
  });
});

describe("runSend: household, person and name come only from the server", () => {
  const SNEAKY = {
    ...GOOD,
    householdId: OTHER_HOUSEHOLD,
    household_id: OTHER_HOUSEHOLD,
    customerId: OTHER_PERSON,
    createdBy: OTHER_PERSON,
    accountName: "Someone Else",
    name: "Someone Else",
  };

  it("the accounts are read for the session's household; the form's household is ignored", async () => {
    const run = harness();
    await runSend(form(SNEAKY), run.deps);
    assert.deepEqual(run.loadedFor, [HOUSEHOLD]);
  });

  it("the person is the session's, the name is the lookup's, and no household is sent", async () => {
    const run = harness();
    await runSend(form(SNEAKY), run.deps);
    assert.equal(run.sent.length, 1);
    assert.equal(run.sent[0].customerId, PERSON);
    assert.equal(run.sent[0].accountName, lookUpTestName(NUMBER));
    assert.ok(!("householdId" in run.sent[0]));
    assert.ok(!JSON.stringify(run.sent[0], (_k, v) => (typeof v === "bigint" ? v.toString() : v)).includes("Someone Else"));
  });

  it("an account of another household cannot be paid from", async () => {
    const run = harness({ session: { householdId: OTHER_HOUSEHOLD, customerId: PERSON } });
    const outcome = await runSend(form(GOOD), run.deps);
    assert.deepEqual(outcome, { kind: "refused", message: sendRefusalSentence("bad_source") });
    assert.deepEqual(run.loadedFor, [OTHER_HOUSEHOLD]);
    assert.ok(!run.calls.includes("sendPayment"));
  });

  it("send-core reads only the key and the PIN from the form itself; everything else goes through checkSend", () => {
    const source = read("lib/send-core.ts").replace(/^\s*\/\/.*$/gm, "");
    assert.deepEqual([...source.matchAll(/form\.get\("([a-zA-Z]+)"\)/g)].map((match) => match[1]), ["sendKey", "pin"]);
    assert.ok(!/householdId: .*form|customerId: .*form|form\.get\("(accountName|name|householdId|customerId)"\)/.test(source));
  });
});

describe("runSend: no answer, then once more with the same key", () => {
  it("no answer, then sent: two calls with the same key, and on to Home", async () => {
    const run = harness({ answers: [{ status: "no_answer" }, { status: "sent", replayed: true, transactionId: SENT_TX }] });
    assert.deepEqual(await runSend(form(GOOD), run.deps), { kind: "redirect", path: receiptPath(SENT_TX) });
    assert.equal(run.sent.length, 2);
    assert.equal(run.sent[0].idempotencyKey, run.sent[1].idempotencyKey);
  });

  it("a thrown call counts as no answer", async () => {
    const run = harness({ answers: ["throw", { status: "sent", replayed: false, transactionId: SENT_TX }] });
    assert.deepEqual(await runSend(form(GOOD), run.deps), { kind: "redirect", path: receiptPath(SENT_TX) });
    assert.equal(run.sent.length, 2);
  });

  it("no answer twice: refused, and never a third try", async () => {
    const run = harness({ answers: [{ status: "no_answer" }, { status: "no_answer" }, { status: "sent", replayed: false, transactionId: SENT_TX }] });
    assert.deepEqual(await runSend(form(GOOD), run.deps), { kind: "refused", message: sendRefusalSentence("unknown") });
    assert.equal(run.sent.length, 2);
  });

  it("a refusal is not tried again", async () => {
    const run = harness({ answers: [{ status: "refused", code: "limit_count" }] });
    assert.deepEqual(await runSend(form(GOOD), run.deps), { kind: "refused", message: sendOutcomeSentence("limit_count") });
    assert.equal(run.sent.length, 1);
  });

  for (const code of SEND_DATABASE_CODES) {
    it(`the database's ${code} becomes its sentence`, async () => {
      const run = harness({ answers: [{ status: "refused", code }] });
      const outcome = await runSend(form(GOOD), run.deps);
      assert.equal(outcome.kind === "refused" && outcome.message, sendOutcomeSentence(sendOutcomeCode(code)));
    });
  }

  it("the database's not_enough for a pot offers the top-up", async () => {
    const run = harness({ answers: [{ status: "refused", code: "not_enough" }] });
    const outcome = await runSend(form({ ...GOOD, payFrom: RENT, amount: "500" }), run.deps);
    assert.deepEqual(outcome, { kind: "refused", message: sendRefusalSentence("not_enough"), topUp: { accountId: RENT, name: "Rent" } });
  });
});

describe("sendPaymentCall: the arguments and every answer checked", () => {
  const ARGS: SendPaymentArgs = {
    customerId: PERSON,
    fromAccountId: WALLET,
    amountKobo: BigInt(250000),
    purpose: "rent",
    bank: "harmattan",
    accountNumber: NUMBER,
    accountName: lookUpTestName(NUMBER),
    narration: "March rent",
    idempotencyKey: `out:${KEY}`,
    writesEnabled: true,
  };
  const TX = "d1000000-0000-4000-8000-000000000001";
  const PAY = "d2000000-0000-4000-8000-000000000001";

  function stand(answer: Awaited<ReturnType<Rpc>> | "throw"): { rpc: Rpc; asked: { name: string; args: Record<string, unknown> }[] } {
    const asked: { name: string; args: Record<string, unknown> }[] = [];
    const rpc: Rpc = async (name, args) => {
      asked.push({ name, args });
      if (answer === "throw") {
        throw new Error("network");
      }
      return answer;
    };
    return { rpc, asked };
  }

  it("calls send_payment_by with the person, the details and SEND_LIMITS, and no household", async () => {
    const { rpc, asked } = stand({ data: { transaction_id: TX, payment_id: PAY, replayed: false }, error: null, status: 200 });
    assert.deepEqual(await sendPaymentCall(ARGS, rpc), { status: "sent", replayed: false, transactionId: TX });
    assert.deepEqual(asked, [
      {
        name: "send_payment_by",
        args: {
          p_customer_id: PERSON,
          p_from_account_id: WALLET,
          p_amount_kobo: 250000,
          p_purpose: "rent",
          p_bank: "harmattan",
          p_account_number: NUMBER,
          p_account_name: lookUpTestName(NUMBER),
          p_narration: "March rent",
          p_idempotency_key: `out:${KEY}`,
          p_writes_enabled: true,
          p_max_per_payment_kobo: 100000000,
          p_max_sends_per_day: 20,
          p_max_sent_per_day_kobo: 200000000,
        },
      },
    ]);
  });

  it("a replayed answer is sent, replayed", async () => {
    const { rpc } = stand({ data: { transaction_id: TX, payment_id: PAY, replayed: true }, error: null, status: 200 });
    assert.deepEqual(await sendPaymentCall(ARGS, rpc), { status: "sent", replayed: true, transactionId: TX });
  });

  it("arguments out of shape are refused, and the database is not asked", async () => {
    const bad: Partial<SendPaymentArgs>[] = [
      { customerId: "nobody" },
      { customerId: PERSON.toUpperCase() },
      { fromAccountId: "x" },
      { amountKobo: BigInt(0) },
      { amountKobo: MAX_AMOUNT_KOBO + BigInt(1) },
      { purpose: "holm" as never },
      { bank: "real_bank" as never },
      { accountNumber: "0123456789" },
      { accountName: "Someone Else" },
      { narration: "rent@home" },
      { narration: " padded " },
      { idempotencyKey: `move-${KEY}` },
      { idempotencyKey: KEY },
      { idempotencyKey: `out:${KEY.toUpperCase()}` },
      { writesEnabled: "true" as never },
    ];
    for (const change of bad) {
      const { rpc, asked } = stand({ data: null, error: null, status: 200 });
      assert.deepEqual(await sendPaymentCall({ ...ARGS, ...change }, rpc), { status: "refused", code: "unknown" }, JSON.stringify(change, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
      assert.equal(asked.length, 0);
    }
    assert.ok(sendArgsInShape(ARGS));
  });

  for (const code of SEND_DATABASE_CODES) {
    it(`reads the refusal ${code}`, async () => {
      const { rpc } = stand({ data: null, error: { message: `${code}: a sentence from the database.` }, status: 400 });
      assert.deepEqual(await sendPaymentCall(ARGS, rpc), { status: "refused", code });
    });
  }

  it("an unknown error is unknown; a network failure or a 500 with no code is no answer", async () => {
    assert.deepEqual(await sendPaymentCall(ARGS, stand({ data: null, error: { message: "permission denied" }, status: 403 }).rpc), { status: "refused", code: "unknown" });
    assert.deepEqual(await sendPaymentCall(ARGS, stand({ data: null, error: { message: "fetch failed" }, status: 0 }).rpc), { status: "no_answer" });
    assert.deepEqual(await sendPaymentCall(ARGS, stand({ data: null, error: { message: "gateway" }, status: 502 }).rpc), { status: "no_answer" });
    assert.deepEqual(
      await sendPaymentCall(ARGS, stand({ data: null, error: { message: "boom", code: "XX000" } as never, status: 500 }).rpc),
      { status: "refused", code: "unknown" },
    );
    assert.deepEqual(await sendPaymentCall(ARGS, stand("throw").rpc), { status: "no_answer" });
  });

  it("an answer not in the expected shape is refused, never trusted", async () => {
    for (const data of [
      null,
      {},
      { transaction_id: TX, payment_id: PAY },
      { transaction_id: "x", payment_id: PAY, replayed: false },
      { transaction_id: TX, payment_id: null, replayed: false },
      { transaction_id: TX, payment_id: PAY, replayed: "false" },
      [{ transaction_id: TX, payment_id: PAY, replayed: false }],
    ]) {
      assert.deepEqual(await sendPaymentCall(ARGS, stand({ data, error: null, status: 200 }).rpc), { status: "refused", code: "unknown" }, JSON.stringify(data));
    }
  });
});

describe("Send money source checks", () => {
  const strip = (text: string) => text.replace(/^\s*\/\/.*$/gm, "");

  it("lib/sends.ts is server only and sends only through confirmSend's steps", () => {
    const sends = read("lib/sends.ts");
    assert.match(sends, /^import "server-only";$/m);
    assert.match(sends, /return runSend\(form, realDeps\);/);
    assert.match(sends, /sendPayment: \(args\) => sendPaymentCall\(args, realRpc\)/);
    assert.match(sends, /loadAccounts: \(householdId\) => getHouseholdBalances\(householdId\)/);
  });

  it("the only database function Send calls is send_payment_by", () => {
    const db = strip(read("lib/send-db-core.ts"));
    assert.deepEqual([...db.matchAll(/rpc\("([a-z_]+)"/g)].map((match) => match[1]), ["send_payment_by"]);
  });

  it("no app or lib file (outside tests) calls post_transaction", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(new URL(`../${dir}`, import.meta.url))) {
        const path = `${dir}/${name}`;
        if (statSync(new URL(`../${path}`, import.meta.url)).isDirectory()) {
          walk(path);
        } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.ts$/.test(name)) {
          files.push(path);
        }
      }
    };
    walk("lib");
    walk("app");
    assert.ok(files.includes("lib/sends.ts") && files.includes("app/app/pay/send/actions.ts"));
    for (const path of files) {
      assert.ok(!/post_transaction(?!_by)/.test(read(path)), path);
      assert.ok(!/rpc\(\s*["']post_transaction["']/.test(read(path)), path);
    }
  });
});
