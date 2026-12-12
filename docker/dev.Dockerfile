# Dev container with both Bun (server runtime, package manager, server tests) and
# Node 24 (Vite, Vitest, WXT, Playwright) (ADR-001). Versions: docs/03_dev-setup.md, section 1.
FROM oven/bun:1.4.5-slim AS bun

FROM node:24.24.0-bookworm-slim
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
RUN ln -s /usr/local/bin/bun /usr/local/bin/bunx \
  && mkdir -p /tmp/home && chmod 1777 /tmp/home
# compose runs as the host UID, so HOME must be writable by any UID and caches live inside the repository.
ENV HOME=/tmp/home \
    BUN_INSTALL_CACHE_DIR=/app/.cache/bun \
    npm_config_cache=/app/.cache/npm \
    npm_config_update_notifier=false
WORKDIR /app
