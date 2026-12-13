"use client";

// The "Add a pot" card on Home, after the pots. A tap opens a small form:
// one box for the pot's name and the "Add pot" button. The name rules run
// here first, for the message, and again on the server and in the
// database. Once the pot is added, Home is read again and the form closes.

import { useActionState, useState, type FormEvent } from "react";

import { checkPotName, INITIAL_ADD_POT_STATE, POT_LIMITS, POT_TEXT } from "../../lib/pots-core";
import { addPotAction } from "./add-pot/actions";
import { HomeIcon } from "./home-icons";
import styles from "./page.module.css";

export function AddPotCard() {
  const [state, formAction, pending] = useActionState(addPotAction, INITIAL_ADD_POT_STATE);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [local, setLocal] = useState<string | null>(null);

  // Each answer from the server: a new pot closes and empties the form.
  const [answered, setAnswered] = useState(state);
  if (answered !== state) {
    setAnswered(state);
    if (state.status === "added") {
      setOpen(false);
      setName("");
    }
  }

  const problem = local ?? (state.status === "refused" ? state.message : null);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    const checked = checkPotName(name);
    if (!checked.ok) {
      event.preventDefault();
      setLocal(checked.message);
      return;
    }
    setLocal(null);
  }

  if (!open) {
    return (
      <button
        type="button"
        className={`${styles.pot} ${styles.otherPot} ${styles.addPot}`}
        onClick={() => {
          setOpen(true);
          setLocal(null);
        }}
      >
        <span className={styles.potIcon}>
          <HomeIcon name="add" />
        </span>
        <span className={styles.potName}>{POT_TEXT.addCard}</span>
      </button>
    );
  }

  return (
    <form action={formAction} onSubmit={onSubmit} className={`${styles.pot} ${styles.addPotForm}`} noValidate>
      <label htmlFor="pot-name" className={styles.potName}>
        {POT_TEXT.label}
      </label>
      <input
        id="pot-name"
        name="potName"
        type="text"
        autoComplete="off"
        autoFocus
        maxLength={POT_LIMITS.maxNameLength}
        value={name}
        onChange={(event) => setName(event.target.value)}
        aria-invalid={problem !== null}
        aria-describedby={problem !== null ? "pot-name-problem" : undefined}
        className={styles.input}
      />
      {problem !== null ? (
        <p id="pot-name-problem" className={styles.potProblem} role="alert">
          {problem}
        </p>
      ) : null}
      <button type="submit" className={styles.potButton} disabled={pending} aria-disabled={pending}>
        {POT_TEXT.button}
      </button>
    </form>
  );
}
