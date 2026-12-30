// What the windows on a page hold (design-spec 6.1 コメントの入力, 6.2 スレッド; docs/mocks/overlay.html). They only
// draw; the state and the calls to the server live in app.tsx.

import type { Anchor, Thread } from "@wild-thread/contract";
import { commentBodyMax } from "@wild-thread/contract/limits";
import { formatDate, formatDateTime } from "@wild-thread/i18n";
import {
  AgentTag,
  Button,
  CheckIcon,
  Initial,
  LostTag,
  PlaceQuote,
  TextArea,
  useWords,
  WindowHeader,
} from "@wild-thread/ui";
import { For, Show } from "solid-js";

export type ComposeProps = {
  anchor: Anchor;
  body: string;
  sending: boolean;
  failed: boolean;
  quoteId: string;
  onBody: (body: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
};

export function ComposeForm(props: ComposeProps) {
  const words = useWords();
  const t = () => words.t.overlay.compose;
  return (
    <form
      class="wt-window__form"
      onSubmit={(e) => {
        e.preventDefault();
        props.onSubmit();
      }}
    >
      <PlaceQuote id={props.quoteId} kind={props.anchor.kind} text={props.anchor.text} />
      <TextArea
        name="body"
        label={t().field}
        rows={2}
        maxLength={commentBodyMax}
        value={props.body}
        onChange={props.onBody}
      />
      <Show when={props.failed}>
        <p class="wt-window__error">{words.t.overlay.failed.comment}</p>
      </Show>
      <div class="wt-window__actions">
        <span class="wt-window__spacer" />
        <Button variant="quiet" size="overlay" onClick={() => props.onCancel()}>
          {t().cancel}
        </Button>
        <Button
          variant="primary"
          size="overlay"
          type="submit"
          disabled={props.body.trim() === ""}
          aria-disabled={props.sending}
        >
          {t().submit}
        </Button>
      </div>
    </form>
  );
}

export type ThreadViewProps = {
  thread: Thread;
  /** The target was not found on the page: the window says so and shows the screenshot. */
  lost: boolean;
  /** The screenshot's object URL and its size as shown (half its pixels), once fetched. */
  screenshot: { src: string; width: number; height: number } | null;
  canChangeStatus: boolean;
  reply: string;
  replying: boolean;
  replyFailed: boolean;
  changing: boolean;
  changeFailed: boolean;
  quoteId: string;
  /** 前へ／次へ between comments whose target is not found; absent when there is only one. */
  nav?: { previous: (() => void) | null; next: (() => void) | null };
  onClose: () => void;
  onReply: (body: string) => void;
  onSubmitReply: () => void;
  onResolve: () => void;
  onReopen: () => void;
};

export function ThreadView(props: ThreadViewProps) {
  const words = useWords();
  const t = () => words.t.overlay.thread;
  const resolved = () => props.thread.status === "resolved";
  return (
    <>
      <WindowHeader
        onClose={props.onClose}
        trail={
          <Show when={props.nav}>
            {(nav) => (
              <div class="wt-window__nav">
                {/* aria-disabled, not disabled: at an end the pressed button keeps focus (design-spec 6.2). */}
                <Button
                  variant="quiet"
                  size="overlay"
                  aria-disabled={!nav().previous}
                  onClick={() => nav().previous?.()}
                >
                  {t().previous}
                </Button>
                <Button variant="quiet" size="overlay" aria-disabled={!nav().next} onClick={() => nav().next?.()}>
                  {t().next}
                </Button>
              </div>
            )}
          </Show>
        }
      >
        <Show when={resolved() && props.thread.resolvedBy}>
          {(by) => (
            <p class="wt-resolved-note">
              <CheckIcon size="small" />
              {t().resolved}
              <span>
                {t().resolvedBy(
                  by().name,
                  formatDate(words.locale, new Date(props.thread.resolvedAt ?? props.thread.updatedAt)),
                )}
              </span>
            </p>
          )}
        </Show>
        <Show when={props.lost}>
          <LostTag />
        </Show>
        <PlaceQuote id={props.quoteId} kind={props.thread.anchor.kind} text={props.thread.anchor.text} />
      </WindowHeader>
      <Show when={props.lost && props.screenshot}>
        {(shot) => (
          <figure class="wt-shot">
            {/* Captured at twice the page's pixels (screenshot.ts), so shown at half its pixel size. The size is given
                so that the window does not grow under the reader once the image arrives. */}
            <img
              src={shot().src}
              srcset={`${shot().src} 2x`}
              width={shot().width}
              height={shot().height}
              alt={t().screenshot}
            />
          </figure>
        )}
      </Show>
      <ol class="wt-comments">
        <For each={props.thread.comments}>
          {(comment) => (
            <li class="wt-comment">
              <Initial name={comment.authorName} size="overlay" />
              <div>
                <p class="wt-comment__meta">
                  <span class="wt-comment__name">{comment.authorName}</span>
                  <Show when={comment.byAgent}>
                    <AgentTag size="overlay" />
                  </Show>
                  <time class="wt-comment__time" datetime={comment.createdAt}>
                    {formatDateTime(words.locale, new Date(comment.createdAt))}
                  </time>
                </p>
                <p class="wt-comment__body">{comment.body}</p>
              </div>
            </li>
          )}
        </For>
      </ol>
      <form
        class="wt-window__form"
        onSubmit={(e) => {
          e.preventDefault();
          props.onSubmitReply();
        }}
      >
        <TextArea
          name="body"
          label={t().field}
          placeholder={t().field}
          maxLength={commentBodyMax}
          value={props.reply}
          onChange={props.onReply}
        />
        <Show when={props.replyFailed}>
          <p class="wt-window__error">{words.t.overlay.failed.reply}</p>
        </Show>
        <Show when={props.changeFailed}>
          <p class="wt-window__error">{words.t.overlay.failed.change}</p>
        </Show>
        <div class="wt-window__actions">
          <Show when={props.canChangeStatus}>
            {/* One button whose label and action follow the state, so focus stays on it after the change. */}
            <Button
              variant="quiet"
              size="overlay"
              aria-disabled={props.changing}
              onClick={() => (resolved() ? props.onReopen() : props.onResolve())}
            >
              <Show when={!resolved()}>
                <CheckIcon size="small" />
              </Show>
              {resolved() ? t().reopen : t().resolve}
            </Button>
          </Show>
          <span class="wt-window__spacer" />
          <Button
            variant="primary"
            size="overlay"
            type="submit"
            disabled={props.reply.trim() === ""}
            aria-disabled={props.replying}
          >
            {t().reply}
          </Button>
        </div>
      </form>
    </>
  );
}

/** A window that has only a state to show: the comment was deleted, or it could not be loaded. */
export function ThreadState(props: {
  kind: "deleted" | "failed";
  retrying: boolean;
  /** The message names the window. */
  labelId: string;
  onClose: () => void;
  onRetry: () => void;
}) {
  const words = useWords();
  return (
    <>
      <WindowHeader onClose={props.onClose} />
      <Show
        when={props.kind === "failed"}
        fallback={
          <p class="wt-window__state" id={props.labelId}>
            {words.t.overlay.thread.deleted}
          </p>
        }
      >
        <div class="wt-window__state wt-window__state--error">
          <p id={props.labelId}>{words.t.overlay.failed.load}</p>
          <Button
            variant="quiet"
            size="overlay"
            aria-describedby={props.labelId}
            aria-disabled={props.retrying}
            aria-busy={props.retrying}
            onClick={() => props.onRetry()}
          >
            {words.t.overlay.retry}
          </Button>
        </div>
      </Show>
    </>
  );
}
