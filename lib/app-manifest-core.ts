// The web app manifest's content (pure, testable).
//
// "Add to home screen" reads this to install FamilyFi like an app: its
// name, its colours, its icons, and where it starts. app/manifest.ts
// serves it at /manifest.webmanifest.

import { PALETTE } from "./palette.ts";

/** Where the manifest's PNG icons are served (app/manifest-icons/[name]). */
export const MANIFEST_ICON_PATH = "/manifest-icons/";

/** The manifest's icon files: name, size in pixels, and what each is for. */
export const MANIFEST_ICONS = [
  { name: "icon-192.png", size: 192, purpose: "any" },
  { name: "icon-512.png", size: 512, purpose: "any" },
  { name: "icon-maskable-512.png", size: 512, purpose: "maskable" },
] as const;

export type ManifestIconName = (typeof MANIFEST_ICONS)[number]["name"];

/** The manifest, as the web app manifest specification lays it out. */
export function appManifest() {
  return {
    id: "/",
    name: "FamilyFi",
    short_name: "FamilyFi",
    description: "A test family finance app. No real money moves.",
    start_url: "/",
    scope: "/",
    display: "standalone" as const,
    background_color: PALETTE.page,
    theme_color: PALETTE.primaryDeep,
    icons: MANIFEST_ICONS.map((icon) => ({
      src: `${MANIFEST_ICON_PATH}${icon.name}`,
      sizes: `${icon.size}x${icon.size}`,
      type: "image/png",
      purpose: icon.purpose,
    })),
  };
}
