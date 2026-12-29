// P3's settings (design-spec 6.4, docs/mocks/settings.html): one white surface per item, with lines for the site URLs,
// the invite links, the members and the keys for AI agents. The admin (apps/admin) owns the data and the actions.
import type { JSX } from "@solidjs/web";
import { createUniqueId, For, type ParentProps, Show } from "solid-js";
import { useWords } from "./context";

/** An item of the settings: its heading names the surface for screen readers. */
export function SettingsSection(props: ParentProps<{ title: JSX.Element }>) {
  const heading = createUniqueId();
  return (
    <section class="wt-surface wt-settings__card" aria-labelledby={heading}>
      {/* Focusable, for when the button that had focus went with what it removed. */}
      <h2 id={heading} tabindex="-1">
        {props.title}
      </h2>
      {props.children}
    </section>
  );
}

/** A site URL as text, its "*" in ink (design-spec 6.4). */
export function SiteUrlText(props: { url: string; id?: string }) {
  const parts = () => props.url.split("*");
  return (
    <span class="wt-settings__url" id={props.id} translate="no">
      <For each={parts()}>
        {(part, i) => (
          <>
            {i() > 0 && <em class="wt-settings__wild">*</em>}
            {part}
          </>
        )}
      </For>
    </span>
  );
}

export function RoleTag(props: { role: "owner" | "member" | "guest" }) {
  const words = useWords();
  return (
    <span class={["wt-role-tag", { "wt-role-tag--owner": props.role === "owner" }]}>
      {words.t.admin.settings.role[props.role]}
    </span>
  );
}

/** What copying did, beside its button (design-spec 6.4); nothing until then. */
export function CopyResult(props: { ok: boolean | undefined }) {
  const words = useWords();
  const t = () => words.t.admin.settings;
  return (
    <Show when={props.ok !== undefined}>
      <span class={["wt-settings__copied", { "wt-settings__copied--failed": props.ok === false }]}>
        {props.ok ? t().copied : t().copyFailed}
      </span>
    </Show>
  );
}
