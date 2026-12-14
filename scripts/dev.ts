// Runs the dev processes started by `make dev`; when one of them exits, all of them stop.
import type { Subprocess } from "bun";

const procs: Array<{ name: string; cmd: string[] }> = [
  { name: "server", cmd: ["bun", "--watch", "apps/server/src/index.ts"] },
  { name: "admin", cmd: ["npx", "--no", "--", "vite", "apps/admin"] },
  // overlay.js is one IIFE file the server hands out (ADR-008); in development it is rebuilt on every change.
  { name: "overlay", cmd: ["npx", "--no", "--", "vite", "build", "packages/overlay", "--watch"] },
  { name: "host-site", cmd: ["bun", "--watch", "fixtures/host-site/server.ts"] },
  { name: "ui-gallery", cmd: ["npx", "--no", "--", "vite", "fixtures/ui-gallery"] },
];

async function pipe(name: string, stream: ReadableStream<Uint8Array>): Promise<void> {
  const decoder = new TextDecoder();
  let rest = "";
  for await (const chunk of stream) {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) console.log(`[${name}] ${line}`);
  }
  if (rest) console.log(`[${name}] ${rest}`);
}

const running: Subprocess[] = [];
let stopping = false;

function stopAll(code: number): void {
  if (stopping) return;
  stopping = true;
  for (const p of running) p.kill();
  process.exit(code);
}

for (const p of procs) {
  const child = Bun.spawn(p.cmd, { stdout: "pipe", stderr: "pipe" });
  running.push(child);
  void pipe(p.name, child.stdout);
  void pipe(p.name, child.stderr);
  void child.exited.then((code) => {
    console.log(`[${p.name}] exited with ${code}`);
    stopAll(code === 0 || code === null ? 1 : code);
  });
}

process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));
