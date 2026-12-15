<p align="center">
  <img src="https://raw.githubusercontent.com/dwnfrc/wild-thread/main/.github/assets/mark.svg" width="96" height="96" alt="">
</p>

<h1 align="center">wild-thread</h1>

The on-page screens of wild-thread, a review tool that leaves comments on web pages. Use this package to build the screens into your page instead of loading `/overlay.js` from the server with a script tag.

```bash
npm install wild-thread
```

```js
import { init } from "wild-thread";

init({ server: "https://wild-thread.example.com" });
```

- `server` is the URL of the wild-thread server you run.
- The screens show only on pages whose origin matches the project's site URLs (with a local server, on pages opened at this PC's addresses). Other pages show nothing, so the code can stay in a production build without showing up there.
- Calling `init` again does nothing. Outside a browser (pages rendered on the server), importing the package and calling `init` do nothing.

How to run the server: https://github.com/dwnfrc/wild-thread
