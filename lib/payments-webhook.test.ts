// Tests for FamilyFi's payment webhook (lib/payments-webhook-core.ts) and
// the two sender-limit calls (lib/payments-db-core.ts).
//
// Run with:  npm test
//
// Everything here is a stand-in: a made-up signing key, a made-up sender
// fingerprint, and a database kept in memory. Nothing reaches the network,
// a real database or the real secret.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { SIGNATURE_HEADER, MAX_BODY_BYTES, signMessage, verifySignature } from "./gateway/signing-core.ts";
import { WEBHOOK_LIMITS, type RejectionReason, type SettleResult } from "./payments-core.ts";
import { checkWebhookSenderCall, recordWebhookRejectionCall, type Rpc, type SenderCheck, type SettlePaymentArgs, type SettlePaymentResult } from "./payments-db-core.ts";
import {
  ANSWER_OK,
  ANSWER_REFUSED,
  WEBHOOK_MAX_BODY_BYTES,
  WEBHOOK_SIGNATURE_HEADER,
  handleWebhook,
  readCappedBody,
  readWebhookMessage,
  type SignatureAnswer,
  type WebhookDeps,
} from "./payments-webhook-core.ts";

// A made-up signing key and sender fingerprint.
const KEY = Buffer.alloc(32, 9);
const SENDER = "e".repeat(64);
const NOW = 1795000000;

const REFERENCE = "fp_0123456789ABCDEFGHJKMNPQRS";
const EVENT_ID = "evt_0123456789ABCDEFGHJKMNPQRS";

function message(overrides: Record<string, unknown> = {}, dataOverrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    id: EVENT_ID,
    type: "payment.succeeded",
    created: NOW,
    data: { reference: REFERENCE, amount_kobo: 500000, currency: "NGN", ...dataOverrides },
    ...overrides,
  });
}

function stream(text: string): ReadableStream<Uint8Array> {
  return new Response(text).body as ReadableStream<Uint8Array>;
}

function headersOf(values: Record<string, string>) {
  const headers = new Headers(values);
  return { get: (name: string) => headers.get(name) };
}

function signed(body: string, timestamp: number = NOW) {
  return headersOf({ [SIGNATURE_HEADER]: signMessage(KEY, timestamp, body), "x-forwarded-for": "203.0.113.7" });
}

// A stand-in world: the sender limit, the refusals and the payments.
function world(options: { limit?: SenderCheck; recordFails?: boolean; settleDelayMs?: number; settleAnswer?: SettlePaymentResult; notSetUp?: boolean; noKey?: boolean } = {}) {
  const rejections: RejectionReason[] = [];
  const events = new Set<string>();
  const settleCalls: SettlePaymentArgs[] = [];
  const order: string[] = [];
  let bookings = 0;

  const deps: WebhookDeps = {
    senderFingerprint: () => {
      order.push("fingerprint");
      return options.noKey ? null : SENDER;
    },
    checkSender: async () => {
      order.push("limit");
      if (options.limit === undefined) return "allowed";
      return options.limit;
    },
    recordRejection: async (_hash, reason) => {
      order.push("record");
      if (options.recordFails) throw new Error("no connection");
      rejections.push(reason);
      return { status: "recorded", overLimit: false };
    },
    verify: (header, rawBody): SignatureAnswer => {
      order.push("verify");
      if (options.notSetUp) return { status: "not_set_up" };
      return verifySignature(KEY, header, rawBody, NOW);
    },
    settle: async (args) => {
      order.push("settle");
      settleCalls.push(args);
      if (options.settleAnswer) return options.settleAnswer;
      if (options.settleDelayMs) await new Promise((resolve) => setTimeout(resolve, options.settleDelayMs));
      // The event id is unique: a second time is a duplicate, and books nothing.
      if (events.has(args.eventId)) return { status: "answered", outcome: "duplicate" };
      events.add(args.eventId);
      bookings += 1;
      return { status: "answered", outcome: "settled" };
    },
  };
  return { deps, rejections, settleCalls, order, bookings: () => bookings };
}

describe("the constants", () => {
  it("match the payment company's: the header name and the 10 KB limit", () => {
    assert.equal(WEBHOOK_SIGNATURE_HEADER, SIGNATURE_HEADER);
    assert.equal(WEBHOOK_MAX_BODY_BYTES, MAX_BODY_BYTES);
    assert.equal(WEBHOOK_MAX_BODY_BYTES, 10240);
  });

  it("the only bodies are {ok:true} and {ok:false}", () => {
    assert.equal(JSON.stringify(ANSWER_OK), '{"ok":true}');
    assert.equal(JSON.stringify(ANSWER_REFUSED), '{"ok":false}');
  });
});

describe("a good message", () => {
  it("is settled and answered 200, in the order: fingerprint, limit, signature, settle", async () => {
    const w = world();
    const body = message();
    const result = await handleWebhook({ headers: signed(body), body: stream(body) }, w.deps);
    assert.deepEqual(result, { status: 200, body: ANSWER_OK });
    assert.deepEqual(w.order, ["fingerprint", "limit", "verify", "settle"]);
    assert.deepEqual(w.rejections, []);
  });

  it("passes exactly the five fields to settle_payment, and nothing else", async () => {
    const w = world();
    const body = message();
    await handleWebhook({ headers: signed(body), body: stream(body) }, w.deps);
    assert.deepEqual(w.settleCalls, [{ eventId: EVENT_ID, eventType: "payment.succeeded", reference: REFERENCE, amountKobo: 500000, currency: "NGN" }]);
  });

  it("every settle outcome answers 200 with the same body", async () => {
    for (const outcome of ["settled", "held", "failed", "ignored", "duplicate", "unknown_reference"] as SettleResult[]) {
      const w = world({ settleAnswer: { status: "answered", outcome } });
      const body = message();
      assert.deepEqual(await handleWebhook({ headers: signed(body), body: stream(body) }, w.deps), { status: 200, body: ANSWER_OK }, outcome);
    }
  });

  it("the database refusing the values answers 400; no usable answer answers 503; neither is recorded", async () => {
    for (const [settleAnswer, status] of [
      [{ status: "refused" }, 400],
      [{ status: "unavailable" }, 503],
    ] as const) {
      const w = world({ settleAnswer });
      const body = message();
      assert.deepEqual(await handleWebhook({ headers: signed(body), body: stream(body) }, w.deps), { status, body: ANSWER_REFUSED });
      assert.deepEqual(w.rejections, []);
    }
  });
});

describe("signature refusals (401, recorded)", () => {
  it("an unsigned message is missing_signature", async () => {
    const w = world();
    const body = message();
    const result = await handleWebhook({ headers: headersOf({}), body: stream(body) }, w.deps);
    assert.deepEqual(result, { status: 401, body: ANSWER_REFUSED });
    assert.deepEqual(w.rejections, ["missing_signature"]);
    assert.equal(w.settleCalls.length, 0);
  });

  it("a wrong signature is bad_signature", async () => {
    const w = world();
    const body = message();
    const headers = headersOf({ [SIGNATURE_HEADER]: signMessage(Buffer.alloc(32, 1), NOW, body) });
    assert.deepEqual(await handleWebhook({ headers, body: stream(body) }, w.deps), { status: 401, body: ANSWER_REFUSED });
    assert.deepEqual(w.rejections, ["bad_signature"]);
  });

  it("a header in the wrong form is bad_signature", async () => {
    const w = world();
    const body = message();
    assert.deepEqual(await handleWebhook({ headers: headersOf({ [SIGNATURE_HEADER]: "v1=abc" }), body: stream(body) }, w.deps), {
      status: 401,
      body: ANSWER_REFUSED,
    });
    assert.deepEqual(w.rejections, ["bad_signature"]);
  });

  it("a tampered body is bad_signature, and nothing is settled", async () => {
    const w = world();
    const body = message();
    const tampered = message({}, { amount_kobo: 50000000 });
    assert.deepEqual(await handleWebhook({ headers: signed(body), body: stream(tampered) }, w.deps), { status: 401, body: ANSWER_REFUSED });
    assert.deepEqual(w.rejections, ["bad_signature"]);
    assert.equal(w.settleCalls.length, 0);
  });

  it("a replayed message with an old timestamp is outside_window", async () => {
    const w = world();
    const body = message();
    assert.deepEqual(await handleWebhook({ headers: signed(body, NOW - 301), body: stream(body) }, w.deps), { status: 401, body: ANSWER_REFUSED });
    assert.deepEqual(w.rejections, ["outside_window"]);
  });

  it("a future timestamp is outside_window", async () => {
    const w = world();
    const body = message();
    assert.deepEqual(await handleWebhook({ headers: signed(body, NOW + 301), body: stream(body) }, w.deps), { status: 401, body: ANSWER_REFUSED });
    assert.deepEqual(w.rejections, ["outside_window"]);
  });
});

describe("the body", () => {
  it("over 10 KB is answered 400 and recorded as malformed, before the signature is looked at", async () => {
    const w = world();
    const body = "x".repeat(WEBHOOK_MAX_BODY_BYTES + 1);
    assert.deepEqual(await handleWebhook({ headers: signed("{}"), body: stream(body) }, w.deps), { status: 400, body: ANSWER_REFUSED });
    assert.deepEqual(w.rejections, ["malformed"]);
    assert.ok(!w.order.includes("verify"));
  });

  it("exactly 10 KB is read in full", async () => {
    const read = await readCappedBody(stream("x".repeat(WEBHOOK_MAX_BODY_BYTES)));
    assert.equal(read.status, "ok");
    assert.ok(read.status === "ok" && read.text.length === WEBHOOK_MAX_BODY_BYTES);
  });

  it("the cap is enforced while reading: an endless body stops being read soon after 10 KB", async () => {
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(1024));
      },
    });
    const read = await readCappedBody(endless);
    assert.deepEqual(read, { status: "too_large" });
    assert.ok(pulled <= 13, `${pulled} chunks pulled`);
  });

  it("a Content-Length header saying it is small is not trusted", async () => {
    const w = world();
    const headers = headersOf({ "content-length": "10", [SIGNATURE_HEADER]: signMessage(KEY, NOW, "{}") });
    assert.deepEqual(await handleWebhook({ headers, body: stream("y".repeat(20000)) }, w.deps), { status: 400, body: ANSWER_REFUSED });
    assert.deepEqual(w.rejections, ["malformed"]);
  });

  it("a body that fails while being read is malformed", async () => {
    const broken = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new Error("connection reset"));
      },
    });
    const w = world();
    assert.deepEqual(await handleWebhook({ headers: signed("{}"), body: broken }, w.deps), { status: 400, body: ANSWER_REFUSED });
    assert.deepEqual(w.rejections, ["malformed"]);
  });
});

describe("a wrongly shaped message after a good signature (400, recorded as malformed)", () => {
  const shapes: Array<[string, string]> = [
    ["not JSON", "{not json"],
    ["a list", "[]"],
    ["an extra top-level field", message({ household_id: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d" })],
    ["an extra data field", message({}, { customer_id: "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d" })],
    ["a missing field", JSON.stringify({ id: EVENT_ID, type: "payment.succeeded", created: NOW })],
    ["a bad event id", message({ id: "evt_x" })],
    ["an unknown type", message({ type: "payment.refunded" })],
    ["a bad reference", message({}, { reference: "fp_short" })],
    ["an amount in naira text", message({}, { amount_kobo: "5000" })],
    ["a fractional amount", message({}, { amount_kobo: 1.5 })],
    ["a zero amount", message({}, { amount_kobo: 0 })],
    ["a currency in small letters", message({}, { currency: "ngn" })],
    ["no created time", message({ created: "now" })],
  ];

  for (const [name, body] of shapes) {
    it(name, async () => {
      const w = world();
      assert.deepEqual(await handleWebhook({ headers: signed(body), body: stream(body) }, w.deps), { status: 400, body: ANSWER_REFUSED });
      assert.deepEqual(w.rejections, ["malformed"]);
      assert.equal(w.settleCalls.length, 0);
    });
  }

  it("readWebhookMessage gives back only the five fields", () => {
    assert.deepEqual(readWebhookMessage(message()), { eventId: EVENT_ID, eventType: "payment.succeeded", reference: REFERENCE, amountKobo: 500000, currency: "NGN" });
  });
});

describe("the sender limit", () => {
  it("over the limit answers 429 before the body or signature is touched", async () => {
    const w = world({ limit: "over_limit" });
    let read = false;
    // A buffer size of 0: pull is called only when someone reads.
    const body = new ReadableStream<Uint8Array>(
      {
        pull() {
          read = true;
        },
      },
      { highWaterMark: 0 },
    );
    assert.deepEqual(await handleWebhook({ headers: signed("{}"), body }, w.deps), { status: 429, body: ANSWER_REFUSED });
    assert.deepEqual(w.order, ["fingerprint", "limit"]);
    assert.equal(read, false);
    assert.deepEqual(w.rejections, []);
  });

  it("if the database cannot be reached for the limit check, the signature check goes ahead", async () => {
    const w = world({ limit: "unavailable" });
    const body = message();
    assert.deepEqual(await handleWebhook({ headers: signed(body), body: stream(body) }, w.deps), { status: 200, body: ANSWER_OK });
  });

  it("if recording a refusal fails, the refusal's own status is still answered", async () => {
    const w = world({ recordFails: true });
    const body = message();
    assert.deepEqual(await handleWebhook({ headers: headersOf({}), body: stream(body) }, w.deps), { status: 401, body: ANSWER_REFUSED });
    const big = "x".repeat(WEBHOOK_MAX_BODY_BYTES + 1);
    assert.deepEqual(await handleWebhook({ headers: headersOf({}), body: stream(big) }, w.deps), { status: 400, body: ANSWER_REFUSED });
  });
});

describe("not set up (503, nothing recorded)", () => {
  it("the signing secret not set up answers 503", async () => {
    const w = world({ notSetUp: true });
    const body = message();
    assert.deepEqual(await handleWebhook({ headers: signed(body), body: stream(body) }, w.deps), { status: 503, body: ANSWER_REFUSED });
    assert.deepEqual(w.rejections, []);
    assert.equal(w.settleCalls.length, 0);
  });

  it("the fingerprint key not set up answers 503 before anything else", async () => {
    const w = world({ noKey: true });
    const body = message();
    assert.deepEqual(await handleWebhook({ headers: signed(body), body: stream(body) }, w.deps), { status: 503, body: ANSWER_REFUSED });
    assert.deepEqual(w.order, ["fingerprint"]);
  });
});

describe("repeats and a slow database", () => {
  it("the same signed message again inside the window answers 200 duplicate, with one booking", async () => {
    const w = world();
    const body = message();
    assert.equal((await handleWebhook({ headers: signed(body), body: stream(body) }, w.deps)).status, 200);
    assert.equal((await handleWebhook({ headers: signed(body), body: stream(body) }, w.deps)).status, 200);
    assert.equal(w.bookings(), 1);
    assert.equal(w.settleCalls.length, 2);
  });

  it("the payment company gives up on a slow save, sends again, and the resend is a duplicate", async () => {
    // Scaled down: the database takes 50 ms and the payment company waits
    // 10 ms (in real life, longer than its 5 seconds).
    const w = world({ settleDelayMs: 50 });
    const body = message();
    const first = handleWebhook({ headers: signed(body), body: stream(body) }, w.deps);
    const gaveUp = await Promise.race([first.then(() => "answered"), new Promise((resolve) => setTimeout(() => resolve("gave up"), 10))]);
    assert.equal(gaveUp, "gave up");
    // FamilyFi finishes the save even though nobody is waiting for it.
    assert.equal((await first).status, 200);
    // The payment company sends the same event again.
    const resend = await handleWebhook({ headers: signed(body), body: stream(body) }, w.deps);
    assert.deepEqual(resend, { status: 200, body: ANSWER_OK });
    assert.equal(w.settleCalls.length, 2);
    assert.equal(w.bookings(), 1);
  });
});

describe("the sender limit calls", () => {
  function standIn(answer: unknown): Rpc & { calls: Array<{ name: string; args: Record<string, unknown> }> } {
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const rpc = (async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      if (answer instanceof Error) throw answer;
      return answer;
    }) as Rpc & { calls: typeof calls };
    rpc.calls = calls;
    return rpc;
  }

  it("checkWebhookSenderCall passes the limit of 30 and gives back the word", async () => {
    assert.equal(WEBHOOK_LIMITS.maxRefusedPer15Minutes, 30);
    for (const word of ["allowed", "over_limit"] as const) {
      const rpc = standIn({ data: { status: word }, error: null });
      assert.equal(await checkWebhookSenderCall(SENDER, rpc), word);
      assert.deepEqual(rpc.calls, [{ name: "check_webhook_sender", args: { p_visitor_hash: SENDER, p_max_refused: 30 } }]);
    }
  });

  it("checkWebhookSenderCall gives unavailable for any failure, and never calls with a bad fingerprint", async () => {
    assert.equal(await checkWebhookSenderCall(SENDER, standIn(new Error("down"))), "unavailable");
    assert.equal(await checkWebhookSenderCall(SENDER, standIn({ data: null, error: { message: "bad_request: x" } })), "unavailable");
    assert.equal(await checkWebhookSenderCall(SENDER, standIn({ data: { status: "maybe" }, error: null })), "unavailable");
    const rpc = standIn({ data: { status: "allowed" }, error: null });
    assert.equal(await checkWebhookSenderCall("E".repeat(64), rpc), "unavailable");
    assert.equal(rpc.calls.length, 0);
  });

  it("recordWebhookRejectionCall passes the reason and the limit, and reads over_limit", async () => {
    const rpc = standIn({ data: { status: "recorded", over_limit: true }, error: null });
    assert.deepEqual(await recordWebhookRejectionCall(SENDER, "malformed", rpc), { status: "recorded", overLimit: true });
    assert.deepEqual(rpc.calls, [{ name: "record_webhook_rejection", args: { p_visitor_hash: SENDER, p_reason: "malformed", p_max_refused: 30 } }]);
  });

  it("recordWebhookRejectionCall gives unavailable for any failure or an unknown reason", async () => {
    assert.deepEqual(await recordWebhookRejectionCall(SENDER, "malformed", standIn(new Error("down"))), { status: "unavailable" });
    assert.deepEqual(await recordWebhookRejectionCall(SENDER, "malformed", standIn({ data: { status: "recorded" }, error: null })), { status: "unavailable" });
    const rpc = standIn({ data: { status: "recorded", over_limit: false }, error: null });
    assert.deepEqual(await recordWebhookRejectionCall(SENDER, "too_old" as RejectionReason, rpc), { status: "unavailable" });
    assert.equal(rpc.calls.length, 0);
  });
});
