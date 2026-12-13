"use server";

// Set your PIN: the form's action. The steps are in lib/set-pin-core.ts;
// this file plugs in the real session and lib/pin.ts.

import { redirect } from "next/navigation";

import { setMyPin } from "../../lib/pin";
import { runSetPinAction, type SetPinFormState } from "../../lib/set-pin-core";
import { getSession } from "../../lib/session";

export async function setPinAction(_previous: SetPinFormState, form: FormData): Promise<SetPinFormState> {
  const outcome = await runSetPinAction(form, { getSession, setPin: setMyPin });
  if ("redirectTo" in outcome) {
    // redirect works by stopping the action, so it is never in a try block.
    redirect(outcome.redirectTo);
  }
  return outcome;
}
