"use client";

// "‹ Back", at the top of every page that is not a tab.
//
// It is a plain link to Home, so it works before the page's script has
// loaded. Once the script runs, a tap goes back to the previous page
// instead, but only when that page was on FamilyFi itself; otherwise (an
// opened link, a new tab, a page from another site) it goes Home.

import type { MouseEvent } from "react";

import styles from "./back-button.module.css";

export function BackButton() {
  function goBack(event: MouseEvent<HTMLAnchorElement>) {
    let cameFromHere = false;
    try {
      cameFromHere = document.referrer !== "" && new URL(document.referrer).origin === window.location.origin;
    } catch {
      cameFromHere = false;
    }
    if (cameFromHere && window.history.length > 1) {
      event.preventDefault();
      window.history.back();
    }
  }

  return (
    <a href="/app" onClick={goBack} className={styles.back}>
      ‹ Back
    </a>
  );
}
