// P1 (ページに重ねる) on the fictional site: the host site loads this module instead of overlay.js when the page is
// opened with ?ui-gallery=dock. ?state=menu|picking|offline|signed-out|idle, &touch=1 for the tap wording. As in
// docs/mocks/overlay.html, the menu starts open for menu, offline and signed-out. Choosing 対象が見つからないコメント
// opens a window above the mark, inside the same shadow root (for the E2E of the window there).

import { render } from "@solidjs/web";
import { pageDictionaries } from "@wild-thread/i18n";
import {
  Button,
  CheckIcon,
  Dock,
  type DockProps,
  LostTag,
  loadFonts,
  mountShadowRoot,
  PageWindow,
  PlaceQuote,
  PortalProvider,
  TextArea,
  useWords,
  WindowHeader,
  WordsProvider,
} from "@wild-thread/ui";
import { createSignal } from "solid-js";
import { fontBase, locale, query } from "./setup";

const asked = query.get("state") ?? "idle";
const state: DockProps["state"] = asked === "picking" || asked === "offline" || asked === "signed-out" ? asked : "idle";
const lang = locale();
const mount = mountShadowRoot({ lang });
void loadFonts(fontBase);

function App() {
  const words = useWords();
  const [menuOpen, setMenuOpen] = createSignal(asked === "menu" || asked === "offline" || asked === "signed-out");
  const [lostOpen, setLostOpen] = createSignal(false);
  const [mark, setMark] = createSignal<HTMLButtonElement>();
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
        markRef={setMark}
      />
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
