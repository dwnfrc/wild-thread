// 設定の「AI エージェント」 (design-spec 6.4): the keys agents read and reply with, and the text that tells them how.
import type { AgentKey } from "@wild-thread/contract";
import { agentKeyNameMax } from "@wild-thread/contract/limits";
import { formatDate, formatDateTime } from "@wild-thread/i18n";
import { Button, CopyResult, ResultLine, SettingsSection, TextField, useWords } from "@wild-thread/ui";
import { createSignal, createUniqueId, For, onSettled, Show } from "solid-js";
import { createCopier } from "./copy";

export type AgentKeysProps = {
  /** Newest first. */
  keys: AgentKey[];
  /** Issues a key and adds it to `keys`; null when that failed. It reports the failure itself. */
  onIssue: (name: string) => Promise<{ agentKey: AgentKey; key: string } | null>;
  /** Asks before it removes. */
  onRemove: (agentKey: AgentKey, e: MouseEvent) => void;
  /** Issuing or removing failed. */
  failed: boolean;
  /** The owner starts anew: the last failure is no longer theirs to read. */
  onAttempt: () => void;
  announce: (text: string) => void;
};

export function AgentKeys(props: AgentKeysProps) {
  const words = useWords();
  const t = () => words.t.admin.settings;
  const id = createUniqueId();

  const [name, setName] = createSignal("");
  const [nameError, setNameError] = createSignal<string | null>(null);
  const [issuing, setIssuing] = createSignal(false);
  // The server never tells the key again, so it is only here: until another is issued, this one is removed, or the
  // page is left. Browsers keep a page they leave, and Back would show the key again, even after signing out.
  const [issued, setIssued] = createSignal<{ id: number; key: string } | null>(null);
  onSettled(() => {
    const forget = () => setIssued(null);
    window.addEventListener("pagehide", forget);
    return () => window.removeEventListener("pagehide", forget);
  });
  const shownKey = () => {
    const last = issued();
    return last && props.keys.some((k) => k.id === last.id) ? last.key : null;
  };
  const [usageOpen, setUsageOpen] = createSignal(false);
  // Signing in works from PUBLIC_URL's origin only, so in the shared mode this page's origin is that one.
  const usageText = () => t().agents.usageText(location.origin);

  const copier = createCopier<"key" | "usage">((what, ok) => {
    // Then the text is there to be selected and copied by hand.
    if (!ok && what === "usage") setUsageOpen(true);
    props.announce(ok ? t().copied : t().copyFailed);
  });

  let nameInput: HTMLInputElement | undefined;
  let copyKey: HTMLElement | undefined;

  async function issue() {
    if (issuing()) return;
    props.onAttempt();
    if (name().trim() === "") {
      setNameError(t().agents.nameRequired);
      queueMicrotask(() => nameInput?.focus());
      return;
    }
    setIssuing(true);
    try {
      const answer = await props.onIssue(name());
      if (answer === null) return;
      copier.clear();
      setName("");
      setIssued({ id: answer.agentKey.id, key: answer.key });
      queueMicrotask(() => {
        // Not while the owner has gone on, to a confirmation or another field, before the answer came.
        const active = document.activeElement;
        if (!active || active === document.body || nameInput?.form?.contains(active)) copyKey?.focus();
      });
    } finally {
      setIssuing(false);
    }
  }

  const issuedOn = (key: AgentKey) => t().agents.issuedOn(formatDate(words.locale, new Date(key.createdAt)));
  const used = (key: AgentKey) =>
    key.lastUsedAt === null
      ? t().agents.neverUsed
      : t().agents.lastUsed(formatDateTime(words.locale, new Date(key.lastUsedAt)));

  return (
    <SettingsSection title={t().agents.title}>
      <Show when={shownKey()}>
        {(key) => (
          <fieldset class="wt-settings__issued" aria-label={t().agents.issuedKey}>
            <p class="wt-settings__once" id={`${id}-once`}>
              {t().agents.shownOnce}
            </p>
            <div class="wt-settings__paste-head">
              <h3>
                <span id={`${id}-key`}>{t().agents.key}</span>
                {t().agents.keyNote}
              </h3>
              <CopyResult ok={copier.result("key")} />
              <Button
                id={`${id}-key-copy`}
                size="settings"
                ref={(el: HTMLElement) => {
                  copyKey = el;
                }}
                aria-labelledby={`${id}-key-copy ${id}-key`}
                aria-describedby={`${id}-once`}
                onClick={() => void copier.copy("key", key())}
              >
                {t().copy}
              </Button>
            </div>
            <p class="wt-settings__paste-text" translate="no">
              {key()}
            </p>
          </fieldset>
        )}
      </Show>
      <Show when={props.keys.length > 0} fallback={<p class="wt-settings__none">{t().agents.none}</p>}>
        <ul class="wt-settings__lines wt-settings__agents">
          <For each={props.keys} keyed={(key) => key.id}>
            {(key) => {
              const label = () => `wt-agent-key-${key().id}`;
              return (
                <li>
                  <b id={label()} translate="no">
                    {key().name}
                  </b>
                  <span class="wt-settings__used">
                    <span id={`${label()}-issued`}>{issuedOn(key())}</span>
                    <span>{used(key())}</span>
                  </span>
                  <Button
                    id={`${label()}-remove`}
                    variant="quiet"
                    size="settings"
                    aria-labelledby={`${label()}-remove ${label()} ${label()}-issued`}
                    onClick={(e) => props.onRemove(key(), e)}
                  >
                    {t().remove}
                  </Button>
                </li>
              );
            }}
          </For>
        </ul>
      </Show>
      <form
        class="wt-settings__row"
        novalidate
        onSubmit={(e) => {
          e.preventDefault();
          void issue();
        }}
      >
        <TextField
          name="agentName"
          autocomplete="off"
          spellcheck={false}
          label={t().agents.name}
          labelHidden
          placeholder={t().agents.name}
          value={name()}
          onChange={(value) => {
            setName(value);
            setNameError(null);
          }}
          maxLength={agentKeyNameMax}
          error={nameError() ?? undefined}
          ref={(el) => {
            nameInput = el;
          }}
        />
        <Button size="settings" type="submit" aria-disabled={issuing()} aria-busy={issuing()}>
          {t().agents.issue}
        </Button>
      </form>
      <ResultLine text={props.failed ? t().saveFailed : ""} tone="error" />
      <Show when={props.keys.length > 0}>
        <div class="wt-settings__usage">
          <div class="wt-settings__paste-head">
            <h3>
              <span id={`${id}-usage`}>{t().agents.usage}</span>
              {t().agents.usageNote}
            </h3>
            <CopyResult ok={copier.result("usage")} />
            <Button
              id={`${id}-usage-show`}
              variant="quiet"
              size="settings"
              aria-expanded={usageOpen() ? "true" : "false"}
              aria-controls={`${id}-usage-text`}
              aria-labelledby={`${id}-usage-show ${id}-usage`}
              onClick={() => setUsageOpen((open) => !open)}
            >
              {usageOpen() ? t().agents.hide : t().agents.show}
            </Button>
            <Button
              id={`${id}-usage-copy`}
              size="settings"
              aria-labelledby={`${id}-usage-copy ${id}-usage`}
              onClick={() => void copier.copy("usage", usageText())}
            >
              {t().copy}
            </Button>
          </div>
          <pre class="wt-settings__paste-text" id={`${id}-usage-text`} translate="no" hidden={!usageOpen()}>
            {usageText()}
          </pre>
        </div>
      </Show>
    </SettingsSection>
  );
}
