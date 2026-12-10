# AGENTS.md

## Project

- Home Assistant custom integration for brand-agnostic growbox climate, VPD,
  photoperiod, lung-room, and irrigation automation
- Integration name: `KrautControl`
- Repository / package slug: `kraut-control`
- Integration domain: `kraut_control`

## Important files

- `docs/dev/plans/MASTER_PLAN.md`: authoritative product specification, UX rules,
  architecture layers, feature catalog, and milestone checklist (`[ ]` / `[x]`)
- `docs/dev/IDEAS.md`: lightweight backlog for future feature wishes and
  deferred post-`v1.0` ideas
- `docs/dev/DEVELOPER.md`: core architectural invariants and design rules
- `custom_components/kraut_control/manifest.json`: Home Assistant metadata and
  integration version
- `custom_components/kraut_control/const.py`: Home Assistant-free domain
  constants and defaults
- `custom_components/kraut_control/config_flow.py`: multi-tent setup wizard
  (keep `<= 3` concise steps, mid-run safe, supporting `1..N` growboxes)
- `custom_components/kraut_control/engine/`: pure clock-free Python
  psychrometrics, sensor fusion, phase/substrate profiles, 5-tier priority
  controller, multi-tent lung-room arbiter, and irrigation state machine
- `custom_components/kraut_control/adapters/`: entity-domain and composite
  hardware adapters (standard HA entities, AC Infinity UIS, room ventilation,
  smart plugs with power monitoring, irrigation valves/pumps, `event.context`
  manual-override tracking)
- `custom_components/kraut_control/frontend/`: thin-JS wrapper for the
  Python-backed Lovelace `sections` dashboard strategy (`custom:kraut-control`)
- `tests/components/kraut_control/`: pytest suite, Windows POSIX shims, and
  Syrupy snapshots
- `tools/`: standalone simulation and verification scripts

## Working rules

- Preserve **Progressive Disclosure** and **Multi-Tent Independence**: support
  `1..N` growbox `ConfigEntries` (`single_config_entry = False`), keep the
  initial `ConfigFlow` `<= 3` concise steps, and never create entities for
  unconfigured capabilities
- Keep `docs/dev/plans/MASTER_PLAN.md` checkboxes up to date as milestones and
  work items are completed or refined
- For every notable feature, user-facing change, or architectural refactor,
  proactively update `CHANGELOG.md` (`## [Unreleased]`), `README.md`, and any
  affected user or developer docs (`docs/*.md`, `docs/dev/IDEAS.md`,
  `docs/dev/INTEGRATION_QUALITY_SCALE.md`, `docs/dev/DEVELOPER.md`) before
  committing
- Keep `engine/` strictly pure and clock-free (`TickSnapshot -> TickResult` with
  zero `homeassistant`, `datetime.now()`, `time.monotonic()`, or `asyncio`
  imports) so physics, multi-tent arbitration, and safety interlocks can be
  tested deterministically
- Base entity `unique_id`s on immutable `entry.entry_id` (and
  `subentry.subentry_id`), never on mutable display names, and avoid Recorder
  churn by using `SensorDeviceClass.ENUM` and `SensorDeviceClass.TIMESTAMP`
- Never weaken the 5-tier safety priority stack (leak cutoffs, irrigation
  pulse/daily/`ΔVWC` watchdogs, over-temperature light shutoff, lung-room and
  late-flower mold ceilings)
- When changing versioned release metadata, update
  `custom_components/kraut_control/manifest.json`, `pyproject.toml`, and
  `CHANGELOG.md` together
- Keep `custom_components/kraut_control/manifest.json` (`dependencies` /
  `after_dependencies`), `strings.json`, `translations/*.json`, and
  `services.yaml` Hassfest-compliant: declare every imported
  `homeassistant.components.*` integration (such as `recorder` or `lovelace`),
  never wrap `{placeholder}` tokens in single quotes (e.g. `'{name}'`), use
  only `[a-z0-9_-]+` translation keys without leading/trailing `_` or `-`, and
  avoid `device` filters in `services.yaml` `target` blocks

## Validation

- Run tests with `pytest -n auto --dist worksteal --cov --cov-report=term`
- Lint and format with `ruff format --check custom_components tests tools` and
  `ruff check custom_components tests tools`
- Type-check with `mypy` and
  `npx --yes pyright@1.1.414 --pythonpath "$(command -v python)" custom_components tests tools`
- Lint Markdown with
  `git ls-files -z -- '*.md' | xargs -0 npx --yes markdownlint-cli2@0.24.0`
- Run Hassfest locally when Docker is available:
  `docker run --rm -v "$PWD":/github/workspace ghcr.io/home-assistant/hassfest`
- After pushing, verify that all GitHub Actions `CI` jobs (including `Hassfest`
  and `HACS Validation`) pass using `gh run list --limit 3` / `gh run watch`
  before reporting completion
