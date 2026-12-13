// Set your PIN, at /set-pin.
//
// Right after sign-up or Join (then on to "Account created successfully"),
// and the first time an existing account opens the app (then on to Home).
// It sits outside /app because every /app page needs a PIN to open.
//
// It needs a session. A person who already has a PIN goes straight on.
// The address carries only one fixed word, "then=welcome", and nothing
// else is read from it.

import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";

import { afterPinPath, PIN_TEXT, readPinNext } from "../../lib/pin-core";
import { requireSession } from "../../lib/session";
import styles from "./page.module.css";
import { SetPinForm } from "./set-pin-form";

export const metadata: Metadata = {
  title: "FamilyFi",
};

export default async function SetPinPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  // Wait for a real visit, so the page is never served from a stored copy.
  await connection();

  // With no session, this sends the visitor to /sign-in.
  const person = await requireSession();
  const next = readPinNext((await searchParams).then);

  if (person.hasPin) {
    redirect(afterPinPath(next));
  }

  return (
    <div className={styles.page}>
      <div className={styles.screen}>
        <h1 className={styles.title}>{PIN_TEXT.setTitle}</h1>
        <p className={styles.lead}>{PIN_TEXT.setLead}</p>
        <SetPinForm next={next} />
      </div>
    </div>
  );
}
