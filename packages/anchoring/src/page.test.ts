import { describe, expect, test } from "vitest";
import { readPageVersion } from "./page";
import { loadPage } from "./test-document";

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
