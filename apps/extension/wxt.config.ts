import solid from "@solidjs/vite-plugin";
import { buildFonts } from "@wild-thread/tokens/fonts";
import { wildThreadTokens } from "@wild-thread/tokens/vite";
import { defineConfig } from "wxt";

// WXT's Solid module depends on the Solid 1 plugin, so the Solid 2 plugin is added to the Vite config directly (ADR-007).
export default defineConfig({
  srcDir: "src",
  vite: () => ({ plugins: [solid(), wildThreadTokens()] }),
  manifest: {
    name: "wild-thread",
    // The fonts are read by the screens the content script draws on pages, so pages must be able to load them (ADR-009).
    web_accessible_resources: [{ resources: ["fonts/*"], matches: ["<all_urls>"] }],
  },
  hooks: {
    // Added at build time rather than kept in public/: the files come from node_modules and are not committed (ADR-009).
    "build:publicAssets": (_wxt, files) => {
      const fonts = buildFonts();
      files.push({ relativeDest: "fonts/fonts.css", contents: fonts.css });
      for (const [name, path] of fonts.files) files.push({ relativeDest: `fonts/${name}`, absoluteSrc: path });
    },
  },
  // Artifact name: docs/04_deployment-procedure.md, section 1.
  zip: { artifactTemplate: "wild-thread-extension-{{version}}.zip" },
});
