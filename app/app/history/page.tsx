// History, at /app/history: the household's recent transactions across
// the Family Wallet and every pot, newest first. Opened from the History
// pill on Home's hero card.
//
// It reads nothing new. It uses the balances read Home already uses (for
// the list of accounts), then the existing statement read once per
// account, always for the signed-in person's own household from their
// session. lib/history-core.ts puts the lines in one list. The bank
// account is never read. The page is built fresh for every visit.

import type { Metadata } from "next";
import { connection } from "next/server";

import { HISTORY_LINE_LIMIT, mergeHistory, type HistoryLine } from "../../../lib/history-core";
import { getAccountStatement, getHouseholdBalances } from "../../../lib/ledger";
import { formatNaira } from "../../../lib/money";
import { requireSession } from "../../../lib/session";
import { describeAmount, formatStatementDate, madeByLine } from "../../../lib/statement";
import { BackButton } from "../back-button";
import styles from "./page.module.css";

export const metadata: Metadata = {
  title: "FamilyFi",
};

export default async function HistoryPage() {
  // Wait for a real visit, so the page is never served from a stored copy.
  await connection();

  // With no session, this sends the visitor to /sign-in before anything
  // is read. The household is always this person's own.
  const person = await requireSession();

  let lines: HistoryLine[] | null = null;
  try {
    const balances = await getHouseholdBalances(person.householdId);
    const statements = await Promise.all(
      balances.map((account) => getAccountStatement(person.householdId, account.account_id)),
    );
    lines = mergeHistory(
      statements.flatMap((statement) =>
        statement === null ? [] : [{ accountName: statement.account.name, lines: statement.lines }],
      ),
    );
  } catch {
    // The visitor sees only the calm sentence below. The ledger reader
    // writes the reason to the server's log.
    lines = null;
  }

  return (
    <div className={styles.screen}>
      <BackButton />

      <h1 className={styles.name}>History</h1>
      <p className={styles.lead}>Recent transactions across your wallet and pots.</p>

      {lines === null ? (
        <p className={styles.notice} role="status">
          We could not load this right now. Please try again.
        </p>
      ) : lines.length === 0 ? (
        <p className={styles.notice}>No transactions yet.</p>
      ) : (
        <ul className={styles.lines}>
          {lines.map((line, position) => {
            // A move stays inside the household: its amount, with no In or Out.
            const amount = line.isMove ? null : describeAmount(line.amount_kobo, formatNaira);
            // "by <full name>", only when the view gave a name for this line.
            const madeBy = madeByLine(line);
            return (
              // Lines have no id of their own, so their place in the list
              // tells them apart. The list never changes once drawn.
              <li key={position} className={styles.line}>
                <p className={styles.account}>{line.accountName}</p>
                <div className={styles.row}>
                  <p className={styles.description}>{line.description}</p>
                  <p className={styles.amount}>{amount === null ? formatNaira(line.amount_kobo) : amount.text}</p>
                </div>
                <div className={styles.row}>
                  <time className={styles.date} dateTime={line.created_at}>
                    {formatStatementDate(line.created_at)}
                  </time>
                  {amount === null ? null : (
                    <p className={amount.direction === "In" ? styles.directionIn : styles.directionOut}>
                      {amount.direction}
                    </p>
                  )}
                </div>
                {madeBy !== null ? <p className={styles.madeBy}>{madeBy}</p> : null}
              </li>
            );
          })}
        </ul>
      )}

      {lines !== null && lines.length === HISTORY_LINE_LIMIT ? (
        <p className={styles.note}>Showing the latest {HISTORY_LINE_LIMIT} lines.</p>
      ) : null}
    </div>
  );
}
