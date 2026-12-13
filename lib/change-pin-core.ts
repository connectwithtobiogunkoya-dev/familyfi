// Change PIN (identity step 4): the steps of the form's action (pure,
// testable).
//
// The person comes only from this browser's session, which the action has
// already checked with requirePin(). How the session began decides the
// form, and nothing in the form can change that:
//   * began with the access code: New PIN and Confirm PIN only. The
//     database checks again that the session began with the access code.
//   * began with the PIN, or with no recorded start: Current PIN as well,
//     checked and counted by the database, shared with sign-in and Send.
//
// The state it returns holds only fixed sentences, never a PIN.

import type { SessionPerson } from "./auth-db-core.ts";
import { CHANGE_PIN_TEXT, checkNewPin, PIN_TEXT, pinCheckSentence, readPin, type PinCheck, type ResetPinResult } from "./pin-core.ts";

export type ChangePinField = "currentPin" | "newPin" | "confirmPin";

export type ChangePinFormState = {
  fields: Partial<Record<ChangePinField, string>>;
  message: string | null;
  changed: boolean;
};

export const INITIAL_CHANGE_PIN_STATE: ChangePinFormState = { fields: {}, message: null, changed: false };

/** May this session set a new PIN without the current one? */
export function maySkipCurrentPin(person: Pick<SessionPerson, "signedInWith">): boolean {
  return person.signedInWith === "access_code";
}

export type ChangePinDeps = {
  changePin: (person: SessionPerson, currentPin: string, newPin: string) => Promise<PinCheck>;
  resetPin: (person: SessionPerson, newPin: string) => Promise<ResetPinResult>;
};

export type ChangePinFormSource = { get: (name: string) => unknown };

const CHANGED: ChangePinFormState = { fields: {}, message: CHANGE_PIN_TEXT.changed, changed: true };
const TRY_LATER: ChangePinFormState = { fields: {}, message: PIN_TEXT.noKey, changed: false };

/** The new PIN's checks, with its problem under the New PIN or Confirm PIN box. */
export function checkChangedPin(newPin: unknown, confirmPin: unknown): { ok: true; pin: string } | { ok: false; field: ChangePinField; message: string } {
  const checked = checkNewPin(newPin, confirmPin);
  if (checked.ok) {
    return checked;
  }
  return { ok: false, field: checked.field === "pin" ? "newPin" : "confirmPin", message: checked.message };
}

export async function runChangePinAction(person: SessionPerson, form: ChangePinFormSource, deps: ChangePinDeps): Promise<ChangePinFormState> {
  const skip = maySkipCurrentPin(person);

  // The current PIN first, as the person sees the boxes.
  let currentPin: string | null = null;
  if (!skip) {
    currentPin = readPin(form.get("currentPin"));
    if (currentPin === null) {
      return { fields: { currentPin: PIN_TEXT.notFourDigits }, message: null, changed: false };
    }
  }

  const checked = checkChangedPin(form.get("newPin"), form.get("confirmPin"));
  if (!checked.ok) {
    return { fields: { [checked.field]: checked.message }, message: null, changed: false };
  }

  if (currentPin === null) {
    let result: ResetPinResult;
    try {
      result = await deps.resetPin(person, checked.pin);
    } catch {
      result = "unknown";
    }
    return result === "changed" ? CHANGED : TRY_LATER;
  }

  let check: PinCheck;
  try {
    check = await deps.changePin(person, currentPin, checked.pin);
  } catch {
    check = { status: "unknown" };
  }
  if (check.status === "ok") {
    return CHANGED;
  }
  if (check.status === "wrong") {
    return { fields: { currentPin: pinCheckSentence(check, PIN_TEXT.noKey) ?? PIN_TEXT.noKey }, message: null, changed: false };
  }
  // Locked, no key, no PIN or no answer: one sentence, and nothing changed.
  return { fields: {}, message: pinCheckSentence(check, PIN_TEXT.noKey) ?? PIN_TEXT.noKey, changed: false };
}
