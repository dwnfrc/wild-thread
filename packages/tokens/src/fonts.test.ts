import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { buildFonts, fontFamilyNames } from "./fonts";

const fonts = buildFonts();

test("every face points at a woff2 file that exists", () => {
  const named = [...fonts.css.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1] ?? "");
  expect(named.length).toBeGreaterThan(100);
  for (const name of named) {
    const path = fonts.files.get(name);
    expect(path, name).toBeDefined();
    expect(existsSync(path ?? ""), name).toBe(true);
  }
  expect(fonts.files.size).toBe(new Set(named).size);
});

test("the faces use wild-thread's own family names, the ones the tokens list first", () => {
  const tokens = JSON.parse(readFileSync(join(process.cwd(), "docs/06_design-tokens.json"), "utf8"));
  const sans: string[] = tokens.primitive.font.family.sans.$value;
  expect(sans.slice(0, 2)).toEqual(fontFamilyNames);
  const used = new Set([...fonts.css.matchAll(/font-family:"([^"]+)"/g)].map((m) => m[1]));
  expect([...used]).toEqual(fontFamilyNames);
  expect(fonts.css).not.toMatch(/font-family:"(Inter|Noto Sans JP)"/);
});

test("Inter has 400 to 700 and Noto Sans JP 400, 500 and 700, each split by unicode-range", () => {
  const weights = (family: string) =>
    new Set(
      [...fonts.css.matchAll(new RegExp(`font-family:"${family}"[^}]*font-weight:(\\d+)`, "g"))].map((m) => m[1]),
    );
  expect([...weights("wt-inter")]).toEqual(["400", "500", "600", "700"]);
  expect([...weights("wt-noto-sans-jp")]).toEqual(["400", "500", "700"]);
  expect(
    fonts.css
      .split("\n")
      .filter(Boolean)
      .every((rule) => rule.includes("unicode-range:")),
  ).toBe(true);
});
