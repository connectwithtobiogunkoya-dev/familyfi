"use client";

// The Change PIN form.
//
// The PIN rules run here first, for the message, and again on the server.
// The server never sends a PIN back, only fixed sentences. Once the PIN is
// changed, every box is cleared.

import { useActionState, useState, type FormEvent } from "react";

import { checkChangedPin, INITIAL_CHANGE_PIN_STATE, type ChangePinField } from "../../../../lib/change-pin-core";
import { CHANGE_PIN_TEXT, PIN_TEXT, readPin } from "../../../../lib/pin-core";
import styles from "../settings.module.css";
import { changePinAction } from "./actions";

function PinBox({
  id,
  label,
  value,
  onChange,
  problem,
  first,
}: {
  id: ChangePinField;
  label: string;
  value: string;
  onChange: (value: string) => void;
  problem: string | undefined;
  first: boolean;
}) {
  return (
    <>
      <label htmlFor={id} className={first ? styles.label : `${styles.label} ${styles.second}`}>
        {label}
      </label>
      <input
        id={id}
        name={id}
        type="password"
        inputMode="numeric"
        autoComplete={id === "currentPin" ? "current-password" : "new-password"}
        maxLength={4}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={problem !== undefined}
        aria-describedby={problem !== undefined ? `${id}-problem` : undefined}
        className={styles.input}
      />
      {problem !== undefined ? (
        <p id={`${id}-problem`} className={styles.fieldError}>
          {problem}
        </p>
      ) : null}
    </>
  );
}

export function ChangePinForm({ askCurrent }: { askCurrent: boolean }) {
  const [state, formAction, pending] = useActionState(changePinAction, INITIAL_CHANGE_PIN_STATE);
  const [values, setValues] = useState({ currentPin: "", newPin: "", confirmPin: "" });
  const [local, setLocal] = useState<Partial<Record<ChangePinField, string>> | null>(null);

  // Each answer from the server clears the boxes once the PIN is changed.
  const [answered, setAnswered] = useState(state);
  if (answered !== state) {
    setAnswered(state);
    if (state.changed) {
      setValues({ currentPin: "", newPin: "", confirmPin: "" });
    }
  }

  const fields = local ?? state.fields;

  function set(field: ChangePinField, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    if (askCurrent && readPin(values.currentPin) === null) {
      event.preventDefault();
      setLocal({ currentPin: PIN_TEXT.notFourDigits });
      return;
    }
    const checked = checkChangedPin(values.newPin, values.confirmPin);
    if (!checked.ok) {
      event.preventDefault();
      setLocal({ [checked.field]: checked.message });
      return;
    }
    setLocal(null);
  }

  return (
    <form action={formAction} onSubmit={onSubmit} className={styles.form} noValidate>
      {askCurrent ? (
        <PinBox id="currentPin" label={CHANGE_PIN_TEXT.currentLabel} value={values.currentPin} onChange={(value) => set("currentPin", value)} problem={fields.currentPin} first />
      ) : null}
      <PinBox id="newPin" label={CHANGE_PIN_TEXT.newLabel} value={values.newPin} onChange={(value) => set("newPin", value)} problem={fields.newPin} first={!askCurrent} />
      <PinBox id="confirmPin" label={CHANGE_PIN_TEXT.confirmLabel} value={values.confirmPin} onChange={(value) => set("confirmPin", value)} problem={fields.confirmPin} first={false} />

      {state.message !== null && local === null ? (
        <p className={state.changed ? styles.success : styles.error} role={state.changed ? "status" : "alert"}>
          {state.message}
        </p>
      ) : null}

      <button type="submit" className={styles.button} disabled={pending} aria-disabled={pending}>
        {CHANGE_PIN_TEXT.button}
      </button>
    </form>
  );
}
