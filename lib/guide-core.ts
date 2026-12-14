// "Let me show you around": the 4-step guide over Home, its approved
// words and when it shows. In a file tests can load.
//
// When it shows:
//   * once per browser, after "Proceed to home" on the success screen,
//     which opens /app?guide=start. A cookie (ff_guide=seen) marks it seen
//     when the visitor finishes or skips it, so it never shows again there;
//   * any time from Help and FAQs, "Show the guide again", which opens
//     /app?guide=again and ignores the cookie.
// The address can only carry one of those two fixed words.

export const GUIDE_TEXT = {
  title: "Let me show you around",
  next: "Next",
  back: "Back",
  skip: "Skip",
  done: "Done",
  again: "Show the guide again",
} as const;

export type GuideTarget = "wallet" | "actions" | "pots" | "nav";

export const GUIDE_STEPS: readonly { target: GuideTarget; sentence: string }[] = [
  { target: "wallet", sentence: "This is your Family Wallet. Money you add lands here first." },
  { target: "actions", sentence: "Add money, send it out, or move it between your pots." },
  { target: "pots", sentence: "Pots keep money set aside, like rent and groceries." },
  { target: "nav", sentence: "Use these tabs to reach Invest, Card, Credits and your Profile." },
];

export const GUIDE_COOKIE = "ff_guide";
export const GUIDE_SEEN = "seen";
export const GUIDE_START_HREF = "/app?guide=start";
export const GUIDE_AGAIN_HREF = "/app?guide=again";

/** "Step 1 of 4", for screen readers. */
export function stepLabel(index: number): string {
  return `Step ${index + 1} of ${GUIDE_STEPS.length}`;
}

/** Whether Home shows the guide, from the address's word and the cookie. */
export function shouldShowGuide(guide: unknown, cookie: unknown): boolean {
  if (guide === "again") {
    return true;
  }
  return guide === "start" && cookie !== GUIDE_SEEN;
}

/** The cookie that marks the guide seen in this browser, for a year. */
export function guideSeenCookie(): string {
  return `${GUIDE_COOKIE}=${GUIDE_SEEN}; Path=/; Max-Age=31536000; SameSite=Lax`;
}
