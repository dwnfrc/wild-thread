import { afterEach, describe, expect, test, vi } from "vitest";
import { placeAt, rangeAt } from "./geometry.test-utils";
import { boxOf, cornerOf, highlightBox, isGone, pinSpots, positionOf, scrollAbove, scrollToCorner } from "./places";

/** A screen 1280 by 800 without a scrollbar; the places of the first tests are well inside it. */
const wide = { width: 1280, outer: 1280, height: 800 };
const pin = 26;

function element(rect = { left: 100, top: 200, width: 80, height: 40 }) {
  const el = document.createElement("div");
  document.body.append(el);
  placeAt(el, rect);
  return el;
}

describe("ピンとハイライトの位置（design-spec 6.1、overlay.html）", () => {
  test("ピンは要素の右上の角の外側：右に 18px、上に 18px はみ出す（26px の丸）", () => {
    const el = element();
    expect(pinSpots([{ id: "a", place: { kind: "element", element: el } }], wide, pin)).toEqual([
      { id: "a", left: 180 - 8, top: 200 - 18 },
    ]);
  });

  test("同じ箇所のスレッドは、古い順に横へずらして並べる", () => {
    const el = element();
    const place = { kind: "element" as const, element: el };
    const spots = pinSpots(
      [
        { id: "a", place },
        { id: "b", place },
        { id: "c", place },
      ],
      wide,
      pin,
    );
    expect(spots.map((s) => s.left)).toEqual([172, 190, 208]);
    expect(new Set(spots.map((s) => s.top))).toEqual(new Set([182]));
  });

  test("テキストの範囲では、最後の行の右上に置く", () => {
    const el = element();
    el.textContent = "two lines of text";
    const range = document.createRange();
    range.selectNodeContents(el);
    rangeAt(range, [
      { left: 100, top: 200, width: 300, height: 20 },
      { left: 100, top: 220, width: 120, height: 20 },
    ]);
    expect(cornerOf({ kind: "text", range })).toEqual({ x: 220, y: 220 });
  });

  test("箱のない場所（隠れている、ページから外れた）にはピンを置かない", () => {
    const hidden = document.createElement("div");
    document.body.append(hidden);
    // As browsers report a display: none element.
    hidden.getClientRects = () => [] as unknown as DOMRectList;
    expect(boxOf({ kind: "element", element: hidden })).toBeNull();
    expect(pinSpots([{ id: "a", place: { kind: "element", element: hidden } }], wide, pin)).toEqual([]);
    const gone = element();
    gone.remove();
    expect(boxOf({ kind: "element", element: gone })).toBeNull();
  });

  test("ページがテキストを書き換えると、範囲は空になってページに残る。箇所がなくなったものとして扱う", () => {
    const el = element();
    el.textContent = "a line of text";
    const range = document.createRange();
    range.selectNodeContents(el);
    // An empty range in a text still has a box in Chromium, as wide as a caret.
    rangeAt(range, [{ left: 100, top: 200, width: 0, height: 20 }]);
    const place = { kind: "text" as const, range };
    expect(isGone(place)).toBe(false);
    range.collapse(true);
    expect(el.isConnected).toBe(true);
    expect([isGone(place), boxOf(place), cornerOf(place), positionOf(place)]).toEqual([true, null, null, null]);
  });

  test("画面の右端まで広がった箇所のピンは、画面の中に寄せる。重なるピンは左へ並べる", () => {
    const full = element({ left: 0, top: 300, width: 1280, height: 200 });
    const place = { kind: "element" as const, element: full };
    const spots = pinSpots(
      [
        { id: "a", place },
        { id: "b", place },
        { id: "c", place },
      ],
      wide,
      pin,
    );
    // 8px inside the right edge, for the focus ring: 1280 - 26 - 8.
    expect(spots.map((s) => s.left)).toEqual([1246, 1228, 1210]);
  });

  test("寄せて近くに来た、違う箇所のピンも重ねずに並べる", () => {
    const a = element({ left: 0, top: 300, width: 1275, height: 40 });
    const b = element({ left: 600, top: 300, width: 680, height: 40 });
    const spots = pinSpots(
      [
        { id: "a", place: { kind: "element", element: a } },
        { id: "b", place: { kind: "element", element: b } },
      ],
      wide,
      pin,
    );
    expect(spots.map((s) => s.left)).toEqual([1246, 1228]);
  });

  test("並べた先に別の箇所のピンがあれば、その先の空いた位置へ", () => {
    // Two on a place ending at 1240 (1232, then 1214 as 1250 is past the edge), then one on the full width (1246):
    // 1246 and 1228 cover them, 1210 covers 1214, so 1192.
    const box = element({ left: 1100, top: 300, width: 140, height: 40 });
    const full = element({ left: 0, top: 300, width: 1280, height: 40 });
    const spots = pinSpots(
      [
        { id: "b1", place: { kind: "element", element: box } },
        { id: "b2", place: { kind: "element", element: box } },
        { id: "h1", place: { kind: "element", element: full } },
      ],
      wide,
      pin,
    );
    expect(spots.map((s) => s.left)).toEqual([1232, 1214, 1192]);
    for (const a of spots)
      for (const b of spots) if (a !== b) expect(Math.abs(a.left - b.left)).toBeGreaterThanOrEqual(18);
  });

  test("右に入る分だけ右へ並べ、続きは左へ。隙間を空けない", () => {
    // The corner at 1220 puts the first pin at 1212; one more step fits on the right (1230 <= 1246).
    const near = element({ left: 900, top: 300, width: 320, height: 40 });
    const place = { kind: "element" as const, element: near };
    const spots = pinSpots(
      [
        { id: "a", place },
        { id: "b", place },
        { id: "c", place },
        { id: "d", place },
      ],
      wide,
      pin,
    );
    expect(spots.map((s) => s.left)).toEqual([1212, 1230, 1194, 1176]);
  });

  test("画面の上端と左端にある箇所のピンも、画面の中に寄せる（箇所に重なる。固定したヘッダーも）", () => {
    const top = element({ left: 300, top: 0, width: 200, height: 60 });
    const narrow = element({ left: 0, top: 400, width: 2, height: 20 });
    const spots = pinSpots(
      [
        { id: "top", place: { kind: "element", element: top } },
        { id: "left", place: { kind: "element", element: narrow } },
      ],
      wide,
      pin,
    );
    expect(spots).toEqual([
      { id: "top", left: 500 - 8, top: 8 },
      { id: "left", left: 8, top: 400 - 18 },
    ]);
  });

  test("スクロールバーの下まで届く幅 100vw の箇所も、角が画面の中にあるとして寄せる", () => {
    const vw = element({ left: 0, top: 300, width: 1280, height: 40 });
    expect(pinSpots([{ id: "a", place: { kind: "element", element: vw } }], { ...wide, width: 1265 }, pin)).toEqual([
      { id: "a", left: 1265 - 26 - 8, top: 282 },
    ]);
  });

  test("画面の下の端にかかるピンも、画面の中に寄せる", () => {
    // The corner 5px above the bottom: the pin would reach 803; it goes to 800 - 26 - 8.
    const low = element({ left: 100, top: 795, width: 80, height: 40 });
    expect(pinSpots([{ id: "a", place: { kind: "element", element: low } }], wide, pin)).toEqual([
      { id: "a", left: 172, top: 766 },
    ]);
  });

  test("上下に離れたピンは並べず、近いピンは並べる", () => {
    const upper = element({ left: 100, top: 300, width: 80, height: 40 });
    const apart = element({ left: 100, top: 400, width: 80, height: 40 });
    const close = element({ left: 100, top: 310, width: 80, height: 40 });
    const spots = pinSpots(
      [
        { id: "upper", place: { kind: "element", element: upper } },
        { id: "apart", place: { kind: "element", element: apart } },
        { id: "close", place: { kind: "element", element: close } },
      ],
      wide,
      pin,
    );
    // 100px below: its own spot. 10px below: it would cover the first, so one step right.
    expect(spots).toEqual([
      { id: "upper", left: 172, top: 282 },
      { id: "apart", left: 172, top: 382 },
      { id: "close", left: 190, top: 292 },
    ]);
  });

  test("角が画面の外にある箇所のピンは寄せず、縁まで全部が画面の外に出る", () => {
    // Scrolled out above, a tall place just past the top, just below the screen, beside the screen on the right (a
    // carousel's next slide, even one that peeks in) and on the left (a closed side menu).
    const above = element({ left: 100, top: -300, width: 80, height: 40 });
    const tall = element({ left: 100, top: -1, width: 80, height: 2000 });
    const below = element({ left: 100, top: 801, width: 80, height: 40 });
    const peeking = element({ left: 1200, top: 300, width: 1280, height: 40 });
    const closed = element({ left: -280, top: 300, width: 280, height: 40 });
    const spots = pinSpots(
      [
        { id: "above", place: { kind: "element", element: above } },
        { id: "tall", place: { kind: "element", element: tall } },
        { id: "below", place: { kind: "element", element: below } },
        { id: "peeking", place: { kind: "element", element: peeking } },
        { id: "closed", place: { kind: "element", element: closed } },
      ],
      wide,
      pin,
    );
    // Out by the pin and its edge: 26 + 8.
    expect(spots).toEqual([
      { id: "above", left: 172, top: -318 },
      { id: "tall", left: 172, top: -34 },
      { id: "below", left: 172, top: 808 },
      { id: "peeking", left: 2480 - 8, top: 282 },
      { id: "closed", left: -34, top: 282 },
    ]);
  });

  test("パネルを開いている間は、パネルの左端を右の限りにする。閉じると戻る（design-spec 6.13）", () => {
    // A place under the panel (its left edge at 920), and two pins on a place ending near it.
    const under = element({ left: 900, top: 300, width: 300, height: 40 });
    const near = element({ left: 700, top: 500, width: 200, height: 40 });
    const entries = [
      { id: "under", place: { kind: "element" as const, element: under } },
      { id: "near1", place: { kind: "element" as const, element: near } },
      { id: "near2", place: { kind: "element" as const, element: near } },
    ];
    // 920 - 26 - 8: the pin stops left of the panel, and the second one spreads to the left, not under it.
    expect(pinSpots(entries, wide, pin, 920).map((s) => s.left)).toEqual([886, 886, 868]);
    // Closed, the screen's own edge again.
    expect(pinSpots(entries, wide, pin).map((s) => s.left)).toEqual([1192, 892, 910]);
  });

  test("パネルの下の箇所でも、角が画面の外ならピンは寄せずに外に出る（6.1 のまま）", () => {
    const beside = element({ left: 1300, top: 300, width: 200, height: 40 });
    expect(pinSpots([{ id: "a", place: { kind: "element", element: beside } }], wide, pin, 920)).toEqual([
      { id: "a", left: 1500 - 8, top: 282 },
    ]);
  });

  test("ハイライトは左右に 6px、上下に 4px 外に広げる", () => {
    expect(highlightBox({ left: 100, top: 200, right: 180, bottom: 240 })).toEqual({
      left: 94,
      top: 196,
      right: 186,
      bottom: 244,
    });
  });
});

describe("一覧の並びに使う位置（design-spec 6.13）", () => {
  afterEach(() => {
    document.documentElement.scrollTop = 0;
    document.documentElement.scrollLeft = 0;
    document.body.innerHTML = "";
  });

  test("要素は左上の角、テキストは範囲の先頭の行。スクロールした量を足すので、スクロールしても変わらない", () => {
    const el = element({ left: 100, top: 200, width: 80, height: 40 });
    el.textContent = "two lines of text";
    const range = document.createRange();
    range.selectNodeContents(el);
    rangeAt(range, [
      { left: 140, top: 210, width: 300, height: 20 },
      { left: 100, top: 230, width: 120, height: 20 },
    ]);
    document.documentElement.scrollTop = 500;
    document.documentElement.scrollLeft = 30;
    expect(positionOf({ kind: "element", element: el })).toEqual({ top: 700, left: 130 });
    expect(positionOf({ kind: "text", range })).toEqual({ top: 710, left: 170 });
  });

  test("ページの中のスクロールする枠では、枠がスクロールした量も足す。枠そのものには足さない", () => {
    const box = element({ left: 0, top: 100, width: 600, height: 400 });
    const inside = document.createElement("p");
    box.append(inside);
    placeAt(inside, { left: 0, top: -300, width: 600, height: 20 });
    box.scrollTop = 1000;
    expect(positionOf({ kind: "element", element: inside })).toEqual({ top: 700, left: 0 });
    expect(positionOf({ kind: "element", element: box })).toEqual({ top: 100, left: 0 });
  });

  test("画面に固定した箇所（固定ヘッダー、上端に止まっている sticky）は、画面の上での位置", () => {
    document.documentElement.scrollTop = 2000;
    const fixed = element({ left: 0, top: 0, width: 1280, height: 60 });
    fixed.style.position = "fixed";
    const login = document.createElement("a");
    fixed.append(login);
    placeAt(login, { left: 1000, top: 20, width: 80, height: 20 });
    expect(positionOf({ kind: "element", element: login })).toEqual({ top: 20, left: 1000 });

    const sticky = element({ left: 0, top: 0, width: 1280, height: 60 });
    sticky.style.position = "sticky";
    sticky.style.top = "0px";
    expect(positionOf({ kind: "element", element: sticky })).toEqual({ top: 0, left: 0 });
    // Not at its edge, it is where the page has it.
    placeAt(sticky, { left: 0, top: 300, width: 1280, height: 60 });
    expect(positionOf({ kind: "element", element: sticky })).toEqual({ top: 2300, left: 0 });
    // A bar kept at the bottom of the screen.
    const height = window.innerHeight;
    const bar = element({ left: 0, top: height - 60, width: 1280, height: 60 });
    bar.style.position = "sticky";
    bar.style.bottom = "0px";
    expect(positionOf({ kind: "element", element: bar })).toEqual({ top: height - 60, left: 0 });
  });

  test("枠の端に止まっている sticky（表の見出しなど）には、止まっている向きだけ、枠がスクロールした量を足さない", () => {
    const box = element({ left: 50, top: 100, width: 600, height: 400 });
    box.style.overflowY = "auto";
    for (const [name, size] of [
      ["clientHeight", 400],
      ["clientWidth", 600],
    ] as const) {
      Object.defineProperty(box, name, { value: size });
    }
    const head = document.createElement("div");
    box.append(head);
    head.style.position = "sticky";
    head.style.top = "0px";
    placeAt(head, { left: -250, top: 100, width: 1200, height: 30 });
    box.scrollTop = 1000;
    box.scrollLeft = 300;
    // The page's own scroll still moves the box and what is stuck in it.
    document.documentElement.scrollTop = 500;
    expect(positionOf({ kind: "element", element: head })).toEqual({ top: 600, left: 50 });
    // Not at the box's edge, it moves along with the rest.
    placeAt(head, { left: -250, top: 260, width: 1200, height: 30 });
    expect(positionOf({ kind: "element", element: head })).toEqual({ top: 1760, left: 50 });
    // A first column kept at the left, and a row kept at the bottom.
    head.style.top = "";
    head.style.left = "0px";
    placeAt(head, { left: 50, top: 260, width: 100, height: 30 });
    expect(positionOf({ kind: "element", element: head })).toEqual({ top: 1760, left: 50 });
    head.style.left = "";
    head.style.bottom = "0px";
    placeAt(head, { left: -250, top: 470, width: 1200, height: 30 });
    expect(positionOf({ kind: "element", element: head })).toEqual({ top: 970, left: 50 });
  });

  test("枠に余白（padding）があると、sticky は余白の内側に止まる", () => {
    const box = element({ left: 50, top: 100, width: 600, height: 400 });
    box.style.overflowY = "auto";
    box.style.padding = "10px 20px 30px 40px";
    Object.defineProperty(box, "clientHeight", { value: 400 });
    Object.defineProperty(box, "clientWidth", { value: 600 });
    box.scrollTop = 1000;
    box.scrollLeft = 300;
    const head = document.createElement("div");
    box.append(head);
    head.style.position = "sticky";
    const at = (edge: "top" | "right" | "bottom" | "left", left: number, top: number) => {
      for (const name of ["top", "right", "bottom", "left"] as const) head.style[name] = name === edge ? "5px" : "";
      placeAt(head, { left, top, width: 100, height: 30 });
      return positionOf({ kind: "element", element: head });
    };
    expect(at("top", 200, 115)).toEqual({ top: 115, left: 500 });
    expect(at("bottom", 200, 435)).toEqual({ top: 435, left: 500 });
    expect(at("left", 95, 200)).toEqual({ top: 1200, left: 95 });
    expect(at("right", 525, 200)).toEqual({ top: 1200, left: 525 });
    // At the padding's outer edge it is only passing by.
    expect(at("top", 200, 105)).toEqual({ top: 1105, left: 500 });
  });

  test("箱のない箇所（閉じたメニューの中など）は、描かれている最も近い祖先の位置。ページから外れていれば null", () => {
    const parent = element({ left: 10, top: 40, width: 300, height: 60 });
    const hidden = document.createElement("a");
    parent.append(hidden);
    hidden.getClientRects = () => [] as unknown as DOMRectList;
    expect(positionOf({ kind: "element", element: hidden })).toEqual({ top: 40, left: 10 });
    parent.remove();
    expect(positionOf({ kind: "element", element: hidden })).toBeNull();
  });
});

describe("箇所が見えるところまでのスクロール（design-spec 6.10、6.13）", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** An element that `scrollIntoView` leaves at `top`, as the page's own scrolling would. */
  function scrolling(before: number, after: number) {
    const el = element({ left: 100, top: before, width: 200, height: 40 });
    const into = vi.fn(() => placeAt(el, { left: 100, top: after, width: 200, height: 40 }));
    el.scrollIntoView = into;
    const by = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    return { place: { kind: "element" as const, element: el }, into, by };
  }

  test("要素：画面の上に隠れていれば上端に、それ以外は近い側に合わせる", () => {
    const above = scrolling(-300, 0);
    scrollToCorner(above.place, wide);
    expect(above.into).toHaveBeenCalledWith({ block: "start", inline: "nearest", behavior: "instant" });
    const below = scrolling(1500, 760);
    scrollToCorner(below.place, wide);
    expect(below.into).toHaveBeenCalledWith({ block: "nearest", inline: "nearest", behavior: "instant" });
    expect(below.by).not.toHaveBeenCalled();
  });

  test("画面より高い要素の中のテキスト：要素を動かしても見えないので、テキストまで動かす", () => {
    const el = element({ left: 0, top: -200, width: 600, height: 5000 });
    el.textContent = "long terms";
    el.scrollIntoView = vi.fn();
    const by = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    const range = document.createRange();
    range.selectNodeContents(el);
    rangeAt(range, [{ left: 0, top: 3000, width: 200, height: 20 }]);
    scrollToCorner({ kind: "text", range }, wide);
    // To the middle of the screen, 800 high.
    expect(by).toHaveBeenCalledWith({ top: 2600, behavior: "instant" });
  });

  test("画面に固定した箇所のためには、ページを動かさない（動かしても箇所は動かない）", () => {
    const by = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    const menu = element({ left: 0, top: -200, width: 200, height: 40 });
    menu.style.position = "fixed";
    const link = document.createElement("a");
    menu.append(link);
    placeAt(link, { left: 0, top: -190, width: 80, height: 20 });
    link.scrollIntoView = vi.fn();
    scrollToCorner({ kind: "element", element: link }, wide);
    const bar = element({ left: 0, top: 740, width: 390, height: 60 });
    bar.style.position = "fixed";
    bar.scrollIntoView = vi.fn();
    scrollAbove({ kind: "element", element: bar }, 300, pin);
    expect(by).not.toHaveBeenCalled();
  });

  test("スマートフォン：下から開いたウィンドウより上に見えていれば動かさず、隠れていれば残りの3分の1の高さへ", () => {
    const shown = scrolling(100, 100);
    scrollAbove(shown.place, 300, pin);
    expect(shown.into).not.toHaveBeenCalled();
    const under = scrolling(280, 0);
    scrollAbove(under.place, 300, pin);
    expect(under.into).toHaveBeenCalledWith({ block: "start", inline: "nearest", behavior: "instant" });
    expect(under.by).toHaveBeenCalledWith({ top: -100, behavior: "instant" });
  });
});
