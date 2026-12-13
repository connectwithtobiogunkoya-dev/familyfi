// Add a pot: the server-only front door. The rules are in
// lib/pots-core.ts; this file plugs in the real database. The name is
// never logged.

import "server-only";

import { realRpc } from "./auth-db.ts";
import { createPotCall, type CreatePotResult } from "./pots-core.ts";

export async function createPot(customerId: string, name: string): Promise<CreatePotResult> {
  return createPotCall(customerId, name, realRpc);
}
