// The web app manifest, served at /manifest.webmanifest. Next adds the
// link to it on every page. Its content is in lib/app-manifest-core.ts.

import type { MetadataRoute } from "next";

import { appManifest } from "../lib/app-manifest-core";

export default function manifest(): MetadataRoute.Manifest {
  return appManifest();
}
