import { describe, expect, test } from "bun:test";
import { DrizzleQueryError } from "drizzle-orm";
import { memoryLogger } from "./test-support";

describe("ログの error の項目", () => {
  test("drizzle の失敗した問い合わせは、問い合わせだけを出し、渡した値（トークンなど）は出さない", () => {
    const { log, lines } = memoryLogger();
    const cause = new Error("disk I/O error");
    const failed = new DrizzleQueryError('select * from "session" where "token" = ?', ["token-to-hide"], cause);
    log.error({ event: "x", error: new Error("Failed to get session", { cause: failed }) });
    const text = JSON.stringify(lines);
    expect(text).not.toContain("token-to-hide");
    expect(text).toContain('Failed query: select * from \\"session\\" where \\"token\\" = ?');
    expect(text).toContain("disk I/O error");
  });
});
