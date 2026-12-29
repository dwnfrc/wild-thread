import { createSignal } from "solid-js";
import { useWords } from "./context";
import { LostIcon } from "./icons";

/** 「対象が見つからない」: dotted circle, dotted frame, ink text (design-spec 6.2). */
export function LostTag() {
  const words = useWords();
  return (
    <span class="wt-lost-tag">
      <LostIcon size="tiny" />
      {words.t.overlay.lostTag}
    </span>
  );
}

/** 「AI」 on an agent's reply, whatever name the owner gave its key (design-spec 6.2, 6.3). */
export function AgentTag(props: { size: "overlay" | "admin" }) {
  const words = useWords();
  return (
    <span class={["wt-agent-tag", `wt-agent-tag--${props.size}`]}>
      <span aria-hidden="true">{words.t.common.agentTag}</span>
      <span class="wt-visually-hidden">{words.t.common.agent}</span>
    </span>
  );
}

/**
 * A person's initial in a grey circle, so it is not mistaken for an ink pin (design-spec 4.4). `row` is the comment
 * list's row, `overlay` a thread on a page, `admin` the admin header and a comment's detail.
 */
export function Initial(props: { name: string; size: "row" | "overlay" | "admin"; plain?: boolean }) {
  return (
    <span
      class={["wt-initial", `wt-initial--${props.size}`, { "wt-initial--plain": props.plain === true }]}
      aria-hidden="true"
    >
      {Array.from(props.name)[0] ?? ""}
    </span>
  );
}

/** The count on the mark: white, with ink edge and number (design-spec 4.4). Hidden at 0 (design-spec 6.1). */
export function CountBadge(props: { count: number }) {
  const words = useWords();
  return (
    <>
      {props.count > 0 && (
        <span class="wt-count-badge" aria-hidden="true">
          {new Intl.NumberFormat(words.locale).format(props.count)}
        </span>
      )}
    </>
  );
}

/**
 * Tells screen readers about a post, a reply, a status change or a failure (design-spec 6.10). The same text twice
 * in a row is announced twice: the region is emptied first.
 */
export function createAnnouncer() {
  const [message, setMessage] = createSignal("");
  const announce = (text: string) => {
    setMessage("");
    requestAnimationFrame(() => setMessage(text));
  };
  const Region = () => (
    <div class="wt-visually-hidden" role="status" aria-live="polite">
      {message()}
    </div>
  );
  return { announce, Region };
}
