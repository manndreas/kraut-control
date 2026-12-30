# <picture><source media="(prefers-color-scheme: dark)" srcset="./docs/images/logo-banner-dark.png"><source media="(prefers-color-scheme: light)" srcset="./docs/images/logo-banner.png"><img alt="KrautControl — Physics-aware growbox control from seedling to jar" src="./docs/images/logo-banner-dark.png"></picture>

[![Home Assistant](https://img.shields.io/badge/Home%20Assistant-2026.12.3%2B-18BCF2.svg?logo=homeassistant&logoColor=white)](https://www.home-assistant.io)
[![HA Marketplace Custom](https://img.shields.io/badge/HA%20Marketplace-Custom-41BDF5.svg)](https://www.home-assistant.io/integrations/marketplace)
[![Release](https://img.shields.io/github/v/release/manndreas/kraut-control)](https://github.com/manndreas/kraut-control/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/manndreas/kraut-control/ci.yml?branch=main&label=CI)](https://github.com/manndreas/kraut-control/actions/workflows/ci.yml)
[![IoT Class: Calculated](https://img.shields.io/badge/IoT%20Class-Calculated-2EA44F.svg)](https://developers.home-assistant.io/docs/creating_integration_manifest/#iot-class)
[![License](https://img.shields.io/github/license/manndreas/kraut-control)](https://github.com/manndreas/kraut-control/blob/main/LICENSE)

KrautControl (`kraut_control`) is a custom Home Assistant integration for coordinating indoor growbox climate, lighting, airflow, shared Lung Rooms, irrigation, `60/60` drying, and curing jars using existing Home Assistant sensors and actuators.

The control loop runs locally inside Home Assistant using deterministic psychrometric calculations (`Leaf VPD`, dew point, and absolute humidity in `g/m³`) without cloud dependencies. It works with standard Home Assistant entities regardless of vendor and registers a built-in Home Assistant `sections` dashboard without requiring third-party frontend cards. Optional AI diagnostics are read-only and never control hardware.

[Features](#features) · [Architecture](#architecture-and-control-logic) · [Dashboard](#dashboard) · [Field Guide](#field-guide) · [Installation](#installation-and-setup) · [Entities & Automations](#supported-entities-and-automations) · [Safety](#safety-and-scope) · [Docs](#documentation)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/screenshots/dashboard-tent-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./docs/images/screenshots/dashboard-tent-light.webp">
  <img alt="KrautControl growbox cockpit view showing Leaf VPD history, irrigation status, 24h light cycle, and camera preview" src="./docs/images/screenshots/dashboard-tent-dark.webp">
</picture>

## Features

- **Leaf-VPD climate control:** Day and night stomatal Leaf VPD targets, dew-point spread monitoring, multi-probe placement (`canopy`, `upper`, `lower`) with vertical stratification mixing, per-sensor calibration offsets and plausibility guards, advisory outdoor weather-forecast heat-wave planning, and absolute-humidity (`g/m³`) intake checks across the growbox, Lung Room, and outdoor air so exhaust fans only increase when intake air improves target conditions.
- **Lighting and DLI:** Photoperiod and autoflower schedules, 24h cycle bar with DST-safe countdowns, gradual lights-on shifts, sunrise/sunset ramps, phase presets or closed-loop PPFD/lux dimming, live DLI calculation, thermal dimming, and a flowering dark-period lockout.
- **Multi-tent, fire safety, and shared Lung Room:** Supports `1..N` independent growbox config entries with optional `P0` smoke & heat detector emergency fire shutdown (cutting all tent and coupled room loads across sibling tents) and shared-room arbitration across dehumidifiers, AC, heaters, and HRV/ERV units (including summer bypass) so multiple tents do not work against one another.
- **Irrigation and root zone:** Substrate-aware *Interval* and *Pulse & Soak* steering with per-zone VWC bands, guarded by leak-sensor cutoffs, pulse and daily runtime watchdogs, `ΔVWC` no-response and dry-run checks, and reservoir EC, pH, and water-temperature drift alerts.
- **Propagation, Mother-Plant Mode, drying (`60/60`), and curing:** Dedicated `Propagation / Cloning` phase, perpetual **Mother-Plant Mode** with cuttings counters and mother→clone genetics lineage, `60/60` drying profile with 24h equilibrium tracking, advisory **Harvest Readiness** checks (trichome logs and pre-harvest room checks), and BLE curing-jar hygrometer tracking with burp alerts.
- **Cameras, journal, calendar, and reports:** Up to 4 labeled cameras per tent with dark-period lockout, 7-day comparisons, time-faithful timelapse GIF generation, run tracking with phase plans, a read-only `calendar.<growbox>_run_plan` entity, power forecasts, a native Home Assistant backup hook (flushing pending store saves before archive), and `MD`, `JSON` (`v1` schema), and `ZIP` (`climate.csv` plus photos) exports.
- **Built-in dashboard, Settings Hub, and HA ecosystem:** Automatically registered Home Assistant `sections` sidebar dashboard with **All Growboxes**, per-tent **Cockpit**, **Lung Rooms**, **Grow Journal**, **Regulated Devices**, live Action Hints, a searchable admin **Settings Hub**, plus native Home Assistant Tile Card features and EN/DE **Assist** voice/text intents.
- **Field Guide:** Built-in 16-chapter bilingual (EN / DE) handbook with 27 symptom and pest diagnostics, 5 calculators synced to live tent sensors (including a guided **Calibration (Salt Test)** assistant), a 103-term glossary, a telemetry-based Hardware Advisor, and an opt-in read-only **AI Grow Check**.

## Architecture and Control Logic

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/how-it-works-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="./docs/images/how-it-works-light.svg">
  <img alt="KrautControl data flow: sensors, outdoor weather, and the Lung-Room arbiter feed the deterministic engine, which outputs actuator targets and dashboard state" src="./docs/images/how-it-works-dark.svg">
</picture>

On each evaluation tick, the clock-free deterministic engine fuses sensor readings, resolves active phase targets, and computes actuator states through a fixed 5-tier priority stack where a lower tier cannot override a higher one:

- **P0 — Life, property, and flood safety:** Smoke & heat detector emergency fire shutdown (highest `P0` priority, cutting all tent and coupled Lung-Room loads), water-leak lockout, irrigation pulse watchdog, and critical light shutoff at `>= 43 °C`.
- **P1 — Crop-loss and mold prevention:** Flowering dark-period guard (blocks grow lights, inspection light, and camera snapshots during dark windows), *Botrytis* dew-point and hard RH ceilings (including the `68% RH` carbon-filter ceiling), irrigation daily-cap and `ΔVWC` lockouts, and thermal dimming above `31 °C`.
- **P2 — Equipment and filter protection:** Compressor cycle guards, empty-tank and actuator power-loss watchdogs, irrigation empty-reservoir/dry-run lockouts, and pre-dark moisture purge.
- **P3 — Agronomic optimization:** Leaf VPD, day/night temperature, DLI, substrate dryback, and CO₂ fresh-air exchange.
- **P4 — Comfort and energy:** Quiet hours and passive air exchange before active appliances.

External state changes on regulated devices are detected via `event.context` and place only the affected device on a timed **Manual Hold**. Individual devices can also be paused (`30 min`, `2 h`, `24 h`, or *Until resumed*) from **Regulated Devices** or via `kraut_control.set_actuator_exclusion` while `P0` cutoffs remain active.

### Operating Modes

- **Autopilot:** Actively controls all linked actuators from the active phase targets.
- **Manual:** Regulates direct live targets (temperature, Leaf VPD, and/or relative humidity) with `P0`–`P1` safety guards active, while retaining photoperiods and run history.
- **Advisor (shadow mode):** Computes targets and recommendations without routine actuator switching (`P0` cutoffs remain active); intended for verifying sensor readings and schedules on a running tent before enabling Autopilot.
- **Standby:** Passive monitoring, alerts, and DLI or drying tracking without actuator control.

### Growth Phases

Built-in profiles cover `Propagation / Cloning` → `Seedling / Clone` → `Early Veg` → `Late Veg` → `Stretch` → `Early / Mid Flower` → `Late Flower` → `Drying (60/60)` → `Curing`, alongside perpetual **Mother-Plant Mode** (vegetative phases only) and custom phase recipes. Growth phases are never switched automatically. See [Growth Phases, Leaf VPD & Coupled Physics](./docs/PHASES_AND_VPD.md).

## Dashboard

KrautControl registers a native Home Assistant `sections` sidebar dashboard with no external Marketplace frontend cards required.

### Multi-Tent Overview

Summary view across all configured tents, including active phase, operating mode, climate targets, and curing-jar status.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/screenshots/dashboard-overview-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./docs/images/screenshots/dashboard-overview-light.webp">
  <img alt="KrautControl All Growboxes multi-tent overview showing Flower Tent 1 and Drying Tent 60/60" src="./docs/images/screenshots/dashboard-overview-dark.webp">
</picture>

### Shared Lung Room

Dedicated view for shared-room climate telemetry, absolute humidity (`g/m³`), moisture differential, and arbitrated room appliances such as HRV/ERV and dehumidifiers.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/screenshots/dashboard-lung-room-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./docs/images/screenshots/dashboard-lung-room-light.webp">
  <img alt="KrautControl Lung Room view showing room climate, absolute humidity, and regulated room ventilation and dehumidifier" src="./docs/images/screenshots/dashboard-lung-room-dark.webp">
</picture>

### Regulated Devices

Per-tent breakdown of every regulated actuator and sensor placement (`Canopy`, `Lower`), showing current vs. target values, power draw, active control reason, `P0`–`P4` priority tier, and per-device pause controls.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/screenshots/subview-devices-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./docs/images/screenshots/subview-devices-light.webp">
  <img alt="KrautControl Regulated Devices view showing actuator targets, power, reasons, P0 to P4 priority badges, and Canopy and Lower sensor placements" src="./docs/images/screenshots/subview-devices-dark.webp">
</picture>

Additional screenshots — including Drying (`60/60`) & Curing Jars, Irrigation & Root-Zone, Tent Camera, Grow Journal & Harvest Readiness, Settings Hub, Field Guide tabs, and the Setup Wizard — are documented in the [Dashboard Guide](./docs/DASHBOARD.md#screenshots) and [Setup Guide](./docs/SETUP.md#screenshots).

## Field Guide

A 16-chapter (Ch. 00–15) bilingual growing handbook in English and German spanning indoor cultivation and harvest, terpenes and solventless processing, ECS physiology, cultural history, science vs. bro-science, and psychrometric control theory. All target ranges match KrautControl's built-in profiles.

- [Kraut Growing Field Guide (English)](./docs/guide/en/README.md)
- [Kraut-Praxis-Handbuch (Deutsch)](./docs/guide/de/README.md)

Inside Home Assistant, the **Field Guide** dashboard tab provides interactive tools linked to live tent data:

- **Symptom and pest diagnostics:** 27 illustrated leaf, root, and pest entries paired with current tent readings and differential checks.
- **Live calculators (5):** PPFD ↔ DLI, Leaf VPD and dew point, night-spike and `g/m³` air exchange, EC ↔ PPM / RO water mix, and the guided **Calibration (Salt Test)** assistant (`NaCl` / `MgCl₂` Greenspan equilibrium curves), pre-filled from live tent sensors.
- **Targets, handbook, and Hardware Advisor:** Actual-vs.-target progression chart, searchable 16-chapter handbook and 103-term glossary, phase tips, and a telemetry-based **My Setup** advisor that highlights measured bottlenecks without recommending specific brands.
- **Opt-in read-only AI Grow Check:** Multi-turn chat via Home Assistant `ai_task` with selectable telemetry sources, camera or temporary photo attachments, and saving responses to the grow journal. Strictly read-only; never actuates hardware.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/screenshots/field-guide-calculators-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./docs/images/screenshots/field-guide-calculators-light.webp">
  <img alt="KrautControl Field Guide interactive PPFD to DLI calculator synced with live tent sensors" src="./docs/images/screenshots/field-guide-calculators-dark.webp">
</picture>

## Installation and Setup

### Requirements

- Home Assistant `2026.12.3` or newer
- At least one temperature sensor and one humidity sensor inside the tent
- Lights, fans, climate appliances, valves, and cameras are optional and can be added during a running cycle

> [!NOTE]
> Pair temperature/humidity sensors (Zigbee, Thread, ESPHome, or BLE) and smart plugs in Home Assistant first so they appear in the entity list. Running in **Advisor (shadow mode)** for 24 hours lets you verify sensor readings and schedules before switching to **Autopilot**.

### Installation

1. Open **Settings → Marketplace** in Home Assistant.
2. Select **Add from link**, enter `https://github.com/manndreas/kraut-control`, and connect GitHub when prompted for the custom repository.
3. Install **KrautControl** and restart Home Assistant (alternatively, follow [Manual Installation](./docs/SETUP.md#manual-installation)).
4. Open **Settings → Devices & services → Add integration → KrautControl**.

### Initial Configuration

The setup wizard has three steps:

1. **Tent and genetics:** Tent name, temperature/humidity sensors, Photoperiod or Autoflower type, current growth phase, and phase day.
2. **Core devices:** Grow light, lights-on schedule, exhaust fan, carbon filter, and circulation fans.
3. **Climate appliances and mode:** Optional humidifier, dehumidifier, heater, or AC, and initial operating mode (`Autopilot`, `Manual`, `Advisor`, or `Standby`).

Optional subsystems — **Lung Rooms**, **Irrigation Zones**, **Custom Phase Recipes**, **Curing Jars**, and **Device Wiring** — as well as cameras, door/leak, PPFD/CO₂, and power sensors can be added at any time from the integration page. See the [Setup, Multi-Tent & Subentry Guide](./docs/SETUP.md).

## Supported Entities and Automations

KrautControl operates on standard Home Assistant entities and does not depend on specific hardware brands:

- **Sensors:** Temperature, humidity, IR leaf temperature, soil moisture (VWC), power and energy, CO₂, PPFD or illuminance (`lx` auto-converted), reservoir EC / pH / water temperature, smoke/heat/fire detectors (`binary_sensor.*`), door/window contacts, leak and float sensors, outdoor weather, and BLE jar hygrometers.
- **Actuators:** `light`, `fan`, `switch`, `number` (`0–10 V` / PWM dimmers), `select` (stepped speeds and dimmers), `humidifier`, `climate`, `valve`, and `cover`.
- **Composite adapters and wiring:** Built-in adapters for AC Infinity UIS, Meltem room ventilation, and switched dimmers (`switch` plus `0–10 V`/PWM for `0 W` dark-period cutoffs), plus **Device Wiring** subentries to pair any actuator with a separate smart plug or power meter. See [Hardware Recipes](./docs/HARDWARE_RECIPES.md).
- **Automations:** 11 native triggers and conditions (`fire_shutdown`, `condensation_risk`, `dark_period_light_leak`, `device_fault`, `irrigation_lockout`, `curing_burp_needed`, `drying_equilibrium_ready`, `device_at_capacity`, `action_hint_active`, `phase_plan_due`, and `harvest_slot_open`), three importable blueprints (Critical Safety & Outage Alerts, Daily Grow Digest, and optional read-only AI Grow Check), native Home Assistant **Assist** voice/text intents (EN/DE), a read-only **Run-Plan Calendar** (`calendar.<growbox>_run_plan`), and service actions for run lifecycle, daily grow digests, light-schedule shifts, snapshots, `v1` exports, and opt-in AI grow checks.
- **Localization:** English and German (`en` / `de`) across config flows, entities, Activity Log entries, dashboard cards, Settings Hub, Setup Advisor, and Field Guide via centralized JSON catalogs.

### Importable Blueprints

| Blueprint | Purpose | Import |
| --- | --- | --- |
| **Critical Safety & Outage Alerts** | Mobile/persistent alerts for emergency fire shutdown, leaks, irrigation lockouts, thermal shutoff, mold risk, and sensor outages | [![Open your Home Assistant instance and show the blueprint import dialog with a specific blueprint pre-filled.](https://my.home-assistant.io/badges/blueprint_import.svg)](https://my.home-assistant.io/redirect/blueprint_import/?blueprint_url=https%3A%2F%2Fgithub.com%2Fmanndreas%2Fkraut-control%2Fblob%2Fmain%2Fblueprints%2Fautomation%2Fkraut_control%2Fcritical_safety_alerts.yaml) |
| **Daily Grow Digest** | Concise scheduled morning summary of phase/day, 24 h stability, active events/limits, and actionable to-dos | [![Open your Home Assistant instance and show the blueprint import dialog with a specific blueprint pre-filled.](https://my.home-assistant.io/badges/blueprint_import.svg)](https://my.home-assistant.io/redirect/blueprint_import/?blueprint_url=https%3A%2F%2Fgithub.com%2Fmanndreas%2Fkraut-control%2Fblob%2Fmain%2Fblueprints%2Fautomation%2Fkraut_control%2Fdaily_grow_digest.yaml) |
| **AI Grow Check (Read-Only)** | Scheduled or manual opt-in diagnostics via Home Assistant `ai_task` (respects flowering dark periods) | [![Open your Home Assistant instance and show the blueprint import dialog with a specific blueprint pre-filled.](https://my.home-assistant.io/badges/blueprint_import.svg)](https://my.home-assistant.io/redirect/blueprint_import/?blueprint_url=https%3A%2F%2Fgithub.com%2Fmanndreas%2Fkraut-control%2Fblob%2Fmain%2Fblueprints%2Fautomation%2Fkraut_control%2Fai_grow_check.yaml) |

## Safety and Scope

> [!IMPORTANT]
> KrautControl coordinates local Home Assistant entities and **does not replace hardware safety**. Always use RCD/GFCI-protected circuits and keep local Zigbee, ESPHome, Shelly, or Matter cutoffs for pumps and heaters in case a cloud-backed device loses connectivity.

- **Monitoring only for reservoirs:** Reservoir EC, pH, and water temperature are monitored with drift alerts; active nutrient and acid dosing is outside the current scope.
- **Local laws:** Regulations for home cultivation differ across countries and regions; check and comply with the laws applicable in your jurisdiction.

## Documentation

### User Guides

- [Setup, Multi-Tent & Subentry Guide](./docs/SETUP.md) — Marketplace and manual installation, 3-step setup wizard, subentries, and multi-tent layouts
- [Hardware Recipes](./docs/HARDWARE_RECIPES.md) — Configuration examples for LED dimmers, AC Infinity UIS, EC fans, HRV/ERV, and smart plugs
- [Built-In Multi-Tent Dashboard](./docs/DASHBOARD.md) — Sidebar views, custom cards, Settings Hub, YAML export, and full screenshot gallery
- [Home Assistant Ecosystem Guide](./docs/HA_ECOSYSTEM.md) — Native Tile Card features, Home Assistant Assist voice/text intents (EN/DE), and HomeKit / Google / Alexa / Matter exposure matrix
- [Controls, Entities & Service Actions](./docs/CONTROLS.md) — Entity reference, setting locations, and service actions
- [Growth Phases, Leaf VPD & Coupled Physics](./docs/PHASES_AND_VPD.md) — Phase profiles, Leaf-VPD calculations, sensor placement, stratification, and priority rules
- [Modular Irrigation & 5-Layer Watchdogs](./docs/IRRIGATION.md) — Interval and Pulse & Soak steering, VWC bands, and flood/dry-run watchdogs
- [Drying (`60/60`) & Curing Jars](./docs/DRYING_AND_CURING.md) — `60/60` drying equilibrium, BLE jar hygrometers, and burp notifications
- [Grow Report Export Format (`v1`)](./docs/EXPORT_FORMAT.md) — `MD`, `JSON` (`report.json` schema), and `ZIP` exports, `climate.csv`, and timelapses
- [Alert Blueprints & Automation Examples](./docs/AUTOMATION_EXAMPLES.md) — Critical-safety and optional AI-check blueprints, native triggers and conditions, and YAML examples
- [Diagnostics, Repairs & Troubleshooting](./docs/DIAGNOSTICS.md) — Fault codes, interactive Repair flows, and common troubleshooting steps
- [Removing the Integration](./docs/REMOVE_INTEGRATION.md) — Uninstall and cleanup steps

### Field Guide and Developer Docs

- **Field Guide:** [Kraut Growing Field Guide (English)](./docs/guide/en/README.md) · [Kraut-Praxis-Handbuch (Deutsch)](./docs/guide/de/README.md)
- **Developer Docs:** [Developer Guide](./docs/dev/DEVELOPER.md) · [Engine Overview](./docs/dev/ENGINE_OVERVIEW.md) · [ADRs](./docs/dev/ADRS.md) · [UI Style Guide](./docs/dev/UI_STYLE_GUIDE.md) · [Technical Debt](./docs/dev/TECHNICAL_DEBT.md) · [Feature Ideas](./docs/dev/IDEAS.md) · [Quality Scale](./docs/dev/INTEGRATION_QUALITY_SCALE.md)

## Contributing and License

Bug reports, diagnostics, and pull requests are welcome. See [Contributing](./CONTRIBUTING.md), [Support](./SUPPORT.md), and the [Changelog](./CHANGELOG.md).

KrautControl is free open-source software released under the [MIT License](./LICENSE). Optional development support: [GitHub Sponsors](https://github.com/sponsors/manndreas) · [Ko-fi](https://ko-fi.com/manndreas).
