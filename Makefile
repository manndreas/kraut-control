.DEFAULT_GOAL := help

VENV ?= .venv
PYTHON := $(shell if [ -x "$(VENV)/bin/python" ]; then echo "$(VENV)/bin/python"; else command -v python3.14 || command -v python3 || echo python; fi)
RUFF := $(shell if [ -x "$(VENV)/bin/ruff" ]; then echo "$(VENV)/bin/ruff"; else echo ruff; fi)
MYPY := $(shell if [ -x "$(VENV)/bin/mypy" ]; then echo "$(VENV)/bin/mypy"; else echo mypy; fi)
PYTEST := $(shell if [ -x "$(VENV)/bin/pytest" ]; then echo "$(VENV)/bin/pytest"; else echo pytest; fi)
SCREENSHOT_PYTHON ?= .venv-screenshots/bin/python
PYTEST_WORKERS ?= auto
TOOLS_COV_FAIL_UNDER ?= 0
QUIET ?= 0
FORCE ?= 0

# pyproject.toml excludes tools/demo_config (runtime HA state), so pass the tracked fixture explicitly.
PYTHON_LINT_PATHS := custom_components tests tools tools/demo_config/fixtures/demo_ai_task

ifeq ($(QUIET),1)
PYTEST_ARGS := -n $(PYTEST_WORKERS) --dist worksteal -q --no-header --tb=short --cov --cov-report=term:skip-covered
VITEST_CMD := CI=1 ./node_modules/.bin/vitest run --coverage --reporter=dot
VITEST_BROWSER_CMD := CI=1 ./node_modules/.bin/vitest run --config vitest.browser.config.ts --reporter=dot
else
PYTEST_ARGS := -n $(PYTEST_WORKERS) --dist worksteal --cov --cov-report=term
VITEST_CMD := ./node_modules/.bin/vitest run --coverage
VITEST_BROWSER_CMD := ./node_modules/.bin/vitest run --config vitest.browser.config.ts
endif

.PHONY: help \
	sync check check-ai check-changed check-full pre-push install-hooks ship \
	deploy-check deploy deploy-official \
	lint hygiene format mypy test coverage-tools frontend-build js-check test-browser docs-lint \
	svg-gen svg-check brand-assets brand-assets-check \
	ws-types ws-types-check export-schema export-schema-check i18n-sync i18n-check \
	simulate screenshots screenshots-debug

help:
	@echo "KrautControl developer targets:"
	@echo "  make sync                 Auto-format and regenerate all derived artifacts (ws-types, export-schema, i18n, svgs, bundle)"
	@echo "  make check                Run the parallel local CI mirror (lint/hygiene/mypy/schema/i18n/simulate || js-check/docs-lint, then test)"
	@echo "  make check-ai             Run make check with compact, low-noise output for AI agents (QUIET=1)"
	@echo "  make check-changed        Run only checks affected by branch and working-tree changes (CHECK_CHANGED_ARGS optional)"
	@echo "  make check-full           Run make check plus real-Chromium Vitest Browser Mode tests"
	@echo "  make pre-push             Fast 2-3s sanity gate (lint, hygiene, schema, i18n, ws-types, SVGs, Biome, bundle)"
	@echo "  make install-hooks        Install managed git pre-push hook running make pre-push (FORCE=1 to replace custom hook)"
	@echo "  make ship                 Validate, push, open PR, and arm GitHub auto-merge (SHIP_ARGS optional; see tools/ship_pr.py)"
	@echo "  make deploy-check         Read-only dry run comparing local files against HA (pass extra flags via DEPLOY_ARGS)"
	@echo "  make deploy               Install or update the local integration on HA and restart Core (DEPLOY_ARGS optional)"
	@echo "  make deploy-official      Restore the latest official GitHub Release on HA and restart Core (DEPLOY_ARGS optional)"
	@echo "  make lint                 Run ruff format --check and ruff check"
	@echo "  make hygiene              Run repository hygiene checks (CodeQL workflow, workflow SHA pins, executable bits)"
	@echo "  make format               Auto-format Python and TypeScript files"
	@echo "  make mypy                 Run strict mypy type checking across code, tests, and tools"
	@echo "  make test                 Run pytest in parallel with >= 98% branch coverage gate (PYTEST_WORKERS, TEST_ARGS optional)"
	@echo "  make coverage-tools       Run tooling test suite with separate branch coverage report for tools/ (COVERAGE_TOOLS_ARGS optional)"
	@echo "  make frontend-build       Compile frontend/src/ (TypeScript + Lit) into code-split ESM chunks"
	@echo "  make js-check             Verify ws_types, guide SVGs, Biome, tsc, bundle check, JS syntax, and Vitest coverage"
	@echo "  make test-browser         Run real-Chromium Vitest Browser Mode Lit component tests"
	@echo "  make docs-lint            Run pinned local markdownlint-cli2 on all tracked Markdown files"
	@echo "  make svg-gen              Regenerate docs/images/guide/*.svg and README architecture SVGs"
	@echo "  make svg-check            Verify generated handbook and README SVGs are in sync without writing"
	@echo "  make brand-assets         Regenerate brand SVGs (docs/images/brand/) and banner/HA brand PNGs (BRAND_ASSETS_ARGS optional)"
	@echo "  make brand-assets-check   Verify generated brand SVGs and PNGs are in sync without writing (requires rsvg-convert)"
	@echo "  make ws-types             Regenerate frontend/src/generated/ws_types.ts from frontend/schemas/"
	@echo "  make ws-types-check       Verify frontend/src/generated/ws_types.ts is in sync without writing"
	@echo "  make export-schema        Regenerate docs/schemas/grow-report.v1.schema.json from runs/export_schema.py"
	@echo "  make export-schema-check  Verify docs/schemas/grow-report.v1.schema.json is in sync without writing"
	@echo "  make i18n-sync            Sync translations/en.json & generated/i18n/*.ts and validate locale parity"
	@echo "  make i18n-check           Verify translations, Hassfest rules, locale parity, and generated/i18n/*.ts without writing"
	@echo "  make simulate             Run the standalone 24h coupled climate simulator (SIMULATE_ARGS optional)"
	@echo "  make screenshots          Regenerate README screenshots using .venv-screenshots (SCREENSHOT_ARGS optional)"
	@echo "  make screenshots-debug    Capture responsive & graded debug fixture screenshots into tmp/screenshots-debug/ (SCREENSHOT_ARGS optional)"

# Format before codegen/bundling so Biome import sorting never invalidates the built bundle.
sync: format ws-types export-schema i18n-sync svg-gen frontend-build

check:
	@set -eu; \
	py_log=""; js_log=""; pid_py=""; pid_js=""; \
	cleanup_files() { \
		if [ -n "$$py_log" ]; then rm -f -- "$$py_log"; fi; \
		if [ -n "$$js_log" ]; then rm -f -- "$$js_log"; fi; \
	}; \
	cleanup_children() { \
		if [ -n "$$pid_py" ]; then kill "$$pid_py" 2>/dev/null || true; fi; \
		if [ -n "$$pid_js" ]; then kill "$$pid_js" 2>/dev/null || true; fi; \
		wait 2>/dev/null || true; \
		cleanup_files; \
	}; \
	trap cleanup_files EXIT; \
	trap 'cleanup_children; exit 130' INT; \
	trap 'cleanup_children; exit 143' TERM; \
	trap 'cleanup_children; exit 129' HUP; \
	py_log=$$(mktemp); js_log=$$(mktemp); \
	$(MAKE) --no-print-directory QUIET="$(QUIET)" lint hygiene mypy export-schema-check i18n-check simulate >"$$py_log" 2>&1 & pid_py=$$!; \
	$(MAKE) --no-print-directory QUIET="$(QUIET)" js-check docs-lint >"$$js_log" 2>&1 & pid_js=$$!; \
	rc_py=0; rc_js=0; \
	wait "$$pid_py" || rc_py=$$?; pid_py=""; \
	wait "$$pid_js" || rc_js=$$?; pid_js=""; \
	if [ "$(QUIET)" = "1" ]; then \
		if [ "$$rc_py" -ne 0 ]; then echo "=== Python static checks FAILED ==="; cat -- "$$py_log"; else echo "OK: lint, hygiene, mypy, export-schema-check, i18n-check, simulate"; fi; \
		if [ "$$rc_js" -ne 0 ]; then echo "=== Frontend/Docs checks FAILED ==="; cat -- "$$js_log"; else echo "OK: js-check, docs-lint"; fi; \
	else \
		cat -- "$$py_log"; cat -- "$$js_log"; \
	fi; \
	if [ "$$rc_py" -ne 0 ]; then exit "$$rc_py"; fi; \
	if [ "$$rc_js" -ne 0 ]; then exit "$$rc_js"; fi
	@$(MAKE) --no-print-directory QUIET="$(QUIET)" PYTEST_WORKERS="$(PYTEST_WORKERS)" test

check-ai:
	@$(MAKE) --no-print-directory QUIET=1 check

check-changed:
	$(PYTHON) -m tools.check_changed $(CHECK_CHANGED_ARGS)

check-full: check test-browser

pre-push: lint hygiene export-schema-check i18n-check ws-types-check svg-check
	./node_modules/.bin/biome check
	node frontend/build.mjs --check

install-hooks:
	@set -eu; \
	hook=$$(git rev-parse --git-path hooks/pre-push); \
	case "$$hook" in -*) hook="./$$hook" ;; esac; \
	hook_dir=$$(dirname -- "$$hook"); \
	if [ -L "$$hook" ]; then \
		echo "ERROR: $$hook is a symlink; refusing to overwrite." >&2; \
		exit 1; \
	fi; \
	if [ -e "$$hook" ] && [ ! -f "$$hook" ]; then \
		echo "ERROR: $$hook is not a regular file; refusing to overwrite." >&2; \
		exit 1; \
	fi; \
	if [ -f "$$hook" ] && [ "$(FORCE)" != "1" ]; then \
		if ! grep -Fq -e "Managed by KrautControl" -- "$$hook" 2>/dev/null \
			&& ! printf '#!/usr/bin/env bash\nset -euo pipefail\nmake pre-push\n' | cmp -s -- - "$$hook" 2>/dev/null; then \
			echo "ERROR: Existing custom hook at $$hook; refusing to overwrite (pass FORCE=1 to replace)." >&2; \
			exit 1; \
		fi; \
	fi; \
	mkdir -p -- "$$hook_dir"; \
	tmp=""; \
	trap 'if [ -n "$$tmp" ]; then rm -f -- "$$tmp"; fi' EXIT; \
	trap 'if [ -n "$$tmp" ]; then rm -f -- "$$tmp"; fi; exit 130' INT; \
	trap 'if [ -n "$$tmp" ]; then rm -f -- "$$tmp"; fi; exit 143' TERM; \
	trap 'if [ -n "$$tmp" ]; then rm -f -- "$$tmp"; fi; exit 129' HUP; \
	tmp=$$(mktemp "$$hook_dir/.pre-push.XXXXXX"); \
	printf '#!/usr/bin/env bash\n# Managed by KrautControl (make install-hooks)\nset -euo pipefail\nexec make pre-push\n' > "$$tmp"; \
	chmod -- 0755 "$$tmp"; \
	mv -f -- "$$tmp" "$$hook"; \
	tmp=""; \
	echo "Installed $$hook (runs make pre-push)."

ship:
	$(PYTHON) -m tools.ship_pr $(SHIP_ARGS)

deploy-check:
	$(PYTHON) -m tools.deploy_ha $(DEPLOY_ARGS)

deploy:
	$(PYTHON) -m tools.deploy_ha --apply --restart $(DEPLOY_ARGS)

deploy-official:
	$(PYTHON) -m tools.deploy_ha --release --apply --restart $(DEPLOY_ARGS)

lint:
	$(RUFF) format --check $(PYTHON_LINT_PATHS)
	$(RUFF) check $(PYTHON_LINT_PATHS)

hygiene:
	$(PYTHON) -m tools.check_changed --hygiene

format:
	$(RUFF) format $(PYTHON_LINT_PATHS)
	$(RUFF) check --fix $(PYTHON_LINT_PATHS)
	./node_modules/.bin/biome check --write

mypy:
	$(MYPY)

test:
	$(PYTEST) $(PYTEST_ARGS) $(TEST_ARGS)

coverage-tools:
	$(PYTEST) -n $(PYTEST_WORKERS) --dist worksteal tests/tooling/ \
		--cov=tools --cov-branch --cov-report=term-missing:skip-covered \
		--cov-fail-under=$(TOOLS_COV_FAIL_UNDER) $(COVERAGE_TOOLS_ARGS)

frontend-build:
	node frontend/build.mjs

js-check: ws-types-check svg-check
	./node_modules/.bin/biome check
	./node_modules/.bin/tsc --noEmit
	node frontend/build.mjs --check
	npm run --silent check:js-syntax
	$(VITEST_CMD)

test-browser:
	$(VITEST_BROWSER_CMD)

docs-lint:
	npm run --silent lint:md

svg-gen:
	node tools/generate_guide_svgs.mjs

svg-check:
	node tools/generate_guide_svgs.mjs --check

brand-assets:
	$(PYTHON) tools/generate_brand_assets.py $(BRAND_ASSETS_ARGS)

# Kept standalone (not wired into pre-push/check): requires external rsvg-convert
# and macOS Avenir Next/Menlo font metrics for byte-identical PNG verification.
brand-assets-check:
	$(PYTHON) tools/generate_brand_assets.py --check $(BRAND_ASSETS_ARGS)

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

simulate:
	$(PYTHON) -m tools.simulate_climate $(SIMULATE_ARGS)

screenshots:
	$(SCREENSHOT_PYTHON) -m tools.capture_screenshots $(SCREENSHOT_ARGS)

screenshots-debug:
	$(SCREENSHOT_PYTHON) -m tools.capture_screenshots --responsive-only --responsive-dir tmp/screenshots-debug --fixtures minimal,basic,degraded,full $(SCREENSHOT_ARGS)
