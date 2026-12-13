// FamilyFi's palette: the one file that holds the colours.
//
// The three brand colours (approved with the splash and onboarding build):
//   forest   #1F4D36  text, buttons, the navigation bar, the theme colour
//   beige    #F3EBDD  the page background; text on forest
//   gold     #C9A227  a small accent only, never text
// and the working colours that go with them (app shell, Tier 1):
//   ink      #111827  body text
//   muted    #4B5563  hints and quieter text
//   surface  #FFFBF3  cards, boxes and inputs on the beige page
//   line     #6B7B72  borders of cards and inputs
//   danger   #9A3412  refusals and errors
//   mint     #E3EADF  a soft forest panel for notices
//
// Contrast (WCAG 2; text needs 4.5 to 1, borders and icons 3 to 1):
//   forest on beige 8.16, on surface 9.36; beige on forest 8.16
//   ink on beige 14.98, on surface 17.19, on mint 14.45
//   muted on beige 6.38, on surface 7.32; beige on muted 6.38
//   danger on beige 6.17, on surface 7.08
//   forest on mint 7.87
//   line on beige 3.77, on surface 4.33 (borders only)
//   gold on forest 3.99 (decoration only); gold on beige 2.04, never text
//
// Screens read these as CSS variables (paletteCss, written once by the
// root layout); the manifest and the icons, which cannot read CSS, use
// PALETTE directly. The payment company's checkout page keeps its own
// colours: it is the payment company's page, not FamilyFi's.

export const PALETTE = {
  forest: "#1F4D36",
  beige: "#F3EBDD",
  gold: "#C9A227",
  ink: "#111827",
  muted: "#4B5563",
  surface: "#FFFBF3",
  line: "#6B7B72",
  danger: "#9A3412",
  mint: "#E3EADF",
} as const;

export type PaletteName = keyof typeof PALETTE;

/** The CSS variable for one colour, for example var(--ff-forest). */
export function paletteVariable(name: PaletteName): string {
  return `--ff-${name}`;
}

/** The palette as CSS variables on :root, for the root layout. */
export function paletteCss(): string {
  const lines = (Object.keys(PALETTE) as PaletteName[]).map((name) => `${paletteVariable(name)}:${PALETTE[name]};`);
  return `:root{${lines.join("")}}`;
}
