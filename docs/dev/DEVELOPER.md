# Developer Guide

This repository contains **KrautControl** (`kraut_control`), a brand-agnostic
Home Assistant custom integration for automated indoor growboxes, drying tents,
and controlled-environment horticulture.

## Architecture and Roadmap

Developer documentation under `docs/dev/` follows a clean 3-tier layout
(living reference docs, active plans under `plans/`, and completed history
under `archive/`):

- [UI & UX Style Guide](./UI_STYLE_GUIDE.md) — Home Assistant–first visual
  system, tokens, contrast/halo rules, card anatomy, accessibility, and review
  checklist for all Lovelace cards
- [Master Plan & Roadmap](./plans/MASTER_PLAN.md) — product specification,
  5-layer architecture, ADRs, and milestone checklist
- [Technical Debt Register & Refactoring Roadmap](./plans/TECHNICAL_DEBT.md) —
  prioritized architectural cleanups (`TD-01`–`TD-35`) from the architecture
  review, with evidence, effort, risk, and a 6-phase order
- [Coupled Climate Conflict Resolution Plan](./plans/2026-12-21_CLIMATE_CONFLICT_RESOLUTION_PLAN.md) —
  active 4-slice action plan for `2 × 2` psychrometric climate conflict
  balancing (`A`–`E`), nighttime stomatal VPD decoupling, Setup Advisor
  saturation diagnostics, and dashboard conflict transparency
- [Feature Ideas & Backlog](./IDEAS.md) — active prioritized backlog and open
  design decisions
- [Integration Quality Scale Assessment](./INTEGRATION_QUALITY_SCALE.md)
- [Contributing & Validation Commands](../../CONTRIBUTING.md)
- [Developer Archive](./archive/README.md) —
  [Implemented Ideas](./archive/IDEAS_ARCHIVE.md),
  [Q&A Log](./archive/qa/2026-12-10_QA_ROUNDS_1_2.md),
  [Q&A Round 3](./archive/qa/2026-12-14_QA_ROUND3.md), and completed plans
  ([Dogfooding & UX](./archive/plans/2026-12-10_DOGFOOD_UX_REFINEMENT_PLAN.md) `v0.6.0` ·
  [Run Lifecycle & Export](./archive/plans/2026-12-10_RUN_LIFECYCLE_AND_EXPORT_PLAN.md) `v0.8.0` ·
  [Q&A Action Plan](./archive/plans/2026-12-11_QA_ROUND1_ACTION_PLAN.md) `v0.9.0` ·
  [Ideas Action Plan](./archive/plans/2026-12-12_QA_ROUND2_ACTION_PLAN.md) `v0.10.0` ·
  [Q&A Round 3 Plan](./archive/plans/2026-12-15_QA_ROUND3_ACTION_PLAN.md) `v0.11.0` ·
  [Dashboard UX v2](./archive/plans/2026-12-18_DASHBOARD_UX_V2_PLAN.md) `v0.12.0` ·
  [Deep Review `R1`–`R16`](./archive/plans/2026-12-18_DEEP_REVIEW_ACTION_PLAN.md) `v0.12.0`)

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
  (`lung_room`, `irrigation_zone`, `phase_recipe`, `curing_container`), and
  cross-tent hardware in a shared room is arbitrated at the domain level.
- **Thin-JS / Fat-Python frontend with TypeScript + Lit:** Dashboard views,
  sections, and Field Guide metadata are generated and snapshot-tested in Python
  (`frontend/schemas.py` defines strict `TypedDict` WebSocket contracts compiled
  into `frontend/src/generated/ws_types.ts`), while interactive Lovelace cards
  and strategies live under `frontend/src/` in strict **TypeScript + Lit** and
  compile via `esbuild` code-splitting into a tiny eager entry module
  (`custom_components/kraut_control/frontend/bundle/kraut-control-strategy.js`)
  plus immutable, content-hashed lazy card chunks under `bundle/chunks/`.

## Developer Tooling & Common Commands

The root [Makefile](../../Makefile) wraps the full CI mirror and standalone
helper scripts:

```bash
make check           # lint, mypy, i18n-check, js-check (ws-types/i18n/Biome/tsc/bundle/Vitest), markdownlint, simulate, pytest (>= 98% branch cov)
make frontend-build  # compile frontend/src/ (TypeScript + Lit) into code-split ESM chunks via esbuild
make js-check        # verify ws_types/card_i18n sync, Biome lint/format, tsc --noEmit, bundle build, node --check, and Vitest V8 coverage
make test-browser    # run real-Chromium Vitest Browser Mode Lit component tests
make ws-types        # regenerate frontend/src/generated/ws_types.ts from frontend/schemas.py
make i18n-sync       # sync translations/en.json & card_i18n.ts from strings.json/locale/*.json and validate parity
make i18n-check      # verify translations, Hassfest rules, locale parity, and card_i18n.ts without writing
make svg-gen         # regenerate docs/images/guide/*.svg from frontend/src/cards/field_guide/svgs.ts
make simulate        # run the standalone 24h coupled Growbox + Lung-Room physics simulator
```

- **Frontend Toolchain (`package.json`, `tsconfig.json`, `biome.json`, `vitest.config.ts`, `frontend/build.mjs`):**
  Install once with `npm ci`. Run `npm run format:check` (Biome),
  `npm run typecheck` (`tsc --noEmit`), `npm run build` (`esbuild` code-splitting),
  `npm run test:cov` (Vitest + `happy-dom` + V8 coverage gate), and
  `npm run test:browser` (real-Chromium Vitest Browser Mode via Playwright). CI
  verifies Biome formatting/lint, TypeScript typechecking, `ws_types.ts` and
  `card_i18n.ts` sync, that committed files under `bundle/` match
  `frontend/src/`, real-Chromium browser tests (`frontend-browser`), and a 24h
  `simulate_climate` smoke check.
- **Climate Simulator ([tools/simulate_climate.py](../../tools/simulate_climate.py)):**
  Exercises the pure `engine/` closed-loop against coupled tent and lung-room
  thermodynamics without Home Assistant (`python -m tools.simulate_climate
  --phase late_flower --hours 48`).
- **Handbook SVG Generator ([tools/generate_guide_svgs.mjs](../../tools/generate_guide_svgs.mjs)):**
  Renders the static handbook overview sheets in
  [docs/images/guide/](../images/guide) directly from
  `frontend/src/cards/field_guide/svgs.ts`. CI verifies that generated SVGs stay in
  sync.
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
.venv-screenshots/bin/pip install "homeassistant==2026.11.0" home-assistant-frontend playwright time-machine
.venv-screenshots/bin/playwright install chromium
```

### Regenerating Screenshots

Run the script from the repository root:

```bash
.venv-screenshots/bin/python -m tools.capture_screenshots
```

What the workflow does:

1. Resets runtime state inside [tools/demo_config/](../../tools/demo_config)
   and symlinks `custom_components/kraut_control` so the live repository code
   is loaded.
2. Starts Home Assistant locally on port `18123` using the template/input
   mock entities in
   [tools/demo_config/configuration.yaml](../../tools/demo_config/configuration.yaml).
3. Completes onboarding and creates two demo growboxes (*Flower Tent 1* and
   *Drying Tent 60/60*), a *Lung Room* subentry, an *Irrigation Zone* subentry
   with reservoir sensors, and two *Curing Jar* subentries via the Home
   Assistant REST flow APIs, then seeds realistic multi-phase journal history,
   `60/60` drying equilibrium progress, and 24-hour Recorder sparklines.
4. Captures 17 PNG views in **both** light and dark themes (`34` `*-light.png`
   / `*-dark.png` files across dashboard, subview, Field Guide, and setup
   screens) into [docs/images/screenshots/](../images/screenshots) via
   Playwright and optimizes them offline strictly **losslessly in full truecolor
   (`RGB`/`RGBA`)** without bit-depth or palette reduction (`oxipng --nb --nc`,
   `optipng -nb -nc`, or lossless Pillow `compress_level=9`):
   `dashboard-overview`, `dashboard-tent`, `dashboard-irrigation`,
   `dashboard-drying`, `dashboard-lung-room`, `subview-devices`,
   `subview-journal`, `field-guide-diagnostics`, `field-guide-calculators`,
   `field-guide-targets`, `field-guide-handbook`, `field-guide-setup`,
   `field-guide-ai-check`, `integration-overview`, `device-growbox`,
   `device-irrigation-zone`, and `setup-step1`.

All Home Assistant runtime files generated inside `tools/demo_config/` (such
as `.storage/`, `home-assistant_v2.db`, and logs) are git-ignored.
