"use client";

// The sign-up form.
//
// This runs in the browser. Every field's value is kept here, in the
// browser, so when the server says a field has a problem the typed
// values stay in place. The server never sends them back: it sends only
// a status, one sentence per field with a problem, and one general
// sentence.
//
// The person's details, the on-device checks and the test-terms box are
// the shared pieces in identity-fields.tsx, which the Join form uses too.
// The household name is asked for only here.

import { useActionState, useState } from "react";

import { generalSentence, INITIAL_SIGN_UP_STATE } from "../../lib/signup-form-state";
import { signUpAction } from "./actions";
import { describedBy, EMPTY_PERSON, FieldProblem, PersonFields, TermsField, usePersonChecks, type PersonValues } from "./identity-fields";
import styles from "./page.module.css";
import { SubmitButton } from "./submit-button";

export function SignUpForm() {
  const [state, formAction] = useActionState(signUpAction, INITIAL_SIGN_UP_STATE);
  const [person, setPerson] = useState<PersonValues>(EMPTY_PERSON);
  const [householdName, setHouseholdName] = useState("");
  const [termsTicked, setTermsTicked] = useState(false);
  const { problems, onBlur, onSubmit } = usePersonChecks({ ...person, householdName, termsTicked }, state.fields);

  function setField<K extends keyof PersonValues>(name: K, value: PersonValues[K]) {
    setPerson((current) => ({ ...current, [name]: value }));
  }

  const general = generalSentence(state);

  return (
    <form action={formAction} onBlur={onBlur} onSubmit={onSubmit} className={styles.form} noValidate>
      <PersonFields values={person} onChange={setField} problems={problems} />

      <label htmlFor="household_name" className={styles.label}>
        Household name (optional)
      </label>
      <input
        id="household_name"
        name="household_name"
        data-field="householdName"
        type="text"
        autoComplete="off"
        placeholder="e.g. The Okafor family"
        value={householdName}
        onChange={(event) => setHouseholdName(event.target.value)}
        aria-invalid={problems.householdName !== undefined}
        aria-describedby={describedBy("householdName", problems)}
        className={styles.input}
      />
      <FieldProblem field="householdName" problems={problems} />

      <TermsField ticked={termsTicked} onChange={setTermsTicked} problems={problems} />

      {general !== null ? (
        <p className={styles.error} role="alert">
          {general}
        </p>
      ) : null}

      <SubmitButton className={styles.button} />
    </form>
  );
}
