// The comment list on a page (design-spec 6.13, docs/features/mocks/20261215-2317_on-page-comment-list/panel.html):
// a panel at the screen's right edge, from the bottom on a phone. The page side (packages/overlay) owns the data and
// what a row opens; these only draw.
import { createUniqueId, For, type ParentProps, Show } from "solid-js";
import { Button, IconButton } from "./button";
import { Chip } from "./chip";
import { useWords } from "./context";
import { CheckIcon, CloseIcon, ExternalIcon } from "./icons";
import { Mark } from "./mark";
import { Initial, LostTag } from "./misc";
import { PlaceQuote } from "./window";

export type PanelFilter = "open" | "resolved" | "all";

const filters: readonly PanelFilter[] = ["open", "resolved", "all"];

/** What stands in place of the rows; null shows them. */
export type PanelNotice = "loading" | "none" | "noMatch" | "error" | null;

export type CommentPanelProps = ParentProps<{
  /** 「未解決 3件」 and the like; absent while loading, after a failure, and with no comment to count. */
  count?: string;
  filter: PanelFilter;
  onFilter: (filter: PanelFilter) => void;
  /** The admin's comment list for this page, opened in a new tab. */
  listHref: string;
  /** The rows are the children. */
  notice: PanelNotice;
  onRetry: (e: MouseEvent) => void;
  /** The ×, and Esc while focus is inside the panel. */
  onClose: () => void;
  ref?: (el: HTMLElement) => void;
  /**
   * A point at the panel's left edge, level with the bottom of the mark: a comment with no pin to open beside opens
   * left of it while the panel is open.
   */
  anchorRef?: (el: HTMLElement) => void;
}>;

export function CommentPanel(props: CommentPanelProps) {
  const words = useWords();
  const t = () => words.t.overlay.panel;
  const ids = { title: `wt-${createUniqueId()}`, count: `wt-${createUniqueId()}` };
  return (
    <section
      class="wt-panel"
      ref={props.ref}
      // Named by its heading and its count, read as 「コメント 未解決 3件」.
      aria-labelledby={props.count ? `${ids.title} ${ids.count}` : ids.title}
      aria-busy={props.notice === "loading" ? "true" : undefined}
      tabindex="-1"
      onKeyDown={(e: KeyboardEvent) => {
        if (e.key !== "Escape" || e.isComposing) return;
        e.preventDefault();
        props.onClose();
      }}
    >
      <div class="wt-panel__head">
        <h2 class="wt-panel__title">
          <span id={ids.title}>{t().title}</span>
          <Show when={props.count}>
            {(count) => (
              <span class="wt-panel__count" id={ids.count}>
                {count()}
              </span>
            )}
          </Show>
        </h2>
        <a
          class="wt-icon-button wt-icon-button--overlay wt-panel__link"
          href={props.listHref}
          target="_blank"
          rel="noopener"
          aria-label={t().openList}
          // The page's own click handlers (a router's) stay out of a link that is wild-thread's.
          onClick={(e: MouseEvent) => e.stopPropagation()}
        >
          <ExternalIcon size="small" />
        </a>
        <IconButton size="overlay" label={words.t.overlay.label.close} onClick={() => props.onClose()}>
          <CloseIcon size="small" />
        </IconButton>
      </div>
      <fieldset class="wt-panel__filters">
        <legend class="wt-visually-hidden">{t().filterGroup}</legend>
        <For each={filters}>
          {(filter) => (
            <Chip size="overlay" pressed={props.filter === filter} onChange={() => props.onFilter(filter)}>
              {t().filter[filter]}
            </Chip>
          )}
        </For>
      </fieldset>
      <Show when={props.notice} fallback={<ol class="wt-panel__rows">{props.children}</ol>}>
        {(notice) => (
          <div class="wt-panel__notice">
            <Show when={notice() === "none"}>
              <Mark class="wt-panel__notice-mark" />
            </Show>
            <Show when={notice() !== "loading"}>
              <p>
                {notice() === "none" ? t().none : notice() === "noMatch" ? t().noMatch : words.t.overlay.failed.load}
              </p>
            </Show>
            <Show when={notice() === "error"}>
              <Button variant="quiet" size="overlay" onClick={(e: MouseEvent) => props.onRetry(e)}>
                {words.t.overlay.retry}
              </Button>
            </Show>
          </div>
        )}
      </Show>
      <span class="wt-panel__anchor" ref={props.anchorRef} aria-hidden="true" />
    </section>
  );
}

export type PanelRowProps = {
  /** Kept for focus to come back to the row, from the thread it opened. */
  ref?: (el: HTMLButtonElement) => void;
  /** Its thread is open. */
  current: boolean;
  /** Cannot open now (the comment field is open): pressing does nothing, focus and reading stay. */
  disabled: boolean;
  onOpen: () => void;
  place: { kind: "element" | "text"; text: string };
  date: { text: string; iso: string };
  firstComment: string;
  author: string;
  replies: number;
  /** An open comment whose target is not found on the page (its tag). */
  lost: boolean;
  resolved: boolean;
};

export function PanelRow(props: PanelRowProps) {
  const words = useWords();
  const t = () => words.t.overlay.panel;
  return (
    <li>
      <button
        type="button"
        class={["wt-panel-row", { "wt-panel-row--resolved": props.resolved }]}
        ref={props.ref}
        aria-current={props.current ? "true" : undefined}
        aria-disabled={props.disabled ? "true" : undefined}
        onClick={() => {
          if (!props.disabled) props.onOpen();
        }}
      >
        <span class="wt-panel-row__head">
          <PlaceQuote kind={props.place.kind} text={props.place.text} inline />
          <time class="wt-panel-row__date" datetime={props.date.iso}>
            {props.date.text}
          </time>
        </span>
        <span class="wt-panel-row__text">{props.firstComment}</span>
        <span class="wt-panel-row__foot">
          <span class="wt-panel-row__who">
            <Initial name={props.author} size="row" />
            <span class="wt-panel-row__name">{props.author}</span>
          </span>
          <span class="wt-panel-row__replies">{t().replies(props.replies)}</span>
          <Show when={props.lost}>
            <LostTag />
          </Show>
          <Show when={props.resolved}>
            <span class="wt-panel-row__done">
              <CheckIcon size="small" />
              {t().resolved}
            </span>
          </Show>
        </span>
      </button>
    </li>
  );
}
