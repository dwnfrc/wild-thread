// The page side's own CSS, after the shared parts' (packages/ui): pins, highlights and what the windows hold.
import pins from "./pins.css?inline";
import thread from "./thread.css?inline";

export const overlayCss = [pins, thread].join("\n");

export function overlayStyleSheet(): CSSStyleSheet {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(overlayCss);
  return sheet;
}
