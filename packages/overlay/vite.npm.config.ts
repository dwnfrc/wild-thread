// npm package `wild-thread` (ADR-008): init({ server }) as one ES module. Everything it uses is bundled in: the other
// packages of this repository are not published, and Solid must be the version these screens were made with.
import { fileURLToPath } from "node:url";
import solid from "@solidjs/vite-plugin";
import { wildThreadTokens } from "@wild-thread/tokens/vite";
import { defineConfig } from "vite";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [solid(), wildThreadTokens()],
  build: {
    // Outside dist: overlay.js's build (make dev watches it) empties dist.
    outDir: "npm-dist",
    emptyOutDir: true,
    target: "es2022",
    lib: {
      entry: fileURLToPath(new URL("src/index.ts", import.meta.url)),
      formats: ["es"],
      fileName: () => "index.js",
    },
    // The screens, loaded by init (index.ts), in a file of their own.
    rolldownOptions: { output: { chunkFileNames: "chunks/[name]-[hash].js" } },
  },
});
