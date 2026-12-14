"use client";

// The signed-in app's bottom navigation: five tabs, fixed to the bottom
// of the screen. It runs in the browser only to read the current address
// (usePathname) and mark the current tab. It shows links and nothing
// else: it reads no session and no money, and every page still checks
// the session itself.

import { usePathname } from "next/navigation";

import { TABS, activeTab } from "../../lib/nav-core";
import { NavIcon } from "./nav-icons";
import styles from "./bottom-nav.module.css";

export function BottomNav() {
  const current = activeTab(usePathname());

  return (
    <nav className={styles.bar} aria-label="Main" data-guide="nav">
      <ul className={styles.list}>
        {TABS.map((tab) => {
          const isCurrent = tab.id === current;
          return (
            <li key={tab.id} className={styles.item}>
              <a
                href={tab.href}
                className={isCurrent ? `${styles.tab} ${styles.current}` : styles.tab}
                aria-current={isCurrent ? "page" : undefined}
              >
                <span className={styles.pill}>
                  <NavIcon tab={tab.id} />
                </span>
                <span className={styles.label}>{tab.label}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
