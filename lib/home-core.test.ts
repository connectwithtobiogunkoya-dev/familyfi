// Tests for Home's hero card: the greeting and the household total.
//
// Run with: npm test

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { greeting, householdTotal, potPurpose, potShare, potShareLabel, purposePotName } from "./home-core.ts";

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

  it("greets with the session's name above the card; the gradient card shows the wallet's balance largest and the total as a small line", () => {
    assert.match(home, /\{greeting\(person\.fullName\)\}/);
    assert.match(home, /householdTotal\(balances\)/);
    assert.match(css, /\.hero \{[^}]*background: var\(--ff-gradient\);/);
    assert.match(css, /\.balance \{[^}]*font-size: var\(--ff-text-balance\);/);
    assert.match(css, /\.totalLine \{[^}]*font-size: var\(--ff-text-small\);/);
    assert.ok(home.indexOf("<header className={styles.topBar}>") < home.indexOf("<section className={styles.hero}"));
    const hero = read("app/app/hero-balance.tsx");
    assert.match(hero, /Household total <strong className=\{styles\.totalAmount\}>\{hidden \? HIDDEN : total\}<\/strong>/);
    assert.match(hero, /<p className=\{styles\.walletHint\}>Your shared household balance<\/p>/);
    assert.match(hero, /· FamilyFi \(test\)/);
  });

  it("the eye hides both amounts and says what it will do; the bell opens its list, or No notifications yet.", () => {
    const hero = read("app/app/hero-balance.tsx");
    assert.match(hero, /^"use client";/);
    assert.match(hero, /aria-pressed=\{hidden\}/);
    assert.match(hero, /aria-label=\{hidden \? "Show balance" : "Hide balance"\}/);
    assert.match(hero, /\{hidden \? HIDDEN : walletAmount\}/);
    const bell = read("app/app/notifications-bell.tsx");
    assert.match(bell, /aria-expanded=\{open\}/);
    assert.match(bell, /\{NOTIFY_TEXT\.empty\}/);
    assert.match(read("lib/notifications-core.ts"), /empty: "No notifications yet\.",/);
  });

  it("the wallet number is read after the session, through the person's own profile", () => {
    assert.ok(home.indexOf("await requireSession()") < home.indexOf("getProfile(person.customerId)"));
  });

  it("the pots are white cards under Your household pots, two per row with an odd last one full width, each with its pot's icon", () => {
    assert.match(home, /<h2 id="pots-title" className=\{styles\.sectionTitle\}>\s*Your household pots\s*<\/h2>/);
    assert.match(css, /\.pots \{[^}]*grid-template-columns: repeat\(2, 1fr\);/);
    assert.match(css, /\.pots > li:last-child:nth-child\(odd\) \{\s*grid-column: 1 \/ -1;\s*\}/);
    assert.match(css, /\.pot \{[^}]*border-radius: 20px;[^}]*background: var\(--ff-card\);[^}]*box-shadow: var\(--ff-shadow\);/);
    assert.match(home, /pots\.map\(/);
    assert.match(home, /purpose === null \? <HomeIcon name="pot" \/> : <PayIcon tile=\{purpose\} \/>/);
  });

  it("each pot shows its share of the household total: a bar, a percent, and a sentence for screen readers", () => {
    assert.match(home, /const share = potShare\(pot\.balanceKobo, totalKobo\);/);
    assert.match(home, /style=\{\{ width: `\$\{share\}%` \}\}/);
    assert.match(home, /<span className=\{styles\.srOnly\}>\{potShareLabel\(share\)\}<\/span>/);
    for (const [tone, colour] of [["rent", "blue-deep"], ["school_fees", "violet"], ["groceries", "primary"]]) {
      assert.match(css, new RegExp(`\\.${tone} \\.potBar \\{\\s*background: var\\(--ff-${colour}\\);`), tone);
    }
  });

  it("the three actions are tiles in pale mint, lavender and blue, each with a short line", () => {
    assert.match(css, /\.tileAdd \{\s*background: var\(--ff-tint\);/);
    assert.match(css, /\.tileSend \{\s*background: var\(--ff-lavender-tint\);/);
    assert.match(css, /\.tileMove \{\s*background: var\(--ff-blue-tint\);/);
    for (const [title, hint] of [["Add money", "Bring money in"], ["Send", "Send money out"], ["Move", "Between your pots"]]) {
      assert.ok(home.includes(`title: "${title}", hint: "${hint}"`), title);
    }
  });

  it("the invite card: the couple, the two sentences, then a teal Invite your spouse button to Household", () => {
    assert.match(home, /<Image src=\{couple\} alt="A couple smiling at a phone together"/);
    assert.match(home, /Invite your spouse to manage your household finances together\./);
    assert.match(home, /<a href="\/app\/household" className=\{styles\.inviteButton\}>\s*<HomeIcon name="invite" \/>\s*Invite your spouse\s*<\/a>/);
    assert.match(css, /\.inviteButton \{[^}]*background: var\(--ff-primary-deep\);[^}]*color: var\(--ff-on-primary\);/);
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

describe("a pot's share of the household total", () => {
  it("is a whole percent of the total, worked out in kobo and rounded half up", () => {
    assert.equal(potShare("1500000", BigInt(3000000)), 50);
    assert.equal(potShare("1000000", BigInt(4000000)), 25);
    assert.equal(potShare("1", BigInt(3)), 33);
    assert.equal(potShare("2", BigInt(3)), 67);
    assert.equal(potShare("1", BigInt(200)), 1);
    assert.equal(potShare("1", BigInt(201)), 0);
    assert.equal(potShare("10", BigInt(10)), 100);
  });

  it("gives 0 for a zero, unknown or negative total, a zero or negative balance, or a balance that is not whole kobo", () => {
    assert.equal(potShare("0", BigInt(0)), 0);
    assert.equal(potShare("500", BigInt(0)), 0);
    assert.equal(potShare("500", null), 0);
    assert.equal(potShare("500", BigInt(-10)), 0);
    assert.equal(potShare("-5", BigInt(100)), 0);
    for (const odd of ["1.5", "", "abc", "1e3"]) {
      assert.equal(potShare(odd, BigInt(100)), 0, odd);
    }
  });

  it("never goes over 100", () => {
    assert.equal(potShare("500", BigInt(100)), 100);
  });

  it("reads aloud as the approved sentence", () => {
    assert.equal(potShareLabel(50), "50% of the household total");
  });
});
