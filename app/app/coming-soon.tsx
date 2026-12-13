// A clean "coming soon" page body, shared by Investment, Card and
// Credits. It only draws: each page checks the session itself first.

import styles from "./coming-soon.module.css";

export function ComingSoon({ title, sentence }: { title: string; sentence: string }) {
  return (
    <div className={styles.screen}>
      <h1 className={styles.title}>{title}</h1>
      <div className={styles.panel}>
        <p className={styles.soon}>Coming soon.</p>
        <p className={styles.sentence}>{sentence}</p>
      </div>
    </div>
  );
}
