// A clean "coming soon" page body, shared by Investment and Credits,
// centred on the screen: the tab's icon in a mint circle, the title, a
// short status ("Coming soon." unless the page gives another) and one
// sentence. It only draws: each page checks the session itself first.

import type { TabId } from "../../lib/nav-core";
import styles from "./coming-soon.module.css";
import { NavIcon } from "./nav-icons";

export function ComingSoon({
  icon,
  title,
  status = "Coming soon.",
  sentence,
}: {
  icon: TabId;
  title: string;
  status?: string;
  sentence: string;
}) {
  return (
    <div className={styles.screen}>
      <div className={styles.card}>
        <span className={styles.circle}>
          <NavIcon tab={icon} />
        </span>
        <h1 className={styles.title}>{title}</h1>
        <p className={styles.soon}>{status}</p>
        <p className={styles.sentence}>{sentence}</p>
      </div>
    </div>
  );
}
