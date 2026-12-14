// Builds side-by-side images of the mocks and the implementation (ADR-016, `make visual`).
// Each map.json entry: `mock` is a PNG path relative to the repository root, `url` is the implementation page
// (`{admin}` and `{hostSite}` expand to the dev origins; states are selected with query parameters), `width`/`height` are the CSS-pixel viewport the mock was shot at
// (device scale factor 2), and `scheme` is the color scheme.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";

type Entry = {
  name: string;
  mock: string;
  url: string;
  width: number;
  height: number;
  scheme: "light" | "dark";
};

const root = process.cwd();
const origins: Record<string, string> = {
  admin: `http://localhost:${process.env.PUBLIC_PORT ?? 4310}`,
  hostSite: `http://localhost:${process.env.HOST_SITE_PORT ?? 4320}`,
};
const expand = (url: string) => url.replace(/\{(admin|hostSite)\}/g, (_, k: string) => origins[k] ?? "");
const entries = JSON.parse(readFileSync(join(root, "scripts/visual/map.json"), "utf8")) as Entry[];
const outDir = join(root, "artifacts/visual");
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch();
try {
  for (const e of entries) {
    const page = await browser.newPage({
      viewport: { width: e.width, height: e.height },
      deviceScaleFactor: 2,
      isMobile: e.width < 768,
      hasTouch: e.width < 768,
      colorScheme: e.scheme,
      // The mocks are in Japanese; the screens pick their language from the browser's (design-spec 1.2).
      locale: "ja-JP",
    });
    // Fonts and menus arrive after load (fonts.css is fetched, menus open on the next frame).
    await page.goto(expand(e.url), { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    const actual = await page.screenshot();
    await page.close();

    const mock = readFileSync(join(root, e.mock));
    const sheet = await browser.newPage({
      viewport: { width: e.width * 2 + 24, height: e.height + 40 },
      deviceScaleFactor: 2,
    });
    await sheet.setContent(`<!doctype html><meta charset="utf-8">
      <body style="margin:0;display:flex;gap:24px;font:12px sans-serif;background:#ddd">
        <figure style="margin:0"><figcaption>モック ${e.mock}</figcaption><img style="width:${e.width}px" src="data:image/png;base64,${mock.toString("base64")}"></figure>
        <figure style="margin:0"><figcaption>実装 ${e.url}</figcaption><img style="width:${e.width}px" src="data:image/png;base64,${actual.toString("base64")}"></figure>
      </body>`);
    writeFileSync(join(outDir, `${e.name}.png`), await sheet.screenshot({ fullPage: true }));
    await sheet.close();
    console.log(`artifacts/visual/${e.name}.png`);
  }
} finally {
  await browser.close();
}
console.log(`${entries.length} 件`);
