// FamilyFi's payments: the rules, words and sentences (pure functions).
//
// FamilyFi is the merchant here. This file holds, in one place:
//   * the five payment limits (docs/slice-7-plan.md, section L)
//   * newReference: a new payment reference, "fp_" and 26 characters
//   * readPaymentAmount: a typed amount, through the existing money parser
//   * the result words of the payment database functions
//   * every approved sentence for a refusal or a payment's status
//     (section K)
//
// Nothing here reads a setting, calls the database or reaches the payment
// company. The database calls are in lib/payments-db-core.ts; the
// server-only front door is lib/payments.ts.

import { randomBytes } from "node:crypto";

import { AmountError, MAX_AMOUNT_KOBO, parseNairaToKobo } from "./amount.ts";
import { errorSentence } from "./errors.ts";
import { formatNaira } from "./money.ts";
import { HOUSEHOLD_CEILING_KOBO } from "./moves-core.ts";

// ---------------------------------------------------------------------
// The limits
// ---------------------------------------------------------------------

/**
 * The five payment limits. They are passed to the database functions as
 * arguments on every call; no limit is written into the SQL.
 */
export const PAYMENT_LIMITS = {
  /** The most one payment may be: 100,000,000 kobo = ₦1,000,000. */
  maxPerPaymentKobo: MAX_AMOUNT_KOBO,
  /** The most a household's wallet and pots may hold: 200,000,000 kobo = ₦2,000,000. */
  ceilingKobo: HOUSEHOLD_CEILING_KOBO,
  /** Payments one household may start in 24 hours. */
  maxAttemptsPerDay: 20,
  /** Payments one household may have waiting at once. */
  maxPending: 3,
  /** Hours before a waiting payment is turned into abandoned. */
  expireAfterHours: 24,
} as const;

/**
 * The webhook's sender limit: refused requests one sender may make in 15
 * minutes before it is answered 429 (section L). The 15 minutes is written
 * in the database function; this number is passed in.
 */
export const WEBHOOK_LIMITS = {
  maxRefusedPer15Minutes: 30,
} as const;

/** Why the webhook refused a request, as payment_webhook_rejections records it. */
export const REJECTION_REASONS = ["missing_signature", "bad_signature", "outside_window", "malformed"] as const;
export type RejectionReason = (typeof REJECTION_REASONS)[number];

// ---------------------------------------------------------------------
// References
// ---------------------------------------------------------------------

/** The Crockford base-32 alphabet: no I, L, O or U. */
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** A payment reference: "fp_" and 26 Crockford base-32 characters. */
export const REFERENCE_FORM = /^fp_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$/;

// 26 characters of 5 bits each are 130 bits; 17 bytes give 136.
const REFERENCE_BYTES = 17;
const REFERENCE_CHARACTERS = 26;

/**
 * A new payment reference: "fp_" and 26 Crockford base-32 characters from
 * secure random bytes (130 bits). Each character uses exactly 5 bits, so
 * none is favoured. The random source can be replaced in tests.
 */
export function newReference(random: (size: number) => Uint8Array = randomBytes): string {
  const bytes = random(REFERENCE_BYTES);
  if (bytes.length !== REFERENCE_BYTES) {
    throw new Error("The random source gave the wrong number of bytes.");
  }
  let characters = "";
  let buffer = 0;
  let bitsInBuffer = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bitsInBuffer += 8;
    while (bitsInBuffer >= 5 && characters.length < REFERENCE_CHARACTERS) {
      bitsInBuffer -= 5;
      characters += CROCKFORD[(buffer >> bitsInBuffer) & 31];
    }
    // Keep only the bits not yet used, so the number never grows large.
    buffer &= (1 << bitsInBuffer) - 1;
  }
  return `fp_${characters}`;
}

/** Is this exactly a payment reference? */
export function isReference(value: unknown): value is string {
  return typeof value === "string" && REFERENCE_FORM.test(value);
}

// ---------------------------------------------------------------------
// Amounts
// ---------------------------------------------------------------------

export type PaymentAmount = { status: "ok"; amountKobo: bigint } | { status: "refused"; code: "bad_amount" | "too_large" };

/** A typed amount, read by the existing money parser (₦1,000,000 at most). */
export function readPaymentAmount(text: unknown): PaymentAmount {
  try {
    const amountKobo = parseNairaToKobo(typeof text === "string" ? text : "");
    if (amountKobo > PAYMENT_LIMITS.maxPerPaymentKobo) {
      return { status: "refused", code: "too_large" };
    }
    return { status: "ok", amountKobo };
  } catch (problem) {
    if (problem instanceof AmountError && problem.problem === "too_large") {
      return { status: "refused", code: "too_large" };
    }
    return { status: "refused", code: "bad_amount" };
  }
}

// ---------------------------------------------------------------------
// Result words of the database functions
// ---------------------------------------------------------------------

/** create_payment_intent's refusals (raised, "code: sentence"). */
export const CREATE_REFUSAL_CODES = ["bad_request", "not_member", "limit_attempts", "too_many_pending", "ceiling"] as const;
export type CreateRefusalCode = (typeof CREATE_REFUSAL_CODES)[number];

/** attach_gateway_payment's refusals (raised, "code: sentence"). */
export const ATTACH_REFUSAL_CODES = ["bad_request", "not_found", "not_pending", "gateway_id_differs"] as const;
export type AttachRefusalCode = (typeof ATTACH_REFUSAL_CODES)[number];

/** attach_gateway_payment's result words. */
export const ATTACH_RESULTS = ["attached", "unchanged"] as const;
export type AttachResult = (typeof ATTACH_RESULTS)[number];

/** settle_payment's result words (returned, never raised). */
export const SETTLE_RESULTS = ["settled", "held", "failed", "ignored", "duplicate", "unknown_reference"] as const;
export type SettleResult = (typeof SETTLE_RESULTS)[number];

/** The two kinds of message the payment company sends. */
export const EVENT_TYPES = ["payment.succeeded", "payment.failed"] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** A payment's status at FamilyFi. */
export const PAYMENT_STATUSES = ["pending", "succeeded", "failed", "abandoned", "held"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** Why a payment is held. */
export const HELD_REASONS = ["ceiling", "writes_off", "amount_mismatch"] as const;
export type HeldReason = (typeof HELD_REASONS)[number];

/** Is this one of the given words? */
export function isOneOf<Word extends string>(value: unknown, words: readonly Word[]): value is Word {
  return typeof value === "string" && (words as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------
// Sentences: starting a payment (section K, Add money)
// ---------------------------------------------------------------------

/** Every reason starting a payment can be refused, as the screens see it. */
export const START_REFUSAL_CODES = [
  "bad_amount",
  "too_large",
  "writes_off",
  "ceiling",
  "limit_attempts",
  "too_many_pending",
  "unknown",
] as const;
export type StartRefusalCode = (typeof START_REFUSAL_CODES)[number];

/**
 * A database refusal from create_payment_intent, as a screen code.
 * bad_request and not_member are mistakes by FamilyFi's own server, not by
 * the person, so they are "unknown".
 */
export function startRefusalFromDatabase(code: CreateRefusalCode | "unknown"): StartRefusalCode {
  switch (code) {
    case "limit_attempts":
    case "too_many_pending":
    case "ceiling":
      return code;
    default:
      return "unknown";
  }
}

/**
 * A refusal code from the address, such as /app/add-money?error=ceiling.
 * Only a code on the fixed list counts; anything else (a list, an unknown
 * word) gives null, which means "no refusal to show".
 */
export function readStartRefusalCode(value: unknown): StartRefusalCode | null {
  return isOneOf(value, START_REFUSAL_CODES) ? value : null;
}

/** The one approved sentence for each refusal. Nothing is ever added to them. */
export function startRefusalSentence(code: StartRefusalCode): string {
  switch (code) {
    case "limit_attempts":
      return "You have started too many payments today. Please try again tomorrow.";
    case "too_many_pending":
      return "You already have payments waiting. Finish or close one before starting another.";
    case "ceiling":
    case "bad_amount":
    case "too_large":
    case "writes_off":
      // The existing sentences.
      return errorSentence(code);
    default:
      return errorSentence("unknown");
  }
}

// ---------------------------------------------------------------------
// Sentences: a payment's status (section K)
// ---------------------------------------------------------------------

/** The one status word in the "Recent payments" list. */
export function statusWord(status: PaymentStatus): string {
  switch (status) {
    case "succeeded":
      return "Added";
    case "pending":
      return "Waiting";
    case "failed":
      return "Declined";
    case "abandoned":
      return "Not completed";
    default:
      return "Held";
  }
}

/**
 * The return page's sentence for a payment, from FamilyFi's own record.
 * A held payment with no known reason gets the safest one, "needs checking".
 */
export function returnPageSentence(status: PaymentStatus, heldReason: HeldReason | null, amountKobo: bigint): string {
  switch (status) {
    case "succeeded":
      return `Payment received. ${formatNaira(amountKobo)} has been added to your wallet.`;
    case "pending":
      return "We are waiting for the payment company to confirm. This can take a moment.";
    case "failed":
      return "The payment was declined. No money was added.";
    case "abandoned":
      return "The payment was not completed. No money was added.";
    default:
      if (heldReason === "ceiling") {
        return "Your payment arrived, but your wallet is at its limit, so it has not been added yet. It is safe and will be added when there is room.";
      }
      if (heldReason === "writes_off") {
        return "Your payment arrived, but money movement is paused, so it has not been added yet. It is safe and will be added later.";
      }
      return "Your payment arrived, but it needs checking before it can be added. It is safe.";
  }
}
