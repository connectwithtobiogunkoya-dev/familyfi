// Feedback and suggestions (identity step 5): the sentences, the rules and
// the checked database call (pure, testable, safe for the browser).
//
// The person comes only from this browser's session. The database finds
// their household itself, and keeps at most 3 messages a person each
// Lagos day. The state a form action returns never holds the message.

import type { Rpc } from "./auth-db-core.ts";
import { normaliseAccountId } from "./statement.ts";

/** The approved sentences. */
export const FEEDBACK_TEXT = {
  title: "Feedback and suggestions",
  label: "Tell us what you think",
  button: "Send feedback",
  sent: "Thanks. Your feedback has been sent.",
  empty: "Write your feedback first.",
  tooLong: "Feedback can be up to 1,000 characters.",
  limit: "You can send feedback 3 times a day. Please try again tomorrow.",
  failed: "We could not send your feedback right now. Please try again.",
} as const;

export const FEEDBACK_LIMITS = { maxCharacters: 1000, perDay: 3 } as const;

/** Characters as the database counts them (not UTF-16 units). */
export function characterCount(text: string): number {
  return Array.from(text).length;
}

/** The message, trimmed and checked, or the sentence for its problem. */
export function checkFeedback(value: unknown): { ok: true; body: string } | { ok: false; message: string } {
  const body = typeof value === "string" ? value.trim() : "";
  if (body === "") {
    return { ok: false, message: FEEDBACK_TEXT.empty };
  }
  if (characterCount(body) > FEEDBACK_LIMITS.maxCharacters) {
    return { ok: false, message: FEEDBACK_TEXT.tooLong };
  }
  return { ok: true, body };
}

export type FeedbackResult = "sent" | "limit" | "empty" | "too_long" | "unknown";

/** submit_feedback, with the app's daily limit. */
export async function submitFeedbackCall(customerId: string, body: string, rpc: Rpc): Promise<FeedbackResult> {
  if (normaliseAccountId(customerId) === null || typeof body !== "string") {
    return "unknown";
  }
  try {
    const answer = await rpc("submit_feedback", {
      p_customer_id: customerId,
      p_body: body,
      p_max_per_day: FEEDBACK_LIMITS.perDay,
    });
    if (answer.error) {
      const text = typeof answer.error.message === "string" ? answer.error.message : "";
      return text.startsWith("feedback_empty:") ? "empty" : text.startsWith("feedback_too_long:") ? "too_long" : "unknown";
    }
    const status = (answer.data as { status?: unknown } | null)?.status;
    return status === "sent" || status === "limit" ? status : "unknown";
  } catch {
    return "unknown";
  }
}

export type FeedbackFormState = { status: "idle" | "sent" | "refused"; message: string | null };

export const INITIAL_FEEDBACK_STATE: FeedbackFormState = { status: "idle", message: null };

export type FeedbackFormSource = { get: (name: string) => unknown };

/** The form's action, after requirePin(): check, send, and one fixed sentence. */
export async function runFeedbackAction(
  customerId: string,
  form: FeedbackFormSource,
  send: (customerId: string, body: string) => Promise<FeedbackResult>,
): Promise<FeedbackFormState> {
  const checked = checkFeedback(form.get("feedback"));
  if (!checked.ok) {
    return { status: "refused", message: checked.message };
  }
  let result: FeedbackResult;
  try {
    result = await send(customerId, checked.body);
  } catch {
    result = "unknown";
  }
  switch (result) {
    case "sent":
      return { status: "sent", message: FEEDBACK_TEXT.sent };
    case "limit":
      return { status: "refused", message: FEEDBACK_TEXT.limit };
    case "empty":
      return { status: "refused", message: FEEDBACK_TEXT.empty };
    case "too_long":
      return { status: "refused", message: FEEDBACK_TEXT.tooLong };
    default:
      return { status: "refused", message: FEEDBACK_TEXT.failed };
  }
}
