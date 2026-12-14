// Help and FAQs, at /app/settings/help (identity step 4): the five
// approved questions and answers.
//
// It checks the session itself, like every page under /app, and reads
// nothing else.

import type { Metadata } from "next";
import { connection } from "next/server";

import { GUIDE_AGAIN_HREF, GUIDE_TEXT } from "../../../../lib/guide-core";
import { FAQS, HELP_TITLE } from "../../../../lib/settings-screen";
import { requirePin } from "../../../../lib/session";
import { BackButton } from "../../back-button";
import styles from "../settings.module.css";

export const metadata: Metadata = {
  title: "FamilyFi",
};

export default async function HelpPage() {
  // Wait for a real visit, so this page is never served from a stored copy.
  await connection();

  // No session: /sign-in. No PIN yet: Set your PIN.
  await requirePin();

  return (
    <div className={styles.screen}>
      <BackButton />
      <h1 className={styles.title}>{HELP_TITLE}</h1>
      {FAQS.map((faq) => (
        <section key={faq.question} className={styles.faq}>
          <h2 className={styles.question}>{faq.question}</h2>
          <p className={styles.answer}>{faq.answer}</p>
        </section>
      ))}
      <a href={GUIDE_AGAIN_HREF} className={styles.guideLink}>
        {GUIDE_TEXT.again}
      </a>
    </div>
  );
}
