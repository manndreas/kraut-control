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
- [Integration Quality Scale Assessment](./INTEGRATION_QUALITY_SCALE.md)
- [Contributing & Validation Commands](../../CONTRIBUTING.md)
- Completed historical plans:
  [Dogfooding & UX Refinement Plan](./plans/archive/DOGFOOD_UX_REFINEMENT_PLAN.md) (`v0.6.0`) ·
  [Run Lifecycle & Export Plan](./plans/archive/RUN_LIFECYCLE_AND_EXPORT_PLAN.md) (`v0.8.0`) ·
  [Q&A Action Plan](./plans/archive/QA_ACTION_PLAN.md) (`v0.9.0`)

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
- **Thin-JS / Fat-Python frontend:** Dashboard views and Field Guide content
  are generated and snapshot-tested in Python, keeping browser code minimal and
  dependency-free.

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
