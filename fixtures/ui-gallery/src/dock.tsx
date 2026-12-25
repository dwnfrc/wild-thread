// P1 (ページに重ねる) on the fictional site: the host site loads this module instead of overlay.js when the page is
// opened with ?ui-gallery=dock. ?state=menu|picking|offline|signed-out|idle|panel, &touch=1 for the tap wording. As in
// docs/mocks/overlay.html, the menu starts open for menu, offline and signed-out. Choosing 対象が見つからないコメント
// opens a window above the mark, inside the same shadow root (for the E2E of the window there). Choosing コメント一覧
// (or ?state=panel) opens the comment list's panel with the mock's rows (design-spec 6.13).

import { render } from "@solidjs/web";
import { pageDictionaries } from "@wild-thread/i18n";
import {
  Button,
  CheckIcon,
  CommentPanel,
  Dock,
  type DockProps,
  LostTag,
  loadFonts,
  mountShadowRoot,
  PageWindow,
  type PanelFilter,
  PanelRow,
  PlaceQuote,
  PortalProvider,
  TextArea,
  useWords,
  WindowHeader,
  WordsProvider,
} from "@wild-thread/ui";
import { createSignal, For } from "solid-js";
import { fontBase, locale, query } from "./setup";

const asked = query.get("state") ?? "idle";
/** The pricing page's comments of docs/features/mocks/20261215-2317_on-page-comment-list/panel.html. */
const panelRows = [
  {
    id: "cta",
    kind: "element",
    text: "申し込みはこちら",
    date: "12/06",
    author: "加藤",
    replies: 1,
    lost: false,
    resolved: false,
    body: "ボタンの文言をもう少し具体的にしたいです。何が始まるのかが分からない。",
  },
  {
    id: "table",
    kind: "element",
    text: "プランの比較の表",
    date: "12/06",
    author: "田中",
    replies: 0,
    lost: false,
    resolved: false,
    body: "The yearly plan price looks wrong.",
  },
  {
    id: "save",
    kind: "text",
    text: "年額なら2か月分お得",
    date: "12/05",
    author: "田中",
    replies: 2,
    lost: true,
    resolved: false,
    body: "割引は2か月分ではなく1か月分です",
  },
  {
    id: "done",
    kind: "text",
    text: "3つの特長",
    date: "12/04",
    author: "田中",
    replies: 1,
    lost: false,
    resolved: true,
    body: "4つでは？",
  },
] as const;
const state: DockProps["state"] = asked === "picking" || asked === "offline" || asked === "signed-out" ? asked : "idle";
const lang = locale();
const mount = mountShadowRoot({ lang });
void loadFonts(fontBase);

function App() {
  const words = useWords();
  const [menuOpen, setMenuOpen] = createSignal(asked === "menu" || asked === "offline" || asked === "signed-out");
  const [lostOpen, setLostOpen] = createSignal(false);
  const [mark, setMark] = createSignal<HTMLButtonElement>();
  const [panelOpen, setPanelOpen] = createSignal(asked === "panel");
  const [filter, setFilter] = createSignal<PanelFilter>("open");
  const [current, setCurrent] = createSignal<string | null>(null);
  let panel: HTMLElement | undefined;
  const shown = () => panelRows.filter((row) => filter() === "all" || (filter() === "resolved") === row.resolved);
  const countOf = (f: PanelFilter) => {
    const t = words.t.overlay.panel;
    const resolved = panelRows.filter((row) => row.resolved).length;
    const open = panelRows.length - resolved;
    return f === "open" ? t.openCount(open) : f === "resolved" ? t.resolvedCount(resolved) : t.allCount(open, resolved);
  };
  return (
    <>
      <Dock
        state={state}
        open={3}
        lost={1}
        touch={query.get("touch") === "1"}
        menuOpen={menuOpen()}
        onMenuOpenChange={setMenuOpen}
        onOpenLost={() => setLostOpen(true)}
        onOpenList={() => {
          setPanelOpen(true);
          requestAnimationFrame(() => panel?.focus());
        }}
        markRef={setMark}
      />
      {panelOpen() && (
        <CommentPanel
          ref={(el: HTMLElement) => {
            panel = el;
          }}
          count={countOf(filter())}
          filter={filter()}
          onFilter={setFilter}
          listHref="#"
          notice={shown().length === 0 ? "noMatch" : null}
          onRetry={() => {}}
          onClose={() => {
            setPanelOpen(false);
            mark()?.focus();
          }}
        >
          <For each={shown()}>
            {(row) => (
              <PanelRow
                current={current() === row.id}
                disabled={false}
                onOpen={() => setCurrent(row.id)}
                place={{ kind: row.kind, text: row.text }}
                date={{ text: row.date, iso: `2026-${row.date.replace("/", "-")}` }}
                firstComment={row.body}
                author={row.author}
                replies={row.replies}
                lost={row.lost}
                resolved={row.resolved}
              />
            )}
          </For>
        </CommentPanel>
      )}
      <PageWindow
        open={lostOpen()}
        onClose={() => setLostOpen(false)}
        anchor={mark()}
        returnFocus={mark()}
        placement="top-end"
        labelledBy="g-lost-quote"
      >
        <WindowHeader onClose={() => setLostOpen(false)}>
          <LostTag />
          <PlaceQuote id="g-lost-quote" kind="text" text="年額なら2か月分お得" />
        </WindowHeader>
        <form class="wt-window__form" onSubmit={(e) => e.preventDefault()}>
          <TextArea name="body" label={words.t.overlay.thread.field} placeholder={words.t.overlay.thread.field} />
          <div class="wt-window__actions">
            <Button variant="quiet" size="overlay">
              <CheckIcon size="small" />
              {words.t.overlay.thread.resolve}
            </Button>
          </div>
        </form>
      </PageWindow>
    </>
  );
}

render(
  () => (
    <WordsProvider locale={lang} dictionaries={pageDictionaries}>
      <PortalProvider mount={mount.portal}>
        <App />
      </PortalProvider>
    </WordsProvider>
  ),
  mount.app,
);
