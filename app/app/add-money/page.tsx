// The Add money screen, at /app/add-money.
//
// It shows the wallet's balance, a form that starts a payment at the
// simulated test payment company (Hearth Pay), and the household's Recent
// payments. Nothing on this screen moves money: money is added only when
// the payment company's signed message arrives (the webhook). The form
// sends only the amount; the server decides everything else.

import type { Metadata } from "next";
import { connection } from "next/server";

import { getHouseholdBalances } from "../../../lib/ledger";
import { formatNaira } from "../../../lib/money";
import { readStartRefusalCode, startRefusalSentence } from "../../../lib/payments-core";
import { expirePendingPayments, recentMemberPayments } from "../../../lib/payments";
import { PAYMENT_SCREEN_TEXT } from "../../../lib/payment-screen-text";
import { loadRecentLines, type RecentLine } from "../../../lib/return-page-core";
import { requireSession } from "../../../lib/session";
import { writesEnabled } from "../../../lib/settings";
import { startPaymentAction } from "./actions";
import styles from "./page.module.css";
import { SubmitButton } from "./submit-button";

export const metadata: Metadata = {
  title: "FamilyFi",
};

// The household's last 5 payments, newest first, each linking to its
// return page. Hidden when there are none, or when they cannot be read.
function RecentPayments({ lines }: { lines: RecentLine[] }) {
  if (lines.length === 0) {
    return null;
  }
  return (
    <section className={styles.recent} aria-labelledby="recent-title">
      <h2 id="recent-title" className={styles.recentTitle}>
        {PAYMENT_SCREEN_TEXT.recentTitle}
      </h2>
      <ul className={styles.recentList}>
        {lines.map((line) => (
          <li key={line.href}>
            <a href={line.href} className={styles.recentLine}>
              <span className={styles.recentAmount}>{line.amount}</span>
              <span className={styles.recentWord}>{line.word}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default async function AddMoneyPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  // Wait for a real visit, so the page is built fresh every time and never
  // served from a stored copy.
  await connection();

  // The signed-in person, before anything is read. With no session, this
  // sends the visitor to /sign-in and nothing is read from the database.
  // The household is always this person's own, from their session.
  const person = await requireSession();

  const backLink = (
    <a href="/app" className={styles.back}>
      ‹ Back to balances
    </a>
  );

  // Recent payments: old waiting payments are expired first (a failure is
  // ignored), then the person's own household's last 5 are read.
  const recentLines = await loadRecentLines(person.customerId, { expirePendingPayments, recentMemberPayments });

  // The kill switch. When money movement is paused, there is no form at
  // all, and the database is not asked for the balance. Recent payments
  // still show, so a waiting payment can be followed.
  if (!writesEnabled()) {
    return (
      <div className={styles.screen}>
        {backLink}
        <h1 className={styles.title}>Add money</h1>
        <p className={styles.notice} role="status">
          {startRefusalSentence("writes_off")}
        </p>
        <RecentPayments lines={recentLines} />
      </div>
    );
  }

  // A refusal code from the address, such as ?error=ceiling. Only a code
  // on the fixed list is shown, as its fixed sentence.
  const refusalCode = readStartRefusalCode((await searchParams).error);

  // The wallet, read from the database: its name and its balance.
  let wallet: { name: string; balance: string } | null = null;
  try {
    const account = (await getHouseholdBalances(person.householdId)).find((a) => a.kind === "wallet");
    wallet = account === undefined ? null : { name: account.name, balance: formatNaira(account.balance_kobo) };
  } catch {
    // The reason is written to the server log by the ledger reader.
    wallet = null;
  }

  if (wallet === null) {
    return (
      <div className={styles.screen}>
        {backLink}
        <h1 className={styles.title}>Add money</h1>
        <p className={styles.notice} role="status">
          We could not load your wallet right now. Please try again.
        </p>
        <RecentPayments lines={recentLines} />
      </div>
    );
  }

  return (
    <div className={styles.screen}>
      {backLink}
      <h1 className={styles.title}>Add money</h1>

      <section className={styles.wallet} aria-label={wallet.name}>
        <p className={styles.walletLabel}>{wallet.name}</p>
        <p className={styles.walletAmount}>{wallet.balance}</p>
      </section>

      {refusalCode !== null ? (
        <p className={styles.error} role="alert">
          {startRefusalSentence(refusalCode)}
        </p>
      ) : null}

      <form action={startPaymentAction} className={styles.form}>
        <label htmlFor="amount" className={styles.label}>
          Amount (₦)
        </label>
        <input
          id="amount"
          name="amount"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          required
          aria-describedby="amount-hint payment-note"
          className={styles.input}
        />
        <p id="amount-hint" className={styles.hint}>
          Up to ₦1,000,000 at a time
        </p>

        <SubmitButton className={styles.button} />
        <p id="payment-note" className={styles.note}>
          {PAYMENT_SCREEN_TEXT.note}
        </p>
      </form>

      <RecentPayments lines={recentLines} />
    </div>
  );
}
