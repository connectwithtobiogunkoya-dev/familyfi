"use server";

// The bell's action: records that the signed-in person opened the
// notifications list now, so the dot only shows for anything newer. The
// person comes only from the session. It returns nothing: if it fails,
// the dot simply shows again next time.

import { redirect } from "next/navigation";

import { markNotificationsOpened } from "../../../lib/activity";
import { getSession, requirePin } from "../../../lib/session";

export async function markNotificationsOpenedAction(): Promise<void> {
  await requirePin();

  // requirePin() above redirects without a session, so this is never null.
  const person = await getSession();
  if (person === null) {
    redirect("/sign-in");
  }

  await markNotificationsOpened(person.customerId);
}
