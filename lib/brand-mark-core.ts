// FamilyFi's icon: a monogram "F", as plain shapes (pure, testable).
//
// Original artwork: a beige "F" made of three bars on a forest green
// square, with one small gold coin beside it. No font and no image file
// is used, so the icon looks the same everywhere. The shapes are laid out
// on a 100 by 100 grid and scaled to the size asked for.
//
// A maskable icon (for Android's round and squircle shapes) draws the same
// shapes smaller, so they all sit inside the middle 80 per cent circle the
// manifest specification calls the safe zone.

import { PALETTE } from "./palette.ts";

/** One shape, in pixels. */
export type BrandShape = {
  left: number;
  top: number;
  width: number;
  height: number;
  color: string;
  /** Half the width for a circle. */
  radius: number;
};

/** The icon at one size: its background and its shapes. */
export type BrandMark = {
  size: number;
  background: string;
  /** Rounded corners for a small tab icon; 0 where the phone shapes it. */
  cornerRadius: number;
  shapes: BrandShape[];
};

// The letter and the coin on the 100 by 100 grid.
const GRID_SHAPES = [
  { left: 30, top: 22, width: 14, height: 56, color: PALETTE.beige, round: false }, // the stem
  { left: 30, top: 22, width: 42, height: 13, color: PALETTE.beige, round: false }, // the top arm
  { left: 30, top: 45, width: 32, height: 12, color: PALETTE.beige, round: false }, // the middle arm
  { left: 60, top: 64, width: 13, height: 13, color: PALETTE.gold, round: true }, // the gold coin
] as const;

/** How much smaller the shapes are drawn in a maskable icon. */
export const MASKABLE_SCALE = 0.8;

/**
 * The icon at a size in pixels. "rounded" gives the small tab icon its
 * own corners; "maskable" shrinks the shapes into the safe zone.
 */
export function brandMark(size: number, options: { rounded?: boolean; maskable?: boolean } = {}): BrandMark {
  const scale = options.maskable ? MASKABLE_SCALE : 1;
  const unit = size / 100;
  const shift = (100 - 100 * scale) / 2;
  const shapes = GRID_SHAPES.map((shape) => {
    const width = shape.width * scale * unit;
    return {
      left: (shift + shape.left * scale) * unit,
      top: (shift + shape.top * scale) * unit,
      width,
      height: shape.height * scale * unit,
      color: shape.color,
      radius: shape.round ? width / 2 : 0,
    };
  });
  return {
    size,
    background: PALETTE.forest,
    cornerRadius: options.rounded ? size * 0.2 : 0,
    shapes,
  };
}
