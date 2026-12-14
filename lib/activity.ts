// Notifications and the Monthly review, with the real database. The
// steps are in lib/notifications-core.ts and lib/month-review-core.ts;
// the customer always comes from the session, passed in by the page or
// the action.

import "server-only";

import { realRpc } from "./auth-db.ts";
import { lagosDate } from "./identity.ts";
import { markOpenedCall, notificationsCall, type Notifications } from "./notifications-core.ts";
import { monthReviewCall, type MonthReview } from "./month-review-core.ts";

export function readNotifications(customerId: string): Promise<Notifications | null> {
  return notificationsCall(customerId, realRpc);
}

export function markNotificationsOpened(customerId: string): Promise<boolean> {
  return markOpenedCall(customerId, realRpc);
}

export function readMonthReview(customerId: string): Promise<MonthReview | null> {
  return monthReviewCall(customerId, lagosDate(new Date()), realRpc);
}
