"use client";

// The bell in Home's top row. Tapping it opens a small white panel with
// the household's last 20 events, newest first (lib/notifications-core.ts
// writes each sentence on the server); tapping again, or Escape, closes
// it. A dot shows when anything is newer than this person's last open of
// the list; opening the list records the moment and hides the dot.

import { useState, useTransition } from "react";

import { NOTIFY_TEXT, type Notifications } from "../../lib/notifications-core";
import { HomeIcon } from "./home-icons";
import { markNotificationsOpenedAction } from "./notifications/actions";
import styles from "./page.module.css";

export function NotificationsBell({ notifications }: { notifications: Notifications | null }) {
  const [open, setOpen] = useState(false);
  const [hasNew, setHasNew] = useState(notifications?.hasNew ?? false);
  const [, startTransition] = useTransition();

  function toggle() {
    const opening = !open;
    setOpen(opening);
    if (opening && hasNew) {
      setHasNew(false);
      startTransition(() => markNotificationsOpenedAction());
    }
  }

  return (
    <div className={styles.bellWrap} onKeyDown={(event) => event.key === "Escape" && setOpen(false)}>
      <button
        type="button"
        className={styles.bellButton}
        onClick={toggle}
        aria-expanded={open}
        aria-controls="notifications"
        aria-label={hasNew ? NOTIFY_TEXT.labelNew : NOTIFY_TEXT.label}
      >
        <HomeIcon name="bell" />
        {hasNew ? <span className={styles.bellDot} aria-hidden="true" /> : null}
      </button>
      {open ? (
        <section id="notifications" className={styles.bellPanel} aria-labelledby="notifications-title">
          <h2 id="notifications-title" className={styles.bellTitle}>
            {NOTIFY_TEXT.title}
          </h2>
          {notifications === null ? (
            <p className={styles.bellEmpty}>{NOTIFY_TEXT.failed}</p>
          ) : notifications.items.length === 0 ? (
            <p className={styles.bellEmpty}>{NOTIFY_TEXT.empty}</p>
          ) : (
            <ul className={styles.bellList}>
              {notifications.items.map((item) => (
                <li key={item.key} className={styles.bellItem}>
                  <span className={styles.bellText}>{item.text}</span>
                  <span className={styles.bellWhen}>{item.when}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </div>
  );
}
