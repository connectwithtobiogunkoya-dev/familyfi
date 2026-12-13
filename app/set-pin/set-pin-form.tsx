"use client";

// The Set your PIN form.
//
// The PIN rules run here first, for the message, and again on the server.
// The two boxes keep what was typed after a refusal; the server never
// sends a PIN back, only fixed sentences.

import { useActionState, useState, type FormEvent } from "react";

import { checkNewPin, PIN_TEXT, type PinNext } from "../../lib/pin-core";
import { INITIAL_SET_PIN_STATE } from "../../lib/set-pin-core";
import { setPinAction } from "./actions";
import styles from "./page.module.css";

export function SetPinForm({ next }: { next: PinNext }) {
  const [state, formAction, pending] = useActionState(setPinAction, INITIAL_SET_PIN_STATE);
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [local, setLocal] = useState<{ pin?: string; confirmPin?: string } | null>(null);

  const fields = local ?? state.fields;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    const checked = checkNewPin(pin, confirmPin);
    if (!checked.ok) {
      event.preventDefault();
      setLocal({ [checked.field]: checked.message });
      return;
    }
    setLocal(null);
  }

  return (
    <form action={formAction} onSubmit={onSubmit} className={styles.form} noValidate>
      <input type="hidden" name="then" value={next} />

      <label htmlFor="pin" className={styles.label}>
        {PIN_TEXT.pinLabel}
      </label>
      <input
        id="pin"
        name="pin"
        type="password"
        inputMode="numeric"
        autoComplete="new-password"
        maxLength={4}
        value={pin}
        onChange={(event) => setPin(event.target.value)}
        aria-invalid={fields.pin !== undefined}
        aria-describedby={fields.pin !== undefined ? "pin-problem" : undefined}
        className={styles.input}
      />
      {fields.pin !== undefined ? (
        <p id="pin-problem" className={styles.fieldError}>
          {fields.pin}
        </p>
      ) : null}

      <label htmlFor="confirmPin" className={`${styles.label} ${styles.second}`}>
        {PIN_TEXT.confirmLabel}
      </label>
      <input
        id="confirmPin"
        name="confirmPin"
        type="password"
        inputMode="numeric"
        autoComplete="new-password"
        maxLength={4}
        value={confirmPin}
        onChange={(event) => setConfirmPin(event.target.value)}
        aria-invalid={fields.confirmPin !== undefined}
        aria-describedby={fields.confirmPin !== undefined ? "confirm-pin-problem" : undefined}
        className={styles.input}
      />
      {fields.confirmPin !== undefined ? (
        <p id="confirm-pin-problem" className={styles.fieldError}>
          {fields.confirmPin}
        </p>
      ) : null}

      {state.message !== null && local === null ? (
        <p className={styles.error} role="alert">
          {state.message}
        </p>
      ) : null}

      <button type="submit" className={styles.button} disabled={pending} aria-disabled={pending}>
        {PIN_TEXT.setButton}
      </button>
    </form>
  );
}
