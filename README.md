# KrautControl

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/logo-banner-flipped-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="./docs/images/logo-banner-flipped.png">
  <img alt="KrautControl — Physics-aware growbox autopilot for Home Assistant" src="./docs/images/logo-banner-flipped.png" width="800">
</picture>

[![Home Assistant](https://img.shields.io/badge/Home%20Assistant-2026.12%2B-18BCF2.svg?logo=homeassistant&logoColor=white)](https://www.home-assistant.io)
[![HA Marketplace Custom](https://img.shields.io/badge/HA%20Marketplace-Custom-41BDF5.svg)](https://www.home-assistant.io/integrations/marketplace)
[![Release](https://img.shields.io/github/v/release/manndreas/kraut-control)](https://github.com/manndreas/kraut-control/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/manndreas/kraut-control/ci.yml?branch=main&label=CI)](https://github.com/manndreas/kraut-control/actions/workflows/ci.yml)
[![100% Local](https://img.shields.io/badge/Control%20Loop-100%25%20Local%20%26%20Offline-2E7D32.svg)](#how-it-works)
[![License](https://img.shields.io/github/license/manndreas/kraut-control)](https://github.com/manndreas/kraut-control/blob/main/LICENSE)

**Turn the Home Assistant sensors and devices you already own into a coordinated growbox autopilot — from seedling to cured jar.**

KrautControl (`kraut_control`) steers **Leaf VPD**, lighting, airflow, shared Lung Rooms, irrigation, `60/60` drying, and curing jars using **100% local, deterministic psychrometrics** — zero cloud dependencies, zero subscriptions, and no AI in the control loop.

[Why KrautControl](#why-krautcontrol) · [Features](#what-it-controls) · [How It Works](#how-it-works) · [Dashboard](#inside-the-dashboard) · [Field Guide](#kraut-field-guide) · [Quick Start](#quick-start) · [Hardware](#hardware-automations--localization) · [Docs](#documentation)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/screenshots/dashboard-tent-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./docs/images/screenshots/dashboard-tent-light.webp">
  <img alt="KrautControl growbox cockpit dashboard showing Leaf VPD history, irrigation, 24h light cycle, and protected camera feed" src="./docs/images/screenshots/dashboard-tent-dark.webp">
</picture>

## Why KrautControl?

| The usual headache | How KrautControl solves it |
| --- | --- |
| **Devices fighting each other** — exhaust strips humidified air while night drops spike RH | Coupled **Leaf VPD & `g/m³` physics** across Growbox, Lung Room, and outdoor air — fans only ramp when intake air actually helps. |
| **Fragile DIY rules** — one bad sensor or opened door wrecks a flowering night or floods a tent | Fixed **`P0`–`P4` safety stack** with leak cutoffs, 5-layer irrigation watchdogs, *Botrytis* ceilings, and an unbreakable dark-period lock. |
| **Vendor lock-in & cloud apps** — proprietary controllers trap hardware and break offline | **100% local & brand-agnostic** — mix Zigbee, Thread, Matter, ESPHome, Shelly, AC Infinity UIS, and Meltem HRV/ERV inside HA. |
| **Dashboard YAML sprawl** — hours spent wiring third-party cards for charts and multi-tent views | **Zero-config native dashboard** (`sections` strategy, zero extra Marketplace cards) with Journal, Settings Hub, and Field Guide built in. |

## What It Controls

| Subsystem | Highlights |
| --- | --- |
| 🌡️ **Leaf-VPD Climate** | Day/night stomatal Leaf VPD, dew-point spread, multi-probe placement (`canopy` / `upper` / `lower`) with vertical stratification mixing, and `g/m³` intake checks. |
| 💡 **Lighting & DLI** | Photoperiod & Autoflower schedules, 24h cycle bar with DST-safe countdown, gradual lights-on shifts, sunrise/sunset ramps, phase presets or closed-loop PPFD/Lux, live DLI, thermal dimming, and flowering dark-period lock. |
| 🏠 **Multi-Tent & Lung Room** | `1..N` independent growboxes with automatic shared-room arbitration (dehumidifier, AC, heater, HRV/ERV with summer bypass) so tents never work against each other. |
| 💧 **5-Layer Safe Irrigation** | Substrate-aware *Interval* or *Pulse & Soak* crop steering with per-zone VWC bands, guarded by leak cutoffs, pulse/daily watchdogs, `ΔVWC` dry-run checks, and reservoir EC/pH/temp drift alerts. |
| 🫙 **Drying (`60/60`) & Curing** | Dedicated `60/60` drying profile with 24h equilibrium tracking, advisory **Harvest Readiness** (trichome logs & pre-harvest room checks), and BLE curing-jar hygrometers with burp alerts. |
| 📸 **Cameras, Journal & Reports** | Up to 4 labeled cameras per tent with dark-period protection, 7-day compare, timelapse GIFs, phase-plan & power forecasts, and `MD` / `JSON` (`v1` schema) / `ZIP` (`climate.csv` + photos) exports. |
| 📊 **Dashboard & Settings Hub** | Auto-generated sidebar dashboard with **All Growboxes**, 1-screen Cockpit, Lung Room, Journal, Regulated Devices, live Action Hints, and a searchable admin **Settings Hub**. |
| 📖 **Kraut Field Guide** | Built-in bilingual (EN / DE) handbook with 27 illustrated symptom/pest diagnostics, 4 live calculators, 80-term glossary, Hardware Advisor, and opt-in read-only **AI Grow Check**. |

## How It Works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/how-it-works-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="./docs/images/how-it-works-light.svg">
  <img alt="KrautControl data flow: sensors, weather and the Lung-Room arbiter feed the deterministic engine, which drives your devices and the dashboard" src="./docs/images/how-it-works-dark.svg">
</picture>

Every tick, the pure deterministic engine fuses your sensors, resolves the active phase targets, and computes every actuator state through a fixed **5-tier priority stack** — a lower tier can never override a higher one:

| Tier | Priority | Protects Against / Optimizes |
| --- | --- | --- |
| 🔴 **P0** | Life, property & flood safety | Water-leak lockout, irrigation pulse watchdog, critical light shutoff at `>= 43 °C` |
| 🟠 **P1** | Crop-loss & mold prevention | Flowering dark-period guard, *Botrytis* dew-point & mold ceilings, thermal dimming from `31 °C` |
| 🟡 **P2** | Equipment & filter protection | Compressor cycle guards, irrigation `ΔVWC` & dry-run lockouts, carbon-filter `68% RH` cap |
| 🟢 **P3** | Agronomic optimization | Leaf VPD → day/night temperature → DLI → substrate dryback → CO₂ fresh-air boosts |
| 🔵 **P4** | Comfort & energy | Bedroom quiet hours, passive air exchange before active appliances |

> [!TIP]
> **KrautControl never fights your hands.** External changes are detected via `event.context` and put only that device on a timed **Manual Hold**. Pause any device (`30 min`, `2 h`, `24 h`, or *Until resumed*) from **Regulated Devices** or `kraut_control.set_actuator_exclusion` while `P0` cutoffs stay armed.

### Operating Modes & Growth Lifecycle

| Mode | Actuator Control | Ideal For |
| --- | --- | --- |
| **Autopilot** | Actively controls all linked hardware from phase targets | Hands-off daily climate, lighting, and irrigation control |
| **Manual** | Regulates direct live targets (**Temp**, **Leaf VPD**, and/or **RH**) with `P0`–`P1` safety guards armed | Dialing in custom climate targets mid-run while keeping photoperiods and run history |
| **Advisor** *(shadow mode)* | Computes targets & recommendations without routine switching (`P0` cutoffs stay armed) | Safely onboarding a running tent mid-grow for 24 h |
| **Standby** | Passive monitoring, alerts, and DLI / drying tracking only | Maintenance, between runs, or pure telemetry logging |

Built-in profiles cover the full cycle — **`Seedling / Clone` → `Early Veg` → `Late Veg` → `Stretch` → `Early / Mid Flower` → `Late Flower` → `Drying (60/60)` → `Curing`** — plus **custom phase recipes**. See [Growth Phases, Leaf VPD & Coupled Physics](./docs/PHASES_AND_VPD.md).

## Inside the Dashboard

KrautControl generates a complete native Home Assistant `sections` sidebar dashboard with **zero third-party Marketplace cards**. Every screenshot below adapts automatically to your GitHub light/dark theme.

### All Growboxes — Multi-Tent Overview

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/screenshots/dashboard-overview-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./docs/images/screenshots/dashboard-overview-light.webp">
  <img alt="KrautControl All Growboxes multi-tent overview dashboard showing Flower Tent 1 and Drying Tent 60/60" src="./docs/images/screenshots/dashboard-overview-dark.webp">
</picture>

| Shared Lung Room & HRV/ERV | Drying (`60/60`) & Curing Jars |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./docs/images/screenshots/dashboard-lung-room-dark.webp"><source media="(prefers-color-scheme: light)" srcset="./docs/images/screenshots/dashboard-lung-room-light.webp"><img alt="KrautControl dedicated Lung Room dashboard with absolute humidity and HRV/ERV control" src="./docs/images/screenshots/dashboard-lung-room-dark.webp"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="./docs/images/screenshots/dashboard-drying-dark.webp"><source media="(prefers-color-scheme: light)" srcset="./docs/images/screenshots/dashboard-drying-light.webp"><img alt="KrautControl Drying 60/60 equilibrium and Curing Jars dashboard" src="./docs/images/screenshots/dashboard-drying-dark.webp"></picture> |

| Regulated Devices, `P0`–`P4` & Climate Sensors | Dedicated Camera Card & Recent Strip |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./docs/images/screenshots/subview-devices-dark.webp"><source media="(prefers-color-scheme: light)" srcset="./docs/images/screenshots/subview-devices-light.webp"><img alt="KrautControl Regulated Devices table showing Canopy and Lower sensor placements and P0 to P4 priority badges" src="./docs/images/screenshots/subview-devices-dark.webp"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="./docs/images/screenshots/dashboard-camera-dark.webp"><source media="(prefers-color-scheme: light)" srcset="./docs/images/screenshots/dashboard-camera-light.webp"><img alt="KrautControl dedicated Tent Camera card with Canopy Cam preview, Snapshot, Compare, Timelapse, and 5-photo recent strip" src="./docs/images/screenshots/dashboard-camera-dark.webp"></picture> |

### Grow Journal, Phase Plan & Harvest Readiness

Track runs, multi-photo notes, structured 3-segment trichome logs, phase plans, Harvest Readiness, power breakdown, carbon-filter wear, and one-click `MD` / `JSON` / `ZIP` exports alongside live phase tips:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/screenshots/subview-journal-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./docs/images/screenshots/subview-journal-light.webp">
  <img alt="KrautControl Grow Journal, interactive timeline with trichome logs, phase tips, Harvest Readiness, and power breakdown sidebar" src="./docs/images/screenshots/subview-journal-dark.webp" width="760">
</picture>

More views — including the searchable **Settings Hub**, Irrigation & Root-Zone, Field Guide Diagnostics, Targets, Hardware Advisor, and the Setup Wizard — live in the [Dashboard Guide](./docs/DASHBOARD.md#screenshots) and [Setup Guide](./docs/SETUP.md#screenshots).

## Kraut Field Guide

A science-backed, bilingual growing handbook in **English** and **German** — covering tent sizing, genetics, light, Leaf VPD, substrates, nutrients, training, pest management, harvest, curing, and psychrometric physics. Every target matches KrautControl's built-in profiles.

- 📘 **[Kraut Growing Field Guide (English)](./docs/guide/en/README.md)**
- 📗 **[Kraut-Praxis-Handbuch (Deutsch)](./docs/guide/de/README.md)**

Inside Home Assistant, the **Field Guide** dashboard tab turns the handbook into an interactive cockpit companion:

- **Symptom & Pest Triage** — 27 illustrated leaf, root, and pest diagnostics with live tent readings and *"often confused with"* checks.
- **Four Live Calculators** — PPFD ↔ DLI, Leaf VPD & dew-point, Night-Spike & `g/m³` air exchange, and EC ↔ PPM / RO water mix, pre-filled from your active tent.
- **Targets, Glossary & Hardware Advisor** — live *Actual vs. Target* progression chart, 80-term searchable glossary, phase tips, and a data-driven **My Setup** advisor that recommends brand-neutral upgrades only when real telemetry shows a bottleneck.
- **Opt-In Read-Only AI Grow Check** — multi-turn follow-up chat via HA `ai_task` with selectable telemetry sources, multi-camera & ephemeral photo attachments, bilingual prompt chips, and one-click **Save to journal** (strictly read-only; never actuates hardware).

| Interactive Calculators (Live Tent Sync) | Read-Only AI Grow Check |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./docs/images/screenshots/field-guide-calculators-dark.webp"><source media="(prefers-color-scheme: light)" srcset="./docs/images/screenshots/field-guide-calculators-light.webp"><img alt="KrautControl Field Guide interactive calculators synced with live tent sensors" src="./docs/images/screenshots/field-guide-calculators-dark.webp"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="./docs/images/screenshots/field-guide-ai-check-dark.webp"><source media="(prefers-color-scheme: light)" srcset="./docs/images/screenshots/field-guide-ai-check-light.webp"><img alt="KrautControl Field Guide read-only AI Grow Check tab with telemetry snapshot and follow-up chat" src="./docs/images/screenshots/field-guide-ai-check-dark.webp"></picture> |

## Quick Start

### Requirements

- **Home Assistant `2026.12.3`** or newer
- At least one **temperature** and one **humidity** sensor inside the tent
- Everything else — lights, fans, climate helpers, valves, cameras — is optional and safe to add mid-grow

> [!NOTE]
> **New to Home Assistant?** Pair your temperature/humidity sensor (Zigbee, Thread, ESPHome, or BLE) and any smart plugs in Home Assistant first so they appear in your entity list. Start in **Advisor (shadow mode)** for 24 hours to verify readings and schedules before handing over live control.

### 1. Install via Home Assistant Marketplace

1. Open **Settings → Marketplace** in Home Assistant.
2. Select **Add from link**, enter `https://github.com/manndreas/kraut-control`, and connect GitHub when prompted for the custom repository.
3. Install **KrautControl** and restart Home Assistant *(or follow [Manual Installation](./docs/SETUP.md#manual-installation))*.
4. Go to **Settings → Devices & services → Add integration → KrautControl**.

### 2. Complete the 60-Second Setup

1. **Tent & genetics** — name, temperature/humidity sensors, Photoperiod or Autoflower, current phase and phase day.
2. **Core devices** — grow light, lights-on time, exhaust fan, carbon filter, and circulation fans.
3. **Climate helpers & mode** — optional humidifier, dehumidifier, heater, or AC, and starting mode (*Autopilot*, *Manual*, *Advisor*, or *Standby*).

Expand anytime from the integration page: add a **Lung Room**, **Irrigation Zones**, **Custom Phase Recipes**, **Curing Jars**, or **Device Wiring**, plus cameras, door/leak, PPFD/CO₂, and power sensors. See the [Setup, Multi-Tent & Subentry Guide](./docs/SETUP.md).

## Hardware, Automations & Localization

KrautControl is **100% brand-agnostic** — if a device exists in Home Assistant, KrautControl can coordinate it.

| Layer | Supported Entities & Hardware |
| --- | --- |
| **Sensors** | Temperature, humidity, IR leaf temperature, soil moisture (VWC), power/energy, CO₂, PPFD or illuminance (`lx` auto-converted), reservoir EC / pH / water temp, door/window contacts, leak & float sensors, outdoor weather, and BLE jar hygrometers. |
| **Actuators** | `light`, `fan`, `switch`, `number` (`0–10 V` / PWM dimmers), `select` (stepped speeds & dimmers), `humidifier`, `climate`, `valve`, and `cover`. |
| **Composite Adapters & Wiring** | Native adapters for **AC Infinity UIS**, **Meltem room ventilation**, and **switched dimmers** (`switch` + `0–10 V`/PWM for `0 W` dark-period cutoffs), plus **Device Wiring** subentries to pair any actuator with a separate smart plug or power meter. See [Hardware Recipes](./docs/HARDWARE_RECIPES.md). |

### Native Automations & Bilingual UI

- **10 native triggers & conditions:** `condensation_risk`, `dark_period_light_leak`, `device_fault`, `irrigation_lockout`, `curing_burp_needed`, `drying_equilibrium_ready`, `device_at_capacity`, `action_hint_active`, `phase_plan_due`, and `harvest_slot_open` — plus an importable critical-alert blueprint and service actions for run lifecycle, light-schedule shifts, snapshots, `v1` exports, and opt-in AI grow checks.
- **Full English & German localization:** Every config flow, entity, Activity Log entry, dashboard card, Settings Hub item, Setup Advisor hint, and Field Guide chapter is localized via centralized JSON catalogs so community languages can be added without code changes.

## Safety & Responsibility

> [!IMPORTANT]
> KrautControl coordinates local Home Assistant entities and **does not replace hardware safety**. Always use RCD/GFCI-protected circuits and keep local Zigbee / ESPHome / Shelly / Matter cutoffs for pumps and heaters in case a cloud-backed device loses its connection.

- **Monitoring, not dosing:** Reservoir EC, pH, and water temperature are monitored with drift alerts; active nutrient and acid dosing is intentionally not part of the current scope.
- **Local laws:** Rules for home cultivation differ widely between countries and regions — please check and follow the laws that apply to you.

## Documentation

### Using KrautControl

| Guide | Covers |
| --- | --- |
| [Setup, Multi-Tent & Subentry Guide](./docs/SETUP.md) | Marketplace & manual install, 3-step wizard, subentries, and multi-tent layouts |
| [Hardware Recipes](./docs/HARDWARE_RECIPES.md) | Tested setups for LED dimmers, AC Infinity UIS, EC fans, HRV/ERV, and smart plugs |
| [Built-In Multi-Tent Dashboard](./docs/DASHBOARD.md) | All sidebar views, custom cards, Settings Hub, YAML export, and full screenshot gallery |
| [Controls, Entities & Service Actions](./docs/CONTROLS.md) | Complete entity reference, *"Where is each setting?"* finder, and service actions |
| [Growth Phases, Leaf VPD & Coupled Physics](./docs/PHASES_AND_VPD.md) | Lifecycle profiles, Leaf-VPD math, sensor placement, stratification, and priority rules |
| [Modular Irrigation & 5-Layer Watchdogs](./docs/IRRIGATION.md) | Interval & Pulse/Soak crop steering, VWC bands, and flood/dry-run safety |
| [Drying (`60/60`) & Curing Jars](./docs/DRYING_AND_CURING.md) | `60/60` drying equilibrium, BLE jar hygrometers, and burp notifications |
| [Grow Report Export Format (`v1`)](./docs/EXPORT_FORMAT.md) | `MD` / `JSON` (`report.json` schema) / `ZIP` bundles, `climate.csv`, and timelapses |
| [Alert Blueprint & Automation Examples](./docs/AUTOMATION_EXAMPLES.md) | Critical safety blueprint, native triggers/conditions, and YAML recipes |
| [Diagnostics, Repairs & Troubleshooting](./docs/DIAGNOSTICS.md) | Fault codes, interactive Repair wizards, and common fixes |
| [Removing the Integration](./docs/REMOVE_INTEGRATION.md) | Clean uninstall and cleanup steps |

### Growing & Contributing

- **Field Guide:** [Kraut Growing Field Guide (English)](./docs/guide/en/README.md) · [Kraut-Praxis-Handbuch (Deutsch)](./docs/guide/de/README.md)
- **Developer Docs:** [Developer Guide](./docs/dev/DEVELOPER.md) · [Engine Overview](./docs/dev/ENGINE_OVERVIEW.md) · [ADRs](./docs/dev/ADRS.md) · [UI Style Guide](./docs/dev/UI_STYLE_GUIDE.md) · [Technical Debt](./docs/dev/TECHNICAL_DEBT.md) · [Feature Ideas](./docs/dev/IDEAS.md) · [Quality Scale](./docs/dev/INTEGRATION_QUALITY_SCALE.md)

## Contributing & Support

Bug reports, ideas, and pull requests are welcome — please read [Contributing](./CONTRIBUTING.md) and [Support](./SUPPORT.md) first. All notable changes are listed in the [Changelog](./CHANGELOG.md).

If KrautControl helps your grows, you can optionally support ongoing development via [GitHub Sponsors](https://github.com/sponsors/manndreas) or [Ko-fi](https://ko-fi.com/manndreas).

KrautControl is released under the [MIT License](./LICENSE).
