// The small windows on a page (thread, comment field): Kobalte's non-modal Popover, so the page stays usable,
// Esc and a press outside close it, and it is placed beside its anchor and kept in the viewport.
// Kobalte 2.1.0 has #817: a non-modal popover moves focus neither into the content on open nor back on close.
// PageWindow does both itself (design-spec 6.10: focus moves in; on close it returns to the pin or the mark).

import { space } from "virtual:wild-thread/tokens";
import { Popover } from "@kobalte/core/popover";
import { createEffect, type ParentProps } from "solid-js";
import { IconButton } from "./button";
import { usePortalMount, useWords } from "./context";
import { CloseIcon, ElementIcon } from "./icons";
import { focusFollowsOpen } from "./popover";

export type PageWindowProps = ParentProps<{
  open: boolean;
  onClose: () => void;
  /** What the window opens beside: a pin, the selected place, or the mark (for comments whose target is not found). */
  anchor: HTMLElement | undefined;
  placement?: "right-start" | "bottom-start" | "top-end";
  /** id of the element that names the window (the place quote). */
  labelledBy: string;
  /** Gets focus back on close. */
  returnFocus?: HTMLElement;
  class?: string;
}>;

/**
 * On phones the window sits at the bottom of the screen (window.css). An on-screen keyboard covers the layout viewport
 * there, and the page's viewport settings are not ours to change, so the window is lifted by the covered height
 * (design-spec 4.3: the window stays visible above the keyboard).
 */
function keepAboveKeyboard(open: () => boolean, content: () => HTMLElement | undefined): void {
  createEffect(open, (isOpen) => {
    const viewport = window.visualViewport;
    if (!isOpen || !viewport) return;
    const update = () => {
      const covered = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      content()?.style.setProperty("--wt-keyboard-inset", `${Math.round(covered)}px`);
    };
    const frame = requestAnimationFrame(update);
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  });
}

export function PageWindow(props: PageWindowProps) {
  const mount = usePortalMount();
  let content: HTMLElement | undefined;
  const focus = focusFollowsOpen(
    () => props.open,
    () => content,
    () => props.returnFocus,
  );
  keepAboveKeyboard(
    () => props.open,
    () => content,
  );
  return (
    <Popover
      open={props.open}
      onOpenChange={(open: boolean) => {
        if (!open) props.onClose();
      }}
      anchorRef={() => props.anchor}
      placement={props.placement ?? "right-start"}
      gutter={space["14"]}
      modal={false}
    >
      <Popover.Portal mount={mount}>
        <Popover.Content
          ref={(el: HTMLElement) => {
            content = el;
          }}
          class={["wt-window", props.class]}
          aria-labelledby={props.labelledBy}
          onInteractOutside={focus.outside}
          onEscapeKeyDown={focus.escape}
        >
          {props.children}
        </Popover.Content>
      </Popover.Portal>
    </Popover>
  );
}

/** The window's top row: what the comment is about, and the close button. */
export function WindowHeader(props: ParentProps<{ onClose: () => void }>) {
  const words = useWords();
  return (
    <div class="wt-window__head">
      <div class="wt-window__head-main">{props.children}</div>
      <IconButton size="overlay" class="wt-window__close" label={words.t.overlay.label.close} onClick={props.onClose}>
        <CloseIcon size="small" />
      </IconButton>
    </div>
  );
}

/**
 * Where the comment was made, behind an ink rule (design-spec 6.2): an element shows its icon and the start of its
 * text; a text selection shows the quote in brackets.
 */
export function PlaceQuote(props: { kind: "element" | "text"; text: string; id?: string }) {
  const words = useWords();
  return (
    <p class="wt-quote" id={props.id}>
      {props.kind === "element" && <ElementIcon size="small" />}
      <span>{props.kind === "text" ? words.t.common.quote(props.text) : props.text}</span>
    </p>
  );
}
