# E2E and mock-comparison container: the same toolchain as docker/dev.Dockerfile plus Chromium only (ADR-012).
# It does not build on the local dev image tag so that CI builders can build it on their own.
FROM oven/bun:1.4.5-slim AS bun

FROM node:24.24.0-bookworm-slim
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
RUN ln -s /usr/local/bin/bun /usr/local/bin/bunx \
  && mkdir -p /tmp/home && chmod 1777 /tmp/home
ENV HOME=/tmp/home \
    BUN_INSTALL_CACHE_DIR=/app/.cache/bun \
    npm_config_cache=/app/.cache/npm \
    npm_config_update_notifier=false \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
# curl runs the commands the settings show for AI agents (e2e/agent.spec.ts).
RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*
# Keep the Playwright version in sync with @playwright/test in package.json.
RUN npx -y playwright@1.66.0 install --with-deps chromium \
  && chmod -R a+rX /ms-playwright
WORKDIR /app
