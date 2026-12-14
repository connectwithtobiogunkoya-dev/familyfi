// Tests for History (lib/history-core.ts) and source checks for UI batch
// A2: centred sign-in and success, Credits wording, the Card rings and
// Request button, and Home's hero rows.
//
// Run with: npm test

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { HISTORY_LINE_LIMIT, mergeHistory } from "./history-core.ts";
import { initials } from "./home-core.ts";
import type { StatementLine } from "./statement.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

function line(description: string, createdAt: string, amount = "100"): StatementLine {
  return { description, created_at: createdAt, amount_kobo: amount, balance_after_kobo: "0" };
}

describe("mergeHistory", () => {
  it("puts every account's lines in one list, newest first, each with its account", () => {
    const merged = mergeHistory([
      { accountName: "Family Wallet", lines: [line("w2", "2026-12-10T10:00:00+00:00"), line("w1", "2026-12-01T10:00:00+00:00")] },
      { accountName: "Rent", lines: [line("r1", "2026-12-05T10:00:00+00:00")] },
    ]);
    assert.deepEqual(
      merged.map((entry) => [entry.accountName, entry.description]),
      [
        ["Family Wallet", "w2"],
        ["Rent", "r1"],
        ["Family Wallet", "w1"],
      ],
    );
  });

  it("compares real moments, not text, across time zones", () => {
    const merged = mergeHistory([
      { accountName: "A", lines: [line("earlier", "2026-12-10T10:00:00+01:00")] },
      { accountName: "B", lines: [line("later", "2026-12-10T09:30:00+00:00")] },
    ]);
    assert.deepEqual(merged.map((entry) => entry.description), ["later", "earlier"]);
  });

  it("keeps the incoming order for lines saved at the same moment, and puts unreadable times last", () => {
    const merged = mergeHistory([
      { accountName: "Family Wallet", lines: [line("out", "2026-12-10T10:00:00+00:00", "-100"), line("odd", "not a time")] },
      { accountName: "Rent", lines: [line("in", "2026-12-10T10:00:00+00:00")] },
    ]);
    assert.deepEqual(merged.map((entry) => entry.description), ["out", "in", "odd"]);
  });

  it("shows at most the limit, and nothing for no accounts", () => {
    const many = Array.from({ length: 80 }, (_, index) => line(`l${index}`, new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString()));
    assert.equal(mergeHistory([{ accountName: "Rent", lines: many }]).length, HISTORY_LINE_LIMIT);
    assert.equal(HISTORY_LINE_LIMIT, 50);
    assert.deepEqual(mergeHistory([]), []);
  });
});

describe("the History page", () => {
  const page = read("app/app/history/page.tsx");

  it("uses only the existing reads, for the session's household", () => {
    assert.match(page, /const person = await requirePin\(\);/);
    assert.match(page, /getHouseholdBalances\(person\.householdId\)/);
    assert.match(page, /getAccountStatement\(person\.householdId, account\.account_id\)/);
    assert.doesNotMatch(page, /\.rpc\(|from\("|searchParams/);
  });

  it("has a Back button and the approved load-failed sentence", () => {
    assert.match(page, /<BackButton \/>/);
    assert.match(page, /We could not load this right now\. Please try again\./);
  });
});

describe("Home's hero rows", () => {
  it("initials: first and last words, in capitals", () => {
    assert.equal(initials("Ada Okafor"), "AO");
    assert.equal(initials("  ada  ngozi okafor "), "AO");
    assert.equal(initials("Ada"), "A");
    assert.equal(initials(""), "?");
    assert.equal(initials(null), "?");
  });

  it("the avatars sit beside the bell, with a + circle to Household when alone", () => {
    const home = read("app/app/page.tsx");
    assert.match(home, /<MemberAvatars members=\{members\} \/>[\s\S]*<NotificationsBell notifications=\{notifications\} \/>/);
    const avatars = read("app/app/member-avatars.tsx");
    assert.match(avatars, /members\.length === 1/);
    assert.match(avatars, /href="\/app\/household"/);
  });

  it("the eye is at the far right of the balance, copy shows Copied, History is an outline pill", () => {
    const hero = read("app/app/hero-balance.tsx");
    assert.match(hero, /navigator\.clipboard\.writeText\(accountNumber\)/);
    assert.match(hero, /copied \? "Copied" : ""/);
    assert.match(hero, /href="\/app\/history"/);
    const css = read("app/app/page.module.css");
    assert.match(css, /\.heroRow \{[^}]*justify-content: space-between;/);
    assert.match(css, /\.historyPill \{[^}]*border: 1\.5px solid var\(--ff-on-primary\);[^}]*border-radius: 999px;/);
    assert.doesNotMatch(css.match(/\.historyPill \{[^}]*\}/)?.[0] ?? "", /background/);
  });
});

describe("UI batch A2 elsewhere", () => {
  it("sign-in and the success screen centre their sheet across and down", () => {
    for (const path of ["app/sign-in/page", "app/welcome/page"]) {
      assert.match(read(`${path}.tsx`), /<div className=\{styles\.page\}>\s*<div className=\{styles\.screen\}>/);
      assert.match(read(`${path}.module.css`), /\.page \{[^}]*justify-content: center;[^}]*min-height: calc\(100dvh - 48px\);/);
    }
  });

  it("Credits reads Locked for now.", () => {
    assert.match(read("app/app/credits/page.tsx"), /status="Locked for now\."/);
  });

  it("Card: two fainter rings behind the button, and Request shows only a sentence", () => {
    const css = read("app/app/card/page.module.css");
    assert.match(css, /\.rings::before \{[^}]*opacity: 0\.18;/);
    assert.match(css, /\.rings::after \{[^}]*opacity: 0\.08;/);
    const offers = read("app/app/card/card-offers.tsx");
    assert.match(offers, /onClick=\{\(\) => setRequested\(true\)\}/);
    assert.match(offers, /"Card requests open soon\."/);
    assert.doesNotMatch(offers, /fetch\(|action=/);
  });
});
