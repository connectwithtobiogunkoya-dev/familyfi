// The return page, at /app/add-money/return?reference=fp_...
//
// The payment company sends the person here after a choice. Coming back
// proves nothing: this page simply reads FamilyFi's own record of the
// payment, which only the payment company's signed message (the webhook)
// can change. It never asks the payment company, never settles and never
// posts to the ledger.
//
// Every load (lib/return-page-core.ts):
//   1. the session; signed out goes to /sign-in
//   2. a reference not in the fp_ form is not found, and nothing is read
//   3. old waiting payments are expired (a failure is ignored)
//   4. the payment is read by reference AND the person's own household;
//      unknown, or another household's, is not found
// "Check again" is a plain form that loads this same address again: the
// same four steps, and nothing else. The page is never stored.

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { PAYMENT_SCREEN_TEXT } from "../../../../lib/payment-screen-text";
import { expirePendingPayments, getMemberPayment } from "../../../../lib/payments";
import { BACK_TO_HOUSEHOLD_PATH, loadReturnView } from "../../../../lib/return-page-core";
import { requireSession } from "../../../../lib/session";
import { BackButton } from "../../back-button";
import styles from "./page.module.css";

export const metadata: Metadata = {
  title: "FamilyFi",
};

export default async function ReturnPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  // Wait for a real visit, so the page is never served from a stored copy.
  await connection();

  // The signed-in person, before anything is read. With no session, this
  // sends the visitor to /sign-in.
  const person = await requireSession();

  const { reference } = await searchParams;
  const view = await loadReturnView(person.customerId, reference, { expirePendingPayments, getMemberPayment });

  // notFound works by stopping the page, so it is never inside a try block.
  if (view.kind === "not_found") {
    notFound();
  }

  return (
    <div className={styles.screen}>
      <BackButton />
      <h1 className={styles.title}>{PAYMENT_SCREEN_TEXT.returnTitle}</h1>
      <p className={styles.sentence} role="status">
        {view.sentence}
      </p>

      <div className={styles.buttons}>
        {view.kind === "payment" && view.checkAgain ? (
          // A plain GET to this same address: the reference is the only
          // field, and it is the one already in the address.
          <form method="get" action="/app/add-money/return">
            <input type="hidden" name="reference" value={typeof reference === "string" ? reference : ""} />
            <button type="submit" className={styles.primary}>
              {PAYMENT_SCREEN_TEXT.checkAgain}
            </button>
          </form>
        ) : null}
        <a href={BACK_TO_HOUSEHOLD_PATH} className={styles.secondary}>
          {PAYMENT_SCREEN_TEXT.backToHousehold}
        </a>
      </div>
    </div>
  );
}
