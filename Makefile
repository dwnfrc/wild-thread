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

# Start the dev container if it is not running and stop it afterwards; leave it alone when `make dev` already runs it.
define with_dev_running
	@started=; \
	trap 'if [ -n "$$started" ]; then $(COMPOSE) stop dev; fi' EXIT; \
	if [ -z "$$($(COMPOSE) ps -q --status running dev)" ]; then $(COMPOSE) up -d dev && started=1; fi; \
	$(COMPOSE) exec -T dev bun scripts/wait-ready.ts && $(1)
endef

.PHONY: setup dev dev-local down shell build test e2e visual lint format ext-build ext-zip image doc-lint \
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

build:
	$(RUN) sh -c 'npx --no -- vite build apps/admin \
	  && npx --no -- vite build packages/overlay \
	  && bun build apps/server/src/index.ts --target bun --outfile apps/server/dist/server.js \
	  && npx --no -- wxt build apps/extension'

test:
	$(RUN) sh -c 'npx --no -- vitest run && bun test apps/server'

# E2E_SPEC (spec files) runs only those, as the empty-server flow of e2e/setup.spec.ts needs (docs/03_dev-setup.md).
# The extension is built first: e2e/extension.spec.ts loads apps/extension/.output/chrome-mv3.
e2e: ext-build
	$(call with_dev_running,$(E2E) npx --no -- playwright test $(E2E_SPEC))

# VISUAL_ONLY (a comma-separated list of map.json names) is passed through to shoot only those. The extension is built
# first: the popup is shot from apps/extension/.output/chrome-mv3.
visual: ext-build
	$(call with_dev_running,$(COMPOSE) --profile e2e run --rm --no-deps -e VISUAL_ONLY e2e node scripts/visual/run.ts)

lint:
	$(RUN) sh -c 'npx --no -- biome check . \
	  && npx --no -- wxt prepare apps/extension \
	  && for d in apps/* packages/* fixtures/* scripts e2e; do \
	       if [ -f "$$d/tsconfig.json" ]; then echo "tsc $$d"; npx --no -- tsc -p "$$d" || exit 1; fi; \
	     done'

format:
	$(RUN) npx --no -- biome check --write .

ext-build:
	$(RUN) npx --no -- wxt build apps/extension

ext-zip:
	$(RUN) npx --no -- wxt zip apps/extension

image:
	docker build -t wild-thread:local -f Dockerfile .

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
