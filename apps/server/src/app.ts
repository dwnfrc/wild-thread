import { Elysia } from "elysia";
import type { Db } from "./db/client";
import type { Logger } from "./log";

export type AppDeps = { db: Db; log: Logger };

export function createApp({ db, log }: AppDeps) {
  return new Elysia().get("/healthz", ({ set }) => {
    try {
      // Reads a table, so that the check takes a read transaction on the database (locks, WAL); "select 1" alone never does.
      db.$client.query("select 1 from project limit 1").get();
      return { ok: true };
    } catch (error) {
      log.error({ event: "healthz.failed", procedure: "/healthz", status: 503, error });
      set.status = 503;
      return { ok: false };
    }
  });
}
