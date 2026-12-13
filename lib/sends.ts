// Send money: the server-only front door.
//
// confirmSend is the only function the rest of the app should call to send
// money out. All the rules live in lib/send-core.ts (the order of steps)
// and lib/send-db-core.ts (the checked database call). This file plugs in
// the real write switch, the real session, the session household's own
// accounts and the real database, through the secret key, and so must
// never reach a visitor's browser.
//
// It never posts to the ledger itself: the
// database function send_payment_by posts through post_transaction_by.
import "server-only";

import { createClient } from "@supabase/supabase-js";

import { getHouseholdBalances } from "./ledger.ts";
import { checkMyPin } from "./pin.ts";
import type { SendFormSource } from "./pay-core.ts";
import { runSend, type SendDeps, type SendOutcome } from "./send-core.ts";
import { sendPaymentCall, type Rpc } from "./send-db-core.ts";
import { getSession } from "./session.ts";
import { writesEnabled } from "./settings.ts";

// How long to wait for the database before treating it as no answer.
const DATABASE_TIMEOUT_MS = 10000;

// Read one setting. If it is missing, say which one by name, never its
// value. (The error is caught by the core and becomes a result word.)
function requireSetting(name: "SUPABASE_URL" | "SUPABASE_SECRET_KEY"): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    throw new Error(`The server setting ${name} is missing.`);
  }
  return value.trim();
}

// send_payment_by writes, so it goes as an ordinary call (POST).
const realRpc: Rpc = async (functionName, args) => {
  const client = createClient(requireSetting("SUPABASE_URL"), requireSetting("SUPABASE_SECRET_KEY"), {
    // Server code with no Supabase user: no login session is saved,
    // refreshed or read from a web address.
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error, status } = await client
    .rpc(functionName, args)
    .abortSignal(AbortSignal.timeout(DATABASE_TIMEOUT_MS));
  return { data, error, status };
};

const realDeps: SendDeps = {
  writesEnabled,
  getSession,
  // The wallet and pots only: the bank account and Payments out are never
  // read, so they can never be chosen to pay from.
  loadAccounts: (householdId) => getHouseholdBalances(householdId),
  sendPayment: (args) => sendPaymentCall(args, realRpc),
  checkPin: checkMyPin,
  // Only fixed lines from lib/send-core.ts: never a value from the form.
  logError(line: string): void {
    console.error(line);
  },
};

/** Press Confirm on the Send money screen, for the signed-in person. */
export async function confirmSend(form: SendFormSource): Promise<SendOutcome> {
  return runSend(form, realDeps);
}
