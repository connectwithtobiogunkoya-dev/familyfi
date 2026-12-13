// Tests for FamilyFi's palette, icon, manifest and layout settings
// (splash and onboarding, step 1).
//
// Run with:  npm test

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { describe, it } from "node:test";

import { MANIFEST_ICONS, MANIFEST_ICON_PATH, appManifest } from "./app-manifest-core.ts";
import { MASKABLE_SCALE, brandMark } from "./brand-mark-core.ts";
import { PALETTE, paletteCss, paletteVariable } from "./palette.ts";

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
  it("holds the three approved colours and the working colours (app shell, Tier 1)", () => {
    assert.deepEqual(PALETTE, {
      forest: "#1F4D36",
      beige: "#F3EBDD",
      gold: "#C9A227",
      ink: "#111827",
      muted: "#4B5563",
      surface: "#FFFBF3",
      line: "#6B7B72",
      danger: "#9A3412",
      mint: "#E3EADF",
    });
  });

  it("gives them as CSS variables on :root", () => {
    assert.equal(
      paletteCss(),
      ":root{--ff-forest:#1F4D36;--ff-beige:#F3EBDD;--ff-gold:#C9A227;--ff-ink:#111827;--ff-muted:#4B5563;--ff-surface:#FFFBF3;--ff-line:#6B7B72;--ff-danger:#9A3412;--ff-mint:#E3EADF;}",
    );
    assert.equal(paletteVariable("gold"), "--ff-gold");
  });

  it("every text pairing passes WCAG AA (4.5); borders pass 3", () => {
    const text: [string, string][] = [
      ["ink", "beige"], ["ink", "surface"], ["ink", "mint"],
      ["forest", "beige"], ["forest", "surface"], ["forest", "mint"],
      ["beige", "forest"], ["muted", "beige"], ["muted", "surface"], ["beige", "muted"],
      ["danger", "beige"], ["danger", "surface"],
    ];
    for (const [fore, back] of text) {
      const ratio = contrast(PALETTE[fore as keyof typeof PALETTE], PALETTE[back as keyof typeof PALETTE]);
      assert.ok(ratio >= 4.5, `${fore} on ${back}: ${ratio.toFixed(2)}`);
    }
    assert.ok(contrast(PALETTE.line, PALETTE.beige) >= 3);
    assert.ok(contrast(PALETTE.line, PALETTE.surface) >= 3);
    // The focus rings: forest on beige and surface, beige on the forest bar.
    assert.ok(contrast(PALETTE.forest, PALETTE.beige) >= 3);
    assert.ok(contrast(PALETTE.beige, PALETTE.forest) >= 3);
  });

  it("forest and beige pass WCAG AA for text both ways; gold is too low for text", () => {
    assert.ok(contrast(PALETTE.forest, PALETTE.beige) >= 4.5);
    assert.equal(contrast(PALETTE.forest, PALETTE.beige).toFixed(2), "8.16");
    assert.ok(contrast(PALETTE.gold, PALETTE.beige) < 4.5);
    assert.ok(contrast(PALETTE.gold, PALETTE.forest) < 4.5);
    // As decoration beside forest, gold passes the 3 to 1 for graphics.
    assert.ok(contrast(PALETTE.gold, PALETTE.forest) >= 3);
  });

  it("is the only place a palette colour is written", () => {
    for (const path of ["lib/brand-mark-core.ts", "lib/brand-mark.tsx", "lib/app-manifest-core.ts", "app/manifest.ts", "app/icon.tsx", "app/apple-icon.tsx", "app/manifest-icons/[name]/route.tsx", "app/layout.tsx"]) {
      assert.ok(!/#1F4D36|#F3EBDD|#C9A227/i.test(read(path)), path);
    }
  });
});

describe("the icon", () => {
  it("is a beige F of three bars and one gold coin on forest", () => {
    const mark = brandMark(100);
    assert.equal(mark.background, PALETTE.forest);
    assert.deepEqual(mark.shapes.map((s) => s.color), [PALETTE.beige, PALETTE.beige, PALETTE.beige, PALETTE.gold]);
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
    assert.equal(manifest.theme_color, PALETTE.forest);
    assert.equal(manifest.background_color, PALETTE.beige);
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
    assert.match(layout, /themeColor: PALETTE\.forest,/);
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
    it(`${path}: no hard-coded colour, and gold is never text`, () => {
      const source = read(path);
      assert.ok(!/#[0-9a-f]{3,8}\b/i.test(source), "hex colour");
      assert.ok(!/rgba?\(|hsla?\(/i.test(source), "rgb or hsl colour");
      assert.ok(!/(^|[^-])color: var\(--ff-gold\)/m.test(source), "gold text");
    });
  }

  it("the payment company's checkout page keeps its own colours", () => {
    const checkout = read("app/gateway/checkout/[token]/page.module.css");
    assert.match(checkout, /#1e3a8a/);
    assert.ok(!/var\(--ff-/.test(checkout));
  });

  it("every restyled screen puts beige behind the whole page", () => {
    for (const path of ["app/app/layout.module.css", "app/welcome/page.module.css", "app/sign-in/page.module.css", "app/sign-up/page.module.css", "app/page.module.css"]) {
      assert.match(read(path), /::before \{\s*content: "";\s*position: fixed;\s*inset: 0;\s*z-index: -1;\s*background: var\(--ff-beige\);/, path);
    }
    assert.match(read("app/intro/page.module.css"), /background: var\(--ff-beige\);/);
  });
});
