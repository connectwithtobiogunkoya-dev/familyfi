"use server";

// Add a pot: the form's action, used by the card on Home. The steps are in
// lib/pots-core.ts; this file plugs in the real session, switch and
// database. The household is never read from the form: the database finds
// it from the person in the session.

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { createPot } from "../../../lib/pots";
import { runAddPotAction, type AddPotFormState } from "../../../lib/pots-core";
import { getSession, requirePin } from "../../../lib/session";
import { writesEnabled } from "../../../lib/settings";

export async function addPotAction(_previous: AddPotFormState, form: FormData): Promise<AddPotFormState> {
  await requirePin();

  // requirePin() above redirects without a session, so this is never null.
  const person = await getSession();
  if (person === null) {
    redirect("/sign-in");
  }

  // runAddPotAction never throws: every failure is a fixed sentence.
  const state = await runAddPotAction(person.customerId, form, { writesEnabled, createPot });

  // A new pot: Home is read again, so it shows the pot at once.
  if (state.status === "added") {
    refresh();
  }
  return state;
}
