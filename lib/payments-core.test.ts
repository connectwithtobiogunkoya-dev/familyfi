// Tests for FamilyFi's payment rules, words and sentences
// (lib/payments-core.ts) and its checked database calls
// (lib/payments-db-core.ts).
//
// Run with:  npm test
//
// The database is a stand-in that records each call. Nothing here reaches
// a real database.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  PAYMENT_LIMITS,
  REFERENCE_FORM,
  START_REFUSAL_CODES,
  newReference,
  readPaymentAmount,
  returnPageSentence,
  startRefusalFromDatabase,
  startRefusalSentence,
  statusWord,
} from "./payments-core.ts";
import {
  attachGatewayPaymentCall,
  createPaymentIntentCall,
  expirePendingPaymentsCall,
  settlePaymentCall,
  type Rpc,
} from "./payments-db-core.ts";

const CUSTOMER = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
const GATEWAY_ID = "0f0e0d0c-0b0a-4908-8706-050403020100";

// A stand-in database: records each call and gives the answer it is told to.
function standIn(answer: unknown): Rpc & { calls: Array<{ name: string; args: Record<string, unknown> }> } {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const rpc = (async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args });
    if (answer instanceof Error) {
      throw answer;
    }
    return answer;
  }) as Rpc & { calls: typeof calls };
  rpc.calls = calls;
  return rpc;
}

const refused = (message: string) => ({ data: null, error: { message } });

describe("PAYMENT_LIMITS", () => {
  it("holds the plan's five limits", () => {
    assert.equal(PAYMENT_LIMITS.maxPerPaymentKobo, BigInt(100000000));
    assert.equal(PAYMENT_LIMITS.ceilingKobo, BigInt(200000000));
    assert.equal(PAYMENT_LIMITS.maxAttemptsPerDay, 20);
    assert.equal(PAYMENT_LIMITS.maxPending, 3);
    assert.equal(PAYMENT_LIMITS.expireAfterHours, 24);
  });
});

describe("newReference", () => {
  it("is fp_ and 26 Crockford base-32 characters", () => {
    assert.match(newReference(), REFERENCE_FORM);
  });

  it("never repeats over many draws", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 20000; i += 1) {
      seen.add(newReference());
    }
    assert.equal(seen.size, 20000);
  });

  it("uses every character of the alphabet and nothing else", () => {
    const counts = new Map<string, number>();
    for (let i = 0; i < 2000; i += 1) {
      for (const character of newReference().slice(3)) {
        counts.set(character, (counts.get(character) ?? 0) + 1);
      }
    }
    assert.equal([...counts.keys()].sort().join(""), "0123456789ABCDEFGHJKMNPQRSTVWXYZ");
  });

  it("reads 5 bits per character from the random bytes, in order", () => {
    assert.equal(newReference(() => new Uint8Array(17)), `fp_${"0".repeat(26)}`);
    assert.equal(newReference(() => new Uint8Array(17).fill(255)), `fp_${"Z".repeat(26)}`);
  });

  it("refuses a random source giving the wrong number of bytes", () => {
    assert.throws(() => newReference(() => new Uint8Array(16)));
  });
});

describe("readPaymentAmount", () => {
  it("reads naira into whole kobo with the existing parser", () => {
    assert.deepEqual(readPaymentAmount("5,000"), { status: "ok", amountKobo: BigInt(500000) });
    assert.deepEqual(readPaymentAmount("1000000"), { status: "ok", amountKobo: BigInt(100000000) });
  });

  it("refuses too much and anything not like an amount", () => {
    assert.deepEqual(readPaymentAmount("1000000.01"), { status: "refused", code: "too_large" });
    for (const bad of ["", "abc", "-5", "0", "1.234", undefined, 5]) {
      assert.deepEqual(readPaymentAmount(bad), { status: "refused", code: "bad_amount" }, String(bad));
    }
  });
});

describe("the sentences", () => {
  it("each start refusal has its approved sentence", () => {
    assert.equal(startRefusalSentence("limit_attempts"), "You have started too many payments today. Please try again tomorrow.");
    assert.equal(startRefusalSentence("too_many_pending"), "You already have payments waiting. Finish or close one before starting another.");
    assert.equal(startRefusalSentence("ceiling"), "This wallet has reached its limit, so no more money can be added.");
    assert.equal(startRefusalSentence("writes_off"), "Money movement is paused right now. Please try again later.");
    assert.equal(startRefusalSentence("bad_amount"), "Please enter an amount like 1,000 or 1,000.50.");
    assert.equal(startRefusalSentence("too_large"), "The most you can move at once is ₦1,000,000.");
    for (const code of START_REFUSAL_CODES) {
      assert.ok(startRefusalSentence(code).length > 0);
    }
  });

  it("server-side mistakes from the database become unknown", () => {
    assert.equal(startRefusalFromDatabase("bad_request"), "unknown");
    assert.equal(startRefusalFromDatabase("not_member"), "unknown");
    assert.equal(startRefusalFromDatabase("unknown"), "unknown");
    assert.equal(startRefusalFromDatabase("ceiling"), "ceiling");
  });

  it("each status has its one word", () => {
    assert.deepEqual(
      (["succeeded", "pending", "failed", "abandoned", "held"] as const).map(statusWord),
      ["Added", "Waiting", "Declined", "Not completed", "Held"],
    );
  });

  it("the return page has the approved sentence for each status and held reason", () => {
    const amount = BigInt(500000);
    assert.equal(returnPageSentence("succeeded", null, amount), "Payment received. ₦5,000.00 has been added to your wallet.");
    assert.equal(returnPageSentence("pending", null, amount), "We are waiting for the payment company to confirm. This can take a moment.");
    assert.equal(returnPageSentence("failed", null, amount), "The payment was declined. No money was added.");
    assert.equal(returnPageSentence("abandoned", null, amount), "The payment was not completed. No money was added.");
    assert.equal(
      returnPageSentence("held", "ceiling", amount),
      "Your payment arrived, but your wallet is at its limit, so it has not been added yet. It is safe and will be added when there is room.",
    );
    assert.equal(
      returnPageSentence("held", "writes_off", amount),
      "Your payment arrived, but money movement is paused, so it has not been added yet. It is safe and will be added later.",
    );
    assert.equal(returnPageSentence("held", "amount_mismatch", amount), "Your payment arrived, but it needs checking before it can be added. It is safe.");
    assert.equal(returnPageSentence("held", null, amount), "Your payment arrived, but it needs checking before it can be added. It is safe.");
  });
});

describe("createPaymentIntentCall", () => {
  const args = { customerId: CUSTOMER, amountKobo: BigInt(500000), reference: newReference() };

  it("passes every limit from PAYMENT_LIMITS, and no household", async () => {
    const rpc = standIn({ data: { reference: args.reference, amount_kobo: 500000 }, error: null });
    const result = await createPaymentIntentCall(args, rpc);
    assert.deepEqual(result, { status: "started", reference: args.reference, amountKobo: BigInt(500000) });
    assert.equal(rpc.calls.length, 1);
    assert.equal(rpc.calls[0].name, "create_payment_intent");
    assert.deepEqual(rpc.calls[0].args, {
      p_customer_id: CUSTOMER,
      p_amount_kobo: 500000,
      p_reference: args.reference,
      p_ceiling_kobo: 200000000,
      p_max_per_payment_kobo: 100000000,
      p_max_attempts_per_day: 20,
      p_max_pending: 3,
      p_expire_after_hours: 24,
    });
  });

  it("maps each database refusal to a screen code, never the database's words", async () => {
    for (const [message, code] of [
      ["limit_attempts: This household has started too many payments in the last 24 hours.", "limit_attempts"],
      ["too_many_pending: This household already has too many payments waiting.", "too_many_pending"],
      ["ceiling: This payment would take the household over its ceiling.", "ceiling"],
      ["not_member: The person belongs to no household.", "unknown"],
      ["bad_request: A limit is not a whole number in the allowed range.", "unknown"],
      ["connection refused at db.internal", "unknown"],
    ]) {
      const result = await createPaymentIntentCall(args, standIn(refused(message)));
      assert.deepEqual(result, { status: "refused", code }, message);
      assert.ok(!JSON.stringify(result).includes("household"));
    }
  });

  it("refuses without calling the database when a value is not in the expected form", async () => {
    for (const bad of [
      { ...args, customerId: "nope" },
      { ...args, reference: "fp_short" },
      { ...args, amountKobo: BigInt(0) },
      { ...args, amountKobo: BigInt(100000001) },
    ]) {
      const rpc = standIn({ data: null, error: null });
      assert.deepEqual(await createPaymentIntentCall(bad, rpc), { status: "refused", code: "unknown" });
      assert.equal(rpc.calls.length, 0);
    }
  });

  it("a thrown call or an answer in the wrong shape is unknown", async () => {
    assert.deepEqual(await createPaymentIntentCall(args, standIn(new Error("timeout"))), { status: "refused", code: "unknown" });
    assert.deepEqual(await createPaymentIntentCall(args, standIn({ data: { reference: "other", amount_kobo: 500000 }, error: null })), {
      status: "refused",
      code: "unknown",
    });
    assert.deepEqual(await createPaymentIntentCall(args, standIn({ data: { reference: args.reference, amount_kobo: 1 }, error: null })), {
      status: "refused",
      code: "unknown",
    });
  });
});

describe("attachGatewayPaymentCall", () => {
  const args = { customerId: CUSTOMER, reference: newReference(), gatewayPaymentId: GATEWAY_ID };

  it("gives back attached or unchanged", async () => {
    for (const word of ["attached", "unchanged"]) {
      const rpc = standIn({ data: { status: word }, error: null });
      assert.deepEqual(await attachGatewayPaymentCall(args, rpc), { status: word });
      assert.deepEqual(rpc.calls[0].args, { p_customer_id: CUSTOMER, p_reference: args.reference, p_gateway_payment_id: GATEWAY_ID });
    }
  });

  it("maps its refusals, and anything else to unknown", async () => {
    for (const code of ["bad_request", "not_found", "not_pending", "gateway_id_differs"]) {
      assert.deepEqual(await attachGatewayPaymentCall(args, standIn(refused(`${code}: A sentence.`))), { status: "refused", code });
    }
    assert.deepEqual(await attachGatewayPaymentCall(args, standIn(refused("something else"))), { status: "refused", code: "unknown" });
    assert.deepEqual(await attachGatewayPaymentCall(args, standIn({ data: { status: "weird" }, error: null })), { status: "refused", code: "unknown" });
  });
});

describe("settlePaymentCall", () => {
  const args = {
    eventId: "evt_0123456789ABCDEFGHJKMNPQRS",
    eventType: "payment.succeeded" as const,
    reference: newReference(),
    amountKobo: 500000,
    currency: "NGN",
  };

  it("passes exactly the five fields, the server's write switch and the ceiling", async () => {
    const rpc = standIn({ data: { status: "settled" }, error: null });
    assert.deepEqual(await settlePaymentCall(args, true, rpc), { status: "answered", outcome: "settled" });
    assert.deepEqual(rpc.calls[0].args, {
      p_event_id: args.eventId,
      p_event_type: "payment.succeeded",
      p_reference: args.reference,
      p_amount_kobo: 500000,
      p_currency: "NGN",
      p_writes_enabled: true,
      p_ceiling_kobo: 200000000,
    });
  });

  it("gives back each result word", async () => {
    for (const word of ["settled", "held", "failed", "ignored", "duplicate", "unknown_reference"]) {
      assert.deepEqual(await settlePaymentCall(args, false, standIn({ data: { status: word }, error: null })), { status: "answered", outcome: word });
    }
  });

  it("a bad_request is refused; no answer, another error or an odd answer is unavailable", async () => {
    assert.deepEqual(await settlePaymentCall(args, true, standIn(refused("bad_request: A value is not in the expected form."))), { status: "refused" });
    assert.deepEqual(await settlePaymentCall(args, true, standIn(refused("Not enough money"))), { status: "unavailable" });
    assert.deepEqual(await settlePaymentCall(args, true, standIn(new Error("timeout"))), { status: "unavailable" });
    assert.deepEqual(await settlePaymentCall(args, true, standIn({ data: { status: "booked" }, error: null })), { status: "unavailable" });
  });

  it("refuses values not in the expected form without calling the database", async () => {
    for (const bad of [
      { ...args, eventId: "evt_x" },
      { ...args, eventType: "payment.refunded" },
      { ...args, reference: "nope" },
      { ...args, amountKobo: 0 },
      { ...args, amountKobo: 1.5 },
      { ...args, currency: "naira" },
    ]) {
      const rpc = standIn({ data: { status: "settled" }, error: null });
      assert.deepEqual(await settlePaymentCall(bad as typeof args, true, rpc), { status: "refused" });
      assert.equal(rpc.calls.length, 0);
    }
  });
});

describe("expirePendingPaymentsCall", () => {
  it("passes the plan's 24 hours and gives back the count", async () => {
    const rpc = standIn({ data: 2, error: null });
    assert.equal(await expirePendingPaymentsCall(rpc), 2);
    assert.deepEqual(rpc.calls[0], { name: "expire_pending_payments", args: { p_older_than_hours: 24 } });
  });

  it("gives null for an error or an odd answer", async () => {
    assert.equal(await expirePendingPaymentsCall(standIn(refused("bad_request: x"))), null);
    assert.equal(await expirePendingPaymentsCall(standIn({ data: "2", error: null })), null);
    assert.equal(await expirePendingPaymentsCall(standIn(new Error("timeout"))), null);
  });
});
