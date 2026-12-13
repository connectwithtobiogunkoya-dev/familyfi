// Add a pot: the rules, in a file tests can load. lib/pots.ts plugs in
// the real database and is server-only.
//
// Any member may add a pot to their own household. The person comes from
// the session; the database finds the household from the person, checks
// the name again, keeps the household to POT_LIMITS.maxPots pots (counting
// Rent, School fees and Groceries) under a household lock, and gives the
// pot a 10-digit test account number. A new pot starts at N0.00.
//
// What may come back to the screen: a status and one fixed sentence. The
// typed name is never sent back and never logged.

import { normaliseAccountId } from "./statement.ts";
import type { Rpc } from "./auth-db-core.ts";

export const POT_LIMITS = {
  // The most pots a household may have, counting the first three.
  maxPots: 6,
  maxNameLength: 24,
} as const;

export const POT_TEXT = {
  addCard: "Add a pot",
  label: "Pot name",
  button: "Add pot",
  atLimit: "You have the most pots allowed (6).",
  invalid: "Use 1 to 24 letters, digits and spaces.",
  taken: "You already have a pot with that name.",
  failed: "We could not add the pot right now. Please try again.",
} as const;

/** Trimmed, with each run of spaces made one, as the database saves it. */
export function tidyPotName(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  return value.replace(/^ +| +$/g, "").replace(/ {2,}/g, " ");
}

export type PotNameCheck = { ok: true; name: string } | { ok: false; message: string };

/** 1 to 24 letters A to Z, digits and spaces, once tidied. */
export function checkPotName(value: unknown): PotNameCheck {
  const name = tidyPotName(value);
  if (name === null || !/^[A-Za-z0-9 ]{1,24}$/.test(name)) {
    return { ok: false, message: POT_TEXT.invalid };
  }
  return { ok: true, name };
}

/** True when the household already has as many pots as it may. */
export function atPotLimit(potCount: number): boolean {
  return potCount >= POT_LIMITS.maxPots;
}

export type CreatePotResult = "added" | "limit" | "name_taken" | "invalid" | "unknown";

/** Call create_pot once. The customer id comes from the session. */
export async function createPotCall(customerId: string, name: string, rpc: Rpc): Promise<CreatePotResult> {
  if (normaliseAccountId(customerId) === null || typeof name !== "string") {
    return "unknown";
  }
  try {
    const answer = await rpc("create_pot", {
      p_customer_id: customerId,
      p_name: name,
      p_max_pots: POT_LIMITS.maxPots,
    });
    if (answer.error) {
      const text = typeof answer.error.message === "string" ? answer.error.message : "";
      return text.startsWith("pot_name_invalid:") ? "invalid" : "unknown";
    }
    const status = (answer.data as { status?: unknown } | null)?.status;
    return status === "added" || status === "limit" || status === "name_taken" ? status : "unknown";
  } catch {
    return "unknown";
  }
}

export type AddPotFormState = { status: "idle" | "added" | "refused"; message: string | null };

export const INITIAL_ADD_POT_STATE: AddPotFormState = { status: "idle", message: null };

export type AddPotDeps = {
  writesEnabled: () => boolean;
  createPot: (customerId: string, name: string) => Promise<CreatePotResult>;
};

/**
 * The form's action, after requirePin(): the write switch, the name, then
 * the database. It never throws, and reads only the field "potName".
 */
export async function runAddPotAction(
  customerId: string,
  form: { get: (name: string) => unknown },
  deps: AddPotDeps,
): Promise<AddPotFormState> {
  const refused = (message: string): AddPotFormState => ({ status: "refused", message });
  try {
    if (!deps.writesEnabled()) {
      return refused(POT_TEXT.failed);
    }
    const checked = checkPotName(form.get("potName"));
    if (!checked.ok) {
      return refused(checked.message);
    }
    const result = await deps.createPot(customerId, checked.name);
    if (result === "added") {
      return { status: "added", message: null };
    }
    if (result === "limit") {
      return refused(POT_TEXT.atLimit);
    }
    if (result === "name_taken") {
      return refused(POT_TEXT.taken);
    }
    if (result === "invalid") {
      return refused(POT_TEXT.invalid);
    }
    return refused(POT_TEXT.failed);
  } catch {
    return refused(POT_TEXT.failed);
  }
}
