// The parts and layout frames side by side, for development only (docs/03_dev-setup.md, section 3). The host site
// forwards /ui-gallery/ here, so the gallery shares the fictional site's origin and the dock can sit on its pages.
import { fileURLToPath } from "node:url";
import solid from "@solidjs/vite-plugin";
import { wildThreadTokens } from "@wild-thread/tokens/vite";
import { defineConfig } from "vite";

const repo = (path: string) => fileURLToPath(new URL(`../../${path}`, import.meta.url));

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  base: "/ui-gallery/",
  plugins: [solid(), wildThreadTokens()],
  define: { __WT_SERVER__: JSON.stringify(process.env.PUBLIC_URL ?? "http://localhost:4310") },
  server: {
    host: "127.0.0.1",
    port: Number(process.env.UI_GALLERY_PORT ?? 4330),
    strictPort: true,
    // Reached through the host site's forwarding, which carries no WebSocket.
    hmr: false,
    ws: false,
    // Only what the gallery imports; not the whole repository (data/ holds the dev server's secret and database).
    fs: { allow: [repo("fixtures/ui-gallery"), repo("packages"), repo("node_modules")] },
  },
});
