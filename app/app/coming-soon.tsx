// A clean "coming soon" page body, shared by Investment, Card and
// Credits: the tab's icon centred in a mint circle, the title, "Coming
// soon." and one sentence. It only draws: each page checks the session
// itself first.

import type { TabId } from "../../lib/nav-core";
import styles from "./coming-soon.module.css";
import { NavIcon } from "./nav-icons";

export function ComingSoon({ icon, title, sentence }: { icon: TabId; title: string; sentence: string }) {
  return (
    <div className={styles.screen}>
      <div className={styles.card}>
        <span className={styles.circle}>
          <NavIcon tab={icon} />
        </span>
        <h1 className={styles.title}>{title}</h1>
        <p className={styles.soon}>Coming soon.</p>
        <p className={styles.sentence}>{sentence}</p>
      </div>
    </div>
  );
}
