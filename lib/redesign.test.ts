// Tests for the redesign's screens after Home: the money screens, the
// other signed-in tabs, and the screens before signing in. Colours are
// checked in lib/brand.test.ts and Home in lib/home-core.test.ts.
//
// Run with: npm test

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const MONEY_SCREENS = [
  "app/app/history/page.module.css",
  "app/app/accounts/[id]/page.module.css",
  "app/app/add-money/page.module.css",
  "app/app/add-money/return/page.module.css",
  "app/app/move-money/page.module.css",
  "app/app/pay/page.module.css",
  "app/app/pay/send/page.module.css",
  "app/app/pay/receipt/[transactionId]/page.module.css",
];

describe("the money screens", () => {
  for (const path of MONEY_SCREENS) {
    it(`${path}: text sizes come from the type scale`, () => {
      const sizes = [...read(path).matchAll(/font-size: ([^;]+);/g)].map((match) => match[1]);
      assert.ok(sizes.length > 0);
      for (const size of sizes) {
        // The large amounts keep their own size; everything else is on the scale.
        assert.ok(/^var\(--ff-text-[a-z]+\)$/.test(size) || /^(2|2\.25|1\.5)rem$/.test(size), `${size}`);
      }
    });
  }

  it("History and statements: money in is emerald, money out is ink, and the word says which", () => {
    for (const path of ["app/app/history/page.module.css", "app/app/accounts/[id]/page.module.css"]) {
      const css = read(path);
      assert.match(css, /\.directionIn \{\s*color: var\(--ff-primary\);\s*\}/, path);
      assert.match(css, /\.directionOut \{\s*color: var\(--ff-ink\);\s*\}/, path);
    }
  });

  it("the Hearth Pay checkout keeps its own look: no FamilyFi variables", () => {
    assert.doesNotMatch(read("app/gateway/checkout/[token]/page.module.css"), /var\(--ff-/);
  });
});

describe("Invest, Card, Credits, Profile and Household", () => {
  const SHEETS = [
    "app/app/coming-soon.module.css",
    "app/app/card/page.module.css",
    "app/app/profile/page.module.css",
    "app/app/profile/sign-out-button.module.css",
    "app/app/household/page.module.css",
  ];

  for (const path of SHEETS) {
    it(`${path}: text sizes come from the type scale`, () => {
      for (const match of read(path).matchAll(/font-size: ([^;]+);/g)) {
        // The invite code keeps its own large size.
        assert.ok(/^var\(--ff-text-[a-z]+\)$/.test(match[1]) || match[1] === "1.75rem", match[1]);
      }
    });
  }

  it("the virtual cards are violet and deep blue, with white text", () => {
    const css = read("app/app/card/page.module.css");
    assert.match(css, /\.virtualCredit \{\s*background: var\(--ff-violet\);\s*\}/);
    assert.match(css, /\.virtualDebit \{\s*background: var\(--ff-blue-deep\);\s*\}/);
  });

  it("Profile and Household rows are split by the divider colour, as in History", () => {
    for (const path of ["app/app/profile/page.module.css", "app/app/household/page.module.css"]) {
      assert.match(read(path), /border-top: 1px solid var\(--ff-divider\);/, path);
      assert.doesNotMatch(read(path), /border-top: 1px solid var\(--ff-page\);/, path);
    }
  });
});

describe("the intro and the screens before signing in", () => {
  const SHEETS = [
    "app/page.module.css",
    "app/intro/page.module.css",
    "app/sign-in/page.module.css",
    "app/sign-up/page.module.css",
    "app/set-pin/page.module.css",
    "app/welcome/page.module.css",
  ];

  for (const path of SHEETS) {
    it(`${path}: text sizes come from the type scale`, () => {
      for (const match of read(path).matchAll(/font-size: ([^;]+);/g)) {
        // The splash name, the step titles and the access code keep their own large sizes.
        assert.ok(/^var\(--ff-text-[a-z]+\)$/.test(match[1]) || /^(1\.75|2|2\.5)rem$/.test(match[1]), match[1]);
      }
    });
  }

  it("the four illustrations are 900 px wide and under 500 KB each", () => {
    for (const name of ["couple", "onboarding-1", "onboarding-2", "onboarding-3"]) {
      const bytes = readFileSync(new URL(`../public/illustrations/${name}.png`, import.meta.url));
      assert.equal(bytes.readUInt32BE(16), 900, name);
      assert.ok(bytes.length < 500 * 1024, `${name}: ${bytes.length}`);
    }
  });

  it("the intro shows the illustrations through Next's image component, sized for a phone", () => {
    const drawings = read("app/intro/illustrations.tsx");
    assert.match(drawings, /^import Image, \{ type StaticImageData \} from "next\/image";/m);
    assert.match(drawings, /sizes="\(max-width: 480px\) 80vw, 320px"/);
    assert.match(read("app/intro/page.module.css"), /\.picture \{[^}]*max-height: 260px;/);
  });
});
