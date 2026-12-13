"use server";

// The two server actions behind the Send money form (Tier 1).
//
// "use server" means these run only on the server. Anyone could call
// them by hand, so each checks the session itself and trusts nothing it
// is sent. Neither moves money: Tier 1 stops at the Confirm screen.
//
//   lookUpPayeeAction  the simulated name lookup, once a bank and a full
//                      account number are chosen
//   reviewSendAction   checks the whole form and gives the Confirm
//                      screen's summary, or one refusal
//
// The household is the signed-in person's own, from their session, never
// from the form. The account name is always worked out again here, never
// taken from the form.

import { redirect } from "next/navigation";

import { getHouseholdBalances, type AccountBalance } from "../../../../lib/ledger";
import {
  lookUpPayee,
  reviewSend,
  sendRefusalSentence,
  type ReviewState,
} from "../../../../lib/pay-core";
import { getSession } from "../../../../lib/session";

export type LookupAnswer = { ok: true; name: string } | { ok: false; message: string };

export async function lookUpPayeeAction(bank: unknown, accountNumber: unknown): Promise<LookupAnswer> {
  const person = await getSession();
  if (person === null) {
    return { ok: false, message: sendRefusalSentence("unknown") };
  }
  const result = lookUpPayee(bank, accountNumber);
  return result.ok ? { ok: true, name: result.name } : { ok: false, message: sendRefusalSentence(result.code) };
}

export async function reviewSendAction(_previous: ReviewState, form: FormData): Promise<ReviewState> {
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

  return reviewSend(form, accounts);
}
