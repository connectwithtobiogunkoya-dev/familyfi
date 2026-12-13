// The Pay page's tile icons, drawn by hand as simple inline SVG (no icon
// package). Each is drawn in the text colour and hidden from screen
// readers, because the tile's label says the same.

import type { ReactNode } from "react";

import type { PurposeId } from "../../../lib/pay-core";

export type PayTileId = PurposeId | "holm";

const SHAPES: Record<PayTileId, ReactNode> = {
  // A house.
  rent: (
    <>
      <path d="M3 11 12 4l9 7" />
      <path d="M5 10v10h14V10" />
      <path d="M10 20v-6h4v6" />
    </>
  ),
  // A graduation cap.
  school_fees: (
    <>
      <path d="m2 9 10-5 10 5-10 5z" />
      <path d="M6 11v5c3 2 9 2 12 0v-5" />
      <path d="M22 9v6" />
    </>
  ),
  // A shopping basket.
  groceries: (
    <>
      <path d="M4 9h16l-2 11H6z" />
      <path d="m8 9 3-5" />
      <path d="m16 9-3-5" />
      <path d="M10 13v4" />
      <path d="M14 13v4" />
    </>
  ),
  // A lightning bolt.
  utility: <path d="M13 2 4 14h7l-1 8 9-12h-7z" />,
  // A heart.
  giving: <path d="M12 20s-7-4.5-9-9a4.5 4.5 0 0 1 9-3 4.5 4.5 0 0 1 9 3c-2 4.5-9 9-9 9z" />,
  // A phone.
  holm: (
    <>
      <rect x="7" y="2" width="10" height="20" rx="2" />
      <path d="M11 18h2" />
    </>
  ),
};

export function PayIcon({ tile }: { tile: PayTileId }) {
  return (
    <svg
      width="26"
      height="26"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {SHAPES[tile]}
    </svg>
  );
}
