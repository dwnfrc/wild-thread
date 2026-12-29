// 設定 (design-spec 6.4): the project's name, its site URLs, the invite links, the members and the keys for AI agents.
// The owner's only; the local mode shows the name and the site URLs (ADR-024).
import type { AgentKey } from "@wild-thread/contract";
import { projectNameMax, urlMax } from "@wild-thread/contract/limits";
import { formatDate } from "@wild-thread/i18n";
import {
  AdminTitle,
  Button,
  ConfirmDialog,
  CopyResult,
  createAnnouncer,
  InboxNotice,
  Initial,
  ResultLine,
  RoleTag,
  SettingsSection,
  SiteUrlText,
  TextField,
  useWords,
} from "@wild-thread/ui";
import { createSignal, For, onSettled, Show } from "solid-js";
import { AgentKeys } from "./AgentKeys";
import { type Api, isSignedOutError, logError, reasonOf } from "./api";
import { createCopier } from "./copy";

type Project = {
  name: string;
  urls: { id: number; url: string }[];
  invites: { role: "member" | "guest"; url: string }[];
  members: { id: string; name: string; email: string; role: "owner" | "member" | "guest" }[];
  agentKeys: AgentKey[];
};

/** Asked before it is done (design-spec 6.4); the local mode removes site URLs without asking. */
type Confirmation =
  | { kind: "url"; id: number; url: string }
  | { kind: "member"; id: string; name: string }
  | { kind: "reissue"; role: "member" | "guest" }
  | { kind: "agentKey"; agentKey: AgentKey };

export type SettingsProps = {
  api: Api;
  mode: "shared" | "local";
  onSignedOut: () => void;
  /** The header's project name and the comment list's 開く環境 follow what changed here. */
  onProjectChange: (change: { name?: string; siteUrls?: string[] }) => void;
};

/** Focus goes to the field whose error says what to fix, once the error is on the screen. */
const focusField = (name: string) =>
  queueMicrotask(() => document.querySelector<HTMLInputElement>(`.wt-settings__card input[name="${name}"]`)?.focus());

export function Settings(props: SettingsProps) {
  const words = useWords();
  const t = () => words.t.admin.settings;
  const { announce, Region } = createAnnouncer();
  const shared = () => props.mode === "shared";

  const [project, setProject] = createSignal<Project | null>(null);
  const [loadFailed, setLoadFailed] = createSignal(false);
  const [retrying, setRetrying] = createSignal(false);

  /** A call failed: signed out goes to the sign-in, anything else is logged for the screen to say 保存できませんでした. */
  const failed = (what: string, error: unknown) => {
    if (isSignedOutError(error)) {
      props.onSignedOut();
      return true;
    }
    logError(what, error);
    return false;
  };

  /**
   * An action's own answer updates the screen, so what is shown is what the server did even if asking again would
   * fail (a reissued link must not leave the old one on the line). Site URLs also go to the comment list.
   */
  function change(update: (current: Project) => Project) {
    const current = project();
    if (current === null) return;
    const next = update(current);
    setProject(next);
    if (next.urls !== current.urls) props.onProjectChange({ siteUrls: next.urls.map((u) => u.url) });
  }

  async function load(): Promise<boolean> {
    try {
      const answer = await props.api.project.get();
      setProject(answer);
      setName(answer.name);
      setLoadFailed(false);
      props.onProjectChange({ siteUrls: answer.urls.map((u) => u.url) });
      return true;
    } catch (error) {
      if (failed("could not load the settings", error)) return false;
      setLoadFailed(true);
      announce(words.t.admin.empty.loadFailed);
      return false;
    }
  }

  async function retry() {
    if (retrying()) return;
    setRetrying(true);
    try {
      await load();
    } finally {
      setRetrying(false);
    }
    // 再試行 is gone once the items are back: focus goes to the first field.
    if (document.activeElement === document.body)
      document.querySelector<HTMLElement>(".wt-settings__card input")?.focus();
  }

  const [name, setName] = createSignal("");
  const [nameError, setNameError] = createSignal<string | null>(null);
  const [nameFailed, setNameFailed] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  async function saveName() {
    if (saving()) return;
    setNameFailed(false);
    if (name().trim() === "") {
      setNameError(t().projectNameRequired);
      return focusField("projectName");
    }
    setNameError(null);
    setSaving(true);
    try {
      const saved = await props.api.project.rename({ name: name() });
      setName(saved.name);
      change((p) => ({ ...p, name: saved.name }));
      props.onProjectChange({ name: saved.name });
      // The header shows the new name; nothing else on the screen changes (design-spec 6.4).
      announce(t().saved);
    } catch (error) {
      if (!failed("could not rename the project", error)) setNameFailed(true);
    } finally {
      setSaving(false);
    }
  }

  const [newUrl, setNewUrl] = createSignal("");
  const [urlError, setUrlError] = createSignal<string | null>(null);
  const [urlsFailed, setUrlsFailed] = createSignal(false);
  const [adding, setAdding] = createSignal(false);
  async function addUrl() {
    if (adding()) return;
    setUrlsFailed(false);
    setAdding(true);
    try {
      const site = await props.api.project.addUrl({ url: newUrl() });
      setNewUrl("");
      setUrlError(null);
      change((p) => ({ ...p, urls: [...p.urls, site] }));
    } catch (error) {
      const reason = reasonOf(error);
      const fieldError =
        reason === "INVALID_URL" || reason === "VALIDATION"
          ? t().badUrl
          : reason === "DUPLICATE_URL"
            ? t().duplicateUrl
            : null;
      if (fieldError !== null) {
        setUrlError(fieldError);
        focusField("url");
      } else if (!failed("could not add the site URL", error)) setUrlsFailed(true);
    } finally {
      setAdding(false);
    }
  }

  const [invitesFailed, setInvitesFailed] = createSignal(false);
  // Copying failed: the line then shows the whole link, to be copied by hand (design-spec 6.4).
  const copier = createCopier<"member" | "guest">((_role, ok) => announce(ok ? t().copied : t().copyFailed));

  const [membersFailed, setMembersFailed] = createSignal(false);

  const [agentsFailed, setAgentsFailed] = createSignal(false);
  async function issueAgentKey(agentName: string) {
    try {
      const answer = await props.api.project.issueAgentKey({ name: agentName });
      change((p) => ({ ...p, agentKeys: [answer.agentKey, ...p.agentKeys] }));
      return answer;
    } catch (error) {
      failed("could not issue the agent's key", error);
      setAgentsFailed(true);
      return null;
    }
  }

  const [confirming, setConfirming] = createSignal<Confirmation | null>(null);
  const [busy, setBusy] = createSignal(false);
  // The button that asked, and the item's heading for when that button goes with what was removed.
  let opener: HTMLElement | undefined;
  let fallback: HTMLElement | undefined;
  const ask = (confirmation: Confirmation, e: MouseEvent) => {
    opener = e.currentTarget as HTMLElement;
    fallback = opener.closest("section")?.querySelector<HTMLElement>("h2") ?? undefined;
    setConfirming(confirmation);
  };
  const returnFocus = () => (opener?.isConnected ? opener : fallback);

  async function run(confirmation: Confirmation) {
    setUrlsFailed(false);
    setInvitesFailed(false);
    setMembersFailed(false);
    setAgentsFailed(false);
    try {
      if (confirmation.kind === "url") {
        await props.api.project.removeUrl({ id: confirmation.id });
        change((p) => ({ ...p, urls: p.urls.filter((u) => u.id !== confirmation.id) }));
        announce(words.t.admin.announce.deleted);
      } else if (confirmation.kind === "member") {
        await props.api.project.removeMember({ userId: confirmation.id });
        change((p) => ({ ...p, members: p.members.filter((m) => m.id !== confirmation.id) }));
        announce(words.t.admin.announce.deleted);
      } else if (confirmation.kind === "agentKey") {
        const { id } = confirmation.agentKey;
        await props.api.project.removeAgentKey({ id });
        change((p) => ({ ...p, agentKeys: p.agentKeys.filter((k) => k.id !== id) }));
        announce(words.t.admin.announce.deleted);
      } else {
        const fresh = await props.api.project.reissueInvite({ role: confirmation.role });
        // What was copied is the old link now: its 「コピーしました」 must not sit beside the new one.
        copier.clear();
        change((p) => ({ ...p, invites: p.invites.map((i) => (i.role === fresh.role ? fresh : i)) }));
      }
    } catch (error) {
      if (failed("could not change the settings", error)) return;
      if (confirmation.kind === "url") setUrlsFailed(true);
      else if (confirmation.kind === "member") setMembersFailed(true);
      else if (confirmation.kind === "agentKey") setAgentsFailed(true);
      else setInvitesFailed(true);
    }
  }

  async function confirm() {
    const confirmation = confirming();
    if (confirmation === null || busy()) return;
    setBusy(true);
    try {
      await run(confirmation);
    } finally {
      setBusy(false);
      setConfirming(null);
    }
  }

  /** The local mode's 削除: no confirmation (it only leaves the 開く環境; pages of this PC still show wild-thread). */
  const [removing, setRemoving] = createSignal<number | null>(null);
  async function removeLocally(id: number, e: MouseEvent) {
    if (removing() !== null) return;
    const heading = (e.currentTarget as HTMLElement).closest("section")?.querySelector<HTMLElement>("h2");
    setRemoving(id);
    try {
      await run({ kind: "url", id, url: "" });
    } finally {
      setRemoving(null);
    }
    if (document.activeElement === document.body) heading?.focus();
  }

  const dialog = () => {
    const c = confirming();
    if (c === null) return null;
    if (c.kind === "url") {
      const [before, after] = t().removeSiteUrl.title;
      return {
        title: (
          <>
            {before}
            <span translate="no">{c.url}</span>
            {after}
          </>
        ),
        body: t().removeSiteUrl.body,
        confirm: t().remove,
      };
    }
    if (c.kind === "member") {
      return { title: t().removeMember.title(c.name), body: t().removeMember.body(c.name), confirm: t().remove };
    }
    if (c.kind === "agentKey") {
      const date = formatDate(words.locale, new Date(c.agentKey.createdAt));
      const { title, body } = t().agents.removeKey;
      return { title: title(c.agentKey.name), body: body(date), confirm: t().remove };
    }
    return { title: t().reissueLink.title(c.role), body: t().reissueLink.body, confirm: t().reissue };
  };

  onSettled(() => {
    void load();
  });

  const roleLabel = (role: "member" | "guest") => (role === "member" ? t().memberLink : t().guestLink);

  return (
    <>
      <AdminTitle title={words.t.admin.title.settings} class="wt-settings__title" />
      <Show
        when={project()}
        fallback={
          <InboxNotice kind={loadFailed() ? "error" : "loading"} onRetry={() => void retry()} retrying={retrying()} />
        }
      >
        {(data) => (
          <>
            <SettingsSection title={t().projectName}>
              <form
                class="wt-settings__row"
                novalidate
                onSubmit={(e) => {
                  e.preventDefault();
                  void saveName();
                }}
              >
                <TextField
                  name="projectName"
                  autocomplete="off"
                  label={t().projectName}
                  labelHidden
                  value={name()}
                  onChange={(value) => {
                    setName(value);
                    setNameError(null);
                  }}
                  maxLength={projectNameMax}
                  error={nameError() ?? undefined}
                />
                <Button size="settings" type="submit" aria-disabled={saving()} aria-busy={saving()}>
                  {t().save}
                </Button>
              </form>
              <ResultLine text={nameFailed() ? t().saveFailed : ""} tone="error" />
            </SettingsSection>

            <SettingsSection title={t().siteUrls}>
              <Show when={data().urls.length > 0} fallback={<p class="wt-settings__none">{t().noSiteUrls}</p>}>
                <ul class="wt-settings__lines">
                  <For each={data().urls} keyed={(site) => site.id}>
                    {(site) => {
                      const id = () => `wt-site-url-${site().id}`;
                      return (
                        <li>
                          <SiteUrlText url={site().url} id={id()} />
                          <Button
                            id={`${id()}-remove`}
                            variant="quiet"
                            size="settings"
                            aria-labelledby={`${id()}-remove ${id()}`}
                            aria-busy={removing() === site().id}
                            onClick={(e) =>
                              shared()
                                ? ask({ kind: "url", id: site().id, url: site().url }, e)
                                : void removeLocally(site().id, e)
                            }
                          >
                            {t().remove}
                          </Button>
                        </li>
                      );
                    }}
                  </For>
                </ul>
              </Show>
              <Show when={shared()}>
                <form
                  class="wt-settings__row"
                  novalidate
                  onSubmit={(e) => {
                    e.preventDefault();
                    void addUrl();
                  }}
                >
                  <TextField
                    name="url"
                    type="url"
                    autocomplete="off"
                    label={t().newUrl}
                    labelHidden
                    placeholder="https://"
                    value={newUrl()}
                    onChange={(value) => {
                      setNewUrl(value);
                      setUrlError(null);
                    }}
                    maxLength={urlMax}
                    error={urlError() ?? undefined}
                  />
                  <Button size="settings" type="submit" aria-disabled={adding()} aria-busy={adding()}>
                    {t().add}
                  </Button>
                </form>
              </Show>
              <ResultLine text={urlsFailed() ? t().saveFailed : ""} tone="error" />
            </SettingsSection>

            <Show when={shared()}>
              <SettingsSection title={t().inviteLinks}>
                <ul class="wt-settings__lines wt-settings__invites">
                  <For each={data().invites} keyed={(invite) => invite.role}>
                    {(invite) => {
                      const label = () => `wt-invite-${invite().role}`;
                      const result = () => copier.result(invite().role);
                      return (
                        <li>
                          <span class="wt-settings__role" id={label()}>
                            {roleLabel(invite().role)}
                          </span>
                          <span
                            class={["wt-settings__link", { "wt-settings__link--whole": result() === false }]}
                            translate="no"
                          >
                            {invite().url}
                          </span>
                          <CopyResult ok={result()} />
                          <Button
                            id={`${label()}-copy`}
                            size="settings"
                            aria-labelledby={`${label()}-copy ${label()}`}
                            onClick={() => void copier.copy(invite().role, invite().url)}
                          >
                            {t().copy}
                          </Button>
                          <Button
                            id={`${label()}-reissue`}
                            variant="quiet"
                            size="settings"
                            aria-labelledby={`${label()}-reissue ${label()}`}
                            onClick={(e) => ask({ kind: "reissue", role: invite().role }, e)}
                          >
                            {t().reissue}
                          </Button>
                        </li>
                      );
                    }}
                  </For>
                </ul>
                <ResultLine text={invitesFailed() ? t().saveFailed : ""} tone="error" />
              </SettingsSection>

              <SettingsSection title={t().members}>
                <ul class="wt-settings__lines wt-settings__members">
                  <For each={data().members} keyed={(member) => member.id}>
                    {(member) => {
                      const label = () => `wt-member-${member().id}`;
                      return (
                        <li>
                          <span class="wt-settings__person">
                            <Initial name={member().name} size="admin" plain />
                            <b id={label()}>{member().name}</b>
                            <small id={`${label()}-email`} translate="no">
                              {member().email}
                            </small>
                          </span>
                          <RoleTag role={member().role} />
                          <Show when={member().role !== "owner"}>
                            <Button
                              id={`${label()}-remove`}
                              variant="quiet"
                              size="settings"
                              aria-labelledby={`${label()}-remove ${label()} ${label()}-email`}
                              onClick={(e) => ask({ kind: "member", id: member().id, name: member().name }, e)}
                            >
                              {t().remove}
                            </Button>
                          </Show>
                        </li>
                      );
                    }}
                  </For>
                </ul>
                <ResultLine text={membersFailed() ? t().saveFailed : ""} tone="error" />
              </SettingsSection>

              <AgentKeys
                keys={data().agentKeys}
                onIssue={issueAgentKey}
                onRemove={(agentKey, e) => ask({ kind: "agentKey", agentKey }, e)}
                failed={agentsFailed()}
                onAttempt={() => setAgentsFailed(false)}
                announce={announce}
              />
            </Show>
          </>
        )}
      </Show>
      <ConfirmDialog
        size="settings"
        open={confirming() !== null}
        onOpenChange={(open) => {
          if (!open && !busy()) setConfirming(null);
        }}
        title={dialog()?.title}
        description={dialog()?.body}
        cancelLabel={t().cancel}
        confirmLabel={dialog()?.confirm ?? ""}
        busy={busy()}
        onConfirm={() => void confirm()}
        returnFocus={returnFocus()}
      />
      <Region />
    </>
  );
}
