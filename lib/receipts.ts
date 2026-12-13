// The receipt after a send: the server-only front door.
//
// getPaymentReceipt reads one payment out for the signed-in person, through
// the secret key, so this file must never reach a visitor's browser. The
// checks live in lib/receipt-core.ts; the household is found by the
// database from the person's own membership.
import "server-only";

import { createClient } from "@supabase/supabase-js";

import type { Rpc } from "./auth-db-core.ts";
import { getPaymentReceiptCall, type PaymentReceipt } from "./receipt-core.ts";

// How long to wait for the database before giving up.
const DATABASE_TIMEOUT_MS = 10000;

// Read one setting. If it is missing, say which one by name, never its value.
function requireSetting(name: "SUPABASE_URL" | "SUPABASE_SECRET_KEY"): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    throw new Error(`The server setting ${name} is missing.`);
  }
  return value.trim();
}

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

/**
 * One payment out of the signed-in person's own household, or null. A
 * failure is written to the server log as a fixed line, never with ids.
 */
export async function getPaymentReceipt(customerId: string, transactionId: string): Promise<PaymentReceipt | null> {
  try {
    return await getPaymentReceiptCall(customerId, transactionId, realRpc);
  } catch {
    console.error("getPaymentReceipt: the receipt could not be read.");
    return null;
  }
}
