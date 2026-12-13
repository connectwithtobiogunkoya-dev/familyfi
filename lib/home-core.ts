// The Home screen's hero card: the greeting and the household total
// (pure, testable).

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
