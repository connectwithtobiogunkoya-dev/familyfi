// The sign-in screen, at /sign-in.
//
// The test email and PIN, with "Use my access code instead" as the way
// back in without the PIN (identity step 3), a "Sign in" button, and a
// link to create a household instead. It is built fresh for every visit and never stored.

import type { Metadata } from "next";
import { connection } from "next/server";

import styles from "./page.module.css";
import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = {
  title: "FamilyFi",
};

export default async function SignInPage() {
  // Wait for a real visit, so the page is never served from a stored copy.
  await connection();

  // The sheet sits in the middle of the page, across and down.
  return (
    <div className={styles.page}>
      <div className={styles.screen}>
        <h1 className={styles.title}>Sign in</h1>
        <SignInForm />
        <a href="/sign-up" className={styles.link}>
          Create your household
        </a>
        <a href="/join" className={styles.inviteLink}>
          I have an invite code
        </a>
      </div>
    </div>
  );
}
