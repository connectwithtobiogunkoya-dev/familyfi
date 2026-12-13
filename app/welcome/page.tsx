// The account-created screen, at /welcome, shown straight after a sign-up
// or a join.
//
// It shows "Account created successfully" with a tick that draws itself in
// a circle (it simply appears when the phone is set to reduce motion), the
// (i) sandbox note, and one button home. The access code is not shown
// here: it is always on the person's Profile.
//
// Only a signed-in person sees it: a visitor with no session is sent to
// /sign-in. It is built fresh for every visit and never stored.

import type { Metadata } from "next";
import { connection } from "next/server";

import { INTRO_TEXT } from "../../lib/intro-core";
import { requireSession } from "../../lib/session";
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
  await requireSession();

  // The sheet sits in the middle of the page, across and down.
  return (
    <div className={styles.page}>
      <div className={styles.screen}>
        <svg className={styles.tick} viewBox="0 0 96 96" width="96" height="96" aria-hidden="true" focusable="false">
          <circle className={styles.tickCircle} cx="48" cy="48" r="44" pathLength="100" />
          <path className={styles.tickMark} d="M28 50l13 13 27-29" pathLength="100" />
        </svg>

        <h1 className={styles.title}>Account created successfully</h1>

        <InfoNote>{INTRO_TEXT.sandboxNote}</InfoNote>

        <a href="/app" className={styles.button}>
          Proceed to home
        </a>
      </div>
    </div>
  );
}
