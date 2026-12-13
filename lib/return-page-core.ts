// What the return page and the Recent payments list show (pure, testable).
//
// The return page, /app/add-money/return?reference=..., reads FamilyFi's
// own record of one payment, which only the signed webhook can change.
// Coming back from the payment page proves nothing. The order, for every
// load (and so for "Check again", which is the same load):
//   1. expire old waiting payments; a failure is ignored
//   2. read the payment, by reference and the person's own household
// It never asks the payment company, never settles and never posts.

import { formatNaira } from "./money.ts";
import { isReference, returnPageSentence, statusWord, type HeldReason, type PaymentStatus } from "./payments-core.ts";
import type { MemberPaymentResult, RecentPaymentsResult } from "./payments-db-core.ts";

/** Where "Back to my household" goes: the screen with the wallet and pots. */
export const BACK_TO_HOUSEHOLD_PATH = "/app";

/** The existing sentence for something that cannot be read right now. */
export const LOAD_FAILED_SENTENCE = "We could not load this right now. Please try again.";

/** What the return page shows. */
export type ReturnView =
  | { kind: "not_found" }
  | { kind: "unavailable"; sentence: string }
  | { kind: "payment"; sentence: string; checkAgain: boolean };

/** The return page's address for one payment. */
export function returnPagePath(reference: string): string {
  return `/app/add-money/return?reference=${encodeURIComponent(reference)}`;
}

export type ReturnPageDeps = {
  expirePendingPayments: () => Promise<unknown>;
  getMemberPayment: (customerId: string, reference: unknown) => Promise<MemberPaymentResult>;
};

/** Run expire, ignoring any failure. */
async function expireQuietly(expire: () => Promise<unknown>): Promise<void> {
  try {
    await expire();
  } catch {
    // Carry on: an old waiting payment simply shows as waiting.
  }
}

/**
 * The return page for the signed-in person (customerId from the session)
 * and the reference from the address. A reference that is missing, a
 * list, or not in the "fp_" form is not found, and nothing is called.
 */
export async function loadReturnView(customerId: string, reference: unknown, deps: ReturnPageDeps): Promise<ReturnView> {
  if (!isReference(reference)) {
    return { kind: "not_found" };
  }

  await expireQuietly(deps.expirePendingPayments);

  let answer: MemberPaymentResult;
  try {
    answer = await deps.getMemberPayment(customerId, reference);
  } catch {
    answer = { status: "unavailable" };
  }
  if (answer.status === "not_found") {
    return { kind: "not_found" };
  }
  if (answer.status !== "found") {
    return { kind: "unavailable", sentence: LOAD_FAILED_SENTENCE };
  }
  return paymentView(answer.paymentStatus, answer.heldReason, answer.amountKobo);
}

/** The sentence for one payment, and whether "Check again" is shown. */
export function paymentView(status: PaymentStatus, heldReason: HeldReason | null, amountKobo: bigint): ReturnView {
  return {
    kind: "payment",
    sentence: returnPageSentence(status, heldReason, amountKobo),
    checkAgain: status === "pending",
  };
}

/** One line of the Recent payments list, ready to show. Never the reference as text. */
export type RecentLine = { href: string; amount: string; word: string };

export type RecentListDeps = {
  expirePendingPayments: () => Promise<unknown>;
  recentMemberPayments: (customerId: string) => Promise<RecentPaymentsResult>;
};

/**
 * The Recent payments list for the signed-in person: expire first (a
 * failure is ignored), then the last 5. An empty list, or one that cannot
 * be read, gives no lines, and the page hides the list.
 */
export async function loadRecentLines(customerId: string, deps: RecentListDeps): Promise<RecentLine[]> {
  await expireQuietly(deps.expirePendingPayments);
  let answer: RecentPaymentsResult;
  try {
    answer = await deps.recentMemberPayments(customerId);
  } catch {
    return [];
  }
  if (answer.status !== "listed") {
    return [];
  }
  return answer.payments.map((payment) => ({
    href: returnPagePath(payment.reference),
    amount: formatNaira(payment.amountKobo),
    word: statusWord(payment.status),
  }));
}
