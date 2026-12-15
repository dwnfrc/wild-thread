// Where comments sit on the page now: the anchors restored (ADR-010), and the boxes the pins and highlights are drawn
// from. Boxes are in viewport coordinates, since the pins and highlights live in a fixed layer (pins.css).
import type { Restored } from "@wild-thread/anchoring";
import { spaceOf } from "./space";

export type Place = { kind: "element"; element: Element } | { kind: "text"; range: Range };
export type Box = { left: number; top: number; right: number; bottom: number };

export const placeOf = (restored: Restored): Place | null =>
  restored.status === "lost"
    ? null
    : restored.kind === "element"
      ? { kind: "element", element: restored.element }
      : { kind: "text", range: restored.range };

/** The node a place starts at: the element, or where the text range begins. */
export const nodeOf = (place: Place): Node => (place.kind === "element" ? place.element : place.range.startContainer);

const toBox = (rect: DOMRect): Box => ({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom });

/** The place's box; null while it has none (hidden, or taken out of the page). */
export function boxOf(place: Place): Box | null {
  if (place.kind === "element") {
    if (!place.element.isConnected || place.element.getClientRects().length === 0) return null;
    return toBox(place.element.getBoundingClientRect());
  }
  const range = place.range;
  if (!range.startContainer.isConnected || range.getClientRects().length === 0) return null;
  return toBox(range.getBoundingClientRect());
}

/**
 * Where a pin attaches: the top right corner of an element, or of the last line of a text range ("テキストの範囲の
 * 末尾", design-spec 6.1).
 */
export function cornerOf(place: Place): { x: number; y: number } | null {
  if (place.kind === "element") {
    const box = boxOf(place);
    return box ? { x: box.right, y: box.top } : null;
  }
  if (!place.range.startContainer.isConnected) return null;
  const rects = [...place.range.getClientRects()].filter((r) => r.width > 0 || r.height > 0);
  const last = rects.at(-1);
  return last ? { x: last.right, y: last.top } : null;
}

/** The pin sits outside the corner, mostly beyond the place, so it does not cover the page's buttons (design-spec 6.1). */
const pinOffset = { x: -spaceOf("8"), y: -spaceOf("18") };
/** Pins that would cover each other are spread sideways by this much each. */
const pinStep = spaceOf("18");
/** Room between a pin moved in and the screen's edge, so that its focus ring and white edge are not cut. */
const edgeGap = spaceOf("8");

export type PinSpot = { id: string; left: number; top: number };

/**
 * What is in view, in the viewport coordinates of the pins' fixed layer (pins.css): the layer's width (no scrollbar),
 * the window's, which an element of 100vw reaches under the scrollbar, and the window's height.
 */
export type View = { width: number; outer: number; height: number };

export const viewOf = (doc: Document = document): View => ({
  width: doc.documentElement.clientWidth,
  outer: doc.defaultView?.innerWidth ?? doc.documentElement.clientWidth,
  height: doc.defaultView?.innerHeight ?? doc.documentElement.clientHeight,
});

/** Whether a pin at `spot` is wholly in view. */
export const pinInView = (spot: { left: number; top: number }, view: View, pinSize: number): boolean =>
  spot.left >= 0 && spot.top >= 0 && spot.left + pinSize <= view.width && spot.top + pinSize <= view.height;

/**
 * Positions of the pins, in the order given (design-spec 6.1). A pin that would leave the screen is moved inside it,
 * over its place, while its corner is on the screen. A place whose corner is off the screen
 * (scrolled out of view, also inside a scrolling box of the page, or set beside the screen like a carousel's next
 * slide or a closed side menu) has its pin wholly out of view with it. A pin that would cover one already placed goes
 * to the first free spot one step at a time to the right, as far as the screen allows, then to the left; with no free
 * spot left on the row it covers the others. `pinSize` is the pin's width and height.
 */
export function pinSpots(entries: readonly { id: string; place: Place }[], view: View, pinSize: number): PinSpot[] {
  const spots: PinSpot[] = [];
  const shown: PinSpot[] = [];
  const rightmost = view.width - pinSize - edgeGap;
  for (const { id, place } of entries) {
    const corner = cornerOf(place);
    if (!corner) continue;
    const outside = { x: corner.x + pinOffset.x, y: corner.y + pinOffset.y };
    if (corner.x <= 0 || corner.x > view.outer || corner.y < 0 || corner.y > view.height) {
      // Wholly out, its white edge and shadow too.
      const away = pinSize + edgeGap;
      const left =
        corner.x <= 0
          ? Math.min(outside.x, -away)
          : corner.x > view.outer
            ? Math.max(outside.x, view.outer + edgeGap)
            : outside.x;
      const top =
        corner.y < 0
          ? Math.min(outside.y, -away)
          : corner.y > view.height
            ? Math.max(outside.y, view.height + edgeGap)
            : outside.y;
      spots.push({ id, left, top });
      continue;
    }
    const top = Math.min(Math.max(outside.y, edgeGap), view.height - pinSize - edgeGap);
    const start = Math.min(Math.max(outside.x, edgeGap), rightmost);
    const free = (left: number) =>
      shown.every((other) => Math.abs(other.left - left) >= pinStep || Math.abs(other.top - top) >= pinStep);
    const candidates: number[] = [start];
    for (let left = start + pinStep; left <= rightmost; left += pinStep) candidates.push(left);
    for (let left = start - pinStep; left >= edgeGap; left -= pinStep) candidates.push(left);
    const spot = { id, left: candidates.find(free) ?? start, top };
    spots.push(spot);
    shown.push(spot);
  }
  return spots;
}

/** The highlight drawn around a place (overlay.html: 6px out to the sides, 4px above and below). */
export function highlightBox(box: Box): Box {
  const x = spaceOf("6");
  const y = spaceOf("4");
  return { left: box.left - x, top: box.top - y, right: box.right + x, bottom: box.bottom + y };
}
