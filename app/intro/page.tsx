// The intro, at /intro: three short screens, and a splash on first open.
//
// The front page (/) sends a visitor here once, when they are not signed
// in and have not seen the intro. A signed-in visitor is sent home.
//
//   /intro          the splash, fading into screen 1 (the first open)
//   /intro?step=2   screen 2, and ?step=3 screen 3; no splash
//
// "Next" is a plain link. "Skip" and the last screen's buttons post to
// finishIntroAction (actions.ts), which remembers the intro was seen and
// goes on to sign-up, sign-in or join. The splash is CSS only: no script
// and no timer. The page is built fresh for every visit and never stored.

import type { Metadata } from "next";
import { connection } from "next/server";
import { redirect } from "next/navigation";

import { INTRO_TEXT, introStepPath, readIntroStep, showsSplash } from "../../lib/intro-core";
import { getSession } from "../../lib/session";
import { finishIntroAction } from "./actions";
import styles from "./page.module.css";

export const metadata: Metadata = {
  title: "FamilyFi",
};

export default async function IntroPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  // Wait for a real visit, so the page is never served from a stored copy.
  await connection();

  // A signed-in visitor has nothing to be introduced to: straight home.
  // redirect works by stopping the page, so it is never inside a try block.
  if ((await getSession()) !== null) {
    redirect("/app");
  }

  const { step: stepValue } = await searchParams;
  const step = readIntroStep(stepValue);
  const screen = INTRO_TEXT.screens[step];

  return (
    <div className={styles.screen}>
      <div className={styles.backdrop} aria-hidden="true" />

      {showsSplash(stepValue) && (
        <div className={styles.splash} aria-hidden="true">
          <p className={styles.splashName}>{INTRO_TEXT.name}</p>
          <span className={styles.splashAccent} />
          <p className={styles.splashTagline}>{INTRO_TEXT.tagline}</p>
        </div>
      )}

      <div className={styles.topRow}>
        <p className={styles.stepLabel}>{INTRO_TEXT.stepLabel(step)}</p>
        {step !== 3 && (
          <form action={finishIntroAction}>
            <input type="hidden" name="to" value="sign_up" />
            <button type="submit" className={styles.skip}>
              {INTRO_TEXT.skip}
            </button>
          </form>
        )}
      </div>

      <h1 className={styles.title}>{screen.title}</h1>
      <span className={styles.accent} aria-hidden="true" />
      {screen.lines.map((line) => (
        <p key={line} className={styles.line}>
          {line}
        </p>
      ))}

      {step === 3 ? (
        <form action={finishIntroAction} className={styles.buttons}>
          <button type="submit" name="to" value="sign_up" className={styles.primary}>
            {INTRO_TEXT.createHousehold}
          </button>
          <button type="submit" name="to" value="sign_in" className={styles.secondary}>
            {INTRO_TEXT.signIn}
          </button>
          <button type="submit" name="to" value="join" className={styles.textButton}>
            {INTRO_TEXT.haveInvite}
          </button>
        </form>
      ) : (
        <div className={styles.buttons}>
          <a href={introStepPath(step === 1 ? 2 : 3)} className={styles.primary}>
            {INTRO_TEXT.next}
          </a>
        </div>
      )}
    </div>
  );
}
