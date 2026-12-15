// P4 (ポップアップ), as in docs/mocks/extension-popup.png. ?state=checking|offline|empty|setup shows the other states
// (setup: a server not set up yet, 接続中 alone).
import { Button, PopupLayout, PopupStatus, TextField, useWords } from "@wild-thread/ui";
import { Show } from "solid-js";
import { mountPage, query } from "./setup";

function Popup() {
  const words = useWords();
  const state = query.get("state");
  return (
    <div class="g-popup-page">
      <div class="g-popup-frame">
        <PopupLayout>
          <form class="wt-popup__form" novalidate onSubmit={(e) => e.preventDefault()}>
            <TextField
              size="popup"
              name="server-url"
              type="url"
              autocomplete="off"
              label={words.t.popup.serverUrl}
              defaultValue={state === "empty" ? "" : "https://review.example.com"}
            />
            <Button variant="primary" size="popup" type="submit">
              {words.t.popup.save}
            </Button>
          </form>
          <Show when={state !== "empty"}>
            <PopupStatus
              state={state === "checking" || state === "offline" ? state : "connected"}
              project={state === "setup" ? undefined : "サイトリニューアル"}
            />
          </Show>
        </PopupLayout>
      </div>
    </div>
  );
}

mountPage(() => <Popup />);
