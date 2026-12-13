// Pay and Send money: the rules, with no server code (pure, testable).
//
// What a payment is for, the simulated banks, the checks on a test
// account number and a narration, the simulated name lookup, and the
// check that turns a sent form into the Confirm screen's summary.
//
// Tier 1 only: nothing here moves money. The Confirm button does nothing
// yet but say "Sending opens soon." (Tier 2 adds the ledger step.)
//
// This file imports nothing that needs the server, so the Send form,
// which runs in the browser, can read its lists and words too.

import { AmountError, parseNairaToKobo } from "./amount.ts";
import { formatNaira } from "./money.ts";
import { TEST_INSTITUTION_CODE, isValidAccountNumber } from "./nuban.ts";

// ---------------------------------------------------------------------
// What the payment is for
// ---------------------------------------------------------------------

export const PURPOSES = [
  { id: "rent", label: "Rent", hint: null },
  { id: "school_fees", label: "School fees", hint: null },
  { id: "groceries", label: "Groceries", hint: null },
  { id: "utility", label: "Utility", hint: "Power, fuel, laundry and similar" },
  { id: "giving", label: "Giving", hint: "Offerings, charity and gifts" },
] as const;

export type PurposeId = (typeof PURPOSES)[number]["id"];

/** A purpose from the address or the form, only if it is on the list. */
export function readPurpose(value: unknown): PurposeId | null {
  return PURPOSES.find((purpose) => purpose.id === value)?.id ?? null;
}

export function purposeLabel(id: PurposeId): string {
  return PURPOSES.find((purpose) => purpose.id === id)!.label;
}

/** Where a purpose's Send form lives. */
export function sendPath(id: PurposeId): string {
  return `/app/pay/send?purpose=${id}`;
}

// ---------------------------------------------------------------------
// The simulated banks (invented names; no real bank)
// ---------------------------------------------------------------------

export const TEST_BANKS = [
  { id: "harmattan", name: "Harmattan Bank" },
  { id: "savannah", name: "Savannah Bank" },
  { id: "lagoon", name: "Lagoon Bank" },
  { id: "baobab", name: "Baobab Bank" },
  { id: "kola", name: "Kola Bank" },
  { id: "delta_mutual", name: "Delta Mutual" },
] as const;

export type BankId = (typeof TEST_BANKS)[number]["id"];

export function readBank(value: unknown): BankId | null {
  return TEST_BANKS.find((bank) => bank.id === value)?.id ?? null;
}

/** A bank as it is shown: always marked as a test bank. */
export function bankLabel(id: BankId): string {
  return `${TEST_BANKS.find((bank) => bank.id === id)!.name} (test)`;
}

// ---------------------------------------------------------------------
// The account number
// ---------------------------------------------------------------------

/**
 * Could this be one of FamilyFi's own account numbers? Every FamilyFi
 * wallet and pot number is a 9-digit serial followed by its NUBAN check
 * digit for the institution code 000 (see lib/nuban.ts and
 * create_household). So any number whose last digit is that check digit
 * is refused: that catches every FamilyFi number, without asking the
 * database, at the cost of refusing about 1 typed number in 10.
 */
export function couldBeFamilyFiNumber(accountNumber: string): boolean {
  return isValidAccountNumber(accountNumber, TEST_INSTITUTION_CODE);
}

export type AccountNumberResult =
  | { ok: true; accountNumber: string }
  | { ok: false; code: "bad_account_number" | "familyfi_account" };

/** A test account number: exactly 10 plain digits starting with 000, and not FamilyFi's. */
export function readAccountNumber(value: unknown): AccountNumberResult {
  if (typeof value !== "string" || !/^000[0-9]{7}$/.test(value)) {
    return { ok: false, code: "bad_account_number" };
  }
  if (couldBeFamilyFiNumber(value)) {
    return { ok: false, code: "familyfi_account" };
  }
  return { ok: true, accountNumber: value };
}

/** Only the last four digits are ever shown again. */
export function maskedAccountNumber(accountNumber: string): string {
  return `••••${accountNumber.slice(-4)}`;
}

// ---------------------------------------------------------------------
// The simulated name lookup
// ---------------------------------------------------------------------

/** 24 invented full names. None is a real person. */
export const TEST_PAYEE_NAMES = [
  "Ada Bello",
  "Chinedu Okeke",
  "Funmi Adeyinka",
  "Ibrahim Danladi",
  "Kemi Olawale",
  "Emeka Nwankwo",
  "Zainab Yusuf",
  "Segun Afolabi",
  "Ngozi Ezeh",
  "Yemi Ogunleye",
  "Halima Sani",
  "Obinna Uche",
  "Tola Akinwale",
  "Musa Garba",
  "Chioma Ibe",
  "Femi Ajayi",
  "Aisha Lawal",
  "Uche Okafor",
  "Bola Oyelaran",
  "Kunle Bamidele",
  "Nkechi Agu",
  "Dayo Olatunji",
  "Hauwa Bala",
  "Ifeoma Chukwu",
] as const;

/**
 * The simulated name lookup: the same account number always gives the
 * same name. The digits are hashed (FNV-1a, then a final mix so the low
 * bits are spread too; without it only half the names were ever used),
 * and the remainder after dividing by 24 picks the name. The server
 * always works the name out again itself; a name is never taken from a
 * form.
 */
export function lookUpTestName(accountNumber: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < accountNumber.length; index += 1) {
    hash ^= accountNumber.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return TEST_PAYEE_NAMES[(hash >>> 0) % TEST_PAYEE_NAMES.length];
}

export type LookupResult = { ok: true; name: string } | { ok: false; code: SendRefusal };

/** The lookup as the Send form asks for it: a bank and a number. */
export function lookUpPayee(bank: unknown, accountNumber: unknown): LookupResult {
  if (readBank(bank) === null) {
    return { ok: false, code: "bad_bank" };
  }
  const number = readAccountNumber(accountNumber);
  if (!number.ok) {
    return { ok: false, code: number.code };
  }
  return { ok: true, name: lookUpTestName(number.accountNumber) };
}

// ---------------------------------------------------------------------
// The narration
// ---------------------------------------------------------------------

export const NARRATION_MAX = 40;

/**
 * An optional narration: up to 40 characters of letters, digits, spaces,
 * full stops, commas and hyphens. Spaces at either end are dropped.
 * Nothing typed gives "". Anything else gives null (refused).
 */
export function readNarration(value: unknown): string | null {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value !== "string") {
    return null;
  }
  const narration = value.trim();
  if (narration.length > NARRATION_MAX || !/^[A-Za-z0-9 .,-]*$/.test(narration)) {
    return null;
  }
  return narration;
}

// ---------------------------------------------------------------------
// Refusals, and their sentences
// ---------------------------------------------------------------------

export const SEND_REFUSALS = [
  "bad_purpose",
  "bad_bank",
  "bad_account_number",
  "familyfi_account",
  "bad_narration",
  "bad_amount",
  "too_large",
  "bad_source",
  "not_enough",
  "unknown",
] as const;

export type SendRefusal = (typeof SEND_REFUSALS)[number];

/** The one sentence for each refusal. Nothing is ever added to them. */
export function sendRefusalSentence(code: SendRefusal): string {
  switch (code) {
    case "bad_bank":
      return "Choose a bank from the list.";
    case "bad_account_number":
      return "Enter a 10-digit test account number starting with 000.";
    case "familyfi_account":
      return "That is a FamilyFi account number. Sending to another FamilyFi household is not open yet.";
    case "bad_narration":
      return "A narration can have up to 40 letters, digits, spaces, full stops, commas and hyphens.";
    case "bad_amount":
      return "Please enter an amount like 1,000 or 1,000.50.";
    case "too_large":
      return "The most you can move at once is ₦1,000,000.";
    case "bad_source":
      return "Choose the wallet or one of your pots to pay from.";
    case "not_enough":
      return "There isn't enough money there to move that amount.";
    default:
      // "bad_purpose", "unknown", and anything not on the list.
      return "We could not load this right now. Please try again.";
  }
}

// ---------------------------------------------------------------------
// The review: from a sent form to the Confirm screen's summary
// ---------------------------------------------------------------------

/** One of the household's own accounts, as the page and the review read them. */
export type PayFromAccount = { account_id: string; name: string; kind: "wallet" | "pot"; balance_kobo: string };

/** What the Confirm screen shows. Only the last four digits of the number. */
export type SendSummary = {
  purpose: string;
  bank: string;
  account: string;
  name: string;
  narration: string;
  amount: string;
  payFrom: string;
};

export type ReviewState =
  | { kind: "idle" }
  | { kind: "refused"; message: string }
  | { kind: "review"; summary: SendSummary };

export const INITIAL_REVIEW_STATE: ReviewState = { kind: "idle" };

/** Read one form field as text, or null if it is missing or a file. */
function field(form: FormData, name: string): string | null {
  const value = form.get(name);
  return typeof value === "string" ? value : null;
}

function refused(code: SendRefusal): ReviewState {
  return { kind: "refused", message: sendRefusalSentence(code) };
}

/**
 * Check a sent Send form against the household's own accounts, and give
 * the Confirm screen's summary or one refusal. The accounts are read on
 * the server from the signed-in person's household; the form only names
 * one of them. The account name is worked out again here and never read
 * from the form.
 */
export function reviewSend(form: FormData, accounts: readonly PayFromAccount[]): ReviewState {
  const purpose = readPurpose(field(form, "purpose"));
  if (purpose === null) {
    return refused("bad_purpose");
  }

  const bank = readBank(field(form, "bank"));
  if (bank === null) {
    return refused("bad_bank");
  }

  const number = readAccountNumber(field(form, "accountNumber"));
  if (!number.ok) {
    return refused(number.code);
  }

  const narration = readNarration(field(form, "narration"));
  if (narration === null) {
    return refused("bad_narration");
  }

  let amountKobo: bigint;
  try {
    amountKobo = parseNairaToKobo(field(form, "amount") ?? "");
  } catch (problem) {
    if (problem instanceof AmountError) {
      return refused(problem.problem === "too_large" ? "too_large" : "bad_amount");
    }
    return refused("unknown");
  }

  const sourceId = field(form, "payFrom");
  const source = accounts.find((account) => account.account_id === sourceId);
  if (source === undefined || (source.kind !== "wallet" && source.kind !== "pot")) {
    return refused("bad_source");
  }
  if (BigInt(source.balance_kobo) < amountKobo) {
    return refused("not_enough");
  }

  return {
    kind: "review",
    summary: {
      purpose: purposeLabel(purpose),
      bank: bankLabel(bank),
      account: maskedAccountNumber(number.accountNumber),
      name: lookUpTestName(number.accountNumber),
      narration,
      amount: formatNaira(amountKobo),
      payFrom: source.name,
    },
  };
}
