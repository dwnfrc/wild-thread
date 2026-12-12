import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vite";

// In development Vite serves PUBLIC_PORT (4310) and forwards the API and server-owned static files to Elysia (docs/03_dev-setup.md, section 3).
// The Host header is passed through unchanged because the local mode checks it (ADR-024). The string shorthand of a
// proxy entry would turn on changeOrigin and rewrite it to Elysia's own host.
const server = { target: `http://localhost:${process.env.PORT ?? 4311}`, changeOrigin: false };
export default defineConfig({
  plugins: [solid()],
  server: {
    host: true,
    port: Number(process.env.PUBLIC_PORT ?? 4310),
    strictPort: true,
    // CORS is the server's to decide (02-01, section 7). Vite's own handling would answer preflights itself, before the proxy.
    cors: false,
    // The admin's HTML must not open inside other sites' frames (02-01, section 7); Elysia sends the same in production.
    headers: { "Content-Security-Policy": "frame-ancestors 'none'", "X-Frame-Options": "DENY" },
    proxy: {
      "/rpc": server,
      "/api": server,
      "/overlay.js": server,
      "/assets": server,
      "/screenshots": server,
      "/healthz": server,
    },
  },
  build: { outDir: "dist", emptyOutDir: true },
});
