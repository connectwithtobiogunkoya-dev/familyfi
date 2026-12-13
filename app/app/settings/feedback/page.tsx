// Feedback and suggestions, at /app/settings/feedback (identity step 5).
//
// One box and a button. The message is saved in the feedback table, which
// the owner reads in the Supabase dashboard; the database finds the
// household from the person and keeps at most 3 a day.
//
// It checks the session itself, like every page under /app.

import type { Metadata } from "next";
import { connection } from "next/server";

import { FEEDBACK_TEXT } from "../../../../lib/feedback-core";
import { requirePin } from "../../../../lib/session";
import { BackButton } from "../../back-button";
import styles from "../settings.module.css";
import { FeedbackForm } from "./feedback-form";

export const metadata: Metadata = {
  title: "FamilyFi",
};

export default async function FeedbackPage() {
  // Wait for a real visit, so this page is never served from a stored copy.
  await connection();

  // No session: /sign-in. No PIN yet: Set your PIN.
  await requirePin();

  return (
    <div className={styles.screen}>
      <BackButton />
      <h1 className={styles.title}>{FEEDBACK_TEXT.title}</h1>
      <FeedbackForm />
    </div>
  );
}
