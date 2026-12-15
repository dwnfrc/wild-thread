import { readFileSync } from "node:fs";
import { join } from "node:path";
import { markFilter, tokenCss } from "virtual:wild-thread/tokens";
import { describe, expect, test } from "vitest";
import { markIconSvg } from "./mark-shape";

describe("favicon と拡張機能のアイコン（design-spec 4.4）", () => {
  test("コミットした favicon.svg は、今のトークンと印の形から書くものと同じ（違えば make icons で作り直す）", () => {
    const committed = readFileSync(join(process.cwd(), "apps/admin/src/assets/favicon.svg"), "utf8");
    expect(committed).toBe(markIconSvg({ css: tokenCss, markFilter }));
  });

  test("藍の印の下に、白い縁を敷く", () => {
    const svg = markIconSvg({ css: ":root { --wt-color-ink: #123456; --wt-color-on-ink: #fefefe; }", markFilter });
    const edge = svg.indexOf('fill="#fefefe" stroke="#fefefe"');
    const ink = svg.indexOf('fill="#123456"');
    expect(edge).toBeGreaterThan(0);
    expect(ink).toBeGreaterThan(edge);
  });

  test("トークンに色がなければ、書かずに止める", () => {
    expect(() => markIconSvg({ css: ":root { --wt-color-ink: #123456; }", markFilter })).toThrow("--wt-color-on-ink");
  });
});
