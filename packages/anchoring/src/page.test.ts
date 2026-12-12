import { describe, expect, test } from "vitest";
import { pagePathOf, readPageVersion } from "./page";
import { loadPage } from "./test-document";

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

  test("クエリとハッシュは URL.pathname に入らないので、同じページになる", () => {
    const a = new URL("http://localhost:5173/pricing/?plan=team#faq");
    const b = new URL("https://staging.example.com/pricing");
    expect(pagePathOf(a.pathname)).toBe(pagePathOf(b.pathname));
  });
});

describe("ページのバージョン（ADR-010）", () => {
  test("meta name=wild-thread-version の content を読む", () => {
    loadPage('<html><head><meta name="wild-thread-version" content=" v2.3.1 "></head><body></body></html>');
    expect(readPageVersion()).toBe("v2.3.1");
  });

  test("ないとき、空のときは null", () => {
    loadPage("<html><head></head><body></body></html>");
    expect(readPageVersion(document)).toBeNull();
    loadPage('<html><head><meta name="wild-thread-version" content="  "></head><body></body></html>');
    expect(readPageVersion(document)).toBeNull();
  });

  test("API の上限の200文字で切る", () => {
    loadPage(`<html><head><meta name="wild-thread-version" content="${"a".repeat(250)}"></head><body></body></html>`);
    expect(readPageVersion()).toBe("a".repeat(200));
  });
});
