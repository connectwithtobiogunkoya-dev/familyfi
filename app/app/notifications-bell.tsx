"use client";

// The bell in Home's top row. Tapping it opens a small white panel that
// says there are no notifications yet; tapping again closes it. There is
// nothing to read: notifications are a later slice, so the bell never
// shows a dot.

import { useState } from "react";

import { HomeIcon } from "./home-icons";
import styles from "./page.module.css";

export function NotificationsBell() {
  const [open, setOpen] = useState(false);

  return (
    <div className={styles.bellWrap}>
      <button
        type="button"
        className={styles.bellButton}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls="notifications"
        aria-label="Notifications"
      >
        <HomeIcon name="bell" />
      </button>
      {open ? (
        <p id="notifications" className={styles.bellPanel} role="status">
          No notifications yet.
        </p>
      ) : null}
    </div>
  );
}
