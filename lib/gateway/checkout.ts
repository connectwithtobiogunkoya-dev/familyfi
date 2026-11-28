// The checkout page's server-only front door.
//
// The page's logic is in lib/gateway/checkout-core.ts; this file plugs in
// the real needs: the payment company's store (lib/gateway/store.ts), its
// signer (signWebhook, the only reader of the signing secret), a real
// fetch sender, APP_BASE_URL and new message ids. It reads APP_BASE_URL
// each time, never a request's own host. Neither of FamilyFi's switches is
// read here: the payment company is a separate company.
import "server-only";

import { randomBytes } from "node:crypto";

import { readAppBaseUrl } from "../app-base-url.ts";
import {
  chooseOutcome as chooseOutcomeWith,
  loadCheckout as loadCheckoutWith,
  sendAgain as sendAgainWith,
  type ActionResult,
  type CheckoutDeps,
  type CheckoutView,
} from "./checkout-core.ts";
import { newEventId } from "./client-core.ts";
import { sendWithFetch, type Sender } from "./delivery-core.ts";
import { signWebhook } from "./signing.ts";
import { gatewayStore } from "./store.ts";

const send: Sender = (url, rawBody, signatureHeader) => sendWithFetch(url, rawBody, signatureHeader, fetch);

function realDeps(): CheckoutDeps {
  return {
    store: gatewayStore,
    sign: (rawBody) => signWebhook(rawBody),
    send,
    appBaseUrl: readAppBaseUrl(),
    newEventId: () => newEventId(randomBytes),
  };
}

/** What the checkout page shows for this token. */
export function loadCheckoutPage(token: string): Promise<CheckoutView> {
  return loadCheckoutWith(token, realDeps());
}

/** Pay, Decline or Close. */
export function chooseCheckoutOutcome(token: unknown, outcome: unknown): Promise<ActionResult> {
  return chooseOutcomeWith(token, outcome, realDeps());
}

/** "Send the message again". */
export function sendCheckoutMessageAgain(token: unknown): Promise<ActionResult> {
  return sendAgainWith(token, realDeps());
}
