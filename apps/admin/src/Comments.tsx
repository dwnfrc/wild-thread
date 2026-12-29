// コメント一覧 (design-spec 6.3, 6.5). The filters, the open comment and the page a list was opened from live in the
// URL's query (02-01, section 4), so a reload and the browser's back keep them.
import { space } from "virtual:wild-thread/tokens";
import type { Role, Thread, ThreadSummary } from "@wild-thread/contract";
import { formatDate, formatDateTime } from "@wild-thread/i18n";
import {
  AdminTitle,
  Button,
  CheckIcon,
  Chip,
  ConfirmDialog,
  createAnnouncer,
  ExternalIcon,
  Inbox,
  InboxList,
  InboxNotice,
  InboxRow,
  MenuButton,
  MenuContent,
  MenuItem,
  MenuRoot,
  MenuTrigger,
  MoreIcon,
  ResultLine,
  Select,
  ThreadDetail,
  useWords,
} from "@wild-thread/ui";
import { createEffect, createMemo, createSignal, createUniqueId, For, onSettled, Show } from "solid-js";
import { type Api, isSignedOutError, logError, reasonOf } from "./api";
import {
  environmentFrom,
  environmentKey,
  environmentLabel,
  environmentsOf,
  pageUrl,
  pickEnvironment,
  wantsLoginCode,
} from "./environment";
import { currentLocation, navigate } from "./router";

type Status = "open" | "resolved" | "all";
type ListAnswer = { threads: ThreadSummary[]; counts: { open: number; resolved: number }; pages: string[] };
type Result = { text: string; tone: "done" | "error" };
type Filter = { status: Status; pagePath: string | null };

/**
 * Kobalte's Select picks its value again whenever its options change, and calls onChange; options rebuilt on every
 * read would make every change of the URL look like new options. Lists equal item by item stay the same list.
 */
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

export type CommentsProps = {
  api: Api;
  mode: "shared" | "local";
  siteUrls: string[];
  /** The local mode's one person is the owner (ADR-024). */
  role: Role;
  /** A call came back signed out: the admin goes to the sign-in and back here (02-01, section 8). */
  onSignedOut: () => void;
};

/** How long 「コピーしました」 stays (design-spec 6.3). */
const copiedFor = 3000;
const phoneWidth = window.matchMedia("(max-width: 767px)");

function readRemembered(): string | null {
  try {
    return localStorage.getItem(environmentKey);
  } catch {
    return null;
  }
}

function remember(url: string): void {
  try {
    localStorage.setItem(environmentKey, url);
  } catch {
    // Storage refused (private mode, quota): the choice lasts while the page is open.
  }
}

/** `wild-thread-2026-12-15.md`: the day it was written out, in the browser's time zone (design-spec 6.5). */
function fileName(extension: "md" | "json"): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `wild-thread-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.${extension}`;
}

function download(name: string, type: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // Revoked once the download has taken the data; revoking at once can cancel it.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Comments(props: CommentsProps) {
  const words = useWords();
  const t = () => words.t.admin;
  const { announce, Region } = createAnnouncer();

  // ---- the query ----
  const status = (): Status => {
    const value = currentLocation().query.get("status");
    return value === "resolved" || value === "all" ? value : "open";
  };
  const pageFilter = () => currentLocation().query.get("page");
  const threadParam = () => currentLocation().query.get("thread");
  const hrefWith = (changes: Record<string, string | null>) => {
    const query = new URLSearchParams(currentLocation().query);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) query.delete(key);
      else query.set(key, value);
    }
    const text = query.toString();
    return text ? `/comments?${text}` : "/comments";
  };

  const [phone, setPhone] = createSignal(phoneWidth.matches);

  // ---- 開く環境 ----
  const fromEnvironment = createMemo(() =>
    environmentFrom(currentLocation().query.get("from"), props.mode, props.siteUrls, location.origin),
  );
  // On a phone the 開く環境 field is not shown, so the page's own origin from the URL is not used there: what opens
  // must be the remembered choice or the first site URL (design-spec 6.3), not an origin the link chose unseen.
  const pageEnvironment = () => (phone() ? null : fromEnvironment());
  const environments = createMemo(
    () => {
      const known = environmentsOf(props.siteUrls);
      const from = pageEnvironment();
      return from && !known.includes(from.url) ? [...known, from.url] : known;
    },
    { equals: sameList },
  );
  const remembered = readRemembered();
  const [chosen, setChosen] = createSignal<string | null>(null);
  const environment = () => {
    const pick = chosen();
    if (pick !== null && environments().includes(pick)) return pick;
    return pickEnvironment(environments(), remembered, pageEnvironment()?.url ?? null);
  };
  const chooseEnvironment = (url: string) => {
    if (url === environment()) return;
    setChosen(url);
    // The origin of a page under a "*" serves this visit only (design-spec 6.3).
    if (!fromEnvironment()?.temporary || url !== fromEnvironment()?.url) remember(url);
  };

  // ---- the list ----
  const [list, setList] = createSignal<ListAnswer | null>(null);
  const [listFailed, setListFailed] = createSignal(false);
  const [retrying, setRetrying] = createSignal(false);
  let listRun = 0;
  const filter = createMemo((): Filter => ({ status: status(), pagePath: pageFilter() }), {
    equals: (a, b) => a.status === b.status && a.pagePath === b.pagePath,
  });
  const filterInput = (f: Filter) => ({ status: f.status, ...(f.pagePath !== null ? { pagePath: f.pagePath } : {}) });
  async function loadList(f: Filter = filter()): Promise<void> {
    const run = ++listRun;
    try {
      const answer = await props.api.thread.list(filterInput(f));
      if (run !== listRun) return;
      setList(answer);
      setListFailed(false);
    } catch (error) {
      if (run !== listRun) return;
      if (isSignedOutError(error)) return props.onSignedOut();
      logError("could not load the comments", error);
      setListFailed(true);
      announce(t().empty.loadFailed);
    }
  }
  createEffect(filter, (f) => void loadList(f));

  /**
   * After an action, focus stays where it was while that is still on the screen. If it went with what the action
   * removed (the last row resolved, 再試行 once it worked), it moves to what took its place.
   */
  function keepFocus(first: "detail" | "list" = "detail") {
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    const detail = document.querySelector<HTMLElement>(".wt-detail__path");
    const notice = document.querySelector<HTMLElement>(".wt-inbox__notice");
    const row = document.querySelector<HTMLElement>(".wt-row");
    const order = first === "detail" ? [detail, notice, row] : [row, notice, detail];
    order.find((el) => el !== null)?.focus({ preventScroll: true });
  }

  async function retry() {
    if (retrying()) return;
    setRetrying(true);
    try {
      await loadList();
    } finally {
      setRetrying(false);
    }
    keepFocus("list");
  }

  const rows = () => list()?.threads ?? [];
  /** The comment on the right: the one in the URL, or the first row (on a phone, only the one in the URL). */
  const selected = (): ThreadSummary | undefined => {
    const id = threadParam();
    const found = id !== null ? rows().find((row) => row.id === id) : undefined;
    return found || phone() ? found : rows()[0];
  };
  const selectedId = createMemo(() => selected()?.id ?? null);
  /** The row to open once `id` leaves the list: the next one, or the one before the last. */
  const neighbour = (id: string) => {
    const all = rows();
    const at = all.findIndex((row) => row.id === id);
    return all[at + 1]?.id ?? all[at - 1]?.id ?? null;
  };

  const notice = (): "loading" | "none" | "noMatch" | "error" | null => {
    if (listFailed()) return "error";
    const answer = list();
    if (answer === null) return "loading";
    if (answer.pages.length === 0) return "none";
    return answer.threads.length === 0 ? "noMatch" : null;
  };
  const count = () => {
    const answer = list();
    if (answer === null || listFailed()) return undefined;
    const { open, resolved } = answer.counts;
    if (status() === "open") return open > 0 ? t().title.openCount(open) : undefined;
    if (status() === "resolved") return resolved > 0 ? t().title.resolvedCount(resolved) : undefined;
    return open + resolved > 0 ? t().title.allCount(open, resolved) : undefined;
  };
  const pageOptions = createMemo(
    () => {
      const pages = list()?.pages ?? [];
      const page = pageFilter();
      return ["all", ...(page !== null && !pages.includes(page) ? [page, ...pages] : pages)];
    },
    { equals: sameList },
  );

  // ---- the open comment ----
  const [full, setFull] = createSignal<Thread | null>(null);
  // Failures belong to the comment they happened on, so opening another one leaves them behind.
  const [detailFailedOn, setDetailFailedOn] = createSignal<string | null>(null);
  const [detailMessage, setDetailMessage] = createSignal<{ id: string; text: string } | null>(null);
  let detailRun = 0;
  async function loadDetail(id: string): Promise<void> {
    const run = ++detailRun;
    try {
      const { thread } = await props.api.thread.get({ id });
      if (run !== detailRun) return;
      setFull(thread);
      setDetailFailedOn(null);
    } catch (error) {
      if (run !== detailRun) return;
      if (isSignedOutError(error)) return props.onSignedOut();
      // Deleted by someone else meanwhile: the list no longer has it (design-spec 6.3).
      if (reasonOf(error) === "THREAD_DELETED") return void loadList().then(() => keepFocus());
      logError("could not load the comment", error);
      setDetailFailedOn(id);
      announce(t().empty.loadFailed);
      // After the flush that puts the notice in place of the comment, which may have held focus.
      queueMicrotask(() => keepFocus());
    }
  }
  createEffect(selectedId, (id) => {
    if (id !== null) void loadDetail(id);
  });
  const [detailRetrying, setDetailRetrying] = createSignal(false);
  async function retryDetail(id: string) {
    if (detailRetrying()) return;
    setDetailRetrying(true);
    try {
      await loadDetail(id);
    } finally {
      setDetailRetrying(false);
    }
    keepFocus();
  }

  // ---- actions ----
  const [changing, setChanging] = createSignal(false);
  async function changeStatus(thread: ThreadSummary) {
    if (changing()) return;
    setChanging(true);
    setDetailMessage(null);
    const resolving = thread.status === "open";
    // As the list was when the button was pressed: the filter may change while the answer is on its way.
    const before = filter();
    const next = neighbour(thread.id);
    try {
      if (resolving) await props.api.thread.resolve({ threadId: thread.id });
      else await props.api.thread.reopen({ threadId: thread.id });
      announce(resolving ? words.t.overlay.announce.resolved : words.t.overlay.announce.reopened);
      const now = filter();
      // Only when that comment is still the one open: the reader may have opened another row, or gone back, meanwhile.
      const stillOpen = selectedId() === thread.id;
      // No longer under the filter: it leaves the list, and the next row opens (design-spec 6.3).
      if (stillOpen && before.status !== "all" && now.status === before.status && now.pagePath === before.pagePath) {
        if (confirmingId() === thread.id) setConfirmingId(null);
        navigate(hrefWith({ thread: next }), { replace: true });
      } else if (stillOpen) void loadDetail(thread.id);
      await loadList();
      keepFocus();
    } catch (error) {
      if (isSignedOutError(error)) return props.onSignedOut();
      if (reasonOf(error) === "THREAD_DELETED") return void loadList().then(() => keepFocus());
      logError("could not change the comment's status", error);
      setDetailMessage({ id: thread.id, text: t().result.changeFailed });
    } finally {
      setChanging(false);
    }
  }

  // Where focus goes back when the confirmation closes (Kobalte #768: the menu item that opened it is gone by then).
  // Set from a ref, which runs while the detail is drawn.
  const [moreButton, setMoreButton] = createSignal<HTMLElement | undefined>(undefined, { ownedWrite: true });
  // The comment the confirmation is about, fixed when it opens: the confirmation does not name it, and the open
  // comment can change underneath (a status change moving to the next row, the browser's back).
  const [confirmingId, setConfirmingId] = createSignal<string | null>(null);
  const [deleting, setDeleting] = createSignal(false);
  async function remove() {
    const id = confirmingId();
    if (id === null || deleting()) return;
    setDeleting(true);
    const next = neighbour(id);
    try {
      await props.api.thread.delete({ threadId: id });
      announce(t().announce.deleted);
      if (selectedId() === id) navigate(hrefWith({ thread: next }), { replace: true });
      await loadList();
    } catch (error) {
      if (isSignedOutError(error)) {
        setConfirmingId(null);
        return props.onSignedOut();
      }
      // Someone else deleted it first: it is gone all the same.
      if (reasonOf(error) === "THREAD_DELETED") await loadList();
      else {
        logError("could not delete the comment", error);
        setDetailMessage({ id, text: t().result.deleteFailed });
      }
    } finally {
      setDeleting(false);
      // Closed here, after the list is back, when no next comment took its place (with one, the confirmation hid as
      // soon as that opened): focus then returns to what deleteReturn finds.
      setConfirmingId(null);
    }
  }
  /** ⋯ when a comment is still open after the deletion, else the surface that replaced the list. */
  const deleteReturn = () => {
    const more = moreButton();
    return more?.isConnected ? more : (document.querySelector<HTMLElement>(".wt-inbox__notice") ?? undefined);
  };

  const pageHref = (thread: ThreadSummary) => {
    const env = environment();
    return env === null ? null : pageUrl(env, thread.pagePath, thread.id);
  };
  async function openOnPage(thread: ThreadSummary) {
    const env = environment();
    const href = pageHref(thread);
    if (env === null || href === null) return;
    if (!wantsLoginCode(props.mode, env, props.siteUrls)) {
      window.open(href, "_blank", "noopener");
      return;
    }
    // The code takes a call to the server; a tab opened after that wait counts as a pop-up and is blocked, so the tab
    // opens now and is sent on once the code is there. It must not reach back into the admin through opener.
    const tab = window.open("", "_blank");
    if (tab) tab.opener = null;
    let target = href;
    try {
      target = (await props.api.auth.createLoginCode({ returnTo: href })).redirectTo;
    } catch (error) {
      // Without a code the page offers ログイン itself (design-spec 6.3).
      if (isSignedOutError(error)) props.onSignedOut();
      else logError("could not make a login code; opening the page without it", error);
    }
    if (tab) tab.location.href = target;
    else window.open(target, "_blank", "noopener");
  }

  // ---- export and import (the owner) ----
  const [barResult, setBarResult] = createSignal<Result | null>(null);
  let resultTimer: ReturnType<typeof setTimeout> | undefined;
  const showResult = (result: Result | null, brief = false) => {
    clearTimeout(resultTimer);
    setBarResult(result);
    if (brief) resultTimer = setTimeout(() => setBarResult(null), copiedFor);
  };
  const exportFailed = (error: unknown) => {
    if (isSignedOutError(error)) return props.onSignedOut();
    logError("could not export the comments", error);
    showResult({ text: t().result.exportFailed, tone: "error" });
  };
  const markdown = async () =>
    (
      await props.api.transfer.exportMarkdown({
        ...filterInput(filter()),
        locale: words.locale,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      })
    ).markdown;

  async function copyMarkdown() {
    showResult(null);
    let fetchError: unknown = null;
    const text = markdown().catch((error: unknown) => {
      fetchError = error;
      throw error;
    });
    // No clipboard (a page served over plain http from another host): Markdown をダウンロード is the way instead.
    if (!navigator.clipboard) {
      text.catch(() => {});
      return showResult({ text: t().result.copyFailed, tone: "error" });
    }
    try {
      // A ClipboardItem takes the text while it is still on its way, so the copy keeps the click's permission
      // (Safari refuses a write that comes after an await).
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        const blob = text.then((value) => new Blob([value], { type: "text/plain" }));
        await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
      } else {
        await navigator.clipboard.writeText(await text);
      }
      showResult({ text: t().result.copied, tone: "done" }, true);
    } catch (error) {
      if (fetchError !== null) return exportFailed(fetchError);
      logError("could not copy the Markdown", error);
      showResult({ text: t().result.copyFailed, tone: "error" });
    }
  }

  async function downloadMarkdown() {
    showResult(null);
    try {
      download(fileName("md"), "text/markdown", await markdown());
    } catch (error) {
      exportFailed(error);
    }
  }

  async function downloadJson() {
    showResult(null);
    try {
      const { json } = await props.api.transfer.exportJson(filterInput(filter()));
      download(fileName("json"), "application/json", `${JSON.stringify(json, null, 2)}\n`);
    } catch (error) {
      exportFailed(error);
    }
  }

  let fileInput: HTMLInputElement | undefined;
  const [importing, setImporting] = createSignal(false);
  async function importFile(file: File) {
    setImporting(true);
    showResult(null);
    try {
      const { added, updated } = await props.api.transfer.importJson({ file });
      showResult({ text: t().result.imported(added, updated), tone: "done" });
      const open = selectedId();
      if (open !== null) void loadDetail(open);
      await loadList();
    } catch (error) {
      if (isSignedOutError(error)) return props.onSignedOut();
      const reason = reasonOf(error);
      if (reason === "INVALID_IMPORT_FILE" || reason === "VALIDATION" || reason === "FILE_TOO_LARGE") {
        showResult({ text: t().result.unreadableFile, tone: "error" });
      } else {
        logError("could not import the file", error);
        showResult({ text: t().result.importFailed, tone: "error" });
      }
    } finally {
      setImporting(false);
    }
  }

  // A phone shows an open comment in place of the list, so the row that had focus is gone: focus goes to the
  // comment, and back on the list to the row it came from (design-spec 6.10).
  const rowId = (id: string) => `wt-row-${id}`;
  const phoneDetail = createMemo(() => (phone() && threadParam() !== null ? (selected()?.id ?? null) : null));
  createEffect(phoneDetail, (id, previous) => {
    if (id !== null) {
      window.scrollTo(0, 0);
      // The comment, or the notice in its place when it could not be loaded.
      const target = document.querySelector<HTMLElement>(".wt-detail__path, .wt-inbox__notice");
      target?.focus({ preventScroll: true });
    } else if (previous) {
      const row = document.getElementById(rowId(previous));
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: "nearest" });
    }
  });

  onSettled(() => {
    const onWidth = () => setPhone(phoneWidth.matches);
    phoneWidth.addEventListener("change", onWidth);
    // The browser's back can change the open comment under an open confirmation.
    const onPop = () => setConfirmingId(null);
    window.addEventListener("popstate", onPop);
    // Opened from a page of this PC that is not a site URL yet: add it (ADR-024).
    const from = fromEnvironment();
    if (from?.register) {
      props.api.project.addUrl({ url: from.url }).catch((error: unknown) => {
        if (reasonOf(error) !== "DUPLICATE_URL") logError("could not add the page's address to the site URLs", error);
      });
    }
    return () => {
      phoneWidth.removeEventListener("change", onWidth);
      window.removeEventListener("popstate", onPop);
      clearTimeout(resultTimer);
    };
  });

  // ---- drawing ----
  const owner = () => props.role === "owner";
  const noEnvironmentId = createUniqueId();
  const dateOf = (iso: string) => ({ text: formatDate(words.locale, new Date(iso)), iso });
  const shotOf = (thread: ThreadSummary) => (thread.hasScreenshot ? `/screenshots/${thread.id}.webp` : null);

  const detail = (thread: () => ThreadSummary) => {
    const comments = () => {
      const loaded = full();
      // Until the whole comment arrives, its first comment from the row.
      const all = loaded?.id === thread().id ? loaded.comments : [thread().firstComment];
      return all.map((c) => ({
        id: c.id,
        name: c.authorName,
        byAgent: c.byAgent,
        time: { text: formatDateTime(words.locale, new Date(c.createdAt)), iso: c.createdAt },
        body: c.body,
      }));
    };
    const resolvedBy = () => {
      const { status: state, resolvedBy: by, resolvedAt: at } = thread();
      return state === "resolved" && by && at
        ? t().detail.resolvedBy(by.name, formatDate(words.locale, new Date(at)))
        : undefined;
    };
    const message = () => {
      const failure = detailMessage();
      return failure?.id === thread().id ? failure.text : undefined;
    };
    return (
      <Show
        when={detailFailedOn() !== thread().id}
        fallback={
          <InboxNotice kind="error" onRetry={() => void retryDetail(thread().id)} retrying={detailRetrying()} />
        }
      >
        <ThreadDetail
          path={thread().pagePath}
          status={thread().status}
          lost={thread().status === "open" && thread().anchorStatus === "lost"}
          resolvedBy={resolvedBy()}
          message={message()}
          place={{ kind: thread().anchor.kind, text: thread().anchor.text }}
          shot={shotOf(thread())}
          comments={comments()}
          actions={
            <>
              <Show when={props.role !== "guest"}>
                <Button aria-disabled={changing()} aria-busy={changing()} onClick={() => void changeStatus(thread())}>
                  <Show when={thread().status === "open"} fallback={t().action.reopen}>
                    <CheckIcon size="small" />
                    {t().action.resolve}
                  </Show>
                </Button>
              </Show>
              <Button
                variant="primary"
                aria-disabled={pageHref(thread()) === null}
                aria-describedby={environment() === null ? noEnvironmentId : undefined}
                onClick={() => void openOnPage(thread())}
              >
                {t().action.openPage}
                <ExternalIcon size="small" label={t().action.opensInNewTab} />
              </Button>
              <Show when={environment() === null}>
                <span class="wt-detail__no-environment" id={noEnvironmentId}>
                  {t().environment.none}
                </span>
              </Show>
              <Show when={owner() && !phone()}>
                <MenuRoot placement="bottom-end" gutter={space["8"]}>
                  <MenuTrigger
                    class="wt-icon-button wt-icon-button--admin"
                    aria-label={t().detail.actions}
                    ref={setMoreButton}
                  >
                    <MoreIcon />
                  </MenuTrigger>
                  <MenuContent size="admin">
                    <MenuItem onSelect={() => setConfirmingId(thread().id)}>{t().action.delete}</MenuItem>
                  </MenuContent>
                </MenuRoot>
              </Show>
            </>
          }
        />
      </Show>
    );
  };

  const listView = () => (
    <>
      <AdminTitle title={t().title.comments} count={count()} />
      <div class="wt-inbox__bar">
        <For each={["open", "resolved", "all"] as const}>
          {(value) => (
            <Chip
              pressed={status() === value}
              onChange={() =>
                navigate(hrefWith({ status: value === "open" ? null : value, thread: null }), { replace: true })
              }
            >
              {t().filter[value]}
            </Chip>
          )}
        </For>
        <Select
          appearance="chip"
          label={pageFilter() ?? t().filter.allPages}
          options={pageOptions()}
          value={pageFilter() ?? "all"}
          onChange={(page) => {
            if (page === (pageFilter() ?? "all")) return;
            navigate(hrefWith({ page: page === "all" ? null : page, thread: null }), { replace: true });
          }}
          noTranslate={(page) => page !== "all"}
          format={(page) => (page === "all" ? t().filter.allPages : page)}
        />
        <span class="wt-inbox__spacer wt-inbox__wide" />
        <div class="wt-inbox__tools wt-inbox__wide">
          <Show
            when={environment() !== null}
            fallback={
              <span class="wt-select wt-select--field wt-inbox__no-environment">
                <span class="wt-select__label">{t().environment.label}</span>
                <span class="wt-select__value">{t().environment.none}</span>
              </span>
            }
          >
            <Select
              label={t().environment.label}
              options={environments()}
              value={environment() ?? ""}
              onChange={chooseEnvironment}
              format={environmentLabel}
              noTranslate={() => true}
            />
          </Show>
          <Show when={owner()}>
            <ResultLine text={barResult()?.text ?? ""} tone={barResult()?.tone ?? "done"} />
            <MenuRoot placement="bottom-end" gutter={space["8"]}>
              <MenuButton>{t().action.export}</MenuButton>
              <MenuContent size="admin">
                <MenuItem onSelect={() => void copyMarkdown()}>{t().action.copyMarkdown}</MenuItem>
                <MenuItem onSelect={() => void downloadMarkdown()}>{t().action.downloadMarkdown}</MenuItem>
                <MenuItem onSelect={() => void downloadJson()}>{t().action.downloadJson}</MenuItem>
              </MenuContent>
            </MenuRoot>
            <Button aria-disabled={importing()} aria-busy={importing()} onClick={() => fileInput?.click()}>
              {t().action.import}
            </Button>
            <input
              ref={(el: HTMLInputElement) => {
                fileInput = el;
              }}
              type="file"
              accept=".json,application/json"
              hidden
              onChange={(e) => {
                const input = e.currentTarget;
                const file = input.files?.[0];
                // Cleared, so choosing the same file again imports it again.
                input.value = "";
                if (file) void importFile(file);
              }}
            />
          </Show>
        </div>
      </div>
      <Show
        when={notice()}
        fallback={
          <Inbox>
            <InboxList>
              <For each={rows()}>
                {(row) => (
                  <InboxRow
                    id={rowId(row.id)}
                    href={hrefWith({ thread: row.id })}
                    current={!phone() && selectedId() === row.id}
                    onOpen={() => navigate(hrefWith({ thread: row.id }))}
                    shot={shotOf(row)}
                    path={row.pagePath}
                    lost={row.status === "open" && row.anchorStatus === "lost"}
                    date={dateOf(row.updatedAt)}
                    firstComment={row.firstComment.body}
                    author={row.firstComment.authorName}
                    replies={row.replyCount}
                  />
                )}
              </For>
            </InboxList>
            <Show when={!phone() && selected()}>{(thread) => detail(thread)}</Show>
          </Inbox>
        }
      >
        {(kind) => <InboxNotice kind={kind()} onRetry={() => void retry()} retrying={retrying()} />}
      </Show>
    </>
  );

  return (
    <>
      {/* On a phone a comment opens in place of the list; the browser's back returns to it (design-spec 6.3). */}
      <Show when={phone() && threadParam() !== null && selected()} fallback={listView()}>
        {(thread) => detail(thread)}
      </Show>
      <ConfirmDialog
        open={confirmingId() !== null && confirmingId() === selectedId()}
        onOpenChange={(open) => {
          if (!open) setConfirmingId(null);
        }}
        title={t().deleteConfirm.title}
        description={t().deleteConfirm.body}
        cancelLabel={t().deleteConfirm.cancel}
        confirmLabel={t().deleteConfirm.confirm}
        busy={deleting()}
        onConfirm={() => void remove()}
        returnFocus={deleteReturn()}
      />
      <Region />
    </>
  );
}
