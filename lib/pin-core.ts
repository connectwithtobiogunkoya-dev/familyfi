// The 4-digit PIN: its rules, its sentences and the checked database calls
// (pure, testable, and safe for the browser: no secrets, no hashing).
//
// The PIN rules run twice: in the browser, for the message, and again on
// the server. The database never sees a PIN, only its hash (lib/pin-hash.ts),
// so it cannot check these rules itself.
//
// A PIN never appears in an address, a log line, an error message, or the
// state a form action returns. Nothing in this file logs.

import type { Rpc } from "./auth-db-core.ts";
import { normaliseAccountId } from "./statement.ts";

/** Wrong tries in a row before PIN entry is locked, and for how long. */
export const PIN_LIMITS = { maxWrong: 5, lockMinutes: 30 } as const;

/** The approved sentences (identity plan, section 5). */
export const PIN_TEXT = {
  setTitle: "Set your PIN",
  setLead: "Choose 4 digits. You'll use them to sign in and to send money.",
  pinLabel: "PIN",
  confirmLabel: "Confirm PIN",
  setButton: "Set PIN",
  sendLabel: "Enter your PIN to send",
  notFourDigits: "Your PIN must be exactly 4 digits.",
  tooEasy: "That PIN is too easy to guess. Choose another.",
  noMatch: "The two PINs don't match.",
  locked: "PIN entry is locked for 30 minutes after 5 wrong tries.",
  noKey: "PINs can't be checked right now. Please try again later.",
} as const;

/** "That PIN is not right. You have N tries left." (1 try, when one is left). */
export function wrongPinSentence(triesLeft: number): string {
  return `That PIN is not right. You have ${triesLeft} ${triesLeft === 1 ? "try" : "tries"} left.`;
}

/** A PIN from a form: exactly 4 digits 0 to 9, or null. Nothing is trimmed. */
export function readPin(value: unknown): string | null {
  return typeof value === "string" && /^[0-9]{4}$/.test(value) ? value : null;
}

/** Too easy to guess: 1234, or the same digit four times (0000, 1111 ...). */
export function isWeakPin(pin: string): boolean {
  return pin === "1234" || /^(\d)\1{3}$/.test(pin);
}

export type NewPinCheck =
  | { ok: true; pin: string }
  | { ok: false; field: "pin" | "confirmPin"; message: string };

/** A new PIN and its confirmation, checked in the order the person sees them. */
export function checkNewPin(pin: unknown, confirmPin: unknown): NewPinCheck {
  const first = readPin(pin);
  if (first === null) {
    return { ok: false, field: "pin", message: PIN_TEXT.notFourDigits };
  }
  if (isWeakPin(first)) {
    return { ok: false, field: "pin", message: PIN_TEXT.tooEasy };
  }
  if (confirmPin !== first) {
    return { ok: false, field: "confirmPin", message: PIN_TEXT.noMatch };
  }
  return { ok: true, pin: first };
}

// ---------------------------------------------------------------------
// The database calls
// ---------------------------------------------------------------------

const HEX_64 = /^[0-9a-f]{64}$/;

/** What check_pin (or change_pin) answered, plus the app's own two outcomes. */
export type PinCheck =
  | { status: "ok" }
  | { status: "wrong"; triesLeft: number }
  | { status: "locked" }
  | { status: "no_pin" }
  // PIN_HASH_KEY is missing or bad: nothing was checked.
  | { status: "no_key" }
  // No answer, or an answer not in the expected shape.
  | { status: "unknown" };

export type SetPinResult = "set" | "already_set" | "no_key" | "unknown";

function message(error: unknown): string {
  if (typeof error !== "object" || error === null) {
    return "";
  }
  const text = (error as { message?: unknown }).message;
  return typeof text === "string" ? text : "";
}

/** set_pin: the first PIN for this person. */
export async function setPinCall(customerId: string, pinHash: string, rpc: Rpc): Promise<SetPinResult> {
  if (normaliseAccountId(customerId) === null || !HEX_64.test(pinHash)) {
    return "unknown";
  }
  try {
    const answer = await rpc("set_pin", { p_customer_id: customerId, p_pin_hash: pinHash });
    if (answer.error) {
      return message(answer.error).startsWith("pin_already_set:") ? "already_set" : "unknown";
    }
    const status = (answer.data as { status?: unknown } | null)?.status;
    return status === "set" ? "set" : "unknown";
  } catch {
    return "unknown";
  }
}

/** Reads a check_pin answer, field by field. */
export function readPinCheck(data: unknown): PinCheck {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return { status: "unknown" };
  }
  const answer = data as { status?: unknown; tries_left?: unknown };
  switch (answer.status) {
    case "ok":
    case "changed":
      return { status: "ok" };
    case "locked":
      return { status: "locked" };
    case "no_pin":
      return { status: "no_pin" };
    case "wrong":
      return Number.isInteger(answer.tries_left) && (answer.tries_left as number) >= 1 && (answer.tries_left as number) < PIN_LIMITS.maxWrong
        ? { status: "wrong", triesLeft: answer.tries_left as number }
        : { status: "unknown" };
    default:
      return { status: "unknown" };
  }
}

/** check_pin, with the app's limits. */
export async function checkPinCall(customerId: string, pinHash: string, rpc: Rpc): Promise<PinCheck> {
  if (normaliseAccountId(customerId) === null || !HEX_64.test(pinHash)) {
    return { status: "unknown" };
  }
  try {
    const answer = await rpc("check_pin", {
      p_customer_id: customerId,
      p_pin_hash: pinHash,
      p_max_wrong: PIN_LIMITS.maxWrong,
      p_lock_minutes: PIN_LIMITS.lockMinutes,
    });
    return answer.error ? { status: "unknown" } : readPinCheck(answer.data);
  } catch {
    return { status: "unknown" };
  }
}

/**
 * The sentence for a PIN check that did not pass, or null for ok and
 * no_pin (which the caller handles: carry on, or go to Set your PIN).
 * "unknown" gives the given fallback sentence of the screen.
 */
export function pinCheckSentence(check: PinCheck, unknownSentence: string): string | null {
  switch (check.status) {
    case "ok":
    case "no_pin":
      return null;
    case "wrong":
      return wrongPinSentence(check.triesLeft);
    case "locked":
      return PIN_TEXT.locked;
    case "no_key":
      return PIN_TEXT.noKey;
    case "unknown":
      return unknownSentence;
  }
}

/** Where Set your PIN sends the person once their PIN is set. */
export type PinNext = "welcome" | "app";

/** The fixed word in the Set your PIN address, only if it is on the list. */
export function readPinNext(value: unknown): PinNext {
  return value === "welcome" ? "welcome" : "app";
}

/** The Set your PIN address, carrying only a fixed word. */
export function setPinPath(next: PinNext): string {
  return next === "welcome" ? "/set-pin?then=welcome" : "/set-pin";
}

/** Where to go once the PIN is set. */
export function afterPinPath(next: PinNext): string {
  return next === "welcome" ? "/welcome" : "/app";
}

// ---------------------------------------------------------------------
// Changing a PIN (identity step 4)
// ---------------------------------------------------------------------

/** The approved sentences for Change PIN. */
export const CHANGE_PIN_TEXT = {
  title: "Change PIN",
  currentLabel: "Current PIN",
  newLabel: "New PIN",
  confirmLabel: "Confirm PIN",
  button: "Change PIN",
  changed: "PIN changed.",
} as const;

/** change_pin: the current PIN is needed, and a wrong one is counted. */
export async function changePinCall(customerId: string, currentHash: string, newHash: string, rpc: Rpc): Promise<PinCheck> {
  if (normaliseAccountId(customerId) === null || !HEX_64.test(currentHash) || !HEX_64.test(newHash)) {
    return { status: "unknown" };
  }
  try {
    const answer = await rpc("change_pin", {
      p_customer_id: customerId,
      p_current_pin_hash: currentHash,
      p_new_pin_hash: newHash,
      p_max_wrong: PIN_LIMITS.maxWrong,
      p_lock_minutes: PIN_LIMITS.lockMinutes,
    });
    return answer.error ? { status: "unknown" } : readPinCheck(answer.data);
  } catch {
    return { status: "unknown" };
  }
}

/** What reset_pin_with_access_code answered. */
export type ResetPinResult = "changed" | "no_pin" | "not_allowed" | "no_key" | "unknown";

/**
 * reset_pin_with_access_code: a new PIN without the old one. The database
 * allows it only for a live session of this person that began with the
 * access code, found by the fingerprint of its token.
 */
export async function resetPinCall(customerId: string, tokenHash: string, newHash: string, rpc: Rpc): Promise<ResetPinResult> {
  if (normaliseAccountId(customerId) === null || !HEX_64.test(tokenHash) || !HEX_64.test(newHash)) {
    return "unknown";
  }
  try {
    const answer = await rpc("reset_pin_with_access_code", {
      p_customer_id: customerId,
      p_token_hash: tokenHash,
      p_new_pin_hash: newHash,
    });
    if (answer.error) {
      return message(answer.error).startsWith("not_allowed:") ? "not_allowed" : "unknown";
    }
    const status = (answer.data as { status?: unknown } | null)?.status;
    return status === "changed" || status === "no_pin" ? status : "unknown";
  } catch {
    return "unknown";
  }
}
