// The payment company sends one message to the merchant's webhook.
//
// This file belongs to the simulated payment company (Hearth Pay). One
// delivery, in this order (docs/slice-7-plan.md, section G):
//   1. sign the exact stored message text with signWebhook (a fresh time
//      each send); if signing is not set up, nothing is sent or recorded
//   2. send it as a real POST to APP_BASE_URL + "/api/payments/webhook",
//      never to an address taken from a request; 5 seconds at most; no
//      redirect is followed; nothing is cached
//   3. record the attempt with gw_record_delivery: the status code, or
//      null for no answer (a timeout or a network failure)
//
// What the merchant answered decides only "delivered" (2xx) or "not
// delivered" (anything else). The status code, the reason and the answer's
// body are never passed on to the page.
//
// Its needs (signer, sender, store) are arguments, so tests hand it
// stand-ins. It imports nothing from FamilyFi.

/** Where the merchant's webhook lives, under APP_BASE_URL. */
export const WEBHOOK_PATH = "/api/payments/webhook";

/** The longest a send may take before it counts as no answer. */
export const DELIVERY_TIMEOUT_MS = 5000;

/** The header the signature travels in. */
const SIGNATURE_HEADER = "FamilyFi-Gateway-Signature";

/** What signing gives back (lib/gateway/signing.ts signWebhook). */
export type Signer = (rawBody: string) => { status: "signed"; header: string } | { status: "not_set_up" };

/** What one send gives back: the status code, or no answer. */
export type SendAnswer = { status: "answered"; httpStatus: number } | { status: "no_answer" };

/** Sends one signed message. */
export type Sender = (url: string, rawBody: string, signatureHeader: string) => Promise<SendAnswer>;

/** Records one attempt (gw_record_delivery). */
export type DeliveryRecorder = (eventId: string, httpStatus: number | null) => Promise<unknown>;

export type DeliveryDeps = {
  /** The checked APP_BASE_URL, or null if it is missing or bad. */
  appBaseUrl: string | null;
  sign: Signer;
  send: Sender;
  record: DeliveryRecorder;
};

/** How one delivery went, as the page needs it. */
export type DeliveryResult = "delivered" | "not_delivered" | "not_set_up";

/** A minimal fetch, so tests can hand in a stand-in. */
export type FetchLike = (
  url: string,
  init: {
    method: "POST";
    headers: Record<string, string>;
    body: string;
    redirect: "manual";
    cache: "no-store";
    signal: AbortSignal;
  },
) => Promise<{ status: number; body?: { cancel(): Promise<void> } | null }>;

/** The webhook's address: APP_BASE_URL and the fixed path. */
export function webhookUrl(appBaseUrl: string): string {
  return `${appBaseUrl}${WEBHOOK_PATH}`;
}

/**
 * Send one signed message with fetch: a POST, at most 5 seconds, no
 * redirect followed (a 3xx answer is simply not delivered), never cached.
 * The answer's body is never read.
 */
export async function sendWithFetch(url: string, rawBody: string, signatureHeader: string, fetchImpl: FetchLike): Promise<SendAnswer> {
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", [SIGNATURE_HEADER]: signatureHeader },
      body: rawBody,
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
    });
    try {
      await response.body?.cancel();
    } catch {
      // The answer's body is not needed.
    }
    if (!Number.isInteger(response.status) || response.status < 100 || response.status > 599) {
      return { status: "no_answer" };
    }
    return { status: "answered", httpStatus: response.status };
  } catch {
    // A timeout, a refused connection or any other failure: no answer.
    return { status: "no_answer" };
  }
}

/** Deliver one stored message once, and record the attempt. */
export async function deliverMessage(message: { eventId: string; body: string }, deps: DeliveryDeps): Promise<DeliveryResult> {
  if (deps.appBaseUrl === null) {
    return "not_set_up";
  }
  const signed = deps.sign(message.body);
  if (signed.status !== "signed") {
    return "not_set_up";
  }

  let answer: SendAnswer;
  try {
    answer = await deps.send(webhookUrl(deps.appBaseUrl), message.body, signed.header);
  } catch {
    answer = { status: "no_answer" };
  }
  const httpStatus = answer.status === "answered" ? answer.httpStatus : null;

  try {
    await deps.record(message.eventId, httpStatus);
  } catch {
    // The send happened either way; a missed record changes nothing for
    // the page.
  }

  return httpStatus !== null && httpStatus >= 200 && httpStatus <= 299 ? "delivered" : "not_delivered";
}
