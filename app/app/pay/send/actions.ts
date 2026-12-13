"use server";

// The three server actions behind the Send money form.
//
// "use server" means these run only on the server. Anyone could call
// them by hand, so each checks the session itself and trusts nothing it
// is sent.
//
//   lookUpPayeeAction  the simulated name lookup, once a bank and a full
//                      account number are chosen
//   reviewSendAction   checks the whole form and gives the Confirm
//                      screen's summary, or one refusal. It moves no
//                      money. It makes the one-time key for the screen.
//   confirmSendAction  Confirm: sends the payment through confirmSend
//                      (lib/sends.ts), which runs every step in order:
//                      write switch, session, key, the review's checks
//                      again, then send_payment_by
//
// The household is the signed-in person's own, from their session, never
// from the form. The account name is always worked out again here, never
// taken from the form.

import { randomUUID } from "node:crypto";

import { redirect } from "next/navigation";

import { getHouseholdBalances, type AccountBalance } from "../../../../lib/ledger";
import {
  lookUpPayee,
  reviewSend,
  sendRefusalSentence,
  type ReviewState,
} from "../../../../lib/pay-core";
import type { ConfirmState } from "../../../../lib/send-core";
import { confirmSend } from "../../../../lib/sends";
import { getSession, requirePin } from "../../../../lib/session";

export type LookupAnswer = { ok: true; name: string } | { ok: false; message: string };

export async function lookUpPayeeAction(bank: unknown, accountNumber: unknown): Promise<LookupAnswer> {
  // The PIN gate first (identity step 2): no session goes to /sign-in, no
  // PIN yet goes to Set your PIN. It redirects, so it is not in a try block.
  await requirePin();

  const person = await getSession();
  if (person === null) {
    return { ok: false, message: sendRefusalSentence("unknown") };
  }
  const result = lookUpPayee(bank, accountNumber);
  return result.ok ? { ok: true, name: result.name } : { ok: false, message: sendRefusalSentence(result.code) };
}

export async function reviewSendAction(_previous: ReviewState, form: FormData): Promise<ReviewState> {
  // The PIN gate first (identity step 2): no session goes to /sign-in, no
  // PIN yet goes to Set your PIN. It redirects, so it is not in a try block.
  await requirePin();

  const person = await getSession();
  if (person === null) {
    // redirect works by stopping the action, so it is never in a try block.
    redirect("/sign-in");
  }

  let accounts: AccountBalance[];
  try {
    accounts = await getHouseholdBalances(person.householdId);
  } catch {
    // The reason is written to the server log by the ledger reader.
    return { kind: "refused", message: sendRefusalSentence("unknown") };
  }

  const review = reviewSend(form, accounts);
  // The one-time key for this Confirm screen, made now and carried in a
  // hidden field. Pressing Confirm twice sends it twice, and the database
  // sends the payment once.
  return review.kind === "review" ? { ...review, sendKey: randomUUID() } : review;
}

export async function confirmSendAction(_previous: ConfirmState, form: FormData): Promise<ConfirmState> {
  // The PIN gate first (identity step 2): no session goes to /sign-in, no
  // PIN yet goes to Set your PIN. It redirects, so it is not in a try block.
  await requirePin();

  // confirmSend never throws: it checks the write switch and the session
  // itself, and every outcome is an address or a refusal.
  const outcome = await confirmSend(form);
  if (outcome.kind === "redirect") {
    // redirect works by stopping the action, so it is never in a try block.
    redirect(outcome.path);
  }
  return outcome;
}
