import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Fonts } from "@wild-thread/tokens/fonts";
import { createApp } from "./app";
import { databasePath } from "./config";
import { fontHandler } from "./fonts";
import { memoryLogger, testAuthSecret, useTestResources } from "./test-support";

const { migratedDb, testConfig } = useTestResources();

function app(close = false, buildFonts?: () => Fonts) {
  const { log, lines } = memoryLogger();
  const config = testConfig("shared");
  const db = migratedDb(databasePath(config));
  const server = createApp({
    db,
    log,
    config,
    secret: testAuthSecret,
    local: null,
    adminDir: config.dataDir,
    overlayFile: join(config.dataDir, "overlay.js"),
    buildFonts,
  });
  if (close) db.$client.close();
  return { server, lines, config };
}

describe("GET /overlay.js", () => {
  test("ページ上の画面のスクリプトを、取り直させる設定で返す", async () => {
    const { server, config } = app();
    writeFileSync(join(config.dataDir, "overlay.js"), "console.log(1)");
    const res = await server.handle(new Request("http://localhost/overlay.js"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await res.text()).toBe("console.log(1)");
  });

  test("ビルドがなければ 404", async () => {
    const res = await app().server.handle(new Request("http://localhost/overlay.js"));
    expect(res.status).toBe(404);
  });
});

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

describe("GET /assets/fonts/（ADR-009）", () => {
  const get = (path: string, origin?: string) =>
    app().server.handle(new Request(`http://localhost${path}`, { headers: origin ? { origin } : {} }));

  test("fonts.css は wild-thread 専用の名前の @font-face で、どのオリジンにも資格情報なしで許す", async () => {
    const res = await get("/assets/fonts/fonts.css", "https://staging.example.com");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/css; charset=utf-8");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
    const css = await res.text();
    expect(css).toContain('font-family:"wt-inter"');
    expect(css).toContain('font-family:"wt-noto-sans-jp"');
  });

  test("Origin のない要求にも、どのオリジンにも許す印を付ける（共有のキャッシュが別のサイトに渡すため）", async () => {
    const res = await get("/assets/fonts/fonts.css");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("cache-control")).toBe("public, max-age=86400");
  });

  test("ローカルでは、Origin のない要求（管理画面）への答えにも Vary: Origin を付ける（ブラウザのキャッシュがページに渡すため）", async () => {
    const { log } = memoryLogger();
    const handle = fontHandler(log, "local", () => ({ css: "@font-face{}", files: new Map() }));
    const res = await handle(new Request("http://localhost:4310/assets/fonts/fonts.css"), "fonts.css");
    expect(res.headers.get("vary")).toBe("Origin");
    expect(res.headers.get("cache-control")).toBe("private, max-age=86400");
  });

  test("fonts.css が名指すファイルを woff2 で返す", async () => {
    const css = await (await get("/assets/fonts/fonts.css")).text();
    const file = /url\(([^)]+)\)/.exec(css)?.[1] ?? "";
    const res = await get(`/assets/fonts/${file}`, "https://staging.example.com");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("font/woff2");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(1000);
  });

  test("fonts.css にないファイルとパスの外は 404", async () => {
    for (const path of [
      "/assets/fonts/inter-latin-400-normal.woff",
      "/assets/fonts/nothing.woff2",
      "/assets/fonts/..%2F..%2Fpackage.json",
    ]) {
      expect((await get(path)).status, path).toBe(404);
    }
  });

  test("フォントの一覧を作れないときは、その要求だけが中身を明かさない 500 になり、原因をログに出す", async () => {
    const { server, lines } = app(false, () => {
      throw new Error("ENOENT: /app/node_modules/@fontsource/inter/400.css");
    });
    const res = await server.handle(new Request("http://localhost/assets/fonts/fonts.css"));
    expect(res.status).toBe(500);
    const body = await res.text();
    expect(body).toContain("UNEXPECTED");
    expect(body).not.toContain("node_modules");
    expect(res.headers.get("x-request-id")).toBeTruthy();
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(lines).toContainEqual(
      expect.objectContaining({ level: "error", procedure: "/assets/fonts/fonts.css", status: 500 }),
    );
    const health = await server.handle(new Request("http://localhost/healthz"));
    expect(health.status).toBe(200);
  });

  test("fonts.css にあるのにファイルがなければ 500", async () => {
    const { server } = app(false, () => ({ css: "", files: new Map([["gone.woff2", "/nowhere/gone.woff2"]]) }));
    expect((await server.handle(new Request("http://localhost/assets/fonts/gone.woff2"))).status).toBe(500);
  });
});
