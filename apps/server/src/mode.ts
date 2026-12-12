// The mode a server was set up in (ADR-024): fixed by the first set-up and checked at every start.
import { eq } from "drizzle-orm";
import type { Mode } from "./config";
import type { Db } from "./db/client";
import * as t from "./db/schema";
import { projectId } from "./rpc/threads";

/** Throws when WILD_THREAD_MODE differs from the mode the data was set up in, so that the server does not start. */
export function assertProjectMode(db: Db, mode: Mode): void {
  const row = db.select({ mode: t.project.mode }).from(t.project).where(eq(t.project.id, projectId)).get();
  if (row && row.mode !== mode) {
    throw new Error(
      `WILD_THREAD_MODE is ${mode}, but this data was set up as ${row.mode}. Start with WILD_THREAD_MODE=${row.mode}, ` +
        "or move the comments by exporting JSON and importing it into a server of the other mode",
    );
  }
}
