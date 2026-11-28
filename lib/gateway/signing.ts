// The payment company's message signing: the server-only front door.
//
// This is the ONLY file that reads GATEWAY_WEBHOOK_SECRET. It reads it each
// time it is needed (never when the file is first loaded) and turns it into
// the signing key with lib/gateway/signing-core.ts. The key never leaves
// this file: nothing here returns it, logs it or puts it in a message.
//
// FAIL CLOSED. A missing or malformed secret gives "not_set_up", never an
// error. The webhook then answers 503 and the payment company's page
// refuses to send, each with a plain sentence (docs/slice-7-plan.md,
// section J).
//
// FamilyFi reaches verifyWebhook only through lib/gateway/client.ts.
import "server-only";

import { readGatewaySecret, signMessage, verifySignature, type SignatureCheck } from "./signing-core.ts";

function signingKey(): Buffer | null {
  return readGatewaySecret(process.env.GATEWAY_WEBHOOK_SECRET);
}

function nowInSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

/** What signing gives back: the header value, or "not set up". */
export type SignResult = { status: "signed"; header: string } | { status: "not_set_up" };

/** What checking gives back: the check's own answer, or "not set up". */
export type VerifyResult = SignatureCheck | { status: "not_set_up" };

/** The payment company signs a message it is about to send. */
export function signWebhook(rawBody: string, nowSeconds: number = nowInSeconds()): SignResult {
  const key = signingKey();
  if (key === null) {
    return { status: "not_set_up" };
  }
  return { status: "signed", header: signMessage(key, nowSeconds, rawBody) };
}

/** FamilyFi checks a message's signature header against its exact raw body. */
export function verifyWebhook(header: unknown, rawBody: unknown, nowSeconds: number = nowInSeconds()): VerifyResult {
  const key = signingKey();
  if (key === null) {
    return { status: "not_set_up" };
  }
  return verifySignature(key, header, rawBody, nowSeconds);
}
