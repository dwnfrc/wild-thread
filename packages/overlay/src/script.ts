// /overlay.js (ADR-008): `<script src="https://<server>/overlay.js" defer></script>`. The server is wherever this
// script was loaded from, so pages point at their own server with nothing else to set.
import { logError } from "./api";
import { start } from "./start";

const script = document.currentScript;
if (script instanceof HTMLScriptElement && script.src) start({ server: script.src });
else logError("could not tell which server overlay.js came from", script);
