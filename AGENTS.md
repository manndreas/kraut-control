# AGENTS.md

Guidance for AI agents and contributors working in this repository. Rationale
and architecture details live in [docs/dev/DEVELOPER.md](./docs/dev/DEVELOPER.md),
[docs/dev/ADRS.md](./docs/dev/ADRS.md), and
[docs/dev/UI_STYLE_GUIDE.md](./docs/dev/UI_STYLE_GUIDE.md); this file
holds the actionable rules.

## Project

- **KrautControl** — Home Assistant custom integration for brand-agnostic
  growbox climate, Leaf-VPD, photoperiod, lung-room, irrigation, drying, and
  curing automation
- Repository / package slug: `kraut-control` · integration domain:
  `kraut_control` · Python `3.14` · Home Assistant `>= 2026.12.3`

## Setup & Quick Check

The local virtual environment lives in `.venv` (tools are not on `PATH` unless
it is activated):

```bash
uv sync --frozen --group dev && npm ci  # one-time
source .venv/bin/activate
```

Full local check (mirrors `.github/workflows/ci.yml`):

- `make sync`: regenerate all derived artifacts (`ws-types`, `export-schema`,
  `i18n-sync`, `svg-gen`, `frontend-build`) and auto-format Python + TypeScript
  in one command
- `make check-changed` (or `QUIET=1 make check-changed`): run only checks
  affected by branch and working-tree changes
- `make check-ai`: parallel full local CI mirror with compact, low-noise output
  (`QUIET=1`) ideal for AI agents (`make check` for full output;
  `make check-full` to include real-Chromium browser tests)
- `make pre-push`: 2–3 s sanity gate (Ruff, hygiene, schemas, i18n, Biome,
  bundle, SVGs); run `make install-hooks` once to wire it into
  `.git/hooks/pre-push`

Or run individual checks directly:

```bash
ruff format --check custom_components tests tools
ruff check custom_components tests tools
make hygiene
mypy
python tools/generate_ws_types.py --check
python tools/generate_export_schema.py --check
python tools/sync_translations.py --check
npm run format:check
npm run typecheck
npm run build:check
git ls-files -z -- '*.js' '*.mjs' | xargs -0 -P 4 -n 1 node --check
node tools/generate_guide_svgs.mjs --check
npm run test:cov
npm run test:browser
python -m tools.simulate_climate --hours 24
pytest -n auto --dist worksteal --cov --cov-report=term
git ls-files -z -- '*.md' | xargs -0 ./node_modules/.bin/markdownlint-cli2
```

## Repository Map

| Path | Contents |
| --- | --- |
| `custom_components/kraut_control/engine/` | Pure, clock-free physics: psychrometrics, sensor fusion, phase/substrate profiles (`profiles.py`), 5-tier controller (`controller.py`, `climate_needs.py`, `climate_plan.py`, `exhaust_and_air.py`, `appliances.py`, `cycle_guards.py`, `lighting.py`, `counters.py`, `power_faults.py`, `energy_forecast.py`), lung-room demand/arbiter/reconciliation, capacity/action hints, irrigation state machine |
| `custom_components/kraut_control/adapters/` | Entity-domain and composite hardware adapters, `event.context` manual-override tracking |
| `coordinator/`, `telemetry.py`, `lung_room.py`, `bindings.py`, `cameras.py`, `activity_log.py` | Home Assistant runtime glue (`coordinator/{__init__,activity,config,dispatch,faults,irrigation,read_models,tick}.py`), state/zone telemetry readers, shared Lung Room arbiter, unified device bindings & tuning bounds, multi-camera config resolver, runtime activity/command event debouncing |
| `settings_catalog/` | Declarative Settings Hub catalog (`specs.py`) and scalar option validator (`validation.py`) shared by `number.py`, `options`, and admin WebSocket APIs |
| `persistence/` | Versioned runtime `Store` (`store.py`), JSON dict codec with frozen run-history cache (`codec/`), and config-entry migrations (`migration.py`) |
| `runs/` | Run lifecycle (`lifecycle.py`, `entry_runs.py`, `metrics.py`, `repository.py`), grow journal (`journal.py`, `journal_service.py`), camera snapshots & timelapse (`snapshots.py`, `snapshot_service.py`), report export (`export/`, `export_schema.py`) |
| `advisors/` | Hardware capability inspection (`capabilities.py`), Setup Advisor (`setup.py`), and read-only AI Grow Check (`ai.py`) |
| `config_flow.py`, `flows/` | Setup wizard (`<= 3` steps), options, subentries (`lung_room`, `irrigation_zone`, `phase_recipe`, `curing_container`, `device_binding`), and selector schemas |
| `services/` + `services.yaml`, `repairs/`, `automation.py`, `trigger.py` + `triggers.yaml`, `condition.py` + `conditions.yaml` | Service actions (`services/{__init__,targeting,ai}.py`), interactive repair flows (`repairs/{__init__,issues,flows}.py`), table-driven automation triggers and conditions |
| `strings.json`, `translations/{en,de}.json`, `icons.json` | Native HA UI strings (English & German) and entity/service icons |
| `i18n.py`, `locale/{en,de}.json`, `locale/field_guide/{en,de}.json` | Zero-dependency runtime localization for Logbook, dashboard labels, Setup Advisor, Field Guide metadata, and the interactive Field Guide JS card |
| `frontend/` (repo root) & `custom_components/kraut_control/frontend/` | TypeScript + Lit source cards/strategies (`frontend/src/`) code-split via `esbuild` into `bundle/kraut-control-strategy.js` + immutable `bundle/chunks/`, plus Python Lovelace builders (`dashboard/`), widget payloads (`widgets/`, `widgets/settings/`), `schemas/` WS contracts, and `subscriptions.py` push handlers |
| `docs/` | User docs; `docs/guide/{en,de}/` is the bilingual Kraut Field Guide; `docs/dev/` holds developer docs and plans |
| `blueprints/automation/kraut_control/` | Importable blueprints (`critical_safety_alerts.yaml` and opt-in read-only `ai_grow_check.yaml`) |
| `tests/components/kraut_control/` | pytest suite with Syrupy snapshots (`snapshots/`) and Windows POSIX shims |
| `tools/` | Climate simulator (`simulate_climate.py`), codegen/sync scripts (`generate_ws_types.py`, `generate_export_schema.py`, `sync_translations.py`, `generate_guide_svgs.mjs`, `generate_brand_assets.py`), and screenshot generator (`capture_screenshots.py`, uses `.venv-screenshots`) |

## Invariants

1. **Progressive disclosure & multi-tent independence:** Support `1..N`
   growbox `ConfigEntries` (`single_config_entry = False`), keep the initial
   `ConfigFlow` `<= 3` concise, mid-run-safe steps, model optional subsystems
   as subentries, and never create entities for unconfigured capabilities.
2. **Pure engine:** `engine/` and `const.py` never import `homeassistant`,
   `asyncio`, `datetime.now()`, or `time.monotonic()`. Time enters only via
   `TickSnapshot` (`now_utc`, `local_time`); the engine maps
   `TickSnapshot -> TickResult` deterministically.
3. **Safety stack is non-negotiable:** Never weaken the `P0`–`P4` priority
   order described in [docs/PHASES_AND_VPD.md](./docs/PHASES_AND_VPD.md) (leak
   cutoffs, irrigation pulse/daily/`ΔVWC` watchdogs, thermal light shutoff,
   lung-room and late-flower mold ceilings). A lower tier must never override a
   higher one.
4. **Protect flowering nights:** Whenever `dark_period_light_leak_guard` is
   active and the photoperiod window is dark, nothing may switch on a grow
   light or capture a camera snapshot — including comfort features such as the
   inspection light. Enforce this in the engine *and* refuse the user action.
5. **Stable identities & Recorder hygiene:** Base `unique_id`s on immutable
   `entry.entry_id` / `subentry.subentry_id`, use `has_entity_name = True`, and
   prefer translated `SensorDeviceClass.ENUM` / `TIMESTAMP` sensors over
   free-text states.
6. **"Kraut" terminology:** User-facing text, docs, and the Field Guide say
   "kraut", never the botanical genus name. Scientific citations keep their
   original titles with the genus written as `Ca…is`. The guide test fails on
   the full term.
7. **Hassfest compliance:** Declare every imported
   `homeassistant.components.*` integration in `manifest.json`
   (`dependencies` / `after_dependencies`), never wrap `{placeholder}` tokens in
   quotes (e.g. `'{name}'`), use only `[a-z0-9_-]+` translation keys without
   leading/trailing `_` or `-`, and avoid `device` filters in `services.yaml`
   `target` blocks.

## Change Checklist

When you change… update all of these together:

| Change | Also update |
| --- | --- |
| Any UI string / error message | `strings.json` and `translations/{en,de}.json` (`en.json` must equal `strings.json`; `test_strings.py`); for runtime Logbook / Dashboard / Advisor / Guide strings, update `locale/{en,de}.json` and `locale/field_guide/{en,de}.json` (`test_i18n.py`) and run `make i18n-sync` (also regenerates `frontend/src/generated/i18n/*.ts`) + `npm run build` |
| New or changed entity | Capability gating, `strings.json` + translations, `icons.json`, `docs/CONTROLS.md`, dashboard (`frontend/dashboard/`) if user-visible |
| New or changed service action | `services.yaml`, `services/`, strings + translations, `icons.json`, `docs/CONTROLS.md` |
| Trigger or condition | `trigger.py` / `condition.py`, `triggers.yaml` / `conditions.yaml`, strings + translations, `docs/AUTOMATION_EXAMPLES.md`, blueprint if safety-relevant |
| Phase or substrate profile (`engine/profiles.py`) | Field Guide tables in `docs/guide/{en,de}/`, `FALLBACK_PHASES` / `FALLBACK_SUBSTRATES` in `frontend/src/cards/field_guide/fallbacks.ts` (`test_field_guide.py` checks sync) + `npm run build`, `docs/PHASES_AND_VPD.md`, `docs/IRRIGATION.md` |
| Control physics or engine architecture (`engine/`) | [docs/dev/ENGINE_OVERVIEW.md](./docs/dev/ENGINE_OVERVIEW.md) diagrams/tables and `tools/simulate_climate.py` (`make simulate`) |
| Settings Hub catalog (`settings_catalog/`) | `frontend/widgets/settings/`, `locale/{en,de}.json` (`make i18n-sync` + `npm run build`), `docs/CONTROLS.md` (*Where is each setting?*) |
| WebSocket payload schemas (`frontend/schemas/`) | `make ws-types` (`frontend/src/generated/ws_types.ts`) + `npm run typecheck` + `npm run build` |
| Grow report export schema (`runs/export_schema.py`) | `make export-schema` (`docs/schemas/grow-report.v1.schema.json`) and `docs/EXPORT_FORMAT.md` |
| Persisted runtime state (`persistence/store.py`, `persistence/codec/`) | Bump `STORAGE_MINOR_VERSION` and migrate old data |
| Config-entry data or options schema | Bump `CONFIG_ENTRY_MINOR_VERSION` and extend `persistence/migration.py` |
| Field Guide content | Keep EN and DE structurally identical (same sections, tables, and references); check `frontend/field_guide.py` tips and `locale/field_guide/{en,de}.json` triage, glossary, and chapter summaries |
| Visible dashboard or config-flow UI | Follow [docs/dev/UI_STYLE_GUIDE.md](./docs/dev/UI_STYLE_GUIDE.md) (HA-native tokens, MDI icons, Light/Dark contrast, `360px` mobile zero-overflow, `more-info`, honest unavailable/skeleton/error states); update snapshots (`pytest --snapshot-update`, then review the diff line by line); regenerate README screenshots per [docs/dev/DEVELOPER.md](./docs/dev/DEVELOPER.md) when the look changes noticeably |

## Code Comments

Comments in this AI-maintained codebase act as local guardrails (*Chesterton's
Fence*), not narration:

- **Do not write "what" comments.** Strict types, clear names, and concise
  one-line docstrings already state what the code does.
- **Do write brief (1–2 line) "why" comments** directly above non-obvious code:
  safety/priority invariants, load-bearing ordering, magic numbers or caps,
  Home Assistant / DST / hardware / browser quirks, security boundaries,
  implicit cross-file couplings, and subtle regression guards that a future
  refactor might otherwise "clean up".
- **Keep comments fresh.** Whenever you change code, update or delete adjacent
  comments so they never drift from behavior.

## Validation & Quality Gates

- **Coverage gate:** `>= 98%` statement + branch coverage (`pyproject.toml`).
  The project sits close to the threshold, so every new branch needs a test.
- **Tests that would fail without the change:** Add focused tests for new
  behavior or fixes, preferably in the existing test module for that area.
- **Typing:** `mypy --strict` across `custom_components/kraut_control`,
  `tests`, and `tools` (configured in `pyproject.toml`).
- **TypeScript + Lit frontend:** Run `npm run format:check` (Biome),
  `npm run typecheck`, `npm run build`, and `npm run test:cov` (Vitest + V8
  coverage gate) after editing `frontend/src/`; CI fails if the built bundle
  under `custom_components/kraut_control/frontend/bundle/`, generated
  `frontend/src/generated/ws_types.ts`, or generated
  `frontend/src/generated/i18n/*.ts` drifts. Run `npm run test:browser` for
  real-Chromium Vitest Browser Mode checks (also enforced in CI).
- **Tool versions:** Python dev tools are lockfile-pinned in `uv.lock`
  (`pyproject.toml` `[dependency-groups]`), and JS tools (`biome`, `vitest`,
  `markdownlint-cli2`, `esbuild`, `typescript`) are pinned in `package-lock.json`.
- **Hassfest:** Run locally only when Docker is available
  (`docker run --rm -v "$PWD":/github/workspace ghcr.io/home-assistant/hassfest`);
  otherwise rely on the CI `Hassfest` and `Marketplace Validation` jobs.

## Git, PR & Release Workflow

- **Never commit or push directly to `main`.** Always work on a dedicated
  feature, fix, docs, or chore branch created from up-to-date `main`
  (e.g. `feat/<topic>`, `fix/<topic>`, `docs/<topic>`, `chore/<topic>`).
- **Update changelog & docs in the same branch:** For every notable feature,
  user-facing change, or architectural refactor, update `CHANGELOG.md` under
  `## [Unreleased]` (Keep a Changelog sections `Added` / `Changed` / `Fixed`,
  written for users), `README.md`, and affected docs in `docs/` and `docs/dev/`
  before committing.
- Record durable architectural decisions in `docs/dev/ADRS.md`, track open
  debt/defects/control gaps in `docs/dev/TECHNICAL_DEBT.md`, and park feature
  ideas in `docs/dev/IDEAS.md`.
- **Standard PR flow (end-to-end):**
  1. Ensure `main` is up to date (`git checkout main && git pull --ff-only`)
     and create a topic branch (`git checkout -b <type>/<topic>`).
  2. Implement the change, update `CHANGELOG.md` and affected docs, run
     `make sync` to regenerate derived artifacts and format code, and pass
     validation (`make check-ai`, or `make check-full` when UI/browser layout
     changed).
  3. Commit using Conventional Commits (`feat(scope): …`, `fix(scope): …`,
     `docs: …`, `chore(scope): …`), push (`git push -u origin <branch>`), open
     a PR (`gh pr create`), and arm GitHub auto-merge
     (`gh pr merge --auto --squash`) — or run `python -m tools.ship_pr`
     (`make ship`) to validate, push, open the PR, and arm auto-merge in one
     step. GitHub squash-merges and deletes the branch automatically once
     `CI Gate` turns green (use `gh pr checks --watch` only when actively
     babysitting a run).
  4. After merge, return to `main` and fast-forward
     (`git checkout main && git pull --ff-only`).
- **Pre-release screenshots:** Before cutting a release (especially when UI,
  dashboard, or Field Guide changes shipped), regenerate all light/dark
  screenshots via `make screenshots` and verify the updated images under
  `docs/images/screenshots/`.
- **Versioning & releases:** `custom_components/kraut_control/manifest.json` is
  the single source of truth for the version (`pyproject.toml` declares it as
  `dynamic`, `package.json` has none; `test_strings.py` enforces this). Bump it
  together with `CHANGELOG.md` (including the compare links at the bottom of the
  changelog) via a release PR (`chore(release): …`). After the release PR is
  merged and the `CI` run on `main` is green (`gh run list --branch main --limit 3`),
  tag and push `vX.Y.Z` on `main`; `release.yml` rejects tags that disagree
  with `manifest.json` or whose `main` CI run has not passed.
