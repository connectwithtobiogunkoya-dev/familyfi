// The manifest's PNG icons, at /manifest-icons/<name>: 192 and 512 pixels,
// and a maskable 512 whose shapes sit inside the safe zone. Only the three
// names in lib/app-manifest-core.ts exist; each is made once at build time.

import { MANIFEST_ICONS } from "../../../lib/app-manifest-core";
import { brandMarkImage } from "../../../lib/brand-mark";

export const dynamicParams = false;

export function generateStaticParams() {
  return MANIFEST_ICONS.map((icon) => ({ name: icon.name }));
}

export async function GET(_request: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const icon = MANIFEST_ICONS.find((candidate) => candidate.name === name);
  if (icon === undefined) {
    return new Response(null, { status: 404 });
  }
  return brandMarkImage(icon.size, { maskable: icon.purpose === "maskable" });
}
