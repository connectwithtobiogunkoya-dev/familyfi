// One illustration per intro screen, from public/illustrations (each 900
// px wide). Next's own image component serves a copy sized for the phone,
// and keeps the space for it so nothing jumps as it loads. The first one
// loads straight away; the others when their screen opens.
//
//   1  a couple with their shared wallet and the three pots
//   2  a couple joining the same household with an invite code
//   3  a laptop marked Test Environment, with a security shield

import Image, { type StaticImageData } from "next/image";

import type { IntroStep } from "../../lib/intro-core";
import onboarding1 from "../../public/illustrations/onboarding-1.png";
import onboarding2 from "../../public/illustrations/onboarding-2.png";
import onboarding3 from "../../public/illustrations/onboarding-3.png";
import styles from "./page.module.css";

/** Each screen's picture and the words a screen reader says for it. */
export const INTRO_ILLUSTRATIONS: Record<IntroStep, { src: StaticImageData; alt: string }> = {
  1: { src: onboarding1, alt: "A couple with their shared wallet and the Rent, School fees and Groceries pots" },
  2: { src: onboarding2, alt: "A couple joining the same household with an invite code" },
  3: { src: onboarding3, alt: "A laptop marked Test Environment, with a security shield" },
};

export function IntroIllustration({ step }: { step: IntroStep }) {
  const { src, alt } = INTRO_ILLUSTRATIONS[step];
  return <Image src={src} alt={alt} className={styles.picture} sizes="(max-width: 480px) 80vw, 320px" preload={step === 1} />;
}
