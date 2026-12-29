// Builds side-by-side images of the mocks and the implementation (ADR-016, `make visual`).
// Each map.json entry: `mock` is a PNG path relative to the repository root, `url` is the implementation page
// (`{admin}` and `{hostSite}` expand to the dev origins; a gallery page takes its state from its query), `width`/`height` are the CSS-pixel viewport the mock was shot at
// (device scale factor 2), and `scheme` is the color scheme. `scenario` (scenarios.ts) drives the real screen into the
// mock's state after the URL has loaded, signed in when the scenario asks for it.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type BrowserContextOptions, chromium } from "@playwright/test";
import { distributedExtensionId } from "../../packages/contract/src/extension-id.ts";
import { scenarios, signedInState, stayLocal } from "./scenarios.ts";

type Entry = {
  name: string;
  mock: string;
  url: string;
  width: number;
  height: number;
  scheme: "light" | "dark";
  scenario?: string;
  /** The mock is this part of a longer screen: `width` × `height` from 30px above the element (a CSS selector). */
  around?: string;
  /** `{extension}` pages (the popup): shot in a browser with make ext-build's extension loaded. */
  extension?: boolean;
};

const root = process.cwd();
const origins: Record<string, string> = {
  admin: `http://localhost:${process.env.PUBLIC_PORT ?? 4310}`,
  hostSite: `http://localhost:${process.env.HOST_SITE_PORT ?? 4320}`,
};
const dev = { admin: origins.admin ?? "", hostSite: origins.hostSite ?? "" };
origins.extension = `chrome-extension://${distributedExtensionId}`;
const extensionPath = join(process.cwd(), "apps/extension/.output/chrome-mv3");
const expand = (url: string) => url.replace(/\{(admin|hostSite|extension)\}/g, (_, k: string) => origins[k] ?? "");
// VISUAL_ONLY=p1-menu,p2-login shoots only those entries (while fixing a few screens).
const only = process.env.VISUAL_ONLY?.split(",").filter(Boolean);
const entries = (JSON.parse(readFileSync(join(root, "scripts/visual/map.json"), "utf8")) as Entry[]).filter(
  (e) => !only || only.includes(e.name),
);
const outDir = join(root, "artifacts/visual");
mkdirSync(outDir, { recursive: true });

for (const e of entries) {
  if (e.scenario && !scenarios[e.scenario]) throw new Error(`${e.name}: no scenario "${e.scenario}"`);
}

// The scenarios sign in, so they need the shared mode (make dev); the local mode has no sign-in to go through.
const check = await fetch(`${dev.admin}/rpc/site/check`, {
  method: "POST",
  headers: { "content-type": "application/json", origin: dev.hostSite },
  body: "{}",
});
const { json } = (await check.json()) as { json: { mode: string } };
if (json.mode !== "shared") {
  console.error("make visual needs the dev server in the shared mode (make dev), not make dev-local");
  process.exit(1);
}

const browser = await chromium.launch();
try {
  const needsSignIn = entries.some((e) => e.scenario && scenarios[e.scenario]?.session === "kato");
  const kato = needsSignIn ? await signedInState(browser, dev, "kato") : undefined;
  for (const e of entries) {
    const scenario = e.scenario ? scenarios[e.scenario] : undefined;
    const options: BrowserContextOptions = {
      viewport: { width: e.width, height: e.height },
      deviceScaleFactor: 2,
      isMobile: e.width < 768,
      hasTouch: e.width < 768,
      colorScheme: e.scheme,
      // The mocks are in Japanese, with times in Japan; the screens follow the browser (design-spec 1.2, 6.10).
      locale: "ja-JP",
      timezoneId: "Asia/Tokyo",
      storageState: scenario?.session === "kato" ? kato : undefined,
    };
    // A fresh profile for each extension page, so that what one saved does not show in the next.
    const profile = e.extension ? mkdtempSync(join(tmpdir(), "wild-thread-visual-")) : null;
    const context = profile
      ? await chromium.launchPersistentContext(profile, {
          ...options,
          channel: "chromium",
          args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
        })
      : await browser.newContext(options);
    await stayLocal(context);
    const page = await context.newPage();
    // Fonts and menus arrive after load (fonts.css is fetched, menus open on the next frame).
    await page.goto(expand(e.url), { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    await scenario?.run(page, context, dev);
    const box = e.around ? await page.locator(e.around).boundingBox() : null;
    if (e.around && !box) throw new Error(`${e.name}: no ${e.around}`);
    const top = box ? box.y + (await page.evaluate(() => scrollY)) - 30 : 0;
    const actual = await page.screenshot(
      box ? { fullPage: true, clip: { x: 0, y: top, width: e.width, height: e.height } } : {},
    );
    await context.close();
    if (profile) rmSync(profile, { recursive: true, force: true });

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
