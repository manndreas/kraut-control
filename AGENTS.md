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
- `docs/dev/DEVELOPER.md`: core architectural invariants and design rules
- `custom_components/kraut_control/manifest.json`: Home Assistant metadata and
  integration version
- `custom_components/kraut_control/const.py`: Home Assistant-free domain
  constants and defaults
- `custom_components/kraut_control/config_flow.py`: setup wizard (keep <= 3
  concise steps with autopilot enabled by default)
- `custom_components/kraut_control/engine/`: pure-Python psychrometrics, sensor
  fusion, phase profiles, climate/VPD controller, and irrigation state machine
- `custom_components/kraut_control/adapters/`: entity-domain and composite
  hardware adapters (standard HA entities, AC Infinity UIS, room ventilation,
  smart plugs with power monitoring, irrigation valves/pumps)
- `custom_components/kraut_control/frontend/`: built-in Lovelace dashboard
  strategy
- `tests/components/kraut_control/`: pytest suite, Windows POSIX shims, and
  Syrupy snapshots
- `tools/`: standalone simulation and verification scripts

## Working rules

- Preserve **Progressive Disclosure**: never turn the initial `ConfigFlow` into
  an overwhelming form, and never create entities for unconfigured capabilities
- Keep `docs/dev/plans/MASTER_PLAN.md` checkboxes up to date as milestones and
  work items are completed or refined
- Keep `engine/` independent of Home Assistant runtime imports so physics,
  control loops, and safety interlocks can be tested deterministically
- Never weaken safety interlocks (irrigation max-runtime watchdogs, leak cutoffs,
  over-temperature light shutoff, lung-room mold ceiling)
- When changing versioned release metadata, update
  `custom_components/kraut_control/manifest.json`, `pyproject.toml`, and
  `CHANGELOG.md` together

## Validation

- Run tests with `pytest -n auto --dist worksteal --cov --cov-report=term`
- Lint and format with `ruff format --check custom_components tests tools` and
  `ruff check custom_components tests tools`
- Type-check with `mypy` and
  `npx --yes pyright@1.1.414 --pythonpath "$(command -v python)" custom_components tests tools`
- Lint Markdown with
  `git ls-files -z -- '*.md' | xargs -0 npx --yes markdownlint-cli2@0.24.0`
