// The household's History: the recent lines of the wallet and every pot,
// in one list, newest first (pure, testable).
//
// It uses only what each account's statement already gives (the existing
// statement read, one per account, for the signed-in person's household).
// Each line carries the name of its account.
//
// A move between the wallet and a pot is two lines, one on each account.
// History shows it once, as "Family Wallet → Rent", with the amount moved.
// Two lines are one move only when they match exactly: the same moment,
// the same maker, amounts that cancel out, and the description the move
// itself writes, "Move money from <the account out> to <the account in>".

import type { StatementLine } from "./statement.ts";

/** How many lines History shows at most. */
export const HISTORY_LINE_LIMIT = 50;

/**
 * One line of History. For a move, accountName reads "Family Wallet →
 * Rent", amount_kobo is the amount moved (never negative), and isMove is
 * true.
 */
export type HistoryLine = StatementLine & { accountName: string; isMove?: true };

function isMovePair(out: HistoryLine, into: HistoryLine): boolean {
  return (
    out.amount_kobo.startsWith("-") &&
    out.amount_kobo.slice(1) === into.amount_kobo &&
    out.created_at === into.created_at &&
    out.description === into.description &&
    out.made_by_name === into.made_by_name &&
    out.accountName !== into.accountName &&
    out.description === `Move money from ${out.accountName} to ${into.accountName}`
  );
}

/** Each move's two lines become one, at the place of the first of them. */
function joinMoves(lines: readonly HistoryLine[]): HistoryLine[] {
  const used = new Set<number>();
  const joined: HistoryLine[] = [];
  lines.forEach((current, index) => {
    if (used.has(index)) {
      return;
    }
    for (let other = index + 1; other < lines.length; other += 1) {
      if (used.has(other)) {
        continue;
      }
      const partner = lines[other];
      const pair = isMovePair(current, partner) ? [current, partner] : isMovePair(partner, current) ? [partner, current] : null;
      if (pair !== null) {
        const [out, into] = pair;
        used.add(other);
        joined.push({ ...into, accountName: `${out.accountName} → ${into.accountName}`, isMove: true });
        return;
      }
    }
    joined.push(current);
  });
  return joined;
}

/**
 * Every line from every account, newest first, at most `limit` of them.
 * Each statement already holds its own newest lines, so the newest lines
 * overall are always among them. Lines saved at the same moment keep the
 * order they came in. A line whose time cannot be read goes last.
 */
export function mergeHistory(
  statements: readonly { accountName: string; lines: readonly StatementLine[] }[],
  limit: number = HISTORY_LINE_LIMIT,
): HistoryLine[] {
  const all: { line: HistoryLine; time: number; order: number }[] = [];
  for (const statement of statements) {
    for (const line of statement.lines) {
      const time = Date.parse(line.created_at);
      all.push({
        line: { ...line, accountName: statement.accountName },
        time: Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time,
        order: all.length,
      });
    }
  }
  all.sort((a, b) => (b.time === a.time ? a.order - b.order : b.time > a.time ? 1 : -1));
  return joinMoves(all.map((entry) => entry.line)).slice(0, Math.max(0, limit));
}
