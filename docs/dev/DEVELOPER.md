# Developer Guide

This repository contains **KrautControl** (`kraut_control`), a brand-agnostic
Home Assistant custom integration for automated indoor growboxes, drying tents,
and controlled-environment horticulture.

## Architecture and Roadmap

The complete product specification, progressive-disclosure UX strategy, 4-layer
architecture, irrigation safety design, and milestone checklist live in:

- [Master Plan & Roadmap](./plans/MASTER_PLAN.md)

## Design Rules

1. **Keep `engine/` Home Assistant-free:** Psychrometrics, sensor fusion,
   phase profiles, climate control curves, and irrigation state machines must
   remain pure Python modules with deterministic unit tests.
2. **Progressive disclosure & zero entity bloat:** Keep the initial `ConfigFlow`
   minimal (<= 3 steps, autopilot enabled by default). Model optional subsystems
   (Lung Room coupling, Irrigation zones, Custom phase recipes) via
   `ConfigSubentries` and only instantiate entities for configured capabilities.
3. **Safety interlocks are non-negotiable:** Pump runtime watchdogs, leak-sensor
   cutoffs, over-temperature light shutoffs, and lung-room humidity ceilings
   always override comfort or VPD targets.
4. **Quality gates:** Maintain `ruff format`, `ruff check`, `mypy --strict`,
   `pyright`, `markdownlint-cli2`, and `>= 98%` statement and branch coverage.
