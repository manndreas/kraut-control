VENV ?= .venv
PYTHON := $(shell if [ -x "$(VENV)/bin/python" ]; then echo "$(VENV)/bin/python"; else command -v python3.14 || command -v python3 || echo python; fi)
RUFF := $(shell if [ -x "$(VENV)/bin/ruff" ]; then echo "$(VENV)/bin/ruff"; else echo ruff; fi)
MYPY := $(shell if [ -x "$(VENV)/bin/mypy" ]; then echo "$(VENV)/bin/mypy"; else echo mypy; fi)
PYTEST := $(shell if [ -x "$(VENV)/bin/pytest" ]; then echo "$(VENV)/bin/pytest"; else echo pytest; fi)
SCREENSHOT_PYTHON ?= .venv-screenshots/bin/python
QUIET ?= 0

ifeq ($(QUIET),1)
PYTEST_ARGS := -n auto --dist worksteal -q --no-header --tb=short --cov --cov-report=term:skip-covered
VITEST_CMD := CI=1 ./node_modules/.bin/vitest run --coverage --reporter=dot
VITEST_BROWSER_CMD := CI=1 ./node_modules/.bin/vitest run --config vitest.browser.config.ts --reporter=dot
else
PYTEST_ARGS := -n auto --dist worksteal --cov --cov-report=term
VITEST_CMD := ./node_modules/.bin/vitest run --coverage
VITEST_BROWSER_CMD := ./node_modules/.bin/vitest run --config vitest.browser.config.ts
endif

.PHONY: help sync check check-ai check-changed check-full pre-push install-hooks ship deploy-check deploy deploy-official lint hygiene format mypy test frontend-build js-check test-browser docs-lint svg-gen svg-check brand-assets ws-types ws-types-check export-schema export-schema-check i18n-sync i18n-check simulate screenshots

help:
	@echo "KrautControl developer targets:"
	@echo "  make sync            Regenerate all derived artifacts (ws-types, export-schema, i18n, svgs, bundle) and auto-format"
	@echo "  make check           Run the parallel local CI mirror (lint/hygiene/mypy/schema/i18n/simulate || js-check/docs-lint, then test)"
	@echo "  make check-ai        Run make check with compact, low-noise output for AI agents (QUIET=1)"
	@echo "  make check-changed   Run only checks affected by branch and working-tree changes"
	@echo "  make check-full      Run make check plus real-Chromium Vitest Browser Mode tests"
	@echo "  make pre-push        Fast 2-3s sanity gate (lint, hygiene, schema, i18n, ws-types, Biome, bundle, SVGs)"
	@echo "  make install-hooks   Install local .git/hooks/pre-push hook running make pre-push"
	@echo "  make ship            Validate, push, open PR, and arm GitHub auto-merge (see tools/ship_pr.py)"
	@echo "  make deploy-check    Read-only dry run comparing local files against HA (pass extra flags via DEPLOY_ARGS)"
	@echo "  make deploy          Install or update the local integration on HA and restart Core (DEPLOY_ARGS optional)"
	@echo "  make deploy-official Restore the latest official GitHub Release on HA and restart Core (DEPLOY_ARGS optional)"
	@echo "  make lint            Run ruff format --check and ruff check"
	@echo "  make hygiene         Run repository hygiene checks (CodeQL workflow and executable bits)"
	@echo "  make format          Auto-format Python and TypeScript files"
	@echo "  make mypy            Run strict mypy type checking across code, tests, and tools"
	@echo "  make test            Run pytest in parallel with >= 98% branch coverage gate"
	@echo "  make frontend-build  Compile frontend/src/ (TypeScript + Lit) into code-split ESM chunks"
	@echo "  make js-check        Verify ws_types, Biome, tsc, bundle check, JS syntax, guide SVGs, and Vitest coverage"
	@echo "  make docs-lint       Run pinned local markdownlint-cli2 on all tracked Markdown files"
	@echo "  make svg-gen         Regenerate docs/images/guide/*.svg and README architecture SVGs"
	@echo "  make svg-check       Verify generated handbook and README SVGs are in sync without writing"
	@echo "  make brand-assets    Regenerate brand SVGs (docs/images/brand/) and banner/HA brand PNGs"
	@echo "  make ws-types        Regenerate frontend/src/generated/ws_types.ts from frontend/schemas/"
	@echo "  make ws-types-check  Verify frontend/src/generated/ws_types.ts is in sync without writing"
	@echo "  make export-schema   Regenerate docs/schemas/grow-report.v1.schema.json from runs/export_schema.py"
	@echo "  make i18n-sync       Sync translations/en.json & generated/i18n/*.ts and validate locale parity"
	@echo "  make i18n-check      Verify translations, Hassfest rules, locale parity, and generated/i18n/*.ts without writing"
	@echo "  make test-browser    Run real-Chromium Vitest Browser Mode Lit component tests"
	@echo "  make simulate        Run the standalone 24h coupled climate simulator"
	@echo "  make screenshots     Regenerate README screenshots using .venv-screenshots"

sync: ws-types export-schema i18n-sync svg-gen frontend-build format

check:
	@set -e; \
	py_log=$$(mktemp); js_log=$$(mktemp); \
	trap 'rm -f "$$py_log" "$$js_log"' EXIT; \
	( $(MAKE) --no-print-directory QUIET=$(QUIET) lint hygiene mypy export-schema-check i18n-check simulate ) >"$$py_log" 2>&1 & pid_py=$$!; \
	( $(MAKE) --no-print-directory QUIET=$(QUIET) js-check docs-lint ) >"$$js_log" 2>&1 & pid_js=$$!; \
	rc_py=0; rc_js=0; \
	wait "$$pid_py" || rc_py=$$?; \
	wait "$$pid_js" || rc_js=$$?; \
	if [ "$(QUIET)" = "1" ]; then \
		if [ "$$rc_py" -ne 0 ]; then echo "=== Python static checks FAILED ==="; cat "$$py_log"; else echo "OK: lint, hygiene, mypy, export-schema-check, i18n-check, simulate"; fi; \
		if [ "$$rc_js" -ne 0 ]; then echo "=== Frontend/Docs checks FAILED ==="; cat "$$js_log"; else echo "OK: js-check, docs-lint"; fi; \
	else \
		cat "$$py_log"; cat "$$js_log"; \
	fi; \
	[ "$$rc_py" -eq 0 ] && [ "$$rc_js" -eq 0 ]
	@$(MAKE) --no-print-directory QUIET=$(QUIET) test

check-ai:
	@$(MAKE) --no-print-directory QUIET=1 check

check-changed:
	$(PYTHON) -m tools.check_changed

check-full: check test-browser

pre-push: lint hygiene export-schema-check i18n-check ws-types-check svg-check
	./node_modules/.bin/biome check
	node frontend/build.mjs --check

install-hooks:
	@mkdir -p .git/hooks
	@printf '#!/usr/bin/env bash\nset -euo pipefail\nmake pre-push\n' > .git/hooks/pre-push
	@chmod +x .git/hooks/pre-push
	@echo "Installed .git/hooks/pre-push (runs make pre-push)."

ship:
	$(PYTHON) -m tools.ship_pr

deploy-check:
	$(PYTHON) -m tools.deploy_ha $(DEPLOY_ARGS)

deploy:
	$(PYTHON) -m tools.deploy_ha --apply --restart $(DEPLOY_ARGS)

deploy-official:
	$(PYTHON) -m tools.deploy_ha --release --apply --restart $(DEPLOY_ARGS)

lint:
	$(RUFF) format --check custom_components tests tools
	$(RUFF) check custom_components tests tools

hygiene:
	$(PYTHON) -m tools.check_changed --hygiene

format:
	$(RUFF) format custom_components tests tools
	$(RUFF) check --fix custom_components tests tools
	./node_modules/.bin/biome check --write

mypy:
	$(MYPY)

test:
	$(PYTEST) $(PYTEST_ARGS)

frontend-build:
	node frontend/build.mjs

js-check: ws-types-check
	./node_modules/.bin/biome check
	./node_modules/.bin/tsc --noEmit
	node frontend/build.mjs --check
	@git ls-files -z -- '*.js' '*.mjs' | xargs -0 -P 4 -n 1 node --check
	@$(MAKE) --no-print-directory svg-check
	$(VITEST_CMD)

docs-lint:
	git ls-files -z -- '*.md' | xargs -0 ./node_modules/.bin/markdownlint-cli2

svg-gen:
	node tools/generate_guide_svgs.mjs

svg-check:
	node tools/generate_guide_svgs.mjs --check

brand-assets:
	$(PYTHON) tools/generate_brand_assets.py

ws-types:
	$(PYTHON) tools/generate_ws_types.py

ws-types-check:
	$(PYTHON) tools/generate_ws_types.py --check

export-schema:
	$(PYTHON) tools/generate_export_schema.py

export-schema-check:
	$(PYTHON) tools/generate_export_schema.py --check

i18n-sync:
	$(PYTHON) tools/sync_translations.py

i18n-check:
	$(PYTHON) tools/sync_translations.py --check

test-browser:
	$(VITEST_BROWSER_CMD)

simulate:
	$(PYTHON) -m tools.simulate_climate

screenshots:
	$(SCREENSHOT_PYTHON) -m tools.capture_screenshots
