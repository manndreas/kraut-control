# KrautControl

[![Home Assistant](https://img.shields.io/badge/Home%20Assistant-2026.11%2B-18BCF2.svg?logo=homeassistant&logoColor=white)](https://www.home-assistant.io)
[![HA Marketplace Custom](https://img.shields.io/badge/HA%20Marketplace-Custom-41BDF5.svg)](https://www.home-assistant.io/integrations/marketplace)
[![Release](https://img.shields.io/github/v/release/manndreas/kraut-control)](https://github.com/manndreas/kraut-control/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/manndreas/kraut-control/ci.yml?branch=main&label=CI)](https://github.com/manndreas/kraut-control/actions/workflows/ci.yml)
[![License](https://img.shields.io/github/license/manndreas/kraut-control)](https://github.com/manndreas/kraut-control/blob/main/LICENSE)

![KrautControl banner](./docs/images/logo-banner-flipped.png)

**The physics-aware autopilot for indoor growboxes in Home Assistant.**

KrautControl (`kraut_control`) turns the sensors and devices you already have
into a coordinated grow controller — for flower tents, propagation stations,
mother cabinets, greenhouses, `60/60` drying tents, and curing jars. It steers
**Leaf VPD**, light, airflow, and irrigation from seedling to cured harvest,
keeps multiple tents from fighting over a shared room, and always puts plant,
mold, and flood safety first.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/images/screenshots/dashboard-tent-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="./docs/images/screenshots/dashboard-tent-light.png">
  <img alt="KrautControl growbox cockpit" src="./docs/images/screenshots/dashboard-tent-dark.png">
</picture>

## At a Glance

| Area | Highlights |
| --- | --- |
| 🌡️ **Leaf-VPD climate control** | Day/night Leaf VPD, dew-point spread, and absolute humidity across **Growbox ↔ Lung Room ↔ Outdoor** air — fans only ramp when the incoming air can actually cool or dry the tent. |
| 🔒 **100% local, offline & deterministic** | Runs completely offline with zero cloud dependencies, zero subscriptions, and **no AI in the control loop** — every climate and safety decision is reproducible physics and deterministic priority rules. |
| 💡 **Light & photoperiod** | Photoperiod and Autoflower schedules, 24h graphical light-cycle bar with DST-safe switch countdown, sunrise/sunset ramps, phase presets or closed-loop target PPFD, live DLI, thermal dimming, and a flowering dark-period light-leak guard. |
| 💧 **Safe irrigation** | Substrate-aware *Interval* or *Pulse & Soak* crop steering, guarded by five independent flood, dry-run, and sensor-plausibility layers. |
| 🏠 **Multi-tent & shared rooms** | `1..N` independent growboxes; tents sharing a Lung Room are arbitrated automatically so devices never work against each other. |
| 🛡️ **Safety first** | A strict 5-tier priority stack, device-fault detection, Repair wizards, and an importable critical-alert blueprint. |
| 🫙 **Drying & curing** | Dedicated `60/60` drying profile, 24 h equilibrium detection, and BLE jar hygrometers with burp alerts. |
| 📊 **Dashboard, journal & reports** | Auto-generated sidebar dashboard with live regulated-device overview (actual → target, reason, `P0`–`P4`, 1-click pause/exclusion), dedicated Lung-Room tab, native Home Assistant Activity Log, grow journal & authenticated photo/timelapse timeline across active and archived runs, and `JSON` / `Markdown` / `CSV` exports. |
| 📖 **Kraut Field Guide** | A bilingual (EN / DE), science-backed growing handbook — built into the dashboard with live tent comparisons, illustrated symptom triage, calculators, glossary, and a data-driven Hardware Advisor. |

## How It Works

<picture><source media="(prefers-color-scheme: dark)" srcset="./docs/images/how-it-works-dark.svg"><source media="(prefers-color-scheme: light)" srcset="./docs/images/how-it-works-light.svg"><img alt="KrautControl data flow: sensors, weather and the Lung-Room arbiter feed the engine, which drives your devices and the dashboard" src="./docs/images/how-it-works-dark.svg"></picture>

Every tick, KrautControl fuses your sensors, resolves the active phase targets,
and decides each actuator's state through a fixed safety order — a lower tier
can never override a higher one:

| Tier | Purpose | Examples |
| --- | --- | --- |
| **P0** | Life, property & flood safety | Water-leak lockout, irrigation pulse watchdog, critical light shutoff at `>= 43 °C` |
| **P1** | Crop-loss & mold prevention | Flowering dark-period guard, *Botrytis* dew-point and mold ceilings, thermal light dimming from `31 °C` |
| **P2** | Equipment & filter protection | Compressor cycle guards, irrigation `ΔVWC` and dry-run lockouts, carbon-filter `68% RH` cap |
| **P3** | Agronomic optimization | Leaf VPD → day/night temperature → DLI → substrate dryback |
| **P4** | Comfort & energy | Bedroom quiet hours, passive air exchange before active appliances |

Manual changes are respected: when you adjust a device yourself, KrautControl
detects it via `event.context` and places only that device on a timed
**Manual Hold** instead of fighting you — and you can explicitly pause any
individual growbox, irrigation, or Lung-Room device (`30 min`, `2 h`, `24 h`,
or *Until resumed*) from the **Regulated Devices** card or
`kraut_control.set_actuator_exclusion` while `P0` emergency cutoffs stay armed.

### Three Operating Modes

- **Autopilot** — actively controls all linked hardware.
- **Advisor (shadow mode)** — computes everything and shows recommendations
  without routine actuator switching (`P0` emergency leak and `>= 43 °C`
  thermal shutoffs remain armed). Ideal for onboarding a tent mid-grow.
- **Standby** — passive monitoring, alerts, and DLI/drying tracking only.

### Built-In Growth Profiles

*Seedling / Clone → Early Veg → Late Veg → Stretch → Early / Mid Flower → Late
Flower → Drying (`60/60`) → Curing*, each with day/night temperature, RH,
Leaf-VPD, DLI, and dew-point targets — plus your own **custom phase recipes**.
See [Growth Phases, Leaf VPD & Coupled Physics](./docs/PHASES_AND_VPD.md).

## Kraut Field Guide

A compact, science-backed growing handbook in **English** and **German** — from
tent sizing and genetics to light, Leaf VPD, substrates, nutrients, training,
pest management, harvest, and curing, with a fair look at popular myths. Every
target value matches KrautControl's built-in profiles.

- 📘 [Kraut Growing Field Guide (English)](./docs/guide/en/README.md)
- 📗 [Kraut-Praxis-Handbuch (Deutsch)](./docs/guide/de/README.md)

Inside Home Assistant, the **Field Guide** dashboard tab adds interactive
leaf-symptom and pest triage (27 cases with schematic illustrations), an
optional read-only **AI Grow Check** (with bilingual prompt chips, selectable
telemetry sources, ephemeral user photo uploads, and formatted Markdown output),
live *Actual vs. Target* tent comparisons, four live calculators (PPFD ↔ DLI, Leaf
VPD / dew-point, Night-Spike & `g/m³` air-exchange, and EC ↔ PPM / RO water
mix), a searchable glossary, phase-specific cockpit tips, and a data-driven
**My Setup & Hardware Advisor** that suggests brand-neutral upgrades only when
real runtime data shows a climate bottleneck.

## Getting Started

### Requirements

- Home Assistant **`2026.11.0`** or newer
- At least one **temperature** and one **humidity** sensor in the tent
- Everything else — lights, fans, climate devices, valves, cameras — is
  optional and can be added later

### New to Home Assistant?

KrautControl coordinates devices you have already added to Home Assistant:

1. Pair at least one tent temperature/humidity sensor (for example a Zigbee,
   Thread, ESPHome, or BLE hygrometer) and any optional smart plugs in Home
   Assistant first so their values appear in your entity list.
2. Install KrautControl via the built-in **Home Assistant Marketplace** (steps
   below).
3. Start in **Advisor (shadow mode)** for your first 24 hours if you want to
   verify readings and schedules before handing over live control.

### Installation

1. Open **Settings → Marketplace** in Home Assistant.
2. Select **Add from link**, enter
   `https://github.com/manndreas/kraut-control`, and connect GitHub when
   prompted for the custom repository.
3. Install **KrautControl**, restart Home Assistant, and continue to setup. For
   manual installation see the
   [Setup Guide](./docs/SETUP.md#manual-installation).
4. Go to **Settings → Devices & services → Add integration → KrautControl**.

### 60-Second Setup

1. **Tent & genetics** — name, temperature/humidity sensors, Photoperiod or
   Autoflower, current phase and phase day (safe to start mid-grow).
2. **Core devices** — grow light, lights-on time, exhaust fan, carbon filter,
   and circulation fans.
3. **Climate helpers & mode** — optional humidifier, dehumidifier, heater, or
   AC, and your starting mode (*Autopilot*, *Advisor*, or *Standby*).

Then grow your setup step by step from the integration page: add a shared
**Lung Room**, **Irrigation Zones**, **Custom Phase Recipes**, or **Curing
Jars**, and link optional extras such as a tent camera, door sensor, leak
sensor, PPFD sensor, CO₂ sensor, or power meters. Details in the
[Setup, Multi-Tent & Subentry Guide](./docs/SETUP.md).

## Screenshots

All screenshots adapt automatically to your GitHub light/dark theme (and both
variants are available under [docs/images/screenshots/](./docs/images/screenshots)).

| Multi-tent overview | Dedicated Lung Room |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./docs/images/screenshots/dashboard-overview-dark.png"><source media="(prefers-color-scheme: light)" srcset="./docs/images/screenshots/dashboard-overview-light.png"><img alt="KrautControl multi-tent overview dashboard" src="./docs/images/screenshots/dashboard-overview-dark.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="./docs/images/screenshots/dashboard-lung-room-dark.png"><source media="(prefers-color-scheme: light)" srcset="./docs/images/screenshots/dashboard-lung-room-light.png"><img alt="KrautControl dedicated Lung Room dashboard" src="./docs/images/screenshots/dashboard-lung-room-dark.png"></picture> |

| Field Guide — Calculators & VPD Map | Field Guide — Targets & Progression |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./docs/images/screenshots/field-guide-calculators-dark.png"><source media="(prefers-color-scheme: light)" srcset="./docs/images/screenshots/field-guide-calculators-light.png"><img alt="KrautControl Field Guide calculators and VPD map" src="./docs/images/screenshots/field-guide-calculators-dark.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="./docs/images/screenshots/field-guide-targets-dark.png"><source media="(prefers-color-scheme: light)" srcset="./docs/images/screenshots/field-guide-targets-light.png"><img alt="KrautControl Field Guide targets and progression chart" src="./docs/images/screenshots/field-guide-targets-dark.png"></picture> |

| Field Guide — My Setup & Advisor | Integration & subentries |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./docs/images/screenshots/field-guide-setup-dark.png"><source media="(prefers-color-scheme: light)" srcset="./docs/images/screenshots/field-guide-setup-light.png"><img alt="KrautControl My Setup and Hardware Advisor" src="./docs/images/screenshots/field-guide-setup-dark.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="./docs/images/screenshots/integration-overview-dark.png"><source media="(prefers-color-scheme: light)" srcset="./docs/images/screenshots/integration-overview-light.png"><img alt="KrautControl integration overview" src="./docs/images/screenshots/integration-overview-dark.png"></picture> |

More views (light / dark):
Field Guide [Diagnostics (light)](./docs/images/screenshots/field-guide-diagnostics-light.png) / [dark](./docs/images/screenshots/field-guide-diagnostics-dark.png) ·
[AI Grow Check (light)](./docs/images/screenshots/field-guide-ai-check-light.png) / [dark](./docs/images/screenshots/field-guide-ai-check-dark.png) ·
[Handbook (light)](./docs/images/screenshots/field-guide-handbook-light.png) / [dark](./docs/images/screenshots/field-guide-handbook-dark.png) ·
[Setup wizard (light)](./docs/images/screenshots/setup-step1-light.png) / [dark](./docs/images/screenshots/setup-step1-dark.png) ·
[Growbox device (light)](./docs/images/screenshots/device-growbox-light.png) / [dark](./docs/images/screenshots/device-growbox-dark.png) ·
[Irrigation zone (light)](./docs/images/screenshots/device-irrigation-zone-light.png) / [dark](./docs/images/screenshots/device-irrigation-zone-dark.png)

## Hardware Compatibility

KrautControl is **100% brand-agnostic**: if a device exists in Home Assistant,
it can be used.

- **Sensors:** temperature, humidity, soil moisture (VWC), power/energy, CO₂,
  PPFD or illuminance (`lx` is converted automatically), reservoir EC, pH, and
  water temperature, door/window contacts, leak and float sensors, outdoor
  weather, and BLE jar hygrometers.
- **Actuators:** `light`, `fan`, `switch`, `number` (e.g. `0–10 V` / PWM
  dimmers), `select` (stepped speeds and dimmers), `humidifier`, `climate`,
  `valve`, and `cover` entities.
- **Dedicated adapters:** AC Infinity UIS ports, Meltem room ventilation,
  switched dimmers (`switch` + `0–10 V`/PWM dimmer for `0 W` dark-period
  cutoffs), and power-monitored smart plugs — alongside any ESPHome, Shelly,
  Zigbee, Thread, or Matter device. See [Hardware Recipes](./docs/HARDWARE_RECIPES.md).
- **Automations:** Native triggers and conditions for `condensation_risk`,
  `dark_period_light_leak`, `device_fault`, `irrigation_lockout`,
  `curing_burp_needed`, and `drying_equilibrium_ready`, plus service actions
  for run lifecycle, snapshots, data export, and an opt-in read-only AI grow
  check.
- **Languages:** Full English and German localization across flows, entities,
  Activity Log, dashboard, Setup Advisor, and Field Guide (with centralized JSON
  translation catalogs so additional community languages can be added without
  code changes).

## Safety & Responsibility

- KrautControl coordinates local Home Assistant entities and **does not replace
  hardware safety**. Use RCD/GFCI-protected circuits, and keep local
  Zigbee / ESPHome / Shelly / Matter cutoffs for pumps and heaters in case a
  cloud-backed device loses its connection.
- Reservoir EC, pH, and water temperature are **monitored with drift alerts**;
  active nutrient and acid dosing is intentionally not part of the current
  scope.
- Rules for home cultivation differ widely between countries and regions.
  Please check and follow the laws that apply to you.

## Documentation

### Using KrautControl

- [Setup, Multi-Tent & Subentry Guide](./docs/SETUP.md)
- [Hardware Recipes & Tested Brand Setups](./docs/HARDWARE_RECIPES.md)
- [Controls, Entities & Service Actions](./docs/CONTROLS.md)
- [Growth Phases, Leaf VPD & Coupled Physics](./docs/PHASES_AND_VPD.md)
- [Modular Irrigation & 5-Layer Safety Watchdogs](./docs/IRRIGATION.md)
- [Drying (`60/60`) & Curing Jars](./docs/DRYING_AND_CURING.md)
- [Built-In Multi-Tent Dashboard](./docs/DASHBOARD.md)
- [Critical Safety Alert Blueprint & Automation Examples](./docs/AUTOMATION_EXAMPLES.md)
- [Diagnostics, Repairs & Troubleshooting](./docs/DIAGNOSTICS.md)
- [Removing the Integration](./docs/REMOVE_INTEGRATION.md)

### Growing

- [Kraut Growing Field Guide (English)](./docs/guide/en/README.md) ·
  [Kraut-Praxis-Handbuch (Deutsch)](./docs/guide/de/README.md)

### Developing

- [Developer Guide & Architecture](./docs/dev/DEVELOPER.md)
- [Master Plan & Roadmap](./docs/dev/plans/MASTER_PLAN.md)
- [Feature Ideas & Backlog](./docs/dev/IDEAS.md)
- [Integration Quality Scale Assessment](./docs/dev/INTEGRATION_QUALITY_SCALE.md)

## Contributing & Support

Bug reports, ideas, and pull requests are welcome — please read
[Contributing](./CONTRIBUTING.md) and [Support](./SUPPORT.md) first. All notable
changes are listed in the [Changelog](./CHANGELOG.md).

If KrautControl helps your grows, you can optionally support ongoing
development via [GitHub Sponsors](https://github.com/sponsors/manndreas) or
[Ko-fi](https://ko-fi.com/manndreas).

KrautControl is released under the [MIT License](./LICENSE).
