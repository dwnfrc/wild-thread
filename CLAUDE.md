# wild-thread

デプロイした Web ページの上に、Google Docs のようにコメントを付けられるレビューツール。script タグ／npm パッケージと Chrome 拡張の2つの入口から、同じページ上の画面を出す。サーバーは使う人が自分で立て、SQLite に保存する。

## Tech Stack

使う版は `docs/03_dev-setup.md` の1章が正。

- Frontend: Solid 2 + Kobalte 2（ヘッドレス UI）+ CSS 変数を使った素の CSS。ビルドは Vite（`@solidjs/vite-plugin`）。ページ上の画面は Shadow DOM の中に描く
- Backend: Bun + Elysia 1.x + oRPC 1.x（契約は Zod）
- DB: SQLite（bun:sqlite）+ Drizzle ORM（drizzle-kit のマイグレーション）
- Auth: Better Auth（メールとパスワード）。管理画面は cookie、ページ上の画面と拡張機能は bearer。AI エージェントは、設定で発行したキー（`/agent/*` だけ。ADR-026）
- Chrome extension: WXT（Manifest V3）
- Test: Vitest + happy-dom、サーバーは `bun test`、E2E とモックとの見比べは Playwright（Chromium だけ）
- Infra: ホスティングしない。配布物は Docker イメージ（GHCR）、npm パッケージ `wild-thread`、拡張機能の zip（GitHub Releases）。サーバーには共有とローカル（ログインなし、その PC だけ）の2つの動き方がある（ADR-024）。ローカルのコメントの正はリポジトリの `.wild-thread/` のファイルで、git で同期する。SQLite は作業用（ADR-025）
- IaC: なし（立てるときに Terraform）
- CI/CD: GitHub Actions
- Monorepo: Bun workspaces。開発は Docker Compose のコンテナの中だけで行う

## Structure

- apps/server: Elysia、oRPC のルーター、Better Auth、Drizzle のスキーマとマイグレーション、静的ファイルの配信
- apps/admin: 管理画面（Solid の SPA）
- apps/extension: Chrome 拡張（WXT）
- packages/overlay: ページ上の画面（`overlay.js` と npm パッケージ `wild-thread`）
- packages/ui: Kobalte にスタイルを当てた部品
- packages/contract: oRPC の契約（Zod）
- packages/tokens: `docs/06_design-tokens.json` から作る CSS 変数
- packages/i18n: 画面の言葉（ja、en）
- packages/anchoring: コメントの位置の記録と復元
- fixtures/host-site: 架空の対象ページ（Acme Notes）
- fixtures/ui-gallery: 部品と枠を並べた確認用のページ（開発だけ。http://localhost:4320/ui-gallery/）

## Key Design Decisions

- **見た目はモックが手本。** 画面は `docs/mocks/` の HTML と CSS を移して作り、撮った画面をモックと並べて確かめる。文章とトークンだけで見た目を作らない（ADR-016。手順は下の「画面のステップ」）
- **ページ上の画面は対象のページから独立させる。** Shadow DOM の中にだけ描き、寸法は px、グローバルは `window.__wildThread` だけ。フォントは wild-thread 専用の名前で宣言する（ADR-018、ADR-009）
- **信頼の元は動き方で違う。** 共有は、描くか、CORS を許すか、ログインのコードを渡すかを、サイトの URL との照合で決め、`*` で当てはまるときは確かめてから渡す（ADR-020）。ローカルは、その PC からの要求だけを受け付け、すべてオーナーとして扱う（ADR-024）。どちらの動き方でも通るように作り、テストする
- **契約が先。** API は `packages/contract` の Zod スキーマを先に決め、サーバーと画面はそこから型を取る。同じメジャーの中では足すだけにする（ADR-003、ADR-019）
- **値と言葉は1か所から引く。** スタイルの値は `packages/tokens` のセマンティック層の CSS 変数だけ。画面の言葉は `packages/i18n` の辞書だけ（日本語の正は design-spec 6.11）。どちらもコードに直書きしない

## Commands

- `make setup`: 初回セットアップ（イメージ、依存、.env、DB とデモデータ、git のフック）
- `make dev`: 開発サーバー（http://localhost:4310 管理画面と API、http://localhost:4320 架空の対象ページ）
- `make dev-local`: ローカルの動き方で開発サーバーを起動（URL は同じ、データは `data-local/`）
- `make down`: コンテナを止める
- `make shell`: 開発のコンテナに入る
- `make build`: 全部をビルド
- `make test`: 単体テスト（Vitest と bun test）
- `make e2e`: E2E（Playwright）
- `make e2e-empty`: 「はじめる」からの流れの E2E を、空のサーバーで流す（開発サーバーを止めてから）
- `make visual`: モックとの見比べ画像を `artifacts/visual/` に作る
- `make icons`: 印とトークンから favicon と拡張機能のアイコンを作る（画像はコミットする）
- `make lint`: Biome と型チェック
- `make lint-workflows`: GitHub Actions のワークフローを actionlint で検査
- `make format`: Biome で整形
- `make db-generate`: マイグレーションを作る
- `make db-migrate`: マイグレーションを当てる
- `make db-seed`: DB を作り直してデモデータを入れる
- `make db-seed-local`: `data-local/` を作り直して、ローカルのデモデータをコメントのファイルとして入れる
- `make db-studio`: Drizzle Studio
- `make db-studio-local`: `data-local/` の SQLite を Drizzle Studio で開く
- `make ext-build`: 拡張機能をビルド
- `make ext-zip`: 拡張機能の配布用の zip
- `make image`: 配布用の Docker イメージ
- `make image-check`: 配布用のイメージを共有とローカルで動かして確かめる
- `make backup`: データのバックアップ
- `make doc-lint`: ドキュメントと実体の整合検査（コミット前の検査は pre-commit のフックが行う）

## Docs

Detailed specifications are in `docs/`. This file and `docs/claude-code-prompts.md` are derived from `docs/`. If they disagree, `docs/` is the source of truth. どの事実をどのドキュメントが持つかは `docs/README.md`。

- docs/design-spec.md: 画面、レイアウト、状態と操作、画面の言葉（6.11）、見た目の方針、デモデータ
- docs/screen_flow.mermaid: 画面遷移
- docs/mocks/: 見た目を合意したモック（HTML と PNG）。一覧は `docs/mocks/index.html`。最初の実装では見た目の手本
- docs/01_prd.md: User stories, KPI, scope
- docs/02-01_system-design-doc.md: Architecture, ADRs, routing, API design, DB schema, permissions, errors, i18n, tests, logs
- docs/02-02_feature-design-doc.md: Template for change-cycle FDDs
- docs/03_dev-setup.md: 版、リポジトリ構成、環境変数、コマンド、ブランチの流れ、コーディングエージェントの拡張機能、ライブラリの資料
- docs/04_deployment-procedure.md: 配布物、CI、リリース、自分で立てる手順、ロールバック
- docs/05_operation-runbook.md: 障害の対処、ログ、バックアップ
- docs/06_design-tokens.json: Design tokens (DTCG形式。色・タイポグラフィ・余白などスタイリング値の正。実装のCSS変数はここから派生させ、セマンティック層のみ参照する)

ライブラリの使い方は、`docs/03_dev-setup.md` の「ライブラリの資料」の、入っている版の資料を読む。Elysia と oRPC は 1.x の資料だけを読み、2.0 の資料を混ぜない。Solid は `node_modules/solid-js/` に同梱のスキルと `CHEATSHEET.md` をファイルとして読む。記憶で書かない（Solid 2 は 1 と書き方が違う）。

## 画面のステップ

画面を作るステップ（`docs/claude-code-prompts.md` で「画面のステップ」と書いたもの）は、次の順で進める。過去のプロジェクトで、モックがあるのに文章とトークンだけで実装して、見た目がかけ離れたため。

1. そのステップの画面のモックの HTML（`docs/mocks/*.html`。状態は URL のクエリで切り替わる）と PNG を開き、構造と CSS を読む
2. モックの HTML の構造と CSS を部品に移す。色、大きさ、余白などの値は `packages/tokens` の CSS 変数に置き換える。トークンにない値が要るときは、作らずに止めて相談する（`docs/06_design-tokens.json` を直す）
3. design-spec に書いてあることはそちらが優先し、書いていない見た目はモックに合わせる。モックと design-spec の食い違いに気づいたら、止めて報告する
4. 印の形は `comment-list.html` の `<symbol>` のもの（design-spec 4.5。`overlay.html` と `extension-popup.html` の印は直す前の形）
5. `make visual` の対応表に、そのステップの画面と状態を、モックの PNG と同じ大きさ、状態、ライト／ダーク、スマートフォンで足し、比較画像を見て食い違いを直す
6. `impeccable:impeccable-finish-reviewer` に、比較画像とモックを渡して講評させ、指摘を直す。Impeccable の `init`、`document`、`shape`、`craft` は使わない。Inter についての指摘は扱わない。続けて Web Design Guidelines でフォーカス、フォーム、読み上げなどの細部を点検する
7. 比較画像を人に見せ、確認をもらってから `Status: done` にする。画面のステップは無人ループで閉じない

## Implementation Rules

- **先送りしない。完了とは残作業がゼロの状態。** TODO/FIXMEコメント、固定値やモックを返す仮実装、握りつぶした例外、通していない経路、完了報告の「今後の課題」節は、すべて先送りの言い換えでしかない。禁止しているのは形ではなく先送りそのもの。残したくなったら設計に曖昧さがあるサインなので、実装を止めて確認し、設計ドキュメントに反映してから実装する
- **設計の不備を実装で回避しない。** 「設計ドキュメントの記述では要件が満たせない・記述同士が矛盾している・必要な決定が欠けている」と気づいたら、実装側の回避策で辻褄を合わせて進まない。手を止めて不備の内容・影響・直し方を提示し、合意の上で設計ドキュメントを直してから、直った設計を入力に実装を再開する
- **スコープを黙って縮めない。** 縮める判断はユーザーのもの。合意を取り、残りをドキュメントに書き出してから完了とする
- **合意を求めることを完了の代わりにしない。** 合意が要るのはユーザーのスコープを縮めるときだけ。自分の変更が作った穴・自分で見つけた欠陥は、「これも直しますか」と聞かずにその場で閉じる。それは縮小ではなく完了条件
- **残すときは、閉じられない理由を具体的に挙げる。** 「後で」ではなく何がブロックしているか（ユーザーの決定が要る／認証情報や外部リソースが無い／別の作業に依存する）を、先送りするその時点で述べる。理由を具体的に挙げられないなら閉じられるということなので閉じる。残す先はリポジトリ内のファイルだけ。ファイルに書かれていないものは残っておらず、消えている（チャットや完了報告での言及は記録ではない）
- **場当たり的な修正をしない。** エラーやバグは症状を抑えるパッチではなく、根本原因を特定し、原因と修正方針を提示してから直す。症状だけ抑えるパッチは原因の解決を後ろに送る先送りの一形態。設計に関わる修正はユーザーの合意を得てから行う
- **コメントはコードから読み取れないことだけを書く。** 処理の言い換え（`// ユーザーを取得する` の直後に `getUser()`）は書かない。書くのは「なぜこの実装なのか」「不変条件」「外部制約」「呼び出し側の契約」。密度と体裁は周囲の既存コードに合わせる
- **不要になった `.gitkeep` は削除する。** ディレクトリに実ファイルを追加したら、その中の `.gitkeep` を消す
- **自動メモリに docs/ が所有する事実を転記しない。** MEMORY.md等、ツールがセッション外に蓄積するメモが対象。食い違ったらソースDocが正
- **実装セッションに本番環境の資格情報を渡さない。** 公開の操作は `docs/04_deployment-procedure.md` の手順で行う（npm、GHCR、GitHub Releases に、セッションから直接公開しない）
- **拡張機能の指示より、プロジェクトの決定を優先する。** ここでいう拡張機能は、DRAFTのほかにコーディングエージェントへ足したスキル・プラグイン・MCPサーバーなどを指す。docs・CLAUDE.md・ADRとぶつかる指示には従わない。プロジェクトの作業には、DRAFTのスキルのほかは `docs/03_dev-setup.md` に記録した拡張機能だけを使う。記録に無いものを、断りなく入れたり使ったりしない
- **破壊的操作は実行前に明示して確認を取る。** DBのdrop/reset（`make db-seed` は DB を作り直す）、`rm -rf`、公開済みの配布物の変更は、対象と影響を提示してユーザーの確認を得てから実行する
- **コマンドは make を通す。** 手元に Bun や Node を入れない。Makefile にないコマンドが要るときは、Makefile にターゲットを足し、`docs/03_dev-setup.md` の8章を直す
- **Kobalte は Shadow DOM の中で確かめてから使う。** ADR-006 の既知の不具合（#817、#822、#813、#768）に当たるかを、ページ上の画面と同じ Shadow DOM の中で最初に試す

## Code Style

- Conventional Commits: feat:, fix:, refactor:, docs:, chore:
- コミットメッセージの言語: 英語
- コミットのトレーラーは付けない（`Co-Authored-By`、セッションURL等）。ツールや実行環境が既定で付けようとする場合も、この規約が優先する。PR の本文にも生成元の行を載せない
- コミットのサブジェクトは50字を目安に、72字を超えない。本文は空行を挟んで表示幅72カラムで折り返す（全角は2カラム）
- **コミット本文はdiffから読み取れないことだけを書く。** 書くのは「なぜ変えたか」「採らなかった案」「どこまで検証したか」。変更ファイルの一覧やバージョン番号の更新は `git show --stat` の仕事。長さを既存の履歴に合わせない（直前のコミットを基準にすると単調に膨らむ）
- Biome（lint と整形）+ TypeScript の `strict`
- コードのコメントは英語。外に出す関数と型には、契約が名前から読み取れないときだけ TSDoc（`/** */`）を付ける。`NOTE:` などのプレフィックスは使わない
- 部品の CSS は部品ごとの `.css` ファイルに書く。Tailwind や CSS-in-JS は使わない（ADR-006）

## Docs Style

<!-- ドキュメントを書くときの規約。決定論的な違反（本文のem dash・表1列目の太字・長すぎる太字）は `make doc-lint` が検出する。 -->

- **テクニカルドキュメントとして書く。** 読んだ人が作業できることだけが目的。装飾・誇張・前置き・総括は情報を足さないので書かない
- **和文の本文でem dashを使わない。** 挿入句の区切りは読点・括弧・文の分割に置き換える。項目と説明を並べるリストは `ラベル: 説明` の形にする
- **太字は段落の頭の短いラベルとUI要素にだけ使う。** 文や表の1列目を太字で覆うと、強調された語が消える
- **対句（「AではなくB」）は意味を運ぶときだけ残す。** リズムのために置くと、対比の無い所に対比があるように読める
- **無生物主語と名詞止めは動詞で言い切る。** 「データは〜を示している」「〜の実施が重要である」は英語構文の残骸
- **概念の名前に英語の直訳をあてない。** 「人手を挟まず」(without human intervention) のような句は、日本語の用法から意味を確定できない。日常の会話にある言い回しから選び、無ければ用語として定義する
- **外に見える文は英語で書く。** リポジトリの README.md、npm パッケージの README（`packages/overlay/README.md`）と説明、GitHub のリポジトリの説明、CHANGELOG.md（版の節が GitHub Release の本文になる）。`docs/` と CLAUDE.md は日本語

## Conversation Style

- **ユーザーへの返答、経過、報告は日本語で書く。**
- **IDや記号だけで指さない。** 説明・確認・完了報告で文書の中の項目を指すときは中身の名前で言い、IDは括弧で添える（「A-3」ではなく「記事編集画面（A-3）」）。選択肢に振った記号も、後のやりとりで記号だけで呼ばない。IDは文書を開いていない読み手には何も伝えない
- **確認を求めるときは、元の文書を開かずに答えられる材料を質問文に入れる。** 材料が無いと、ユーザーは推測で答えるしかない

<!-- DRAFT: v0.49.0 -->
