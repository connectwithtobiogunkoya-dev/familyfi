// Settings, Themes, at /app/settings/themes: Light, Dark or Match my
// phone. The choice is kept in this browser's cookie (lib/theme-core.ts)
// and applied by the root layout on the server, so there is no flash.
//
// It checks the session itself, like every page under /app.

import type { Metadata } from "next";
import { cookies } from "next/headers";
import { connection } from "next/server";

import { requirePin } from "../../../../lib/session";
import { readTheme, THEME_COOKIE, THEME_TEXT } from "../../../../lib/theme-core";
import { BackButton } from "../../back-button";
import styles from "../settings.module.css";
import { ThemeForm } from "./theme-form";

export const metadata: Metadata = {
  title: "FamilyFi",
};

export default async function ThemesPage() {
  // Wait for a real visit, so this page is never served from a stored copy.
  await connection();

  // No session: /sign-in. No PIN yet: Set your PIN.
  await requirePin();

  const current = readTheme((await cookies()).get(THEME_COOKIE)?.value);

  return (
    <div className={styles.screen}>
      <BackButton />
      <h1 className={styles.title}>{THEME_TEXT.title}</h1>
      <ThemeForm current={current} />
    </div>
  );
}
