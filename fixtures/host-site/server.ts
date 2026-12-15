// Fictional target site (Acme Notes) for tests, served on a separate port, i.e. a separate origin from the server.
import { join } from "node:path";

const port = Number(process.env.HOST_SITE_PORT ?? 4320);
const serverUrl = process.env.PUBLIC_URL ?? "http://localhost:4310";
const pagesDir = join(import.meta.dir, "pages");
// The npm package as make build or make npm-build leaves it (packages/overlay/npm-dist), for ?embed=npm.
const npmDir = join(import.meta.dir, "../../packages/overlay/npm-dist");
const fontsDir = join(import.meta.dir, "node_modules/@fontsource/zen-kaku-gothic-new/files");
const pages: Record<string, string> = { "/": "index.html", "/pricing": "pricing.html" };

const galleryOrigin = `http://127.0.0.1:${Number(process.env.UI_GALLERY_PORT ?? 4330)}`;

// ?embed=0 leaves overlay.js out, for trying the extension (docs/03_dev-setup.md, section 3). ?embed=npm starts the
// npm package instead, as a page that bundles it would. ?ui-gallery=dock loads the gallery's dock (P1) in its place.
async function renderPage(file: string, params: URLSearchParams): Promise<Response> {
  const html = await Bun.file(join(pagesDir, file)).text();
  const script =
    params.get("ui-gallery") === "dock"
      ? '<script type="module" src="/ui-gallery/src/dock.tsx"></script>'
      : params.get("embed") === "0"
        ? ""
        : params.get("embed") === "npm"
          ? `<script type="module">import { init } from "/npm/index.js"; init({ server: "${serverUrl}" });</script>`
          : `<script src="${serverUrl}/overlay.js" defer></script>`;
  const headers: Record<string, string> = { "content-type": "text/html; charset=utf-8" };
  // ?csp=strict allows only the page's own styles and scripts; ?csp=no-styles allows no styles at all. For checking
  // what a page's CSP does to the shadow root's adoptedStyleSheets (ADR-018). ?csp=server is a strict page that adds
  // the wild-thread server, as ADR-008 tells such pages to: overlay.js, its requests, fonts and screenshots (blob:).
  const csp = {
    strict: "default-src 'self'; style-src 'self'",
    "no-styles": "default-src 'self'; style-src 'none'",
    server: [
      "default-src 'self'",
      `script-src 'self' ${serverUrl}`,
      `connect-src 'self' ${serverUrl}`,
      `font-src 'self' ${serverUrl}`,
      `img-src 'self' ${serverUrl} blob:`,
      "style-src 'self'",
    ].join("; "),
  };
  const policy = csp[params.get("csp") as keyof typeof csp];
  if (policy) headers["content-security-policy"] = policy;
  return new Response(html.replace("<!--wild-thread-embed-->", script), { headers });
}

Bun.serve({
  hostname: "0.0.0.0",
  port,
  async fetch(req) {
    const url = new URL(req.url);
    const page = pages[url.pathname];
    if (page) return renderPage(page, url.searchParams);
    // The ui-gallery's Vite server (fixtures/ui-gallery), development only. Forwarding drops the Host Vite would check,
    // so this side refuses other hosts (DNS rebinding). Responses come back decoded: only the content type is passed on.
    if (url.pathname.startsWith("/ui-gallery/")) {
      const host = req.headers.get("host") ?? "";
      if (host !== `localhost:${port}` && host !== `127.0.0.1:${port}`)
        return new Response("Forbidden", { status: 403 });
      try {
        const res = await fetch(`${galleryOrigin}${url.pathname}${url.search}`);
        const type = res.headers.get("content-type");
        return new Response(res.body, { status: res.status, headers: type ? { "content-type": type } : {} });
      } catch {
        return new Response("ui-gallery is not running", { status: 502 });
      }
    }
    if (url.pathname === "/site.css") return new Response(Bun.file(join(import.meta.dir, "site.css")));
    const npm = /^\/npm\/((?:chunks\/)?[A-Za-z0-9_-]+\.js)$/.exec(url.pathname);
    if (npm?.[1]) {
      const file = Bun.file(join(npmDir, npm[1]));
      if (await file.exists())
        return new Response(file, { headers: { "content-type": "text/javascript; charset=utf-8" } });
    }
    const font = /^\/fonts\/([a-z0-9-]+\.woff2)$/.exec(url.pathname);
    if (font?.[1]) {
      const file = Bun.file(join(fontsDir, font[1]));
      if (await file.exists()) return new Response(file);
    }
    return new Response("Not Found", { status: 404 });
  },
});

console.log(JSON.stringify({ time: new Date().toISOString(), level: "info", event: "host-site.started", port }));
