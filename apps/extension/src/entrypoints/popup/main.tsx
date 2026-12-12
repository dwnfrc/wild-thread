import { render } from "@solidjs/web";

const root = document.getElementById("root");
if (!root) throw new Error("#root がない");
render(() => <main data-testid="popup-root" />, root);
