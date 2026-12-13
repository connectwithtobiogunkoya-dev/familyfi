import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

import { PALETTE, paletteCss } from "../lib/palette";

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

// The phone's address bar and status bar take FamilyFi's forest green.
export const viewport: Viewport = {
  themeColor: PALETTE.forest,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: "system-ui, sans-serif" }}>
        {/* The palette as CSS variables (lib/palette.ts). Every FamilyFi
            screen reads var(--ff-forest) and so on, so a palette change
            is one file. The payment company's checkout page keeps its
            own colours. */}
        <style>{paletteCss()}</style>
        <main style={{ padding: "24px 16px" }}>{children}</main>
      </body>
    </html>
  );
}
