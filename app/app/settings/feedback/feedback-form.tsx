"use client";

// The feedback form. The rules run here first, for the message, and again
// on the server. The server never sends the message back, only a fixed
// sentence. Once it is sent, the box is cleared.

import { useActionState, useState, type FormEvent } from "react";

import { checkFeedback, FEEDBACK_TEXT, INITIAL_FEEDBACK_STATE } from "../../../../lib/feedback-core";
import styles from "../settings.module.css";
import { feedbackAction } from "./actions";

export function FeedbackForm() {
  const [state, formAction, pending] = useActionState(feedbackAction, INITIAL_FEEDBACK_STATE);
  const [text, setText] = useState("");
  const [local, setLocal] = useState<string | null>(null);

  const [answered, setAnswered] = useState(state);
  if (answered !== state) {
    setAnswered(state);
    if (state.status === "sent") {
      setText("");
    }
  }

  const problem = local ?? (state.status === "refused" ? state.message : null);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    const checked = checkFeedback(text);
    if (!checked.ok) {
      event.preventDefault();
      setLocal(checked.message);
      return;
    }
    setLocal(null);
  }

  return (
    <form action={formAction} onSubmit={onSubmit} className={styles.form} noValidate>
      <label htmlFor="feedback" className={styles.label}>
        {FEEDBACK_TEXT.label}
      </label>
      <textarea
        id="feedback"
        name="feedback"
        value={text}
        onChange={(event) => setText(event.target.value)}
        aria-invalid={problem !== null}
        aria-describedby={problem !== null ? "feedback-problem" : undefined}
        className={styles.textarea}
      />

      {problem !== null ? (
        <p id="feedback-problem" className={styles.error} role="alert">
          {problem}
        </p>
      ) : state.status === "sent" ? (
        <p className={styles.success} role="status">
          {state.message}
        </p>
      ) : null}

      <button type="submit" className={styles.button} disabled={pending} aria-disabled={pending}>
        {FEEDBACK_TEXT.button}
      </button>
    </form>
  );
}
