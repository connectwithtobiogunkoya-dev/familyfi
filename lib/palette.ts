// FamilyFi's palette: the one file that holds the colours.
//
// The look (approved with the new-look restyle):
//   primaryDeep  #044955  deep teal: the top of every gradient, headings
//                         and links on the grey page, the icon's square
//   primary      #0B8178  green: buttons, the active tab, the gradient's end
//   page         #EEF2F4  the page background
//   card         #FFFFFF  white cards; text on deep teal and on green
//   tint         #E3F2F0  soft mint: the active tab's pill, notices, the
//                         icon's dot
//   ink          #111827  body text
//   muted        #4B5563  hints and quieter text
//   line         #6B7280  the outline of an input box (not of cards)
//   danger       #9A3412  refusals and errors
//   secondary    #C2410C  deep orange, the second colour: badges and
//                         buttons that stand out, always with white text
//   secondaryTint #FFEDD5 light orange: the Add money tile on Home
//   secondaryLight #FED7AA light orange text on the deep teal: the
//                         greeting on Home's hero card
//   mustard      #D4A017  an accent for shapes only (the active tab's bar,
//                         the success tick's ring); never text, and never
//                         the only sign of anything
// and five soft tile tints for the Pay page, each with a dark icon colour.
//
// Contrast (WCAG 2; text needs 4.5 to 1, icons and input outlines 3 to 1):
//   white on primaryDeep 10.05; white on primary 4.75
//   primary on white 4.75, but only 4.21 on page and 4.12 on tint, so
//     green text sits only on white cards; on page and tint, text uses
//     primaryDeep (8.92 on page, 8.72 on tint)
//   ink on card 17.74, on page 15.75, on tint 15.40
//   muted on card 7.56, on page 6.71, on tint 6.56
//   danger on card 7.31, on page 6.49
//   line on card 4.83, on page 4.29 (outlines only)
//   primary on tint 4.12 (the active tab's icon in its pill)
//   each tile's icon on its tint: 6.37 to 7.57
//   white on secondary 5.18; secondary on white 5.18
//   primaryDeep on secondaryTint 8.77; muted on secondaryTint 6.60
//   secondaryLight on primaryDeep 7.43, and 5.06 halfway along the
//     gradient; the greeting sits in the gradient's first half
//   mustard on white 2.38: too low for text, so it is used for shapes
//     only, beside a colour that does carry the meaning
//
// Screens read these as CSS variables (paletteCss, written once by the
// root layout); the manifest and the icons, which cannot read CSS, use
// PALETTE directly. The payment company's checkout page keeps its own
// colours: it is the payment company's page, not FamilyFi's.

export const PALETTE = {
  primaryDeep: "#044955",
  primary: "#0B8178",
  page: "#EEF2F4",
  card: "#FFFFFF",
  tint: "#E3F2F0",
  ink: "#111827",
  muted: "#4B5563",
  line: "#6B7280",
  danger: "#9A3412",
  secondary: "#C2410C",
  secondaryTint: "#FFEDD5",
  secondaryLight: "#FED7AA",
  mustard: "#D4A017",
  amberTint: "#FEF3C7",
  amberIcon: "#92400E",
  pinkTint: "#FCE7F3",
  pinkIcon: "#9D174D",
  purpleTint: "#EDE9FE",
  purpleIcon: "#5B21B6",
  blueTint: "#DBEAFE",
  blueIcon: "#1E40AF",
  greenTint: "#DCFCE7",
  greenIcon: "#166534",
} as const;

export type PaletteName = keyof typeof PALETTE;

/**
 * The rest of the look that carries colour: the soft shadows and the
 * deep teal gradient. Kept here so no screen writes a colour itself.
 */
export const EFFECTS = {
  shadow: "0 6px 20px rgba(4, 73, 85, 0.08)",
  shadowRaised: "0 10px 28px rgba(4, 73, 85, 0.16)",
  shadowNav: "0 -4px 18px rgba(4, 73, 85, 0.10)",
  gradient: `linear-gradient(135deg, ${PALETTE.primaryDeep} 0%, ${PALETTE.primary} 100%)`,
} as const;

export type EffectName = keyof typeof EFFECTS;

// primaryDeep becomes primary-deep, and so on.
function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** The CSS variable for one colour or effect, for example --ff-primary-deep. */
export function paletteVariable(name: PaletteName | EffectName): string {
  return `--ff-${kebab(name)}`;
}

/** The palette and the effects as CSS variables on :root, for the root layout. */
export function paletteCss(): string {
  const colours = (Object.keys(PALETTE) as PaletteName[]).map((name) => `${paletteVariable(name)}:${PALETTE[name]};`);
  const effects = (Object.keys(EFFECTS) as EffectName[]).map((name) => `${paletteVariable(name)}:${EFFECTS[name]};`);
  return `:root{${[...colours, ...effects].join("")}}`;
}
