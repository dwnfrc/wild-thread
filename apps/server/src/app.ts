import { Elysia } from "elysia";

export const app = new Elysia().get("/healthz", () => ({ ok: true }));
