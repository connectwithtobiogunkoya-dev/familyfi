// FamilyFi's payment database calls, checked.
//
// One thin function for each payment database function the app uses:
//   createPaymentIntentCall    create_payment_intent
//   attachGatewayPaymentCall   attach_gateway_payment
//   settlePaymentCall          settle_payment
//   checkWebhookSenderCall     check_webhook_sender
//   recordWebhookRejectionCall record_webhook_rejection
//   expirePendingPaymentsCall  expire_pending_payments
//   getMemberPaymentCall       get_member_payment (read only)
//   recentMemberPaymentsCall   recent_member_payments (read only)
// release_held_payment is not here: the plan keeps the release for the
// SQL editor only (docs/slice-7-plan.md, decision 3).
//
// Each one is given an "rpc" function that calls the database. The real
// one is in lib/payments.ts (server only); tests hand it a stand-in.
//
// The rules:
//   * every limit comes from PAYMENT_LIMITS in lib/payments-core.ts, never
//     from the caller
//   * the person is a customer id from the session; no household id is
//     ever taken (the database finds the household from the person)
//   * every answer is checked by hand before it is trusted; a raw database
//     error or row is never given back, only a result word
//   * nothing here is logged

import type { Rpc, RpcAnswer } from "./auth-db-core.ts";
import { readRefusalCode } from "./invite-rules.ts";
import {
  ATTACH_REFUSAL_CODES,
  ATTACH_RESULTS,
  CREATE_REFUSAL_CODES,
  EVENT_TYPES,
  HELD_REASONS,
  PAYMENT_STATUSES,
  PAYMENT_LIMITS,
  REJECTION_REASONS,
  SETTLE_RESULTS,
  WEBHOOK_LIMITS,
  isOneOf,
  isReference,
  startRefusalFromDatabase,
  type AttachRefusalCode,
  type AttachResult,
  type EventType,
  type HeldReason,
  type PaymentStatus,
  type RejectionReason,
  type SettleResult,
  type StartRefusalCode,
} from "./payments-core.ts";
import { normaliseAccountId } from "./statement.ts";

export type { Rpc } from "./auth-db-core.ts";

const EVENT_ID_FORM = /^evt_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$/;
const GATEWAY_ID_FORM = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CURRENCY_FORM = /^[A-Z]{3}$/;

// A call that throws, or gives back something that is not an answer, is a
// failure with no database answer.
async function call(rpc: Rpc, name: string, args: Record<string, unknown>): Promise<RpcAnswer | null> {
  try {
    const answer = await rpc(name, args);
    if (answer === null || typeof answer !== "object") {
      return null;
    }
    return answer;
  } catch {
    return null;
  }
}

function isWholeKobo(value: unknown): value is bigint {
  return typeof value === "bigint" && value > BigInt(0) && value <= PAYMENT_LIMITS.maxPerPaymentKobo;
}

function field(data: unknown, name: string): unknown {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return undefined;
  }
  return (data as Record<string, unknown>)[name];
}

// ---------------------------------------------------------------------
// create_payment_intent
// ---------------------------------------------------------------------

export type CreatePaymentIntentArgs = {
  /** The signed-in person, from their session. */
  customerId: string;
  /** Already read by readPaymentAmount. */
  amountKobo: bigint;
  /** Made by newReference on the server. */
  reference: string;
};

export type CreatePaymentIntentResult =
  | { status: "started"; reference: string; amountKobo: bigint }
  | { status: "refused"; code: StartRefusalCode };

export async function createPaymentIntentCall(args: CreatePaymentIntentArgs, rpc: Rpc): Promise<CreatePaymentIntentResult> {
  const customerId = normaliseAccountId(args.customerId);
  if (customerId === null || !isReference(args.reference) || !isWholeKobo(args.amountKobo)) {
    return { status: "refused", code: "unknown" };
  }

  const answer = await call(rpc, "create_payment_intent", {
    p_customer_id: customerId,
    p_amount_kobo: Number(args.amountKobo),
    p_reference: args.reference,
    p_ceiling_kobo: Number(PAYMENT_LIMITS.ceilingKobo),
    p_max_per_payment_kobo: Number(PAYMENT_LIMITS.maxPerPaymentKobo),
    p_max_attempts_per_day: PAYMENT_LIMITS.maxAttemptsPerDay,
    p_max_pending: PAYMENT_LIMITS.maxPending,
    p_expire_after_hours: PAYMENT_LIMITS.expireAfterHours,
  });
  if (answer === null) {
    return { status: "refused", code: "unknown" };
  }
  if (answer.error) {
    return { status: "refused", code: startRefusalFromDatabase(readRefusalCode(answer.error, CREATE_REFUSAL_CODES)) };
  }

  const reference = field(answer.data, "reference");
  const amount = field(answer.data, "amount_kobo");
  if (
    reference !== args.reference ||
    typeof amount !== "number" ||
    !Number.isSafeInteger(amount) ||
    BigInt(amount) !== args.amountKobo
  ) {
    return { status: "refused", code: "unknown" };
  }
  return { status: "started", reference, amountKobo: args.amountKobo };
}

// ---------------------------------------------------------------------
// attach_gateway_payment
// ---------------------------------------------------------------------

export type AttachGatewayPaymentArgs = {
  /** The signed-in person, from their session. */
  customerId: string;
  reference: string;
  /** The payment company's own id for the payment. */
  gatewayPaymentId: string;
};

export type AttachGatewayPaymentResult =
  | { status: AttachResult }
  | { status: "refused"; code: AttachRefusalCode | "unknown" };

export async function attachGatewayPaymentCall(args: AttachGatewayPaymentArgs, rpc: Rpc): Promise<AttachGatewayPaymentResult> {
  const customerId = normaliseAccountId(args.customerId);
  if (customerId === null || !isReference(args.reference) || typeof args.gatewayPaymentId !== "string" || !GATEWAY_ID_FORM.test(args.gatewayPaymentId)) {
    return { status: "refused", code: "unknown" };
  }

  const answer = await call(rpc, "attach_gateway_payment", {
    p_customer_id: customerId,
    p_reference: args.reference,
    p_gateway_payment_id: args.gatewayPaymentId,
  });
  if (answer === null) {
    return { status: "refused", code: "unknown" };
  }
  if (answer.error) {
    return { status: "refused", code: readRefusalCode(answer.error, ATTACH_REFUSAL_CODES) };
  }
  const word = field(answer.data, "status");
  if (!isOneOf(word, ATTACH_RESULTS)) {
    return { status: "refused", code: "unknown" };
  }
  return { status: word };
}

// ---------------------------------------------------------------------
// settle_payment
// ---------------------------------------------------------------------

/** Exactly the five fields the webhook takes from a signed message. */
export type SettlePaymentArgs = {
  eventId: string;
  eventType: EventType;
  reference: string;
  amountKobo: number;
  currency: string;
};

export type SettlePaymentResult =
  | { status: "answered"; outcome: SettleResult }
  | { status: "refused" } // the values were not in the expected form
  | { status: "unavailable" }; // no answer, or an answer not in the expected shape

/**
 * The webhook's one save. The write switch is given by the server; the
 * ceiling comes from PAYMENT_LIMITS. Who and which household come from
 * FamilyFi's stored payment, never from the message.
 */
export async function settlePaymentCall(args: SettlePaymentArgs, writesEnabled: boolean, rpc: Rpc): Promise<SettlePaymentResult> {
  if (
    typeof args.eventId !== "string" ||
    !EVENT_ID_FORM.test(args.eventId) ||
    !isOneOf(args.eventType, EVENT_TYPES) ||
    !isReference(args.reference) ||
    typeof args.amountKobo !== "number" ||
    !Number.isSafeInteger(args.amountKobo) ||
    args.amountKobo < 1 ||
    typeof args.currency !== "string" ||
    !CURRENCY_FORM.test(args.currency) ||
    typeof writesEnabled !== "boolean"
  ) {
    return { status: "refused" };
  }

  const answer = await call(rpc, "settle_payment", {
    p_event_id: args.eventId,
    p_event_type: args.eventType,
    p_reference: args.reference,
    p_amount_kobo: args.amountKobo,
    p_currency: args.currency,
    p_writes_enabled: writesEnabled,
    p_ceiling_kobo: Number(PAYMENT_LIMITS.ceilingKobo),
  });
  if (answer === null) {
    return { status: "unavailable" };
  }
  if (answer.error) {
    return readRefusalCode(answer.error, ["bad_request"] as const) === "bad_request" ? { status: "refused" } : { status: "unavailable" };
  }
  const word = field(answer.data, "status");
  if (!isOneOf(word, SETTLE_RESULTS)) {
    return { status: "unavailable" };
  }
  return { status: "answered", outcome: word };
}

// ---------------------------------------------------------------------
// check_webhook_sender and record_webhook_rejection
// ---------------------------------------------------------------------

const VISITOR_HASH_FORM = /^[0-9a-f]{64}$/;

/** What the sender limit check gives back. */
export type SenderCheck = "allowed" | "over_limit" | "unavailable";

/**
 * Is this sender over the limit? The maximum comes from WEBHOOK_LIMITS.
 * Any failure, or an answer in the wrong shape, is "unavailable": the
 * webhook then carries on to the signature check.
 */
export async function checkWebhookSenderCall(visitorHash: string, rpc: Rpc): Promise<SenderCheck> {
  if (typeof visitorHash !== "string" || !VISITOR_HASH_FORM.test(visitorHash)) {
    return "unavailable";
  }
  const answer = await call(rpc, "check_webhook_sender", {
    p_visitor_hash: visitorHash,
    p_max_refused: WEBHOOK_LIMITS.maxRefusedPer15Minutes,
  });
  if (answer === null || answer.error) {
    return "unavailable";
  }
  const word = field(answer.data, "status");
  if (word === "allowed" || word === "over_limit") {
    return word;
  }
  return "unavailable";
}

/** What recording a refusal gives back. */
export type RejectionRecord = { status: "recorded"; overLimit: boolean } | { status: "unavailable" };

/**
 * Record one refused request. The maximum comes from WEBHOOK_LIMITS. Any
 * failure is "unavailable": the webhook still answers the refusal's own
 * status.
 */
export async function recordWebhookRejectionCall(visitorHash: string, reason: RejectionReason, rpc: Rpc): Promise<RejectionRecord> {
  if (typeof visitorHash !== "string" || !VISITOR_HASH_FORM.test(visitorHash) || !isOneOf(reason, REJECTION_REASONS)) {
    return { status: "unavailable" };
  }
  const answer = await call(rpc, "record_webhook_rejection", {
    p_visitor_hash: visitorHash,
    p_reason: reason,
    p_max_refused: WEBHOOK_LIMITS.maxRefusedPer15Minutes,
  });
  if (answer === null || answer.error) {
    return { status: "unavailable" };
  }
  const overLimit = field(answer.data, "over_limit");
  if (field(answer.data, "status") !== "recorded" || typeof overLimit !== "boolean") {
    return { status: "unavailable" };
  }
  return { status: "recorded", overLimit };
}

// ---------------------------------------------------------------------
// expire_pending_payments
// ---------------------------------------------------------------------

/**
 * Turn every pending payment older than the plan's 24 hours into
 * abandoned. Gives back how many, or null if there was no usable answer.
 */
export async function expirePendingPaymentsCall(rpc: Rpc): Promise<number | null> {
  const answer = await call(rpc, "expire_pending_payments", {
    p_older_than_hours: PAYMENT_LIMITS.expireAfterHours,
  });
  if (answer === null || answer.error) {
    return null;
  }
  const count = answer.data;
  if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
    return null;
  }
  return count;
}

// ---------------------------------------------------------------------
// get_member_payment and recent_member_payments (read only)
// ---------------------------------------------------------------------

/** A kobo amount from a read: a positive whole number no larger than one payment may be. */
function readKobo(value: unknown): bigint | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    return null;
  }
  const kobo = BigInt(value);
  return kobo <= PAYMENT_LIMITS.maxPerPaymentKobo ? kobo : null;
}

export type MemberPaymentResult =
  | { status: "found"; paymentStatus: PaymentStatus; heldReason: HeldReason | null; amountKobo: bigint }
  | { status: "not_found" }
  | { status: "unavailable" };

/**
 * One of the signed-in person's own household's payments, by reference.
 * A reference not in the "fp_" form is not_found without asking the
 * database. The database finds the household from the person, so another
 * household's payment, or an unknown one, is not_found. Any failure, or
 * an answer in the wrong shape, is "unavailable".
 */
export async function getMemberPaymentCall(customerId: string, reference: unknown, rpc: Rpc): Promise<MemberPaymentResult> {
  if (!isReference(reference)) {
    return { status: "not_found" };
  }
  const person = normaliseAccountId(customerId);
  if (person === null) {
    return { status: "unavailable" };
  }

  const answer = await call(rpc, "get_member_payment", { p_customer_id: person, p_reference: reference });
  if (answer === null || answer.error) {
    return { status: "unavailable" };
  }
  const word = field(answer.data, "status");
  if (word === "not_found") {
    return { status: "not_found" };
  }
  if (word !== "found") {
    return { status: "unavailable" };
  }

  const paymentStatus = field(answer.data, "payment_status");
  const heldReason = field(answer.data, "held_reason");
  const amountKobo = readKobo(field(answer.data, "amount_kobo"));
  if (!isOneOf(paymentStatus, PAYMENT_STATUSES) || amountKobo === null) {
    return { status: "unavailable" };
  }
  if (heldReason !== null && !isOneOf(heldReason, HELD_REASONS)) {
    return { status: "unavailable" };
  }
  // Only a held payment has a reason.
  if (heldReason !== null && paymentStatus !== "held") {
    return { status: "unavailable" };
  }
  return { status: "found", paymentStatus, heldReason, amountKobo };
}

/** How many payments the Add money page lists. */
export const RECENT_PAYMENTS_SHOWN = 5;

/** One line of the Recent payments list: never the held reason. */
export type RecentPayment = { reference: string; amountKobo: bigint; status: PaymentStatus };

export type RecentPaymentsResult = { status: "listed"; payments: RecentPayment[] } | { status: "unavailable" };

/**
 * The signed-in person's own household's last payments, newest first, as
 * the database orders them. Every item is checked; one item in the wrong
 * shape, or more items than asked for, makes the whole answer
 * "unavailable".
 */
export async function recentMemberPaymentsCall(customerId: string, rpc: Rpc): Promise<RecentPaymentsResult> {
  const person = normaliseAccountId(customerId);
  if (person === null) {
    return { status: "unavailable" };
  }

  const answer = await call(rpc, "recent_member_payments", { p_customer_id: person, p_limit: RECENT_PAYMENTS_SHOWN });
  if (answer === null || answer.error || !Array.isArray(answer.data) || answer.data.length > RECENT_PAYMENTS_SHOWN) {
    return { status: "unavailable" };
  }

  const payments: RecentPayment[] = [];
  for (const item of answer.data as unknown[]) {
    const reference = field(item, "reference");
    const status = field(item, "status");
    const amountKobo = readKobo(field(item, "amount_kobo"));
    if (!isReference(reference) || !isOneOf(status, PAYMENT_STATUSES) || amountKobo === null) {
      return { status: "unavailable" };
    }
    payments.push({ reference, amountKobo, status });
  }
  return { status: "listed", payments };
}
