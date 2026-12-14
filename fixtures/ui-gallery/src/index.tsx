// Every part in its states (Step 7 of docs/claude-code-prompts.md). The layout frames have their own pages:
// auth.html (P2), admin.html (P3), popup.html (P4), and /pricing?ui-gallery=dock on the host site (P1).
import {
  AddCommentIcon,
  Button,
  CheckIcon,
  Chip,
  CloseIcon,
  ConfirmDialog,
  CountBadge,
  CrosshairIcon,
  createAnnouncer,
  ElementIcon,
  ExternalIcon,
  IconButton,
  Initial,
  ListIcon,
  LostIcon,
  LostTag,
  Mark,
  MenuButton,
  MenuContent,
  MenuItem,
  MenuRoot,
  MenuSeparator,
  MenuTrigger,
  MoreIcon,
  PageWindow,
  PlaceQuote,
  Select,
  Surface,
  TextArea,
  TextField,
  Underline,
  useWords,
  WindowHeader,
} from "@wild-thread/ui";
import { createSignal, For, type ParentProps } from "solid-js";
import { mountPage } from "./setup";

const Section = (props: ParentProps<{ title: string }>) => (
  <Surface class="g-section">
    <h2>{props.title}</h2>
    {props.children}
  </Surface>
);
const Row = (props: ParentProps<{ label: string }>) => (
  <div class="g-row">
    <span class="g-label">{props.label}</span>
    {props.children}
  </div>
);

function Gallery() {
  const words = useWords();
  const t = () => words.t;
  const variants = ["primary", "outline", "quiet", "danger"] as const;
  const sizes = ["overlay", "admin", "settings", "popup"] as const;
  const [pressed, setPressed] = createSignal(true);
  const [env, setEnv] = createSignal("staging.example.com");
  const [windowOpen, setWindowOpen] = createSignal(false);
  const [dialogOpen, setDialogOpen] = createSignal(false);
  const [reply, setReply] = createSignal("");
  const [sent, setSent] = createSignal(0);
  const announcer = createAnnouncer();
  let opener: HTMLButtonElement | undefined;
  let deleter: HTMLButtonElement | undefined;

  return (
    <div class="g-page">
      <h1>ui-gallery</h1>

      <Section title="印と下線">
        <Row label="印">
          <Mark class="g-mark" />
          <Mark class="g-mark" outlined />
          <Mark class="g-mark--large" large />
        </Row>
        <Row label="下線">
          <Underline class="g-mark" />
        </Row>
      </Section>

      <Section title="アイコン">
        <Row label="16px">
          <AddCommentIcon />
          <ListIcon />
          <MoreIcon />
          <LostIcon />
        </Row>
        <Row label="14px / 12px">
          <ElementIcon size="small" />
          <CheckIcon size="small" />
          <CloseIcon size="small" />
          <ExternalIcon size="small" />
          <CrosshairIcon size="small" />
          <LostIcon size="tiny" />
        </Row>
      </Section>

      <Section title="ボタン">
        <For each={sizes}>
          {(size) => (
            <Row label={size}>
              <For each={variants}>
                {(variant) => (
                  <Button variant={variant} size={size}>
                    {t().admin.action.resolve}
                  </Button>
                )}
              </For>
              <Button variant="primary" size={size} disabled>
                {t().overlay.thread.reply}
              </Button>
            </Row>
          )}
        </For>
        <Row label="auth">
          <div class="g-column">
            <Button variant="primary" size="auth" full>
              {t().auth.login.submit}
            </Button>
          </div>
        </Row>
        <Row label="アイコンだけ">
          <IconButton size="overlay" label={t().overlay.label.close}>
            <CloseIcon size="small" />
          </IconButton>
          <IconButton size="admin" label={t().admin.detail.actions}>
            <MoreIcon />
          </IconButton>
        </Row>
      </Section>

      <Section title="入力欄と選択欄">
        <div class="g-column">
          <TextField
            size="auth"
            name="email"
            type="email"
            label={t().auth.login.email}
            defaultValue="kato@example.com"
          />
          <TextField
            size="auth"
            name="email-error"
            type="email"
            label={t().auth.join.email}
            defaultValue="tanaka@client"
            error={t().auth.join.emailInvalid}
          />
          <TextField
            size="settings"
            name="project"
            label={t().admin.settings.projectName}
            defaultValue="サイトリニューアル"
          />
          <TextField
            size="settings"
            name="disabled"
            label={t().admin.settings.projectName}
            defaultValue="サイトリニューアル"
            disabled
          />
          <TextArea name="body" label={t().overlay.thread.field} placeholder={t().overlay.thread.field} />
          <TextArea
            name="error"
            label={t().overlay.compose.field}
            defaultValue="税込か税抜きかを書いてください"
            rows={2}
            error={t().overlay.failed.comment}
          />
        </div>
        <Row label="選択欄">
          <Select
            label={t().admin.environment.label}
            options={["staging.example.com", "localhost:5173"]}
            value={env()}
            onChange={setEnv}
            noTranslate={() => true}
          />
        </Row>
        <Row label="絞り込み">
          <Chip pressed={pressed()} onChange={setPressed}>
            {t().admin.filter.open}
          </Chip>
          <Chip pressed={!pressed()} onChange={(p) => setPressed(!p)}>
            {t().admin.filter.resolved}
          </Chip>
        </Row>
      </Section>

      <Section title="メニュー">
        <Row label="管理画面">
          <MenuRoot>
            <MenuButton>{t().admin.action.export}</MenuButton>
            <MenuContent size="admin">
              <MenuItem>{t().admin.action.copyMarkdown}</MenuItem>
              <MenuItem>{t().admin.action.downloadMarkdown}</MenuItem>
              <MenuItem>{t().admin.action.downloadJson}</MenuItem>
            </MenuContent>
          </MenuRoot>
        </Row>
        <Row label="ページ上">
          <MenuRoot>
            <MenuTrigger class="wt-button wt-button--outline wt-button--overlay">
              {t().overlay.menu.addComment}
            </MenuTrigger>
            <MenuContent size="overlay">
              <MenuItem icon={<AddCommentIcon />}>{t().overlay.menu.addComment}</MenuItem>
              <MenuItem
                icon={<ListIcon />}
                trail={<ExternalIcon size="small" label={t().overlay.menu.opensInNewTab} />}
              >
                {t().overlay.menu.commentList}
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon={<LostIcon />} trail={t().overlay.menu.count(1)}>
                {t().overlay.menu.lostComments}
              </MenuItem>
            </MenuContent>
          </MenuRoot>
        </Row>
      </Section>

      <Section title="ページ上のウィンドウと確認のダイアログ">
        <Row label="ウィンドウ">
          <Button
            size="admin"
            ref={(el: HTMLButtonElement) => {
              opener = el;
            }}
            onClick={() => setWindowOpen(true)}
          >
            {t().overlay.menu.addComment}
          </Button>
          <PageWindow
            open={windowOpen()}
            onClose={() => setWindowOpen(false)}
            anchor={opener}
            returnFocus={opener}
            labelledBy="g-window-quote"
          >
            <WindowHeader onClose={() => setWindowOpen(false)}>
              <PlaceQuote id="g-window-quote" kind="element" text="申し込みはこちら" />
            </WindowHeader>
            <form
              class="wt-window__form"
              onSubmit={(e) => {
                e.preventDefault();
                // One check for the button and Ctrl+Enter: an empty reply is not sent (design-spec 4.4).
                if (reply().trim() === "") return;
                setSent(sent() + 1);
                setReply("");
                announcer.announce(t().overlay.announce.replied);
              }}
            >
              <TextArea
                name="reply"
                label={t().overlay.thread.field}
                placeholder={t().overlay.thread.field}
                value={reply()}
                onChange={setReply}
              />
              <div class="wt-window__actions">
                <Button variant="quiet" size="overlay">
                  <CheckIcon size="small" />
                  {t().overlay.thread.resolve}
                </Button>
                <span class="wt-window__spacer" />
                <Button variant="primary" size="overlay" type="submit" disabled={reply().trim() === ""}>
                  {t().overlay.thread.reply}
                </Button>
              </div>
            </form>
          </PageWindow>
          <span data-testid="sent">{sent()}</span>
        </Row>
        <Row label="ダイアログ">
          <Button
            size="admin"
            variant="danger"
            ref={(el: HTMLButtonElement) => {
              deleter = el;
            }}
            onClick={() => setDialogOpen(true)}
          >
            {t().admin.action.delete}
          </Button>
          <ConfirmDialog
            open={dialogOpen()}
            onOpenChange={setDialogOpen}
            title={t().admin.deleteConfirm.title}
            description={t().admin.deleteConfirm.body}
            cancelLabel={t().admin.deleteConfirm.cancel}
            confirmLabel={t().admin.deleteConfirm.confirm}
            onConfirm={() => setDialogOpen(false)}
            returnFocus={deleter}
          />
        </Row>
      </Section>

      <Section title="タグ、頭文字、件数、引用">
        <Row label="タグ">
          <LostTag />
        </Row>
        <Row label="頭文字">
          <Initial name="田中" size="row" />
          <Initial name="佐藤" size="overlay" />
          <Initial name="加藤" size="admin" />
          <Initial name="加藤" size="admin" plain />
        </Row>
        <Row label="件数">
          <span style={{ position: "relative", display: "inline-block", width: "48px", height: "48px" }}>
            <CountBadge count={3} />
          </span>
        </Row>
        <Row label="引用">
          <div class="g-window">
            <PlaceQuote kind="text" text="年額なら2か月分お得" />
          </div>
        </Row>
      </Section>
      <announcer.Region />
    </div>
  );
}

mountPage(() => <Gallery />);
