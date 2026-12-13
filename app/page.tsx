// The front page, at /.
//
// It is built fresh for every visit and decides, on the server, before
// anything is shown (lib/intro-core.ts):
//   signed in                          straight to home, /app
//   not signed in, intro not yet seen  the intro, /intro (once only)
//   not signed in, intro seen          this page
//
// This page says what FamilyFi is in one line and offers the ways in. It
// reads only the session and the "seen the intro" cookie: no household
// and no money.

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";

import { frontPageRoute } from "../lib/intro-core";
import { INTRO_COOKIE_NAME, hasSeenIntro } from "../lib/intro-cookie";
import { getSession } from "../lib/session";
import styles from "./page.module.css";

export default async function HomePage() {
  // Wait for a real visit, so the choice is made for this visitor and the
  // page is never served from a stored copy.
  await connection();

  const cookieStore = await cookies();
  const route = frontPageRoute({
    signedIn: (await getSession()) !== null,
    introSeen: hasSeenIntro(cookieStore.get(INTRO_COOKIE_NAME)?.value),
  });
  // redirect works by stopping the page, so it is never inside a try block.
  if (route === "app") {
    redirect("/app");
  }
  if (route === "intro") {
    redirect("/intro");
  }

  return (
    <div className={styles.screen}>
      <h1 className={styles.title}>FamilyFi</h1>
      <p className={styles.line}>This is a test environment: no real money moves.</p>
      <div className={styles.buttons}>
        <a href="/sign-up" className={styles.primary}>
          Create your household
        </a>
        <a href="/sign-in" className={styles.secondary}>
          Sign in
        </a>
      </div>
      <a href="/join" className={styles.inviteLink}>
        I have an invite code
      </a>
    </div>
  );
}
