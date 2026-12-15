// The four layout frames (design-spec 4.1): P2 印とフォーム (AuthLayout), P3 ヘッダーと紙 (AdminLayout),
// P4 ポップアップ (PopupLayout) and P1 ページに重ねる (Dock, the mark and its menu at the bottom right).

import type { JSX } from "@solidjs/web";
import { productName } from "@wild-thread/i18n";
import { type ParentProps, Show } from "solid-js";
import { Button } from "./button";
import { useWords } from "./context";
import { Mark, Underline } from "./mark";
import { Initial } from "./misc";

/** P2: paper and the large mark on the left, the form on a white side on the right. */
export function AuthLayout(props: ParentProps) {
  return (
    <div class="wt-auth">
      <div class="wt-auth__side">
        <span class="wt-auth__product" translate="no">
          {productName}
        </span>
        <Mark large class="wt-auth__mark" />
      </div>
      <main class="wt-auth__main">
        <div class="wt-auth__body">{props.children}</div>
      </main>
    </div>
  );
}

/** The form's heading: the project's name above (when known), the title, and an optional line under it. */
export function AuthHeading(props: { project?: string; title: JSX.Element; note?: JSX.Element }) {
  return (
    <div class="wt-auth__head">
      <Show when={props.project}>{(project) => <small>{project()}</small>}</Show>
      {/* Focusable, for when the screen changed under the button that had focus (再試行). */}
      <h1 tabindex="-1">{props.title}</h1>
      <Show when={props.note}>{(note) => <p>{note()}</p>}</Show>
    </div>
  );
}

/** A message for the whole form (wrong password, rate limit), read out when it appears. */
export function FormError(props: ParentProps) {
  return (
    <p class="wt-form-error" role="alert">
      {props.children}
    </p>
  );
}

export type AdminLayoutProps = ParentProps<{
  projectName: string;
  current: "comments" | "settings";
  /** Without `settings`, the header has no 設定 (members and guests; design-spec 6.3). */
  hrefs: { comments: string; settings?: string };
  /** The signed-in person (shared) or the local person. */
  user: { name: string };
  /** Shared mode only: the local mode has no sign-in, so no "ログアウト" (design-spec 6.3). */
  onLogout?: () => void;
  /** The last ログアウト failed: the screen stays, and says so beside the button (design-spec 6.7). */
  logoutFailed?: boolean;
  /** `narrow` is the settings' column. */
  width?: "wide" | "narrow";
}>;

/** P3: the shared header over dotted paper. */
export function AdminLayout(props: AdminLayoutProps) {
  const words = useWords();
  const link = (key: "comments" | "settings", href: () => string) => (
    <a href={href()} aria-current={props.current === key ? "page" : undefined}>
      {words.t.admin.header[key]}
      {props.current === key && <Underline />}
    </a>
  );
  return (
    <div class="wt-admin">
      <header class="wt-admin__top">
        <div class="wt-admin__brand">
          <Mark class="wt-admin__mark" />
          <b class="wt-admin__product" translate="no">
            {productName}
          </b>
          <span class="wt-admin__project">{props.projectName}</span>
        </div>
        <nav class="wt-admin__nav">
          {link("comments", () => props.hrefs.comments)}
          <Show when={props.hrefs.settings}>{(href) => link("settings", href)}</Show>
        </nav>
        <div class="wt-admin__me">
          <Initial name={props.user.name} size="admin" plain />
          <span class="wt-admin__name">{props.user.name}</span>
          <Show when={props.onLogout}>
            {(logout) => (
              <>
                <Show when={props.logoutFailed}>
                  <span class="wt-admin__logout-error" role="alert">
                    {words.t.admin.header.logoutFailed}
                  </span>
                </Show>
                <Button variant="quiet" size="inline" onClick={() => logout()()}>
                  {words.t.admin.header.logout}
                </Button>
              </>
            )}
          </Show>
        </div>
      </header>
      <main class={["wt-admin__main", { "wt-admin__main--narrow": props.width === "narrow" }]}>{props.children}</main>
    </div>
  );
}

/** The screen's heading with an optional count beside it ("コメント 未解決 4件"). */
export function AdminTitle(props: { title: string; count?: string; class?: string }) {
  return (
    <div class={["wt-admin__title", props.class]}>
      <h1 tabindex="-1">{props.title}</h1>
      <Show when={props.count}>{(count) => <span class="wt-admin__count">{count()}</span>}</Show>
    </div>
  );
}

/** A white surface on the paper: the comment list, its detail, a settings item. */
export function Surface(props: ParentProps<{ class?: string }>) {
  return <section class={["wt-surface", props.class]}>{props.children}</section>;
}

/** P4: the extension's popup. The browser draws the frame; this is its content. */
export function PopupLayout(props: ParentProps) {
  return (
    <div class="wt-popup">
      <div class="wt-popup__brand">
        <Mark class="wt-popup__mark" />
        <span class="wt-popup__product" translate="no">
          {productName}
        </span>
      </div>
      {props.children}
    </div>
  );
}

/** The connection line at the bottom of the popup (design-spec 6.9). Changes are read out. */
export function PopupStatus(props: { state: "checking" | "connected" | "offline"; project?: string }) {
  const words = useWords();
  return (
    <div class={["wt-popup__status", { "wt-popup__status--offline": props.state === "offline" }]} role="status">
      <Show when={props.state === "connected"}>
        <span class="wt-status-dot" />
      </Show>
      {words.t.popup[props.state]}
      <Show when={props.state === "connected" && props.project}>{(project) => <b>{project()}</b>}</Show>
    </div>
  );
}
