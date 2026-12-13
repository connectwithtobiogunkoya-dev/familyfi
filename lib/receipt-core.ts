// The receipt after a send: the checked database read and what the screen
// shows (pure, testable).
//
// getPaymentReceiptCall calls the database function get_payment_receipt
// with the signed-in person's own customer id and the transaction id from
// the address. The database finds the household from the person's own
// membership, so a person can only ever read their own household's
// payments; anything else comes back as null. The answer is checked field
// by field, and anything unexpected is dropped or makes the whole answer
// null. The full account number is never in the answer: only its last 4
// digits.

import type { Rpc } from "./auth-db-core.ts";
import { formatNaira } from "./money.ts";
import { purposeLabel, readBank, readPurpose, TEST_BANKS, type BankId, type PurposeId } from "./pay-core.ts";
import { formatStatementDate, normaliseAccountId } from "./statement.ts";

export type PaymentReceipt = {
  amountKobo: string;
  purpose: PurposeId;
  payeeName: string;
  bank: BankId;
  accountEnding: string;
  narration: string;
  createdAt: string;
  statementLine: string;
};

function field(data: unknown, name: string): unknown {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return undefined;
  }
  return (data as Record<string, unknown>)[name];
}

function text(value: unknown, most: number): string | null {
  return typeof value === "string" && value.length <= most ? value : null;
}

/**
 * Read one receipt. Null when the ids are not in shape (without calling
 * the database), when the payment is not this person's household's, when
 * the answer is not in the expected shape, or when the call fails.
 */
export async function getPaymentReceiptCall(customerId: string, transactionId: string, rpc: Rpc): Promise<PaymentReceipt | null> {
  const customer = normaliseAccountId(customerId);
  const transaction = normaliseAccountId(transactionId);
  if (customer === null || transaction === null) {
    return null;
  }

  let data: unknown;
  try {
    const answer = await rpc("get_payment_receipt", { p_customer_id: customer, p_transaction_id: transaction });
    if (answer === null || typeof answer !== "object" || answer.error) {
      return null;
    }
    data = answer.data;
  } catch {
    return null;
  }

  const amountKobo = field(data, "amount_kobo");
  const purpose = readPurpose(field(data, "purpose"));
  const payeeName = text(field(data, "payee_name"), 60);
  const bank = readBank(field(data, "bank"));
  const accountEnding = field(data, "account_ending");
  const narration = text(field(data, "narration"), 40);
  const createdAt = text(field(data, "created_at"), 64);
  const statementLine = text(field(data, "statement_line"), 200);

  if (
    typeof amountKobo !== "string" ||
    !/^[1-9][0-9]{0,15}$/.test(amountKobo) ||
    purpose === null ||
    payeeName === null ||
    payeeName.trim() === "" ||
    bank === null ||
    typeof accountEnding !== "string" ||
    !/^[0-9]{4}$/.test(accountEnding) ||
    narration === null ||
    createdAt === null ||
    Number.isNaN(Date.parse(createdAt)) ||
    statementLine === null
  ) {
    return null;
  }

  // A full account number (10 digits in a row) anywhere is refused.
  for (const value of [payeeName, narration, statementLine]) {
    if (/[0-9]{10}/.test(value)) {
      return null;
    }
  }

  return { amountKobo, purpose, payeeName, bank, accountEnding, narration, createdAt, statementLine };
}

/** One row of the receipt: a label and its value. */
export type ReceiptRow = { label: string; value: string };

export type ReceiptDisplay = {
  amount: string;
  rows: ReceiptRow[];
};

function bankName(id: BankId): string {
  return TEST_BANKS.find((bank) => bank.id === id)!.name;
}

/**
 * What the receipt screen shows. The narration row is left out when there
 * was no narration.
 */
export function receiptDisplay(receipt: PaymentReceipt): ReceiptDisplay {
  const rows: ReceiptRow[] = [
    { label: "Purpose", value: purposeLabel(receipt.purpose) },
    { label: "Payee", value: receipt.payeeName },
    { label: "Bank", value: `${bankName(receipt.bank)} (test)` },
    { label: "Account ending", value: receipt.accountEnding },
  ];
  if (receipt.narration.trim() !== "") {
    rows.push({ label: "Narration", value: receipt.narration });
  }
  rows.push(
    { label: "Date and time", value: formatStatementDate(receipt.createdAt) },
    { label: "Statement line", value: receipt.statementLine },
  );
  return { amount: formatNaira(receipt.amountKobo), rows };
}
