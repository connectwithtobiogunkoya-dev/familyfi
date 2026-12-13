// Send money's database call, checked.
//
// sendPaymentCall calls send_payment_by through an "rpc" function. The
// real one is in lib/sends.ts (server only); tests hand it a stand-in.
//
// The rules:
//   * every limit comes from SEND_LIMITS in lib/send-core.ts, never from
//     the caller
//   * the person is a customer id from the session; no household id is
//     ever sent (the database finds the household from the person)
//   * the arguments are checked before the call; anything out of shape
//     is refused here and the database is not asked
//   * every answer is checked by hand before it is trusted; a raw database
//     error or row is never given back, only a result word
//   * nothing here is logged

import { MAX_AMOUNT_KOBO } from "./amount.ts";
import type { Rpc, RpcAnswer } from "./auth-db-core.ts";
import { readRefusalCode } from "./invite-rules.ts";
import { lookUpTestName, readBank, readNarration, readPurpose } from "./pay-core.ts";
import { SEND_DATABASE_CODES, SEND_LIMITS, readSendKey, type SendPaymentArgs, type SendPaymentResult } from "./send-core.ts";
import { normaliseAccountId } from "./statement.ts";

export type { Rpc } from "./auth-db-core.ts";

const UNKNOWN: SendPaymentResult = { status: "refused", code: "unknown" };
const NO_ANSWER: SendPaymentResult = { status: "no_answer" };

function field(data: unknown, name: string): unknown {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return undefined;
  }
  return (data as Record<string, unknown>)[name];
}

/** True when every argument is exactly what the Confirm step builds. */
export function sendArgsInShape(args: SendPaymentArgs): boolean {
  return (
    normaliseAccountId(args.customerId) === args.customerId &&
    normaliseAccountId(args.fromAccountId) === args.fromAccountId &&
    typeof args.amountKobo === "bigint" &&
    args.amountKobo > BigInt(0) &&
    args.amountKobo <= MAX_AMOUNT_KOBO &&
    readPurpose(args.purpose) === args.purpose &&
    readBank(args.bank) === args.bank &&
    typeof args.accountNumber === "string" &&
    /^000[0-9]{7}$/.test(args.accountNumber) &&
    // The name is always the simulated lookup's own name for the number.
    args.accountName === lookUpTestName(args.accountNumber) &&
    readNarration(args.narration) === args.narration &&
    typeof args.idempotencyKey === "string" &&
    readSendKey(args.idempotencyKey.slice(4)) === args.idempotencyKey &&
    typeof args.writesEnabled === "boolean"
  );
}

/** Send one payment through send_payment_by, and check its answer. */
export async function sendPaymentCall(args: SendPaymentArgs, rpc: Rpc): Promise<SendPaymentResult> {
  if (!sendArgsInShape(args)) {
    return UNKNOWN;
  }

  let answer: RpcAnswer;
  try {
    answer = await rpc("send_payment_by", {
      p_customer_id: args.customerId,
      p_from_account_id: args.fromAccountId,
      p_amount_kobo: Number(args.amountKobo),
      p_purpose: args.purpose,
      p_bank: args.bank,
      p_account_number: args.accountNumber,
      p_account_name: args.accountName,
      p_narration: args.narration,
      p_idempotency_key: args.idempotencyKey,
      p_writes_enabled: args.writesEnabled,
      p_max_per_payment_kobo: Number(SEND_LIMITS.maxPerPaymentKobo),
      p_max_sends_per_day: SEND_LIMITS.maxSendsPerDay,
      p_max_sent_per_day_kobo: Number(SEND_LIMITS.maxSentPerDayKobo),
    });
  } catch {
    // The call itself failed: no answer came back.
    return NO_ANSWER;
  }
  if (answer === null || typeof answer !== "object") {
    return NO_ANSWER;
  }

  if (answer.error) {
    const code = readRefusalCode(answer.error, SEND_DATABASE_CODES);
    if (code !== "unknown") {
      return { status: "refused", code };
    }
    // The Supabase library reports a network failure or a timeout as
    // status 0 with no error code. A server error with no code also means
    // the database itself never answered.
    const status = answer.status;
    const errorCode = field(answer.error, "code");
    if (status === 0 || (typeof status === "number" && status >= 500 && (typeof errorCode !== "string" || errorCode === ""))) {
      return NO_ANSWER;
    }
    return UNKNOWN;
  }

  const transactionId = field(answer.data, "transaction_id");
  const paymentId = field(answer.data, "payment_id");
  const replayed = field(answer.data, "replayed");
  if (normaliseAccountId(transactionId) === null || normaliseAccountId(paymentId) === null || typeof replayed !== "boolean") {
    // The database answered, but not in the expected shape. It is not
    // safe to say whether anything was sent, so this is refused.
    return UNKNOWN;
  }
  return { status: "sent", replayed, transactionId: normaliseAccountId(transactionId) as string };
}
