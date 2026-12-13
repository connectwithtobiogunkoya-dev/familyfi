"use client";

// The "Continue to payment" button.
//
// This small piece runs in the browser, so it can notice when the form is
// being sent and switch the button off until the answer comes back. A
// second tap while it is off does nothing.

import { useFormStatus } from "react-dom";

import { PAYMENT_SCREEN_TEXT } from "../../../lib/payment-screen-text";

export function SubmitButton({ className }: { className: string }) {
  const { pending } = useFormStatus();

  return (
    <button type="submit" className={className} disabled={pending} aria-disabled={pending}>
      {pending ? PAYMENT_SCREEN_TEXT.continuePending : PAYMENT_SCREEN_TEXT.continueButton}
    </button>
  );
}
