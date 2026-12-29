import { describe, expect, test } from "vitest";
import { urlMax } from "./limits";
import { pagePathOf } from "./page-path";

describe("ページのパス（ADR-021）", () => {
  test.each([
    ["/", "/"],
    ["", "/"],
    ["/pricing", "/pricing"],
    ["/pricing/", "/pricing"],
    ["/docs/guide//", "/docs/guide"],
    ["//pricing", "/pricing"],
    ["/a//b", "/a//b"],
    ["/%E6%96%99%E9%87%91/", "/%E6%96%99%E9%87%91"],
  ])("%s は %s", (pathname, path) => {
    expect(pagePathOf(pathname)).toBe(path);
  });

  test("API の上限の2048文字で切る", () => {
    expect(pagePathOf(`/${"a".repeat(3000)}/`)).toBe(`/${"a".repeat(2047)}`);
  });

  test("途中にスラッシュがいくつ並んでいても、時間がかからない（ゲストが API で保存できるため）", () => {
    const startedAt = performance.now();
    for (let i = 0; i < 2000; i++) pagePathOf(`/a${"/".repeat(urlMax - 3)}${i % 10}`);
    expect(performance.now() - startedAt).toBeLessThan(500);
  });

  test("クエリとハッシュは URL.pathname に入らないので、同じページになる", () => {
    const a = new URL("http://localhost:5173/pricing/?plan=team#faq");
    const b = new URL("https://staging.example.com/pricing");
    expect(pagePathOf(a.pathname)).toBe(pagePathOf(b.pathname));
  });
});
