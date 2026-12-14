// Wait until the dev servers respond, before `make e2e` and `make visual`.
const targets = [
  `http://localhost:${process.env.PUBLIC_PORT ?? 4310}/healthz`,
  // Built by the dev processes after they start (scripts/dev.ts); pages show nothing until it exists.
  `http://localhost:${process.env.PUBLIC_PORT ?? 4310}/overlay.js`,
  `http://localhost:${process.env.HOST_SITE_PORT ?? 4320}/`,
];
const deadline = Date.now() + 120_000;

for (const url of targets) {
  for (;;) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (res.ok) break;
    } catch {
      // Connections fail while the servers start up; retry.
    }
    if (Date.now() > deadline) {
      console.error(`${url} が応えない`);
      process.exit(1);
    }
    await Bun.sleep(500);
  }
}
