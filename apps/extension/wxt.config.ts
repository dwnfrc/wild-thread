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
    // The public half of the extension's key fixes its ID (packages/contract/src/extension-id.ts), which the server
    // lets sign in by default (ADR-007; the private half is kept outside the repository, docs/04_deployment-procedure.md).
    key: "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA5XSWU7mfs/8bgCsewSeqESdo0l2btfvEEaleyAES6Dp8vuvFTAFzedygcMM5EukQpsSKLmPRjexbnqysHlk/9wNxz0y7eEgQz44AlRwclnbBJ49aj7LA2kMRafzZ5pSnYyOHx6nX9kweKr6XTjc9s52XVkg7YNw+qaEa9o2lFgIp0PYBaZfALvlTRXloU0xzUTdtr2/T6J+iDdvUwmJapof0PmBtcOiGf8ye6Bt5ty4XHEI0F9Zy/+a/l0Cf3QlEdzBG54095lTd4ss057joiYJFO9aBxfl1j6Em7CZf4x9PNs6XU1VfB0VOzZ8ZyZpe0P3gXPy7EoTzjVQT66Z02QIDAQAB",
    // Every page may be one of a project's site URLs, and the server is whatever URL is saved (ADR-007).
    permissions: ["storage", "identity"],
    host_permissions: ["<all_urls>"],
    // The fonts are read by the screens the content script draws on pages, so pages must be able to load them
    // (ADR-009). A per-session address: with the fixed ID, any site could tell the extension is installed.
    web_accessible_resources: [{ resources: ["fonts/*"], matches: ["<all_urls>"], use_dynamic_url: true }],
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
