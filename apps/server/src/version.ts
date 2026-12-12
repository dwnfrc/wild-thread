// The version site.check reports (ADR-019). release/version is the one declaration for all three artifacts; the import
// inlines it when bun builds dist/server.js, so the release image needs no copy of the file.
import declared from "../../../release/version" with { type: "text" };

export const serverVersion = declared.trim();
