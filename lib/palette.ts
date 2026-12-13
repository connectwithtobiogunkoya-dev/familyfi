// FamilyFi's palette: the one file that holds the colours.
//
// Three colours (approved with the splash and onboarding build):
//   forest  #1F4D36  text, buttons, the theme colour, the icon's ground
//   beige   #F3EBDD  backgrounds, the icon's letter
//   gold    #C9A227  a small accent only, never text
//
// Contrast (WCAG 2): forest on beige and beige on forest are 8.16 to 1,
// above the 4.5 AA needs for text. Gold is 2.04 on beige and 3.99 on
// forest, too low for text, so it is used only for decoration, where 3 to
// 1 on forest is enough.
//
// The screens read these as CSS variables (paletteCss, written once by
// the root layout); the manifest and the icons, which cannot read CSS,
// use PALETTE directly. Existing screens keep their own colours for now.

export const PALETTE = {
  forest: "#1F4D36",
  beige: "#F3EBDD",
  gold: "#C9A227",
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
