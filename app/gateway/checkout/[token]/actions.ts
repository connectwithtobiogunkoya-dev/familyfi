"use server";

// The server actions behind the checkout page's buttons.
//
// "use server" means these run only on the server. The browser can ask for
// them to run, by pressing a button, but never sees or runs the code.
// Anyone could also send that request by hand, so they trust nothing: the
// token and the choice are checked in lib/gateway/checkout-core.ts, and
// the page is then shown again from what the payment company has stored.
//
// This page belongs to the payment company, not to FamilyFi: there is no
// FamilyFi session here, and neither of FamilyFi's switches applies.

import { redirect } from "next/navigation";

import { checkoutPagePath } from "../../../../lib/gateway/checkout-core";
import { chooseCheckoutOutcome, sendCheckoutMessageAgain } from "../../../../lib/gateway/checkout";

/** Pay, Decline or Close. */
export async function chooseAction(formData: FormData): Promise<void> {
  const token = formData.get("token");
  const result = await chooseCheckoutOutcome(token, formData.get("choice"));
  // chooseCheckoutOutcome never throws, so there is no try block here.
  // redirect works by stopping the action, which is why it must never sit
  // inside one.
  redirect(checkoutPagePath(token, result));
}

/** "Send the message again". */
export async function sendAgainAction(formData: FormData): Promise<void> {
  const token = formData.get("token");
  const result = await sendCheckoutMessageAgain(token);
  redirect(checkoutPagePath(token, result));
}
