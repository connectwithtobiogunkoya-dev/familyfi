// Home's icons, drawn by hand as simple inline SVG (no icon package): the
// three actions, the eye, the bell, copy, a chevron and a plain pot. Each is drawn in the
// text colour and hidden from screen readers, because the label or button
// name beside it says the same.

const PATHS = {
  // A plus: money in.
  add: (
    <>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </>
  ),
  // An arrow leaving up and right: money out.
  send: (
    <>
      <path d="M7 17 17 7" />
      <path d="M9 7h8v8" />
    </>
  ),
  // Two arrows swapping: money between the wallet and a pot.
  move: (
    <>
      <path d="M7 4 3 8l4 4" />
      <path d="M3 8h14" />
      <path d="m17 20 4-4-4-4" />
      <path d="M21 16H7" />
    </>
  ),
  // An open eye: the balance is showing.
  eye: (
    <>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  // The same eye, struck through: the balance is hidden.
  eyeOff: (
    <>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
      <path d="M4 4l16 16" />
    </>
  ),
  // A bell: notifications.
  bell: (
    <>
      <path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z" />
      <path d="M10 20a2 2 0 0 0 4 0" />
    </>
  ),
  // Two overlapping sheets: copy.
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V6a2 2 0 0 1 2-2h8" />
    </>
  ),
  // A chevron pointing right: opens a page.
  chevron: <path d="m9 6 6 6-6 6" />,
  // A plus: invite someone.
  plus: (
    <>
      <path d="M12 6v12" />
      <path d="M6 12h12" />
    </>
  ),
  // Two people: the Family Wallet.
  people: (
    <>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3.5 19a5.5 5.5 0 0 1 11 0" />
      <circle cx="17" cy="9" r="2.6" />
      <path d="M15.5 14.2A4.5 4.5 0 0 1 21 18.5" />
    </>
  ),
  // Three rising bars: the household total.
  bars: (
    <>
      <path d="M6 18v-4" />
      <path d="M12 18V10" />
      <path d="M18 18V6" />
    </>
  ),
  // A person with a plus: invite your spouse.
  invite: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M3 20a6 6 0 0 1 12 0" />
      <path d="M19 8v6" />
      <path d="M16 11h6" />
    </>
  ),
  // A jar: any pot that is not Rent, School fees or Groceries.
  pot: (
    <>
      <path d="M8 3h8" />
      <path d="M9 3v3L6 9v10a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V9l-3-3V3" />
      <path d="M6 13h12" />
    </>
  ),
} as const;

export type HomeIconName = keyof typeof PATHS;

export function HomeIcon({ name }: { name: HomeIconName }) {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}
