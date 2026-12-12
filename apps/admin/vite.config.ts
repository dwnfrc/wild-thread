import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vite";

const server = `http://localhost:${process.env.PORT ?? 4311}`;

// In development Vite serves PUBLIC_PORT (4310) and forwards the API and server-owned static files to Elysia (docs/03_dev-setup.md, section 3).
// The Host header is passed through unchanged because the local mode checks it (ADR-024).
export default defineConfig({
  plugins: [solid()],
  server: {
    host: true,
    port: Number(process.env.PUBLIC_PORT ?? 4310),
    strictPort: true,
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
