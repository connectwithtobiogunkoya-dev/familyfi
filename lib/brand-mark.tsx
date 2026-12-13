// FamilyFi's icon as a picture: the shapes from lib/brand-mark-core.ts,
// drawn as boxes for Next's ImageResponse (which turns them into a PNG).
// Used by app/icon.tsx, app/apple-icon.tsx and the manifest's icons.

import { ImageResponse } from "next/og";

import { brandMark } from "./brand-mark-core";

/** The icon as a PNG answer, at a size in pixels. */
export function brandMarkImage(size: number, options: { rounded?: boolean; maskable?: boolean } = {}): ImageResponse {
  const mark = brandMark(size, options);
  return new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          position: "relative",
          width: "100%",
          height: "100%",
          background: mark.background,
          borderRadius: mark.cornerRadius,
        }}
      >
        {mark.shapes.map((shape, index) => (
          <div
            key={index}
            style={{
              display: "flex",
              position: "absolute",
              left: shape.left,
              top: shape.top,
              width: shape.width,
              height: shape.height,
              background: shape.color,
              borderRadius: shape.radius,
            }}
          />
        ))}
      </div>
    ),
    { width: size, height: size },
  );
}
