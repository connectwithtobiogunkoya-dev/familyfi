// The payment company's store: its answer checks.
//
// This file belongs to the simulated payment company (Hearth Pay). It
// turns the six gw_ database functions into the store the payment
// company's code uses, given a way to call a database function (rpc) as an
// argument, so tests hand it a stand-in. lib/gateway/store.ts plugs in the
// real database.
//
// It calls only the six gw_ functions:
//   gw_create_payment, gw_get_payment       (the merchant's library)
//   gw_get_checkout, gw_complete_payment,
//   gw_get_event, gw_record_delivery        (the checkout page)
//
// Every answer is checked before it is trusted. Anything unexpected, a
// refusal or no answer at all becomes "unavailable": no database error or
// raw row ever leaves this file.
//
// It imports nothing from FamilyFi.

import type { GatewayPayment, GatewayPaymentStatus, GatewayStore } from "./client-core.ts";

/** One database function call: its data, or an error. */
export type GatewayRpc = (functionName: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;

/** What the checkout page reads. */
export type CheckoutAnswer =
  | { status: "not_found" }
  | {
      status: "found";
      paymentStatus: GatewayPaymentStatus;
      amountKobo: number;
      expired: boolean;
      /** Only once the payment is no longer pending. */
      merchantReference: string | null;
    }
  | { status: "unavailable" };

/** A tester's choice on the checkout page. */
export type CheckoutOutcome = "succeeded" | "failed" | "abandoned";

/** What completing a payment gives back. */
export type CompleteAnswer =
  | { status: "not_found" }
  | { status: "expired" }
  | { status: "already_completed"; outcome: CheckoutOutcome; merchantReference: string }
  | { status: "completed"; outcome: CheckoutOutcome; merchantReference: string; eventId: string | null }
  | { status: "unavailable" };

/** A payment's stored message. */
export type EventAnswer =
  | { status: "not_found" }
  | { status: "no_event" }
  | { status: "found"; eventId: string; body: string; sends: number }
  | { status: "unavailable" };

/** What recording one send gives back. */
export type DeliveryAnswer =
  | { status: "recorded"; result: "delivered" | "http_error" | "no_answer"; sends: number }
  | { status: "not_found" }
  | { status: "unavailable" };

/** What the checkout page needs from the store. */
export type CheckoutStore = {
  getCheckout(checkoutToken: string): Promise<CheckoutAnswer>;
  completePayment(checkoutToken: string, outcome: CheckoutOutcome, eventId: string | null): Promise<CompleteAnswer>;
  getEvent(checkoutToken: string): Promise<EventAnswer>;
  recordDelivery(eventId: string, httpStatus: number | null): Promise<DeliveryAnswer>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MERCHANT_REFERENCE = /^[A-Za-z0-9_-]{1,64}$/;
const EVENT_ID = /^evt_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$/;
const STATUSES: readonly GatewayPaymentStatus[] = ["pending", "succeeded", "failed", "abandoned"];
const OUTCOMES: readonly CheckoutOutcome[] = ["succeeded", "failed", "abandoned"];
const RESULTS = ["delivered", "http_error", "no_answer"] as const;
const MAX_BODY_BYTES = 10240;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isReference(value: unknown): value is string {
  return typeof value === "string" && MERCHANT_REFERENCE.test(value);
}

function isOutcome(value: unknown): value is CheckoutOutcome {
  return OUTCOMES.includes(value as CheckoutOutcome);
}

// One call: its data, or null for an error, a refusal or no answer.
async function call(rpc: GatewayRpc, functionName: string, args: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  try {
    const { data, error } = await rpc(functionName, args);
    if (error !== null && error !== undefined) {
      return null;
    }
    return isRecord(data) ? data : null;
  } catch {
    return null;
  }
}

/** The payment company's store, built on a way to call its database functions. */
export function makeGatewayStore(rpc: GatewayRpc): GatewayStore & CheckoutStore {
  return {
    async insertPayment(row) {
      const data = await call(rpc, "gw_create_payment", {
        p_checkout_token: row.checkoutToken,
        p_merchant_reference: row.merchantReference,
        p_amount_kobo: row.amountKobo,
        p_currency: row.currency,
      });
      if (data?.status === "duplicate_reference") {
        return { status: "duplicate_reference" };
      }
      if (data?.status === "created" && typeof data.id === "string" && UUID.test(data.id)) {
        return { status: "created", id: data.id };
      }
      return { status: "unavailable" };
    },

    async findPayment(id) {
      const data = await call(rpc, "gw_get_payment", { p_id: id });
      if (data?.status === "not_found") {
        return { status: "not_found" };
      }
      if (
        data?.status === "found" &&
        typeof data.id === "string" &&
        UUID.test(data.id) &&
        isReference(data.merchant_reference) &&
        isAmount(data.amount_kobo) &&
        data.currency === "NGN" &&
        STATUSES.includes(data.payment_status as GatewayPaymentStatus)
      ) {
        const payment: GatewayPayment = {
          id: data.id,
          merchantReference: data.merchant_reference,
          amountKobo: data.amount_kobo,
          currency: "NGN",
          status: data.payment_status as GatewayPaymentStatus,
        };
        return { status: "found", payment };
      }
      return { status: "unavailable" };
    },

    async getCheckout(checkoutToken) {
      const data = await call(rpc, "gw_get_checkout", { p_checkout_token: checkoutToken });
      if (data?.status === "not_found") {
        return { status: "not_found" };
      }
      if (
        data?.status !== "found" ||
        !STATUSES.includes(data.payment_status as GatewayPaymentStatus) ||
        !isAmount(data.amount_kobo) ||
        typeof data.expired !== "boolean"
      ) {
        return { status: "unavailable" };
      }
      const paymentStatus = data.payment_status as GatewayPaymentStatus;
      // A waiting payment never carries the reference; a finished one must.
      if (paymentStatus === "pending" ? "merchant_reference" in data : !isReference(data.merchant_reference)) {
        return { status: "unavailable" };
      }
      return {
        status: "found",
        paymentStatus,
        amountKobo: data.amount_kobo,
        expired: data.expired,
        merchantReference: paymentStatus === "pending" ? null : (data.merchant_reference as string),
      };
    },

    async completePayment(checkoutToken, outcome, eventId) {
      const data = await call(rpc, "gw_complete_payment", {
        p_checkout_token: checkoutToken,
        p_outcome: outcome,
        p_event_id: eventId,
      });
      if (data?.status === "not_found") {
        return { status: "not_found" };
      }
      if (data?.status === "expired") {
        return { status: "expired" };
      }
      if (data?.status === "already_completed" && isOutcome(data.outcome) && isReference(data.merchant_reference)) {
        return { status: "already_completed", outcome: data.outcome, merchantReference: data.merchant_reference };
      }
      if (
        data?.status === "completed" &&
        data.outcome === outcome &&
        isReference(data.merchant_reference) &&
        (outcome === "abandoned" ? data.event_id === null : data.event_id === eventId)
      ) {
        return { status: "completed", outcome, merchantReference: data.merchant_reference, eventId: outcome === "abandoned" ? null : eventId };
      }
      return { status: "unavailable" };
    },

    async getEvent(checkoutToken) {
      const data = await call(rpc, "gw_get_event", { p_checkout_token: checkoutToken });
      if (data?.status === "not_found") {
        return { status: "not_found" };
      }
      if (data?.status === "no_event") {
        return { status: "no_event" };
      }
      if (
        data?.status === "found" &&
        typeof data.event_id === "string" &&
        EVENT_ID.test(data.event_id) &&
        typeof data.body === "string" &&
        data.body.length >= 2 &&
        Buffer.byteLength(data.body, "utf8") <= MAX_BODY_BYTES &&
        isCount(data.sends)
      ) {
        return { status: "found", eventId: data.event_id, body: data.body, sends: data.sends };
      }
      return { status: "unavailable" };
    },

    async recordDelivery(eventId, httpStatus) {
      const data = await call(rpc, "gw_record_delivery", { p_event_id: eventId, p_http_status: httpStatus });
      if (data?.status === "not_found") {
        return { status: "not_found" };
      }
      if (data?.status === "recorded" && RESULTS.includes(data.result as (typeof RESULTS)[number]) && isCount(data.sends)) {
        return { status: "recorded", result: data.result as (typeof RESULTS)[number], sends: data.sends };
      }
      return { status: "unavailable" };
    },
  };
}
