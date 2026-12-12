import { describe, expect, test } from "bun:test";
import { statSync, writeFileSync } from "node:fs";
import { loadAuthSecret, secretPath } from "./secret";
import { useTestResources } from "./test-support";

const { tempDataDir } = useTestResources();

describe("Better Auth の鍵（ADR-023）", () => {
  test("BETTER_AUTH_SECRET があればそれを使い、ファイルを作らない", () => {
    const dataDir = tempDataDir();
    expect(loadAuthSecret({ authSecret: "s".repeat(40), dataDir })).toBe("s".repeat(40));
    expect(Bun.file(secretPath(dataDir)).size).toBe(0);
  });

  test("空なら初回に作って DATA_DIR/secret（0600）に保存し、次からはそれを読む", () => {
    const dataDir = tempDataDir();
    const first = loadAuthSecret({ authSecret: null, dataDir });
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(statSync(secretPath(dataDir)).mode & 0o777).toBe(0o600);
    expect(loadAuthSecret({ authSecret: null, dataDir })).toBe(first);
  });

  test("空のファイルは、黙って作り直さずに止める（全員のログインが切れるため）", () => {
    const dataDir = tempDataDir();
    writeFileSync(secretPath(dataDir), "\n");
    expect(() => loadAuthSecret({ authSecret: null, dataDir })).toThrow("is empty");
  });
});
