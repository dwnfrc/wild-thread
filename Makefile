# Single source of truth for dev commands (docs/03_dev-setup.md, section 8). Everything runs inside the containers.
# Node-based tools (Vite, Vitest, WXT, Biome, TypeScript, Playwright) run via npx; Bun-based ones via bun (ADR-001).

SHELL := /bin/bash
export HOST_UID := $(shell id -u)
export HOST_GID := $(shell id -g)

COMPOSE := docker compose
RUN := $(COMPOSE) run --rm --no-deps dev
E2E := $(COMPOSE) --profile e2e run --rm --no-deps e2e
# docs/03_dev-setup.md, section 8 (make dev-local).
LOCAL_ENV := WILD_THREAD_MODE=local DATA_DIR=./data-local
DRIZZLE_CONFIG := --config apps/server/drizzle.config.ts

# The dev service's own container, when it runs. One-off containers of the same service (make shell, make test) are
# left out: they run no dev servers, and counting them would skip starting the real one.
DEV_RUNNING = $$(for id in $$($(COMPOSE) ps -q --status running dev); do \
  docker inspect -f '{{index .Config.Labels "com.docker.compose.oneoff"}}' $$id; done | grep -x False)

# Start the dev container if it is not running and stop it afterwards; leave it alone when `make dev` already runs it.
define with_dev_running
	@started=; \
	trap 'if [ -n "$$started" ]; then $(COMPOSE) stop dev; fi' EXIT; \
	if [ -z "$(DEV_RUNNING)" ]; then $(COMPOSE) up -d dev && started=1; fi; \
	$(COMPOSE) exec -T dev bun scripts/wait-ready.ts && $(1)
endef

.PHONY: setup dev dev-local down shell build npm-build test e2e e2e-empty visual icons lint lint-workflows format ext-build ext-zip \
  image image-oci \
  image-check doc-lint \
  db-generate db-migrate db-seed db-seed-local db-studio db-studio-local backup

setup:
	@test -f .env || cp .env.example .env
	$(COMPOSE) build dev
	$(COMPOSE) --profile e2e build e2e
	$(RUN) bun install
	$(RUN) npx --no -- wxt prepare apps/extension
	WILD_THREAD_MODE=shared $(RUN) bun apps/server/src/db/seed.ts --if-missing
	git config core.hooksPath .githooks

dev:
	$(COMPOSE) up dev

dev-local:
	$(LOCAL_ENV) $(COMPOSE) up dev

down:
	$(COMPOSE) --profile e2e down

shell:
	$(RUN) bash

# The npm package `wild-thread` as published, in packages/overlay/npm-dist (scripts/npm-package.ts).
NPM_BUILD := npx --no -- vite build -c packages/overlay/vite.npm.config.ts \
	  && npx --no -- tsc -p packages/overlay/tsconfig.npm.json \
	  && bun scripts/npm-package.ts

build:
	$(RUN) sh -c 'npx --no -- vite build apps/admin \
	  && npx --no -- vite build packages/overlay \
	  && $(NPM_BUILD) \
	  && bun build apps/server/src/index.ts --target bun --outfile apps/server/dist/server.js \
	  && npx --no -- wxt build apps/extension'

npm-build:
	$(RUN) sh -c '$(NPM_BUILD)'

test:
	$(RUN) sh -c 'npx --no -- vitest run && bun test apps/server'

# E2E_SPEC (spec files) runs only those.
# The extension and the npm package are built first: e2e/extension.spec.ts loads apps/extension/.output/chrome-mv3,
# and the host site serves packages/overlay/npm-dist for ?embed=npm.
e2e: ext-build npm-build
	$(call with_dev_running,$(E2E) npx --no -- playwright test $(E2E_SPEC))

# The flows from はじめる (e2e/setup.spec.ts) need servers nobody has begun, one per mode (docs/03_dev-setup.md). Each gets
# an empty folder under .e2e-data/, which the e2e container sees too (the local flow puts another person's comment file
# there); the containers and the folder go afterwards. A running dev server keeps its own data, so it must be stopped.
e2e-empty:
	@if [ -n "$(DEV_RUNNING)" ]; then \
	  echo "e2e-empty: the dev server is running; stop it first (make down)" >&2; exit 1; fi
	@trap '$(COMPOSE) --profile e2e down; rm -rf .e2e-data' EXIT; \
	rm -rf .e2e-data; \
	for mode in shared local; do \
	  export WILD_THREAD_MODE=$$mode DATA_DIR=./.e2e-data/$$mode; \
	  $(COMPOSE) up -d dev && $(COMPOSE) exec -T dev bun scripts/wait-ready.ts \
	    && $(E2E) npx --no -- playwright test e2e/setup.spec.ts && $(COMPOSE) --profile e2e down || exit 1; \
	done

# VISUAL_ONLY (a comma-separated list of map.json names) is passed through to shoot only those. The extension is built
# first: the popup is shot from apps/extension/.output/chrome-mv3.
visual: ext-build
	$(call with_dev_running,$(COMPOSE) --profile e2e run --rm --no-deps -e VISUAL_ONLY e2e node scripts/visual/run.ts)

# The favicon and the extension's icons, drawn from the mark and the tokens (scripts/icons.ts). Run it after changing
# either, and commit the images. The e2e container shares the dev container's network, so that one has to run.
icons:
	$(call with_dev_running,$(COMPOSE) --profile e2e run --rm --no-deps e2e node scripts/icons.ts)

lint:
	$(RUN) sh -c 'npx --no -- biome check . \
	  && npx --no -- wxt prepare apps/extension \
	  && for d in apps/* packages/* fixtures/* scripts e2e; do \
	       if [ -f "$$d/tsconfig.json" ]; then echo "tsc $$d"; npx --no -- tsc -p "$$d" || exit 1; fi; \
	     done'

format:
	$(RUN) npx --no -- biome check --write .

# The GitHub Actions workflows, with actionlint (and the shellcheck it carries) in its own image (docs/03, section 1).
lint-workflows:
	docker run --rm -v "$(CURDIR):/repo" -w /repo rhysd/actionlint:1.7.12 -color

ext-build:
	$(RUN) npx --no -- wxt build apps/extension

ext-zip:
	$(RUN) npx --no -- wxt zip apps/extension

image:
	docker build -t wild-thread:local -f Dockerfile .

# The release image for both CPUs (linux/amd64, linux/arm64) as one OCI archive, which release.yml pushes. It needs a
# builder that outputs several platforms (the docker driver with the containerd image store, or docker-container).
image-oci:
	mkdir -p artifacts
	docker buildx build --platform linux/amd64,linux/arm64 --output type=oci,dest=artifacts/wild-thread.oci.tar -f Dockerfile .

# The release image as docs/04_deployment-procedure.md (section 4) runs it, shared and local, with no network
# (scripts/image-check.sh, e2e/image.spec.ts).
image-check: image
	$(COMPOSE) --profile e2e build e2e
	scripts/image-check.sh

doc-lint:
	scripts/doc-lint.sh --docs

db-generate:
	$(RUN) npx --no -- drizzle-kit generate $(DRIZZLE_CONFIG)

db-migrate:
	$(RUN) bun apps/server/src/db/migrate.ts

db-seed:
	WILD_THREAD_MODE=shared $(RUN) bun apps/server/src/db/seed.ts

db-seed-local:
	$(LOCAL_ENV) $(RUN) bun apps/server/src/db/seed.ts

# Studio listens inside the container, so bind it to all interfaces there and publish the port on 127.0.0.1 only.
# The URL Studio prints carries host=0.0.0.0, which the browser cannot reach; the plain URL uses 127.0.0.1.
STUDIO := $(COMPOSE) run --rm --no-deps -p 127.0.0.1:4983:4983 dev \
  npx --no -- drizzle-kit studio $(DRIZZLE_CONFIG) --host 0.0.0.0 --port 4983

db-studio:
	@echo "Open https://local.drizzle.studio once Studio is up."
	$(STUDIO)

db-studio-local:
	@echo "Open https://local.drizzle.studio once Studio is up."
	$(LOCAL_ENV) $(STUDIO)

backup:
	$(RUN) bun apps/server/src/backup.ts
