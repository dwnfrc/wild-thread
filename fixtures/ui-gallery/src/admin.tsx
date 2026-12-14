// P3 (ヘッダーと紙) with the comment list's heading and row of controls, as in docs/mocks/comment-list.png.
// ?state=export opens the export menu, ?state=delete the confirmation; ?mode=local drops "ログアウト".

import { space } from "virtual:wild-thread/tokens";
import {
  AdminLayout,
  AdminTitle,
  Button,
  Chip,
  ConfirmDialog,
  MenuButton,
  MenuContent,
  MenuItem,
  MenuRoot,
  Select,
  useWords,
} from "@wild-thread/ui";
import { createSignal } from "solid-js";
import { mountPage, query } from "./setup";

function Comments() {
  const words = useWords();
  const t = () => words.t.admin;
  const [filter, setFilter] = createSignal<"open" | "resolved" | "all">("open");
  const pages = ["all", "/", "/pricing"];
  const [page, setPage] = createSignal("all");
  // The local mock opens pages on this PC (docs/mocks/comment-list.html?mode=local).
  const [env, setEnv] = createSignal(query.get("mode") === "local" ? "localhost:5173" : "staging.example.com");
  const [exportOpen, setExportOpen] = createSignal(query.get("state") === "export");
  const [confirm, setConfirm] = createSignal(query.get("state") === "delete");
  return (
    <AdminLayout
      projectName="サイトリニューアル"
      current="comments"
      hrefs={{ comments: "?", settings: "?" }}
      user={{ name: "加藤" }}
      onLogout={query.get("mode") === "local" ? undefined : () => {}}
    >
      <AdminTitle title={t().title.comments} count={t().title.openCount(4)} />
      <div class="g-bar">
        <Chip pressed={filter() === "open"} onChange={() => setFilter("open")}>
          {t().filter.open}
        </Chip>
        <Chip pressed={filter() === "resolved"} onChange={() => setFilter("resolved")}>
          {t().filter.resolved}
        </Chip>
        <Chip pressed={filter() === "all"} onChange={() => setFilter("all")}>
          {t().filter.all}
        </Chip>
        <Select
          appearance="chip"
          label={t().filter.allPages}
          options={pages}
          value={page()}
          onChange={setPage}
          noTranslate={(p) => p !== "all"}
          format={(p) => (p === "all" ? t().filter.allPages : p)}
        />
        <span class="g-spacer" />
        <Select
          label={t().environment.label}
          options={["staging.example.com", "localhost:5173"]}
          value={env()}
          onChange={setEnv}
          noTranslate={() => true}
        />
        <MenuRoot open={exportOpen()} onOpenChange={setExportOpen} placement="bottom-end" gutter={space["8"]}>
          <MenuButton>{t().action.export}</MenuButton>
          <MenuContent size="admin">
            <MenuItem>{t().action.copyMarkdown}</MenuItem>
            <MenuItem>{t().action.downloadMarkdown}</MenuItem>
            <MenuItem>{t().action.downloadJson}</MenuItem>
          </MenuContent>
        </MenuRoot>
        <Button size="admin">{t().action.import}</Button>
      </div>
      <ConfirmDialog
        open={confirm()}
        onOpenChange={setConfirm}
        title={t().deleteConfirm.title}
        description={t().deleteConfirm.body}
        cancelLabel={t().deleteConfirm.cancel}
        confirmLabel={t().deleteConfirm.confirm}
        onConfirm={() => setConfirm(false)}
        // Opened by ?state=delete when the page loads; nothing to give focus back to.
        returnFocus={undefined}
      />
    </AdminLayout>
  );
}

mountPage(() => <Comments />);
