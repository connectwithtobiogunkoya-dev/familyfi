// The six bottom-navigation icons, drawn by hand as simple inline SVG
// (no icon package). Each is 24 by 24, drawn in the text colour
// (currentColor), and hidden from screen readers because the tab's label
// says the same thing.

import type { ReactNode } from "react";

import type { TabId } from "../../lib/nav-core";

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

const SHAPES: Record<TabId, ReactNode> = {
  // A house.
  home: (
    <>
      <path d="M3 11 12 4l9 7" />
      <path d="M5 10v10h14V10" />
      <path d="M10 20v-6h4v6" />
    </>
  ),
  // An arrow leaving a box: money going out.
  pay: (
    <>
      <path d="M14 4h6v6" />
      <path d="M20 4 11 13" />
      <path d="M18 14v6H4V6h6" />
    </>
  ),
  // A rising line on axes.
  invest: (
    <>
      <path d="M4 4v16h16" />
      <path d="m7 15 4-4 3 3 5-6" />
    </>
  ),
  // A bank card.
  card: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 10h18" />
      <path d="M7 15h4" />
    </>
  ),
  // A shopping bag with a clock: buy now, pay later.
  credits: (
    <>
      <path d="M5 8h14l-1 12H6z" />
      <path d="M9 8V6a3 3 0 0 1 6 0v2" />
      <path d="M12 12v3l2 1" />
    </>
  ),
  // A person.
  profile: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 20c1.5-4 4.5-6 8-6s6.5 2 8 6" />
    </>
  ),
};

export function NavIcon({ tab }: { tab: TabId }) {
  return <Icon>{SHAPES[tab]}</Icon>;
}
