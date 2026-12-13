// The browser tab icon: FamilyFi's monogram "F", 32 pixels, with rounded
// corners. Made once at build time from lib/brand-mark-core.ts.

import { brandMarkImage } from "../lib/brand-mark";

export const size = { width: 32, height: 32 };
export const contentType = "image/png";

export default function Icon() {
  return brandMarkImage(32, { rounded: true });
}
