// Send money's Confirm step: the rules, with no server code (pure).
//
// Tier 2. The real database call is in lib/send-db-core.ts (every answer
// checked) and lib/sends.ts (server only), which plugs the real switch,
// session, accounts and database into runSend below. Tests hand runSend
// stand-ins instead, so every step can be checked without a database.
//
// The order, every time Confirm is pressed:
//   1. the write switch, first; it needs no database
//   2. the session; with none, the answer is /sign-in and nothing else
//      happens
//   3. the one-time key from the Confirm screen, sent as "out:<uuid>"
//   3a. the PIN (identity step 2): a person with no PIN goes to Set your
//      PIN; then the PIN typed on the Confirm screen, checked by the
//      database (wrong tries counted, 5 lock it for 30 minutes). A PIN
//      that is not right sends nothing. The PIN is never returned,
//      logged or put in an address.
//   4. the review's own checks (checkSend in lib/pay-core.ts) against the
//      session household's accounts; the account name is worked out again
//      here from the number, never read from the form
//   5. send_payment_by, with SEND_LIMITS; if no answer comes back, once
//      more with the same key, as Move money does
//
// The household and the person come only from the session. The form is
// read only through checkSend and the key: any other field it sends, such
// as a household, a person or a name, is never looked at.
//
// Nothing here throws to the caller: every outcome is a redirect address
// or a refusal with one fixed sentence.

import { MAX_AMOUNT_KOBO } from "./amount.ts";
import { PIN_TEXT, pinCheckSentence, readPin, setPinPath, type PinCheck } from "./pin-core.ts";
import { errorSentence } from "./errors.ts";
import {
  checkSend,
  notEnough,
  sendRefusalSentence,
  type BankId,
  type PayFromAccount,
  type PurposeId,
  type SendFormSource,
  type SendRefused,
} from "./pay-core.ts";
import type { SessionPerson } from "./session-core.ts";
import { normaliseAccountId } from "./statement.ts";

// ---------------------------------------------------------------------
// The limits, in one place
// ---------------------------------------------------------------------

/**
 * The three Send limits. They are passed to send_payment_by on every
 * call; no limit is written into the SQL.
 */
export const SEND_LIMITS = {
  /** The most one payment may be: 100,000,000 kobo = ₦1,000,000. */
  maxPerPaymentKobo: MAX_AMOUNT_KOBO,
  /** Payments one household may send in 24 hours. */
  maxSendsPerDay: 20,
  /** The most one household may send in 24 hours: 200,000,000 kobo = ₦2,000,000. */
  maxSentPerDayKobo: BigInt(200000000),
} as const;

// ---------------------------------------------------------------------
// The key
// ---------------------------------------------------------------------

/**
 * The key sent to the database: "out:" and a lowercase UUID. The UUID is
 * made on the server when the Confirm screen is shown and carried in a
 * hidden field. Anything that is not a properly formed UUID gives null.
 */
export function readSendKey(value: unknown): string | null {
  const uuid = normaliseAccountId(value);
  return uuid === null ? null : `out:${uuid}`;
}

// ---------------------------------------------------------------------
// The database's refusals, and their sentences
// ---------------------------------------------------------------------

/** Every refusal code send_payment_by can give. */
export const SEND_DATABASE_CODES = [
  "bad_request",
  "writes_off",
  "not_member",
  "bad_source",
  "familyfi_number",
  "too_large",
  "limit_count",
  "limit_amount",
  "not_enough",
  "key_conflict",
  "broken_household",
] as const;

export type SendDatabaseCode = (typeof SEND_DATABASE_CODES)[number];

/** The refusals a visitor is told about by name. Everything else is "unknown". */
export const SEND_OUTCOME_CODES = [
  "writes_off",
  "too_large",
  "not_enough",
  "bad_source",
  "limit_count",
  "limit_amount",
  "familyfi_number",
  "unknown",
] as const;

export type SendOutcomeCode = (typeof SEND_OUTCOME_CODES)[number];

/** A database code, or anything else, as the code the visitor is told. */
export function sendOutcomeCode(code: unknown): SendOutcomeCode {
  for (const known of SEND_OUTCOME_CODES) {
    if (code === known) {
      return known;
    }
  }
  return "unknown";
}

/** The one sentence for each outcome. Nothing is ever added to them. */
export function sendOutcomeSentence(code: SendOutcomeCode): string {
  switch (code) {
    case "writes_off":
      return errorSentence("writes_off");
    case "too_large":
    case "not_enough":
    case "bad_source":
      return sendRefusalSentence(code);
    case "limit_count":
      return "You have made too many payments today. Please try again tomorrow.";
    case "limit_amount":
      return "You have reached today's sending limit of ₦2,000,000.";
    case "familyfi_number":
      return "That is a FamilyFi account number. Sending to another FamilyFi household is not open yet.";
    default:
      return sendRefusalSentence("unknown");
  }
}

// ---------------------------------------------------------------------
// The database call's shapes (filled in by lib/send-db-core.ts)
// ---------------------------------------------------------------------

/** Exactly what send_payment_by is given, besides the limits. */
export type SendPaymentArgs = {
  /** The signed-in person, from their session. The database finds the household from them. */
  customerId: string;
  fromAccountId: string;
  amountKobo: bigint;
  purpose: PurposeId;
  bank: BankId;
  accountNumber: string;
  /** Worked out on the server from the number, never read from the form. */
  accountName: string;
  narration: string;
  /** "out:<uuid>" */
  idempotencyKey: string;
  writesEnabled: boolean;
};

export type SendPaymentResult =
  // Sent just now, or earlier under the same key (replayed).
  | { status: "sent"; replayed: boolean; transactionId: string }
  // The database answered and refused, or the answer was not in the
  // expected form ("unknown").
  | { status: "refused"; code: SendDatabaseCode | "unknown" }
  // No answer at all. The payment may or may not have been saved.
  | { status: "no_answer" };

// ---------------------------------------------------------------------
// The Confirm step
// ---------------------------------------------------------------------

/** What the Confirm screen shows: nothing yet, or one refusal. */
export type ConfirmState = { kind: "idle" } | SendRefused;

export const INITIAL_CONFIRM_STATE: ConfirmState = { kind: "idle" };

/** What runSend ends with: an address to go to, or a refusal to show. */
export type SendOutcome = { kind: "redirect"; path: string } | SendRefused;

/**
 * Where a sent (or replayed) payment goes: its receipt. The transaction id
 * came from the database's answer; the receipt page reads it back only for
 * the signed-in person's own household.
 */
export function receiptPath(transactionId: string): string {
  return `/app/pay/receipt/${encodeURIComponent(transactionId)}`;
}

export type SendDeps = {
  writesEnabled: () => boolean;
  getSession: () => Promise<SessionPerson | null>;
  /** The wallet and pots of this one household, with their balances. Throws on failure. */
  loadAccounts: (householdId: string) => Promise<readonly PayFromAccount[]>;
  sendPayment: (args: SendPaymentArgs) => Promise<SendPaymentResult>;
  /** Checks the signed-in person's PIN. Never throws to the caller. */
  checkPin: (person: SessionPerson, pin: string) => Promise<PinCheck>;
  logError: (line: string) => void;
};

function refusedWith(code: SendOutcomeCode): SendRefused {
  return { kind: "refused", message: sendOutcomeSentence(code) };
}

async function sessionOrNull(deps: SendDeps): Promise<SessionPerson | null> {
  try {
    return await deps.getSession();
  } catch {
    return null;
  }
}

async function attemptSend(deps: SendDeps, args: SendPaymentArgs): Promise<SendPaymentResult> {
  try {
    return await deps.sendPayment(args);
  } catch {
    // A thrown error from the call itself means no answer came back.
    return { status: "no_answer" };
  }
}

/** Press Confirm: the steps in the order above. */
export async function runSend(form: SendFormSource, deps: SendDeps): Promise<SendOutcome> {
  try {
    // 1. The write switch, before anything else.
    const writes = deps.writesEnabled();
    if (!writes) {
      return refusedWith("writes_off");
    }

    // 2. The session. Household and person come only from here.
    const person = await sessionOrNull(deps);
    if (person === null) {
      return { kind: "redirect", path: "/sign-in" };
    }

    // 3. The one-time key from the Confirm screen.
    const key = readSendKey(form.get("sendKey"));
    if (key === null) {
      return refusedWith("unknown");
    }

    // 3a. The PIN. No PIN yet: Set your PIN. Then the PIN typed on the
    //     Confirm screen; anything but a right PIN sends nothing.
    if (!person.hasPin) {
      return { kind: "redirect", path: setPinPath("app") };
    }
    const pin = readPin(form.get("pin"));
    if (pin === null) {
      return { kind: "refused", message: PIN_TEXT.notFourDigits };
    }
    let pinCheck: PinCheck;
    try {
      pinCheck = await deps.checkPin(person, pin);
    } catch {
      pinCheck = { status: "unknown" };
    }
    if (pinCheck.status === "no_pin") {
      return { kind: "redirect", path: setPinPath("app") };
    }
    if (pinCheck.status !== "ok") {
      return { kind: "refused", message: pinCheckSentence(pinCheck, sendOutcomeSentence("unknown")) as string };
    }

    // 4. The review's own checks, against this household's accounts only.
    let accounts: readonly PayFromAccount[];
    try {
      accounts = await deps.loadAccounts(person.householdId);
    } catch {
      // The reason is written to the server log by the ledger reader.
      return refusedWith("unknown");
    }
    const checked = checkSend(form, accounts);
    if (!checked.ok) {
      return checked.refused;
    }
    const send = checked.send;

    // 5. send_payment_by. If no answer comes back, once more with the
    //    same key: if the first did land, the database answers "replayed"
    //    and nothing is sent twice.
    const args: SendPaymentArgs = {
      customerId: person.customerId,
      fromAccountId: send.source.account_id,
      amountKobo: send.amountKobo,
      purpose: send.purpose,
      bank: send.bank,
      accountNumber: send.accountNumber,
      // checkSend works the name out from the number; never from the form.
      accountName: send.name,
      narration: send.narration,
      idempotencyKey: key,
      writesEnabled: writes,
    };
    let result = await attemptSend(deps, args);
    if (result.status === "no_answer") {
      deps.logError("sendPayment: no answer from the database. Trying once more with the same key.");
      result = await attemptSend(deps, args);
    }

    if (result.status === "sent") {
      return { kind: "redirect", path: receiptPath(result.transactionId) };
    }
    if (result.status === "no_answer") {
      deps.logError("sendPayment failed: no answer from the database on the second try either.");
      return refusedWith("unknown");
    }

    const code = sendOutcomeCode(result.code);
    if (code === "not_enough") {
      return notEnough(send.source);
    }
    return refusedWith(code);
  } catch {
    deps.logError("sendPayment failed unexpectedly.");
    return refusedWith("unknown");
  }
}
