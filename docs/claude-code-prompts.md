# wild-thread — Claude Code プロンプト集

Claude Code のチャットに **1つずつ** コピペして使う。
前のステップが完了・動作確認できてから次を投げること。
このファイルは派生物。docs/ のソース層から再生成でき、docs/ と食い違ったら docs/ が正。

---

各Stepの見出し直下の `Status:` 行が進捗の記録先。値は次の3つで、無人ループの停止判定にも使われる:

- 空欄: 未着手
- `done YYYY-MM-DD`: 動作確認まで完了
- `blocked YYYY-MM-DD`: 着手したが、人の判断なしには閉じられない。直後の1行に閉じられない理由を具体的に書く

/draft:prep を再実行して作り直すときは、この行（とブロッカーの理由行）と追記されたステップを新版へ移送する。

「画面のステップ」と書いたステップ（Step 7〜11）は、CLAUDE.md の「画面のステップ」の手順で進め、人の確認をもらってから閉じる。無人ループに入れない。

## Step 1: モノレポ骨格と開発環境

Status: done 2026-12-12

```
docs/03_dev-setup.md のリポジトリ構成と、docs/02-01_system-design-doc.md の2章に従って、
モノレポの骨格と、Docker のコンテナの中だけで完結する開発環境を作ってください。

やること:
1. `.git` が無ければ `git init` を実行する。.gitignore（data/、data-local/、artifacts/、.env、node_modules、各ビルド結果）
2. Bun workspaces のルート package.json、tsconfig の土台（strict）、biome.json
3. docker/dev.Dockerfile（Bun と Node 24。版は docs/03_dev-setup.md の1章）、docker/e2e.Dockerfile（Playwright と Chromium だけ）、compose.yaml。
   ポートは .env の PUBLIC_PORT（4310）、HOST_SITE_PORT（4320）で変えられるようにし、127.0.0.1 にだけ公開する。
   E2E のコンテナは開発のコンテナとネットワークを共有し（network_mode: service:<開発のサービス>）、localhost で開く（docs/03_dev-setup.md の1章）
4. .env.example（docs/03_dev-setup.md の「環境変数」の全項目）
5. apps/server: Elysia を起動し、GET /healthz が { "ok": true } を返す（DB の確認は Step 2 で足す）
6. apps/admin: Vite + Solid 2（@solidjs/vite-plugin）の空の SPA。開発では Vite が 4310 で受け、/rpc、/api、/overlay.js、/assets、/screenshots、/healthz を Elysia（4311）に渡す
7. apps/extension: WXT の骨格（Solid 2 は @solidjs/vite-plugin を wxt.config.ts の Vite の設定に足す。ADR-007）。ビルドが通るところまで
8. packages/overlay、ui、contract、tokens、i18n、anchoring: package.json と入口のファイルだけ
9. fixtures/host-site: 架空の対象ページ（Acme Notes。docs/mocks/overlay.html の対象のページ部分を移す）を 4320 で配る。/overlay.js を script タグで読み込み、?embed=0 で読み込まない
10. Dockerfile（配布用。Bun だけの実行イメージ、root 以外のユーザーで動き、--user でほかの UID を渡しても /data のほかに書かない。EXPOSE 4310、VOLUME /data、
    HEALTHCHECK はコンテナの中から http://localhost:4310/healthz を呼ぶ）
11. scripts/visual: docs/mocks/ の PNG と、実装の画面を同じ大きさ・状態・ライト／ダークで撮った画像を左右に並べて artifacts/visual/ に書き出す道具。
    対応表（モックの PNG、実装の URL、大きさ、モード）はファイルにし、このステップでは空にする。各画面のステップで足す
12. Playwright のスモークテスト: /healthz、管理画面の SPA、架空の対象ページが開けること
13. Makefile: docs/03_dev-setup.md の8章のターゲットを、コンテナの中の実コマンドへの薄い委譲として定義する。
    以後の操作は全て make 経由で行う。doc-lint は scripts/doc-lint.sh --docs を呼び、setup は git config core.hooksPath .githooks を含める
    （scripts/doc-lint.sh と .githooks/pre-commit は配置済み）。e2e と visual は、必要なコンテナを自分で起動して止める。
    dev-local は WILD_THREAD_MODE=local と DATA_DIR=data-local で dev と同じものを起動する（ローカルの動きは Step 4 で入る）。
    db-generate、db-migrate、db-seed、db-seed-local、db-studio と backup は Step 2 で足す（スキーマとシードが要るため）

まだやらないこと: DB のスキーマ、API、認証、画面。

ゴール:
- make setup が通り、make dev で http://localhost:4310/healthz が { "ok": true } を返し、http://localhost:4320 に架空の対象ページが出る
- make build、make lint、make test（テストが0件でも通る設定）、make e2e（スモークテスト）、make ext-build、make image が通る
- make doc-lint は、Step 2 で足す db-generate、db-migrate、db-seed、db-seed-local、db-studio、backup の6つのターゲットを指す指摘だけが残る
```

---

## Step 2: DB スキーマとシード

Status: done 2026-12-12

```
docs/02-01_system-design-doc.md の6章のスキーマを、そのまま apps/server/src/db/schema.ts に実装してください。

やること:
1. drizzle の設定（bun:sqlite、WAL、DATA_DIR の wild-thread.sqlite。ADR-004、ADR-023）
2. schema.ts（6章のコードどおり）と、make db-generate で作った最初のマイグレーション
3. サーバーの起動時にマイグレーションを当てる
4. シード: docs/design-spec.md の8章のデモデータ（動き方は共有。プロジェクト、サイトの URL、3人のユーザー、6つのスレッドとコメント、
   対象が見つからないスレッドの anchor_status と lost_at）。開発では fixtures/host-site の URL もサイトの URL に足す。
   ユーザーは Better Auth の形（user と account）で作り、パスワードは .env の SEED_PASSWORD を Better Auth と同じ方式でハッシュにする。
   ローカルのシード（make db-seed-local。data-local/ に、動き方はローカル、オーナー1人（加藤。パスワードなし）、ほかの人のコメントは user_id なしの名前だけ、
   サイトの URL は http://localhost:4320 と http://localhost:5173）も作る。SQLite の置き場は ADR-025 の DATA_DIR/.local/。ファイルとして書く形には Step 5 で変える
5. /healthz で DB に select 1 を投げる
6. バックアップのスクリプト（VACUUM INTO で SQLite の写し、screenshots/、secret があれば secret を DATA_DIR/backups/<日時>/ に。docs/05_operation-runbook.md の5章）。
   共有のサーバーのためのもので、ローカルでは作らない（コメントの正はリポジトリのファイルで、git の履歴がバックアップになる。ADR-025）
7. Makefile に db-generate、db-migrate、db-seed、db-seed-local、db-studio、backup を足す。make setup に、DB がないときだけ DB を作ってデモデータを入れる手順を足す
   （Step 1 ではスキーマとシードがなく入れられなかった。DB があるときに作り直さないのは、依存を入れ直すために make setup をやり直しても DB を消さないため）
8. bun test: シードの件数、マイグレーションを2回当てても壊れないこと、バックアップの写しが開けること

まだやらないこと: API、認証の手続き。

ゴール:
- make db-seed と make db-seed-local でデータが入り、make db-studio でテーブルとデモデータが見える
- make backup で data/backups/<日時>/ に写しができる
- make test、make lint、make doc-lint が通る
```

---

## Step 3: 契約と API

Status: done 2026-12-12

```
docs/02-01_system-design-doc.md の5章（API設計）、7章（認可、CORS、レート制限）、8章（エラー）に従って、
packages/contract の契約と、apps/server の oRPC の手続きを実装してください。認証は Step 4 で入れるので、
このステップでは「認証済みのユーザー」を手続きの文脈として受け取る形にし、テストでは文脈を直接渡して確かめる。

やること:
1. packages/contract: スレッドとコメントの ID は UUID、pagePath は "/" で始まり "//" で始まらないものだけを受ける。共通の型（Anchor、Comment、Thread、ThreadSummary、User）と、全手続きの入出力の Zod スキーマ（ExportFile と ImportFile を含む）
2. Elysia の catch-all のルートに oRPC の Fetch 用のハンドラーをつなぐ（/rpc、parse: "none"）
3. 手続き:
   - site.check
   - project.get、rename、addUrl、removeUrl、reissueInvite、removeMember
   - thread.listForPage、list、get、create、uploadScreenshot、reply、resolve、reopen、delete、reportAnchors
   - transfer.exportMarkdown、exportJson、importJson（インポートの規則は docs/design-spec.md の 6.5）
4. 手続きごとに必要なロールを宣言して確かめるミドルウェア（7章の権限マトリクス）
5. エラーの形（ORPCError、data.reason、requestId は UUID v7）と、JSON 1行のログ（11章の項目。anchors.reported を含む）
6. CORS（7章: site.check と /assets/fonts/* はどのオリジンにも、ほかの /rpc と /screenshots はサイトの URL に当てはまるオリジンだけ）。
   サイトの URL の照合（`*` はホスト名の先頭のラベルの中だけ。design-spec 6.4、ADR-020）は関数にまとめてテストする
7. スクリーンショットの保存と GET /screenshots/<threadId>.webp（ADR-011。Content-Type: image/webp と X-Content-Type-Options: nosniff）
8. thread.create と reply のレート制限（1ユーザー1分60回）
9. bun test: 7章の権限マトリクスの全行、各手続きの正常・検証エラー・権限エラー、サイトの URL の照合、
   インポートの規則と added／updated の数え方、updatedAt を reportAnchors で更新しないこと、lost_at の記録

まだやらないこと: Better Auth、ログインとトークン、auth.* の手続き、ローカルの動き方（Step 4）、画面。

ゴール: make test が通り、シードのデータに対して各手続きが期待どおりの出力とエラーを返すことをテストで確かめられる。make lint、make doc-lint が通る。
```

---

## Step 4: 認証、別のオリジンからのログイン、ローカルの動き方

Status: done 2026-12-12

```
docs/02-01_system-design-doc.md の ADR-005、ADR-020、ADR-024、5章の auth、7章に従って、Better Auth で認証を入れ、ローカルの動き方を作ってください。

やること:
1. Better Auth の設定（Drizzle のアダプター、メールとパスワード、bearer プラグイン、role と removed_at の追加の項目、
   セッションの期限は既定の7日と1日ごとの延長、BETTER_AUTH_SECRET が空なら作って DATA_DIR/secret に保存）。1〜6は共有のサーバーだけ
2. /api/auth/* をつなぐ。/api/auth/sign-up/* はつながない。削除されたユーザーのログインを hooks.before で ACCOUNT_REMOVED にする。
   ログインのレート制限（IP ごとに1分10回）
3. 手続き: auth.lookupInvite、join、setup、me、createLoginCode、exchangeCode（login_code の表。コードは60秒、1回だけ、保存はハッシュだけ）。
   createLoginCode の戻り先の判定（サイトの URL か、EXTENSION_IDS の chromiumapp.org）。
   join、setup、exchangeCode、lookupInvite のレート制限
4. Step 3 の手続きの文脈を、cookie のセッションか bearer のトークンから作るように差し替える。cookie の要求は Origin がサーバー自身かを確かめる
5. 削除したユーザーのセッションとトークンを無効にする（project.removeMember）
6. login_code の掃除（起動時と1時間ごと）
7. ローカルの動き方（ADR-024）: WILD_THREAD_MODE と project.mode の照合（食い違えば起動しない）、auth.setupLocal、
   すべての要求をオーナーとして扱う文脈、Host と Origin の確認（LOCAL_ONLY）、ローカルの CORS、
   ローカルで使えない手続きの LOCAL_MODE、はじめる前の NOT_SET_UP、その PC のオリジンの照合（URL として解析し、ホスト名を完全に一致させる。サーバー自身を除く）、
   thread.create の pageOrigin からのサイトの URL の登録、project.addUrl はその PC のオリジンだけ
8. 管理画面の HTML の frame-ancestors 'none' と X-Frame-Options: DENY（両方の動き方。7章）、/rpc は POST だけ
9. bun test: はじめる → ログイン → cookie で /rpc、コードの発行と引き換え（期限、1回だけ、許されない戻り先）、
   bearer で /rpc、削除したユーザーが弾かれること、cookie の要求の Origin の確認、権限マトリクスを本物の認証で流し直す。
   ローカル: Host と Origin の確認（通してはいけない例: http://localhost.example.com、http://127.0.0.1.nip.io、Origin: null、Origin のない POST）、
   オーナーとして扱われること、使えない手続き、はじめる前の NOT_SET_UP、pageOrigin からの登録、動き方の食い違いで起動しないこと、frame-ancestors

まだやらないこと: ログイン画面などの画面（Step 8、Step 10）。

ゴール: make test が通る。make dev のサーバーに対して、curl で「はじめる → ログイン → コメント一覧の取得」と「コードの発行 → 引き換え → bearer で取得」が通る。
make dev-local のサーバーに対して、curl に -H 'Origin: http://localhost:4310' を付けて「ローカルのはじめる → ログインなしでコメント一覧の取得」が通り、
Origin のない POST と、Host を手元以外にした要求が 403 になる。make lint、make doc-lint が通る。
```

---

## Step 5: ローカルの同期（リポジトリのファイル）

Status: done 2026-12-12

```
docs/02-01_system-design-doc.md の ADR-025 と6章の「ローカルのコメントのファイル」、docs/design-spec.md の 6.12 に従って、
ローカルのコメントをリポジトリのファイルで同期する仕組みを作ってください。

やること:
1. ファイルの形の Zod スキーマ（packages/contract。02-01 の6章の「ローカルのコメントのファイル」）と、取り込みの決まり
   （通常のファイルだけ、UUID の名前だけ、大きさの上限、WebP の先頭、文字数、時差つきの日時、知らない項目は無視、知らない format は取り込まない）
2. 書き出し（ADR-025）: ローカルで、スレッドの作成、返信、解決、未解決に戻す、削除、プロジェクト名の変更、インポート、スクリーンショットをファイルに書く。
   ファイルを先に書き、名前の変更まで済んでから SQLite を変える（書けなければ SQLite を変えずに UNEXPECTED）。一時ファイルは .<ファイル名>.tmp。
   作るときは最初のコメント → thread.json の順、削除は thread.json を先に消す。記録の at と返信の createdAt の決め方。
   project.json と .gitignore は同じ内容なら同じバイト列で書く。.gitignore はないときだけ作り、あれば .local/ と *.tmp の行を足すだけ。
   作業用の SQLite は DATA_DIR/.local/ に置く
3. 取り込み（ADR-025）: 見張りは auth.setupLocal のあとに始め、setupLocal の中で全件を取り込む。はじめる前は project.json だけを読む。
   3秒ごとに（更新時刻、大きさ）を比べて、増えた、変わった、消えたファイルを SQLite に ID で upsert する（ファイルから来る列だけ。
   位置の復元の結果、lost_at、サイトの URL は残す）。取り込みはファイルを書いたり消したりしない。ファイルから作る行の user_id、created_by、resolved_by は空。
   updated_at は取り込みのたびに計算し直す。スクリーンショットのファイルの有無を反映する。取り込まないファイルは同じパスと更新時刻につき1回だけ WARN、
   取り込んだ数は INFO。project.json が読めないときは前の名前、前の名前もなければないときと同じ
4. スレッドの状態は、記録の at が一番遅いもの（同じなら id が大きいもの）。最初のコメントは thread.json の firstCommentId
5. auth.setupLocal: project.json があれば名前だけではじめる。site.check: はじめる前でも project.json の名前を返す
6. 起動時の確かめ（動き方とデータの置き場が合わなければ起動しない。一時ファイルを消す）
7. make db-seed-local を、デモデータをファイルとして書く形にする（この PC のオーナーは加藤、佐藤と田中のコメントは名前だけ）
8. bun test: 02-01 の10章の「ローカルの同期」の行をすべて

まだやらないこと: 画面（Step 7 以降）。

ゴール: make test が通る。make db-seed-local のあとの make dev-local で、data-local/threads/<スレッドの ID>/comments/ に
AI エージェントの返信に見立てた CommentFile を1つ置くと、数秒のうちに curl（-H 'Origin: http://localhost:4310'）で取れる。
make lint、make doc-lint が通る。
```

---

## Step 6: コメントの位置の記録と復元

Status: done 2026-12-12

```
docs/02-01_system-design-doc.md の ADR-010 と ADR-021 に従って、packages/anchoring を実装してください。
ページ上の画面と拡張機能から使う、画面を持たない部品です。

やること:
1. 記録: 要素を選んだとき（CSS セレクタの作り方は ADR-010）、テキストを選んだとき（引用と前後32文字）の Anchor を作る
2. 復元: セレクタ → 完全一致 → 近似一致（diff-match-patch。先頭32文字で場所を探し、引用全体の似ている度合いを測る。閾値の初期値 0.4）→ 見つからない
3. ページのパスの正規化（ADR-021）と、ページのバージョン（meta name="wild-thread-version"）の読み取り
4. テキストの収集は TreeWalker で1回だけ行う
5. Vitest + happy-dom のテスト: 変更前と変更後の HTML の組を fixtures に置く（文言の小さな変更、要素の追加、並べ替え、テキストの削除、
   構造と文言の両方の大きな変更）。docs/design-spec.md の8章の「年額なら2か月分お得 → 1か月分」が見つからないになること。行カバレッジ 90% 以上

まだやらないこと: 画面への組み込み（Step 8）。

ゴール: make test が通り、カバレッジが 90% 以上。make lint、make doc-lint が通る。
```

---

## Step 7: トークン、言葉、共通の部品（画面のステップ）

Status: done 2026-12-13

```
docs/design-spec.md の4章（デザインシステム）と docs/06_design-tokens.json に従って、
画面で共有する土台と部品を作ってください。CLAUDE.md の「画面のステップ」の手順で進めます。
見た目は docs/mocks/ の login.png（印とフォーム）、comment-list.png（ヘッダーと紙）、extension-popup.png（ポップアップ）、
overlay-menu.png（ページに重ねる）と、それぞれの HTML に合わせる。docs に書いてあることはそちらが優先し、docs に書いていない見た目はモックに合わせる。

やること:
1. packages/tokens: docs/06_design-tokens.json のセマンティック層から CSS 変数を作る変換（light、dark、fixed。OS の設定で切り替える）。
   以降のスタイリングはこの CSS 変数だけを参照する（値の直書き・プリミティブの直参照は禁止）
2. packages/i18n: design-spec 6.11 の言葉を全部 ja に、対応する en を作る。型付きのキーと、navigator.languages による言語の決め方
3. フォント: @fontsource の Inter と Noto Sans JP を /assets/fonts/ と拡張機能から配り、wt-inter、wt-noto-sans-jp の名前で宣言する（ADR-009）
4. Shadow DOM の土台（ADR-018）: wild-thread-root、open の shadow root、adoptedStyleSheets、:host のリセット、キーの操作を止める、
   Kobalte の Portal の出し先。ここで Kobalte の既知の不具合（ADR-006 の #817、#822、#813、#768）に当たるかを試し、当たるものは回避を書く
5. packages/ui（Kobalte にスタイルを当てる）: 印（comment-list.html の symbol と揺らぎのフィルター、大きい印は弱い揺らぎ）、
   手描きの下線、ボタン4種類（藍の塗り、枠だけ、文字だけ、エラー色の塗り）と押せない状態、アイコンだけのボタン、
   入力欄と複数行の入力欄、選択欄、絞り込みのチップ、メニュー、ページ上のウィンドウ、確認のダイアログ（後ろを暗くする）、
   「対象が見つからない」のタグ、頭文字の丸、件数のバッジ、読み上げで知らせる領域、アイコン一式（design-spec 4.4）
6. レイアウトの枠: 印とフォーム（P2）、ヘッダーと紙（P3）、ポップアップ（P4）、ページに重ねる（P1 の右下の印とメニュー）
7. 部品と枠を並べた確認用のページ（fixtures/ui-gallery。開発でだけ配る）と、make visual の対応表への追加
8. Vitest: 部品の状態（押せない、エラー、開いた）を @solidjs/web の render で描けること。キーボードの操作（design-spec 6.10）

まだやらないこと: API とつないだ画面（Step 8 以降）。

ゴール: make visual の比較画像で、4つのレイアウトの枠がモックと同じに見える（ライトとダーク、スマートフォン）。make test、make lint、make doc-lint が通る。人の確認をもらう。
```

---

## Step 8: コア画面：ページ上の画面とログイン（画面のステップ）

Status: done 2026-12-14

```
docs/design-spec.md の 6.1（コメント表示）、6.2（スレッド）、6.6（位置の扱い）、6.7（ログイン）と、
docs/02-01_system-design-doc.md の2章の通信フロー、ADR-008、ADR-020、ADR-021 に従って、コアフローの画面を作ってください。
CLAUDE.md の「画面のステップ」の手順で進めます。
見た目は docs/mocks/ の overlay-*.png、login.png、login-error.png、login-dark.png、login-mobile.png、login-return-note.png、
login-return-note-mobile.png、login-return.png、login-return-dark.png、login-return-mobile.png、login-limit.png と、
overlay.html、login.html に合わせる。docs に書いてあることはそちらが優先し、docs に書いていない見た目はモックに合わせる。

やること:
1. packages/overlay の起動: file: のページでは描かない、site.check、動き方とサイトの URL の手元での照合と localStorage への記録、
   はじめる前とサーバー自身のページでは描かない、つながらないときの扱い（覚えた動き方で照合する。02-01 の2章）、
   /overlay.js（IIFE。サーバーの URL は script 自身の URL から）と npm パッケージ wild-thread（init({ server })）
2. コメント表示（6.1）: 右下の印と件数、メニュー（未ログイン、つながらない、対象が見つからないコメントの件数）、ピン（並べ方、開いたピンの輪）、
   場所を選ぶ状態（マウス、タッチ、キーボード）、先にテキストを選んだとき、入力欄、投稿、スクリーンショット（modern-screenshot。ADR-011）、
   SPA の画面遷移（ADR-021）
3. スレッド（6.2）: 返信、解決、未解決に戻す、対象が見つからないスレッドを右下の印の上に開く（前へ／次へ、スクリーンショット）、
   一覧から開いた解決済みのスレッド、削除されていたとき、スマートフォンの下から開くウィンドウ
4. 位置の復元（packages/anchoring）と reportAnchors
5. ハッシュ（#wild-thread=、wild-thread-code=）の読み取りと消去、exchangeCode、トークンの置き場所（ADR-005）
6. 管理画面のログイン（6.7）: 戻り先の表示、`*` のときの「元のページに戻りますか」、回数の制限、削除された人、ログイン後の行き先、ログアウト
7. ローカル（site.check の mode が local）: ログインの状態がなく、その PC のオリジンのページ（サーバー自身を除く）で描く。thread.create に pageOrigin を付ける
8. make visual の対応表に、モックの全状態（overlay.html のクエリの状態、login.html のログインの状態）をライト／ダーク、スマートフォンで足す

まだやらないこと: コメント一覧、設定、参加とはじめる（Step 9、Step 10）。Chrome 拡張（Step 11）。

ゴール:
- make dev で http://localhost:4320/pricing を開き、ログイン → 箇所を選んでコメント → ピンを開いて返信 → 解決、が通る。
  シードの「対象が見つからない」スレッドが右下の印の上に開く
- make db-seed-local のあとの make dev-local で、http://localhost:4320/pricing を開き、ログインせずに同じ流れが通る
- make visual の比較画像で、全状態がモックと同じに見える
- make test、make lint、make doc-lint が通る。人の確認をもらう
```

---

## Step 9: 残り画面：コメント一覧（画面のステップ）

Status: done 2026-12-15

```
docs/design-spec.md の 6.3（コメント一覧）と 6.5（エクスポートとインポート）に従って、管理画面のコメント一覧を作ってください。
CLAUDE.md の「画面のステップ」の手順で進めます。
見た目は docs/mocks/ の comment-list.png、comment-list-local.png（ローカルのヘッダー）、comment-list-dark.png、comment-list-mobile.png、comment-list-resolved.png、
comment-list-export.png、comment-list-delete.png、comment-list-empty.png、comment-list-error.png と comment-list.html に合わせる。
docs に書いてあることはそちらが優先し、docs に書いていない見た目はモックに合わせる。

やること:
1. ルート /、/comments とクエリ（status、page、thread、from。02-01 の4章）、未ログインとロールによる振り分け
2. ヘッダー（印と製品名、プロジェクト名、コメント／設定、名前、ログアウト。手描きの下線。ローカルはログアウトを出さない）
3. 受信箱: 左の一覧（縮小画像、パス、タグ、更新日、最初のコメント、名前、返信の数）、右の中身、絞り込み、件数
   スクリーンショットは2倍の画素で撮ってある（ADR-011）ので、2倍の画像として出す（packages/overlay/src/windows.tsx と同じく srcset の 2x と大きさを付ける）
4. 開く環境（site.check のサイトの URL、ブラウザに覚える、from のとき。ローカルでは from を開く環境にし、まだなければ project.addUrl で加える）と
   「ページで開く」（コードを付けるかは 02-01 の2章の5、ADR-020、ADR-024。ローカルは付けない）
   「ページで開く」は new URL(ページのパス, 開く環境) のオリジンが開く環境と同じときだけ開く（02-01 の7章）
5. 解決／未解決に戻す、エクスポート（Markdown をコピー、Markdown をダウンロード、JSON をダウンロード）、インポートと結果、削除の確認
6. 状態（読み込み中、まだない、絞り込みで0件、読み込めない、開く環境がない、インポート中と失敗、コピーの成功と失敗）と、ロールごとに出さないもの
7. スマートフォン（一覧だけ、全画面の中身）
8. make visual の対応表に、モックの全状態をライト／ダーク、スマートフォンで足す

まだやらないこと: 設定、参加とはじめる（Step 10）。

ゴール: make dev でオーナー、メンバー、ゲストのそれぞれでログインし、コメント一覧の操作が design-spec 6.3 のとおりに動く。「ページで開く」でページ上のスレッドが開く。
make visual の比較画像で全状態がモックと同じに見える。make test、make lint、make doc-lint が通る。人の確認をもらう。
```

---

## Step 10: 残り画面：設定、参加、はじめる（画面のステップ）

Status: done 2026-12-15

```
docs/design-spec.md の 6.4（プロジェクト設定）と 6.8（参加とはじめる）に従って、残りの管理画面を作ってください。
CLAUDE.md の「画面のステップ」の手順で進めます。
見た目は docs/mocks/ の settings.png、settings-dark.png、settings-mobile.png、settings-copied.png、settings-url-error.png、settings-remove.png、
join-invite.png、join-first.png、join-error-password.png、join-error-email.png、ローカルの settings-local.png、settings-local-mobile.png、join-first-local.png、join-first-local-existing.png と settings.html、login.html に合わせる。
docs に書いてあることはそちらが優先し、docs に書いていない見た目はモックに合わせる。

やること:
1. /settings: プロジェクト名、サイトの URL（`*` を藍で示す、形の誤り、重複、削除の確認）、招待リンク（コピー、再発行の確認）、
   メンバー（ロールのタグ、削除の確認）、各状態。オーナー以外は /comments に送る
2. /invite/:token: 参加（ロールの表示、古い招待、使われているメールアドレス、パスワードの長さ、メールアドレスの形、回数の制限）
3. /setup: はじめる（アカウントが1つもないときだけ。作成後は設定へ）。ローカルは入力をプロジェクト名と名前だけにし（リポジトリに project.json があれば、プロジェクト名を見出しの上に出して名前だけ）、作成後はコメント一覧へ
4. ローカルの設定（招待リンク、メンバー、サイトの URL の追加を出さない。サイトの URL の削除は確認なし）と、ローカルの /login、/invite/:token の振り分け（02-01 の4章）
5. make visual の対応表に、モックの全状態をライト／ダーク、スマートフォンで足す

まだやらないこと: Chrome 拡張（Step 11）。

ゴール: make db-seed とは別の空の DB で、はじめる → 設定でサイトの URL と招待リンク → 招待リンクから参加、が通る。make dev-local の空の DB で、ローカルのはじめる → コメント一覧 → 設定、が通る。
make visual の比較画像で全状態がモックと同じに見える。make test、make lint、make doc-lint が通る。人の確認をもらう。
```

---

## Step 11: Chrome 拡張（画面のステップ）

Status: done 2026-12-15

```
docs/design-spec.md の 6.9（拡張機能の設定）と、docs/02-01_system-design-doc.md の ADR-007、2章の通信フローの3に従って、
Chrome 拡張を作ってください。CLAUDE.md の「画面のステップ」の手順で進めます。
見た目は docs/mocks/ の extension-popup.png、extension-popup-dark.png と extension-popup.html に合わせる
（印の形は comment-list.html のもの）。docs に書いてあることはそちらが優先し、docs に書いていない見た目はモックに合わせる。

やること:
1. manifest（storage、identity、host_permissions の <all_urls>、key で ID を固定。鍵の作り方は docs/04_deployment-procedure.md の3章。
   秘密鍵はリポジトリに入れない）。決まった ID を、サーバーの EXTENSION_IDS の既定値（apps/server/src/config.ts の distributedExtensionIds。
   Step 4 では ID が決まっておらず空）に入れる
2. popup: サーバーの URL、保存、確認中、接続中（プロジェクト名）、つながらない、読み上げで状態を伝える
3. background: site.check の結果（動き方とサイトの URL）を覚える、はじめる前のサーバーでは popup に「接続中」だけを出す、API の中継、chrome.identity.launchWebAuthFlow でのログインとトークンの置き場所、captureVisibleTab。
   auth.exchangeCode はコードを渡した相手のオリジンからだけ受け付ける（02-01 の5章）ので、拡張機能へのコードは background（Origin が chrome-extension://<ID>）から引き換える
4. content script: サイトの URL の手元での照合（ローカルのサーバーなら、その PC のオリジンのページ。どちらもサーバー自身のページは除く）、wild-thread-root があれば描かない、packages/overlay を描く。
   フォントは拡張機能の fonts/ から読む（Step 7 で web_accessible_resources に fonts/* を足した）。どのサイトからも fonts/ の URL が読めると、
   拡張機能を入れているかをサイトが調べられるので、use_dynamic_url: true にして、runtime.getURL の URL で読めることを確かめる
5. make visual の対応表に popup を足す。Playwright で拡張機能を読み込む E2E（--load-extension）

ゴール: make ext-build したものを Chrome に読み込み、サーバーの URL を入れて、http://localhost:4320/pricing?embed=0 でログイン → コメント → 返信 → 解決、が通る。
make visual の比較画像で popup がモックと同じに見える。make test、make e2e、make lint、make doc-lint が通る。人の確認をもらう。
```

---

## Step 12: 配布と CI

Status: done 2026-12-15

```
docs/04_deployment-procedure.md（1〜3章）と docs/02-01_system-design-doc.md の ADR-019 に従って、配布物と CI を作ってください。

やること:
1. 配布用の Dockerfile の仕上げ（管理画面、overlay.js、フォントを含める。backup のスクリプトを bun run backup で呼べる）。
   フォントは、サーバーが最初の /assets/fonts/ の要求で packages/tokens/src/fonts.ts の buildFonts を呼び、@fontsource/inter と
   @fontsource/noto-sans-jp の CSS と woff2 を require.resolve で探す。イメージにも、その場所で見つかるように入れる。
   今のイメージ（node_modules なし）では、見つからないパッケージを Bun が実行時に npm から自動で入れて動いてしまう（Step 7 で確かめた）。
   フォントを入れたうえで、Bun の自動インストールを止め（bunfig.toml の install.auto = "disable" か bun --no-install）、外に取りに行かないことを確かめる
   サーバーは管理画面のビルド結果を、apps/server/src/index.ts の adminDir（サーバーの入口から ../../admin/dist）から配るので、
   イメージの中でもその相対の位置に置く。今の入口 /app/dist/server.js のままでは /admin/dist（/app の外）になるので、
   入口を /app/server/dist/server.js、マイグレーションを /app/server/drizzle、管理画面を /app/admin/dist に置くなど、/app の中に収める。
   /overlay.js も同じく apps/server/src/index.ts の overlayFile（サーバーの入口から ../../../packages/overlay/dist/overlay.js）から配るので、
   make build の packages/overlay/dist/overlay.js をその相対の位置に置く
2. packages/overlay の npm パッケージの形（名前 wild-thread、ESM、型、repository.url）。リポジトリの中のほかのパッケージは private
3. release/version（Step 3 で、site.check が返す版のために 0.1.0 で作ってある。サーバーは bun build で値を埋め込む）、CHANGELOG.md
4. .github/workflows/ci.yml（make lint → make test → make build → make e2e）
5. .github/workflows/release.yml（make build、make image、make ext-zip、まだないものだけタグ、GHCR、npm の trusted publishing、GitHub Release、
   最後に latest。拡張機能の manifest の version を release/version に合わせる）
6. make image で作ったイメージを手元で docker run し、04 の4章の手順（共有とローカルのそれぞれで、はじめる → コメント → 管理画面で見る）が通るか確かめる。
   ローカルは 04 のとおり --user を付けて、作業中のフォルダにできるファイルの持ち主が自分になること

まだやらないこと: 実際の公開（npm の最初の手での公開、GHCR への push、GitHub のリポジトリの設定）。資格情報が要り、04 の3章の手順でユーザーが行うため。

ゴール: make image のイメージが docker run で動き、/healthz が通る。ci.yml と release.yml を actionlint などの構文の検査に通す。make lint、make doc-lint が通る。
```

---

## Step 13: テストと仕上げ

Status: done 2026-12-15

```
テストとコード品質の仕上げをしてください。

やること:
1. docs/02-01_system-design-doc.md の10章のテストのうち、足りないものを足す（位置の復元のカバレッジ、権限マトリクスの全行、部品の状態）
2. E2E: コアフローの Happy Path 1本（docs/design-spec.md の2.2: ログイン → コメント → 一覧で確かめる → エクスポート → ページで開いて返信 → 解決）
   と、ローカルの Happy Path 1本（はじめる → ログインせずにコメント → 一覧で見る → ほかの人のコメントのファイルを置くと、開き直したページと一覧に出る）、
   異常系の最低ライン（不正入力のエラー、未認証の拒否、空状態、つながらない、対象が見つからない、CSP を付けたページ、ローカルのサーバーに、その PC 以外のオリジンから来た要求）。
   コアフローの E2E は受入スイートを兼ねる。実装の内部ではなく、design-spec の振る舞いで書く
3. コミット前の検査は .githooks/pre-commit が担い、lint は CI で止める（core.hooksPath を書き換える Husky 等は入れない。doc-lint が動かなくなる）
4. KPI の計測: docs/02-01_system-design-doc.md の11章の測り方（anchors.reported のログ、lost_at）で、docs/01_prd.md の KPI を数えられることを確かめる。
   数え方の手順を docs/05_operation-runbook.md の4章に足す
5. make visual を全画面で流し、比較画像を人に見せて最後の確認をもらう
6. README.md（何をするものか、script タグ／npm／拡張機能での使い方、自分で立てる手順は docs/04 への案内、開発は docs/03 への案内）

ゴール: make test が全パス、make e2e が全パス、make lint がエラー0、make doc-lint が通る。人の確認をもらう。
```
