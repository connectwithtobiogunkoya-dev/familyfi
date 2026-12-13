"use server";

// Change PIN: the form's action. The steps are in lib/change-pin-core.ts;
// this file plugs in the real session and lib/pin.ts.

import { redirect } from "next/navigation";

import { runChangePinAction, type ChangePinFormState } from "../../../../lib/change-pin-core";
import { changeMyPin, resetMyPin } from "../../../../lib/pin";
import { getSession, requirePin } from "../../../../lib/session";

export async function changePinAction(_previous: ChangePinFormState, form: FormData): Promise<ChangePinFormState> {
  await requirePin();

  // The person, and how their session began, come only from the session.
  // requirePin() above redirects without one, so this is never null here.
  const person = await getSession();
  if (person === null) {
    redirect("/sign-in");
  }

  // runChangePinAction never throws: every failure is a fixed sentence.
  return runChangePinAction(person, form, { changePin: changeMyPin, resetPin: resetMyPin });
}
