// Set your PIN: the steps of the form's action (pure, testable).
//
// The steps, in order:
//   1. The session. None: /sign-in. The person comes only from here.
//   2. Where to go next: a fixed word from the form, "welcome" or Home.
//   3. A person who already has a PIN goes straight on.
//   4. The PIN rules: 4 digits, not too easy, both boxes the same.
//   5. set_pin, with the hash only. Set (or set a moment ago): go on.
//
// The state it returns holds only fixed sentences, never a PIN.

import type { SessionPerson } from "./auth-db-core.ts";
import { afterPinPath, checkNewPin, PIN_TEXT, readPinNext, type SetPinResult } from "./pin-core.ts";

export type SetPinFormState = {
  fields: { pin?: string; confirmPin?: string };
  message: string | null;
};

export const INITIAL_SET_PIN_STATE: SetPinFormState = { fields: {}, message: null };

export type SetPinOutcome = { redirectTo: string } | SetPinFormState;

export type SetPinDeps = {
  getSession: () => Promise<SessionPerson | null>;
  setPin: (person: SessionPerson, pin: string) => Promise<SetPinResult>;
};

export type SetPinFormSource = { get: (name: string) => unknown };

export async function runSetPinAction(form: SetPinFormSource, deps: SetPinDeps): Promise<SetPinOutcome> {
  let person: SessionPerson | null;
  try {
    person = await deps.getSession();
  } catch {
    person = null;
  }
  if (person === null) {
    return { redirectTo: "/sign-in" };
  }

  const next = readPinNext(form.get("then"));
  if (person.hasPin) {
    return { redirectTo: afterPinPath(next) };
  }

  const checked = checkNewPin(form.get("pin"), form.get("confirmPin"));
  if (!checked.ok) {
    return { fields: { [checked.field]: checked.message }, message: null };
  }

  let result: SetPinResult;
  try {
    result = await deps.setPin(person, checked.pin);
  } catch {
    result = "unknown";
  }
  if (result === "set" || result === "already_set") {
    return { redirectTo: afterPinPath(next) };
  }
  // No key, or no answer: one plain sentence, and nothing was set.
  return { fields: {}, message: PIN_TEXT.noKey };
}
