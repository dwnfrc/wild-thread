import { describe, expect, test } from "bun:test";
import { databasePath } from "../config";
import * as t from "../db/schema";
import { memoryLogger, useTestResources } from "../test-support";
import {
  consumeLoginCode,
  issueLoginCode,
  loginCodeTtlMs,
  startLoginCodeSweeper,
  sweepLoginCodes,
  withLoginCode,
} from "./login-codes";

const { migratedDb, testConfig } = useTestResources();

function dbWithUser() {
  const db = migratedDb(databasePath(testConfig("shared")));
  db.insert(t.user).values({ id: "u1", name: "加藤", email: "kato@example.com", role: "owner" }).run();
  return db;
}

describe("login_code の掃除（02-01 の6章）", () => {
  test("使ったものと期限の切れたものを消し、使える物は残す", () => {
    const db = dbWithUser();
    const at = new Date("2026-12-10T01:00:00Z");
    const used = issueLoginCode(db, "u1", "http://localhost:4320", at);
    consumeLoginCode(db, used, at, "http://localhost:4320");
    issueLoginCode(db, "u1", "http://localhost:4320", new Date(at.getTime() - loginCodeTtlMs));
    const live = issueLoginCode(db, "u1", "http://localhost:4320", at);
    expect(sweepLoginCodes(db, at)).toBe(2);
    expect(db.select().from(t.loginCode).all()).toHaveLength(1);
    expect(consumeLoginCode(db, live, at, "http://localhost:4320")).toBe("u1");
  });

  test("起動したときにも掃除する", () => {
    const db = dbWithUser();
    issueLoginCode(db, "u1", "http://localhost:4320", new Date("2020-01-01T00:00:00Z"));
    const { log, lines } = memoryLogger();
    const stop = startLoginCodeSweeper(db, log);
    stop();
    expect(db.select().from(t.loginCode).all()).toEqual([]);
    expect(lines).toContainEqual(expect.objectContaining({ event: "login_codes.swept", removed: 1 }));
  });
});

describe("withLoginCode", () => {
  test("ハッシュがなければ足し、あれば & でつなぐ", () => {
    expect(withLoginCode("https://a.example/p?q=1", "C")).toBe("https://a.example/p?q=1#wild-thread-code=C");
    expect(withLoginCode("https://a.example/#wild-thread=T", "C")).toBe(
      "https://a.example/#wild-thread=T&wild-thread-code=C",
    );
    expect(withLoginCode("https://x.chromiumapp.org/", "C")).toBe("https://x.chromiumapp.org/#wild-thread-code=C");
  });
});
