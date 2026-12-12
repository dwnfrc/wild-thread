import { describe, expect, test } from "bun:test";
import { app } from "./app";

describe("GET /healthz", () => {
  test("ok を返す", async () => {
    const res = await app.handle(new Request("http://localhost/healthz"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
});
