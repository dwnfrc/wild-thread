// 拡張機能の設定 (design-spec 6.9): the server's URL, 保存, and the connection to it. The background checks and keeps
// the server; the popup only shows what it says.
import { Button, PopupLayout, PopupStatus, TextField, useWords } from "@wild-thread/ui";
import { createSignal, onSettled, Show } from "solid-js";
import type { Connection, Send } from "./messages";
import { serverOrigin } from "./server-url";

type Status = { state: "checking" } | { state: "connected"; project: string | null } | { state: "offline" };

function statusOf(connection: Connection): Status | null {
  if (connection.state === "none") return null;
  if (connection.state !== "connected") return { state: "offline" };
  // Before はじめる, 接続中 alone (design-spec 6.9).
  return { state: "connected", project: connection.needsSetup ? null : connection.projectName };
}

export type PopupProps = {
  send: Send;
  /** The saved server, read before the popup is drawn so that it opens as it will stay (main.tsx). */
  saved: string | null;
};

export function Popup(props: PopupProps) {
  const words = useWords();
  const t = () => words.t.popup;
  const [value, setValue] = createSignal(() => props.saved ?? "");
  const [fieldError, setFieldError] = createSignal<string | null>(null);
  // A saved server is checked again as soon as the popup opens.
  const [status, setStatus] = createSignal((): Status | null => (props.saved === null ? null : { state: "checking" }));
  let form: HTMLFormElement | undefined;
  // A save made while the first check is on its way wins over that check's answer.
  let run = 0;

  async function follow(ask: () => Promise<Connection>) {
    const mine = ++run;
    setStatus({ state: "checking" });
    let next: Status | null;
    try {
      next = statusOf(await ask());
    } catch (error) {
      console.warn("[wild-thread] the background did not answer", error);
      next = { state: "offline" };
    }
    if (mine === run) setStatus(next);
  }

  function save() {
    const server = serverOrigin(value());
    if (server === null) {
      setFieldError(t().badUrl);
      queueMicrotask(() => form?.querySelector("input")?.focus());
      return;
    }
    setFieldError(null);
    setValue(server);
    void follow(() => props.send({ kind: "connect", server }));
  }

  onSettled(() => {
    if (props.saved !== null) void follow(() => props.send({ kind: "check" }));
  });

  return (
    <PopupLayout>
      <form
        ref={form}
        class="wt-popup__form"
        novalidate
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <TextField
          size="popup"
          name="server-url"
          type="url"
          autocomplete="off"
          spellcheck={false}
          label={t().serverUrl}
          value={value()}
          onChange={(next) => {
            setValue(next);
            setFieldError(null);
          }}
          error={fieldError() ?? undefined}
        />
        <Button variant="primary" size="popup" type="submit">
          {t().save}
        </Button>
      </form>
      <Show when={status()}>
        {(current) => (
          <PopupStatus
            state={current().state}
            project={(() => {
              const s = current();
              return s.state === "connected" ? (s.project ?? undefined) : undefined;
            })()}
          />
        )}
      </Show>
    </PopupLayout>
  );
}
