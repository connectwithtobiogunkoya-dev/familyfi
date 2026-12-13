// Tests for starting a payment from the Add money form (step 8b).
//
// Run with:  npm test
//
// Stand-ins replace the switch, the session, FamilyFi's payment functions
// and the payment company. Nothing real is read, written or sent.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { CreatePaymentRequest, CreatePaymentResult } from "./gateway/client.ts";
import { readStartRefusalCode, START_REFUSAL_CODES, startRefusalSentence } from "./payments-core.ts";
import type {
  AttachGatewayPaymentArgs,
  AttachGatewayPaymentResult,
  CreatePaymentIntentArgs,
  CreatePaymentIntentResult,
} from "./payments-db-core.ts";
import type { SessionPerson } from "./session-core.ts";
import { runStartPayment, startRefusalPath, type StartPaymentDeps } from "./start-payment-core.ts";

const PERSON: SessionPerson = {
  customerId: "c1a1a1a1-cccc-4ccc-8ccc-cccccccccccc",
  householdId: "a1a1a1a1-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  householdName: "Okafor household",
  fullName: "Ada Okafor",
  role: "wife",
  testEmail: "ada.okafor.1234@familyfi.test",
  hasPin: true,
  signedInWith: null,
};
const OTHER_HOUSEHOLD = "b2b2b2b2-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const STRANGER = "f9e8d7c6-b5a4-4f3e-8d2c-1b0a9f8e7d6c";
const REFERENCE = "fp_0123456789ABCDEFGHJKMNPQRS";
const GATEWAY_ID = "9f1e2d3c-4b5a-4968-8776-655443322110";
const CHECKOUT = "https://familyfi.test/gateway/checkout/ct_0123456789ABCDEFGHJKMNPQRS";

function formWith(values: Record<string, string>): FormData {
  const form = new FormData();
  for (const [name, value] of Object.entries(values)) {
    form.append(name, value);
  }
  return form;
}

// Every need, recorded in order, with answers that can be changed.
function standIns(options: {
  writes?: boolean;
  session?: SessionPerson | null | "throws";
  intent?: CreatePaymentIntentResult | "throws";
  payment?: CreatePaymentResult | "throws";
  attach?: AttachGatewayPaymentResult | "throws";
} = {}) {
  const calls: string[] = [];
  const intents: CreatePaymentIntentArgs[] = [];
  const payments: CreatePaymentRequest[] = [];
  const attaches: AttachGatewayPaymentArgs[] = [];
  const deps: StartPaymentDeps = {
    writesEnabled: () => {
      calls.push("writes");
      return options.writes ?? true;
    },
    getSession: async () => {
      calls.push("session");
      if (options.session === "throws") {
        throw new Error("down");
      }
      return options.session === undefined ? PERSON : options.session;
    },
    newReference: () => {
      calls.push("reference");
      return REFERENCE;
    },
    createPaymentIntent: async (args) => {
      calls.push("intent");
      intents.push(args);
      if (options.intent === "throws") {
        throw new Error("down");
      }
      return options.intent ?? { status: "started", reference: args.reference, amountKobo: args.amountKobo };
    },
    createPayment: async (request) => {
      calls.push("payment");
      payments.push(request);
      if (options.payment === "throws") {
        throw new Error("down");
      }
      return options.payment ?? { status: "created", gatewayPaymentId: GATEWAY_ID, checkoutUrl: CHECKOUT };
    },
    attachGatewayPayment: async (args) => {
      calls.push("attach");
      attaches.push(args);
      if (options.attach === "throws") {
        throw new Error("down");
      }
      return options.attach ?? { status: "attached" };
    },
  };
  return { deps, calls, intents, payments, attaches };
}

const amountForm = (amount = "1,500.50") => formWith({ amount });

describe("starting a payment: the happy path", () => {
  it("runs every step in the planned order and goes to the checkout", async () => {
    const s = standIns();
    assert.equal(await runStartPayment(amountForm(), s.deps), CHECKOUT);
    assert.deepEqual(s.calls, ["writes", "session", "reference", "intent", "payment", "attach"]);
  });

  it("saves FamilyFi's payment for the session's person, with the server's reference and the read amount", async () => {
    const s = standIns();
    await runStartPayment(amountForm(), s.deps);
    assert.deepEqual(s.intents, [{ customerId: PERSON.customerId, amountKobo: BigInt(150050), reference: REFERENCE }]);
  });

  it("asks the payment company with the same reference and amount, in naira kobo", async () => {
    const s = standIns();
    await runStartPayment(amountForm(), s.deps);
    assert.deepEqual(s.payments, [{ merchantReference: REFERENCE, amountKobo: 150050, currency: "NGN" }]);
  });

  it("records the payment company's id against the same person and reference", async () => {
    const s = standIns();
    await runStartPayment(amountForm(), s.deps);
    assert.deepEqual(s.attaches, [{ customerId: PERSON.customerId, reference: REFERENCE, gatewayPaymentId: GATEWAY_ID }]);
  });

  it("a partner's session starts the payment as the partner", async () => {
    const partner = { ...PERSON, customerId: "d2d2d2d2-dddd-4ddd-8ddd-dddddddddddd" };
    const s = standIns({ session: partner });
    await runStartPayment(amountForm(), s.deps);
    assert.equal(s.intents[0].customerId, partner.customerId);
  });
});

describe("starting a payment: nothing from the form decides who or which household", () => {
  it("form fields naming a household, a person, a reference or an amount in kobo change nothing", async () => {
    const s = standIns();
    const form = formWith({
      amount: "100",
      household_id: OTHER_HOUSEHOLD,
      householdId: OTHER_HOUSEHOLD,
      customer_id: STRANGER,
      customerId: STRANGER,
      reference: "fp_ZZZZZZZZZZZZZZZZZZZZZZZZZZ",
      amount_kobo: "1",
      merchantReference: "fp_ZZZZZZZZZZZZZZZZZZZZZZZZZZ",
    });
    await runStartPayment(form, s.deps);
    assert.equal(s.intents[0].customerId, PERSON.customerId);
    assert.equal(s.intents[0].reference, REFERENCE);
    assert.equal(s.intents[0].amountKobo, BigInt(10000));
    const text = JSON.stringify([s.intents, s.payments, s.attaches], (_key, value) => (typeof value === "bigint" ? value.toString() : value));
    for (const word of [OTHER_HOUSEHOLD, STRANGER, "ZZZZ"]) {
      assert.ok(!text.includes(word), word);
    }
  });

  it("only the amount field is ever read", async () => {
    const read: string[] = [];
    const form = { get: (name: string) => (read.push(name), "100") };
    await runStartPayment(form, standIns().deps);
    assert.deepEqual(read, ["amount"]);
  });
});

describe("starting a payment: the order of refusals", () => {
  it("writes off: the paused code, and nothing else is called, not even the session", async () => {
    const s = standIns({ writes: false, session: null });
    assert.equal(await runStartPayment(amountForm("abc"), s.deps), "/app/add-money?error=writes_off");
    assert.deepEqual(s.calls, ["writes"]);
  });

  it("no session: /sign-in, before the amount is read, and nothing is saved", async () => {
    const s = standIns({ session: null });
    assert.equal(await runStartPayment(amountForm("abc"), s.deps), "/sign-in");
    assert.deepEqual(s.calls, ["writes", "session"]);
  });

  it("a session check that fails counts as no session", async () => {
    const s = standIns({ session: "throws" });
    assert.equal(await runStartPayment(amountForm(), s.deps), "/sign-in");
    assert.deepEqual(s.calls, ["writes", "session"]);
  });

  for (const [label, amount, code] of [
    ["letters", "abc", "bad_amount"],
    ["empty", "", "bad_amount"],
    ["zero", "0", "bad_amount"],
    ["three decimals", "1.234", "bad_amount"],
    ["one kobo over ₦1,000,000", "1000000.01", "too_large"],
  ] as const) {
    it(`an amount that is ${label}: ${code}, before any reference or save`, async () => {
      const s = standIns();
      assert.equal(await runStartPayment(amountForm(amount), s.deps), `/app/add-money?error=${code}`);
      assert.deepEqual(s.calls, ["writes", "session"]);
    });
  }

  it("a missing amount field is bad_amount", async () => {
    const s = standIns();
    assert.equal(await runStartPayment(new FormData(), s.deps), "/app/add-money?error=bad_amount");
  });

  for (const code of ["limit_attempts", "too_many_pending", "ceiling", "unknown"] as const) {
    it(`FamilyFi's save refused as ${code}: that code, and the payment company is never asked`, async () => {
      const s = standIns({ intent: { status: "refused", code } });
      assert.equal(await runStartPayment(amountForm(), s.deps), `/app/add-money?error=${code}`);
      assert.deepEqual(s.calls, ["writes", "session", "reference", "intent"]);
    });
  }

  it("FamilyFi's save throwing: unknown, and the payment company is never asked", async () => {
    const s = standIns({ intent: "throws" });
    assert.equal(await runStartPayment(amountForm(), s.deps), "/app/add-money?error=unknown");
    assert.ok(!s.calls.includes("payment"));
  });
});

describe("starting a payment: the payment company failing after FamilyFi's save", () => {
  for (const code of ["bad_request", "duplicate_reference", "not_set_up", "unavailable"] as const) {
    it(`refused as ${code}: unknown, nothing is attached, and no checkout`, async () => {
      const s = standIns({ payment: { status: "refused", code } });
      assert.equal(await runStartPayment(amountForm(), s.deps), "/app/add-money?error=unknown");
      assert.deepEqual(s.calls, ["writes", "session", "reference", "intent", "payment"]);
    });
  }

  it("throwing: unknown", async () => {
    const s = standIns({ payment: "throws" });
    assert.equal(await runStartPayment(amountForm(), s.deps), "/app/add-money?error=unknown");
    assert.ok(!s.calls.includes("attach"));
  });

  for (const address of ["javascript:alert(1)", "/gateway/checkout/x", "", "not an address", "ftp://familyfi.test/x"]) {
    it(`a checkout address that is not http or https (${JSON.stringify(address)}): unknown`, async () => {
      const s = standIns({ payment: { status: "created", gatewayPaymentId: GATEWAY_ID, checkoutUrl: address } });
      assert.equal(await runStartPayment(amountForm(), s.deps), "/app/add-money?error=unknown");
    });
  }
});

describe("starting a payment: attaching failing still goes to the checkout", () => {
  for (const attach of [
    { status: "refused", code: "not_found" },
    { status: "refused", code: "not_pending" },
    { status: "refused", code: "gateway_id_differs" },
    { status: "refused", code: "unknown" },
    "throws",
  ] as const) {
    it(`attach ${typeof attach === "string" ? attach : attach.code}: still the checkout`, async () => {
      const s = standIns({ attach: attach as AttachGatewayPaymentResult | "throws" });
      assert.equal(await runStartPayment(amountForm(), s.deps), CHECKOUT);
    });
  }

  it("attach unchanged (already recorded): the checkout", async () => {
    const s = standIns({ attach: { status: "unchanged" } });
    assert.equal(await runStartPayment(amountForm(), s.deps), CHECKOUT);
  });
});

describe("the Add money refusal codes in the address", () => {
  it("every start refusal goes to a fixed /app/add-money address", () => {
    for (const code of START_REFUSAL_CODES) {
      assert.equal(startRefusalPath(code), `/app/add-money?error=${code}`);
      assert.equal(readStartRefusalCode(code), code);
    }
  });

  it("anything else in the address is no refusal", () => {
    for (const value of [undefined, "", "added", "not_enough", "bad_accounts", "replayed", "CEILING", ["ceiling"], "ceiling ", "<script>"]) {
      assert.equal(readStartRefusalCode(value), null, JSON.stringify(value));
    }
  });

  it("each code's sentence is the approved one", () => {
    assert.equal(startRefusalSentence("limit_attempts"), "You have started too many payments today. Please try again tomorrow.");
    assert.equal(startRefusalSentence("too_many_pending"), "You already have payments waiting. Finish or close one before starting another.");
    assert.equal(startRefusalSentence("ceiling"), "This wallet has reached its limit, so no more money can be added.");
    assert.equal(startRefusalSentence("writes_off"), "Money movement is paused right now. Please try again later.");
    assert.equal(startRefusalSentence("bad_amount"), "Please enter an amount like 1,000 or 1,000.50.");
    assert.equal(startRefusalSentence("too_large"), "The most you can move at once is ₦1,000,000.");
    assert.equal(startRefusalSentence("unknown"), "We could not move the money right now. Please check the statement before trying again.");
  });
});
