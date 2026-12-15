# Release image (docs/04_deployment-procedure.md): build with Node and Bun, run with Bun only. One image per CPU
# (linux/amd64 and linux/arm64, make image-oci): the build stage makes platform-free JavaScript, so it runs on the
# builder's own platform, and the last stage only copies files onto Bun's image for each platform (no RUN in it, so
# no emulation is needed). The build stage does not refer to the local dev image so that CI builders can build it.
FROM --platform=$BUILDPLATFORM oven/bun:1.4.5-slim AS bun

FROM --platform=$BUILDPLATFORM node:24.24.0-bookworm-slim AS build
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY . /app
# /out keeps the repository's layout, which the server's entry finds its files by (apps/server/src/index.ts): the
# migrations in ../drizzle, the admin in ../../admin/dist, /overlay.js in ../../../packages/overlay/dist. The fonts
# go to node_modules, where buildFonts finds them with require.resolve (ADR-009), and only those the CSS names.
RUN bun install --frozen-lockfile \
  && npx --no -- vite build apps/admin \
  && npx --no -- vite build packages/overlay \
  && bun build apps/server/src/index.ts --target bun --outfile /out/apps/server/dist/server.js \
  && bun build apps/server/src/backup.ts --target bun --outfile /out/apps/server/dist/backup.js \
  && cp -r apps/server/drizzle /out/apps/server/drizzle \
  && mkdir -p /out/apps/admin /out/packages/overlay/dist /data \
  && cp -r apps/admin/dist /out/apps/admin/dist \
  && cp packages/overlay/dist/overlay.js /out/packages/overlay/dist/overlay.js \
  && bun scripts/image-fonts.ts /out \
  && bun scripts/third-party-licenses.ts > /out/THIRD_PARTY_LICENSES.txt \
  && cp LICENSE /out/LICENSE
# `docker exec wild-thread bun run backup` (docs/05_operation-runbook.md, section 5). Bun would otherwise install a
# package it cannot find from npm while running; everything the server needs is in the image, so it never does.
RUN printf '%s\n' '{ "private": true, "scripts": { "backup": "bun --no-install apps/server/dist/backup.js" } }' \
    > /out/package.json \
  && printf '%s\n' '[install]' 'auto = "disable"' > /out/bunfig.toml

FROM oven/bun:1.4.5-slim
WORKDIR /app
COPY --from=build /out/ ./
COPY --from=build --chown=bun:bun /data /data
ENV PORT=4310 \
    DATA_DIR=/data \
    NODE_ENV=production
USER bun
VOLUME /data
EXPOSE 4310
# Call localhost so that the local mode's Host check accepts it (02-01, section 11).
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD ["bun", "--no-install", "-e", "fetch(`http://localhost:${process.env.PORT ?? 4310}/healthz`).then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["bun", "--no-install", "apps/server/dist/server.js"]
