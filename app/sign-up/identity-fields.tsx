// The person's details and the test-terms box: shared by the sign-up form
// and the Join form, so both ask for them in exactly the same way.
//
// These pieces hold no typed values of their own. Each form keeps the
// typed values in the browser and passes them in. The server never sends
// the typed values back.
//
// First name and Last name are two boxes with no name of their own, so
// they are never sent. One hidden field, full_name, sends them joined by a
// space: the one full name the server already reads and checks.
//
// The test email and phone: two read-only boxes. When the email box is
// focused, the form picks 4 random digits and shows
// "<first>.<last>.<digits>@familyfi.test" and "+234 000 000 <digits>",
// made by the same rules as the database (lib/test-contact-core.ts). The
// email follows the names as they change. Only the 4 digits are sent
// (test_contact_digits); the database makes the email itself from the name
// and those digits, or new ones if they are taken by then, and the success
// page shows the final email and phone.
//
// usePersonChecks runs the server's own rules in the browser
// (lib/person-form-core.ts): a field's sentence shows once the visitor
// leaves that field, and every sentence shows when they press the button,
// which then sends nothing until the problems are fixed. The server checks
// everything again, and its sentences show until the next try.

import { useState, type FocusEvent, type FormEvent } from "react";

import {
  checkPersonOnDevice,
  joinFullName,
  type PersonFormField,
  type PersonProblems,
  type PersonValues,
} from "../../lib/person-form-core";
import {
  randomContactDigits,
  TEST_EMAIL_EXAMPLE,
  TEST_EMAIL_LABEL,
  TEST_PHONE_LABEL,
  testEmailFor,
  testPhoneFor,
} from "../../lib/test-contact-core";
import styles from "./page.module.css";

export { EMPTY_PERSON, type PersonValues } from "../../lib/person-form-core";

/**
 * A number from 0 up to (but not including) 1, from the browser's secure
 * random number source. For the "Fill in test details" button on Join.
 */
export function secureRandom(): number {
  const buffer = new Uint32Array(1);
  crypto.getRandomValues(buffer);
  return buffer[0] / 2 ** 32;
}

/** The sentence under a field, if there is one. */
export function FieldProblem({ field, problems }: { field: PersonFormField; problems: PersonProblems }) {
  const sentence = problems[field];
  return sentence === undefined ? null : (
    <p id={`${field}-problem`} className={styles.problem} role="alert">
      {sentence}
    </p>
  );
}

/** The id of a field's problem sentence, for aria-describedby, or nothing. */
export function describedBy(field: PersonFormField, problems: PersonProblems): string | undefined {
  return problems[field] === undefined ? undefined : `${field}-problem`;
}

/**
 * The sentences to show, and the two handlers that decide when. The
 * form's onBlur marks a field as visited (each box names its field in
 * data-field); onSubmit shows every sentence and stops the send while any
 * problem is left.
 */
export function usePersonChecks(
  values: PersonValues & { householdName?: string; termsTicked: boolean },
  serverProblems: PersonProblems,
) {
  const [visited, setVisited] = useState<ReadonlySet<string>>(new Set());
  const [pressed, setPressed] = useState(false);
  const device = checkPersonOnDevice(values, new Date());

  const shown: PersonProblems = {};
  for (const field of new Set([...Object.keys(device), ...Object.keys(serverProblems)]) as Set<PersonFormField>) {
    const onDevice = pressed || visited.has(field) || (field === "fullName" && visited.has("lastName")) ? device[field] : undefined;
    const sentence = onDevice ?? serverProblems[field];
    if (sentence !== undefined) {
      shown[field] = sentence;
    }
  }

  function onBlur(event: FocusEvent<HTMLFormElement>) {
    const field = (event.target as HTMLElement).dataset.field;
    if (field !== undefined && !visited.has(field)) {
      setVisited(new Set([...visited, field]));
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    setPressed(true);
    if (Object.keys(device).length > 0) {
      event.preventDefault();
    }
  }

  return { problems: shown, onBlur, onSubmit };
}

/** First name, Last name, the example test email, date of birth, Husband or Wife, NIN and BVN. */
export function PersonFields({
  values,
  onChange,
  problems,
}: {
  values: PersonValues;
  onChange: <K extends keyof PersonValues>(name: K, value: PersonValues[K]) => void;
  problems: PersonProblems;
}) {
  // A rule about the whole name (too long, a character that cannot be
  // used) sits under Last name, the second of the two boxes.
  const lastNameProblems: PersonProblems = { lastName: problems.lastName ?? problems.fullName };

  // The 4 digits, picked the first time the email box is focused.
  const [digits, setDigits] = useState<string | null>(null);
  const fullName = joinFullName(values.firstName, values.lastName);

  return (
    <>
      <input type="hidden" name="full_name" value={fullName} />
      <input type="hidden" name="test_contact_digits" value={digits ?? ""} />

      <label htmlFor="first_name" className={styles.label}>
        First name
      </label>
      <input
        id="first_name"
        data-field="firstName"
        type="text"
        autoComplete="off"
        placeholder="e.g. Ada"
        value={values.firstName}
        onChange={(event) => onChange("firstName", event.target.value)}
        aria-invalid={problems.firstName !== undefined}
        aria-describedby={describedBy("firstName", problems)}
        className={styles.input}
      />
      <FieldProblem field="firstName" problems={problems} />

      <label htmlFor="last_name" className={styles.label}>
        Last name
      </label>
      <input
        id="last_name"
        data-field="lastName"
        type="text"
        autoComplete="off"
        placeholder="e.g. Okafor"
        value={values.lastName}
        onChange={(event) => onChange("lastName", event.target.value)}
        aria-invalid={lastNameProblems.lastName !== undefined}
        aria-describedby={describedBy("lastName", lastNameProblems)}
        className={styles.input}
      />
      <FieldProblem field="lastName" problems={lastNameProblems} />

      {/* Read only. The final test email and phone are shown once the
          account is created. */}
      <p id="test_contact_note" className={styles.identityNote}>
        {TEST_EMAIL_EXAMPLE}
      </p>

      <label htmlFor="test_email" className={styles.label}>
        {TEST_EMAIL_LABEL}
      </label>
      <input
        id="test_email"
        type="text"
        readOnly
        autoComplete="off"
        spellCheck={false}
        value={digits === null ? "" : testEmailFor(fullName, digits)}
        onFocus={() => {
          if (digits === null) {
            setDigits(randomContactDigits(secureRandom));
          }
        }}
        aria-describedby="test_contact_note"
        className={`${styles.input} ${styles.readOnly}`}
      />

      <label htmlFor="test_phone" className={styles.label}>
        {TEST_PHONE_LABEL}
      </label>
      <input
        id="test_phone"
        type="text"
        readOnly
        autoComplete="off"
        value={digits === null ? "" : testPhoneFor(digits)}
        aria-describedby="test_contact_note"
        className={`${styles.input} ${styles.readOnly}`}
      />

      <label htmlFor="date_of_birth" className={styles.label}>
        Date of birth
      </label>
      <input
        id="date_of_birth"
        name="date_of_birth"
        data-field="dateOfBirth"
        type="date"
        autoComplete="off"
        value={values.dateOfBirth}
        onChange={(event) => onChange("dateOfBirth", event.target.value)}
        aria-invalid={problems.dateOfBirth !== undefined}
        aria-describedby={describedBy("dateOfBirth", problems)}
        className={styles.input}
      />
      <FieldProblem field="dateOfBirth" problems={problems} />

      <fieldset className={styles.roles} aria-label="Husband or Wife" aria-describedby={describedBy("role", problems)}>
        <div className={styles.roleChoices}>
          {(["husband", "wife"] as const).map((role) => (
            <label key={role} className={values.role === role ? `${styles.role} ${styles.roleChosen}` : styles.role}>
              <input
                type="radio"
                name="role"
                value={role}
                data-field="role"
                checked={values.role === role}
                onChange={() => onChange("role", role)}
                className={styles.roleInput}
              />
              {role === "husband" ? "Husband" : "Wife"}
            </label>
          ))}
        </div>
      </fieldset>
      <FieldProblem field="role" problems={problems} />

      {/* Said right before NIN and BVN, on sign-up and Join alike. */}
      <p className={styles.identityNote}>
        Identity check (simulated). Use test numbers only, never your real NIN or BVN.
      </p>

      <label htmlFor="nin" className={styles.label}>
        NIN
      </label>
      <input
        id="nin"
        name="nin"
        data-field="nin"
        type="tel"
        inputMode="numeric"
        autoComplete="off"
        placeholder="11 digits starting with 000"
        value={values.nin}
        onChange={(event) => onChange("nin", event.target.value)}
        aria-invalid={problems.nin !== undefined}
        aria-describedby={describedBy("nin", problems)}
        className={styles.input}
      />
      <FieldProblem field="nin" problems={problems} />

      <label htmlFor="bvn" className={styles.label}>
        BVN
      </label>
      <input
        id="bvn"
        name="bvn"
        data-field="bvn"
        type="tel"
        inputMode="numeric"
        autoComplete="off"
        placeholder="11 digits starting with 000"
        value={values.bvn}
        onChange={(event) => onChange("bvn", event.target.value)}
        aria-invalid={problems.bvn !== undefined}
        aria-describedby={describedBy("bvn", problems)}
        className={styles.input}
      />
      <FieldProblem field="bvn" problems={problems} />
    </>
  );
}

/** The test-terms box, with its approved wording, in italics. */
export function TermsField({
  ticked,
  onChange,
  problems,
}: {
  ticked: boolean;
  onChange: (ticked: boolean) => void;
  problems: PersonProblems;
}) {
  return (
    <>
      <label className={styles.terms}>
        <input
          type="checkbox"
          name="terms"
          data-field="testTermsAccepted"
          checked={ticked}
          onChange={(event) => onChange(event.target.checked)}
          aria-describedby={describedBy("testTermsAccepted", problems)}
          className={styles.termsBox}
        />
        <em className={styles.termsText}>
          I understand this is a test environment: no real money moves, and the identity check is simulated.
        </em>
      </label>
      <FieldProblem field="testTermsAccepted" problems={problems} />
    </>
  );
}
