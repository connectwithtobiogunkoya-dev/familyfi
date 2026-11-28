// APP_BASE_URL: the address FamilyFi runs at (not a secret).
//
// The payment company sends its signed messages to APP_BASE_URL +
// "/api/payments/webhook", and sends the person back to FamilyFi's return
// page under it. It is never taken from a request's own host header
// (docs/slice-7-plan.md, section G).
//
// Accepted:
//   * https://<host>            for example https://familyfi-eight.vercel.app
//   * http://localhost:<port>   on a computer, for example http://localhost:3000
// A trailing slash is removed. Anything else (a path, a query, a user name,
// plain http to another host, spaces) reads as missing, so the caller fails
// closed with a plain sentence.
//
// This file imports nothing, so both FamilyFi and the payment company may
// use it.

/** The settings readAppBaseUrl reads. */
export type AppBaseUrlSettings = { APP_BASE_URL?: string; [name: string]: string | undefined };

const HTTPS_HOST = /^https:\/\/[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
const LOCALHOST = /^http:\/\/localhost:[0-9]{2,5}$/;

/**
 * The checked APP_BASE_URL, with no trailing slash, or null if it is
 * missing or not one of the accepted forms. Reads the settings given, or
 * the real server settings when none are given.
 */
export function readAppBaseUrl(settings: AppBaseUrlSettings = process.env): string | null {
  const value = settings.APP_BASE_URL;
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.endsWith("/") ? value.slice(0, -1) : value;
  if (HTTPS_HOST.test(trimmed) || LOCALHOST.test(trimmed)) {
    return trimmed;
  }
  return null;
}
