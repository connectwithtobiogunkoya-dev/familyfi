// The PIN: the server-only front door.
//
//   setMyPin(person, pin)    the first PIN for the signed-in person
//   checkMyPin(person, pin)  is this the signed-in person's PIN?
//   changeMyPin(person, current, new)  change it, giving the current PIN
//   resetMyPin(person, new)  change it without the current PIN; the
//                            database allows it only for a session that
//                            began with the access code
//
// The person is always the one from this browser's session, never an id
// from a form or an address. The PIN is hashed here (lib/pin-hash.ts) with
// the secret PIN_HASH_KEY, and only the hash goes to the database. With no
// key, nothing is checked: "no_key". The PIN is never logged.
import "server-only";

import { realRpc } from "./auth-db.ts";
import type { SessionPerson } from "./auth-db-core.ts";
import {
  changePinCall,
  checkPinCall,
  resetPinCall,
  setPinCall,
  type PinCheck,
  type ResetPinResult,
  type SetPinResult,
} from "./pin-core.ts";
import { hashPin } from "./pin-hash.ts";
import { getPinHashKey } from "./secrets.ts";
import { getMySessionTokenHash } from "./session.ts";

async function hashFor(person: SessionPerson, pin: string): Promise<string | null> {
  const key = getPinHashKey();
  if (key === null) {
    console.error("PIN: the server setting PIN_HASH_KEY is missing or not in the expected form.");
    return null;
  }
  return hashPin(pin, person.testEmail, key);
}

/** Set the signed-in person's first PIN. The PIN must already be checked. */
export async function setMyPin(person: SessionPerson, pin: string): Promise<SetPinResult> {
  try {
    const hash = await hashFor(person, pin);
    return hash === null ? "no_key" : await setPinCall(person.customerId, hash, realRpc);
  } catch {
    return "unknown";
  }
}

/** Check a PIN for the signed-in person. Wrong tries are counted by the database. */
export async function checkMyPin(person: SessionPerson, pin: string): Promise<PinCheck> {
  try {
    const hash = await hashFor(person, pin);
    return hash === null ? { status: "no_key" } : await checkPinCall(person.customerId, hash, realRpc);
  } catch {
    return { status: "unknown" };
  }
}

/** Change the signed-in person's PIN, giving the current one (counted if wrong). */
export async function changeMyPin(person: SessionPerson, currentPin: string, newPin: string): Promise<PinCheck> {
  try {
    const currentHash = await hashFor(person, currentPin);
    const newHash = await hashFor(person, newPin);
    return currentHash === null || newHash === null
      ? { status: "no_key" }
      : await changePinCall(person.customerId, currentHash, newHash, realRpc);
  } catch {
    return { status: "unknown" };
  }
}

/**
 * Change the signed-in person's PIN without the current one. The token's
 * fingerprint comes from this browser's own cookie; the database checks
 * that the session began with the access code.
 */
export async function resetMyPin(person: SessionPerson, newPin: string): Promise<ResetPinResult> {
  try {
    const tokenHash = await getMySessionTokenHash();
    if (tokenHash === null) {
      return "not_allowed";
    }
    const newHash = await hashFor(person, newPin);
    return newHash === null ? "no_key" : await resetPinCall(person.customerId, tokenHash, newHash, realRpc);
  } catch {
    return "unknown";
  }
}
