// Fictional target site (Acme Notes) for tests, served on a separate port, i.e. a separate origin from the server.
import { join } from "node:path";

const port = Number(process.env.HOST_SITE_PORT ?? 4320);
const serverUrl = process.env.PUBLIC_URL ?? "http://localhost:4310";
const pagesDir = join(import.meta.dir, "pages");
const fontsDir = join(import.meta.dir, "node_modules/@fontsource/zen-kaku-gothic-new/files");
const pages: Record<string, string> = { "/": "index.html", "/pricing": "pricing.html" };

// ?embed=0 leaves overlay.js out, for trying the extension (docs/03_dev-setup.md, section 3).
async function renderPage(file: string, embed: boolean): Promise<Response> {
  const html = await Bun.file(join(pagesDir, file)).text();
  const script = embed ? `<script src="${serverUrl}/overlay.js" defer></script>` : "";
  return new Response(html.replace("<!--wild-thread-embed-->", script), {
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

Bun.serve({
  hostname: "0.0.0.0",
  port,
  async fetch(req) {
    const url = new URL(req.url);
    const page = pages[url.pathname];
    if (page) return renderPage(page, url.searchParams.get("embed") !== "0");
    if (url.pathname === "/site.css") return new Response(Bun.file(join(import.meta.dir, "site.css")));
    const font = /^\/fonts\/([a-z0-9-]+\.woff2)$/.exec(url.pathname);
    if (font?.[1]) {
      const file = Bun.file(join(fontsDir, font[1]));
      if (await file.exists()) return new Response(file);
    }
    return new Response("Not Found", { status: 404 });
  },
});

console.log(JSON.stringify({ time: new Date().toISOString(), level: "info", event: "host-site.started", port }));
