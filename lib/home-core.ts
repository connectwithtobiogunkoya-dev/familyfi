// The Home screen: the greeting, the household total, and which Pay
// purpose each pot matches (pure, testable).

/**
 * "Hello, <first name>", using the name the session already holds. The
 * first name is the first word of the full name. With no usable name,
 * just "Hello".
 */
export function greeting(fullName: unknown): string {
  if (typeof fullName !== "string") {
    return "Hello";
  }
  const first = fullName.trim().split(/\s+/)[0] ?? "";
  return first === "" ? "Hello" : `Hello, ${first}`;
}

/**
 * The letters in a member's avatar: the first letter of the first word
 * and of the last word ("Ada Okafor" gives "AO"; "Ada" gives "A"), in
 * capitals. Anything that is not a name gives "?".
 */
export function initials(fullName: unknown): string {
  if (typeof fullName !== "string") {
    return "?";
  }
  const words = fullName.trim().split(/\s+/).filter((word) => word !== "");
  if (words.length === 0) {
    return "?";
  }
  const first = Array.from(words[0])[0] ?? "";
  const last = words.length > 1 ? (Array.from(words[words.length - 1])[0] ?? "") : "";
  return (first + last).toUpperCase();
}

/**
 * What the wallet and the pots hold together, as exact whole kobo. Each
 * balance is whole kobo as text, from the database; anything else makes
 * the total unknown (null), so a wrong total is never shown.
 */
export function householdTotal(balances: readonly { balance_kobo: string }[]): bigint | null {
  let total = BigInt(0);
  for (const account of balances) {
    if (!/^-?[0-9]+$/.test(account.balance_kobo)) {
      return null;
    }
    total += BigInt(account.balance_kobo);
  }
  return total;
}

/**
 * A pot's share of the household total, as a whole percent from 0 to
 * 100, worked out in whole kobo (no decimals) and rounded half up. A total
 * of zero or less, an unknown total, or a balance that is not whole kobo
 * gives 0, so a wrong share is never shown.
 */
export function potShare(balanceKobo: string, totalKobo: bigint | null): number {
  if (totalKobo === null || totalKobo <= BigInt(0) || !/^-?[0-9]+$/.test(balanceKobo)) {
    return 0;
  }
  const balance = BigInt(balanceKobo);
  if (balance <= BigInt(0)) {
    return 0;
  }
  const percent = (balance * BigInt(200) + totalKobo) / (totalKobo * BigInt(2));
  return Number(percent > BigInt(100) ? BigInt(100) : percent);
}

/** What a screen reader hears for a pot's bar, for example "50% of the household total". */
export function potShareLabel(percent: number): string {
  return `${percent}% of the household total`;
}

/** The pots made at sign-up, by name, and the Pay purpose each matches. */
const POT_PURPOSES = {
  Rent: "rent",
  "School fees": "school_fees",
  Groceries: "groceries",
} as const;

export type PotPurpose = (typeof POT_PURPOSES)[keyof typeof POT_PURPOSES];

/**
 * The Pay purpose a pot's name matches exactly (Rent, School fees,
 * Groceries), or null for any other name. Home uses it for each pot's
 * icon; Send uses the other way round, purposePotName, to start "Pay
 * from" on the matching pot.
 */
export function potPurpose(name: string): PotPurpose | null {
  return Object.hasOwn(POT_PURPOSES, name) ? POT_PURPOSES[name as keyof typeof POT_PURPOSES] : null;
}

/** The name of the pot that matches a Pay purpose, or null if none does. */
export function purposePotName(purpose: string): string | null {
  for (const [name, id] of Object.entries(POT_PURPOSES)) {
    if (id === purpose) {
      return name;
    }
  }
  return null;
}
