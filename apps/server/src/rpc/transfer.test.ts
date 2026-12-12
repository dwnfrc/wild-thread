import { describe, expect, test } from "bun:test";
import { type ExportFile, importMaxBytes } from "@wild-thread/contract";
import { eq } from "drizzle-orm";
import { demo, reasonOf, useApiTestResources } from "../api-test-support";
import * as t from "../db/schema";

const { start } = useApiTestResources();

const at = "2026-12-10T01:00:00.000Z";
const fixedNow = () => new Date(at);

const jsonFile = (value: unknown, prefix = "") =>
  new File([prefix + JSON.stringify(value)], "import.json", { type: "application/json" });

describe("transfer.exportMarkdown（02-01 の5章の形）", () => {
  test("絞り込みに当てはまるスレッドを、ページ順、古い順に、表示言語と時刻帯で書き出す", async () => {
    const api = start();
    const { markdown } = await api
      .client("kato")
      .transfer.exportMarkdown({ status: "open", pagePath: "/pricing", locale: "ja", timeZone: "Asia/Tokyo" });
    const id = (ref: readonly [string, string]) => api.threadOn(...ref);
    expect(markdown).toBe(
      [
        "## /pricing — 年額なら2か月分お得",
        `- ID: ${id(demo.pricingDiscount)}`,
        "- 状態: 未解決",
        "- 場所: テキスト「年額なら2か月分お得」",
        "- 田中（12/04 16:40）: 割引は2か月分ではなく1か月分です",
        "- 佐藤（12/05 09:12）: 確認します",
        "- 加藤（12/05 13:30）: 次の更新で直します",
        "",
        "## /pricing — フリースタンダードチーム メンバー3人10人無制限 ノート100件無制限無制限…",
        `- ID: ${id(demo.pricingTable)}`,
        "- 状態: 未解決",
        "- 場所: 要素 `#plan-table`",
        "- 田中（12/06 09:41）: The yearly plan price looks wrong.",
        "",
        "## /pricing — 申し込みはこちら",
        `- ID: ${id(demo.pricingButton)}`,
        "- 状態: 未解決",
        "- 場所: 要素 `#cta-standard`",
        "- 加藤（12/06 10:20）: ボタンの文言をもう少し具体的にしたいです。何が始まるのかが分からない。",
        "- 佐藤（12/06 11:02）: 「14日間無料で試す」でどうでしょう",
        "",
      ].join("\n"),
    );
  });

  test("英語と別の時刻帯。複数行の本文は項目の中に字下げし、バッククォートを含むセレクタも崩さない", async () => {
    const api = start();
    const threadId = api.threadOn(...demo.homeFeatures);
    await api.client("kato").thread.reply({ threadId, body: "1行目\n2行目" });
    api.db.update(t.thread).set({ anchorSelector: "a[title=`x`]" }).where(eq(t.thread.id, threadId)).run();
    const { markdown } = await api
      .client("kato")
      .transfer.exportMarkdown({ status: "resolved", locale: "en", timeZone: "UTC", pagePath: "/" });
    const section =
      markdown
        .split("\n\n")
        .find((s) => s.includes(threadId))
        ?.trimEnd() ?? "";
    expect(section.split("\n")).toEqual([
      "## / — 3つの特長",
      `- ID: ${threadId}`,
      "- Status: Resolved",
      "- Location: Text “3つの特長”",
      "- 田中 (12/03, 02:20): 4つでは？",
      "- 加藤 (12/04, 01:05): 直しました",
      expect.stringMatching(/^- 加藤 \(\d\d\/\d\d, \d\d:\d\d\): 1行目$/),
      "  2行目",
    ]);
    // A text anchor names the quote; this one was changed to an element to check the code span.
    api.db.update(t.thread).set({ anchorKind: "element" }).where(eq(t.thread.id, threadId)).run();
    const element = await api
      .client("kato")
      .transfer.exportMarkdown({ status: "resolved", locale: "en", timeZone: "UTC", pagePath: "/" });
    expect(element.markdown).toContain("- Location: Element ``a[title=`x`]``");
  });

  test("見出しは文字（コードポイント）で40文字に切り、絵文字を割らない", async () => {
    const api = start();
    const threadId = api.threadOn(...demo.homeHeading);
    api.db
      .update(t.thread)
      .set({ anchorText: `${"あ".repeat(39)}😀😀` })
      .where(eq(t.thread.id, threadId))
      .run();
    const { markdown } = await api
      .client("kato")
      .transfer.exportMarkdown({ status: "open", locale: "ja", timeZone: "Asia/Tokyo", pagePath: "/" });
    expect(markdown.split("\n")[0]).toBe(`## / — ${"あ".repeat(39)}😀…`);
    expect(markdown).not.toContain("\uFFFD");
  });

  test("当てはまるものがなければ空。表示言語と時刻帯の形が違えば VALIDATION", async () => {
    const api = start();
    const owner = api.client("kato");
    expect(
      await owner.transfer.exportMarkdown({ status: "open", pagePath: "/none", locale: "ja", timeZone: "Asia/Tokyo" }),
    ).toEqual({ markdown: "" });
    // @ts-expect-error The contract has ja and en only.
    expect(await reasonOf(owner.transfer.exportMarkdown({ status: "all", locale: "fr", timeZone: "UTC" }))).toBe(
      "VALIDATION",
    );
    expect(await reasonOf(owner.transfer.exportMarkdown({ status: "all", locale: "ja", timeZone: "Mars/Base" }))).toBe(
      "VALIDATION",
    );
  });
});

describe("transfer.exportJson", () => {
  test("ExportFile の形で、解決した人は名前で書き出す", async () => {
    const api = start({ now: fixedNow });
    const { json } = await api.client("kato").transfer.exportJson({ status: "resolved" });
    expect(json).toMatchObject({ format: "wild-thread/v1", exportedAt: at, project: { name: "サイトリニューアル" } });
    expect(json.threads.map((x) => [x.pagePath, x.resolvedBy, x.comments.map((c) => c.authorName)])).toEqual([
      ["/", "佐藤", ["佐藤", "佐藤"]],
      ["/", "加藤", ["田中", "加藤"]],
    ]);
    expect(json.threads[0]?.anchor).toEqual({
      version: 1,
      kind: "element",
      selector: "body > footer:nth-of-type(1) > div:nth-of-type(1) > a:nth-of-type(3)",
      text: "利用規約",
      prefix: null,
      suffix: null,
    });
  });

  test("状態の形が違えば VALIDATION", async () => {
    const api = start();
    // @ts-expect-error The contract allows only open, resolved and all.
    expect(await reasonOf(api.client("kato").transfer.exportJson({ status: "done" }))).toBe("VALIDATION");
  });
});

describe("transfer.importJson（design-spec 6.5 の規則）", () => {
  async function exported(api: ReturnType<typeof start>): Promise<ExportFile> {
    return (await api.client("kato").transfer.exportJson({ status: "all" })).json;
  }

  test("書き出した JSON は、スレッドのない別の環境にそのまま入り、ID と位置と名前を保つ", async () => {
    const source = start();
    const file = await exported(source);
    const target = start({ now: fixedNow });
    target.db.delete(t.thread).run();

    expect(await target.client("kato").transfer.importJson({ file: jsonFile(file) })).toEqual({ added: 6, updated: 0 });
    const again = await exported(target);
    const strip = (f: ExportFile) =>
      f.threads
        .map(({ updatedAt: _u, resolvedBy: _b, resolvedAt: _a, ...rest }) => rest)
        .sort((a, b) => (a.id < b.id ? -1 : 1));
    expect(strip(again)).toEqual(strip(file));
    // Resolved by the importing owner at the import time; created by no account.
    const footer = target.db
      .select()
      .from(t.thread)
      .where(eq(t.thread.id, source.threadOn(...demo.homeFooter)))
      .get();
    expect(footer).toMatchObject({
      status: "resolved",
      resolvedBy: target.idOf("kato"),
      resolvedByName: "加藤",
      resolvedAt: new Date(at),
      createdBy: null,
      anchorStatus: "unchecked",
      updatedAt: new Date(at),
    });
    expect(
      target.db
        .select()
        .from(t.comment)
        .all()
        .every((c) => c.userId === null),
    ).toBe(true);
  });

  test("あるスレッドは状態をファイルに合わせ、知らないコメントだけを足す。何も削除しない", async () => {
    const api = start({ now: fixedNow });
    const file = await exported(api);
    const button = file.threads.find((x) => x.id === api.threadOn(...demo.pricingButton));
    const features = file.threads.find((x) => x.id === api.threadOn(...demo.homeFeatures));
    const table = file.threads.find((x) => x.id === api.threadOn(...demo.pricingTable));
    if (!button || !features || !table) throw new Error("demo threads are missing");
    const agentReply = {
      id: Bun.randomUUIDv7(),
      authorName: "Claude",
      body: "直しました",
      createdAt: "2026-12-07T09:00:00+09:00",
    };
    const importFile = {
      format: "wild-thread/v1",
      threads: [
        { ...button, status: "resolved" },
        { ...features, status: "open", comments: [...features.comments, { body: "まだ3つです" }] },
        { ...table, comments: [...table.comments, agentReply] },
      ],
    };

    expect(await api.client("kato").transfer.importJson({ file: jsonFile(importFile) })).toEqual({
      added: 0,
      updated: 3,
    });

    const get = async (id: string) => (await api.client("kato").thread.get({ id })).thread;
    expect(await get(button.id)).toMatchObject({
      status: "resolved",
      resolvedBy: { id: api.idOf("kato"), name: "加藤" },
      resolvedAt: at,
      updatedAt: at,
    });
    const reopened = await get(features.id);
    expect(reopened).toMatchObject({ status: "open", resolvedBy: null, resolvedAt: null, updatedAt: at });
    expect(reopened.comments.at(-1)).toMatchObject({
      authorName: "加藤",
      authorId: null,
      body: "まだ3つです",
      createdAt: at,
    });
    const withReply = await get(table.id);
    expect(withReply.status).toBe("open");
    expect(withReply.comments.map((c) => [c.authorName, c.createdAt])).toEqual([
      ["田中", "2026-12-06T00:41:00.000Z"],
      ["Claude", "2026-12-07T00:00:00.000Z"],
    ]);
    expect((await api.client("kato").thread.list({ status: "all" })).threads).toHaveLength(6);
  });

  test("同じファイルを2回入れると、ID のないコメントだけが二重になる。変わらないスレッドは数えない", async () => {
    const api = start({ now: fixedNow });
    const threadId = api.threadOn(...demo.pricingTable);
    const thread = (await exported(api)).threads.find((x) => x.id === threadId);
    if (!thread) throw new Error("demo thread is missing");
    const file = {
      format: "wild-thread/v1",
      threads: [{ ...thread, comments: [...thread.comments, { body: "ID なし" }] }],
    };
    expect(await api.client("kato").transfer.importJson({ file: jsonFile(file) })).toEqual({ added: 0, updated: 1 });
    expect(await api.client("kato").transfer.importJson({ file: jsonFile(file) })).toEqual({ added: 0, updated: 1 });
    expect((await api.client("kato").thread.get({ id: threadId })).thread.comments.map((c) => c.body)).toEqual([
      "The yearly plan price looks wrong.",
      "ID なし",
      "ID なし",
    ]);
    const unchanged = { format: "wild-thread/v1", threads: [thread] };
    expect(await api.client("kato").transfer.importJson({ file: jsonFile(unchanged) })).toEqual({
      added: 0,
      updated: 0,
    });
  });

  test("ファイルの中で重なった ID は1つとして扱い、同じスレッドを2度数えない", async () => {
    const api = start({ now: fixedNow });
    const file = await exported(api);
    const table = file.threads.find((x) => x.id === api.threadOn(...demo.pricingTable));
    if (!table) throw new Error("demo thread is missing");
    const newId = Bun.randomUUIDv7();
    const replyId = Bun.randomUUIDv7();
    const reply = { id: replyId, authorName: "Claude", body: "重なった返信" };
    const fresh = { ...table, id: newId, comments: [{ id: Bun.randomUUIDv7(), body: "新しいスレッド" }] };
    const importFile = {
      format: "wild-thread/v1",
      threads: [
        { ...table, comments: [...table.comments, reply, reply] },
        { ...table, status: "resolved", comments: [] },
        fresh,
        { ...fresh, comments: [{ body: "同じファイルの中での返信" }] },
      ],
    };
    expect(await api.client("kato").transfer.importJson({ file: jsonFile(importFile) })).toEqual({
      added: 1,
      updated: 1,
    });
    const bodies = async (id: string) =>
      (await api.client("kato").thread.get({ id })).thread.comments.map((c) => c.body);
    expect(await bodies(table.id)).toEqual(["The yearly plan price looks wrong.", "重なった返信"]);
    expect(await bodies(newId)).toEqual(["新しいスレッド", "同じファイルの中での返信"]);
  });

  test("削除したスレッドは、古い書き出しを入れると戻る", async () => {
    const api = start();
    const file = await exported(api);
    const threadId = api.threadOn(...demo.homeHeading);
    await api.client("kato").thread.delete({ threadId });
    expect(await api.client("kato").transfer.importJson({ file: jsonFile(file) })).toEqual({ added: 1, updated: 0 });
    expect((await api.client("kato").thread.get({ id: threadId })).thread.comments[0]?.body).toBe(demo.homeHeading[1]);
  });

  test("新しいスレッドにコメントがなければ INVALID_IMPORT_FILE で、ファイルのほかの行も入れない", async () => {
    const api = start();
    const file = await exported(api);
    const first = file.threads[0];
    if (!first) throw new Error("no threads exported");
    const bad = {
      format: "wild-thread/v1",
      threads: [
        { ...first, status: first.status === "open" ? "resolved" : "open" },
        { ...first, id: Bun.randomUUIDv7(), comments: [] },
      ],
    };
    expect(await reasonOf(api.client("kato").transfer.importJson({ file: jsonFile(bad) }))).toBe("INVALID_IMPORT_FILE");
    expect((await api.client("kato").thread.get({ id: first.id })).thread.status).toBe(first.status);
  });

  test("JSON でない、形の違う、知らない format のファイルは INVALID_IMPORT_FILE。BOM 付きと知らない項目は受ける", async () => {
    const api = start();
    const owner = api.client("kato");
    const invalid = [
      new File(["not json"], "a.json"),
      jsonFile({ format: "wild-thread/v2", threads: [] }),
      jsonFile({ format: "wild-thread/v1" }),
      jsonFile({ format: "wild-thread/v1", threads: [{ id: "1", pagePath: "/", status: "open", comments: [] }] }),
      // A time the server could store but not give back: past the year 9999 once in UTC.
      jsonFile({
        format: "wild-thread/v1",
        threads: [
          {
            id: "01a26a00-0000-7000-8000-000000000001",
            pagePath: "/",
            anchor: { version: 1, kind: "element", selector: "#a", text: "a", prefix: null, suffix: null },
            status: "open",
            comments: [{ body: "あふれる", createdAt: "9999-12-31T23:30:00-01:00" }],
          },
        ],
      }),
    ];
    for (const file of invalid) {
      expect(await reasonOf(owner.transfer.importJson({ file }))).toBe("INVALID_IMPORT_FILE");
    }
    const extra = { format: "wild-thread/v1", threads: [], comment: "from an agent", exportedAt: at };
    expect(await owner.transfer.importJson({ file: jsonFile(extra, "\uFEFF") })).toEqual({ added: 0, updated: 0 });
  });

  test("5MB を超えるファイルは FILE_TOO_LARGE", async () => {
    const api = start();
    const big = new File([new Uint8Array(importMaxBytes + 1)], "big.json", { type: "application/json" });
    expect(await reasonOf(api.client("kato").transfer.importJson({ file: big }))).toBe("FILE_TOO_LARGE");
  });
});
