// Change PIN, at /app/settings/pin (identity step 4), opened by
// Transaction PIN in Settings.
//
// A session that began with the access code sees New PIN and Confirm PIN
// only: that is the way back in for a forgotten PIN. Any other session,
// including one with no recorded start, must give the Current PIN too.
// The action decides this again from the session, never from the form.

import type { Metadata } from "next";
import { connection } from "next/server";

import { maySkipCurrentPin } from "../../../../lib/change-pin-core";
import { CHANGE_PIN_TEXT } from "../../../../lib/pin-core";
import { requirePin } from "../../../../lib/session";
import { BackButton } from "../../back-button";
import styles from "../settings.module.css";
import { ChangePinForm } from "./change-pin-form";

export const metadata: Metadata = {
  title: "FamilyFi",
};

export default async function ChangePinPage() {
  // Wait for a real visit, so this page is never served from a stored copy.
  await connection();

  // No session: /sign-in. No PIN yet: Set your PIN.
  const person = await requirePin();

  return (
    <div className={styles.screen}>
      <BackButton />
      <h1 className={styles.title}>{CHANGE_PIN_TEXT.title}</h1>
      <ChangePinForm askCurrent={!maySkipCurrentPin(person)} />
    </div>
  );
}
