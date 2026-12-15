// make icons: draws the favicon and the extension's icons from the mark and the design tokens (design-spec 4.4).
// The images are committed: they change only with the mark or its colors, and drawing the PNGs takes a browser
// (the e2e container's Chromium). packages/ui/src/mark-shape.test.ts fails when favicon.svg falls behind.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { chromium } from "@playwright/test";
import { convertTokens } from "../packages/tokens/src/convert.ts";
import { markIconSvg } from "../packages/ui/src/mark-shape.ts";

const svg = markIconSvg(convertTokens(JSON.parse(readFileSync("docs/06_design-tokens.json", "utf8"))));
const favicon = "apps/admin/src/assets/favicon.svg";
const pngs: [string, number][] = [
  ["apps/admin/src/assets/favicon-32.png", 32],
  // WXT puts public/icon/<size>.png into the manifest's icons.
  ...[16, 32, 48, 128].map((size): [string, number] => [`apps/extension/public/icon/${size}.png`, size]),
];

// Drawn first and written together, so that a failure leaves the old set whole rather than a new SVG beside old PNGs.
const drawn: [string, Buffer | string][] = [[favicon, svg]];
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 256, height: 256 }, deviceScaleFactor: 1 });
  for (const [path, size] of pngs) {
    await page.setContent(
      `<style>body{margin:0}img{display:block}</style><img width="${size}" height="${size}" src="data:image/svg+xml,${encodeURIComponent(svg)}">`,
    );
    const image = page.locator("img");
    await image.evaluate((img: HTMLImageElement) => img.decode());
    drawn.push([path, await image.screenshot({ omitBackground: true })]);
  }
} finally {
  await browser.close();
}
for (const [path, content] of drawn) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  console.log(`icons: ${path}`);
}
