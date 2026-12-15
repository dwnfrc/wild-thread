# Feature Design Doc — favicon と拡張機能のアイコン

> 原則: 1ユーザーストーリー = 1 Feature Design Doc

## 背景と目的

dwnfrc.com の開発中のサイトで 0.1.2 を試したところ、管理画面のタブに favicon が出ず、Chrome の拡張機能のアイコンも既定の文字のアイコンだった。

- favicon：design-spec 4.4 は「印は、右下のアイコン、管理画面のヘッダー、ログイン、拡張機能の設定、ファビコンに使う」と決めているが、`apps/admin/index.html` に指定がなく、サーバーも配っていない（`/favicon.ico` は 404）。仕様に合わせていない欠陥
- 拡張機能のアイコン：manifest に `icons` がない。design-spec にも決まりがない

タブやツールバーで wild-thread を見分けられるように、どちらも印にする。

## Goal / Non-Goal

### Goal

- 管理画面（ログイン、参加、はじめるを含む全部の画面）のタブに、印の favicon が出る
- Chrome 拡張のアイコン（ツールバー、`chrome://extensions`）が印になる
- ブラウザのタブや Chrome のツールバーがライトでもダークでも、印が見える
- 色と印の形を1か所（トークンと印の部品）から作り、手で描き写さない
- design-spec 4.4 に、拡張機能のアイコンと、アイコンの見せ方を書く

### Non-Goal

- Chrome ウェブストア向けの画像（ストアに出すのはスコープ外。PRD 6章）
- `apple-touch-icon`、PWA の manifest、`/favicon.ico`（管理画面は HTML で favicon を指定するので、ブラウザは `/favicon.ico` を探さない）
- ページ上の画面、管理画面のヘッダーの印の変更

## 影響範囲

| 影響箇所 | 変更内容 |
|----------|----------|
| フロントエンド | `apps/admin/index.html` に favicon を指定する。画像は Vite が `/assets/` に出す（サーバーの `/assets/*` がそのまま配る）。`apps/extension/public/icon/` に PNG を置き、WXT が manifest の `icons` に入れる。`packages/ui/src/mark.tsx` の印の形（腕の形、中心の円と白い縁の大きさ、揺らぎのフィルターの範囲）を、アイコンを作るスクリプトからも読めるように `packages/ui/src/mark-shape.ts` に出す（`mark.tsx` は Vite の仮想モジュールを読むので、Vite の外で動くスクリプトからは読めない） |
| バックエンドAPI | なし（`/assets/*` の配信は今のまま） |
| DBスキーマ | なし |
| 認証・認可 | なし |
| インフラ | なし |
| 開発の道具 | `scripts/icons.ts` と `make icons`：トークンと印の形から SVG を書き、E2E のコンテナの Chromium で PNG に描く。作った画像はコミットする（ビルドのたびにブラウザを動かさないため）。E2E のコンテナは開発のコンテナのネットワークを使うので、`make icons` は `make visual` と同じく、開発サーバーが動いていなければ起動し、終わると止める |

## 実装アプローチ

**見せ方**: ページ上の右下の印と同じ「藍（`fixed.ink`）に白い縁（`fixed.on-ink`）」にする。design-spec 4.4 は、明るいページにも暗いページにも置く印をこの形にしている。タブとツールバーも、ライトとダークのどちらにもなる場所なので、同じ理由が当てはまる。

採らなかった案:

- favicon を、管理画面のヘッダーと同じ `ink-ui`（ライトは藍、ダークは淡い藍）にし、SVG の中で OS の設定に合わせて切り替える：ブラウザのタブの色は OS の設定と一致しないことがあり（ブラウザのテーマを個別に選んだとき）、そのときは暗いタブに藍、明るいタブに淡い藍で見えにくい。拡張機能のアイコンは PNG なので切り替えられず、2つの見せ方が分かれる
- PNG を、ビルドのたびに作る：ビルドにブラウザ（Chromium）が要る。印や色はめったに変わらないので、作った画像をコミットし、変えたときだけ `make icons` で作り直す

**作り方**: `scripts/icons.ts` が、印の形（`packages/ui` から外に出したもの）、揺らぎのフィルターの値（トークンの `markFilter`）、色（トークンの `fixed.ink`、`fixed.on-ink`）から、白い縁付きの SVG を1つ書く。縁がはみ出す分だけ viewBox を広げる。その SVG を E2E のコンテナの Chromium で描いて、PNG を作る。

| 置き場所 | 中身 |
|----------|------|
| `apps/admin/src/assets/favicon.svg` | favicon（SVG を使うブラウザ向け） |
| `apps/admin/src/assets/favicon-32.png` | favicon（SVG を使わないブラウザ向け、32px） |
| `apps/extension/public/icon/16.png`、`32.png`、`48.png`、`128.png` | 拡張機能のアイコン |

`apps/admin/index.html` には、SVG と PNG の2つを `<link rel="icon">` で指定する（SVG を先に。PNG には `sizes="32x32"` を付ける）。Vite はどちらも `/assets/` に出す（4KB 未満でも HTML に埋め込まない）。

単体テスト（`packages/ui/src/mark-shape.test.ts`）で、コミットした `favicon.svg` が、`markIconSvg` が今のトークンと印から書くものと同じであることを確かめる（トークンや印を変えて `make icons` を忘れると落ちる）。PNG は、ブラウザで描くので単体テストでは比べない。色はトークンの CSS（`tokenCss`）の `--wt-color-ink` と `--wt-color-on-ink` から読む（`packages/tokens` に出口を足さない）。

## 詳細設計

### API変更

なし。

### UI変更

モック：`docs/features/mocks/20261215-1725_favicon-and-extension-icon/`（`icons.html`、`icons.png`）。ライトとダークのタブとツールバーに、実際の大きさ（16px、32px）と拡大（128px）で置いた見本。案1（藍に白い縁）と案2（縁なしで、ライトは藍、ダークは淡い藍）を並べ、案1で合意した。

合意した判断:

- favicon と拡張機能のアイコンは同じ1枚の絵にし、ライトとダークで切り替えない
- 印は、ページ上の右下の印と同じく、藍（`fixed.ink`）の印の下に白（`fixed.on-ink`）で太らせた縁を重ねる（縁の線の幅 2.6、中心の円は縁 4.3、藍 3。`packages/ui/src/mark.tsx` の `outlined` と同じ）。縁がはみ出す分だけ viewBox を広げる（-1.5 -1.5 27 27）
- 揺らぎのフィルターは、ふだんの大きさの印と同じ値（トークンの `mark` の `turbulence-frequency`、`roughness`）
- 白い背景では縁が背景に溶けて、ふつうの藍の印に見える。暗い背景では白い縁が出る。どちらでも、ページ上の印と同じ見え方になる

design-spec に足す文（実装の後に /draft:feature-implement が書く）:

- 4.4「印」の行：使う場所に「拡張機能のアイコン」を足す
- 4.4「印」の行：「favicon と拡張機能のアイコンは、ライトとダークのどちらのタブやツールバーでも見えるように、ページの上の印と同じく藍に白い縁を付けた1枚の絵にし、ライトとダークで切り替えない」（言葉は favicon にそろえ、この行の「ファビコン」も favicon にする）

トークンに新しい値は足さない（`fixed.ink`、`fixed.on-ink`、`markFilter` を使う）。

### データマイグレーション

なし。

## テスト方針

| テスト種別 | 対象 |
|-----------|------|
| Unit | コミットした `favicon.svg` が、スクリプトが今のトークンと印の形から書く SVG と一致する |
| Integration | 配布イメージ（`make image-check` の `e2e/image.spec.ts`）：ビルドした管理画面が favicon の SVG と PNG を指し、どちらもイメージの `/assets/` から 200 で返る |
| E2E | `e2e/smoke.spec.ts`：管理画面の favicon の `link` が指す画像が 200 で返る（確かめ方は `e2e/icons.ts` にまとめ、配布イメージの確認と共通にする）。`e2e/extension.spec.ts`：拡張機能の manifest に 16、32、48、128 の `icons` があり、どれも PNG で返る。返る画像はコミットした画像と同じで、PNG の縦と横は名前の大きさと同じ（コミットした画像が印かどうかは、`make icons` のあとに目で確かめる） |

## ロールアウト計画

0.1.3 として出す（もう1つの FDD「ページ上の表示を画面の中に収める」と一緒）。`release/version` と `CHANGELOG.md`（英語）を上げて main に入れ、`release.yml` が npm、GHCR、GitHub Releases に出す。拡張機能の zip にアイコンが入ったことは、`make ext-zip` の manifest で確かめる。`docs/03_dev-setup.md` のコマンドの表に `make icons` を足す（実装の後に /draft:feature-implement が書く）。
