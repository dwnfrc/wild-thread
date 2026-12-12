import { render } from "@solidjs/web";
import { App } from "./App";

const root = document.getElementById("root");
if (!root) throw new Error("#root がない");
render(() => <App />, root);
