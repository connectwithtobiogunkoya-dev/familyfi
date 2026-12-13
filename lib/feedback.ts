// Feedback: the server-only front door. The rules are in
// lib/feedback-core.ts; this file plugs in the real database. The message
// is never logged.

import "server-only";

import { realRpc } from "./auth-db.ts";
import { submitFeedbackCall, type FeedbackResult } from "./feedback-core.ts";

export async function submitFeedback(customerId: string, body: string): Promise<FeedbackResult> {
  return submitFeedbackCall(customerId, body, realRpc);
}
