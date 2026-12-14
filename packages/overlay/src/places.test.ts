import { describe, expect, test } from "vitest";
import { placeAt, rangeAt } from "./geometry.test-utils";
import { boxOf, cornerOf, highlightBox, pinSpots } from "./places";

function element(rect = { left: 100, top: 200, width: 80, height: 40 }) {
  const el = document.createElement("div");
  document.body.append(el);
  placeAt(el, rect);
  return el;
}

describe("ピンとハイライトの位置（design-spec 6.1、overlay.html）", () => {
  test("ピンは要素の右上の角の外側：右に 18px、上に 18px はみ出す（26px の丸）", () => {
    const el = element();
    expect(pinSpots([{ id: "a", place: { kind: "element", element: el } }])).toEqual([
      { id: "a", left: 180 - 8, top: 200 - 18 },
    ]);
  });

  test("同じ箇所のスレッドは、古い順に横へずらして並べる", () => {
    const el = element();
    const place = { kind: "element" as const, element: el };
    const spots = pinSpots([
      { id: "a", place },
      { id: "b", place },
      { id: "c", place },
    ]);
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
    expect(pinSpots([{ id: "a", place: { kind: "element", element: hidden } }])).toEqual([]);
    const gone = element();
    gone.remove();
    expect(boxOf({ kind: "element", element: gone })).toBeNull();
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
