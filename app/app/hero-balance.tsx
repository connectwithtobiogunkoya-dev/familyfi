"use client";

// The Family Wallet's balance in Home's hero card, with the eye button.
//
// The eye hides both amounts (the wallet and the household total) on this
// screen, for someone looking over a shoulder. Nothing is stored: the
// amounts show again on the next visit. The amounts arrive already
// formatted by the server; this file does no money arithmetic.

import { useState } from "react";

import { HomeIcon } from "./home-icons";
import styles from "./page.module.css";

const HIDDEN = "₦ ••••••";

export function HeroBalance({
  walletName,
  walletAmount,
  statementHref,
  accountNumber,
  total,
}: {
  walletName: string;
  walletAmount: string;
  statementHref: string;
  accountNumber: string | null;
  total: string | null;
}) {
  const [hidden, setHidden] = useState(false);

  return (
    <>
      <a href={statementHref} className={styles.walletName}>
        {walletName} <span aria-hidden="true">›</span>
      </a>
      <div className={styles.balanceRow}>
        <p className={styles.balance}>{hidden ? HIDDEN : walletAmount}</p>
        <button
          type="button"
          className={styles.iconButton}
          onClick={() => setHidden(!hidden)}
          aria-pressed={hidden}
          aria-label={hidden ? "Show balance" : "Hide balance"}
        >
          <HomeIcon name={hidden ? "eyeOff" : "eye"} />
        </button>
      </div>
      {accountNumber !== null ? (
        <p className={styles.accountLine}>
          <span className={styles.accountNumber}>{accountNumber}</span> · FamilyFi (test)
        </p>
      ) : null}
      {total !== null ? <p className={styles.totalLine}>Household total {hidden ? HIDDEN : total}</p> : null}
    </>
  );
}
