// happy-dom draws nothing, so elements have no boxes; tests give the ones they need.
type Rect = { left: number; top: number; width: number; height: number };

const domRect = ({ left, top, width, height }: Rect): DOMRect =>
  ({
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  }) as DOMRect;

/** Gives `element` a box (on the element itself, so it goes with the element). */
export function placeAt(element: Element, rect: Rect): void {
  const r = domRect(rect);
  element.getBoundingClientRect = () => r;
  element.getClientRects = () => [r] as unknown as DOMRectList;
}

export function rangeAt(range: Range, rects: Rect[]): void {
  const list = rects.map(domRect);
  range.getClientRects = () => list as unknown as DOMRectList;
  range.getBoundingClientRect = () =>
    domRect({
      left: Math.min(...list.map((r) => r.left)),
      top: Math.min(...list.map((r) => r.top)),
      width: Math.max(...list.map((r) => r.right)) - Math.min(...list.map((r) => r.left)),
      height: Math.max(...list.map((r) => r.bottom)) - Math.min(...list.map((r) => r.top)),
    });
}
