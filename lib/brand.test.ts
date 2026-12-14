// Tests for FamilyFi's palette, icon, manifest and layout settings
// (splash and onboarding, step 1).
//
// Run with:  npm test

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { describe, it } from "node:test";

import { MANIFEST_ICONS, MANIFEST_ICON_PATH, appManifest } from "./app-manifest-core.ts";
import { MASKABLE_SCALE, brandMark } from "./brand-mark-core.ts";
import { designScaleCss } from "./design-scale.ts";
import { EFFECTS, EFFECTS_DARK, PALETTE, PALETTE_DARK, paletteCss, paletteVariable } from "./palette.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// WCAG 2 contrast ratio between two "#RRGGBB" colours.
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe("the palette", () => {
  it("holds exactly the redesign's colours, with no orange or mustard", () => {
    assert.deepEqual(PALETTE, {
      primaryDeep: "#086B70",
      primary: "#087F70",
      gradientEnd: "#065A5E",
      page: "#F2F6FA",
      card: "#FFFFFF",
      tint: "#E3F5F1",
      ink: "#142B35",
      muted: "#5B6873",
      line: "#7A8791",
      divider: "#E5EBEF",
      danger: "#B42318",
      mint: "#38D6B0",
      lavender: "#B9A5FF",
      lavenderTint: "#EEE9FF",
      violet: "#5B3FD1",
      blue: "#65A9FF",
      blueTint: "#E3EFFF",
      blueDeep: "#1F5FBF",
      onPrimary: "#FFFFFF",
      chartRent: "#257DE0",
      chartSchoolFees: "#F47230",
      chartGroceries: "#00B894",
      chartUtility: "#F2A600",
      chartGiving: "#EE7FAC",
    });
  });

  it("writes the colours and effects as CSS variables", () => {
    const css = paletteCss();
    assert.ok(css.startsWith(":root{--ff-primary-deep:#086B70;--ff-primary:#087F70;--ff-gradient-end:#065A5E;--ff-page:#F2F6FA;"));
    assert.match(css, /--ff-gradient:linear-gradient\(135deg, #087F70 0%, #086B70 55%, #065A5E 100%\);/);
    assert.equal(paletteVariable("primaryDeep"), "--ff-primary-deep");
    assert.equal(paletteVariable("shadowNav"), "--ff-shadow-nav");
    assert.ok(!/secondary|mustard|amber|pink|orange/.test(css));
  });

  it("every text pairing the screens use passes WCAG AA (4.5), in the light and the dark theme", () => {
    const text: [keyof typeof PALETTE, keyof typeof PALETTE][] = [
      ["onPrimary", "primary"], ["onPrimary", "primaryDeep"], ["onPrimary", "gradientEnd"], ["onPrimary", "violet"], ["onPrimary", "blueDeep"],
      ["primary", "card"], ["primary", "page"],
      ["primaryDeep", "card"], ["primaryDeep", "page"], ["primaryDeep", "tint"], ["primaryDeep", "lavenderTint"], ["primaryDeep", "blueTint"],
      ["ink", "card"], ["ink", "page"], ["ink", "tint"], ["ink", "lavenderTint"], ["ink", "blueTint"], ["ink", "divider"],
      ["muted", "card"], ["muted", "page"], ["muted", "tint"], ["muted", "lavenderTint"], ["muted", "blueTint"],
      ["danger", "card"], ["danger", "page"],
      ["violet", "card"], ["violet", "lavenderTint"], ["violet", "divider"],
      ["blueDeep", "card"], ["blueDeep", "blueTint"],
    ];
    for (const [theme, colours] of [["light", PALETTE], ["dark", PALETTE_DARK]] as const) {
      for (const [fore, back] of text) {
        const ratio = contrast(colours[fore], colours[back]);
        assert.ok(ratio >= 4.5, `${theme}: ${fore} on ${back}: ${ratio.toFixed(2)}`);
      }
    }
    assert.equal(contrast(PALETTE.card, PALETTE.primary).toFixed(2), "4.91");
  });

  it("the brief's grey and emerald are too low in places, so the palette works round them", () => {
    assert.ok(contrast("#667580", PALETTE.page) < 4.5);
    assert.ok(contrast(PALETTE.primary, PALETTE.tint) < 4.5);
  });

  it("mint, lavender and blue are too low for text on white, so they are only ever shapes", () => {
    for (const name of ["mint", "lavender", "blue"] as const) {
      assert.ok(contrast(PALETTE[name], PALETTE.card) < 3, name);
    }
    const css = readdirSync(new URL("../app/", import.meta.url), { recursive: true })
      .map(String)
      .filter((path) => path.endsWith(".css") && !path.replace(/\\/g, "/").startsWith("gateway/"));
    assert.ok(css.length > 20);
    for (const path of css) {
      assert.doesNotMatch(read(`app/${path.replace(/\\/g, "/")}`), /(^|[^-])color:\s*var\(--ff-(mint|lavender|blue)\)/m, path);
    }
  });

  it("icons, pot bars, input outlines and focus rings pass 3 to 1 in the dark theme too", () => {
    const d = PALETTE_DARK;
    for (const [fore, back] of [["primaryDeep", "tint"], ["muted", "card"], ["line", "card"], ["line", "page"], ["primaryDeep", "page"], ["tint", "primaryDeep"], ["primary", "divider"], ["violet", "divider"], ["blueDeep", "divider"]] as const) {
      assert.ok(contrast(d[fore], d[back]) >= 3, `${fore} on ${back}`);
    }
  });

  it("icons, pot bars, input outlines and focus rings pass 3 to 1", () => {
    assert.ok(contrast(PALETTE.primaryDeep, PALETTE.tint) >= 3); // the current tab's icon in its pill
    assert.ok(contrast(PALETTE.muted, PALETTE.card) >= 3); // the other tabs' icons
    assert.ok(contrast(PALETTE.line, PALETTE.card) >= 3);
    assert.ok(contrast(PALETTE.line, PALETTE.page) >= 3);
    assert.ok(contrast(PALETTE.primaryDeep, PALETTE.page) >= 3);
    assert.ok(contrast(PALETTE.tint, PALETTE.primaryDeep) >= 3); // the icon's dot
    for (const bar of ["primary", "violet", "blueDeep"] as const) {
      assert.ok(contrast(PALETTE[bar], PALETTE.divider) >= 3, bar);
    }
  });

  it("is the only place a palette colour is written", () => {
    for (const path of ["lib/brand-mark-core.ts", "lib/brand-mark.tsx", "lib/app-manifest-core.ts", "app/manifest.ts", "app/icon.tsx", "app/apple-icon.tsx", "app/manifest-icons/[name]/route.tsx", "app/layout.tsx"]) {
      assert.ok(!/#[0-9a-f]{3,8}\b/i.test(read(path)), path);
    }
  });
});

describe("the icon", () => {
  it("is a white F of three bars and one mint dot on deep teal", () => {
    const mark = brandMark(100);
    assert.equal(mark.background, PALETTE.primaryDeep);
    assert.deepEqual(mark.shapes.map((s) => s.color), [PALETTE.card, PALETTE.card, PALETTE.card, PALETTE.tint]);
    assert.equal(mark.shapes[3].radius, mark.shapes[3].width / 2);
  });

  it("scales to any size", () => {
    const small = brandMark(100);
    const large = brandMark(512);
    assert.equal(large.shapes[0].width, small.shapes[0].width * 5.12);
    assert.equal(large.size, 512);
  });

  it("every shape stays inside the icon", () => {
    for (const size of [32, 180, 192, 512]) {
      for (const shape of brandMark(size).shapes) {
        assert.ok(shape.left >= 0 && shape.top >= 0 && shape.left + shape.width <= size && shape.top + shape.height <= size);
      }
    }
  });

  it("the maskable icon keeps every corner of every shape inside the 80 per cent safe circle", () => {
    const size = 512;
    const centre = size / 2;
    const safeRadius = (size * 0.8) / 2;
    assert.equal(MASKABLE_SCALE, 0.8);
    for (const shape of brandMark(size, { maskable: true }).shapes) {
      for (const [x, y] of [
        [shape.left, shape.top],
        [shape.left + shape.width, shape.top],
        [shape.left, shape.top + shape.height],
        [shape.left + shape.width, shape.top + shape.height],
      ]) {
        assert.ok(Math.hypot(x - centre, y - centre) <= safeRadius, `${x},${y}`);
      }
    }
  });

  it("only the tab icon has its own rounded corners", () => {
    assert.ok(brandMark(32, { rounded: true }).cornerRadius > 0);
    assert.equal(brandMark(180).cornerRadius, 0);
    assert.equal(brandMark(512, { maskable: true }).cornerRadius, 0);
  });
});

describe("the web app manifest", () => {
  it("installs as FamilyFi, starting at /, full screen, in the palette's colours", () => {
    const manifest = appManifest();
    assert.equal(manifest.name, "FamilyFi");
    assert.equal(manifest.short_name, "FamilyFi");
    assert.equal(manifest.description, "A test family finance app. No real money moves.");
    assert.equal(manifest.start_url, "/");
    assert.equal(manifest.display, "standalone");
    assert.equal(manifest.theme_color, PALETTE.primaryDeep);
    assert.equal(manifest.background_color, PALETTE.page);
  });

  it("lists 192 and 512 icons, and a maskable 512", () => {
    assert.deepEqual(appManifest().icons, [
      { src: "/manifest-icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/manifest-icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/manifest-icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ]);
    assert.equal(MANIFEST_ICON_PATH, "/manifest-icons/");
    assert.equal(MANIFEST_ICONS.length, 3);
  });
});

describe("the layout and icon files", () => {
  const layout = read("app/layout.tsx");
  const route = read("app/manifest-icons/[name]/route.tsx");

  it("the layout sets the theme colour and the iPhone home-screen settings, and writes the palette variables", () => {
    assert.match(layout, /themeColor: PALETTE\.primaryDeep,/);
    assert.match(layout, /appleWebApp: \{\s+capable: true,\s+title: "FamilyFi",/);
    assert.match(layout, /<style>\{paletteCss\(\)\}<\/style>/);
  });

  it("the layout keeps its existing look: no new colour on the body or main", () => {
    assert.match(layout, /<body style=\{\{ margin: 0, fontFamily: "system-ui, sans-serif" \}\}>/);
    assert.match(layout, /<main style=\{\{ padding: "24px 16px" \}\}>/);
  });

  it("only the three manifest icons exist, each made at build time", () => {
    assert.match(route, /export const dynamicParams = false;/);
    assert.match(route, /return MANIFEST_ICONS\.map\(\(icon\) => \(\{ name: icon\.name \}\)\);/);
  });

  it("no file uses a font or image download, a forbidden word or an em dash", () => {
    for (const path of ["lib/palette.ts", "lib/brand-mark-core.ts", "lib/brand-mark.tsx", "lib/app-manifest-core.ts", "app/manifest.ts", "app/icon.tsx", "app/apple-icon.tsx", "app/manifest-icons/[name]/route.tsx", "app/layout.tsx"]) {
      const text = read(path);
      assert.ok(!/fetch\(|https?:\/\//.test(text), `${path}: download`);
      assert.ok(!new RegExp("fa" + "ke|de" + "mo", "i").test(text), `${path}: forbidden word`);
      assert.ok(!text.includes("—"), `${path}: em dash`);
    }
  });
});

describe("the restyle: every FamilyFi screen uses the palette (app shell, step D)", () => {
  const ROOT = new URL("../", import.meta.url);

  function files(folder: string): string[] {
    const found: string[] = [];
    for (const entry of readdirSync(new URL(folder, ROOT), { withFileTypes: true })) {
      const path = `${folder}${entry.name}`;
      if (entry.isDirectory()) {
        found.push(...files(`${path}/`));
      } else if (/\.(css|tsx)$/.test(entry.name)) {
        found.push(path);
      }
    }
    return found;
  }

  const SCREENS = files("app/").filter((path) => !path.startsWith("app/gateway/"));

  it("finds the screens", () => {
    assert.ok(SCREENS.includes("app/app/page.module.css"));
    assert.ok(SCREENS.includes("app/sign-up/page.module.css"));
    assert.ok(SCREENS.length > 30);
  });

  for (const path of SCREENS) {
    it(`${path}: no hard-coded colour, and only variables the palette and the scales define`, () => {
      const source = read(path);
      assert.ok(!/#[0-9a-f]{3,8}\b/i.test(source), "hex colour");
      assert.ok(!/rgba?\(|hsla?\(/i.test(source), "rgb or hsl colour");
      const defined = paletteCss() + designScaleCss();
      for (const match of source.matchAll(/var\((--ff-[a-z-]+)\)/g)) {
        assert.ok(match[1] === "--ff-font" || defined.includes(`${match[1]}:`), match[1]);
      }
    });
  }

  it("the payment company's checkout page keeps its own colours", () => {
    const checkout = read("app/gateway/checkout/[token]/page.module.css");
    assert.match(checkout, /#1e3a8a/);
    assert.ok(!/var\(--ff-/.test(checkout));
  });

  it("every FamilyFi screen puts the grey page behind itself", () => {
    for (const path of ["app/app/layout.module.css", "app/welcome/page.module.css", "app/sign-in/page.module.css", "app/sign-up/page.module.css", "app/page.module.css"]) {
      assert.match(read(path), /::before \{\s*content: "";\s*position: fixed;\s*inset: 0;\s*z-index: -1;\s*background:[^;]*var\(--ff-page\)/, path);
    }
    assert.match(read("app/intro/page.module.css"), /var\(--ff-page\)/);
  });

  it("FamilyFi's typeface comes from next/font and only FamilyFi screens use it", () => {
    const layout = read("app/layout.tsx");
    assert.match(layout, /import \{ Plus_Jakarta_Sans \} from "next\/font\/google";/);
    assert.match(layout, /variable: "--ff-font",/);
    assert.match(layout, /<html lang="en" className=\{jakarta\.variable\} data-ff-theme=\{theme\}>/);
    assert.match(read("app/app/layout.module.css"), /font-family: var\(--ff-font\), system-ui, sans-serif;/);
    assert.ok(!/--ff-font/.test(read("app/gateway/checkout/[token]/page.module.css")));
  });
});

describe("the type, spacing and corner scales", () => {
  it("are written once by the root layout, with no colour in them", () => {
    const css = designScaleCss();
    assert.match(css, /--ff-text-balance:2\.5rem;--ff-line-balance:2\.75rem;/);
    assert.match(css, /--ff-text-caption:0\.8125rem;/);
    assert.match(css, /--ff-space-4:16px;/);
    assert.match(css, /--ff-radius-card:20px;--ff-radius-hero:24px;--ff-radius-pill:999px;/);
    assert.ok(!/#[0-9a-f]{3,8}\b|rgba?\(/i.test(css));
    assert.match(read("app/layout.tsx"), /<style>\{designScaleCss\(\)\}<\/style>/);
  });
});
