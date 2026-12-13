// The email-and-PIN sign-in form's server action: the rules, in a file
// tests can load.
//
// app/sign-in/actions.ts is the real action. It plugs in the real
// sign-in, the real request details and the real cookie, and then sends
// the browser to /app.
//
// What this does:
//   * Reads only the form fields named test_email and pin. Anything else
//     in the form is never read.
//   * On success: hands the session token to setCookie, exactly once, and
//     says where to go next. The token goes nowhere else.
//   * Otherwise, and whatever went wrong: the one fixed sentence. Never
//     the typed email or PIN, a hash or the token.

import type { RequestContext } from "./request-context-core.ts";
import { SIGN_IN_PIN_SENTENCE, type SignInPinFormState } from "./signin-form-state.ts";
import type { SignInPinContext, SignInPinResult } from "./signin-pin-core.ts";

export type SignInPinActionOutcome = { redirectTo: "/app" } | SignInPinFormState;

export type SignInPinActionDeps = {
  signIn: (typedEmail: unknown, typedPin: unknown, context: SignInPinContext) => Promise<SignInPinResult>;
  getContext: () => Promise<RequestContext>;
  setCookie: (sessionToken: string) => void | Promise<void>;
};

/** Anything with a get(name), such as FormData. */
export type FormSource = { get: (name: string) => unknown };

const NO_MATCH: SignInPinFormState = { status: "no_match", message: SIGN_IN_PIN_SENTENCE };

export async function runSignInWithPinAction(form: FormSource, deps: SignInPinActionDeps): Promise<SignInPinActionOutcome> {
  let result: SignInPinResult;
  try {
    const request = await deps.getContext();
    result = await deps.signIn(form.get("test_email"), form.get("pin"), { address: request.address });
  } catch {
    return NO_MATCH;
  }

  if (result.status !== "ok") {
    return NO_MATCH;
  }
  try {
    await deps.setCookie(result.sessionToken);
  } catch {
    return NO_MATCH;
  }
  return { redirectTo: "/app" };
}
