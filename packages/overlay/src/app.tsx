// コメント表示 and スレッド on a page (design-spec 6.1, 6.2): the mark, the pins, choosing a place, the comment field
// and the thread windows. Data comes from the server through `api`; anchors are restored on the page (ADR-010).
import { describeElement, describeRange, pagePathOf, readPageVersion, restoreAnchors } from "@wild-thread/anchoring";
import type { Anchor, Thread, ThreadSummary, User } from "@wild-thread/contract";
import { reportAnchorsMax } from "@wild-thread/contract/limits";
import {
  createAnnouncer,
  Dock,
  type DockProps,
  deepActiveElement,
  focusFirst,
  PageWindow,
  useWords,
} from "@wild-thread/ui";
import { createMemo, createSignal, createStore, createUniqueId, For, flush, onSettled, Show } from "solid-js";
import { type Api, isSignedOutError, logError, reasonOf } from "./api";
import type { HashRequest } from "./hash";
import { watchPath } from "./navigation";
import { type Picked, pageSelection, startPicking } from "./picker";
import {
  type Box,
  boxOf,
  cornerOf,
  highlightBox,
  nodeOf,
  type Place,
  pinInView,
  pinSpots,
  placeOf,
  viewOf,
} from "./places";
import type { ScreenshotStyle } from "./screenshot";
import { whenSettled } from "./settle";
import { sizeOf, spaceOf } from "./space";
import { ComposeForm, ThreadState, ThreadView } from "./windows";

export type OverlayProps = {
  server: string;
  mode: "shared" | "local";
  api: Api;
  /** <wild-thread-root>: left out of picking and screenshots. */
  host: HTMLElement;
  /** A token is kept for the shared mode's requests; read before loading (the local mode has none). */
  signedIn: () => boolean;
  forgetToken: () => void;
  /** Exchanges the login code of the hash for a token (02-01, section 2). "expired": used, too old, or refused. */
  exchangeCode: (code: string) => Promise<"ok" | "expired" | "unreachable">;
  /**
   * The menu's ログイン, coming back to `threadId` if one is open (02-01, section 2). The page's script leaves for the
   * sign-in and never resolves; the extension signs in in a window of its own, without leaving the page.
   */
  login: (threadId: string | null) => Promise<"ok" | "cancelled" | "unreachable">;
  /** A thread's screenshot, which needs the token (02-01, section 2). */
  fetchScreenshot: (threadId: string) => Promise<Blob>;
  /** The screenshot of a new comment's place (ADR-011); null when none could be made. `host` is left out. */
  capture: (place: Place, host: HTMLElement, style: ScreenshotStyle) => Promise<Blob | null>;
  hash: HashRequest | null;
  /** The server could not be reached at start (design-spec 6.1 サーバーにつながらない). */
  startOffline: boolean;
  /** Asks the server again (再試行): draw, still offline, or this page is no longer one to draw on. */
  recheck: () => Promise<"draw" | "offline" | "skip">;
  /** Takes wild-thread off the page (再試行 found the page no longer qualifies, design-spec 6.1 状態). */
  stop: () => void;
};

type Phase = "loading" | "ready" | "offline" | "signed-out";

type View = {
  id: string;
  thread: Thread | null;
  /** Beside its pin, or above the mark (target not found, or not on the page). */
  at: "pin" | "mark";
  status: "ready" | "failed" | "deleted";
  /** 再試行 was pressed and the answer is not back: the failed state stays, its button cannot be pressed. */
  retrying: boolean;
  reply: string;
  replying: boolean;
  replyFailed: boolean;
  changing: boolean;
  changeFailed: boolean;
};

type Compose = { anchor: Anchor; body: string; sending: boolean; failed: boolean };

type State = {
  phase: Phase;
  user: User | null;
  pagePath: string;
  /** Open threads on this page, oldest first. */
  threads: Thread[];
  /** Whether each open thread's place was found on the page. */
  found: Record<string, boolean>;
  /** A resolved thread opened from the comment list: shown, with its pin, only while it is open (design-spec 6.2). */
  extra: Thread | null;
  menuOpen: boolean;
  picking: boolean;
  compose: Compose | null;
  view: View | null;
  hover: Box | null;
  selected: Box | null;
  spots: Record<string, { left: number; top: number }>;
  screenshot: { src: string; width: number; height: number } | null;
};

const byCreated = (a: Thread, b: Thread) => a.createdAt.localeCompare(b.createdAt);

/** Applies a ThreadSummary (from reply, resolve and reopen) to the full thread the window shows. */
function withSummary(thread: Thread, summary: ThreadSummary): Thread {
  const { firstComment: _first, replyCount: _count, ...rest } = summary;
  return { ...rest, comments: thread.comments };
}

/** Runs an action whose failures it handles itself; anything it did not expect goes to the console, not the page. */
function background(task: Promise<unknown>): void {
  task.catch((error: unknown) => logError("unexpected error", error));
}

/** As long as settle.ts waits for a page to stop changing. */
const againQuietMs = 300;

const touch = () => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

export function Overlay(props: OverlayProps) {
  const words = useWords();
  const { announce, Region } = createAnnouncer();
  const ids = { compose: `wt-${createUniqueId()}`, thread: `wt-${createUniqueId()}` };
  const [state, setState] = createStore<State>({
    phase: "loading",
    user: null,
    pagePath: pagePathOf(location.pathname),
    threads: [],
    found: {},
    extra: null,
    menuOpen: false,
    picking: false,
    compose: null,
    view: null,
    hover: null,
    selected: null,
    spots: {},
    screenshot: null,
  });

  // Page nodes stay out of the store: a store would wrap them in proxies.
  const places = new Map<string, Place>();
  let composePlace: Place | null = null;
  let hoverElement: Element | null = null;
  let stopPicker: (() => void) | null = null;
  let preSelection: Range | null = null;
  // Comments posted on this page before a load that was already under way could see them: the load keeps them.
  const postedHere = new Map<string, { thread: Thread; place: Place }>();
  // Bumped when the open thread changes here (reply, resolve, reopen): an older thread.get answer is then dropped.
  let viewVersion = 0;
  let pendingThreadId: string | null = props.hash?.threadId ?? null;
  // Both apply to the first start only: 再試行 starts again without them (a code works once, ADR-005).
  let offlineAtStart = props.startOffline;
  let pendingCode: string | null = props.hash?.code ?? null;
  let loadRun = 0;
  // Reactive, so that a window opening at a pin drawn in the same update finds its anchor.
  const [pinElements, setPinElements] = createSignal<Record<string, HTMLButtonElement>>({});
  const [mark, setMark] = createSignal<HTMLButtonElement>();
  const [selectedElement, setSelectedElement] = createSignal<HTMLElement>();

  const lostIds = createMemo(() =>
    state.threads.filter((thread) => state.found[thread.id] === false).map((thread) => thread.id),
  );
  /** Pins on the page: open threads that were found, and a resolved one while it is open. */
  // In the page's order, so that Tab moves through the pins as it does through the page. Pins on the same place keep
  // the order the comments were made in (the sort is stable), which pinSpots spreads sideways.
  const pinned = createMemo(() => {
    const list = state.threads.filter((thread) => state.found[thread.id]).map((thread) => thread.id);
    if (state.extra && places.has(state.extra.id) && state.view?.at === "pin") list.push(state.extra.id);
    return list.sort((a, b) => {
      const [x, y] = [places.get(a), places.get(b)].map((place) => (place ? nodeOf(place) : null));
      if (!x || !y || x === y) return 0;
      return x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
    });
  });
  /** While choosing a place or writing a comment, pins cannot be pressed: a thread would open beside the field. */
  const pinsInert = () => state.picking || state.compose !== null;
  /**
   * A pin taken by Tab may sit off screen (the layer is fixed); its place is scrolled into view, and the pin follows.
   * A pin already in view moves nothing: the page would shift under a press, and the press would miss the pin.
   */
  const showPlace = (id: string) => {
    const spot = state.spots[id];
    const view = viewOf();
    if (spot && pinInView(spot, view, sizeOf("pin"))) return;
    const place = places.get(id);
    if (!place) return;
    const node = nodeOf(place);
    const element = node instanceof Element ? node : node.parentElement;
    const corner = cornerOf(place);
    // An element whose top is above the screen goes to its top, where the pin's corner is: "nearest" leaves an element
    // taller than the screen where it is.
    element?.scrollIntoView({
      block: place.kind === "element" && corner && corner.y < 0 ? "start" : "nearest",
      inline: "nearest",
      behavior: "instant",
    });
  };
  const threadOf = (id: string) =>
    state.threads.find((thread) => thread.id === id) ?? (state.extra?.id === id ? state.extra : undefined);
  const pinAuthor = (id: string) => threadOf(id)?.comments[0]?.authorName ?? "";

  // ---- layout: pins and highlights follow the page as it scrolls, resizes and changes ----
  let frame = 0;
  const layout = () => {
    frame = 0;
    if (pinned().some((id) => isDetached(id))) scheduleRestoreAgain();
    const spots = pinSpots(
      pinned().flatMap((id) => (places.has(id) ? [{ id, place: places.get(id) as Place }] : [])),
      viewOf(),
      sizeOf("pin"),
    );
    const hover = hoverElement ? boxOf({ kind: "element", element: hoverElement }) : null;
    const selected = composePlace ? boxOf(composePlace) : null;
    setState((s) => {
      for (const id of Object.keys(s.spots)) if (!spots.some((spot) => spot.id === id)) delete s.spots[id];
      for (const spot of spots) s.spots[spot.id] = { left: spot.left, top: spot.top };
      s.hover = hover ? highlightBox(hover) : null;
      s.selected = selected ? highlightBox(selected) : null;
    });
  };
  const scheduleLayout = () => {
    if (!frame) frame = requestAnimationFrame(layout);
  };

  // ---- a page that draws itself again on the same path (a SPA refreshing its data) takes the places out ----
  const isDetached = (id: string) => {
    const place = places.get(id);
    return place !== undefined && !nodeOf(place).isConnected;
  };
  let againTimer = 0;
  /** Waits for the page to stop changing, as at loading (settle.ts), then restores the detached places only. */
  function scheduleRestoreAgain() {
    if (againTimer) clearTimeout(againTimer);
    againTimer = window.setTimeout(restoreAgain, againQuietMs);
  }
  /**
   * Comments whose place left the page are restored again: found, the pin moves to the new place; not found, they
   * join 「対象が見つからない」 (design-spec 6.6). The result is recorded as at opening (ADR-010).
   */
  function restoreAgain() {
    againTimer = 0;
    if (state.phase !== "ready") return;
    const detached = state.threads.filter((thread) => state.found[thread.id] && isDetached(thread.id));
    if (detached.length === 0) return;
    const restored = restoreAnchors(detached.map((thread) => thread.anchor));
    const results = detached.map((thread, i) => {
      const place = restored[i] ? placeOf(restored[i]) : null;
      if (place) places.set(thread.id, place);
      else places.delete(thread.id);
      return { threadId: thread.id, status: place ? ("found" as const) : ("lost" as const) };
    });
    setState((s) => {
      for (const r of results) s.found[r.threadId] = r.status === "found";
    });
    scheduleLayout();
    background(report(results));
  }

  onSettled(() => {
    const onScroll = () => scheduleLayout();
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", onScroll);
    const mutations = new MutationObserver(scheduleLayout);
    mutations.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
    const resizes = new ResizeObserver(scheduleLayout);
    resizes.observe(document.documentElement);
    const unwatch = watchPath((pathname) => {
      const path = pagePathOf(pathname);
      if (path === state.pagePath) return;
      reset();
      // A thread kept for after ログイン belongs to the page it was open on.
      pendingThreadId = null;
      setState((s) => {
        s.pagePath = path;
      });
      background(load());
    });
    // The page's text selection is read when the mark is pressed, before the press can clear it (design-spec 6.1:
    // 先にテキストを選んでから「コメントを追加」).
    const root = props.host.shadowRoot;
    // Only while the menu is closed: pressing the menu's own items must not replace what was read.
    const remember = () => {
      if (!state.menuOpen) preSelection = pageSelection(document, props.host);
    };
    root?.addEventListener("pointerdown", remember, { capture: true });
    root?.addEventListener("keydown", remember, { capture: true });
    background(start());
    return () => {
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("resize", onScroll);
      mutations.disconnect();
      resizes.disconnect();
      unwatch();
      root?.removeEventListener("pointerdown", remember, { capture: true });
      root?.removeEventListener("keydown", remember, { capture: true });
      stopPicker?.();
      if (frame) cancelAnimationFrame(frame);
      if (againTimer) clearTimeout(againTimer);
      revokeScreenshot();
    };
  });

  // ---- loading ----
  const setPhase = (phase: Phase) =>
    setState((s) => {
      s.phase = phase;
    });

  function reset() {
    stopPicker?.();
    stopPicker = null;
    composePlace = null;
    hoverElement = null;
    places.clear();
    postedHere.clear();
    revokeScreenshot();
    setState((s) => {
      s.threads = [];
      s.found = {};
      s.extra = null;
      s.menuOpen = false;
      s.picking = false;
      s.compose = null;
      s.view = null;
      s.hover = null;
      s.selected = null;
      s.spots = {};
    });
  }

  /**
   * The sign-in ended while something was being sent: the mark turns to signed out (its menu offers ログイン), and the
   * open field or thread stays with its text, so that it can be copied first (design-spec 6.1, 6.2). Closing it
   * clears the rest. The thread comes back after ログイン: pressing the mark for its menu closes the window first.
   */
  function signedOutKeepingInput() {
    pendingThreadId = state.view?.id ?? pendingThreadId;
    props.forgetToken();
    setPhase("signed-out");
  }

  function signOut() {
    // The open thread comes back after the sign-in (02-01 section 2: ログイン returns with #wild-thread=).
    pendingThreadId = state.view?.id ?? pendingThreadId;
    props.forgetToken();
    reset();
    setPhase("signed-out");
  }

  async function start() {
    if (offlineAtStart) {
      offlineAtStart = false;
      return setPhase("offline");
    }
    if (pendingCode && props.mode === "shared") {
      const result = await props.exchangeCode(pendingCode);
      // An unreachable server may still take the code once it is back; anything else used it up.
      if (result === "unreachable") return setPhase("offline");
      pendingCode = null;
    }
    await load();
  }

  /** Loads who is signed in and this page's open threads, then restores their places (design-spec 6.1, 6.6). */
  async function load() {
    const run = ++loadRun;
    const current = () => run === loadRun;
    setPhase("loading");
    if (props.mode === "shared" && !props.signedIn()) return setPhase("signed-out");
    try {
      const [{ user }, { threads }] = await Promise.all([
        props.api.auth.me(),
        props.api.thread.listForPage({ pagePath: state.pagePath }),
      ]);
      await whenSettled();
      if (!current()) return;
      // What the server already lists needs no keeping; the rest was posted after its list was made.
      for (const thread of threads) postedHere.delete(thread.id);
      const sorted = [...threads, ...[...postedHere.values()].map((posted) => posted.thread)].sort(byCreated);
      const restored = restoreAnchors(sorted.map((thread) => thread.anchor));
      const found: Record<string, boolean> = {};
      places.clear();
      sorted.forEach((thread, i) => {
        const place = postedHere.get(thread.id)?.place ?? (restored[i] ? placeOf(restored[i]) : null);
        found[thread.id] = place !== null;
        if (place) places.set(thread.id, place);
      });
      setState((s) => {
        s.user = user;
        s.threads = sorted;
        s.found = found;
        s.phase = "ready";
      });
      scheduleLayout();
      background(
        report(
          sorted.map((thread) => ({
            threadId: thread.id,
            status: found[thread.id] ? ("found" as const) : ("lost" as const),
          })),
        ),
      );
      if (pendingThreadId) {
        const id = pendingThreadId;
        pendingThreadId = null;
        // The list set above is read back at once: without the flush the store still shows the old list, and an open
        // thread of this page would be fetched and added a second time.
        flush();
        background(openFromLink(id));
      }
    } catch (error) {
      if (!current()) return;
      if (isSignedOutError(error)) return signOut();
      logError("could not load the comments", error);
      setPhase("offline");
    }
  }

  async function report(results: { threadId: string; status: "found" | "lost" }[]) {
    for (let i = 0; i < results.length; i += reportAnchorsMax) {
      try {
        await props.api.thread.reportAnchors({ results: results.slice(i, i + reportAnchorsMax) });
      } catch (error) {
        logError("could not report where the comments were found", error);
        return;
      }
    }
  }

  async function retry() {
    setState((s) => {
      s.menuOpen = false;
    });
    setPhase("loading");
    const again = await props.recheck();
    if (again === "skip") return props.stop();
    if (again === "offline") {
      setPhase("offline");
      // The mark is drawn again for the new state; 再試行, which had focus, is gone.
      return keepFocus();
    }
    await start();
    keepFocus();
  }

  // ---- the menu ----
  async function login() {
    const id = state.view?.id ?? pendingThreadId;
    const result = await props.login(id);
    // As when a login code could not be exchanged (start): the server did not answer.
    if (result === "unreachable") return setPhase("offline");
    if (result !== "ok") return;
    // Signed in without leaving the page (the extension): the thread that was open opens again once loaded.
    pendingThreadId = id;
    await load();
    keepFocus();
  }

  function openList() {
    const url = new URL("/comments", props.server);
    url.searchParams.set("page", state.pagePath);
    url.searchParams.set("from", location.origin);
    window.open(url.href, "_blank", "noopener");
  }

  // ---- choosing a place and commenting ----
  function addComment() {
    closeView();
    const range = preSelection;
    preSelection = null;
    if (range?.startContainer.isConnected && !range.collapsed) return beginCompose({ kind: "text", range });
    setState((s) => {
      s.picking = true;
    });
    stopPicker = startPicking({
      host: props.host,
      onHover: (element) => {
        hoverElement = element;
        scheduleLayout();
      },
      onPick: (picked) => beginCompose(picked),
      onCancel: () => stopCommenting(),
      announce,
    });
  }

  function beginCompose(picked: Picked) {
    const anchor = picked.kind === "element" ? describeElement(picked.element) : describeRange(picked.range);
    if (!anchor) return;
    stopPicker?.();
    stopPicker = null;
    hoverElement = null;
    composePlace =
      picked.kind === "element" ? { kind: "element", element: picked.element } : { kind: "text", range: picked.range };
    // The highlight shows the place now; the browser's selection would sit on top of it.
    if (picked.kind === "text") document.getSelection()?.removeAllRanges();
    setState((s) => {
      s.picking = false;
      s.compose = { anchor, body: "", sending: false, failed: false };
    });
    layout();
  }

  function focusMark() {
    requestAnimationFrame(() => mark()?.focus({ preventScroll: true }));
  }

  /**
   * When what had focus was replaced or became disabled (a state swapped, the sent reply's button), focus would fall
   * to the page. It goes to the open window's first control instead, or to the mark.
   */
  function keepFocus() {
    requestAnimationFrame(() => {
      if (deepActiveElement()) return;
      const open = props.host.shadowRoot?.querySelector<HTMLElement>(".wt-window");
      if (open) focusFirst(open);
      else mark()?.focus({ preventScroll: true });
    });
  }

  function stopCommenting() {
    stopPicker?.();
    stopPicker = null;
    hoverElement = null;
    composePlace = null;
    setSelectedElement(undefined);
    setState((s) => {
      s.picking = false;
      s.compose = null;
      s.hover = null;
      s.selected = null;
    });
    focusMark();
    if (state.phase === "signed-out") reset();
  }

  async function submitComment() {
    const compose = state.compose;
    const place = composePlace;
    const path = state.pagePath;
    if (!compose || !place || compose.sending || compose.body.trim() === "") return;
    setState((s) => {
      if (!s.compose) return;
      s.compose.sending = true;
      s.compose.failed = false;
    });
    try {
      const { thread } = await props.api.thread.create({
        pagePath: state.pagePath,
        pageOrigin: location.origin,
        anchor: compose.anchor,
        pageVersion: readPageVersion(),
        body: compose.body,
      });
      // Saved for the page it was made on; after a move inside a SPA this page is another one.
      if (state.pagePath !== path) return announce(words.t.overlay.announce.commented);
      postedHere.set(thread.id, { thread, place });
      places.set(thread.id, place);
      composePlace = null;
      setSelectedElement(undefined);
      setState((s) => {
        s.threads.push(thread);
        s.found[thread.id] = true;
        s.compose = null;
        s.selected = null;
      });
      scheduleLayout();
      announce(words.t.overlay.announce.commented);
      focusMark();
      background(report([{ threadId: thread.id, status: "found" }]));
      background(sendScreenshot(thread.id, place));
    } catch (error) {
      // An ended sign-in fails the post like any failure: the field and its text stay (design-spec 1.3, 6.1).
      if (isSignedOutError(error)) signedOutKeepingInput();
      else logError("could not post the comment", error);
      setState((s) => {
        if (!s.compose) return;
        s.compose.sending = false;
        s.compose.failed = true;
      });
      announce(words.t.overlay.announce.commentFailed);
    }
  }

  async function sendScreenshot(threadId: string, place: Place) {
    try {
      const style = getComputedStyle(props.host.shadowRoot?.firstElementChild ?? props.host);
      const number = (name: string) => Number.parseFloat(style.getPropertyValue(name)) || 0;
      const blob = await props.capture(place, props.host, {
        ink: style.getPropertyValue("--wt-color-ink").trim(),
        ringWidth: number("--wt-size-focus-ring"),
        radius: number("--wt-radius-thumb"),
      });
      if (!blob) return;
      await props.api.thread.uploadScreenshot({
        threadId,
        image: new File([blob], `${threadId}.webp`, { type: "image/webp" }),
      });
    } catch (error) {
      // The comment stays; it has no screenshot (ADR-011, 02-01 section 8).
      logError("could not save the screenshot", error);
    }
  }

  // ---- threads ----
  let screenshotUrl: string | null = null;
  function revokeScreenshot() {
    if (screenshotUrl) URL.revokeObjectURL(screenshotUrl);
    screenshotUrl = null;
    setState((s) => {
      s.screenshot = null;
    });
  }

  async function loadScreenshot(thread: Thread) {
    revokeScreenshot();
    if (!thread.hasScreenshot) return;
    try {
      const blob = await props.fetchScreenshot(thread.id);
      // Its size as shown is half its pixels (captured at 2x, screenshot.ts), known before it is drawn.
      const bitmap = await createImageBitmap(blob);
      const size = { width: Math.round(bitmap.width / 2), height: Math.round(bitmap.height / 2) };
      bitmap.close();
      const url = URL.createObjectURL(blob);
      if (state.view?.id !== thread.id) return URL.revokeObjectURL(url);
      screenshotUrl = url;
      setState((s) => {
        s.screenshot = { src: url, ...size };
      });
    } catch (error) {
      logError("could not load the screenshot", error);
    }
  }

  const freshView = (id: string, thread: Thread | null, at: View["at"], status: View["status"]): View => ({
    id,
    thread,
    at,
    status,
    retrying: false,
    reply: "",
    replying: false,
    replyFailed: false,
    changing: false,
    changeFailed: false,
  });

  function openThread(thread: Thread, at: View["at"]) {
    setState((s) => {
      s.menuOpen = false;
      s.view = freshView(thread.id, thread, at, "ready");
    });
    if (at === "mark") background(loadScreenshot(thread));
    else revokeScreenshot();
    background(refreshView(thread.id));
  }

  function openLost(index = 0) {
    const id = lostIds()[index];
    const thread = state.threads.find((t) => t.id === id);
    if (thread) openThread(thread, "mark");
  }

  /** Asks the server again when a thread opens (design-spec 6.1: others' replies show when it is opened). */
  async function refreshView(id: string) {
    const version = viewVersion;
    try {
      const { thread } = await props.api.thread.get({ id });
      if (state.view?.id !== id || version !== viewVersion) return;
      if (thread.status === "resolved" && state.threads.some((t) => t.id === id)) {
        // Someone resolved it meanwhile: it leaves the page's count, and keeps its pin only while open.
        setState((s) => {
          s.threads = s.threads.filter((t) => t.id !== id);
          delete s.found[id];
          s.extra = thread;
        });
      }
      setState((s) => {
        if (!s.view || s.view.id !== id) return;
        s.view.thread = thread;
        s.view.status = "ready";
        s.view.retrying = false;
        if (s.extra?.id === id) s.extra = thread;
        const index = s.threads.findIndex((t) => t.id === id);
        if (index >= 0) s.threads[index] = thread;
      });
      scheduleLayout();
      keepFocus();
    } catch (error) {
      if (state.view?.id !== id || version !== viewVersion) return;
      if (isSignedOutError(error)) return signOut();
      if (reasonOf(error) === "THREAD_DELETED") return markDeleted(id);
      logError("could not load the comment", error);
      setState((s) => {
        if (s.view?.id !== id) return;
        s.view.status = "failed";
        s.view.retrying = false;
      });
      keepFocus();
    }
  }

  function markDeleted(id: string) {
    if (state.view?.id === id) announce(words.t.overlay.thread.deleted);
    places.delete(id);
    postedHere.delete(id);
    setState((s) => {
      s.threads = s.threads.filter((t) => t.id !== id);
      delete s.found[id];
      if (s.extra?.id === id) s.extra = null;
      if (s.view?.id === id) {
        s.view.status = "deleted";
        // The pin is gone; the window stays where it can, above the mark.
        s.view.at = "mark";
      }
    });
    scheduleLayout();
    keepFocus();
  }

  async function retryView() {
    const view = state.view;
    if (!view || view.retrying) return;
    setState((s) => {
      if (s.view) s.view.retrying = true;
    });
    if (view.thread) await refreshView(view.id);
    else await openFromLink(view.id);
  }

  /**
   * `#wild-thread=<id>`: the comment list's "ページで開く" (02-01, section 2). An open thread opens at its pin, or
   * above the mark when its target is not found. A resolved one is restored now and shown only while open.
   */
  async function openFromLink(id: string) {
    const known = state.threads.find((t) => t.id === id);
    if (known) return openThread(known, state.found[id] ? "pin" : "mark");
    try {
      const { thread } = await props.api.thread.get({ id });
      if (thread.pagePath !== state.pagePath) {
        console.info(`[wild-thread] comment ${id} belongs to ${thread.pagePath}, not this page`);
        // A window left from an earlier failure (再試行) closes; there is nothing on this page to show.
        if (state.view?.id === id) closeView();
        return;
      }
      const restored = restoreAnchors([thread.anchor])[0];
      const place = restored ? placeOf(restored) : null;
      if (place) places.set(thread.id, place);
      if (thread.status === "resolved") {
        setState((s) => {
          s.extra = thread;
        });
      } else {
        setState((s) => {
          s.threads.push(thread);
          s.threads.sort(byCreated);
          s.found[thread.id] = place !== null;
        });
      }
      openThread(thread, place ? "pin" : "mark");
      scheduleLayout();
    } catch (error) {
      if (isSignedOutError(error)) return signOut();
      const deleted = reasonOf(error) === "THREAD_DELETED";
      if (!deleted) logError("could not load the comment", error);
      setState((s) => {
        s.view = freshView(id, null, "mark", deleted ? "deleted" : "failed");
      });
    }
  }

  /**
   * `keepForLogin`: closed by a press outside (the mark, for its menu's ログイン), so a thread kept for after the sign-in
   * stays kept. Closed with × or Esc, it is let go (design-spec 6.2).
   */
  function closeView(keepForLogin = false) {
    const view = state.view;
    if (!view) return;
    if (!keepForLogin && pendingThreadId === view.id) pendingThreadId = null;
    const extra = state.extra?.id === view.id;
    if (extra) places.delete(view.id);
    revokeScreenshot();
    setState((s) => {
      s.view = null;
      if (extra) s.extra = null;
    });
    scheduleLayout();
    // A resolved thread's pin leaves with the window, as do all pins once signed out; focus goes to the mark instead.
    if (extra || view.status === "deleted" || state.phase === "signed-out") focusMark();
    if (state.phase === "signed-out") reset();
  }

  async function submitReply() {
    const view = state.view;
    const thread = view?.thread;
    if (!view || !thread || view.replying || view.reply.trim() === "") return;
    setState((s) => {
      if (!s.view) return;
      s.view.replying = true;
      s.view.replyFailed = false;
    });
    try {
      const { comment, thread: summary } = await props.api.thread.reply({ threadId: thread.id, body: view.reply });
      viewVersion++;
      setState((s) => {
        const update = (t: Thread) => {
          const next = withSummary(t, summary);
          next.comments = [...t.comments, comment];
          return next;
        };
        if (s.view?.id === thread.id && s.view.thread) {
          s.view.thread = update(s.view.thread);
          s.view.reply = "";
          s.view.replying = false;
        }
        const index = s.threads.findIndex((t) => t.id === thread.id);
        if (index >= 0 && s.threads[index]) s.threads[index] = update(s.threads[index]);
        if (s.extra?.id === thread.id) s.extra = update(s.extra);
      });
      announce(words.t.overlay.announce.replied);
      keepFocus();
      // The new reply is at the end of the list; bring it into view.
      requestAnimationFrame(() => {
        const list = props.host.shadowRoot?.querySelector(".wt-window .wt-comments");
        list?.scrollTo({ top: list.scrollHeight });
      });
    } catch (error) {
      if (isSignedOutError(error)) signedOutKeepingInput();
      else if (reasonOf(error) === "THREAD_DELETED") return markDeleted(thread.id);
      else logError("could not reply", error);
      setState((s) => {
        if (s.view?.id !== thread.id) return;
        s.view.replying = false;
        s.view.replyFailed = true;
      });
      announce(words.t.overlay.announce.replyFailed);
    }
  }

  async function changeStatus(to: "resolved" | "open") {
    const view = state.view;
    const thread = view?.thread;
    if (!view || !thread || view.changing) return;
    setState((s) => {
      if (!s.view) return;
      s.view.changing = true;
      s.view.changeFailed = false;
    });
    try {
      const { thread: summary } =
        to === "resolved"
          ? await props.api.thread.resolve({ threadId: thread.id })
          : await props.api.thread.reopen({ threadId: thread.id });
      viewVersion++;
      if (to === "resolved") {
        // design-spec 6.2: the window closes, the pin goes, the count drops by one.
        places.delete(thread.id);
        postedHere.delete(thread.id);
        revokeScreenshot();
        setState((s) => {
          s.threads = s.threads.filter((t) => t.id !== thread.id);
          delete s.found[thread.id];
          if (s.extra?.id === thread.id) s.extra = null;
          s.view = null;
        });
        scheduleLayout();
        announce(words.t.overlay.announce.resolved);
        focusMark();
        return;
      }
      // Reopened: the pin shows when the place is found, by the same rules as on opening (design-spec 6.6).
      const next = withSummary(thread, summary);
      const found = places.has(thread.id);
      setState((s) => {
        s.extra = null;
        s.threads.push(next);
        s.threads.sort(byCreated);
        s.found[thread.id] = found;
        if (s.view?.id === thread.id) {
          s.view.thread = next;
          s.view.changing = false;
        }
      });
      scheduleLayout();
      background(report([{ threadId: thread.id, status: found ? "found" : "lost" }]));
      announce(words.t.overlay.announce.reopened);
    } catch (error) {
      if (isSignedOutError(error)) signedOutKeepingInput();
      else if (reasonOf(error) === "THREAD_DELETED") return markDeleted(thread.id);
      else logError("could not change the comment's status", error);
      setState((s) => {
        if (s.view?.id !== thread.id) return;
        s.view.changing = false;
        s.view.changeFailed = true;
      });
      announce(words.t.overlay.announce.changeFailed);
    }
  }

  // ---- what is shown ----
  const dockState = (): DockProps["state"] => {
    if (state.picking) return "picking";
    // Signed out while the field is still open (its post failed): the mark says so and offers ログイン (6.1).
    if (state.phase === "signed-out") return "signed-out";
    if (state.compose) return "commenting";
    if (state.phase === "ready") return "idle";
    return state.phase;
  };
  const canChangeStatus = () => state.user?.role === "owner" || state.user?.role === "member";
  /** All pins once loaded; signed out with a thread still open from its pin, that pin alone (its window's anchor). */
  const visiblePins = () => {
    if (state.phase === "ready") return pinned();
    const view = state.view;
    return state.phase === "signed-out" && view?.at === "pin" ? pinned().filter((id) => id === view.id) : [];
  };
  const sheetOpen = () => state.compose !== null || state.view !== null;
  const lostNav = () => {
    const view = state.view;
    const list = lostIds();
    if (view?.at !== "mark" || list.length < 2) return undefined;
    const index = list.indexOf(view.id);
    if (index < 0) return undefined;
    return {
      previous: index > 0 ? () => openLost(index - 1) : null,
      next: index < list.length - 1 ? () => openLost(index + 1) : null,
    };
  };
  // The window gives focus back to what it opened from after it closed, when the open comment is already cleared.
  let lastViewAnchor: HTMLElement | undefined;
  const viewAnchor = () => {
    const view = state.view;
    if (!view) return undefined;
    const anchor = view.at === "pin" ? pinElements()[view.id] : mark();
    if (anchor) lastViewAnchor = anchor;
    return anchor;
  };
  // Plain functions, not conditions written in the JSX: Solid would turn those into memos, and Kobalte reads these
  // values from its positioning effect, where no memo may be created.
  const windowPlacement = () => (state.view?.at === "pin" ? "right-start" : "top-end");
  const windowShift = () => (state.view?.at === "pin" ? -spaceOf("4") : undefined);
  const windowGutter = () => (state.view?.at === "pin" ? undefined : spaceOf("10"));
  const windowFocus = () => (touch() ? "window" : "field");
  const viewLost = () => {
    const view = state.view;
    return view !== null && view.at === "mark" && view.thread !== null && view.status !== "deleted";
  };

  return (
    <div class={["wt-overlay", { "wt-overlay--sheet": sheetOpen() }]}>
      <div class="wt-layer">
        {/* Keyed by id, so a pin keeps its element while its thread is refreshed: an open window stays anchored. */}
        <For each={visiblePins()}>
          {(id) => (
            <button
              type="button"
              class="wt-pin"
              ref={(el: HTMLButtonElement) => {
                setPinElements((all) => ({ ...all, [id]: el }));
              }}
              hidden={!state.spots[id]}
              inert={pinsInert()}
              onFocus={() => showPlace(id)}
              style={{ left: `${state.spots[id]?.left ?? 0}px`, top: `${state.spots[id]?.top ?? 0}px` }}
              aria-label={words.t.overlay.label.pin(pinAuthor(id))}
              aria-haspopup="dialog"
              aria-expanded={state.view?.id === id ? "true" : "false"}
              onClick={() => {
                const thread = threadOf(id);
                if (state.view?.id === id) closeView();
                else if (thread) openThread(thread, "pin");
              }}
            >
              {Array.from(pinAuthor(id))[0] ?? ""}
            </button>
          )}
        </For>
        <Show when={state.hover}>
          {(box) => (
            <div
              class="wt-highlight wt-highlight--hover"
              style={{
                left: `${box().left}px`,
                top: `${box().top}px`,
                width: `${box().right - box().left}px`,
                height: `${box().bottom - box().top}px`,
              }}
            />
          )}
        </Show>
        <Show when={state.compose && state.selected}>
          {(box) => (
            <div
              class="wt-highlight"
              ref={setSelectedElement}
              style={{
                left: `${box().left}px`,
                top: `${box().top}px`,
                width: `${box().right - box().left}px`,
                height: `${box().bottom - box().top}px`,
              }}
            />
          )}
        </Show>
      </div>

      <Dock
        state={dockState()}
        open={state.threads.length}
        lost={lostIds().length}
        touch={touch()}
        menuOpen={state.menuOpen}
        onMenuOpenChange={(open) =>
          setState((s) => {
            s.menuOpen = open;
          })
        }
        onAddComment={addComment}
        onOpenList={openList}
        onOpenLost={() => openLost(0)}
        onLogin={() => background(login())}
        onRetry={() => background(retry())}
        onStopPicking={stopCommenting}
        markRef={setMark}
      />

      <PageWindow
        open={state.compose !== null && selectedElement() !== undefined}
        onClose={stopCommenting}
        anchor={selectedElement()}
        placement="bottom-start"
        // overlay.html: the field opens 10px under the highlight, aligned with its left edge.
        gutter={spaceOf("10")}
        labelledBy={ids.compose}
        keepOpenOnOutside
        overlap
        class="wt-window--compose"
      >
        <Show when={state.compose}>
          {(compose) => (
            <ComposeForm
              anchor={compose().anchor}
              body={compose().body}
              sending={compose().sending}
              failed={compose().failed}
              quoteId={ids.compose}
              onBody={(body) =>
                setState((s) => {
                  if (s.compose) s.compose.body = body;
                })
              }
              onSubmit={() => background(submitComment())}
              onCancel={stopCommenting}
            />
          )}
        </Show>
      </PageWindow>

      <PageWindow
        open={state.view !== null && viewAnchor() !== undefined}
        onClose={(by) => closeView(by === "outside")}
        anchor={viewAnchor()}
        returnFocus={viewAnchor() ?? lastViewAnchor}
        // A touch screen keeps its keyboard down while the comments are read (focus goes to the window itself).
        initialFocus={windowFocus()}
        placement={windowPlacement()}
        // overlay.html: beside a pin, the window's top is a little above the pin's; above the mark, it keeps the
        // menu's distance.
        shift={windowShift()}
        overlap={state.view?.at === "pin"}
        gutter={windowGutter()}
        labelledBy={ids.thread}
      >
        <Show when={state.view}>
          {(view) => (
            <Show
              when={view().status === "ready" && view().thread}
              fallback={
                <ThreadState
                  kind={view().status === "deleted" ? "deleted" : "failed"}
                  retrying={view().retrying}
                  labelId={ids.thread}
                  onClose={() => closeView()}
                  onRetry={() => background(retryView())}
                />
              }
            >
              {(thread) => (
                <ThreadView
                  thread={thread()}
                  lost={viewLost()}
                  screenshot={state.screenshot}
                  canChangeStatus={canChangeStatus()}
                  reply={view().reply}
                  replying={view().replying}
                  replyFailed={view().replyFailed}
                  changing={view().changing}
                  changeFailed={view().changeFailed}
                  quoteId={ids.thread}
                  nav={lostNav()}
                  onClose={() => closeView()}
                  onReply={(body) =>
                    setState((s) => {
                      if (s.view) s.view.reply = body;
                    })
                  }
                  onSubmitReply={() => background(submitReply())}
                  onResolve={() => background(changeStatus("resolved"))}
                  onReopen={() => background(changeStatus("open"))}
                />
              )}
            </Show>
          )}
        </Show>
      </PageWindow>
      <Region />
    </div>
  );
}
