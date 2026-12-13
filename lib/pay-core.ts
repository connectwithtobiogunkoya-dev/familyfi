// Pay and Send money: the rules, with no server code (pure, testable).
//
// What a payment is for, the simulated banks, the checks on a test
// account number and a narration, the simulated name lookup, and the
// check that turns a sent form into the Confirm screen's summary.
//
// Nothing here moves money. Tier 2's Confirm step (lib/send-core.ts and
// lib/sends.ts) runs checkSend again on the server, then sends.
//
// This file imports nothing that needs the server, so the Send form,
// which runs in the browser, can read its lists and words too.

import { AmountError, parseNairaToKobo } from "./amount.ts";
import { formatNaira } from "./money.ts";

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

export type AccountNumberResult =
  | { ok: true; accountNumber: string }
  | { ok: false; code: "bad_account_number" };

/**
 * A test account number: exactly 10 plain digits starting with 000.
 * There is no check digit rule. A number that exactly matches one of
 * FamilyFi's own account numbers is refused in Tier 2, inside the
 * database function that sends the money.
 */
export function readAccountNumber(value: unknown): AccountNumberResult {
  if (typeof value !== "string" || !/^000[0-9]{7}$/.test(value)) {
    return { ok: false, code: "bad_account_number" };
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
    case "bad_narration":
      return "A narration can have up to 40 letters, digits, spaces, full stops, commas and hyphens.";
    case "bad_amount":
      return "Please enter an amount like 1,000 or 1,000.50.";
    case "too_large":
      return "The most you can send at once is ₦1,000,000.";
    case "bad_source":
      return "Choose the wallet or one of your pots to pay from.";
    case "not_enough":
      return "There isn't enough money there to send that amount.";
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

/** A refusal, as the form and the Confirm screen show it. */
export type SendRefused = {
  kind: "refused";
  message: string;
  // Only when a pot has too little: the pot to move money into.
  topUp?: { accountId: string; name: string };
};

export type ReviewState =
  | { kind: "idle" }
  | SendRefused
  // sendKey: the one-time key for this Confirm screen, made on the server
  // when the screen is shown (a plain UUID; "out:" is added when sending).
  | { kind: "review"; summary: SendSummary; sendKey?: string };

export const INITIAL_REVIEW_STATE: ReviewState = { kind: "idle" };

/** Anything with a get(name), such as FormData. */
export type SendFormSource = { get: (name: string) => unknown };

/** Read one form field as text, or null if it is missing or a file. */
function field(form: SendFormSource, name: string): string | null {
  const value = form.get(name);
  return typeof value === "string" ? value : null;
}

function refused(code: SendRefusal): SendRefused {
  return { kind: "refused", message: sendRefusalSentence(code) };
}

/** A Send form that passed every check: what is sent, nothing more. */
export type CheckedSend = {
  purpose: PurposeId;
  bank: BankId;
  accountNumber: string;
  // Always worked out here from the number, never read from the form.
  name: string;
  narration: string;
  amountKobo: bigint;
  source: PayFromAccount;
};

export type CheckResult = { ok: true; send: CheckedSend } | { ok: false; refused: SendRefused };

function refusedResult(refusal: SendRefused): CheckResult {
  return { ok: false, refused: refusal };
}

/**
 * Check a sent Send form against the household's own accounts: every
 * checked value, or one refusal. The accounts are read on the server from
 * the signed-in person's household; the form only names one of them. The
 * account name is worked out again here and never read from the form.
 * Both the review and the Confirm step use this, so they can never
 * disagree.
 */
export function checkSend(form: SendFormSource, accounts: readonly PayFromAccount[]): CheckResult {
  const purpose = readPurpose(field(form, "purpose"));
  if (purpose === null) {
    return refusedResult(refused("bad_purpose"));
  }

  const bank = readBank(field(form, "bank"));
  if (bank === null) {
    return refusedResult(refused("bad_bank"));
  }

  const number = readAccountNumber(field(form, "accountNumber"));
  if (!number.ok) {
    return refusedResult(refused(number.code));
  }

  const narration = readNarration(field(form, "narration"));
  if (narration === null) {
    return refusedResult(refused("bad_narration"));
  }

  let amountKobo: bigint;
  try {
    amountKobo = parseNairaToKobo(field(form, "amount") ?? "");
  } catch (problem) {
    if (problem instanceof AmountError) {
      return refusedResult(refused(problem.problem === "too_large" ? "too_large" : "bad_amount"));
    }
    return refusedResult(refused("unknown"));
  }

  const sourceId = field(form, "payFrom");
  const source = accounts.find((account) => account.account_id === sourceId);
  if (source === undefined || (source.kind !== "wallet" && source.kind !== "pot")) {
    return refusedResult(refused("bad_source"));
  }
  if (BigInt(source.balance_kobo) < amountKobo) {
    return refusedResult(notEnough(source));
  }

  return {
    ok: true,
    send: {
      purpose,
      bank,
      accountNumber: number.accountNumber,
      name: lookUpTestName(number.accountNumber),
      narration,
      amountKobo,
      source,
    },
  };
}

/** "Not enough", with a way to top up when the account is a pot. */
export function notEnough(source: { account_id: string; name: string; kind: string }): SendRefused {
  return source.kind === "pot"
    ? { kind: "refused", message: sendRefusalSentence("not_enough"), topUp: { accountId: source.account_id, name: source.name } }
    : refused("not_enough");
}

/**
 * Check a sent Send form and give the Confirm screen's summary, or one
 * refusal. Only the last four digits of the number are in the summary.
 */
export function reviewSend(form: SendFormSource, accounts: readonly PayFromAccount[]): ReviewState {
  const checked = checkSend(form, accounts);
  if (!checked.ok) {
    return checked.refused;
  }
  const send = checked.send;
  return {
    kind: "review",
    summary: {
      purpose: purposeLabel(send.purpose),
      bank: bankLabel(send.bank),
      account: maskedAccountNumber(send.accountNumber),
      name: send.name,
      narration: send.narration,
      amount: formatNaira(send.amountKobo),
      payFrom: send.source.name,
    },
  };
}


/**
 * The Move money address with one pot already chosen as "To". The id is
 * encoded so it can never change the shape of the address; Move money
 * uses it only to pick a choice, and only if it is one of the
 * household's own pots.
 */
export function moveMoneyIntoPath(accountId: string): string {
  return `/app/move-money?to=${encodeURIComponent(accountId)}`;
}
