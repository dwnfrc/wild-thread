// Menus on Kobalte's DropdownMenu. Kobalte 2.1.0 has #822: opened from the keyboard, the first item is highlighted
// but focus stays on the menu element, so Enter and Space do nothing until an arrow key moves the highlight.
// MenuContent moves focus onto the highlighted item itself after opening.
import { DropdownMenu } from "@kobalte/core/dropdown-menu";
import type { JSX } from "@solidjs/web";
import type { ParentProps } from "solid-js";
import { usePortalMount } from "./context";
import { CaretIcon } from "./icons";

export const MenuRoot = DropdownMenu;
export const MenuTrigger = DropdownMenu.Trigger;

/** A button that opens a menu ("エクスポート ▾"): the outline button with the caret after its label. */
export function MenuButton(props: ParentProps<{ size?: "admin" | "settings" }>) {
  return (
    <DropdownMenu.Trigger class={["wt-button", "wt-button--outline", `wt-button--${props.size ?? "admin"}`]}>
      {props.children}
      <CaretIcon />
    </DropdownMenu.Trigger>
  );
}

export type MenuContentProps = ParentProps<{
  /** `overlay`: the menu above the mark on a page. `admin`: menus in the admin (export, a comment's actions). */
  size?: "overlay" | "admin";
  label?: string;
  class?: string;
  /** Called when a press or focus outside closes the menu. */
  onInteractOutside?: () => void;
  /** Called when Esc closes the menu. */
  onEscapeKeyDown?: () => void;
}>;

export function MenuContent(props: MenuContentProps) {
  const mount = usePortalMount();
  let content: HTMLElement | undefined;
  return (
    <DropdownMenu.Portal mount={mount}>
      <DropdownMenu.Content
        ref={(el: HTMLElement) => {
          content = el;
          // Kobalte 2.1.0 moves focus into the menu from a timer after opening (the menu's deferAutoFocus: it picks the
          // first or last item, which then focuses itself, or focuses the menu) without checking that the menu is still
          // open. When Esc or a press outside closes the menu before that timer runs and after focus was given back,
          // focus lands in the closing menu and falls to the page once the menu is removed. Such a move goes back to the
          // element focus came from, or focus is let go when that element is missing, cannot take it (a disabled
          // control, a custom element's host) or is in the closing menu too, which would send it back here for ever.
          // Moving focus out makes Kobalte mark the list unfocused, so the event must not reach Kobalte's focusin
          // handler (delegated at the root), which would then focus the item again.
          el.addEventListener("focusin", (e) => {
            if (!el.hasAttribute("data-closed")) return;
            e.stopPropagation();
            const from = e.relatedTarget;
            if ((from instanceof HTMLElement || from instanceof SVGElement) && !el.contains(from)) {
              from.focus({ preventScroll: true });
            }
            const active = (el.getRootNode() as Document | ShadowRoot).activeElement;
            if ((active instanceof HTMLElement || active instanceof SVGElement) && el.contains(active)) active.blur();
          });
          // Kobalte takes an item as the finger lifts and closes the menu at once, before the browser sends the tap's
          // click: that would reach what lay under the item, and コメントを追加 would choose it as the place.
          el.addEventListener("touchend", (e) => {
            if (e.cancelable) e.preventDefault();
          });
        }}
        class={["wt-menu", `wt-menu--${props.size ?? "admin"}`, props.class]}
        aria-label={props.label}
        onInteractOutside={() => props.onInteractOutside?.()}
        onEscapeKeyDown={() => props.onEscapeKeyDown?.()}
        onOpenAutoFocus={(e: Event) => {
          // Kobalte highlights the first item only for a keyboard open; follow the highlight with focus (#822).
          e.preventDefault();
          requestAnimationFrame(() => {
            // Esc may have closed the menu within that frame; focus must not go into a closing menu.
            if (!content?.isConnected || content.hasAttribute("data-closed")) return;
            const target = content.querySelector<HTMLElement>("[data-highlighted]") ?? content;
            target.focus({ preventScroll: true });
          });
        }}
      >
        {props.children}
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  );
}

export type MenuItemProps = ParentProps<{
  icon?: JSX.Element;
  /** Shown at the end of the row: a count. */
  trail?: JSX.Element;
  onSelect?: () => void;
  disabled?: boolean;
}>;

export function MenuItem(props: MenuItemProps) {
  return (
    <DropdownMenu.Item
      class="wt-menu__item"
      onSelect={props.onSelect}
      onKeyDown={(e: KeyboardEvent) => {
        // Kobalte takes the item as the key goes down but lets the key go on: Space would scroll the page, and Enter
        // would press, or add a line to, whatever has the focus by then.
        if (e.key === "Enter" || e.key === " ") e.preventDefault();
      }}
      disabled={props.disabled}
    >
      {props.icon}
      {/* A plain span, not Kobalte's ItemLabel: that one names the row by itself and drops the trail from what screen
          readers say. */}
      <span class="wt-menu__label">{props.children}</span>
      {props.trail !== undefined && <span class="wt-menu__trail">{props.trail}</span>}
    </DropdownMenu.Item>
  );
}

export const MenuSeparator = () => <DropdownMenu.Separator class="wt-menu__separator" />;
