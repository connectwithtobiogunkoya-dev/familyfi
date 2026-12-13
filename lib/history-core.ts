// The household's History: the recent lines of the wallet and every pot,
// in one list, newest first (pure, testable).
//
// It uses only what each account's statement already gives (the existing
// statement read, one per account, for the signed-in person's household).
// A move between the wallet and a pot is two lines, one on each account,
// so it shows twice: once as money out, once as money in. Each line
// carries the name of its account.

import type { StatementLine } from "./statement.ts";

/** How many lines History shows at most. */
export const HISTORY_LINE_LIMIT = 50;

export type HistoryLine = StatementLine & { accountName: string };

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
  return all.slice(0, Math.max(0, limit)).map((entry) => entry.line);
}
