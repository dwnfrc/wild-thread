import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tokenCss } from "virtual:wild-thread/tokens";
import { expect, test } from "vitest";

const defined = new Set([...tokenCss.matchAll(/(--wt-[a-z0-9-]+):/g)].map((m) => m[1]));
// Tests run from the repository root (make test).
const dir = join(process.cwd(), "packages/overlay/src");
const cssFiles = readdirSync(dir).filter((f) => f.endsWith(".css"));

test("every CSS variable the page side uses is a token (CLAUDE.md: values come from the tokens)", () => {
  expect(cssFiles.length).toBeGreaterThan(1);
  for (const file of cssFiles) {
    const css = readFileSync(join(dir, file), "utf8");
    for (const [, name] of css.matchAll(/var\((--wt-[a-z0-9-]+)/g))
      expect(defined.has(name), `${file}: ${name}`).toBe(true);
  }
});

test("the page side's CSS has no colours of its own", () => {
  for (const file of cssFiles) {
    const css = readFileSync(join(dir, file), "utf8");
    expect(css, file).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
  }
});
