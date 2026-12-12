import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import {
  databasePath,
  distributedExtensionIds,
  loadConfig,
  parseExtensionIds,
  parsePort,
  parsePublicUrl,
  parseTrustedProxies,
} from "./config";

describe("loadConfig", () => {
  test("既定値は共有、./data、info", () => {
    expect(loadConfig({})).toEqual({
      mode: "shared",
      dataDir: resolve("./data"),
      logLevel: "info",
      port: 4310,
      publicOrigin: "http://localhost:4310",
      authSecret: null,
      extensionIds: [...distributedExtensionIds],
      trustedProxies: [],
    });
  });

  test("BETTER_AUTH_SECRET は空なら null（DATA_DIR/secret を使う）", () => {
    expect(loadConfig({ BETTER_AUTH_SECRET: "" }).authSecret).toBeNull();
    expect(loadConfig({ BETTER_AUTH_SECRET: "k".repeat(40) }).authSecret).toBe("k".repeat(40));
  });

  test("WILD_THREAD_MODE と LOG_LEVEL の決まっていない値は起動を止める", () => {
    expect(() => loadConfig({ WILD_THREAD_MODE: "Local" })).toThrow("WILD_THREAD_MODE");
    expect(() => loadConfig({ LOG_LEVEL: "trace" })).toThrow("LOG_LEVEL");
  });
});

describe("parsePort", () => {
  test("空なら既定値、1〜65535 の整数だけを受ける", () => {
    expect(parsePort("PORT", undefined, 4310)).toBe(4310);
    expect(parsePort("PORT", "", 4310)).toBe(4310);
    expect(parsePort("PORT", "4311", 4310)).toBe(4311);
    for (const bad of ["0", "65536", "abc", "4311.5", " 4311", "-1", "0x10"]) {
      expect(() => parsePort("PORT", bad, 4310)).toThrow("PORT");
    }
  });
});

describe("parsePublicUrl", () => {
  test("空なら既定値、末尾の / は落としてオリジンにする", () => {
    expect(parsePublicUrl(undefined, "http://localhost:4310")).toBe("http://localhost:4310");
    expect(parsePublicUrl("", "http://localhost:4310")).toBe("http://localhost:4310");
    expect(parsePublicUrl("https://Review.Example.com/", "http://localhost:4310")).toBe("https://review.example.com");
  });

  test("http(s) の URL でないもの、パスやクエリのあるものは起動を止める", () => {
    for (const bad of [
      "review.example.com",
      "ftp://example.com",
      "https://example.com/wt",
      "https://example.com/?a=1",
    ]) {
      expect(() => parsePublicUrl(bad, "http://localhost:4310")).toThrow("PUBLIC_URL");
    }
  });
});

describe("parseExtensionIds", () => {
  test("空なら配布している拡張機能の ID、カンマ区切りで複数を受ける", () => {
    expect(parseExtensionIds(undefined)).toEqual([...distributedExtensionIds]);
    expect(parseExtensionIds(" ")).toEqual([...distributedExtensionIds]);
    const a = "abcdefghijklmnopabcdefghijklmnop";
    const b = "ponmlkjihgfedcbaponmlkjihgfedcba";
    expect(parseExtensionIds(`${a}, ${b},`)).toEqual([a, b]);
  });

  test("拡張機能の ID の形（a〜p の32文字）でないものは起動を止める", () => {
    for (const bad of ["abc", "ABCDEFGHIJKLMNOPABCDEFGHIJKLMNOP", "abcdefghijklmnopabcdefghijklmnoz"]) {
      expect(() => parseExtensionIds(bad)).toThrow("EXTENSION_IDS");
    }
  });
});

describe("parseTrustedProxies", () => {
  test("IP アドレスと CIDR を受け、空なら信頼するプロキシはない", () => {
    expect(parseTrustedProxies(undefined)).toEqual([]);
    expect(parseTrustedProxies("")).toEqual([]);
    expect(parseTrustedProxies("172.17.0.1, 10.0.0.0/8,fd00::/8")).toEqual(["172.17.0.1", "10.0.0.0/8", "fd00::/8"]);
  });

  test("IP アドレスでないもの、長すぎる接頭辞は起動を止める", () => {
    for (const bad of ["proxy.local", "10.0.0.0/33", "fd00::/129", "10.0.0.0/8/1", "10.0.0.0/x"]) {
      expect(() => parseTrustedProxies(bad)).toThrow("TRUSTED_PROXIES");
    }
  });
});

describe("databasePath", () => {
  test("共有は DATA_DIR の直下、ローカルは DATA_DIR/.local/（ADR-023、ADR-025）", () => {
    expect(databasePath({ mode: "shared", dataDir: "/data" })).toBe("/data/wild-thread.sqlite");
    expect(databasePath({ mode: "local", dataDir: "/data" })).toBe("/data/.local/wild-thread.sqlite");
  });
});
