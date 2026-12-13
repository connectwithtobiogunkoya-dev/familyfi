"use server";

// The intro's one server action, for Skip and the last screen's buttons.
//
// It remembers that this browser has seen the intro (lib/intro-cookie.ts),
// then sends the visitor to sign-up, sign-in or join. The form sends only
// a word; lib/intro-core.ts turns it into one of those three addresses, so
// nothing the form sends can choose another. It reads and writes nothing
// else: no session, no household, no database.

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { readIntroDestination } from "../../lib/intro-core";
import { INTRO_COOKIE_NAME, INTRO_COOKIE_VALUE, introCookieOptions } from "../../lib/intro-cookie";

export async function finishIntroAction(formData: FormData): Promise<void> {
  const destination = readIntroDestination(formData.get("to"));
  const cookieStore = await cookies();
  cookieStore.set(INTRO_COOKIE_NAME, INTRO_COOKIE_VALUE, introCookieOptions(process.env.NODE_ENV === "production"));
  // redirect works by stopping the action, so it is never inside a try block.
  redirect(destination);
}
