// The mark's shape and wobble (design-spec 4.4). The shape is the agreed one from docs/mocks/comment-list.html
// (design-spec 4.5). Kept apart from mark.tsx, which needs Vite, so that scripts/icons.ts draws the favicon and the
// extension's icons from the same values.
import type { MarkFilter } from "@wild-thread/tokens";

export const markArms =
  "M9.80 12.00 L9.70 3.90 Q9.70 0.91 12.00 1.37 Q14.30 1.14 14.30 3.90 L14.20 12.00Z " +
  "M10.89 10.22 L18.21 5.52 Q20.64 4.01 21.43 6.11 Q22.78 7.86 20.54 9.26 L13.11 13.78Z " +
  "M13.16 10.07 L19.84 13.91 Q22.51 15.53 21.34 17.62 Q20.81 19.91 17.94 18.22 L10.84 13.93Z " +
  "M14.15 11.93 L14.11 20.48 Q14.10 23.06 11.90 22.85 Q9.60 23.18 9.60 20.53 L9.85 12.07Z " +
  "M12.94 13.81 L5.61 18.25 Q3.14 19.75 2.27 17.67 Q0.86 15.92 3.28 14.47 L11.06 10.19Z " +
  "M10.92 13.88 L4.36 9.95 Q1.86 8.42 2.95 6.45 Q3.44 4.17 6.18 5.77 L13.08 10.12Z";

/** The center circle's radius: of the ink, and of the white edge under it on an outlined mark. */
export const markCenter = { ink: 3, edge: 4.3 };

export const markEdgeWidth = 2.6;

/** The wobble filter's region around the mark: wider for normal marks, whose wobble is stronger. */
export function roughRegion(large: boolean) {
  return large
    ? { x: "-5%", y: "-5%", width: "110%", height: "110%" }
    : { x: "-10%", y: "-10%", width: "120%", height: "120%" };
}

/**
 * The favicon and the extension's icon (design-spec 4.4): the outlined mark, ink on a white edge as at the bottom
 * right of pages, so that it shows on light and dark tabs and toolbars alike. `css` is the token CSS (tokenCss), from
 * which the fixed ink colors are read.
 */
export function markIconSvg(tokens: { css: string; markFilter: MarkFilter }): string {
  const ink = fixedColor(tokens.css, "ink");
  const edge = fixedColor(tokens.css, "on-ink");
  const filter = tokens.markFilter;
  const region = roughRegion(false);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-iconRoom} ${-iconRoom} ${24 + 2 * iconRoom} ${24 + 2 * iconRoom}">`,
    "<title>wild-thread</title>",
    `<filter id="rough" x="${region.x}" y="${region.y}" width="${region.width}" height="${region.height}">`,
    `<feTurbulence type="fractalNoise" baseFrequency="${filter.frequency}" numOctaves="${filter.octaves}" seed="${filter.seed}" result="n"/>`,
    `<feDisplacementMap in="SourceGraphic" in2="n" scale="${filter.roughness}" xChannelSelector="R" yChannelSelector="G"/>`,
    "</filter>",
    '<g filter="url(#rough)">',
    `<g fill="${edge}" stroke="${edge}" stroke-width="${markEdgeWidth}" stroke-linejoin="round">`,
    `<path d="${markArms}"/>`,
    `<circle cx="12" cy="12" r="${markCenter.edge}"/>`,
    "</g>",
    `<path d="${markArms}" fill="${ink}"/>`,
    `<circle cx="12" cy="12" r="${markCenter.ink}" fill="${ink}"/>`,
    "</g>",
    "</svg>",
    "",
  ].join("\n");
}

/**
 * Room on each side of the mark's 24-unit box in the icons, for the white edge past the arms and the wobble. The size
 * of the mark in the tab was agreed with this room (docs/features/mocks/20261215-1725_favicon-and-extension-icon).
 */
const iconRoom = 1.5;

/** A color of the fixed group (the same in light and dark), as the token CSS declares it. */
function fixedColor(css: string, name: string): string {
  const value = new RegExp(`--wt-color-${name}:\\s*([^;]+);`).exec(css)?.[1];
  if (value === undefined) throw new Error(`token color not found: --wt-color-${name}`);
  return value.trim();
}
