// The Pay page, at /app/pay. "Send money" on Home opens it too.
//
// One card for each purpose (Rent, School fees, Groceries, Utility,
// Giving), each opening the Send money form for that purpose, and a Holm
// App card that shows "Coming soon." with no link until the owner gives
// the address.

import type { Metadata } from "next";
import { connection } from "next/server";

import { PURPOSES, sendPath } from "../../../lib/pay-core";
import { requireSession } from "../../../lib/session";
import styles from "./page.module.css";

export const metadata: Metadata = {
  title: "FamilyFi",
};

export default async function PayPage() {
  // Wait for a real visit, so this page is never served from a stored copy.
  await connection();

  // With no session, this sends the visitor to /sign-in. Nothing is read.
  await requireSession();

  return (
    <div className={styles.screen}>
      <h1 className={styles.title}>Pay</h1>
      <p className={styles.lead}>Choose what you are paying for.</p>

      <ul className={styles.cards}>
        {PURPOSES.map((purpose) => (
          <li key={purpose.id}>
            <a href={sendPath(purpose.id)} className={styles.card}>
              <span className={styles.cardName}>{purpose.label}</span>
              {purpose.hint !== null ? <span className={styles.cardHint}>{purpose.hint}</span> : null}
              <span className={styles.chevron} aria-hidden="true">
                ›
              </span>
            </a>
          </li>
        ))}
        {/* Holm App: no link yet. */}
        <li>
          <div className={`${styles.card} ${styles.soon}`}>
            <span className={styles.cardName}>Holm App</span>
            <span className={styles.cardHint}>Coming soon.</span>
          </div>
        </li>
      </ul>
    </div>
  );
}
