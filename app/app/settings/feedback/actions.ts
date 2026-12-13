"use server";

// Feedback and suggestions: the form's action. The steps are in
// lib/feedback-core.ts; this file plugs in the real session and database.
// The customer comes only from the session, never from the form.

import { redirect } from "next/navigation";

import { submitFeedback } from "../../../../lib/feedback";
import { runFeedbackAction, type FeedbackFormState } from "../../../../lib/feedback-core";
import { getSession, requirePin } from "../../../../lib/session";

export async function feedbackAction(_previous: FeedbackFormState, form: FormData): Promise<FeedbackFormState> {
  await requirePin();

  // requirePin() above redirects without a session, so this is never null.
  const person = await getSession();
  if (person === null) {
    redirect("/sign-in");
  }

  // runFeedbackAction never throws: every failure is a fixed sentence.
  return runFeedbackAction(person.customerId, form, submitFeedback);
}
