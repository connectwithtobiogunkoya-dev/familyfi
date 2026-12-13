// Tests for the return page, the Recent payments list and the two member
// reads (step 8b).
//
// Run with:  npm test
//
// Stand-ins replace the database. Nothing real is read or written.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { HELD_REASONS, PAYMENT_STATUSES, returnPageSentence, type PaymentStatus } from "./payments-core.ts";
import {
  RECENT_PAYMENTS_SHOWN,
  getMemberPaymentCall,
  recentMemberPaymentsCall,
  type MemberPaymentResult,
  type RecentPaymentsResult,
  type Rpc,
} from "./payments-db-core.ts";
import { PAYMENT_SCREEN_TEXT } from "./payment-screen-text.ts";
import {
  BACK_TO_HOUSEHOLD_PATH,
  LOAD_FAILED_SENTENCE,
  loadRecentLines,
  loadReturnView,
  returnPagePath,
} from "./return-page-core.ts";

const PERSON = "c1a1a1a1-cccc-4ccc-8ccc-cccccccccccc";
const REFERENCE = "fp_0123456789ABCDEFGHJKMNPQRS";
const REFERENCE_2 = "fp_ABCDEFGHJKMNPQRSTVWXYZ0123";

// A stand-in database: records each call, answers what it is told.
function rpcAnswering(answer: unknown) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const rpc: Rpc = async (name, args) => {
    calls.push({ name, args });
    if (answer instanceof Error) {
      throw answer;
    }
    return answer as Awaited<ReturnType<Rpc>>;
  };
  return { rpc, calls };
}

const found = (data: Record<string, unknown>) => ({ data: { status: "found", ...data }, error: null });

describe("get_member_payment, checked", () => {
  it("sends the person and the reference, and nothing else", async () => {
    const db = rpcAnswering(found({ payment_status: "pending", held_reason: null, amount_kobo: 100000 }));
    await getMemberPaymentCall(PERSON.toUpperCase(), REFERENCE, db.rpc);
    assert.deepEqual(db.calls, [{ name: "get_member_payment", args: { p_customer_id: PERSON, p_reference: REFERENCE } }]);
  });

  it("gives found with the status, reason and amount", async () => {
    const db = rpcAnswering(found({ payment_status: "held", held_reason: "ceiling", amount_kobo: 150050 }));
    assert.deepEqual(await getMemberPaymentCall(PERSON, REFERENCE, db.rpc), {
      status: "found",
      paymentStatus: "held",
      heldReason: "ceiling",
      amountKobo: BigInt(150050),
    });
  });

  it("not_found from the database is not_found", async () => {
    const db = rpcAnswering({ data: { status: "not_found" }, error: null });
    assert.deepEqual(await getMemberPaymentCall(PERSON, REFERENCE, db.rpc), { status: "not_found" });
  });

  for (const [label, reference] of [
    ["missing", undefined],
    ["empty", ""],
    ["lowercase", REFERENCE.toLowerCase()],
    ["with an I", "fp_I123456789ABCDEFGHJKMNPQRS"],
    ["too short", "fp_0123"],
    ["a list", [REFERENCE]],
    ["SQL-looking", "fp_' or 1=1 --"],
  ] as const) {
    it(`a reference that is ${label} is not_found, and the database is not asked`, async () => {
      const db = rpcAnswering(found({ payment_status: "succeeded", held_reason: null, amount_kobo: 1 }));
      assert.deepEqual(await getMemberPaymentCall(PERSON, reference, db.rpc), { status: "not_found" });
      assert.equal(db.calls.length, 0);
    });
  }

  it("a malformed person: unavailable, and the database is not asked", async () => {
    const db = rpcAnswering(found({ payment_status: "succeeded", held_reason: null, amount_kobo: 1 }));
    assert.deepEqual(await getMemberPaymentCall("not-a-person", REFERENCE, db.rpc), { status: "unavailable" });
    assert.equal(db.calls.length, 0);
  });

  const badAnswers: Array<[string, unknown]> = [
    ["a thrown call", new Error("fetch failed")],
    ["a database error", { data: null, error: { message: "bad_request: no" } }],
    ["no data", { data: null, error: null }],
    ["an unknown word", { data: { status: "maybe" }, error: null }],
    ["an unknown payment status", found({ payment_status: "paid", held_reason: null, amount_kobo: 1 })],
    ["an unknown held reason", found({ payment_status: "held", held_reason: "other", amount_kobo: 1 })],
    ["a reason on a payment that is not held", found({ payment_status: "succeeded", held_reason: "ceiling", amount_kobo: 1 })],
    ["an amount as text", found({ payment_status: "pending", held_reason: null, amount_kobo: "100" })],
    ["a zero amount", found({ payment_status: "pending", held_reason: null, amount_kobo: 0 })],
    ["an amount over one payment's maximum", found({ payment_status: "pending", held_reason: null, amount_kobo: 100000001 })],
    ["a fractional amount", found({ payment_status: "pending", held_reason: null, amount_kobo: 1.5 })],
    ["a list", { data: [], error: null }],
  ];
  for (const [label, answer] of badAnswers) {
    it(`${label}: unavailable`, async () => {
      assert.deepEqual(await getMemberPaymentCall(PERSON, REFERENCE, rpcAnswering(answer).rpc), { status: "unavailable" });
    });
  }
});

describe("recent_member_payments, checked", () => {
  const item = (reference: string, status: string, amount: unknown = 100000) => ({ reference, status, amount_kobo: amount });

  it("asks for the person's last 5, and nothing else", async () => {
    const db = rpcAnswering({ data: [], error: null });
    await recentMemberPaymentsCall(PERSON, db.rpc);
    assert.equal(RECENT_PAYMENTS_SHOWN, 5);
    assert.deepEqual(db.calls, [{ name: "recent_member_payments", args: { p_customer_id: PERSON, p_limit: 5 } }]);
  });

  it("gives the lines in the database's order", async () => {
    const db = rpcAnswering({ data: [item(REFERENCE, "pending"), item(REFERENCE_2, "succeeded", 250)], error: null });
    assert.deepEqual(await recentMemberPaymentsCall(PERSON, db.rpc), {
      status: "listed",
      payments: [
        { reference: REFERENCE, amountKobo: BigInt(100000), status: "pending" },
        { reference: REFERENCE_2, amountKobo: BigInt(250), status: "succeeded" },
      ],
    });
  });

  it("an empty list is listed and empty", async () => {
    assert.deepEqual(await recentMemberPaymentsCall(PERSON, rpcAnswering({ data: [], error: null }).rpc), { status: "listed", payments: [] });
  });

  it("drops any extra field, such as a held reason", async () => {
    const db = rpcAnswering({ data: [{ ...item(REFERENCE, "held"), held_reason: "ceiling", household_id: "x" }], error: null });
    const answer = await recentMemberPaymentsCall(PERSON, db.rpc);
    assert.deepEqual(answer, { status: "listed", payments: [{ reference: REFERENCE, amountKobo: BigInt(100000), status: "held" }] });
  });

  const badAnswers: Array<[string, unknown]> = [
    ["a thrown call", new Error("fetch failed")],
    ["a database error", { data: null, error: { message: "bad_request: no" } }],
    ["not a list", { data: { status: "found" }, error: null }],
    ["more than 5", { data: Array.from({ length: 6 }, () => item(REFERENCE, "pending")), error: null }],
    ["a bad reference", { data: [item("fp_short", "pending")], error: null }],
    ["a bad status", { data: [item(REFERENCE, "paid")], error: null }],
    ["a bad amount", { data: [item(REFERENCE, "pending", "100")], error: null }],
    ["one bad item among good ones", { data: [item(REFERENCE, "pending"), item(REFERENCE_2, "pending", -1)], error: null }],
  ];
  for (const [label, answer] of badAnswers) {
    it(`${label}: unavailable`, async () => {
      assert.deepEqual(await recentMemberPaymentsCall(PERSON, rpcAnswering(answer).rpc), { status: "unavailable" });
    });
  }

  it("a malformed person: unavailable, and the database is not asked", async () => {
    const db = rpcAnswering({ data: [], error: null });
    assert.deepEqual(await recentMemberPaymentsCall("nope", db.rpc), { status: "unavailable" });
    assert.equal(db.calls.length, 0);
  });
});

// Stand-ins for the return page's two needs, recording the order.
function returnDeps(answer: MemberPaymentResult | "throws", expire: "ok" | "throws" = "ok") {
  const calls: string[] = [];
  const asked: Array<{ customerId: string; reference: unknown }> = [];
  return {
    calls,
    asked,
    deps: {
      expirePendingPayments: async () => {
        calls.push("expire");
        if (expire === "throws") {
          throw new Error("down");
        }
        return 0;
      },
      getMemberPayment: async (customerId: string, reference: unknown) => {
        calls.push("read");
        asked.push({ customerId, reference });
        if (answer === "throws") {
          throw new Error("down");
        }
        return answer;
      },
    },
  };
}

const payment = (paymentStatus: PaymentStatus, heldReason: (typeof HELD_REASONS)[number] | null = null, amount = 150050): MemberPaymentResult => ({
  status: "found",
  paymentStatus,
  heldReason,
  amountKobo: BigInt(amount),
});

describe("the return page", () => {
  it("expires first, then reads the person's own payment by reference", async () => {
    const s = returnDeps(payment("pending"));
    await loadReturnView(PERSON, REFERENCE, s.deps);
    assert.deepEqual(s.calls, ["expire", "read"]);
    assert.deepEqual(s.asked, [{ customerId: PERSON, reference: REFERENCE }]);
  });

  it("an expire that fails is ignored, and the read still happens", async () => {
    const s = returnDeps(payment("pending"), "throws");
    const view = await loadReturnView(PERSON, REFERENCE, s.deps);
    assert.deepEqual(s.calls, ["expire", "read"]);
    assert.equal(view.kind, "payment");
  });

  for (const reference of [undefined, "", "fp_short", REFERENCE.toLowerCase(), [REFERENCE], [REFERENCE, REFERENCE_2]]) {
    it(`a badly formed reference (${JSON.stringify(reference)}) is not found, and nothing is called`, async () => {
      const s = returnDeps(payment("succeeded"));
      assert.deepEqual(await loadReturnView(PERSON, reference, s.deps), { kind: "not_found" });
      assert.deepEqual(s.calls, []);
    });
  }

  it("an unknown reference, or another household's, is not found", async () => {
    const s = returnDeps({ status: "not_found" });
    assert.deepEqual(await loadReturnView(PERSON, REFERENCE, s.deps), { kind: "not_found" });
  });

  it("a read that cannot be done shows the existing load-failed sentence, never not found", async () => {
    for (const answer of [{ status: "unavailable" } as const, "throws" as const]) {
      const view = await loadReturnView(PERSON, REFERENCE, returnDeps(answer).deps);
      assert.deepEqual(view, { kind: "unavailable", sentence: "We could not load this right now. Please try again." });
    }
    assert.equal(LOAD_FAILED_SENTENCE, "We could not load this right now. Please try again.");
  });

  const sentences: Array<[PaymentStatus, (typeof HELD_REASONS)[number] | null, string, boolean]> = [
    ["succeeded", null, "Payment received. ₦1,500.50 has been added to your wallet.", false],
    ["pending", null, "We are waiting for the payment company to confirm. This can take a moment.", true],
    ["failed", null, "The payment was declined. No money was added.", false],
    ["abandoned", null, "The payment was not completed. No money was added.", false],
    [
      "held",
      "ceiling",
      "Your payment arrived, but your wallet is at its limit, so it has not been added yet. It is safe and will be added when there is room.",
      false,
    ],
    ["held", "writes_off", "Your payment arrived, but money movement is paused, so it has not been added yet. It is safe and will be added later.", false],
    ["held", "amount_mismatch", "Your payment arrived, but it needs checking before it can be added. It is safe.", false],
    ["held", null, "Your payment arrived, but it needs checking before it can be added. It is safe.", false],
  ];
  for (const [status, reason, sentence, checkAgain] of sentences) {
    it(`${status}${reason === null ? "" : ` (${reason})`}: the approved sentence${checkAgain ? ', with "Check again"' : ""}`, async () => {
      const view = await loadReturnView(PERSON, REFERENCE, returnDeps(payment(status, reason)).deps);
      assert.deepEqual(view, { kind: "payment", sentence, checkAgain });
    });
  }

  it("every status has a sentence; only pending offers Check again", () => {
    for (const status of PAYMENT_STATUSES) {
      assert.ok(returnPageSentence(status, null, BigInt(1)).length > 0);
    }
  });

  it("Back to my household goes to the screen with the wallet and pots", () => {
    assert.equal(BACK_TO_HOUSEHOLD_PATH, "/app");
    assert.equal(PAYMENT_SCREEN_TEXT.backToHousehold, "Back to my household");
    assert.equal(PAYMENT_SCREEN_TEXT.checkAgain, "Check again");
  });

  it("the return page's address carries only the reference", () => {
    assert.equal(returnPagePath(REFERENCE), `/app/add-money/return?reference=${REFERENCE}`);
  });
});

// Stand-ins for the list's two needs.
function listDeps(answer: RecentPaymentsResult | "throws", expire: "ok" | "throws" = "ok") {
  const calls: string[] = [];
  return {
    calls,
    deps: {
      expirePendingPayments: async () => {
        calls.push("expire");
        if (expire === "throws") {
          throw new Error("down");
        }
        return 0;
      },
      recentMemberPayments: async (customerId: string) => {
        calls.push(`list ${customerId}`);
        if (answer === "throws") {
          throw new Error("down");
        }
        return answer;
      },
    },
  };
}

describe("the Recent payments list", () => {
  const listed: RecentPaymentsResult = {
    status: "listed",
    payments: [
      { reference: REFERENCE, amountKobo: BigInt(150050), status: "pending" },
      { reference: REFERENCE_2, amountKobo: BigInt(100000), status: "succeeded" },
    ],
  };

  it("expires first, then lists the person's own payments", async () => {
    const s = listDeps(listed);
    await loadRecentLines(PERSON, s.deps);
    assert.deepEqual(s.calls, ["expire", `list ${PERSON}`]);
  });

  it("an expire that fails is ignored", async () => {
    const s = listDeps(listed, "throws");
    assert.equal((await loadRecentLines(PERSON, s.deps)).length, 2);
  });

  it("each line is the amount, one status word, and a link to its return page", async () => {
    assert.deepEqual(await loadRecentLines(PERSON, listDeps(listed).deps), [
      { href: `/app/add-money/return?reference=${REFERENCE}`, amount: "₦1,500.50", word: "Waiting" },
      { href: `/app/add-money/return?reference=${REFERENCE_2}`, amount: "₦1,000.00", word: "Added" },
    ]);
  });

  it("the words are Added, Waiting, Declined, Not completed and Held", async () => {
    const words: Record<PaymentStatus, string> = { succeeded: "Added", pending: "Waiting", failed: "Declined", abandoned: "Not completed", held: "Held" };
    for (const status of PAYMENT_STATUSES) {
      const lines = await loadRecentLines(PERSON, listDeps({ status: "listed", payments: [{ reference: REFERENCE, amountKobo: BigInt(1), status }] }).deps);
      assert.equal(lines[0].word, words[status]);
    }
  });

  it("the reference is never shown as text: only inside the link", async () => {
    for (const line of await loadRecentLines(PERSON, listDeps(listed).deps)) {
      assert.ok(!line.amount.includes("fp_") && !line.word.includes("fp_"));
    }
  });

  it("empty, unavailable or failing: no lines, so the list is hidden", async () => {
    const answers: Array<RecentPaymentsResult | "throws"> = [{ status: "listed", payments: [] }, { status: "unavailable" }, "throws"];
    for (const answer of answers) {
      assert.deepEqual(await loadRecentLines(PERSON, listDeps(answer).deps), []);
    }
  });
});
