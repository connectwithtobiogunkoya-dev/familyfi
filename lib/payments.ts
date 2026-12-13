// FamilyFi's payment database calls: the server-only front door.
//
// The rules and answer checks are in lib/payments-db-core.ts; this file
// plugs in the real database, through the secret key, and so must never
// reach a visitor's browser. Every limit is passed from PAYMENT_LIMITS
// (lib/payments-core.ts); the write switch is read here, on the server,
// never taken from a caller. Each answer is a result word: no raw database
// error or row ever leaves this file.
import "server-only";

import { createClient } from "@supabase/supabase-js";

import {
  attachGatewayPaymentCall,
  checkWebhookSenderCall,
  createPaymentIntentCall,
  expirePendingPaymentsCall,
  getMemberPaymentCall,
  recentMemberPaymentsCall,
  recordWebhookRejectionCall,
  settlePaymentCall,
  type RejectionRecord,
  type SenderCheck,
  type AttachGatewayPaymentArgs,
  type AttachGatewayPaymentResult,
  type CreatePaymentIntentArgs,
  type CreatePaymentIntentResult,
  type MemberPaymentResult,
  type RecentPaymentsResult,
  type Rpc,
  type SettlePaymentArgs,
  type SettlePaymentResult,
} from "./payments-db-core.ts";
import type { RejectionReason } from "./payments-core.ts";
import { getVisitorKey } from "./secrets.ts";
import { writesEnabled } from "./settings.ts";
import { visitorAddress, visitorFingerprint, type HeaderSource } from "./visitor.ts";

// How long to wait for the database before treating it as no answer.
const DATABASE_TIMEOUT_MS = 10000;

// Read one setting. If it is missing, say which one by name, never its
// value. (The error is caught by the core and becomes a result word.)
function requireSetting(name: "SUPABASE_URL" | "SUPABASE_SECRET_KEY"): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    throw new Error(`The server setting ${name} is missing.`);
  }
  return value.trim();
}

// Every payment function can write, so each goes as an ordinary call
// (POST), never a read-only one.
const realRpc: Rpc = async (functionName, args) => {
  const client = createClient(requireSetting("SUPABASE_URL"), requireSetting("SUPABASE_SECRET_KEY"), {
    // Server code with no Supabase user: no login session is saved,
    // refreshed or read from a web address.
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error, status } = await client
    .rpc(functionName, args)
    .abortSignal(AbortSignal.timeout(DATABASE_TIMEOUT_MS));
  return { data, error, status };
};

/** Start a payment for the signed-in person (customerId from their session). */
export async function createPaymentIntent(args: CreatePaymentIntentArgs): Promise<CreatePaymentIntentResult> {
  return createPaymentIntentCall(args, realRpc);
}

/** Record the payment company's own id for one of the person's payments. */
export async function attachGatewayPayment(args: AttachGatewayPaymentArgs): Promise<AttachGatewayPaymentResult> {
  return attachGatewayPaymentCall(args, realRpc);
}

/** The webhook's one save, with the write switch read here. */
export async function settlePayment(args: SettlePaymentArgs): Promise<SettlePaymentResult> {
  return settlePaymentCall(args, writesEnabled(), realRpc);
}

/**
 * The webhook sender's fingerprint, made exactly as sign-in makes it: the
 * address from x-forwarded-for, through HMAC-SHA256 with VISITOR_HASH_KEY.
 * The address itself is never kept or passed on. Null if the key is not
 * set up.
 */
export function webhookSenderFingerprint(headers: HeaderSource): string | null {
  const key = getVisitorKey();
  if (key === null) {
    return null;
  }
  return visitorFingerprint(visitorAddress(headers), key);
}

/** Is this webhook sender over the refusal limit? */
export async function checkWebhookSender(visitorHash: string): Promise<SenderCheck> {
  return checkWebhookSenderCall(visitorHash, realRpc);
}

/** Record one refused webhook request. */
export async function recordWebhookRejection(visitorHash: string, reason: RejectionReason): Promise<RejectionRecord> {
  return recordWebhookRejectionCall(visitorHash, reason, realRpc);
}

/** Turn old waiting payments into abandoned (the return page and reconciliation). */
export async function expirePendingPayments(): Promise<number | null> {
  return expirePendingPaymentsCall(realRpc);
}

/**
 * One of the signed-in person's own household's payments (customerId from
 * their session). Read only: get_member_payment.
 */
export async function getMemberPayment(customerId: string, reference: unknown): Promise<MemberPaymentResult> {
  return getMemberPaymentCall(customerId, reference, realRpc);
}

/** The signed-in person's household's last payments. Read only: recent_member_payments. */
export async function recentMemberPayments(customerId: string): Promise<RecentPaymentsResult> {
  return recentMemberPaymentsCall(customerId, realRpc);
}
