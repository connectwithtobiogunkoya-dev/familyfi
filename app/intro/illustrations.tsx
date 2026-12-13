// One simple drawing per intro screen, drawn inline in the palette's
// colours: nothing is downloaded. Each is decorative, so it is hidden from
// screen readers; the screen's title says the same thing in words.
//
//   1  a wallet, with three pots in front of it
//   2  two people side by side, sharing one wallet
//   3  a shield with a tick: a safe test environment

import type { IntroStep } from "../../lib/intro-core";

const SIZE = { viewBox: "0 0 320 200", width: "100%", role: "presentation", "aria-hidden": true, focusable: false } as const;

function Wallet() {
  return (
    <svg {...SIZE}>
      <circle cx="160" cy="100" r="92" fill="var(--ff-tint)" />
      <rect x="92" y="52" width="136" height="88" rx="18" fill="var(--ff-primary-deep)" />
      <rect x="176" y="82" width="56" height="30" rx="10" fill="var(--ff-primary)" />
      <circle cx="194" cy="97" r="6" fill="var(--ff-card)" />
      <rect x="70" y="128" width="52" height="44" rx="12" fill="var(--ff-blue-tint)" stroke="var(--ff-blue-icon)" strokeWidth="3" />
      <rect x="134" y="128" width="52" height="44" rx="12" fill="var(--ff-purple-tint)" stroke="var(--ff-purple-icon)" strokeWidth="3" />
      <rect x="198" y="128" width="52" height="44" rx="12" fill="var(--ff-green-tint)" stroke="var(--ff-green-icon)" strokeWidth="3" />
    </svg>
  );
}

function Together() {
  return (
    <svg {...SIZE}>
      <circle cx="160" cy="100" r="92" fill="var(--ff-tint)" />
      <circle cx="118" cy="66" r="20" fill="var(--ff-primary-deep)" />
      <path d="M80 140c0-26 17-44 38-44s38 18 38 44z" fill="var(--ff-primary-deep)" />
      <circle cx="202" cy="66" r="20" fill="var(--ff-primary)" />
      <path d="M164 140c0-26 17-44 38-44s38 18 38 44z" fill="var(--ff-primary)" />
      <rect x="120" y="128" width="80" height="48" rx="12" fill="var(--ff-card)" stroke="var(--ff-primary-deep)" strokeWidth="3" />
      <circle cx="160" cy="152" r="8" fill="var(--ff-primary)" />
    </svg>
  );
}

function Shield() {
  return (
    <svg {...SIZE}>
      <circle cx="160" cy="100" r="92" fill="var(--ff-tint)" />
      <path d="M160 28l60 22v42c0 40-26 68-60 82-34-14-60-42-60-82V50z" fill="var(--ff-primary-deep)" />
      <path d="M132 100l20 20 38-40" fill="none" stroke="var(--ff-card)" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="232" cy="52" r="10" fill="var(--ff-primary)" />
      <circle cx="88" cy="150" r="7" fill="var(--ff-primary)" />
    </svg>
  );
}

export function IntroIllustration({ step }: { step: IntroStep }) {
  if (step === 1) return <Wallet />;
  if (step === 2) return <Together />;
  return <Shield />;
}
