"use client";

// The sign-in forms (identity step 3).
//
// This runs in the browser. The main form asks for the test email and the
// PIN. "Use my access code instead" swaps it for the access-code form, the
// way back in for anyone who has forgotten their PIN: signing in with the
// access code skips the PIN. "Use my test email and PIN instead" swaps
// back.
//
// What was typed is kept here, so it stays in the boxes after a refusal
// (except the PIN, which is cleared). The server never sends anything typed
// back: only a status and one fixed sentence. The email-and-PIN form has
// one sentence for every failure, so it never says whether an email exists
// or is locked.

import { useActionState, useState } from "react";

import { INITIAL_SIGN_IN_PIN_STATE, INITIAL_SIGN_IN_STATE } from "../../lib/signin-form-state";
import { signInAction, signInWithPinAction } from "./actions";
import styles from "./page.module.css";
import { SubmitButton } from "./submit-button";

/** The test email and PIN, with the access-code form one tap away. */
export function SignInForm() {
  const [useCode, setUseCode] = useState(false);

  if (useCode) {
    return (
      <>
        <AccessCodeForm />
        <button type="button" className={styles.switchButton} onClick={() => setUseCode(false)}>
          Use my test email and PIN instead
        </button>
      </>
    );
  }
  return (
    <>
      <EmailPinForm />
      <button type="button" className={styles.switchButton} onClick={() => setUseCode(true)}>
        Use my access code instead
      </button>
    </>
  );
}

function EmailPinForm() {
  const [state, formAction] = useActionState(signInWithPinAction, INITIAL_SIGN_IN_PIN_STATE);
  const [email, setEmail] = useState("");
  const [pin, setPin] = useState("");
  const problem = state.message !== null;

  // Each answer from the server clears the PIN box (React's way of
  // changing state when a value it was given changes).
  const [answered, setAnswered] = useState(state);
  if (answered !== state) {
    setAnswered(state);
    setPin("");
  }

  return (
    <form action={formAction} className={styles.form}>
      <label htmlFor="test_email" className={styles.label}>
        Test email
      </label>
      <input
        id="test_email"
        name="test_email"
        type="email"
        inputMode="email"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        aria-invalid={problem}
        aria-describedby={problem ? "sign-in-problem" : undefined}
        className={`${styles.input} ${styles.plainInput}`}
      />

      <label htmlFor="pin" className={`${styles.label} ${styles.nextLabel}`}>
        PIN
      </label>
      <input
        id="pin"
        name="pin"
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={4}
        value={pin}
        onChange={(event) => setPin(event.target.value)}
        aria-invalid={problem}
        aria-describedby={problem ? "sign-in-problem" : undefined}
        className={styles.input}
      />

      {problem ? (
        <p id="sign-in-problem" className={styles.error} role="alert">
          {state.message}
        </p>
      ) : null}

      <SubmitButton className={styles.button} />
    </form>
  );
}

/** The access-code form, as before identity step 3. */
function AccessCodeForm() {
  const [state, formAction] = useActionState(signInAction, INITIAL_SIGN_IN_STATE);
  const [code, setCode] = useState("");

  return (
    <form action={formAction} className={styles.form}>
      <label htmlFor="access_code" className={styles.label}>
        Access code
      </label>
      <input
        id="access_code"
        name="access_code"
        type="text"
        inputMode="text"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        autoFocus
        value={code}
        onChange={(event) => setCode(event.target.value)}
        aria-invalid={state.message !== null}
        aria-describedby={state.message !== null ? "sign-in-problem" : undefined}
        className={styles.input}
      />

      {state.message !== null ? (
        <p id="sign-in-problem" className={styles.error} role="alert">
          {state.message}
        </p>
      ) : null}

      <SubmitButton className={styles.button} />
    </form>
  );
}
