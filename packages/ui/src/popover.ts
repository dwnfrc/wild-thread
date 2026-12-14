// Kobalte 2.1.0 has #817: a non-modal Popover moves focus neither into its content when it opens nor back when it
// closes (focus ends on body after Esc). Every non-modal popover here does both through this. As Kobalte does for its
// modal parts, focus is not taken back when the popover closed because of a press or focus outside: it belongs to
// whatever was pressed (a page's field, where a phone's keyboard must stay open).
import { createEffect } from "solid-js";
import { focusFirst } from "./focus";

export type FocusFollowsOpen = {
  /** Pass to the content's onInteractOutside. */
  outside: () => void;
  /** Pass to the content's onEscapeKeyDown: Esc always gives focus back (design-spec 6.10). */
  escape: () => void;
};

export function focusFollowsOpen(
  open: () => boolean,
  content: () => HTMLElement | undefined,
  returnFocus: () => HTMLElement | undefined,
  initial: () => "field" | "window" = () => "field",
): FocusFollowsOpen {
  let closedFromOutside = false;
  let closedByEscape = false;
  createEffect(open, (isOpen, wasOpen) => {
    if (isOpen) {
      closedFromOutside = false;
      closedByEscape = false;
      // The content mounts in the same flush that opens it; wait a frame so it is in the document.
      const frame = requestAnimationFrame(() => {
        const el = content();
        if (initial() === "window" && el) {
          if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
          el.focus({ preventScroll: true });
        } else focusFirst(el);
      });
      return () => cancelAnimationFrame(frame);
    }
    if (wasOpen && (closedByEscape || !closedFromOutside)) returnFocus()?.focus({ preventScroll: true });
    return undefined;
  });
  return {
    outside: () => {
      closedFromOutside = true;
    },
    escape: () => {
      closedByEscape = true;
    },
  };
}
