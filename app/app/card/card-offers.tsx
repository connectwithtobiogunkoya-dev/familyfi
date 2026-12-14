"use client";

// The Card page's one interaction: "Request a card", a round button, then
// the three simulated cards side by side, swiped one at a time.
//
// The swipe is plain CSS scroll snapping (no package). Each card carries
// the FamilyFi mark, drawn inline from the same shapes as the app icon
// (lib/brand-mark-core.ts): a white F with a mint dot. Nothing is
// requested or stored: tapping the button only shows the cards, and the
// cards are product thinking, not products. The round button has two
// soft green rings behind it. Under the cards, centred, a "Request"
// button of its own, which only shows "Card requests open soon."

import { useState } from "react";

import { InfoNote } from "../../info-note";
import styles from "./page.module.css";

/** The three cards, in the order they are swiped. */
const CARDS = [
  { id: "regular_debit", name: "Regular debit card", status: "Available for your tier", style: "regular" },
  { id: "virtual_credit", name: "Virtual credit card", status: "Not available yet", style: "virtualCredit" },
  { id: "virtual_debit", name: "Virtual debit card", status: "Not available yet", style: "virtualDebit" },
] as const;

// The FamilyFi mark: the app icon's F and dot, on a 100 by 100 grid.
function FamilyFiMark() {
  return (
    <svg className={styles.mark} viewBox="0 0 100 100" width="36" height="36" aria-hidden="true" focusable="false">
      <rect x="30" y="22" width="14" height="56" fill="var(--ff-on-primary)" />
      <rect x="30" y="22" width="42" height="13" fill="var(--ff-on-primary)" />
      <rect x="30" y="45" width="32" height="12" fill="var(--ff-on-primary)" />
      <circle cx="66.5" cy="70.5" r="6.5" fill="var(--ff-tint)" />
    </svg>
  );
}

export function CardOffers() {
  const [shown, setShown] = useState(false);
  const [requested, setRequested] = useState(false);

  if (!shown) {
    return (
      <div className={styles.request}>
        <div className={styles.rings}>
          <button type="button" className={styles.requestButton} onClick={() => setShown(true)}>
            Request a card
          </button>
        </div>
        <p className={styles.requestLine}>See the cards your household could have.</p>
      </div>
    );
  }

  return (
    <>
      <ul className={styles.cards} aria-label="Cards">
        {CARDS.map((card) => (
          <li key={card.id} className={`${styles.card} ${styles[card.style]}`}>
            <div className={styles.cardTop}>
              <FamilyFiMark />
              <span className={styles.cardBrand}>FamilyFi</span>
            </div>
            <p className={styles.cardName}>{card.name}</p>
            <p className={styles.cardStatus}>{card.status}</p>
          </li>
        ))}
      </ul>
      {/* Request, centred under the cards, in violet. */}
      <div className={styles.requestBelow}>
        <button type="button" className={styles.cardRequest} onClick={() => setRequested(true)}>
          Request
        </button>
        <p className={styles.cardSoon} role="status">
          {requested ? "Card requests open soon." : ""}
        </p>
      </div>
      <InfoNote>All cards here are simulated: this is product thinking.</InfoNote>
    </>
  );
}
