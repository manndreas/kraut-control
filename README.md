# KrautControl — Home Assistant Custom Integration

[![HACS Custom](https://img.shields.io/badge/HACS-Custom-41BDF5.svg)](https://github.com/hacs/integration)
[![CI](https://github.com/manndreas/kraut-control/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/manndreas/kraut-control/actions/workflows/ci.yml)
[![License](https://img.shields.io/github/license/manndreas/kraut-control)](https://github.com/manndreas/kraut-control/blob/main/LICENSE)

**KrautControl** (`kraut_control`) is a 100% brand-agnostic, physics-aware Home
Assistant custom integration for indoor growboxes, propagation stations, mother
cabinets, greenhouses, drying tents (`60/60`), and curing setups.

![KrautControl Growbox Dashboard (Dark Mode)](./docs/images/dashboard-tent-dark.png)

## Why KrautControl?

- **Autopilot by default — with risk-free Advisor (Shadow) Mode:** Set up a tent
  in 60 seconds using proven horticultural presets, or observe recommendations in
  **Advisor Mode** mid-grow before handing over live actuators.
- **Unlimited multi-tent topology (`1..N` growboxes):** Run one bedroom tent or
  a full perpetual-harvest fleet across separate rooms or a **shared Lung Room**
  arbitrated automatically so devices never fight each other.
- **Coupled 3-zone psychrometrics:** Regulates **Growbox ↔ Lung Room ↔ Outdoor
  air** via dynamic day/night stomatal **Leaf VPD** (`kPa`), dew-point spread
  (`°C`), absolute humidity (`g/m³`), and actuator thermal side effects — with
  asymptotic PI anti-windup and dehumidifier heat-trap protection.
- **Universal hardware & human-override respect:** Works with any Home Assistant
  `light`, `fan`, `switch`, `humidifier`, `climate`, `valve`, `number`,
  `select`, or `cover` entity — plus **AC Infinity UIS** ports, **Meltem** room
  ventilation, and power-monitored smart plugs. Tracks `event.context` so manual
  adjustments pause only that actuator (`Manual Hold`) instead of fighting you.
- **Photoperiod & Autoflower decoupling + connoisseur drying/curing:** Built-in
  profiles from *Seedling* through *Late Flower*, *Drying (`60/60`)*, and
  *Curing*, carbon-filter (`68% RH`) moisture protection, anti-case-hardening
  breeze lock, 24h drying-equilibrium detection, and BLE curing-jar burp alerts.
- **5-layer safe modular irrigation:** Substrate-aware interval or *Pulse &
  Soak* crop steering (*Standard Soil*, *Living Soil*, *Coco/Rockwool*) backed
  by pulse watchdogs, reboot-persisted daily caps, closed-loop `ΔVWC` response
  verification, floor-leak cutoffs, and empty-reservoir detection.
- **Built-in multi-tent Lovelace dashboard, run reports, timelapse GIFs &
  Field Guide:** Ships with a zero-dependency `sections` dashboard strategy
  (`custom:kraut-control`) featuring confirmation-protected finish/restart
  controls, multi-run history with phase timelines, lights-on daily camera JPEG
  snapshots with automatic timelapse `.gif` generation, `JSON` / `Markdown` /
  `CSV` grow-run exports enriched with Home Assistant Long-Term Statistics, and
  a bilingual (**EN / DE**) science-backed **Kraut Field Guide** with contextual
  phase tips, interactive leaf-symptom triage, and live PPFD/DLI & Leaf-VPD
  calculators.

## Screenshots

| Multi-Tent & Subentry Architecture | Multi-Tent Overview Dashboard |
| --- | --- |
| ![KrautControl Integration Overview](./docs/images/integration-overview.png) | ![KrautControl Multi-Tent Overview](./docs/images/dashboard-overview.png) |

More views: [Setup Wizard (1/3)](./docs/images/setup-step1.png) ·
[Growbox Device](./docs/images/device-growbox.png) ·
[Irrigation Zone Device](./docs/images/device-irrigation-zone.png) ·
[Growbox Cockpit (Light)](./docs/images/dashboard-tent-light.png)

## Supported Hardware & Known Limitations (`v1.0` Scope)

- **Supported entities:** Any sensor (`temperature`, `humidity`, `moisture`,
  `power`, `co2`, illuminance/PPFD, `ph`, EC) and actuator (`light`, `fan`,
  `switch`, `number`, `select`, `humidifier`, `climate`, `valve`, `cover`)
  exposed in Home Assistant `2026.11.0+`.
- **Known limitations:**
  - In `v1.0`, reservoir **EC, pH, and water temperature** are supported as
    **read-only** monitoring sensors with drift alerts; active peristaltic acid
    and nutrient dosing pumps are intentionally deferred to a future release.
  - KrautControl coordinates local Home Assistant entities (`iot_class:
    calculated`); if a cloud-backed plug or controller loses internet access,
    local Zigbee/ESPHome/Matter/Shelly safety cutoffs are strongly recommended
    for irrigation pumps and heaters.

## Quick Installation

1. Add `https://github.com/manndreas/kraut-control` as a custom **Integration**
   repository in **HACS**, download **KrautControl**, and restart Home Assistant
   (for manual installation, see [Setup Guide](./docs/SETUP.md)).
2. Go to **Settings → Devices & services → Add integration → KrautControl** and
   complete the 3-step setup wizard.

## User Documentation

- [Kraut Growing Field Guide (English)](./docs/guide/en/README.md) ·
  [Praxis-Handbuch (Deutsch)](./docs/guide/de/README.md)
- [Setup, Multi-Tent & Subentry Guide](./docs/SETUP.md)
- [Controls, Entities & Service Actions](./docs/CONTROLS.md)
- [Growth Phases, Leaf VPD & Coupled Physics](./docs/PHASES_AND_VPD.md)
- [Modular Irrigation & 5-Layer Safety Watchdogs](./docs/IRRIGATION.md)
- [Connoisseur Drying (`60/60`) & Curing Jars](./docs/DRYING_AND_CURING.md)
- [Built-In Multi-Tent Lovelace Dashboard](./docs/DASHBOARD.md)
- [Critical Safety Alert Blueprint & Automation Examples](./docs/AUTOMATION_EXAMPLES.md)
- [Data Updates, Repairs, Diagnostics & Troubleshooting](./docs/DIAGNOSTICS.md)
- [Removing the Integration](./docs/REMOVE_INTEGRATION.md)
- [Support & Issue Reporting](./SUPPORT.md)

## Developer & Architecture Documentation

- [Master Plan & Roadmap](./docs/dev/plans/MASTER_PLAN.md)
- [Feature Ideas & Backlog](./docs/dev/IDEAS.md)
- [Integration Quality Scale Assessment](./docs/dev/INTEGRATION_QUALITY_SCALE.md)
- [Developer Guide](./docs/dev/DEVELOPER.md)
- [Contributing](./CONTRIBUTING.md)
- [Changelog](./CHANGELOG.md)
