# Developer Guide

This repository contains **KrautControl** (`kraut_control`), a brand-agnostic
Home Assistant custom integration for automated indoor growboxes, drying tents,
and controlled-environment horticulture.

## Architecture and Backlogs

Developer documentation under `docs/dev/` is organized into living reference
docs, temporary active plans under `plans/`, and compact completion logs under
`archive/`:

- [Architecture Decision Records (ADRs)](./ADRS.md) — durable architectural
  decisions (`ADR-1`–`ADR-17`) and explicit non-goals
- [Control Engine Overview](./ENGINE_OVERVIEW.md) — diagram-based walkthrough
  of the tick lifecycle, `evaluate_tick`, climate/exhaust cascades, appliance
  staging, `P0`–`P4` safety stack, and command dispatch
- [UI & UX Style Guide](./UI_STYLE_GUIDE.md) — Home Assistant–first visual
  system, tokens, contrast/halo rules, card anatomy, accessibility, and review
  checklist for all Lovelace cards
- [Technical Debt, UX Defects & Control Logic Gaps](./TECHNICAL_DEBT.md) —
  living register for open architectural/tooling debt (`TD-xx`), verified UX
  defects (`UX-xx`), and control-engine gaps (`CG-xx`)
- [Feature Ideas & Backlog](./IDEAS.md) — prioritized feature backlog and
  deferred post-`v1.0` subsystems
- [Active Implementation Plans](./plans/README.md) — temporary vertical-slice
  plans for complex features and `P0` safety subsystems (deleted once shipped)
- [Integration Quality Scale Assessment](./INTEGRATION_QUALITY_SCALE.md)
- [Contributing & Validation Commands](../../CONTRIBUTING.md)
- [Developer Archive](./archive/README.md) —
  [Implemented Ideas](./archive/IDEAS_ARCHIVE.md) and
  [Completed & Parked Technical Debt](./archive/TECHNICAL_DEBT_ARCHIVE.md)

## Architectural Principles

For actionable invariants, the **Change Checklist**, and exact validation
commands, see [AGENTS.md](../../AGENTS.md). The core architectural split behind
those rules is:

- **Deterministic core vs. Home Assistant glue:** All psychrometrics, sensor
  fusion, phase/substrate profiles, 5-tier priority arbitration, and irrigation
  state machines live in `engine/` as pure functions (`TickSnapshot ->
  TickResult`) so safety interlocks and multi-tent conflicts are testable
  without a running Home Assistant event loop or real clock.
- **Independent tents, modular subentries:** Each growbox is its own
  `ConfigEntry`, optional subsystems attach as `ConfigSubentries`
  (`lung_room`, `irrigation_zone`, `phase_recipe`, `curing_container`,
  `device_binding`), tent actuators are stored uniformly under
  `entry.data["device_bindings"]` (`ADR-12`), and cross-tent hardware in a
  shared room is arbitrated at the domain level.
- **Thin-JS / Fat-Python frontend with TypeScript + Lit:** Dashboard views,
  sections, and Field Guide metadata are generated and snapshot-tested in Python
  (`custom_components/kraut_control/frontend/schemas/` defines strict
  `TypedDict` WebSocket contracts compiled into
  `frontend/src/generated/ws_types.ts`, while `settings_catalog/` defines
  the declarative Settings Hub catalog), while interactive Lovelace cards and
  strategies live under `frontend/src/` in strict **TypeScript + Lit** and
  compile via `esbuild` code-splitting into a tiny eager entry module
  (`custom_components/kraut_control/frontend/bundle/kraut-control-strategy.js`)
  plus immutable, content-hashed lazy card chunks under `bundle/chunks/`.

## Developer Tooling & Common Commands

### Environment Setup

The integration targets **Python `>= 3.14.2`**, **Home Assistant `>= 2026.12.3`**
(pinned in `pyproject.toml` / `uv.lock`), and **Node.js `26`** (CI toolchain).
Install the local Python and frontend toolchains once from the repository root:

```bash
uv sync --frozen --group dev && npm ci
source .venv/bin/activate
```

### `Makefile` Targets

The root [Makefile](../../Makefile) wraps the full CI mirror and standalone
helper scripts (run `make help` for the complete list):

```bash
make sync            # regenerate all derived artifacts (ws-types, export-schema, i18n, svgs, bundle) and auto-format
make check           # parallel local CI mirror (lint/hygiene/mypy/schema/i18n/simulate || js-check/docs-lint, then test)
make check-ai        # compact low-noise make check (QUIET=1) for AI agents
make check-changed   # run only checks affected by branch and working-tree changes
make check-full      # make check plus real-Chromium Vitest Browser Mode tests
make pre-push        # fast 2-3s sanity gate before pushing (install hook with `make install-hooks`)
make ship            # validate, push, open PR, and arm GitHub auto-merge (tools/ship_pr.py)
make deploy-check    # read-only dry run comparing local files against HA (tools/deploy_ha.py)
make deploy          # install/update local integration on HA and restart Core (DEPLOY_ARGS optional)
make deploy-official # restore latest official GitHub Release on HA and restart Core
make lint            # run ruff format --check and ruff check across custom_components, tests, and tools
make hygiene         # verify CodeQL workflow presence, 40-char workflow SHA pins, and tracked executable bits
make format          # auto-format Python (Ruff) and TypeScript (Biome) files
make mypy            # run strict mypy type checking across custom_components, tests, and tools
make test            # run pytest in parallel with >= 98% statement and branch coverage gate
make frontend-build  # compile frontend/src/ (TypeScript + Lit) into code-split ESM chunks via esbuild
make js-check        # verify ws_types sync, Biome lint/format, tsc --noEmit, build:check, parallel node --check, svg-check, and Vitest V8 coverage
make docs-lint       # run pinned local markdownlint-cli2 on all tracked Markdown files
make test-browser    # run real-Chromium Vitest Browser Mode Lit component tests
make ws-types        # regenerate frontend/src/generated/ws_types.ts from custom_components/kraut_control/frontend/schemas/ (`ws-types-check` to verify)
make export-schema   # regenerate docs/schemas/grow-report.v1.schema.json from runs/export_schema.py (`export-schema-check` to verify)
make i18n-sync       # sync translations/en.json & frontend/src/generated/i18n/*.ts from strings.json/locale/*.json and validate parity
make i18n-check      # verify translations, Hassfest rules, locale parity, and generated/i18n/*.ts without writing
make svg-gen         # regenerate docs/images/guide/*.svg and README architecture SVGs from frontend/src/cards/field_guide/svgs.ts (`svg-check` to verify)
make brand-assets    # regenerate brand SVGs (docs/images/brand/) and banner/HA brand PNGs (tools/generate_brand_assets.py)
make simulate        # run the standalone 24h coupled Growbox + Lung-Room physics simulator
make screenshots     # regenerate README light/dark screenshots using .venv-screenshots
```

- **Frontend Toolchain & CI ([.github/workflows/ci.yml](../../.github/workflows/ci.yml), `package.json`, `tsconfig.json`, `biome.json`, `vitest.config.ts`, `frontend/build.mjs`):**
  Install once with `npm ci`. Run `npm run format:check` (Biome),
  `npm run typecheck` (`tsc --noEmit`), `npm run build` (`esbuild` code-splitting),
  `npm run test:cov` (Vitest + `happy-dom` + V8 coverage gate), and
  `npm run test:browser` (real-Chromium Vitest Browser Mode via Playwright).
  GitHub Actions runs path-filtered jobs (`changes`, `hassfest`, `marketplace`,
  `ruff`, `frontend-js`, `frontend-browser`, and `pytest`) behind a single
  required `CI Gate` check — verifying repo hygiene, Hassfest/Marketplace
  rules, Ruff, strict `mypy`, `ws_types.ts` / `grow-report.v1.schema.json` /
  `generated/i18n/*.ts` / SVG sync, Biome lint/format, `tsc`, byte-for-byte
  bundle parity (`node frontend/build.mjs --check`), Vitest V8 + Chromium
  browser suites, Markdown lint, a 24h `simulate_climate` smoke test, and the
  `>= 98%` Python coverage gate (with a fast `test_field_guide.py` +
  `test_strings.py` path for docs-only PRs).
- **Change Classifier & Repo Hygiene ([tools/check_changed.py](../../tools/check_changed.py)):**
  Single source of truth for both `make check-changed` (selective local checks
  for branch + working-tree diffs) and CI path filtering (`--github-output`,
  including a non-blocking screenshot-staleness hint when UI/locale files
  change without updating `docs/images/screenshots/`). Also implements
  `make hygiene` (`--hygiene`).
- **PR Shipping Helper ([tools/ship_pr.py](../../tools/ship_pr.py)):**
  Drives `make ship` on topic branches (refuses `main`), supporting `--sync`,
  `--full` (`make check-full`), `--skip-check`, `--commit MSG`, `--title` /
  `--body`, `--no-auto-merge`, and `--dry-run`.
- **Home Assistant Deploy CLI ([tools/deploy_ha.py](../../tools/deploy_ha.py)):**
  Installs, updates, rolls back, or restores the latest official GitHub Release
  on a Home Assistant instance using local gitignored `.env` credentials (copy
  [`.env.example`](../../.env.example) to `.env`, or share a file via
  `--env-file /path/to/.env`). Defaults to a read-only dry run (`make
  deploy-check`); supports OpenSSH piped `.tar.gz` atomic swaps and mounted
  local directories (`--transport local --config-dir ...`), pre-deploy backups
  in `tmp/ha-backups/` (`--rollback`), opt-in automation blueprint syncing
  (`--blueprints`), offline packaging (`--offline`) and Git-tag fallback
  (`--release --release-source git`), and HA API config check / restart / log
  verification (`--restart`). Pass extra flags through Make via `DEPLOY_ARGS`
  (for example `make deploy DEPLOY_ARGS="--build --blueprints --yes"`).
- **Climate Simulator ([tools/simulate_climate.py](../../tools/simulate_climate.py)):**
  Exercises the pure `engine/` closed-loop against coupled tent and lung-room
  thermodynamics without Home Assistant (`python -m tools.simulate_climate
  --phase late_flower --hours 48`).
- **Handbook & Architecture SVG Generator ([tools/generate_guide_svgs.mjs](../../tools/generate_guide_svgs.mjs)):**
  Renders the static handbook overview sheets in
  [docs/images/guide/](../images/guide) (chapters `00–10`) from
  `frontend/src/cards/field_guide/svgs.ts` as well as the light/dark README
  architecture diagrams (`docs/images/how-it-works-{light,dark}.svg`). CI
  verifies that all generated SVGs stay in sync.
- **Frontend Unit & Browser Tests ([frontend/tests/](../../frontend/tests)):**
  Modular, Biome-checked, `tsc`-typechecked Vitest + `happy-dom` suite with a
  V8 coverage gate covering Field Guide physics calculators, SVG builders, real
  Lit Shadow-DOM rendering, lazy card wrappers, WebSocket push subscriptions,
  XSS auto-escaping, and Lovelace strategies (`npm run test:cov`), complemented
  by real-Chromium layout/container-query/SVG tests under
  `frontend/tests/browser/` (`npm run test:browser`).

## Automated Demo & README Screenshots

Because the default `dev` dependency group intentionally omits
`home-assistant-frontend` and browser automation dependencies, README
screenshots are generated from a real local Home Assistant instance in an
isolated `.venv-screenshots` environment (or via `uv sync --group screenshots`)
without Docker.

### One-Time Setup

```bash
python3 -m venv .venv-screenshots
.venv-screenshots/bin/pip install "homeassistant==2026.12.3" home-assistant-frontend pillow playwright time-machine
.venv-screenshots/bin/playwright install chromium
```

### Regenerating Screenshots

Run the generator from the repository root (regenerates all 38 light/dark WebPs):

```bash
make screenshots
# or invoke directly with optional flags:
.venv-screenshots/bin/python -m tools.capture_screenshots
```

Optional CLI flags for tuning or fast local iteration:

- `--workers N`: parallel Playwright pages per theme (default `3`, clamped to
  `1..6`; use `1` on small CI runners).
- `--theme {both,light,dark}`: restrict capture to a single theme (default
  `both`).
- `--only PATTERN`: capture only matching screenshot base names (glob or
  substring, repeatable or comma-separated, e.g.
  `--only dashboard-tent --only 'field-guide-*'`).
- `--optimize-only`: run parallel lossless WebP re-optimization and dark-mode
  framing audit on existing files without starting Home Assistant.

What the workflow does:

1. Resets runtime state inside [tools/demo_config/](../../tools/demo_config),
   symlinks `custom_components/kraut_control` so the live repository code is
   loaded, and copies the offline `demo_ai_task` fixture.
2. Starts Home Assistant locally on `127.0.0.1:18123` (anchored to a fixed
   daytime timestamp via `time-machine` for deterministic charts and light-cycle
   markers) using the template/input mock entities in
   [tools/demo_config/configuration.yaml](../../tools/demo_config/configuration.yaml).
3. Completes onboarding and creates two demo growboxes (*Flower Tent 1* and
   *Drying Tent 60/60*), a *Lung Room* subentry, an *Irrigation Zone* subentry
   with reservoir sensors, and two *Curing container* subentries via the Home
   Assistant REST flow APIs, then seeds realistic multi-phase journal history,
   `60/60` drying equilibrium progress, and 24-hour Recorder sparklines.
4. Captures 19 content-fitted views in **both** light and dark themes (`38`
   `*-light.webp` / `*-dark.webp` files across dashboard, subview, Settings Hub,
   Field Guide, and setup screens) into
   [docs/images/screenshots/](../images/screenshots) via Playwright — measuring
   true rendered Shadow-DOM bounds to avoid clipped cards or excess empty bottom
   margins — and encodes them offline strictly **losslessly in full RGB WebP**
   (`lossless=True`, `quality=90`, `method=6`) without palette quantization:
   `dashboard-overview`, `dashboard-tent`, `dashboard-camera`,
   `dashboard-irrigation`, `dashboard-drying`, `dashboard-lung-room`,
   `dashboard-settings`, `subview-devices`, `subview-journal`,
   `field-guide-diagnostics`, `field-guide-calculators`, `field-guide-targets`,
   `field-guide-handbook`, `field-guide-setup`, `field-guide-ai-check`,
   `integration-overview`, `device-growbox`, `device-irrigation-zone`, and
   `setup-step1`.

All Home Assistant runtime files generated inside `tools/demo_config/` (such
as `.storage/`, `home-assistant_v2.db`, and logs) are git-ignored.
