// Tests for the signed-in app's shell: the five tabs, which tab each
// address marks, and source checks on the bar, its icons and the layout.
//
// Run with: npm test

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { TABS, activeTab } from "./nav-core.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("the five tabs", () => {
  it("are Home, Invest, Card, Credits and Profile, in that order, with their addresses (Pay is reached from Home)", () => {
    assert.deepEqual(
      TABS.map((t) => [t.id, t.label, t.href]),
      [
        ["home", "Home", "/app"],
        ["invest", "Invest", "/app/investment"],
        ["card", "Card", "/app/card"],
        ["credits", "Credits", "/app/credits"],
        ["profile", "Profile", "/app/profile"],
      ],
    );
  });
});

describe("activeTab: which tab an address marks", () => {
  const cases: [string | null, string | null][] = [
    ["/app", "home"],
    ["/app/add-money", "home"],
    ["/app/add-money/return", "home"],
    ["/app/move-money", "home"],
    ["/app/accounts/abc", "home"],
    ["/app/pay", "home"],
    ["/app/pay/send", "home"],
    ["/app/pay/confirm", "home"],
    ["/app/investment", "invest"],
    ["/app/card", "card"],
    ["/app/credits", "credits"],
    ["/app/profile", "profile"],
    ["/app/household", "profile"],
    ["/app/payments", "home"],
    ["/app/cardigan", "home"],
    ["/", null],
    ["/sign-in", null],
    ["/apple", null],
    ["/application", null],
    [null, null],
  ];
  for (const [path, tab] of cases) {
    it(`${String(path)} marks ${String(tab)}`, () => {
      assert.equal(activeTab(path), tab);
    });
  }
});

describe("the bar, the icons and the shell (source checks)", () => {
  const nav = read("app/app/bottom-nav.tsx");
  const navCss = read("app/app/bottom-nav.module.css");
  const icons = read("app/app/nav-icons.tsx");
  const layout = read("app/app/layout.tsx");

  it("the bar runs in the browser, reads only the address, and marks the current tab for screen readers", () => {
    assert.match(nav, /^"use client";/);
    assert.match(nav, /usePathname\(\)/);
    assert.match(nav, /aria-current=\{isCurrent \? "page" : undefined\}/);
    assert.match(nav, /aria-label="Main"/);
    assert.ok(!/session|household|supabase|fetch\(|server-only/i.test(nav.replace(/^\/\/.*$/gm, "")));
  });

  it("uses no icon package: the icons are inline SVG, hidden from screen readers", () => {
    for (const source of [nav, icons]) {
      const imports = [...source.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
      for (const name of imports) {
        assert.ok(name.startsWith(".") || name === "react" || name === "next/navigation", name);
      }
    }
    assert.match(icons, /<svg/);
    assert.match(icons, /aria-hidden="true"/);
    for (const tab of TABS) {
      assert.match(icons, new RegExp(`^  ${tab.id}: \\(`, "m"), tab.id);
    }
  });

  it("each tab is at least 64 px tall on a white bar with a soft shadow; icons grey", () => {
    assert.match(navCss, /min-height: 64px;/);
    assert.match(navCss, /\.bar \{[^}]*background: var\(--ff-card\);[^}]*box-shadow: var\(--ff-shadow-nav\);/);
    assert.match(navCss, /\.tab \{[^}]*color: var\(--ff-muted\);/);
    assert.match(navCss, /outline: 3px solid var\(--ff-primary-deep\);/);
  });

  it("the current tab is teal, with a pale mint pill behind its icon and a bold label", () => {
    assert.match(navCss, /\.current \{\s*color: var\(--ff-primary-deep\);\s*\}/);
    assert.match(navCss, /\.current \.pill \{\s*background: var\(--ff-tint\);\s*\}/);
    assert.doesNotMatch(navCss, /::after/);
    assert.match(navCss, /\.current \.label \{\s*font-weight: 700;\s*\}/);
    assert.match(nav, /<span className=\{styles\.pill\}>\s*<NavIcon tab=\{tab\.id\} \/>/);
  });

  it("the shell never reads the session (every page checks it itself)", () => {
    assert.ok(!/requireSession|getSession|cookies\(|household/.test(layout.replace(/^\/\/.*$/gm, "")));
    assert.match(layout, /<BottomNav \/>/);
  });

  it("no colour is written in the shell's files: only palette variables", () => {
    for (const source of [nav, navCss, icons, layout, read("app/app/layout.module.css")]) {
      assert.ok(!/#[0-9a-f]{3,8}\b/i.test(source));
    }
  });
});
