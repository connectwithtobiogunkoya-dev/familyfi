// Signing in with the test email and PIN: the rules (identity step 3).
//
//   * Every attempt that does not sign anyone in gives one answer, the
//     same sentence, whatever the reason: an unknown email, a wrong PIN, an
//     account with no PIN, a locked account, too many attempts, or a
//     missing key. Nothing says whether an email exists or is locked.
//   * The PIN is hashed for every attempt, known email or not (the salt
//     comes from the typed email and the secret key, not the database), so
//     an unknown email takes as long as a wrong PIN.
//   * Whatever was typed is sent, proper PIN or not, so every guess is
//     counted: against the visitor, and against the account if it exists
//     (shared with Send).
//   * The plain PIN never leaves this function: only its hash.
//   * A missing secret fails closed: the database is not asked.
//   * On success, the result holds only "ok" and the new session token,
//     for the caller to put in the cookie.
//
// The database is reached only through "deps", so tests can hand in
// stand-ins. lib/signin-pin.ts plugs in the real ones and is server-only.

import type { SignInWithPinArgs, SignInWithPinCallResult } from "./auth-db-core.ts";
import { AUTH_LIMITS } from "./auth-limits.ts";
import { PIN_LIMITS } from "./pin-core.ts";
import { sessionTokenFingerprint } from "./session-token.ts";
import { SIGN_IN_PIN_SENTENCE } from "./signin-form-state.ts";
import { visitorFingerprint } from "./visitor.ts";

export type SignInPinContext = {
  // The visitor's address, from visitorAddress (or "unknown").
  address: string;
};

export type SignInPinDeps = {
  visitorKey: () => string | null;
  pinHashKey: () => Buffer | null;
  hashPin: (pin: string, testEmail: string, key: Buffer) => Promise<string>;
  signInWithPin: (args: SignInWithPinArgs) => Promise<SignInWithPinCallResult>;
  generateSessionToken: () => string;
};

export type SignInPinResult =
  | { status: "ok"; sessionToken: string }
  | { status: "refused"; message: typeof SIGN_IN_PIN_SENTENCE };

const REFUSED: SignInPinResult = { status: "refused", message: SIGN_IN_PIN_SENTENCE };

/** The typed email as the database stores test emails: trimmed and lowercase. */
export function tidyTestEmail(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase().slice(0, 254) : "";
}

/** The typed PIN, cut short so a long paste cannot make hashing slow. */
export function tidyTypedPin(value: unknown): string {
  return typeof value === "string" ? value.slice(0, 16) : "";
}

export async function runSignInWithPin(
  typedEmail: unknown,
  typedPin: unknown,
  context: SignInPinContext,
  deps: SignInPinDeps,
): Promise<SignInPinResult> {
  const visitorKey = deps.visitorKey();
  const pinKey = deps.pinHashKey();
  if (visitorKey === null || pinKey === null) {
    return REFUSED;
  }

  try {
    const testEmail = tidyTestEmail(typedEmail);
    const sessionToken = deps.generateSessionToken();
    const result = await deps.signInWithPin({
      testEmail,
      pinHash: await deps.hashPin(tidyTypedPin(typedPin), testEmail, pinKey),
      tokenHash: sessionTokenFingerprint(sessionToken),
      visitorHash: visitorFingerprint(context.address, visitorKey),
      maxWrongPer15Minutes: AUTH_LIMITS.wrongCodesPer15Minutes,
      maxWrongPer24Hours: AUTH_LIMITS.wrongCodesPer24Hours,
      maxWrongPin: PIN_LIMITS.maxWrong,
      lockMinutes: PIN_LIMITS.lockMinutes,
      idleDays: AUTH_LIMITS.sessionIdleDays,
      absoluteDays: AUTH_LIMITS.sessionAbsoluteDays,
    });
    return result.status === "signed_in" ? { status: "ok", sessionToken } : REFUSED;
  } catch {
    return REFUSED;
  }
}
