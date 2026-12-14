// Source checks for the new look (teal palette, white cards, pill
// buttons): no outlined cards, only input boxes keep an outline, and
// every primary button is a full-width green pill.
//
// Run with: npm test

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// Every rule in a CSS file, as [selector, body].
function rules(css: string): [string, string][] {
  const found: [string, string][] = [];
  for (const match of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    found.push([match[1].trim(), match[2]]);
  }
  return found;
}

const STEP_3 = [
  "app/app/add-money/page.module.css",
  "app/app/add-money/return/page.module.css",
  "app/app/move-money/page.module.css",
  "app/app/accounts/[id]/page.module.css",
  "app/app/profile/page.module.css",
  "app/app/profile/sign-out-button.module.css",
  "app/app/household/page.module.css",
];

const SIGNED_IN = [...STEP_3, "app/app/page.module.css", "app/app/pay/page.module.css", "app/app/pay/send/page.module.css", "app/app/coming-soon.module.css"];

describe("the new look on the signed-in screens", () => {
  for (const path of SIGNED_IN) {
    it(`${path}: only input boxes have an outline; cards have 20 px corners and a soft shadow`, () => {
      for (const [selector, body] of rules(read(path))) {
        const outline = body.match(/(?:^|\n)\s*border: ([^;]+);/);
        // The two white outlines the order asked for on Home's hero card:
        // the History pill and the "+" invite circle.
        const askedFor = path === "app/app/page.module.css" && /^\.(historyPill|avatarInvite)$/.test(selector);
        if (outline !== null && !/^(none|0)$/.test(outline[1]) && !askedFor) {
          assert.equal(outline[1], "1.5px solid var(--ff-line)", `${selector} has an outline`);
          assert.match(selector, /input|select|lookup/, `${selector} is not an input box`);
        }
        if (/background: var\(--ff-card\)/.test(body) && /box-shadow/.test(body)) {
          assert.match(body, /border-radius: (16px|20px|50%);/, selector);
        }
      }
    });
  }

  for (const path of [...STEP_3, "app/app/pay/send/page.module.css"]) {
    it(`${path}: green buttons are full-width pills`, () => {
      const all = rules(read(path));
      for (const [selector, body] of all) {
        if (/background: var\(--ff-primary\);/.test(body)) {
          // Its own rule and any shared rule that names it (".button, .secondary").
          const combined = all
            .filter(([other]) => other.split(",").map((part) => part.trim()).includes(selector))
            .map(([, otherBody]) => otherBody)
            .join("\n");
          assert.match(combined, /border-radius: 999px;/, selector);
          assert.match(combined, /color: var\(--ff-on-primary\);/, selector);
          assert.match(combined, /width: 100%;/, selector);
        }
      }
    });
  }

  it("the dark cards (wallet, invite code) use the deep teal gradient", () => {
    assert.match(read("app/app/add-money/page.module.css"), /\.wallet \{[^}]*background: var\(--ff-gradient\);/);
    assert.match(read("app/app/move-money/page.module.css"), /\.walletRow \{[^}]*background: var\(--ff-gradient\);/);
    assert.match(read("app/app/household/page.module.css"), /\.codeCard \{[^}]*background: var\(--ff-gradient\);/);
  });

  it("errors are danger text on a white card, not an outlined box", () => {
    for (const path of ["app/app/add-money/page.module.css", "app/app/move-money/page.module.css", "app/app/household/page.module.css"]) {
      assert.match(read(path), /\.error \{[^}]*background: var\(--ff-card\);[^}]*color: var\(--ff-danger\);/, path);
    }
  });
});

describe("the new look before signing in (splash, intro, auth, front page)", () => {
  const SHEETS = [
    "app/page.module.css",
    "app/sign-in/page.module.css",
    "app/sign-up/page.module.css",
    "app/welcome/page.module.css",
    "app/intro/page.module.css",
  ];

  for (const path of SHEETS) {
    it(`${path}: a white card sheet on a deep teal gradient top, in FamilyFi's typeface`, () => {
      const css = read(path);
      assert.match(css, /\.screen \{[^}]*border-radius: 24px;[^}]*background: var\(--ff-card\);[^}]*box-shadow: var\(--ff-shadow-raised\);[^}]*font-family: var\(--ff-font\), system-ui, sans-serif;/);
      assert.match(css, /background: var\(--ff-gradient\) top \/ 100% 240px no-repeat, var\(--ff-page\);/);
      assert.match(css, /\.screen :where\(input, select, button, textarea\) \{\s*font-family: inherit;\s*\}/);
    });
  }

  it("the splash is the deep teal gradient with white text and a mint dot", () => {
    const css = read("app/intro/page.module.css");
    assert.match(css, /\.splash \{[^}]*background: var\(--ff-gradient\);[^}]*color: var\(--ff-on-primary\);/);
    assert.match(css, /\.splashAccent \{[^}]*background: var\(--ff-tint\);/);
  });

  it("the green buttons are full-width pills on every one of these screens", () => {
    for (const path of SHEETS) {
      const all = rules(read(path));
      for (const [selector, body] of all) {
        // The chosen Husband or Wife box is a choice tile, not a button.
        if (/background: var\(--ff-primary\);/.test(body) && selector !== ".roleChosen") {
          const combined = all
            .filter(([other]) => other.split(",").map((part) => part.trim()).includes(selector))
            .map(([, otherBody]) => otherBody)
            .join("\n");
          // Only a button is at least 52 px tall; the intro's small accent bar is not one.
          if (!/min-height: 52px;/.test(combined)) {
            continue;
          }
          assert.match(combined, /border-radius: 999px;/, `${path} ${selector}`);
          assert.match(combined, /color: var\(--ff-on-primary\);/, `${path} ${selector}`);
        }
      }
    }
  });

  it("the sign-in code box keeps its monospace font (the :where rule is weaker)", () => {
    assert.match(read("app/sign-in/page.module.css"), /\.input \{[^}]*font-family: ui-monospace/);
  });
});

describe("the simulated identity check is labelled on sign-up and Join", () => {
  it("the shared fields say it right before NIN and BVN", () => {
    const source = read("app/sign-up/identity-fields.tsx");
    const note = source.indexOf("Identity check (simulated). Use test numbers only, never your real NIN or BVN.");
    assert.ok(note > 0);
    assert.ok(note < source.indexOf('htmlFor="nin"'));
  });

  it("Profile still shows the access code with its copy button", () => {
    assert.match(read("app/app/profile/page.tsx"), /<AccessCode code=/);
  });
});
