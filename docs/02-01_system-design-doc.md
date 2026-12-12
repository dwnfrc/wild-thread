# System Design Doc — wild-thread

どの事実をどのドキュメントが持つかは `docs/README.md`。このドキュメントは、アーキテクチャ、技術選定の理由（ADR）、ルーティング、API、データモデル、手続きごとの認可、エラーの形、i18n の仕組み、テスト戦略、ログを持つ。

---

## 1. Goal / Non-Goal

### Goal

- 1つのサーバー（1プロセス、1つの SQLite ファイル）で、API、管理画面、ページ上の画面の配布物（`overlay.js`）を出す。`docker run` か、リポジトリの `make` で手元に立てられる
- ページ上の画面を、script タグ／npm パッケージと Chrome 拡張の2つの入口で、同じコードから出す。対象のページの CSS やフォントの影響を受けない
- 対象のページ（サーバーと別のオリジン）から、安全にログインして API を呼べる
- コメントの位置を、ページが変わったあとも復元する。できないものは「対象が見つからない」として残す
- エクスポート（Markdown、JSON）とインポート（JSON）で、AI エージェントや別の環境とやり取りする
- 型（API の入出力、画面の言葉、デザイントークン）を、サーバー、管理画面、ページ上の画面、拡張機能で共有する
- 同じサーバーを、招待とログインでほかの人と使う共有と、各自の PC でログインなしに使うローカルの、2つの動き方で出す（ADR-024）。ローカルのコメントはリポジトリの中のファイルにし、git でチームと同期する（ADR-025）

### Non-Goal

製品として作らないものは `01_prd.md` の6章。技術の面で目指さないもの：

- 複数のプロセスやサーバーで動かすこと（SQLite のファイル1つを1プロセスで使う）
- 外部の IdP（Google、GitHub など）でのログイン
- 大量のコメントへの最適化（1プロジェクト数百スレッドを想定）
- 開いている間のリアルタイムの同期（`design-spec.md` 6.1 のとおり、開いたときに取り直す）

---

## 2. アーキテクチャ概要

```
                          ┌──────────────────────── wild-thread サーバー（Bun、1プロセス）────────────────────┐
 管理画面（同じオリジン）  │  Elysia                                                                          │
 ┌───────────────┐  cookie │   ├─ /rpc/*          oRPC（API。契約は packages/contract）                         │
 │ Solid の SPA   │────────▶│   ├─ /api/auth/*     Better Auth（メールとパスワード）                              │
 │ + Kobalte      │         │   ├─ /overlay.js     ページ上の画面の配布物                                         │
 └───────────────┘         │   ├─ /assets/*       管理画面の静的ファイル、フォント                                │
                           │   ├─ /screenshots/*  スクリーンショット（認可つき）                                  │
 対象のページ（別オリジン）  │   ├─ /login, /invite, /setup, /comments, /settings  管理画面（SPA の入口）          │
 ┌───────────────┐ bearer  │   ├─ /healthz                                                                     │
 │ <script src=   │────────▶│   └─ Drizzle ORM ─▶ bun:sqlite ─▶ DATA_DIR（ADR-023）                            │
 │  /overlay.js>  │  CORS   └───────────────────────────────────────────────────────────────────────────────────┘
 │ Shadow DOM の中 │                       ▲
 │ に描く         │                       │ bearer（拡張機能の service worker から）
 └───────────────┘          ┌────────────┴────────────┐
        ▲ content script     │ Chrome 拡張（WXT、MV3）  │
        └────────────────────│  popup：サーバーの URL    │
                             │  background：API の中継   │
                             └──────────────────────────┘
```

### リポジトリ構成（Bun workspaces のモノレポ）

| 場所 | 中身 |
|------|------|
| `apps/server` | Elysia。oRPC のルーター、Better Auth、Drizzle のスキーマとマイグレーション、静的ファイルの配信、バックアップのスクリプト |
| `apps/admin` | 管理画面（Solid の SPA、Vite）。ビルド結果はサーバーが配る |
| `apps/extension` | Chrome 拡張（WXT）。popup、content script、background |
| `packages/overlay` | ページ上の画面（Solid、Shadow DOM）。`overlay.js`（IIFE）と npm パッケージ `wild-thread`（ESM）を同じソースから作る |
| `packages/ui` | Kobalte に wild-thread のスタイルを当てた部品（ボタン、メニュー、ダイアログ、入力欄、印など）。管理画面とページ上の画面で共有 |
| `packages/contract` | oRPC の契約（Zod のスキーマと手続きの型） |
| `packages/tokens` | `docs/06_design-tokens.json` から CSS 変数を作る変換と、その結果 |
| `packages/i18n` | 画面の言葉（ja、en） |
| `packages/anchoring` | コメントの位置の記録と復元（ADR-010） |
| `fixtures/host-site` | テスト用の架空の対象ページ（Acme Notes）。E2E と見比べに使う |

### 通信フロー

1. **管理画面**：同じオリジンなので、Better Auth の cookie のセッションで `/rpc` を呼ぶ。
2. **ページ上の画面（script タグ／npm）**
   1. `location.protocol` が `file:` なら、通信せずに何も描かない（ADR-024）。起動すると `site.check`（未認証で呼べる。共有ではどのオリジンからも呼べる）で、動き方とサイトの URL の一覧を取り、ページのオリジンの `localStorage` に覚えておく。今のページが当てはまらなければ何も描かない（共有はサイトの URL との照合で ADR-020、ローカルはその PC のオリジンかどうかで ADR-024）。サーバー自身のオリジン（管理画面）や、まだ「はじめる」をしていない（`needsSetup`）ときも描かない。`site.check` が通信のエラーになったときは、前に覚えた動き方と一覧で照合し、当てはまれば「サーバーにつながらない」の表示にする（`design-spec.md` 6.1）。覚えた一覧がなければ何も描かず、コンソールに理由を出す（本番に残った組み込みが、つながらないサーバーを指していても何も出さないため）。
   2. メニューの「ログイン」は、サーバーの `/login?return=<今のページの URL>` に移る。スレッドを開いていたとき（ログインしていないうちに `#wild-thread=` 付きで開かれて、開けずにいたときも）は、戻り先のハッシュに `wild-thread=<スレッドの ID>` を入れる。ログインすると、サーバーが使い捨てのコードを発行し、戻り先のハッシュに `wild-thread-code=<コード>` を足して戻す。戻すかどうかの決まりは ADR-020 と `design-spec.md` 6.7。
   3. ハッシュは `#wild-thread=<スレッドの ID>&wild-thread-code=<コード>` の形で、どちらか一方だけのこともある。ページ上の画面は、これを読んだら `history.replaceState` でハッシュから消す。コードは `auth.exchangeCode` でトークンに引き換え、ページのオリジンの `localStorage` に、サーバーごとのキー（`wild-thread:<サーバーのオリジン>`）で置く（ADR-005）。
   4. 以降は `Authorization: Bearer <token>` で `/rpc` を呼ぶ。
3. **Chrome 拡張**：content script がページ上の画面を描く。background が `site.check` の結果を `chrome.storage.local` に覚えておき、content script は今のページのオリジンを手元で照合する（見たページをサーバーに送らない）。サーバーにつながらないときも、覚えた動き方と一覧で照合する。対象のページにすでに script タグ／npm のページ上の画面があるとき（根の要素 `wild-thread-root` があるとき）は描かない。API は background が中継し、トークンは `chrome.storage.local` に置く。メニューの「ログイン」は、background が `chrome.identity.launchWebAuthFlow` でサーバーの `/login?return=<chrome.identity.getRedirectURL()>` を開き、戻ってきた URL のコードを `auth.exchangeCode` で引き換える（ADR-007）。
4. **スクリーンショット**：コメントを投稿したあと、`thread.uploadScreenshot` で画像を送る（ADR-011）。画像は認証が要るので、ページ上の画面は bearer を付けて取得し、`URL.createObjectURL` で表示する。管理画面は cookie があるので `<img>` でそのまま出す。
5. **一覧からページで開く**：管理画面の「ページで開く」は、`<開く環境><ページのパス>#wild-thread=<スレッドの ID>` を新しいタブで開く。開く環境がサイトの URL に `*` なしで当てはまるときは、`auth.createLoginCode` でコード付きの URL にして開くので、開いた先でまだログインしていなくても、そのままスレッドが開く。`*` で当てはまるとき（プレビューデプロイなど）は、コードを付けずに開く。その先でログインしていなければ、メニューの「ログイン」から 6.7 の確かめを経てログインし、スレッドに戻る（ADR-020）。ローカルでは、ログインがないので、いつもコードを付けずに開く（ADR-024）。
6. **ページの移動**：再読み込みなしにパスが変わったとき（SPA の画面遷移）は、ピンと件数を取り直す（ADR-021）。
7. **ローカル**（ADR-024）：ログインがない。管理画面、ページ上の画面、拡張機能は、cookie もトークンも持たずに `/rpc` を呼ぶ。サーバーは、その PC からの要求だけを受け付け、すべてをオーナーの操作として扱う。ページ上の画面と拡張機能は、`site.check` の `mode` が `local` なら、その PC のオリジンのページ（サーバー自身を除く）で描く。 コメントは作業中のリポジトリの `.wild-thread/` にファイルとして書き、ほかの人のファイルは見張って取り込む（ADR-025）。

### 配布物とデータ

- MVP はホスティングしない（ADR-014）。配布物とその置き場所は `04_deployment-procedure.md` の1章。
- サーバーのデータは `DATA_DIR` の中だけにある（共有は ADR-023、ローカルは ADR-025）。

---

## 3. 技術選定と判断理由（ADR）

使う版は `03_dev-setup.md` の1章が持つ。ADR には、版の選び方が判断に関わるときだけ系列を書く。

### ADR-001: TypeScript、Bun、Bun workspaces のモノレポ

**決定:** 全部を TypeScript で書く。サーバーの実行とパッケージ管理は Bun にする。Vite、Vitest、WXT、Playwright は Node 24 で動かす（どれも Node を前提にしている）。開発のコンテナには Bun と Node の両方を入れ、配布するサーバーのイメージは Bun だけにする。サーバー、管理画面、ページ上の画面、拡張機能を1つのリポジトリにまとめる。

**理由:** API の型、画面の言葉、デザイントークン、位置の復元の処理を全部の部品で共有するため。Bun は SQLite を組み込みで持ち（`bun:sqlite`）、ネイティブのモジュールをビルドせずに済む。依存の取得が速く、workspaces も持つ。

**トレードオフ:** 開発のコンテナに実行環境が2つ入る。Node と pnpm で揃える案は、SQLite にネイティブのモジュール（better-sqlite3）が要り、サーバーに Elysia を使う希望とも合わないので見送った。Go の単一バイナリは、画面との型の共有ができないので見送った。

### ADR-002: サーバーは Elysia（1.x）

**決定:** Elysia 1.x の正式版で、API、認証、静的ファイルを1つのプロセスで出す。

**理由:** 本人の希望。Bun の上で動くことを前提に作られていて、Fetch API の形のハンドラーをそのままつなげるので、oRPC と Better Auth を組み合わせやすい。

**トレードオフ:** 2.0 が rc まで来ている（2026-12-06 時点）。正式版が出たら、変更のサイクルで移し替える。Hono はどこでも動くが、本人の希望を優先した。公式のエージェント向けスキルは 2.0 向けしかないので使わない（ADR-015）。

### ADR-003: API は oRPC（1.x）

**決定:** 画面とサーバーのやり取りは oRPC 1.x にする。契約（Zod のスキーマ）を `packages/contract` に置き、サーバーが実装し、管理画面、ページ上の画面、拡張機能が型付きで呼ぶ。Elysia には、oRPC の Fetch 用のハンドラーを catch-all のルートでつなぐ（`parse: "none"`）。契約の変え方は ADR-019。

**理由:** 本人の希望が RPC 系。TypeScript だけで定義でき、コード生成が要らない。契約を別のパッケージに分けられるので、拡張機能やページ上の画面がサーバーのコードを読み込まずに済む。ファイルの受け渡しと OpenAPI の出力にも対応している。

**トレードオフ:** Connect RPC は protobuf とコード生成が要り、Bun と Elysia の公式の部品がないので見送った。REST は型の共有を自分で書くことになるので見送った。Elysia の型付きクライアント（Eden Treaty）は、型をサーバーの実装から取るので、契約を分けられず見送った。tRPC は契約を先に書く形を取りにくいので見送った。oRPC 2.0 は beta なので 1.x で始める。

### ADR-004: DB は SQLite（bun:sqlite）と Drizzle ORM

**決定:** Bun に組み込みの SQLite を Drizzle ORM で使う。WAL モードにする。マイグレーションは drizzle-kit で作ってコミットし、サーバーの起動時に当てる。1サーバーに1プロジェクトなので、ロールは `user` に直接持たせる。

**理由:** 「任意の SQLite に保存する」という方針どおり、ファイル1つで持ち運べる。サーバーが1プロセスなので、SQLite の書き込みの制約に当たらない。Drizzle はスキーマをコードで書け、bun:sqlite に対応している。

**トレードオフ:** 複数のプロセスやサーバーに広げられない。PostgreSQL は立てる手間に見合わないので見送った。Prisma は実行時のエンジンが重く、bun:sqlite への対応が間接的なので見送った。Kysely はスキーマからマイグレーションを作れないので見送った。複数プロジェクトに広げるときは、ユーザーとプロジェクトを結ぶ表を足して、ロールをそこへ移す。

### ADR-005: 認証は Better Auth。別のオリジンからは bearer のトークン

**決定:**
- Better Auth のメールとパスワードを使う。管理画面は cookie のセッション、ページ上の画面と拡張機能は bearer プラグインのトークン。
- 別のオリジンへのログインは、サーバーのログイン画面に移ってログインし、使い捨てのコードを付けて元のページに戻し、コードをトークンに引き換える（2章の通信フロー）。コードとトークンの期限は7章。
- トークンの置き場所は、ページ上の画面が対象のページの `localStorage`、拡張機能が `chrome.storage.local`。
- Better Auth の口（`/api/auth/*`）のうち、Elysia でつなぐのはログインとログアウト（5章）だけにする。公開のサインアップの URL（`/api/auth/sign-up/*`）や、名前を変える `update-user` などはつながない（契約の検証を通らずにアカウントを作ったり名前を変えたりできるため）。アカウントは「参加」と「はじめる」の手続きの中から Better Auth のサーバー側の API で作る。ロールは Better Auth の追加の項目（利用者からは入力させない）にし、その手続きの中で書き込む。
- ユーザーの削除は、`removed_at` を入れる論理削除にする。
- ここまでは共有の決まり。ローカルはログインがない（ADR-024）。

**理由:** 設計仕様書のとおりメールとパスワードで、外部のサービスに頼らない。パスワードの保存、セッション、ログインの試行回数の制限をライブラリに任せられ、SQLite にそのまま保存できる。別のオリジンでは、サーバーの cookie は第三者の cookie としてブラウザに止められることがあるので bearer にする。ログイン後に元のページに戻る形は設計仕様書（6.1）のとおりで、スマートフォンでも同じように動く。URL に載せるのは使い捨てのコードだけにし、長く使えるトークンを URL や履歴に残さない。`localStorage` にするのは、タブをまたいでもログインしたままにするため。論理削除にするのは、削除した人のコメントの書き手を残すため。

**トレードオフ:**
- GitHub などのログインはクライアントにアカウントが要るので見送った。自前の実装は安全に作る手間が大きいので見送った。
- 小さなウィンドウでログインして `postMessage` でトークンを渡す形は、ページの移動がなく入力中の状態を保てるが、スマートフォンでの動きが不安定で、対象のページが `Cross-Origin-Opener-Policy` を付けていると渡せないので見送った。
- `sessionStorage` はタブごとにログインし直すことになるので見送った。`localStorage` のトークンは対象のページのスクリプトから読める（ページ上の画面自体が同じページで動くので、隠しても守れない）。被害を抑えるため、期限を設け、削除されたユーザーのトークンはすぐに無効にする。
- 論理削除なので、削除した人のメールアドレスと名前が残り、同じアドレスで参加し直すと「すでに使われています」になる（`design-spec.md` 9章）。
- Better Auth が持つテーブル（user、session、account、verification）に合わせて、Phase 2 の論理設計の users を作り替えた（6章）。

### ADR-006: 画面は Solid 2 と Kobalte、スタイルは CSS 変数を使った素の CSS

**決定:** 管理画面とページ上の画面は Solid 2、部品はヘッドレス UI の Kobalte 2.x にし、wild-thread の CSS を当てる。CSS は部品ごとの `.css` ファイルに書き、値は `packages/tokens` の CSS 変数だけを使う。ページ上の画面では、CSS を文字列として読み込み（Vite の `?inline`）、Shadow DOM の中に入れる（ADR-018）。Kobalte の Portal の出し先は、その Shadow DOM の中の要素にする。JSX の変換は Solid 2 用の `@solidjs/vite-plugin` 3.x で行う。

**理由:** 本人の希望（Solid、ヘッドレス UI に自分たちのスタイル）。Kobalte 2 は、Solid 2 の正式版に対応した、部品のそろった唯一のヘッドレス UI（2026-12-06 時点）。Shadow DOM の中への Portal と、外側のクリックの判定に対応している。素の CSS なら、Shadow DOM にそのまま入れられ、モックの CSS を移しやすい（ADR-016）。

**トレードオフ:**
- Kobalte 2 は出たばかりで、使う部品に関わる未解決の不具合がある（#817 ポップオーバーのフォーカス、#822 キーボードで開いたメニュー、#813 閉じるアニメーション、#768 Trigger なしのダイアログのフォーカスの戻り先）。実装の最初に Shadow DOM の中で試し、当たるものは回避を書く。版は厳密に固定する。
- Ark UI は Solid 2 対応が未公開、Zag.js を直接使う案は試験版で部品を全部自分で書くことになるので見送った。Tailwind はモックの CSS を移し替える手間が増えるので使わない。
- Solid 2 は出たばかりで、周りの道具が Solid 1 向けか試験版のことがある。WXT の Solid 用モジュールは ADR-007、テスト用のライブラリは ADR-012、多言語のライブラリは ADR-017 で代わりを決めた。

### ADR-007: Chrome 拡張は WXT（Manifest V3）

**決定:**
- WXT で作る。ページ上の画面は `packages/overlay` をそのまま content script から描く。WXT の Solid 用モジュール（`@wxt-dev/module-solid`）は Solid 1 用のプラグインに依存しているので使わず、`wxt.config.ts` の Vite の設定に `@solidjs/vite-plugin` を直接足す。
- 権限は `storage`、`identity`、`host_permissions: ["<all_urls>"]`。content script はすべてのページに入り、サイトの URL に当てはまるページでだけ描く。
- ログインは `chrome.identity.launchWebAuthFlow` で行う。サーバーは、`https://<拡張機能の ID>.chromiumapp.org/` のうち、許可した ID（環境変数 `EXTENSION_IDS`）にだけコードを渡す。
- manifest に `key`（公開鍵）を入れて拡張機能の ID を固定し、`EXTENSION_IDS` の既定値にする。対になる秘密鍵はリポジトリに入れずに保管する（`04_deployment-procedure.md` の3章）。
- 配布は GitHub Releases の zip から始め、サービスとして公開するときに Chrome ウェブストアに出す。

**理由:**
- WXT は MV3 の面倒な部分（manifest、ビルド、開発中の再読み込み）を任せられ、フレームワークを選ばない。
- サーバーの URL もサイトの URL も使う人ごとに違うので、前もって権限を絞れない。`<all_urls>` なら、どのサーバーにも background から CORS なしで要求でき、`captureVisibleTab` も使える。
- Web ページから拡張機能に直接メッセージを送る方法（`externally_connectable`）は、送り元を前もって manifest に書く必要があり使えない。`launchWebAuthFlow` なら、どの URL のサーバーでもログインでき、戻り先が拡張機能の ID で決まる。
- ウェブストアの審査を待たずに自分たちで使える。

**トレードオフ:**
- `<all_urls>` は、入れるときに「すべてのサイトのデータの読み取りと変更」の警告が出る。サイトの URL ごとに権限を求める形（`optional_host_permissions`）は、サイトの URL が増えるたびに拡張機能の設定で許可し直す操作が要り、設計仕様書（6.9）にない操作になるので、ウェブストアに出すときに見直す。アイコンを押したページでだけ動く形（`activeTab`）は、ページを開くたびに押す必要があり、設計仕様書の振る舞いと合わないので見送った。
- Plasmo は React を中心にしていて、CRXJS は Vite のプラグインだけで開発中の再読み込みなどを自分で組むことになるので見送った。
- zip は「パッケージ化されていない拡張機能を読み込む」で入れてもらう手間があり、自動更新はない。

### ADR-008: ページ上の画面の配り方

**決定:** サーバーが `/overlay.js` を配り、`<script src="https://<サーバー>/overlay.js" defer></script>` の1行で組み込める。サーバーの URL は、読み込んだ script 自身の URL から取る。npm パッケージ `wild-thread` は `init({ server })` で起動する（リポジトリの中のほかのパッケージは公開しない）。どちらも、サイトの URL に当てはまらないページでは何も描かない。

**理由:** script タグなら、使う人は自分のサーバーを指すだけで済み、サーバーとページ上の画面の版がずれない。npm は、ビルドに組み込んで開発環境だけで読み込みたい人向け。本番のオリジンをサイトの URL に登録しなければ、組み込みが本番に残っても何も出ない。

**トレードオフ:** 対象のページの CSP が `script-src` や `connect-src` を絞っていると、読み込めないか、サーバーにつながらない。そのときは npm パッケージ（`connect-src` は要る）か拡張機能を使ってもらう。npm パッケージはビルドしたときの版で固まるので、サーバーとの版のずれは ADR-019 の決まりで受ける。

### ADR-009: フォントはサーバーと拡張機能から配る

**決定:** Inter と Noto Sans JP を `@fontsource` のファイル（unicode-range で分割されたもの）からサーバーの `/assets/fonts/` と拡張機能の `web_accessible_resources` で配る。`/assets/fonts/*` は、どのオリジンにも CORS を許す。`@font-face` は Shadow DOM の中に書いても効かないので、対象のページの `document.adoptedStyleSheets` に1枚だけ足し、wild-thread 専用のフォント名（`wt-inter`、`wt-noto-sans-jp`）で宣言する。Shadow DOM の中の CSS はその名前を指す。読み込めないときは OS のフォントで表示する。

**理由:** 外部のフォント配信は対象のページの CSP で止められることがあるため（設計仕様書 1.2）。別のオリジンのフォントは CORS の要求になるので、許可が要る。unicode-range で分ければ、使う文字の分だけ読み込む。専用の名前にすれば、対象のページが同じフォントを別の設定で読み込んでいてもぶつからない。`<style>` 要素ではなく `adoptedStyleSheets` にするのは、対象のページの DOM に要素を足さず、CSP の `style-src` にも当たりにくいため（ADR-018）。

**トレードオフ:** 対象のページの CSP が `font-src` を絞っていると、サーバーのフォントも止まる。そのときは OS のフォントになる（見た目は崩れない範囲で変わる）。対象のページの `document` にスタイルシートを1枚足すことになる（設計仕様書 1.3「ページから独立させる」の例外。名前がぶつからないので、ページの見た目には影響しない）。

### ADR-010: コメントの位置の記録と復元（第1版）

**決定:**
- **記録**：W3C Web Annotation の考え方に沿って、要素の CSS セレクタと、テキストの引用（選んだテキストと前後32文字）を記録する。要素を選んだときは、要素のテキストの冒頭（120文字まで）を記録する。記録の形には版の番号（`anchor_version = 1`）を付ける。
- **セレクタの作り方**：選んだ要素から上にたどり、`id` があればそこで止める（ただし、数字が続くなど自動で付けたように見える `id` は使わない）。`data-testid` があれば使う。それ以外はタグ名と `:nth-of-type()` でつなぐ。クラス名は、ビルドのたびに変わることが多いので使わない。
- **復元**：(1) セレクタで要素を探し、テキストの冒頭が合えば採用する。(2) 引用をページのテキストから完全一致で探し、前後の文字が合うものを採用する。(3) 見つからなければ、近似一致（diff-match-patch の match）で探す。diff-match-patch の match は32文字までしか探せないので、引用の先頭32文字で場所を探し、見つかった位置から引用全体の似ている度合いを測る。閾値の初期値は 0.4 にし、テストの組で調整する。(4) それでもなければ「対象が見つからない」とする。
- **結果**：ページを開くたびに `thread.reportAnchors` でサーバーに記録する（11章のログにも出す）。
- **ページのバージョン**：対象のページに `<meta name="wild-thread-version" content="…">` があれば記録する。
- 記録の形を変えるときは `anchor_version` を上げ、古い版のスレッドは古い版の手順で復元する。

**理由:** 一番の課題なので、まず確かめられる形で入れて、実際の案件の結果（`01_prd.md` の KPI）を見て直す。処理は `packages/anchoring` にまとめ、テストを厚くする。セレクタと引用を両方持てば、文言だけが変わったときも、構造だけが変わったときも、どちらかで当たる。

**トレードオフ:** DOM の構造と文言が両方大きく変わると外れる。そのときは「対象が見つからない」で受け止める（設計仕様書 1.1）。XPath は要素が1つ増えるだけで外れやすいので見送った。文書の先頭からの文字の位置は、どこかが1文字変わるだけでずれるので見送った。画面の座標は、画面の幅や読み込みの順で変わるので見送った。対象のページに目印の属性を付けてもらう案は、ソースを触れない拡張機能の使い方と合わないので見送った（`data-testid` があれば使う）。

### ADR-011: スクリーンショット

**決定:** 投稿のあと、選んだ箇所のまわり（上下左右に24px）を、選んだ箇所に藍の枠を描いた状態で WebP にして送る（2MB まで）。ページ上の画面は `modern-screenshot`、拡張機能は `chrome.tabs.captureVisibleTab` を切り抜く。サーバーは `DATA_DIR/screenshots/<threadId>.webp` にファイルとして保存し、そのパスを `thread.screenshot_path` に入れる（空ならスクリーンショットなし）。配るときは認可を確かめる。

**理由:** 「対象が見つからない」コメントを、コメントしたときの画面で確かめられるようにするため（設計仕様書 6.2）。ファイルにすると、DB が大きくならず、バックアップも速い。

**トレードオフ:** DOM から画像を作る方法は、別オリジンの画像や一部の CSS を描けないことがある。失敗してもコメントは保存し、スクリーンショットなしで扱う。SQLite に BLOB で入れる案は、DB が画像の分だけ膨らむので見送った。画像はエクスポートに含めない（設計仕様書 6.5）ので、別の環境へ JSON で移すと画像は移らない。

### ADR-012: テストは Vitest と happy-dom、サーバーは bun test、画面は Playwright（Chromium だけ）

**決定:**
- 画面、部品、位置の復元のテストは Vitest（DOM は happy-dom）。部品は `@solidjs/web` の `render` で描いて確かめる。
- サーバーのテストは Bun に組み込みのテストランナー（`bun test`）で、bun:sqlite のメモリ上の DB を使う。
- 画面を通しての確認と、モックとの見比べの撮影は Playwright（Chromium だけを入れる）。

**理由:** Vitest は Vite の設定（Solid の JSX の変換）をそのまま使える。サーバーは bun:sqlite を使うので Bun の上でしか動かず、Vitest は Node の上で動くのが前提なので、サーバーだけ `bun test` にする（書き方は Vitest とほぼ同じ）。happy-dom は jsdom より速い。Playwright は本人の希望（軽く）で、公式イメージは全ブラウザ入りで重いので Chromium だけを入れる。モックを撮ったのと同じ道具で見比べられる。

**トレードオフ:**
- テストの道具が2つになる（`make test` で両方を流す）。
- happy-dom は、描画に頼る値（`innerText`、要素の大きさなど）が本物のブラウザと違うので、位置の復元のうちそこに頼る部分は E2E で確かめる。
- Solid 2 向けのテスト用ライブラリ（`@solidjs/testing-library` 1.0）は rc なので使わない。
- Firefox と Safari では確かめない。拡張機能を読み込むテストは、ヘッドレス専用の軽い Chromium では動かないので、通常の Chromium を入れる。
- モックとの見比べは、画像の自動比較（`toHaveScreenshot`）にせず人が見る。モックは架空のデータの静的な HTML で、画素で比べると必ず差が出るため（ADR-016）。

### ADR-013: lint と整形は Biome、開発は Docker Compose、コマンドは Makefile、CI は GitHub Actions

**決定:** Biome で lint と整形。開発は Docker Compose のコンテナの中で完結させ、手元に Bun や Node を入れない。コマンドは Makefile のターゲットにまとめ、手元からも CI からも同じターゲットを使う。CI は GitHub Actions（ワークフローの中身は `04_deployment-procedure.md` の2章）。

**理由:** 本人の指定（開発はコンテナの中で閉じる）。Makefile なら、手元からコンテナを通して動かすコマンドと、CI のコマンドを1か所にまとめられる。Biome は1つの道具で速い。

**トレードオフ:** ESLint の豊富なプラグインは使えない。`package.json` の scripts だけにする案は、手元に Bun がない前提と合わないので見送った（scripts はコンテナの中で Makefile から呼ぶ）。

### ADR-014: MVP ではホスティングしない

**決定:** MVP は手元の Docker で動かす。インターネットに立てるときは、IaC（Terraform）で管理できる場所を選ぶ。

**理由:** 本人の判断（毎月の費用をかけない）。Fly.io は公式の Terraform プロバイダーがアーカイブされている（2024-03）ので候補から外した。GCP の無料枠の VM（e2-micro）や、手元の Docker と Cloudflare Tunnel を候補として残す。

**トレードオフ:** 社外のクライアントに見てもらうには、その都度、外から届く URL を用意する必要がある。

### ADR-015: コーディングエージェントの拡張機能

**決定:** Impeccable と Web Design Guidelines を採用する。ライブラリの使い方は、拡張機能を入れず、CLAUDE.md から入っている版の公式の資料（llms.txt など）を案内する。Solid の npm パッケージに同梱されたスキルは、スキルとして入れず、ファイルとして読む。版、使う場面、入れ方は `03_dev-setup.md` の1章。

**理由:** モックを用意しても、文章とトークンだけで実装すると見た目が離れる（本人の過去のプロジェクトでの経験）。Impeccable は、できた画面をモックと見比べて講評する役に使う。Web Design Guidelines は、フォーカス、フォーム、読み上げなどの細部の点検に使う。ライブラリの資料は、各公式が版ごとに出しているので、道具を足さずに済む。

**提供元を信頼する判断:**
- Impeccable（Paul Bakaus、Apache-2.0）：マーケットプレイスをタグに固定しているので、タグを変えない限り中身は変わらない。最初に使うときにエンジンのプログラムを同じ GitHub Releases からダウンロードし、チェックサムを照合する。チェックサムも同じ提供元から取るので、壊れたファイルは防げるが、提供元が乗っ取られた場合は防げない。そこは提供元を信頼する。編集のたびに動くフックと利用状況の送信は、リポジトリの設定の環境変数で止める。デザインの決まりを自分で作る手順を使わないことは、CLAUDE.md の指示で守る。
- Web Design Guidelines（Vercel、MIT）：スキルは、ガイドラインの本文を GitHub から取ってくる。その URL はスキルのファイルの中でコミットに固定されている。ユーザー単位で入れるので、人によって版が違わないよう、入れ方でコミットを指定する。

**トレードオフ:** 見送ったもの：Context7（外部サービス、アカウント、版の合わせ方が不確か）、Elysia と oRPC の公式スキル（2.0 向けだけで、1.x の実装には合わない）、Better Auth の公式スキル（llms.txt で足りる）、UI UX Pro Max と Taste Skill（デザインの決まりを自分で作る、派手な方向、Inter を禁じる）、Design、UI Design Review、Slop Patterns（外部の MCP サーバーやファイルの送信を伴う）。

### ADR-016: モックを実装の手本にする

**決定:** 画面のステップでは、`docs/mocks/` の HTML を構造とスタイルの元として部品に移す（値はトークンの CSS 変数に置き換える）。画面を作ったら、モックと同じ大きさ、状態、ライト／ダーク、スマートフォンで撮り、モックの画像と左右に並べた比較画像を作って確かめる（`make visual`）。画面のステップは人の確認を挟む。

**理由:** 文章とトークンだけで実装すると、見た目がモックから離れる（本人の過去のプロジェクトでの経験）。

**トレードオフ:** 比較画像を作る手間と、人の確認の時間がかかる。

### ADR-017: 入力の検証は Zod、多言語は自前の小さな辞書

**決定:** API の入力は oRPC の契約の Zod 4 で検証する。画面の言葉は `packages/i18n` に ja と en の辞書を置き、型付きのキーで引く。ライブラリは使わない。

**理由:** 検証は契約と型を1か所で持てる。多言語は2言語、数百語で、Solid 2 に対応した i18n ライブラリを待つより、自前の辞書のほうが小さく確実。

**トレードオフ:** 複数形や言い回しの差し込みは自分で書く（今は件数の差し込み程度）。

### ADR-018: ページ上の画面は Shadow DOM の中に描く

**決定:** 対象のページの `body` の末尾に根の要素 `wild-thread-root` を1つ置き、`mode: "open"` の shadow root の中にだけ描く。CSS は `adoptedStyleSheets` で入れ、`:host` で継承されるプロパティ（font、color、line-height など）を戻す。寸法は `px` で書き、`rem` を使わない。入力欄のキーの操作は shadow root の中で止め、対象のページのショートカットに届けない。

**理由:** 「対象のページの CSS やフォントの影響を受けない」（1章）を満たしながら、ピンやハイライトを対象の要素に重ね、位置の記録のために対象の DOM を直接読むため。同じ文書の中に置く必要がある。

**トレードオフ:**
- iframe は、対象の要素に重ねる表示を同じ文書に置けず、対象のページの `frame-src` にも当たるので見送った。クラス名に接頭辞を付けてリセットする方法は、対象のページの CSS が入り込むので見送った。`mode: "closed"` は、外側のクリックの判定や Kobalte の部品が中を見られないので見送った。
- open なので、対象のページのスクリプトから中が見える。
- 継承されるプロパティは境界を越えて入るので、`:host` で戻す必要がある。`rem` は対象のページの `<html>` の文字の大きさで変わるので使えない。
- 対象のページの CSP が `style-src` を絞っていると、スタイルが止まるおそれがある。`adoptedStyleSheets` は止められにくいはずだが、実装の最初に CSP を付けたページで確かめる。止められたときは、ページ上の画面が崩れるので、何も描かずにコンソールに理由を出す。

### ADR-019: リリースと、版の合わせ方

**決定:**
- `release/version` を更新した PR を main にマージしたら、CI が Docker イメージ、npm パッケージ、拡張機能の zip を同じ版の番号で出す（手順は `04_deployment-procedure.md`）。拡張機能の manifest の `version` も同じ番号にする。
- 公開の手順は、配布物ごとに「その版がまだ出ていなければ出す」を行い、最後に `latest` の印を `release/version` の版に付ける。途中で失敗したら流し直せば、出ていないものだけが出る。npm は同じ版を出し直せないので、壊れた版を出したら次の版を出す。
- ロールバックは release PR の revert。前の版は3つとも出ているので、`latest` の印だけが前の版に戻る。
- 契約（`packages/contract`）は、同じメジャーの中では足すだけにする（項目や手続きを消さず、意味を変えない）。壊す変更はメジャーを上げ、サーバーは1つ前のメジャーのクライアントの手続きも残す。`site.check` はサーバーの版を返す。

**理由:** 3つの配布物の版を1つにすると、どれとどれが組み合わさるかを考えずに済む。宣言ファイルの revert でロールバックできる。npm のパッケージと拡張機能の zip は、サーバーより古いまま使われ続けるので、契約を足すだけにして受け止める。

**トレードオフ:** タグの push でリリースする案は、revert で `latest` を戻せないので見送った。changesets や release-please は、パッケージごとに版を分けるための道具で、版が1つなら要らないので見送った。どれか1つだけを変えたときも、3つとも版が上がる。

### ADR-020: サイトの URL を信頼の元にする

**決定:**
- 共有では、サイトの URL（スキーム、ホスト、ポート。登録の決まりは `design-spec.md` 6.4）は、(1) ページ上の画面を描くか、(2) `/rpc` と `/screenshots` の CORS を許すか、(3) ログインのコードを渡すか、の3つを決める。照合は `URL` のオリジンで行い、`*` はホスト名の先頭のラベルの中だけに当てはめる（当たる範囲は `design-spec.md` 6.4）。
- `site.check` は未認証で、どのオリジンからも呼べ、サイトの URL の一覧を返す。照合はページ上の画面と拡張機能が手元で行う。
- ログインのコードは、戻り先がサイトの URL に `*` なしで当てはまるときは、ログインしたらすぐに渡す。`*` で当てはまったときは、ログイン済みでもすぐには戻さず、戻り先を見せて押してもらってから渡す（`design-spec.md` 6.7）。管理画面の「ページで開く」も、開く環境が `*` で当てはまるときはコードを付けない（開く環境は、ページ上のメニューから開いたときの URL のクエリ `from` で外から決められるため）。

- ローカルでは、(1) と (2) を、サイトの URL の代わりに、その PC のオリジンかどうかで決める。(3) はない（ログインがないため。ADR-024）。

**理由:** プレビューデプロイのように URL が毎回変わる環境を1行で登録するため `*` を許す。ただし、`vercel.app` のような共有のホスティングのドメインでは、第三者も当てはまるサブドメインを作れる。そのページから `/login?return=…` に誘われると、ログイン済みの人のコードが確認なしに渡ってしまうので、`*` のときだけ確かめる。`site.check` がオリジンを受け取って当てはまるかを返す形にすると、拡張機能が見たページのオリジンを全部サーバーに送ることになるので、一覧を返して手元で照合する。どのオリジンからも呼べるようにするのは、当てはまらないページと、サーバーにつながらないときを見分けるため。

**トレードオフ:** プレビューデプロイのように `*` で当てはまるページでは、オリジンごとに一度、確かめてログインする手間がかかる。サーバーの URL を知っている人なら、未認証でもサイトの URL の一覧とプロジェクト名が見える（レビューの対象のページで、ログイン画面にもプロジェクト名を出しているので、許容する）。`*` を許さない案は、プレビューデプロイで使えないので見送った。共有のホスティングのドメイン（Public Suffix List の私的な部分）への `*` を登録で断る案は、設計仕様書の例（`https://*-myteam.vercel.app`）がまさにそれに当たるので見送った。

### ADR-021: ページはパスだけで見分ける

**決定:** スレッドはオリジンを持たず、ページのパスで束ねる。パスは `URL.pathname` から、末尾の `/` を取り除いて（`/` だけのときは残す）記録する。クエリとハッシュは含めない。SPA の画面遷移は、Navigation API があればその通知で、なければ1秒ごとに `location.pathname` を見て気づく。

**理由:** localhost、ステージング、プレビューと環境が変わっても、同じページのコメントを同じものとして見るため（設計仕様書 6.4「どのサイトの URL で開いても、パスが同じなら同じページ」）。`history.pushState` を差し替える方法は、対象のページのグローバルを書き換えるので見送った。

**トレードオフ:** 環境ごとに DOM が違うと、位置の復元の結果（`anchor_status`）は最後に開いた環境のものになる。クエリで中身が変わるページは区別できない。ハッシュで画面を切り替える SPA は、全部が同じページになる（`#wild-thread=` ともぶつかる）。オリジンごとにスレッドを分ける案は、環境をまたいでコメントを追えなくなるので見送った。

### ADR-022: ID の形

**決定:** スレッドとコメントの ID は、サーバーが UUID v7（`Bun.randomUUIDv7()`）で作る。インポートでは、ファイルの ID をそのまま使う（大文字は小文字にそろえる）。プロジェクト、サイトの URL、招待リンクは整数の連番。Better Auth のテーブルは、ライブラリの既定の ID のまま。ログのリクエスト ID も UUID v7。

**理由:** スレッドとコメントの ID は、エクスポートとインポートで環境をまたいで照らし合わせる鍵になる（設計仕様書 6.5）ので、ぶつからない UUID にする。v7 は時刻の順に並ぶので、主キーの挿入が散らばらない。

**トレードオフ:** 整数の連番は環境をまたぐとぶつかるので見送った。UUID v4 は並びが乱れるので見送った。

### ADR-023: データの置き場所

**決定:** サーバーのデータは `DATA_DIR`（`03_dev-setup.md` の環境変数）の中だけに置く。ここに書くのは共有の中身で、ローカルの中身は ADR-025。中身は `wild-thread.sqlite`（と WAL のファイル）、`screenshots/`、`secret`（共有で `BETTER_AUTH_SECRET` を渡さなかったときに作る鍵）、`backups/`。配布イメージでは1つのボリュームにする。

**理由:** ボリューム1つを残せば、サーバーを作り直してもデータが残る。バックアップと移し替えが、フォルダ1つで済む。

**トレードオフ:** ボリュームが漏れると、DB と鍵が一緒に漏れる。分けたいときは `BETTER_AUTH_SECRET` を環境変数で渡す。

### ADR-024: ローカルの動き方（ログインなし）

**決定:**
- 動き方は環境変数 `WILD_THREAD_MODE`（`shared` が既定、`local` がローカル）で選ぶ。最初の「はじめる」で `project.mode` に記録し、以後、環境変数と食い違うときは起動せず、ログに理由を出す。ローカルから共有へ移すときは、エクスポートした JSON をインポートする
- ローカルの起動は、配布イメージの `docker run` の1行。ポートは `127.0.0.1` にだけ公開し、データの置き場を作業中のリポジトリの `.wild-thread/` にする（中身は ADR-025。手順は `04_deployment-procedure.md` の4章）。開発の `make dev-local` も同じ
- ログインがない。各 PC のサーバーで、「はじめる」（`auth.setupLocal`）で作るオーナー1人として、すべての要求を扱う。このユーザーはパスワードを持たず、メールアドレスは `owner@local.invalid` にする。Better Auth の `/api/auth/*` はつながず、`secret` も作らない。はじめる前は、`site.check` と `auth.setupLocal` のほかは `NOT_SET_UP` を返す
- **その PC のオリジン**は、スキームが `http` か `https`、ホスト名が `localhost`、`127.0.0.1`、`[::1]` のどれかに完全に一致するもの（ポートは問わない）。照合は文字列の前方一致ではなく、`URL` として解析してホスト名を比べる（`http://localhost.example.com` や `http://127.0.0.1.nip.io` を通さない）。サーバー自身のオリジン（管理画面）は、描く先と自動の登録からは外す
- その PC からの要求だけを受け付ける
  - `Host` のホスト名が `localhost`、`127.0.0.1`、`[::1]` でなければ、403（`LOCAL_ONLY`）
  - `Origin` があるときは、その PC のオリジン、サーバー自身、`EXTENSION_IDS` の拡張機能のどれかでなければ 403（`LOCAL_ONLY`）。`Origin: null` も通さない
  - GET と HEAD のほかは、`Origin` がなければ 403（`LOCAL_ONLY`）。`/rpc` は POST だけを受けるので、`Origin` なしで通るのは静的ファイル、管理画面の入口、`/screenshots`、`/healthz` だけになる
  - CORS も、その PC のオリジンと拡張機能にだけ許す
- ページ上の画面と拡張機能は、その PC のオリジンのページなら、サイトの URL に登録しなくても描く。サイトの URL は開く環境のためだけに使い、次のときに自動で加える
  - `thread.create` の `pageOrigin` がその PC のオリジンで、まだ登録されていないとき
  - ページ上のメニューから開いたコメント一覧の `from` がその PC のオリジンで、まだ登録されていないとき（管理画面が `project.addUrl` を呼ぶ）
- `project.addUrl` は、その PC のオリジンだけを受け付ける（ほかは `INVALID_URL`）。設定に入力欄は出さない
- 「ページで開く」はログインのコードを付けずに開く（ログインがないため）
- ファイルを直接開いたページ（`file://`）は対象にしない。ページ上の画面は、`location.protocol` が `file:` なら通信する前に描くのをやめ、コンソールに理由を出す

**理由:** 最初の構想にあった「開発限定で簡単にセットアップできる」形。外に出さないので、ログインを省いても他人に読まれない。同じプログラムの動き方を1つ増やすだけで、技術スタックもデータモデルもほとんど変わらない。ほかの端末からの要求を止めるのは、`127.0.0.1` にだけ公開することによる（ブラウザ以外の道具は `Host` も `Origin` も自由に付けられ、コンテナの中からは送り元の IP も見分けられないため）。`Host` の確認は、ブラウザから来る DNS リバインディング（外のサイトが自分のドメインを 127.0.0.1 に向けて、手元のサーバーを呼ぶ攻撃）と、公開の設定を誤ったときにほかの端末のブラウザから来る要求を防ぐ。`Origin` の確認は、ブラウザで開いている外のサイトから手元のサーバーへの書き込みを防ぐ。`file://` のページのオリジンは `null` で、どのサイトのサンドボックスの iframe も同じ `null` になるため、許すと外のサイトから読み書きできてしまう。`https` の localhost を含めるのは、https で動く開発サーバーがあり、ブラウザは localhost への http の要求を混在コンテンツとして止めないため。

**トレードオフ:**
- その PC で動くほかのプログラムや、その PC のオリジンで開いたほかのページからは、読み書きできる（手元のものは信頼する）
- `file://` で開く HTML の資料には使えない。手元のサーバー（ページの開発サーバーなど）で配って開いてもらう
- 手元にも Docker が要る。npm パッケージから起動する形（`npx wild-thread`）は、サーバーが Bun で動くので Node だけの環境では動かず、見送った。ページの開発サーバー（Vite など）に組み込む形は、別のプロセスが要らないが、フレームワークごとに作る必要があり、SQLite を Node で動くものに替えることになるので見送った
- SQLite は各 PC の作業用で、ほかの人と共有しない。共有のフォルダで複数の PC から同時に書くと壊れ（WAL は同じ PC の中でしか働かない）、リポジトリに入れても git は2人の変更をまとめられないため。ほかの人との同期はファイルで行う（ADR-025）
- ローカルのアカウントは共有では使えない。移すのはコメントだけで、書いた人は名前として残る（インポートの規則）。スクリーンショットは移らない
- 描くかどうか、CORS、要求を受け付けるかの判定を、動き方ごとに2通り持つ
- E2E のブラウザも、開発のコンテナと同じネットワークの中から localhost で開く必要がある（`03_dev-setup.md`）

### ADR-025: ローカルのコメントは、リポジトリのファイルで同期する

**決定:**
- **正はファイル**：ローカルのコメントの正は、作業中のリポジトリの `.wild-thread/` に置くファイルにする。置き方と形は6章の「ローカルのコメントのファイル」。SQLite は各 PC の作業用（`.wild-thread/.local/`）で、ファイルから作り直せる
- **1件1ファイル**：スレッド1件、コメント1件、解決／未解決に戻した記録1件ごとに、1つのファイルにする。`project.json` と `.gitignore` のほかは、一度書いたファイルを書き換えない
- **書き出し**（この PC での操作）
  - ファイルを先に書き、名前の変更まで済んでから SQLite を変える。ファイルに書けなければ SQLite を変えず、エラー（`UNEXPECTED`）を返す
  - ファイルは、同じフォルダに一時ファイル（`.<ファイル名>.tmp`）を書いてから名前を変える
  - スレッドを作るときは、最初のコメントのファイルを書いてから、最後に `thread.json` を書く。削除は `thread.json` を先に消してから、残りのファイルとスクリーンショットを消す
  - 記録の `at` は「今の時刻」と「そのスレッドの記録で一番遅い `at` に1ミリ秒足したもの」の遅いほうにする。返信の `createdAt` も、そのスレッドの一番遅いコメントより後にする（PC の時計がずれていても、自分の操作が効くようにするため）
  - ファイルを消すのは `thread.delete` だけ
- **取り込み**（ほかの人のファイル）
  - 取り込みは SQLite だけを変え、ファイルを書いたり消したりしない。ID で upsert し、ファイルから来る列だけを変える（位置の復元の結果、`lost_at`、サイトの URL は残す）
  - 見張りは「はじめる」（`auth.setupLocal`）のあとに始め、`setupLocal` の中で全件を取り込む。はじめる前は `project.json` だけを読む
  - 3秒ごとにフォルダを見て、ファイルの（更新時刻、大きさ）が変わったもの、増えたもの、消えたものを反映する。git の変更の通知は使わない（Docker のバインドマウントでは届かないことがあるため）。形の合わなかったファイルは毎回読み直す
  - 取り込む前の確かめと、取り込まないものは6章の「取り込みの決まり」。取り込まないファイルは、同じパスと更新時刻につき1回だけ WARN のログに出す
  - スレッドの状態は、記録のうち `at` が一番遅いもの（同じなら `id` が大きいもの）。記録がなければ未解決
  - ファイルから作る行は、`user_id`、`created_by`、`resolved_by` を空にし、名前だけで表す（自分の書いたものも同じ。名前で自分を見分けない）
- **起動時の確かめ**：動き方とデータの置き場が合わなければ起動しない。共有なのに `DATA_DIR` に `project.json` か `threads/` があるとき、ローカルなのに `DATA_DIR` の直下に `wild-thread.sqlite` か `secret` があるとき（動き方を付け忘れて、共有の DB や鍵がリポジトリに入るのを防ぐ）。起動時に一時ファイルを消す
- **`.gitignore`**：`.wild-thread/.gitignore` は、ないときだけ作る（`.local/` と `*.tmp`）。あるときは、この2行があるかを確かめ、なければ足す。使う人が足した行は消さない
- **書き出しのバイト列をそろえる**：`project.json` と `.gitignore` は、同じ内容なら同じバイト列になるように書く（キーの順、インデント2、末尾の改行）。2人が別々に同じ内容を書いても git の衝突にならない
- **ブランチ**：ファイルは作業ツリーにあるので、コメントはブランチごとになる。ほかのブランチのコメントは、マージするまで出ない
- **ファイルの形の版**：`format` が `wild-thread/v1` の中では、項目を足すだけにする。読む側は知らない項目を無視する。知らない `format` のファイルは取り込まない
- **git**：wild-thread は git を操作しない。push と pull は各自が行う
- **同期しないもの**：位置の復元の結果（`anchor_status`、`lost_at`）とサイトの URL は、PC ごとに違うので SQLite だけに置く
- **AI エージェント**：ファイルの形は、AI エージェントが読み書きしてよい公開の形として扱う

**理由:** 追加のサーバーも費用もなく、チームがすでに使っている git だけで同期できる。1件1ファイルで、足すだけにすれば、2人が同時にコメントしても git の衝突が起きない。各自が自分の PC のオーナーなので、書いた人の名前が正しく残る。コメントがリポジトリのファイルになるので、AI エージェントがエクスポートなしで読み、返信を足せる（MCP を使わずにつなぐという方針にも合う）。書き出しと取り込みの向きを分ける（書き出しだけがファイルを変え、取り込みは SQLite だけを変える）のは、pull や checkout の途中を見張りが読んだときに、残っているファイルを消さないため。

**トレードオフ:**
- リアルタイムではない。ほかの人のコメントは、push と pull のあとに出る
- git を使わない人（社外のクライアントなど）は加われない。その人たちとは共有のサーバーを使う
- コメントはブランチごとになる。まだコミットしていないコメントは、`git clean -fd` や `git stash -u` で消え、取り戻せない
- 解決と未解決に戻すを、別々の PC でほぼ同時にしたときは、PC の時計で後のものを採る
- 名前しか持たないので、同じ名前の2人を見分けられない
- スクリーンショットを入れると、リポジトリが大きくなる（外すかは使う人が決める）
- リポジトリに書き込める人なら、どの名前でもコメントのファイルを足せる（誰が足したかは git の履歴に残る）
- インポートで加えたものも全員に伝わる。ID のないコメントを含む同じファイルを2回インポートすると、そのコメントは二重になる。削除したスレッドも、古いエクスポートをインポートすると戻る（`design-spec.md` 6.5）
- 1台の PC で複数のリポジトリを扱うときは、リポジトリごとにサーバーを分ける（`04_deployment-procedure.md` の4章）。分けないと、別のリポジトリのページのコメントが混ざる
- 見送った案：SQLite を同期できるクラウドのデータベース（Turso など）は、外部のアカウントと外にあるデータベースが要り、会社で入れにくい。SQLite のファイルや、全部を1つの JSON にまとめたファイルをリポジトリに入れる形は、2人が同時に変えると git でまとめられない。wild-thread が git の commit や push をする形は、資格情報を扱うことになり、意図しないコミットを作るおそれがあるので見送った

---

## 4. ルーティング

画面の存在、目的、レイアウト、認証の要否は `docs/design-spec.md` の3章が正。ここはルートと画面の対応だけを持つ。

| ルート | 画面（design-spec参照） |
|--------|------------------------|
| `/login` | 1 ログイン（6.7）。クエリ `return=<URL>`：ページ上の画面か拡張機能から来たときの戻り先。`next=<管理画面のパス>`：開こうとしていた管理画面 |
| `/invite/:token` | 2 参加（6.8） |
| `/setup` | 2 はじめる（6.8）。アカウントが1つもないときだけ開ける。あるときは `/login` に送る |
| `/` | `/comments` に送る（未ログインなら `/login`、アカウントが1つもなければ `/setup`） |
| `/comments` | 5 コメント一覧（6.3）。クエリ `status=open\|resolved\|all`、`page=<パス>`、`thread=<id>`、`from=<オリジン>`（ページ上のメニューから開いたときの、そのページのオリジン） |
| `/settings` | 6 プロジェクト設定（6.4）。オーナー以外は `/comments` に送る |
| （対象のページ） | 3 コメント表示、4 スレッド（6.1、6.2）。ハッシュの形は2章の通信フロー |
| （拡張機能の popup） | 7 拡張機能の設定（6.9） |

ローカルでは、`/login` と `/invite/:token` を開いたら `/comments` に送る（アカウントがなければ `/setup`）。`/setup` はローカルの「はじめる」になる。

管理画面のルートはサーバーが SPA の `index.html` を返し、画面の切り替えは SPA の中で行う。ログインやロールによる振り分けは SPA が `auth.me` と `site.check` の結果で行い、サーバーの API でも必ず確かめる（7章）。

---

## 5. API設計

oRPC の手続きとして定義する。パスは `/rpc/<名前空間>/<手続き>`。入出力の型は `packages/contract` の Zod スキーマが正で、下の表はその写し。誰が呼べるかは7章、エラーは8章。

### 共通の型

```ts
type Role = "owner" | "member" | "guest";
type ThreadStatus = "open" | "resolved";
type AnchorStatus = "unchecked" | "found" | "lost";

type Anchor = {
  version: 1;
  kind: "element" | "text";
  selector: string;            // 要素の CSS セレクタ（ADR-010）。2000文字まで、制御文字を含まない
  text: string;                // テキスト：選んだ文字列（1〜5000文字）。要素：要素のテキストの冒頭（120文字まで）
  prefix: string | null;       // テキストのとき、前の32文字
  suffix: string | null;       // テキストのとき、後ろの32文字
};
// 文字数は UTF-16 の単位で数える（String.prototype.slice と同じ）

type Comment = {
  id: string;                  // UUID v7（ADR-022）
  authorName: string;
  authorId: string | null;     // インポートしたコメントは null のことがある
  body: string;                // プレーンテキスト、1〜5000文字
  createdAt: string;           // ISO 8601
};

type Thread = {
  id: string;                  // UUID v7
  pagePath: string;            // ADR-021。"/" で始まり "//" で始まらない。2048文字まで、"\" と制御文字を含まない
  anchor: Anchor;
  pageVersion: string | null;  // 200文字まで
  status: ThreadStatus;
  anchorStatus: AnchorStatus;
  hasScreenshot: boolean;      // screenshot_path が空でないとき true
  resolvedBy: { id: string | null; name: string } | null;   // ローカルでは id がいつも null（ADR-025）
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  comments: Comment[];         // 古い順。先頭が最初のコメント
};

type ThreadSummary = Omit<Thread, "comments"> & {
  firstComment: Comment;
  replyCount: number;
};

type User = { id: string; name: string; email: string; role: Role };
```

### site

| 手続き | 入力 | 出力 | 説明 |
|--------|------|------|------|
| `site.check` | なし | `{ server: "wild-thread", version: string, mode: "shared" \| "local", projectName: string \| null, needsSetup: boolean, siteUrls: string[] }` | 未認証で呼べる。共有ではどのオリジンからも呼べ（ADR-020）、ローカルでは ADR-024 の確認を通ったものだけ。ページ上の画面の起動、拡張機能の接続の確認、ログイン画面のプロジェクト名、コメント一覧の開く環境に使う。`needsSetup` はアカウントが1つもないとき `true`（このとき `projectName` は `null`。ただしローカルで `project.json` があるときは、その名前）。`version` はサーバーの版（`release/version` の値。ADR-019）。`mode` は動き方（ADR-024） |

### auth（Better Auth の上に置く手続き）

| 手続き | 入力 | 出力 | 説明 |
|--------|------|------|------|
| `auth.lookupInvite` | `{ token: string }` | `{ projectName: string, role: "member" \| "guest" }` | 古いトークンは `INVITE_REVOKED` |
| `auth.join` | `{ token: string, name: string(1..40), email: string(email), password: string(8..128) }` | `{ user: User }` | 招待リンクからアカウントを作り、そのロールで参加し、cookie のセッションを返す。メールアドレスが使われていれば `EMAIL_TAKEN` |
| `auth.setup` | `{ projectName: string(1..80), name, email, password }` | `{ user: User }` | アカウントが1つもないときだけ（あれば `ALREADY_SET_UP`）。プロジェクトを作り、オーナーにし、cookie のセッションを返す |
| `auth.me` | なし | `{ user: User }` | |
| `auth.createLoginCode` | `{ returnTo: string(url) }` | `{ redirectTo: string }` | 管理画面から cookie のセッションで呼ぶ。`returnTo` のオリジンがサイトの URL に当てはまるか、許可した拡張機能の `chromiumapp.org` のときだけ、使い捨てのコードを発行し、`returnTo` のハッシュに `wild-thread-code=<コード>` を足して返す。当てはまらなければ `ORIGIN_NOT_ALLOWED`。`*` で当てはまるときにいつ呼ぶかは、画面の側の決まり（ADR-020） |
| `auth.exchangeCode` | `{ code: string }` | `{ token: string, expiresAt: string, user: User }` | コードを bearer のトークンに引き換える。期限切れか使用済みなら `CODE_EXPIRED` |
| `auth.setupLocal` | `{ projectName?: string(1..80), name: string(1..40) }` | `{ user: User }` | ローカルで、アカウントが1つもないときだけ（あれば `ALREADY_SET_UP`）。オーナーを作る。`project.json` がなければ `projectName` が要り（ないときは `VALIDATION`）、`project.json` を書く。あれば `projectName` は使わない（ADR-024、ADR-025） |

ローカルでは、`auth.lookupInvite`、`join`、`setup`、`createLoginCode`、`exchangeCode` は `LOCAL_MODE`（今の動き方では使えない手続き）を返す（はじめる前は、ほかの手続きと同じく `NOT_SET_UP` が先）。共有では `auth.setupLocal` が `LOCAL_MODE` を返す。

ログインとログアウトは Better Auth の `POST /api/auth/sign-in/email`、`POST /api/auth/sign-out` を管理画面から使う。ページ上の画面と拡張機能にはログアウトの操作がない（設計仕様書）ので、トークンは期限で切れる。`/api/auth/*` のうち、つなぐのはこの2つだけで、ほかの口（公開のサインアップ `/api/auth/sign-up/*`、`update-user`、`get-session` など）は 404 を返す。この2つも、`Origin` がサーバー自身のときだけ受け付け、ほか（`Origin` のないものを含む）には `ORIGIN_NOT_ALLOWED` を API のエラーの形で返す（ほかのサイトのフォームでログインやログアウトをさせないため）。削除されたユーザーのログインは、Better Auth の `hooks.before` で `ACCOUNT_REMOVED` にする。

### project（オーナー）

| 手続き | 入力 | 出力 |
|--------|------|------|
| `project.get` | なし | `{ name: string, urls: { id: number, url: string }[], invites: { role: "member" \| "guest", url: string }[], members: { id: string, name: string, email: string, role: Role }[] }` |
| `project.rename` | `{ name: string(1..80) }` | `{ name: string }` |
| `project.addUrl` | `{ url: string }` | `{ id: number, url: string }`。ローカルでは、その PC のオリジンだけを受け付ける（ADR-024）。登録の決まりは `design-spec.md` 6.4。形が違えば `INVALID_URL`（2048文字を超えるものは `VALIDATION`）、重複は `DUPLICATE_URL` |
| `project.removeUrl` | `{ id: number }` | `{ ok: true }` |
| `project.reissueInvite` | `{ role: "member" \| "guest" }` | `{ role, url: string }` |
| `project.removeMember` | `{ userId: string }` | `{ ok: true }`。オーナーは `CANNOT_REMOVE_OWNER` |

`project.get` は、生きている招待リンクのないロールがあれば、そのロールのリンクを作ってから返す（招待リンクはロールごとに1本。`design-spec.md` 6.4）。`removeUrl` と `removeMember` は、ないもの（削除済みの人を含む）を指しても `{ ok: true }` を返す。

ローカルでは、`project.reissueInvite` と `removeMember` も `LOCAL_MODE` を返す。`project.get` の `invites` は空で、`members` はオーナー1人になる。

### thread

| 手続き | 入力 | 出力 |
|--------|------|------|
| `thread.listForPage` | `{ pagePath: string }` | `{ threads: Thread[] }`。未解決だけ。ページ上の画面が使う |
| `thread.list` | `{ status: "open" \| "resolved" \| "all", pagePath?: string }` | `{ threads: ThreadSummary[], counts: { open: number, resolved: number }, pages: string[] }`。`threads` は `updatedAt` の新しい順。`counts` は `pagePath` の絞り込みを反映した件数。`pages` はコメントのあるページのパスの一覧（絞り込みに関係なく全部） |
| `thread.get` | `{ id: string }` | `{ thread: Thread }`。ない（削除された）ときは `THREAD_DELETED` |
| `thread.create` | `{ pagePath: string, pageOrigin: string, anchor: Anchor, pageVersion: string \| null, body: string(1..5000) }` | `{ thread: Thread }`。`pageOrigin` はコメントしたページのオリジン（http(s) の URL）。保存はせず、ローカルでサイトの URL に加えるのにだけ使う（ADR-024） |
| `thread.uploadScreenshot` | `{ threadId: string, image: File }`（WebP、2MB まで） | `{ ok: true }`。先頭が WebP（`RIFF`…`WEBP`）でなければ `VALIDATION`、2MB を超えれば `FILE_TOO_LARGE`。もう一度送ると置き換える |
| `thread.reply` | `{ threadId: string, body: string(1..5000) }` | `{ comment: Comment, thread: ThreadSummary }`。解決済みのスレッドにも返信でき、状態は変えない |
| `thread.resolve` | `{ threadId: string }` | `{ thread: ThreadSummary }` |
| `thread.reopen` | `{ threadId: string }` | `{ thread: ThreadSummary }` |
| `thread.delete` | `{ threadId: string }` | `{ ok: true }`。返信とスクリーンショットも消す |
| `thread.reportAnchors` | `{ results: { threadId: string, status: "found" \| "lost" }[] }`（100件まで） | `{ ok: true }`。ページを開くたびに送る |

`updatedAt` は、作ったとき、返信、解決、未解決に戻す、インポートで変わったときに更新する。`reportAnchors` では更新しない（一覧の並びが、ページを開いただけで変わらないように）。`resolve` と `reopen` は、すでにその状態なら何も変えない（解決した人と `updatedAt` もそのまま）。`delete` は、ないスレッドを指しても `{ ok: true }` を返す。

スクリーンショットは `GET /screenshots/<threadId>.webp` で取る。cookie か bearer で認証し、プロジェクトのユーザーだけに返す。`Content-Type: image/webp` と `X-Content-Type-Options: nosniff` を付ける。

スレッドとコメントの ID は、どの手続きでも UUID だけを受け、大文字は小文字にそろえる（ファイルのパスにも使うため）。本文、名前、プロジェクト名は、前後の空白を除いてから文字数を確かめ、除いたものを保存する。

### transfer（オーナー）

| 手続き | 入力 | 出力 |
|--------|------|------|
| `transfer.exportMarkdown` | `{ status, pagePath?, locale: "ja" \| "en", timeZone: string }` | `{ markdown: string }`。項目名は `locale` の言葉にし、コメントの日時は `timeZone`（`Asia/Tokyo` のような IANA の名前。管理画面のブラウザの時刻帯）で書く |
| `transfer.exportJson` | `{ status, pagePath? }` | `{ json: ExportFile }` |
| `transfer.importJson` | `{ file: File }`（JSON、5MB まで） | `{ added: number, updated: number }`。`added` は新しく作ったスレッドの数、`updated` は状態が変わったかコメントが加わった既存のスレッドの数。`ImportFile` に合わなければ `INVALID_IMPORT_FILE` |

```ts
type ExportFile = {
  format: "wild-thread/v1";
  exportedAt: string;
  project: { name: string };
  threads: {
    id: string; pagePath: string; anchor: Anchor; pageVersion: string | null;
    status: ThreadStatus; resolvedBy: string | null; resolvedAt: string | null;
    createdAt: string; updatedAt: string;
    comments: { id: string; authorName: string; body: string; createdAt: string }[];
  }[];
};

// インポートで受ける形。AI エージェントが書き足した返信を受けるため、コメントの ID、日時、名前は省略できる
// ID、pagePath、anchor は上の型と同じ決まり。authorName は1〜40文字、createdAt は時差つきの ISO 8601
// 新しく作るスレッドは、加えるコメント（ID がないか、サーバーが知らない ID のもの）が1件以上要る
type ImportFile = {
  format: "wild-thread/v1";
  threads: {
    id: string; pagePath: string; anchor: Anchor; pageVersion?: string | null;
    status: ThreadStatus;
    comments: { id?: string; authorName?: string; body: string; createdAt?: string }[];
  }[];
};
```

Markdown の形（AI エージェントや Issue に貼る用）：

```md
## /pricing — 申し込みはこちら
- ID: 3f2c…（スレッドの UUID）
- 状態: 未解決
- 場所: 要素 `main > section.plans > article:nth-of-type(2) > a`
- 加藤（12/06 10:20）: ボタンの文言をもう少し具体的にしたいです。何が始まるのかが分からない。
- 佐藤（12/06 11:02）: 「14日間無料で試す」でどうでしょう
```

- 見出し: ページのパスと、箇所のテキストの冒頭。空白をまとめ、40文字を超えたら40文字で切って「…」を付ける。テキストが空ならパスだけ
- 場所: テキストを選んだスレッドは `テキスト「年額なら2か月分お得」` の形
- 並び: Markdown と JSON のどちらも、ページのパスの順、同じページの中は作った順
- 複数行の本文: 2行目からを2文字下げて、項目の中に収める

インポートの規則は `design-spec.md` 6.5。

---

## 6. データモデル

Phase 2 の論理設計を、Better Auth のテーブルに合わせて作り替えた（ADR-005）。論理設計の `users` は Better Auth の `user` と `account` に分かれ、パスワードは `account` に入る。

### ER図

```
project 1──N project_url
project 1──N invite_link
project 1──N thread
user    1──N session          （Better Auth）
user    1──N account          （Better Auth。パスワードはここ）
user    1──N thread           （created_by：最初にコメントした人。インポートでは空のことがある）
user    1──N thread           （resolved_by）
user    1──N comment          （user_id。インポートでは空のことがある）
user    1──N login_code       （別のオリジンへのログインの使い捨てのコード）
thread  1──N comment
verification                  （Better Auth。今は使わないが、ライブラリが作る）
```

プロジェクトは1サーバーに1行なので、`user` は `project` に結び付けず、`role` だけを持つ（ADR-004）。

### スキーマ（Drizzle、`apps/server/src/db/schema.ts`）

```ts
import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const now = sql`(unixepoch() * 1000)`;
const timestamp = (name: string) => integer(name, { mode: "timestamp_ms" });

// ---- Better Auth のテーブル（role と removed_at を足す） ----
export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
  image: text("image"),
  role: text("role", { enum: ["owner", "member", "guest"] }).notNull(),
  removedAt: timestamp("removed_at"),
  createdAt: timestamp("created_at").notNull().default(now),
  updatedAt: timestamp("updated_at").notNull().default(now),
});

export const session = sqliteTable("session", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  expiresAt: timestamp("expires_at").notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  createdAt: timestamp("created_at").notNull().default(now),
  updatedAt: timestamp("updated_at").notNull().default(now),
});

export const account = sqliteTable("account", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  password: text("password"),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at"),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
  scope: text("scope"),
  createdAt: timestamp("created_at").notNull().default(now),
  updatedAt: timestamp("updated_at").notNull().default(now),
});

export const verification = sqliteTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").notNull().default(now),
  updatedAt: timestamp("updated_at").notNull().default(now),
});

// ---- wild-thread のテーブル ----
export const project = sqliteTable("project", {
  id: integer("id").primaryKey(), // 1サーバーに1行（id = 1）
  name: text("name").notNull(),
  mode: text("mode", { enum: ["shared", "local"] }).notNull(), // ADR-024。はじめたときに決め、変えない
  createdAt: timestamp("created_at").notNull().default(now),
  updatedAt: timestamp("updated_at").notNull().default(now),
});

export const projectUrl = sqliteTable(
  "project_url",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: integer("project_id").notNull().references(() => project.id, { onDelete: "cascade" }),
    url: text("url").notNull(), // 登録の決まりは design-spec 6.4
    createdAt: timestamp("created_at").notNull().default(now),
  },
  (t) => [uniqueIndex("project_url_unique").on(t.projectId, t.url)],
);

export const inviteLink = sqliteTable(
  "invite_link",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    projectId: integer("project_id").notNull().references(() => project.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["member", "guest"] }).notNull(),
    token: text("token").notNull().unique(), // 32バイトの乱数を base64url
    revokedAt: timestamp("revoked_at"),
    createdAt: timestamp("created_at").notNull().default(now),
  },
  (t) => [index("invite_link_role").on(t.projectId, t.role)],
);

export const thread = sqliteTable(
  "thread",
  {
    id: text("id").primaryKey(), // UUID v7（ADR-022）
    projectId: integer("project_id").notNull().references(() => project.id, { onDelete: "cascade" }),
    pagePath: text("page_path").notNull(), // ADR-021
    anchorVersion: integer("anchor_version").notNull().default(1), // ADR-010
    firstCommentId: text("first_comment_id").notNull(), // 最初のコメント。作った時刻の比べ合いで入れ替わらないように持つ
    anchorKind: text("anchor_kind", { enum: ["element", "text"] }).notNull(),
    anchorSelector: text("anchor_selector").notNull(),
    anchorText: text("anchor_text").notNull(),
    anchorPrefix: text("anchor_prefix"),
    anchorSuffix: text("anchor_suffix"),
    screenshotPath: text("screenshot_path"), // DATA_DIR からの相対パス（screenshots/<id>.webp）。空ならなし
    pageVersion: text("page_version"),
    status: text("status", { enum: ["open", "resolved"] }).notNull().default("open"),
    resolvedBy: text("resolved_by").references(() => user.id, { onDelete: "set null" }),
    resolvedByName: text("resolved_by_name"), // 解決した人の名前。ローカルで、ほかの PC から入った記録は resolved_by が空になるため
    resolvedAt: timestamp("resolved_at"),
    anchorStatus: text("anchor_status", { enum: ["unchecked", "found", "lost"] }).notNull().default("unchecked"),
    anchorCheckedAt: timestamp("anchor_checked_at"),
    lostAt: timestamp("lost_at"), // 初めて「対象が見つからない」になった日時。KPI を測るため（11章）
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").notNull().default(now),
    updatedAt: timestamp("updated_at").notNull().default(now),
  },
  (t) => [
    index("thread_page").on(t.projectId, t.pagePath, t.status),
    index("thread_updated").on(t.projectId, t.status, t.updatedAt),
  ],
);

export const comment = sqliteTable(
  "comment",
  {
    id: text("id").primaryKey(), // UUID v7
    threadId: text("thread_id").notNull().references(() => thread.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    authorName: text("author_name").notNull(),
    body: text("body").notNull(),
    createdAt: timestamp("created_at").notNull().default(now),
  },
  (t) => [index("comment_thread").on(t.threadId, t.createdAt)],
);

export const loginCode = sqliteTable("login_code", {
  codeHash: text("code_hash").primaryKey(), // コードの SHA-256。コードそのものは保存しない
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  returnOrigin: text("return_origin").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  usedAt: timestamp("used_at"),
  createdAt: timestamp("created_at").notNull().default(now),
});
```

- スレッドの最初のコメントは `thread.first_comment_id` のもの。返信の数は、スレッドのコメントの数から1を引いたもの
- ピンや頭文字の1文字は、最初のコメントの `author_name` の最初の1文字
- インポートで解決済みにしたスレッドの `resolved_by` は、インポートしたオーナー（`design-spec.md` 6.5）
- 削除したユーザー（`removed_at` あり）はログインできない。`session` も消す
- ローカルのオーナーは、`email` を `owner@local.invalid` にし、`account` の行を作らない（パスワードがない）
- `login_code` は、使ったものと期限の切れたものを、サーバーの起動時と1時間ごとに消す
- `login_code.return_origin` は、コードを渡した先のオリジンの記録（拡張機能は `https://<ID>.chromiumapp.org`）。引き換えでは照合しない（`Origin` を付けない道具からも引き換えられるので、照合しても漏れたコードを止められない。止めるのは60秒の期限と1回だけの決まり）
- `thread.delete` では、スクリーンショットのファイルも消す
- デモデータは `design-spec.md` 8章。`make db-seed` で入れる。開発では、これに加えて架空の対象ページ（`fixtures/host-site`）の URL をサイトの URL に入れる
- ローカルでは、`thread` と `comment` は `.wild-thread/` のファイルから作る写しになり、`user_id`、`created_by`、`resolved_by` は空で、名前だけを持つ（ADR-025）
- ローカルの `updated_at` は、スレッドの `createdAt`、コメントの `createdAt`、記録の `at` のうち一番遅いもの。取り込みのたびに計算し直す

### ローカルのコメントのファイル（ADR-025）

```
.wild-thread/
├── .gitignore                         .local/ と *.tmp（ないときだけサーバーが作る）
├── project.json                       プロジェクト名
├── threads/<スレッドの ID>/
│   ├── thread.json                    スレッド（箇所、ページ、最初のコメント）
│   ├── comments/<コメントの ID>.json   コメントと返信
│   └── events/<記録の ID>.json        解決、未解決に戻す
├── screenshots/<スレッドの ID>.webp   スクリーンショット
└── .local/                            git に入れない。wild-thread.sqlite（と WAL）
```

```ts
type ProjectFile = { format: "wild-thread/v1"; name: string };   // id を持たない

type ThreadFile = {
  format: "wild-thread/v1";
  id: string;                  // フォルダ名と同じ UUID
  pagePath: string;            // ADR-021。"/" で始まり "//" で始まらない
  anchor: Anchor;              // 5章
  pageVersion: string | null;
  firstCommentId: string;      // 最初のコメントの ID
  createdAt: string;           // 時差つきの ISO 8601
};

type CommentFile = {
  format: "wild-thread/v1";
  id: string;                  // ファイル名（.json を除く）と同じ UUID
  authorName: string;          // 1〜40文字
  body: string;                // 1〜5000文字
  createdAt: string;           // 時差つきの ISO 8601
};

type EventFile = {
  format: "wild-thread/v1";
  id: string;                  // ファイル名と同じ UUID
  type: "resolved" | "reopened";
  byName: string;              // 1〜40文字
  at: string;                  // 時差つきの ISO 8601
};
```

AI エージェントが返信するときは、`threads/<スレッドの ID>/comments/` に `CommentFile` の形のファイルを1つ足す（ID は新しい UUID、`createdAt` は今の時刻）。

**取り込みの決まり**

- 通常のファイルだけを読む（`lstat` で確かめ、シンボリックリンクはたどらない）
- フォルダ名とファイル名は UUID だけ（`.<名前>.tmp` の一時ファイルは読まない）
- JSON は 64KB まで。スクリーンショットは 2MB までで、先頭が WebP（`RIFF`…`WEBP`）のものだけ
- 上の型と文字数に合うもの。日時は時差つきの ISO 8601 だけ。知らない項目は無視し、知らない `format` は取り込まない
- `thread.json` のないフォルダ、`firstCommentId` のコメントが形の合うファイルとしてないスレッドは取り込まない
- 同じコメントの ID が2つのスレッドにあるときは、先に読んだほうを使う
- `project.json` が読めない（git の衝突の印が残った、など）ときは、前に読めた名前を使う。前に読めた名前もないときは、ないときと同じに扱い、はじめるでプロジェクト名を入れて書き直す

**インポートで書くファイル**（ローカル。規則は `design-spec.md` 6.5）

- 新しいスレッド：`thread.json` の `createdAt` は最初のコメントの日時、`firstCommentId` は最初のコメントの ID
- 加えるコメント：ID のないものには UUID v7 を振る。日時のないものはインポートした時刻、名前のないものはオーナーの名前
- 状態が変わるとき：`EventFile` を書く（`byName` はオーナー、`at` は書き出しの決まりのとおり）

---

## 7. セキュリティ・パフォーマンス

### セキュリティ

#### 認可（権限マトリクス）

ロールごとにできることは `design-spec.md` 2.1 が正。この表は、それを手続きに対応させたもの。

| 手続き | オーナー | メンバー | ゲスト | 未認証 |
|--------|----------|----------|--------|--------|
| `site.check` | ○ | ○ | ○ | ○ |
| `auth.lookupInvite`、`auth.join` | — | — | — | ○（有効な招待トークン） |
| `auth.setup` | — | — | — | ○（アカウントが0のときだけ） |
| `auth.setupLocal` | — | — | — | ○（ローカルで、アカウントが0のときだけ） |
| `auth.exchangeCode` | — | — | — | ○（有効なコード） |
| `auth.me` | ○ | ○ | ○ | × |
| `auth.createLoginCode` | ○（cookie のセッションだけ） | ○（同） | ○（同） | × |
| `thread.listForPage`、`list`、`get`、スクリーンショットの取得 | ○ | ○ | ○ | × |
| `thread.create`、`reply`、`reportAnchors` | ○ | ○ | ○ | × |
| `thread.uploadScreenshot` | 書いた人 | 書いた人 | 書いた人 | × |
| `thread.resolve`、`reopen` | ○ | ○ | × | × |
| `thread.delete` | ○ | × | × | × |
| `transfer.*` | ○ | × | × | × |
| `project.*` | ○ | × | × | × |

- 表は共有のもの。ローカルでは、その PC からの要求（ADR-024）をすべてオーナーの要求として扱い、ローカルで使えない手続きは `LOCAL_MODE` を返す。
- 認可は oRPC のミドルウェアで、手続きごとに必要なロールを宣言して確かめる。画面でボタンを隠すのは補助で、サーバーで必ず確かめる。認可とレート制限は手続きの入力の検証より先に行う（権限のない呼び出しには、入力の誤りより先に `NOT_SIGNED_IN` か `ROLE_REQUIRED` を返す）。本文の読み込みと大きさの上限の確かめは、それより前に行う（壊れた本文は `VALIDATION`、大きすぎる本文は `FILE_TOO_LARGE`）。
- `thread.uploadScreenshot` の「書いた人」は、スレッドの最初のコメントを書いた人（`thread.created_by`）。ほかの人には `ROLE_REQUIRED` を返す。この確かめは、確かめたスレッドの ID を使うので、入力の検証（申告された種類が `image/webp`、2MB まで）の後に行う。
- 削除されたユーザー（`removed_at` あり）は、セッションもトークンも無効にする。

#### その他の設計判断

- **入力の検証**：API の入力はすべて oRPC の契約の Zod スキーマで検証する（文字数、URL の形、列挙値、ファイルの種類と大きさ）。画面は、上限のある入力欄に `maxlength` を付けて越えられないようにし、それ以外の入力の誤りは `design-spec.md` の各画面の状態のとおりに出す。コメントの本文はプレーンテキストとして保存し、画面では文字として出す（`design-spec.md` 6.10）。
- **シークレット**：`BETTER_AUTH_SECRET` の渡し方は `03_dev-setup.md` の環境変数。`.env` はリポジトリに入れない（`.env.example` だけ置く）。
- **CORS**：
  - `site.check` と `/assets/fonts/*`：どのオリジンにも許す（資格情報なし。ローカルは下の決まり）。
  - `/rpc`（`site.check` 以外）と `/screenshots`：サイトの URL に当てはまるオリジンにだけ許す（ADR-020）。`Access-Control-Allow-Credentials` は付けない（bearer を使うため）。
  - `/api/auth/*`：許さない（管理画面と同じオリジンからだけ呼ぶ）。
  - 拡張機能は background から呼ぶので、CORS の対象外（ADR-007）。サーバー自身のオリジン（`PUBLIC_URL`）と `chrome-extension://` からの要求には CORS のヘッダーを付けない。
  - 許すときは `Access-Control-Expose-Headers: X-Request-Id` を付け、画面がエラーの `requestId` をヘッダーからも読めるようにする。
  - ローカルでは、上の決まりの代わりに、その PC のオリジンと拡張機能にだけ許す（ADR-024）。
- **埋め込みの禁止**：管理画面の HTML には `Content-Security-Policy: frame-ancestors 'none'` と `X-Frame-Options: DENY` を付け、ほかのサイトの iframe の中で開けないようにする（ログインのないローカルで、外のサイトに埋め込まれて操作させられるのを防ぐ。共有も同じ）。
- **`/rpc` は POST だけ**：oRPC の手続きは POST だけで受ける（GET で状態が変わる口を作らない）。
- **CSRF**：cookie のセッションは管理画面（同じオリジン）だけ。cookie は `SameSite=Lax; HttpOnly` で、`PUBLIC_URL` が https のときは `Secure` も付ける（http の localhost では付かない）。名前は `wild-thread.session_token`（`Secure` のときは `__Secure-wild-thread.session_token`。localhost の cookie はポートをまたいで共有されるので、手元で動くほかの Better Auth のアプリとぶつからない名前にする）。cookie で認証した要求は、`Origin` がサーバー自身であることを確かめ、違えば `ORIGIN_NOT_ALLOWED` を返す。`Origin` のない要求は GET と HEAD だけを通す（管理画面の `<img>` でのスクリーンショットの取得は `Origin` を付けない）。`Authorization` のある要求は、それだけで判断して cookie を見ない。`auth.createLoginCode` は cookie のセッションだけを受け、bearer のトークンには `NOT_SIGNED_IN` を返す（ページに置いたトークンから、ほかのオリジンへのコードを作らせないため）。新しいセッションの cookie を返す `auth.join` と `auth.setup` は、`Origin` がサーバー自身のときだけ受け付け、ほか（`Origin` のないものを含む）には `ORIGIN_NOT_ALLOWED` を返す（ほかのサイトのフォームの送信で、攻撃者の知っているアカウントにログインさせないため）。
- **コードとトークン**：ログインのコードは60秒で切れ、1回しか使えず、保存するのはハッシュだけ。渡す相手の決まりは ADR-020。トークン（Better Auth のセッション）は7日で切れ、使っていれば1日ごとに延びる（Better Auth の既定）。
- **レート制限**：ログインは Better Auth の組み込みの制限（IP ごとに1分10回）。`auth.join`、`auth.setup`、`auth.exchangeCode`、`auth.lookupInvite` は oRPC のミドルウェアで同じ制限を、手続きごとにかける（メモリの上で数える。1プロセスなので足りる）。`thread.create` と `reply` は、2つを合わせて1ユーザー1分に60回まで。
  - IP は接続の相手のアドレスにする。相手が `TRUSTED_PROXIES`（`03_dev-setup.md` の環境変数）のどれかなら、`X-Forwarded-For` を右から見て、最初の `TRUSTED_PROXIES` でないアドレスにする（誰でも付けられる見出しなので、信頼するプロキシが付けた分だけを読む）。IPv6 は /64 ごとに数える（Better Auth と同じ）。サーバーは決めたアドレスを Better Auth に渡し、要求に付いてきた同じ名前の見出しは捨てる。
- **ローカルのファイル**：`.wild-thread/` のファイルには、名前、コメント、スクリーンショット、ページのパス、ページの文の抜き出し（選んだテキストと前後）が入り、リポジトリに入る。リポジトリを読める人は全員読める（公開のリポジトリなら誰でも）。スレッドを削除しても git の履歴には残る。開発中の画面のスクリーンショットには、テスト用のデータやキーが写ることがある。書き込める人は、どの名前でもファイルを足せる（ADR-025）。ローカルでは `thread.uploadScreenshot` の「書いた人」の確かめをしない（名前しか持たないため）。
- **「ページで開く」の URL**：管理画面は、`new URL(ページのパス, 開く環境)` のオリジンが開く環境と同じときだけ開く（`@evil.example/` のようなパスで別のサイトを開かないため）。
- **個人情報**：保存するのは名前、メールアドレス、パスワードのハッシュ（Better Auth の scrypt）、IP アドレスと User-Agent（セッション）だけ。スクリーンショットには対象のページの内容が写るので、プロジェクトのユーザーにだけ配る。
- **対象のページへの影響**：ADR-018。グローバル変数は `window.__wildThread` の1つだけ。

### パフォーマンス

- 想定：1プロジェクト数百スレッド、同時に数人。`thread_page` と `thread_updated` のインデックスで足りる。
- `overlay.js` は gzip で 120KB 以下（Solid、Kobalte の使う部品、位置の復元、スクリーンショット）。`defer` で読み込み、ページの表示を止めない。フォントは unicode-range で必要な分だけ。
- 位置の復元は、ページを開いたときと SPA の画面遷移のときだけ。テキストの検索は `TreeWalker` でテキストを1回集めてから行う。

---

## 8. エラーハンドリング

### APIエラーレスポンス

oRPC の `ORPCError` を使い、`code` を共通の分類、`data.reason` を wild-thread の理由にする。

```json
{ "defined": true, "code": "BAD_REQUEST", "status": 400, "message": "invalid url", "data": { "reason": "INVALID_URL", "requestId": "0193a8c2-…" } }
```

| code（HTTP） | 使う場面 | reason |
|--------------|----------|--------|
| `BAD_REQUEST`（400） | 入力の検証に失敗 | `VALIDATION`、`INVALID_URL`、`INVALID_IMPORT_FILE`、`FILE_TOO_LARGE` |
| `UNAUTHORIZED`（401） | 未ログイン、トークン切れ、削除されたユーザー、コードの期限切れ | `NOT_SIGNED_IN`、`ACCOUNT_REMOVED`、`CODE_EXPIRED` |
| `FORBIDDEN`（403） | ロールが足りない、戻り先が許されない、cookie の要求の `Origin` が違う、オーナーを削除しようとした、今の動き方では使えない手続き、ローカルのサーバーに、その PC 以外から来た、まだ「はじめる」をしていない | `ROLE_REQUIRED`、`ORIGIN_NOT_ALLOWED`、`CANNOT_REMOVE_OWNER`、`LOCAL_MODE`、`LOCAL_ONLY`、`NOT_SET_UP` |
| `NOT_FOUND`（404） | スレッドが削除された、招待が古い | `THREAD_DELETED`、`INVITE_REVOKED` |
| `CONFLICT`（409） | 重複、すでに使われている | `DUPLICATE_URL`、`EMAIL_TAKEN`、`ALREADY_SET_UP` |
| `TOO_MANY_REQUESTS`（429） | レート制限 | `RATE_LIMITED` |
| `INTERNAL_SERVER_ERROR`（500） | 想定外 | `UNEXPECTED` |

`message` は開発者向けの英語。`UNEXPECTED` の `message` は中身を明かさない固定の文にし、原因はログにだけ出す。画面に出す言葉は、画面が `reason` から `packages/i18n` の言葉を選ぶ。`/rpc` の本文がインポートの上限（5MB）に 64KB を足した大きさを超えたときも `FILE_TOO_LARGE` を返す。`/screenshots` の認証の失敗と想定外のエラーも同じ項目で返す（RPC の形の `json` では包まない）。スクリーンショットがないとき（スレッドがない、名前の形が違うときを含む）と、`/rpc` の知らない手続きは、本文が `Not Found` の 404 を返す。ログイン（`/api/auth/sign-in/email`）は Better Auth のエラーの形（`{ code, message }`）で返り、ログイン画面は `INVALID_EMAIL_OR_PASSWORD`、`ACCOUNT_REMOVED`、レート制限を `design-spec.md` 6.7 の状態に対応させる。

### フロントエンドでの表示方針

どの状態で何を出すかと、その言葉は `design-spec.md` の6章（各画面の「状態」）と 6.11 が正。ここは `reason` と状態の対応の決まりだけを持つ。

| エラー種別 | 対応する状態 |
|-----------|----------|
| バリデーションエラー（`VALIDATION`、`INVALID_URL`、`DUPLICATE_URL`、`EMAIL_TAKEN`、`INVALID_IMPORT_FILE`、`FILE_TOO_LARGE`） | 該当する入力欄や操作のそばの状態。入力は残す。スクリーンショットの `FILE_TOO_LARGE` は画面に出さず、スクリーンショットなしで扱う |
| 通信・サーバーエラー（通信の失敗、`UNEXPECTED`） | 各画面の「〜に失敗」「読み込めない」「サーバーにつながらない」の状態 |
| 認可エラー | `NOT_SIGNED_IN`、`ACCOUNT_REMOVED`：ページ上は「未ログイン」の状態、管理画面は `/login` に送り戻り先を覚える。`ROLE_REQUIRED`、`LOCAL_MODE`、`LOCAL_ONLY`、`NOT_SET_UP`：その操作を出していないはずなので、「〜に失敗」の状態で受ける。`THREAD_DELETED`：「削除されていた」の状態。`INVITE_REVOKED`、`CODE_EXPIRED`：参加とログインの状態 |
| レート制限（`RATE_LIMITED`） | ログイン、参加、はじめるの「回数の制限」の状態。それ以外は「〜に失敗」の状態 |
| 想定外のエラー | 「〜に失敗」の状態にし、`requestId` をコンソールに出す |

### ログとの対応

- サーバーはリクエストごとに `requestId`（UUID v7）を作り、レスポンスのヘッダー `X-Request-Id` とエラーの `data.requestId` に入れる。ログの項目は11章。

---

## 9. i18n（国際化）

対応する言語と言語の決め方は `design-spec.md` 1.2、日付の形、`lang` 属性、翻訳させないもの（`translate="no"` を付けるもの）の範囲は 6.10 が正。ここは仕組みだけを持つ。

- **言語の決め方の実装**：`navigator.languages` を優先順に見る。拡張機能も `chrome.i18n` の UI 言語ではなく `navigator.languages` を使う。
- **辞書**：`packages/i18n/src/{ja,en}.ts`。キーは画面ごとの階層（`overlay.menu.addComment` など）。日本語の言葉は `design-spec.md` 6.11 が正で、英語はそれに対応させる。値は文字列か、件数などを差し込む関数。
- **日時と数**：`Intl.DateTimeFormat` と `Intl.NumberFormat`（表示言語）。サーバーは ISO 8601 で返す。
- **言語の属性と翻訳させないもの**：ページ上の画面の Shadow DOM の根、管理画面と拡張機能の設定の `<html>` に `lang` を付ける。6.10 の範囲のものに `translate="no"` を付ける。
- **サーバー**：画面に出す文言を持たない。`reason` を返し、画面が言葉を選ぶ。Markdown のエクスポートの項目名だけは、`packages/i18n` の辞書から手続きの入力 `locale` で選ぶ。

---

## 10. テスト戦略

| レイヤー | ツール | カバレッジ目標 | 対象 |
|----------|--------|---------------|------|
| 位置の記録と復元 | Vitest + happy-dom | 行 90% 以上 | `packages/anchoring`。変更前と変更後の HTML の組を fixtures に置き、復元できる・できないを確かめる（文言の小さな変更、要素の追加、並べ替え、テキストの削除）。描画に頼る部分は E2E |
| ローカルの同期 | `bun test`（一時フォルダ） | ADR-025 の決まりごとに | 2つのデータの置き場を2人の PC に見立て、ファイルを写して、コメント、返信、解決、未解決に戻す、削除、スクリーンショット、プロジェクト名の変更が伝わること。食い違った状態の決まりと、時計が遅れた PC からの操作が効くこと。書き出しの順と、ファイルに書けないとき SQLite を変えないこと。取り込みがファイルを消さないこと。形の合わないファイル、git の衝突の印、`thread.json` のないフォルダ、最初のコメントのないスレッド、一時ファイル、シンボリックリンク、UUID でない名前、大きすぎるファイル、重なった ID、知らない項目と知らない `format`。`project.json` からのはじめると、読めないとき。`.local/` を消して起動し直すと同じスレッド、コメント、状態ができること。インポートがファイルを書くこと。起動時の確かめ（動き方とデータの置き場） |
| API | `bun test`、bun:sqlite のメモリ上の DB | 手続きごとに正常、検証エラー、権限エラー | `apps/server`。権限マトリクス（7章）の全行、ログインのコード（戻り先の判定、`*` の扱い、期限、1回だけ）、CORS、cookie の要求の `Origin` の確認、インポートの規則（`design-spec.md` 6.5）と `added`／`updated` の数え方。ローカル（`Host` と `Origin` の確認、通してはいけない例として `http://localhost.example.com`、`http://127.0.0.1.nip.io`、`null`、`Origin` のない POST、すべてオーナーとして扱う、使えない手続き、はじめる前の `NOT_SET_UP`、`pageOrigin` と `from` からの登録、動き方の食い違いで起動しない）。管理画面の `frame-ancestors` |
| 部品と画面の振る舞い | Vitest + happy-dom、`@solidjs/web` の `render` | 状態ごと | `packages/ui`、`packages/overlay`、`apps/admin`。各画面の状態（`design-spec.md` 6章）を描けるか |
| 画面を通した確認（E2E） | Playwright（Chromium だけ） | コアフロー1本と、別のオリジンからのログイン、拡張機能の読み込み | `fixtures/host-site`（サーバーと別のポート＝別のオリジン）に script タグで組み込み、ログイン → コメント → 返信 → 解決 → 管理画面で見る → ページで開く、を通す。CSP を付けたページでも描けるか。拡張機能は `--load-extension` で読み込む。ローカルで、はじめる → ログインせずにコメント → 一覧で見る、も通す |
| モックとの見比べ | Playwright で撮影し、モックの画像と左右に並べた比較画像を作る | `docs/mocks/index.html` の全画面と状態 | `make visual`。人が確かめる（ADR-016） |
| 文書と実体 | `scripts/doc-lint.sh` | — | ドキュメントに書いたファイルやコマンドが実在するか |

---

## 11. モニタリング・ログ

MVP は手元の Docker で動かすので、外部のサービスは使わない。運用の手順は `05_operation-runbook.md`。

| 項目 | 仕組み |
|------|--------|
| ログ | 標準出力に JSON 1行。`/rpc`、`/screenshots`、`/api/auth` の要求ごとに `event: "request"` の行を出し（ローカルで、その PC からでないとして断った要求は、どのパスでも出す）、項目は `time`、`level`、`requestId`、`procedure`（手続き名かパス）、`userId`、`status`（HTTP）、`code`、`reason`、`durationMs`（エラーでないときの `code` と `reason` は `null`。`/api/auth` の行は、`userId` が `null` で、`reason` はレート制限の `RATE_LIMITED` と `ACCOUNT_REMOVED` のときだけ入る。ほかのログインの失敗は Better Auth の `event: "auth.log"` の WARN に出る）。5xx は ERROR でスタックトレースつき、`RATE_LIMITED`、`ORIGIN_NOT_ALLOWED`、`LOCAL_ONLY`、`CODE_EXPIRED` は WARN、ほかは INFO。許していないオリジンからの要求は `event: "cors.rejected"` の WARN。手続きの入出力の中身は `event: "procedure.io"` の DEBUG にだけ出し、`password`、`token`、`code`、`redirectTo` の値と、URL の中の招待リンクのトークンは伏せ、ファイルは名前と大きさにする。パスワード、トークン、コードは出さない。出す量は `LOG_LEVEL`（`03_dev-setup.md` の環境変数） |
| ローカルの同期 | 取り込んだファイルの数を INFO、形の合わないファイルをパスと理由つきで WARN に出す |
| 位置の復元の結果 | `thread.reportAnchors` のたびに、ページごとに1行、`event: "anchors.reported"`、`pagePath`、`found`、`lost` の数を INFO で出す（報告されたスレッドがどれもなければ出さない） |
| ヘルスチェック | `GET /healthz`。DB の表を1つ読み（`select 1 from project limit 1`）、`{ "ok": true }` を返す。DB に問い合わせられないときは 503 と `{ "ok": false }` を返し、ERROR のログを出す。Docker の `HEALTHCHECK` に使い、コンテナの中から `http://localhost:4310/healthz` を呼ぶ（ローカルの `Host` の確認を通すため） |
| ページ上の画面のエラー | ブラウザのコンソールに `[wild-thread]` を頭に付けて出す。対象のページのエラー監視を汚さないよう、例外は外に投げない |
| バックアップ | `apps/server` のバックアップのスクリプト（SQLite の `VACUUM INTO` で整った写しを取る）。中身と手順は `05_operation-runbook.md` の5章 |

`01_prd.md` の KPI の測り方：

| KPI | 測り方 |
|-----|--------|
| レビューの一周を回した回数 | 手で数える |
| 位置を復元できた割合 | `anchors.reported` のログの `found` と `lost` |
| 「対象が見つからない」から解決まで進めた割合 | `lost_at` が入っているスレッドのうち、`status = resolved` のもの |
