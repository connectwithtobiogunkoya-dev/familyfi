// What the sign-in form shows after an attempt: shared by the server
// action and the form in the browser.
//
// This file has no imports, so it is safe in the browser. The rules that
// make this state are in lib/signin-action-core.ts.

/** What the form shows after an attempt that did not sign anyone in. */
export type SignInFormState = {
  status: "idle" | "wrong_code" | "too_many_attempts" | "no_household" | "unknown";
  // The one general sentence, from lib/auth-limits.ts, or null.
  message: string | null;
};

/**
 * The one sentence for every email-and-PIN sign-in that does not sign
 * anyone in, whatever the reason: it never says whether an email exists,
 * has a PIN or is locked.
 */
export const SIGN_IN_PIN_SENTENCE = "Those details don't match. Check them and try again.";

/** What the email-and-PIN form shows after an attempt: nothing, or the one sentence. */
export type SignInPinFormState =
  | { status: "idle"; message: null }
  | { status: "no_match"; message: typeof SIGN_IN_PIN_SENTENCE };

export const INITIAL_SIGN_IN_PIN_STATE: SignInPinFormState = { status: "idle", message: null };

/** The form's state before anything is sent. */
export const INITIAL_SIGN_IN_STATE: SignInFormState = { status: "idle", message: null };
