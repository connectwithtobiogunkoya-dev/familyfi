"use client";

// The Send money form's button. It is switched off while the form is
// being checked, so a second tap does nothing. In Tier 1 it only leads
// to the Confirm screen; no money moves.

import { useFormStatus } from "react-dom";

export function ReviewButton({ className }: { className: string }) {
  const { pending } = useFormStatus();

  return (
    <button type="submit" className={className} disabled={pending} aria-disabled={pending}>
      {pending ? "Sending..." : "Send money"}
    </button>
  );
}
