# Run from demo/. `make help` lists the targets.
# Written for GNU Make 3.81 (macOS) and later: a recipe that needs several commands to
# succeed together is one shell line with `set -e`; every other recipe line fails on its own.

.DEFAULT_GOAL := help

# Values that differ per machine: .env, then these defaults (see .env.example).
-include .env
DB_PORT ?= 5440
API_PORT ?= 8100
WEB_PORT ?= 4400
OTP_PORT ?= 8080
E2E_WEB_PORT ?= 14400
PLANETILER_IMAGE ?= ghcr.io/onthegomap/planetiler:0.9.2
INTEGRATION_DB_PORT ?= 5441
ADAPTERS ?= real
PLAYWRIGHT_ARGS ?= chromium
GUROBI_WLS_LICENSE ?= $(HOME)/.gurobi-wls/gurobi.lic

DB_URL = postgresql+psycopg://pricing_demo:pricing_demo@localhost:$(DB_PORT)/pricing_demo
INTEGRATION_DB_URL = postgresql+psycopg://pricing_demo:pricing_demo@localhost:$(INTEGRATION_DB_PORT)/pricing_demo
E2E = docker compose -f compose.e2e.yaml
E2E_LOG = e2e/test-results/stack.log

# The worker's optional settings, passed only when .env sets them (the worker has defaults).
WORKER_ENV = $(if $(PRICING_DEMO_DATA_DIR),PRICING_DEMO_DATA_DIR=$(PRICING_DEMO_DATA_DIR)) \
	$(if $(PRICING_DEMO_WORKER_ID),PRICING_DEMO_WORKER_ID=$(PRICING_DEMO_WORKER_ID)) \
	$(if $(PRICING_DEMO_COMPONENT_REPORT_INTERVAL_S),PRICING_DEMO_COMPONENT_REPORT_INTERVAL_S=$(PRICING_DEMO_COMPONENT_REPORT_INTERVAL_S)) \
	$(if $(PRICING_DEMO_WORKER_HEARTBEAT_INTERVAL_S),PRICING_DEMO_WORKER_HEARTBEAT_INTERVAL_S=$(PRICING_DEMO_WORKER_HEARTBEAT_INTERVAL_S)) \
	$(if $(PRICING_DEMO_SHAPE_TOOL_IMAGE),PRICING_DEMO_SHAPE_TOOL_IMAGE=$(PRICING_DEMO_SHAPE_TOOL_IMAGE)) \
	$(if $(PRICING_DEMO_OTP_GRAPH_DIR),PRICING_DEMO_OTP_GRAPH_DIR=$(PRICING_DEMO_OTP_GRAPH_DIR)) \
	$(if $(PRICING_DEMO_OTP_RETRIES),PRICING_DEMO_OTP_RETRIES=$(PRICING_DEMO_OTP_RETRIES)) \
	$(if $(PRICING_DEMO_OTP_RETRY_WAIT_S),PRICING_DEMO_OTP_RETRY_WAIT_S=$(PRICING_DEMO_OTP_RETRY_WAIT_S)) \
	$(if $(PRICING_DEMO_OTP_WORKERS),PRICING_DEMO_OTP_WORKERS=$(PRICING_DEMO_OTP_WORKERS))

# A shell ended by Ctrl-C or a termination signal runs its EXIT trap only if the signal makes
# it exit (dash does not otherwise), so every recipe that cleans up in an EXIT trap starts
# with this.
ON_SIGNAL = trap 'exit 130' INT; trap 'exit 143' TERM

.PHONY: help install check test test-model test-integration e2e contract format dev worker play-data city-data otp-graph basemap up down live-smoke

help: ## Show this list
	@awk 'BEGIN {FS = ":.*## "} /^[a-z-]+:.*## / {printf "  %-18s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

install: ## Install the API, the web app, the e2e suite and the Playwright browser (PLAYWRIGHT_ARGS= skips it)
	uv --directory api sync --locked
	npm --prefix web ci
	npm --prefix e2e ci
	@if [ -n "$(strip $(PLAYWRIGHT_ARGS))" ]; then \
		set -x; npm --prefix e2e exec -- playwright install $(PLAYWRIGHT_ARGS); \
	fi

check: ## The quality gate: formats, lint, types, layers, tests, API contract and Play bundle schema freshness, web build
	uv --directory api run ruff format --check
	uv --directory api run ruff check
	uv --directory api run mypy
	uv --directory api run lint-imports
	uv --directory api run pytest
	@set -e; \
	$(ON_SIGNAL); \
	tmp=$$(mktemp -d); trap 'rm -rf "$$tmp"' EXIT; \
	uv --directory api run python -m pricing_demo.export_openapi "$$tmp/openapi.json"; \
	npm --prefix web exec -- openapi-typescript "$$tmp/openapi.json" -o "$$tmp/schema.d.ts" > /dev/null; \
	if ! cmp -s "$$tmp/openapi.json" contracts/openapi.json \
	  || ! cmp -s "$$tmp/schema.d.ts" web/src/infrastructure/api/generated/schema.d.ts; then \
		echo "The API contract is stale: contracts/openapi.json or the web API types differ from what the API generates. Run 'make contract'." >&2; \
		exit 1; \
	fi; \
	echo "Contract is fresh."
	@set -e; \
	$(ON_SIGNAL); \
	tmp=$$(mktemp -d); trap 'rm -rf "$$tmp"' EXIT; \
	uv --directory api run python -m pricing_demo.infrastructure.play_bundle.schema "$$tmp/play-bundle.schema.json" "$$tmp/play-wrapper.json"; \
	npm --prefix web exec -- openapi-typescript "$$tmp/play-wrapper.json" --default-non-nullable false -o "$$tmp/play-bundle.d.ts" > /dev/null; \
	if ! cmp -s "$$tmp/play-bundle.schema.json" contracts/play-bundle.schema.json \
	  || ! cmp -s "$$tmp/play-bundle.d.ts" web/src/infrastructure/play/generated/play-bundle.d.ts; then \
		echo "The Play bundle schema is stale: contracts/play-bundle.schema.json or the web Play bundle types differ from what api/src/pricing_demo/domain/play_bundle.py generates. Run 'make contract'." >&2; \
		exit 1; \
	fi; \
	echo "Play bundle schema is fresh."
	npm --prefix web run check
	npm --prefix web run lint
	npm --prefix web run format:check
	npm --prefix web run test
	npm --prefix web run build
	npm --prefix e2e run typecheck
	npm --prefix e2e run lint
	npm --prefix e2e run format:check

test: ## Unit and contract tests of the API and the web app
	uv --directory api run pytest
	npm --prefix web run test

test-model: ## The characterisation tests of the pricing package (no licence, trip planner or internet)
	uv --directory api run pytest -m characterisation --no-cov

# The database is thrown away with its container, so its files are kept in memory, as the e2e
# stack's are: no commit of the suite waits for a disk.
test-integration: ## API tests against a throwaway PostgreSQL in Docker (port INTEGRATION_DB_PORT)
	@set -e; \
	$(ON_SIGNAL); \
	name=pricing-demo-integration-$$$$; \
	docker run -d --name $$name \
		-e POSTGRES_USER=pricing_demo -e POSTGRES_PASSWORD=pricing_demo -e POSTGRES_DB=pricing_demo \
		--tmpfs /var/lib/postgresql/data \
		-p 127.0.0.1:$(INTEGRATION_DB_PORT):5432 postgres:17 > /dev/null; \
	trap 'docker rm -f -v $$name > /dev/null' EXIT; \
	for attempt in $$(seq 1 60); do \
		docker exec $$name pg_isready -h 127.0.0.1 -U pricing_demo -d pricing_demo -q && break; \
		sleep 1; \
	done; \
	docker exec $$name pg_isready -h 127.0.0.1 -U pricing_demo -d pricing_demo; \
	PRICING_DEMO_TEST_DATABASE_URL=$(INTEGRATION_DB_URL) uv --directory api run pytest -m integration --no-cov

e2e: ## Build the e2e stack, run the Playwright scenarios, remove the stack (its logs stay in e2e/test-results/stack.log)
	@set -e; \
	$(ON_SIGNAL); \
	trap 'mkdir -p e2e/test-results; $(E2E) logs --no-color --timestamps > $(E2E_LOG) 2>&1 || true; $(E2E) down --volumes --remove-orphans' EXIT; \
	$(E2E) up --build --detach --wait --wait-timeout 300; \
	E2E_BASE_URL=http://localhost:$(E2E_WEB_PORT) E2E_COMPOSE="docker compose -f $(CURDIR)/compose.e2e.yaml" npm --prefix e2e test

contract: ## Regenerate contracts/openapi.json, contracts/play-bundle.schema.json and the web types of both
	uv --directory api run python -m pricing_demo.export_openapi ../contracts/openapi.json
	npm --prefix web run generate:api
	@set -e; \
	$(ON_SIGNAL); \
	tmp=$$(mktemp -d); trap 'rm -rf "$$tmp"' EXIT; \
	uv --directory api run python -m pricing_demo.infrastructure.play_bundle.schema ../contracts/play-bundle.schema.json "$$tmp/play-wrapper.json"; \
	mkdir -p web/src/infrastructure/play/generated; \
	npm --prefix web exec -- openapi-typescript "$$tmp/play-wrapper.json" --default-non-nullable false -o "$(CURDIR)/web/src/infrastructure/play/generated/play-bundle.d.ts"

format: ## Rewrite files to the formatters' output (ruff format, prettier)
	uv --directory api run ruff format
	npm --prefix web run format
	npm --prefix e2e run format

# --ignore-lock: Astro detaches itself when an AI agent runs it, which would end this recipe.
dev: ## PostgreSQL (and OpenTripPlanner if its graph exists) in Docker; API, worker and web dev server on the host; Ctrl-C stops those three
	@set -e; \
	$(ON_SIGNAL); \
	docker compose up --detach --wait db; \
	if [ -f otp/data/graph.obj ]; then \
		docker compose --profile otp up --detach otp; \
	else \
		echo "Trip planner not started: otp/data/graph.obj does not exist (see otp/README.md)."; \
	fi; \
	export PRICING_DEMO_DATABASE_URL=$(DB_URL) PRICING_DEMO_ADAPTERS=$(ADAPTERS) \
		PRICING_DEMO_OTP_URL=http://localhost:$(OTP_PORT)/otp/gtfs/v1 \
		API_PROXY_TARGET=http://localhost:$(API_PORT); \
	uv --directory api run alembic upgrade head; \
	uv --directory api run uvicorn pricing_demo.asgi:app --reload --reload-dir src --port $(API_PORT) & \
	api=$$!; \
	env $(WORKER_ENV) uv --directory api run pricing-demo-worker & \
	worker=$$!; \
	trap 'kill $$api $$worker 2> /dev/null || true' EXIT; \
	npm --prefix web run dev -- --port $(WEB_PORT) --ignore-lock

worker: ## The worker on the host (real adapters unless ADAPTERS says otherwise), for live runs; Ctrl-C stops it
	@set -e; \
	docker compose up --detach --wait db; \
	export PRICING_DEMO_DATABASE_URL=$(DB_URL) PRICING_DEMO_ADAPTERS=$(ADAPTERS) \
		PRICING_DEMO_OTP_URL=http://localhost:$(OTP_PORT)/otp/gtfs/v1; \
	uv --directory api run alembic upgrade head; \
	exec env $(WORKER_ENV) uv --directory api run pricing-demo-worker

# Progress goes to stderr, one line per day that ends, with the time since the start. With no
# worker reporting for NO_WORKER_AFTER seconds (default 60) it says so and waits on;
# NO_WORKER=stop makes it exit 4 instead. Stopped (that way, or by Ctrl-C) or ended with failed
# days (exit 3), the same command resumes: the queued runs stay queued, a finished day is not
# computed again, and only the unpriced slots of a failed day are run again.
# OUT_DIR and BUNDLE_DIR (paths from demo/) move runs.json and the bundle elsewhere: a probe is
# exported outside web/public/play/, e.g. BUNDLE_DIR=play/out/probe-bundle. The command reads
# the database only, so it takes none of the worker's settings (WORKER_ENV).
play-data: ## Create and run every day of a Play set through the running worker (SET=<set>; make worker beside it; NO_WORKER=stop exits when no worker reports for NO_WORKER_AFTER seconds; run it again to resume or to retry the failed days); writes play/out/<set>/runs.json (OUT_DIR=<folder> for another) and, when every day succeeded, the Play bundle under web/public/play/ (BUNDLE_DIR=<folder> for another; pricing-demo-worker play-export <set> writes it again)
	@set -e; \
	if [ -z "$(SET)" ]; then \
		echo "SET is not given: make play-data SET=<set>, a file name of play/sets/ without .yaml." >&2; exit 1; \
	fi; \
	docker compose up --detach --wait db; \
	export PRICING_DEMO_DATABASE_URL=$(DB_URL) PRICING_DEMO_ADAPTERS=$(ADAPTERS); \
	uv --directory api run alembic upgrade head; \
	uv --directory api run pricing-demo-worker play-data $(SET) \
		$(if $(OUT_DIR),--out-dir "$(abspath $(OUT_DIR))") \
		$(if $(BUNDLE_DIR),--bundle-dir "$(abspath $(BUNDLE_DIR))") \
		$(if $(NO_WORKER_AFTER),--no-worker-after $(NO_WORKER_AFTER)) \
		$(if $(filter stop,$(NO_WORKER)),--stop-without-worker)

city-data: ## Import the Geneva timetable, the bus legs drawn on the streets and the first bike-station snapshot as a city data set (Docker, internet)
	@set -e; \
	docker compose up --detach --wait db; \
	export PRICING_DEMO_DATABASE_URL=$(DB_URL) PRICING_DEMO_ADAPTERS=$(ADAPTERS); \
	uv --directory api run alembic upgrade head; \
	env $(WORKER_ENV) uv --directory api run pricing-demo-worker import-city-data

otp-graph: ## Build OpenTripPlanner's graph from the latest city data set (DATASET=<id> for another; Docker, the .osm.pbf in otp/data/)
	@set -e; \
	docker compose up --detach --wait db; \
	export PRICING_DEMO_DATABASE_URL=$(DB_URL) PRICING_DEMO_ADAPTERS=$(ADAPTERS); \
	uv --directory api run alembic upgrade head; \
	env $(WORKER_ENV) uv --directory api run pricing-demo-worker otp-graph $(if $(DATASET),--dataset $(DATASET))

basemap: ## Build the map's background web/public/basemap/<dataset>.pmtiles from the .osm.pbf, clipped to the data set's area (DATASET=<id>; Docker, internet, make city-data)
	@set -e; \
	files=$$(ls otp/data/*.osm.pbf 2>/dev/null || true); \
	if [ -z "$$files" ] || [ $$(echo "$$files" | wc -l) -ne 1 ]; then \
		echo "otp/data/ must hold exactly one .osm.pbf street extract (see otp/README.md)." >&2; exit 1; \
	fi; \
	docker compose up --detach --wait db; \
	export PRICING_DEMO_DATABASE_URL=$(DB_URL) PRICING_DEMO_ADAPTERS=$(ADAPTERS); \
	uv --directory api run alembic upgrade head; \
	shown=$$(env $(WORKER_ENV) uv --directory api run pricing-demo-worker basemap-bounds $(if $(DATASET),--dataset $(DATASET))); \
	set -- $$shown; \
	dataset=$$1; bounds=$$2; \
	mkdir -p web/public/basemap var/planetiler; \
	docker run --rm -v "$(CURDIR)/otp/data:/osm:ro" -v "$(CURDIR)/var/planetiler:/data" -v "$(CURDIR)/web/public/basemap:/out" $(PLANETILER_IMAGE) \
		--download --force --osm-path=/osm/$$(basename $$files) --bounds=$$bounds --output=/out/$$dataset.pmtiles; \
	echo "Wrote web/public/basemap/$$dataset.pmtiles"

up: ## The whole stack in Docker; OpenTripPlanner too when otp/data/graph.obj exists; the worker gets the Gurobi WLS licence when GUROBI_WLS_LICENSE exists
	@set -e; \
	services="db api worker web"; \
	files="-f compose.yaml"; \
	if [ -f otp/data/graph.obj ]; then \
		services="$$services otp"; \
	else \
		echo "Trip planner not started: otp/data/graph.obj does not exist (see otp/README.md)."; \
	fi; \
	if [ -f "$(GUROBI_WLS_LICENSE)" ]; then \
		files="$$files -f compose.gurobi.yaml"; \
	else \
		echo "Worker without a Gurobi licence: $(GUROBI_WLS_LICENSE) does not exist (see D-10 in docs/decisions.md)."; \
	fi; \
	GUROBI_WLS_LICENSE="$(GUROBI_WLS_LICENSE)" docker compose $$files up --build --detach --wait $$services

down: ## Stop the Docker stack; the database volume is kept
	docker compose --profile otp down --remove-orphans

live-smoke: ## Check the real package, solver and trip planner (Gurobi licence, running OpenTripPlanner)
	uv --directory api run pytest -m live --no-cov
