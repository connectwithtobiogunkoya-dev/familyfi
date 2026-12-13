// Signing in with the test email and PIN: the server-only front door. The
// rules are in lib/signin-pin-core.ts; this file plugs in the real secrets
// and database.
//
// The caller (a server action) puts the returned session token in the
// cookie and must never return the token to the browser itself. The email
// and PIN are never logged.

import "server-only";

import { signInWithPin as signInWithPinDb } from "./auth-db.ts";
import { hashPin } from "./pin-hash.ts";
import { getPinHashKey, getVisitorKey } from "./secrets.ts";
import { generateSessionToken } from "./session-token.ts";
import { runSignInWithPin, type SignInPinContext, type SignInPinResult } from "./signin-pin-core.ts";

export async function signInWithPin(typedEmail: unknown, typedPin: unknown, context: SignInPinContext): Promise<SignInPinResult> {
  return runSignInWithPin(typedEmail, typedPin, context, {
    visitorKey: getVisitorKey,
    pinHashKey: () => {
      const key = getPinHashKey();
      if (key === null) {
        console.error("Sign-in: the server setting PIN_HASH_KEY is missing or not in the expected form.");
      }
      return key;
    },
    hashPin,
    signInWithPin: signInWithPinDb,
    generateSessionToken,
  });
}
