# Dev Setup — wild-thread

開発はすべて Docker のコンテナの中で行う。手元に入れるのは Docker、make、git と、拡張機能を試すための Chrome だけ。Bun や Node は手元に入れない。

## 1. 必要なツール・アカウント

### ツール

手元（WSL2 の Ubuntu を前提にする）：

| ツール | バージョン | 用途 |
|--------|-----------|------|
| Docker（Docker Desktop の WSL 連携、または WSL の中の Docker Engine） | Compose 2.24 以上 | 開発と E2E のコンテナを動かす |
| make | 4.x | コマンドの入口（8章） |
| git | 2.x | |
| Google Chrome（Windows 側でよい） | 最新 | 拡張機能を読み込んで試す。画面の見た目を人が確かめる |

コンテナの中（`docker/dev.Dockerfile`、`docker/e2e.Dockerfile`。版は `package.json` と Dockerfile で固定する。この表がプロジェクトで使う版の正）。開発のポートは `127.0.0.1` にだけ公開する。E2E のコンテナは開発のコンテナとネットワークを共有し（`network_mode: service:<開発のサービス>`）、ブラウザから `localhost` で開く（ローカルの `Host` の確認を通すため。ADR-024）：

| ツール | バージョン | 用途 |
|--------|-----------|------|
| Bun | 1.4.5（イメージ `oven/bun:1.4.5-slim`） | サーバーの実行、パッケージ管理、サーバーのテスト |
| Node.js | 24（イメージ `node:24.24.0-bookworm-slim`） | Vite、Vitest、WXT、Playwright の実行（ADR-001） |
| npm | 11.21.3（Node 24.24.0 のもの） | npm パッケージの公開。trusted publishing（OIDC）での公開は 11.5.1 以上、`dist-tag` の付け替えは 11.21.0 以上が要る（npm の Trusted publishers の資料）。`release.yml` も同じ Node の版を使う |
| TypeScript | 7.0 | 型チェック |
| Elysia | 1.4 | サーバー |
| oRPC（`@orpc/server`、`@orpc/contract`、`@orpc/client`） | 1.17 | API |
| Zod | 4.6 | 入力の検証 |
| Drizzle ORM / drizzle-kit | 0.45 / 0.31 | DB とマイグレーション |
| `@libsql/client` | 0.18 | Drizzle Studio（`make db-studio`）が SQLite を開く。開発だけで使い、サーバーには入れない |
| Better Auth | 1.7 | 認証 |
| Solid（`solid-js`、`@solidjs/web`） | 2.0 | 画面 |
| `@solidjs/vite-plugin` | 3.0 | Solid 2 の JSX の変換 |
| Kobalte（`@kobalte/core`） | 2.1 | ヘッドレス UI |
| Vite | 8.4 | 管理画面とページ上の画面のビルド |
| WXT | 0.21 | Chrome 拡張 |
| modern-screenshot | 4.7 | ページ上の画面のスクリーンショット |
| diff-match-patch | 1.0 | 位置の復元の近似一致 |
| `@fontsource/inter`、`@fontsource/noto-sans-jp` | 5.3 | フォント |
| `@fontsource/zen-kaku-gothic-new` | 5.3 | 架空の対象ページのフォント（モックの対象のページと同じ） |
| Vitest / happy-dom | 5.1 / 21 | 画面、部品、位置の復元のテスト |
| `@vitest/coverage-v8` | 5.1 | 位置の復元（`packages/anchoring`）の行カバレッジ。`make test` が測る |
| Playwright（`@playwright/test`、Chromium だけ） | 1.66 | E2E とモックとの見比べ |
| Biome | 2.6 | lint と整形 |

CI（`.github/workflows/`。ワークフローの中身は `04_deployment-procedure.md` の2章）。Actions はコミットの SHA で固定する：

| ツール | バージョン | 用途 |
|--------|-----------|------|
| ランナー | `ubuntu-24.04` | `ci.yml`、`release.yml`（Docker、buildx、skopeo、gh は入っているものを使う） |
| `actions/checkout` | 7.0.1 | リポジトリの取得 |
| `actions/setup-node` | 7.2.0 | npm の公開（Node は上の表の版） |
| `actions/upload-artifact` / `actions/download-artifact` | 7.0.2 / 8.0.2 | `release.yml` の build から publish へ、出すファイルを渡す |
| actionlint（イメージ `rhysd/actionlint:1.7.12`） | 1.7.12 | ワークフローの検査（`make lint-workflows`）。ワークフローを変えたときに流す |

### アカウント（公開するときに必要。手元の開発には要らない）

| サービス | 用途 |
|----------|------|
| GitHub | リポジトリ、GitHub Actions、配布物の置き場所（`04_deployment-procedure.md` の1章） |
| npm | npm パッケージ `wild-thread` の公開 |

Chrome ウェブストアのデベロッパー登録は、サービスとして公開するときに行う（ADR-007）。

### コーディングエージェントの拡張機能（スキル・プラグイン・MCPサーバーなど）

採用した理由と提供元を信頼する判断は ADR-015。

| 名前 | 出どころ | 確かめたバージョン | 確かめた日 | 使う場面 | ADR |
|------|---------|------------------|-----------|---------|-----|
| Impeccable | https://github.com/pbakaus/impeccable （Paul Bakaus、Apache-2.0） | 4.13.1（タグ `skill-v4.13.1`、コミット `1fa36c1`） | 2026-12-06 | 画面を実装したステップの終わりに、できた画面をモックと見比べて講評させる（`impeccable:impeccable-finish-reviewer`、`/impeccable critique`、`audit`、`polish`）。使わないもの：`init`、`document`、`shape`、`craft`（デザインの決まりを自分で作るため。決まりは design-spec と 06_design-tokens.json が持つ）。Inter を「使われすぎたフォント」とする指摘は、方針で選んだものとして扱う。無人ループの中では使わない（質問して止まるため） | ADR-015 |
| Web Design Guidelines | https://github.com/vercel-labs/agent-skills の `skills/web-design-guidelines`（Vercel、MIT） | 1.1.0（コミット `5a37a63`。読みに行くガイドラインは `vercel-labs/web-interface-guidelines` のコミット `434b7f9` に固定されている） | 2026-12-06 | 画面を実装したステップの終わりに、フォーカス、フォーム、読み上げ、画像などの細部を点検する | ADR-015 |

使う環境と入れ方:

- **手元の Claude Code（WSL）**：Impeccable は、リポジトリの `.claude/settings.json` に入っている（`extraKnownMarketplaces` をタグ `skill-v4.13.1` に固定し、`enabledPlugins` で有効にする）。初めてリポジトリを開いたときに、プラグインを入れるかを聞かれるので許可する。同じファイルの `env` で、編集のたびに動くフック（`IMPECCABLE_HOOK_DISABLED=1`）と利用状況の送信（`DO_NOT_TRACK=1`）を止めている。最初に使うときに、エンジンのプログラムを GitHub Releases からダウンロードする。Web Design Guidelines はプラグインではないので、各自がユーザー単位で、コミットを指定して入れる：
  ```bash
  git clone https://github.com/vercel-labs/agent-skills /tmp/agent-skills
  git -C /tmp/agent-skills checkout 5a37a63
  cp -r /tmp/agent-skills/skills/web-design-guidelines ~/.claude/skills/
  rm -rf /tmp/agent-skills
  ```
  外すときは `~/.claude/skills/web-design-guidelines` を消す。Impeccable を外すときは、`.claude/settings.json` から `extraKnownMarketplaces` の `impeccable`、`enabledPlugins` の `impeccable@impeccable`、`env` の2行を消す。
- **クラウドのセッション**：Impeccable はリポジトリの設定から入る。Web Design Guidelines は入らないので、点検は手元で行う。
- **無人ループのセッション**：どちらも使わない。画面のステップは人の確認を挟むので、無人ループに入れない（ADR-016）。
- 資格情報は要らない。

### ライブラリの資料

ライブラリの使い方は、入っている版の公式の資料を読む（ADR-015）。サイズが大きいものがあるので `curl` で取って必要なところを読む。CLAUDE.md からはこの表を指す。

| ライブラリ | 資料 |
|-----------|------|
| Bun | https://bun.com/llms.txt |
| Elysia | https://elysiajs.com/llms.txt （1.x の資料。2.0 の資料は next.elysiajs.com にあり、混ぜない） |
| oRPC | https://v1.orpc.dev/llms.txt （1.x の資料。orpc.dev は 2.0 の資料で、混ぜない） |
| Drizzle ORM | https://orm.drizzle.team/llms.txt |
| Better Auth | https://better-auth.com/docs/llms.txt |
| Solid | `node_modules/solid-js/` に同梱のスキル（`skills/`）と `CHEATSHEET.md`。https://docs.solidjs.com/llms.txt |
| Kobalte | https://kobalte.dev/llms.txt |
| WXT | https://wxt.dev/llms.txt |
| Vite | https://vite.dev/llms.txt |
| Vitest | https://vitest.dev/llms.txt |
| Zod | https://zod.dev/llms.txt |
| Playwright | https://playwright.dev/docs/intro （llms.txt はない） |
| Biome | https://biomejs.dev/reference/configuration/ （llms.txt はない） |

---

## 2. リポジトリ構成

```
wild-thread/
├── apps/
│   ├── server/              Elysia。oRPC のルーター、Better Auth、静的ファイルの配信、バックアップのスクリプト
│   │   ├── src/db/schema.ts Drizzle のスキーマ（02-01 の6章）
│   │   └── drizzle/         マイグレーション（drizzle-kit が作る）
│   ├── admin/               管理画面（Solid の SPA）
│   └── extension/           Chrome 拡張（WXT）
├── packages/
│   ├── overlay/             ページ上の画面。overlay.js と npm パッケージ wild-thread
│   ├── ui/                  Kobalte にスタイルを当てた部品
│   ├── contract/            oRPC の契約
│   ├── tokens/              06_design-tokens.json から作る CSS 変数
│   ├── i18n/                画面の言葉（ja、en）
│   └── anchoring/           コメントの位置の記録と復元。fixtures/ に変更前と変更後のページの組
├── fixtures/host-site/      架空の対象ページ（Acme Notes）。E2E と見比べに使う
├── fixtures/ui-gallery/     部品と枠を並べた確認用のページ。開発だけで配り、見比べと E2E に使う
├── e2e/                     Playwright の E2E（make e2e）
├── docker/                  dev.Dockerfile、e2e.Dockerfile
├── scripts/                 doc-lint.sh、見比べ画像を作るスクリプトなど
├── release/version          公開するバージョンの宣言（04 の2章）
├── .github/                 workflows/ci.yml、workflows/release.yml、PULL_REQUEST_TEMPLATE.md
├── .claude/settings.json    コーディングエージェントの設定（1章の拡張機能）
├── CHANGELOG.md
├── Dockerfile               配布用のイメージ
├── compose.yaml
├── Makefile
├── biome.json
├── .env.example
├── data/                    DATA_DIR（ADR-023。git に入れない。make dev-local は data-local/）
└── docs/
```

---

## 3. 環境構築手順（30分以内）

1. Docker が動いていることを確かめる。

   ```bash
   docker compose version
   ```

2. リポジトリのフォルダに入り、初回のセットアップをする。イメージを作り、依存を入れ、`.env` を `.env.example` から作り、DB を作ってデモデータ（`design-spec.md` 8章）を入れる。

   ```bash
   cd <リポジトリのフォルダ>
   make setup
   ```

3. 開発サーバーを起動する。

   ```bash
   make dev
   ```

   | URL | 中身 |
   |-----|------|
   | http://localhost:4310 | 管理画面と API。開発では Vite が受け、API はコンテナの中の Elysia（4311）に渡す。配布イメージでは Elysia が直接受ける |
   | http://localhost:4320 | 架空の対象ページ（Acme Notes）。`/overlay.js` を script タグで組み込んである。`?embed=0` を付けると組み込まない（拡張機能を試すとき）。`?csp=strict` を付けると、自分のオリジンのものだけを許す CSP（`default-src 'self'`）を、`?csp=no-styles` を付けると、さらにスタイルを一切許さない CSP を付ける。どちらも `/overlay.js`（サーバーのオリジン）が止まるので、`?ui-gallery=dock` と合わせて使う。`?csp=server` を付けると、自分のオリジンのものと、wild-thread のサーバーの script、要求、フォント、画像（と `blob:` の画像）だけを許す CSP を付ける（script タグのまま使うときにページの CSP に足すもの。ADR-008） |
   | http://localhost:4320/ui-gallery/ | 部品と枠を並べた確認用のページ（`fixtures/ui-gallery`。開発だけ）。`index.html` に部品と状態、`auth.html`、`admin.html`、`popup.html` に枠（`?lang=en` で英語）。右下の印、メニュー、一覧のパネルは、架空の対象ページに `?ui-gallery=dock&state=menu` を付けて開く（`state` は `menu`、`picking`、`offline`、`signed-out`、`idle`、`panel`） |

4. http://localhost:4310 を開き、デモデータのオーナー（`design-spec.md` 8章）のメールアドレスでログインする。パスワードは `.env` の `SEED_PASSWORD`。
5. http://localhost:4320/pricing を開き、右下の印のメニューの「ログイン」からログインすると、ピンが出る。ページ上の画面（`overlay.js`）は、`make dev` が `packages/overlay` を変更のたびにビルドし直す。
6. 拡張機能を試すときは、ビルドして Chrome に読み込む。

   ```bash
   make ext-build
   ```

   Chrome の `chrome://extensions` でデベロッパーモードをオンにし、「パッケージ化されていない拡張機能を読み込む」で `\\wsl.localhost\Ubuntu\<リポジトリのフォルダ>\apps\extension\.output\chrome-mv3` を選ぶ。拡張機能の設定でサーバーの URL に `http://localhost:4310` を入れ、http://localhost:4320/pricing?embed=0 を開く。ソースを直したら `make ext-build` をやり直し、`chrome://extensions` で再読み込みする。

### 環境変数

`.env.example` を元に `make setup` が `.env` を作る。配布イメージでも同じ名前を使う。環境変数の名前、中身、既定値はこの表が正。

| 名前 | 中身 | 既定値 |
|------|------|--------|
| `PUBLIC_URL` | ブラウザから見たサーバーの URL。招待リンク、ログインの戻り先、Better Auth の `baseURL` に使う | `http://localhost:4310` |
| `PORT` | Elysia が待ち受けるポート | 配布イメージは `4310`。開発は `4311` |
| `DATA_DIR` | サーバーのデータの置き場（中身は ADR-023） | `./data`（イメージでは `/data`） |
| `BETTER_AUTH_SECRET` | セッションの署名の鍵。空なら初回起動で作り、`DATA_DIR/secret` に保存する | 空 |
| `EXTENSION_IDS` | ログインのコードを渡してよい拡張機能の ID（カンマ区切り）。ローカルでは、要求を受け付ける拡張機能（ADR-024） | 配布している拡張機能の ID（`apps/server/src/config.ts` の `distributedExtensionIds`） |
| `TRUSTED_PROXIES` | 送り元のアドレスを `X-Forwarded-For` から読んでよいリバースプロキシのアドレス（IP か CIDR、カンマ区切り）。ログインなどの IP ごとのレート制限に使う（`02-01_system-design-doc.md` の7章） | 空（`X-Forwarded-For` を読まない） |
| `WILD_THREAD_MODE` | サーバーの動き方。`shared`（共有）か `local`（ローカル。ADR-024） | `shared` |
| `LOG_LEVEL` | `debug`、`info`、`warn`、`error` | `info` |
| `SEED_PASSWORD` | デモデータのユーザーのパスワード。開発だけで使う | `wild-thread-demo` |
| `PUBLIC_PORT`、`HOST_SITE_PORT` | 開発で開くポート（管理画面と API、架空の対象ページ）。コンテナの中も同じ番号で待ち受ける。ほかと重なるときに変え、`PUBLIC_URL` も合わせる | `4310`、`4320` |
| `UI_GALLERY_PORT` | 開発だけ。`fixtures/ui-gallery` の Vite がコンテナの中で待ち受けるポート。外には出さず、架空の対象ページが `/ui-gallery/` をここに渡す | `4330` |

`WILD_THREAD_MODE`、`LOG_LEVEL` に表にない値を、`PORT`、`HOST_SITE_PORT` に 1〜65535 の整数でない値を、`PUBLIC_URL` に http(s) でない値や、パス、クエリ、ハッシュ、ユーザー名かパスワードを含む URL を、`EXTENSION_IDS` に拡張機能の ID の形（a〜p の32文字）でないものを、`TRUSTED_PROXIES` に IP アドレスか CIDR でないものを渡すと、サーバーとシードは起動せずに理由をログに出す。空のときは既定値を使う。

---

## 4. SQLite の扱い

スキーマを変えるときは、`apps/server/src/db/schema.ts` を直して `make db-generate` でマイグレーションを作り、コミットする。マイグレーションは `make db-migrate` で当てる（サーバーは起動時にも当てる）。開発でも `drizzle-kit push` は使わない（マイグレーションと手元の DB がずれるため）。そのため、これに当たる make のターゲットは置かない。DB に関わるほかのターゲット（`db-seed`、`db-studio`、`backup`）は8章。バックアップの中身と戻し方は `05_operation-runbook.md` の5章。

---

## 5. IaC

MVP ではホスティングしないので、IaC は書かない（ADR-014）。インターネットに立てるときに、Terraform で `infra/` を作り、この章と `04_deployment-procedure.md` を書く。

---

## 6. OAuth 開発用セットアップ

使わない。ログインはメールアドレスとパスワードだけ（ADR-005）。

---

## 7. テスト実行

```bash
# 単体テスト（Vitest と bun test の両方）
make test

# 画面を通した確認（Playwright。必要なコンテナは自分で起動し、終わったら止める）
make e2e

# モックとの見比べ画像を artifacts/visual/ に作る（同じく、必要なコンテナは自分で起動する）
make visual
```

`make test` は Vitest のカバレッジも測り、`packages/anchoring` の行カバレッジが 90% を下回ると失敗する（02-01 の10章）。

`make e2e` と `make visual` は、起動している開発サーバー（`make dev` か `make dev-local`）のデータを使う。どちらも先に拡張機能をビルドする（`make ext-build`）。`make e2e` はそのビルドを読み込んだブラウザで拡張機能の E2E を流し、`make visual` は拡張機能の設定の画面を撮る。E2E は作ったコメントを最後に消す。どちらもデモデータ（`make db-seed`、`make db-seed-local`）の状態を前提にし、ログインするときは `.env` の `SEED_PASSWORD` を使う。ログインは同じアドレスから1分に10回までなので（02-01 の7章）、デモの3人は、流す前に1回ずつログインしてその状態を保存し（`e2e/global-setup.ts`、`.cache/e2e-sessions/`）、ログインそのものを確かめるテストのほかはそれを使う。それでもログインそのものを確かめる分はログインするので、共有の動き方で `make e2e` を続けて流すと、後の回のログインが 429 で断られて失敗する。続けて流すときは1分あける。`make image-check` も同じフォルダの保存したログインを消すので、`make e2e` と同時に流さない。ブラウザからは、その PC のアドレス（localhost、127.0.0.1）の外へは要求を出さない（デモのサイトの URL には実在するホスティングのドメインが入っているため）。

「はじめる」からの流れ（`e2e/setup.spec.ts`。通すことは 02-01 の10章）は、アカウントが1つもないサーバーでだけ動き、デモデータのサーバーでは飛ばす。`make e2e-empty` が、共有とローカルのそれぞれで、空のフォルダ（`.e2e-data/`）をデータの置き場にして開発サーバーを起動し、この流れを流す。終わるとコンテナと `.e2e-data/` を消す。`.e2e-data/` はリポジトリの中に作る（ローカルの流れが、E2E のコンテナからほかの人のコメントのファイルを書き込むため）。動いている開発サーバーは自分のデータを持ったままなので、先に `make down` で止める。

```bash
make down
make e2e-empty
```

`make e2e` は、開発サーバーが動いていなければ起動し、終わると止める。一部の spec だけを流すときは、`E2E_SPEC="e2e/overlay.spec.ts e2e/errors.spec.ts" make e2e` のようにファイルを並べる。

`make visual` は共有の動き方の開発サーバー（`make dev`）で撮る（ログインを通って状態を作るため）。何を撮って、どう確かめるかは ADR-016。撮る画面と状態は `scripts/visual/map.json`、状態の作り方は `scripts/visual/scenarios.ts`。一部だけ撮り直すときは、`VISUAL_ONLY=p1-thread,p2-login make visual` のように名前を並べる。

---

## 8. 主要コマンド（Makefile）

**Makefile が開発のコマンドの唯一の真実源。** docs・CLAUDE.md・実装プロンプト・CI は以下のターゲット名だけを参照し、Bun や Docker の実コマンドは Makefile の中にだけ書く。コマンドを変えるときは Makefile だけを直す。ターゲットは、手元からはコンテナを通して動かす。配布イメージを使う人の運用のコマンド（`04_deployment-procedure.md`、`05_operation-runbook.md`）は、Makefile のない環境で打つので対象の外。`make doc-lint` と、`make setup` の git の設定は、git を使うので手元で動かす（bash と git だけを使う）。

| ターゲット | 説明 |
|-----------|------|
| `make setup` | 初回セットアップ（イメージを作る、依存を入れる、`.env` を作る、DB がないときだけ DB を作ってデモデータを入れる。DB があれば残すので、依存を入れ直すためにやり直してよい） |
| `make dev` | 開発サーバーを起動する（3章の URL） |
| `make dev-local` | ローカルの動き方で開発サーバーを起動する。URL は `make dev` と同じ。データは `data-local/` に分ける（中身はリポジトリの `.wild-thread/` と同じ形。ADR-025） |
| `make down` | コンテナを止める |
| `make shell` | 開発のコンテナに入る |
| `make build` | 全部をビルドする（サーバー、管理画面、`overlay.js` と npm パッケージ、拡張機能。置き場所は `04_deployment-procedure.md` の1章） |
| `make npm-build` | npm パッケージだけをビルドする（`make e2e` が先に流す） |
| `make test` | 単体テスト |
| `make e2e` | E2E |
| `make e2e-empty` | 「はじめる」からの流れの E2E を、共有とローカルの空のサーバーで流す（開発サーバーを止めてから） |
| `make visual` | モックとの見比べ画像を作る |
| `make icons` | 印とトークンから、管理画面の favicon（`apps/admin/src/assets/`）と拡張機能のアイコン（`apps/extension/public/icon/`）を作る。印の形かトークンの色や揺らぎを変えたら流し、できた画像をコミットする（`favicon.svg` が古いと `make test` が落ちる。02-01 の10章）。PNG は E2E のコンテナの Chromium で描く。E2E のコンテナは開発のコンテナのネットワークを使うので、開発サーバーが動いていなければ起動し、終わると止める |
| `make lint` | Biome の lint と、TypeScript の型チェック |
| `make lint-workflows` | `.github/workflows/` を actionlint で検査する（1章の版のイメージを取ってきて動かす） |
| `make format` | Biome で整形する |
| `make db-generate` | マイグレーションを作る |
| `make db-migrate` | マイグレーションを当てる |
| `make db-seed` | DB を作り直し、デモデータを入れる |
| `make db-seed-local` | `data-local/` を作り直し、ローカルのデモデータをコメントのファイル（ADR-025）として入れる（この PC のオーナーは1人、コメントはどれも書いた人の名前だけ、サイトの URL は localhost） |
| `make db-studio` | Drizzle Studio を開く（https://local.drizzle.studio、ポート 4983） |
| `make db-studio-local` | `data-local/` の作業用の SQLite を Drizzle Studio で開く（URL は `make db-studio` と同じ） |
| `make ext-build` | 拡張機能をビルドする |
| `make ext-zip` | 拡張機能の配布用の zip を作る |
| `make image` | 配布用の Docker イメージを作る |
| `make image-oci` | 配布用のイメージを linux/amd64 と linux/arm64 の両方で作り、1つの OCI のアーカイブ（`artifacts/wild-thread.oci.tar`）にする（`release.yml` が使う。複数の CPU 向けに出力できる buildx のビルダーが要る） |
| `make image-check` | 配布用のイメージを作り、共有とローカルで動かして確かめる（確かめることは 02-01 の10章） |
| `make backup` | `DATA_DIR` のバックアップを取る（`05_operation-runbook.md` の5章） |
| `make doc-lint` | ドキュメントと実体の整合検査（`scripts/doc-lint.sh --docs`） |

---

## 9. ブランチ戦略・リリースフロー

GitHub Flow。長命ブランチは `main` のみ。ホスティングする環境がないので、リリースは公開する配布物の版の宣言（`release/version`）を更新する PR で行う。CI の中身、公開の手順、ロールバックは `04_deployment-procedure.md`（2章、6章）が持つ。

```
feature/xxx ──squash──▶ main
fix/xxx    ──squash──▶   │
                         └─ release PR（release/version を更新）──▶ 配布物を公開（04 の2章）
```

| ブランチ | 用途 |
|----------|------|
| `main` | 唯一の長命ブランチ。直接 push しない |
| `feature/xxx` | 新機能開発。例: `feature/export-markdown` |
| `fix/xxx` | バグ修正。例: `fix/anchor-restore` |

### マージ方式

- コードの PR（feature/fix → main）は**常に squash マージ**。1 PR = 1コミット = 1つの意図となり、main の履歴が PR 単位で読める
- 環境ブランチ（develop 等）は使わない

### PRルール

- `main` へのマージは PR 必須（squash）
- CI（`04_deployment-procedure.md` の2章）が通ること
- セルフレビュー可（1人開発のため）
- コミットメッセージ: Conventional Commits（`feat:`, `fix:`, `refactor:`, `docs:`, `chore:`）
- コミットメッセージの言語: 英語（サブジェクト・ボディとも）
- コミットのトレーラーは付けない（`Co-Authored-By`、セッションURL等）。ツールや実行環境が既定で付けようとする場合も、この規約が優先する。PR の本文にも生成元の行を載せない
- コミットのサブジェクトは50字を目安に、72字を超えない。本文はサブジェクトとの間に空行を置き、表示幅72カラムで折り返す（全角は2カラム）
- コミット本文にはdiffから復元できないこと（なぜ変えたか・採らなかった案・検証範囲）だけを書く。変更ファイルの一覧やバージョン番号の更新は `git show --stat` が持っているので書かない。長さの基準に既存の履歴を使わない
- PRは `.github/PULL_REQUEST_TEMPLATE.md` に従って書く

---

## 10. Linter / Formatter

| ツール | 設定 |
|--------|------|
| Biome | `biome.json`。lint と整形（インデント2、ダブルクォート、セミコロンあり）。`make lint`、`make format` |
| TypeScript | 各パッケージの `tsconfig.json`（`strict: true`）。`make lint` で型チェックする |

---

## 11. よくあるトラブルシューティング

開発の環境で起きることだけを書く。サーバーを動かしていて起きること（ピンが出ない、つながらない、ログインできない、`database is locked` など）は `05_operation-runbook.md` の3章。

| 問題 | 解決策 |
|------|--------|
| Playwright で `ERR_NETWORK_CHANGED` が出る、画面が真っ白になる | 同じマシンで別の Docker のコンテナやネットワークが作られたときに起きる。もう一度流す |
| E2E が CI でだけ失敗する | ページの処理が遅れたときの順番で失敗していることが多い。テストの `context.addInitScript` で、ページの `requestAnimationFrame` と、0〜1ミリ秒の `setTimeout` を 0.1 秒遅らせて流すと、手元でも再現できる。前の操作の処理が済む前に次の操作をしていれば、間に `settled`（`e2e/settled.ts`）を入れる |
| ポート 4310、4320 がほかと重なる | `.env` の `PUBLIC_PORT`、`HOST_SITE_PORT` を変える。`PUBLIC_URL` も合わせる |
| Windows の Chrome から http://localhost:4310 が開けない | WSL の localhost の転送が切れている。`wsl --shutdown` のあと開き直す |
| 拡張機能の変更が反映されない | `make ext-build` のあと、`chrome://extensions` で再読み込みする |
| 手元で読み込んだ拡張機能でログインできない（共有）、「サーバーに接続できません」と出る（ローカル） | `chrome://extensions` の ID が `packages/contract/src/extension-id.ts` の ID（manifest の `key` で決まる）でなければ、`key` を入れる前にビルドしたもの。`make ext-build` をやり直して読み込み直す。`.env` の `EXTENSION_IDS` に値を入れていると既定の ID が使われないので、その ID も並べる |
| 依存を入れ直したい | `make setup` をやり直す |
