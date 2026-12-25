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

/**
 * Whether the page took a place out, or drew it again. A range stays in the page then: the browser moves its ends out
 * of what goes, or to the start of a text written anew, and it is left empty, which a restored one never is.
 */
export const isGone = (place: Place): boolean =>
  place.kind === "element" ? !place.element.isConnected : place.range.collapsed;

const toBox = (rect: DOMRect): Box => ({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom });

/** The place's box; null while it has none (hidden, or taken out of the page). */
export function boxOf(place: Place): Box | null {
  const drawn = place.kind === "element" ? place.element : place.range;
  if (isGone(place) || drawn.getClientRects().length === 0) return null;
  return toBox(drawn.getBoundingClientRect());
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
  if (isGone(place)) return null;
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
 * spot left on the row it covers the others. `pinSize` is the pin's width and height. `right`, when given, is where
 * the screen ends for the pins (the comment list's panel, design-spec 6.13): pins stop, and spread, left of it; whether
 * a corner is on the screen is still decided on the whole screen.
 */
export function pinSpots(
  entries: readonly { id: string; place: Place }[],
  view: View,
  pinSize: number,
  right: number = view.width,
): PinSpot[] {
  const spots: PinSpot[] = [];
  const shown: PinSpot[] = [];
  const rightmost = right - pinSize - edgeGap;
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

/** The element a place is in: the place itself, or what holds the beginning of a text range. */
const holderOf = (place: Place): Element | null => {
  const node = nodeOf(place);
  return node instanceof Element ? node : node.parentElement;
};

/** The box a sticky element is held in: the nearest one around it that scrolls, or the screen. */
function boxAround(element: Element): Element | "screen" {
  const { documentElement, body } = element.ownerDocument;
  let around = element.parentElement;
  while (around && around !== body && around !== documentElement) {
    // "hidden" too: it scrolls by script. The other axis then says so as well, never "visible".
    if (!["visible", "clip", ""].includes(getComputedStyle(around).overflowY)) return around;
    around = around.parentElement;
  }
  return "screen";
}

/**
 * What an element holds still in as that scrolls up and down ("top") or sideways ("left"): the screen for a fixed one,
 * the box it is held in for a sticky one at the box's edge; null for one that moves along.
 */
function heldIn(element: Element, axis: keyof Position): Element | "screen" | null {
  const style = getComputedStyle(element);
  if (style.position === "fixed") return "screen";
  if (style.position !== "sticky") return null;
  const box = boxAround(element);
  const rect = element.getBoundingClientRect();
  const view = viewOf(element.ownerDocument);
  let [start, end] = axis === "top" ? [0, view.height] : [0, view.width];
  if (box !== "screen") {
    // A sticky element stops inside the box's padding.
    const outer = box.getBoundingClientRect();
    const padding = getComputedStyle(box);
    const px = (width: string) => Number.parseFloat(width) || 0;
    if (axis === "top") {
      const top = outer.top + box.clientTop;
      [start, end] = [top + px(padding.paddingTop), top + box.clientHeight - px(padding.paddingBottom)];
    } else {
      const left = outer.left + box.clientLeft;
      [start, end] = [left + px(padding.paddingLeft), left + box.clientWidth - px(padding.paddingRight)];
    }
  }
  const at = (distance: number, edge: string) => Math.abs(distance - Number.parseFloat(edge)) < 1;
  const held =
    axis === "top"
      ? at(rect.top - start, style.top) || at(end - rect.bottom, style.bottom)
      : at(rect.left - start, style.left) || at(end - rect.right, style.right);
  return held ? box : null;
}

/** Whether scrolling the page up or down leaves a place where it is on the screen. */
function holdsStill(place: Place): boolean {
  for (let around = holderOf(place); around; around = around.parentElement) {
    if (heldIn(around, "top") === "screen") return true;
  }
  return false;
}

export type Position = { top: number; left: number };

/**
 * Where a place begins on the page, to order the comment list (design-spec 6.13): an element's top left corner, a text
 * range's first line, with the distance scrolled added back so that the order does not depend on it. What a place holds
 * still in (the screen for a fixed header, a scrolling box for its table's sticky one) has not moved it, so that is not
 * added. A place with no box of its own (hidden in a closed menu, say) takes that of its nearest ancestor drawn on the
 * page; null when there is none.
 */
export function positionOf(place: Place): Position | null {
  if (isGone(place)) return null;
  const line =
    place.kind === "text" ? [...place.range.getClientRects()].find((r) => r.width > 0 || r.height > 0) : null;
  let element = holderOf(place);
  while (!line && element && element.getClientRects().length === 0) element = element.parentElement;
  const rect = line ?? element?.getBoundingClientRect();
  if (!rect) return null;
  const scrolled = (axis: keyof Position) => {
    let distance = 0;
    // What an element has scrolled moves what is in it (the text of a range), not the element itself.
    let inside = line !== null && line !== undefined;
    let held: Element | "screen" | null = null;
    for (let around = element; around && held !== "screen"; around = around.parentElement) {
      if (inside && around !== held) distance += axis === "top" ? around.scrollTop : around.scrollLeft;
      held = heldIn(around, axis) ?? held;
      inside = true;
    }
    return distance;
  };
  return { top: rect.top + scrolled("top"), left: rect.left + scrolled("left") };
}

/**
 * Scrolls the page, and any scrolling box around the place, until the corner its pin attaches to is in view. An
 * element whose top is above the screen goes to its top, where that corner is: "nearest" leaves an element taller than
 * the screen where it is. The same goes for the element around a text, so the page moves on to the text itself.
 */
export function scrollToCorner(place: Place, view: View): void {
  const corner = cornerOf(place);
  holderOf(place)?.scrollIntoView({
    block: place.kind === "element" && corner && corner.y < 0 ? "start" : "nearest",
    inline: "nearest",
    behavior: "instant",
  });
  const now = cornerOf(place);
  if (now && (now.y < 0 || now.y > view.height) && !holdsStill(place)) {
    window.scrollBy({ top: now.y - view.height / 2, behavior: "instant" });
  }
}

/**
 * Scrolls until the place's beginning shows above `bottom`, the top of a window open from the bottom of a phone; a
 * place that shows already moves nothing. It goes a third of the way down what is left of the screen, clear of a
 * header the page keeps at the top. At the end of the page it goes as far as the page scrolls.
 */
export function scrollAbove(place: Place, bottom: number, pinSize: number): void {
  const box = boxOf(place);
  if (!box || (box.top >= 0 && box.top + pinSize <= bottom)) return;
  holderOf(place)?.scrollIntoView({ block: "start", inline: "nearest", behavior: "instant" });
  const now = boxOf(place);
  if (now && !holdsStill(place)) window.scrollBy({ top: now.top - bottom / 3, behavior: "instant" });
}
