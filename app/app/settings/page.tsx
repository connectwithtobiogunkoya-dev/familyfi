// Settings, at /app/settings (identity step 4), opened by the gear on
// Profile.
//
// The approved rows, in order. My profile opens the existing Profile
// details; Transaction PIN, Help and FAQs, and Feedback and suggestions
// open their own pages. The rest are not built yet: they show "Coming
// soon" and lead nowhere.
//
// It checks the session itself, like every page under /app, and reads
// nothing else. It is built fresh for every visit and never stored.

import type { Metadata } from "next";
import { connection } from "next/server";

import { COMING_SOON, SETTINGS_ROWS, SETTINGS_TITLE } from "../../../lib/settings-screen";
import { requirePin } from "../../../lib/session";
import { BackButton } from "../back-button";
import styles from "./settings.module.css";

export const metadata: Metadata = {
  title: "FamilyFi",
};

export default async function SettingsPage() {
  // Wait for a real visit, so this page is never served from a stored copy.
  await connection();

  // No session: /sign-in. No PIN yet: Set your PIN.
  await requirePin();

  return (
    <div className={styles.screen}>
      <BackButton />
      <h1 className={styles.title}>{SETTINGS_TITLE}</h1>
      <ul className={styles.list}>
        {SETTINGS_ROWS.map((row) => (
          <li key={row.label}>
            {row.href !== null ? (
              <a href={row.href} className={styles.rowLink}>
                <span>{row.label}</span>
                <span className={styles.chevron} aria-hidden="true">
                  ›
                </span>
              </a>
            ) : (
              <span className={styles.rowSoon}>
                <span>{row.label}</span>
                <span className={styles.soon}>{COMING_SOON}</span>
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
