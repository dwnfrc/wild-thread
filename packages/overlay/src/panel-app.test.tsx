// The comment list on the page (design-spec 6.13), driven through the whole overlay with a fake server.
import { ORPCError } from "@orpc/client";
import { restoreAnchors } from "@wild-thread/anchoring";
import type { Thread, ThreadSummary, User } from "@wild-thread/contract";
import { deepActiveElement } from "@wild-thread/ui";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, type Mock, test, vi } from "vitest";
import type { Api } from "./api";
import type { OverlayProps } from "./app";
import { choose, type Mounted, markOf, menuFor, mountOverlay, press } from "./app.test-utils";
import { placeAt } from "./geometry.test-utils";
import { whenSettled } from "./settle";
import { settle, thread } from "./test-utils";

vi.mock("@wild-thread/anchoring", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@wild-thread/anchoring")>();
  return { ...actual, restoreAnchors: vi.fn(actual.restoreAnchors) };
});
// The page of these tests does not draw itself: no waiting for it to stop changing (settle.ts).
vi.mock("./settle", () => ({ whenSettled: vi.fn(async () => {}) }));

const owner: User = { id: "u1", name: "加藤", email: "kato@example.com", role: "owner" };
const year = new Date().getFullYear();
const at = (day: number) => `${year}-12-${String(day).padStart(2, "0")}T01:00:00.000Z`;
const element = (selector: string, text: string) =>
  ({ version: 1, kind: "element", selector, text, prefix: null, suffix: null }) as const;

/** A thread by the end of its id, its first comment, and the day it was updated last. */
function made(n: string, anchor: Thread["anchor"], body: string, day: number, over: Partial<Thread> = {}): Thread {
  const id = `01a23ffe-e880-742e-b4a1-${n.padStart(12, "0")}`;
  const comments = [{ id: `c${n}`, authorName: "田中", authorId: "u3", body, createdAt: at(1) }];
  return thread({ id, anchor, comments, createdAt: at(1), updatedAt: at(day), ...over });
}
const done = { status: "resolved", resolvedBy: { id: "u1", name: "加藤" }, resolvedAt: at(3) } as const;
const reopened = { status: "open", resolvedBy: null, resolvedAt: null } as const;

// The page, from its top: the table, the heading, the button. Two comments have lost their targets.
const button = made("1", element("#cta", "申し込みはこちら"), "ボタンの文言を具体的に", 6);
const table = made("2", element("#table", "プランの比較"), "The price looks wrong.", 5);
const gone = made(
  "3",
  { version: 1, kind: "text", selector: "#gone", text: "年額なら2か月分お得", prefix: null, suffix: null },
  "割引は1か月分です",
  4,
);
const heading = made("a", element("#features", "3つの特長"), "4つでは？", 3, done);
const terms = made("b", element("#terms-gone", "利用規約"), "リンク切れ", 2, done);

const unreachable = () => new TypeError("Failed to fetch");
const refused = () => new ORPCError("UNAUTHORIZED", { data: { reason: "NOT_SIGNED_IN", requestId: "r" } });

/** A server that keeps this page's threads: what someone changes is in its next answers. */
function fakeServer(threads: Thread[] = [button, table, gone, heading, terms]) {
  const held = new Map(threads.map((t) => [t.id, t]));
  let clock = Date.parse(at(9));
  const summary = ({ comments, ...rest }: Thread): ThreadSummary => {
    const first = comments[0];
    if (!first) throw new Error(`${rest.id} has no comment`);
    return { ...rest, firstComment: first, replyCount: comments.length - 1 };
  };
  const find = (id: string) => {
    const found = held.get(id);
    if (!found) throw new ORPCError("NOT_FOUND", { data: { reason: "THREAD_DELETED", requestId: "r" } });
    return found;
  };
  /** Someone changes a thread: this page, or another person. */
  const change = (id: string, over: Partial<Thread>): Thread => {
    clock += 1000;
    const next = { ...find(id), ...over, updatedAt: new Date(clock).toISOString() };
    held.set(id, next);
    return next;
  };
  const withStatus = (status: Thread["status"]) => [...held.values()].filter((t) => t.status === status);
  const resolvedOnes = () => ({
    threads: withStatus("resolved").map(summary),
    counts: { open: withStatus("open").length, resolved: withStatus("resolved").length },
    pages: ["/pricing"],
  });
  const api = {
    auth: { me: vi.fn(async () => ({ user: owner })) },
    thread: {
      listForPage: vi.fn(async (_input: { pagePath: string }) => ({ threads: withStatus("open") })),
      list: vi.fn(async (_input: { status: string; pagePath: string }) => resolvedOnes()),
      reportAnchors: vi.fn(async (_input: { results: { threadId: string; status: "found" | "lost" }[] }) => ({
        ok: true as const,
      })),
      get: vi.fn(async (input: { id: string }) => ({ thread: find(input.id) })),
      create: vi.fn(async (input: { anchor: Thread["anchor"]; body: string }) => {
        const posted = made("c", input.anchor, input.body, 9);
        held.set(posted.id, posted);
        return { thread: posted };
      }),
      reply: vi.fn(async (input: { threadId: string; body: string }) => {
        const comment = { id: `r${clock}`, authorName: "加藤", authorId: "u1", body: input.body, createdAt: at(9) };
        const next = change(input.threadId, { comments: [...find(input.threadId).comments, comment] });
        return { comment, thread: summary(next) };
      }),
      resolve: vi.fn(async (input: { threadId: string }) => ({ thread: summary(change(input.threadId, done)) })),
      reopen: vi.fn(async (input: { threadId: string }) => ({ thread: summary(change(input.threadId, reopened)) })),
    },
  };
  return { api, held, change, resolvedOnes };
}
type Server = ReturnType<typeof fakeServer>;

let cleanup: (() => void) | undefined;
beforeEach(() => {
  document.body.innerHTML = `
    <main>
      <table id="table"><tbody><tr><td>プランの比較</td></tr></tbody></table>
      <h2 id="features">3つの特長</h2>
      <a id="cta" href="#">申し込みはこちら</a>
    </main>`;
  const $ = (id: string) => document.getElementById(id) as Element;
  placeAt($("table"), { left: 100, top: 100, width: 600, height: 80 });
  placeAt($("features"), { left: 100, top: 300, width: 300, height: 30 });
  placeAt($("cta"), { left: 100, top: 500, width: 200, height: 40 });
  // happy-dom gives a page no width, and no pin would ever be in view.
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(1024);
  history.replaceState(null, "", "/pricing");
  vi.mocked(restoreAnchors).mockClear();
  vi.mocked(whenSettled).mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function start(server: Server, props: Partial<OverlayProps> = {}) {
  const m = mountOverlay(server.api as unknown as Api, props);
  cleanup = m.dispose;
  return m;
}

const soon = { timeout: 4000 };
type Pointer = "mouse" | "touch";
/**
 * A press. A mouse's closes an open window when it lands outside, before the click (Kobalte listens for pointerdown),
 * and a browser has drawn that by the time the button is let go; a finger's closes it only after the click.
 */
function pointerDown(el: Element | undefined | null, pointerType: Pointer = "mouse"): asserts el is HTMLElement {
  if (!(el instanceof HTMLElement)) throw new Error("nothing to press");
  el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, composed: true, pointerType }));
  flush();
}
function click(el: Element | undefined | null, pointerType?: Pointer) {
  pointerDown(el, pointerType);
  el.focus();
  el.click();
}
/** Enter on a button: a click with no press before it, so that an open window stays open. */
function enter(el: Element | undefined | null) {
  if (!(el instanceof HTMLElement)) throw new Error("nothing to press");
  el.focus();
  el.click();
}
/** The ways to take a row: by mouse, by finger, by keyboard. */
const ways = [click, (el: Element | undefined) => click(el, "touch"), enter];
const markSays = (m: Mounted) => markOf(m).getAttribute("aria-label");
const panelOf = (m: Mounted) => m.container.querySelector<HTMLElement>(".wt-panel");
const rows = (m: Mounted) => [...m.container.querySelectorAll<HTMLButtonElement>(".wt-panel-row")];
const rowTexts = (m: Mounted) => rows(m).map((r) => r.querySelector(".wt-panel-row__text")?.textContent);
const row = (m: Mounted, of: Thread) =>
  rows(m).find((r) => r.querySelector(".wt-panel-row__text")?.textContent === of.comments[0]?.body);
const isLost = (el: Element | null | undefined) => el?.querySelector(".wt-lost-tag") != null;
const isDone = (el: Element | undefined) => el?.querySelector(".wt-panel-row__done")?.textContent === "解決済み";
const replies = (el: Element | undefined) => el?.querySelector(".wt-panel-row__replies")?.textContent;
const count = (m: Mounted) => m.container.querySelector(".wt-panel__count")?.textContent ?? null;
const notice = (m: Mounted) => m.container.querySelector(".wt-panel__notice p")?.textContent ?? null;
const readOut = (m: Mounted) => m.container.querySelector('[role="status"]')?.textContent;
const windowOf = (m: Mounted) => m.portal.querySelector<HTMLElement>(".wt-window");
/** A button inside `root`, by its text or its name. */
const named = (root: ParentNode | null, name: string) =>
  [...(root?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find(
    (b) => b.textContent === name || b.getAttribute("aria-label") === name,
  );
const pinsShown = (m: Mounted) => m.container.querySelectorAll(".wt-pin:not([hidden])").length;
const openPin = (m: Mounted) => m.container.querySelector('.wt-pin[aria-expanded="true"]');
const restoredSelectors = () =>
  vi.mocked(restoreAnchors).mock.calls.map(([anchors]) => anchors.map((anchor) => anchor.selector));

async function ready(m: Mounted, open = 3) {
  await vi.waitFor(() => expect(markSays(m)).toBe(`コメント 未解決${open}件`), soon);
  await settle();
}

/** An answer that comes when told to. */
function later<T>() {
  let answer: (value: T) => void = () => {};
  const promise = new Promise<T>((resolve) => {
    answer = resolve;
  });
  return { promise, answer };
}

/** Keeps back the next answer of `call` until told to give it. The server does its work when it is asked. */
function delayed<A extends unknown[], R>(
  call: Mock<(...args: A) => Promise<R>>,
  work: ((...args: A) => Promise<R>) | undefined = call.getMockImplementation(),
): () => void {
  if (!work) throw new Error("nothing to keep back");
  const told = later<void>();
  call.mockImplementationOnce(async (...args: A) => {
    const result = work(...args);
    result.catch(() => {});
    await told.promise;
    return result;
  });
  return () => told.answer();
}

/** Lets the page of a test move inside a SPA and tell at once, as in Chromium (navigation.ts). Before it is mounted. */
function movable(): (path: string) => void {
  const navigation = new EventTarget();
  vi.stubGlobal("navigation", navigation);
  return (path) => {
    history.pushState(null, "", path);
    navigation.dispatchEvent(new Event("currententrychange"));
  };
}

/** Takes the steps one after another, with no frame drawn until the last one is over. */
async function inOneFrame(...steps: (() => void)[]) {
  const draw = requestAnimationFrame;
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
  for (const step of steps) {
    step();
    await new Promise((resolve) => setTimeout(resolve));
  }
  vi.stubGlobal("requestAnimationFrame", draw);
  for (const frame of frames) frame(0);
  await settle();
}

/** Takes a step and draws the frame after it before any timer runs: what is closing is in the document still. */
async function drawnAtOnce(step: () => void) {
  const draw = requestAnimationFrame;
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
  step();
  // An answer goes through a few promises, and no timer, to what it changes.
  for (let i = 0; i < 30; i++) await Promise.resolve();
  flush();
  vi.stubGlobal("requestAnimationFrame", draw);
  for (const frame of frames) frame(0);
  await settle();
}

/** The page draws an element again on the same path: a new one in its place, at `top`. */
function drawAgain(id: string, top: number) {
  const old = document.getElementById(id) as HTMLElement;
  const next = old.cloneNode(true) as HTMLElement;
  placeAt(next, { left: 100, top, width: 200, height: 40 });
  const [parent, at] = [old.parentElement as HTMLElement, [...(old.parentElement?.childNodes ?? [])].indexOf(old)];
  old.replaceWith(next);
  // A browser leaves the ranges of a text it takes out where the text was, empty. happy-dom leaves them on the text.
  for (const { value } of vi.mocked(restoreAnchors).mock.results) {
    for (const found of value as ReturnType<typeof restoreAnchors>) {
      if (found.status === "lost" || found.kind !== "text" || !old.contains(found.range.startContainer)) continue;
      found.range.setStart(parent, at);
      found.range.setEnd(parent, at);
    }
  }
}

/** The page hides an element (in a menu it closes, say), or shows it again at `top`. */
async function show(id: string, top: number | null) {
  const el = document.getElementById(id) as HTMLElement;
  if (top === null) el.getClientRects = () => [] as unknown as DOMRectList;
  else placeAt(el, { left: 100, top, width: 200, height: 40 });
  el.style.display = top === null ? "none" : "";
  await settle();
}

/** Waits until the panel shows its rows, or what stands in their place. */
async function shown(m: Mounted) {
  await vi.waitFor(() => {
    flush();
    expect(panelOf(m)?.getAttribute("aria-busy")).toBeNull();
  }, soon);
  await settle();
}

/** コメント一覧, once its rows are in; then the filter, if one is asked for. */
async function openPanel(m: Mounted, filter?: string) {
  await choose(m, "コメント一覧");
  // At the right of the page, as in a browser: without a box of its own it would lie over every pin.
  placeAt(panelOf(m) as Element, { left: 700, top: 0, width: 324, height: 768 });
  window.dispatchEvent(new Event("resize"));
  await shown(m);
  if (!filter) return;
  named(panelOf(m), filter)?.click();
  await shown(m);
}

/** The thread window, once open and focused. */
async function opened(m: Mounted) {
  await vi.waitFor(() => expect(windowOf(m)).not.toBeNull(), soon);
  await settle();
}

async function type(field: HTMLTextAreaElement | null | undefined, text: string) {
  if (!field) throw new Error("no field");
  field.value = text;
  field.dispatchEvent(new InputEvent("input", { bubbles: true }));
  await settle();
}

/** Picks the heading and writes a comment on it, without sending it. */
async function write(m: Mounted, body: string) {
  await choose(m, "コメントを追加");
  document.getElementById("features")?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  await opened(m);
  await type(windowOf(m)?.querySelector("textarea"), body);
}

async function comment(m: Mounted, body: string) {
  await write(m, body);
  named(windowOf(m), "コメント")?.click();
}

async function reply(m: Mounted, body: string) {
  await type(windowOf(m)?.querySelector("textarea"), body);
  named(windowOf(m), "返信")?.click();
  await vi.waitFor(() => expect(windowOf(m)?.querySelector(".wt-comments")?.textContent).toContain(body), soon);
  await settle();
}

describe("パネルを開く（design-spec 6.13）", () => {
  test("メニューの「コメント一覧」で開き、フォーカスをパネルへ。ピンと件数を取り直し、未解決を上から順に並べる", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    expect(server.api.thread.listForPage).toHaveBeenCalledTimes(1);
    await openPanel(m);
    expect(server.api.thread.listForPage).toHaveBeenCalledTimes(2);
    expect(server.api.thread.list).toHaveBeenCalledWith({ status: "resolved", pagePath: "/pricing" });
    expect(deepActiveElement()).toBe(panelOf(m));
    // The table (top 100) before the button (top 500); the comment whose target is gone last, with its tag.
    expect(rowTexts(m)).toEqual(["The price looks wrong.", "ボタンの文言を具体的に", "割引は1か月分です"]);
    expect(rows(m).map((r) => r.querySelector(".wt-lost-tag") !== null)).toEqual([false, false, true]);
    expect(count(m)).toBe("未解決 3件");
    // Named by its heading and its count. The count came after focus did, so it is read out as well.
    const names = panelOf(m)?.getAttribute("aria-labelledby")?.split(" ") ?? [];
    expect(names.map((id) => m.container.querySelector(`#${id}`)?.textContent)).toEqual(["コメント", "未解決 3件"]);
    expect(readOut(m)).toBe("未解決 3件");
    // Resolved threads are not restored while the filter does not show them.
    expect(restoredSelectors().flat()).not.toContain("#features");
  });

  test("「すべて」で解決済みを並べるためだけに復元し、記録しない。切り替えても取り直さず、もう一度は復元しない", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m, "すべて");
    // In the page's order: the table, the resolved heading, the button. The ones with no place last, the latest update
    // first: the open one (12/04), then the resolved one (12/02).
    expect(rowTexts(m)).toEqual([
      "The price looks wrong.",
      "4つでは？",
      "ボタンの文言を具体的に",
      "割引は1か月分です",
      "リンク切れ",
    ]);
    // A resolved one that cannot be restored carries no tag, only 解決済み.
    expect(row(m, terms)?.querySelector(".wt-lost-tag")).toBeNull();
    expect(isDone(row(m, terms))).toBe(true);
    expect(count(m)).toBe("未解決 3件、解決済み 2件");
    const reported = server.api.thread.reportAnchors.mock.calls.flatMap(([input]) =>
      input.results.map((r) => r.threadId),
    );
    expect(reported).not.toContain(heading.id);
    expect(reported).not.toContain(terms.id);

    const restores = vi.mocked(restoreAnchors).mock.calls.length;
    named(panelOf(m), "未解決")?.click();
    await settle();
    named(panelOf(m), "解決済み")?.click();
    await settle();
    expect(rowTexts(m)).toEqual(["4つでは？", "リンク切れ"]);
    expect(count(m)).toBe("解決済み 2件");
    expect(vi.mocked(restoreAnchors).mock.calls.length).toBe(restores);
    expect(server.api.thread.list).toHaveBeenCalledTimes(1);
  });

  test("解決済みの復元は10件ずつに分け、終わるまで読み込み中にする", async () => {
    const many = Array.from({ length: 25 }, (_, i) =>
      made(`1${String(i).padStart(2, "0")}`, element("#features", "3つの特長"), `解決した ${i}`, 3, done),
    );
    const m = start(fakeServer([button, ...many]));
    await ready(m, 1);
    await openPanel(m);
    vi.mocked(restoreAnchors).mockClear();
    named(panelOf(m), "解決済み")?.click();
    flush();
    // The pressed filter and the loading are drawn first: ten of them may already take a while.
    expect(restoredSelectors()).toEqual([]);
    expect(panelOf(m)?.getAttribute("aria-busy")).toBe("true");
    expect(count(m)).toBeNull();
    await shown(m);
    expect(rows(m)).toHaveLength(25);
    expect(restoredSelectors().map((selectors) => selectors.length)).toEqual([10, 10, 5]);
  });

  test("解決済みの復元の途中で絞り込みを変えても、最後に選んだものの行が出る", async () => {
    const many = Array.from({ length: 25 }, (_, i) =>
      made(`1${String(i).padStart(2, "0")}`, element("#features", "3つの特長"), `解決した ${i}`, 3, done),
    );
    const m = start(fakeServer([button, ...many]));
    await ready(m, 1);
    await openPanel(m);
    const filter = (name: string) => {
      named(panelOf(m), name)?.click();
      flush();
      return panelOf(m)?.getAttribute("aria-busy");
    };
    const saidOut: (string | null | undefined)[] = [];
    const listen = new MutationObserver(() => saidOut.push(readOut(m)));
    const region = m.container.querySelector('[role="status"]') as Element;
    listen.observe(region, { childList: true, characterData: true, subtree: true });
    expect(filter("解決済み")).toBe("true");
    expect(filter("未解決")).toBeNull();
    expect(rowTexts(m)).toEqual(["ボタンの文言を具体的に"]);
    expect(filter("すべて")).toBe("true");
    // Shown once, when all 25 have been looked for: not already when the run that was taken over stops.
    const restoredWhenShown: number[] = [];
    const watch = new MutationObserver(() => {
      if (!panelOf(m)?.hasAttribute("aria-busy")) restoredWhenShown.push(restoredSelectors().flat().length);
    });
    watch.observe(panelOf(m) as Element, { attributes: true, attributeFilter: ["aria-busy"] });
    vi.mocked(restoreAnchors).mockClear();
    await shown(m);
    watch.disconnect();
    expect(restoredWhenShown).toEqual([25]);
    expect(rows(m)).toHaveLength(26);
    // Read out once the rows are in: not for the filter that was left before they were.
    listen.disconnect();
    expect(readOut(m)).toBe("未解決 1件、解決済み 25件");
    expect(saidOut).not.toContain("解決済み 25件");
  });

  test("開いている間に「コメント一覧」をもう一度選ぶと、閉じも取り直しもせず、フォーカスをパネルへ", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m);
    await choose(m, "コメント一覧");
    expect(rows(m)).toHaveLength(3);
    expect(deepActiveElement()).toBe(panelOf(m));
    expect(server.api.thread.listForPage).toHaveBeenCalledTimes(2);
    expect(server.api.thread.list).toHaveBeenCalledTimes(1);
  });

  test("ページの読み込み中に開くと、その読み込みを待つ。未解決を二重に取りにいかない", async () => {
    const server = fakeServer();
    const page = later<{ threads: Thread[] }>();
    server.api.thread.listForPage.mockImplementationOnce(() => page.promise);
    const m = start(server);
    await settle();
    await choose(m, "コメント一覧");
    expect(panelOf(m)?.getAttribute("aria-busy")).toBe("true");
    page.answer({ threads: [button, table, gone] });
    await shown(m);
    expect(rows(m)).toHaveLength(3);
    expect(server.api.thread.listForPage).toHaveBeenCalledTimes(1);
  });

  test("選んだ絞り込みは、閉じて開き直しても覚えている", async () => {
    const m = start(fakeServer());
    await ready(m);
    await openPanel(m, "解決済み");
    named(panelOf(m), "閉じる")?.click();
    await settle();
    expect(panelOf(m)).toBeNull();
    expect(deepActiveElement()).toBe(markOf(m));
    await openPanel(m);
    expect(named(panelOf(m), "解決済み")?.getAttribute("aria-pressed")).toBe("true");
    expect(rowTexts(m)).toEqual(["4つでは？", "リンク切れ"]);
  });

  test("2つの返事の間にほかの人が解決したら、更新の新しいほうを使う。ピンと件数もそろう", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    expect(pinsShown(m)).toBe(2);
    // The open ones are read, then someone resolves the table's, then the resolved ones are read.
    server.api.thread.listForPage.mockImplementationOnce(async () => ({ threads: [button, table, gone] }));
    server.api.thread.list.mockImplementationOnce(async () => {
      server.change(table.id, done);
      return server.resolvedOnes();
    });
    await openPanel(m);
    expect(rowTexts(m)).toEqual(["ボタンの文言を具体的に", "割引は1か月分です"]);
    expect(count(m)).toBe("未解決 2件");
    expect(markSays(m)).toBe("コメント 未解決2件");
    expect(pinsShown(m)).toBe(1);
  });

  test("取り直しが重なったら、最後に始めたものの結果だけを使う", async () => {
    const server = fakeServer();
    const answer = delayed(server.api.thread.list, async () => ({
      threads: [],
      counts: { open: 3, resolved: 0 },
      pages: [],
    }));
    const m = start(server);
    await ready(m);
    await choose(m, "コメント一覧");
    // Closed and opened again before the first answer: the second asking is the one that counts.
    named(panelOf(m), "閉じる")?.click();
    await settle();
    await openPanel(m, "解決済み");
    answer();
    await settle();
    expect(rowTexts(m)).toEqual(["4つでは？", "リンク切れ"]);
  });

  test("ページが描き終わるのを待つのは、ページを開いたときと、描き直している途中に開いたときだけ", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    expect(whenSettled).toHaveBeenCalledTimes(1);
    await openPanel(m);
    expect(whenSettled).toHaveBeenCalledTimes(1);
    named(panelOf(m), "閉じる")?.click();
    await settle();

    const drawn = later<void>();
    vi.mocked(whenSettled).mockImplementation(() => drawn.promise);
    const main = document.querySelector("main") as Element;
    const cta = document.getElementById("cta") as Element;
    cta.remove();
    await choose(m, "コメント一覧");
    expect(panelOf(m)?.getAttribute("aria-busy")).toBe("true");
    const again = cta.cloneNode(true) as Element;
    placeAt(again, { left: 100, top: 500, width: 200, height: 40 });
    main.append(again);
    drawn.answer();
    await shown(m);
    expect(isLost(row(m, button))).toBe(false);
    const lost = server.api.thread.reportAnchors.mock.calls.flatMap(([input]) =>
      input.results.filter((r) => r.threadId === button.id && r.status === "lost"),
    );
    expect(lost).toEqual([]);
  });

  test("SPA の画面遷移で、新しいパスのコメントを取り直す。絞り込みはそのまま", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m, "すべて");
    for (const id of [button.id, table.id, terms.id]) server.held.delete(id);
    history.pushState(null, "", "/features");
    // happy-dom has no Navigation API, so the path is looked at every second (navigation.ts).
    await vi.waitFor(() => expect(rowTexts(m)).toEqual(["4つでは？", "割引は1か月分です"]), soon);
    expect(server.api.thread.listForPage).toHaveBeenLastCalledWith({ pagePath: "/features" });
    expect(server.api.thread.list).toHaveBeenLastCalledWith({ status: "resolved", pagePath: "/features" });
    expect(named(panelOf(m), "すべて")?.getAttribute("aria-pressed")).toBe("true");
    expect(markSays(m)).toBe("コメント 未解決1件");
  });
});

describe("空、絞り込みで0件、読み込めない、ログイン切れ（design-spec 6.13）", () => {
  test("このページにコメントがない：薄い印と「まだコメントはありません」。件数は出さない", async () => {
    const m = start(fakeServer([]));
    await ready(m, 0);
    await openPanel(m);
    expect(notice(m)).toBe("まだコメントはありません");
    expect(m.container.querySelector(".wt-panel__notice-mark")).not.toBeNull();
    expect(count(m)).toBeNull();
    expect(readOut(m)).toBe("まだコメントはありません");
  });

  test("絞り込みを変えると、件数を読み上げる", async () => {
    const m = start(fakeServer());
    await ready(m);
    await openPanel(m);
    for (const [filter, said] of [
      ["解決済み", "解決済み 2件"],
      ["未解決", "未解決 3件"],
      ["すべて", "未解決 3件、解決済み 2件"],
    ] as const) {
      named(panelOf(m), filter)?.click();
      await shown(m);
      expect(readOut(m)).toBe(said);
    }
  });

  test("行がそろう前に絞り込みを変えるか、自分の操作の取り直しが重なっても、行がそろったら件数を読み上げる", async () => {
    const move = movable();
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m);
    const moved = delayed(server.api.thread.list);
    move("/features");
    await settle();
    expect(panelOf(m)?.getAttribute("aria-busy")).toBe("true");
    named(panelOf(m), "すべて")?.click();
    await settle();
    moved();
    await shown(m);
    expect(readOut(m)).toBe("未解決 3件、解決済み 2件");
    named(panelOf(m), "閉じる")?.click();
    await settle();

    click(m.container.querySelector(".wt-pin"));
    await opened(m);
    const resolved = delayed(server.api.thread.resolve);
    named(windowOf(m), "解決")?.click();
    flush();
    const [first, second] = [delayed(server.api.thread.list), delayed(server.api.thread.list)];
    await choose(m, "コメント一覧");
    resolved();
    await vi.waitFor(() => expect(readOut(m)).toBe("解決しました"), soon);
    first();
    second();
    await shown(m);
    await vi.waitFor(() => expect(readOut(m)).toBe("未解決 2件、解決済み 3件"), soon);
  });

  test("解決済みの復元の途中で「未解決」に戻したら、件数を読み上げるのは1回だけ", async () => {
    const many = Array.from({ length: 25 }, (_, i) =>
      made(`1${String(i).padStart(2, "0")}`, element("#features", "3つの特長"), `解決した ${i}`, 3, done),
    );
    const m = start(fakeServer([button, ...many]));
    await ready(m, 1);
    await openPanel(m);
    vi.mocked(restoreAnchors).mockClear();
    named(panelOf(m), "解決済み")?.click();
    flush();
    const saidOut: (string | null | undefined)[] = [];
    const listen = new MutationObserver(() => saidOut.push(readOut(m)));
    listen.observe(m.container.querySelector('[role="status"]') as Element, { childList: true, subtree: true });
    named(panelOf(m), "未解決")?.click();
    // The rest is still looked for, and ends unheard.
    await vi.waitFor(() => expect(restoredSelectors().flat()).toHaveLength(25), soon);
    await settle();
    listen.disconnect();
    expect(saidOut.filter((said) => said === "未解決 1件")).toHaveLength(1);
  });

  test("絞り込みで0件：「該当するコメントはありません」", async () => {
    const m = start(fakeServer([button]));
    await ready(m, 1);
    await openPanel(m, "解決済み");
    expect(notice(m)).toBe("該当するコメントはありません");
    expect(m.container.querySelector(".wt-panel__notice-mark")).toBeNull();
    expect(count(m)).toBeNull();
    expect(readOut(m)).toBe("該当するコメントはありません");
  });

  test("読み込めない：「読み込めませんでした」と「再試行」。読み上げでも知らせ、再試行で取り直す", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    server.api.thread.list.mockRejectedValueOnce(unreachable());
    await openPanel(m);
    expect(notice(m)).toBe("読み込めませんでした");
    expect(count(m)).toBeNull();
    expect(readOut(m)).toBe("読み込めませんでした");
    named(panelOf(m), "再試行")?.click();
    await vi.waitFor(() => expect(rows(m)).toHaveLength(3), soon);
    await settle();
    // 再試行 went with the failure: focus stays in the panel.
    expect(deepActiveElement()).toBe(panelOf(m));
  });

  test("開いたままページの読み込みに失敗したら、パネルも「読み込めませんでした」。パネルと印のどちらの再試行でも戻る", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m);
    const again = [
      async () => named(panelOf(m), "再試行")?.click(),
      async () => {
        markOf(m).click();
        await settle();
        named(m.portal, "再試行")?.click();
      },
    ];
    for (const [i, press] of again.entries()) {
      server.api.thread.listForPage.mockRejectedValueOnce(unreachable());
      history.pushState(null, "", `/moved-${i}`);
      await vi.waitFor(() => expect(notice(m)).toBe("読み込めませんでした"), soon);
      await vi.waitFor(() => expect(readOut(m)).toBe("読み込めませんでした"), soon);
      expect(markSays(m)).toBe("コメント サーバーに接続できません");
      await press();
      await vi.waitFor(() => expect(rows(m)).toHaveLength(3), soon);
      expect(markSays(m)).toBe("コメント 未解決3件");
    }
  });

  test("パネルの再試行の返事の前に、印の再試行で読み込み直したら、そちらを待つ。失敗とは出さない", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m);
    server.api.thread.listForPage.mockRejectedValueOnce(unreachable());
    history.pushState(null, "", "/moved");
    await vi.waitFor(() => expect(notice(m)).toBe("読み込めませんでした"), soon);
    const [first, second] = [later<{ threads: Thread[] }>(), later<{ threads: Thread[] }>()];
    server.api.thread.listForPage
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);
    named(panelOf(m), "再試行")?.click();
    markOf(m).click();
    await settle();
    named(m.portal, "再試行")?.click();
    await settle();
    first.answer({ threads: [button] });
    await settle();
    expect(panelOf(m)?.getAttribute("aria-busy")).toBe("true");
    expect(notice(m)).toBeNull();
    second.answer({ threads: [button, table, gone] });
    await vi.waitFor(() => expect(rows(m)).toHaveLength(3), soon);
  });

  test("開いたときにログインが切れていたら、パネルを閉じて未ログインにし、フォーカスを印へ", async () => {
    const server = fakeServer();
    const forgetToken = vi.fn();
    const m = start(server, { forgetToken });
    await ready(m);
    // The open ones, asked for at the same time, still get their answer: it must not bring the page back.
    server.api.thread.list.mockRejectedValueOnce(refused());
    await choose(m, "コメント一覧");
    await vi.waitFor(() => expect(forgetToken).toHaveBeenCalled(), soon);
    await settle();
    expect(panelOf(m)).toBeNull();
    expect(markSays(m)).toBe("コメント");
    expect(pinsShown(m)).toBe(0);
    expect(deepActiveElement()).toBe(markOf(m));
  });

  test("ログイン切れの返事が、パネルを描くより先に来ても、フォーカスを印へ", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    const open = await menuFor(m, "コメント一覧");
    const answer = delayed(server.api.thread.list, async () => {
      throw refused();
    });
    // Kobalte takes a closed menu out by a timer or two: it is gone, and the focus with it, when the answer comes.
    const wait = () => {};
    await inOneFrame(open, wait, wait, () => expect(m.portal.querySelector('[role="menu"]')).toBeNull(), answer);
    expect(panelOf(m)).toBeNull();
    expect(markSays(m)).toBe("コメント");
    expect(deepActiveElement()).toBe(markOf(m));
  });

  test("コメントを書いている途中に、パネルの再試行でログイン切れが分かっても、書いた文とパネルを残す", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    server.api.thread.list.mockRejectedValueOnce(unreachable());
    await openPanel(m);
    await write(m, "書きかけ");
    server.api.thread.list.mockRejectedValueOnce(refused());
    named(panelOf(m), "再試行")?.click();
    await vi.waitFor(() => expect(markSays(m)).toBe("コメント"), soon);
    await shown(m);
    const field = windowOf(m)?.querySelector("textarea");
    expect(field?.value).toBe("書きかけ");
    expect(notice(m)).toBe("読み込めませんでした");
    press(field, "Escape");
    await settle();
    expect(windowOf(m)).toBeNull();
    expect(panelOf(m)).toBeNull();
    expect(deepActiveElement()).toBe(markOf(m));
  });

  test("返信を書いている途中に、裏の取り直しでログイン切れが分かっても、書いた文とパネルを残す", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m);
    const answer = delayed(server.api.thread.get, async () => {
      throw refused();
    });
    click(row(m, button));
    await opened(m);
    await type(windowOf(m)?.querySelector("textarea"), "書きかけ");
    answer();
    await vi.waitFor(() => expect(markSays(m)).toBe("コメント"), soon);
    await settle();
    expect(windowOf(m)?.querySelector("textarea")?.value).toBe("書きかけ");
    expect(rows(m)).toHaveLength(3);
  });

  test("ログイン切れで残したスレッドから別の行を押すと、パネルごと閉じ、フォーカスは印へ。ページを押したときは奪わない", async () => {
    const server = fakeServer();
    const onRow = (m: Mounted) => click(row(m, button));
    const onPage = () => {
      pointerDown(document.getElementById("features"));
      deepActiveElement()?.blur();
    };
    for (const [pressIt, focused] of [
      [onRow, markOf],
      [onPage, () => null],
    ] as const) {
      const m = start(server);
      await ready(m);
      await openPanel(m);
      click(row(m, table));
      await opened(m);
      server.api.thread.reply.mockRejectedValueOnce(refused());
      await type(windowOf(m)?.querySelector("textarea"), "書きかけ");
      named(windowOf(m), "返信")?.click();
      await vi.waitFor(() => expect(markSays(m)).toBe("コメント"), soon);
      await settle();
      pressIt(m);
      await settle();
      expect(windowOf(m)).toBeNull();
      expect(panelOf(m)).toBeNull();
      expect(deepActiveElement()).toBe(focused(m));
      cleanup?.();
    }
  });

  test("書いた文を残したまま、ページを離れずにログインし直したら（拡張機能）、パネルの行も取り直す", async () => {
    const server = fakeServer();
    let signedIn = true;
    const m = start(server, {
      signedIn: () => signedIn,
      forgetToken: () => {
        signedIn = false;
      },
      login: async () => {
        signedIn = true;
        return "ok";
      },
    });
    await ready(m);
    await openPanel(m, "すべて");
    server.api.thread.create.mockRejectedValueOnce(refused());
    await comment(m, "書きかけ");
    await vi.waitFor(() => expect(markSays(m)).toBe("コメント"), soon);
    const field = () => m.portal.querySelector<HTMLTextAreaElement>(".wt-window--compose textarea")?.value;
    server.api.auth.me.mockRejectedValueOnce(refused());
    await choose(m, "ログイン");
    await vi.waitFor(() => expect(markSays(m)).toBe("コメント"), soon);
    await settle();
    expect(field()).toBe("書きかけ");
    server.change(terms.id, reopened);
    await choose(m, "ログイン");
    await vi.waitFor(() => expect(isDone(row(m, terms))).toBe(false), soon);
    await shown(m);
    expect(count(m)).toBe("未解決 4件、解決済み 1件");
    expect(field()).toBe("書きかけ");
  });

  test("書きかけの返信は、読み込めなかったあとの再試行でログイン切れが分かっても、もう一度出して残す", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    const failed = delayed(server.api.thread.get, async () => {
      throw unreachable();
    });
    click(m.container.querySelector(".wt-pin"));
    await opened(m);
    await type(windowOf(m)?.querySelector("textarea"), "書きかけ");
    failed();
    await vi.waitFor(() => expect(named(windowOf(m), "再試行")).toBeDefined(), soon);
    server.api.thread.get.mockRejectedValueOnce(refused());
    named(windowOf(m), "再試行")?.click();
    await vi.waitFor(() => expect(markSays(m)).toBe("コメント"), soon);
    await settle();
    expect(windowOf(m)?.querySelector("textarea")?.value).toBe("書きかけ");
  });

  test("ログイン切れで残したスレッドは、その行を押しても書いた文ごと残る。別の行を指で押すと、閉じるだけでスレッドは開かない", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m);
    click(row(m, table));
    await opened(m);
    server.api.thread.reply.mockRejectedValueOnce(refused());
    await type(windowOf(m)?.querySelector("textarea"), "書きかけ");
    named(windowOf(m), "返信")?.click();
    await vi.waitFor(() => expect(markSays(m)).toBe("コメント"), soon);
    await settle();
    server.api.thread.get.mockClear();
    click(row(m, table));
    await settle();
    expect(windowOf(m)?.querySelector("textarea")?.value).toBe("書きかけ");
    click(row(m, button), "touch");
    await settle();
    expect(windowOf(m)).toBeNull();
    expect(panelOf(m)).toBeNull();
    expect(server.api.thread.get).not.toHaveBeenCalled();
  });

  test("読み込み中に自分の操作の取り直しが重なり、それが失敗しても、読み込み中のまま止まらない", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    server.api.thread.list.mockImplementationOnce(() => new Promise(() => {}));
    await choose(m, "コメント一覧");
    expect(panelOf(m)?.getAttribute("aria-busy")).toBe("true");
    // From a pin, while the rows are on their way: resolved, and the asking after it fails.
    server.api.thread.list.mockRejectedValueOnce(unreachable());
    click(m.container.querySelector(".wt-pin"));
    await opened(m);
    named(windowOf(m), "解決")?.click();
    await vi.waitFor(() => expect(notice(m)).toBe("読み込めませんでした"), soon);
    named(panelOf(m), "再試行")?.click();
    await vi.waitFor(() => expect(rows(m)).toHaveLength(2), soon);
  });
});

describe("行から開く（design-spec 6.13）", () => {
  test("行を押すとパネルは開いたまま、ピンのそばにスレッドを開き、行を選んだ表示にする。Esc で閉じると行へ戻る", async () => {
    const m = start(fakeServer());
    await ready(m);
    await openPanel(m);
    const pressed = row(m, button) as HTMLElement;
    const intoView = vi.spyOn(pressed, "scrollIntoView");
    click(pressed);
    await opened(m);
    expect(panelOf(m)).not.toBeNull();
    expect(pressed?.getAttribute("aria-current")).toBe("true");
    expect(openPin(m)).not.toBeNull();
    const field = windowOf(m)?.querySelector("textarea");
    expect(deepActiveElement()).toBe(field);
    press(field, "Escape");
    await settle();
    expect(windowOf(m)).toBeNull();
    expect(panelOf(m)).not.toBeNull();
    expect(deepActiveElement()).toBe(pressed);
    expect(intoView.mock.calls).toEqual([[{ block: "nearest" }]]);
    expect(pressed?.getAttribute("aria-current")).toBeNull();
  });

  test("スレッドを開いたまま別の行を開くと、マウスでも指でもキーボードでもそのスレッドに替わり、フォーカスが中へ移る", async () => {
    const m = start(fakeServer());
    await ready(m);
    await openPanel(m, "すべて");
    for (const open of ways) {
      // The resolved one's pin goes with it.
      for (const [of, pins] of [
        [button, 2],
        [heading, 3],
        [terms, 2],
        [table, 2],
      ] as const) {
        open(row(m, of));
        await vi.waitFor(() => expect(windowOf(m)?.textContent).toContain(of.comments[0]?.body), soon);
        await settle();
        expect(rows(m).filter((r) => r.hasAttribute("aria-current"))).toEqual([row(m, of)]);
        expect(deepActiveElement()).toBe(windowOf(m)?.querySelector("textarea"));
        expect(pinsShown(m)).toBe(pins);
      }
      press(windowOf(m)?.querySelector("textarea"), "Escape");
      await settle();
      expect(windowOf(m)).toBeNull();
      expect(deepActiveElement()).toBe(row(m, table));
    }
  });

  test("解決済みの行を開くまでの間は、前に開いていたスレッドを閉じ、フォーカスは押した行に残す", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m, "すべて");
    for (const open of ways) {
      click(row(m, button));
      await opened(m);
      const answer = delayed(server.api.thread.get);
      open(row(m, heading));
      await settle();
      expect(windowOf(m)).toBeNull();
      expect(rows(m).filter((r) => r.hasAttribute("aria-current"))).toEqual([row(m, heading)]);
      expect(deepActiveElement()).toBe(row(m, heading));
      answer();
      await opened(m);
      expect(windowOf(m)?.textContent).toContain("4つでは？");
      expect(deepActiveElement()).toBe(windowOf(m)?.querySelector("textarea"));
    }
  });

  test("開いているスレッドの行をもう一度押すと、書きかけの返信を残したまま、箇所を見えるところまで動かし、フォーカスを中へ戻す", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m);
    click(row(m, button));
    await opened(m);
    const field = windowOf(m)?.querySelector("textarea");
    await type(field, "書きかけ");
    server.api.thread.get.mockClear();
    const cta = document.getElementById("cta") as HTMLElement;
    const intoView = vi.spyOn(cta, "scrollIntoView");
    for (const open of ways) {
      placeAt(cta, { left: 100, top: window.innerHeight + 500, width: 200, height: 40 });
      window.dispatchEvent(new Event("scroll"));
      await settle();
      intoView.mockClear();
      open(row(m, button));
      await settle();
      expect(intoView).toHaveBeenCalled();
      expect(deepActiveElement()).toBe(field);
      expect(field?.value).toBe("書きかけ");
    }
    // A touch screen's keyboard stays down: the window itself takes the focus.
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(pointer: coarse)" }));
    click(row(m, button), "touch");
    await settle();
    expect(deepActiveElement()).toBe(windowOf(m));
    expect(field?.value).toBe("書きかけ");
    expect(server.api.thread.get).not.toHaveBeenCalled();
  });

  test("開いている間に隠れた箇所がまた見えたら、その行を押すと、箇所を見せてピンのそばに戻す。描き直されていたら、復元し直してから見せる", async () => {
    const m = start(fakeServer());
    await ready(m);
    await openPanel(m, "すべて");
    const field = () => windowOf(m)?.querySelector("textarea");
    const below = window.innerHeight + 500;
    /** Whether pressing the row scrolls to the place. */
    const scrolledTo = async (of: Thread, id: string) => {
      const intoView = vi.spyOn(document.getElementById(id) as HTMLElement, "scrollIntoView");
      click(row(m, of));
      const scrolled = intoView.mock.calls.length > 0;
      await settle();
      return scrolled;
    };
    for (const [of, id] of [
      [button, "cta"],
      [heading, "features"],
    ] as const) {
      click(row(m, of));
      await opened(m);
      await type(field(), "書きかけ");
      await show(id, null);
      expect(openPin(m)?.hasAttribute("hidden") ?? true).toBe(true);
      await show(id, below);
      expect(await scrolledTo(of, id)).toBe(true);
      expect(openPin(m)?.hasAttribute("hidden")).toBe(false);
      // The page draws itself again, and is not done yet.
      vi.mocked(whenSettled).mockReturnValueOnce(new Promise(() => {}));
      drawAgain(id, below);
      expect(await scrolledTo(of, id)).toBe(true);
      expect(openPin(m)?.hasAttribute("hidden")).toBe(false);
      expect(field()?.value).toBe("書きかけ");
      expect(deepActiveElement()).toBe(field());
    }
  });

  test("箇所が隠れて印の側に移ったスレッドは、また見えたピンを押すと、マウスでも指でもキーボードでも閉じるだけ", async () => {
    const m = start(fakeServer());
    await ready(m);
    await openPanel(m);
    for (const open of ways) {
      click(row(m, button));
      await opened(m);
      await show("cta", null);
      await show("cta", 500);
      open(openPin(m) as Element);
      await settle();
      expect(windowOf(m)).toBeNull();
    }
  });

  test("読み込めなかったスレッドの行をもう一度押すと、「再試行」と同じく読み込み直し、書きかけの返信を残す", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m, "すべて");
    const field = () => windowOf(m)?.querySelector("textarea");
    for (const [of, written] of [
      [button, "書きかけ"],
      [heading, ""],
    ] as const) {
      const failed = delayed(server.api.thread.get, async () => {
        throw unreachable();
      });
      click(row(m, of));
      if (written) {
        await opened(m);
        await type(field(), written);
      }
      failed();
      await vi.waitFor(() => expect(windowOf(m)?.textContent).toContain("読み込めませんでした"), soon);
      await settle();
      server.api.thread.get.mockClear();
      const answer = delayed(server.api.thread.get);
      click(row(m, of));
      click(row(m, of));
      await settle();
      // Pressed twice, asked once.
      expect(server.api.thread.get).toHaveBeenCalledOnce();
      answer();
      await vi.waitFor(() => expect(windowOf(m)?.textContent).toContain(of.comments[0]?.body), soon);
      await settle();
      expect(field()?.value).toBe(written);
      expect(deepActiveElement()).toBe(field());
    }
  });

  test("スレッドを開いたままキーボードで別のピンを開くと、解決済みのピンは消え、フォーカスは中へ移る", async () => {
    const m = start(fakeServer());
    await ready(m);
    await openPanel(m, "解決済み");
    click(row(m, heading));
    await opened(m);
    expect(pinsShown(m)).toBe(3);
    const pins = [...m.container.querySelectorAll('.wt-pin[aria-expanded="false"]')];
    for (const [pin, of] of [
      [pins[0], table],
      [pins[1], button],
    ] as const) {
      enter(pin);
      await settle();
      expect(windowOf(m)?.textContent).toContain(of.comments[0]?.body);
      expect(deepActiveElement()).toBe(windowOf(m)?.querySelector("textarea"));
      expect(pinsShown(m)).toBe(2);
    }
  });

  test("印のメニューをキーボードや指で開いても、開いているスレッドは閉じ、フォーカスを行に戻さない", async () => {
    const m = start(fakeServer());
    await ready(m);
    await openPanel(m);
    const byKey = () => {
      markOf(m).focus();
      press(markOf(m), "Enter");
    };
    for (const openMenu of [byKey, () => click(markOf(m), "touch")]) {
      click(row(m, button));
      await opened(m);
      const focused = vi.spyOn(row(m, button) as HTMLElement, "focus").mockClear();
      openMenu();
      await settle();
      expect(windowOf(m)).toBeNull();
      const menu = m.portal.querySelector(".wt-menu");
      expect(menu?.contains(deepActiveElement())).toBe(true);
      expect(focused).not.toHaveBeenCalled();
      press(menu, "Escape");
      await settle();
      expect(deepActiveElement()).toBe(markOf(m));
    }
  });

  test("ピンから開いても、その行を選んだ表示にする", async () => {
    const m = start(fakeServer([button]));
    await ready(m, 1);
    await openPanel(m);
    click(m.container.querySelector(".wt-pin"));
    await opened(m);
    expect(row(m, button)?.getAttribute("aria-current")).toBe("true");
  });

  test("Esc はパネルの中で受け、パネルとスレッドを閉じてフォーカスを印へ。ページの Esc では閉じない", async () => {
    const m = start(fakeServer());
    await ready(m);
    await openPanel(m);
    press(document.body, "Escape");
    await settle();
    expect(panelOf(m)).not.toBeNull();
    click(row(m, button));
    await opened(m);
    press(named(panelOf(m), "未解決"), "Escape");
    await settle();
    expect(panelOf(m)).toBeNull();
    expect(windowOf(m)).toBeNull();
    expect(deepActiveElement()).toBe(markOf(m));
  });

  test("対象が見つからない行は、タグ付きで開き、前へ／次へを出さない", async () => {
    const other = { ...gone, id: `${gone.id.slice(0, -1)}4` };
    const m = start(fakeServer([button, gone, other]));
    await ready(m);
    await openPanel(m);
    click(row(m, gone));
    await opened(m);
    expect(windowOf(m)?.querySelector(".wt-lost-tag")).not.toBeNull();
    expect(named(windowOf(m), "次へ")).toBeUndefined();
    expect(openPin(m)).toBeNull();
  });

  test("メニューから開いた「対象が見つからない」は、パネルを開いていても、閉じるとフォーカスを印へ戻す", async () => {
    const m = start(fakeServer());
    await ready(m);
    await openPanel(m);
    await choose(m, "対象が見つからないコメント1件");
    await opened(m);
    expect(windowOf(m)?.querySelector(".wt-lost-tag")).not.toBeNull();
    press(windowOf(m)?.querySelector("textarea"), "Escape");
    await settle();
    expect(windowOf(m)).toBeNull();
    expect(panelOf(m)).not.toBeNull();
    expect(deepActiveElement()).toBe(markOf(m));
  });

  test("ページが描き直されて箇所が外れた行を押すと、その場で復元し直す。見つかれば新しい箇所を見せてピンから、なければタグ付きで開く", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m);
    // The page is still drawing itself: the places are not looked for again by themselves yet.
    vi.mocked(whenSettled).mockReturnValue(new Promise(() => {}));
    const below = window.innerHeight + 500;
    drawAgain("cta", below);
    const intoView = vi.spyOn(document.getElementById("cta") as HTMLElement, "scrollIntoView");
    click(row(m, button));
    expect(intoView).toHaveBeenCalled();
    await opened(m);
    expect(windowOf(m)?.querySelector(".wt-lost-tag")).toBeNull();
    expect(openPin(m)?.getAttribute("style")).toContain(`top: ${below - 18}px`);
    expect(server.api.thread.reportAnchors).toHaveBeenLastCalledWith({
      results: [{ threadId: button.id, status: "found" }],
    });
    document.getElementById("table")?.remove();
    click(row(m, table));
    await opened(m);
    expect(windowOf(m)?.querySelector(".wt-lost-tag")).not.toBeNull();
    expect(row(m, table)?.querySelector(".wt-lost-tag")).not.toBeNull();
  });

  test("開き直さずに取り直したとき、ページから外れた解決済みの箇所を復元し直して並べる", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m, "すべて");
    drawAgain("features", 20);
    server.held.delete(terms.id);
    click(row(m, terms));
    await vi.waitFor(() => expect(rows(m)).toHaveLength(4), soon);
    expect(rowTexts(m)[0]).toBe("4つでは？");
  });

  test("隠れている箇所（閉じたメニューの中など）の行は、ピンがないのでパネルの左に開く。タグは出さない", async () => {
    const m = start(fakeServer());
    await ready(m);
    const cta = document.getElementById("cta") as HTMLElement;
    cta.getClientRects = () => [] as unknown as DOMRectList;
    await openPanel(m);
    expect(row(m, button)?.querySelector(".wt-lost-tag")).toBeNull();
    click(row(m, button));
    await opened(m);
    expect(windowOf(m)?.textContent).toContain("ボタンの文言を具体的に");
    expect(windowOf(m)?.querySelector(".wt-lost-tag")).toBeNull();
    // No pin shows for it; where the window stands is looked at in the E2E, which has a layout.
    expect(m.container.querySelector(".wt-pin[aria-expanded='true']:not([hidden])")).toBeNull();
    expect(markSays(m)).toBe("コメント 未解決3件");
  });

  test("解決済みの行は、復元し直してから開き、輪付きのピンと解決した人を出す。閉じるとピンは消え、行へ戻る", async () => {
    const m = start(fakeServer());
    await ready(m);
    await openPanel(m, "解決済み");
    vi.mocked(restoreAnchors).mockClear();
    const pressed = row(m, heading);
    click(pressed);
    await opened(m);
    expect(restoredSelectors()).toEqual([["#features"]]);
    expect(windowOf(m)?.querySelector(".wt-resolved-note")?.textContent).toContain("加藤");
    expect(pressed?.getAttribute("aria-current")).toBe("true");
    expect(pinsShown(m)).toBe(3);
    expect(openPin(m)).not.toBeNull();
    named(windowOf(m), "閉じる")?.click();
    await settle();
    expect(pinsShown(m)).toBe(2);
    expect(deepActiveElement()).toBe(pressed);
  });

  test("箇所が見えている行は、押してもページを動かさない（解決済みも）。見えていなければ、見えるところまで動かす", async () => {
    const moved: string[] = [];
    for (const id of ["cta", "features"]) {
      const el = document.getElementById(id) as HTMLElement;
      el.scrollIntoView = () => moved.push(id);
    }
    const m = start(fakeServer());
    await ready(m);
    await openPanel(m, "すべて");
    const pressAndClose = async (of: Thread) => {
      click(row(m, of));
      await opened(m);
      named(windowOf(m), "閉じる")?.click();
      await settle();
    };
    await pressAndClose(button);
    await pressAndClose(heading);
    expect(moved).toEqual([]);

    const below = { left: 100, top: window.innerHeight + 500, width: 200, height: 40 };
    placeAt(document.getElementById("cta") as Element, below);
    placeAt(document.getElementById("features") as Element, below);
    window.dispatchEvent(new Event("scroll"));
    await settle();
    await pressAndClose(button);
    await pressAndClose(heading);
    expect(moved).toEqual(["cta", "features"]);
  });

  test("ページの入力欄を押してスレッドを閉じたら、フォーカスは押した欄に残る", async () => {
    const m = start(fakeServer());
    await ready(m);
    const search = document.createElement("input");
    document.body.append(search);
    await openPanel(m, "すべて");
    for (const of of [heading, button]) {
      click(row(m, of));
      await opened(m);
      click(search);
      await settle();
      expect(windowOf(m)).toBeNull();
      expect(deepActiveElement()).toBe(search);
    }
  });

  test("パネルやピンにフォーカスを置いて、別のタブから戻っても、パネルの再試行をキーボードで押しても、書きかけの返信を残す。ページの入力欄へ移ると閉じる", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    const search = document.createElement("input");
    document.body.append(search);
    server.api.thread.list.mockRejectedValueOnce(unreachable());
    await openPanel(m);
    const pins = m.container.querySelectorAll<HTMLElement>(".wt-pin");
    click(pins[0]);
    await opened(m);
    const field = windowOf(m)?.querySelector("textarea");
    await type(field, "書きかけ");
    // A tab that is left and come back to: focus goes nowhere, then to where it was.
    for (const el of [named(panelOf(m), "すべて"), pins[1], markOf(m)]) {
      el?.focus();
      el?.blur();
      el?.focus();
      await settle();
      expect(deepActiveElement()).toBe(el);
      expect(field?.isConnected).toBe(true);
    }
    enter(named(panelOf(m), "再試行"));
    await shown(m);
    expect(rows(m)).toHaveLength(3);
    expect(deepActiveElement()).toBe(panelOf(m));
    expect(windowOf(m)?.querySelector("textarea")?.value).toBe("書きかけ");
    named(windowOf(m), "閉じる")?.click();
    await settle();
    expect(deepActiveElement()).toBe(pins[0]);
    click(pins[0]);
    await opened(m);
    search.focus();
    await settle();
    expect(windowOf(m)).toBeNull();
    expect(deepActiveElement()).toBe(search);
  });

  test("パネルの再試行を指で押したら、スレッドを閉じて取り直す。フォーカスはパネルへ", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    server.api.thread.list.mockRejectedValueOnce(unreachable());
    await openPanel(m);
    click(m.container.querySelector(".wt-pin"));
    await opened(m);
    const retry = named(panelOf(m), "再試行");
    // In a browser the button goes before Kobalte hears of the press, so it hears of none.
    retry?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, detail: 1 }));
    await shown(m);
    expect(windowOf(m)).toBeNull();
    expect(rows(m)).toHaveLength(3);
    expect(deepActiveElement()).toBe(panelOf(m));
  });

  test("行を開いてログインが切れていたと分かったら、パネルも閉じて未ログインにし、フォーカスを印へ", async () => {
    const server = fakeServer();
    for (const of of [button, heading]) {
      const m = start(server);
      await ready(m);
      await openPanel(m, "すべて");
      server.api.thread.get.mockRejectedValueOnce(refused());
      click(row(m, of));
      await vi.waitFor(() => expect(panelOf(m)).toBeNull(), soon);
      await settle();
      expect(windowOf(m)).toBeNull();
      expect(markSays(m)).toBe("コメント");
      expect(deepActiveElement()).toBe(markOf(m));
      cleanup?.();
    }
  });

  test("解決済みの行を開く途中で別の行を押すか、絞り込みを変えるか、パネルを閉じたら、遅れて来たスレッドは開かない", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m, "すべて");
    const answer = delayed(server.api.thread.get);
    click(row(m, heading));
    click(row(m, button));
    await opened(m);
    answer();
    await settle();
    expect(windowOf(m)?.textContent).toContain("ボタンの文言を具体的に");
    press(windowOf(m)?.querySelector("textarea"), "Escape");
    await settle();

    for (const other of ["解決済み", "閉じる"]) {
      const late = delayed(server.api.thread.get);
      click(row(m, heading));
      named(panelOf(m), other)?.click();
      await settle();
      late();
      await settle();
      expect(windowOf(m)).toBeNull();
    }
    expect(panelOf(m)).toBeNull();
  });

  test("解決済みの行は、スレッドが届くまでの間も選んだ表示にする。その間にページの入力欄へ移ったら開かない", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m, "解決済み");
    const first = delayed(server.api.thread.get);
    click(row(m, heading));
    await settle();
    expect(row(m, heading)?.getAttribute("aria-current")).toBe("true");
    expect(windowOf(m)).toBeNull();
    first();
    await opened(m);
    expect(row(m, heading)?.getAttribute("aria-current")).toBe("true");
    named(windowOf(m), "閉じる")?.click();
    await settle();

    const search = document.createElement("input");
    document.body.append(search);
    const second = delayed(server.api.thread.get);
    click(row(m, heading));
    click(search);
    second();
    await settle();
    expect(windowOf(m)).toBeNull();
    expect(deepActiveElement()).toBe(search);
    expect(row(m, heading)?.getAttribute("aria-current")).toBeNull();
  });

  test("解決済みの行を開いて、ほかの人の返信が見えたら、行の返信の数もそろえる", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m, "解決済み");
    const said = { id: "r1", authorName: "佐藤", authorId: "u2", body: "3つです", createdAt: at(8) };
    server.change(heading.id, { comments: [...heading.comments, said] });
    expect(replies(row(m, heading))).toBe("返信 0");
    click(row(m, heading));
    await opened(m);
    expect(windowOf(m)?.textContent).toContain("3つです");
    expect(replies(row(m, heading))).toBe("返信 1");
  });

  test("解決済みの行を読み込めなかったら、再試行で開き、閉じると行へ戻る", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m, "解決済み");
    server.api.thread.get.mockRejectedValueOnce(unreachable());
    const pressed = row(m, heading);
    click(pressed);
    await opened(m);
    expect(windowOf(m)?.textContent).toContain("読み込めませんでした");
    named(windowOf(m), "再試行")?.click();
    await vi.waitFor(() => expect(windowOf(m)?.textContent).toContain("4つでは？"), soon);
    await settle();
    named(windowOf(m), "閉じる")?.click();
    await settle();
    expect(deepActiveElement()).toBe(pressed);
  });

  test("開いているウィンドウの「再試行」は、途中でキーボードで絞り込みを変えても、ページの iframe にフォーカスが移っても、続ける", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m, "解決済み");
    /** A window that could not load, pressed 再試行 in. Gives the answer back when called. */
    const tryAgain = async () => {
      server.api.thread.get.mockRejectedValueOnce(unreachable());
      click(row(m, heading));
      await vi.waitFor(() => expect(windowOf(m)?.textContent).toContain("読み込めませんでした"), soon);
      await settle();
      const answer = delayed(server.api.thread.get);
      named(windowOf(m), "再試行")?.click();
      await settle();
      expect(named(windowOf(m), "再試行")?.getAttribute("aria-disabled")).toBe("true");
      return answer;
    };
    const comesIn = () => vi.waitFor(() => expect(windowOf(m)?.textContent).toContain("4つでは？"), soon);

    const first = await tryAgain();
    enter(named(panelOf(m), "すべて"));
    first();
    await comesIn();
    await settle();
    named(windowOf(m), "閉じる")?.click();
    await settle();

    const second = await tryAgain();
    // A press inside an iframe tells the page nothing: only its active element changes.
    const inFrame = vi.spyOn(document, "activeElement", "get").mockReturnValue(document.createElement("iframe"));
    second();
    await comesIn();
    inFrame.mockRestore();
  });

  test("スレッドが届いたあとの思わぬ失敗は、コンソールに残す。「再試行」はもう一度押せる", async () => {
    const said = vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m, "解決済み");
    server.api.thread.get.mockRejectedValueOnce(unreachable());
    click(row(m, heading));
    await opened(m);
    const broken = new Error("broken");
    vi.mocked(restoreAnchors).mockImplementationOnce(() => {
      throw broken;
    });
    named(windowOf(m), "再試行")?.click();
    await settle();
    expect(said).toHaveBeenLastCalledWith(expect.stringContaining("[wild-thread]"), broken);
    expect(named(windowOf(m), "再試行")?.getAttribute("aria-disabled")).not.toBe("true");
  });

  test("行から開いたスレッドが削除されていたら、「削除されました」を出し、一覧を取り直す", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m, "すべて");
    server.held.delete(heading.id);
    click(row(m, heading));
    await vi.waitFor(() => expect(windowOf(m)?.textContent).toContain("このコメントは削除されました"), soon);
    await vi.waitFor(() => expect(rows(m)).toHaveLength(4), soon);
    expect(server.api.thread.listForPage).toHaveBeenCalledTimes(3);
    expect(server.api.thread.list).toHaveBeenCalledTimes(2);
    await settle();
    named(windowOf(m), "閉じる")?.click();
    await settle();
    // Its row is gone: the panel takes the focus.
    expect(deepActiveElement()).toBe(panelOf(m));
  });

  test("入力欄を開いている間は、行を押しても開かない。絞り込みは使え、パネルの Esc は書きかけの文を残す", async () => {
    const m = start(fakeServer());
    await ready(m);
    await openPanel(m);
    await choose(m, "コメントを追加");
    document.getElementById("features")?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await opened(m);
    const field = () => m.portal.querySelector<HTMLTextAreaElement>(".wt-window--compose textarea");
    await type(field(), "書きかけ");
    expect(row(m, button)?.getAttribute("aria-disabled")).toBe("true");
    click(row(m, button));
    await settle();
    expect(m.portal.querySelectorAll(".wt-window")).toHaveLength(1);
    named(panelOf(m), "すべて")?.click();
    await shown(m);
    expect(rows(m)).toHaveLength(5);
    press(named(panelOf(m), "すべて"), "Escape");
    await settle();
    expect(panelOf(m)).toBeNull();
    expect(field()?.value).toBe("書きかけ");
  });
});

describe("コメントを付ける、キーボードで場所を選ぶ（design-spec 6.13）", () => {
  test("キーボードで場所を選ぶとき、パネルの下に隠れる要素を飛ばす", async () => {
    const aside = document.createElement("aside");
    aside.textContent = "お知らせ";
    placeAt(aside, { left: 760, top: 10, width: 200, height: 40 });
    document.querySelector("main")?.prepend(aside);
    const m = start(fakeServer());
    await ready(m);
    await openPanel(m);
    await choose(m, "コメントを追加");
    press(document.body, "ArrowDown");
    await settle();
    expect(readOut(m)).toBe("プランの比較");
  });

  test("投稿すると、取り直さずに、その行が位置の順に加わる", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m);
    await comment(m, "見出しを短く");
    await vi.waitFor(() => expect(rows(m)).toHaveLength(4), soon);
    expect(rowTexts(m).slice(0, 3)).toEqual(["The price looks wrong.", "見出しを短く", "ボタンの文言を具体的に"]);
    expect(count(m)).toBe("未解決 4件");
    expect(server.api.thread.listForPage).toHaveBeenCalledTimes(2);
    expect(server.api.thread.list).toHaveBeenCalledTimes(1);
  });

  test("投稿や返信でログインが切れたら、書いた文を残す。閉じるとパネルも閉じて未ログインになり、フォーカスは印へ", async () => {
    const server = fakeServer();
    const attempts = [
      async (m: Mounted) => {
        server.api.thread.create.mockRejectedValueOnce(refused());
        await comment(m, "書きかけ");
      },
      async (m: Mounted) => {
        server.api.thread.reply.mockRejectedValueOnce(refused());
        click(row(m, button));
        await opened(m);
        await type(windowOf(m)?.querySelector("textarea"), "書きかけ");
        named(windowOf(m), "返信")?.click();
      },
    ];
    for (const attempt of attempts) {
      const m = start(server);
      await ready(m);
      await openPanel(m);
      await attempt(m);
      await vi.waitFor(() => expect(markSays(m)).toBe("コメント"), soon);
      await settle();
      const field = windowOf(m)?.querySelector("textarea");
      expect(field?.value).toBe("書きかけ");
      expect(panelOf(m)).not.toBeNull();
      press(field, "Escape");
      await settle();
      expect(windowOf(m)).toBeNull();
      expect(panelOf(m)).toBeNull();
      expect(deepActiveElement()).toBe(markOf(m));
      cleanup?.();
    }
  });
});

describe("解決、未解決に戻す、返信（design-spec 6.13）", () => {
  test("解決して行が「未解決」から外れたら、フォーカスを次の行へ。「すべて」では元の位置に解決済みで残る", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m);
    click(row(m, table));
    await opened(m);
    const intoView = vi.spyOn(row(m, button) as HTMLElement, "scrollIntoView");
    named(windowOf(m), "解決")?.click();
    await vi.waitFor(() => expect(rows(m)).toHaveLength(2), soon);
    await settle();
    expect(windowOf(m)).toBeNull();
    expect(deepActiveElement()).toBe(row(m, button));
    expect(intoView).toHaveBeenCalledWith({ block: "nearest" });
    expect(markSays(m)).toBe("コメント 未解決2件");
    // The resolved ones are asked for again; the open ones follow what is on hand.
    expect(server.api.thread.list).toHaveBeenCalledTimes(2);
    expect(server.api.thread.listForPage).toHaveBeenCalledTimes(2);

    named(panelOf(m), "すべて")?.click();
    await shown(m);
    expect(rowTexts(m)[0]).toBe("The price looks wrong.");
    expect(isDone(rows(m)[0])).toBe(true);
    // A row that stays in the list takes the focus back.
    click(row(m, button));
    await opened(m);
    named(windowOf(m), "解決")?.click();
    await vi.waitFor(() => expect(isDone(row(m, button))).toBe(true), soon);
    await settle();
    expect(deepActiveElement()).toBe(row(m, button));
  });

  test("自分が解決したあとの取り直しで、ほかの人が解決したものが加わっても、行は出たまま。フォーカスも行に残る", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m, "すべて");
    const busy = vi.fn();
    const watch = new MutationObserver(() => busy());
    watch.observe(panelOf(m) as Element, { attributes: true, attributeFilter: ["aria-busy"] });
    server.change(table.id, done);
    const pressed = row(m, button);
    click(pressed);
    await opened(m);
    vi.mocked(restoreAnchors).mockClear();
    named(windowOf(m), "解決")?.click();
    await vi.waitFor(() => expect(isDone(row(m, table))).toBe(true), soon);
    await settle();
    watch.disconnect();
    // Only the one that joined: the others' places are on hand.
    expect(restoredSelectors()).toEqual([["#table"]]);
    expect(rowTexts(m)).toEqual([
      "The price looks wrong.",
      "4つでは？",
      "ボタンの文言を具体的に",
      "割引は1か月分です",
      "リンク切れ",
    ]);
    expect(count(m)).toBe("未解決 1件、解決済み 4件");
    expect(markSays(m)).toBe("コメント 未解決1件");
    expect(busy).not.toHaveBeenCalled();
    expect(row(m, button)).toBe(pressed);
    expect(deepActiveElement()).toBe(pressed);
  });

  test("自分の操作のあとの取り直しに失敗しても、行は出したまま", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m, "すべて");
    click(row(m, button));
    await opened(m);
    server.api.thread.list.mockRejectedValueOnce(unreachable());
    named(windowOf(m), "解決")?.click();
    await vi.waitFor(() => expect(server.api.thread.list).toHaveBeenCalledTimes(2), soon);
    await settle();
    expect(notice(m)).toBeNull();
    expect(rows(m)).toHaveLength(5);
    expect(isDone(row(m, button))).toBe(true);
    expect(count(m)).toBe("未解決 2件、解決済み 3件");
  });

  test("「解決済み」で未解決に戻すと、行とスレッドが閉じ、フォーカスを次の行へ。ピンと件数が戻り、行から開ける", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m, "解決済み");
    click(row(m, heading));
    await opened(m);
    named(windowOf(m), "未解決に戻す")?.click();
    await vi.waitFor(() => expect(rowTexts(m)).toEqual(["リンク切れ"]), soon);
    await settle();
    expect(windowOf(m)).toBeNull();
    expect(deepActiveElement()).toBe(row(m, terms));
    expect(markSays(m)).toBe("コメント 未解決4件");
    expect(pinsShown(m)).toBe(3);
    expect(server.api.thread.reportAnchors).toHaveBeenLastCalledWith({
      results: [{ threadId: heading.id, status: "found" }],
    });
    named(panelOf(m), "未解決")?.click();
    await settle();
    expect(rowTexts(m)).toEqual(["The price looks wrong.", "4つでは？", "ボタンの文言を具体的に", "割引は1か月分です"]);
    click(row(m, heading));
    await opened(m);
    expect(openPin(m)).not.toBeNull();
  });

  test("「すべて」で未解決に戻すと、スレッドは開いたまま、行は未解決になる", async () => {
    const m = start(fakeServer());
    await ready(m);
    await openPanel(m, "すべて");
    click(row(m, heading));
    await opened(m);
    named(windowOf(m), "未解決に戻す")?.click();
    await vi.waitFor(() => expect(named(windowOf(m), "解決")).toBeDefined(), soon);
    await settle();
    expect(isDone(row(m, heading))).toBe(false);
    expect(count(m)).toBe("未解決 4件、解決済み 1件");
    expect(openPin(m)).not.toBeNull();
  });

  test("タグ付きで開いた解決済みのスレッドが未解決に戻ったとき、箇所が見つかれば、タグと画面を外してピンを出す", async () => {
    vi.stubGlobal("createImageBitmap", async () => ({ width: 200, height: 100, close: () => {} }));
    const here = async (m: Mounted) => {
      named(windowOf(m), "未解決に戻す")?.click();
      await vi.waitFor(() => expect(named(windowOf(m), "解決")).toBeDefined(), soon);
    };
    const elsewhere = async (m: Mounted, server: Server) => {
      server.change(terms.id, reopened);
      await reply(m, "まだ切れています");
    };
    for (const reopen of [here, elsewhere]) {
      const server = fakeServer([button, { ...terms, hasScreenshot: true }]);
      const m = start(server);
      await ready(m, 1);
      await openPanel(m, "すべて");
      click(row(m, terms));
      await opened(m);
      await vi.waitFor(() => expect(windowOf(m)?.querySelector(".wt-shot")).not.toBeNull(), soon);
      expect(isLost(windowOf(m))).toBe(true);
      const drawn = document.createElement("p");
      drawn.id = "terms-gone";
      drawn.textContent = "利用規約";
      placeAt(drawn, { left: 100, top: 560, width: 200, height: 20 });
      document.querySelector("main")?.append(drawn);
      await reopen(m, server);
      await settle();
      expect(isLost(windowOf(m))).toBe(false);
      expect(windowOf(m)?.querySelector(".wt-shot")).toBeNull();
      expect(isLost(row(m, terms))).toBe(false);
      expect(openPin(m)).not.toBeNull();
      cleanup?.();
      drawn.remove();
    }
  });

  test("返信すると、行の返信の数が増える。解決済みへの返信では解決済みを取り直す", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m, "すべて");
    click(row(m, button));
    await opened(m);
    await reply(m, "直します");
    expect(replies(row(m, button))).toBe("返信 1");
    expect(server.api.thread.list).toHaveBeenCalledTimes(1);
    click(row(m, heading));
    await vi.waitFor(() => expect(windowOf(m)?.textContent).toContain("4つでは？"), soon);
    await settle();
    await reply(m, "3つで合っています");
    expect(replies(row(m, heading))).toBe("返信 1");
    expect(server.api.thread.list).toHaveBeenCalledTimes(2);
  });

  test("開いている間にほかの人が解決していたら、返信のあとに行と件数から外す。ピンは閉じるまで残す", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m);
    click(row(m, button));
    await opened(m);
    server.change(button.id, done);
    await reply(m, "直します");
    expect(rowTexts(m)).toEqual(["The price looks wrong.", "割引は1か月分です"]);
    expect(markSays(m)).toBe("コメント 未解決2件");
    expect(windowOf(m)?.querySelector(".wt-resolved-note")).not.toBeNull();
    expect(openPin(m)).not.toBeNull();
    named(windowOf(m), "閉じる")?.click();
    await settle();
    expect(pinsShown(m)).toBe(1);
    // Its row left the list while it was open: the panel takes the focus.
    expect(deepActiveElement()).toBe(panelOf(m));
  });

  test("開いている間にほかの人が未解決に戻していたら、返信のあとに未解決の行と件数に加える", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m, "すべて");
    click(row(m, heading));
    await opened(m);
    server.change(heading.id, reopened);
    await reply(m, "4つにしますか");
    expect(isDone(row(m, heading))).toBe(false);
    expect(replies(row(m, heading))).toBe("返信 1");
    expect(count(m)).toBe("未解決 4件、解決済み 1件");
    expect(markSays(m)).toBe("コメント 未解決4件");
    named(windowOf(m), "閉じる")?.click();
    await settle();
    expect(pinsShown(m)).toBe(3);
    expect(deepActiveElement()).toBe(row(m, heading));

    // Under 「解決済み」 the row leaves the list with the window open: the panel takes the focus.
    named(panelOf(m), "解決済み")?.click();
    await settle();
    click(row(m, terms));
    await opened(m);
    server.change(terms.id, reopened);
    await reply(m, "まだ切れています");
    expect(rows(m)).toHaveLength(0);
    named(windowOf(m), "閉じる")?.click();
    await settle();
    expect(deepActiveElement()).toBe(panelOf(m));
  });
});

describe("ページが同じパスのまま描き直したとき（design-spec 6.2、6.6）", () => {
  const pinTop = (m: Mounted) => openPin(m)?.getAttribute("style") ?? "";

  test("描き直している間、ピンは元の場所に残り、復元し直したら新しい箇所へ移る。テキストに付けたコメントも", async () => {
    // Text is drawn where the element around it is.
    const around = (range: Range) => range.startContainer.parentElement as HTMLElement;
    vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function (this: Range) {
      return around(this).getClientRects();
    });
    const quote = made(
      "9",
      { version: 1, kind: "text", selector: "#features", text: "特長", prefix: null, suffix: null },
      "見出しを短く",
      3,
    );
    const m = start(fakeServer([button, table, gone, heading, terms, quote]));
    await ready(m, 4);
    await openPanel(m, "すべて");
    for (const [of, id, before, to] of [
      [button, "cta", 482, 200],
      [heading, "features", 282, 200],
      [quote, "features", 182, 400],
    ] as const) {
      click(row(m, of));
      await opened(m);
      expect(pinTop(m)).toContain(`top: ${before}px`);
      const drawn = later<void>();
      vi.mocked(whenSettled)
        .mockClear()
        .mockImplementationOnce(() => drawn.promise);
      drawAgain(id, to);
      await settle();
      document.body.append("more of the page");
      await settle();
      expect(whenSettled).toHaveBeenCalledTimes(1);
      expect(openPin(m)?.hasAttribute("hidden")).toBe(false);
      expect(pinTop(m)).toContain(`top: ${before}px`);
      drawn.answer();
      await vi.waitFor(() => expect(pinTop(m)).toContain(`top: ${to - 18}px`), soon);
      expect(isLost(windowOf(m))).toBe(false);
      named(windowOf(m), "閉じる")?.click();
      await settle();
    }
  });

  test("開いているスレッドの箇所がなくなったら、ピンを消し、タグとコメントしたときの画面を出す。未解決のものだけを記録する", async () => {
    vi.stubGlobal("createImageBitmap", async () => ({ width: 200, height: 100, close: () => {} }));
    const server = fakeServer([button, table, gone, heading, terms].map((t) => ({ ...t, hasScreenshot: true })));
    const m = start(server);
    await ready(m);
    await openPanel(m, "すべて");
    for (const [of, id] of [
      [button, "cta"],
      [heading, "features"],
    ] as const) {
      click(row(m, of));
      await opened(m);
      expect(isLost(windowOf(m))).toBe(false);
      server.api.thread.reportAnchors.mockClear();
      document.getElementById(id)?.remove();
      await vi.waitFor(() => expect(isLost(windowOf(m))).toBe(true), soon);
      await vi.waitFor(() => expect(windowOf(m)?.querySelector(".wt-shot")).not.toBeNull(), soon);
      await settle();
      expect(openPin(m)).toBeNull();
      expect(server.api.thread.reportAnchors.mock.calls).toEqual(
        of === button ? [[{ results: [{ threadId: button.id, status: "lost" }] }]] : [],
      );
      named(windowOf(m), "閉じる")?.click();
      await settle();
    }
  });
});

describe("開いている間に、箇所が隠れたり消えたりしたとき（design-spec 6.1、6.2）", () => {
  test("スレッドの箇所が隠れたら、タグを出さずに印の上へ移る。閉じると、隠れたピンではなく印にフォーカスを戻す", async () => {
    const m = start(fakeServer());
    await ready(m);
    const pin = m.container.querySelector<HTMLElement>(".wt-pin");
    click(pin);
    await opened(m);
    const place = document.getElementById("table") as HTMLElement;
    place.getClientRects = () => [] as unknown as DOMRectList;
    place.style.display = "none";
    await vi.waitFor(() => expect(pin?.hidden).toBe(true), soon);
    await settle();
    expect(windowOf(m)).not.toBeNull();
    expect(isLost(windowOf(m))).toBe(false);
    named(windowOf(m), "閉じる")?.click();
    await settle();
    expect(deepActiveElement()).toBe(markOf(m));
  });

  test("スレッドの箇所がなくなったら、ピンが消えるのと同時に印の上へ移る。描き直すまでの間も、画面の左上に出さない", async () => {
    const m = start(fakeServer());
    await ready(m);
    const found = later<void>();
    vi.mocked(whenSettled).mockReturnValueOnce(found.promise);
    click(m.container.querySelector(".wt-pin"));
    await opened(m);
    document.getElementById("table")?.remove();
    await settle();
    expect(isLost(windowOf(m))).toBe(false);
    await inOneFrame(found.answer, () => {
      expect(isLost(windowOf(m))).toBe(true);
      expect(openPin(m)).toBeNull();
      // Above the mark, it steps through the comments not found.
      expect(named(windowOf(m), "次へ")).toBeDefined();
    });
  });

  test("隠れて印の側に移ったスレッドの箇所が、そのあとなくなったら、タグとコメントしたときの画面を出す（解決済みも）", async () => {
    vi.stubGlobal("createImageBitmap", async () => ({ width: 200, height: 100, close: () => {} }));
    const m = start(fakeServer([button, table, heading].map((t) => ({ ...t, hasScreenshot: true }))));
    await ready(m, 2);
    await openPanel(m, "すべて");
    for (const [of, id] of [
      [button, "cta"],
      [heading, "features"],
    ] as const) {
      click(row(m, of));
      await opened(m);
      await show(id, null);
      expect(isLost(windowOf(m))).toBe(false);
      document.getElementById(id)?.remove();
      await vi.waitFor(() => expect(isLost(windowOf(m))).toBe(true), soon);
      await vi.waitFor(() => expect(windowOf(m)?.querySelector(".wt-shot")).not.toBeNull(), soon);
      named(windowOf(m), "閉じる")?.click();
      await settle();
    }
  });

  test("タグ付きで開いているスレッドの箇所が、取り直しで見つかったら、タグを外してピンを出す", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    const listed = delayed(server.api.thread.listForPage);
    await choose(m, "コメント一覧");
    await choose(m, "対象が見つからないコメント1件");
    await opened(m);
    expect(isLost(windowOf(m))).toBe(true);
    const drawn = document.createElement("p");
    drawn.id = "gone";
    drawn.textContent = "年額なら2か月分お得";
    document.querySelector("main")?.append(drawn);
    listed();
    await shown(m);
    expect(windowOf(m)?.textContent).toContain("割引は1か月分です");
    expect(isLost(windowOf(m))).toBe(false);
    expect(isLost(row(m, gone))).toBe(false);
    expect(openPin(m)).not.toBeNull();
  });

  test("コメントを書いている間に、選んだ箇所が隠れても消えても、入力欄と箇所の印はその場に残る。やめると消える", async () => {
    const m = start(fakeServer());
    await ready(m);
    await write(m, "書きかけ");
    const highlight = () => m.container.querySelector<HTMLElement>(".wt-highlight")?.getAttribute("style");
    const before = highlight();
    expect(before).toContain("top: 296px");
    const place = document.getElementById("features") as HTMLElement;
    place.getClientRects = () => [] as unknown as DOMRectList;
    place.style.display = "none";
    await settle();
    expect(highlight()).toBe(before);
    place.remove();
    await settle();
    expect(highlight()).toBe(before);
    expect(windowOf(m)?.querySelector("textarea")?.value).toBe("書きかけ");
    press(windowOf(m)?.querySelector("textarea"), "Escape");
    await settle();
    expect(highlight()).toBeUndefined();
  });

  test("wild-thread がページから外れたあとは、箇所を探し直しも記録もしない", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    const drawn = later<void>();
    vi.mocked(whenSettled).mockImplementation(() => drawn.promise);
    document.getElementById("cta")?.remove();
    await settle();
    server.api.thread.reportAnchors.mockClear();
    vi.mocked(restoreAnchors).mockClear();
    m.dispose();
    cleanup = undefined;
    drawn.answer();
    await settle();
    expect(restoreAnchors).not.toHaveBeenCalled();
    expect(server.api.thread.reportAnchors).not.toHaveBeenCalled();
  });
});

describe("返事が遅れて届くとき（design-spec 6.2、6.13）", () => {
  test("コメントを送っている間に取り消して別のコメントを書き始めたら、前の返事はその文に触れない", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const result of ["posted", "failed", "signed out"]) {
      const server = fakeServer();
      const m = start(server);
      await ready(m);
      const answer = delayed(
        server.api.thread.create,
        result === "posted"
          ? undefined
          : async () => {
              throw result === "failed" ? unreachable() : refused();
            },
      );
      await comment(m, "1件目");
      press(windowOf(m)?.querySelector("textarea"), "Escape");
      await settle();
      await write(m, "2件目を書きかけ");
      const field = windowOf(m)?.querySelector("textarea");
      answer();
      const said = result === "posted" ? "コメントしました" : "コメントできませんでした";
      await vi.waitFor(() => expect(readOut(m)).toBe(said), soon);
      await settle();
      expect(field?.isConnected).toBe(true);
      expect(field?.value).toBe("2件目を書きかけ");
      expect(deepActiveElement()).toBe(field);
      expect(windowOf(m)?.querySelector(".wt-window__error")).toBeNull();
      expect(pinsShown(m)).toBe(result === "posted" ? 3 : result === "failed" ? 2 : 0);
      // It can still be sent: what was on its way was the first one.
      named(windowOf(m), "コメント")?.click();
      await vi.waitFor(() => expect(windowOf(m)).toBeNull(), soon);
      expect(server.api.thread.create).toHaveBeenCalledTimes(2);
      cleanup?.();
    }
  });

  test("読み込めなかったスレッドを再試行している間に、先に送った返信の返事が届いても、再試行のあとは中身に戻る", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const down = async () => {
      throw unreachable();
    };
    for (const again of ["answered", "failed"]) {
      const server = fakeServer();
      const m = start(server);
      await ready(m);
      const first = delayed(server.api.thread.get, down);
      click(m.container.querySelector(".wt-pin"));
      await opened(m);
      const replied = delayed(server.api.thread.reply);
      await type(windowOf(m)?.querySelector("textarea"), "直します");
      named(windowOf(m), "返信")?.click();
      first();
      await vi.waitFor(() => expect(named(windowOf(m), "再試行")).toBeDefined(), soon);
      const second = delayed(server.api.thread.get, again === "failed" ? down : undefined);
      named(windowOf(m), "再試行")?.click();
      replied();
      await vi.waitFor(() => expect(readOut(m)).toBe("返信しました"), soon);
      second();
      await settle();
      expect(named(windowOf(m), "再試行")).toBeUndefined();
      const comments = [...(windowOf(m)?.querySelectorAll(".wt-comment__body") ?? [])].map((c) => c.textContent);
      expect(comments).toEqual(["The price looks wrong.", "直します"]);
      cleanup?.();
    }
  });

  test("画面が届く前に閉じて同じスレッドを開き直したら、あとから届いたほうだけを持つ。閉じれば残らない", async () => {
    vi.stubGlobal("createImageBitmap", async () => ({ width: 200, height: 100, close: () => {} }));
    const kept = new Set<string>();
    let n = 0;
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
      n += 1;
      kept.add(`blob:${n}`);
      return `blob:${n}`;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => {
      kept.delete(url);
    });
    const fetchScreenshot = vi.fn(async (_threadId: string) => new Blob());
    const answer = delayed(fetchScreenshot);
    const m = start(fakeServer([button, { ...gone, hasScreenshot: true }]), { fetchScreenshot });
    await ready(m, 2);
    await openPanel(m);
    click(row(m, gone));
    await opened(m);
    named(windowOf(m), "閉じる")?.click();
    await settle();
    click(row(m, gone));
    await opened(m);
    await vi.waitFor(() => expect(windowOf(m)?.querySelector(".wt-shot")).not.toBeNull(), soon);
    answer();
    await settle();
    expect([...kept]).toEqual(["blob:2"]);
    expect(windowOf(m)?.querySelector("img")?.getAttribute("src")).toBe("blob:2");
    named(windowOf(m), "閉じる")?.click();
    await settle();
    expect(kept.size).toBe(0);
  });

  test("送ったあとで閉じて開き直した同じスレッドは、返事が届いても開いたまま。返信は増え、書きかけの返信は残る", async () => {
    for (const act of ["reply", "resolve"] as const) {
      const server = fakeServer();
      const m = start(server);
      await ready(m);
      await openPanel(m);
      click(row(m, table));
      await opened(m);
      const answer = delayed<[never], unknown>(server.api.thread[act] as Mock);
      if (act === "reply") await type(windowOf(m)?.querySelector("textarea"), "直します");
      named(windowOf(m), act === "reply" ? "返信" : "解決")?.click();
      named(windowOf(m), "閉じる")?.click();
      await settle();
      click(row(m, table));
      await opened(m);
      const field = windowOf(m)?.querySelector("textarea");
      await type(field, "書きかけ");
      answer();
      await vi.waitFor(() => expect(readOut(m)).toBe(act === "reply" ? "返信しました" : "解決しました"), soon);
      await settle();
      expect(field?.isConnected).toBe(true);
      expect(field?.value).toBe("書きかけ");
      expect(deepActiveElement()).toBe(field);
      const comments = [...(windowOf(m)?.querySelectorAll(".wt-comment__body") ?? [])].map((c) => c.textContent);
      expect(comments).toEqual(["The price looks wrong.", ...(act === "reply" ? ["直します"] : [])]);
      // Resolved, it keeps its pin until it closes, as when someone else resolves it.
      expect(windowOf(m)?.querySelector(".wt-resolved-note") != null).toBe(act === "resolve");
      expect(openPin(m)).not.toBeNull();
      expect(markSays(m)).toBe(act === "reply" ? "コメント 未解決3件" : "コメント 未解決2件");
      cleanup?.();
    }
  });

  test("「解決」の返事の前に別の行を開いたら、そのスレッドと書きかけの返信はそのまま。行と件数だけが変わる", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m);
    const answer = delayed(server.api.thread.resolve);
    click(row(m, table));
    await opened(m);
    named(windowOf(m), "解決")?.click();
    click(row(m, button));
    await opened(m);
    const field = windowOf(m)?.querySelector("textarea");
    await type(field, "書きかけ");
    answer();
    await ready(m, 2);
    expect(rowTexts(m)).toEqual(["ボタンの文言を具体的に", "割引は1か月分です"]);
    expect(readOut(m)).toBe("解決しました");
    expect(windowOf(m)?.textContent).toContain("ボタンの文言を具体的に");
    expect(field?.value).toBe("書きかけ");
    expect(deepActiveElement()).toBe(field);
  });

  test("「未解決に戻す」の返事の前に別の行を開いても、そのスレッドとスクリーンショットは残る", async () => {
    vi.stubGlobal("createImageBitmap", async () => ({ width: 200, height: 100, close: () => {} }));
    const server = fakeServer([button, table, gone, heading, { ...terms, hasScreenshot: true }]);
    const m = start(server);
    await ready(m);
    await openPanel(m, "解決済み");
    const answer = delayed(server.api.thread.reopen);
    click(row(m, heading));
    await opened(m);
    named(windowOf(m), "未解決に戻す")?.click();
    click(row(m, terms));
    await vi.waitFor(() => expect(windowOf(m)?.querySelector(".wt-shot")).not.toBeNull(), soon);
    await settle();
    answer();
    await ready(m, 4);
    expect(rowTexts(m)).toEqual(["リンク切れ"]);
    expect(windowOf(m)?.textContent).toContain("リンク切れ");
    expect(windowOf(m)?.querySelector(".wt-shot")).not.toBeNull();
    expect(deepActiveElement()).toBe(windowOf(m)?.querySelector("textarea"));
  });

  test("「未解決に戻す」を押してすぐ閉じても、箇所を探し直してピンを出し、見つかったと記録する。フォーカスは行に残る", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m, "すべて");
    const answer = delayed(server.api.thread.reopen);
    click(row(m, heading));
    await opened(m);
    named(windowOf(m), "未解決に戻す")?.click();
    named(windowOf(m), "閉じる")?.click();
    await settle();
    answer();
    await ready(m, 4);
    expect(windowOf(m)).toBeNull();
    expect(isDone(row(m, heading))).toBe(false);
    expect(isLost(row(m, heading))).toBe(false);
    expect(pinsShown(m)).toBe(3);
    expect(server.api.thread.reportAnchors).toHaveBeenLastCalledWith({
      results: [{ threadId: heading.id, status: "found" }],
    });
    expect(deepActiveElement()).toBe(row(m, heading));
  });

  test("「解決」を押してすぐ閉じたら、返事で行が外れたときに、フォーカスを次の行へ移す", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m);
    const answer = delayed(server.api.thread.resolve);
    click(row(m, table));
    await opened(m);
    named(windowOf(m), "解決")?.click();
    named(windowOf(m), "閉じる")?.click();
    await settle();
    expect(deepActiveElement()).toBe(row(m, table));
    answer();
    await ready(m, 2);
    expect(deepActiveElement()).toBe(row(m, button));
  });

  test("「解決」を押してすぐ閉じ、返事でログイン切れが分かったら、パネルも閉じて未ログインにする", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m);
    const answer = delayed(server.api.thread.resolve, async () => {
      throw refused();
    });
    click(row(m, table));
    await opened(m);
    named(windowOf(m), "解決")?.click();
    named(windowOf(m), "閉じる")?.click();
    await settle();
    answer();
    await vi.waitFor(() => expect(markSays(m)).toBe("コメント"), soon);
    await settle();
    expect(panelOf(m)).toBeNull();
    expect(deepActiveElement()).toBe(markOf(m));
  });

  test("前のスレッドへの返信の返事が届いても、開いているスレッドの取り直しは生かし、書きかけの返信も残す", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m);
    const said = { id: "r1", authorName: "佐藤", authorId: "u2", body: "ほかの人の返信", createdAt: at(8) };
    server.change(button.id, { comments: [...button.comments, said] });
    const replied = delayed(server.api.thread.reply);
    click(row(m, table));
    await opened(m);
    await type(windowOf(m)?.querySelector("textarea"), "直します");
    named(windowOf(m), "返信")?.click();
    const fetched = delayed(server.api.thread.get);
    click(row(m, button));
    await opened(m);
    const field = windowOf(m)?.querySelector("textarea");
    await type(field, "書きかけ");
    replied();
    await vi.waitFor(() => expect(replies(row(m, table))).toBe("返信 1"), soon);
    fetched();
    await vi.waitFor(() => expect(windowOf(m)?.textContent).toContain("ほかの人の返信"), soon);
    expect(replies(row(m, button))).toBe("返信 1");
    expect(field?.value).toBe("書きかけ");
    expect(deepActiveElement()).toBe(field);
  });

  test("リンクで開く解決済みのスレッドを待つ間に、ほかの人が未解決に戻し、先に一覧に出たら、今の状態で開く。ピンは1つで、箇所がなくなれば行にもタグを出す", async () => {
    for (const now of ["open", "resolved again"]) {
      const server = fakeServer();
      const answer = delayed(server.api.thread.get);
      const m = start(server, { hash: { threadId: heading.id, code: null } });
      await ready(m);
      server.change(heading.id, reopened);
      await openPanel(m);
      expect(markSays(m)).toBe("コメント 未解決4件");
      if (now !== "open") server.change(heading.id, done);
      answer();
      await opened(m);
      expect(pinsShown(m)).toBe(3);
      expect(openPin(m)).not.toBeNull();
      expect(markSays(m)).toBe(now === "open" ? "コメント 未解決4件" : "コメント 未解決3件");
      expect(windowOf(m)?.querySelector(".wt-resolved-note") != null).toBe(now !== "open");
      const place = document.getElementById("features") as HTMLElement;
      const page = place.parentElement;
      place.remove();
      await vi.waitFor(() => expect(isLost(windowOf(m))).toBe(true), soon);
      // Resolved, it has left the open rows, and where it was found is not recorded (6.6).
      expect(isLost(row(m, heading))).toBe(now === "open");
      const recorded = server.api.thread.reportAnchors.mock.calls.flatMap(([{ results }]) => results);
      const lost = { threadId: heading.id, status: "lost" };
      if (now === "open") expect(recorded).toContainEqual(lost);
      else expect(recorded).not.toContainEqual(lost);
      page?.append(place);
      cleanup?.();
    }
  });

  test("返信や「未解決に戻す」の返事の前に別のパスへ移ったら、前のページのコメントを混ぜない", async () => {
    const acts = {
      reply: async (m: Mounted) => {
        await type(windowOf(m)?.querySelector("textarea"), "3つで合っています");
        named(windowOf(m), "返信")?.click();
      },
      reopen: async (m: Mounted) => named(windowOf(m), "未解決に戻す")?.click(),
    };
    for (const name of ["reply", "reopen"] as const) {
      const server = fakeServer();
      const m = start(server);
      await ready(m);
      await openPanel(m, "すべて");
      click(row(m, name === "reply" ? button : heading));
      await opened(m);
      const answer = delayed<[never], unknown>(server.api.thread[name] as Mock);
      await acts[name](m);
      server.api.thread.listForPage.mockResolvedValue({ threads: [] });
      server.api.thread.list.mockResolvedValue({ threads: [], counts: { open: 0, resolved: 0 }, pages: [] });
      history.pushState(null, "", `/moved-${name}`);
      await vi.waitFor(() => expect(notice(m)).toBe("まだコメントはありません"), soon);
      server.api.thread.reportAnchors.mockClear();
      answer();
      await settle();
      expect(readOut(m)).toBe(name === "reply" ? "返信しました" : "未解決に戻しました");
      expect(markSays(m)).toBe("コメント 未解決0件");
      expect(notice(m)).toBe("まだコメントはありません");
      expect(server.api.thread.reportAnchors).not.toHaveBeenCalled();
      cleanup?.();
      history.replaceState(null, "", "/pricing");
    }
  });

  test("このページで投稿したあとに管理画面で削除されたコメントは、一覧を開くとなくなる", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await comment(m, "見出しを短く");
    await ready(m, 4);
    const posted = [...server.held.values()].find((t) => t.comments[0]?.body === "見出しを短く");
    server.held.delete(posted?.id ?? "");
    await openPanel(m);
    expect(rowTexts(m)).toEqual(["The price looks wrong.", "ボタンの文言を具体的に", "割引は1か月分です"]);
    expect(markSays(m)).toBe("コメント 未解決3件");
    expect(pinsShown(m)).toBe(2);
  });

  test("取り直しの途中で投稿したコメントは、投稿の前の一覧が届いても残る", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    const answer = delayed(server.api.thread.listForPage);
    await choose(m, "コメント一覧");
    await comment(m, "見出しを短く");
    await ready(m, 4);
    answer();
    await shown(m);
    expect(rowTexts(m).slice(0, 3)).toEqual(["The price looks wrong.", "見出しを短く", "ボタンの文言を具体的に"]);
    expect(markSays(m)).toBe("コメント 未解決4件");
    expect(pinsShown(m)).toBe(3);
  });

  test("取り直しの途中で解決したコメントは、解決の前の一覧が届いても、ピンも件数も戻らない", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    const answer = delayed(server.api.thread.listForPage);
    await choose(m, "コメント一覧");
    named(panelOf(m), "閉じる")?.click();
    await settle();
    click(m.container.querySelector(".wt-pin"));
    await opened(m);
    named(windowOf(m), "解決")?.click();
    await ready(m, 2);
    answer();
    await settle();
    expect(markSays(m)).toBe("コメント 未解決2件");
    expect(pinsShown(m)).toBe(1);
  });

  test("取り直しの途中で開いたスレッドを、ほかの人が解決していたら、件数から外し、ピンはウィンドウを閉じるまで残す", async () => {
    // Which of the two tells first: the page's list, or the thread's own answer.
    for (const first of ["list", "thread"]) {
      const server = fakeServer();
      const m = start(server);
      await ready(m);
      server.change(table.id, done);
      const listed = delayed(server.api.thread.listForPage);
      const fetched = delayed(server.api.thread.get);
      await choose(m, "コメント一覧");
      click(m.container.querySelector(".wt-pin"));
      await opened(m);
      for (const answer of first === "list" ? [listed, fetched] : [fetched, listed]) {
        answer();
        await settle();
      }
      await shown(m);
      expect(rowTexts(m)).toEqual(["ボタンの文言を具体的に", "割引は1か月分です"]);
      expect(markSays(m)).toBe("コメント 未解決2件");
      expect(windowOf(m)?.querySelector(".wt-resolved-note")).not.toBeNull();
      expect(openPin(m)).not.toBeNull();
      named(windowOf(m), "閉じる")?.click();
      await settle();
      expect(pinsShown(m)).toBe(1);
      cleanup?.();
    }
  });

  test("開いている間に解決され、また未解決に戻されたスレッドは、取り直すと未解決の行に戻る。ピンは1つだけ", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    const first = delayed(server.api.thread.listForPage);
    await choose(m, "コメント一覧");
    server.change(table.id, done);
    const second = delayed(server.api.thread.listForPage, async () => ({
      threads: [button, server.change(table.id, reopened), gone],
    }));
    click(m.container.querySelector(".wt-pin"));
    await vi.waitFor(() => expect(windowOf(m)?.querySelector(".wt-resolved-note")).not.toBeNull(), soon);
    first();
    second();
    await shown(m);
    expect(rowTexts(m)).toEqual(["The price looks wrong.", "ボタンの文言を具体的に", "割引は1か月分です"]);
    expect(markSays(m)).toBe("コメント 未解決3件");
    expect(pinsShown(m)).toBe(2);
  });

  test("取り直しの途中で開いたスレッドが削除されていたら、削除の前の一覧が届いても、行もピンも戻らない", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    const listed = delayed(server.api.thread.listForPage);
    await choose(m, "コメント一覧");
    server.held.delete(table.id);
    click(m.container.querySelector(".wt-pin"));
    await vi.waitFor(() => expect(windowOf(m)?.textContent).toContain("このコメントは削除されました"), soon);
    listed();
    await shown(m);
    expect(rowTexts(m)).toEqual(["ボタンの文言を具体的に", "割引は1か月分です"]);
    expect(markSays(m)).toBe("コメント 未解決2件");
    expect(pinsShown(m)).toBe(1);
  });

  test("自分が解決したあとの取り直しで、フォーカスのある行もほかの人が解決していたら、その次の行へ移す", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m);
    click(row(m, table));
    await opened(m);
    server.change(button.id, done);
    const answer = delayed(server.api.thread.list);
    named(windowOf(m), "解決")?.click();
    await ready(m, 2);
    expect(deepActiveElement()).toBe(row(m, button));
    answer();
    await ready(m, 1);
    expect(rows(m)).toHaveLength(1);
    expect(deepActiveElement()).toBe(row(m, gone));
  });

  test("行にフォーカスがあるまま SPA で移ったら、フォーカスをパネルへ", async () => {
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m);
    row(m, button)?.focus();
    server.api.thread.listForPage.mockResolvedValue({ threads: [] });
    history.pushState(null, "", "/moved");
    await vi.waitFor(() => expect(rows(m)).toHaveLength(0), soon);
    await settle();
    expect(deepActiveElement()).toBe(panelOf(m));
  });

  test("スレッドを開いたまま SPA で移ったら、行から開いたものはフォーカスをパネルへ、ピンから開いたものは印へ。印を隠すスマートフォンではパネルへ", async () => {
    for (const from of ["row", "pin", "pin on a phone"]) {
      // Narrow, and pressed with a finger: the window itself takes the focus, not its field.
      if (from === "pin on a phone") vi.stubGlobal("matchMedia", () => ({ matches: true }));
      const server = fakeServer();
      const m = start(server);
      await ready(m);
      await openPanel(m);
      click(from === "row" ? row(m, button) : m.container.querySelector(".wt-pin"));
      await opened(m);
      expect(windowOf(m)?.contains(deepActiveElement())).toBe(true);
      server.api.thread.listForPage.mockResolvedValue({ threads: [] });
      history.pushState(null, "", "/moved");
      await vi.waitFor(() => expect(rows(m)).toHaveLength(0), soon);
      await settle();
      expect(deepActiveElement()).toBe(from === "pin" ? markOf(m) : panelOf(m));
      cleanup?.();
      history.replaceState(null, "", "/pricing");
    }
  });

  test("印のメニューを開いている間に SPA で移るか、裏の取り直しでログイン切れが分かったら、メニューを閉じ、フォーカスは印に残す", async () => {
    const moveTo = movable();
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    const openMenu = async () => {
      markOf(m).focus();
      press(markOf(m), "Enter");
      await settle();
      expect(deepActiveElement()?.closest(".wt-menu")).not.toBeNull();
    };
    const closed = () => {
      expect(m.portal.querySelector(".wt-menu")).toBeNull();
      expect(deepActiveElement()).toBe(markOf(m));
    };
    await openMenu();
    server.api.thread.listForPage.mockResolvedValueOnce({ threads: [] });
    await drawnAtOnce(() => moveTo("/moved"));
    closed();

    moveTo("/pricing");
    await ready(m);
    let refuse: (reason: unknown) => void = () => {};
    server.api.thread.listForPage.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          refuse = reject;
        }),
    );
    await choose(m, "コメント一覧");
    await openMenu();
    await drawnAtOnce(() => refuse(refused()));
    closed();
    expect(markSays(m)).toBe("コメント");
  });

  test("スレッドの取り直しの返事と同じ描画の間に SPA で移っても、行から開いていたら、フォーカスは印ではなくパネルへ", async () => {
    const moveTo = movable();
    const server = fakeServer();
    const m = start(server);
    await ready(m);
    await openPanel(m);
    const answer = delayed(server.api.thread.get);
    click(row(m, button));
    await opened(m);
    server.api.thread.listForPage.mockResolvedValue({ threads: [] });
    await inOneFrame(answer, () => moveTo("/moved"));
    expect(rows(m)).toHaveLength(0);
    expect(deepActiveElement()).toBe(panelOf(m));
  });

  test("ログインし直したあとの読み込みの途中で、行にフォーカスがあるまま SPA で移り、すぐに前の読み込みの返事が届いても、フォーカスは印ではなくパネルへ", async () => {
    const moveTo = movable();
    const server = fakeServer();
    let signedIn = true;
    const m = start(server, {
      signedIn: () => signedIn,
      forgetToken: () => {
        signedIn = false;
      },
      login: async () => {
        signedIn = true;
        return "ok";
      },
    });
    await ready(m);
    await openPanel(m);
    server.api.thread.create.mockRejectedValueOnce(refused());
    await comment(m, "書きかけ");
    await vi.waitFor(() => expect(markSays(m)).toBe("コメント"), soon);
    const answer = delayed(server.api.thread.listForPage);
    await choose(m, "ログイン");
    row(m, button)?.focus();
    expect(deepActiveElement()).toBe(row(m, button));
    server.api.thread.listForPage.mockResolvedValue({ threads: [] });
    await inOneFrame(() => moveTo("/moved"), answer);
    expect(rows(m)).toHaveLength(0);
    expect(deepActiveElement()).toBe(panelOf(m));
  });
});
