// The favicons and the extension's icons (design-spec 4.4). What is served must be the committed image (make icons), and
// each PNG must be the size it is named for.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";

const committed = {
  "image/svg+xml": "apps/admin/src/assets/favicon.svg",
  "image/png": "apps/admin/src/assets/favicon-32.png",
} as const;

/** Width and height from a PNG's header (IHDR, right after the 8-byte signature and the chunk's length and type). */
export function pngSize(bytes: Buffer): { width: number; height: number } {
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** Checks the admin's favicons and returns their URLs. */
export async function expectFavicons(page: Page): Promise<string[]> {
  const links = page.locator('link[rel="icon"]');
  await expect(links).toHaveCount(2);
  const icons = await links.evaluateAll((all) =>
    all.map((link) => ({ href: (link as HTMLLinkElement).href, type: link.getAttribute("type") ?? "" })),
  );
  expect(icons.map((icon) => icon.type)).toEqual(Object.keys(committed));
  for (const icon of icons) {
    const res = await page.request.get(icon.href);
    expect(res.status(), icon.href).toBe(200);
    expect(res.headers()["content-type"]).toContain(icon.type);
    const file = committed[icon.type as keyof typeof committed];
    const body = await res.body();
    expect(body.equals(readFileSync(join(process.cwd(), file))), `${icon.href} is ${file}`).toBe(true);
    if (icon.type === "image/png") expect(pngSize(body), file).toEqual({ width: 32, height: 32 });
  }
  return icons.map((icon) => icon.href);
}
