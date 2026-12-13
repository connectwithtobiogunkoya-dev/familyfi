// The Credits page, at /app/credits: a clean "coming soon" page.
//
// It checks the session itself, like every page under /app, and reads
// nothing else.

import type { Metadata } from "next";
import { connection } from "next/server";

import { requireSession } from "../../../lib/session";
import { ComingSoon } from "../coming-soon";

export const metadata: Metadata = {
  title: "FamilyFi",
};

export default async function CreditsPage() {
  // Wait for a real visit, so this page is never served from a stored copy.
  await connection();

  // With no session, this sends the visitor to /sign-in.
  await requireSession();

  return (
    <ComingSoon
      icon="credits"
      title="Credits"
      status="Locked on purpose."
      sentence="Credits open once your household's history qualifies."
    />
  );
}
