# Developer Guide

This repository contains **KrautControl** (`kraut_control`), a brand-agnostic
Home Assistant custom integration for automated indoor growboxes, drying tents,
and controlled-environment horticulture.

## Architecture and Backlogs

Developer documentation under `docs/dev/` is organized into living reference
docs, temporary active plans under `plans/`, and compact completion logs under
`archive/`:

- [Architecture Decision Records (ADRs)](./ADRS.md) — durable architectural
  decisions (`ADR-1`–`ADR-22`) and explicit non-goals
- [Low-Level Feature Inventory](./FEATURE_INVENTORY.md) — code-verified census
  and rating matrix across all backend, frontend, dashboard, and tooling
  capabilities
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

The integration targets **Python `>= 3.14.2`** (`3.14` in CI), **Home Assistant
`>= 2026.12.3`** (dev test pin `homeassistant==2026.12.3` in `pyproject.toml` /
`uv.lock`), and **Node.js `>= 22.18.0`** (`package.json` `engines.node`,
required for native TypeScript type-stripping in Node scripts; CI runs
**Node.js `26`**). Install the local Python and frontend toolchains once from
the repository root:

```bash
uv sync --frozen --group dev && npm ci
source .venv/bin/activate
```

### `Makefile` Targets

The root [Makefile](../../Makefile) wraps the full CI mirror and standalone
helper scripts (run `make help` for the complete list):

```bash
make sync               # auto-format first (format), then regenerate derived artifacts (ws-types, export-schema, i18n-sync, svg-gen, frontend-build)
make check              # parallel local CI mirror (lint/hygiene/mypy/export-schema-check/i18n-check/simulate || js-check/docs-lint, then test)
make check-ai           # compact low-noise make check (QUIET=1) for AI agents
make check-changed      # run only checks affected by branch and working-tree changes (CHECK_CHANGED_ARGS optional)
make check-full         # make check plus real-Chromium Vitest Browser Mode tests
make pre-push           # fast 2-3s sanity gate (lint, hygiene, export-schema, i18n, ws-types, SVGs, Biome, bundle)
make install-hooks      # install managed .git/hooks/pre-push running make pre-push (FORCE=1 replaces a custom hook)
make ship               # validate, push, open PR, and arm GitHub auto-merge (tools/ship_pr.py; SHIP_ARGS optional)
make deploy-check       # read-only dry run comparing local files against HA (tools/deploy_ha.py; DEPLOY_ARGS optional)
make deploy             # install/update local integration on HA and restart Core (DEPLOY_ARGS optional)
make deploy-official    # restore latest official GitHub Release on HA and restart Core (DEPLOY_ARGS optional)
make lint               # run ruff format --check and ruff check across custom_components, tests, tools, and the tracked demo fixture
make hygiene            # verify CodeQL workflow presence, 40-char workflow/action SHA pins, and tracked executable bits
make format             # auto-format Python (Ruff) and TypeScript/JS (Biome) files
make mypy               # run strict mypy type checking across custom_components, tests, and tools
make test               # run pytest in parallel with >= 99.5% statement and branch coverage gate
make frontend-build     # compile frontend/src/ (TypeScript + Lit) into code-split ESM chunks via esbuild
make js-check           # verify ws-types-check, svg-check, Biome, tsc --noEmit, build:check, parallel node --check, and Vitest V8 coverage
make docs-lint          # run pinned local markdownlint-cli2 on all tracked Markdown files
make test-browser       # run real-Chromium Vitest Browser Mode Lit component tests
make ws-types           # regenerate frontend/src/generated/ws_types.ts from custom_components/kraut_control/frontend/schemas/ (`ws-types-check` to verify)
make export-schema      # regenerate docs/schemas/grow-report.v1.schema.json from runs/export_schema.py (`export-schema-check` to verify)
make i18n-sync          # sync translations/en.json & frontend/src/generated/i18n/*.ts from strings.json/locale/*.json and validate parity
make i18n-check         # verify translations, Hassfest rules, locale parity, and generated/i18n/*.ts without writing
make svg-gen            # regenerate docs/images/guide/*.svg and README architecture SVGs from frontend/src/cards/field_guide/ (`svg-check` to verify)
make brand-assets       # regenerate brand SVGs (docs/images/brand/) and banner/HA brand PNGs (BRAND_ASSETS_ARGS optional)
make brand-assets-check # verify generated brand SVGs and PNGs without writing (standalone; requires rsvg-convert + macOS font metrics)
make simulate           # run the standalone 24h coupled Growbox + Lung-Room physics simulator (SIMULATE_ARGS optional)
make screenshots        # regenerate README light/dark screenshots using SCREENSHOT_PYTHON (SCREENSHOT_ARGS optional)
make screenshots-debug  # capture responsive & graded debug fixture shots into tmp/screenshots-debug/ (never touches docs/; SCREENSHOT_ARGS optional)
```

`make sync` runs `format` **before** codegen and bundling so Biome import
sorting never invalidates the built bundle. Overridable Make variables include
`VENV` (default `.venv`), `SCREENSHOT_PYTHON` (default
`.venv-screenshots/bin/python`), `QUIET=1`, `FORCE=1` (for `install-hooks`),
and the CLI passthroughs `CHECK_CHANGED_ARGS`, `SHIP_ARGS`, `DEPLOY_ARGS`,
`BRAND_ASSETS_ARGS`, `SIMULATE_ARGS`, and `SCREENSHOT_ARGS`.

- **Frontend Toolchain & CI ([.github/workflows/ci.yml](../../.github/workflows/ci.yml), [.github/workflows/codeql.yml](../../.github/workflows/codeql.yml), `package.json`, `tsconfig.json`, `biome.json`, `vitest.config.ts`, `vitest.browser.config.ts`, `frontend/build.mjs`):**
  Install once with `npm ci`. Key `package.json` scripts include
  `npm run format:check` (Biome), `npm run typecheck` (`tsc --noEmit`),
  `npm run build` / `npm run build:check` (`esbuild` code-splitting and
  byte-for-byte parity), `npm run check:js-syntax` (parallel `node --check`),
  `npm run svg:gen` / `npm run svg:check` (handbook and README SVGs),
  `npm run lint:md` (`markdownlint-cli2`), `npm run test:cov` (Vitest +
  `happy-dom`), and `npm run test:browser` (real-Chromium Vitest Browser Mode
  via Playwright).
  - `biome.json` enforces the `recommended` preset with automatic import
    sorting plus strict `"error"` rules (`noNonNullAssertion` — relaxed only in
    `frontend/tests/` and four narrow client/controller overrides — alongside
    `noExplicitAny`, `noTsIgnore`, `noFocusedTests`, `noSkippedTests`, `noVar`,
    and unused-import/variable/parameter/private-member checks).
  - `tsconfig.json` targets `ES2023` (`DOM`, `DOM.Iterable`) with `strict`,
    `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`,
    `noImplicitOverride`, `allowUnreachableCode: false`,
    `allowUnusedLabels: false`, `erasableSyntaxOnly`, `verbatimModuleSyntax`,
    `noUncheckedSideEffectImports`, `isolatedModules`, and
    `useDefineForClassFields: false` (for Lit).
  - `vitest.config.ts` enforces V8 coverage thresholds of `>= 98%` statements,
    branches, functions, and lines (overall and per source directory glob) plus
    `perFile` floors (`95%` statements/functions/lines, `90%` branches).
  - GitHub Actions runs path-filtered jobs (`changes`, `hassfest`, `marketplace`
    on public repositories, `ruff`, `frontend-js`, `frontend-browser`, and
    `pytest`) behind a single required `CI Gate` (`ci-gate`) check — verifying
    repo hygiene, Hassfest/Marketplace rules, Ruff, strict `mypy`, `ws_types.ts`
    / `grow-report.v1.schema.json` / `generated/i18n/*.ts` / SVG sync, Biome
    lint/format, `tsc`, byte-for-byte bundle parity, Vitest V8 + Chromium
    browser suites, Markdown lint, a 24h `simulate_climate` smoke test, and the
    `>= 99.5%` Python coverage gate (with a fast `test_field_guide.py` +
    `test_strings.py` path for docs-only PRs). On Linux CI (`ubuntu-26.04`),
    `frontend-browser` installs pinned `fonts-liberation` and `fonts-noto-core`,
    compares rendered cards in `visual_regression.browser.test.ts` against
    committed `*-chromium-linux.png` baselines, and uploads
    `visual-regression-diffs` artifacts on failure; regenerate canonical Linux
    baselines exclusively via `.github/workflows/update-visual-baselines.yml`
    (`gh workflow run update-visual-baselines.yml --ref <branch>` — never commit
    macOS `*-darwin.png` baselines). Separately,
    `.github/workflows/codeql.yml` runs `security-extended` CodeQL analysis
    across `python`, `javascript-typescript` (ignoring compiled
    `custom_components/kraut_control/frontend/bundle` so `frontend/src/` is
    scanned directly), and `actions` on pushes/PRs to `main` and a weekly
    schedule (skipped on private forks).
- **Change Classifier & Repo Hygiene ([tools/check_changed.py](../../tools/check_changed.py)):**
  Single source of truth for both `make check-changed` (selective local checks
  for branch + working-tree diffs; pass `--base`, `--browser`, or `--quiet` via
  `CHECK_CHANGED_ARGS`) and CI path filtering (`--github-output`, including a
  non-blocking screenshot-staleness hint when UI/locale files change without
  updating `docs/images/screenshots/`). Also implements `make hygiene`
  (`--hygiene`, checking `.github/workflows/codeql.yml`, 40-char commit SHA pins
  across `.github/workflows/` and `.github/actions/`, and `#!` shebangs on
  tracked `100755` files).
- **PR Shipping Helper ([tools/ship_pr.py](../../tools/ship_pr.py)):**
  Drives `make ship` on topic branches (refuses `main`, `master`, detached
  `HEAD`, and active git merge/rebase/cherry-pick/revert/bisect operations),
  supporting `--sync`, `--full` (`make check-full`), `--skip-check`,
  `--commit MSG`, `--title` / `--body`, `--no-auto-merge`, and `--dry-run`
  (pass flags through Make via `SHIP_ARGS`, for example
  `make ship SHIP_ARGS="--sync --dry-run"`).
- **Home Assistant Deploy CLI ([tools/deploy_ha.py](../../tools/deploy_ha.py), backed by [tools/_ha_deploy/](../../tools/_ha_deploy)):**
  Installs, updates, rolls back, or restores an official GitHub Release on a
  Home Assistant instance using local gitignored `.env` credentials (copy
  [`.env.example`](../../.env.example) to `.env` with `chmod 600 .env`, or share
  a file via `--env-file /path/to/.env`; symlinks and world-writable env files
  are rejected, and `GITHUB_TOKEN` or `GH_TOKEN` increases GitHub API rate
  limits for `--release`). Defaults to a read-only dry run (`make
  deploy-check`); supports OpenSSH piped `.tar.gz` atomic swaps and mounted
  local directories (`--transport local --config-dir ...`), pre-deploy backups
  in `tmp/ha-backups/` (`--rollback`), opt-in automation blueprint syncing
  (`--blueprints`, reporting `SYNC BLUEPRINTS` when only blueprints differ),
  offline packaging/validation (`--offline`, including `--offline --release`
  for GitHub release archive checks or `--offline --release --release-source
  git` for fully offline Git-tag packaging), and HA API config check / restart
  / `/api/error_log` verification (`--restart`, falling back to HAOS `ha core
  check`/`restart` over SSH when `HA_TOKEN` is unset; skip API with `--no-api`
  or tune wait via `--timeout`). Pass extra flags through Make via `DEPLOY_ARGS`
  on `deploy-check`, `deploy`, or `deploy-official` (for example
  `make deploy DEPLOY_ARGS="--build --blueprints --yes"`).
- **Climate Simulator ([tools/simulate_climate.py](../../tools/simulate_climate.py)):**
  Exercises the pure `engine/` closed-loop against coupled tent and lung-room
  thermodynamics without Home Assistant (`python -m tools.simulate_climate
  --phase late_flower --hours 48`, or
  `make simulate SIMULATE_ARGS="--phase late_flower --hours 48"`).
- **Handbook & Architecture SVG Generator ([tools/generate_guide_svgs.mjs](../../tools/generate_guide_svgs.mjs)):**
  Renders 17 static handbook diagrams in [docs/images/guide/](../images/guide)
  covering chapters `00–15` (including the nutrient-deficiency and diagnostics
  overview sheets) from `frontend/src/cards/field_guide/` (`svgs.ts`,
  `fallbacks.ts`, `physics.ts`) as well as the 2 light/dark README architecture
  diagrams (`docs/images/how-it-works-{light,dark}.svg`). CI verifies sync via
  `npm run svg:check` / `make svg-check`.
- **Brand Asset Generator ([tools/generate_brand_assets.py](../../tools/generate_brand_assets.py)):**
  Renders editable brand SVGs in [docs/images/brand/](../images/brand), Retina
  frameless banners (`docs/images/logo-banner*.png`), and Home Assistant local
  brand icons (`custom_components/kraut_control/brand/`) via `make brand-assets`
  and `make brand-assets-check` (pass flags such as `--scale 2` via
  `BRAND_ASSETS_ARGS`). `make brand-assets-check` is intentionally standalone
  (not wired into `make pre-push`, `make check`, or CI) because byte-identical
  PNG verification requires external `rsvg-convert` (`librsvg`), Pillow, and
  macOS `Avenir Next` / `Menlo` font metrics.
- **Frontend Unit & Browser Tests ([frontend/tests/](../../frontend/tests)):**
  Modular, Biome-checked, `tsc`-typechecked Vitest + `happy-dom` suite with a
  V8 coverage gate (`>= 98%` + `perFile` floors) covering Field Guide physics
  calculators, SVG builders, real Lit Shadow-DOM rendering, lazy card wrappers,
  WebSocket push subscriptions, XSS auto-escaping, and Lovelace strategies
  (`npm run test:cov`), complemented by real-Chromium layout, container-query,
  SVG, and reduced-motion (`setReducedMotion`) tests under
  `frontend/tests/browser/` (`npm run test:browser`).

## Automated Demo & README Screenshots

Because the default `dev` dependency group intentionally omits
`home-assistant-frontend` and browser automation dependencies, README
screenshots are generated from a real local Home Assistant instance in an
isolated `.venv-screenshots` environment (or into `.venv` via
`uv sync --group screenshots`, invoked with
`SCREENSHOT_PYTHON=.venv/bin/python make screenshots`) without Docker.

### One-Time Setup

```bash
python3.14 -m venv .venv-screenshots
.venv-screenshots/bin/pip install "homeassistant==2026.12.3" home-assistant-frontend pillow playwright time-machine
.venv-screenshots/bin/playwright install chromium
```

### Regenerating Screenshots

Run the generator from the repository root (regenerates all 38 light/dark WebPs):

```bash
make screenshots
# pass optional flags via Make or invoke directly:
make screenshots SCREENSHOT_ARGS="--theme dark --only dashboard-tent"
.venv-screenshots/bin/python -m tools.capture_screenshots
```

Optional CLI flags for tuning, responsive sweeps, or graded debug fixtures:

- `--fixture NAME` / `--fixtures LIST`: select one equipment-level fixture
  preset (`default`, `minimal`, `basic`, `degraded`, `full`) or a
  comma-separated list for debug sweeps (default: `default`).
- `--out-dir DIR`: override the desktop screenshot output directory (defaults to
  `docs/images/screenshots/` only for `--fixture default`).
- `--responsive-dir DIR`: capture responsive screenshots into `DIR` across all
  six standard breakpoints and run the horizontal-overflow audit
  (`scrollWidth <= clientWidth + 1` on `documentElement` and every visible
  `kraut-control-*-card` `<ha-card>`).
- `--breakpoints LIST`: comma-separated subset of responsive breakpoint labels
  or pixel widths (`mobile-360` / `360`, `mobile-412` / `412`, `mobile-480` /
  `480`, `tablet-768` / `768`, `tablet-1024` / `1024`, `desktop-1280` / `1280`;
  requires `--responsive-dir`).
- `--views SLUG`: restrict responsive capture to matching view slugs
  (`overview`, `tent`, `secondary-tent`, `journal`, `devices`, `lung-room`,
  `field-guide`, `settings`; repeatable or comma-separated; requires
  `--responsive-dir`).
- `--responsive-only`: skip desktop README screenshots and capture only into
  `--responsive-dir` (cannot be combined with `--out-dir` or `--only`).
- `--fail-on-overflow`: exit non-zero after completing the responsive audit if
  any viewport/card reports horizontal overflow (requires `--responsive-dir`).
- `--workers N`: parallel Playwright pages per theme (default `3`, clamped to
  `1..6`; use `1` on small CI runners).
- `--theme {both,light,dark}`: restrict capture to a single theme (default
  `both`).
- `--only PATTERN`: capture only matching desktop screenshot base names (glob or
  substring, repeatable or comma-separated, e.g.
  `--only dashboard-tent --only 'field-guide-*'`).
- `--optimize-only`: run parallel lossless WebP re-optimization and dark-mode
  framing audit on existing files without starting Home Assistant.

### Responsive & Graded Debug Fixtures (`make screenshots-debug`)

For visual layout debugging across narrow mobile viewports and lower equipment
tiers without ever touching tracked documentation assets, run:

```bash
make screenshots-debug
# narrow to one fixture, theme, or view subset:
make screenshots-debug SCREENSHOT_ARGS="--fixture minimal --theme dark --views tent,devices"
make screenshots-debug SCREENSHOT_ARGS="--fixture degraded --breakpoints 360,768 --fail-on-overflow"
```

By default, `make screenshots-debug` writes git-ignored WebPs into
`tmp/screenshots-debug/<fixture>/` across the 6 responsive breakpoints
(`360`, `412`, `480`, `768`, `1024`, and `1280` px) and 4 debug fixtures:

| Fixture | Tier | Growboxes & Equipment Included | Intended Debug Coverage |
| --- | --- | --- | --- |
| `default` | Full (docs) | *Flower Tent 1* (Late Flower, dual probes, full actuators, aux sensors, camera, Lung Room, irrigation, AI) + *Drying Tent 60/60* (2 curing jars) | Canonical 38 README/docs screenshots in `docs/images/screenshots/` |
| `minimal` | Minimal | Single *Minimal Tent* (Early Veg, 1 temp/RH probe, exhaust fan, grow light, no carbon filter, no climate appliances/aux sensors/Lung Room/camera/irrigation) | Single-tent layout without Overview or Lung Room tabs; Setup Advisor prompts |
| `basic` | Basic | Single *Veg Tent* (Late Veg, dual canopy/lower probes, exhaust + carbon filter, grow light, circulation fan, humidifier) | Mid-level vegetative setup with dual-probe stratification & humidifier |
| `degraded` | Degraded | *Degraded Tent* (Early Flower, unavailable lower probe, open door sensor, active manual exhaust override) + *Standby Tent* (`advisor` mode) | Sensor-fault banners, manual override holds, advisor/shadow badges |
| `full` | Full (debug) | Same full multi-tent + Lung Room + Irrigation + Camera + Curing + AI setup as `default` | Full-equipment responsive sweep under `tmp/` without touching `docs/` |

**Protected documentation directory guardrail:** `tools/_screenshots/imaging.py`
checks both `Path.resolve()` and `os.path.samefile()` across existing ancestors
(blocking relative paths, symlinks, and case-insensitive aliases) and refuses
before writing any file if `--responsive-dir` or any non-default fixture
(`fixture != "default"`, or a multi-fixture `--fixtures` sweep) resolves to or
inside `docs/images/screenshots/`.

### Module Architecture & Execution Workflow

`tools/capture_screenshots.py` is the slim CLI and Playwright orchestration
entrypoint backed by the modular `tools/_screenshots/` package (with PEP 562
`__getattr__` lazy re-exports so spawned `ProcessPoolExecutor` image workers and
the `--run-demo-hass` child process do not eagerly import unrelated modules):

- `tools/_screenshots/__init__.py`: package-level PEP 562 lazy re-exports.
- `tools/_screenshots/fixtures.py`: typed `GrowboxFixtureSpec` / `FixturePreset`
  profiles matching `const.py` & `bindings.py` schemas, plus the 6-breakpoint
  responsive viewport and view matrices.
- `tools/_screenshots/seeding.py`: isolated `TemporaryDirectory` demo config
  staging, loopback-validated `_DemoClient` (HTTP/WS with bounded reads and
  secret redaction), `O_NOFOLLOW` 64 KiB redacted log tail reading, flow/store/
  Recorder seeding, and temporary `RELOAD_AFTER_UPDATE_DELAY = 0.2` patching
  (with clean restore) so HA config-entry reloads complete deterministically.
- `tools/_screenshots/imaging.py`: parallel lossless RGB WebP encoding, dark
  bottom-margin framing audit, crop geometry helpers, `_OVERFLOW_CHECK_JS`
  horizontal-overflow probe, and the `docs/images/screenshots/` path guardrail.

What the workflow does:

1. Copies tracked read-only assets from
   [tools/demo_config/](../../tools/demo_config) (`configuration.yaml` and
   `hops_tent*.jpg`) into an isolated `TemporaryDirectory` staging directory,
   symlinks `custom_components/kraut_control` so live repository code is loaded,
   and copies the offline `demo_ai_task` fixture without ever modifying or
   polluting `tools/demo_config/`.
2. Starts Home Assistant locally bound strictly to loopback
   (`server_host: 127.0.0.1`, port `18123` — never LAN-exposed; enforced in both
   [tools/demo_config/configuration.yaml](../../tools/demo_config/configuration.yaml)
   and [tools/_screenshots/seeding.py](../../tools/_screenshots/seeding.py)),
   temporarily shortens `homeassistant.config_entries.RELOAD_AFTER_UPDATE_DELAY`
   to `0.2` s (restored on exit), and anchors wall-clock time to a fixed daytime
   timestamp (`DEMO_FIXED_NOW`) via `time-machine` for deterministic charts and
   light-cycle markers using the template/input mock entities in
   `configuration.yaml`.
3. Completes onboarding and creates the selected fixture's growboxes and
   subentries via the Home Assistant REST flow APIs — for `default` / `full`,
   *Flower Tent 1* and *Drying Tent 60/60*, a *Lung Room* subentry, an
   *Irrigation Zone* subentry with reservoir sensors, and two *Curing container*
   subentries — then seeds realistic multi-phase journal history, `60/60` drying
   equilibrium progress, post-setup debug states (for `minimal`/`basic`/
   `degraded`), and 24-hour Recorder sparklines.
4. Captures 19 content-fitted desktop views (for `default`) and/or the
   responsive breakpoint sweep in **both** light and dark themes (`38`
   `*-light.webp` / `*-dark.webp` files in
   [docs/images/screenshots/](../images/screenshots) for `make screenshots`) via
   Playwright — measuring true rendered Shadow-DOM bounds to avoid clipped cards
   or excess empty bottom margins — and encodes them offline strictly
   **losslessly in full RGB WebP** (`lossless=True`, `quality=90`, `method=6`)
   without palette quantization:
   `dashboard-overview`, `dashboard-tent`, `dashboard-camera`,
   `dashboard-irrigation`, `dashboard-drying`, `dashboard-lung-room`,
   `dashboard-settings`, `subview-devices`, `subview-journal`,
   `field-guide-diagnostics`, `field-guide-calculators`, `field-guide-targets`,
   `field-guide-handbook`, `field-guide-setup`, `field-guide-ai-check`,
   `integration-overview`, `device-growbox`, `device-irrigation-zone`, and
   `setup-step1`.

All runtime files created during a run live inside an ephemeral temporary
directory (and debug screenshots write under git-ignored `tmp/`), keeping
`tools/demo_config/` and `docs/images/screenshots/` untouched during debug runs.
