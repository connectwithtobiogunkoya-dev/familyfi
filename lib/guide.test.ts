// Tests for "Let me show you around", the 4-step guide over Home: the
// approved words, when it shows, the cookie, and how the page wires it in.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { GUIDE_AGAIN_HREF, GUIDE_START_HREF, GUIDE_STEPS, GUIDE_TEXT, guideSeenCookie, shouldShowGuide, stepLabel } from "./guide-core.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const code = (text: string) => text.replace(/^\s*\/\/.*$/gm, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");

describe("the approved words", () => {
  it("title, buttons and the four sentences, in order", () => {
    assert.deepEqual(GUIDE_TEXT, {
      title: "Let me show you around",
      next: "Next",
      back: "Back",
      skip: "Skip",
      done: "Done",
      again: "Show the guide again",
    });
    assert.deepEqual(GUIDE_STEPS, [
      { target: "wallet", sentence: "This is your Family Wallet. Money you add lands here first." },
      { target: "actions", sentence: "Add money, send it out, or move it between your pots." },
      { target: "pots", sentence: "Pots keep money set aside, like rent and groceries." },
      { target: "nav", sentence: "Use these tabs to reach Invest, Card, Credits and your Profile." },
    ]);
    assert.equal(stepLabel(0), "Step 1 of 4");
    assert.equal(stepLabel(3), "Step 4 of 4");
  });

  it("no em dashes, and no fake or demo", () => {
    for (const path of ["lib/guide-core.ts", "app/app/home-guide.tsx", "app/app/home-guide.module.css"]) {
      assert.doesNotMatch(read(path), /—|\bfake\b|\bdemo\b/i, path);
    }
  });
});

describe("when it shows", () => {
  it("once per browser after the success screen; any time from Help", () => {
    assert.equal(shouldShowGuide("start", undefined), true);
    assert.equal(shouldShowGuide("start", "seen"), false);
    assert.equal(shouldShowGuide("again", "seen"), true);
    assert.equal(shouldShowGuide("again", undefined), true);
    for (const other of [undefined, "", "yes", ["start"], "START"]) {
      assert.equal(shouldShowGuide(other, undefined), false, String(other));
    }
  });

  it("the seen cookie lasts a year for the whole site", () => {
    assert.equal(guideSeenCookie(), "ff_guide=seen; Path=/; Max-Age=31536000; SameSite=Lax");
  });

  it("the success screen starts it, and Help shows it again", () => {
    assert.equal(GUIDE_START_HREF, "/app?guide=start");
    assert.equal(GUIDE_AGAIN_HREF, "/app?guide=again");
    assert.match(read("app/welcome/page.tsx"), /<a href=\{GUIDE_START_HREF\} className=\{styles\.button\}>\s*Proceed to home/);
    assert.match(read("app/app/settings/help/page.tsx"), /<a href=\{GUIDE_AGAIN_HREF\} className=\{styles\.guideLink\}>\s*\{GUIDE_TEXT\.again\}/);
  });
});

describe("Home and the guide", () => {
  const HOME = code(read("app/app/page.tsx"));
  const GUIDE = code(read("app/app/home-guide.tsx"));

  it("Home decides from the address and the cookie, after requirePin", () => {
    assert.match(HOME, /const showGuide = shouldShowGuide\(params\.guide, \(await cookies\(\)\)\.get\(GUIDE_COOKIE\)\?\.value\);/);
    assert.ok(HOME.indexOf("await requirePin()") < HOME.indexOf("shouldShowGuide("));
    assert.match(HOME, /\{showGuide \? <HomeGuide \/> : null\}/);
  });

  it("each step's part of Home is marked", () => {
    for (const target of ["wallet", "actions", "pots"]) {
      assert.match(HOME, new RegExp(`data-guide="${target}"`), target);
    }
    assert.match(read("app/app/bottom-nav.tsx"), /<nav className=\{styles\.bar\} aria-label="Main" data-guide="nav">/);
  });

  it("is a modal dialog with a title, the step for screen readers and the sentence", () => {
    assert.match(GUIDE, /dialog\.current\?\.showModal\(\);/);
    assert.match(GUIDE, /aria-labelledby="guide-title"/);
    assert.match(GUIDE, /aria-describedby="guide-step guide-sentence"/);
    assert.match(GUIDE, /\{stepLabel\(index\)\}/);
    assert.match(GUIDE, /<div className=\{styles\.dots\} aria-hidden="true">/);
  });

  it("Escape skips it; finishing or skipping marks it seen and clears the address", () => {
    assert.match(GUIDE, /onCancel=\{\(event\) => \{\s*event\.preventDefault\(\);\s*finish\(\);/);
    assert.match(GUIDE, /document\.cookie = guideSeenCookie\(\);/);
    assert.match(GUIDE, /address\.searchParams\.delete\("guide"\);/);
  });

  it("moves only without a reduced-motion request", () => {
    assert.match(GUIDE, /behavior: reducedMotion\(\) \? "auto" : "smooth"/);
    const css = read("app/app/home-guide.module.css");
    const transition = css.indexOf("transition:");
    assert.ok(transition > css.indexOf("@media (prefers-reduced-motion: no-preference)"));
    assert.equal((css.match(/transition:/g) ?? []).length, 1);
  });
});
