"use client";

// One button on the checkout page.
//
// This small piece runs in the browser, so it can notice when its form is
// being sent and switch the button off until the answer comes back. A
// second tap while it is off does nothing. The real protection against a
// second choice is in the database: a payment changes only once. The
// words on the button never change.

import { useFormStatus } from "react-dom";

export function PendingButton({
  label,
  className,
  name,
  value,
}: {
  label: string;
  className: string;
  name?: string;
  value?: string;
}) {
  const { pending } = useFormStatus();

  return (
    <button type="submit" name={name} value={value} className={className} disabled={pending} aria-disabled={pending}>
      {label}
    </button>
  );
}
