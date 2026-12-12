// drizzle-kit (`make db-generate`, `make db-studio`) runs from the repository root, so paths are relative to it.
import { defineConfig } from "drizzle-kit";
import { databasePath, loadConfig } from "./src/config";

export default defineConfig({
  dialect: "sqlite",
  schema: "apps/server/src/db/schema.ts",
  out: "apps/server/drizzle",
  dbCredentials: { url: databasePath(loadConfig()) },
});
