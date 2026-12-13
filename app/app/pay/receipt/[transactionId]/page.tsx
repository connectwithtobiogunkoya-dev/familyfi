// The receipt after a send, at /app/pay/receipt/<transaction id>.
//
// Confirm on the Send money screen comes here once the payment is sent. It
// shows a tick that draws itself in a circle (it simply appears when the
// phone is set to reduce motion), the amount, and the payment's details,
// then "Done" back to Home.
//
// The details are read from the database, never carried over from the
// form: get_payment_receipt finds the household from the signed-in
// person's own membership, so a transaction id from another household, or
// one that is not a payment out, shows the standard "not found" page. The
// page is built fresh for every visit.

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { receiptDisplay, type PaymentReceipt } from "../../../../../lib/receipt-core";
import { getPaymentReceipt } from "../../../../../lib/receipts";
import { requireSession } from "../../../../../lib/session";
import styles from "./page.module.css";

export const metadata: Metadata = {
  title: "FamilyFi",
};

export default async function ReceiptPage({ params }: { params: Promise<{ transactionId: string }> }) {
  // Wait for a real visit, so the page is never served from a stored copy.
  await connection();

  // With no session, this sends the visitor to /sign-in before anything is read.
  const person = await requireSession();

  // In this version of Next.js the address parts arrive as a promise. The
  // id is only handed to getPaymentReceipt, which checks it.
  const { transactionId } = await params;

  let receipt: PaymentReceipt | null = null;
  let failed = false;
  try {
    receipt = await getPaymentReceipt(person.customerId, transactionId);
  } catch {
    failed = true;
  }

  if (failed) {
    return (
      <div className={styles.screen}>
        <p className={styles.notice} role="status">
          We could not load this right now. Please try again.
        </p>
        <a href="/app" className={styles.button}>
          Done
        </a>
      </div>
    );
  }

  // Not this household's payment, or not found: no reason is given.
  // notFound() stops the page here, so it is outside the try block above.
  if (receipt === null) {
    notFound();
  }

  const shown = receiptDisplay(receipt);

  return (
    <div className={styles.screen}>
      <svg className={styles.tick} viewBox="0 0 96 96" width="88" height="88" aria-hidden="true" focusable="false">
        <circle className={styles.tickCircle} cx="48" cy="48" r="44" pathLength="100" />
        <path className={styles.tickMark} d="M28 50l13 13 27-29" pathLength="100" />
      </svg>

      <h1 className={styles.title}>Payment sent.</h1>
      <p className={styles.amount}>{shown.amount}</p>

      <dl className={styles.rows}>
        {shown.rows.map((row) => (
          <div key={row.label} className={styles.row}>
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
          </div>
        ))}
      </dl>

      <a href="/app" className={styles.button}>
        Done
      </a>
    </div>
  );
}
