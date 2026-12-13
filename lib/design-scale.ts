// FamilyFi's type, spacing and corner scales: no colours (those live
// only in lib/palette.ts). The root layout writes them once as CSS
// variables, for example --ff-text-body or --ff-space-4.
//
// Type (size / line height):
//   balance   40 / 44  the wallet balance, the strongest thing on Home
//   title     24 / 30  page headings
//   section   18 / 24  section headings
//   card      16 / 22  card titles and amounts in lists
//   body      16 / 24  body text
//   small     14 / 20  supporting text
//   caption   13 / 16  captions and the navigation labels
// Spacing: steps of 4 px. Corners: chips, inputs, cards, the wallet card,
// and pills.

export const TYPE = {
  balance: ["2.5rem", "2.75rem"],
  title: ["1.5rem", "1.875rem"],
  section: ["1.125rem", "1.5rem"],
  card: ["1rem", "1.375rem"],
  body: ["1rem", "1.5rem"],
  small: ["0.875rem", "1.25rem"],
  caption: ["0.8125rem", "1rem"],
} as const;

export const SPACE = [0, 4, 8, 12, 16, 20, 24, 32, 40] as const;

export const RADIUS = {
  chip: "10px",
  input: "14px",
  card: "20px",
  hero: "24px",
  pill: "999px",
} as const;

/** The scales as CSS variables on :root, for the root layout. */
export function designScaleCss(): string {
  const type = Object.entries(TYPE).flatMap(([name, [size, line]]) => [`--ff-text-${name}:${size};`, `--ff-line-${name}:${line};`]);
  const space = SPACE.map((px, step) => `--ff-space-${step}:${px}px;`);
  const radius = Object.entries(RADIUS).map(([name, value]) => `--ff-radius-${name}:${value};`);
  return `:root{${[...type, ...space, ...radius].join("")}}`;
}
