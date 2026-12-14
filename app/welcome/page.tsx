// The account-created screen, at /welcome, shown straight after a sign-up
// or a join.
//
// It shows "Account created successfully" with a tick that draws itself in
// a circle (it simply appears when the phone is set to reduce motion), the
// person's test email and test phone (identity step 1, read from the
// database for the signed-in person), the (i) sandbox note, and one
// button home. The access code is not shown here: it is always on the
// person's Profile. If the details cannot be read, they are simply left
// out: Profile shows them too.
//
// Only a signed-in person sees it: a visitor with no session is sent to
// /sign-in. It is built fresh for every visit and never stored.

import type { Metadata } from "next";
import { connection } from "next/server";

import { getProfile } from "../../lib/auth-db";
import { INTRO_TEXT } from "../../lib/intro-core";
import { GUIDE_START_HREF } from "../../lib/guide-core";
import { profileDisplay } from "../../lib/profile-core";
import { requirePin } from "../../lib/session";
import { TEST_EMAIL_LABEL } from "../../lib/test-contact-core";
import { InfoNote } from "../info-note";
import styles from "./page.module.css";

export const metadata: Metadata = {
  title: "FamilyFi",
};

export default async function WelcomePage() {
  // Wait for a real visit, so this page is never served from a stored copy.
  await connection();

  // No session: a redirect to /sign-in. It works by stopping the page, so
  // it is never inside a try block.
  const person = await requirePin("welcome");

  // Only the signed-in person's own details, by the id in their session.
  const profile = await getProfile(person.customerId);
  const shown = profile === null ? null : profileDisplay(profile);

  // The sheet sits in the middle of the page, across and down.
  return (
    <div className={styles.page}>
      <div className={styles.screen}>
        <svg className={styles.tick} viewBox="0 0 96 96" width="96" height="96" aria-hidden="true" focusable="false">
          <circle className={styles.tickCircle} cx="48" cy="48" r="44" pathLength="100" />
          <path className={styles.tickMark} d="M28 50l13 13 27-29" pathLength="100" />
        </svg>

        <h1 className={styles.title}>Account created successfully</h1>

        {shown !== null ? (
          <dl className={styles.contact}>
            <div className={styles.contactRow}>
              <dt>{TEST_EMAIL_LABEL}</dt>
              <dd>{shown.testEmail}</dd>
            </div>
            <div className={styles.contactRow}>
              <dt>Phone</dt>
              <dd>{shown.phone}</dd>
            </div>
          </dl>
        ) : null}

        <InfoNote>{INTRO_TEXT.sandboxNote}</InfoNote>

        <a href={GUIDE_START_HREF} className={styles.button}>
          Proceed to home
        </a>
      </div>
    </div>
  );
}
