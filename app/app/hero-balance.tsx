"use client";

// The Family Wallet card on Home: its name (a link to its statement)
// with "Your shared household balance" under it, then three rows of
// left | right:
//
//   the balance                                  | the eye
//   the account number and "FamilyFi (test)"     | copy ("Copied")
//   "Household total ₦…"                         | the History pill
//
// The eye hides both amounts (the wallet and the household total) on this
// screen, for someone looking over a shoulder. Nothing is stored: the
// amounts show again on the next visit. Copy puts only the 10-digit test
// account number on the clipboard. The amounts arrive already formatted
// by the server; this file does no money arithmetic.

import { useEffect, useState } from "react";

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
  const [copied, setCopied] = useState(false);

  // "Copied" shows for two seconds, then goes.
  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copyNumber() {
    if (accountNumber === null || navigator.clipboard === undefined) {
      return;
    }
    try {
      await navigator.clipboard.writeText(accountNumber);
      setCopied(true);
    } catch {
      // The browser refused: the number stays on screen to copy by hand.
    }
  }

  return (
    <>
      <div className={styles.walletHead}>
        <span className={styles.walletBadge} aria-hidden="true">
          <HomeIcon name="people" />
        </span>
        <div>
          <a href={statementHref} className={styles.walletName}>
            {walletName} <HomeIcon name="chevron" />
          </a>
          <p className={styles.walletHint}>Your shared household balance</p>
        </div>
      </div>

      <div className={styles.heroRow}>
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
        <div className={styles.heroRow}>
          <p className={styles.accountLine}>
            <span className={styles.accountNumber}>{accountNumber}</span> · FamilyFi (test)
          </p>
          <div className={styles.copyWrap}>
            <span className={styles.copied} role="status">
              {copied ? "Copied" : ""}
            </span>
            <button type="button" className={styles.iconButton} onClick={copyNumber} aria-label="Copy account number">
              <HomeIcon name="copy" />
            </button>
          </div>
        </div>
      ) : null}

      <div className={`${styles.heroRow} ${styles.totalRow}`}>
        <p className={styles.totalLine}>
          {total !== null ? (
            <>
              <HomeIcon name="bars" />
              <span>
                Household total <strong className={styles.totalAmount}>{hidden ? HIDDEN : total}</strong>
              </span>
            </>
          ) : null}
        </p>
        <a href="/app/history" className={styles.historyPill}>
          History <HomeIcon name="chevron" />
        </a>
      </div>
    </>
  );
}
