// The test email and test phone (identity step 1), as the app shows them
// (pure, testable).
//
// The database makes both, in create_household and join_household, from
// 4 digits it picks itself; neither is ever read from a form. The email
// is "<first>.<last>.<digits>@familyfi.test" and the phone is stored as
// "0000000" and the digits. lib/profile-core.ts shows that phone as
// "+234 000 000 dddd" (phoneDisplay); a phone typed before step 1 is shown
// as typed.
//
// This file imports nothing that needs the server, so the sign-up and Join
// forms, which run in the browser, can read the example.

/** The read-only example on the sign-up and Join forms. */
export const TEST_EMAIL_EXAMPLE = "Your test email will look like ada.okafor.1234@familyfi.test";

/** The label for the test email on the success page and Profile. */
export const TEST_EMAIL_LABEL = "Test email";

/** The label for the test phone on the forms (as on the success page). */
export const TEST_PHONE_LABEL = "Phone";

// ---------------------------------------------------------------------
// The email and phone the forms show (identity: email and phone on the
// form). The same rules as test_email_for in
// supabase/migrations/20261214120000_test_contact.sql, so the form shows
// what the database will make. The database still makes the email itself
// from the name and the digits; if the digits are taken by then, it picks
// new ones, and the success page shows the final email and phone.
// ---------------------------------------------------------------------

// translate() in test_email_for: each accented letter becomes the plain
// letter at the same place.
const ACCENTED = Array.from("àáâãäåāăèéêëēėęìíîïīįòóôõöøōùúûüūñńçćšśžźżýÿọẹṣ");
const PLAIN = Array.from("aaaaaaaaeeeeeeeiiiiiiooooooouuuuunnccsszzzyyoes");

function cleanWord(word: string): string {
  const swapped = Array.from(word.toLowerCase())
    .map((letter) => {
      const at = ACCENTED.indexOf(letter);
      return at === -1 ? letter : (PLAIN[at] ?? "");
    })
    .join("");
  return swapped.replace(/[^a-z]/g, "").slice(0, 30);
}

/** True for exactly 4 digits 0 to 9. */
export function isContactDigits(value: unknown): value is string {
  return typeof value === "string" && /^[0-9]{4}$/.test(value);
}

/** The form's digits, or null when they are not exactly 4 digits. */
export function readTestContactDigits(value: unknown): string | null {
  return isContactDigits(value) ? value : null;
}

/**
 * The test email for a full name and 4 digits, as test_email_for makes
 * it: the first and last words, lowercase a to z only, each cut to 30
 * letters; one word gives "ada.1234"; no letters give "member.1234".
 */
export function testEmailFor(fullName: string, digits: string): string {
  // Postgres splits on spaces, tabs and line breaks (\s), not on every
  // kind of space JavaScript's \s knows.
  const parts = fullName
    .split(/[ \t\n\r\f\v]+/)
    .map(cleanWord)
    .filter((part) => part !== "");
  const local =
    parts.length === 0 ? "member" : parts.length === 1 ? parts[0] : `${parts[0]}.${parts[parts.length - 1]}`;
  return `${local}.${digits}@familyfi.test`;
}

/** The test phone as shown: "+234 000 000 1234". */
export function testPhoneFor(digits: string): string {
  return `+234 000 000 ${digits}`;
}

/** 4 random digits, from a random number source giving 0 up to 1. */
export function randomContactDigits(random: () => number): string {
  return String(Math.min(9999, Math.floor(random() * 10000))).padStart(4, "0");
}
