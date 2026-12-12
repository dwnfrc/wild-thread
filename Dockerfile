# Release image (docs/04_deployment-procedure.md): build with Node and Bun, run with Bun only.
# The build stage does not refer to the local dev image so that CI builders can build it on their own.
FROM oven/bun:1.4.5-slim AS bun

FROM node:24.24.0-bookworm-slim AS build
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY . /app
RUN bun install --frozen-lockfile \
  && bun build apps/server/src/index.ts --target bun --outfile /out/server.js

FROM oven/bun:1.4.5-slim
WORKDIR /app
COPY --from=build /out/server.js ./server.js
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
CMD ["bun", "server.js"]
