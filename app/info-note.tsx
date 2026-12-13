// The (i) note: a small "i" in a circle, then one sentence in italics.
//
// Used on the last intro screen, the account-created screen and the Card
// page. The text is the muted grey, which passes 4.5 to 1 on the white
// card and on the page background; it is never faded with opacity.

import styles from "./info-note.module.css";

export function InfoNote({ children }: { children: string }) {
  return (
    <p className={styles.note}>
      <svg className={styles.icon} viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
        <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M12 10.5v6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        <circle cx="12" cy="7.5" r="1.25" fill="currentColor" />
      </svg>
      <em className={styles.text}>{children}</em>
    </p>
  );
}
