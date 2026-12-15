// @font-face rules for the screens (ADR-009). Server and extension build only: this reads the @fontsource packages
// from disk. The rules point at the font files by bare name, so they resolve against wherever fonts.css is served
// from (/assets/fonts/ on the server, fonts/ in the extension) or against a CSSStyleSheet's baseURL.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

/** wild-thread's own family names (06_design-tokens.json, primitive.font.family.sans), so a page's own Inter never clashes. */
export const fontPackages = [
  // Weights the mocks load (docs/mocks/*.html). A 600 in Japanese text falls back to 700, as it did in the mocks.
  { name: "wt-inter", pkg: "@fontsource/inter", weights: [400, 500, 600, 700] },
  { name: "wt-noto-sans-jp", pkg: "@fontsource/noto-sans-jp", weights: [400, 500, 700] },
] as const;

export const fontFamilyNames: readonly string[] = fontPackages.map((f) => f.name);

export type Fonts = {
  /** The @font-face rules (woff2 only), each with its unicode-range so a page loads only the subsets it shows. */
  css: string;
  /** File name to absolute path, for serving. Only names in `css` are present. */
  files: ReadonlyMap<string, string>;
};

const face = /@font-face\s*{([^}]*)}/g;
const woff2 = /url\(\.\/files\/([a-z0-9-]+\.woff2)\)/;

export function buildFonts(): Fonts {
  // require.resolve rather than import.meta.resolve: WXT loads its config through a loader without the latter.
  const require = createRequire(import.meta.url);
  const rules: string[] = [];
  const files = new Map<string, string>();
  for (const family of fontPackages) {
    for (const weight of family.weights) {
      const cssPath = require.resolve(`${family.pkg}/${weight}.css`);
      const dir = join(dirname(cssPath), "files");
      for (const [, body = ""] of readFileSync(cssPath, "utf8").matchAll(face)) {
        const file = woff2.exec(body)?.[1];
        const range = /unicode-range:\s*([^;]+);/.exec(body)?.[1];
        if (!file || !range)
          throw new Error(`${family.pkg}/${weight}.css: a face without a woff2 file or a unicode-range`);
        files.set(file, join(dir, file));
        rules.push(
          `@font-face{font-family:"${family.name}";font-style:normal;font-display:swap;font-weight:${weight};` +
            `src:url(${file}) format("woff2");unicode-range:${range.trim()}}`,
        );
      }
    }
  }
  return { css: `${rules.join("\n")}\n`, files };
}
