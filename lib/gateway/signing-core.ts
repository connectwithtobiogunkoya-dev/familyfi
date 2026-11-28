// The payment company's message signing: the checking part.
//
// This file belongs to the simulated payment company (Hearth Pay), not to
// FamilyFi. It signs a message, and checks a signature, the way a real
// payment company and its merchant share one signing secret.
//
// It is given the key to use, so tests can hand it a made-up key and never
// touch the real one. The real secret is read only by lib/gateway/signing.ts,
// which is server-only.
//
// The rules (docs/slice-7-plan.md, sections F, J and L):
//   * the signature is HMAC-SHA256 over "<timestamp>.<raw body>", with the
//     32 bytes the secret's 64 hexadecimal characters stand for as the key
//   * the header is "t=<unix seconds>,v1=<64 lowercase hex>"
//   * a timestamp more than 5 minutes before or after now is refused
//   * a body over 10 KB (10,240 bytes) is refused
//   * signatures are compared in constant time (timingSafeEqual)
//
// Nothing here ever gives back, logs or puts in a message the key or the
// signature it expected. A refusal is one fixed word.
//
// This file imports only node:crypto: no ledger, money, session or
// payment-table code.

import { createHmac, timingSafeEqual } from "node:crypto";

/** How far a message's time may be from now, either side: 5 minutes. */
export const SIGNATURE_WINDOW_SECONDS = 300;

/** The largest message body accepted: 10 KB, as the gw_events rule. */
export const MAX_BODY_BYTES = 10240;

/** The header FamilyFi's webhook reads the signature from. */
export const SIGNATURE_HEADER = "FamilyFi-Gateway-Signature";

/** Why a signature check failed: one fixed word each. */
export type SignatureRefusal =
  | "missing_header" // no header, or an empty one
  | "bad_header" // not exactly "t=<digits>,v1=<64 hex>"
  | "too_large" // the body is over 10 KB
  | "bad_signature" // the signature does not match
  | "too_old" // the time is more than 5 minutes ago
  | "too_new"; // the time is more than 5 minutes ahead

/** What a signature check gives back. */
export type SignatureCheck = { status: "ok"; timestamp: number } | { status: "refused"; code: SignatureRefusal };

const SIXTY_FOUR_HEX = /^[0-9a-fA-F]{64}$/;
const HEADER_FORM = /^t=([0-9]{1,12}),v1=([0-9a-f]{64})$/;

/**
 * The signing key from the secret's text: the 32 bytes its 64 hexadecimal
 * characters stand for. Gives null if it is missing or not exactly 64
 * hexadecimal characters. The text itself is never returned.
 */
export function readGatewaySecret(value: unknown): Buffer | null {
  if (typeof value !== "string" || !SIXTY_FOUR_HEX.test(value)) {
    return null;
  }
  return Buffer.from(value, "hex");
}

function isKey(key: unknown): key is Buffer {
  return Buffer.isBuffer(key) && key.length === 32;
}

function isTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

// The signature as 32 bytes.
function signatureBytes(key: Buffer, timestamp: number, rawBody: string): Buffer {
  return createHmac("sha256", key).update(`${timestamp}.${rawBody}`, "utf8").digest();
}

/**
 * Sign one message: the header value "t=<timestamp>,v1=<signature>".
 * Throws a fixed sentence (never the key) if the key, time or body is not
 * usable.
 */
export function signMessage(key: Buffer, timestamp: number, rawBody: string): string {
  if (!isKey(key)) {
    throw new Error("The signing key is not 32 bytes.");
  }
  if (!isTimestamp(timestamp)) {
    throw new Error("The time is not a whole number of seconds.");
  }
  if (typeof rawBody !== "string" || Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
    throw new Error("The message is not text of at most 10 KB.");
  }
  return `t=${timestamp},v1=${signatureBytes(key, timestamp, rawBody).toString("hex")}`;
}

/**
 * Check one message's signature header against its exact raw body.
 *
 * In this order: the header is present; the body is at most 10 KB; the
 * header is exactly "t=<digits>,v1=<64 lowercase hex>"; the signature
 * matches (compared in constant time); the time is within 5 minutes of
 * now, either side.
 */
export function verifySignature(key: Buffer, header: unknown, rawBody: unknown, nowSeconds: number): SignatureCheck {
  if (!isKey(key) || !isTimestamp(nowSeconds)) {
    throw new Error("The signature check was not given a usable key or time.");
  }
  if (typeof header !== "string" || header.length === 0) {
    return { status: "refused", code: "missing_header" };
  }
  if (typeof rawBody !== "string" || Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
    return { status: "refused", code: "too_large" };
  }
  const match = HEADER_FORM.exec(header);
  if (match === null) {
    return { status: "refused", code: "bad_header" };
  }
  const timestamp = Number(match[1]);
  if (!isTimestamp(timestamp)) {
    return { status: "refused", code: "bad_header" };
  }

  // Both sides are exactly 32 bytes here, as timingSafeEqual needs.
  const given = Buffer.from(match[2], "hex");
  const expected = signatureBytes(key, timestamp, rawBody);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return { status: "refused", code: "bad_signature" };
  }

  if (timestamp < nowSeconds - SIGNATURE_WINDOW_SECONDS) {
    return { status: "refused", code: "too_old" };
  }
  if (timestamp > nowSeconds + SIGNATURE_WINDOW_SECONDS) {
    return { status: "refused", code: "too_new" };
  }
  return { status: "ok", timestamp };
}
