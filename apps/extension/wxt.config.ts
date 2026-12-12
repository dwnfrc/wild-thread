import solid from "@solidjs/vite-plugin";
import { defineConfig } from "wxt";

// WXT's Solid module depends on the Solid 1 plugin, so the Solid 2 plugin is added to the Vite config directly (ADR-007).
export default defineConfig({
  srcDir: "src",
  vite: () => ({ plugins: [solid()] }),
  manifest: {
    name: "wild-thread",
  },
  // Artifact name: docs/04_deployment-procedure.md, section 1.
  zip: { artifactTemplate: "wild-thread-extension-{{version}}.zip" },
});
