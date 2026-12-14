// overlay.js (ADR-008): one classic script, run by a <script defer> on someone else's page. An IIFE, so that nothing
// leaks into the page's globals but window.__wildThread (ADR-018), and everything in one file (no chunks to load).
import { fileURLToPath } from "node:url";
import solid from "@solidjs/vite-plugin";
import { wildThreadTokens } from "@wild-thread/tokens/vite";
import { defineConfig } from "vite";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [solid(), wildThreadTokens()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    rolldownOptions: {
      input: fileURLToPath(new URL("src/script.ts", import.meta.url)),
      output: { format: "iife", entryFileNames: "overlay.js" },
    },
  },
});
