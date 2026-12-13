// Tests for Home's hero card: the greeting and the household total.
//
// Run with: npm test

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { greeting, householdTotal, potPurpose, purposePotName } from "./home-core.ts";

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

  it("greets with the session's name; the gradient hero shows the wallet's balance large and the total as a small line", () => {
    assert.match(home, /\{greeting\(person\.fullName\)\}/);
    assert.match(home, /householdTotal\(balances\)/);
    assert.match(css, /\.hero \{[^}]*background: var\(--ff-gradient\);/);
    assert.match(css, /\.balance \{[^}]*font-size: 2\.25rem;/);
    assert.match(css, /\.totalLine \{[^}]*font-size: 0\.875rem;/);
    const hero = read("app/app/hero-balance.tsx");
    assert.match(hero, /Household total \{hidden \? HIDDEN : total\}/);
    assert.match(hero, /· FamilyFi \(test\)/);
  });

  it("the eye hides both amounts and says what it will do; the bell opens No notifications yet.", () => {
    const hero = read("app/app/hero-balance.tsx");
    assert.match(hero, /^"use client";/);
    assert.match(hero, /aria-pressed=\{hidden\}/);
    assert.match(hero, /aria-label=\{hidden \? "Show balance" : "Hide balance"\}/);
    assert.match(hero, /\{hidden \? HIDDEN : walletAmount\}/);
    const bell = read("app/app/notifications-bell.tsx");
    assert.match(bell, /aria-expanded=\{open\}/);
    assert.match(bell, /No notifications yet\./);
  });

  it("the wallet number is read after the session, through the person's own profile", () => {
    assert.ok(home.indexOf("await requireSession()") < home.indexOf("getProfile(person.customerId)"));
  });

  it("the pots are white cards, two per row, each with its pot's icon", () => {
    assert.match(css, /\.pots \{[^}]*grid-template-columns: repeat\(2, 1fr\);/);
    assert.match(css, /\.pot \{[^}]*border-radius: 20px;[^}]*background: var\(--ff-card\);[^}]*box-shadow: var\(--ff-shadow\);/);
    assert.match(home, /pots\.map\(/);
    assert.match(home, /purpose === null \? <HomeIcon name="pot" \/> : <PayIcon tile=\{purpose\} \/>/);
  });

  it("the three actions sit on a lighter mint card, each with a short line", () => {
    assert.match(css, /\.actions \{[^}]*background: var\(--ff-tint\);/);
    for (const [title, hint] of [["Add money", "Bring money in"], ["Send", "Send money out"], ["Move", "Between your pots"]]) {
      assert.ok(home.includes(`title: "${title}", hint: "${hint}"`), title);
    }
  });

  it("the banner: the sentence, then a black Invite your spouse button to Household", () => {
    assert.match(home, /<a href="\/app\/household" className=\{styles\.inviteButton\}>\s*Invite your spouse\s*<\/a>/);
    assert.match(css, /\.inviteButton \{[^}]*background: var\(--ff-ink\);[^}]*color: var\(--ff-card\);/);
  });

  it("the actions give way to the paused sentence when money movement is paused", () => {
    assert.match(home, /canMoveMoney \? \(\s*<ul className=\{styles\.tiles\}>/);
    assert.match(home, /<p className=\{styles\.paused\}>\{errorSentence\("writes_off"\)\}<\/p>/);
  });
});

describe("which Pay purpose a pot matches", () => {
  it("Rent, School fees and Groceries match exactly; any other name matches nothing", () => {
    assert.equal(potPurpose("Rent"), "rent");
    assert.equal(potPurpose("School fees"), "school_fees");
    assert.equal(potPurpose("Groceries"), "groceries");
    for (const name of ["rent", "Family Wallet", "School Fees", "toString", "__proto__", ""]) {
      assert.equal(potPurpose(name), null, name);
    }
  });

  it("the other way round, for Send's Pay from", () => {
    assert.equal(purposePotName("rent"), "Rent");
    assert.equal(purposePotName("school_fees"), "School fees");
    assert.equal(purposePotName("groceries"), "Groceries");
    assert.equal(purposePotName("utility"), null);
    assert.equal(purposePotName("giving"), null);
  });
});
