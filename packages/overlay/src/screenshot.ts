// The screenshot saved with a new comment (ADR-011): the chosen place and 24px around it, with the place outlined in
// ink, as WebP of at most 2MB. The page's script draws it from the DOM (modern-screenshot), so cross-origin images and
// some CSS may be missing; the extension cuts it from the screen. When neither works the comment has no screenshot.
import { screenshotMaxBytes } from "@wild-thread/contract/limits";
import { createContext, destroyContext, domToCanvas } from "modern-screenshot";
import { boxOf, highlightBox, type Place } from "./places";
import { spaceOf } from "./space";

type Rect = { left: number; top: number; width: number; height: number };

function elementOf(place: Place): Element {
  if (place.kind === "element") return place.element;
  const node = place.range.commonAncestorContainer;
  return node instanceof Element ? node : (node.parentElement ?? document.body);
}

/** The nearest element (from the place outward) whose box holds the whole area; the page's root at worst. */
function containerFor(start: Element, area: Rect): Element {
  for (let el: Element | null = start; el; el = el.parentElement) {
    const r = el.getBoundingClientRect();
    if (
      r.left <= area.left &&
      r.top <= area.top &&
      r.right >= area.left + area.width &&
      r.bottom >= area.top + area.height
    )
      return el;
  }
  return start.ownerDocument.documentElement;
}

/** The page's background behind the container; the canvas would be transparent where the page has none. */
function backgroundOf(el: Element): string {
  for (let cur: Element | null = el; cur; cur = cur.parentElement) {
    const color = getComputedStyle(cur).backgroundColor;
    if (color && color !== "transparent" && color !== "rgba(0, 0, 0, 0)") return color;
  }
  // What browsers paint behind a page that sets no background.
  return "white";
}

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

const toBlob = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", quality));

/** The scales tried, in order; the first is the one the windows assume (windows.tsx). */
export const screenshotScales = [2, 1] as const;

export type ScreenshotStyle = { ink: string; ringWidth: number; radius: number };

/**
 * Draws the area around `place`. `host` (wild-thread's root) is left out. Resolves to null when the place has no box,
 * drawing fails, or the image stays above 2MB even at a smaller size.
 */
export async function captureAround(place: Place, host: Element, style: ScreenshotStyle): Promise<Blob | null> {
  const box = boxOf(place);
  if (!box) return null;
  // 24px around the place, also where it reaches outside the window (the DOM is drawn, not the screen); cut only
  // at the edges of what is drawn.
  const margin = spaceOf("24");
  const wanted: Rect = {
    left: box.left - margin,
    top: box.top - margin,
    width: box.right - box.left + 2 * margin,
    height: box.bottom - box.top + 2 * margin,
  };
  const container = containerFor(elementOf(place), wanted);
  const origin = container.getBoundingClientRect();
  const left = Math.max(wanted.left, origin.left);
  const top = Math.max(wanted.top, origin.top);
  const area: Rect = {
    left,
    top,
    width: Math.min(wanted.left + wanted.width, origin.right) - left,
    height: Math.min(wanted.top + wanted.height, origin.bottom) - top,
  };
  if (area.width <= 0 || area.height <= 0) return null;
  const ring = highlightBox(box);

  // Twice the page's pixels, whatever the screen: the window shows it as a 2x image (srcset), so it looks the size
  // the page did and stays sharp on high-density screens. When that is over 2MB, the page's own pixels are kept
  // instead, and the window shows that image at half the size rather than none at all.
  for (const scale of screenshotScales) {
    // modern-screenshot puts a sandbox <iframe> in the page's <body> while it draws; it is taken out however the
    // drawing ends (ADR-018), not only when it succeeds.
    const context = await createContext(container, {
      scale,
      backgroundColor: backgroundOf(container),
      filter: (node) => node !== host,
      timeout: 10_000,
      autoDestruct: false,
    });
    let page: HTMLCanvasElement;
    try {
      page = await domToCanvas(context);
    } finally {
      destroyContext(context);
    }
    const blob = await encode(area, ring, scale, style, (ctx, out) =>
      ctx.drawImage(
        page,
        (area.left - origin.left) * scale,
        (area.top - origin.top) * scale,
        area.width * scale,
        area.height * scale,
        0,
        0,
        out.width,
        out.height,
      ),
    );
    if (blob) return blob;
  }
  return null;
}

/**
 * `area` at `scale`, as `draw` paints it, with the place outlined in ink; null when the canvas cannot be used or the
 * image is over 2MB.
 */
async function encode(
  area: Rect,
  ring: { left: number; top: number; right: number; bottom: number },
  scale: number,
  style: ScreenshotStyle,
  draw: (ctx: CanvasRenderingContext2D, out: HTMLCanvasElement) => void,
): Promise<Blob | null> {
  const out = document.createElement("canvas");
  out.width = Math.round(area.width * scale);
  out.height = Math.round(area.height * scale);
  const ctx = out.getContext("2d");
  if (!ctx) return null;
  draw(ctx, out);
  ctx.strokeStyle = style.ink;
  ctx.lineWidth = style.ringWidth * scale;
  roundedRect(
    ctx,
    (ring.left - area.left) * scale,
    (ring.top - area.top) * scale,
    (ring.right - ring.left) * scale,
    (ring.bottom - ring.top) * scale,
    style.radius * scale,
  );
  ctx.stroke();
  const blob = await toBlob(out, 0.9);
  return blob && blob.size <= screenshotMaxBytes && blob.type === "image/webp" ? blob : null;
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/**
 * The extension's screenshot (ADR-011): the tab as the browser shows it (`grab` returns chrome.tabs.captureVisibleTab's
 * image), cut to the area around `place`. Only what is on the screen can be cut, so the area stops at the window's
 * edges. wild-thread's own root is hidden while the tab is grabbed. A screen of fewer pixels than twice the page's is
 * stretched to twice, so that the image shows at the page's size like the page's own screenshots.
 */
export async function captureFromScreen(
  place: Place,
  host: HTMLElement,
  style: ScreenshotStyle,
  grab: () => Promise<string>,
): Promise<Blob | null> {
  const box = boxOf(place);
  if (!box) return null;
  const margin = spaceOf("24");
  const left = Math.max(box.left - margin, 0);
  const top = Math.max(box.top - margin, 0);
  const area: Rect = {
    left,
    top,
    width: Math.min(box.right + margin, window.innerWidth) - left,
    height: Math.min(box.bottom + margin, window.innerHeight) - top,
  };
  if (area.width <= 0 || area.height <= 0) return null;
  const ring = highlightBox(box);

  const visibility = host.style.visibility;
  host.style.visibility = "hidden";
  let shot: string;
  try {
    // Twice: the first frame applies the style, the second is painted without wild-thread.
    await nextFrame();
    await nextFrame();
    shot = await grab();
  } finally {
    host.style.visibility = visibility;
  }
  const image = new Image();
  image.src = shot;
  await image.decode();
  // The screen's pixels per page pixel in the grabbed image.
  const ratio = image.naturalWidth / window.innerWidth;
  for (const scale of screenshotScales) {
    const blob = await encode(area, ring, scale, style, (ctx, out) =>
      ctx.drawImage(
        image,
        area.left * ratio,
        area.top * ratio,
        area.width * ratio,
        area.height * ratio,
        0,
        0,
        out.width,
        out.height,
      ),
    );
    if (blob) return blob;
  }
  return null;
}
