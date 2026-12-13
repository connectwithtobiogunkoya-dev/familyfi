import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import type { ReactNode } from "react";

import { designScaleCss } from "../lib/design-scale";
import { PALETTE, paletteCss } from "../lib/palette";

// FamilyFi's typeface, Plus Jakarta Sans. next/font downloads it once at
// build time and serves it from FamilyFi's own address, so no visitor's
// browser asks Google for it. It is only offered here as the CSS variable
// --ff-font; each FamilyFi screen picks it up, and the payment company's
// checkout page keeps the system font.
const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  display: "swap",
  variable: "--ff-font",
});

export const metadata: Metadata = {
  title: "FamilyFi",
  description: "FamilyFi: one shared wallet for couples, with labelled pots.",
  // Opened from an iPhone's home screen, FamilyFi runs full screen like
  // an app, under the name "FamilyFi". (The manifest, app/manifest.ts, does
  // the same for other phones; Next links it on every page.)
  appleWebApp: {
    capable: true,
    title: "FamilyFi",
    statusBarStyle: "default",
  },
};

// The phone's address bar and status bar take FamilyFi's deep teal.
export const viewport: Viewport = {
  themeColor: PALETTE.primaryDeep,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={jakarta.variable}>
      <body style={{ margin: 0, fontFamily: "system-ui, sans-serif" }}>
        {/* The palette as CSS variables (lib/palette.ts). Every FamilyFi
            screen reads var(--ff-primary) and so on, so a palette change
            is one file. The payment company's checkout page keeps its
            own colours. */}
        <style>{paletteCss()}</style>
        {/* The type, spacing and corner scales (lib/design-scale.ts). */}
        <style>{designScaleCss()}</style>
        <main style={{ padding: "24px 16px" }}>{children}</main>
      </body>
    </html>
  );
}
