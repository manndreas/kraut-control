VENV ?= .venv
PYTHON := $(shell if [ -x "$(VENV)/bin/python" ]; then echo "$(VENV)/bin/python"; else command -v python3.14 || command -v python3 || echo python; fi)
RUFF := $(shell if [ -x "$(VENV)/bin/ruff" ]; then echo "$(VENV)/bin/ruff"; else echo ruff; fi)
MYPY := $(shell if [ -x "$(VENV)/bin/mypy" ]; then echo "$(VENV)/bin/mypy"; else echo mypy; fi)
PYTEST := $(shell if [ -x "$(VENV)/bin/pytest" ]; then echo "$(VENV)/bin/pytest"; else echo pytest; fi)
SCREENSHOT_PYTHON ?= .venv-screenshots/bin/python

.PHONY: help check check-full lint hygiene format mypy test frontend-build js-check test-browser docs-lint svg-gen svg-check brand-assets ws-types export-schema export-schema-check i18n-sync i18n-check simulate screenshots

help:
	@echo "KrautControl developer targets:"
	@echo "  make check           Run the local CI mirror (lint, hygiene, mypy, export-schema-check, i18n-check, js-check, docs-lint, simulate, test)"
	@echo "  make check-full      Run make check plus real-Chromium Vitest Browser Mode tests"
	@echo "  make lint            Run ruff format --check and ruff check"
	@echo "  make hygiene         Run repository hygiene checks (CodeQL workflow and executable bits)"
	@echo "  make format          Auto-format Python files with ruff"
	@echo "  make mypy            Run strict mypy type checking across code, tests, and tools"
	@echo "  make test            Run pytest in parallel with >= 98% branch coverage gate"
	@echo "  make frontend-build  Compile frontend/src/ (TypeScript + Lit) into code-split ESM chunks"
	@echo "  make js-check        Verify ws_types, Biome, tsc, bundle check, JS syntax, guide SVGs, and Vitest coverage"
	@echo "  make docs-lint       Run pinned local markdownlint-cli2 on all tracked Markdown files"
	@echo "  make svg-gen         Regenerate docs/images/guide/*.svg and README architecture SVGs"
	@echo "  make svg-check       Verify generated handbook and README SVGs are in sync without writing"
	@echo "  make brand-assets    Regenerate brand SVGs (docs/images/brand/) and banner/HA brand PNGs"
	@echo "  make ws-types        Regenerate frontend/src/generated/ws_types.ts from frontend/schemas.py"
	@echo "  make export-schema   Regenerate docs/schemas/grow-report.v1.schema.json from runs/export_schema.py"
	@echo "  make i18n-sync       Sync translations/en.json & generated/i18n/*.ts and validate locale parity"
	@echo "  make i18n-check      Verify translations, Hassfest rules, locale parity, and generated/i18n/*.ts without writing"
	@echo "  make test-browser    Run real-Chromium Vitest Browser Mode Lit component tests"
	@echo "  make simulate        Run the standalone 24h coupled climate simulator"
	@echo "  make screenshots     Regenerate README screenshots using .venv-screenshots"

check: lint hygiene mypy export-schema-check i18n-check js-check docs-lint simulate test

check-full: check test-browser

lint:
	$(RUFF) format --check custom_components tests tools
	$(RUFF) check custom_components tests tools

hygiene:
	$(PYTHON) -c 'import subprocess; from pathlib import Path; assert Path(".github/workflows/codeql.yml").is_file(), "CodeQL workflow is missing"; bad = [p for line in subprocess.check_output(["git", "ls-files", "-s"], text=True).splitlines() for m, _, r in [line.split(" ", 2)] for _, p in [r.split("\t", 1)] if m == "100755" and not Path(p).read_bytes().startswith(b"#!")]; assert not bad, f"Unexpected executable bit on tracked files: {bad[:10]}"'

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
	$(PYTHON) tools/generate_ws_types.py --check
	./node_modules/.bin/biome check
	./node_modules/.bin/tsc --noEmit
	node frontend/build.mjs --check
	@git ls-files -z -- '*.js' '*.mjs' | xargs -0 -P 4 -n 1 node --check
	node tools/generate_guide_svgs.mjs --check
	./node_modules/.bin/vitest run --coverage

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

export-schema:
	$(PYTHON) tools/generate_export_schema.py

export-schema-check:
	$(PYTHON) tools/generate_export_schema.py --check

i18n-sync:
	$(PYTHON) tools/sync_translations.py

i18n-check:
	$(PYTHON) tools/sync_translations.py --check

test-browser:
	./node_modules/.bin/vitest run --config vitest.browser.config.ts

simulate:
	$(PYTHON) -m tools.simulate_climate

screenshots:
	$(SCREENSHOT_PYTHON) -m tools.capture_screenshots
