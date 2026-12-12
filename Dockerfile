# Release image (docs/04_deployment-procedure.md): build with Node and Bun, run with Bun only.
# The build stage does not refer to the local dev image so that CI builders can build it on their own.
FROM oven/bun:1.4.5-slim AS bun

FROM node:24.24.0-bookworm-slim AS build
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY . /app
# Layout of /app: dist/server.js finds its migrations in ../drizzle (apps/server/src/index.ts), and package.json
# gives `docker exec wild-thread bun run backup` (docs/05_operation-runbook.md, section 5).
RUN bun install --frozen-lockfile \
  && bun build apps/server/src/index.ts --target bun --outfile /out/dist/server.js \
  && bun build apps/server/src/backup.ts --target bun --outfile /out/dist/backup.js \
  && cp -r apps/server/drizzle /out/drizzle \
  && printf '%s\n' '{ "private": true, "scripts": { "backup": "bun dist/backup.js" } }' > /out/package.json

FROM oven/bun:1.4.5-slim
WORKDIR /app
COPY --from=build /out/ ./
ENV PORT=4310 \
    DATA_DIR=/data \
    NODE_ENV=production
RUN mkdir -p /data && chown bun:bun /data
USER bun
VOLUME /data
EXPOSE 4310
# Call localhost so that the local mode's Host check accepts it (02-01, section 11).
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD ["bun", "-e", "fetch(`http://localhost:${process.env.PORT ?? 4310}/healthz`).then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["bun", "dist/server.js"]
