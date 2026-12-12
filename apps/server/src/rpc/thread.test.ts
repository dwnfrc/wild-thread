import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { screenshotMaxBytes } from "@wild-thread/contract";
import { eq } from "drizzle-orm";
import { demo, reasonOf, useApiTestResources, webp } from "../api-test-support";
import * as t from "../db/schema";

const { start } = useApiTestResources();

const anchor = {
  version: 1,
  kind: "element",
  selector: "#cta-free",
  text: "無料で始める",
  prefix: null,
  suffix: null,
} as const;
const newThread = {
  pagePath: "/pricing",
  pageOrigin: "http://localhost:4320",
  anchor,
  pageVersion: "v12",
  body: "色を変えたい",
};

/** A clock that tests move forward by hand. */
function clock(start = "2026-12-10T01:00:00.000Z") {
  let now = new Date(start).getTime();
  return { now: () => new Date(now), advance: (ms: number) => (now += ms) };
}

describe("thread.list", () => {
  test("更新の新しい順に、絞り込みに当てはまるものと、ページの絞り込みを反映した件数と、全ページを返す", async () => {
    const api = start();
    const all = await api.client("tanaka").thread.list({ status: "all" });
    expect(all.threads.map((x) => x.firstComment.body)).toEqual([
      demo.pricingButton[1],
      demo.pricingTable[1],
      demo.pricingDiscount[1],
      demo.homeHeading[1],
      demo.homeFeatures[1],
      demo.homeFooter[1],
    ]);
    expect(all.counts).toEqual({ open: 4, resolved: 2 });
    expect(all.pages).toEqual(["/", "/pricing"]);

    const discount = all.threads[2];
    expect(discount).toMatchObject({
      pagePath: "/pricing",
      status: "open",
      anchorStatus: "lost",
      hasScreenshot: false,
      resolvedBy: null,
      replyCount: 2,
      anchor: { version: 1, kind: "text", text: "年額なら2か月分お得" },
      firstComment: { authorName: "田中", authorId: api.idOf("tanaka") },
    });

    const resolvedHome = await api.client("tanaka").thread.list({ status: "resolved", pagePath: "/" });
    expect(resolvedHome.threads.map((x) => x.firstComment.body)).toEqual([demo.homeFeatures[1], demo.homeFooter[1]]);
    expect(resolvedHome.threads[0]?.resolvedBy).toEqual({ id: api.idOf("kato"), name: "加藤" });
    expect(resolvedHome.counts).toEqual({ open: 1, resolved: 2 });
    expect(resolvedHome.pages).toEqual(["/", "/pricing"]);
  });

  test("状態とページの形が違えば VALIDATION", async () => {
    const api = start();
    // @ts-expect-error The contract allows only open, resolved and all.
    expect(await reasonOf(api.client("kato").thread.list({ status: "closed" }))).toBe("VALIDATION");
    for (const pagePath of ["pricing", "//evil.example/x", "/a\nb"]) {
      expect(await reasonOf(api.client("kato").thread.list({ status: "all", pagePath }))).toBe("VALIDATION");
    }
  });
});

describe("thread.listForPage と get", () => {
  test("listForPage はそのページの未解決だけを、最初のコメントを先頭にして返す", async () => {
    const api = start();
    const { threads } = await api.client("tanaka").thread.listForPage({ pagePath: "/" });
    expect(threads.map((x) => x.comments.map((c) => c.body))).toEqual([[demo.homeHeading[1]]]);
    const pricing = await api.client("tanaka").thread.listForPage({ pagePath: "/pricing" });
    expect(pricing.threads).toHaveLength(3);
    expect(pricing.threads.find((x) => x.comments[0]?.body === demo.pricingDiscount[1])?.comments).toHaveLength(3);
  });

  test("listForPage のページの形が違えば VALIDATION", async () => {
    const api = start();
    for (const pagePath of ["pricing", "//evil.example", "/\\evil.example", ""]) {
      expect(await reasonOf(api.client("kato").thread.listForPage({ pagePath }))).toBe("VALIDATION");
    }
  });

  test("get は解決済みも返し、ないものは THREAD_DELETED、UUID でなければ VALIDATION", async () => {
    const api = start();
    const id = api.threadOn(...demo.homeFooter);
    const { thread } = await api.client("tanaka").thread.get({ id: id.toUpperCase() });
    expect(thread).toMatchObject({ id, status: "resolved", resolvedBy: { name: "佐藤" }, anchorStatus: "lost" });
    expect(thread.comments.map((c) => c.body)).toEqual(["リンク切れ", "直しました"]);
    expect(await reasonOf(api.client("tanaka").thread.get({ id: Bun.randomUUIDv7() }))).toBe("THREAD_DELETED");
    expect(await reasonOf(api.client("tanaka").thread.get({ id: "123" }))).toBe("VALIDATION");
  });
});

describe("thread.create", () => {
  test("書いた人の名前でスレッドと最初のコメントを作り、UUID v7 を振る", async () => {
    const c = clock();
    const api = start({ now: c.now });
    const { thread } = await api.client("tanaka").thread.create(newThread);
    expect(thread.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(thread).toMatchObject({
      pagePath: "/pricing",
      anchor,
      pageVersion: "v12",
      status: "open",
      anchorStatus: "unchecked",
      hasScreenshot: false,
      resolvedBy: null,
      createdAt: "2026-12-10T01:00:00.000Z",
      updatedAt: "2026-12-10T01:00:00.000Z",
      comments: [{ authorName: "田中", authorId: api.idOf("tanaka"), body: "色を変えたい" }],
    });
    const row = api.db.select().from(t.thread).where(eq(t.thread.id, thread.id)).get();
    expect(row?.createdBy).toBe(api.idOf("tanaka"));
    expect(row?.firstCommentId).toBe(thread.comments[0]?.id ?? "?");
  });

  test("本文、ページ、オリジン、位置の形が違えば VALIDATION", async () => {
    const api = start();
    const bad = [
      { body: "" },
      { body: "   " },
      { body: "あ".repeat(5001) },
      { pagePath: "//evil.example" },
      { pagePath: "/\\evil.example" },
      { pageOrigin: "file:///tmp/a.html" },
      { pageOrigin: "localhost:4320" },
      { anchor: { ...anchor, version: 2 } },
      { anchor: { ...anchor, kind: "region" } },
      { anchor: { ...anchor, selector: "" } },
      { anchor: { ...anchor, selector: "a\n\n## X" } },
      { anchor: { ...anchor, text: "あ".repeat(121) } },
      { anchor: { ...anchor, kind: "text", text: "" } },
      { anchor: { ...anchor, kind: "text", text: "引用", prefix: "あ".repeat(33) } },
    ];
    for (const patch of bad) {
      const input = { ...newThread, ...patch } as typeof newThread;
      expect([JSON.stringify(patch), await reasonOf(api.client("kato").thread.create(input))]).toEqual([
        JSON.stringify(patch),
        "VALIDATION",
      ]);
    }
  });

  test("create と reply を合わせて、1ユーザー1分に60回まで", async () => {
    const c = clock();
    const api = start({ now: c.now });
    const kato = api.client("kato");
    const { thread } = await kato.thread.create(newThread);
    for (let i = 1; i < 60; i += 1) {
      await (i % 2 ? kato.thread.reply({ threadId: thread.id, body: `返信 ${i}` }) : kato.thread.create(newThread));
    }
    expect(await reasonOf(kato.thread.reply({ threadId: thread.id, body: "61回目" }))).toBe("RATE_LIMITED");
    expect(await reasonOf(kato.thread.create(newThread))).toBe("RATE_LIMITED");
    // Other people have their own count.
    await api.client("sato").thread.reply({ threadId: thread.id, body: "別の人" });
    c.advance(60_001);
    await kato.thread.reply({ threadId: thread.id, body: "1分後" });
  });
});

describe("thread.uploadScreenshot", () => {
  test("DATA_DIR/screenshots/<ID>.webp に置き、hasScreenshot を立てる。上書きもできる", async () => {
    const api = start();
    const threadId = api.threadOn(...demo.pricingButton);
    await api.client("kato").thread.uploadScreenshot({ threadId, image: webp(64) });
    const file = join(api.config.dataDir, "screenshots", `${threadId}.webp`);
    expect(Bun.file(file).size).toBe(64);
    expect((await api.client("kato").thread.get({ id: threadId })).thread.hasScreenshot).toBe(true);
    await api.client("kato").thread.uploadScreenshot({ threadId, image: webp(128) });
    expect(Bun.file(file).size).toBe(128);
  });

  test("WebP でなければ VALIDATION、2MB を超えれば FILE_TOO_LARGE、ないスレッドは THREAD_DELETED", async () => {
    const api = start();
    const kato = api.client("kato");
    const threadId = api.threadOn(...demo.pricingButton);
    const png = new File([new Uint8Array(32)], "a.png", { type: "image/png" });
    const fakeWebp = new File([new Uint8Array(32)], "a.webp", { type: "image/webp" });
    expect(await reasonOf(kato.thread.uploadScreenshot({ threadId, image: png }))).toBe("VALIDATION");
    expect(await reasonOf(kato.thread.uploadScreenshot({ threadId, image: fakeWebp }))).toBe("VALIDATION");
    expect(await reasonOf(kato.thread.uploadScreenshot({ threadId, image: webp(screenshotMaxBytes + 1) }))).toBe(
      "FILE_TOO_LARGE",
    );
    expect(await reasonOf(kato.thread.uploadScreenshot({ threadId: Bun.randomUUIDv7(), image: webp() }))).toBe(
      "THREAD_DELETED",
    );
    expect(existsSync(join(api.config.dataDir, "screenshots", `${threadId}.webp`))).toBe(false);
  });

  test("同時に送った2枚はどちらかが残り、削除と重なってもファイルを残さない", async () => {
    const api = start();
    const kato = api.client("kato");
    const threadId = api.threadOn(...demo.pricingButton);
    const file = join(api.config.dataDir, "screenshots", `${threadId}.webp`);
    await Promise.all([
      kato.thread.uploadScreenshot({ threadId, image: webp(40) }),
      kato.thread.uploadScreenshot({ threadId, image: webp(80) }),
    ]);
    expect([40, 80]).toContain(Bun.file(file).size);

    const settled = await Promise.allSettled([
      kato.thread.uploadScreenshot({ threadId, image: webp(64) }),
      kato.thread.delete({ threadId }),
    ]);
    expect(settled[1]?.status).toBe("fulfilled");
    expect(existsSync(file)).toBe(false);
    expect(await reasonOf(kato.thread.uploadScreenshot({ threadId, image: webp() }))).toBe("THREAD_DELETED");
    expect(existsSync(file)).toBe(false);
  });
});

describe("thread.reply", () => {
  test("解決済みにも返信でき、状態は変えずに更新日時を進める", async () => {
    const c = clock();
    const api = start({ now: c.now });
    const threadId = api.threadOn(...demo.homeFeatures);
    const { comment, thread } = await api.client("tanaka").thread.reply({ threadId, body: "  ありがとう  " });
    expect(comment).toMatchObject({ authorName: "田中", authorId: api.idOf("tanaka"), body: "ありがとう" });
    expect(thread).toMatchObject({ status: "resolved", replyCount: 2, updatedAt: "2026-12-10T01:00:00.000Z" });
  });

  test("空の本文は VALIDATION、ないスレッドは THREAD_DELETED", async () => {
    const api = start();
    const threadId = api.threadOn(...demo.homeFeatures);
    expect(await reasonOf(api.client("kato").thread.reply({ threadId, body: "" }))).toBe("VALIDATION");
    expect(await reasonOf(api.client("kato").thread.reply({ threadId: Bun.randomUUIDv7(), body: "x" }))).toBe(
      "THREAD_DELETED",
    );
  });
});

describe("thread.resolve と reopen", () => {
  test("解決すると解決した人と日時が入り、未解決に戻すと消える", async () => {
    const c = clock();
    const api = start({ now: c.now });
    const threadId = api.threadOn(...demo.pricingButton);
    const resolved = await api.client("sato").thread.resolve({ threadId });
    expect(resolved.thread).toMatchObject({
      status: "resolved",
      resolvedBy: { id: api.idOf("sato"), name: "佐藤" },
      resolvedAt: "2026-12-10T01:00:00.000Z",
      updatedAt: "2026-12-10T01:00:00.000Z",
    });
    c.advance(60_000);
    // Resolving again keeps the first resolver and time.
    const again = await api.client("kato").thread.resolve({ threadId });
    expect(again.thread).toMatchObject({ resolvedBy: { name: "佐藤" }, updatedAt: "2026-12-10T01:00:00.000Z" });

    const reopened = await api.client("kato").thread.reopen({ threadId });
    expect(reopened.thread).toMatchObject({
      status: "open",
      resolvedBy: null,
      resolvedAt: null,
      updatedAt: "2026-12-10T01:01:00.000Z",
    });
    c.advance(60_000);
    const reopenedAgain = await api.client("kato").thread.reopen({ threadId });
    expect(reopenedAgain.thread.updatedAt).toBe("2026-12-10T01:01:00.000Z");
  });

  test("ないスレッドは THREAD_DELETED、UUID でなければ VALIDATION", async () => {
    const api = start();
    expect(await reasonOf(api.client("kato").thread.resolve({ threadId: Bun.randomUUIDv7() }))).toBe("THREAD_DELETED");
    expect(await reasonOf(api.client("kato").thread.reopen({ threadId: Bun.randomUUIDv7() }))).toBe("THREAD_DELETED");
    expect(await reasonOf(api.client("kato").thread.resolve({ threadId: "x" }))).toBe("VALIDATION");
    expect(await reasonOf(api.client("kato").thread.reopen({ threadId: "x" }))).toBe("VALIDATION");
  });
});

describe("thread.delete", () => {
  test("返信とスクリーンショットも消す。もうないスレッドの削除も通る", async () => {
    const api = start();
    const threadId = api.threadOn(...demo.pricingButton);
    await api.client("kato").thread.uploadScreenshot({ threadId, image: webp() });
    const file = join(api.config.dataDir, "screenshots", `${threadId}.webp`);
    expect(existsSync(file)).toBe(true);
    expect(await api.client("kato").thread.delete({ threadId })).toEqual({ ok: true });
    expect(existsSync(file)).toBe(false);
    expect(api.db.select().from(t.comment).where(eq(t.comment.threadId, threadId)).all()).toEqual([]);
    expect(await reasonOf(api.client("kato").thread.get({ id: threadId }))).toBe("THREAD_DELETED");
    expect(await api.client("kato").thread.delete({ threadId })).toEqual({ ok: true });
    expect(await reasonOf(api.client("kato").thread.delete({ threadId: "x" }))).toBe("VALIDATION");
  });
});

describe("thread.reportAnchors", () => {
  test("位置の結果と確かめた日時を入れ、updatedAt は変えない。lost_at は最初に見つからなかったときだけ入れる", async () => {
    const c = clock();
    const api = start({ now: c.now });
    const table = api.threadOn(...demo.pricingTable);
    const discount = api.threadOn(...demo.pricingDiscount);
    const row = (id: string) => api.db.select().from(t.thread).where(eq(t.thread.id, id)).get();
    const before = row(table);

    await api.client("tanaka").thread.reportAnchors({ results: [{ threadId: table, status: "lost" }] });
    expect(row(table)).toMatchObject({ anchorStatus: "lost", lostAt: c.now(), anchorCheckedAt: c.now() });
    expect(row(table)?.updatedAt).toEqual(before?.updatedAt ?? new Date(0));

    c.advance(60_000);
    await api.client("tanaka").thread.reportAnchors({
      results: [
        { threadId: table, status: "found" },
        { threadId: discount, status: "lost" },
        { threadId: Bun.randomUUIDv7(), status: "found" },
      ],
    });
    expect(row(table)).toMatchObject({ anchorStatus: "found", lostAt: new Date("2026-12-10T01:00:00.000Z") });
    // The demo thread was lost before (design-spec 8); its first time stays.
    expect(row(discount)?.lostAt).toEqual(new Date("2026-12-06T09:00:00+09:00"));

    c.advance(60_000);
    await api.client("tanaka").thread.reportAnchors({ results: [{ threadId: table, status: "lost" }] });
    expect(row(table)?.lostAt).toEqual(new Date("2026-12-10T01:00:00.000Z"));
  });

  test("101件以上と、found と lost のほかは VALIDATION", async () => {
    const api = start();
    const threadId = api.threadOn(...demo.pricingTable);
    const results = Array.from({ length: 101 }, () => ({ threadId, status: "found" as const }));
    expect(await reasonOf(api.client("kato").thread.reportAnchors({ results }))).toBe("VALIDATION");
    expect(
      // @ts-expect-error unchecked is the server's own state, not a result a page reports.
      await reasonOf(api.client("kato").thread.reportAnchors({ results: [{ threadId, status: "unchecked" }] })),
    ).toBe("VALIDATION");
  });
});
