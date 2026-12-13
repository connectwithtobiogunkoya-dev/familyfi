// The "seen the intro" cookie's name and settings.
//
// It holds only "1": nothing personal, and nothing to do with the session.
// It is set by the intro's one server action when the visitor taps Skip or
// a last-screen button, and read by the front page, on the server, before
// the page is built, so a returning visitor never glimpses the intro.
//
// Page scripts can never read it (HttpOnly), it is sent on visits from
// this site and ordinary links to it (SameSite lax), it covers every page
// (Path /), it lasts one year, and on the live site it is sent only over
// HTTPS (Secure). Clearing the browser shows the intro once more.

export const INTRO_COOKIE_NAME = "familyfi_intro_seen";
export const INTRO_COOKIE_VALUE = "1";

const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;

export type IntroCookieOptions = {
  httpOnly: true;
  sameSite: "lax";
  path: "/";
  maxAge: number;
  secure: boolean;
};

/** The settings for setting the cookie; "isProduction" as for the session cookie. */
export function introCookieOptions(isProduction: boolean): IntroCookieOptions {
  return {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: ONE_YEAR_SECONDS,
    secure: isProduction === true,
  };
}

/** True only for the exact value the action sets. */
export function hasSeenIntro(cookieValue: unknown): boolean {
  return cookieValue === INTRO_COOKIE_VALUE;
}
