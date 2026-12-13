// The signed-in app's shell: every page under /app sits on the beige
// page, above the bottom navigation.
//
// This layout only draws. It never reads the session and never decides
// who may see a page: every page under /app checks the session itself
// (requireSession), because a layout is not re-run on every navigation
// and must never be the only check.

import type { ReactNode } from "react";

import { BottomNav } from "./bottom-nav";
import styles from "./layout.module.css";

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <div className={styles.shell}>
      {children}
      <BottomNav />
    </div>
  );
}
