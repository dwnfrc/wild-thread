import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { databasePath, loadConfig, parsePort } from "./config";

describe("loadConfig", () => {
  test("既定値は共有、./data、info", () => {
    expect(loadConfig({})).toEqual({ mode: "shared", dataDir: resolve("./data"), logLevel: "info", port: 4310 });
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

describe("databasePath", () => {
  test("共有は DATA_DIR の直下、ローカルは DATA_DIR/.local/（ADR-023、ADR-025）", () => {
    expect(databasePath({ mode: "shared", dataDir: "/data" })).toBe("/data/wild-thread.sqlite");
    expect(databasePath({ mode: "local", dataDir: "/data" })).toBe("/data/.local/wild-thread.sqlite");
  });
});
