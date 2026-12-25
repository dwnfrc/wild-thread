import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { placeAt } from "./geometry.test-utils";
import { candidateFrom, moveFrom, pageSelection, startPicking } from "./picker";

let host: HTMLElement;
let stop: (() => void) | undefined;

beforeEach(() => {
  document.body.innerHTML = `
    <main id="main">
      <h1 id="title">料金</h1>
      <section id="plans"><a id="cta" href="/signup">申し込みはこちら</a><p id="price">¥980</p></section>
      <svg id="icon"><path id="path" d="M0 0h1"/></svg>
    </main>`;
  host = document.createElement("wild-thread-root");
  host.attachShadow({ mode: "open" }).innerHTML = "<button id='x'>×</button>";
  document.body.append(host);
  let top = 0;
  for (const el of document.body.querySelectorAll("main, main *")) {
    placeAt(el, { left: 0, top, width: 200, height: 20 });
    top += 30;
  }
});
afterEach(() => {
  stop?.();
  stop = undefined;
  document.getSelection()?.removeAllRanges();
});

const $ = (id: string) => document.getElementById(id) as Element;

describe("選べるもの", () => {
  test("ページの要素を選ぶ。<html>、<body>、wild-thread 自身は選ばない。SVG の中は SVG ごと", () => {
    expect(candidateFrom($("cta"), host)).toBe($("cta"));
    expect(candidateFrom(document.body, host)).toBeNull();
    expect(candidateFrom(document.documentElement, host)).toBeNull();
    expect(candidateFrom(host, host)).toBeNull();
    expect(candidateFrom($("path"), host)).toBe($("icon"));
  });

  test("キーボード：↓ と Tab で次、↑ で前、← で外側の要素、→ で内側の最初の要素（design-spec 6.10）", () => {
    const first = moveFrom(null, "next", document, host);
    expect(first).toBe($("main"));
    expect(moveFrom($("title"), "next", document, host)).toBe($("plans"));
    expect(moveFrom($("plans"), "previous", document, host)).toBe($("title"));
    expect(moveFrom($("cta"), "parent", document, host)).toBe($("plans"));
    expect(moveFrom($("plans"), "child", document, host)).toBe($("cta"));
    // The drawing is one place; its insides are not visited.
    expect(moveFrom($("price"), "next", document, host)).toBe($("icon"));
    expect(moveFrom($("icon"), "next", document, host)).toBe($("icon"));
  });

  test("ページのテキストの選択を読む。wild-thread の中や空白だけの選択は読まない", () => {
    const range = document.createRange();
    range.selectNodeContents($("title"));
    document.getSelection()?.addRange(range);
    expect(pageSelection(document, host)?.toString()).toBe("料金");
    document.getSelection()?.removeAllRanges();
    expect(pageSelection(document, host)).toBeNull();
  });
});

describe("パネルを開いている間のキーボード（design-spec 6.13）", () => {
  test("パネルの下に隠れる要素を、画面の外の要素と同じく飛ばす。最初の要素もパネルを除いて決める", () => {
    // The panel's left edge at 900: the price sits wholly under it.
    placeAt($("price"), { left: 950, top: 120, width: 100, height: 20 });
    placeAt($("main"), { left: 950, top: 0, width: 300, height: 300 });
    const covered = (element: Element) => element.getBoundingClientRect().left >= 900;
    expect(moveFrom(null, "next", document, host, covered)).toBe($("title"));
    expect(moveFrom($("cta"), "next", document, host, covered)).toBe($("icon"));
    expect(moveFrom($("icon"), "previous", document, host, covered)).toBe($("cta"));
    // ← goes past the covered <main> to nothing further out: it stays.
    expect(moveFrom($("title"), "parent", document, host, covered)).toBe($("title"));
  });
});

describe("場所を選ぶ状態（design-spec 6.1）", () => {
  test("クリックで要素を選び、ページのリンクは動かない", () => {
    const onPick = vi.fn();
    stop = startPicking({ host, onHover: () => {}, onPick, onCancel: () => {} });
    const pageClick = vi.fn();
    $("cta").addEventListener("click", pageClick);
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, composed: true });
    $("cta").dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(pageClick).not.toHaveBeenCalled();
    expect(onPick).toHaveBeenCalledWith({ kind: "element", element: $("cta") });
  });

  test("wild-thread 自身を押しても選ばない", () => {
    const onPick = vi.fn();
    stop = startPicking({ host, onHover: () => {}, onPick, onCancel: () => {} });
    host.shadowRoot?.getElementById("x")?.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    expect(onPick).not.toHaveBeenCalled();
  });

  test("ドラッグでテキストを選ぶと、そのテキストで入力欄を開く", async () => {
    const onPick = vi.fn();
    stop = startPicking({ host, onHover: () => {}, onPick, onCancel: () => {} });
    const range = document.createRange();
    range.selectNodeContents($("price"));
    document.getSelection()?.addRange(range);
    $("price").dispatchEvent(new MouseEvent("mouseup", { bubbles: true, composed: true }));
    // The click that follows a drag is swallowed, not taken as a press on the element.
    $("price").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick.mock.calls[0]?.[0].kind).toBe("text");
    expect(onPick.mock.calls[0]?.[0].range.toString()).toBe("¥980");
  });

  test("キーボードでハイライトを動かして Enter で選び、Esc でやめる", () => {
    const onPick = vi.fn();
    const onCancel = vi.fn();
    const onHover = vi.fn();
    const announce = vi.fn();
    stop = startPicking({ host, onHover, onPick, onCancel, announce });
    const press = (key: string, init: KeyboardEventInit = {}) => {
      const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
      document.body.dispatchEvent(e);
      return e;
    };
    expect(press("Tab").defaultPrevented).toBe(true);
    press("Tab");
    expect(onHover).toHaveBeenLastCalledWith($("title"));
    expect(announce).toHaveBeenLastCalledWith("料金");
    press("Enter");
    expect(onPick).toHaveBeenCalledWith({ kind: "element", element: $("title") });
    press("Escape");
    expect(onCancel).toHaveBeenCalled();
  });

  test("選んでいる間だけ、ページのカーソルを照準にする", () => {
    const before = document.adoptedStyleSheets.length;
    stop = startPicking({ host, onHover: () => {}, onPick: () => {}, onCancel: () => {} });
    expect(document.adoptedStyleSheets.length).toBe(before + 1);
    stop();
    stop = undefined;
    expect(document.adoptedStyleSheets.length).toBe(before);
  });
});
