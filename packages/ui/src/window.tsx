// The small windows on a page (thread, comment field): Kobalte's non-modal Popover, so the page stays usable,
// Esc and a press outside close it, and it is placed beside its anchor and kept in the viewport.
// Kobalte 2.1.0 has #817: a non-modal popover moves focus neither into the content on open nor back on close.
// PageWindow does both itself (design-spec 6.10: focus moves in; on close it returns to what the window opened from).

import { space } from "virtual:wild-thread/tokens";
import { Popover } from "@kobalte/core/popover";
import type { JSX } from "@solidjs/web";
import { createEffect, type ParentProps, Show } from "solid-js";
import { IconButton } from "./button";
import { usePortalMount, useWords } from "./context";
import { CloseIcon, ElementIcon } from "./icons";
import { focusFollowsOpen } from "./popover";

export type PageWindowProps = ParentProps<{
  open: boolean;
  /**
   * Closed by a press outside the window (`pressed`: what was pressed, or took the focus), or by Esc. The ×, where a
   * window has one, calls its own handler, and so does a row of the comment list.
   */
  onClose: (by: "outside" | "escape", pressed: Node | null) => void;
  /**
   * What the window opens beside: a pin or the selected place; for a comment with no pin to show, the mark, or the
   * left edge of the comment list's panel while that is open.
   */
  anchor: HTMLElement | undefined;
  /** Closes the window by its own press, as the anchor does: the open thread's pin, while the window stands elsewhere. */
  toggle?: HTMLElement;
  placement?: "right-start" | "bottom-start" | "top-end" | "left-end";
  /** id of the element that names the window (the place quote). */
  labelledBy: string;
  /** Gets focus back on close. */
  returnFocus?: HTMLElement;
  /**
   * The comment field stays open when the page is pressed: only Esc, キャンセル and the × stop commenting
   * (design-spec 6.1), so typed text is not lost to a stray press. Threads close on a press outside (6.2).
   */
  keepOpenOnOutside?: boolean;
  /**
   * With no room on either side of the anchor (a header at the top, a place taller than the screen), the window
   * moves over the anchor rather than off the screen (design-spec 6.1, 6.2). Off for a window above the mark or left of
   * the panel, which it must not cover.
   */
  overlap?: boolean;
  /** Distance from the anchor in px; 14 unless given. */
  gutter?: number;
  /** Move along the anchor's edge in px (negative: up for right-start). */
  shift?: number;
  /**
   * Room to keep free at the screen's right edge, in px: the comment list's panel while it is open (design-spec 6.13).
   * The window stays left of it; at other edges it keeps Kobalte's 8px.
   */
  rightInset?: number;
  /**
   * Where focus goes on opening: the first field (default), or the window itself. A thread opened on a touch screen
   * takes the window, so that the on-screen keyboard does not come up over what is being read.
   */
  initialFocus?: "field" | "window";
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

/** Kobalte's own overflowPadding: how near a window may come to the screen's edges. */
const kobalteEdge = 8;

export function PageWindow(props: PageWindowProps) {
  const mount = usePortalMount();
  let content: HTMLElement | undefined;
  let closingBy: "outside" | "escape" = "outside";
  let pressed: Node | null = null;
  const focus = focusFollowsOpen(
    () => props.open,
    () => content,
    () => props.returnFocus,
    () => props.initialFocus ?? "field",
  );
  keepAboveKeyboard(
    () => props.open,
    () => content,
  );
  // Functions rather than `??` in the JSX: Kobalte reads them from its positioning effect, where Solid may not create
  // the memo it would make for an expression.
  const placement = () => props.placement ?? "right-start";
  const gutter = () => props.gutter ?? space["14"];
  // Kobalte types overflowPadding as a number, but hands it as it is to floating-ui's flip, shift and size, which take
  // one per side. Its only other use is a CSS variable that nothing here reads.
  const overflowPadding = () => {
    const edge = kobalteEdge;
    const right = props.rightInset ? props.rightInset + edge : edge;
    return { top: edge, bottom: edge, left: edge, right } as unknown as number;
  };
  return (
    <Popover
      open={props.open}
      onOpenChange={(open: boolean) => {
        if (!open) props.onClose(closingBy, pressed);
        closingBy = "outside";
        pressed = null;
      }}
      anchorRef={() => props.anchor}
      placement={placement()}
      gutter={gutter()}
      shift={props.shift}
      overlap={props.overlap === true}
      overflowPadding={overflowPadding()}
      modal={false}
    >
      <Popover.Portal mount={mount}>
        <Popover.Content
          ref={(el: HTMLElement) => {
            content = el;
          }}
          class={["wt-window", props.class]}
          aria-labelledby={props.labelledBy}
          onFocusOutside={(e: Event) => {
            // Focus on another of our own screens has not left the window. A browser tells the document of no move inside
            // a shadow root, but it does tell of focus that comes back from nowhere: on return from another tab, or
            // after what had it was taken out.
            const root = content?.getRootNode();
            if (root instanceof ShadowRoot && root.contains(e.target as Node)) e.preventDefault();
          }}
          onInteractOutside={(e: Event) => {
            // Told of focus too, after onFocusOutside, whatever that decided.
            if (e.defaultPrevented) return;
            // A press on the anchor or the toggle closes the window itself. Closing here as well would let the same
            // press open it again. A row of the comment list closes it for its own thread: Kobalte takes a finger's
            // press only after the click, and would close the thread the row just opened.
            const target = e.target instanceof Element ? e.target : null;
            const own =
              [props.anchor, props.toggle].some((el) => el?.contains(target)) || target?.closest(".wt-panel-row");
            if (props.keepOpenOnOutside || own) return e.preventDefault();
            pressed = target;
            focus.outside();
          }}
          onEscapeKeyDown={(e: KeyboardEvent) => {
            // Esc while an input method is converting cancels the conversion; it must not close the window and
            // drop what was typed (design-spec 1.3, 6.10).
            if (e.isComposing || e.keyCode === 229) {
              e.preventDefault();
              return;
            }
            closingBy = "escape";
            focus.escape();
          }}
        >
          {props.children}
        </Popover.Content>
      </Popover.Portal>
    </Popover>
  );
}

/** The window's top row: what the comment is about, and the close button. `trail` goes left of the close button. */
export function WindowHeader(props: ParentProps<{ onClose: () => void; trail?: JSX.Element }>) {
  const words = useWords();
  return (
    <div class="wt-window__head">
      <div class="wt-window__head-main">{props.children}</div>
      {props.trail}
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
export function PlaceQuote(props: {
  kind: "element" | "text";
  text: string;
  id?: string;
  /** `admin`: the comment list's detail, in the admin's body text. */
  size?: "overlay" | "admin";
  /** Inside a button (a row of the comment list on the page), where a paragraph may not go. */
  inline?: boolean;
}) {
  const words = useWords();
  const content = () => (
    <>
      {props.kind === "element" && <ElementIcon size="small" />}
      <span>{props.kind === "text" ? words.t.common.quote(props.text) : props.text}</span>
    </>
  );
  return (
    <Show
      when={props.inline}
      fallback={
        <p class={["wt-quote", { "wt-quote--admin": props.size === "admin" }]} id={props.id}>
          {content()}
        </p>
      }
    >
      <span class="wt-quote">{content()}</span>
    </Show>
  );
}
