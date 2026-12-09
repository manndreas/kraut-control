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

- **Autopilot by default, simple to use:** Set up a growbox in under a minute by
  selecting its sensors, optional actuators, and current growth phase — while
  keeping optional modules (Lung Room coupling, Irrigation zones, Custom phase
  recipes) tucked neatly into modular subentries without cluttering the UI.
- **3-zone psychrometric intelligence:** Coordinates **Growbox ↔ Lung Room ↔
  Outdoor air** using live Air/Leaf VPD (`kPa`), dew point (`°C`), and absolute
  humidity (`g/m³`) so humidifiers, dehumidifiers, heaters, ACs, and room
  ventilation never fight each other.
- **Universal hardware adapters:** Works with any Home Assistant entities —
  standard `fan`, `light`, `switch`, `humidifier`, `climate`, `valve`, `number`,
  and `select` entities, as well as composite setups such as **AC Infinity UIS**
  controllers, **Meltem** room ventilation, and smart plugs with power (`W`)
  monitoring.
- **Growth phase profiles & photoperiod protection:** Built-in presets from
  *Seedling* and *Vegetative* through *Flowering*, *Drying*, and *Curing*,
  reboot-safe light scheduling, pre-lights-off purge, thermal dimming/shutoff,
  and dark-period light-leak alerts.
- **Safe modular irrigation:** Time-based or soil-moisture *Pulse & Soak*
  watering with mandatory max-runtime watchdogs, daily volume caps, leak-sensor
  cutoffs, and empty-tank detection.
- **Built-in Lovelace dashboard:** Ships with a native `sections` dashboard
  strategy (`custom:kraut-control`) that adapts automatically to your configured
  sensors and modules without requiring third-party frontend cards.

## Documentation

- [Master Plan & Roadmap](./docs/dev/plans/MASTER_PLAN.md)
- [Developer Guide](./docs/dev/DEVELOPER.md)
- [Contributing](./CONTRIBUTING.md)
- [Changelog](./CHANGELOG.md)
