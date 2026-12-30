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
  `kraut_control` · Python `>= 3.14.2` · Home Assistant `>= 2026.12.3` ·
  Node.js `>= 22.18` (CI `26`)

## Setup & Quick Check

The local virtual environment lives in `.venv` (tools are not on `PATH` unless
it is activated):

```bash
uv sync --frozen --group dev && npm ci  # one-time
source .venv/bin/activate
```

Full local check (mirrors `.github/workflows/ci.yml`):

- `make sync`: auto-format Python + TypeScript (`format`) first, then
  regenerate all derived artifacts (`ws-types`, `export-schema`, `i18n-sync`,
  `svg-gen`, `frontend-build`) in one command (`format` runs before codegen and
  `frontend-build` so Biome import sorting never invalidates the built bundle)
- `make check-changed` (or `QUIET=1 make check-changed`; pass extra flags via
  `CHECK_CHANGED_ARGS`, e.g. `CHECK_CHANGED_ARGS="--browser"` or `--base <ref>`):
  run only checks affected by branch and working-tree changes
- `make check-ai`: parallel full local CI mirror with compact, low-noise output
  (`QUIET=1`) ideal for AI agents (`make check` for full output;
  `make check-full` to include real-Chromium browser tests)
- `make pre-push`: 2–3 s sanity gate (Ruff, hygiene, export-schema, i18n,
  `ws-types`, SVGs, Biome, bundle); run `make install-hooks` once to wire it
  into `.git/hooks/pre-push`

Individual `Makefile` targets (run `make help` for the full list):

```bash
make lint hygiene mypy export-schema-check i18n-check ws-types-check svg-check
make js-check docs-lint simulate test test-browser
```

Brand assets (`make brand-assets` / `make brand-assets-check`) are intentionally
standalone (not wired into `sync`, `pre-push`, or `check`) because byte-identical
PNG verification requires `rsvg-convert` and macOS fonts (`Avenir Next`/`Menlo`).

## Repository Map

| Path | Contents |
| --- | --- |
| `custom_components/kraut_control/engine/` | Pure, clock-free physics: psychrometrics, sensor fusion, sensor plausibility (`sensor_plausibility.py`), phase/substrate profiles (`profiles.py`), photoperiod (`photoperiod.py`), 5-tier controller (`controller.py`, `climate_needs.py`, `climate_plan.py`, `exhaust_and_air.py`, `appliances.py`, `cycle_guards.py`, `lighting.py`, `counters.py`, `power_faults.py`, `tick_status.py`, `energy_forecast.py`, `harvest.py`, `climate_series.py`, `weather_forecast.py`), lung-room demand/arbiter/commands/reconciliation (`lung_demand.py`, `arbiter.py`, `arbiter_commands.py`, `lung_reconcile.py`), capacity/action hints, irrigation state machine |
| `custom_components/kraut_control/adapters/` | Entity-domain and composite hardware adapters, `event.context` manual-override tracking |
| `coordinator/`, `lung_room/` (+ `lung_room_siblings.py`), `telemetry.py`, `bindings.py` (+ `binding_uniqueness.py`), `cameras.py`, `activity_log.py`, `calibration.py`, `weather_forecast.py`, `intent.py`, `backup.py`, `issue_report.py` | Home Assistant runtime glue (`coordinator/` incl. `fire_shutdown.py`, `lights_shift.py`, `read_models/`), shared Lung Room arbiter & sibling sync (`lung_room/`), state/zone telemetry readers, unified device bindings & uniqueness checks, multi-camera config resolver, runtime activity/command event debouncing, software sensor calibration, cached weather-forecast reader, Assist intents, pre-backup Store flush, and anonymized GitHub issue-report builder |
| `settings_catalog/` | Declarative Settings Hub catalog (`specs.py`) and scalar option validator (`validation.py`) shared by `number.py`, `select.py`, `switch.py`, `flows/`, and admin WebSocket APIs |
| `persistence/` | Versioned runtime `Store` (`store.py`), JSON dict codec with frozen run-history cache (`codec/`), and config-entry migrations (`migration.py`) |
| `runs/` | Run lifecycle (`lifecycle.py`, `entry_runs.py`, `metrics.py`, `repository.py`, `context.py`), run-plan calendar (`calendar_plan.py`), daily grow digest (`digest.py`, `digest_sections.py`), grow journal (`journal*.py`), media & Recorder helpers (`media_paths.py`, `recorder_queries.py`), camera snapshots & timelapse (`snapshots/`, `snapshot_service.py`), report export (`export/`, `export_schema.py`) |
| `advisors/` | Hardware capability inspection (`capabilities.py`), Setup Advisor (`setup/`), and read-only AI Grow Check (`ai/`) |
| `config_flow.py`, `flows/` | Setup wizard (`<= 3` steps), options, subentries under `flows/subentries/` (`lung_room`, `irrigation_zone`, `phase_recipe`, `curing_container`, `device_binding`), and selector schemas |
| `services/` + `services.yaml`, `repairs/`, `automation.py`, `trigger.py` + `triggers.yaml`, `condition.py` + `conditions.yaml` | Service actions (`services/`), interactive repair flows (`repairs/`), table-driven automation triggers and conditions |
| `strings.json`, `translations/{en,de}.json`, `icons.json`, `brand/` | Native HA UI strings (English & German), entity/service/automation icons, and local HA brand PNGs |
| `i18n.py`, `locale/{en,de}.json`, `locale/field_guide/{en,de}.json` | Zero-dependency runtime localization for Logbook, dashboard labels, Setup Advisor, Field Guide metadata, generated per-card TypeScript i18n (`frontend/src/generated/i18n/*.ts`), and the interactive Field Guide card |
| `frontend/` (repo root) & `custom_components/kraut_control/frontend/` | TypeScript + Lit source cards/strategies/features (`frontend/src/`, incl. `features/`, `styles/{tokens_core,chrome,primitives,layout,chips}.ts`, `shared/{guards,media_url,session_handoff}.ts`) and Vitest unit + `browser/` Chromium suites (`frontend/tests/`), code-split via `esbuild` into `bundle/kraut-control-strategy.js` + immutable `bundle/chunks/`, plus Python Lovelace builders (`dashboard/`), widget payloads (`widgets/`, `widgets/settings/`), `schemas/` WS contracts, `entry_lookup.py`, `ws_actions.py`, `ws_api.py`, and `subscriptions.py` push handlers |
| `docs/` | User docs; `docs/guide/{en,de}/` is the bilingual 16-chapter (`00`–`15`) Kraut Field Guide (+ glossary); `docs/schemas/` holds the generated export JSON Schema; `docs/dev/` holds developer docs, active `plans/`, and `archive/` |
| `blueprints/automation/kraut_control/` | Importable blueprints (`critical_safety_alerts.yaml`, `daily_grow_digest.yaml`, and opt-in read-only `ai_grow_check.yaml`) |
| `tests/components/kraut_control/` | pytest suite with Syrupy snapshots (`snapshots/`) and Windows POSIX shims |
| `tools/` | Climate simulator (`simulate_climate.py`), codegen/sync scripts (`generate_ws_types.py`, `generate_export_schema.py`, `sync_translations.py`, `generate_guide_svgs.mjs`, `generate_brand_assets.py`), dev workflow helpers (`check_changed.py`, `ship_pr.py`), Home Assistant deploy/rollback/official-release CLI (`deploy_ha.py`, backed by `tools/_ha_deploy/`, template in `.env.example`), and screenshot generator (`capture_screenshots.py`, uses `.venv-screenshots`) |
| `.github/workflows/`, `.github/actions/` | SHA-pinned CI, CodeQL, release, visual-baseline, HA beta/dev compat, and link-check workflows plus local composite actions (`run-ha-compat-pytest`, `setup-playwright-chromium`) |

## Invariants

1. **Progressive disclosure & multi-tent independence:** Support `1..N`
   growbox `ConfigEntries` (omit `single_config_entry` in `manifest.json`), keep
   the initial `ConfigFlow` `<= 3` concise, mid-run-safe steps, model optional
   subsystems as subentries, and never create entities for unconfigured
   capabilities.
2. **Pure engine:** `engine/` and `const.py` never import `homeassistant`,
   `asyncio`, `voluptuous`, or wall-clock/monotonic APIs (`datetime.now()`,
   `time.monotonic()`, …). Time enters only via `TickSnapshot` (`now_utc`,
   `local_time`); the engine maps `TickSnapshot -> TickResult` deterministically.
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
   "kraut" (and "active compounds" / "Wirkstoffe" / `ECS` / `THC`/`CBD`),
   never the botanical genus name, its `ca…oid`/`ca…diol`/`ca…gerol`/`ca…nol`
   derivatives, or `ma…na`. Scientific citations keep their original titles
   with those stems masked via ellipsis (`Ca…is`, `Ca…oid`, `Endoca…oid`,
   `Ca…diol`, `Ca…gerol`, `Ma…na`). Automated tests enforce this across guides,
   SVGs, blueprints, `services.yaml`, translations, and locale catalogs (and
   forbid German-only ventilation/filter acronyms in English docs and catalogs;
   `test_strings.py`).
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
| Any UI string / error message | `strings.json` + `translations/de.json`, and for runtime Logbook / Dashboard / Advisor / Guide strings `locale/{en,de}.json` + `locale/field_guide/{en,de}.json`; run `make i18n-sync` (syncs `translations/en.json` from `strings.json`, regenerates `frontend/src/generated/i18n/*.ts`, and validates parity/Hassfest/terminology; `test_strings.py` / `test_i18n.py`), plus `npm run build` when `locale/*.json` changed |
| New or changed entity | Capability gating, `strings.json` + translations, `icons.json`, `docs/CONTROLS.md`, dashboard (`custom_components/kraut_control/frontend/dashboard/`) if user-visible |
| New or changed service action | `services.yaml`, `services/`, strings + translations, `icons.json`, `docs/CONTROLS.md` |
| Trigger or condition | `automation.py`, `trigger.py` / `condition.py`, `triggers.yaml` / `conditions.yaml`, strings + translations, `icons.json`, `docs/AUTOMATION_EXAMPLES.md`, blueprint if safety-relevant |
| Phase or substrate profile (`engine/profiles.py`) | Field Guide tables in `docs/guide/{en,de}/`, `FALLBACK_PHASES` / `FALLBACK_SUBSTRATES` in `frontend/src/cards/field_guide/fallbacks.ts` (`test_field_guide.py` checks sync) + `make svg-gen` + `npm run build` (or `make sync`), `docs/PHASES_AND_VPD.md`, `docs/IRRIGATION.md` |
| Control physics or engine architecture (`engine/`) | [docs/dev/ENGINE_OVERVIEW.md](./docs/dev/ENGINE_OVERVIEW.md) diagrams/tables and `tools/simulate_climate.py` (`make simulate`) |
| Settings Hub catalog (`settings_catalog/`) | `custom_components/kraut_control/frontend/widgets/settings/`, `locale/{en,de}.json` (`make i18n-sync` + `npm run build`), `docs/CONTROLS.md` (*Where is each setting?*) |
| WebSocket payload schemas (`custom_components/kraut_control/frontend/schemas/`) | `make ws-types` (`frontend/src/generated/ws_types.ts`) + `npm run typecheck` + `npm run build` |
| Grow report export schema (`runs/export_schema.py`) | `make export-schema` (`docs/schemas/grow-report.v1.schema.json`) and `docs/EXPORT_FORMAT.md` |
| Persisted runtime state (`persistence/store.py`, `persistence/codec/`) | Bump `STORAGE_MINOR_VERSION` and migrate old data |
| Config-entry data or options schema | Bump `CONFIG_ENTRY_MINOR_VERSION` and extend `persistence/migration.py` |
| Field Guide content | Keep EN and DE structurally identical across all 16 chapters (`00`–`15`) and glossary (`en/glossary.md` / `de/glossar.md`); check `custom_components/kraut_control/frontend/field_guide.py` tips, `locale/field_guide/{en,de}.json` triage/glossary/summaries, and run `make svg-gen` + `npm run build` if diagram art (`svgs.ts` / `tools/generate_guide_svgs.mjs`) changes |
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
- **No stale tracking IDs.** Never leave review, backlog, roadmap, or audit
  tags (e.g. `TD-xx`, `CG-xx`, `UX-xx`, `Slice N`, `H1:`/`M2:`) in source or
  test files, and cite only `ADR-N` entries documented in `docs/dev/ADRS.md`
  (enforced by `test_code_hygiene.py`).

## Validation & Quality Gates

- **Coverage gate:** `>= 99.5%` statement + branch coverage (`pyproject.toml`).
  The project sits close to the threshold, so every new branch needs a test.
- **Tests that would fail without the change:** Add focused tests for new
  behavior or fixes, preferably in the existing test module for that area.
- **Python lint & typing:** `ruff` (`line-length = 100`, McCabe
  `max-complexity = 15`) and `mypy --strict` (plus extra strict error codes in
  `pyproject.toml`) across `custom_components/kraut_control`, `tests`, and
  `tools`.
- **TypeScript + Lit frontend:** Run `npm run format:check` (Biome:
  `lineWidth: 100`, `noNonNullAssertion: "error"` outside narrow test/controller
  overrides, `noExplicitAny: "error"`, `noTsIgnore: "error"`), `npm run typecheck`
  (`tsconfig.json`: `strict`, `erasableSyntaxOnly`, `verbatimModuleSyntax`,
  `noImplicitOverride`), `npm run build`, and `npm run test:cov` (Vitest + V8
  coverage gate in `vitest.config.ts`: `>= 98%` aggregate & per-directory
  statements/branches/functions/lines plus `perFile` floors of `>= 95%`
  statements/functions/lines and `>= 90%` branches) after editing
  `frontend/src/`; CI fails if the built bundle under
  `custom_components/kraut_control/frontend/bundle/`, generated
  `frontend/src/generated/ws_types.ts`, generated
  `frontend/src/generated/i18n/*.ts`, `translations/en.json`,
  `docs/schemas/grow-report.v1.schema.json`, or generated SVGs
  (`docs/images/guide/*.svg`, `docs/images/how-it-works-{light,dark}.svg`)
  drift. Run `npm run test:browser` for real-Chromium Vitest Browser Mode checks
  (also enforced in CI).
- **Security & repo hygiene:** `make hygiene` (`tools/check_changed.py --hygiene`)
  verifies `.github/workflows/codeql.yml` exists, every third-party GitHub
  Action in `.github/` is pinned to a 40-char commit SHA, and tracked `100755`
  files start with a `#!` shebang. `.github/workflows/codeql.yml` runs CodeQL
  (`security-extended`) for Python, JavaScript/TypeScript (excluding `bundle/`),
  and GitHub Actions.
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
     `make sync` to format code first and then regenerate derived artifacts, and
     pass validation (`make check-ai`, or `make check-full` when UI/browser
     layout changed).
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
