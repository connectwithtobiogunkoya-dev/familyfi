// Themes: Light, Dark and Match my phone, chosen in Settings, Themes.
// In a file tests can load.
//
// The choice is kept in a cookie (ff_theme) in this browser, not in the
// database. The root layout reads it on the server and writes it on
// <html data-ff-theme>, so the first paint already has the right colours
// (lib/palette.ts holds both sets). "Match my phone" follows the phone's
// own light or dark setting, and is what a new browser gets.

export const THEMES = [
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
  { id: "system", label: "Match my phone" },
] as const;

export type ThemeId = (typeof THEMES)[number]["id"];

export const DEFAULT_THEME: ThemeId = "system";
export const THEME_COOKIE = "ff_theme";

export const THEME_TEXT = {
  title: "Themes",
  legend: "Theme",
  save: "Save",
  saved: "Theme saved.",
} as const;

/** The theme in a cookie or a form; anything else is the default. */
export function readTheme(value: unknown): ThemeId {
  return THEMES.some((theme) => theme.id === value) ? (value as ThemeId) : DEFAULT_THEME;
}

/** The theme cookie: the whole site, a year, never read by scripts. */
export function themeCookieOptions() {
  return { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/", maxAge: 60 * 60 * 24 * 365 };
}

export type ThemeFormState = { saved: boolean };
export const INITIAL_THEME_STATE: ThemeFormState = { saved: false };
