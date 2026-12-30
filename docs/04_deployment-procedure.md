# Deployment Procedure — wild-thread

MVP ではサーバーをホスティングしない（ADR-014）。この手順書が扱うのは、配布物の公開（リリース）と、使う人が自分でサーバーを立てる手順。インターネットに立てるときは、Terraform で `infra/` を作り、環境の章とデプロイの章を書き足す。

## 1. 環境一覧

| 環境 | URL | サービス | DB | デプロイ方法 |
|------|-----|----------|-----|-------------|
| 手元の開発 | `03_dev-setup.md` の3章 | 開発のコンテナ | `DATA_DIR` の SQLite | `make dev` |
| 自分で立てるサーバー（共有） | 使う人が決める | 配布イメージ `ghcr.io/dwnfrc/wild-thread` | ボリュームの中の SQLite（ADR-023） | 4章の `docker run` |
| 各自の PC で使うサーバー（ローカル） | http://localhost:4310 | 同じ配布イメージ | 作業中のリポジトリの `.wild-thread/` のファイル（SQLite は作業用。ADR-025） | 4章のローカルの `docker run` |

公開する配布物（版の番号は3つとも同じ。ADR-019）：

| 配布物 | 置き場所 | 中身 |
|--------|---------|------|
| Docker イメージ | GitHub Container Registry の `ghcr.io/dwnfrc/wild-thread:<バージョン>` と `:latest`。linux/amd64 と linux/arm64（Apple Silicon の Mac）の両方を1つの名前で出す | サーバー（API、管理画面、`/overlay.js`、フォント）と、`LICENSE`、`THIRD_PARTY_LICENSES.txt` |
| npm パッケージ | `wild-thread@<バージョン>`。`make build` が `packages/overlay/npm-dist/` に公開する形のまま作る（`package.json` は `packages/overlay/npm-package.json` に版を入れたもの） | ページ上の画面（`init({ server })`）。入口の `index.js`、`init` が読み込む画面の本体（`chunks/`）、型（`index.d.ts`）、README、`LICENSE`、`THIRD_PARTY_LICENSES.txt` |
| 拡張機能の zip | GitHub Releases の `v<バージョン>` | `wild-thread-extension-<バージョン>.zip`（`LICENSE`、`THIRD_PARTY_LICENSES.txt` を含む） |

リポジトリは GitHub の `dwnfrc/wild-thread`、ライセンスは MIT（リポジトリの `LICENSE`）。`THIRD_PARTY_LICENSES.txt` は、同梱するライブラリとフォントのライセンスで、`scripts/licenses.ts` がビルドのたびに作る。イメージの名前の `dwnfrc` は、`release.yml` がリポジトリの持ち主から作る。リポジトリを別の名前で作るときは、`packages/overlay/npm-package.json` の `repository.url`、`packages/overlay/README.md` のリンク、この章と3章・4章・6章の名前を直す。

## 2. CI/CD パイプライン

リリースは、公開するバージョンの宣言ファイル `release/version` の更新をトリガーにする（ADR-019）。CI のワークフローの中身はこの章が正。

```
[feature/fix の PR、main への push]
    │
    └── ci.yml（make setup → make lint → make test → make build → make e2e（共有とローカル） → make e2e-empty）

[release PR（release/version を更新）をマージ]
    │
    └── release.yml
          ├─ 配布物（Docker イメージ、npm、拡張機能の zip）と git タグのうち、その版がまだないものだけを作って出す
          └─ latest を release/version の版に付ける
             （release PR の revert ＝ ロールバックのときは、3つとも出ているので何も作らず、latest だけが前の版に戻る。
               途中で失敗して流し直したときは、出ていないものだけが出る）
```

### CI/CD ワークフロー

**ci.yml**: 全 PR と main への push：
```
make setup → make lint → make test → make build → make e2e
  → make db-seed-local → make e2e（ローカルの動き方、データは data-local/） → make e2e-empty
```
`make setup` は、イメージ、依存、`.env`（`.env.example` から）、共有のデモデータを用意する。`make e2e` は、必要なコンテナを自分で起動して止める。E2E は、共有とローカルのデモデータで同じものを流し、最後に空のサーバーで「はじめる」からの流れを流す（`03_dev-setup.md` の8章）。PR の新しい push は前の実行を止めるが、main への push は1つずつ最後まで流す。

**release.yml**: main の `release/version` が変わったとき（Actions の画面から手で流すこともできる）。3つの仕事に分ける：
```
plan     その版の git タグ、GHCR のイメージ、npm パッケージ、GitHub Release のうち、まだないものを調べる
           （調べられなかったときは止める。出すコミットの CHANGELOG.md に「## <版>」の見出しと中身がなければ止める。
           そのときは見出しを足した release PR を出し直す。流し直しても同じコミットを出すため）
build    まだないものがあるときだけ：make setup → make build → make image-oci → make ext-zip（読む権限だけ）
publish  まだないものだけ：git タグ、GHCR へ push（skopeo）、npm publish（trusted publishing、まず next の印で）、
           GitHub Release を作り zip を添付（ノートは CHANGELOG.md のその版の節）→ latest を付ける
```

- 出すのは、`release/version` を最後に変えたコミット。手で流したときも、main がそのあと進んでいても同じ
- 書き込みの権限（タグ、GHCR、npm の公開）を持つのは publish だけで、publish はリポジトリのコードを動かさない（build の作ったファイルを出すだけ。npm は package の scripts も動かさない）
- npm の公開と `latest` の付け替えは、trusted publishing（OIDC）に対応した npm でする（版の決まりは `03_dev-setup.md` の1章）
- 途中で失敗したら、Actions の画面から流し直す。出ていないものだけが出る

## 3. 初回のセットアップ

npm を先に出してから、リポジトリを作って push し、Release を手で流す。`release.yml` は、npm がまだないと、git タグと GHCR のイメージを出したところで、npm の公開で失敗する（trusted publisher をまだ登録していないため）。

### Step 1: npm（最初の版だけ手元から公開する）

npm の trusted publishing は、npm にすでにあるパッケージにしか設定できない。最初の版だけ、開発のコンテナから手で公開する。公開するのは、`make build` が作る `packages/overlay/npm-dist/`（1章）。

```bash
make build
make shell
# コンテナの中で
cd packages/overlay/npm-dist
npm login
npm publish --access public
```

`npm publish` と `npm unpublish` は、ブラウザでの認証（2 段階認証）を求める。npm は一度使った版の番号を、消しても使い直せないので、出す前に `npm pack --dry-run` で中身（README を含む）を確かめる。新しいパッケージの最初の公開では、出した版が見えるようになるまで数分かかり、その間は npm が作る仮の版 `0.0.0-stage` だけが見える。版を消すと `latest` は残った版に移るので、消すのは出した版が見えるようになってからにし、消したあとは `npm view wild-thread dist-tags` で `latest` を確かめる（違えば `npm dist-tag add wild-thread@<版> latest`）。`latest` が出した版を指していないと、`npm install wild-thread` でほかの版が入り、Step 2 の `release.yml` も最後に `latest` を付け替えようとして失敗する（trusted publisher をまだ登録していないため）。仮の版は、出した版が見えるようになってから `npm unpublish wild-thread@0.0.0-stage` で消してよい。

次の版を出す直前に、npmjs.com の `wild-thread` の Settings → Trusted Publisher で、GitHub Actions のリポジトリ（`dwnfrc/wild-thread`）とワークフロー（`release.yml`）を登録する。Environment name は空のままにする（`release.yml` は GitHub の environment を使わない）。Allowed actions は「Allow npm publish」と「Allow npm dist-tag」の両方をオンにする（`release.yml` は `npm publish` で出し、最後に `npm dist-tag` で `latest` を付け替える。どちらもオフだと、許されるのは承認待ちにする `npm stage publish` だけになる）。登録してから2日以内に CI からの公開を通さないと、登録が無効になる（無効になったら、消して登録し直す）。

### Step 2: GitHub のリポジトリ

- `dwnfrc/wild-thread` を作り、main を push する。`ci.yml` が動く。新しいリポジトリへの最初の push では、`release.yml` は動かない（`release/version` の paths の絞り込みに当たらなかった）
- Settings → Actions → General → Workflow permissions は既定の読むだけのままにする。`release.yml` は仕事ごとに要る権限だけを求め（2章）、GHCR への push も `GITHUB_TOKEN` で行うので、Secrets は要らない

### Step 3: 拡張機能の ID

拡張機能の ID は、manifest の `key`（`apps/extension/wxt.config.ts` の公開鍵）で決まっている。ID は `packages/contract/src/extension-id.ts` にあり、サーバーの `EXTENSION_IDS` の既定値になる。対になる秘密鍵はリポジトリに入れず、パスワードマネージャーなどに保管する（Chrome ウェブストアに出すときに同じ ID を保つのに使う。ADR-007）。鍵をなくして作り直すときは、ID が変わるので、公開鍵と `extension-id.ts` を直す。

```bash
openssl genrsa 2048 | openssl pkcs8 -topk8 -nocrypt -out wild-thread-extension.pem
openssl rsa -in wild-thread-extension.pem -pubout -outform DER | base64 -w0   # manifest の key
```

### Step 4: 最初のリリース

Actions の画面（または `gh workflow run release.yml --ref main`）で、Release を main で手で流す。`release/version` の版の git タグ、GHCR のイメージ、GitHub Release を出す（npm は Step 1 で出ているので出さず、`latest` も付け替えない）。最初の実行では、GHCR のパッケージができた直後に、2つ目のイメージの blob を確かめるところで 403 で止まった。流し直すと通った（まだないものだけを出すので、途中で止まったら流し直してよい。2章）。

通ったら、GHCR のパッケージ（`https://github.com/orgs/dwnfrc/packages/container/package/wild-thread`）の Package settings で、公開範囲を Public にする（使う人がログインせずに `docker pull` できるように）。

## 4. 自分でサーバーを立てる（使う人の手順）

`README.md` に、この章を要約した英語の手順がある。コマンドや手順を変更したら、`README.md` も更新する。

### 共有

```bash
docker run -d --name wild-thread \
  -p 127.0.0.1:4310:4310 \
  -e PUBLIC_URL=https://wild-thread.example.com \
  -v wild-thread-data:/data \
  --restart unless-stopped \
  --log-opt max-size=10m --log-opt max-file=5 \
  ghcr.io/dwnfrc/wild-thread:<バージョン>
```

- `PUBLIC_URL` は、ブラウザからサーバーを開く URL にする。ほかの環境変数は `03_dev-setup.md` の「環境変数」
- 起動すると、マイグレーションを当てる
- ブラウザで `PUBLIC_URL` を開くと「wild-thread をはじめる」が出る（`design-spec.md` 6.8）。プロジェクトを作り、設定で「サイトの URL」を登録する。最初にプロジェクトを作った人がオーナーになるので、インターネットに公開するサーバーでは、起動したらすぐに作成する
- 対象のページに `<script src="<PUBLIC_URL>/overlay.js" defer></script>` を入れるか、npm の `wild-thread` を `init({ server: "<PUBLIC_URL>" })` で読み込むか、Chrome 拡張を入れる
- 本番のページのオリジンは、レビューしたいとき以外はサイトの URL に入れない（入れなければ、組み込みが残っていても何も出ない。ADR-008）
- インターネットに出すときは、HTTPS で終端するリバースプロキシ（Caddy など）か Cloudflare Tunnel の後ろに置く。cookie に `Secure` を付けるため、`PUBLIC_URL` は `https://` にする。コンテナから見た、プロキシからの要求の送り元のアドレス（同じホストで動くプロキシから、Docker の既定のブリッジに公開したポートへつなぐなら `172.17.0.1`）を `-e TRUSTED_PROXIES=...` で渡す。渡さないと、ログインなどの IP ごとのレート制限で、全員が1つの送り元として数えられる。`-p` の `127.0.0.1:` は外さない（外すと、プロキシを通らずに届いた要求も同じアドレスから来たように見え、`X-Forwarded-For` で送信元を偽装できるため）
- AI エージェントにコメントを渡すときは、設定の「AI エージェント」でキーを発行し、環境変数 `WILD_THREAD_KEY` に設定する。「使い方の説明」は、エージェント向けの指示ファイル（`CLAUDE.md` など）に貼り付ける（`design-spec.md` 6.4）。コマンドは bash や zsh などのシェル向けで、Windows では Git Bash か WSL で動かす。キーは渡す人や PC ごとに発行し、区別できる名前を付ける。1台の PC で複数のサーバーを使うときは、`WILD_THREAD_KEY` をプロジェクトごとに設定する（direnv の `.envrc` や、Claude Code の `.claude/settings.local.json` の `env` など。どちらもプロジェクトのフォルダに保存されるので、`.gitignore` に追加する）。エージェントを動かす PC から `PUBLIC_URL` に接続できる必要がある。別の PC から接続するときは、キーが通信の途中で読まれないように `https://` にする。キーはリポジトリに入れない

### ローカル

各自の PC で、ログインせずに使う（ADR-024）。コメントは、作業中のリポジトリの `.wild-thread/` にファイルとして保存され、git でチームと同期する（ADR-025）。リポジトリのフォルダで次を打つ。

```bash
mkdir -p .wild-thread
docker run -d --name wild-thread-local \
  -p 127.0.0.1:4310:4310 \
  --user "$(id -u):$(id -g)" \
  -e WILD_THREAD_MODE=local \
  -v "$PWD/.wild-thread:/data" \
  --restart unless-stopped \
  ghcr.io/dwnfrc/wild-thread:<バージョン>
```

- `-p 127.0.0.1:4310:4310` で、その PC からだけ届くようにする（`127.0.0.1:` を外すと、ほかの端末からも届く。ADR-024）
- `--user` で、作業中のフォルダにできるファイルの持ち主を自分にする（先に `mkdir -p` でフォルダを作っておく）
- 1台の PC で複数のリポジトリを扱うときは、リポジトリごとにコンテナの名前とポートを分ける（`--name wild-thread-<リポジトリ名>`、`-p 127.0.0.1:<ポート>:4310`）。分けないと、別のリポジトリのページのコメントが、このリポジトリに書かれる。Chrome 拡張は1つのサーバーにしかつなげないので、複数のリポジトリでは script タグか npm を使う
- http://localhost:4310 を開き、「wild-thread をはじめる」でプロジェクト名と名前を入力する。ほかの人がはじめていて、pull したあとなら、名前だけを入力する。このときプロジェクト名の欄も表示されたら、`project.json` がコミットされていないブランチなので、ほかのブランチと同じプロジェクト名を入力する（違う名前にすると、マージのときに `project.json` がコンフリクトする）
- 開発中のページ（`http://localhost:5173` など、その PC のアドレスで開くもの）に `<script src="http://localhost:4310/overlay.js" defer></script>` を入れるか、npm の `wild-thread` を `init({ server: "http://localhost:4310" })` で読み込むか、Chrome 拡張のサーバーの URL に `http://localhost:4310` を入れる
- `.wild-thread/` をコミットして push すると、ほかの人が pull したときにコメントが出る。コメントはブランチごとになり、まだコミットしていないコメントは、作業中の変更を捨てる git の操作（`git clean -fd`、`git stash -u` など）で消えるので、早めにコミットする。作業用のデータ（`.wild-thread/.local/`）は、サーバーが作る `.gitignore` で除外される
- リポジトリの `.gitignore` が `.*` のように、名前がドットで始まるものを除外していると、`git add .wild-thread` がエラーになる。その行より下に、`!.wild-thread/` と `!.wild-thread/.gitignore` の2行を追加する（2行目がないと、`.wild-thread/.gitignore` がコミットされず、次の `screenshots/` のように追加した行がほかの人に共有されない）。`git add -f` は使わない（作業用のデータもコミットされ、ほかの人のコメントが自分の名前で保存されることがあるため）
- スクリーンショットを入れたくなければ、`.wild-thread/.gitignore` に `screenshots/` を足す（リポジトリのルートの `.gitignore` なら `.wild-thread/screenshots/`）。この行のないブランチに切り替えている間は除外されないので、どのブランチでもコミットしないようにするには、各自の PC で `.git/info/exclude` に `.wild-thread/screenshots/` を追加する
- リポジトリには、コメントのほかに、ページのパスとページの文の抜き出し、スクリーンショットが入る。公開のリポジトリなら誰でも読め、削除しても git の履歴に残る。スクリーンショットにテスト用のデータやキーが写っていないかに気をつける
- AI エージェントには、`.wild-thread/threads/` を読ませる。返信を書かせるときは、ファイルの形（`02-01_system-design-doc.md` の6章）を渡す
- 共有のサーバーに移すときは、コメント一覧の絞り込みを「すべて」「すべてのページ」にして「JSON をダウンロード」し、共有のサーバーでインポートする。スクリーンショットは移らない

### バージョンを上げる

1. `CHANGELOG.md` で、新しいバージョンまでの変更点を確認する
2. 共有はバックアップを取り、ボリュームの外にもコピーする（`05_operation-runbook.md` の5章）。ローカルは `.wild-thread/` の変更をコミットする。ただし、0.2.0 以前のローカルから上げるときは、コミットせずに手順3に進み、続けて「0.2.0 以前のローカルから上げる」の手順を行う
3. コンテナを作り直す。データはボリューム（ローカルは `.wild-thread/`）に残り、起動したときにマイグレーションを当てる

   ```bash
   docker pull ghcr.io/dwnfrc/wild-thread:<新しいバージョン>
   docker stop wild-thread && docker rm wild-thread   # ローカルは wild-thread-local
   docker run ...（上と同じ。イメージのタグを新しいバージョンにする。ローカルは mkdir -p .wild-thread から実行する）
   ```

4. AI エージェントの使い方の説明を貼り直す必要があると `CHANGELOG.md` に書いてあれば、新しいバージョンの設定からコピーして貼り直す（設定に表示されるのは、動いているサーバーのバージョンの説明）
5. npm パッケージは `npm install wild-thread@<新しいバージョン>` で上げる。0.x の間、`npm update` ではマイナーバージョンが上がらない。Chrome 拡張は、新しい zip を読み込み直す

前のバージョンに戻すときは6章。

### 0.2.0 以前のローカルから上げる

0.2.0 以前では、`.wild-thread/.gitignore` のないブランチでコミットすると、作業用の SQLite もコミットされる。新しいバージョンは起動時に 0.2.0 以前の SQLite を削除するので、コンテナを作り直してからコミットする（ADR-025）。

1. コンテナを作り直したら、http://localhost:4310 を開き、「はじめる」で名前を入力する（0.2.0 以前の SQLite にある名前は引き継がれない）。プロジェクト名の欄も表示されたら、ほかのブランチと同じプロジェクト名を入力する。入力するまで、開発中のページに wild-thread は表示されない。コメントは残る。サイトの URL も引き継がれないので、コメント一覧の「ページで開く」は、開発中のページに新しくコメントするか、ページの一覧のパネルから管理画面のコメント一覧を開くまで使えない
2. `.wild-thread/` の変更をコミットする。これまで `git add -f` を使っていた場合は、「ローカル」のとおりにリポジトリの `.gitignore` を変更し、`-f` を付けずに追加する（`-f` を付けると、新しいバージョンの SQLite もコミットされる）。`.wild-thread/.local/` のファイルが削除されたと表示されたら、その削除もコミットする（SQLite がコミットされていたブランチで、ブランチからも削除される）

チームで使っているときは、全員がバージョンを上げる。上げていない人の PC では、コメントがほかの人の名前で保存されることがある。SQLite の削除を pull してサーバーを再起動したあとに、コメントできなくなることもある。

### Chrome 拡張を入れる

ページに script タグや npm パッケージを入れずに使うとき（デスクトップの Chrome だけ。`design-spec.md` 6.9）。

1. GitHub Releases の `wild-thread-extension-<バージョン>.zip` を、新しいフォルダを作って展開する（zip にルートフォルダがなく、ファイルが直接展開されるため）。Chrome は起動のたびにこのフォルダから読み込むので、展開したあとは移動も削除もしない
2. Chrome で `chrome://extensions` を開き、デベロッパーモードをオンにして、「パッケージ化されていない拡張機能を読み込む」で展開したフォルダを選ぶ。デベロッパーモードはオンのままにする（オフにすると、拡張機能も無効になる）
3. 拡張機能のアイコン（ツールバーになければ、パズルのピースのボタンの中）を押し、サーバーの URL（共有は `PUBLIC_URL`、ローカルは `http://localhost:4310`）を入れて保存する。すでに開いていたページは再読み込みする

共有のサーバーでは、サイトの URL に `*` なしで当てはまるページに出る。ローカルのサーバーでは、その PC のアドレスで開いたページに出る。サイトの URL を追加したときは、拡張機能のアイコンを押してからページを再読み込みする（押さないと、反映まで最大1時間かかる）。

自動では更新されない。新しいバージョンにするときは、新しい zip で手順1と2を行い、開いているページを再読み込みする。拡張機能の ID が同じなので前のバージョンと置き換わり、サーバーの URL とログイン状態は引き継がれる。先に「削除」を押すと、どちらも失われる。前のフォルダは、置き換えたあとに削除してよい。

## 5. リリース前チェックリスト

- [ ] CI が通っている
- [ ] スキーマを変えた場合、マイグレーションを作ってコミットしてある（`make db-generate`）。前のバージョンのデータを持ったまま起動して、マイグレーションが通ることを手元で確かめた
- [ ] 新しい環境変数がある場合、`.env.example` と `03_dev-setup.md` の「環境変数」に書いた
- [ ] 契約（`packages/contract`）を変えた場合、足すだけになっている。壊す変更ならメジャーを上げた（ADR-019）
- [ ] `/agent/*` を変えた場合、足すだけになっている。環境変数の名前 `WILD_THREAD_KEY`、返信の終端文字列 `WILD_THREAD_REPLY`、エージェントの返信に付ける `[AI エージェント]`（英語は `[AI agent]`）は変えていない。AI エージェントの使い方の説明（`packages/i18n` の `usageText`）を変えた場合、貼り直しが必要かを `CHANGELOG.md` に書いた（ADR-026）
- [ ] `make image-check` が通った（作ったイメージを4章のとおりに共有とローカルで動かし、はじめる → コメント → 管理画面で見る、を通す）
- [ ] `make ext-zip` で作った zip を Chrome に読み込み、ログインとコメントを通した
- [ ] `CHANGELOG.md` に変更点を書いた
- [ ] release PR に、対象のバージョン、手元で確かめたこと、ロールバックの手順を書いた

## 6. ロールバック手順

### 通常のロールバック

release PR を revert する PR をマージする。`release/version` が前のバージョンに戻り、`release.yml` が `latest` を前のバージョンに付け替える（Docker の `latest` タグ、npm の `latest`、GitHub Releases の Latest）。前のバージョンは3つとも公開済みなので、何も作り直さない（2章の plan が、作るものがないと判断する）。

### 手で戻すとき

```bash
# Docker イメージの latest を前のバージョンに戻す
docker buildx imagetools create -t ghcr.io/dwnfrc/wild-thread:latest ghcr.io/dwnfrc/wild-thread:<前のバージョン>

# npm の latest を前のバージョンに戻す（公開したバージョンは消さない）
# （npm のログインが要る。make shell の中なら npm は 03 の1章の版）
npm dist-tag add wild-thread@<前のバージョン> latest
npm deprecate wild-thread@<問題のバージョン> "<理由>"

# GitHub Releases の Latest を前のバージョンに戻す
gh release edit v<前のバージョン> --latest
```

### 自分で立てたサーバーを戻す

上げる前に取ったバックアップ（`05_operation-runbook.md` の5章）があることを確かめてから行う。

```bash
docker stop wild-thread && docker rm wild-thread
# マイグレーションを含むバージョンから戻すときは、先にバックアップから戻す（不要なバージョンは下の表）。
# コンテナは削除してあるので、05 の5章の「復元」のうち、docker run --rm のコマンドだけを実行する
docker run ...（4章と同じ。イメージのタグを前のバージョンにする）
```

ローカルは、コメントがリポジトリのファイルにあるので、バックアップは不要。コンテナを削除し、前のバージョンのイメージで、4章の「ローカル」の `docker run` を実行する。

```bash
docker stop wild-thread-local && docker rm wild-thread-local
# 次の2行は、0.2.0 以前に戻すときだけ
rm -f .wild-thread/.local/wild-thread.sqlite{,-wal,-shm}
git status --short .wild-thread/.local   # 何か表示されたら、.wild-thread/ をコミットしてから次に進む
docker run ...（4章の「ローカル」と同じ。イメージのタグを前のバージョンにする）
```

0.2.0 以前に戻すときは、`project.json` のあるブランチに切り替えてから行う（`project.json` がなくてコメントのあるブランチでは、0.2.0 以前の「はじめる」がエラーになるため）。`rm` で、コミットされていた 0.2.0 以前の SQLite を削除する。残っていると、その SQLite にある名前でコメントが保存される。`git status` に削除が表示されたときは、その SQLite がブランチに残っている。コミットせずに起動すると、同じ名前の SQLite が作成され、次のコミットでブランチに戻る。起動したら、http://localhost:4310 を開いて名前を入力する。もう一度バージョンを上げると、戻す前に入力した名前に戻る。

### DB マイグレーションのロールバック

drizzle-kit は戻すマイグレーションを作らない。マイグレーションを含むバージョンを戻すときは、そのバージョンに上げる前のバックアップから戻す。そのため、上げる前に必ずバックアップを取る。

下の表のバージョンは、マイグレーションが追加だけなので、バックアップから戻さずに前のバージョンのイメージで起動できる（上げた後のコメントも残る）。

| バージョン | 前のバージョンに戻している間の動作 |
|------------|------------------------------------|
| 0.2.x → 0.1.x | AI エージェントの返信は名前だけで表示され、キーは使えない。0.2.x に上げ直すと、どちらも元に戻る |

## 7. リリース後確認

- [ ] `release.yml` が成功し、GHCR、npm、GitHub Releases に新しいバージョンが出ている
- [ ] `docker run` で新しいイメージが起動し、`/healthz` が通る
- [ ] `/overlay.js` を組み込んだ架空の対象ページで、ピンが出てコメントできる
- [ ] npm の `wild-thread` を入れたページで `init()` が動く
- [ ] GitHub Releases の zip を Chrome に読み込み、ログインできる

## 8. 緊急時連絡先

| 役割 | 担当 | 連絡手段 |
|------|------|----------|
| 開発者（自分） | — | — |

1人開発で、ホスティングもしないので、外部の監視や通知は置かない。問題は GitHub の Issue で受ける。
