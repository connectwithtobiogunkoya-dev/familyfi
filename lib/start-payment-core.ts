// Starting a payment from the Add money form: the order of steps, in a
// file tests can load (no server-only code).
//
// app/app/add-money/actions.ts plugs in the real needs (lib/start-payment.ts)
// and sends the browser to the address this gives. The order
// (docs/slice-7-plan.md, step 8, section 1), stopping at the first failure:
//   1. The write switch. When money movement is paused, nothing is called.
//   2. The session. With none, /sign-in, and nothing else is called. The
//      person (and so the household, found inside the database) come only
//      from the session; only the form's "amount" field is ever read.
//   3. The amount, through readPaymentAmount.
//   4. A new reference, made here on the server, then FamilyFi's pending
//      payment is saved (createPaymentIntent).
//   5. The payment company is asked to start the payment (createPayment).
//   6. The payment company's id is recorded (attachGatewayPayment). If
//      this fails, the person still goes to the checkout: the webhook
//      settles by reference, so the payment still works.
//   7. The checkout's address.
// Every failure goes back to /app/add-money?error=<code>, a fixed code.
// Nothing here throws to the caller.

import type { CreatePaymentRequest, CreatePaymentResult } from "./gateway/client.ts";
import { readPaymentAmount, type StartRefusalCode } from "./payments-core.ts";
import type {
  AttachGatewayPaymentArgs,
  AttachGatewayPaymentResult,
  CreatePaymentIntentArgs,
  CreatePaymentIntentResult,
} from "./payments-db-core.ts";
import type { SessionPerson } from "./session-core.ts";

/** Anything with a get(name), such as FormData. */
export type FormSource = { get: (name: string) => unknown };

export type StartPaymentDeps = {
  writesEnabled: () => boolean;
  getSession: () => Promise<SessionPerson | null>;
  newReference: () => string;
  createPaymentIntent: (args: CreatePaymentIntentArgs) => Promise<CreatePaymentIntentResult>;
  createPayment: (request: CreatePaymentRequest) => Promise<CreatePaymentResult>;
  attachGatewayPayment: (args: AttachGatewayPaymentArgs) => Promise<AttachGatewayPaymentResult>;
};

/** The address to go back to Add money with one fixed refusal code. */
export function startRefusalPath(code: StartRefusalCode): string {
  return `/app/add-money?error=${code}`;
}

/** Only an absolute http or https address is a checkout to send anyone to. */
function isCheckoutAddress(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

/** Gives the address to send the browser to after "Continue to payment". */
export async function runStartPayment(form: FormSource, deps: StartPaymentDeps): Promise<string> {
  try {
    // 1. The write switch.
    if (!deps.writesEnabled()) {
      return startRefusalPath("writes_off");
    }

    // 2. The session. A failed check counts as no session.
    let person: SessionPerson | null;
    try {
      person = await deps.getSession();
    } catch {
      person = null;
    }
    if (person === null) {
      return "/sign-in";
    }

    // 3. The amount: the only field read from the form.
    const amount = readPaymentAmount(form.get("amount"));
    if (amount.status === "refused") {
      return startRefusalPath(amount.code);
    }

    // 4. A new reference, then FamilyFi's pending payment.
    const reference = deps.newReference();
    const intent = await deps.createPaymentIntent({ customerId: person.customerId, amountKobo: amount.amountKobo, reference });
    if (intent.status !== "started") {
      return startRefusalPath(intent.code);
    }

    // 5. The payment company. If it fails, FamilyFi's pending payment
    //    stays and simply expires after 24 hours; nothing was posted.
    const payment = await deps.createPayment({
      merchantReference: reference,
      amountKobo: Number(amount.amountKobo),
      currency: "NGN",
    });
    if (payment.status !== "created" || !isCheckoutAddress(payment.checkoutUrl)) {
      return startRefusalPath("unknown");
    }

    // 6. Record the payment company's id. A failure here is not shown:
    //    the checkout exists, and the webhook settles by reference.
    try {
      await deps.attachGatewayPayment({
        customerId: person.customerId,
        reference,
        gatewayPaymentId: payment.gatewayPaymentId,
      });
    } catch {
      // Carry on to the checkout.
    }

    // 7. The checkout.
    return payment.checkoutUrl;
  } catch {
    return startRefusalPath("unknown");
  }
}
