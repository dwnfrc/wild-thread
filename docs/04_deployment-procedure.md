# Deployment Procedure — wild-thread

MVP ではサーバーをホスティングしない（ADR-014）。この手順書が扱うのは、配布物の公開（リリース）と、使う人が自分でサーバーを立てる手順。インターネットに立てるときは、Terraform で `infra/` を作り、環境の章とデプロイの章を書き足す。

## 1. 環境一覧

| 環境 | URL | サービス | DB | デプロイ方法 |
|------|-----|----------|-----|-------------|
| 手元の開発 | `03_dev-setup.md` の3章 | 開発のコンテナ | `DATA_DIR` の SQLite | `make dev` |
| 自分で立てるサーバー（共有） | 使う人が決める | 配布イメージ `ghcr.io/<owner>/wild-thread` | ボリュームの中の SQLite（ADR-023） | 4章の `docker run` |
| 各自の PC で使うサーバー（ローカル） | http://localhost:4310 | 同じ配布イメージ | 作業中のリポジトリの `.wild-thread/` のファイル（SQLite は作業用。ADR-025） | 4章のローカルの `docker run` |

公開する配布物（版の番号は3つとも同じ。ADR-019）：

| 配布物 | 置き場所 | 中身 |
|--------|---------|------|
| Docker イメージ | GitHub Container Registry の `ghcr.io/<owner>/wild-thread:<バージョン>` と `:latest` | サーバー（API、管理画面、`/overlay.js`、フォント） |
| npm パッケージ | `wild-thread@<バージョン>` | ページ上の画面（`init({ server })`） |
| 拡張機能の zip | GitHub Releases の `v<バージョン>` | `wild-thread-extension-<バージョン>.zip` |

`<owner>` は GitHub のリポジトリの持ち主。

## 2. CI/CD パイプライン

リリースは、公開するバージョンの宣言ファイル `release/version` の更新をトリガーにする（ADR-019）。CI のワークフローの中身はこの章が正。

```
[feature/fix の PR、main への push]
    │
    └── ci.yml（make lint → make test → make build → make e2e）

[release PR（release/version を更新）をマージ]
    │
    └── release.yml
          ├─ 配布物（Docker イメージ、npm、拡張機能の zip）と git タグのうち、その版がまだないものだけを作って出す
          └─ latest を release/version の版に付ける
             （release PR の revert ＝ ロールバックのときは、3つとも出ているので latest だけが前の版に戻る。
               途中で失敗して流し直したときは、出ていないものだけが出る）
```

### CI/CD ワークフロー

**ci.yml**: 全 PR と main への push：
```
make lint → make test → make build → make e2e
```
`make e2e` は、必要なコンテナを自分で起動して止める。

**release.yml**: main の `release/version` が変わったとき：
```
make build → make image → make ext-zip → （まだないものだけ）git タグ、GHCR へ push、npm publish（trusted publishing）、GitHub Release を作り zip を添付 → latest を付ける
```

ワークフローの中でも、手元と同じ `make` のターゲットとコンテナを使う。npm の公開だけは、trusted publishing に対応した npm（11.5.1 以上）が要るので、`actions/setup-node` の Node 24 の npm を使う。途中で失敗したら、ワークフローを流し直す。

## 3. 初回のセットアップ

### Step 1: GitHub のリポジトリ

- Settings → Actions → General → Workflow permissions を「Read and write」にする（タグと Release を作るため）
- `release.yml` に `permissions: { contents: write, packages: write, id-token: write }` を書く。GHCR への push は `GITHUB_TOKEN` で行うので、Secrets は要らない
- 最初に GHCR へ push したあと、パッケージの公開範囲を Public にする（使う人が `docker pull` できるように）

### Step 2: npm（最初の1回だけ手元から公開する）

npm の trusted publishing は、npm にすでにあるパッケージにしか設定できない。最初のバージョンだけ、開発のコンテナから手で公開する。

```bash
make shell
# コンテナの中で
cd packages/overlay
npx npm@11 login
npx npm@11 publish --access public
```

公開したら、npmjs.com の `wild-thread` の Settings → Trusted Publisher で、GitHub Actions のリポジトリ（`<owner>/<リポジトリ>`）とワークフロー（`release.yml`）を登録する。設定してから2日以内に、CI からの最初の公開を通す（通らないと設定が無効になる）。`packages/overlay/package.json` の `repository.url` を、登録したリポジトリと合わせる。

### Step 3: 拡張機能の ID

拡張機能の鍵を作り、公開鍵を `apps/extension/wxt.config.ts` の manifest の `key` に入れてコミットする。秘密鍵はリポジトリに入れず、パスワードマネージャーなどに保管する（Chrome ウェブストアに出すときに同じ ID を保つのに使う。ADR-007）。

```bash
openssl genrsa 2048 | openssl pkcs8 -topk8 -nocrypt -out wild-thread-extension.pem
openssl rsa -in wild-thread-extension.pem -pubout -outform DER | base64 -w0   # manifest の key
```

決まった ID を、サーバーの `EXTENSION_IDS` の既定値にする。

## 4. 自分でサーバーを立てる（使う人の手順）

### 共有

```bash
docker run -d --name wild-thread \
  -p 4310:4310 \
  -e PUBLIC_URL=https://wild-thread.example.com \
  -v wild-thread-data:/data \
  --restart unless-stopped \
  --log-opt max-size=10m --log-opt max-file=5 \
  ghcr.io/<owner>/wild-thread:<バージョン>
```

- `PUBLIC_URL` は、ブラウザからサーバーを開く URL にする。ほかの環境変数は `03_dev-setup.md` の「環境変数」
- 起動すると、マイグレーションを当てる
- ブラウザで `PUBLIC_URL` を開くと「wild-thread をはじめる」が出る（`design-spec.md` 6.8）。プロジェクトを作り、設定で「サイトの URL」を登録する
- 対象のページに `<script src="<PUBLIC_URL>/overlay.js" defer></script>` を入れるか、npm の `wild-thread` を `init({ server: "<PUBLIC_URL>" })` で読み込むか、Chrome 拡張を入れる
- 本番のページのオリジンは、レビューしたいとき以外はサイトの URL に入れない（入れなければ、組み込みが残っていても何も出ない。ADR-008）
- インターネットに出すときは、HTTPS で終端するリバースプロキシ（Caddy など）か Cloudflare Tunnel の後ろに置く。cookie に `Secure` を付けるため、`PUBLIC_URL` は `https://` にする。コンテナから見た、プロキシからの要求の送り元のアドレス（同じホストで動くプロキシから、Docker の既定のブリッジに公開したポートへつなぐなら `172.17.0.1`）を `-e TRUSTED_PROXIES=...` で渡す。渡さないと、ログインなどの IP ごとのレート制限で、全員が1つの送り元として数えられる。このとき、ポートは `-p 127.0.0.1:4310:4310` で公開する（ほかの端末から直接つながる要求も同じアドレスから来たように見え、`X-Forwarded-For` で送り元を名乗れてしまうため）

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
  ghcr.io/<owner>/wild-thread:<バージョン>
```

- `-p 127.0.0.1:4310:4310` で、その PC からだけ届くようにする（`127.0.0.1:` を外すと、ほかの端末からも届く。ADR-024）
- `--user` で、作業中のフォルダにできるファイルの持ち主を自分にする（先に `mkdir -p` でフォルダを作っておく）
- 1台の PC で複数のリポジトリを扱うときは、リポジトリごとにコンテナの名前とポートを分ける（`--name wild-thread-<リポジトリ名>`、`-p 127.0.0.1:<ポート>:4310`）。分けないと、別のリポジトリのページのコメントが、このリポジトリに書かれる。Chrome 拡張は1つのサーバーにしかつなげないので、複数のリポジトリでは script タグか npm を使う
- http://localhost:4310 を開き、「wild-thread をはじめる」でプロジェクト名と名前を入れる。ほかの人がはじめていて、pull したあとなら、名前だけを入れる
- 開発中のページ（`http://localhost:5173` など、その PC のアドレスで開くもの）に `<script src="http://localhost:4310/overlay.js" defer></script>` を入れるか、npm の `wild-thread` を `init({ server: "http://localhost:4310" })` で読み込むか、Chrome 拡張のサーバーの URL に `http://localhost:4310` を入れる
- `.wild-thread/` をコミットして push すると、ほかの人が pull したときにコメントが出る。コメントはブランチごとになり、まだコミットしていないコメントは、作業中の変更を捨てる git の操作（`git clean -fd`、`git stash -u` など）で消えるので、早めにコミットする。作業用のデータ（`.wild-thread/.local/`）は、サーバーが作る `.wild-thread/.gitignore` で外れる
- スクリーンショットを入れたくなければ、`.wild-thread/.gitignore` に `screenshots/` を足す（リポジトリのルートの `.gitignore` なら `.wild-thread/screenshots/`）
- リポジトリには、コメントのほかに、ページのパスとページの文の抜き出し、スクリーンショットが入る。公開のリポジトリなら誰でも読め、削除しても git の履歴に残る。スクリーンショットにテスト用のデータやキーが写っていないかに気をつける
- AI エージェントには、`.wild-thread/threads/` を読ませる。返信を書かせるときは、ファイルの形（`02-01_system-design-doc.md` の6章）を渡す
- 共有のサーバーに移すときは、コメント一覧の絞り込みを「すべて」「すべてのページ」にして「JSON をダウンロード」し、共有のサーバーでインポートする。スクリーンショットは移らない

## 5. リリース前チェックリスト

- [ ] CI が通っている
- [ ] スキーマを変えた場合、マイグレーションを作ってコミットしてある（`make db-generate`）。前のバージョンのデータを持ったまま起動して、マイグレーションが通ることを手元で確かめた
- [ ] 新しい環境変数がある場合、`.env.example` と `03_dev-setup.md` の「環境変数」に書いた
- [ ] 契約（`packages/contract`）を変えた場合、足すだけになっている。壊す変更ならメジャーを上げた（ADR-019）
- [ ] `make image` で作ったイメージを手元で `docker run` し、はじめる → コメント → 管理画面で見る、を通した
- [ ] `make ext-zip` で作った zip を Chrome に読み込み、ログインとコメントを通した
- [ ] `CHANGELOG.md` に変更点を書いた
- [ ] release PR に、対象のバージョン、手元で確かめたこと、ロールバックの手順を書いた

## 6. ロールバック手順

### 通常のロールバック

release PR を revert する PR をマージする。`release/version` が前のバージョンに戻り、`release.yml` が `latest` を前のバージョンに付け替える（Docker の `latest` タグ、npm の `latest`、GitHub Releases の Latest）。前のバージョンはすでに公開済みなので作り直さない。

### 手で戻すとき

```bash
# Docker イメージの latest を前のバージョンに戻す
docker buildx imagetools create -t ghcr.io/<owner>/wild-thread:latest ghcr.io/<owner>/wild-thread:<前のバージョン>

# npm の latest を前のバージョンに戻す（公開したバージョンは消さない）
npx npm@11 dist-tag add wild-thread@<前のバージョン> latest
npx npm@11 deprecate wild-thread@<問題のバージョン> "<理由>"

# GitHub Releases の Latest を前のバージョンに戻す
gh release edit v<前のバージョン> --latest
```

### 自分で立てたサーバーを戻す

上げる前に取ったバックアップ（`05_operation-runbook.md` の5章）があることを確かめてから行う。

```bash
docker stop wild-thread && docker rm wild-thread
# マイグレーションを含むバージョンから戻すときは、先にバックアップから戻す（05 の5章）
docker run ...（4章と同じ。イメージのタグを前のバージョンにする）
```

### DB マイグレーションのロールバック

drizzle-kit は戻すマイグレーションを作らない。マイグレーションを含むバージョンを戻すときは、そのバージョンに上げる前のバックアップから戻す。そのため、上げる前に必ずバックアップを取る。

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
