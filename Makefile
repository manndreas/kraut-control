VENV ?= .venv
PYTHON := $(shell if [ -x "$(VENV)/bin/python" ]; then echo "$(VENV)/bin/python"; else command -v python3.14 || command -v python3 || echo python; fi)
RUFF := $(shell if [ -x "$(VENV)/bin/ruff" ]; then echo "$(VENV)/bin/ruff"; else echo ruff; fi)
MYPY := $(shell if [ -x "$(VENV)/bin/mypy" ]; then echo "$(VENV)/bin/mypy"; else echo mypy; fi)
PYTEST := $(shell if [ -x "$(VENV)/bin/pytest" ]; then echo "$(VENV)/bin/pytest"; else echo pytest; fi)
SCREENSHOT_PYTHON ?= .venv-screenshots/bin/python

.PHONY: help check lint format mypy test frontend-build js-check test-browser docs-lint svg-gen ws-types i18n-sync simulate screenshots

help:
	@echo "KrautControl developer targets:"
	@echo "  make check           Run the full local CI mirror (lint, mypy, pytest, js-check, docs-lint)"
	@echo "  make lint            Run ruff format --check and ruff check"
	@echo "  make format          Auto-format Python files with ruff"
	@echo "  make mypy            Run strict mypy type checking across code, tests, and tools"
	@echo "  make test            Run pytest in parallel with >= 98% branch coverage gate"
	@echo "  make frontend-build  Compile frontend/src/ (TypeScript + Lit) into code-split ESM chunks"
	@echo "  make js-check        Run ws-types, Biome lint/format, tsc typecheck, bundle build, JS syntax checks, and Vitest coverage"
	@echo "  make docs-lint       Run pinned local markdownlint-cli2 on all tracked Markdown files"
	@echo "  make svg-gen         Regenerate docs/images/guide/*.svg from frontend/src/field_guide/svgs.ts"
	@echo "  make ws-types        Regenerate frontend/src/generated/ws_types.ts from frontend/schemas.py"
	@echo "  make i18n-sync       Sync translations/en.json from strings.json and validate locale parity"
	@echo "  make test-browser    Run real-Chromium Vitest Browser Mode Lit component tests"
	@echo "  make simulate        Run the standalone 24h coupled climate simulator"
	@echo "  make screenshots     Regenerate README screenshots using .venv-screenshots"

check: lint mypy js-check docs-lint test

lint:
	$(RUFF) format --check custom_components tests tools
	$(RUFF) check custom_components tests tools

format:
	$(RUFF) format custom_components tests tools
	$(RUFF) check --fix custom_components tests tools

mypy:
	$(MYPY)

test:
	$(PYTEST) -n auto --dist worksteal --cov --cov-report=term

frontend-build:
	node frontend/build.mjs

js-check:
	$(PYTHON) tools/generate_ws_types.py
	./node_modules/.bin/biome check
	./node_modules/.bin/tsc --noEmit
	node frontend/build.mjs
	@for f in $$(find custom_components frontend tests tools -maxdepth 6 -type f \( -name '*.js' -o -name '*.mjs' \)); do node --check "$$f"; done
	./node_modules/.bin/vitest run --coverage

docs-lint:
	git ls-files -z -- '*.md' | xargs -0 ./node_modules/.bin/markdownlint-cli2

svg-gen:
	node tools/generate_guide_svgs.mjs

ws-types:
	$(PYTHON) tools/generate_ws_types.py

i18n-sync:
	$(PYTHON) tools/sync_translations.py

test-browser:
	./node_modules/.bin/vitest run --config vitest.browser.config.ts

simulate:
	$(PYTHON) -m tools.simulate_climate

screenshots:
	$(SCREENSHOT_PYTHON) -m tools.capture_screenshots
