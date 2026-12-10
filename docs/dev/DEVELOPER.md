# Developer Guide

This repository contains **KrautControl** (`kraut_control`), a brand-agnostic
Home Assistant custom integration for automated indoor growboxes, drying tents,
and controlled-environment horticulture.

## Architecture and Roadmap

The complete product specification, progressive-disclosure UX strategy, 5-layer
multi-tent architecture, irrigation safety design, and milestone checklist live
in:

- [Master Plan & Roadmap](./plans/MASTER_PLAN.md)
- [Feature Ideas & Backlog](./IDEAS.md)
- [Dogfooding & UX Refinement Plan](./plans/DOGFOOD_UX_REFINEMENT_PLAN.md)
- [Run Lifecycle & Export Plan](./plans/RUN_LIFECYCLE_AND_EXPORT_PLAN.md)
- [Integration Quality Scale Assessment](./INTEGRATION_QUALITY_SCALE.md)
- [Contributing & Validation Commands](../../CONTRIBUTING.md)

## Design Rules

1. **Keep `engine/` pure and clock-free:** Psychrometrics, sensor fusion,
   phase/substrate profiles, 5-tier priority control curves, multi-tent
   lung-room arbitration, and irrigation state machines must remain pure Python
   (`TickSnapshot -> TickResult`) with zero Home Assistant, wall-clock, or
   `asyncio` imports.
2. **Multi-tent freedom, progressive disclosure & zero entity bloat:** Support
   `1..N` independent growbox `ConfigEntries`, keep the initial `ConfigFlow`
   minimal (`<= 3` steps, mid-run safe), model optional subsystems via
   `ConfigSubentries` (`lung_room`, `irrigation_zone`, `phase_recipe`,
   `curing_container`), and instantiate entities strictly for configured
   capabilities.
3. **Recorder hygiene & Home Assistant idioms:** Anchor entity `unique_id`s to
   `entry.entry_id` / `subentry.subentry_id`, use `has_entity_name = True` with
   translated `ENUM` and `TIMESTAMP` sensors (no dynamic numbers in status state
   strings), respect manual overrides via `event.context`, and persist runtime
   counters in a versioned `Store`.
4. **Safety interlocks are non-negotiable:** Leak cutoffs, irrigation
   pulse/daily/`ΔVWC` watchdogs, over-temperature light shutoffs, and
   lung-room/late-flower mold ceilings always override comfort or VPD targets.
5. **Quality gates:** Maintain `ruff format`, `ruff check`, `mypy --strict`,
   `pyright`, `markdownlint-cli2`, and `>= 98%` statement and branch coverage.

## Automated Demo & README Screenshots

Because `requirements-test.txt` intentionally omits `home-assistant-frontend`
and browser automation dependencies, README screenshots are generated from a
real local Home Assistant instance in an isolated `.venv-screenshots`
environment without Docker.

### One-Time Setup

```bash
python3 -m venv .venv-screenshots
.venv-screenshots/bin/pip install "homeassistant==2026.11.0" home-assistant-frontend playwright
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
   *Drying Tent 60/60*), a *Lung Room* subentry, and an *Irrigation Zone*
   subentry via the Home Assistant REST flow APIs, then nudges sample values for
   Recorder sparklines.
4. Captures compact PNGs (`1200×760`, dialog `1000×720`) into
   [docs/images/](../images) via Playwright (`dashboard-overview.png`,
   `dashboard-tent-light.png`, `dashboard-tent-dark.png`,
   `integration-overview.png`, `device-growbox.png`,
   `device-irrigation-zone.png`, and `setup-step1.png`).

All Home Assistant runtime files generated inside `tools/demo_config/` (such
as `.storage/`, `home-assistant_v2.db`, and logs) are git-ignored.
