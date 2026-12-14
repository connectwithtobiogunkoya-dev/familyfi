// The Monthly review on Home, after the pots. In a file tests can load.
//
// The database function household_month_review gives, for the Lagos
// calendar month, the money sent out by purpose, the money added and the
// money moved. Here it becomes:
//   * a pie of the money sent out by purpose, drawn as inline SVG (no
//     package). Its slices keep a fixed order, Rent, School fees,
//     Groceries, Utility, Giving, clockwise from the top, each in its own
//     chart colour (lib/palette.ts), so neighbouring colours are always a
//     pair that passes the colour-blind checks;
//   * under it, each purpose with its share and amount, largest first;
//   * the month's Money in and Money moved.
// With nothing sent out this month: "No spending yet this month."

import type { Rpc } from "./auth-db-core.ts";
import { formatNaira } from "./money.ts";
import { PURPOSES, purposeLabel, readPurpose, type PurposeId } from "./pay-core.ts";

export const REVIEW_TEXT = {
  heading: "This month",
  chartLabel: "Money sent out by purpose",
  empty: "No spending yet this month.",
  moneyIn: "Money in",
  moneyMoved: "Money moved",
  failed: "We could not load this right now. Please try again.",
} as const;

/** Each purpose's chart colour, a palette variable. */
export const PURPOSE_COLOUR: Record<PurposeId, string> = {
  rent: "var(--ff-chart-rent)",
  school_fees: "var(--ff-chart-school-fees)",
  groceries: "var(--ff-chart-groceries)",
  utility: "var(--ff-chart-utility)",
  giving: "var(--ff-chart-giving)",
};

export type ReviewSlice = { purpose: PurposeId; label: string; kobo: bigint; percent: number; text: string };

export type MonthReview = {
  monthLabel: string;
  /** In the fixed purpose order, for the pie. */
  slices: ReviewSlice[];
  /** Largest first, for the list. */
  byAmount: ReviewSlice[];
  moneyIn: string;
  moneyMoved: string;
};

class Malformed extends Error {}

function kobo(value: unknown, positive: boolean): bigint {
  if (typeof value === "number" && Number.isSafeInteger(value) && (positive ? value > 0 : value >= 0)) {
    return BigInt(value);
  }
  throw new Malformed();
}

const MONTH = /^\d{4}-\d{2}-01$/;
const MONTH_NAME = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/**
 * Whole-number shares that add up to exactly 100: each share rounded
 * down, then the points left over go to the largest remainders.
 */
export function wholePercents(amounts: readonly bigint[]): number[] {
  const total = amounts.reduce((sum, a) => sum + a, BigInt(0));
  if (total === BigInt(0)) {
    return amounts.map(() => 0);
  }
  const exact = amounts.map((a) => Number((a * BigInt(1000000)) / total) / 10000);
  const floors = exact.map(Math.floor);
  let left = 100 - floors.reduce((s, f) => s + f, 0);
  const order = exact.map((e, i) => [e - floors[i], i] as const).sort((x, y) => y[0] - x[0] || x[1] - y[1]);
  for (const [, i] of order) {
    if (left <= 0) {
      break;
    }
    floors[i] += 1;
    left -= 1;
  }
  return floors;
}

/** The function's answer, checked field by field; anything else is null. */
export function readMonthReview(data: unknown): MonthReview | null {
  try {
    if (data === null || typeof data !== "object" || Array.isArray(data)) {
      return null;
    }
    const answer = data as Record<string, unknown>;
    if (typeof answer.month !== "string" || !MONTH.test(answer.month) || !Array.isArray(answer.spent) || answer.spent.length > PURPOSES.length) {
      return null;
    }
    const amounts = new Map<PurposeId, bigint>();
    for (const value of answer.spent) {
      const row = (value ?? {}) as Record<string, unknown>;
      const purpose = readPurpose(row.purpose);
      if (purpose === null || amounts.has(purpose)) {
        return null;
      }
      amounts.set(purpose, kobo(row.kobo, true));
    }
    const present = PURPOSES.map((p) => p.id).filter((id) => amounts.has(id));
    const percents = wholePercents(present.map((id) => amounts.get(id) as bigint));
    const slices = present.map((purpose, i) => {
      const amount = amounts.get(purpose) as bigint;
      const label = purposeLabel(purpose);
      return { purpose, label, kobo: amount, percent: percents[i], text: `${label}: ${percents[i]}%, ${formatNaira(amount)}` };
    });
    const byAmount = [...slices].sort((a, b) => (a.kobo === b.kobo ? 0 : a.kobo > b.kobo ? -1 : 1));
    return {
      monthLabel: MONTH_NAME.format(new Date(`${answer.month}T00:00:00Z`)),
      slices,
      byAmount,
      moneyIn: formatNaira(kobo(answer.money_in_kobo, false)),
      moneyMoved: formatNaira(kobo(answer.money_moved_kobo, false)),
    };
  } catch {
    return null;
  }
}

/** The month review for the person from the session, for the Lagos day given. */
export async function monthReviewCall(customerId: string, lagosDay: string, rpc: Rpc): Promise<MonthReview | null> {
  try {
    const answer = await rpc("household_month_review", { p_customer_id: customerId, p_month: lagosDay });
    return answer.error ? null : readMonthReview(answer.data);
  } catch {
    return null;
  }
}

/**
 * The pie's slices as SVG paths on a 100 by 100 box, clockwise from the
 * top. One slice alone is a whole circle (an arc cannot draw one).
 */
export function piePaths(slices: readonly { kobo: bigint }[]): { d: string | null }[] {
  const total = slices.reduce((sum, s) => sum + s.kobo, BigInt(0));
  if (slices.length === 1 || total === BigInt(0)) {
    return slices.map(() => ({ d: null }));
  }
  const r = 48;
  const point = (turn: number) => {
    const angle = turn * 2 * Math.PI - Math.PI / 2;
    return `${(50 + r * Math.cos(angle)).toFixed(3)} ${(50 + r * Math.sin(angle)).toFixed(3)}`;
  };
  let start = 0;
  return slices.map((s) => {
    const share = Number((s.kobo * BigInt(1000000)) / total) / 1000000;
    const end = start + share;
    const d = `M 50 50 L ${point(start)} A ${r} ${r} 0 ${share > 0.5 ? 1 : 0} 1 ${point(end)} Z`;
    start = end;
    return { d };
  });
}
