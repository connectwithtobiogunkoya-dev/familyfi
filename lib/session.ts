// The signed-in person: the server-only front door.
//
//   getSession()       who is signed in on this browser, or null
//   requireSession()   the same, or a redirect to /sign-in
//   requirePin()       the same, and a redirect to Set your PIN for a
//                      person with no PIN yet (identity step 2). Every
//                      /app page and every /app action calls it itself.
//   getMyAccessCode()  the signed-in person's own access code, or null
//   getMySessionTokenHash()  the fingerprint of this browser's session
//                      token, or null (for reset_pin_with_access_code)
//
// The rules are in lib/session-core.ts. This file reads the real cookie
// (cookies() is async in this version of Next.js) and the real database.
import "server-only";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";

import { getAccessCodeMaterial, getSessionRow } from "./auth-db.ts";
import { getAccessCodeKeys } from "./secrets.ts";
import { setPinPath, type PinNext } from "./pin-core.ts";
import { SESSION_COOKIE_NAME } from "./session-cookie.ts";
import { sessionTokenFingerprint } from "./session-token.ts";
import { readMyAccessCode, resolveSession, type SessionPerson } from "./session-core.ts";

/**
 * Who is signed in on this browser, or null. Wrapped in React's cache, so
 * however many times one request asks, the database is asked once.
 */
export const getSession = cache(async (): Promise<SessionPerson | null> => {
  const cookieStore = await cookies();
  return resolveSession(cookieStore.get(SESSION_COOKIE_NAME)?.value, getSessionRow);
});

/**
 * The signed-in person, or a redirect to /sign-in. The redirect works by
 * stopping the page, so it is never inside a try block.
 */
export async function requireSession(): Promise<SessionPerson> {
  const session = await getSession();
  if (session === null) {
    redirect("/sign-in");
  }
  return session;
}

/**
 * The signed-in person who has set a PIN. With no session: /sign-in. With
 * no PIN yet: Set your PIN, which then goes on to "next" (Home, or the
 * success page right after sign-up). The redirects work by stopping the
 * page or action, so this is never called inside a try block.
 */
export async function requirePin(next: PinNext = "app"): Promise<SessionPerson> {
  const person = await requireSession();
  if (!person.hasPin) {
    redirect(setPinPath(next));
  }
  return person;
}

/**
 * The signed-in person's own access code, or null. It takes no id: the
 * person always comes from this browser's session.
 */
export async function getMyAccessCode(): Promise<string | null> {
  return readMyAccessCode(await getSession(), {
    getAccessCodeMaterial,
    accessCodeKeys: getAccessCodeKeys,
  });
}

/**
 * The fingerprint of this browser's session token, or null with no
 * cookie. The token itself never leaves this function.
 */
export async function getMySessionTokenHash(): Promise<string | null> {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  return typeof token === "string" && token !== "" ? sessionTokenFingerprint(token) : null;
}
