// P1 (ページに重ねる): the mark at the bottom right of a page and what opens from it (design-spec 6.1).

import { space } from "virtual:wild-thread/tokens";
import { Popover } from "@kobalte/core/popover";
import { productName } from "@wild-thread/i18n";
import { createSignal, createUniqueId, Match, Show, Switch } from "solid-js";
import { Button } from "./button";
import { usePortalMount, useWords } from "./context";
import { deepActiveElement } from "./focus";
import { AddCommentIcon, CrosshairIcon, ExternalIcon, ListIcon, LostIcon } from "./icons";
import { Mark } from "./mark";
import { MenuContent, MenuItem, MenuRoot, MenuSeparator, MenuTrigger } from "./menu";
import { CountBadge } from "./misc";
import { focusFollowsOpen } from "./popover";

export type DockProps = {
  /**
   * `loading`: the page's comments are on their way; the mark shows no count yet (design-spec 6.1). `picking`:
   * choosing where to comment, with the hint beside the ×. `commenting`: the comment field is open; the × stays, the
   * hint goes.
   */
  state: "loading" | "idle" | "picking" | "commenting" | "offline" | "signed-out";
  /** Open threads on this page, those whose target is not found included. Read out only in the idle state. */
  open: number;
  /** Threads on this page whose target is not found; the menu shows the row only when there are some. */
  lost: number;
  /** Touch devices say "タップ" where a mouse says "クリック". */
  touch?: boolean;
  menuOpen?: boolean;
  onMenuOpenChange?: (open: boolean) => void;
  onAddComment?: () => void;
  onOpenList?: () => void;
  onOpenLost?: () => void;
  onLogin?: () => void;
  onRetry?: () => void;
  onStopPicking?: () => void;
  /** The mark's button: windows for comments whose target is not found open above it and give focus back to it. */
  markRef?: (el: HTMLButtonElement) => void;
};

/** The ×, drawn like the mark: a white edge under the ink. */
function Cross() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke-linecap="round" class="wt-mark-button__cross" aria-hidden="true">
      <path class="wt-mark-button__cross-edge" d="M7 7l10 10M17 7L7 17" stroke-width="8" />
      <path class="wt-mark-button__cross-ink" d="M7 7l10 10M17 7L7 17" stroke-width="4.2" />
    </svg>
  );
}

export function Dock(props: DockProps) {
  const words = useWords();
  const mount = usePortalMount();
  let mark: HTMLButtonElement | undefined;
  let offlineContent: HTMLElement | undefined;
  const ids = { offline: `wt-${createUniqueId()}`, mode: `wt-${createUniqueId()}` };
  const setMark = (el: HTMLButtonElement) => {
    mark = el;
    props.markRef?.(el);
  };
  // Open state of its own unless the caller controls it with menuOpen.
  const [ownOpen, setOwnOpen] = createSignal(false);
  const menuOpen = () => props.menuOpen ?? ownOpen();
  let closedFromOutside = false;
  let closedByEscape = false;
  // As Kobalte's menu does: opened with the pointer, focus goes to the box itself (no item shows a focus ring); opened
  // with the keyboard, straight to 再試行.
  let openedByPointer = false;
  const offlineFocus = focusFollowsOpen(
    () => props.state === "offline" && menuOpen(),
    () => offlineContent,
    () => mark,
    () => (openedByPointer ? "window" : "field"),
  );
  // design-spec 6.10: the count only when it is known.
  const label = () => {
    if (props.state === "offline") return words.t.overlay.label.markOffline;
    if (props.state === "signed-out" || props.state === "loading") return words.t.overlay.label.markPlain;
    return words.t.overlay.label.mark(props.open);
  };
  const stopping = () => props.state === "picking" || props.state === "commenting";
  // The menu is not modal, so the page can scroll and be used while it is open; Kobalte then leaves focus on body
  // when it closes (as with #817). Focus goes back to the mark unless a press or focus outside closed the menu.
  const menuOpenChange = (open: boolean) => {
    setOwnOpen(open);
    props.onMenuOpenChange?.(open);
    if (open) {
      closedFromOutside = false;
      closedByEscape = false;
      return;
    }
    if (closedFromOutside && !closedByEscape) return;
    // Kobalte may still move focus onto the first item a few frames after a quick Esc, and that item is then removed
    // with the closing menu. Watch for a short while and bring focus back whenever it lands there or nowhere.
    let frames = 10;
    const watch = () => {
      const active = deepActiveElement();
      if (!active || active.closest(".wt-menu")) mark?.focus({ preventScroll: true });
      if (--frames > 0) requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
  };

  return (
    <div class="wt-dock">
      <div class="wt-dock__row">
        <Show when={props.state === "picking"}>
          <span class="wt-mode" id={ids.mode}>
            <CrosshairIcon size="small" />
            {props.touch ? words.t.overlay.picking.tap : words.t.overlay.picking.click}
          </span>
        </Show>
        <Switch>
          <Match when={stopping()}>
            <button
              type="button"
              class="wt-mark-button"
              ref={setMark}
              aria-label={words.t.overlay.label.stopCommenting}
              aria-describedby={props.state === "picking" ? ids.mode : undefined}
              onClick={() => props.onStopPicking?.()}
            >
              <Cross />
            </button>
          </Match>
          <Match when={props.state === "offline"}>
            <Popover
              open={menuOpen()}
              onOpenChange={menuOpenChange}
              placement="top-end"
              gutter={space["10"]}
              modal={false}
            >
              <Popover.Trigger
                class="wt-mark-button"
                ref={setMark}
                aria-label={label()}
                onPointerDown={() => {
                  openedByPointer = true;
                }}
                onKeyDown={() => {
                  openedByPointer = false;
                }}
              >
                <Mark outlined />
                <span class="wt-alert-dot" aria-hidden="true">
                  !
                </span>
              </Popover.Trigger>
              <Popover.Portal mount={mount}>
                <Popover.Content
                  ref={(el: HTMLElement) => {
                    offlineContent = el;
                  }}
                  class="wt-menu wt-menu--overlay wt-menu--status"
                  aria-labelledby={ids.offline}
                  onInteractOutside={offlineFocus.outside}
                  onEscapeKeyDown={offlineFocus.escape}
                >
                  <p class="wt-menu__error" id={ids.offline}>
                    {words.t.overlay.offline}
                  </p>
                  <Button
                    variant="quiet"
                    size="overlay"
                    aria-describedby={ids.offline}
                    onClick={() => props.onRetry?.()}
                  >
                    {words.t.overlay.retry}
                  </Button>
                </Popover.Content>
              </Popover.Portal>
            </Popover>
          </Match>
          <Match when={true}>
            <MenuRoot
              open={menuOpen()}
              onOpenChange={menuOpenChange}
              placement="top-end"
              gutter={space["10"]}
              modal={false}
            >
              <MenuTrigger
                class="wt-mark-button"
                ref={setMark}
                aria-label={label()}
                aria-busy={props.state === "loading" ? "true" : undefined}
              >
                <Mark outlined />
                <Show when={props.state === "idle"}>
                  <CountBadge count={props.open} />
                </Show>
              </MenuTrigger>
              <MenuContent
                size="overlay"
                label={productName}
                onInteractOutside={() => {
                  closedFromOutside = true;
                }}
                onEscapeKeyDown={() => {
                  closedByEscape = true;
                }}
              >
                <Show
                  when={props.state !== "signed-out"}
                  fallback={<MenuItem onSelect={() => props.onLogin?.()}>{words.t.overlay.menu.login}</MenuItem>}
                >
                  <MenuItem icon={<AddCommentIcon />} onSelect={() => props.onAddComment?.()}>
                    {words.t.overlay.menu.addComment}
                  </MenuItem>
                  <MenuItem
                    icon={<ListIcon />}
                    trail={<ExternalIcon size="small" label={words.t.overlay.menu.opensInNewTab} />}
                    onSelect={() => props.onOpenList?.()}
                  >
                    {words.t.overlay.menu.commentList}
                  </MenuItem>
                  <Show when={props.lost > 0}>
                    <MenuSeparator />
                    <MenuItem
                      icon={<LostIcon />}
                      trail={words.t.overlay.menu.count(props.lost)}
                      onSelect={() => props.onOpenLost?.()}
                    >
                      {words.t.overlay.menu.lostComments}
                    </MenuItem>
                  </Show>
                </Show>
              </MenuContent>
            </MenuRoot>
          </Match>
        </Switch>
      </div>
    </div>
  );
}
