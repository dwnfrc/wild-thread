// コメント表示 and スレッド on a page (design-spec 6.1, 6.2), and the comment list beside it (6.13): the mark, the pins,
// choosing a place, the comment field, the thread windows and the panel. Data comes from the server through `api`;
// anchors are restored on the page (ADR-010).
import { describeElement, describeRange, readPageVersion, restoreAnchors } from "@wild-thread/anchoring";
import type { Anchor, Thread, ThreadSummary, User } from "@wild-thread/contract";
import { reportAnchorsMax } from "@wild-thread/contract/limits";
import { pagePathOf } from "@wild-thread/contract/page-path";
import { formatDate } from "@wild-thread/i18n";
import {
  CommentPanel,
  createAnnouncer,
  Dock,
  type DockProps,
  deepActiveElement,
  focusFirst,
  PageWindow,
  type PanelFilter,
  PanelRow,
  useWords,
} from "@wild-thread/ui";
import { createMemo, createSignal, createStore, createUniqueId, For, flush, onSettled, Show } from "solid-js";
import { type Api, isSignedOutError, logError, reasonOf } from "./api";
import type { HashRequest } from "./hash";
import { watchPath } from "./navigation";
import {
  countOf,
  focusAfterLeaving,
  inChunks,
  inFilter,
  noticeOf,
  openRow as openRowData,
  orderRows,
  reconcile,
  resolvedRow,
} from "./panel";
import { type Picked, pageSelection, startPicking } from "./picker";
import {
  type Box,
  boxOf,
  cornerOf,
  highlightBox,
  isGone,
  nodeOf,
  type Place,
  type Position,
  pinInView,
  pinSpots,
  placeOf,
  positionOf,
  scrollAbove,
  scrollToCorner,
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
  /**
   * Beside its pin, or where one without a pin opens (its target not found, or hidden on the page): above the mark, or
   * left of the comment list's panel while that is open.
   */
  at: "pin" | "mark";
  status: "ready" | "failed" | "deleted";
  /** Its target was not found on the page: the window says so and shows the screenshot (design-spec 6.2). */
  lost: boolean;
  /** Opened from a row of the comment list: focus goes back to the row, and it has no 前へ／次へ (design-spec 6.13). */
  fromRow: boolean;
  /** 再試行 was pressed and the answer is not back: the failed state stays, its button cannot be pressed. */
  retrying: boolean;
  reply: string;
  replying: boolean;
  replyFailed: boolean;
  changing: boolean;
  changeFailed: boolean;
};

type Compose = { anchor: Anchor; body: string; sending: boolean; failed: boolean };

/** The comment list on the page (design-spec 6.13). */
type Panel = {
  open: boolean;
  /** Kept until the page loads again: closing the panel and moving inside a SPA keep it (design-spec 6.13). */
  filter: PanelFilter;
  /** The last time the rows were asked for: under way, done, or failed (読み込めませんでした). */
  phase: "loading" | "ready" | "error";
  /** The filter was changed to show resolved threads, which are being restored to order them: the rows wait for it. */
  restoring: boolean;
  /** This path's resolved threads (thread.list). */
  resolved: ThreadSummary[];
  /** Where each row's place began when the rows were made; null when it has none (not found). */
  positions: Record<string, Position | null>;
  /** The resolved row pressed last, while its thread is on the way: the row shows as chosen already. */
  opening: string | null;
};

type State = {
  phase: Phase;
  user: User | null;
  pagePath: string;
  /** Open threads on this page, oldest first. */
  threads: Thread[];
  /** Whether each open thread's place was found on the page. */
  found: Record<string, boolean>;
  /**
   * The resolved thread whose window is open: opened from a list, or resolved by someone else meanwhile. It is shown,
   * with its pin, only while the window is (design-spec 6.2). Never one of `threads`: it would have two pins.
   */
  extra: Thread | null;
  menuOpen: boolean;
  picking: boolean;
  compose: Compose | null;
  view: View | null;
  hover: Box | null;
  selected: Box | null;
  spots: Record<string, { left: number; top: number }>;
  screenshot: { src: string; width: number; height: number } | null;
  panel: Panel;
  /** The panel's left edge while it stands at the right of a wide screen: pins and windows stay left of it. */
  panelLeft: number | null;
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

const touch = () => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
/** The phone layout of design-spec 4.3: windows and the comment list open from the bottom. */
const phone = () => typeof matchMedia === "function" && matchMedia("(max-width: 767px)").matches;

/** Resolved threads restored at a time for the list's order, between which the page is drawn (design-spec 6.13). */
const restoreChunk = 10;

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
    panel: {
      open: false,
      filter: "open",
      phase: "loading",
      restoring: false,
      resolved: [],
      positions: {},
      opening: null,
    },
    panelLeft: null,
  });

  // Page nodes stay out of the store: a store would wrap them in proxies.
  const places = new Map<string, Place>();
  let composePlace: Place | null = null;
  let hoverElement: Element | null = null;
  let stopPicker: (() => void) | null = null;
  let preSelection: Range | null = null;
  // The threads changed here (posted, replied to, resolved, reopened) or found deleted, each with its turn among them. An
  // answer asked for before that says less of the thread than the page knows.
  let changes = 0;
  const changedAt = new Map<string, number>();
  const changed = (id: string) => changedAt.set(id, ++changes);
  let pendingThreadId: string | null = props.hash?.threadId ?? null;
  // Both apply to the first start only: 再試行 starts again without them (a code works once, ADR-005).
  let offlineAtStart = props.startOffline;
  let pendingCode: string | null = props.hash?.code ?? null;
  let loadRun = 0;
  // Reactive, so that a window opening at a pin drawn in the same update finds its anchor.
  const [pinElements, setPinElements] = createSignal<Record<string, HTMLButtonElement>>({});
  const [mark, setMark] = createSignal<HTMLButtonElement>();
  const [selectedElement, setSelectedElement] = createSignal<HTMLElement>();
  // The comment list (design-spec 6.13). Resolved threads are restored only to order the rows: their places stay here,
  // apart from the pins', until the panel closes or the path changes, and are never reported (6.6).
  const resolvedPlaces = new Map<string, Place | null>();
  const rowElements = new Map<string, HTMLButtonElement>();
  let panelRun = 0;
  // The page's own load under way, which the panel waits for rather than asking again.
  let pageLoading: Promise<boolean> | null = null;
  // Bumped when a thread opens or closes: one still being fetched for an earlier press or link then stays shut.
  let openRun = 0;
  const [panelElement, setPanelElement] = createSignal<HTMLElement>();
  const [panelAnchor, setPanelAnchor] = createSignal<HTMLElement>();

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
    if (place) scrollToCorner(place, view);
  };
  /** Where a thread opens. A place hidden on the page (in a closed menu, say) shows no pin to open beside. */
  const openingAt = (id: string): View["at"] => {
    const place = places.get(id);
    return place && cornerOf(place) ? "pin" : "mark";
  };
  const threadOf = (id: string) =>
    state.threads.find((thread) => thread.id === id) ?? (state.extra?.id === id ? state.extra : undefined);
  const pinAuthor = (id: string) => threadOf(id)?.comments[0]?.authorName ?? "";

  // ---- layout: pins and highlights follow the page as it scrolls, resizes and changes ----
  let frame = 0;
  /** The panel's left edge while it stands at the screen's right; on a phone it opens from the bottom instead. */
  const measurePanelLeft = () => {
    const el = panelElement();
    return state.panel.open && el?.isConnected && !phone() ? el.getBoundingClientRect().left : null;
  };
  const layout = () => {
    frame = 0;
    if (detached().length > 0) scheduleRestoreAgain();
    const panelLeft = measurePanelLeft();
    const view = viewOf();
    const spots = pinSpots(
      pinned().flatMap((id) => (places.has(id) ? [{ id, place: places.get(id) as Place }] : [])),
      view,
      sizeOf("pin"),
      panelLeft ?? view.width,
    );
    const hover = hoverElement ? boxOf({ kind: "element", element: hoverElement }) : null;
    const selected = composePlace ? boxOf(composePlace) : null;
    setState((s) => {
      // While the page draws itself again, a pin stays where it was until its place is looked for again.
      for (const id of Object.keys(s.spots)) {
        if (!spots.some((spot) => spot.id === id) && !isDetached(id)) delete s.spots[id];
      }
      for (const spot of spots) s.spots[spot.id] = { left: spot.left, top: spot.top };
      // A window whose pin has gone (its place is hidden on the page now) goes where one without a pin opens.
      if (s.view?.at === "pin" && !s.spots[s.view.id]) s.view.at = "mark";
      s.hover = hover ? highlightBox(hover) : null;
      // The comment field stays where it was when the page hides the chosen place, or draws it again.
      if (selected) s.selected = highlightBox(selected);
      else if (!composePlace) s.selected = null;
      s.panelLeft = panelLeft;
    });
  };
  const scheduleLayout = () => {
    if (!frame) frame = requestAnimationFrame(layout);
  };
  /** Places the pins at once, for showPlace to tell by a pin's spot whether to scroll. */
  const layoutNow = () => {
    flush();
    layout();
    flush();
  };

  // ---- a page that draws itself again on the same path (a SPA refreshing its data) takes the places out ----
  const isDetached = (id: string) => {
    const place = places.get(id);
    return place !== undefined && isGone(place);
  };
  /** The threads whose place left the page: open ones, and a resolved one while it is open, beside its pin or not. */
  const detached = () =>
    [...state.threads, ...(state.extra ? [state.extra] : [])].filter((thread) => isDetached(thread.id));
  /** Looks for the threads' places on the page, all at once; one not found has none. */
  function findPlaces(threads: readonly Thread[]) {
    const restored = restoreAnchors(threads.map((thread) => thread.anchor));
    threads.forEach((thread, i) => {
      const place = restored[i] ? placeOf(restored[i]) : null;
      if (place) places.set(thread.id, place);
      else places.delete(thread.id);
    });
  }
  let settling = false;
  let stopped = false;
  /** Restores the detached places once the page has stopped changing, as at loading (settle.ts). */
  function scheduleRestoreAgain() {
    if (settling) return;
    settling = true;
    background(
      whenSettled().then(() => {
        settling = false;
        if (!stopped) restoreAgain();
      }),
    );
  }
  /**
   * Comments whose place left the page are restored again: found, the pin moves to the new place; not found, they
   * join 「対象が見つからない」 (design-spec 6.6). The result is recorded as at opening (ADR-010); that of a resolved
   * thread, open for now, is not.
   */
  function restoreAgain() {
    if (state.phase !== "ready") return;
    const gone = detached();
    if (gone.length === 0) return;
    const open = gone.filter((thread) => thread.id !== state.extra?.id);
    findPlaces(gone);
    setState((s) => {
      for (const { id } of open) s.found[id] = places.has(id);
    });
    followPlace();
    scheduleLayout();
    background(report(open));
  }
  /**
   * The open window after its place was looked for again (design-spec 6.2): lost, it says so, shows the screenshot and
   * goes where a thread without a pin opens; found after all, it takes the first two off and stays there. It goes as its
   * pin does: left for the next frame's layout(), it would stand beside nothing, at the screen's top left, until then.
   */
  function followPlace() {
    const view = state.view;
    if (!view?.thread || view.status === "deleted") return;
    const lost = !places.has(view.id);
    if (lost === view.lost) return;
    setState((s) => {
      if (!s.view) return;
      s.view.lost = lost;
      if (lost) s.view.at = "mark";
    });
    if (lost) background(loadScreenshot(view.thread));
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
      const release = holdFocus();
      reset();
      // A thread kept for after ログイン belongs to the page it was open on.
      pendingThreadId = null;
      setState((s) => {
        s.pagePath = path;
      });
      // The loads below read the new path; a store write is read back only after a flush.
      flush();
      background(load());
      // The open panel follows to the new path, once its pins are restored (design-spec 6.13).
      if (state.panel.open) {
        resolvedPlaces.clear();
        background(refreshPanel({ page: "ask" }));
      }
      release();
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
      stopped = true;
      revokeScreenshot();
    };
  });

  // ---- loading ----
  const setPhase = (phase: Phase) =>
    setState((s) => {
      s.phase = phase;
    });

  /** A thread still on its way for an earlier press or link stays shut. `opening`: the row whose thread comes next. */
  function letGo(opening: string | null = null): number {
    setState((s) => {
      s.panel.opening = opening;
    });
    return ++openRun;
  }

  function reset() {
    letGo();
    stopPicker?.();
    stopPicker = null;
    composePlace = null;
    hoverElement = null;
    places.clear();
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
   * The server no longer takes the sign-in: the mark turns to signed out (its menu offers ログイン). What is being
   * written stays with its text, so that it can be copied first: the comment field, a thread with a reply begun, and
   * the thread whose own action found this out (`own`). Closing it clears the rest (design-spec 6.1, 6.2). With nothing
   * of the kind open, all of it closes now. True when something stayed.
   */
  function signInEnded(own = false): boolean {
    const view = state.view;
    // The thread opens again after ログイン (02-01 section 2: it returns with #wild-thread=).
    pendingThreadId = view?.id ?? pendingThreadId;
    props.forgetToken();
    // An answer still on its way was asked for with the token that is gone.
    loadRun++;
    if (state.compose || (view && (own || view.reply.trim() !== ""))) {
      setPhase("signed-out");
      return true;
    }
    const release = holdFocus();
    reset();
    // Signed out, the menu offers ログイン only: the comment list closes, and does not open again after the sign-in.
    dropPanel();
    setPhase("signed-out");
    release();
    return false;
  }

  /** Keeps a load under way where the comment list can wait for it instead of asking again (design-spec 6.13). */
  function tracked(loading: Promise<boolean>): Promise<boolean> {
    pageLoading = loading;
    const done = () => {
      if (pageLoading === loading) pageLoading = null;
    };
    loading.then(done, done);
    return loading;
  }

  const start = () => tracked(startPage());
  const load = () => tracked(loadPage());

  async function startPage(): Promise<boolean> {
    if (offlineAtStart) {
      offlineAtStart = false;
      setPhase("offline");
      return false;
    }
    if (pendingCode && props.mode === "shared") {
      const result = await props.exchangeCode(pendingCode);
      // An unreachable server may still take the code once it is back; anything else used it up.
      if (result === "unreachable") {
        setPhase("offline");
        return false;
      }
      pendingCode = null;
    }
    return loadPage();
  }

  /**
   * Loads who is signed in and this page's open threads, then restores their places (design-spec 6.1, 6.6). True when
   * the page is ready; false when it is not (signed out, offline) or a later load took over.
   */
  async function loadPage(): Promise<boolean> {
    const run = ++loadRun;
    const current = () => run === loadRun;
    setPhase("loading");
    if (props.mode === "shared" && !props.signedIn()) {
      setPhase("signed-out");
      return false;
    }
    try {
      if (!(await loadThreads(current))) return false;
      if (pendingThreadId) {
        const id = pendingThreadId;
        pendingThreadId = null;
        // The list set by loadThreads is read back at once: without the flush the store still shows the old list, and
        // an open thread of this page would be fetched and added a second time.
        flush();
        background(openFromLink(id));
      }
      return true;
    } catch (error) {
      if (!current()) return false;
      if (isSignedOutError(error)) {
        signInEnded();
        return false;
      }
      logError("could not load the comments", error);
      setPhase("offline");
      return false;
    }
  }

  /**
   * This page's open threads, as when the page opens: asked for, restored, set as the pins and the mark's count, and
   * reported (design-spec 6.1, 6.6). The comment list asks the same way when it opens (6.13). False when `current`
   * turned false meanwhile; a failure is thrown.
   */
  async function loadThreads(current: () => boolean): Promise<boolean> {
    const asked = changes;
    const [{ user }, { threads }] = await Promise.all([
      props.api.auth.me(),
      props.api.thread.listForPage({ pagePath: state.pagePath }),
    ]);
    // A page already on show has stopped changing, unless it is drawing itself again just now.
    if (state.phase !== "ready" || state.threads.some((thread) => isDetached(thread.id))) await whenSettled();
    if (!current()) return false;
    // Changed here since: posted, it is not in the answer yet; resolved, it still is. These stay as they are on the page.
    const newer = (thread: Thread) => (changedAt.get(thread.id) ?? 0) > asked;
    const listed = threads.filter((thread) => !newer(thread));
    const sorted = [...listed, ...state.threads.filter(newer)].sort(byCreated);
    const ids = new Set(sorted.map((thread) => thread.id));
    leaveOpen(state.threads.filter((thread) => !ids.has(thread.id)).map((thread) => thread.id));
    findPlaces(listed);
    setState((s) => {
      s.user = user;
      s.threads = sorted;
      s.found = Object.fromEntries(sorted.map(({ id }) => [id, places.has(id)]));
      if (s.extra && ids.has(s.extra.id)) s.extra = null;
      s.phase = "ready";
    });
    followPlace();
    scheduleLayout();
    background(report(sorted));
    return true;
  }

  /** Records whether the places of open threads were found (design-spec 6.6). */
  async function report(threads: readonly Thread[]) {
    const results = threads.map(({ id }) => ({
      threadId: id,
      status: places.has(id) ? ("found" as const) : ("lost" as const),
    }));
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
    loadedAgain();
  }

  /** The comment list left open asks again too, after 再試行 and after a sign-in in place (design-spec 6.13). */
  function loadedAgain() {
    keepFocus();
    if (state.panel.open && state.phase === "ready") background(refreshPanel({ page: "keep" }));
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
    loadedAgain();
  }

  // ---- the comment list on the page (design-spec 6.13) ----
  /** The admin's comment list for this page, behind the panel's ↗: filtered to this path, opened from this origin. */
  const listHref = () => {
    const url = new URL("/comments", props.server);
    url.searchParams.set("page", state.pagePath);
    url.searchParams.set("from", location.origin);
    return url.href;
  };

  /** Focus goes to the panel once it is drawn, or to the mark when the panel is gone by then (the sign-in had ended). */
  function focusPanel() {
    requestAnimationFrame(() => {
      const panel = panelElement();
      (panel?.isConnected ? panel : mark())?.focus({ preventScroll: true });
    });
  }

  /** The menu's コメント一覧: opens the panel, or brings focus to it when it is open already. */
  function openPanel() {
    setState((s) => {
      s.menuOpen = false;
    });
    focusPanel();
    if (state.panel.open) return;
    setState((s) => {
      s.panel.open = true;
    });
    scheduleLayout();
    askRows();
  }

  /** The person asked for rows (opened the panel, pressed 再試行 or a filter), and has not been told what came. */
  let untold = false;

  function askRows() {
    untold = true;
    background(refreshPanel({ page: "ask" }));
  }

  /**
   * Once the rows the person asked for are in, whichever asking brought them, their count or what stands in their place
   * is read out (design-spec 6.10). Focus is elsewhere, on the panel (named by its heading alone until now) or on a
   * filter.
   */
  function readOutRows() {
    flush();
    const { none, noMatch } = words.t.overlay.panel;
    const notice = panelNotice();
    const shown = panelCount() ?? (notice === "none" ? none : notice === "noMatch" ? noMatch : null);
    if (!untold || !shown) return;
    untold = false;
    announce(shown);
  }

  /** Clears the panel without moving focus: closed by the person, or gone with the sign-in. */
  function dropPanel() {
    panelRun++;
    restoreRun++;
    resolvedPlaces.clear();
    rowElements.clear();
    setState((s) => {
      s.panel.open = false;
      s.panel.phase = "loading";
      s.panel.restoring = false;
      s.panel.resolved = [];
      s.panel.positions = {};
    });
    scheduleLayout();
  }

  /** × or Esc: the thread closes with the panel, and focus goes to the mark. A press outside leaves it open. */
  function closePanel() {
    closeView();
    dropPanel();
    focusMark();
  }

  /**
   * Asks for the rows (design-spec 6.13). `page` is how the open threads come: "ask" asks for them as when the page
   * opens (the pins and the mark's count with them), or waits for the page's own load when one is under way; "keep"
   * leaves them as they are. The resolved ones are always asked for. `quiet` keeps the rows in view meanwhile (after
   * one's own action); otherwise the panel shows loading. Only the latest asking counts.
   */
  async function refreshPanel(options: { page: "ask" | "keep"; quiet?: boolean }): Promise<void> {
    // Without rows in view (loading, or failed) there is nothing to keep: everything is asked for.
    if (options.quiet && state.panel.phase !== "ready") return refreshPanel({ page: "ask" });
    const run = ++panelRun;
    const path = state.pagePath;
    const current = () => run === panelRun && state.panel.open && state.pagePath === path;
    const setPanelPhase = (phase: Panel["phase"]) =>
      setState((s) => {
        s.panel.phase = phase;
      });
    if (!options.quiet) setPanelPhase("loading");
    const page = options.page === "keep" ? Promise.resolve(true) : (pageLoading ?? askPage());
    try {
      const [loaded, { threads: resolved }] = await Promise.all([
        page,
        props.api.thread.list({ status: "resolved", pagePath: path }),
      ]);
      let ready = loaded;
      // A later load of this page took over (再試行, a login): its answer is the one to show, now or already there.
      while (!ready && current() && pageLoading) ready = await pageLoading;
      if (!current()) return;
      if (!ready && state.phase !== "ready") {
        // The page could not load its comments (サーバーにつながらない); signing out closed the panel already.
        setPanelPhase("error");
        announce(words.t.overlay.failed.load);
        return;
      }
      if (!options.quiet) {
        // Places the page took out since (drawn again on the same path) are looked for again, as the pins' are (6.6).
        for (const [id, place] of resolvedPlaces) {
          if (place && isGone(place)) resolvedPlaces.delete(id);
        }
      }
      // Restored before the rows change, so that they change once, each in its place: a row that has focus keeps it.
      if (state.panel.filter !== "open") await restoreResolved(resolved, current);
      if (!current()) return;
      const both = reconcile(state.threads, resolved);
      const release = holdFocus();
      leaveOpen(state.threads.filter((thread) => !both.open.includes(thread)).map((thread) => thread.id));
      setState((s) => {
        s.panel.resolved = both.resolved;
      });
      measureRows(options.quiet === true);
      setPanelPhase("ready");
      release();
      readOutRows();
    } catch (error) {
      if (!current()) return;
      if (!isSignedOutError(error)) logError("could not load the comment list", error);
      // With nothing being written, the panel went with the sign-in.
      else if (!signInEnded()) return;
      // After one's own action the rows on show stay; the next asking puts them right.
      if (options.quiet) return;
      setPanelPhase("error");
      announce(words.t.overlay.failed.load);
    }
  }

  /** This page's open threads asked for again, as when it opens. */
  function askPage(): Promise<boolean> {
    const run = ++loadRun;
    return loadThreads(() => run === loadRun);
  }

  /**
   * Threads that are resolved now, or gone, leave the page's open ones: the mark counts them no more, and their pins go.
   * One whose window is open keeps its pin until it closes (design-spec 6.2).
   */
  function leaveOpen(ids: readonly string[]) {
    if (ids.length === 0) return;
    setState((s) => {
      const viewed = s.view?.id;
      s.extra = s.threads.find((t) => t.id === viewed && ids.includes(t.id)) ?? s.extra;
      s.threads = s.threads.filter((t) => !ids.includes(t.id));
      for (const id of ids) {
        delete s.found[id];
        if (id !== viewed) places.delete(id);
      }
    });
    scheduleLayout();
  }

  /**
   * A thread that is open (again) joins the page's open ones: the mark counts it, and its pin shows when its place is
   * found, by the same rules as on opening the page (design-spec 6.6).
   */
  function joinOpen(thread: Thread) {
    resolvedPlaces.delete(thread.id);
    if (!places.has(thread.id)) findPlaces([thread]);
    setState((s) => {
      if (s.extra?.id === thread.id) s.extra = null;
      s.threads = [...s.threads.filter((t) => t.id !== thread.id), thread].sort(byCreated);
      s.found[thread.id] = places.has(thread.id);
      s.panel.resolved = s.panel.resolved.filter((t) => t.id !== thread.id);
    });
    followPlace();
    if (state.panel.open) measureRows(true);
    scheduleLayout();
  }

  /** What the server says of a thread: someone else may have resolved or reopened it meanwhile. */
  function followStatus(thread: Thread) {
    const open = state.threads.some((t) => t.id === thread.id);
    if (thread.status === "resolved" && open) leaveOpen([thread.id]);
    else if (thread.status === "open" && !open) joinOpen(thread);
    else return;
    if (state.panel.open) background(refreshPanel({ page: "keep", quiet: true }));
  }

  /** Puts a newer copy of a thread wherever the page holds one: its window, its pin's thread, its row. */
  function update(thread: Thread) {
    const { comments, ...rest } = thread;
    setState((s) => {
      if (s.view?.id === thread.id) s.view.thread = thread;
      if (s.extra?.id === thread.id) s.extra = thread;
      s.threads = s.threads.map((t) => (t.id === thread.id ? thread : t));
      s.panel.resolved = s.panel.resolved.map((t) =>
        t.id === thread.id ? { ...t, ...rest, replyCount: comments.length - 1 } : t,
      );
    });
  }

  /**
   * Measures where the rows' places begin, to order them (design-spec 6.13): all of them when the rows are made, or
   * with `onlyNew` the rows not measured yet. A place that moves later does not reorder the list.
   */
  function measureRows(onlyNew: boolean) {
    // From the draft, which holds the writes just made; the store gives them back only after the next flush.
    setState((s) => {
      if (!onlyNew) s.panel.positions = {};
      const measure = (id: string, place: Place | null | undefined) => {
        if (onlyNew && s.panel.positions[id] !== undefined) return;
        s.panel.positions[id] = place ? positionOf(place) : null;
      };
      for (const thread of s.threads) measure(thread.id, s.found[thread.id] ? places.get(thread.id) : null);
      for (const thread of s.panel.resolved) {
        if (resolvedPlaces.has(thread.id)) measure(thread.id, resolvedPlaces.get(thread.id));
      }
    });
  }

  const notRestored = (threads: readonly ThreadSummary[]) => threads.filter((t) => !resolvedPlaces.has(t.id));
  /**
   * Restores the resolved threads not restored yet, to put them in the page's order (design-spec 6.13). A chunk at a
   * time, the page drawn in between; nothing is reported (6.6). False when `current` turned false on the way.
   */
  const restoreResolved = (resolved: readonly ThreadSummary[], current: () => boolean) =>
    inChunks(
      notRestored(resolved),
      restoreChunk,
      (chunk) => {
        // Another run (a filter pressed while an asking is under way) may have come to some of them in between.
        const threads = notRestored(chunk);
        const restored = restoreAnchors(threads.map((thread) => thread.anchor));
        threads.forEach((thread, i) => {
          const found = restored[i];
          resolvedPlaces.set(thread.id, found ? placeOf(found) : null);
        });
      },
      current,
    );

  let restoreRun = 0;
  /** The filter changes the rows on hand only; showing resolved ones the first time restores them (design-spec 6.13). */
  async function setFilter(filter: PanelFilter) {
    // A press here closes an open thread (design-spec 6.2), and one still on its way for a row stays shut too. Taken by
    // keyboard, it leaves a window open, with its 再試行.
    if (!state.view) letGo();
    untold = true;
    setState((s) => {
      s.panel.filter = filter;
    });
    // An asking under way restores once its rows are in.
    if (state.panel.phase !== "ready") return;
    if (filter !== "open") await restoreForFilter();
    readOutRows();
  }

  /** The list waits (loading) until the resolved rows are in the page's order. A later press takes over. */
  async function restoreForFilter() {
    const resolved = state.panel.resolved;
    if (notRestored(resolved).length === 0) return;
    const run = ++restoreRun;
    const path = state.pagePath;
    const current = () => run === restoreRun && state.panel.open && state.pagePath === path;
    setState((s) => {
      s.panel.restoring = true;
    });
    const done = await restoreResolved(resolved, current);
    if (run !== restoreRun) return;
    // Measured before the rows show, so that they appear in their order at once.
    if (done) measureRows(true);
    setState((s) => {
      s.panel.restoring = false;
    });
  }

  function retryPanel(e: MouseEvent) {
    // A finger's press has left an open thread open: 再試行 is gone before Kobalte looks at what was pressed. Pressed
    // from the keyboard (no `detail`), it keeps the thread (design-spec 6.2).
    if (state.view && e.detail > 0) {
      closeView(true, e.target as Node);
      flush();
      if (state.phase === "signed-out") return;
    }
    // 再試行 goes with the failure: focus stays in the panel.
    focusPanel();
    askRows();
  }

  /**
   * Thread `id` is to open from `pressed`, its row or pin: true when it may. Another one that is open closes first, so
   * that its pin goes if it is resolved, and focus moves into the window as it opens again. The one that is open already
   * stays, with what is being written in it, and takes the focus; one that could not load is tried again. Once the
   * sign-in ended nothing opens: all of it closes with a thread kept until then.
   */
  function makeWay(id: string, pressed: HTMLElement | undefined): boolean {
    const view = state.view;
    if (view?.id === id) {
      lookAgain(id);
      // Back beside its pin, when the page had hidden the place and shows it again.
      const at = openingAt(id);
      setState((s) => {
        if (s.view) s.view.at = at;
      });
      layoutNow();
      if (at === "pin") revealPlace(id);
      focusFirst(openWindow(), windowFocus() === "window");
      if (view.status === "failed") background(retryView());
      return false;
    }
    if (view) {
      closeView(true, pressed);
      flush();
    }
    return state.phase !== "signed-out";
  }

  /**
   * A row pressed (design-spec 6.13): the place comes into view and its thread opens beside the pin, the panel left
   * open; a comment with no pin to show (its target not found, or hidden on the page) opens left of the panel. Nothing
   * opens while the comment field is open.
   */
  function openRow(id: string) {
    if (pinsInert() || !makeWay(id, rowElements.get(id))) return;
    const open = state.threads.find((thread) => thread.id === id);
    if (!open) return background(openFromLink(id, true));
    lookAgain(id);
    const at = openingAt(id);
    openThread(open, at, true);
    if (at === "pin") revealPlace(id);
  }

  /**
   * A place the page took out (drawn again on the same path) is looked for again before it is shown, as for the pins
   * (6.6), and its pin is placed again, from which showPlace tells whether to scroll.
   */
  function lookAgain(id: string) {
    if (!isDetached(id)) return;
    restoreAgain();
    layoutNow();
  }

  /**
   * Brings a pressed row's or pin's place into view: as Tab does for a pin (design-spec 6.10); on a phone, above the
   * thread that opens from the bottom.
   */
  function revealPlace(id: string) {
    if (!phone()) return showPlace(id);
    const place = places.get(id);
    if (!place) return;
    // The thread's sheet is drawn and sized a frame after it opens.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const sheet = props.host.shadowRoot?.querySelector(".wt-window");
        if (sheet) scrollAbove(place, sheet.getBoundingClientRect().top, sizeOf("pin"));
      }),
    );
  }

  /** Gives focus to a row, brought into view in the list, or to the panel without one; false when the panel is closed. */
  function focusInPanel(id: string | null): boolean {
    if (!state.panel.open) return false;
    const row = id === null ? undefined : rowElements.get(id);
    if (row?.isConnected) {
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: "nearest" });
    } else panelElement()?.focus({ preventScroll: true });
    return true;
  }

  /**
   * Focus after 解決 or 未解決に戻す closed the thread with the panel open: its row, or when that left the list the next
   * one, else the one before, else the panel (design-spec 6.13).
   */
  function focusAfterChange(before: string[], id: string) {
    requestAnimationFrame(() => focusInPanel(focusAfterLeaving(before, shownIds(), id)));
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
      covered: (element) => state.panelLeft !== null && element.getBoundingClientRect().left >= state.panelLeft,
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

  /** The window that is open, not one that is closing: that is in the document until a timer of Kobalte's takes it out. */
  const openWindow = () => props.host.shadowRoot?.querySelector<HTMLElement>(".wt-window[data-expanded]") ?? undefined;

  let focusHome: (() => boolean) | undefined;
  /**
   * When what had focus was replaced or became disabled (a state swapped, the sent reply's button), focus would fall
   * to the page. It goes to the open window's first control instead, else where `home` puts it (true when it did),
   * else to the mark, or the comment list on a phone, which hides the mark. A `home` counts for every change drawn in
   * the same frame: one without (a thread's answer came) must not send the focus to the mark first.
   */
  function keepFocus(home?: () => boolean) {
    focusHome = home ?? focusHome;
    requestAnimationFrame(() => {
      const toHome = focusHome;
      focusHome = undefined;
      // What is closing takes the focus with it, before or after this frame.
      const active = deepActiveElement();
      if (active && !active.closest(".wt-window[data-closed], .wt-menu[data-closed]")) return;
      const open = openWindow();
      if (open) focusFirst(open);
      else if (!toHome?.() && !(phone() && focusInPanel(null))) mark()?.focus({ preventScroll: true });
    });
  }

  /**
   * Called before a change that may take what has focus off the screen; what it returns is called after. Focus in the
   * comment list, or in a thread opened from it, stays there (design-spec 6.13). Focus on the page is not touched.
   */
  function holdFocus(): () => void {
    const active = props.host.shadowRoot?.activeElement;
    if (!active) return () => {};
    const before = shownIds();
    const row =
      before.find((id) => rowElements.get(id) === active) ?? (state.view?.fromRow ? state.view.id : undefined);
    if (row === undefined) return () => keepFocus();
    return () => keepFocus(() => focusInPanel(focusAfterLeaving(before, shownIds(), row)));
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
    if (state.phase === "signed-out") resetSignedOut();
  }

  /** Closing what stayed open after the sign-in ended leaves the signed-out state: nothing but the mark. */
  function resetSignedOut() {
    reset();
    dropPanel();
  }

  async function submitComment() {
    const compose = state.compose;
    const place = composePlace;
    const path = state.pagePath;
    if (!compose || !place || compose.sending || compose.body.trim() === "") return;
    // False once it was cancelled: the field may be open again by then, for another comment.
    const sending = () => composePlace === place;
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
      changed(thread.id);
      // Saved for the page it was made on; after a move inside a SPA this page is another one.
      if (state.pagePath !== path) return announce(words.t.overlay.announce.commented);
      if (sending()) {
        composePlace = null;
        setSelectedElement(undefined);
        setState((s) => {
          s.compose = null;
          s.selected = null;
        });
        focusMark();
      }
      places.set(thread.id, place);
      joinOpen(thread);
      announce(words.t.overlay.announce.commented);
      background(report([thread]));
      background(sendScreenshot(thread.id, place));
    } catch (error) {
      // An ended sign-in fails the post like any failure: the field and its text stay (design-spec 1.3, 6.1).
      if (isSignedOutError(error)) signInEnded();
      else logError("could not post the comment", error);
      const failed = sending();
      setState((s) => {
        if (!s.compose || !failed) return;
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
      // The same thread, closed and opened again meanwhile, may have its screenshot already.
      revokeScreenshot();
      screenshotUrl = url;
      setState((s) => {
        s.screenshot = { src: url, ...size };
      });
    } catch (error) {
      logError("could not load the screenshot", error);
    }
  }

  const freshView = (view: Pick<View, "id" | "thread" | "at" | "status" | "lost" | "fromRow">): View => ({
    ...view,
    retrying: false,
    reply: "",
    replying: false,
    replyFailed: false,
    changing: false,
    changeFailed: false,
  });

  function openThread(thread: Thread, at: View["at"], fromRow = false) {
    letGo();
    const lost = !places.has(thread.id);
    setState((s) => {
      s.menuOpen = false;
      s.view = freshView({ id: thread.id, thread, at, status: "ready", lost, fromRow });
    });
    if (lost) background(loadScreenshot(thread));
    else revokeScreenshot();
    background(refreshView(thread.id));
  }

  function openLost(index: number) {
    const id = lostIds()[index];
    const thread = state.threads.find((t) => t.id === id);
    if (thread) openThread(thread, "mark");
  }

  /** Asks the server again when a thread opens (design-spec 6.1: others' replies show when it is opened). */
  async function refreshView(id: string) {
    const asked = changedAt.get(id);
    const closed = () => state.view?.id !== id;
    /** Changed here after this was asked: the page knows more of the thread than what comes back. */
    const older = () => changedAt.get(id) !== asked;
    const show = (status: "ready" | "failed") =>
      setState((s) => {
        if (s.view?.id !== id) return;
        s.view.status = status;
      });
    try {
      const { thread } = await props.api.thread.get({ id });
      if (closed()) return;
      if (!older()) {
        followStatus(thread);
        update(thread);
      }
      show("ready");
      scheduleLayout();
      keepFocus();
    } catch (error) {
      if (closed()) return;
      if (isSignedOutError(error)) {
        // The reply begun shows again, to be copied, if 「読み込めませんでした」 stood in its place.
        if (signInEnded()) show("ready");
        return;
      }
      if (reasonOf(error) === "THREAD_DELETED") return markDeleted(id);
      logError("could not load the comment", error);
      show(older() ? "ready" : "failed");
      keepFocus();
    }
  }

  function markDeleted(id: string) {
    const viewed = state.view?.id === id;
    if (viewed) announce(words.t.overlay.thread.deleted);
    const release: () => void = viewed ? keepFocus : holdFocus();
    changed(id);
    places.delete(id);
    resolvedPlaces.delete(id);
    setState((s) => {
      s.threads = s.threads.filter((t) => t.id !== id);
      delete s.found[id];
      s.panel.resolved = s.panel.resolved.filter((t) => t.id !== id);
      if (s.extra?.id === id) s.extra = null;
      if (s.view?.id === id) {
        s.view.status = "deleted";
        // The pin is gone; the window stays where it can, above the mark (left of the panel while it is open).
        s.view.at = "mark";
      }
    });
    scheduleLayout();
    release();
    // A row that opened a deleted comment: the list is asked for again, as when it opens (design-spec 6.13).
    if (state.panel.open && viewed && state.view?.fromRow) background(refreshPanel({ page: "ask" }));
  }

  async function retryView() {
    const view = state.view;
    if (!view || view.retrying) return;
    const { id, thread, fromRow } = view;
    const setRetrying = (retrying: boolean) =>
      setState((s) => {
        if (s.view?.id === id) s.view.retrying = retrying;
      });
    setRetrying(true);
    try {
      if (thread) await refreshView(id);
      else await openFromLink(id, fromRow);
    } finally {
      setRetrying(false);
    }
  }

  /**
   * `#wild-thread=<id>`: the comment list's "ページで開く" (02-01, section 2); `fromRow`: a resolved row of the comment
   * list on the page (design-spec 6.13). An open thread opens at its pin, or above the mark when it has none to show.
   * A resolved one is restored now and shown only while open.
   */
  async function openFromLink(id: string, fromRow = false) {
    const known = state.threads.find((t) => t.id === id);
    if (known) return openThread(known, openingAt(id), fromRow);
    const run = letGo(fromRow ? id : null);
    const from = document.activeElement;
    /**
     * After a row was pressed, focus went on to something of the page (a field being typed in): the thread stays shut,
     * unless its window is open already, for 再試行.
     */
    const wentOn = () => {
      const now = document.activeElement;
      const elsewhere = now !== from && now !== props.host && now !== document.body && now !== null;
      return fromRow && elsewhere && state.view?.id !== id;
    };
    let thread: Thread;
    try {
      ({ thread } = await props.api.thread.get({ id }));
    } catch (error) {
      const late = run !== openRun;
      if (!late) letGo();
      if (isSignedOutError(error)) return void signInEnded();
      if (late || wentOn()) return;
      const deleted = reasonOf(error) === "THREAD_DELETED";
      if (!deleted) logError("could not load the comment", error);
      setState((s) => {
        s.view = freshView({
          id,
          thread: null,
          at: "mark",
          status: deleted ? "deleted" : "failed",
          lost: false,
          fromRow,
        });
      });
      // From a row, the list loses the row and is asked for again (design-spec 6.13).
      if (deleted && fromRow) {
        flush();
        markDeleted(id);
      }
      return;
    }
    // Another thread was opened, or this one let go, while it was on its way.
    if (run !== openRun) return;
    letGo();
    if (wentOn()) return;
    if (thread.pagePath !== state.pagePath) {
      console.info(`[wild-thread] comment ${id} belongs to ${thread.pagePath}, not this page`);
      // A window left from an earlier failure (再試行) closes; there is nothing on this page to show.
      if (state.view?.id === id) closeView();
      return;
    }
    // The comment list, opened while it was on its way, may have brought it as open: someone reopened it. It opens as
    // the page holds it; opening asks the server for its state once more.
    const listed = state.threads.find((t) => t.id === id);
    if (listed) thread = listed;
    else if (thread.status === "resolved") {
      findPlaces([thread]);
      setState((s) => {
        s.extra = thread;
      });
    } else joinOpen(thread);
    const at = openingAt(thread.id);
    openThread(thread, at, fromRow);
    layoutNow();
    if (fromRow && at === "pin") revealPlace(thread.id);
  }

  /** What the thread's window gives focus back to on closing (viewReturn). */
  let lastViewReturn: HTMLElement | undefined;

  /**
   * `outside`: closed by a press elsewhere, which keeps the focus it took; `pressed` is what was pressed. A thread kept
   * for after the sign-in stays kept then (the press may be on the mark, for its menu's ログイン); closed with × or Esc,
   * it is let go (design-spec 6.2).
   */
  function closeView(outside = false, pressed: Node | null = null) {
    letGo();
    const view = state.view;
    if (!view) return;
    const fromRow = view.fromRow ? view.id : null;
    if (outside) lastViewReturn = undefined;
    else if (pendingThreadId === view.id) pendingThreadId = null;
    const extra = state.extra?.id === view.id;
    if (extra) places.delete(view.id);
    revokeScreenshot();
    setState((s) => {
      s.view = null;
      if (extra) s.extra = null;
    });
    scheduleLayout();
    if (!outside) focusAfterWindow(fromRow);
    if (state.phase !== "signed-out") return;
    resetSignedOut();
    // The press may have been on something that goes now, a row of the comment list.
    if (pressed && props.host.shadowRoot?.contains(pressed)) keepFocus();
  }

  /**
   * The window gives focus back to what it opened from. A row may have been scrolled out of the list meanwhile. What
   * it opened from may be gone as well (a resolved thread's pin, every pin once signed out, a row that left the list):
   * the panel takes the focus for a row, else the mark.
   */
  function focusAfterWindow(fromRow: string | null) {
    if (fromRow === null) return keepFocus();
    keepFocus(() => focusInPanel(fromRow));
    requestAnimationFrame(() => {
      const row = rowElements.get(fromRow);
      if (row && deepActiveElement() === row) row.scrollIntoView({ block: "nearest" });
    });
  }

  async function submitReply() {
    const view = state.view;
    const thread = view?.thread;
    if (!view || !thread || view.replying || view.reply.trim() === "") return;
    const path = state.pagePath;
    setState((s) => {
      if (!s.view) return;
      s.view.replying = true;
      s.view.replyFailed = false;
    });
    // False once the window it was sent from closed: another thread, or this one again, may be open by then.
    const sending = () => state.view?.id === thread.id && state.view.replying;
    try {
      const { comment, thread: summary } = await props.api.thread.reply({ threadId: thread.id, body: view.reply });
      changed(thread.id);
      // Saved on the page it was made on, like a comment.
      if (state.pagePath !== path) return announce(words.t.overlay.announce.replied);
      const here = sending();
      const release: () => void = here ? keepFocus : holdFocus();
      const next = withSummary(threadOf(thread.id) ?? thread, summary);
      // Asked for again meanwhile, the thread may hold the reply already.
      if (!next.comments.some((c) => c.id === comment.id)) next.comments = [...next.comments, comment];
      if (summary.status !== thread.status) followStatus(next);
      // A reply to a resolved comment: the list's resolved ones are asked for again (design-spec 6.13).
      else if (state.panel.open && summary.status === "resolved") {
        background(refreshPanel({ page: "keep", quiet: true }));
      }
      update(next);
      announce(words.t.overlay.announce.replied);
      if (here) {
        setState((s) => {
          if (!s.view) return;
          s.view.reply = "";
          s.view.replying = false;
        });
        // The new reply is at the end of the list; bring it into view.
        requestAnimationFrame(() => {
          const list = props.host.shadowRoot?.querySelector(".wt-window .wt-comments");
          list?.scrollTo({ top: list.scrollHeight });
        });
      }
      release();
    } catch (error) {
      const here = sending();
      if (isSignedOutError(error)) signInEnded(here);
      else if (reasonOf(error) === "THREAD_DELETED") return markDeleted(thread.id);
      else logError("could not reply", error);
      setState((s) => {
        if (!s.view || !here) return;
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
    const path = state.pagePath;
    setState((s) => {
      if (!s.view) return;
      s.view.changing = true;
      s.view.changeFailed = false;
    });
    // As for a reply: false once the window it was pressed in closed.
    const pressedHere = () => state.view?.id === thread.id && state.view.changing;
    // The comment list's rows before the change, for where focus goes if this one leaves them (design-spec 6.13).
    const before = shownIds();
    try {
      const { thread: summary } =
        to === "resolved"
          ? await props.api.thread.resolve({ threadId: thread.id })
          : await props.api.thread.reopen({ threadId: thread.id });
      changed(thread.id);
      const { resolved, reopened } = words.t.overlay.announce;
      announce(to === "resolved" ? resolved : reopened);
      if (state.pagePath !== path) return;
      const here = pressedHere();
      const next = withSummary(threadOf(thread.id) ?? thread, summary);
      // Resolved, the window closes (design-spec 6.2); reopened, only when its row leaves 「解決済み」 (6.13).
      const closes = here && (to === "resolved" || (state.panel.open && !inFilter("open", state.panel.filter)));
      const release = !closes ? holdFocus() : state.panel.open ? () => focusAfterChange(before, thread.id) : focusMark;
      if (closes) revokeScreenshot();
      setState((s) => {
        if (!s.view || !here) return;
        s.view.changing = false;
        if (!closes) return;
        s.view = null;
        if (s.extra?.id === thread.id) s.extra = null;
      });
      if (to === "resolved") {
        // In the comment list it becomes a resolved row where it was, its place kept for the order.
        if (state.panel.open) resolvedPlaces.set(thread.id, places.get(thread.id) ?? null);
        leaveOpen([thread.id]);
        setState((s) => {
          if (s.panel.open) s.panel.resolved = [...s.panel.resolved.filter((t) => t.id !== thread.id), summary];
        });
      } else {
        joinOpen(next);
        background(report([next]));
      }
      update(next);
      release();
      if (state.panel.open) background(refreshPanel({ page: "keep", quiet: true }));
    } catch (error) {
      const here = pressedHere();
      if (isSignedOutError(error)) signInEnded(here);
      else if (reasonOf(error) === "THREAD_DELETED") return markDeleted(thread.id);
      else logError("could not change the comment's status", error);
      setState((s) => {
        if (!s.view || !here) return;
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
    // From a row, the next comment is chosen in the list (design-spec 6.13).
    if (view?.at !== "mark" || view.fromRow || list.length < 2) return undefined;
    const index = list.indexOf(view.id);
    if (index < 0) return undefined;
    return {
      previous: index > 0 ? () => openLost(index - 1) : null,
      next: index < list.length - 1 ? () => openLost(index + 1) : null,
    };
  };
  /** A comment with no pin to open beside opens left of the panel while it is open, level with the mark (6.13). */
  const besidePanel = () => state.panel.open && state.view?.at === "mark";
  const viewAnchor = () => {
    const view = state.view;
    if (!view) return undefined;
    return view.at === "pin" ? pinElements()[view.id] : besidePanel() ? panelAnchor() : mark();
  };
  // The window gives focus back to what it opened from after it closed, when the open comment is already cleared:
  // the row of the comment list, the pin, or the mark (its menu's 対象が見つからないコメント).
  const viewReturn = () => {
    const view = state.view;
    if (view) {
      const from = view.fromRow ? rowElements.get(view.id) : view.at === "pin" ? pinElements()[view.id] : mark();
      lastViewReturn = from ?? lastViewReturn;
    }
    return lastViewReturn;
  };
  // Plain functions, not conditions written in the JSX: Solid would turn those into memos, and Kobalte reads these
  // values from its positioning effect, where no memo may be created.
  const windowPlacement = () =>
    state.view?.at === "pin" ? "right-start" : besidePanel() ? ("left-end" as const) : "top-end";
  const windowShift = () => (state.view?.at === "pin" ? -spaceOf("4") : undefined);
  const windowGutter = () => (state.view?.at === "pin" ? undefined : besidePanel() ? spaceOf("16") : spaceOf("10"));
  const windowFocus = () => (touch() ? "window" : "field");
  /** Room the panel takes at the screen's right edge, which windows keep clear of. */
  const rightInset = () => (state.panelLeft === null ? undefined : viewOf().width - state.panelLeft);

  const panelRows = createMemo(() => {
    if (!state.panel.open) return [];
    const open = new Set(state.threads.map((thread) => thread.id));
    return orderRows(
      [
        ...state.threads.map((thread) => openRowData(thread, state.found[thread.id] !== false)),
        ...state.panel.resolved.filter((thread) => !open.has(thread.id)).map(resolvedRow),
      ],
      state.panel.positions,
    );
  });
  const shownRows = createMemo(() => panelRows().filter((row) => inFilter(row.status, state.panel.filter)));
  const shownIds = () => shownRows().map((row) => row.id);
  const panelNotice = () =>
    noticeOf({
      loading: state.panel.phase === "loading" || (state.panel.restoring && state.panel.filter !== "open"),
      failed: state.panel.phase === "error",
      open: state.threads.length,
      resolved: state.panel.resolved.length,
      shown: shownRows().length,
    });
  const panelCount = () => {
    const notice = panelNotice();
    if (notice === "loading" || notice === "error") return undefined;
    return countOf(words.t.overlay.panel, state.panel.filter, state.threads.length, state.panel.resolved.length);
  };
  const rowDate = (iso: string) => ({ text: formatDate(words.locale, new Date(iso)), iso });
  const viewLost = () => state.view?.lost === true && state.view.status !== "deleted";

  return (
    <div class={["wt-overlay", { "wt-overlay--sheet": sheetOpen(), "wt-overlay--panel": state.panel.open }]}>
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
                if (state.view?.id === id) return closeView();
                const thread = threadOf(id);
                if (!thread || !makeWay(id, pinElements()[id])) return;
                openThread(thread, "pin");
                // On a phone the thread takes the list's place at the bottom, and may reach higher (design-spec 6.13).
                if (state.panel.open && phone()) revealPlace(id);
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

      {/* Before the dock: both are on the dock's layer, and the mark stays over the panel (design-spec 6.13). */}
      <Show when={state.panel.open}>
        <CommentPanel
          ref={setPanelElement}
          anchorRef={setPanelAnchor}
          count={panelCount()}
          filter={state.panel.filter}
          onFilter={(filter) => background(setFilter(filter))}
          listHref={listHref()}
          notice={panelNotice()}
          onRetry={retryPanel}
          onClose={closePanel}
        >
          {/* Keyed by id, so a row keeps its element (and focus) while its thread is updated. */}
          <For each={shownRows()} keyed={(row) => row.id}>
            {(row) => (
              <PanelRow
                ref={(el: HTMLButtonElement) => {
                  rowElements.set(row().id, el);
                }}
                current={state.view?.id === row().id || state.panel.opening === row().id}
                disabled={pinsInert()}
                onOpen={() => openRow(row().id)}
                place={row().anchor}
                date={rowDate(row().updatedAt)}
                firstComment={row().firstComment.body}
                author={row().firstComment.authorName}
                replies={row().replies}
                lost={row().lost}
                resolved={row().status === "resolved"}
              />
            )}
          </For>
        </CommentPanel>
      </Show>

      <Dock
        state={dockState()}
        open={state.threads.length}
        lost={lostIds().length}
        touch={touch()}
        menuOpen={state.menuOpen}
        onMenuOpenChange={(open) => {
          // An open thread closes, as with a press outside it (design-spec 6.2). Kobalte tells its window of a mouse's
          // press on the mark only, not of a finger's (the menu is on top by then) or a key's.
          if (open && state.view) closeView(true, mark());
          setState((s) => {
            s.menuOpen = open;
          });
        }}
        onAddComment={addComment}
        onOpenList={openPanel}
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
        rightInset={rightInset()}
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
        onClose={(by, pressed) => closeView(by === "outside", pressed)}
        anchor={viewAnchor()}
        toggle={state.view ? pinElements()[state.view.id] : undefined}
        returnFocus={viewReturn()}
        // A touch screen keeps its keyboard down while the comments are read (focus goes to the window itself).
        initialFocus={windowFocus()}
        placement={windowPlacement()}
        // overlay.html: beside a pin, the window's top is a little above the pin's; above the mark, it keeps the
        // menu's distance. panel.html: left of the panel, 16px away.
        shift={windowShift()}
        overlap={state.view?.at === "pin"}
        gutter={windowGutter()}
        rightInset={rightInset()}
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
