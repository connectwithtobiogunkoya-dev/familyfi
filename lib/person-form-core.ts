// The person's details as the sign-up and Join forms hold them, and the
// checks the forms run on the phone before sending (pure, testable).
//
//   joinFullName()        First name and Last name, joined into the one
//                         full name the server already reads (full_name)
//   splitFullName()       a full name split back, for "Fill in test details"
//   checkPersonOnDevice() one sentence per field with a problem, from the
//                         same rules the server uses (lib/identity.ts)
//
// The on-device checks only save a round trip. The server checks every
// field again, and its answer is the one that counts.

import { checkIdentity, type IdentityField } from "./identity.ts";

/** The details both forms ask for. */
export type PersonValues = {
  firstName: string;
  lastName: string;
  phone: string;
  dateOfBirth: string;
  role: "" | "husband" | "wife";
  nin: string;
  bvn: string;
};

export const EMPTY_PERSON: PersonValues = { firstName: "", lastName: "", phone: "", dateOfBirth: "", role: "", nin: "", bvn: "" };

/** A field a sentence can sit under: the server's fields, plus the two name boxes. */
export type PersonFormField = IdentityField | "firstName" | "lastName";

export type PersonProblems = Partial<Record<PersonFormField, string>>;

/** The two sentences for an empty name box. */
export const NAME_SENTENCES = {
  firstName: "Enter a first name.",
  lastName: "Enter a last name.",
} as const;

/** First name and Last name, each trimmed, joined by one space. */
export function joinFullName(firstName: string, lastName: string): string {
  return [firstName.trim(), lastName.trim()].filter((part) => part !== "").join(" ");
}

/** A full name split at its first space: the first word, then the rest. */
export function splitFullName(fullName: string): { firstName: string; lastName: string } {
  const tidy = fullName.trim();
  const space = tidy.indexOf(" ");
  return space === -1 ? { firstName: tidy, lastName: "" } : { firstName: tidy.slice(0, space), lastName: tidy.slice(space + 1).trim() };
}

/**
 * One sentence for each field with a problem, using the server's own rules
 * and sentences. An empty name box gets its own sentence; a full name that
 * breaks a rule (too long, a character that cannot be used) is reported as
 * "fullName". A NIN or BVN ending in 99 is not a field problem: only the
 * server's simulated check gives that outcome.
 */
export function checkPersonOnDevice(
  // Join asks for no household name, so it leaves it out.
  values: PersonValues & { householdName?: string; termsTicked: boolean },
  now: Date,
): PersonProblems {
  const problems: PersonProblems = {};
  if (values.firstName.trim() === "") {
    problems.firstName = NAME_SENTENCES.firstName;
  }
  if (values.lastName.trim() === "") {
    problems.lastName = NAME_SENTENCES.lastName;
  }
  const result = checkIdentity(
    {
      fullName: joinFullName(values.firstName, values.lastName),
      phone: values.phone,
      dateOfBirth: values.dateOfBirth,
      role: values.role,
      nin: values.nin,
      bvn: values.bvn,
      householdName: values.householdName ?? "",
      testTermsAccepted: values.termsTicked,
    },
    now,
  );
  if (result.outcome === "field_errors") {
    for (const [field, error] of Object.entries(result.fields) as [IdentityField, { message: string }][]) {
      // An empty name is already said, box by box.
      if (field === "fullName" && (problems.firstName !== undefined || problems.lastName !== undefined)) {
        continue;
      }
      problems[field] = error.message;
    }
  }
  return problems;
}
