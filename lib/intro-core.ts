// The splash and the three intro screens: every rule and every sentence
// (pure, testable).
//
//   frontPageRoute()      what / does for a visitor: home, intro or front page
//   readIntroStep()       which intro screen the address asks for (1 to 3)
//   readIntroDestination() where Skip and the last screen's buttons go
//   INTRO_TEXT            every sentence the splash and intro show
//
// The intro reads and writes nothing of sign-up, sign-in or join: it only
// links to them, and passes them nothing.

/** What the front page does for one visitor. */
export type FrontPageRoute = "app" | "intro" | "front";

/**
 * A signed-in visitor goes straight home. A visitor who is not signed in
 * sees the intro once; after that, the front page.
 */
export function frontPageRoute(visitor: { signedIn: boolean; introSeen: boolean }): FrontPageRoute {
  if (visitor.signedIn) {
    return "app";
  }
  return visitor.introSeen ? "front" : "intro";
}

/** The intro has three screens. */
export type IntroStep = 1 | 2 | 3;

/**
 * The screen asked for by ?step= in the address. Only exactly "1", "2" or
 * "3" counts; anything else, or nothing, is screen 1.
 */
export function readIntroStep(value: string | string[] | undefined): IntroStep {
  if (value === "2") {
    return 2;
  }
  if (value === "3") {
    return 3;
  }
  return 1;
}

/**
 * The splash plays only on the very first open: the intro's own address
 * with no step in it, which is where / sends a new visitor. "Next" adds a
 * step, so the splash never plays again on the way through.
 */
export function showsSplash(stepValue: string | string[] | undefined): boolean {
  return stepValue === undefined;
}

/** The only places the intro sends a visitor, by the word its form sends. */
export const INTRO_DESTINATIONS = {
  sign_up: "/sign-up",
  sign_in: "/sign-in",
  join: "/join",
} as const;

export type IntroDestinationWord = keyof typeof INTRO_DESTINATIONS;

/**
 * Where the visitor goes after Skip or a last-screen button. The form
 * sends one word; anything that is not one of the three words (missing,
 * repeated, an address) goes to sign-up, so the form can never choose an
 * address of its own.
 */
export function readIntroDestination(value: unknown): (typeof INTRO_DESTINATIONS)[IntroDestinationWord] {
  if (value === "sign_in" || value === "join") {
    return INTRO_DESTINATIONS[value];
  }
  return INTRO_DESTINATIONS.sign_up;
}

/** The address of an intro screen, for the "Next" link. */
export function introStepPath(step: IntroStep): string {
  return `/intro?step=${step}`;
}

/** Every sentence the splash and the intro show (all approved). */
export const INTRO_TEXT = {
  name: "FamilyFi",
  tagline: "Family money, planned together.",
  next: "Next",
  skip: "Skip",
  stepLabel: (step: IntroStep) => `${step} of 3`,
  screens: {
    1: {
      title: "One wallet for the two of you",
      lines: [
        "Send money into a shared family wallet.",
        "Then put it into labelled pots like Rent, School fees and Groceries.",
      ],
    },
    2: {
      title: "Plan it together",
      lines: ["Invite your partner with a one-time code.", "You both see every naira, and who moved it."],
    },
    3: {
      title: "This is a test environment",
      lines: [
        "Nothing here is real. No real money moves, and every number you type is a test number.",
        "Built by Tobi Ogunkoya to show banking and fintech skills.",
      ],
    },
  },
  // The last screen's buttons: the front page's own approved labels.
  createHousehold: "Create your household",
  signIn: "Sign in",
  haveInvite: "I have an invite code",
} as const;
