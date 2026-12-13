// The Card page, at /app/card: a clean "coming soon" page.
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

export default async function CardPage() {
  // Wait for a real visit, so this page is never served from a stored copy.
  await connection();

  // With no session, this sends the visitor to /sign-in.
  await requireSession();

  return (
    <ComingSoon
      icon="card"
      title="Card"
      sentence="A simulated test card for your family wallet, with spending limits for each of you."
    />
  );
}
