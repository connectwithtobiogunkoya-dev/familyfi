// The Card page, at /app/card: a round "Request a card" button, centred,
// with one line under it. Tapping it shows three simulated cards to swipe
// through (card-offers.tsx). Nothing is requested, stored or sent.
//
// The page checks the session itself; the cards need no data.

import type { Metadata } from "next";
import { connection } from "next/server";

import { requireSession } from "../../../lib/session";
import { CardOffers } from "./card-offers";
import styles from "./page.module.css";

export const metadata: Metadata = {
  title: "FamilyFi",
};

export default async function CardPage() {
  // Wait for a real visit, so this page is never served from a stored copy.
  await connection();

  // With no session, this sends the visitor to /sign-in.
  await requireSession();

  return (
    <div className={styles.screen}>
      <h1 className={styles.title}>Card</h1>
      <CardOffers />
    </div>
  );
}
