# Developer Guide

This repository contains **KrautControl** (`kraut_control`), a brand-agnostic
Home Assistant custom integration for automated indoor growboxes, drying tents,
and controlled-environment horticulture.

## Architecture and Roadmap

The complete product specification, progressive-disclosure UX strategy, 5-layer
multi-tent architecture, irrigation safety design, and milestone checklist live
in:

- [Master Plan & Roadmap](./plans/MASTER_PLAN.md)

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
