"use client";

// The admin key form. The key goes only to the server action; the answer
// is one fixed sentence. The box is emptied after every answer.

import { useActionState, useState } from "react";

import { INITIAL_OPS_SIGN_IN_STATE, OPS_TEXT } from "../../../lib/ops-core";
import { opsSignInAction } from "./actions";
import styles from "./page.module.css";

export function KeyForm() {
  const [state, formAction, pending] = useActionState(opsSignInAction, INITIAL_OPS_SIGN_IN_STATE);
  const [key, setKey] = useState("");

  const [answered, setAnswered] = useState(state);
  if (answered !== state) {
    setAnswered(state);
    setKey("");
  }

  return (
    <form action={formAction} className={styles.form}>
      <label htmlFor="ops-key" className={styles.label}>
        {OPS_TEXT.label}
      </label>
      <input
        id="ops-key"
        name="key"
        type="password"
        autoComplete="off"
        spellCheck={false}
        value={key}
        onChange={(event) => setKey(event.target.value)}
        aria-invalid={state.message !== null}
        aria-describedby={state.message !== null ? "ops-key-problem" : undefined}
        className={styles.input}
      />
      {state.message !== null ? (
        <p id="ops-key-problem" className={styles.error} role="alert">
          {state.message}
        </p>
      ) : null}
      <button type="submit" className={styles.button} disabled={pending}>
        {OPS_TEXT.button}
      </button>
    </form>
  );
}
