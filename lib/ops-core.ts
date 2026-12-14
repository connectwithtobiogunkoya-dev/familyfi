// The payment flow page (internal), /ops/payments: the rules, in a file
// tests can load. lib/ops.ts plugs in the real settings, cookies and
// database, and is server-only.
//
// Who may see it: whoever types the admin key (the OPS_ADMIN_KEY setting).
//   * The typed key is compared with the setting in constant time: both
//     are hashed first, so even their lengths are not given away.
//   * The database counts wrong keys per visitor fingerprint (the same
//     fingerprint as the sign-in limits): after 5 in 15 minutes, every try
//     is refused, the right key included. It is never given the key.
//   * The right key sets a cookie for 30 minutes: its end time and a
//     signature made with the admin key. HttpOnly, Secure, SameSite strict,
//     and only sent to /ops. Changing the admin key ends every such cookie.
//   * With no admin key set, the page is closed: "This page is not set up."
//
// The key is never logged, stored, put in an address or sent back.
//
// What the page shows comes from ops_payment_flow, read only. Every part of
// the answer is checked here and copied field by field, so nothing else
// can ride along: no names, phones, emails, NIN, BVN or access codes.

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import type { Rpc } from "./auth-db-core.ts";
import { formatNaira } from "./money.ts";

export const OPS_TEXT = {
  title: "Payment flow (internal)",
  notSetUp: "This page is not set up.",
  label: "Admin key",
  button: "Open",
  wrong: "That key is not right.",
  locked: "Too many tries. Please wait 15 minutes.",
  failed: "We could not load this right now. Please try again.",
  payments: "Payments (latest 50)",
  refusals: "Webhook refusals (last 24 hours)",
  totals: "Today's reconciliation",
  exceptions: "Exceptions",
  none: "None.",
  signOut: "Sign out",
} as const;

export const OPS_LIMITS = {
  maxWrong: 5,
  windowMinutes: 15,
  cookieMinutes: 30,
  payments: 50,
} as const;

export const OPS_COOKIE_NAME = "ff_ops";
export const OPS_PATH = "/ops";

const SIXTY_FOUR_HEX = /^[0-9a-fA-F]{64}$/;

/** The admin key from the setting: 64 hexadecimal characters, or null (the page is closed). */
export function readOpsKey(value: unknown): string | null {
  return typeof value === "string" && SIXTY_FOUR_HEX.test(value) ? value : null;
}

/**
 * Whether the typed key is the admin key, in constant time. Both are
 * hashed to 32 bytes first, so the comparison never depends on where they
 * differ or on their lengths.
 */
export function keyMatches(typed: unknown, key: string): boolean {
  if (typeof typed !== "string" || typed.length === 0 || typed.length > 256) {
    return false;
  }
  const a = createHash("sha256").update(typed.trim(), "utf8").digest();
  const b = createHash("sha256").update(key, "utf8").digest();
  return timingSafeEqual(a, b);
}

function cookieSignature(expiresAtMs: number, key: string): string {
  return createHmac("sha256", key).update(`ff-ops-cookie:${expiresAtMs}`, "utf8").digest("hex");
}

/** A cookie value that lasts OPS_LIMITS.cookieMinutes from now: "<end time>.<signature>". */
export function makeOpsCookie(key: string, nowMs: number): string {
  const expiresAtMs = nowMs + OPS_LIMITS.cookieMinutes * 60_000;
  return `${expiresAtMs}.${cookieSignature(expiresAtMs, key)}`;
}

/**
 * True only for a cookie this key signed, whose end time has not passed
 * and is no further away than the cookie's own life. Checked in constant
 * time.
 */
export function opsCookieIsValid(value: unknown, key: string, nowMs: number): boolean {
  if (typeof value !== "string") {
    return false;
  }
  const match = /^(\d{13})\.([0-9a-f]{64})$/.exec(value);
  if (match === null) {
    return false;
  }
  const expiresAtMs = Number(match[1]);
  if (!(expiresAtMs > nowMs) || expiresAtMs > nowMs + OPS_LIMITS.cookieMinutes * 60_000) {
    return false;
  }
  return timingSafeEqual(Buffer.from(match[2], "hex"), Buffer.from(cookieSignature(expiresAtMs, key), "hex"));
}

/** The cookie's settings: HttpOnly, Secure, SameSite strict, /ops only, 30 minutes. */
export function opsCookieOptions() {
  return {
    httpOnly: true,
    secure: true,
    sameSite: "strict" as const,
    path: OPS_PATH,
    maxAge: OPS_LIMITS.cookieMinutes * 60,
  };
}

// ---------------------------------------------------------------------
// The database calls
// ---------------------------------------------------------------------

export type KeyAttemptResult = "open" | "wrong" | "locked" | "unknown";

/** Call ops_key_attempt once, with the visitor's fingerprint and whether the key matched. */
export async function opsKeyAttemptCall(visitorHash: string, keyMatched: boolean, rpc: Rpc): Promise<KeyAttemptResult> {
  if (!/^[0-9a-f]{64}$/.test(visitorHash) || typeof keyMatched !== "boolean") {
    return "unknown";
  }
  try {
    const answer = await rpc("ops_key_attempt", {
      p_visitor_hash: visitorHash,
      p_key_matched: keyMatched,
      p_max_wrong: OPS_LIMITS.maxWrong,
      p_window_minutes: OPS_LIMITS.windowMinutes,
    });
    if (answer.error) {
      return "unknown";
    }
    const status = (answer.data as { status?: unknown } | null)?.status;
    return status === "open" || status === "wrong" || status === "locked" ? status : "unknown";
  } catch {
    return "unknown";
  }
}

// ---------------------------------------------------------------------
// Signing in
// ---------------------------------------------------------------------

export type OpsSignInState = { message: string | null };

export const INITIAL_OPS_SIGN_IN_STATE: OpsSignInState = { message: null };

export type OpsSignInDeps = {
  opsKey: () => string | null;
  visitorHash: () => string | null;
  keyAttempt: (visitorHash: string, keyMatched: boolean) => Promise<KeyAttemptResult>;
  setCookie: (value: string) => Promise<void>;
  now: () => number;
};

/**
 * The key form's steps: the setting, the visitor, the comparison, then the
 * database's count. It never throws, reads only the field "key", and sends
 * back only a fixed sentence: never the key.
 */
export async function runOpsSignIn(form: { get: (name: string) => unknown }, deps: OpsSignInDeps): Promise<OpsSignInState> {
  try {
    const key = deps.opsKey();
    if (key === null) {
      return { message: OPS_TEXT.notSetUp };
    }
    const visitor = deps.visitorHash();
    if (visitor === null) {
      return { message: OPS_TEXT.failed };
    }
    const matched = keyMatches(form.get("key"), key);
    const result = await deps.keyAttempt(visitor, matched);
    if (result === "open" && matched) {
      await deps.setCookie(makeOpsCookie(key, deps.now()));
      return { message: null };
    }
    if (result === "locked") {
      return { message: OPS_TEXT.locked };
    }
    if (result === "wrong") {
      return { message: OPS_TEXT.wrong };
    }
    return { message: OPS_TEXT.failed };
  } catch {
    return { message: OPS_TEXT.failed };
  }
}

// ---------------------------------------------------------------------
// What the page shows
// ---------------------------------------------------------------------

export type OpsDelivery = { attemptedAt: string; httpStatus: number | null; result: string };
export type OpsEvent = { eventId: string; type: string; createdAt: string; deliveries: OpsDelivery[] };
export type OpsGateway = { status: string; amountKobo: bigint; createdAt: string; completedAt: string | null; events: OpsEvent[] };
export type OpsWebhook = { eventId: string; type: string; outcome: string; receivedAt: string };
export type OpsPayment = {
  reference: string;
  status: string;
  heldReason: string | null;
  amountKobo: bigint;
  createdAt: string;
  householdShort: string;
  transactionId: string | null;
  webhookSettled: boolean;
  gateway: OpsGateway | null;
  webhooks: OpsWebhook[];
};
export type OpsException = { kind: string; reference: string | null; householdShort: string | null; amountKobo: bigint | null; ageSeconds: number; note: string };
export type OpsFlow = {
  payments: OpsPayment[];
  refusals: { reason: string; count: number }[];
  totals: { label: string; value: string }[];
  exceptions: OpsException[];
};

const REFUSAL_REASONS = ["missing_signature", "bad_signature", "outside_window", "malformed"] as const;
const WORD = /^[a-z_.]{1,40}$/;
const REFERENCE = /^fp_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$/;
const EVENT_ID = /^evt_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHORT = /^[0-9a-f]{8}$/;

type Raw = Record<string, unknown>;

class Malformed extends Error {}

function obj(value: unknown): Raw {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Malformed();
  }
  return value as Raw;
}
function list(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) {
    throw new Malformed();
  }
  return value;
}
function text(value: unknown, pattern: RegExp): string {
  if (typeof value !== "string" || !pattern.test(value)) {
    throw new Malformed();
  }
  return value;
}
function maybe<T>(value: unknown, read: (v: unknown) => T): T | null {
  return value === null || value === undefined ? null : read(value);
}
function moment(value: unknown): string {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
    throw new Malformed();
  }
  return value;
}
function kobo(value: unknown): bigint {
  if (typeof value === "number" && Number.isSafeInteger(value)) {
    return BigInt(value);
  }
  if (typeof value === "string" && /^-?\d{1,18}$/.test(value)) {
    return BigInt(value);
  }
  throw new Malformed();
}
function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Malformed();
  }
  return value;
}

function readPayment(value: unknown): OpsPayment {
  const p = obj(value);
  const g = maybe(p.gateway, obj);
  return {
    reference: text(p.reference, REFERENCE),
    status: text(p.status, WORD),
    heldReason: maybe(p.held_reason, (v) => text(v, WORD)),
    amountKobo: kobo(p.amount_kobo),
    createdAt: moment(p.created_at),
    householdShort: text(p.household_short, SHORT),
    transactionId: maybe(p.transaction_id, (v) => text(v, UUID)),
    webhookSettled: p.webhook_settled === true,
    gateway:
      g === null
        ? null
        : {
            status: text(g.status, WORD),
            amountKobo: kobo(g.amount_kobo),
            createdAt: moment(g.created_at),
            completedAt: maybe(g.completed_at, moment),
            events: list(g.events, 10).map((raw) => {
              const e = obj(raw);
              return {
                eventId: text(e.event_id, EVENT_ID),
                type: text(e.type, WORD),
                createdAt: moment(e.created_at),
                deliveries: list(e.deliveries, 100).map((rawDelivery) => {
                  const d = obj(rawDelivery);
                  const status = d.http_status;
                  if (status !== null && (typeof status !== "number" || !Number.isInteger(status) || status < 100 || status > 599)) {
                    throw new Malformed();
                  }
                  return { attemptedAt: moment(d.attempted_at), httpStatus: status, result: text(d.result, WORD) };
                }),
              };
            }),
          },
    webhooks: list(p.webhooks, 20).map((raw) => {
      const w = obj(raw);
      return { eventId: text(w.event_id, EVENT_ID), type: text(w.type, WORD), outcome: text(w.outcome, WORD), receivedAt: moment(w.received_at) };
    }),
  };
}

function countText(value: unknown): string {
  return String(count(value));
}

function nairaText(value: unknown): string {
  return formatNaira(kobo(value));
}

function countAndAmount(value: unknown): string {
  const s = maybe(value, obj);
  return s === null ? "0, ₦0.00" : `${countText(s.count)}, ${nairaText(s.kobo)}`;
}

/** The reconciliation totals as plain label and value pairs. */
function readTotals(value: unknown): { label: string; value: string }[] {
  const t = obj(value);
  const rows: { label: string; value: string }[] = [];
  for (const [label, key] of [
    ["Day", "day"],
    ["Ledger sum", "ledger_sum"],
    ["Booked from payments", "booked_from_payments"],
    ["Payments succeeded", "payments_succeeded"],
    ["Difference", "difference"],
  ] as const) {
    rows.push({ label, value: key === "day" ? text(t[key], /^\d{4}-\d{2}-\d{2}$/) : nairaText(t[key]) });
  }
  const byStatus = maybe(t.by_status, obj);
  for (const status of ["pending", "succeeded", "failed", "abandoned", "held"]) {
    rows.push({ label: `${status}: count, amount`, value: countAndAmount(byStatus === null ? null : byStatus[status]) });
  }
  rows.push({ label: "legacy add money: count, amount", value: countAndAmount(t.legacy_add_money) });
  rows.push({ label: "payments out: count, amount", value: countAndAmount(t.payments_out) });
  return rows;
}

/** The answer of ops_payment_flow, checked part by part. Null if any part is not as expected. */
export function readOpsFlow(data: unknown): OpsFlow | null {
  try {
    const root = obj(data);
    const refusals = obj(root.refusals);
    return {
      payments: list(root.payments, OPS_LIMITS.payments).map(readPayment),
      refusals: REFUSAL_REASONS.map((reason) => ({ reason, count: count(refusals[reason] ?? 0) })),
      totals: readTotals(root.totals),
      exceptions: list(root.exceptions, 100).map((raw) => {
        const e = obj(raw);
        if (typeof e.note !== "string" || e.note.length > 200) {
          throw new Malformed();
        }
        return {
          kind: text(e.kind, WORD),
          reference: maybe(e.reference, (v) => text(v, /^[A-Za-z0-9_:.-]{1,80}$/)),
          householdShort: maybe(e.household_short, (v) => text(v, SHORT)),
          amountKobo: maybe(e.amount_kobo, kobo),
          ageSeconds: count(e.age_seconds),
          note: e.note,
        };
      }),
    };
  } catch {
    return null;
  }
}

/** Call ops_payment_flow once, for the latest 50 payments. */
export async function opsPaymentFlowCall(rpc: Rpc): Promise<OpsFlow | null> {
  try {
    const answer = await rpc("ops_payment_flow", { p_limit: OPS_LIMITS.payments });
    if (answer.error) {
      return null;
    }
    return readOpsFlow(answer.data);
  } catch {
    return null;
  }
}

/** An age in seconds, as "3 h 5 min" or "45 s". */
export function ageText(seconds: number): string {
  if (seconds < 60) {
    return `${seconds} s`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 48) {
    return `${hours} h ${minutes % 60} min`;
  }
  return `${Math.floor(hours / 24)} d`;
}
