// Asking the background (messages.ts). Its answer carries `ok`, so a failure there is thrown here.
import { browser } from "wxt/browser";
import type { Answer, Message } from "./messages";

type Reply = { ok: true; value: unknown } | { ok: false; error: string };

export async function send<M extends Message>(message: M): Promise<Answer<M>> {
  const reply = (await browser.runtime.sendMessage(message)) as Reply | undefined;
  if (!reply) throw new Error("no answer from the background");
  if (!reply.ok) throw new Error(reply.error);
  return reply.value as Answer<M>;
}
