# wild-thread

デプロイした Web ページ（localhost、ステージング、プレビューを含む）の上で、気になる箇所を選んでコメントし、スレッドでやり取りするレビューの道具。

- レビューする人は、ブラウザでページを開き、要素やテキストを選んでコメントする
- 作った人は、管理画面のコメント一覧で未解決を確かめ、エクスポートして AI エージェントに渡すか、自分で直す
- 直したページを開くと、コメントは同じ箇所に出る。位置を復元できなかったコメントは「対象が見つからない」として残る

サーバーは自分で立てる。動き方は2つある。

- 共有：チームのメンバーや社外のクライアントにもコメントしてもらう。招待リンクとログインで使う
- ローカル：開発中のページに、各自の PC でコメントを残す。ログインはない。コメントは作業中のリポジトリの `.wild-thread/` にファイルとして保存し、git でチームと同期する

## 使い方

サーバーを立てる手順は [docs/04_deployment-procedure.md](docs/04_deployment-procedure.md) の4章。立てたら、ブラウザでサーバーの URL を開き、「wild-thread をはじめる」でプロジェクトを作る。共有では、設定でコメントを付けるページのサイトの URL を登録する（ローカルでは、その PC のアドレスで開いたページなら登録しなくてよい）。

ページにコメントを出す方法は3つある。どれも、サイトの URL に当てはまるページでだけ表示する。

### script タグ

```html
<script src="https://wild-thread.example.com/overlay.js" defer></script>
```

`src` は自分のサーバーの URL にする。

### npm パッケージ

```bash
npm install wild-thread
```

```js
import { init } from "wild-thread";

init({ server: "https://wild-thread.example.com" });
```

### Chrome 拡張

ページに組み込まずに使える（デスクトップの Chrome だけ）。入れ方は [docs/04_deployment-procedure.md](docs/04_deployment-procedure.md) の4章の「Chrome 拡張を入れる」。

## 開発

開発環境の作り方、コマンド、テストは [docs/03_dev-setup.md](docs/03_dev-setup.md)。設計の文書の一覧と読む順は [docs/README.md](docs/README.md)。

## ライセンス

MIT（[LICENSE](LICENSE)）。
