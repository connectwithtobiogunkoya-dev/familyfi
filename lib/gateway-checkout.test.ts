// Tests for the simulated payment company's checkout page, its deliveries
// and its store (Slice 7, step 7b).
//
// Run with:  npm test
//
// Stand-ins only: a stand-in store (or a stand-in database call), a
// stand-in signer and a stand-in sender. Nothing here reaches a database,
// a network or a real secret.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  CHECKOUT_TEXT,
  MAX_SENDS_PER_EVENT,
  checkoutPagePath,
  chooseOutcome,
  formatAmount,
  loadCheckout,
  readActionResult,
  readOutcome,
  sendAgain,
  type CheckoutDeps,
} from "./gateway/checkout-core.ts";
import { newEventId } from "./gateway/client-core.ts";
import { DELIVERY_TIMEOUT_MS, WEBHOOK_PATH, deliverMessage, sendWithFetch, type FetchLike, type SendAnswer } from "./gateway/delivery-core.ts";
import { makeGatewayStore, type CheckoutOutcome, type CheckoutStore, type GatewayRpc } from "./gateway/store-core.ts";
import { readWebhookMessage } from "./payments-webhook-core.ts";

const TOKEN = "ct_0123456789ABCDEFGHJKMNPQRS";
const OTHER_TOKEN = "ct_ZZZZZZZZZZZZZZZZZZZZZZZZZZ";
const EVENT = "evt_0123456789ABCDEFGHJKMNPQRS";
const REFERENCE = "fp_0123456789ABCDEFGHJKMNPQRS";
const BASE = "http://localhost:3000";
const BODY = `{"id":"${EVENT}","type":"payment.succeeded","created":1795000000,"data":{"reference":"${REFERENCE}","amount_kobo":250000,"currency":"NGN"}}`;

// ---------------------------------------------------------------------
// A stand-in payment company: one payment in memory, with the same rules
// as the gw_ functions.
// ---------------------------------------------------------------------

type StandIn = CheckoutStore & {
  payment: { status: "pending" | CheckoutOutcome; expired: boolean; amountKobo: number };
  event: { eventId: string; body: string } | null;
  deliveries: Array<{ eventId: string; httpStatus: number | null }>;
  calls: string[];
};

function standInStore(options: { status?: "pending" | CheckoutOutcome; expired?: boolean; sends?: number; down?: boolean } = {}): StandIn {
  const store: StandIn = {
    payment: { status: options.status ?? "pending", expired: options.expired ?? false, amountKobo: 250000 },
    event: options.status === "succeeded" || options.status === "failed" ? { eventId: EVENT, body: BODY } : null,
    deliveries: Array.from({ length: options.sends ?? 0 }, () => ({ eventId: EVENT, httpStatus: 200 })),
    calls: [],
    async getCheckout(token) {
      store.calls.push("getCheckout");
      if (options.down) return { status: "unavailable" };
      if (token !== TOKEN) return { status: "not_found" };
      return {
        status: "found",
        paymentStatus: store.payment.status,
        amountKobo: store.payment.amountKobo,
        expired: store.payment.expired,
        merchantReference: store.payment.status === "pending" ? null : REFERENCE,
      };
    },
    async completePayment(token, outcome, eventId) {
      store.calls.push(`completePayment:${outcome}:${eventId}`);
      if (options.down) return { status: "unavailable" };
      if (token !== TOKEN) return { status: "not_found" };
      if (store.payment.status !== "pending") {
        return { status: "already_completed", outcome: store.payment.status, merchantReference: REFERENCE };
      }
      if (outcome !== "abandoned" && store.payment.expired) return { status: "expired" };
      store.payment.status = outcome;
      if (outcome === "abandoned") return { status: "completed", outcome, merchantReference: REFERENCE, eventId: null };
      store.event = { eventId: eventId as string, body: BODY.replace(EVENT, eventId as string) };
      return { status: "completed", outcome, merchantReference: REFERENCE, eventId };
    },
    async getEvent(token) {
      store.calls.push("getEvent");
      if (options.down) return { status: "unavailable" };
      if (token !== TOKEN) return { status: "not_found" };
      if (store.event === null) return { status: "no_event" };
      return { status: "found", ...store.event, sends: store.deliveries.filter((d) => d.eventId === store.event?.eventId).length };
    },
    async recordDelivery(eventId, httpStatus) {
      store.calls.push(`recordDelivery:${httpStatus}`);
      store.deliveries.push({ eventId, httpStatus });
      const result = httpStatus === null ? "no_answer" : httpStatus >= 200 && httpStatus <= 299 ? "delivered" : "http_error";
      return { status: "recorded", result, sends: store.deliveries.length };
    },
  };
  return store;
}

type Sent = { url: string; body: string; header: string };

function deps(store: CheckoutStore, options: { answer?: SendAnswer; signed?: boolean; appBaseUrl?: string | null } = {}) {
  const sent: Sent[] = [];
  let signs = 0;
  const value: CheckoutDeps = {
    store,
    sign: (rawBody) => {
      signs += 1;
      return options.signed === false ? { status: "not_set_up" } : { status: "signed", header: `t=${signs},v1=${"a".repeat(64)}` };
    },
    send: async (url, body, header) => {
      sent.push({ url, body, header });
      return options.answer ?? { status: "answered", httpStatus: 200 };
    },
    appBaseUrl: options.appBaseUrl === undefined ? BASE : options.appBaseUrl,
    newEventId: () => EVENT,
  };
  return { deps: value, sent };
}

// ---------------------------------------------------------------------
// The page's states
// ---------------------------------------------------------------------

describe("the checkout page: what it shows", () => {
  it("a waiting payment shows the amount and the three choices", async () => {
    const view = await loadCheckout(TOKEN, deps(standInStore()).deps);
    assert.deepEqual(view, { kind: "choose", amountKobo: 250000 });
  });

  it("a token not in the expected form is not found, and the store is never asked", async () => {
    const store = standInStore();
    for (const token of ["", "ct_short", "../app", `${TOKEN}x`, "ct_IIIIIIIIIIIIIIIIIIIIIIIIII", 42, null]) {
      assert.deepEqual(await loadCheckout(token, deps(store).deps), { kind: "not_found" });
    }
    assert.deepEqual(store.calls, []);
  });

  it("an unknown token is not found", async () => {
    assert.deepEqual(await loadCheckout(OTHER_TOKEN, deps(standInStore()).deps), { kind: "not_found" });
  });

  it("signing not set up: the not-set-up state, and the store is never asked", async () => {
    const store = standInStore();
    assert.deepEqual(await loadCheckout(TOKEN, deps(store, { signed: false }).deps), { kind: "not_set_up" });
    assert.deepEqual(store.calls, []);
  });

  it("APP_BASE_URL missing or bad: the not-set-up state, and the store is never asked", async () => {
    const store = standInStore();
    assert.deepEqual(await loadCheckout(TOKEN, deps(store, { appBaseUrl: null }).deps), { kind: "not_set_up" });
    assert.deepEqual(store.calls, []);
  });

  it("a signer that throws counts as not set up", async () => {
    const { deps: d } = deps(standInStore());
    d.sign = () => {
      throw new Error("no key");
    };
    assert.deepEqual(await loadCheckout(TOKEN, d), { kind: "not_set_up" });
  });

  it("the store unreachable: the unavailable state", async () => {
    assert.deepEqual(await loadCheckout(TOKEN, deps(standInStore({ down: true })).deps), { kind: "unavailable" });
    const throwing = standInStore();
    throwing.getCheckout = async () => {
      throw new Error("down");
    };
    assert.deepEqual(await loadCheckout(TOKEN, deps(throwing).deps), { kind: "unavailable" });
  });

  it("an expired waiting payment: the expired state, with Return to Add money and no reference", async () => {
    const view = await loadCheckout(TOKEN, deps(standInStore({ expired: true })).deps);
    assert.deepEqual(view, { kind: "expired", amountKobo: 250000, returnUrl: `${BASE}/app/add-money` });
    assert.ok(!JSON.stringify(view).includes(REFERENCE));
  });

  for (const outcome of ["succeeded", "failed"] as const) {
    it(`finished (${outcome}): the outcome, Return with the reference, and Send again`, async () => {
      const view = await loadCheckout(TOKEN, deps(standInStore({ status: outcome })).deps);
      assert.deepEqual(view, {
        kind: "finished",
        outcome,
        amountKobo: 250000,
        returnUrl: `${BASE}/app/add-money/return?reference=${REFERENCE}`,
        canSendAgain: true,
      });
    });
  }

  it("finished (closed): Return, but no Send again, and the message store is not asked", async () => {
    const store = standInStore({ status: "abandoned" });
    const view = await loadCheckout(TOKEN, deps(store).deps);
    assert.deepEqual(view, {
      kind: "finished",
      outcome: "abandoned",
      amountKobo: 250000,
      returnUrl: `${BASE}/app/add-money/return?reference=${REFERENCE}`,
      canSendAgain: false,
    });
    assert.ok(!store.calls.includes("getEvent"));
  });

  it("an expired payment that was finished in time still shows its finished state", async () => {
    const view = await loadCheckout(TOKEN, deps(standInStore({ status: "succeeded", expired: true })).deps);
    assert.equal(view.kind, "finished");
  });

  it("a finished payment with no reference from the store is unavailable", async () => {
    const store = standInStore({ status: "succeeded" });
    store.getCheckout = async () => ({ status: "found", paymentStatus: "succeeded", amountKobo: 1, expired: false, merchantReference: null });
    assert.deepEqual(await loadCheckout(TOKEN, deps(store).deps), { kind: "unavailable" });
  });

  it("Send again is offered up to 9 sends, and hidden at 10", async () => {
    const nine = await loadCheckout(TOKEN, deps(standInStore({ status: "succeeded", sends: MAX_SENDS_PER_EVENT - 1 })).deps);
    const ten = await loadCheckout(TOKEN, deps(standInStore({ status: "succeeded", sends: MAX_SENDS_PER_EVENT })).deps);
    assert.equal(MAX_SENDS_PER_EVENT, 10);
    assert.equal(nine.kind === "finished" && nine.canSendAgain, true);
    assert.equal(ten.kind === "finished" && ten.canSendAgain, false);
  });

  it("Send again is hidden if the message cannot be read", async () => {
    const store = standInStore({ status: "succeeded" });
    store.getEvent = async () => ({ status: "unavailable" });
    const view = await loadCheckout(TOKEN, deps(store).deps);
    assert.equal(view.kind === "finished" && view.canSendAgain, false);
  });
});

// ---------------------------------------------------------------------
// The buttons
// ---------------------------------------------------------------------

describe("the checkout page: Pay, Decline and Close", () => {
  for (const outcome of ["succeeded", "failed"] as const) {
    it(`${outcome}: completes with a new message id, then sends that message once to APP_BASE_URL + the webhook path`, async () => {
      const store = standInStore();
      const { deps: d, sent } = deps(store);
      assert.equal(await chooseOutcome(TOKEN, outcome, d), "shown");
      assert.equal(store.payment.status, outcome);
      assert.ok(store.calls.includes(`completePayment:${outcome}:${EVENT}`));
      assert.equal(sent.length, 1);
      assert.equal(sent[0].url, `${BASE}${WEBHOOK_PATH}`);
      assert.equal(sent[0].url, "http://localhost:3000/api/payments/webhook");
      assert.equal(sent[0].body, store.event?.body);
      assert.deepEqual(store.deliveries, [{ eventId: EVENT, httpStatus: 200 }]);
    });
  }

  it("the message sent is exactly the stored text, which the webhook's reader accepts", async () => {
    const store = standInStore();
    const { deps: d, sent } = deps(store);
    await chooseOutcome(TOKEN, "succeeded", d);
    assert.ok(readWebhookMessage(sent[0].body) !== null);
  });

  it("close: completes with no message id, sends nothing, records nothing", async () => {
    const store = standInStore();
    const { deps: d, sent } = deps(store);
    assert.equal(await chooseOutcome(TOKEN, "abandoned", d), "shown");
    assert.equal(store.payment.status, "abandoned");
    assert.ok(store.calls.includes("completePayment:abandoned:null"));
    assert.equal(sent.length, 0);
    assert.equal(store.deliveries.length, 0);
  });

  it("already completed: no second choice is made and nothing is sent", async () => {
    const store = standInStore({ status: "succeeded", sends: 1 });
    const { deps: d, sent } = deps(store);
    assert.equal(await chooseOutcome(TOKEN, "failed", d), "shown");
    assert.equal(store.payment.status, "succeeded");
    assert.equal(sent.length, 0);
    assert.equal(store.deliveries.length, 1);
  });

  it("expired: Pay and Decline save nothing and send nothing; Close is still allowed", async () => {
    for (const outcome of ["succeeded", "failed"] as const) {
      const store = standInStore({ expired: true });
      const { deps: d, sent } = deps(store);
      assert.equal(await chooseOutcome(TOKEN, outcome, d), "shown");
      assert.equal(store.payment.status, "pending");
      assert.equal(sent.length, 0);
    }
    const store = standInStore({ expired: true });
    assert.equal(await chooseOutcome(TOKEN, "abandoned", deps(store).deps), "shown");
    assert.equal(store.payment.status, "abandoned");
  });

  it("signing not set up: nothing is saved and nothing is sent", async () => {
    for (const outcome of ["succeeded", "failed", "abandoned"]) {
      const store = standInStore();
      const { deps: d, sent } = deps(store, { signed: false });
      assert.equal(await chooseOutcome(TOKEN, outcome, d), "shown");
      assert.deepEqual(store.calls, []);
      assert.equal(sent.length, 0);
    }
  });

  it("APP_BASE_URL missing or bad: nothing is saved and nothing is sent", async () => {
    const store = standInStore();
    const { deps: d, sent } = deps(store, { appBaseUrl: null });
    assert.equal(await chooseOutcome(TOKEN, "succeeded", d), "shown");
    assert.deepEqual(store.calls, []);
    assert.equal(sent.length, 0);
  });

  it("a bad token or a choice not on the list: nothing is saved", async () => {
    const store = standInStore();
    for (const [token, choice] of [["ct_short", "succeeded"], [TOKEN, "refunded"], [TOKEN, null], [null, "failed"]] as const) {
      assert.equal(await chooseOutcome(token, choice, deps(store).deps), "shown");
    }
    assert.deepEqual(store.calls, []);
  });

  it("the store unreachable: unavailable, and nothing is sent", async () => {
    const store = standInStore({ down: true });
    const { deps: d, sent } = deps(store);
    assert.equal(await chooseOutcome(TOKEN, "succeeded", d), "unavailable");
    assert.equal(sent.length, 0);
    const throwing = standInStore();
    throwing.completePayment = async () => {
      throw new Error("down");
    };
    assert.equal(await chooseOutcome(TOKEN, "succeeded", deps(throwing).deps), "unavailable");
  });

  it("the outcome is saved before anything is sent, whatever the webhook answers", async () => {
    const store = standInStore();
    const { deps: d } = deps(store, { answer: { status: "no_answer" } });
    assert.equal(await chooseOutcome(TOKEN, "succeeded", d), "not_delivered");
    assert.equal(store.payment.status, "succeeded");
    assert.deepEqual(store.calls.slice(0, 1), [`completePayment:succeeded:${EVENT}`]);
  });
});

// ---------------------------------------------------------------------
// What each webhook answer means (step 7 plan, section 3)
// ---------------------------------------------------------------------

describe("each webhook answer: what is recorded, and what the page shows", () => {
  const rows: Array<{ name: string; answer: SendAnswer; recorded: number | null; page: "shown" | "not_delivered" }> = [
    { name: "200", answer: { status: "answered", httpStatus: 200 }, recorded: 200, page: "shown" },
    { name: "204 (any 2xx)", answer: { status: "answered", httpStatus: 204 }, recorded: 204, page: "shown" },
    { name: "401", answer: { status: "answered", httpStatus: 401 }, recorded: 401, page: "not_delivered" },
    { name: "429", answer: { status: "answered", httpStatus: 429 }, recorded: 429, page: "not_delivered" },
    { name: "503", answer: { status: "answered", httpStatus: 503 }, recorded: 503, page: "not_delivered" },
    { name: "400 (another non-2xx)", answer: { status: "answered", httpStatus: 400 }, recorded: 400, page: "not_delivered" },
    { name: "302 (a redirect, not followed)", answer: { status: "answered", httpStatus: 302 }, recorded: 302, page: "not_delivered" },
    { name: "no answer or a timeout", answer: { status: "no_answer" }, recorded: null, page: "not_delivered" },
  ];

  for (const row of rows) {
    it(`${row.name}: recorded as ${row.recorded === null ? "null (no_answer)" : row.recorded}; the page shows ${row.page}`, async () => {
      const store = standInStore();
      const { deps: d } = deps(store, { answer: row.answer });
      assert.equal(await chooseOutcome(TOKEN, "succeeded", d), row.page);
      assert.deepEqual(store.deliveries, [{ eventId: EVENT, httpStatus: row.recorded }]);
    });
  }

  it("the page's result is only a fixed word: never a status code, reason or body", async () => {
    for (const row of rows) {
      const result = await chooseOutcome(TOKEN, "succeeded", deps(standInStore(), { answer: row.answer }).deps);
      assert.ok(["shown", "not_delivered"].includes(result));
    }
  });

  it("a sender that throws counts as no answer, and is recorded as null", async () => {
    const store = standInStore();
    const { deps: d } = deps(store);
    d.send = async () => {
      throw new Error("refused");
    };
    assert.equal(await chooseOutcome(TOKEN, "succeeded", d), "not_delivered");
    assert.deepEqual(store.deliveries, [{ eventId: EVENT, httpStatus: null }]);
  });

  it("a record that fails does not change what the page shows", async () => {
    const store = standInStore();
    store.recordDelivery = async () => {
      throw new Error("down");
    };
    assert.equal(await chooseOutcome(TOKEN, "succeeded", deps(store).deps), "shown");
  });
});

// ---------------------------------------------------------------------
// Send the message again
// ---------------------------------------------------------------------

describe("Send the message again", () => {
  it("sends the same id and text with a fresh signature, and records it", async () => {
    const store = standInStore({ status: "succeeded", sends: 1 });
    const { deps: d, sent } = deps(store);
    assert.equal(await sendAgain(TOKEN, d), "shown");
    assert.equal(await sendAgain(TOKEN, d), "shown");
    assert.equal(sent.length, 2);
    assert.equal(sent[0].body, BODY);
    assert.equal(sent[1].body, BODY);
    assert.notEqual(sent[0].header, sent[1].header);
    assert.deepEqual(store.deliveries.map((x) => x.eventId), [EVENT, EVENT, EVENT]);
  });

  it("at 10 sends nothing more is sent or recorded", async () => {
    const store = standInStore({ status: "succeeded", sends: MAX_SENDS_PER_EVENT });
    const { deps: d, sent } = deps(store);
    assert.equal(await sendAgain(TOKEN, d), "shown");
    assert.equal(sent.length, 0);
    assert.equal(store.deliveries.length, MAX_SENDS_PER_EVENT);
  });

  it("from 9 sends, one more is allowed, then the limit holds", async () => {
    const store = standInStore({ status: "succeeded", sends: MAX_SENDS_PER_EVENT - 1 });
    const { deps: d, sent } = deps(store);
    await sendAgain(TOKEN, d);
    await sendAgain(TOKEN, d);
    assert.equal(sent.length, 1);
    assert.equal(store.deliveries.length, MAX_SENDS_PER_EVENT);
  });

  it("after closing, or while waiting, there is no message: nothing is sent", async () => {
    for (const status of ["abandoned", "pending"] as const) {
      const store = standInStore({ status });
      const { deps: d, sent } = deps(store);
      assert.equal(await sendAgain(TOKEN, d), "shown");
      assert.equal(sent.length, 0);
    }
  });

  it("a failed send again shows the could-not-deliver sentence", async () => {
    const store = standInStore({ status: "failed" });
    assert.equal(await sendAgain(TOKEN, deps(store, { answer: { status: "answered", httpStatus: 503 } }).deps), "not_delivered");
  });

  it("not set up, or a bad token: nothing is read or sent", async () => {
    for (const options of [{ signed: false }, { appBaseUrl: null }]) {
      const store = standInStore({ status: "succeeded" });
      const { deps: d, sent } = deps(store, options);
      assert.equal(await sendAgain(TOKEN, d), "shown");
      assert.deepEqual(store.calls, []);
      assert.equal(sent.length, 0);
    }
    const store = standInStore({ status: "succeeded" });
    assert.equal(await sendAgain("ct_short", deps(store).deps), "shown");
    assert.deepEqual(store.calls, []);
  });

  it("the store unreachable: unavailable", async () => {
    assert.equal(await sendAgain(TOKEN, deps(standInStore({ status: "succeeded", down: true })).deps), "unavailable");
  });
});

// ---------------------------------------------------------------------
// One delivery, and the real sender with a stand-in fetch
// ---------------------------------------------------------------------

describe("one delivery", () => {
  it("not set up: nothing is sent or recorded", async () => {
    const recorded: unknown[] = [];
    const sentTo: string[] = [];
    for (const appBaseUrl of [null, BASE]) {
      const result = await deliverMessage(
        { eventId: EVENT, body: BODY },
        {
          appBaseUrl,
          sign: () => ({ status: appBaseUrl === null ? "signed" : "not_set_up" }) as never,
          send: async (url) => {
            sentTo.push(url);
            return { status: "answered", httpStatus: 200 };
          },
          record: async (...args) => recorded.push(args),
        },
      );
      assert.equal(result, "not_set_up");
    }
    assert.deepEqual(sentTo, []);
    assert.deepEqual(recorded, []);
  });

  it("signs the exact text it sends", async () => {
    let signed = "";
    let sentBody = "";
    await deliverMessage(
      { eventId: EVENT, body: BODY },
      {
        appBaseUrl: BASE,
        sign: (rawBody) => {
          signed = rawBody;
          return { status: "signed", header: "t=1,v1=x" };
        },
        send: async (_url, body) => {
          sentBody = body;
          return { status: "answered", httpStatus: 200 };
        },
        record: async () => undefined,
      },
    );
    assert.equal(signed, BODY);
    assert.equal(sentBody, BODY);
  });
});

describe("the real sender, with a stand-in fetch", () => {
  it("sends a POST with the signature, JSON, no redirect followed, no cache and a 5 second limit", async () => {
    let seen: Parameters<FetchLike> | null = null;
    const answer = await sendWithFetch(`${BASE}${WEBHOOK_PATH}`, BODY, "t=1,v1=abc", async (...args) => {
      seen = args;
      return { status: 200, body: null };
    });
    assert.deepEqual(answer, { status: "answered", httpStatus: 200 });
    assert.ok(seen !== null);
    const [url, init] = seen as Parameters<FetchLike>;
    assert.equal(url, "http://localhost:3000/api/payments/webhook");
    assert.equal(init.method, "POST");
    assert.equal(init.body, BODY);
    assert.equal(init.redirect, "manual");
    assert.equal(init.cache, "no-store");
    assert.ok(init.signal instanceof AbortSignal);
    assert.deepEqual(init.headers, { "Content-Type": "application/json", "FamilyFi-Gateway-Signature": "t=1,v1=abc" });
    assert.equal(DELIVERY_TIMEOUT_MS, 5000);
  });

  it("gives back the status code as it is, including a redirect's", async () => {
    for (const status of [200, 302, 401, 429, 503]) {
      assert.deepEqual(await sendWithFetch(BASE, BODY, "h", async () => ({ status })), { status: "answered", httpStatus: status });
    }
  });

  it("a timeout or a failure is no answer", async () => {
    const timedOut = await sendWithFetch(BASE, BODY, "h", async () => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    });
    assert.deepEqual(timedOut, { status: "no_answer" });
    const refused = await sendWithFetch(BASE, BODY, "h", async () => {
      throw new TypeError("fetch failed");
    });
    assert.deepEqual(refused, { status: "no_answer" });
  });

  it("a status code outside 100 to 599 is no answer", async () => {
    assert.deepEqual(await sendWithFetch(BASE, BODY, "h", async () => ({ status: 0 })), { status: "no_answer" });
  });

  it("never reads the answer's body, only cancels it", async () => {
    let cancelled = false;
    await sendWithFetch(BASE, BODY, "h", async () => ({
      status: 200,
      body: {
        async cancel() {
          cancelled = true;
        },
      },
    }));
    assert.equal(cancelled, true);
  });
});

// ---------------------------------------------------------------------
// The small pieces
// ---------------------------------------------------------------------

describe("the checkout page's small pieces", () => {
  it("formats the amount in naira", () => {
    assert.equal(formatAmount(250000), "₦2,500.00");
    assert.equal(formatAmount(1), "₦0.01");
    assert.equal(formatAmount(100000000), "₦1,000,000.00");
    assert.equal(formatAmount(123456789), "₦1,234,567.89");
  });

  it("the page is sent back to its own token, with at most one fixed word", () => {
    assert.equal(checkoutPagePath(TOKEN, "shown"), `/gateway/checkout/${TOKEN}`);
    assert.equal(checkoutPagePath(TOKEN, "not_delivered"), `/gateway/checkout/${TOKEN}?result=not_delivered`);
    assert.equal(checkoutPagePath(TOKEN, "unavailable"), `/gateway/checkout/${TOKEN}?result=unavailable`);
    for (const bad of ["//evil.example", "https://evil.example", "ct_short", null, 1]) {
      assert.equal(checkoutPagePath(bad, "shown"), "/gateway/checkout/unknown");
    }
  });

  it("reads only known words from the address and the form", () => {
    assert.equal(readActionResult("not_delivered"), "not_delivered");
    assert.equal(readActionResult("unavailable"), "unavailable");
    for (const other of ["shown", "401", ["not_delivered"], undefined]) {
      assert.equal(readActionResult(other), null);
    }
    assert.equal(readOutcome("succeeded"), "succeeded");
    assert.equal(readOutcome("abandoned"), "abandoned");
    assert.equal(readOutcome("pending"), null);
  });

  it("new message ids are evt_ and 26 Crockford characters", () => {
    const id = newEventId();
    assert.match(id, /^evt_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$/);
    assert.notEqual(newEventId(), id);
    assert.equal(newEventId(() => new Uint8Array(17)), "evt_00000000000000000000000000");
  });

  it("every sentence is the approved wording", () => {
    assert.equal(CHECKOUT_TEXT.notSetUp, "This test payment company is not set up right now.");
    assert.equal(CHECKOUT_TEXT.expired, "This test payment has expired. Return to FamilyFi to start again.");
    assert.equal(CHECKOUT_TEXT.unavailable, "The test payment company could not be reached right now. Please try again.");
    assert.equal(CHECKOUT_TEXT.notDelivered, "The message to FamilyFi could not be delivered. You can send it again.");
    assert.equal(CHECKOUT_TEXT.name, "Hearth Pay (simulated test payments)");
  });
});

// ---------------------------------------------------------------------
// The store's answer checks, with a stand-in database call
// ---------------------------------------------------------------------

describe("the payment company's store", () => {
  function rpcAnswering(data: unknown, error: unknown = null) {
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const rpc: GatewayRpc = async (name, args) => {
      calls.push({ name, args });
      return { data, error };
    };
    return { rpc, calls };
  }

  it("calls each gw_ function with its exact arguments", async () => {
    const { rpc, calls } = rpcAnswering({});
    const store = makeGatewayStore(rpc);
    await store.insertPayment({ checkoutToken: TOKEN, merchantReference: REFERENCE, amountKobo: 1, currency: "NGN" });
    await store.findPayment("f9000000-0000-4000-8000-000000000001");
    await store.getCheckout(TOKEN);
    await store.completePayment(TOKEN, "succeeded", EVENT);
    await store.getEvent(TOKEN);
    await store.recordDelivery(EVENT, null);
    assert.deepEqual(calls, [
      { name: "gw_create_payment", args: { p_checkout_token: TOKEN, p_merchant_reference: REFERENCE, p_amount_kobo: 1, p_currency: "NGN" } },
      { name: "gw_get_payment", args: { p_id: "f9000000-0000-4000-8000-000000000001" } },
      { name: "gw_get_checkout", args: { p_checkout_token: TOKEN } },
      { name: "gw_complete_payment", args: { p_checkout_token: TOKEN, p_outcome: "succeeded", p_event_id: EVENT } },
      { name: "gw_get_event", args: { p_checkout_token: TOKEN } },
      { name: "gw_record_delivery", args: { p_event_id: EVENT, p_http_status: null } },
    ]);
  });

  it("an error, a throw or an odd answer is unavailable", async () => {
    const throwing = makeGatewayStore(async () => {
      throw new Error("down");
    });
    assert.deepEqual(await throwing.getCheckout(TOKEN), { status: "unavailable" });
    assert.deepEqual(await makeGatewayStore(rpcAnswering(null, { message: "x" }).rpc).getEvent(TOKEN), { status: "unavailable" });
    assert.deepEqual(await makeGatewayStore(rpcAnswering("found").rpc).getEvent(TOKEN), { status: "unavailable" });
    assert.deepEqual(await makeGatewayStore(rpcAnswering({ status: "recorded", result: "lost", sends: 1 }).rpc).recordDelivery(EVENT, 200), { status: "unavailable" });
  });

  it("reads a waiting checkout without a reference, and refuses one that carries it", async () => {
    const waiting = { status: "found", payment_status: "pending", amount_kobo: 250000, expired: false };
    assert.deepEqual(await makeGatewayStore(rpcAnswering(waiting).rpc).getCheckout(TOKEN), {
      status: "found",
      paymentStatus: "pending",
      amountKobo: 250000,
      expired: false,
      merchantReference: null,
    });
    assert.deepEqual(await makeGatewayStore(rpcAnswering({ ...waiting, merchant_reference: REFERENCE }).rpc).getCheckout(TOKEN), { status: "unavailable" });
  });

  it("reads a finished checkout with its reference, and refuses one without it", async () => {
    const finished = { status: "found", payment_status: "failed", amount_kobo: 250000, expired: true, merchant_reference: REFERENCE };
    assert.deepEqual(await makeGatewayStore(rpcAnswering(finished).rpc).getCheckout(TOKEN), {
      status: "found",
      paymentStatus: "failed",
      amountKobo: 250000,
      expired: true,
      merchantReference: REFERENCE,
    });
    const { merchant_reference: _dropped, ...without } = finished;
    assert.deepEqual(await makeGatewayStore(rpcAnswering(without).rpc).getCheckout(TOKEN), { status: "unavailable" });
  });

  it("reads every completion answer", async () => {
    const read = (data: unknown, outcome: CheckoutOutcome = "succeeded", eventId: string | null = EVENT) =>
      makeGatewayStore(rpcAnswering(data).rpc).completePayment(TOKEN, outcome, eventId);
    assert.deepEqual(await read({ status: "not_found" }), { status: "not_found" });
    assert.deepEqual(await read({ status: "expired" }), { status: "expired" });
    assert.deepEqual(await read({ status: "already_completed", outcome: "failed", merchant_reference: REFERENCE }), {
      status: "already_completed",
      outcome: "failed",
      merchantReference: REFERENCE,
    });
    assert.deepEqual(await read({ status: "completed", outcome: "succeeded", merchant_reference: REFERENCE, event_id: EVENT }), {
      status: "completed",
      outcome: "succeeded",
      merchantReference: REFERENCE,
      eventId: EVENT,
    });
    assert.deepEqual(await read({ status: "completed", outcome: "abandoned", merchant_reference: REFERENCE, event_id: null }, "abandoned", null), {
      status: "completed",
      outcome: "abandoned",
      merchantReference: REFERENCE,
      eventId: null,
    });
    // A different outcome or message id than asked for is not trusted.
    assert.deepEqual(await read({ status: "completed", outcome: "failed", merchant_reference: REFERENCE, event_id: EVENT }), { status: "unavailable" });
    assert.deepEqual(await read({ status: "completed", outcome: "succeeded", merchant_reference: REFERENCE, event_id: "evt_other" }), { status: "unavailable" });
  });

  it("reads the stored message and its sends, and refuses an odd one", async () => {
    const read = (data: unknown) => makeGatewayStore(rpcAnswering(data).rpc).getEvent(TOKEN);
    assert.deepEqual(await read({ status: "no_event" }), { status: "no_event" });
    assert.deepEqual(await read({ status: "found", event_id: EVENT, body: BODY, sends: 3 }), { status: "found", eventId: EVENT, body: BODY, sends: 3 });
    assert.deepEqual(await read({ status: "found", event_id: EVENT, body: BODY, sends: -1 }), { status: "unavailable" });
    assert.deepEqual(await read({ status: "found", event_id: "evt_x", body: BODY, sends: 0 }), { status: "unavailable" });
    assert.deepEqual(await read({ status: "found", event_id: EVENT, body: "x".repeat(10241), sends: 0 }), { status: "unavailable" });
  });

  it("reads a recorded delivery", async () => {
    assert.deepEqual(await makeGatewayStore(rpcAnswering({ status: "recorded", result: "no_answer", sends: 4 }).rpc).recordDelivery(EVENT, null), {
      status: "recorded",
      result: "no_answer",
      sends: 4,
    });
  });
});
