"use client";

// "Let me show you around": the 4-step guide over Home.
//
// Each step rings one part of Home (the wallet card, the action tiles, the
// pots, the bottom navigation) and shows a small card beside it with one
// sentence, Back, Next (Done on the last step), Skip and dots.
//
// It is a modal dialog: focus stays inside it, the page behind cannot be
// reached, and screen readers hear the title, "Step 1 of 4" and the
// sentence. Escape skips it. Movement (scrolling to each part and the
// ring sliding) happens only when the phone does not ask for reduced
// motion. Finishing or skipping marks it seen in this browser and takes
// the guide word out of the address.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { GUIDE_STEPS, GUIDE_TEXT, guideSeenCookie, stepLabel } from "../../lib/guide-core";
import styles from "./home-guide.module.css";

type Box = { top: number; left: number; width: number; height: number };

const GAP = 8;

function targetOf(index: number): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-guide="${GUIDE_STEPS[index].target}"]`);
}

function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function HomeGuide() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(0);
  const [ring, setRing] = useState<Box | null>(null);
  const [below, setBelow] = useState(true);
  const [open, setOpen] = useState(true);

  // Where the ring goes: around the step's part of Home, if it is there.
  const place = useCallback(() => {
    const target = targetOf(index);
    if (target === null) {
      setRing(null);
      return;
    }
    const r = target.getBoundingClientRect();
    setRing({ top: r.top - GAP, left: r.left - GAP, width: r.width + GAP * 2, height: r.height + GAP * 2 });
    // The card goes below the part when there is room, otherwise above.
    setBelow(r.top + r.height / 2 < window.innerHeight / 2);
  }, [index]);

  useEffect(() => {
    if (!dialog.current?.open) {
      dialog.current?.showModal();
    }
  }, []);

  useLayoutEffect(() => {
    const target = targetOf(index);
    target?.scrollIntoView({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
    place();
    window.addEventListener("scroll", place, { passive: true });
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place);
      window.removeEventListener("resize", place);
    };
  }, [index, place]);

  function finish() {
    document.cookie = guideSeenCookie();
    const address = new URL(window.location.href);
    address.searchParams.delete("guide");
    window.history.replaceState(null, "", address.pathname + address.search + address.hash);
    dialog.current?.close();
    setOpen(false);
  }

  if (!open) {
    return null;
  }

  const last = index === GUIDE_STEPS.length - 1;

  return (
    <>
      {ring !== null ? (
        <div className={styles.ring} style={{ top: ring.top, left: ring.left, width: ring.width, height: ring.height }} aria-hidden="true" />
      ) : null}
      <dialog
        ref={dialog}
        className={`${styles.card} ${ring === null ? styles.middle : below ? styles.below : styles.above}`}
        style={ring === null ? undefined : below ? { top: Math.min(ring.top + ring.height + GAP, window.innerHeight - 220) } : { bottom: window.innerHeight - ring.top + GAP }}
        aria-labelledby="guide-title"
        aria-describedby="guide-step guide-sentence"
        onCancel={(event) => {
          event.preventDefault();
          finish();
        }}
      >
        <h2 id="guide-title" className={styles.title}>
          {GUIDE_TEXT.title}
        </h2>
        <p id="guide-step" className={styles.srOnly}>
          {stepLabel(index)}
        </p>
        <p id="guide-sentence" className={styles.sentence} aria-live="polite">
          {GUIDE_STEPS[index].sentence}
        </p>
        <div className={styles.dots} aria-hidden="true">
          {GUIDE_STEPS.map((step, i) => (
            <span key={step.target} className={i === index ? `${styles.dot} ${styles.dotOn}` : styles.dot} />
          ))}
        </div>
        <div className={styles.buttons}>
          <button type="button" className={styles.skip} onClick={finish}>
            {GUIDE_TEXT.skip}
          </button>
          <span className={styles.move}>
            {index > 0 ? (
              <button type="button" className={styles.back} onClick={() => setIndex(index - 1)}>
                {GUIDE_TEXT.back}
              </button>
            ) : null}
            <button type="button" className={styles.next} onClick={() => (last ? finish() : setIndex(index + 1))} autoFocus>
              {last ? GUIDE_TEXT.done : GUIDE_TEXT.next}
            </button>
          </span>
        </div>
      </dialog>
    </>
  );
}
