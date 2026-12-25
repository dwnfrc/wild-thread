import type { ThreadSummary } from "@wild-thread/contract";
import { describe, expect, test, vi } from "vitest";
import {
  countOf,
  focusAfterLeaving,
  inChunks,
  inFilter,
  noticeOf,
  openRow,
  orderRows,
  type PanelRowData,
  reconcile,
  resolvedRow,
} from "./panel";
import { thread } from "./test-utils";

const row = (id: string, over: Partial<PanelRowData> = {}): PanelRowData => ({
  id,
  status: "open",
  anchor: { kind: "element", text: id },
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  firstComment: { body: "", authorName: "加藤" },
  replies: 0,
  lost: false,
  ...over,
});

function summary(over: Partial<ThreadSummary> = {}): ThreadSummary {
  const { comments, ...rest } = thread();
  const first = comments[0];
  if (!first) throw new Error("no comment");
  return { ...rest, status: "resolved", firstComment: first, replyCount: 0, ...over };
}

describe("並べ方（design-spec 6.13）", () => {
  test("ページの上から順。上端が同じなら左から。同じ箇所は作った日時の古い順", () => {
    const rows = [
      row("low"),
      row("right", { createdAt: "2026-12-01T00:00:00.000Z" }),
      row("left"),
      row("same-new", { createdAt: "2026-12-03T00:00:00.000Z" }),
      row("same-old", { createdAt: "2026-12-02T00:00:00.000Z" }),
    ];
    const ordered = orderRows(rows, {
      low: { top: 900, left: 0 },
      right: { top: 100, left: 500 },
      left: { top: 100, left: 20 },
      "same-new": { top: 400, left: 40 },
      "same-old": { top: 400, left: 40 },
    });
    expect(ordered.map((r) => r.id)).toEqual(["left", "right", "same-old", "same-new", "low"]);
  });

  test("対象が見つからない未解決と、位置を復元できない解決済みは最後に、更新の新しい順", () => {
    const rows = [
      row("lost-old", { lost: true, updatedAt: "2026-12-01T00:00:00.000Z" }),
      row("resolved-gone", { status: "resolved", updatedAt: "2026-12-05T00:00:00.000Z" }),
      row("found"),
      row("lost-new", { lost: true, updatedAt: "2026-12-03T00:00:00.000Z" }),
    ];
    const ordered = orderRows(rows, {
      "lost-old": null,
      "resolved-gone": null,
      found: { top: 3000, left: 0 },
      "lost-new": null,
    });
    expect(ordered.map((r) => r.id)).toEqual(["found", "resolved-gone", "lost-new", "lost-old"]);
  });

  test("まだ測っていない行は、位置のない行と同じ扱い", () => {
    const ordered = orderRows([row("unmeasured"), row("measured")], { measured: { top: 10, left: 10 } });
    expect(ordered.map((r) => r.id)).toEqual(["measured", "unmeasured"]);
  });

  test("絞り込み：未解決、解決済み、すべて", () => {
    expect(inFilter("open", "open")).toBe(true);
    expect(inFilter("resolved", "open")).toBe(false);
    expect(inFilter("resolved", "resolved")).toBe(true);
    expect(inFilter("open", "resolved")).toBe(false);
    expect(inFilter("open", "all")).toBe(true);
    expect(inFilter("resolved", "all")).toBe(true);
  });

  test("行の中身：最初のコメント、返信の数、対象が見つからないのは未解決だけ", () => {
    const open = thread({
      comments: [
        { id: "c1", authorName: "加藤", authorId: "u1", body: "最初", createdAt: "2026-12-01T00:00:00.000Z" },
        { id: "c2", authorName: "佐藤", authorId: "u2", body: "返信", createdAt: "2026-12-02T00:00:00.000Z" },
      ],
    });
    expect(openRow(open, false)).toMatchObject({
      status: "open",
      firstComment: { body: "最初", authorName: "加藤" },
      replies: 1,
      lost: true,
    });
    expect(resolvedRow(summary({ replyCount: 2 }))).toMatchObject({ status: "resolved", replies: 2, lost: false });
  });
});

describe("2つの返事の重ね合わせ（design-spec 6.13）", () => {
  test("同じスレッドが両方にあれば、更新日時の新しいほうを使う", () => {
    const resolvedLater = thread({ id: "a", updatedAt: "2026-12-01T00:00:00.000Z" });
    const reopenedLater = thread({ id: "b", updatedAt: "2026-12-05T00:00:00.000Z" });
    const only = thread({ id: "c" });
    const result = reconcile(
      [resolvedLater, reopenedLater, only],
      [
        summary({ id: "a", updatedAt: "2026-12-02T00:00:00.000Z" }),
        summary({ id: "b", updatedAt: "2026-12-04T00:00:00.000Z" }),
        summary({ id: "d" }),
      ],
    );
    expect(result.open.map((t) => t.id)).toEqual(["b", "c"]);
    expect(result.resolved.map((t) => t.id)).toEqual(["a", "d"]);
  });

  test("更新が同じなら、ページがまだ未解決として持っているだけなので、サーバーの解決済みを使う", () => {
    const at = "2026-12-05T00:00:00.000Z";
    const result = reconcile([thread({ id: "a", updatedAt: at })], [summary({ id: "a", updatedAt: at })]);
    expect(result.open).toEqual([]);
    expect(result.resolved.map((t) => t.id)).toEqual(["a"]);
  });
});

describe("状態と件数（design-spec 6.13）", () => {
  const base = { loading: false, failed: false, open: 1, resolved: 2, shown: 1 };

  test("読み込み中、読み込めない、コメントがない、絞り込みで0件、行を出す", () => {
    expect(noticeOf({ ...base, loading: true, failed: true })).toBe("loading");
    expect(noticeOf({ ...base, failed: true })).toBe("error");
    expect(noticeOf({ ...base, open: 0, resolved: 0, shown: 0 })).toBe("none");
    expect(noticeOf({ ...base, shown: 0 })).toBe("noMatch");
    expect(noticeOf(base)).toBeNull();
  });

  test("件数は、絞り込みに合わせて管理画面と同じ言い方で。0件では出さない", () => {
    const words = {
      openCount: (n: number) => `未解決 ${n}件`,
      resolvedCount: (n: number) => `解決済み ${n}件`,
      allCount: (o: number, r: number) => `未解決 ${o}件、解決済み ${r}件`,
    };
    expect(countOf(words, "open", 3, 0)).toBe("未解決 3件");
    expect(countOf(words, "open", 0, 2)).toBeUndefined();
    expect(countOf(words, "resolved", 0, 2)).toBe("解決済み 2件");
    expect(countOf(words, "resolved", 3, 0)).toBeUndefined();
    expect(countOf(words, "all", 1, 2)).toBe("未解決 1件、解決済み 2件");
    expect(countOf(words, "all", 0, 0)).toBeUndefined();
  });
});

describe("行が外れたときのフォーカス（design-spec 6.13）", () => {
  test("残っていればその行、外れたら次の行、なければ前の行、なければパネル（null）", () => {
    expect(focusAfterLeaving(["a", "b", "c"], ["c", "b"], "b")).toBe("b");
    expect(focusAfterLeaving(["a", "b", "c"], ["a", "c"], "b")).toBe("c");
    expect(focusAfterLeaving(["a", "b", "c"], ["a", "b"], "c")).toBe("b");
    expect(focusAfterLeaving(["a"], [], "a")).toBeNull();
    // A neighbour that left at the same time is passed over.
    expect(focusAfterLeaving(["a", "b", "c", "d"], ["a", "d"], "b")).toBe("d");
  });
});

describe("解決済みの復元を分けて行う（design-spec 6.13、ADR-010）", () => {
  test("10件ずつに分け、始める前と間で描画に戻す", async () => {
    const chunks: number[][] = [];
    const pause = vi.fn(async () => {});
    const done = await inChunks(
      Array.from({ length: 25 }, (_, i) => i),
      10,
      (chunk) => chunks.push(chunk),
      () => true,
      pause,
    );
    expect(done).toBe(true);
    expect(chunks.map((c) => c.length)).toEqual([10, 10, 5]);
    expect(pause).toHaveBeenCalledTimes(3);
    // Nothing to do is nothing to wait for.
    pause.mockClear();
    expect(
      await inChunks(
        [],
        10,
        () => {},
        () => true,
        pause,
      ),
    ).toBe(true);
    expect(pause).not.toHaveBeenCalled();
  });

  test("途中で新しい要求に変わったら、残りを行わない", async () => {
    const chunks: number[][] = [];
    let current = true;
    const done = await inChunks(
      Array.from({ length: 30 }, (_, i) => i),
      10,
      (chunk) => {
        chunks.push(chunk);
        current = false;
      },
      () => current,
      async () => {},
    );
    expect(done).toBe(false);
    expect(chunks).toHaveLength(1);
  });
});
