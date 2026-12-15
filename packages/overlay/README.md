# wild-thread

Web ページの上にコメントを残すレビューの道具 wild-thread の、ページ上の画面です。サーバーの `/overlay.js` を script タグで読み込む代わりに、ページのビルドに組み込むときに使います。

```bash
npm install wild-thread
```

```js
import { init } from "wild-thread";

init({ server: "https://wild-thread.example.com" });
```

- `server` は、自分で立てた wild-thread のサーバーの URL です。
- ページのオリジンがプロジェクトのサイトの URL に当てはまるときだけ表示します（ローカルのサーバーなら、その PC のアドレスで開いたページ）。ほかのページでは何も表示しないので、組み込みが本番に残っても出ません。
- 2回目からの `init` は何もしません。ブラウザの外（サーバー側で描くページ）では、読み込んでも `init` を呼んでも何もしません。

サーバーの立て方は https://github.com/dwnfrc/wild-thread を見てください。
