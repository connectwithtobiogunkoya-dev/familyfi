// Notifications: the bell's list on Home. In a file tests can load.
//
// The database function household_notifications gives the household's
// last 20 events, newest first, read from the ledger and the existing
// tables (no event table): money added, a payment sent (with purpose and
// amount), money moved, a partner joined, a pot added. It also says
// whether anything is newer than this person's last open of the list,
// which mark_notifications_opened records when they open it.
//
// Each event becomes one approved sentence and a Lagos time, here on the
// server, so the bell gets only plain text.

import type { Rpc } from "./auth-db-core.ts";
import { lagosDateTime } from "./lagos-time.ts";
import { formatNaira } from "./money.ts";
import { purposeLabel, readPurpose } from "./pay-core.ts";

export const NOTIFY_LIMIT = 20;

export const NOTIFY_TEXT = {
  title: "Notifications",
  empty: "No notifications yet.",
  failed: "We could not load this right now. Please try again.",
  label: "Notifications",
  labelNew: "Notifications, new",
} as const;

export type NotificationItem = { key: string; text: string; when: string };
export type Notifications = { items: NotificationItem[]; hasNew: boolean };

type Raw = Record<string, unknown>;

class Malformed extends Error {}

const KEY = /^[a-z_]{1,20}:[0-9a-f-]{36}$/;
const NAME = /^[^\u0000-\u001f]{1,60}$/;

function obj(value: unknown): Raw {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Malformed();
  }
  return value as Raw;
}
function kobo(value: unknown): bigint {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) {
    return BigInt(value);
  }
  throw new Malformed();
}
function name(value: unknown): string {
  if (typeof value !== "string" || !NAME.test(value)) {
    throw new Malformed();
  }
  return value;
}

/** One event's sentence, exactly as approved. */
export function eventText(event: Raw): string {
  switch (event.kind) {
    case "money_added":
      return `Money added: ${formatNaira(kobo(event.amount_kobo))}`;
    case "payment_sent": {
      const purpose = readPurpose(event.purpose);
      if (purpose === null) {
        throw new Malformed();
      }
      return `Payment sent: ${purposeLabel(purpose)}, ${formatNaira(kobo(event.amount_kobo))}`;
    }
    case "money_moved":
      return `Money moved: ${formatNaira(kobo(event.amount_kobo))} from ${name(event.from_name)} to ${name(event.to_name)}`;
    case "partner_joined":
      return `${name(event.name)} joined the household.`;
    case "pot_added":
      return `Pot added: ${name(event.name)}`;
    default:
      throw new Malformed();
  }
}

/** The function's answer, checked field by field; anything else is null. */
export function readNotifications(data: unknown): Notifications | null {
  try {
    const answer = obj(data);
    if (!Array.isArray(answer.events) || answer.events.length > NOTIFY_LIMIT || typeof answer.has_new !== "boolean") {
      return null;
    }
    const items = answer.events.map((value) => {
      const event = obj(value);
      if (typeof event.key !== "string" || !KEY.test(event.key) || typeof event.at !== "string") {
        throw new Malformed();
      }
      const when = lagosDateTime(event.at);
      if (when === null) {
        throw new Malformed();
      }
      return { key: event.key, text: eventText(event), when };
    });
    return { items, hasNew: answer.has_new };
  } catch {
    return null;
  }
}

/** The household's notifications, for the person from the session. */
export async function notificationsCall(customerId: string, rpc: Rpc): Promise<Notifications | null> {
  try {
    const answer = await rpc("household_notifications", { p_customer_id: customerId, p_limit: NOTIFY_LIMIT });
    return answer.error ? null : readNotifications(answer.data);
  } catch {
    return null;
  }
}

/** Records that the person opened the list now. Never throws. */
export async function markOpenedCall(customerId: string, rpc: Rpc): Promise<boolean> {
  try {
    const answer = await rpc("mark_notifications_opened", { p_customer_id: customerId });
    return !answer.error && answer.data !== null;
  } catch {
    return false;
  }
}
