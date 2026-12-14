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
/** Pins on the same place are spread sideways by this much each. */
const pinStep = spaceOf("18");

export type PinSpot = { id: string; left: number; top: number };

/**
 * Positions of the pins, in the order given. Threads on the same corner are moved right one step each, the earlier
 * first.
 */
export function pinSpots(entries: readonly { id: string; place: Place }[]): PinSpot[] {
  const taken = new Map<string, number>();
  const spots: PinSpot[] = [];
  for (const { id, place } of entries) {
    const corner = cornerOf(place);
    if (!corner) continue;
    const key = `${Math.round(corner.x)},${Math.round(corner.y)}`;
    const index = taken.get(key) ?? 0;
    taken.set(key, index + 1);
    spots.push({ id, left: corner.x + pinOffset.x + index * pinStep, top: corner.y + pinOffset.y });
  }
  return spots;
}

/** The highlight drawn around a place (overlay.html: 6px out to the sides, 4px above and below). */
export function highlightBox(box: Box): Box {
  const x = spaceOf("6");
  const y = spaceOf("4");
  return { left: box.left - x, top: box.top - y, right: box.right + x, bottom: box.bottom + y };
}
