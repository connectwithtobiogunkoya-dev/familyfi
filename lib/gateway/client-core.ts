// The payment company's own logic behind lib/gateway/client.ts.
//
// This file belongs to the simulated payment company (Hearth Pay). It
// offers what a real payment company's library offers its merchant:
//   * createPayment     start a payment; get back the payment company's id
//                       and the checkout address to send the person to
//   * getPaymentStatus  ask what happened to a payment
//
// It is given its store (where the payment company keeps its gw_payments
// rows) and its other needs as arguments, so tests hand it stand-ins. The
// real store is lib/gateway/store.ts, plugged in by lib/gateway/client.ts.
//
// It imports nothing from FamilyFi: no ledger, money, session or
// payment-table code. It never sees FamilyFi's household or person; the
// merchant's reference is the only link back.

import { randomBytes } from "node:crypto";

/** The Crockford base-32 alphabet: no I, L, O or U. */
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** A checkout lasts 30 minutes (the gw_payments rule). */
export const CHECKOUT_MINUTES = 30;

/** Where the checkout page lives, under APP_BASE_URL. */
export const CHECKOUT_PATH = "/gateway/checkout/";

const CHECKOUT_TOKEN = /^ct_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$/;
const MERCHANT_REFERENCE = /^[A-Za-z0-9_-]{1,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A payment's state at the payment company. */
export type GatewayPaymentStatus = "pending" | "succeeded" | "failed" | "abandoned";

const STATUSES: readonly GatewayPaymentStatus[] = ["pending", "succeeded", "failed", "abandoned"];

/** One of the payment company's payments, as its store gives it back. */
export type GatewayPayment = {
  id: string;
  merchantReference: string;
  amountKobo: number;
  currency: "NGN";
  status: GatewayPaymentStatus;
};

/** Where the payment company keeps its payments (gw_payments). */
export type GatewayStore = {
  /** Add one pending payment. The store sets its times (30 minutes). */
  insertPayment(row: {
    checkoutToken: string;
    merchantReference: string;
    amountKobo: number;
    currency: "NGN";
  }): Promise<{ status: "created"; id: string } | { status: "duplicate_reference" } | { status: "unavailable" }>;

  /** Find one payment by the payment company's own id. */
  findPayment(id: string): Promise<{ status: "found"; payment: GatewayPayment } | { status: "not_found" } | { status: "unavailable" }>;
};

/** What createPayment needs besides the store. */
export type GatewayDeps = {
  /** The checked APP_BASE_URL, or null if it is missing or bad. */
  appBaseUrl: string | null;
  /** Secure random bytes. */
  random?: (size: number) => Uint8Array;
};

/** What the merchant asks for. */
export type CreatePaymentRequest = {
  merchantReference: string;
  amountKobo: number;
  currency: "NGN";
};

/** Why the payment company refused to start a payment. */
export type CreatePaymentRefusal =
  | "bad_request" // the reference, amount or currency is not acceptable
  | "duplicate_reference" // a payment with this merchant reference exists
  | "not_set_up" // APP_BASE_URL is missing or bad
  | "unavailable"; // the store could not be reached

export type CreatePaymentResult =
  | { status: "created"; gatewayPaymentId: string; checkoutUrl: string }
  | { status: "refused"; code: CreatePaymentRefusal };

export type PaymentStatusResult =
  | { status: "found"; payment: GatewayPayment }
  | { status: "not_found" }
  | { status: "unavailable" };

// 26 Crockford base-32 characters from 17 secure random bytes (130 bits).
function crockford26(random: (size: number) => Uint8Array): string {
  const bytes = random(17);
  if (bytes.length !== 17) {
    throw new Error("The random source gave the wrong number of bytes.");
  }
  let characters = "";
  let buffer = 0;
  let bitsInBuffer = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bitsInBuffer += 8;
    while (bitsInBuffer >= 5 && characters.length < 26) {
      bitsInBuffer -= 5;
      characters += CROCKFORD[(buffer >> bitsInBuffer) & 31];
    }
    buffer &= (1 << bitsInBuffer) - 1;
  }
  return characters;
}

/** A new checkout token: "ct_" and 26 Crockford base-32 characters (130 random bits). */
export function newCheckoutToken(random: (size: number) => Uint8Array = randomBytes): string {
  return `ct_${crockford26(random)}`;
}

/** A new message id: "evt_" and 26 Crockford base-32 characters (130 random bits). */
export function newEventId(random: (size: number) => Uint8Array = randomBytes): string {
  return `evt_${crockford26(random)}`;
}

function isAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

// A payment from the store, checked before it is trusted.
function readPayment(value: unknown): GatewayPayment | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const { id, merchantReference, amountKobo, currency, status } = value as Record<string, unknown>;
  if (
    typeof id !== "string" ||
    !UUID.test(id) ||
    typeof merchantReference !== "string" ||
    !MERCHANT_REFERENCE.test(merchantReference) ||
    !isAmount(amountKobo) ||
    currency !== "NGN" ||
    !STATUSES.includes(status as GatewayPaymentStatus)
  ) {
    return null;
  }
  return { id, merchantReference, amountKobo, currency, status: status as GatewayPaymentStatus };
}

/**
 * Start a payment. The checkout address carries only a random checkout
 * token: never the merchant's reference, household or person.
 */
export async function createPayment(request: CreatePaymentRequest, store: GatewayStore, deps: GatewayDeps): Promise<CreatePaymentResult> {
  if (
    typeof request !== "object" ||
    request === null ||
    typeof request.merchantReference !== "string" ||
    !MERCHANT_REFERENCE.test(request.merchantReference) ||
    !isAmount(request.amountKobo) ||
    request.currency !== "NGN"
  ) {
    return { status: "refused", code: "bad_request" };
  }
  if (deps.appBaseUrl === null) {
    return { status: "refused", code: "not_set_up" };
  }

  const checkoutToken = newCheckoutToken(deps.random);
  if (!CHECKOUT_TOKEN.test(checkoutToken)) {
    return { status: "refused", code: "unavailable" };
  }

  let answer;
  try {
    answer = await store.insertPayment({
      checkoutToken,
      merchantReference: request.merchantReference,
      amountKobo: request.amountKobo,
      currency: "NGN",
    });
  } catch {
    return { status: "refused", code: "unavailable" };
  }
  if (answer?.status === "duplicate_reference") {
    return { status: "refused", code: "duplicate_reference" };
  }
  if (answer?.status !== "created" || typeof answer.id !== "string" || !UUID.test(answer.id)) {
    return { status: "refused", code: "unavailable" };
  }
  return {
    status: "created",
    gatewayPaymentId: answer.id,
    checkoutUrl: `${deps.appBaseUrl}${CHECKOUT_PATH}${checkoutToken}`,
  };
}

/** Ask the payment company what happened to one of its payments. */
export async function getPaymentStatus(gatewayPaymentId: unknown, store: GatewayStore): Promise<PaymentStatusResult> {
  if (typeof gatewayPaymentId !== "string" || !UUID.test(gatewayPaymentId)) {
    return { status: "not_found" };
  }
  let answer;
  try {
    answer = await store.findPayment(gatewayPaymentId);
  } catch {
    return { status: "unavailable" };
  }
  if (answer?.status === "not_found") {
    return { status: "not_found" };
  }
  if (answer?.status !== "found") {
    return { status: "unavailable" };
  }
  const payment = readPayment(answer.payment);
  if (payment === null || payment.id !== gatewayPaymentId) {
    return { status: "unavailable" };
  }
  return { status: "found", payment };
}
