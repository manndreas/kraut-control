# KrautControl — Architecture, UX, and Feature Master Plan

> **Status:** Planning & specification phase (`v0.1.0-skeleton`)  
> **Repository / package slug:** `kraut-control`  
> **Home Assistant domain:** `kraut_control`  
> **Target distribution:** HACS & Home Assistant Marketplace

This document defines the product vision, user-experience guardrails, system
architecture, feature scope, and implementation roadmap (with progress
checkboxes) for **KrautControl**. It serves as the living design baseline to
iterate on before starting feature implementation.

---

## 1. Product Vision & Core Principles

**KrautControl** is a **100% brand- and hardware-agnostic** Home Assistant
custom integration for automated indoor growboxes, propagation stations, indoor
greenhouses, and drying tents.

1. **Autopilot by Default ("Set Up & Grow"):**
   After a minimal initial setup, automatic control is enabled out of the box
   and maintains temperature, relative humidity, VPD, photoperiod, and
   (optionally) irrigation using proven horticultural defaults.
2. **Progressive Disclosure (No Feature Bloat):**
   Despite a comprehensive feature set, daily operation stays clean and
   approachable. Optional subsystems (Lung Room coupling, Irrigation zones, CO2,
   expert tuning) only appear in forms, entities, and dashboards when configured.
3. **Physics Over Isolated Rules:**
   KrautControl models **Growbox <-> Lung Room <-> Outdoor air** as a coupled
   thermodynamic system (dew point, leaf VPD, and absolute humidity in `g/m³`),
   actively preventing actuators from fighting each other.
4. **Universal Hardware Freedom:**
   Whether a user owns a Zigbee sensor + smart plug, DIY ESPHome/Shelly
   hardware, an AC Infinity UIS controller, or Meltem room ventilation — any
   entity already exposed in Home Assistant can participate.
5. **Marketplace & Core-Grade Engineering Quality:**
   Modeled after `meltem-ha` (Python `>= 3.14`, strict Mypy & Pyright typing,
   Ruff formatting/linting, `>= 98%` statement and branch coverage, Syrupy
   snapshots, Hassfest, and HACS validation).

---

## 2. UX Strategy: Rich Capabilities Without Complexity

To keep KrautControl intuitive even with multi-zone climate control and
irrigation, four strict UX rules apply across the entire integration:

### 2.1 The 60-Second Quick Setup (`ConfigFlow`)

The initial setup wizard asks **only for essential inputs** (at most 3 concise
steps, never a "wall of settings"):

1. **Basics:** Growbox name + primary tent temperature & humidity sensor(s) +
   initial growth phase (for example *Vegetative*).
2. **Core Actuators (all optional):** Grow light, exhaust fan, circulation fan(s).
3. **Climate Helpers (all optional):** Humidifier, dehumidifier, heater / AC.

Finishing setup immediately starts **Autopilot Mode** using the target corridor
of the selected growth phase.

### 2.2 Modular Expansion via `ConfigSubentries`

Optional subsystems are **never** crammed into a monolithic configuration form.
Instead, users add or edit modular building blocks (`ConfigSubentryFlow`) right
on the integration page:

- **Module "Lung Room":** Links room temperature/humidity sensors, window/door
  contact sensors, room ventilation, room humidifier/dehumidifier, room
  heating/AC, or shading covers.
- **Module "Irrigation Zone" (`1..N` zones):** Supports either one shared tent
  watering pump/valve *or* independent per-plant/per-pot zones (each with its
  own pump/valve, optional soil moisture sensor, and safety limits).
- **Module "Custom Phase Recipe":** Allows users to define custom growth,
  drying, or curing profiles alongside the built-in presets.

### 2.3 Zero Entity Spam (*Capability-Driven Entities*)

- **Dynamic entity creation:** Entities are instantiated strictly for configured
  capabilities (no irrigation controls without a pump/valve, no CO2 sensors
  without CO2 hardware, no lung-room diagnostics without a lung room).
- **Clean Device Card hierarchy:**
  - **Primary Controls & Sensors (always visible, ~6-8 items):** Main climate /
    mode control, active growth phase selector, Autopilot switch, Maintenance
    Pause button, live VPD, plain-language controller status, and (if
    configured) manual "Water Now".
  - **`EntityCategory.CONFIG`:** Fine-tuning parameters (day/night offsets,
    leaf-temperature offset, min/max fan bounds, quiet hours, irrigation
    thresholds).
  - **`EntityCategory.DIAGNOSTIC`:** Derived physics metrics (`g/m³`, dew-point
    spread, DLI, stability score, runtime counters), with expert-only metrics
    disabled by default (`entity_registry_enabled_default=False`).

### 2.4 Plain-Language Controller Status

Every growbox exposes a **Controller Status Sensor** (`sensor.<name>_status`)
that explains in plain language **what** KrautControl is doing right now and
**why** — for example:

- `Optimal · VPD 1.05 kPa in target range (Exhaust level 2)`
- `Humidifying · Room ventilation throttled (Outdoor air drier)`
- `Cooling · Exhaust ramped to level 6`
- `Paused · Lung room window open`
- `Maintenance pause · 18 min remaining`
- `Warning · Humidifier tank likely empty (< 2 W)`

---

## 3. System Architecture (4 Layers)

The codebase strictly separates Home Assistant-free domain logic (`engine/`)
from Home Assistant entity/service bindings (`adapters/`, platforms, flows):

### Layer 1: Multi-Zone & Sensor Fusion Layer

- **Zone 1 – Growbox / Canopy (Required):**
  - Single-sensor or multi-sensor fusion (for example *Upper / Canopy*, *Lower /
    Root zone*, *Controller probe*) with selectable weighting (*Average*,
    *Canopy priority*, *Worst-case / Max*) and automatic fallback if a sensor
    battery dies or becomes unavailable.
  - **Leaf Temperature:** Uses either a real IR leaf-temperature sensor *or* a
    configurable leaf offset (for example `-1.5 °C` under LED lighting) to
    compute accurate **Leaf VPD**.
  - Optional sensors: Light/Lux/PPFD, CO2, soil moisture/EC/soil temperature,
    tent door/zipper contact, water leak sensor, power/energy (`W` / `kWh`).
- **Zone 2 – Lung Room (Optional):**
  - Room temperature & humidity, arbitrary window/door contact sensors, room
    ventilation, room humidifier/dehumidifier, room heater/AC, window shutters.
- **Zone 3 – Outdoor Reference (Optional):**
  - `weather.*` entity or outdoor temperature/humidity sensors for outdoor
    moisture-load comparison.

### Layer 2: Psychrometrics & Physics Engine (`engine/psychrometrics.py`)

Deterministic, unit-tested calculations across all configured zones:

- **Air VPD & Leaf VPD (`kPa`)** with phase-specific target bands.
- **Dew Point (`°C`) & Dew-Point Spread:** Early condensation / bud-rot risk
  detection, especially during lights-off temperature drops.
- **Absolute Humidity (`g/m³`)** in Growbox, Lung Room, and Outdoor air:
  - Evaluates whether increasing exhaust or room ventilation will physically
    dry or humidify the tent before changing fan speeds.
  - Prevents room ventilation from exhausting freshly generated humidifier
    moisture outdoors during dry winter conditions.

### Layer 3: Universal Hardware Adapters (`adapters/`)

Maps arbitrary Home Assistant entities to standardized actuator roles:

- **Variable & Multi-Speed Fans:**
  - Standard `fan` entities (`percentage` 0-100%, `preset_mode`, or on/off)
  - **Composite controllers (for example AC Infinity UIS):** Combines `number`
    (level 0-10), `select` (mode), and optional smart-plug power monitoring
    into a single logical fan adapter
  - **Room ventilation adapters (for example Meltem):** Controls preset `select`
    entities (`inactive`, `low`, `medium`, `high`) or dual supply/extract `fan`
    entities
  - Simple `switch` fans (on/off or duty-cycle pulsing)
- **Lighting Actuators:**
  - Switchable `light`/`switch` entities plus dimmable `light` (`brightness`) or
    `number` channels (0-10 V / PWM / ESPHome / Shelly dimmers)
- **Climate & Humidity Actuators:**
  - Native `humidifier` and `climate` entities (heaters, split ACs, TRVs)
  - Generic smart plugs (`switch` / `fan`) driving standalone humidifiers,
    dehumidifiers, heat mats, or space heaters — optionally paired with a
    `sensor.*_power` (`W`) entity for health verification
- **Irrigation Actuators:**
  - `switch` or `valve` entities for pumps and solenoid valves (with optional
    flow, tank-level, or power sensors)
- **Shading (Optional):**
  - Lung-room `cover` entities for solar heat-gain protection in summer

### Layer 4: Coordinated Autopilot Controller (`engine/controller.py`)

- **Efficiency Cascade (Passive Before Active):**
  Modulates exhaust and lung-room airflow first; activates energy-intensive
  appliances (humidifier, dehumidifier, AC, heater) only when passive air
  exchange cannot physically reach the target.
- **Mutual-Exclusion Interlocks (Anti-Conflict):**
  Never heats and cools simultaneously; never humidifies against high-speed
  exhaust purging or active dehumidification; suspends CO2 injection during
  high-exhaust purges.
- **Smooth Control & Equipment Protection:**
  Damped proportional/PI stepping for variable-speed fans (no erratic ramping);
  configurable hysteresis deadbands plus **minimum on-time and minimum off-time**
  guards for smart plugs, pumps, and compressors.

---

## 4. Detailed Feature Catalog

### 4.1 Growth Phase Profiles (Lifecycle Recipes)

Built-in presets with horticulture-proven defaults (all user-overridable):

| Phase | Photoperiod | Day Temp | Night Temp | Target RH | Target VPD | Key Behavior |
| --- | --- | --- | --- | --- | --- | --- |
| **Seedling / Clone** | `18/6` | 24–25 °C | 22 °C | 70–75% | `0.4–0.8 kPa` | Gentle breeze, reduced light |
| **Early Vegetative** | `18/6` | 25 °C | 21–22 °C | 60–65% | `0.8–1.0 kPa` | Vigorous vegetative growth |
| **Late Vegetative** | `18/6` | 25 °C | 21 °C | 55–60% | `0.9–1.2 kPa` | Increased canopy airflow |
| **Stretch / Transition** | `12/12` | 24–25 °C | 22–23 °C | 52–58% | `1.0–1.3 kPa` | Tight day/night ΔT to limit stretch |
| **Early / Mid Flower** | `12/12` | 24–25 °C | 20–21 °C | 48–52% | `1.2–1.4 kPa` | Dark-period light-leak guard active |
| **Late Flower / Ripening** | `12/12` | 22–24 °C | 18–20 °C | 42–48% | `1.3–1.6 kPa` | Botrytis / mold-prevention priority |
| **Drying** | `0/24` (Off) | 18–20 °C | 18–20 °C | 55–60% | `0.7–0.9 kPa` | Light locked off, gentle indirect air, odor negative pressure |
| **Curing / Standby** | `0/24` (Off) | Monitor | Monitor | 58–62% | — | Monitoring & alerts only |

### 4.2 Lighting, Photoperiod & Plant Protection

- **Reboot-Safe Photoperiod Scheduler:** Continuously reconciles desired vs.
  actual light state based on wall-clock time (survives Home Assistant restarts
  and power outages without missed transitions).
- **Sunrise / Sunset Ramps:** Optional smooth dimming transitions for dimmable
  fixtures.
- **Pre-Lights-Off Purge:** Proactively boosts exhaust shortly before lights-off
  to buffer the humidity spike caused by cooling air.
- **Thermal Light Protection:** Dims lights down above a warning temperature
  (for example 31 °C) and triggers an emergency shutoff above a critical limit
  (for example 45 °C).
- **Power Plausibility Check & Dark-Period Guard:**
  - Alerts if the light is scheduled `on` while its power sensor reads `0 W`
    (lamp failure) or draws power while scheduled `off` (stuck relay).
  - Alerts immediately during flowering if the tent door opens during the dark
    period (light-leak protection).
- **DLI Tracking:** Computes Daily Light Integral (`mol/m²/d`) from a PPFD/Lux
  sensor or nominal fixture PPFD.

### 4.3 Ventilation, Odor Control & Bedroom Comfort

- **Negative-Pressure Guarantee:** Configurable minimum exhaust speed in
  automatic mode so the carbon filter maintains negative pressure at all times.
- **Quiet / Sleep Mode (Quiet Hours):** Optional time window capping maximum fan
  speeds when the growbox sits in a bedroom or office (safety over-temperature
  overrides still take precedence).
- **Canopy Breeze Choreography:** Continuous minimum circulation against
  stagnant microclimates, optional alternating/wave cycling between upper and
  lower fans, and automatic humidity-spike boost.

### 4.4 Modular Irrigation & Substrate Control

Enabled only when one or more **Irrigation Zones** are added:

- **Three Operating Modes (Simple to Advanced):**
  1. **Schedule / Interval Mode (no soil sensor required):** Waters every `N`
     days or `X` minutes after lights-on for `Y` seconds / `Z` ml (avoids
     nighttime watering).
  2. **Moisture Autopilot (with soil moisture sensor):** Waits for configurable
     *dryback* minimum (for example 35%) and waters in **Pulse & Soak** cycles
     (for example 15 s pump pulse -> 5 min soak pause until target 60% moisture
     is reached) to ensure even saturation without runoff overflow.
  3. **Phase-Aware Crop Steering (Optional):** Adjusts dryback targets and
     post-lights-on start delays automatically between Vegetative and Flowering
     phases.
- **Multi-Layer Flood & Hardware Safety Interlocks (Mandatory):**
  - **Max-Runtime Watchdog & Daily Cap:** Hard cutoff after `X` seconds per
    pulse and `Y` seconds per day — prevents flooding even if a soil moisture
    probe slips out of the pot or freezes!
  - **Leak-Sensor Emergency Cutoff:** Immediately locks out all pumps/valves
    when any linked `moisture` leak sensor triggers.
  - **Dry-Run & Empty-Tank Lockout:** Blocks pump operation on empty reservoir
    (float switch or abnormal pump wattage) and raises a Repair issue.
  - **Manual "Water Now" Button:** Triggers a single bounded watering pulse with
    automatic shutoff.

### 4.5 Lung-Room, Safety & Appliance Health

- **Window-Open Detection:** Automatically pauses lung-room humidifiers,
  heaters, and ACs while room windows are open.
- **Lung-Room Mold Ceiling:** Enforces a strict maximum room RH (for example
  62%) and dew-point margin so the room never risks condensation or wall mold.
- **Empty-Tank & Fault Detection:** Uses smart-plug power (`W`) or lack of
  environmental response to detect an empty humidifier/dehumidifier tank.
- **Timed Maintenance Pause:** One-click 30-minute pause for watering and plant
  care without triggering door alarms or aggressive fan ramps, automatically
  resuming Autopilot afterward.

### 4.6 Grow-Run Telemetry, Energy & Out-of-the-Box Dashboards

- **Run & Phase Day Counters:** Tracks total grow days and days/weeks in the
  current phase (for example *Flower Day 21 / Week 3*).
- **Energy & Electricity Cost (`RestoreSensor`):** Aggregates live power (`W`),
  lifetime `kWh`, and `kWh` / cost per grow run.
- **Built-in Lovelace Dashboard Strategy (`custom:kraut-control`):**
  Automatically renders a clean multi-column Home Assistant `sections` dashboard
  using native HA cards (`tile`, `heading`, `gauge`, `history-graph`) tailored
  to the configured capabilities — plus an export action for users who want to
  customize the generated YAML/JSON.
- **First-Class Home Assistant Integration:** Custom device triggers
  (`triggers.yaml`), conditions (`conditions.yaml`), service actions
  (`services.yaml`), interactive Repair flows (`repairs.py` — e.g. re-binding a
  renamed sensor entity), redacted `diagnostics.py`, and `system_health.py`.

---

## 5. Open Design Questions for Plan Iteration

Before starting Phase 1 implementation, we can refine these design choices:

- **Question A – Lung-Room State Restore:** When a growbox enters Standby or
  finishes a run, should KrautControl restore lung-room ventilation / heating to
  a user-defined baseline state?
- **Question B – Initial Irrigation Scope (`v1.0`):** Should `v1.0` focus on
  interval watering + soil-moisture *Pulse & Soak* + flood watchdogs, keeping
  EC/pH dosing pumps as read-only monitoring sensors for a later release?
- **Question C – Entity Naming Convention:** Follow standard Home Assistant
  `has_entity_name = True` with English `snake_case` keys and full `en`/`de`
  translation tables (matching `meltem-ha`)?

---

## 6. Roadmap & Progress Checklist

### Phase 0 — Concept, UX Guardrails & Repository Skeleton

- [x] Define project identity (`KrautControl` / `kraut-control` / `kraut_control`)
- [x] Adopt engineering, CI, and quality-gate standards from `meltem-ha`
- [x] Create skeleton repository with CI, release workflow, linting, and typing
- [x] Document complete architecture, progressive-disclosure UX, and irrigation plan
- [ ] Review and finalize open design questions (Section 5)

### Phase 1 — Domain Models & Psychrometrics Engine (`v0.1`)

- [ ] Typed data models for zones, phase profiles, and controller decisions (`models.py`, `const.py`)
- [ ] Psychrometrics engine (`engine/psychrometrics.py`): Air VPD, Leaf VPD, dew point, absolute humidity (`g/m³`), ventilation feasibility checks
- [ ] Multi-sensor fusion with unavailable-sensor fallback and plausibility bounds (`engine/fusion.py`)
- [ ] Built-in horticulture phase presets (*Seedling* through *Drying* & *Curing*) (`engine/profiles.py`)
- [ ] Deterministic unit tests for physics, fusion, and profiles (`>= 98%` coverage)

### Phase 2 — Universal Hardware Adapters & Quick-Setup Flows (`v0.2`)

- [ ] Adapter interfaces and implementations for `fan`, `switch`, `light`, `humidifier`, `climate`, `number`, `select`, `valve`, `cover`
- [ ] Composite adapters for **AC Infinity UIS** (`number` 0-10 + `select` + plug) and **Room Ventilation / Meltem**
- [ ] Concise 3-step `ConfigFlow` (60-second setup, Autopilot enabled by default)
- [ ] `OptionsFlow` & `ConfigSubentryFlow` for modular add-ons (*Lung Room*, *Irrigation Zones*, *Custom Phase Recipes*)
- [ ] Config-entry schema versioning and migration scaffolding (`migration.py`)
- [ ] Full flow and adapter test coverage, including `data_description` completeness checks

### Phase 3 — Climate, Photoperiod & Fan Autopilot (`v0.3`)

- [ ] Coordinated climate/VPD controller (passive-before-active cascade, anti-conflict matrix, damped PI/stepped curves, min on/off cycle guards)
- [ ] Reboot-safe photoperiod scheduler with sunrise/sunset ramps, pre-lights-off purge, and DLI calculation
- [ ] Plant & hardware protection: thermal light dimming/cutoff, flowering dark-period guard, light wattage plausibility check
- [ ] Comfort & room coordination: negative-pressure floor, quiet/sleep hours, window-open pause, lung-room mold ceiling
- [ ] Appliance health: empty-tank detection via smart-plug wattage / response tracking + timed Maintenance Pause
- [ ] Standalone 24h climate simulator under `tools/` + deterministic scenario tests

### Phase 4 — Modular Irrigation Controller (`v0.4`)

- [ ] Subentry module supporting `1..N` independent irrigation zones (`engine/irrigation.py`)
- [ ] Mode 1: Post-lights-on schedule / interval watering (daytime-only guard)
- [ ] Mode 2: Soil-moisture autopilot with *dryback* window and *Pulse & Soak* cycles
- [ ] Mode 3: Phase-linked moisture targets (Vegetative vs. Flowering)
- [ ] Mandatory safety interlocks: max-pulse runtime watchdog, daily runtime cap, water-leak emergency cutoff, empty-reservoir lockout
- [ ] Manual bounded "Water Now" button with automatic shutoff

### Phase 5 — Entities, HA Ecosystem & Built-In Dashboard (`v0.5`)

- [ ] Capability-driven entity platforms (`climate`, `select`, `number`, `switch`, `sensor`, `binary_sensor`, `button`) with zero entity bloat
- [ ] Plain-language controller status sensor, climate stability score, grow/flower day counters, and per-run energy/cost `RestoreSensor`
- [ ] Custom device triggers (`triggers.yaml`), conditions (`conditions.yaml`), and service actions (`services.yaml`)
- [ ] Interactive Repair flows (`repairs.py`) for missing/renamed source entities and empty-tank alerts
- [ ] Redacted `diagnostics.py`, `system_health.py`, and Syrupy entity/diagnostics snapshots (`test_snapshots.py`)
- [ ] Built-in Lovelace Dashboard Strategy (`custom:kraut-control`) + dashboard configuration export action

### Phase 6 — Live Validation, Polish & HACS / Marketplace Release (`v1.0.0`)

- [ ] Real-world burn-in testing on live hardware (AC Infinity + Meltem + smart-plug humidifier)
- [ ] Local brand assets (`custom_components/kraut_control/brand/icon.png` & `logo.png`) and `icons.json`
- [ ] Complete UI and entity translations (`en`, `de`, plus additional locales)
- [ ] User documentation suite (`SETUP.md`, `CONTROLS.md`, `PHASES_AND_VPD.md`, `IRRIGATION.md`, `DASHBOARD.md`, `AUTOMATION_EXAMPLES.md`, `DIAGNOSTICS.md`, `REMOVE_INTEGRATION.md`)
- [ ] Internal Home Assistant Integration Quality Scale review (`docs/dev/INTEGRATION_QUALITY_SCALE.md`)
- [ ] Tag `v1.0.0`, build release archive, and publish to HACS / Home Assistant Marketplace
