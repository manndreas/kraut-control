# KrautControl — Home Assistant Custom Integration

[![HACS Custom](https://img.shields.io/badge/HACS-Custom-41BDF5.svg)](https://github.com/hacs/integration)
[![CI](https://github.com/manndreas/kraut-control/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/manndreas/kraut-control/actions/workflows/ci.yml)
[![License](https://img.shields.io/github/license/manndreas/kraut-control)](https://github.com/manndreas/kraut-control/blob/main/LICENSE)

**KrautControl** (`kraut_control`) is a brand-agnostic, physics-aware Home
Assistant custom integration for growboxes, propagation stations, indoor
greenhouses, and drying tents.

> **Status:** Architecture & planning skeleton (`0.1.0`). See the
> [Master Plan & Roadmap](./docs/dev/plans/MASTER_PLAN.md) for the complete
> feature specification, UX design, and implementation checklist.

## Highlights (Planned)

- **Multi-tent & progressive by design (`1..N` growboxes):** Run a single
  bedroom tent or a full perpetual-harvest fleet across separate rooms or a
  shared Lung Room. Set up each tent in under a minute (including mid-grow
  onboarding and a risk-free **Advisor / Shadow Mode**), keeping optional
  modules (Lung Room, Irrigation zones, Custom phase recipes, Curing jars)
  neatly organized in `ConfigSubentries`.
- **3-zone psychrometric intelligence & priority arbitration:** Coordinates
  **Growbox ↔ Lung Room ↔ Outdoor air** using live day/night Leaf VPD (`kPa`),
  dew-point spread (`°C`), absolute humidity (`g/m³`), and actuator thermal
  side effects — including multi-tent arbitration when several tents share one
  room.
- **Universal hardware adapters & manual-override respect:** Works with any
  Home Assistant entities (`fan`, `light`, `switch`, `humidifier`, `climate`,
  `valve`, `number`, `select`, `cover`), **AC Infinity UIS** controllers,
  **Meltem** room ventilation, and power-monitored smart plugs — while tracking
  `event.context` so the controller never fights manual adjustments.
- **Photoperiod & Autoflower awareness + connoisseur drying/curing:** Built-in
  presets from *Seedling* through *Late Flower*, *Drying (`60/60`)*, and
  *Curing*, decoupled genetics modes, carbon-filter (AKF) moisture protection,
  anti-case-hardening airflow, and BLE curing-jar burp alerts.
- **5-layer safe modular irrigation:** Substrate-aware interval or *Pulse &
  Soak* soil-moisture watering (*Soil*, *Living Soil*, *Coco/Rockwool*) backed
  by pulse watchdogs, persistent daily caps, closed-loop `ΔVWC` response
  verification, leak cutoffs, and empty-reservoir detection.
- **Built-in multi-tent Lovelace dashboard:** Ships with a Python-generated
  `sections` dashboard strategy (`custom:kraut-control`) and YAML/JSON export
  requiring zero third-party frontend cards.

## Documentation

- [Master Plan & Roadmap](./docs/dev/plans/MASTER_PLAN.md)
- [Developer Guide](./docs/dev/DEVELOPER.md)
- [Contributing](./CONTRIBUTING.md)
- [Changelog](./CHANGELOG.md)
