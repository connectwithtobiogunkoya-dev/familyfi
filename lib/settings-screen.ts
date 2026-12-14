// Settings, and Help and FAQs (identity step 4): the rows and the
// questions (pure, testable, safe for the browser).
//
// Every sentence here was approved in the identity plan (section 5) and
// the owner's answers. The rows that are not built yet are shown as
// "Coming soon" and lead nowhere.

export const SETTINGS_TITLE = "Settings";

/** The tag on a row that is not built yet. */
export const COMING_SOON = "Coming soon";

export type SettingsRow = { label: string; href: string } | { label: string; href: null };

/** The rows, in order. My profile opens the existing Profile details. */
export const SETTINGS_ROWS: readonly SettingsRow[] = [
  { label: "My profile", href: "/app/profile" },
  { label: "Transaction PIN", href: "/app/settings/pin" },
  { label: "Access code", href: null },
  { label: "Pots and wallet limits", href: null },
  { label: "Themes", href: "/app/settings/themes" },
  { label: "Security centre", href: null },
  { label: "Close account", href: null },
  { label: "Help and FAQs", href: "/app/settings/help" },
  { label: "Feedback and suggestions", href: "/app/settings/feedback" },
];

export const HELP_TITLE = "Help and FAQs";

/** The five approved questions and answers. */
export const FAQS: readonly { question: string; answer: string }[] = [
  {
    question: "Is this real money?",
    answer: "No. FamilyFi is a sandbox project. No real money moves, and every number is a test number.",
  },
  {
    question: "What is a pot?",
    answer: "A labelled part of your family wallet, like Rent or Groceries, so you can see what each naira is for.",
  },
  {
    question: "How do I invite my partner?",
    answer: "Open Profile, then Household, and create a one-time invite code. Your partner types it on the Join page.",
  },
  {
    question: "How do I get back in on a new phone?",
    answer: "Sign in with your test email and PIN, or with the access code on your profile.",
  },
  {
    question: "I forgot my PIN.",
    answer: "Sign in with your access code, then set a new PIN in Settings.",
  },
];
