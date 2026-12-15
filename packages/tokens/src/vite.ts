// Vite plugin that serves the converted design tokens as `virtual:wild-thread/tokens` (types in ./virtual.d.ts).
// The conversion runs at build time, so the bundles carry the CSS text and not the token file.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
// With the extension: Vite and WXT configs load this file in Node, which strips the types but does not guess extensions.
import { convertTokens } from "./convert.ts";

const id = "virtual:wild-thread/tokens";
const resolvedId = `\0${id}`;
const tokenFile = fileURLToPath(new URL("../../../docs/06_design-tokens.json", import.meta.url));

export function wildThreadTokens(): Plugin {
  return {
    name: "wild-thread-tokens",
    resolveId: (source) => (source === id ? resolvedId : undefined),
    load(loadId) {
      if (loadId !== resolvedId) return undefined;
      this.addWatchFile(tokenFile);
      const { css, markFilter, space, size } = convertTokens(JSON.parse(readFileSync(tokenFile, "utf8")));
      return [
        `export const tokenCss = ${JSON.stringify(css)};`,
        `export const markFilter = ${JSON.stringify(markFilter)};`,
        `export const space = ${JSON.stringify(space)};`,
        `export const size = ${JSON.stringify(size)};`,
        "",
      ].join("\n");
    },
  };
}
