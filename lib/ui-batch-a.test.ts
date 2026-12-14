// Source checks for UI batch A: onboarding, sign-up, the account-created
// screen, Home, Send, the Back button and the Card page.
//
// Run with: npm test

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const code = (text: string) => text.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

describe("sign-up", () => {
  const page = code(read("app/sign-up/page.tsx"));
  const form = code(read("app/sign-up/sign-up-form.tsx"));
  const fields = code(read("app/sign-up/identity-fields.tsx"));

  it("a plain Back to the front page, no test-environment line, no Fill in test details", () => {
    assert.match(page, /<a href="\/" className=\{styles\.back\}>\s*‹ Back\s*<\/a>/);
    assert.ok(!/This is a test environment\. Use test numbers only/.test(page));
    assert.ok(!/Fill in test details|generateTestDetails/.test(form));
  });

  it("First name and Last name are never sent; one hidden full_name sends them joined", () => {
    assert.match(fields, /const fullName = joinFullName\(values\.firstName, values\.lastName\);/);
    assert.match(fields, /<input type="hidden" name="full_name" value=\{fullName\} \/>/);
    assert.match(fields, /id="first_name"\s+data-field="firstName"/);
    assert.match(fields, /id="last_name"\s+data-field="lastName"/);
    assert.ok(!/name="first_name"|name="last_name"/.test(fields));
  });

  it("every typed box has a placeholder, shown in italic muted grey", () => {
    for (const placeholder of ["e.g. Ada", "e.g. Okafor", "11 digits starting with 000"]) {
      assert.ok(fields.includes(`placeholder="${placeholder}"`), placeholder);
    }
    assert.ok(form.includes('placeholder="e.g. The Okafor family"'));
    const css = read("app/sign-up/page.module.css");
    assert.match(css, /\.input::placeholder \{[^}]*font-style: italic;[^}]*color: var\(--ff-muted\);/);
    assert.match(css, /\.termsText \{\s*font-style: italic;/);
  });

  it("checks run on the phone before sending, and stop the send while a problem is left", () => {
    assert.match(form, /onBlur=\{onBlur\} onSubmit=\{onSubmit\}/);
    assert.match(fields, /if \(Object\.keys\(device\)\.length > 0\) \{\s*event\.preventDefault\(\);/);
  });

  it("the button reads Create my account", () => {
    assert.match(read("app/sign-up/submit-button.tsx"), /"Create my account"/);
  });
});

describe("the account-created screen", () => {
  const page = code(read("app/welcome/page.tsx"));
  const css = read("app/welcome/page.module.css");

  it("says Account created successfully, with the sandbox note and one button home", () => {
    assert.match(page, /Account created successfully/);
    assert.match(page, /<InfoNote>\{INTRO_TEXT\.sandboxNote\}<\/InfoNote>/);
    // It opens Home with the guide ("Let me show you around").
    assert.match(page, /<a href=\{GUIDE_START_HREF\} className=\{styles\.button\}>\s*Proceed to home\s*<\/a>/);
    assert.equal((page.match(/<a /g) ?? []).length, 1);
  });

  it("no longer shows the access code, which stays on Profile", () => {
    assert.ok(!/getMyAccessCode|AccessCode/.test(page));
    assert.match(read("app/app/profile/page.tsx"), /<AccessCode code=/);
  });

  it("the tick draws itself, and is still when the phone asks for reduced motion", () => {
    assert.match(css, /@keyframes tick-draw/);
    assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.tickCircle,\s*\.tickMark \{\s*animation: none;/);
    assert.match(css, /\.tickCircle,\s*\.tickMark \{[^}]*stroke-dashoffset: 0;/);
  });
});

describe("the (i) note", () => {
  it("is italic in the muted grey, never faded with opacity", () => {
    const css = read("app/info-note.module.css");
    assert.match(css, /color: var\(--ff-muted\);/);
    assert.match(css, /font-style: italic;/);
    assert.ok(!/opacity/.test(code(css)));
  });
});

describe("the Back button", () => {
  const NON_TAB_PAGES = [
    "app/app/add-money/page.tsx",
    "app/app/add-money/return/page.tsx",
    "app/app/move-money/page.tsx",
    "app/app/accounts/[id]/page.tsx",
    "app/app/household/page.tsx",
    "app/app/pay/page.tsx",
    "app/app/pay/send/page.tsx",
  ];

  for (const path of NON_TAB_PAGES) {
    it(`${path} has the Back button`, () => {
      assert.match(read(path), /<BackButton \/>/);
    });
  }

  it("goes back only to a page on FamilyFi itself, and otherwise Home", () => {
    const button = code(read("app/app/back-button.tsx"));
    assert.match(button, /<a href="\/app" onClick=\{goBack\} className=\{styles\.back\}>\s*‹ Back\s*<\/a>/);
    assert.match(button, /new URL\(document\.referrer\)\.origin === window\.location\.origin/);
    assert.match(button, /event\.preventDefault\(\);\s*window\.history\.back\(\);/);
  });
});

describe("the files this batch added", () => {
  const FILES = [
    "app/info-note.tsx",
    "app/info-note.module.css",
    "app/intro/illustrations.tsx",
    "app/welcome/page.tsx",
    "app/app/hero-balance.tsx",
    "app/app/notifications-bell.tsx",
    "app/app/back-button.tsx",
    "app/app/back-button.module.css",
    "app/app/card/card-offers.tsx",
    "app/app/card/page.tsx",
    "app/app/card/page.module.css",
    "lib/person-form-core.ts",
  ];
  for (const path of FILES) {
    it(`${path}: no console calls, no forbidden words, no em dashes, no hard-coded colours`, () => {
      const source = read(path);
      assert.ok(!/console\s*\./.test(source));
      assert.ok(!new RegExp("fa" + "ke|de" + "mo", "i").test(source));
      assert.ok(!source.includes("—"));
      assert.ok(!/#[0-9a-f]{3,6}\b|rgba?\(/i.test(code(source)));
    });
  }
});
