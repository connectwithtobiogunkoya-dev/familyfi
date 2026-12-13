"use server";

// The server action behind the Add money form: "Continue to payment".
//
// "use server" means this runs only on the server. The browser can ask
// for it to run, by submitting the form, but never sees or runs the code.
// Anyone could also send that request by hand, so this action trusts
// nothing. The order of steps is in lib/start-payment-core.ts: the write
// switch first, then the session, then the amount, then FamilyFi's
// pending payment, then the payment company. The person comes from their
// session, never from the form. Nothing here posts to the ledger: money is
// added only by the payment company's signed message (the webhook).

import { redirect } from "next/navigation";

import { requirePin } from "../../../lib/session";
import { startPayment } from "../../../lib/start-payment";

export async function startPaymentAction(formData: FormData): Promise<void> {
  // The PIN gate first (identity step 2): no session goes to /sign-in, no
  // PIN yet goes to Set your PIN. It redirects, so it is not in a try block.
  await requirePin();

  const address = await startPayment(formData);

  // startPayment never throws, so there is no try block here. redirect
  // works by stopping the action, which is why it must never sit inside
  // one. The address is either a fixed FamilyFi address or the payment
  // company's checkout.
  redirect(address);
}
