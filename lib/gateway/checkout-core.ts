// The checkout page's logic: what it shows, and what its buttons do.
//
// This file belongs to the simulated payment company (Hearth Pay). Its
// page is /gateway/checkout/<token>; it needs no FamilyFi session, because
// the payment company is a separate company. Its needs (store, signer,
// sender, APP_BASE_URL, new message ids) are arguments, so tests hand it
// stand-ins; lib/gateway/checkout.ts plugs in the real ones.
//
// The rules (docs/slice-7-plan.md, sections G and K, and the step 7
// answers):
//   * Before any button: if signing is not set up, or APP_BASE_URL is
//     missing or bad, the page says so, shows no button and saves nothing.
//   * Pay and Decline complete the payment, then send its message once.
//     Close completes it and sends nothing.
//   * A payment already completed shows its finished state again; a
//     second choice is never made.
//   * An expired, still waiting checkout says so; only Close is offered,
//     and its Return link goes to /app/add-money with no reference.
//   * After a choice, Return goes to APP_BASE_URL +
//     /app/add-money/return?reference=<the reference the checkout gave>.
//   * "Send the message again" sends the same id and text with a fresh
//     signature, at most 10 sends per message, and never after closing.
//   * The page shows the amount only: never a status code, a reason or a
//     message body. Neither of FamilyFi's switches applies here.
//
// It imports nothing from FamilyFi.

import { CHECKOUT_PATH } from "./client-core.ts";
import { deliverMessage, type DeliveryResult, type Sender, type Signer } from "./delivery-core.ts";
import type { CheckoutOutcome, CheckoutStore } from "./store-core.ts";

/** At most this many sends of one message (the step 7 answer). */
export const MAX_SENDS_PER_EVENT = 10;

const CHECKOUT_TOKEN = /^ct_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$/;

/** Every sentence the page may show (section K, and the step 7 answers). */
export const CHECKOUT_TEXT = Object.freeze({
  name: "Hearth Pay (simulated test payments)",
  header: "Hearth Pay · test checkout",
  leftFamilyFi: "You have left FamilyFi to pay with Hearth Pay.",
  intro: "This is a simulated payment company for testing. No real money moves, and no card details are asked for.",
  payee: "Pay FamilyFi",
  pay: "Pay (success)",
  decline: "Decline the payment",
  close: "Close without paying",
  succeeded: "Payment succeeded.",
  failed: "Payment declined.",
  abandoned: "You closed the payment without paying.",
  returnLink: "Return to FamilyFi",
  sendAgain: "Send the message again",
  notDelivered: "The message to FamilyFi could not be delivered. You can send it again.",
  notSetUp: "This test payment company is not set up right now.",
  expired: "This test payment has expired. Return to FamilyFi to start again.",
  unavailable: "The test payment company could not be reached right now. Please try again.",
});

/** What the page needs to be built. */
export type CheckoutDeps = {
  store: CheckoutStore;
  sign: Signer;
  send: Sender;
  /** The checked APP_BASE_URL, or null if it is missing or bad. */
  appBaseUrl: string | null;
  /** A new "evt_" message id. */
  newEventId: () => string;
};

/** What the page shows. */
export type CheckoutView =
  | { kind: "not_found" }
  | { kind: "not_set_up" }
  | { kind: "unavailable" }
  | { kind: "choose"; amountKobo: number }
  | { kind: "expired"; amountKobo: number; returnUrl: string }
  | { kind: "finished"; outcome: CheckoutOutcome; amountKobo: number; returnUrl: string; canSendAgain: boolean };

/** How a button press went: the word the page is sent back with. */
export type ActionResult = "shown" | "not_delivered" | "unavailable";

/** Whether a token is in the expected form ("ct_" and 26 characters). */
export function isCheckoutToken(value: unknown): value is string {
  return typeof value === "string" && CHECKOUT_TOKEN.test(value);
}

/** An amount in kobo as naira, for example 250000 as "₦2,500.00". */
export function formatAmount(amountKobo: number): string {
  const naira = Math.floor(amountKobo / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const kobo = (amountKobo % 100).toString().padStart(2, "0");
  return `₦${naira}.${kobo}`;
}

/** Where Return goes after a choice: FamilyFi's return page for this reference. */
export function returnUrl(appBaseUrl: string, merchantReference: string): string {
  return `${appBaseUrl}/app/add-money/return?reference=${encodeURIComponent(merchantReference)}`;
}

/** Where Return goes from an expired checkout: Add money, with no reference. */
export function startAgainUrl(appBaseUrl: string): string {
  return `${appBaseUrl}/app/add-money`;
}

/**
 * Where a button sends the page back to. Only a token in the expected form
 * is ever put in the address; anything else goes to a token that is never
 * found. The only other part is one fixed result word.
 */
export function checkoutPagePath(token: unknown, result: ActionResult): string {
  const path = `${CHECKOUT_PATH}${isCheckoutToken(token) ? token : "unknown"}`;
  return result === "shown" ? path : `${path}?result=${result}`;
}

/** The result word from the page's address, or null. Only a known word counts. */
export function readActionResult(value: unknown): Exclude<ActionResult, "shown"> | null {
  return value === "not_delivered" || value === "unavailable" ? value : null;
}

/** The tester's choice from the form, or null. */
export function readOutcome(value: unknown): CheckoutOutcome | null {
  return value === "succeeded" || value === "failed" || value === "abandoned" ? value : null;
}

// Signing and APP_BASE_URL are checked before any button is shown or any
// choice saved. Signing is tried on a short probe text; nothing is sent.
function setUpBaseUrl(deps: CheckoutDeps): string | null {
  if (deps.appBaseUrl === null) {
    return null;
  }
  try {
    return deps.sign("{}").status === "signed" ? deps.appBaseUrl : null;
  } catch {
    return null;
  }
}

/** What the checkout page shows for this token. */
export async function loadCheckout(token: unknown, deps: CheckoutDeps): Promise<CheckoutView> {
  if (!isCheckoutToken(token)) {
    return { kind: "not_found" };
  }
  const appBaseUrl = setUpBaseUrl(deps);
  if (appBaseUrl === null) {
    return { kind: "not_set_up" };
  }

  let checkout;
  try {
    checkout = await deps.store.getCheckout(token);
  } catch {
    return { kind: "unavailable" };
  }
  if (checkout.status === "not_found") {
    return { kind: "not_found" };
  }
  if (checkout.status !== "found") {
    return { kind: "unavailable" };
  }

  if (checkout.paymentStatus === "pending") {
    return checkout.expired
      ? { kind: "expired", amountKobo: checkout.amountKobo, returnUrl: startAgainUrl(appBaseUrl) }
      : { kind: "choose", amountKobo: checkout.amountKobo };
  }
  if (checkout.merchantReference === null) {
    return { kind: "unavailable" };
  }

  // Send again: only for a message that exists, and only below the limit.
  let canSendAgain = false;
  if (checkout.paymentStatus !== "abandoned") {
    try {
      const event = await deps.store.getEvent(token);
      canSendAgain = event.status === "found" && event.sends < MAX_SENDS_PER_EVENT;
    } catch {
      canSendAgain = false;
    }
  }

  return {
    kind: "finished",
    outcome: checkout.paymentStatus,
    amountKobo: checkout.amountKobo,
    returnUrl: returnUrl(appBaseUrl, checkout.merchantReference),
    canSendAgain,
  };
}

// Send the payment's stored message once.
async function sendStored(token: string, appBaseUrl: string, deps: CheckoutDeps): Promise<DeliveryResult | "unavailable" | "limit" | "none"> {
  let event;
  try {
    event = await deps.store.getEvent(token);
  } catch {
    return "unavailable";
  }
  if (event.status === "not_found" || event.status === "no_event") {
    return "none";
  }
  if (event.status !== "found") {
    return "unavailable";
  }
  if (event.sends >= MAX_SENDS_PER_EVENT) {
    return "limit";
  }
  return deliverMessage(
    { eventId: event.eventId, body: event.body },
    {
      appBaseUrl,
      sign: deps.sign,
      send: deps.send,
      record: (eventId, httpStatus) => deps.store.recordDelivery(eventId, httpStatus),
    },
  );
}

/** A choice on the checkout page: Pay, Decline or Close. */
export async function chooseOutcome(token: unknown, outcome: unknown, deps: CheckoutDeps): Promise<ActionResult> {
  const choice = readOutcome(outcome);
  if (!isCheckoutToken(token) || choice === null) {
    return "shown";
  }
  // Nothing is saved unless the message could be signed and sent.
  const appBaseUrl = setUpBaseUrl(deps);
  if (appBaseUrl === null) {
    return "shown";
  }

  const eventId = choice === "abandoned" ? null : deps.newEventId();
  let answer;
  try {
    answer = await deps.store.completePayment(token, choice, eventId);
  } catch {
    return "unavailable";
  }
  if (answer.status === "unavailable") {
    return "unavailable";
  }
  // Not found, expired and already completed: the page shows the state.
  if (answer.status !== "completed" || answer.eventId === null) {
    return "shown";
  }

  const delivered = await sendStored(token, appBaseUrl, deps);
  return delivered === "delivered" ? "shown" : "not_delivered";
}

/** "Send the message again": the same id and text, a fresh signature. */
export async function sendAgain(token: unknown, deps: CheckoutDeps): Promise<ActionResult> {
  if (!isCheckoutToken(token)) {
    return "shown";
  }
  const appBaseUrl = setUpBaseUrl(deps);
  if (appBaseUrl === null) {
    return "shown";
  }
  const delivered = await sendStored(token, appBaseUrl, deps);
  // No message (closed or still waiting), or the limit reached: nothing
  // is sent, and the page shows its state.
  if (delivered === "delivered" || delivered === "limit" || delivered === "none" || delivered === "not_set_up") {
    return "shown";
  }
  return delivered === "unavailable" ? "unavailable" : "not_delivered";
}
