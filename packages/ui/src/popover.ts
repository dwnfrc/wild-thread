// Kobalte 2.1.0 has #817: a non-modal Popover moves focus neither into its content when it opens nor back when it
// closes (focus ends on body after Esc). Every non-modal popover here does both through this. As Kobalte does for its
// modal parts, focus is not taken back when the popover closed because of a press or focus outside: it belongs to
// whatever was pressed (a page's field, where a phone's keyboard must stay open).
import { createEffect, onSettled } from "solid-js";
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
  let frame = 0;
  // Where focus goes back to is read with the open state, in the effect's compute: it may follow the store (the pin,
  // the mark, or a row of the comment list), which an effect callback must not read. The callback acts only when the
  // popover opens or closes, so a new return target alone does nothing.
  createEffect(
    () => ({ isOpen: open(), back: returnFocus() }),
    ({ isOpen, back }, previous) => {
      const wasOpen = previous?.isOpen ?? false;
      if (isOpen === wasOpen) return;
      if (isOpen) {
        closedFromOutside = false;
        closedByEscape = false;
        // The content mounts in the same flush that opens it; wait a frame so it is in the document.
        frame = requestAnimationFrame(() => focusFirst(content(), initial() === "window"));
        return;
      }
      cancelAnimationFrame(frame);
      if (closedByEscape || !closedFromOutside) back?.focus({ preventScroll: true });
    },
  );
  onSettled(() => () => cancelAnimationFrame(frame));
  return {
    outside: () => {
      closedFromOutside = true;
    },
    escape: () => {
      closedByEscape = true;
    },
  };
}
