import { describe, expect, test } from "vitest";
import { placeAt, rangeAt } from "./geometry.test-utils";
import { boxOf, cornerOf, highlightBox, pinSpots } from "./places";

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

  test("ハイライトは左右に 6px、上下に 4px 外に広げる", () => {
    expect(highlightBox({ left: 100, top: 200, right: 180, bottom: 240 })).toEqual({
      left: 94,
      top: 196,
      right: 186,
      bottom: 244,
    });
  });
});
