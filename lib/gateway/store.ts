// The payment company's store: the server-only front door to its database.
//
// The answer checks are in lib/gateway/store-core.ts; this file plugs in
// the real database through the secret key, and so must never reach a
// visitor's browser. It is the only payment company file that may name the
// database library, and it calls only the six gw_ functions (through
// store-core.ts). It imports nothing from FamilyFi.
import "server-only";

import { createClient } from "@supabase/supabase-js";

import { makeGatewayStore, type GatewayRpc } from "./store-core.ts";

// How long to wait for the database before treating it as no answer.
const DATABASE_TIMEOUT_MS = 10000;

// Read one setting. If it is missing, say which one by name, never its
// value. (The error is caught by store-core.ts and becomes "unavailable".)
function requireSetting(name: "SUPABASE_URL" | "SUPABASE_SECRET_KEY"): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    throw new Error(`The server setting ${name} is missing.`);
  }
  return value.trim();
}

// Every call goes as an ordinary call (POST), never a read-only one.
const realRpc: GatewayRpc = async (functionName, args) => {
  const client = createClient(requireSetting("SUPABASE_URL"), requireSetting("SUPABASE_SECRET_KEY"), {
    // Server code with no database user: nothing is saved or refreshed.
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await client
    .rpc(functionName, args)
    .abortSignal(AbortSignal.timeout(DATABASE_TIMEOUT_MS));
  return { data, error };
};

/** The payment company's real store. */
export const gatewayStore = makeGatewayStore(realRpc);
