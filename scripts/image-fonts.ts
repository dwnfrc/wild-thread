// Copies, for the release image (Dockerfile), only the parts of @fontsource/* that buildFonts reads at run time: each
// package's package.json, the CSS of the weights in use and the woff2 files those name. The server finds them with
// require.resolve from apps/server/dist, so they go to <out>/node_modules (ADR-009). Usage: bun scripts/image-fonts.ts <out>
import { cpSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { buildFonts, fontPackages } from "../packages/tokens/src/fonts.ts";

const out = process.argv[2];
if (!out) throw new Error("usage: bun scripts/image-fonts.ts <out>");
const require = createRequire(join(process.cwd(), "packages/tokens/src/fonts.ts"));
const { files } = buildFonts();

for (const font of fontPackages) {
  // The CSS sits at the package's root.
  const root = dirname(require.resolve(`${font.pkg}/${font.weights[0]}.css`));
  const dest = join(out, "node_modules", font.pkg);
  const copy = (path: string) => {
    const target = join(dest, relative(root, path));
    mkdirSync(dirname(target), { recursive: true });
    cpSync(path, target);
  };
  copy(join(root, "package.json"));
  copy(join(root, "LICENSE"));
  for (const weight of font.weights) copy(require.resolve(`${font.pkg}/${weight}.css`));
  for (const path of files.values()) if (path.startsWith(`${root}/`)) copy(path);
}
console.log(`copied ${files.size} font files to ${out}/node_modules`);
