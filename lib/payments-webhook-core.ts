// FamilyFi's payment webhook: the order of checks (docs/slice-7-plan.md,
// section F, and the step 6b decisions).
//
// The route, app/api/payments/webhook/route.ts, hands this the request's
// headers and body, and the real helpers; tests hand it stand-ins. In this
// order, always:
//   1. The sender's fingerprint (never the address). Over the refusal
//      limit: 429, nothing else done. If the database cannot be reached
//      for this check, carry on.
//   2. Read the raw body, at most 10,240 bytes, counted WHILE reading (the
//      Content-Length header is never trusted). Too big: record
//      "malformed", 400.
//   3. Check the signature header over the exact raw body. Missing:
//      missing_signature. Wrong, or the header in the wrong form:
//      bad_signature. Too old or too new: outside_window. Each is recorded,
//      and answered 401. The secret not set up: 503.
//   4. Only after a good signature, read the message strictly. Wrongly
//      shaped: record "malformed", 400.
//   5. settle_payment with exactly the five checked fields. Any outcome
//      (settled, held, failed, ignored, duplicate, unknown_reference): 200.
//      The values refused: 400. No usable answer: 503.
//
// Every answer body is {"ok":true} or {"ok":false}: never the outcome, a
// reason, an id or anything from the request. If recording a refusal
// fails, the refusal's own status is still answered. Nothing is logged.
//
// Who and which household are never taken from the message: settle_payment
// finds them from FamilyFi's stored payment.

import type { HeaderSource } from "./visitor.ts";
import type { SettlePaymentArgs, SettlePaymentResult, SenderCheck } from "./payments-db-core.ts";
import { EVENT_TYPES, isOneOf, isReference, type RejectionReason } from "./payments-core.ts";

/** The most a webhook body may be: 10 KB (section L). */
export const WEBHOOK_MAX_BODY_BYTES = 10240;

/** The header the payment company puts its signature in (section F). */
export const WEBHOOK_SIGNATURE_HEADER = "FamilyFi-Gateway-Signature";

/** The only two answer bodies there are. */
export const ANSWER_OK = Object.freeze({ ok: true as const });
export const ANSWER_REFUSED = Object.freeze({ ok: false as const });

export type WebhookStatus = 200 | 400 | 401 | 429 | 503;
export type WebhookAnswer = { status: WebhookStatus; body: typeof ANSWER_OK | typeof ANSWER_REFUSED };

/** The signature check's answer, as lib/gateway/client.ts verifyWebhook gives it. */
export type SignatureAnswer =
  | { status: "ok"; timestamp: number }
  | { status: "refused"; code: "missing_header" | "bad_header" | "too_large" | "bad_signature" | "too_old" | "too_new" }
  | { status: "not_set_up" };

/** Everything the webhook needs, so tests can hand it stand-ins. */
export type WebhookDeps = {
  /** The sender's fingerprint, or null if the fingerprint key is not set up. */
  senderFingerprint(headers: HeaderSource): string | null;
  checkSender(visitorHash: string): Promise<SenderCheck>;
  recordRejection(visitorHash: string, reason: RejectionReason): Promise<unknown>;
  verify(header: string | null, rawBody: string): SignatureAnswer;
  settle(args: SettlePaymentArgs): Promise<SettlePaymentResult>;
};

/** The request, as the route hands it over. */
export type WebhookRequest = {
  headers: HeaderSource;
  body: ReadableStream<Uint8Array> | null;
};

const EVENT_ID_FORM = /^evt_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$/;
const CURRENCY_FORM = /^[A-Z]{3}$/;

function answer(status: WebhookStatus): WebhookAnswer {
  return { status, body: status === 200 ? ANSWER_OK : ANSWER_REFUSED };
}

// ---------------------------------------------------------------------
// Reading the body
// ---------------------------------------------------------------------

export type BodyRead = { status: "ok"; text: string } | { status: "too_large" } | { status: "failed" };

/**
 * Read a body as text, stopping as soon as more than the maximum has
 * arrived: the rest is never read. A missing body is empty text.
 */
export async function readCappedBody(stream: ReadableStream<Uint8Array> | null, maxBytes: number = WEBHOOK_MAX_BODY_BYTES): Promise<BodyRead> {
  if (stream === null) {
    return { status: "ok", text: "" };
  }
  let reader: ReadableStreamDefaultReader<Uint8Array>;
  try {
    reader = stream.getReader();
  } catch {
    return { status: "failed" };
  }

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      total += value.byteLength;
      if (total > maxBytes) {
        // Stop reading at once; whatever else is coming is thrown away.
        reader.cancel().catch(() => {});
        return { status: "too_large" };
      }
      chunks.push(value);
    }
  } catch {
    return { status: "failed" };
  }

  const bytes = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return { status: "ok", text: new TextDecoder("utf-8").decode(bytes) };
}

// ---------------------------------------------------------------------
// Reading the message
// ---------------------------------------------------------------------

function hasExactlyKeys(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

/**
 * The plan's message, read strictly:
 *   {"id": "evt_...", "type": "payment.succeeded" | "payment.failed",
 *    "created": <unix seconds>,
 *    "data": {"reference": "fp_...", "amount_kobo": <whole number>, "currency": "NGN"}}
 * Exactly these keys, each in the expected form; anything else is null.
 * Only the five fields are given back: the event id, type, reference,
 * amount and currency.
 */
export function readWebhookMessage(text: string): SettlePaymentArgs | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!hasExactlyKeys(parsed, ["id", "type", "created", "data"])) {
    return null;
  }
  const { id, type, created, data } = parsed;
  if (!hasExactlyKeys(data, ["reference", "amount_kobo", "currency"])) {
    return null;
  }
  const { reference, amount_kobo: amountKobo, currency } = data;
  if (
    typeof id !== "string" ||
    !EVENT_ID_FORM.test(id) ||
    !isOneOf(type, EVENT_TYPES) ||
    typeof created !== "number" ||
    !Number.isSafeInteger(created) ||
    created < 0 ||
    !isReference(reference) ||
    typeof amountKobo !== "number" ||
    !Number.isSafeInteger(amountKobo) ||
    amountKobo < 1 ||
    typeof currency !== "string" ||
    !CURRENCY_FORM.test(currency)
  ) {
    return null;
  }
  return { eventId: id, eventType: type, reference, amountKobo, currency };
}

// ---------------------------------------------------------------------
// The webhook
// ---------------------------------------------------------------------

// A signature refusal: what is recorded, and the status answered.
function signatureRefusal(code: Extract<SignatureAnswer, { status: "refused" }>["code"]): { reason: RejectionReason; status: WebhookStatus } {
  switch (code) {
    case "missing_header":
      return { reason: "missing_signature", status: 401 };
    case "too_old":
    case "too_new":
      return { reason: "outside_window", status: 401 };
    case "too_large":
      return { reason: "malformed", status: 400 };
    default:
      // bad_signature, and a header in the wrong form.
      return { reason: "bad_signature", status: 401 };
  }
}

/** Handle one webhook request, in the order at the top of this file. */
export async function handleWebhook(request: WebhookRequest, deps: WebhookDeps): Promise<WebhookAnswer> {
  // 1. The sender, and the limit.
  let visitorHash: string | null;
  try {
    visitorHash = deps.senderFingerprint(request.headers);
  } catch {
    visitorHash = null;
  }
  if (visitorHash === null) {
    // The fingerprint key is not set up: fail closed, so the payment
    // company tries again later.
    return answer(503);
  }
  const hash = visitorHash;

  let check: SenderCheck;
  try {
    check = await deps.checkSender(hash);
  } catch {
    check = "unavailable";
  }
  if (check === "over_limit") {
    return answer(429);
  }

  // Record a refusal; a failure to record never changes the answer.
  const refuse = async (reason: RejectionReason, status: WebhookStatus): Promise<WebhookAnswer> => {
    try {
      await deps.recordRejection(hash, reason);
    } catch {
      // Nothing: the refusal's own status is answered all the same.
    }
    return answer(status);
  };

  // 2. The body, at most 10 KB.
  const body = await readCappedBody(request.body);
  if (body.status !== "ok") {
    return refuse("malformed", 400);
  }

  // 3. The signature, over the exact raw body.
  let signature: SignatureAnswer;
  try {
    signature = deps.verify(request.headers.get(WEBHOOK_SIGNATURE_HEADER), body.text);
  } catch {
    return answer(503);
  }
  if (signature.status === "not_set_up") {
    return answer(503);
  }
  if (signature.status !== "ok") {
    const refusal = signatureRefusal(signature.code);
    return refuse(refusal.reason, refusal.status);
  }

  // 4. Only now, the message.
  const message = readWebhookMessage(body.text);
  if (message === null) {
    return refuse("malformed", 400);
  }

  // 5. The one save.
  let settled: SettlePaymentResult;
  try {
    settled = await deps.settle(message);
  } catch {
    return answer(503);
  }
  if (settled.status === "answered") {
    return answer(200);
  }
  if (settled.status === "refused") {
    return answer(400);
  }
  return answer(503);
}
