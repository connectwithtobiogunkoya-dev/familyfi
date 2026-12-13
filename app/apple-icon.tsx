// The iPhone home-screen icon: FamilyFi's monogram "F", 180 pixels, square
// (the phone rounds the corners itself). Made once at build time.

import { brandMarkImage } from "../lib/brand-mark";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return brandMarkImage(180);
}
