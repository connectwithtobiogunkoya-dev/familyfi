// Tests for Home's hero card: the greeting and the household total.
//
// Run with: npm test

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { greeting, householdTotal } from "./home-core.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("greeting", () => {
  it("uses the first word of the session's full name", () => {
    assert.equal(greeting("Ada Bello"), "Hello, Ada");
    assert.equal(greeting("  Chinedu   Okeke "), "Hello, Chinedu");
    assert.equal(greeting("Zainab"), "Hello, Zainab");
  });

  it("is just Hello with no usable name", () => {
    for (const value of ["", "   ", null, undefined, 42]) {
      assert.equal(greeting(value), "Hello");
    }
  });
});

describe("householdTotal", () => {
  it("adds the wallet and the pots exactly, in kobo", () => {
    assert.equal(householdTotal([{ balance_kobo: "150000" }, { balance_kobo: "2500" }, { balance_kobo: "0" }]), BigInt(152500));
    assert.equal(householdTotal([{ balance_kobo: "9007199254740993" }, { balance_kobo: "1" }]), BigInt("9007199254740994"));
    assert.equal(householdTotal([]), BigInt(0));
  });

  it("gives null rather than a wrong total for a badly formed balance", () => {
    assert.equal(householdTotal([{ balance_kobo: "12.5" }]), null);
    assert.equal(householdTotal([{ balance_kobo: "" }]), null);
  });
});

describe("the Home page (source checks)", () => {
  const home = read("app/app/page.tsx");
  const css = read("app/app/page.module.css");

  it("greets with the session's name and shows the total in the gradient hero", () => {
    assert.match(home, /\{greeting\(person\.fullName\)\}/);
    assert.match(home, /householdTotal\(balances\)/);
    assert.match(css, /\.hero \{[^}]*background: var\(--ff-gradient\);/);
    assert.match(css, /\.total \{[^}]*font-size: 2\.25rem;/);
  });

  it("the wallet and the pots are white cards with a soft shadow and 20 px corners", () => {
    assert.match(css, /\.account \{[^}]*border-radius: 20px;[^}]*background: var\(--ff-card\);[^}]*box-shadow: var\(--ff-shadow\);/);
    assert.match(home, /\[wallet, \.\.\.pots\]\.map/);
  });

  it("the tiles give way to the paused sentence when money movement is paused", () => {
    assert.match(home, /canMoveMoney \? \(\s*<ul className=\{styles\.tiles\}>/);
    assert.match(home, /<p className=\{styles\.paused\}>\{errorSentence\("writes_off"\)\}<\/p>/);
  });
});
