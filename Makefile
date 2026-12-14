VENV ?= .venv
PYTHON := $(shell if [ -x "$(VENV)/bin/python" ]; then echo "$(VENV)/bin/python"; else command -v python3.14 || command -v python3 || echo python; fi)
RUFF := $(shell if [ -x "$(VENV)/bin/ruff" ]; then echo "$(VENV)/bin/ruff"; else echo ruff; fi)
MYPY := $(shell if [ -x "$(VENV)/bin/mypy" ]; then echo "$(VENV)/bin/mypy"; else echo mypy; fi)
PYTEST := $(shell if [ -x "$(VENV)/bin/pytest" ]; then echo "$(VENV)/bin/pytest"; else echo pytest; fi)
SCREENSHOT_PYTHON ?= .venv-screenshots/bin/python

.PHONY: help check lint format mypy pyright test frontend-build js-check docs-lint svg-gen simulate screenshots

help:
	@echo "KrautControl developer targets:"
	@echo "  make check           Run the full local CI mirror (lint, mypy, pyright, pytest, js-check, docs-lint)"
	@echo "  make lint            Run ruff format --check and ruff check"
	@echo "  make format          Auto-format Python files with ruff"
	@echo "  make mypy            Run strict mypy type checking"
	@echo "  make pyright         Run pinned pyright type checking across code, tests, and tools"
	@echo "  make test            Run pytest in parallel with >= 98% branch coverage gate"
	@echo "  make frontend-build  Compile frontend/src/ (TypeScript + Lit) into the single Lovelace bundle"
	@echo "  make js-check        Run tsc typecheck, bundle drift check, JS syntax checks, and Lit unit tests"
	@echo "  make docs-lint       Run pinned markdownlint-cli2 on all tracked Markdown files"
	@echo "  make svg-gen         Regenerate docs/images/guide/*.svg from frontend/src/field_guide/svgs.ts"
	@echo "  make simulate        Run the standalone 24h coupled climate simulator"
	@echo "  make screenshots     Regenerate README screenshots using .venv-screenshots"

check: lint mypy pyright js-check docs-lint test

lint:
	$(RUFF) format --check custom_components tests tools
	$(RUFF) check custom_components tests tools

format:
	$(RUFF) format custom_components tests tools
	$(RUFF) check --fix custom_components tests tools

mypy:
	$(MYPY)

pyright:
	npx --yes pyright@1.1.414 --pythonpath "$(PYTHON)" custom_components tests tools

test:
	$(PYTEST) -n auto --dist worksteal --cov --cov-report=term

frontend-build:
	node frontend/build.mjs

js-check:
	./node_modules/.bin/tsc --noEmit
	node frontend/build.mjs
	@for f in $$(find custom_components frontend tests tools -maxdepth 4 -type f \( -name '*.js' -o -name '*.mjs' \)); do node --check "$$f"; done
	node --test tests/components/kraut_control/test_field_guide_js.mjs

docs-lint:
	git ls-files -z -- '*.md' | xargs -0 npx --yes markdownlint-cli2@0.24.0

svg-gen:
	node tools/generate_guide_svgs.mjs

simulate:
	$(PYTHON) -m tools.simulate_climate

screenshots:
	$(SCREENSHOT_PYTHON) -m tools.capture_screenshots
