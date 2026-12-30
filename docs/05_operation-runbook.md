# Operation Runbook — wild-thread

MVP ではホスティングしないので、この手順書は、使う人が自分で立てたサーバー（`04_deployment-procedure.md` の4章。コンテナ名は `wild-thread`、データはボリューム `wild-thread-data` の `/data`）を動かし続けるためのもの。ローカルのサーバーでは、コンテナ名を `wild-thread-local`、データを作業中のフォルダの `.wild-thread/` に読み替える。手元の開発では、`make` のターゲット（`03_dev-setup.md` の8章）に読み替える。

## 1. モニタリング・ログ設計

### ログ構成

ログに出す項目は `02-01_system-design-doc.md` の11章。

| ソース | 出力先 | 保持期間 |
|--------|--------|----------|
| サーバー | 標準出力に JSON 1行（`docker logs`） | 04 の4章の `docker run` の `--log-opt`（10MB を5つまで） |
| ページ上の画面 | 対象のページのブラウザのコンソール（`[wild-thread]` で始まる） | 残らない |
| 拡張機能（content script） | 対象のページのブラウザのコンソールと、`chrome://extensions` の「エラー」（どちらも `[wild-thread]` で始まる） | コンソールは残らない。「エラー」は、「すべて削除」を押すか Chrome を終了するまで残る |
| 拡張機能（background） | `chrome://extensions` の service worker のコンソール | 残らない |

### ログレベル

| レベル | 用途 | `LOG_LEVEL=info` で出力 |
|--------|------|-----------|
| ERROR | 想定外の例外、DB のエラー、ファイルの書き込みの失敗 | ✅ |
| WARN | レート制限に当たった、ログインの失敗、許可していないオリジンからの要求、コードの期限切れ、AI エージェントのキーが使えない | ✅ |
| INFO | リクエストの概要、起動、マイグレーションの適用、位置の復元の結果 | ✅ |
| DEBUG | 入出力の中身（パスワード、トークン、コード、キーは出さない） | ❌ |

## 2. 監視ポイントとアラート

外部の監視サービスは使わない。

| 監視対象 | メトリクス | 閾値 | アラート先 |
|----------|-----------|------|-----------|
| サーバーの生死 | `/healthz`（Docker の `HEALTHCHECK`） | 3回続けて失敗 | `docker ps` の STATUS が `unhealthy` になる。Docker は `unhealthy` だけでは再起動しないので、見つけたら `docker restart wild-thread`。プロセスが落ちたときは `--restart unless-stopped` で再起動する |
| ディスク | ボリュームの空き | 1GB を切る | なし（定期メンテナンスで確かめる） |
| データの大きさ | SQLite と `screenshots/` | — | なし（定期メンテナンスで確かめる） |

## 3. よくある障害と対処法

### 対象のページに何も出ない

**症状:** 右下の印もピンも出ない。

**対処:**
1. ブラウザのコンソールに `[wild-thread]` のメッセージがあるか見る
2. 管理画面の設定の「サイトの URL」に、そのページのオリジン（スキーム、ホスト、ポート）が入っているか確かめる。`*` の当てはめ方は `design-spec.md` 6.4
3. script タグで組み込んでいる場合、`/overlay.js` が読み込めているか（ネットワークのタブ）。対象のページの CSP の `script-src` にサーバーの URL が入っているか確かめる。入れられないときは、npm パッケージか拡張機能を使う
4. 対象のページの CSP が `style-src` を絞っていると、描かずにコンソールに理由を出す（ADR-018）
5. 拡張機能の場合、拡張機能の設定に「接続中」と出ているか確かめる
6. ローカルの場合、ページをその PC のアドレス（`localhost`、`127.0.0.1`、`[::1]`）で開いているか、ファイルを直接開いて（`file://`）いないかを確かめる。管理画面のページには出ない
7. サーバーがまだ「はじめる」をしていないと出ない。管理画面を開いて、はじめる

### 「サーバーに接続できません」

**症状:** 印にエラーの色の「!」が出る。

**対処:**
1. `docker ps` でコンテナが動いているか、`curl <PUBLIC_URL>/healthz` が返るか確かめる
2. HTTPS のページから `http://` のサーバーは呼べない（混在コンテンツ）。サーバーを HTTPS にする
3. 対象のページの CSP の `connect-src` にサーバーの URL が入っているか確かめる

### ページ上からログインしても、ログインしていないままになる

**症状:** ログイン画面から元のページに戻っても、メニューに「ログイン」しか出ない。

**対処:**
1. `docker logs wild-thread` で `ORIGIN_NOT_ALLOWED` や `CODE_EXPIRED` が出ていないか見る
2. `ORIGIN_NOT_ALLOWED`：戻り先のページのオリジンがサイトの URL に入っていない。拡張機能なら、拡張機能の ID が `EXTENSION_IDS` に入っていない
3. `CODE_EXPIRED`：コードの期限（`02-01_system-design-doc.md` の7章）を過ぎた。もう一度ログインする
4. 対象のページがハッシュ（`#`）で画面を切り替える SPA の場合、ページ側のルーターがハッシュを書き換えて、コードを読む前に消していないか確かめる（ADR-021）

### だれのログインも「しばらく待ってからやり直してください」になる

**症状:** ログイン、参加、はじめるが、どの人にもレート制限の表示になる。

**対処:**
1. リバースプロキシの後ろに置いているなら、`TRUSTED_PROXIES` にプロキシのアドレスが入っているか確かめる（`03_dev-setup.md` の環境変数）。入っていないと、全員がプロキシのアドレスから来たものとして、1分10回を分け合う
2. 入っているのに当たるときは、`docker logs wild-thread` の `RATE_LIMITED` の行で、どの手続きに集中しているかを見る。1つの送り元からの試行なら、1分待つと解ける

### AI エージェントがコメントの取得や返信をできない

**症状:** 使い方の説明のコマンドが JSON のエラーを返す、または接続できない。

**対処:**
1. `AGENT_KEY_INVALID`：環境変数 `WILD_THREAD_KEY` がエージェントのシェルに渡っているか、設定の「AI エージェント」にそのキーが残っているか、別のサーバーのキーを設定していないかを確認する。キーは再表示できないので、分からなくなったら新しく発行し、古いキーを削除する
2. `LOCAL_ONLY`、`LOCAL_MODE`：ローカルのサーバーではキーを使えない。エージェントには `.wild-thread/threads/` のファイルを読ませる（`04_deployment-procedure.md` の4章）
3. `RATE_LIMITED`：返信の回数の上限（`02-01_system-design-doc.md` の7章）を超えている。1分待つ
4. エージェントがコマンドを実行しない、または毎回許可を求める：環境変数を含むコマンドは、`curl` を許可リストに入れていても、許可を求められることがある。実行のたびに許可するか、エージェントの許可設定を見直す
5. 接続できない：エージェントを動かしている環境から `curl <PUBLIC_URL>/healthz` が返るかを確認する。エージェントのサンドボックスが外への通信を止めていることもある

### AI エージェントのキーが漏れた

**症状:** キーをリポジトリに入れた、ほかの人に見せたなど。

**対処:**
1. 設定の「AI エージェント」で、そのキーを削除する。削除した時点で使えなくなり、書いた返信は残る。同じ名前のキーがあって区別できないときは、その名前のキーをすべて削除する。削除したら、漏れたキーで取得のコマンドを実行し、`AGENT_KEY_INVALID` が返ることを確認する
2. 新しいキーを発行し、エージェントの環境変数を書き換える
3. 不正に使われていないかを確認する。下の1つ目のコマンドでキーの ID を調べ、2つ目のコマンドの `agentKeyId` と照合する。身に覚えのない返信があれば、該当のスレッドを確認する（返信だけの削除はできない）

```bash
docker exec wild-thread bun -e '
  const db = new (require("bun:sqlite").Database)("/data/wild-thread.sqlite", { readonly: true });
  console.log(db.query("SELECT id, name, created_at, revoked_at FROM agent_key").all());
'
docker logs wild-thread 2>&1 | jq -c 'select(.agentKeyId != null) | {time, agentKeyId, procedure, status}'
```

### コメントの位置が復元されない

**症状:** ページを直したあと、「対象が見つからない」が増える。

**対処:**
1. 画面の構造と文言が大きく変わると、復元できないのは想定どおり（設計仕様書 1.1）。「対象が見つからないコメント」から開いて、確かめて解決する
2. 文言や余白の小さな修正でも見つからないときは、エクスポートした JSON の `anchor` と今のページを比べ、`packages/anchoring` のテストに組を足して直す（ADR-010）

### ローカルで、ほかの人のコメントが出ない

**症状:** チームのほかの人が付けたコメントが、自分のローカルに出ない。

**対処:**
1. その人がコメントのファイル（`.wild-thread/threads/`）をコミットして push したか、自分が pull したかを確かめる
2. 同じブランチにいるかを確かめる（コメントはブランチごと。ADR-025）
3. `docker logs wild-thread-local` に、取り込まないファイルの WARN（`event: "local.file_skipped"`。`path` と `reason` が付く）が出ていないか見る。git の衝突の印が残っていれば、衝突を直してコミットする。知らない `format` の WARN なら、相手と wild-thread の版をそろえる。`reason` が `cannot read` や `cannot open` なら、そのファイルかフォルダの持ち主と権限を直す（root で動かしたコンテナが作ったものなど。直るまで、そのスレッドは前の内容のまま出る）
4. ERROR の `event: "local.scan_failed"` が3秒ごとに出ていれば、取り込みそのものが止まっている。`error` を見て、`.wild-thread/threads/` の権限（コンテナから読めるか）を直す。直れば次の回から取り込む
5. ページを開き直すか、右下の印のメニューの「コメント一覧」を開く（開いている間は自動で反映しない）
6. `thread.json` のないスレッドのフォルダ（削除と返信が同時に起きたもの）や、スレッドのないスクリーンショット（WARN の `reason` が `no thread`）が残っていたら、消してコミットする

### 操作に失敗したあと、ファイルが残った（ローカル）

**症状:** ログに ERROR の `event: "local.rollback_failed"` が出ている。コメントや解決などの操作が「〜できませんでした」になったあと、`.wild-thread/` に、その操作で書いたファイルが残っている。

**対処:** ログの `paths` が、戻せなかったファイルとフォルダ。残ったファイルは形の合うファイルなので、次の取り込みでほかの人のファイルと同じように入る。その操作を残してよければ、そのままコミットする（もう一度送ると二重になるので送らない）。残したくなければ `git status` で確かめて消す（`project.json` やスクリーンショットなら `git checkout -- <パス>` で前の中身に戻す）。`error` に権限の失敗が出ていれば、`.wild-thread/` の権限も直す。

### ローカルの作業用のデータを作り直す

作業用の SQLite（`.wild-thread/.local/`）は、ファイルから作り直せる。サーバーを止め、`.wild-thread/.local/` を消して起動し、http://localhost:4310 で名前を入れてはじめる。スレッド、コメント、状態はファイルから戻る。戻らないのは、この PC のサイトの URL、位置の復元の結果、「対象が見つからない」になった日時（`lost_at`）。サイトの URL がない間は、コメント一覧の「ページで開く」が使えない。開発中のページにコメントするか、ページの一覧のパネルから管理画面のコメント一覧を開くと、そのページの URL が再び追加される。

### 作業用の SQLite をコミットしてしまった（ローカル）

**症状:** 次のどれか。
- ほかの人のブランチに切り替えたあと、自分のコメントがほかの人の名前で保存される（0.2.0 以前か、`git add -f` を使ったとき）
- `git pull`、`git merge`、`git rebase`、`git stash pop` で、`.wild-thread/.local/` のファイルがコンフリクトする
- `git switch` などが、`.wild-thread/.local/` のファイルが上書きされるというエラーになる（0.2.0 以前か、`git add -f` を使ったとき）
- `git status` に `.wild-thread/.local/` のファイルの削除が表示される。`git rebase` や `git pull --rebase` は、`You have unstaged changes` のエラーになる

0.2.0 以前のサーバーを動かしたまま `.wild-thread/` のないブランチに切り替え、そこで `.wild-thread/` をコミットすると、作業用の SQLite（`wild-thread.sqlite`）もコミットされる。ほかの人がそのブランチに切り替えると、その人の SQLite が、コミットされた SQLite に置き換わる。0.2.1 以降のサーバーは、この SQLite を使わず、起動時に削除する（ADR-025）。0.2.1 以降の SQLite（`work.sqlite`）は git の対象にならないが、`git add -f` を使うとコミットされ、同じことが起きる。

**対処:** git のコマンドは、`.wild-thread/` のあるフォルダで実行する。コメントは別のファイルにあるので失われない。`git add .wild-thread` がエラーになるブランチでは、`-f` を付けずに、リポジトリの `.gitignore` を変更して一緒にコミットする（`04_deployment-procedure.md` の4章の「ローカル」。ブランチごとに必要）。

1. 全員が 0.2.1 以降に上げる（`04_deployment-procedure.md` の4章）。上げた PC では、`wild-thread.sqlite` がコミットされたブランチに切り替えても、自分の名前で保存される
2. SQLite が残っているブランチを、全員がそれぞれの PC で調べる（ほかの人の PC にしかないブランチは表示されない）。ブランチの名前とファイルが表示されたら、そのブランチに残っている

   ```bash
   git fetch --prune
   git for-each-ref --format='%(refname:short)' refs/heads refs/remotes | grep -vE '^origin(/HEAD)?$' | while read -r b; do
     git ls-tree -r --name-only "$b" .wild-thread/.local | sed "s|^|$b: |"
   done
   ```

3. `wild-thread.sqlite` だけが残っているブランチごとに、1人が切り替えて pull し、`docker restart wild-thread-local` を実行してから、`.wild-thread/` をコミットして push する。再起動すると SQLite が削除されるので、ブランチからも削除される。自分の PC にしかないブランチでは、pull と push は不要
4. `work.sqlite` が残っているブランチでは、再起動しても削除されない。ブランチごとに、そのブランチが自分の PC にある人は全員、次のコマンドを実行する（リモートにだけあるブランチでは、1人が実行する）

   ```bash
   docker stop wild-thread-local
   git restore --staged --worktree .wild-thread/.local
   git switch <ブランチ>
   git pull
   git rm -rf --ignore-unmatch .wild-thread/.local
   git commit -m "Remove the working database of wild-thread"
   docker start wild-thread-local
   ```

   途中のコマンドは、ブランチの状態によってエラーになる（SQLite がすでに削除されている、リモートにブランチがないなど）。エラーになっても、最後まで実行する。終わったら http://localhost:4310 で名前を入力し、`git pull` のエラーが残っていれば解決して、リモートにあるブランチは push する
5. 全員が終わったら、手順2のコマンドをもう一度実行する。何も表示されなければ完了

0.2.1 以降に上げたあと、git のコマンドがエラーになったときは、次のようにする。

- `.wild-thread/.local/` のファイルがコンフリクトした: `git rm -rf .wild-thread/.local` を実行してから、マージまたは rebase を完了する。rebase では、コンフリクトするたびに実行する。`git stash pop` のときは stash が残るので、内容を確認してから `git stash drop` で削除する。今の作業用の SQLite（`work.sqlite`）は、git の対象ではないので削除されない。ただし、`git add -f` でコミットされていた場合は、一緒に削除される。コンフリクトしたファイルに、名前が `work.sqlite` で始まるものがあれば、完了したあとで `docker restart wild-thread-local` を実行し、名前を入力する（再起動するまで、コメントがほかの人の名前で保存される）
- `You have unstaged changes` と表示された: サーバーが起動時に SQLite を削除した変更が、コミットされていない。`.wild-thread/` をコミットしてから、同じコマンドをもう一度実行する。`git status` に、名前が `work.sqlite` で始まるファイルの変更が表示されたときは、コミットせずに手順4を行う

ログに WARN の `event: "local.old_database_kept"` が出ているときは、`paths` のファイルを削除できていない。使われないファイルなので、起動しているサーバーの動作には影響しないが、ブランチには残る。`error` を確認し、手作業で削除する。続けて `server.start_failed` が出てコンテナが起動しないときは、`.wild-thread/.local/` に書き込む権限がない。`.wild-thread/` の持ち主と権限を修正して、起動し直す。

ほかの人の名前で保存されたコメントは、対処のあともそのまま残る。修正する場合は、`.wild-thread/threads/` にあるコメントのファイルの `authorName` を書き換える。解決した人と未解決に戻した人の名前は、`events/` のファイルの `byName` にある。コミットされた SQLite も、git の履歴に残る。パスワードやキーは含まれないが、削除したコメントや、ほかのブランチのコメントの本文が含まれるので、公開のリポジトリでは誰でも読める。

### `.wild-thread/` のファイルが原因で git のコマンドがエラーになる（ローカル）

**症状:** `git switch`、`git merge`、`git pull` を実行すると、`untracked working tree files would be overwritten` というエラーになり、対象のファイルとして `.wild-thread/.gitignore` か `.wild-thread/project.json` が表示される。

`.wild-thread/` のないブランチでは、サーバーの起動時（PC の再起動後の自動起動を含む）に `.gitignore` が、「はじめる」のときと、設定でプロジェクト名を変更したときに `project.json` が新しく作成される。切り替え先やマージ元のブランチにも同じファイルがあると、git は上書きを避けるために処理を中止する。

**対処:** 表示されたファイルを削除して、同じコマンドをもう一度実行する。切り替え先やマージ元のブランチのファイルが使われる。今のブランチでサーバーを使い続ける場合は、削除する代わりに `.wild-thread/` をコミットする。内容が同じなら、マージしてもコンフリクトしない。

### ローカルで、ほかの PC やスマートフォンから開けない

**症状:** ローカルのサーバーを、同じネットワークの別の端末から開くと、つながらない（`127.0.0.1` にだけ公開しているため）。公開の設定を変えて届くようにしても、403 になる。ページ上の表示も出ない。

**対処:** ローカルは、その PC からの要求だけを受け付ける（ADR-024）。ほかの人や端末から使うときは、共有のサーバーを立て、ローカルのコメントをエクスポートとインポートで移す。

### 起動しない（動き方が違う）

**症状:** 起動直後にコンテナが止まり、ログに、データの動き方と `WILD_THREAD_MODE` が違うと出る。

**対処:** 共有で始めたデータは共有で、ローカルで始めたデータはローカルで起動する（ADR-024）。動き方を変えたいときは、新しいデータで起動し、エクスポートとインポートでコメントを移す。

### 起動しない（データの置き場が動き方と合わない、リンクがある）

**症状:** 起動直後にコンテナが止まり、ログの `server.start_failed` に、`DATA_DIR` が別の動き方のデータを持っている（`holds the local mode's comment files`、`holds a shared server's data`）、または `.local`、`.local/work.sqlite`、`.gitignore` のどれかがリンクだ（`symbolic link`）と出る。

**対処:** 共有のサーバーに `.wild-thread/` を、ローカルのサーバーに共有の `DATA_DIR` を渡していないかを確かめ、動き方に合う置き場で起動する（ADR-025）。`.wild-thread/` の `.local`、`.local/work.sqlite`、`.gitignore` がリンクなら、リンクを消して起動し直す（どれもサーバーが作り直す）。`.local/work.sqlite` のリンクを消したあと、`git status` に削除が表示されたら、起動する前にコミットする（コミットせずに起動すると、サーバーが作り直した SQLite が、次のコミットに含まれる）。

### 起動しない（secret が空）

**症状:** 起動直後にコンテナが止まり、ログに `DATA_DIR/secret` が空だと出る（共有だけ）。

**対処:** バックアップに `secret` があれば戻す（5章）。なければ空の `secret` を消して起動し直すと、新しい鍵ができる。ログイン中のセッションとページ上の画面のトークンはすべて切れるので、各自がログインし直す。

### マイグレーションの失敗

**症状:** 起動直後にコンテナが止まり、ログに drizzle のエラーが出る。

**対処:**
1. ログのエラーを確かめる
2. 上げる前のバージョンのイメージに戻し、上げる前のバックアップから戻す（5章、`04_deployment-procedure.md` の6章）
3. Issue に、ログと、上げる前と後のバージョンを書いて報告する

### `database is locked`

**症状:** 書き込みの API がまれに失敗し、ログに `SQLITE_BUSY` が出る。

**対処:**
1. 同じ SQLite のファイルを、別のプロセス（DB の GUI など）が書き込みで開いていないか確かめる
2. サーバーを2つ以上同じファイルで動かしていないか確かめる（1つだけにする。ADR-004）

### ディスクがいっぱい

**症状:** スクリーンショットの保存やコメントの投稿が失敗する。

**対処:**
1. `docker system df -v` でボリュームの大きさを見る
2. 古いバックアップ（`/data/backups/`）を消す
3. 解決済みで要らないスレッドを、管理画面から削除する（スクリーンショットも消える）

## 4. ログ確認方法

```bash
# 直近1時間
docker logs --since 1h wild-thread

# エラーと警告だけ（JSON 1行なので jq で絞る）
docker logs --since 24h wild-thread 2>&1 | jq -c 'select(.level == "error" or .level == "warn")'

# 画面のコンソールに出た requestId から探す
docker logs wild-thread 2>&1 | grep '<requestId>'

# 位置の復元の結果
docker logs --since 7d wild-thread 2>&1 | jq -c 'select(.event == "anchors.reported")'

# ヘルスチェックの結果
docker inspect --format '{{json .State.Health}}' wild-thread | jq
```

### KPI を数える

`01_prd.md` の5章の KPI を、`02-01_system-design-doc.md` の11章の測り方で数える。手で数えるもののほかは、次の手順で出す。

1. 位置を復元できた割合：ページを直して出した時刻（`since`）より前に付いた未解決のコメントのうち、そのあとに位置を確かめたもの（だれかがそのページを開いた）を数え、見つかった割合を出す。`since` には、直したページを出した時刻を入れる（直した中身が文言や余白の修正程度かは、出した人が決めて時刻を選ぶ）。1つのページだけを見るときは、`WHERE` に `AND page_path = '/pricing'` のように足す。

   ```bash
   docker exec wild-thread bun -e '
     const since = Date.parse("2026-12-20T10:00:00+09:00");
     const db = new (require("bun:sqlite").Database)("/data/wild-thread.sqlite", { readonly: true });
     const row = db.query("SELECT count(*) AS checked, coalesce(sum(anchor_status = \x27found\x27), 0) AS found FROM thread WHERE status = \x27open\x27 AND created_at < ?1 AND anchor_checked_at >= ?1").get(since);
     console.log({ ...row, rate: row.checked > 0 ? row.found / row.checked : null });
   '
   ```

2. 位置を復元できなかったコメントのうち、解決まで進めた割合：一度でも「対象が見つからない」になったスレッド（`lost_at` が入っている）のうち、解決したものを数える。削除したスレッドは数に入らない。

   ```bash
   docker exec wild-thread bun -e '
     const db = new (require("bun:sqlite").Database)("/data/wild-thread.sqlite", { readonly: true });
     console.log(db.query("SELECT count(*) AS lost, coalesce(sum(status = \x27resolved\x27), 0) AS resolved FROM thread WHERE lost_at IS NOT NULL").get());
   '
   ```

どちらも SQLite を読むだけで開くので、動いているサーバーを止めなくてよい。ローカルのサーバーでは、コンテナ `wild-thread-local` の、PC ごとの作業用の SQLite（`/data/.local/work.sqlite`）を読む。位置の復元の結果と `lost_at` は PC ごとに SQLite だけに置くので（02-01 の ADR-025）、その PC で開いたページの分だけを数える。

## 5. バックアップと復元

バックアップの中身と置き場所はこの章が正。データの置き場所（`DATA_DIR`）の中身は ADR-023。この章は共有のサーバーのもの。ローカルでは、コメントの正はリポジトリの中のファイル（ADR-025）で、git の履歴がバックアップになる。作業用の SQLite（`.wild-thread/.local/`）は、消えてもファイルから作り直せる。

- **中身**：SQLite の写し（`VACUUM INTO` で、書き込み中でも整った写しを取る）、`screenshots/`（スクリーンショットがなければ空のフォルダ。戻す手順が写すため）、`secret`（`BETTER_AUTH_SECRET` を環境変数で渡しているときは、ファイルがないので含まない）
- **置き場所**：`DATA_DIR/backups/<日時>/`（配布イメージでは `/data/backups/<日時>/`、開発では `data/backups/<日時>/`）。`<日時>` は UTC の `20261212T063000Z` の形。セッション、パスワードのハッシュ、`secret` を含むので、フォルダと SQLite の写しは作った人だけが読める（`docker cp` で写したあとも同じ）。ボリュームが壊れたときに備え、ボリュームの外にも写す
- **取り方**：開発は `make backup`。配布イメージは下のコマンド

```bash
# バックアップ（動かしたままでよい）
docker exec wild-thread bun run backup
mkdir -p ./wild-thread-backups
docker cp wild-thread:/data/backups/. ./wild-thread-backups/

# 復元（止めてから戻す。古い WAL のファイルが残っていると、戻した DB に古い変更が当たるので消す。
# <日時> を打ち間違えると空のフォルダがつながるので、写しがあるのを確かめてから消す。
# 写しは docker cp を打った人だけが読めるので root で読み、戻したファイルの持ち主を /data の持ち主にそろえる）
docker stop wild-thread
docker run --rm --user 0 -v wild-thread-data:/data -v "$PWD/wild-thread-backups/<日時>:/restore" --entrypoint sh \
  ghcr.io/dwnfrc/wild-thread:<バージョン> -c '
    set -e
    test -f /restore/wild-thread.sqlite
    rm -f /data/wild-thread.sqlite-wal /data/wild-thread.sqlite-shm
    cp /restore/wild-thread.sqlite /data/wild-thread.sqlite
    if [ -f /restore/secret ]; then cp /restore/secret /data/secret; fi
    rm -rf /data/screenshots
    cp -r /restore/screenshots /data/screenshots
    owner=$(stat -c %u:%g /data)
    chown -R "$owner" /data/wild-thread.sqlite /data/screenshots
    if [ -f /data/secret ]; then chown "$owner" /data/secret; fi'
docker start wild-thread
```

`secret` のファイルを使っているのに戻さないと、ログイン中のセッションがすべて切れる（データは消えない）。

バックアップのあとに削除した AI エージェントのキーは、復元すると再び使えるようになる。復元したら、設定の「AI エージェント」の一覧を確認し、不要なキーを削除する。区別できないときは、すべて削除して発行し直す。バックアップのあとに発行したキーは使えなくなるので、発行し直す。

## 6. エスカレーションフロー

1人開発で、ホスティングもしないので、通知の仕組みは置かない。使う人は GitHub の Issue で報告する。

データが壊れたとき：
1. サーバーを止める（`docker stop wild-thread`）
2. 壊れたファイルを別の場所に写して残す
3. 最新のバックアップから復元する（5章）

## 7. 定期メンテナンス

| タスク | 頻度 | 手順 |
|--------|------|------|
| バックアップ | 週1回と、バージョンを上げる前 | 5章 |
| バックアップから戻せるかの確認 | 月1回 | 別のボリュームに戻して起動し、コメント一覧が開けることを確かめる |
| 依存パッケージの更新（開発） | 月1回 | 依存を上げる → `make lint`、`make test`、`make e2e` → release PR |
| Elysia 2、oRPC 2 の正式版の確認（開発） | 月1回 | 出ていたら変更のサイクル（/draft:feature）で移し替える（ADR-002、ADR-003） |
| Kobalte の既知の不具合の確認（開発） | 月1回 | ADR-006 の Issue が直っていたら、回避を外す |
| ディスクとデータの大きさ | 月1回 | 2章、3章の「ディスクがいっぱい」 |
| 使っていないアカウントの整理 | 案件の終わりと、参加者が抜けたとき | 設定の「メンバー」から削除する。その人に渡した AI エージェントのキーも削除する |
| 使っていない AI エージェントのキーの整理 | 月1回と、案件の終わり | 設定の「AI エージェント」の最終使用を見て削除する |
