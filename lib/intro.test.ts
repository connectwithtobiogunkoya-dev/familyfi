// Tests for the splash, the intro screens and the front page's routing
// (splash and onboarding, step 2).
//
// Run with:  npm test

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { describe, it } from "node:test";

import {
  INTRO_DESTINATIONS,
  INTRO_TEXT,
  frontPageRoute,
  introStepPath,
  readIntroDestination,
  readIntroStep,
  showsSplash,
} from "./intro-core.ts";
import { INTRO_COOKIE_NAME, INTRO_COOKIE_VALUE, hasSeenIntro, introCookieOptions } from "./intro-cookie.ts";
import { SESSION_COOKIE_NAME } from "./session-cookie.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const code = (text: string) => text.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

describe("the front page's choice", () => {
  it("a signed-in visitor goes home, whether or not they saw the intro", () => {
    assert.equal(frontPageRoute({ signedIn: true, introSeen: false }), "app");
    assert.equal(frontPageRoute({ signedIn: true, introSeen: true }), "app");
  });

  it("a new visitor sees the intro; after that, the front page", () => {
    assert.equal(frontPageRoute({ signedIn: false, introSeen: false }), "intro");
    assert.equal(frontPageRoute({ signedIn: false, introSeen: true }), "front");
  });
});

describe("the intro's steps and splash", () => {
  it("reads only exactly 1, 2 or 3; anything else is screen 1", () => {
    assert.equal(readIntroStep("2"), 2);
    assert.equal(readIntroStep("3"), 3);
    for (const value of [undefined, "1", "", "4", "0", " 2", "2.0", "two", ["2"], ["2", "3"]]) {
      assert.equal(readIntroStep(value), 1, JSON.stringify(value));
    }
  });

  it("the splash plays only with no step in the address", () => {
    assert.equal(showsSplash(undefined), true);
    for (const value of ["1", "2", "3", "", ["1"]]) {
      assert.equal(showsSplash(value), false, JSON.stringify(value));
    }
  });

  it("Next goes to the following screen's address", () => {
    assert.equal(introStepPath(2), "/intro?step=2");
    assert.equal(introStepPath(3), "/intro?step=3");
  });
});

describe("where the intro sends a visitor", () => {
  it("only to the front page, sign-up, sign-in or join", () => {
    assert.deepEqual(INTRO_DESTINATIONS, { front: "/", sign_up: "/sign-up", sign_in: "/sign-in", join: "/join" });
    assert.equal(readIntroDestination("front"), "/");
    assert.equal(readIntroDestination("sign_up"), "/sign-up");
    assert.equal(readIntroDestination("sign_in"), "/sign-in");
    assert.equal(readIntroDestination("join"), "/join");
  });

  it("anything else goes to sign-up, never to an address of the form's choosing", () => {
    for (const value of [null, undefined, "", "/", "/app", "https://example.com", "//example.com", "SIGN_IN", "FRONT", ["join"], 3]) {
      assert.equal(readIntroDestination(value), "/sign-up", JSON.stringify(value));
    }
  });
});

describe("the intro cookie", () => {
  it("is its own cookie, holding only 1", () => {
    assert.equal(INTRO_COOKIE_NAME, "familyfi_intro_seen");
    assert.notEqual(INTRO_COOKIE_NAME, SESSION_COOKIE_NAME);
    assert.equal(INTRO_COOKIE_VALUE, "1");
  });

  it("is HttpOnly, SameSite lax, whole site, one year, Secure on the live site only", () => {
    assert.deepEqual(introCookieOptions(true), { httpOnly: true, sameSite: "lax", path: "/", maxAge: 31536000, secure: true });
    assert.equal(introCookieOptions(false).secure, false);
  });

  it("counts as seen only for exactly 1", () => {
    assert.equal(hasSeenIntro("1"), true);
    for (const value of [undefined, "", "0", "true", " 1", 1]) {
      assert.equal(hasSeenIntro(value), false, JSON.stringify(value));
    }
  });
});

describe("the approved wording", () => {
  it("the splash, the controls and the step label read aloud for the dots", () => {
    assert.equal(INTRO_TEXT.name, "FamilyFi");
    assert.equal(INTRO_TEXT.tagline, "Family money, planned together.");
    assert.equal(INTRO_TEXT.next, "Next");
    assert.equal(INTRO_TEXT.skip, "Skip");
    assert.equal(INTRO_TEXT.back, "Back");
    assert.equal(INTRO_TEXT.stepLabel(1), "Screen 1 of 3");
    assert.equal(INTRO_TEXT.stepLabel(3), "Screen 3 of 3");
  });

  it("the three screens", () => {
    assert.deepEqual(INTRO_TEXT.screens, {
      1: {
        title: "One wallet for the two of you",
        lines: ["Send money into a shared family wallet.", "Then put it into labelled pots like Rent, School fees and Groceries."],
      },
      2: { title: "Plan it together", lines: ["Invite your partner with a one-time code.", "You both see every naira, and who moved it."] },
      3: {
        title: "This is a test environment",
        lines: ["Built by Tobi Ogunkoya to show her banking and fintech skills as a Product Manager."],
      },
    });
  });

  it("the last screen: the sandbox note and one button, Test the App", () => {
    assert.equal(INTRO_TEXT.sandboxNote, "Kindly note that no real money moves here, as this is a sandbox project.");
    assert.equal(INTRO_TEXT.testApp, "Test the App");
  });

  it("the front page, where Test the App leads, offers the three ways in", () => {
    const front = read("app/page.tsx");
    for (const label of ["Create your household", "Sign in", "I have an invite code"]) {
      assert.ok(front.includes(label), label);
    }
  });
});

describe("the intro's source files", () => {
  const INTRO_FILES = readdirSync(new URL("../app/intro/", import.meta.url)).map((name) => `app/intro/${name}`);
  const page = read("app/intro/page.tsx");
  const action = read("app/intro/actions.ts");
  const css = read("app/intro/page.module.css");
  const front = read("app/page.tsx");

  it("finds exactly the intro's files", () => {
    assert.deepEqual(INTRO_FILES.sort(), ["app/intro/actions.ts", "app/intro/illustrations.tsx", "app/intro/page.module.css", "app/intro/page.tsx"]);
  });

  it("the page waits for a visit, sends a signed-in visitor home, and redirects outside any try block", () => {
    const body = code(page);
    assert.ok(body.indexOf("await connection()") < body.indexOf("getSession()"));
    assert.match(body, /if \(\(await getSession\(\)\) !== null\) \{\s+redirect\("\/app"\);/);
    assert.ok(!/\btry\b/.test(body));
  });

  it("the page shows only approved text: every visible string comes from INTRO_TEXT", () => {
    const body = code(page);
    const between = [...body.matchAll(/>([^<>{}();=]*[A-Za-z][^<>{}();=]*)<\//g)].map((m) => m[1].trim());
    assert.deepEqual(between, []);
  });

  it("Skip sends sign_up and Test the App sends front; Next and Back are plain links", () => {
    const words = [...page.matchAll(/(?:name="to" )?value="([a-z_]+)"/g)].map((m) => m[1]).sort();
    assert.deepEqual(words, ["front", "sign_up"]);
    assert.match(page, /<a href=\{introStepPath\(step === 2 \? 1 : 2\)\} className=\{styles\.back\}>/);
    assert.match(page, /<a href=\{introStepPath\(step === 1 \? 2 : 3\)\} className=\{styles\.primary\}>/);
    assert.equal((page.match(/action=\{finishIntroAction\}/g) ?? []).length, 2);
  });

  it("the action sets only the intro cookie, then redirects to readIntroDestination's address", () => {
    const body = code(action);
    assert.match(action, /^"use server";/);
    assert.match(body, /const destination = readIntroDestination\(formData\.get\("to"\)\);/);
    assert.match(body, /cookieStore\.set\(INTRO_COOKIE_NAME, INTRO_COOKIE_VALUE, introCookieOptions\(process\.env\.NODE_ENV === "production"\)\);/);
    assert.equal((body.match(/cookieStore\.set\(/g) ?? []).length, 1);
    assert.match(body, /redirect\(destination\);\s*\}\s*$/);
    assert.ok(!/\btry\b/.test(body));
  });

  it("the intro imports no sign-up, sign-in, join, identity, money or database code", () => {
    for (const source of [page, action, read("app/intro/illustrations.tsx"), read("lib/intro-core.ts"), read("lib/intro-cookie.ts")]) {
      const imports = [...source.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
      for (const path of imports) {
        assert.ok(
          ["next", "next/image", "next/server", "next/navigation", "next/headers", "../../lib/intro-core", "../../lib/intro-cookie", "../../lib/session", "../info-note", "./actions", "./illustrations", "./page.module.css"].includes(path) ||
            /^\.\.\/\.\.\/public\/illustrations\/onboarding-[123]\.png$/.test(path),
          path,
        );
      }
    }
    assert.ok(!/getSession/.test(action));
  });

  it("sign-up, sign-in and join take nothing from the intro", () => {
    for (const folder of ["sign-up", "sign-in", "join"]) {
      for (const name of readdirSync(new URL(`../app/${folder}/`, import.meta.url))) {
        assert.ok(!/intro/i.test(read(`app/${folder}/${name}`)), `app/${folder}/${name}`);
      }
    }
  });

  it("the front page decides before it shows anything, and redirects outside any try block", () => {
    const body = code(front);
    assert.ok(body.indexOf("await connection()") < body.indexOf("getSession()"));
    assert.match(body, /if \(route === "app"\) \{\s+redirect\("\/app"\);\s+\}/);
    assert.match(body, /if \(route === "intro"\) \{\s+redirect\("\/intro"\);\s+\}/);
    assert.ok(body.indexOf('redirect("/intro")') < body.indexOf("<div"));
    assert.ok(!/\btry\b/.test(body));
  });

  it("the styles use only the palette's variables, keep 52 px targets and a 480 px column, and respect reduced motion", () => {
    assert.ok(!/#[0-9a-f]{3,6}\b|rgb\(/i.test(code(css)), "a colour outside the palette variables");
    assert.match(css, /max-width: 480px;/);
    assert.match(css, /min-height: 52px;/);
    assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s+\.splash \{\s+display: none;/);
    assert.match(css, /pointer-events: none;/);
  });

  it("green is never a text colour here: the card sheet is white but the top is the page", () => {
    assert.ok(!/(^|[^-])color: var\(--ff-primary\)/m.test(css));
  });

  it("each screen has its illustration, with the approved words for screen readers, and pagination dots", () => {
    const drawings = read("app/intro/illustrations.tsx");
    assert.ok(!/#[0-9a-f]{3,6}\b|rgb\(/i.test(drawings));
    assert.ok(!/<svg /.test(drawings));
    for (const [n, alt] of [
      [1, "A couple with their shared wallet and the Rent, School fees and Groceries pots"],
      [2, "A couple joining the same household with an invite code"],
      [3, "A laptop marked Test Environment, with a security shield"],
    ] as const) {
      assert.ok(drawings.includes(`${n}: { src: onboarding${n}, alt: "${alt}" }`), String(n));
    }
    assert.match(drawings, /<Image src=\{src\} alt=\{alt\}/);
    assert.match(page, /<IntroIllustration step=\{step\} \/>/);
    assert.match(page, /<ol className=\{styles\.dots\} aria-label=\{INTRO_TEXT\.stepLabel\(step\)\}>/);
    assert.match(css, /\.dotCurrent \{[^}]*background: var\(--ff-primary\);/);
  });

  it("no console calls, no forbidden words, no em dashes", () => {
    for (const path of [...INTRO_FILES, "app/page.tsx", "lib/intro-core.ts", "lib/intro-cookie.ts"]) {
      const source = read(path);
      assert.ok(!/console\s*\./.test(source), `${path}: console call`);
      assert.ok(!new RegExp("fa" + "ke|de" + "mo", "i").test(source), `${path}: forbidden word`);
      assert.ok(!source.includes("—"), `${path}: em dash`);
    }
  });
});
