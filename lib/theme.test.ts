// Tests for Themes: Light, Dark and Match my phone. The palette's
// contrast in both themes is checked in lib/brand.test.ts.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { describe, it } from "node:test";

import { EFFECTS, EFFECTS_DARK, OWN_LOOK_ATTRIBUTE, PALETTE, PALETTE_DARK, paletteCss } from "./palette.ts";
import { SETTINGS_ROWS } from "./settings-screen.ts";
import { DEFAULT_THEME, readTheme, THEME_COOKIE, THEME_TEXT, themeCookieOptions, THEMES } from "./theme-core.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const code = (text: string) => text.replace(/^\s*\/\/.*$/gm, "");

describe("the choices", () => {
  it("are Light, Dark and Match my phone, with the approved words", () => {
    assert.deepEqual(
      THEMES.map((t) => [t.id, t.label]),
      [
        ["light", "Light"],
        ["dark", "Dark"],
        ["system", "Match my phone"],
      ],
    );
    assert.deepEqual(THEME_TEXT, { title: "Themes", legend: "Theme", save: "Save", saved: "Theme saved." });
    assert.equal(DEFAULT_THEME, "system");
  });

  it("anything that is not a choice is Match my phone", () => {
    for (const id of ["light", "dark", "system"]) {
      assert.equal(readTheme(id), id);
    }
    for (const bad of [undefined, null, "", "Dark", "blue", ["dark"]]) {
      assert.equal(readTheme(bad), "system", String(bad));
    }
  });

  it("the cookie lasts a year for the whole site, and scripts cannot read it", () => {
    assert.equal(THEME_COOKIE, "ff_theme");
    assert.deepEqual(themeCookieOptions(), { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 31536000 });
  });

  it("Settings links to Themes", () => {
    assert.deepEqual(
      SETTINGS_ROWS.find((row) => row.label === "Themes"),
      { label: "Themes", href: "/app/settings/themes" },
    );
  });
});

describe("the dark values", () => {
  it("have every name the light ones have", () => {
    assert.deepEqual(Object.keys(PALETTE_DARK), Object.keys(PALETTE));
    assert.deepEqual(Object.keys(EFFECTS_DARK).sort(), Object.keys(EFFECTS).sort());
  });

  it("apply for Dark, or for Match my phone when the phone asks, never on a page with its own look", () => {
    const css = paletteCss();
    assert.ok(css.startsWith(":root{--ff-primary-deep:#086B70;"));
    assert.ok(css.includes(`html:not(:has([${OWN_LOOK_ATTRIBUTE}]))[data-ff-theme="dark"]{--ff-primary-deep:#7FD8CC;`));
    assert.ok(css.includes(`@media (prefers-color-scheme: dark){html:not(:has([${OWN_LOOK_ATTRIBUTE}]))[data-ff-theme="system"]{--ff-primary-deep:#7FD8CC;`));
    assert.equal((css.match(/color-scheme:dark;background:var\(--ff-page\);color:var\(--ff-ink\);/g) ?? []).length, 2);
    assert.doesNotMatch(css, /data-ff-theme="light"/);
  });
});

describe("applied on the server", () => {
  it("the root layout writes the cookie's theme on <html>", () => {
    const layout = code(read("app/layout.tsx"));
    assert.match(layout, /const theme = readTheme\(\(await cookies\(\)\)\.get\(THEME_COOKIE\)\?\.value\);/);
    assert.match(layout, /<html lang="en" className=\{jakarta\.variable\} data-ff-theme=\{theme\}>/);
    assert.match(layout, /<style>\{paletteCss\(\)\}<\/style>/);
  });

  it("the Hearth Pay checkout and the payment flow page keep their own look", () => {
    const checkout = read("app/gateway/checkout/[token]/page.tsx");
    assert.equal((checkout.match(/<div className=\{styles\.screen\} data-ff-own-look="">/g) ?? []).length, (checkout.match(/className=\{styles\.screen\}/g) ?? []).length);
    const ops = read("app/ops/payments/page.tsx");
    assert.equal((ops.match(/<main className=\{styles\.page\} data-ff-own-look="">/g) ?? []).length, 3);
  });

  it("the page and the action check the session; the action saves only a known theme", () => {
    const page = code(read("app/app/settings/themes/page.tsx"));
    assert.ok(page.indexOf("await requirePin()") < page.indexOf("cookies()"));
    const action = code(read("app/app/settings/themes/actions.ts"));
    assert.match(action, /^"use server";/);
    assert.ok(action.indexOf("await requirePin()") < action.indexOf(".set(THEME_COOKIE"));
    assert.match(action, /\.set\(THEME_COOKIE, readTheme\(form\.get\("theme"\)\), themeCookieOptions\(\)\);\s*refresh\(\);/);
  });
});

describe("colours read from the palette in every theme", () => {
  const css = readdirSync(new URL("../app/", import.meta.url), { recursive: true })
    .map((path) => String(path).replace(/\\/g, "/"))
    .filter((path) => path.endsWith(".css") && !path.startsWith("gateway/") && !path.startsWith("ops/"));

  it("white is never written as text or a ring: on colour it is --ff-on-primary", () => {
    for (const path of css) {
      assert.doesNotMatch(read(`app/${path}`), /(^|[^-])color: var\(--ff-card\)|solid var\(--ff-card\)/m, path);
    }
    assert.doesNotMatch(read("app/app/card/card-offers.tsx"), /fill="var\(--ff-card\)"/);
  });

  it("the page behind a dialog or the guide is dimmed with the scrim", () => {
    assert.match(read("app/app/profile/page.module.css"), /\.dialog::backdrop \{\s*background: var\(--ff-scrim\);\s*\}/);
    assert.match(read("app/app/home-guide.module.css"), /box-shadow: 0 0 0 100vmax var\(--ff-scrim\);/);
    for (const path of css) {
      assert.doesNotMatch(read(`app/${path}`), /background: var\(--ff-ink\)|color-mix/, path);
    }
  });

  it("no em dashes, and no fake or demo", () => {
    for (const path of ["lib/theme-core.ts", "app/app/settings/themes/page.tsx", "app/app/settings/themes/theme-form.tsx", "app/app/settings/themes/actions.ts"]) {
      assert.doesNotMatch(read(path), /—|\bfake\b|\bdemo\b/i, path);
    }
  });
});
