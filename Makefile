# Single source of truth for dev commands (docs/03_dev-setup.md, section 8). Everything runs inside the containers.
# Node-based tools (Vite, Vitest, WXT, Biome, TypeScript, Playwright) run via npx; Bun-based ones via bun (ADR-001).

SHELL := /bin/bash
export HOST_UID := $(shell id -u)
export HOST_GID := $(shell id -g)

COMPOSE := docker compose
RUN := $(COMPOSE) run --rm --no-deps dev
E2E := $(COMPOSE) --profile e2e run --rm --no-deps e2e

# Start the dev container if it is not running and stop it afterwards; leave it alone when `make dev` already runs it.
define with_dev_running
	@started=; \
	trap 'if [ -n "$$started" ]; then $(COMPOSE) stop dev; fi' EXIT; \
	if [ -z "$$($(COMPOSE) ps -q --status running dev)" ]; then $(COMPOSE) up -d dev && started=1; fi; \
	$(COMPOSE) exec -T dev bun scripts/wait-ready.ts && $(1)
endef

.PHONY: setup dev dev-local down shell build test e2e visual lint format ext-build ext-zip image doc-lint

setup:
	@test -f .env || cp .env.example .env
	$(COMPOSE) build dev
	$(COMPOSE) --profile e2e build e2e
	$(RUN) bun install
	$(RUN) npx --no -- wxt prepare apps/extension
	git config core.hooksPath .githooks

dev:
	$(COMPOSE) up dev

dev-local:
	WILD_THREAD_MODE=local DATA_DIR=./data-local $(COMPOSE) up dev

down:
	$(COMPOSE) --profile e2e down

shell:
	$(RUN) bash

build:
	$(RUN) sh -c 'npx --no -- vite build apps/admin \
	  && bun build apps/server/src/index.ts --target bun --outfile apps/server/dist/server.js \
	  && npx --no -- wxt build apps/extension'

test:
	$(RUN) sh -c 'npx --no -- vitest run && bun test apps/server'

e2e:
	$(call with_dev_running,$(E2E) npx --no -- playwright test)

visual:
	$(call with_dev_running,$(E2E) node scripts/visual/run.ts)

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
