// Starting a payment: the server-only front door.
//
// The order of steps is in lib/start-payment-core.ts. This file plugs in
// the real write switch, the real session, FamilyFi's payment functions
// (lib/payments.ts) and the payment company (lib/gateway/client.ts, the
// one door to it).
import "server-only";

import { createPayment } from "./gateway/client.ts";
import { newReference } from "./payments-core.ts";
import { attachGatewayPayment, createPaymentIntent } from "./payments.ts";
import { getSession } from "./session.ts";
import { writesEnabled } from "./settings.ts";
import { runStartPayment, type FormSource } from "./start-payment-core.ts";

/** Start a payment from the Add money form; gives the address to go to. */
export async function startPayment(form: FormSource): Promise<string> {
  return runStartPayment(form, {
    writesEnabled,
    getSession,
    newReference: () => newReference(),
    createPaymentIntent,
    createPayment,
    attachGatewayPayment,
  });
}
