// FamilyFi's palette: the one file that holds the colours.
//
// The redesign (emerald, teal and cool mint, with lavender and blue kept
// for the Send and Move tiles):
//   primary      #087F70  emerald: buttons, the gradient's start
//   primaryDeep  #086B70  teal: headings, links, the current tab, text
//                         on every tint, the icon's square
//   gradientEnd  #065A5E  deep teal: the gradient's end
//   page         #F2F6FA  the page background
//   card         #FFFFFF  white cards; text on emerald and teal
//   tint         #E3F5F1  pale mint: the Add money tile, the current tab's
//                         pill, notices, the icon's dot
//   ink          #142B35  body text
//   muted        #5B6873  supporting text (the brief's #667580 is only
//                         4.37 on the page, so it is darkened)
//   line         #7A8791  the outline of an input box (not of cards)
//   divider      #E5EBEF  dividers and the track behind a pot's bar
//   danger       #B42318  refusals and errors
//   mint         #38D6B0  cool mint, for shapes only: the wallet card's
//                         drawing, the success tick's ring
//   lavender     #B9A5FF  and lavenderTint #EEE9FF: the Send tile
//   violet       #5B3FD1  Send's icon circle and title, the School fees
//                         bar and icon
//   blue         #65A9FF  and blueTint #E3EFFF: the Move tile
//   blueDeep     #1F5FBF  Move's icon circle and title, the Rent bar
//                         and icon
//   onPrimary    #FFFFFF  text and icons on emerald, teal, violet, blue
//                         deep and the wallet gradient (white here, dark
//                         in the dark theme)
//   chartRent, chartSchoolFees, chartGroceries, chartUtility, chartGiving:
//                         the Monthly review's pie only (approved for the
//                         chart, 14 December 2026), a standard chart set.
//                         The slices keep that fixed order, so neighbours
//                         are always a pair that passes the colour-blind
//                         checks, in both themes. Shapes only, never text;
//                         the list under the pie names each purpose.
//
// Contrast (WCAG 2; text needs 4.5 to 1, icons, bars and input outlines
// 3 to 1):
//   white on primary 4.91, on primaryDeep 6.27, on gradientEnd 7.98, so
//     white text passes everywhere on the wallet gradient
//   primary on white 4.91, on page 4.52; on tint only 4.35, so text on a
//     tint is always primaryDeep (5.56 on tint, 5.78 on page)
//   ink 14.72 on white, 13.55 on page, 12.4 or more on every tint
//   muted 5.72 on white, 5.27 on page, 4.83 or more on every tint
//   danger 6.57 on white, 6.05 on page
//   line 3.68 on white, 3.39 on page (outlines only)
//   violet 6.83 under white, 5.76 on lavenderTint; blueDeep 6.09 under
//     white, 5.24 on blueTint
//   pot bars on the divider track: primary 4.08, violet 5.68, blueDeep 5.06
//   mint 1.84, lavender 2.12 and blue 2.42 on white: never text, and
//     never the only sign of anything
//
// The dark theme (PALETTE_DARK, below) has the same names. Its brand
// colours are lighter, so text on them (onPrimary) turns dark, and every
// pair above passes the same test there too; lib/palette.test.ts checks
// both themes against one list of pairs.
//
// Screens read these as CSS variables (paletteCss, written once by the
// root layout); the manifest and the icons, which cannot read CSS, use
// PALETTE directly. The payment company's checkout page keeps its own
// colours: it is the payment company's page, not FamilyFi's.

export const PALETTE = {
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
} as const;

export type PaletteName = keyof typeof PALETTE;

/** The dark theme: the same names, chosen for a dark page. */
export const PALETTE_DARK: Record<PaletteName, string> = {
  primaryDeep: "#7FD8CC",
  primary: "#4FCBAD",
  gradientEnd: "#2E9F95",
  page: "#0E171C",
  card: "#17232A",
  tint: "#173A36",
  ink: "#E7EEF2",
  muted: "#A6B4BD",
  line: "#71818B",
  divider: "#2A3A43",
  danger: "#FF8A80",
  mint: "#38D6B0",
  lavender: "#9D89F0",
  lavenderTint: "#29244A",
  violet: "#B9A8FF",
  blue: "#5C9BEB",
  blueTint: "#1B2C46",
  blueDeep: "#8FBAFF",
  onPrimary: "#0B1A1F",
  chartRent: "#338CED",
  chartSchoolFees: "#E76624",
  chartGroceries: "#00A888",
  chartUtility: "#D28E05",
  chartGiving: "#E24D8B",
};

/**
 * The rest of the look that carries colour: the soft shadows, the wallet
 * gradient and the tile washes. Kept here so no screen writes a colour.
 */
export const EFFECTS = {
  shadow: "0 4px 16px rgba(20, 43, 53, 0.06)",
  shadowRaised: "0 12px 32px rgba(8, 107, 112, 0.22)",
  shadowNav: "0 -2px 16px rgba(20, 43, 53, 0.08)",
  gradient: `linear-gradient(135deg, ${PALETTE.primary} 0%, ${PALETTE.primaryDeep} 55%, ${PALETTE.gradientEnd} 100%)`,
  glass: "rgba(255, 255, 255, 0.16)",
  glassLine: "rgba(255, 255, 255, 0.35)",
  // Dims the page behind a dialog or the guide.
  scrim: "rgba(20, 43, 53, 0.45)",
} as const;

export type EffectName = keyof typeof EFFECTS;

/** The effects for the dark theme. */
export const EFFECTS_DARK: Record<EffectName, string> = {
  shadow: "0 4px 16px rgba(0, 0, 0, 0.35)",
  shadowRaised: "0 12px 32px rgba(0, 0, 0, 0.5)",
  shadowNav: "0 -2px 16px rgba(0, 0, 0, 0.4)",
  gradient: `linear-gradient(135deg, ${PALETTE_DARK.primary} 0%, ${PALETTE_DARK.primaryDeep} 55%, ${PALETTE_DARK.gradientEnd} 100%)`,
  glass: "rgba(11, 26, 31, 0.14)",
  glassLine: "rgba(11, 26, 31, 0.3)",
  scrim: "rgba(0, 0, 0, 0.6)",
};

// primaryDeep becomes primary-deep, and so on.
function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** The CSS variable for one colour or effect, for example --ff-primary-deep. */
export function paletteVariable(name: PaletteName | EffectName): string {
  return `--ff-${kebab(name)}`;
}

function variables(colours: Record<PaletteName, string>, effects: Record<EffectName, string>): string {
  const c = (Object.keys(PALETTE) as PaletteName[]).map((name) => `${paletteVariable(name)}:${colours[name]};`);
  const e = (Object.keys(EFFECTS) as EffectName[]).map((name) => `${paletteVariable(name)}:${effects[name]};`);
  return [...c, ...e].join("");
}

/**
 * Marks a page that keeps its own look in every theme (the payment
 * company's checkout and the payment flow page): while one is on screen,
 * the dark values are never applied.
 */
export const OWN_LOOK_ATTRIBUTE = "data-ff-own-look";

/**
 * The palette and the effects as CSS variables, for the root layout.
 * Light on :root; the dark values when <html data-ff-theme> says "dark",
 * or says "system" and the phone asks for dark. A browser that cannot
 * read :has() stays light.
 */
export function paletteCss(): string {
  const dark = `html:not(:has([${OWN_LOOK_ATTRIBUTE}]))`;
  const darkBody = `{${variables(PALETTE_DARK, EFFECTS_DARK)}color-scheme:dark;background:var(--ff-page);color:var(--ff-ink);}`;
  return [
    `:root{${variables(PALETTE, EFFECTS)}}`,
    `${dark}[data-ff-theme="dark"]${darkBody}`,
    `@media (prefers-color-scheme: dark){${dark}[data-ff-theme="system"]${darkBody}}`,
  ].join("");
}
