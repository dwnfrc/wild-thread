import { describe, expect, test } from "bun:test";
import { createApp } from "./app";
import { databasePath } from "./config";
import { memoryLogger, testAuthSecret, useTestResources } from "./test-support";

const { migratedDb, testConfig } = useTestResources();

function app(close = false) {
  const { log, lines } = memoryLogger();
  const config = testConfig("shared");
  const db = migratedDb(databasePath(config));
  const server = createApp({ db, log, config, secret: testAuthSecret, local: null, adminDir: config.dataDir });
  if (close) db.$client.close();
  return { server, lines };
}

describe("GET /healthz", () => {
  test("DB の表を読めれば ok を返す", async () => {
    const res = await app().server.handle(new Request("http://localhost/healthz"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  test("DB に問い合わせられなければ 503 を返し、ERROR のログを出す", async () => {
    const { server, lines } = app(true);
    const res = await server.handle(new Request("http://localhost/healthz"));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false });
    expect(lines).toContainEqual(expect.objectContaining({ level: "error", event: "healthz.failed" }));
  });
});
