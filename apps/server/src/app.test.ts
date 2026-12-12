import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { createApp } from "./app";
import { memoryLogger, useTestResources } from "./test-support";

const { migratedDb, tempDataDir } = useTestResources();

describe("GET /healthz", () => {
  test("DB の表を読めれば ok を返す", async () => {
    const { log } = memoryLogger();
    const app = createApp({ db: migratedDb(join(tempDataDir(), "wild-thread.sqlite")), log });
    const res = await app.handle(new Request("http://localhost/healthz"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  test("DB に問い合わせられなければ 503 を返し、ERROR のログを出す", async () => {
    const { log, lines } = memoryLogger();
    const db = migratedDb(join(tempDataDir(), "wild-thread.sqlite"));
    const app = createApp({ db, log });
    db.$client.close();
    const res = await app.handle(new Request("http://localhost/healthz"));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false });
    expect(lines).toContainEqual(expect.objectContaining({ level: "error", event: "healthz.failed" }));
  });
});
