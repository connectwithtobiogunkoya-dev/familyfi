// The Pay page, at /app/pay. "Send" on Home opens it too.
//
// One white card holding a three-column grid of round, tinted tiles: one
// for each purpose (Rent, School fees, Groceries, Utility, Giving), each
// opening the Send money form for that purpose, and Holm App, marked
// "Soon", with no link until the owner gives the address.

import type { Metadata } from "next";
import { connection } from "next/server";

import { PURPOSES, sendPath } from "../../../lib/pay-core";
import { requireSession } from "../../../lib/session";
import styles from "./page.module.css";
import { BackButton } from "../back-button";
import { PayIcon } from "./pay-icons";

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
      <BackButton />
      <h1 className={styles.title}>Pay</h1>
      <p className={styles.lead}>Choose what you are paying for.</p>

      <div className={styles.card}>
        <ul className={styles.grid}>
          {PURPOSES.map((purpose) => (
            <li key={purpose.id}>
              <a href={sendPath(purpose.id)} className={styles.tile}>
                <span className={`${styles.icon} ${styles[purpose.id]}`}>
                  <PayIcon tile={purpose.id} />
                </span>
                <span className={styles.label}>{purpose.label}</span>
              </a>
            </li>
          ))}
          {/* Holm App: no link yet. */}
          <li>
            <div className={`${styles.tile} ${styles.soonTile}`}>
              <span className={`${styles.icon} ${styles.holm}`}>
                <PayIcon tile="holm" />
              </span>
              <span className={styles.label}>Holm App</span>
              <span className={styles.badge}>Soon</span>
            </div>
          </li>
        </ul>
      </div>
    </div>
  );
}
