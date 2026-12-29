// P3's comment list (design-spec 6.3, docs/mocks/comment-list.html): the rows on the left, the comment on the right,
// and the surfaces that stand in for them while loading, when there is nothing and when loading failed. The admin
// (apps/admin) owns the data and the actions; these only draw.
import type { JSX } from "@solidjs/web";
import { createSignal, createUniqueId, For, type ParentProps, Show } from "solid-js";
import { Button } from "./button";
import { useWords } from "./context";
import { CheckIcon } from "./icons";
import { Mark } from "./mark";
import { AgentTag, Initial, LostTag } from "./misc";
import { PlaceQuote } from "./window";

/**
 * A screenshot, captured at twice the page's pixels (ADR-011) and marked 2x. Its frame has a fixed size, so the image
 * needs no width and height of its own to keep the layout still while it loads. A missing file leaves the frame
 * empty instead of a broken image; the failure belongs to that file, not to the frame, which shows other comments.
 */
function Shot(props: { src: string; alt?: string; lazy?: boolean }) {
  const [failed, setFailed] = createSignal<string | null>(null);
  return (
    <Show when={failed() !== props.src}>
      <img
        src={props.src}
        srcset={`${props.src} 2x`}
        alt={props.alt ?? ""}
        loading={props.lazy ? "lazy" : undefined}
        onError={() => setFailed(props.src)}
      />
    </Show>
  );
}

/** The list and the comment side by side; on a phone only one of them is given (design-spec 6.3). */
export function Inbox(props: ParentProps) {
  return <div class="wt-inbox">{props.children}</div>;
}

export function InboxList(props: ParentProps) {
  return <ul class="wt-inbox__list wt-surface">{props.children}</ul>;
}

export type InboxRowProps = {
  /** The link's id, so focus can come back to the row after its comment was open on a phone. */
  id: string;
  /** The row is a link to the comment, so it can be opened with the keyboard and in a new tab (design-spec 6.10). */
  href: string;
  current: boolean;
  onOpen: () => void;
  /** The screenshot's URL, or null for an empty frame. */
  shot: string | null;
  path: string;
  lost: boolean;
  date: { text: string; iso: string };
  firstComment: string;
  author: string;
  replies: number;
};

export function InboxRow(props: InboxRowProps) {
  const words = useWords();
  return (
    <li>
      <a
        class="wt-row"
        id={props.id}
        href={props.href}
        aria-current={props.current ? "true" : undefined}
        onClick={(e: MouseEvent) => {
          // A plain click opens the comment here; with a modifier key the browser opens the link as usual.
          if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          props.onOpen();
        }}
      >
        <span class="wt-row__shot" aria-hidden="true">
          <Show when={props.shot}>{(src) => <Shot src={src()} lazy />}</Show>
        </span>
        <span class="wt-row__body">
          <span class="wt-row__head">
            <span class="wt-row__path" translate="no">
              {props.path}
            </span>
            <Show when={props.lost}>
              <LostTag />
            </Show>
            <time class="wt-row__date" datetime={props.date.iso}>
              {props.date.text}
            </time>
          </span>
          <span class="wt-row__text">{props.firstComment}</span>
          <span class="wt-row__foot">
            <span class="wt-who">
              <Initial name={props.author} size="row" />
              <span class="wt-who__name">{props.author}</span>
            </span>
            <span class="wt-who">{words.t.admin.list.replies(props.replies)}</span>
          </span>
        </span>
      </a>
    </li>
  );
}

export type ThreadDetailProps = {
  path: string;
  status: "open" | "resolved";
  lost: boolean;
  /** 「加藤が 12/04 に解決」, for a resolved comment. */
  resolvedBy?: string;
  /** The buttons at the right of the heading (解決, ページで開く, ⋯). */
  actions: JSX.Element;
  /** A failure beside the heading (変更できませんでした, 削除できませんでした). */
  message?: string;
  place: { kind: "element" | "text"; text: string };
  shot: string | null;
  comments: { id: string; name: string; byAgent?: boolean; time: { text: string; iso: string }; body: string }[];
};

export function ThreadDetail(props: ThreadDetailProps) {
  const words = useWords();
  const t = () => words.t.admin.detail;
  const heading = createUniqueId();
  return (
    <section class="wt-detail wt-surface" aria-labelledby={heading}>
      <div class="wt-detail__head">
        {/* Focus can be sent here when the comment opens on its own (a phone) or the button that was pressed goes. */}
        <h2 class="wt-detail__path" id={heading} translate="no" tabindex="-1">
          {props.path}
        </h2>
        <Show
          when={props.status === "open"}
          fallback={
            <span class="wt-state wt-state--done">
              <CheckIcon size="small" />
              {t().resolved}
            </span>
          }
        >
          <span class="wt-state">
            <span class="wt-status-dot" />
            {t().open}
          </span>
        </Show>
        <Show when={props.lost}>
          <LostTag />
        </Show>
        <Show when={props.resolvedBy}>{(by) => <span class="wt-detail__resolved-by">{by()}</span>}</Show>
        <ResultLine text={props.message ?? ""} tone="error" />
        <span class="wt-detail__spacer" />
        <div class="wt-detail__actions">{props.actions}</div>
      </div>
      <PlaceQuote kind={props.place.kind} text={props.place.text} size="admin" />
      <Show when={props.shot}>
        {(src) => (
          <figure class="wt-detail__shot">
            <Shot src={src()} alt={t().screenshot} />
          </figure>
        )}
      </Show>
      <ol class="wt-detail__comments">
        <For each={props.comments}>
          {(comment) => (
            <li>
              <Initial name={comment.name} size="admin" />
              <div>
                <div class="wt-detail__meta">
                  <b class={comment.byAgent ? "wt-detail__name--agent" : undefined}>{comment.name}</b>
                  <Show when={comment.byAgent}>
                    <AgentTag size="admin" />
                  </Show>
                  <time datetime={comment.time.iso}>{comment.time.text}</time>
                </div>
                <p class="wt-detail__body">{comment.body}</p>
              </div>
            </li>
          )}
        </For>
      </ol>
    </section>
  );
}

/**
 * The surface in place of the list and the comment: `loading` is empty and busy (design-spec 6.3), `none` shows the
 * pale mark, `noMatch` a line, `error` a line and 再試行.
 */
export function InboxNotice(props: {
  kind: "loading" | "none" | "noMatch" | "error";
  onRetry?: () => void;
  retrying?: boolean;
}) {
  const words = useWords();
  const t = () => words.t.admin.empty;
  // Focusable, so focus can come here when what had it is gone (the last comment resolved or deleted).
  return (
    <div class="wt-inbox__notice wt-surface" aria-busy={props.kind === "loading" ? "true" : undefined} tabindex="-1">
      <Show when={props.kind === "none"}>
        <Mark class="wt-inbox__notice-mark" />
      </Show>
      <Show when={props.kind !== "loading"}>
        <b>{props.kind === "none" ? t().none : props.kind === "noMatch" ? t().noMatch : t().loadFailed}</b>
      </Show>
      <Show when={props.kind === "error"}>
        <Button
          size="admin"
          aria-disabled={props.retrying}
          aria-busy={props.retrying}
          onClick={() => props.onRetry?.()}
        >
          {t().retry}
        </Button>
      </Show>
    </div>
  );
}

/**
 * The outcome of an action, beside it (design-spec 6.3). Keep it in place with an empty text when there is nothing to
 * say: a live region reads out what changes in it, not one that appears together with its text.
 */
export function ResultLine(props: { text: string; tone: "done" | "error"; class?: string }) {
  return (
    <p class={["wt-result", `wt-result--${props.tone}`, props.class]} role="status">
      {props.text}
    </p>
  );
}
