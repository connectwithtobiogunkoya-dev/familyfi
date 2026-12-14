"use server";

// Settings, Themes: the form's action. It checks the session like every
// action under /app, then keeps the choice in this browser's cookie and
// refreshes the page, so the new colours apply at once.

import { refresh } from "next/cache";
import { cookies } from "next/headers";

import { requirePin } from "../../../../lib/session";
import { readTheme, THEME_COOKIE, themeCookieOptions, type ThemeFormState } from "../../../../lib/theme-core";

export async function themeAction(_previous: ThemeFormState, form: FormData): Promise<ThemeFormState> {
  await requirePin();

  (await cookies()).set(THEME_COOKIE, readTheme(form.get("theme")), themeCookieOptions());
  refresh();
  return { saved: true };
}
