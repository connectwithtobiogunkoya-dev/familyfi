// The payment flow page (internal): the server-only front door. The rules
// are in lib/ops-core.ts; this file plugs in the real setting, cookie,
// visitor fingerprint and database. The admin key is never logged.

import "server-only";

import { cookies, headers } from "next/headers";

import { realRpc } from "./auth-db.ts";
import {
  OPS_COOKIE_NAME,
  opsCookieIsValid,
  opsCookieOptions,
  opsKeyAttemptCall,
  opsPaymentFlowCall,
  readOpsKey,
  runOpsSignIn,
  type OpsFlow,
  type OpsSignInState,
} from "./ops-core.ts";
import { getVisitorKey } from "./secrets.ts";
import { visitorAddress, visitorFingerprint } from "./visitor.ts";

/** The admin key, or null: then the page is closed. */
export function getOpsKey(): string | null {
  return readOpsKey(process.env.OPS_ADMIN_KEY);
}

/** True when this browser holds a cookie the current admin key signed, still in time. */
export async function opsSignedIn(): Promise<boolean> {
  const key = getOpsKey();
  if (key === null) {
    return false;
  }
  return opsCookieIsValid((await cookies()).get(OPS_COOKIE_NAME)?.value, key, Date.now());
}

/** The admin key form, with the real setting, visitor, database and cookie. */
export async function signInToOps(form: FormData): Promise<OpsSignInState> {
  const headerList = await headers();
  const cookieStore = await cookies();
  return runOpsSignIn(form, {
    opsKey: getOpsKey,
    visitorHash: () => {
      const visitorKey = getVisitorKey();
      return visitorKey === null ? null : visitorFingerprint(visitorAddress(headerList), visitorKey);
    },
    keyAttempt: (visitorHash, keyMatched) => opsKeyAttemptCall(visitorHash, keyMatched, realRpc),
    setCookie: async (value) => {
      cookieStore.set(OPS_COOKIE_NAME, value, opsCookieOptions());
    },
    now: () => Date.now(),
  });
}

/** Ends this browser's 30 minutes early. */
export async function signOutOfOps(): Promise<void> {
  (await cookies()).delete({ name: OPS_COOKIE_NAME, path: opsCookieOptions().path });
}

/** What the page shows, or null if it could not be read. */
export async function readOpsPaymentFlow(): Promise<OpsFlow | null> {
  return opsPaymentFlowCall(realRpc);
}
