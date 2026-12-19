# KrautControl — Architecture, UX, and Feature Master Plan

> **Status:** Feature-complete release candidate (`v0.12.0+`), ready for live hardware burn-in  
> **Repository / package slug:** `kraut-control`  
> **Home Assistant domain:** `kraut_control`  
> **Target distribution:** Home Assistant Marketplace

This document is the authoritative product vision, horticultural specification,
UX contract, Home Assistant integration architecture, and implementation
roadmap for **KrautControl**.

---

## 1. Product Vision & Core Principles

**KrautControl** is a **100% brand- and hardware-agnostic** Home Assistant
custom integration for automated indoor growboxes, propagation stations, mother
cabinets, indoor greenhouses, drying tents, and curing setups.

1. **Autopilot by Default — With Risk-Free Shadow Mode:**
   After a concise 3-step setup, automatic control works out of the box using
   horticulture-proven defaults. Growers adopting KrautControl mid-grow can
   alternatively run **Advisor (Shadow) Mode** first to observe every computed
   decision before handing over live actuators.
2. **Unlimited Multi-Tent Freedom (`1..N` Growboxes):**
   Supports any number of independent growboxes — from a single bedroom tent to
   a multi-tent perpetual harvest (propagation, mother, veg, flower, drying)
   across separate rooms or sharing the same Lung Room without actuator
   conflicts.
3. **Progressive Disclosure (Zero Feature Bloat):**
   Optional subsystems (Lung Room coupling, `1..N` Irrigation zones, Custom
   phase recipes, Curing jar sensors, expert tuning) live in modular
   `ConfigSubentries` and only appear in forms, entities, and dashboards when
   configured.
4. **Coupled Physics Over Isolated Rules:**
   KrautControl models **Growbox ↔ Lung Room ↔ Outdoor air** as a coupled
   thermodynamic system (day/night Leaf VPD, dew point, absolute humidity in
   `g/m³`, and actuator thermal side effects), preventing devices from fighting
   each other or oscillating.
5. **Respectful Coexistence With Humans & Hardware:**
   Detects manual user overrides via Home Assistant `event.context` (never
   fighting the grower while tending plants), survives Home Assistant restarts
   gracefully, protects relays/compressors/EEPROMs from chatter, and enforces
   non-negotiable safety interlocks.
6. **Marketplace & Core-Grade Engineering Quality:**
   Modeled after `meltem-ha` (Python `>= 3.14`, pure functional control core,
   strict Mypy & Pyright typing, Ruff formatting/linting, `>= 98%` statement and
   branch coverage, Syrupy snapshots, Hassfest, and Marketplace validation).

---

## 2. Multi-Tent Topology & UX Strategy

### 2.1 Unlimited Growboxes (`1..N` Independent `ConfigEntries`)

Each physical growbox (or standalone drying/curing enclosure) is modeled as its
own Home Assistant **`ConfigEntry`** (`single_config_entry = False`):

- **Complete per-tent independence:** Every growbox has its own hardware mix,
  genetics type (*Photoperiod* vs. *Autoflower*), lifecycle phase, operating
  mode, reload/disable lifecycle, diagnostics bundle, and modular
  `ConfigSubentries`.
- **Arbitrary room topologies:**
  - *Single tent, no lung room:* Standalone tent control.
  - *Multiple tents in separate rooms:* Completely independent rooms.
  - *Multiple tents sharing one Lung Room (Perpetual Harvest):* Two or more
    growboxes (for example *Veg Tent* + *Flower Tent* + *Drying Tent* in one
    basement room) can share room sensors and room actuators; a **Domain-Level
    Lung-Room Arbiter** resolves competing demands safely (see Section 3.5).

### 2.2 The 60-Second Quick Setup (`ConfigFlow`, `<= 3` Steps)

The initial wizard asks **only for essential inputs** and explicitly supports
**mid-run onboarding** (setting up KrautControl on an already running tent
without disrupting its dark period):

1. **Step 1 — Tent & Genetics Basics:**
   - Growbox name
   - Primary tent temperature & humidity sensor(s) (`multiple=True` selector:
     1 click for single-sensor setups, multi-select for multi-probe tents)
   - **Genetics type:** `Photoperiod` (default) or `Autoflower`
   - **Current growth phase** (for example *Early Flower*) + optional *Current
     day in phase* (default `1`)
2. **Step 2 — Core Tent Actuators & Photoperiod Anchor (all actuators optional):**
   - Grow light / dimmer entity + **`lights_on_time`** (prominently confirmed
     whenever a light is selected or day/night setpoints differ, preventing
     accidental light switching during an active dark period)
   - Exhaust fan + `carbon_filter_installed` toggle (default `True`)
   - Circulation fan(s)
3. **Step 3 — Climate Helpers & Initial Operating Mode (all helpers optional):**
   - Humidifier, dehumidifier, heater / AC
   - **Initial Operating Mode:** `Autopilot` (default), `Advisor (Shadow Mode)`
     (compute & visualize recommendations only), or `Standby (Monitor Only)`

### 2.3 Modular Expansion via `ConfigSubentries`

Optional subsystems are added or reconfigured at any time via
`ConfigSubentryFlow` on each growbox's integration page:

- **Subentry `"lung_room"` (`0..1` per growbox):**
  Links room temperature/humidity sensors, window/door contacts, room
  ventilation (e.g. Meltem), room humidifier/dehumidifier, room heater/AC,
  shading covers, and standby release policy. Includes a **1-click "Share
  existing Lung Room"** preset when another growbox already configured that
  room.
- **Subentry `"irrigation_zone"` (`0..N` per growbox):**
  Supports either one shared tent pump/valve *or* independent per-pot/per-bed
  zones — each with its own substrate preset (*Standard Soil*, *Living Soil*,
  *Coco / Rockwool*), pump/valve, optional moisture/EC/temperature sensors, and
  mandatory flood watchdogs.
- **Subentry `"phase_recipe"` (`0..N` per growbox):**
  User-defined custom growth, crop-steering, drying, or Lotus-cure profiles
  alongside the built-in presets.
- **Subentry `"curing_container"` (`0..N` per growbox):**
  Lightweight monitoring for BLE hygrometers placed inside curing jars or Grove
  Bags (tracks cure days and triggers burp / over-humidity alerts above `64%`).

### 2.4 Zero Entity Spam & Recorder-Clean Status UX

- **Capability-driven entity instantiation:** Entities are created strictly for
  configured capabilities (no irrigation entities without an irrigation zone, no
  CO2 metrics without CO2 hardware, no lung-room diagnostics without a lung
  room).
- **Clean Device Card hierarchy:**
  - **Primary Controls & Sensors (~6–8 items):** Operating mode `select`
    (`autopilot` / `advisor` / `standby`), active growth phase `select`,
    Maintenance Pause & Resume Autopilot `button`s, live Leaf VPD `sensor`,
    controller status `sensor`, and (if configured) bounded "Water Now".
  - **`EntityCategory.CONFIG`:** Fine-tuning numbers/switches (day & night leaf
    offsets, VPD/temp offsets, min/max fan bounds, quiet hours, irrigation
    thresholds).
  - **`EntityCategory.DIAGNOSTIC`:** Derived physics metrics (`g/m³`, dew-point
    spread, DLI, AKF wear hours, stability score, runtime counters), with
    expert-only metrics disabled by default
    (`entity_registry_enabled_default=False`).
- **Recorder-Friendly Status & Countdown UX (No DB Bloat):**
  - `sensor.<name>_status` uses **`SensorDeviceClass.ENUM`** with translated
    `translation_key` states (`optimal`, `cooling_passive`, `cooling_active`,
    `heating`, `humidifying`, `dehumidifying`, `pre_dark_purge`,
    `paused_door_open`, `paused_window_open`, `paused_maintenance`,
    `inspection_light`, `manual_override`, `advisor_observing`, `standby`,
    `fault_empty_tank`, `emergency_thermal_cutoff`, `emergency_leak_lockout`).
    This yields clean 24h history bars, full bilingual (`en` / `de`) localization, and zero
    Recorder spam from fluctuating decimals.
  - Structured context attributes (`reason_key`, `limiting_factor`,
    `active_priority`, `advisor_recommendation`) explain *why* without churning
    the state string every second.
  - Active timers (`maintenance_pause_ends_at`, `manual_hold_ends_at`) use
    **`SensorDeviceClass.TIMESTAMP`**, letting the Home Assistant frontend
    render live *"in 18 minutes"* countdowns with **zero** per-minute database
    writes.
  - The built-in Lovelace dashboard combines status enum + reason into a rich
    human-readable banner (e.g. *"Humidifying · Room ventilation throttled
    because outdoor air is drier"*).

---

## 3. System Architecture (5 Clean Layers)

The codebase strictly separates a **pure functional, clock-free Python domain
core** (`engine/`) from Home Assistant state/event/service bindings
(`adapters/`, `coordinator.py`, platforms, flows):

### 3.1 Layer 1 — Multi-Zone & Sensor Fusion (`engine/fusion.py`)

- **Zone 1 – Growbox / Canopy (Required):**
  - Single-sensor or multi-sensor fusion (*Upper / Canopy*, *Lower / Root zone*,
    *Controller probe*) with selectable weighting (*Average*, *Canopy priority*,
    *Worst-case / Max*), outlier rejection, and automatic fallback when a battery
    sensor drops offline.
  - **Dynamic Leaf Temperature Model:**
    - Uses a real IR leaf-temperature sensor (clamped to a plausible `T_air ±
      5.0 °C` window so misaligned probes pointing at LEDs or wet soil cannot
      corrupt VPD), **or**
    - Separate **`day_leaf_temp_offset`** (default `-1.5 °C` under LED
      transpiration) and **`night_leaf_temp_offset`** (default `0.0 °C`, stomata
      closed) with a **15-minute stomatal ramp** across light transitions so
      nighttime Leaf VPD is never falsely underestimated.
  - Optional tent sensors: Light/Lux/PPFD, CO2, substrate VWC/EC/temperature,
    tent door/zipper contact, floor leak sensor, smart-plug power/energy (`W` /
    `kWh`).
- **Zone 2 – Lung Room (Optional Subentry):**
  - Room temperature & humidity, window/door contacts, room ventilation, room
    humidifier/dehumidifier, room heater/AC, solar shading covers.
- **Zone 3 – Outdoor Reference (Optional):**
  - `weather.*` entity or outdoor temperature/humidity sensors for absolute
    moisture-load comparison.

### 3.2 Layer 2 — Psychrometrics & Actuator Thermodynamics (`engine/psychrometrics.py`)

Deterministic pure-Python physics across all configured zones:

- **Air VPD & Leaf VPD (`kPa`)** with phase-specific target bands.
- **Dew Point (`°C`) & Dew-Point Spread (`T_leaf - T_dew`):** Early microclimate
  condensation and *Botrytis* (bud rot) risk detection during lights-off drops.
- **Absolute Humidity (`g/m³`) & Ventilation Feasibility:**
  - Computes exact moisture gradients across Growbox, Lung Room, and Outdoor air
    before modulating fans — never ramping room ventilation to "dehumidify" on a
    muggy summer evening when outdoor `g/m³` is higher than indoor `g/m³`, and
    never exhausting expensive humidifier mist outdoors in dry winter air.
- **Coupled Actuator Side-Effect Model:**
  - Accounts for real appliance physics so actuators never trap each other in
    oscillations (e.g. a compressor dehumidifier removes `g/m³` *and* injects
    sensible + latent condensation heat; an ultrasonic humidifier adds `g/m³`
     with slight adiabatic cooling; resistive heating lowers RH at constant
    `g/m³`).

### 3.3 Layer 3 — Universal Hardware Adapters & Override Tracking (`adapters/`)

Maps arbitrary Home Assistant entities to standardized capability roles with
hardware-protective write discipline:

- **Variable & Multi-Speed Fans:**
  - Standard `fan` entities (`percentage` 0–100%, `preset_mode`, or on/off).
  - **Composite controllers (e.g. AC Infinity UIS):** Combines `number` (level
    `0–10`), `select` (mode), and optional power sensor; verifies that the port
    is in HA-controllable manual mode rather than fighting an active internal
    controller `Auto`/`VPD` mode.
  - **Room ventilation adapters (e.g. Meltem):** Controls preset `select`
    entities (`inactive`, `low`, `medium`, `high`) or supply/extract `fan`s.
  - Simple `switch` fans (on/off or bounded duty-cycle).
- **Lighting Actuators:**
  - Switchable `light`/`switch` entities plus dimmable `light` (`brightness`) or
    `number` (`0–10 V` / PWM / ESPHome / Shelly) channels.
  - Configurable **`min_dim_percent` dead-zone floor** (default `10%`) so
    sunrise/sunset ramps jump cleanly from `Off -> min_dim_percent -> target`
    without flickering or stalling in LED driver cutoff zones.
- **Climate, Humidity, Irrigation & Shading Actuators:**
  - Native `humidifier` and `climate` entities, generic smart plugs (`switch`)
    with optional `sensor.*_power` (`W`) verification, irrigation `switch` /
    `valve` entities, and lung-room `cover` entities.
- **Write Coalescing, Startup Grace & `event.context` Manual Override Guard:**
  - **Startup Grace Period:** Waits for `EVENT_HOMEASSISTANT_STARTED` plus a
    configurable grace window (default `90 s`) while Zigbee/ESPHome/BLE
    entities settle out of `unknown`/`unavailable`, holding safe state without
    raising false Repair issues.
  - **Rate-Limited Idempotent Convergence:** Deduplicates identical setpoints
    and enforces `min_command_interval` deadbands on continuous actuators to
    protect Cloud APIs, Zigbee meshes, relays, and controller flash memory,
    while reconciling missed transitions if an actuator was briefly offline.
  - **Zero User Fighting (`event.context`):** Tags every integration service
    call with a tracked `Context`. If an actuator changes externally (UI click,
    physical button, vendor app) without KrautControl's context, that actuator
    enters a timed **`Manual Hold`** (default `30 min`, clearable via *Resume
    Autopilot*) while `P0`/`P1` safety interlocks remain armed.

### 3.4 Layer 4 — Priority-Driven Autopilot Engine (`engine/controller.py`)

- **Pure Functional Core (`TickSnapshot -> TickResult`):**
  `engine/` contains **zero** `homeassistant` imports, **zero** `datetime.now()`
  or `time.monotonic()` calls, and **zero** `asyncio` dependencies. Given an
  immutable `TickSnapshot`, it returns a deterministic `TickResult` (desired
  commands, next wakeup timestamp, status enum + reason, safety events, updated
  persistent counters).
- **Strict 5-Tier Priority Stack (Conflict Resolution):**
  Whenever environmental goals conflict (for example a hot, humid late-summer
  night in Week 8 of flower where running a dehumidifier adds heat), decisions
  strictly follow this hierarchy:
  1. **`P0` — Life, Property & Flood Safety:** Water-leak lockout, irrigation
     max-runtime watchdog, critical thermal light shutoff (`>= 43 °C`).
  2. **`P1` — Crop-Loss & Mold Prevention:** Photoperiod dark-period light-leak
     guard, Lung-Room mold ceiling (`RH_room_max` & dew-point margin),
     Late-Flower & Drying *Botrytis* RH/dew-point ceiling (mold prevention
     always outranks ideal temperature), thermal light dimming (`>= 31 °C`).
  3. **`P2` — Equipment & Filter Protection:** Compressor/plug minimum on/off
     cycle guards, pump `ΔVWC` & dry-run lockouts, minimum negative-pressure
     odor floor, **Carbon Filter (AKF) high-humidity cap (`<= 68% RH`)**, LED
     `min_dim_percent`.
  4. **`P3` — Agronomic Optimization:** Leaf VPD target band -> Day/Night
     temperature corridor -> DLI / sunrise-sunset curve -> substrate dryback.
  5. **`P4` — Human Comfort & Energy Efficiency:** Quiet/sleep hours fan cap,
     passive-before-active energy cascade.
- **Asymptotic Authority Check (PI Anti-Windup):**
  Uses live Lung-Room `T_lung` and `AH_lung` to detect when tent exhaust has
  physically saturated its cooling or drying authority (`T_tent <= T_lung +
  ΔT_radiation_floor` or `AH_tent ≈ AH_lung`), freezing PI integral windup so
  the exhaust fan never screams at `100%` for zero physical benefit, and
  escalating cleanly to Lung-Room conditioning or gentle LED thermal dimming.

### 3.5 Layer 5 — Domain-Level Multi-Tent Lung-Room Arbiter (`engine/arbiter.py`)

When multiple growbox `ConfigEntries` share a Lung Room (or reference overlapping
lung-room actuators), the domain coordinator aggregates each active growbox's
room request on every tick:

- **Safety & Strictest-Guard Wins:** Room window-open pauses and room mold
  ceilings apply globally. If *Tent A (Veg)* tolerates `65% RH` while *Tent B
  (Late Flower)* or *Tent C (Drying)* requires dry intake air to prevent bud
  rot, the higher-priority `P1` drying/dehumidification demand governs the
  shared room ventilation/dehumidifier while *Tent A* locally throttles its own
  exhaust or uses its local humidifier/dome.
- **Ref-Counted Standby Release:** Shared lung-room actuators are only released
  to their configured standby baseline once **all** growboxes referencing them
  enter `standby` or are unloaded.

---

## 4. Detailed Feature Catalog

### 4.1 Growth Phase Profiles & Genetics Modes

Built-in horticulture presets (all user-overridable, plus custom recipes via
subentries). Selecting **`Autoflower`** genetics applies each phase's climate,
VPD, airflow, and irrigation targets while preserving the user's chosen
vegetative photoperiod (`18/6`, `20/4`, or `24/0`) and scaling target PPFD so
DLI remains in range:

| Phase | Default Photoperiod (`Photoperiod` / `Autoflower`) | Day Temp | Night Temp | Target RH | Target Leaf VPD | Key Horticultural Behavior |
| --- | --- | --- | --- | --- | --- | --- |
| **Seedling / Clone** | `18/6` / `18/6–20/4` | 24–25 °C | 22 °C | 65–68%* | `0.4–0.8 kPa` | Gentle breeze, reduced DLI (`12–18`), *AKF cap `68%` unless dome/no-AKF set |
| **Early Vegetative** | `18/6` / `18/6–20/4` | 25 °C | 21–22 °C | 60–65% | `0.8–1.0 kPa` | Vigorous vegetative growth, moderate DLI (`20–30`) |
| **Late Vegetative** | `18/6` / `18/6–20/4` | 25 °C | 21 °C | 55–60% | `0.9–1.2 kPa` | Stronger canopy breeze, pre-flip DLI (`30–40`) |
| **Stretch / Transition** | `12/12` / unchanged | 24–25 °C | 22–23 °C | 52–58% | `1.0–1.3 kPa` | Tight day/night ΔT (`<= 2–3 K`) to limit internode stretch |
| **Early / Mid Flower** | `12/12` / unchanged | 24–25 °C | 20–21 °C | 48–52% | `1.2–1.4 kPa` | Peak DLI (`40–50`), photoperiod dark-period light-leak guard |
| **Late Flower / Ripening** | `12/12` / unchanged | 22–24 °C | 18–20 °C | 42–48% | `1.3–1.6 kPa` | `P1` *Botrytis* dew-point guard & terpene-preserving cooler finish |
| **Drying (`60/60`)** | `0/24` (Hard Lock) | 18–20 °C | 18–20 °C | 55–60% | `0.75–1.05 kPa` | Light locked off, circulation boost disabled (anti-case-hardening), odor negative pressure, equilibrium hint |
| **Curing / Standby** | `0/24` (Off) | Monitor | Monitor | 58–62% | — | Tent actuators released; optional jar/Grove-Bag hygrometer & burp alerts |

### 4.2 Lighting, Photoperiod & Plant Protection

- **Reboot-Safe Wall-Clock Scheduler:** Reconciles desired vs. actual light
  state after Home Assistant restarts and power outages without missed edges.
- **Dead-Zone-Aware Sunrise / Sunset Ramps:** Smooth transitions jumping cleanly
  across `min_dim_percent` (`0% <-> min_dim_percent <-> target%`).
- **Pre-Lights-Off Purge:** Proactively vents moisture 15–30 minutes before
  lights-off to buffer the temperature-drop RH spike.
- **Thermal Light Protection:** Linearly dims lights above a configurable
  warning threshold (default `31 °C`) and triggers a hard shutoff above critical
  limit (default `43 °C`).
- **Power Plausibility & Dark-Period Guard:**
  - Alerts if scheduled `on` with `0 W` draw (driver/lamp fault) or scheduled
    `off` with residual/full draw (stuck relay / reverse-polarity LED ghosting).
  - Raises an immediate critical alert if the tent door opens during the dark
    period of a `Photoperiod` flowering phase, and refuses (and ignores in the
    engine) the **Inspection light (10 min)** button during that dark period.
- **Photoperiod-Aware DLI Tracking:** Integrates live PPFD/Lux or nominal
  fixture PPFD into daily `mol/m²/d` (`Store`-persisted across restarts).

### 4.3 Ventilation, Odor Control, Carbon Filter Care & Bedroom Comfort

- **Negative-Pressure Odor Floor:** Enforces a configurable minimum exhaust
  level whenever odor protection is active (including `Drying`).
- **Carbon Filter (AKF) Moisture Guard & Wear Counter:** Protects activated
  carbon from waterlogging above `68% RH` and tracks humidity-weighted filter
  operating hours toward replacement reminders.
- **Quiet / Sleep Hours:** Time window capping non-emergency fan speeds for
  bedroom/office tents (`P0`/`P1` thermal and mold ceilings still override).
- **Phase-Aware Canopy Breeze Choreography:** Continuous minimum air movement,
  optional upper/lower fan wave alternation, automatic RH-spike boost during
  Veg/Flower, and **strict gentle-minimum lock during `Drying`** to prevent bud
  case hardening.

### 4.4 Tending Ergonomics (Hands-Free Plant Care)

- **Timed Maintenance Pause (`button`):** One-click 30-minute tending window
  (pauses humidifier/CO2, holds exhaust at gentle odor-safe minimum, suppresses
  nuisance door/RH alerts, optional `15%` inspection light dim so high-power LEDs
  do not blind the grower during defoliation/watering), automatically resuming
  `Autopilot` when the timer expires.
- **Optional Door-Triggered Auto-Tending:** During lights-on, opening a linked
  tent door contact sensor can automatically engage gentle tending mode and
  resume normal control 2 minutes after the zipper closes.

### 4.5 Modular Irrigation & Substrate Steering

Enabled only when one or more `"irrigation_zone"` subentries exist:

- **Substrate Presets:**
  - *Standard Soil:* Balanced moisture band and moderate soak intervals.
  - *Living Soil / Organic Peat:* Narrow moisture corridor (`45–60%`) preventing
    hydrophobic dry-out and protecting beneficial soil biology.
  - *Coco / Rockwool (Crop Steering):* Supports P1 ramp after lights-on,
    P2 maintenance pulses, pre-lights-off irrigation cutoff window, and
    vegetative vs. generative overnight dryback targets.
- **Operating Modes:**
  1. **Schedule / Interval Mode (no soil sensor required):** Waters every `N`
     days or `X` minutes after lights-on for `Y` seconds / `Z` ml (strictly
     daytime-guarded).
  2. **Moisture Autopilot (*Pulse & Soak*):** Waits for dryback threshold and
     applies short pulses separated by soak pauses (e.g. `15 s` pulse -> `5 min`
     soak) until target VWC is reached without runoff flooding.
- **Five-Layer Flood & Hardware Safety Interlocks (Non-Negotiable):**
  1. **Max-Pulse Runtime Watchdog:** Hard cutoff after `X` seconds per pulse.
  2. **Persistent Daily Cap:** Hard cutoff after `Y` seconds/ml per day
     (`Store`-persisted across HA restarts).
  3. **Closed-Loop `ΔVWC` Response Watchdog:** In *Moisture Autopilot*, locks
     out the zone and alerts if `N` pulse/soak cycles fail to raise soil
     moisture by at least `ΔVWC_min` — catching dislodged drippers, detached
     probes, or kinked lines *before* exhausting the daily cap.
  4. **Leak-Sensor Emergency Cutoff:** Immediately locks out all pumps/valves
     when any linked `moisture` leak sensor triggers.
  5. **Dry-Run & Empty-Reservoir Lockout:** Blocks pump activation on float
     switch trigger or abnormal smart-plug wattage and raises a Repair issue.
- **Read-Only Reservoir Telemetry (`v1.0`):** Optional EC (`mS/cm`), pH, and
  water temperature monitoring with out-of-range drift alerts.
- **Manual "Water Now" Button:** Executes a single watchdog-bounded pulse.

### 4.6 Grow-Run Lifecycle, Connoisseur Cure & Built-In Dashboard

- **Explicit Run Lifecycle Management:**
  Service actions and controls for `start_new_run`, `set_phase_day` (for
  mid-grow setup), and `finish_run` — archiving a compact previous-run summary
  (total days, flower days, total `kWh`, electricity cost, average VPD stability
  score) while resetting per-run counters cleanly.
- **Drying Equilibrium & Curing Jar Alerts:**
  Detects steady-state drying completion (`58–62% RH` without active humidity
  intervention over 24h) and monitors optional curing jar BLE sensors with
  automated *"Burp Jar (> 64% RH)"* notifications.
- **Thin-JS / Fat-Python Built-In Lovelace Strategy (`custom:kraut-control`):**
  - Python generates the complete Home Assistant `sections` dashboard structure
    dynamically via WebSocket (`kraut_control/dashboard_config`), paired with a
    code-split TypeScript + Lit `esbuild` frontend under `frontend/src/` that
    registers a live sidebar dashboard (`kraut-control`) by default and
    lazy-loads twelve Home Assistant–native custom cards on demand.
  - Automatically renders a **Multi-Tent Overview** tab (when `>= 2` growboxes
    are configured), **one clean main tab per Growbox** with dedicated **Grow
    Journal** and **Devices & Control** subviews, a shared **Lung Rooms** tab,
    and an interactive bilingual **Field Guide** tab, alongside a one-click
    YAML/JSON export action for custom tweaking.
- **First-Class Home Assistant Ecosystem Integration:**
  Device triggers (`triggers.yaml`), conditions (`conditions.yaml`), service
  actions (`services.yaml`), interactive Repair flows (`repairs.py`), redacted
  `diagnostics.py`, and `system_health.py`.

---

## 5. Finalized Architectural Decisions (ADRs)

| ID | Topic | Decision & Rationale |
| --- | --- | --- |
| **ADR-1** | **Multi-Tent & Lung-Room Topology** | Model each growbox as an independent `ConfigEntry` (`1..N` growboxes, `single_config_entry = False`) with 1-level `ConfigSubentries` (`lung_room`, `irrigation_zone`, `phase_recipe`, `curing_container`). Coordinate shared room actuators across multiple tents via a domain-level `LungRoomArbiter` (`engine/arbiter.py`) using the 5-tier Priority Stack. |
| **ADR-2** | **Lung-Room State Restore** | Use a **two-tier strategy** instead of stale multi-month snapshots: (1) Short transient overrides during active control (e.g. brief room fan throttling while humidifying) snapshot and restore prior state; (2) Entering `standby` or unloading (once no other active growbox shares the room) applies a user-selectable `on_standby_behavior`: `release_only` (default — stop sending commands so house automation resumes) or `apply_baseline_preset` (e.g. Meltem `low`). |
| **ADR-3** | **`v1.0` Irrigation vs. Nutrient Dosing Scope** | Scope `v1.0` strictly to water delivery (Interval + Soil-Moisture *Pulse & Soak* + Substrate Presets + 5-layer flood/`ΔVWC` watchdogs) plus **read-only** EC/pH/water-temp monitoring and drift alerts. Defer active peristaltic acid/nutrient dosing pumps (requiring calibration flows and mixing delays) to a post-`v1.0` `"nutrient_reservoir"` subentry. |
| **ADR-4** | **Entity Identity, `ClimateEntity` & Recorder Hygiene** | Enforce `has_entity_name = True`, English `snake_case` `translation_key`s, full 10-locale translations, and immutable `entry.entry_id` / `subentry.subentry_id`-based `unique_id`s (never tied to display names). Use `SensorDeviceClass.ENUM` + `SensorDeviceClass.TIMESTAMP` for status and countdowns. Primary control uses dedicated `select`/`number`/`button` entities; an optional `ClimateEntity` exposes active phase temperature bounds and treats manual setpoint changes as temporary phase offsets until the next phase change or reset. |
| **ADR-5** | **Runtime Persistence & Pure Engine Boundary** | Keep `engine/` 100% pure and clock-free (`TickSnapshot -> TickResult`). Persist operational state (run/phase timestamps, daily irrigation budgets, soak state, DLI, AKF wear hours, last-run archive) atomically via a versioned `homeassistant.helpers.storage.Store` alongside `RestoreSensor` for long-term energy statistics. |
| **ADR-6** | **Thin-JS / Fat-Python Dashboard Strategy** | Build and snapshot-test 100% of the Lovelace `sections` configuration in Python, served via WebSocket to a code-split TypeScript + Lit frontend (`frontend/src/`) and reused identically by the YAML/JSON export service. |

---

## 6. Roadmap & Progress Checklist (Vertical-Slice Delivery)

### Phase 0 — Concept, UX Guardrails & Repository Skeleton

- [x] Define project identity (`KrautControl` / `kraut-control` / `kraut_control`)
- [x] Adopt engineering, CI, and quality-gate standards from `meltem-ha`
- [x] Create skeleton repository with CI, release workflow, linting, and typing
- [x] Document complete architecture, progressive-disclosure UX, and irrigation plan
- [x] Finalize architectural decisions, multi-tent topology, and horticulture edge cases (Section 5)

### Phase 1 — Pure Domain Models, Physics & Profiles (`v0.1`)

- [x] Immutable typed models (`TickSnapshot`, `TickResult`, zones, side effects, priority levels) (`engine/models.py`, `const.py`)
- [x] Psychrometrics engine (`engine/psychrometrics.py`): Air VPD, day/night Leaf VPD with stomatal transition ramp, dew-point spread, `g/m³` feasibility, and actuator thermal side effects
- [x] Multi-sensor fusion (`engine/fusion.py`): weighting modes, IR leaf-probe plausibility clamping, outlier filtering, and offline-sensor fallback
- [x] Built-in phase & substrate profiles (`engine/profiles.py`): *Seedling* through *Drying (`60/60`)* & *Curing*, decoupled `Photoperiod` vs. `Autoflower` genetics, AKF humidity ceiling
- [x] Deterministic unit & property-based tests (`>= 98%` statement and branch coverage)

### Phase 2 — Universal Hardware Adapters, Flows & Persistence (`v0.2`)

- [x] Hardware adapters (`adapters/`) for `fan`, `switch`, `light` (with `min_dim_percent`), `humidifier`, `climate`, `number`, `select`, `valve`, `cover`
- [x] Composite adapters for **AC Infinity UIS** (with controller mode-conflict check) and **Room Ventilation / Meltem**, plus write coalescing / rate limiting
- [x] Startup grace-period manager & `event.context`-based Manual Override tracker (`Manual Hold` + auto-resume)
- [x] Concise 3-step `ConfigFlow` (multi-tent ready, mid-run `lights_on_time` + phase day support, `Autopilot` / `Advisor` / `Standby` selection)
- [x] `OptionsFlow`, `ConfigSubentryFlow` scaffolding (`lung_room` with 1-click room sharing, `irrigation_zone`, `phase_recipe`, `curing_container`), versioned `Store`, and `migration.py`
- [x] Full flow, adapter, and `data_description` completeness tests

### Phase 3 — Climate/Light Autopilot, Multi-Tent Arbiter & Core Entities (`v0.3` Live Dogfood Slice)

- [x] Priority-driven controller (`engine/controller.py`): 5-tier priority stack, passive-before-active cascade, PI control with asymptotic authority anti-windup, min on/off guards
- [x] Domain-level Multi-Tent `LungRoomArbiter` (`engine/arbiter.py`) + two-tier lung-room standby restore
- [x] Reboot-safe photoperiod scheduler, sunrise/sunset ramps, pre-lights-off purge, DLI integrator, thermal dimming/shutoff, wattage plausibility, and flowering dark-period guard
- [x] Tending & connoisseur features: timed Maintenance Pause (with inspection dim), door auto-tending, AKF wear counter, `Drying` anti-case-hardening & equilibrium detector, `Curing` jar alerts
- [x] Coordinator + Core HA Entity Platforms (`select`, `sensor` incl. `ENUM` status & `TIMESTAMP` timers, `binary_sensor`, `number`, `switch`, `button`, optional `climate`) — **enables live dogfooding in `Advisor` and `Autopilot` modes!**
- [x] Standalone multi-day physics/controller simulator under `tools/` + scenario & invariant tests

### Phase 4 — Modular Irrigation & Substrate Steering (`v0.4`)

- [x] Pure irrigation state machine (`engine/irrigation.py`) supporting `1..N` independent zones and substrate presets (*Standard Soil*, *Living Soil*, *Coco / Rockwool*)
- [x] Schedule/interval watering mode (daytime-guarded) and Moisture Autopilot (*Pulse & Soak* with vegetative/generative crop-steering windows)
- [x] Mandatory 5-layer safety interlocks: pulse watchdog, `Store`-persisted daily cap, closed-loop `ΔVWC` response watchdog, leak-sensor emergency lockout, empty-tank/wattage lockout
- [x] Read-only EC, pH, and reservoir temperature monitoring + drift alerts + bounded "Water Now" button

### Phase 5 — Built-In Dashboard, Repairs & HA Ecosystem Polish (`v0.5`)

- [x] Thin-JS / Fat-Python Lovelace Dashboard Strategy (`custom:kraut-control`) with Multi-Tent Overview + per-growbox capability tabs + YAML/JSON export service
- [x] Run lifecycle actions (`start_new_run`, `set_phase_day`, `finish_run`) + per-run energy/cost `RestoreSensor` & last-run archive
- [x] Custom device triggers (`triggers.yaml`), conditions (`conditions.yaml`), and service actions (`services.yaml`)
- [x] Interactive Repair flows (`repairs.py`) for renamed/missing entities, AC Infinity mode conflicts, and irrigation `ΔVWC`/lockout resets, plus auto-clearing empty-tank warning notices (`is_fixable=False`)
- [x] Redacted `diagnostics.py`, `system_health.py`, and Syrupy entity/dashboard/diagnostics snapshots (`test_snapshots.py`)

### Phase 6 — Live Burn-In, Documentation & Marketplace Release (`v1.0.0`)

- [ ] Multi-week live burn-in validation (single-tent & multi-tent shared lung-room scenarios with external controllers, Meltem, smart plugs, and BLE sensors)
- [x] First-run dogfooding UX & control refinements ([archive/2026-12-10_DOGFOOD_UX_REFINEMENT_PLAN.md](../archive/plans/2026-12-10_DOGFOOD_UX_REFINEMENT_PLAN.md)): convergence-aware override tracker, contact open-delay hysteresis, circulation & grow-light modes, smart Lung-Room standby & telemetry suite, tent camera, and auto-registered sidebar dashboard
- [x] Device & sensor fault detection (`device_fault`), importable critical safety & outage alert blueprint, and optional appliance/pump power-sensor bindings (`v0.7.0`)
- [x] Grow run lifecycle UX, multi-run history, and data export ([archive/2026-12-10_RUN_LIFECYCLE_AND_EXPORT_PLAN.md](../archive/plans/2026-12-10_RUN_LIFECYCLE_AND_EXPORT_PLAN.md)): confirmation-protected dashboard run buttons, interactive `OptionsFlow` run management, drying-safe multi-run archive with phase timelines, optional auto-export backups, and `kraut_control.export_run_data` (`JSON`/`Markdown`/`CSV` + HA Long-Term Statistics)
- [x] Lights-on camera JPEG report snapshots, on-demand `kraut_control.capture_snapshot`, and animated timelapse `.gif` generation embedded in exported grow reports (`snapshots.py`)
- [x] `v0.8.0` bugfix, UX & reliability hardening: `dark_period_light_leak` binary sensor/trigger/condition/blueprint, full-range `ppfd_target` with occlusion guard, direct thermostat-to-offset sync, localized live-refreshing dashboard, persisted manual holds, shared Lung-Room reconfigure sync, TRV setback fallback, dropdown-drying archive protection, and bilingual 10-chapter **Kraut Field Guide** (`docs/guide/{en,de}/`, `frontend/field_guide.py`, `custom:kraut-control-field-guide-card`)
- [x] `v0.8.1` Field Guide accuracy review (EN/DE guide, dashboard card & phase tips), inspection-light flowering dark-period guard, and root README overhaul
- [x] `v0.9.0` Q&A refinement waves ([archive/2026-12-11_QA_ROUND1_ACTION_PLAN.md](../archive/plans/2026-12-11_QA_ROUND1_ACTION_PLAN.md)): Hardware Recipes guide, WebRTC camera card option, switched-dimmer `0 W` dark-period adapter, Chapter 10 physics & formulas, and active tent target override callouts
- [x] `v0.10.0` Ideas & safety hardening ([archive/2026-12-12_QA_ROUND2_ACTION_PLAN.md](../archive/plans/2026-12-12_QA_ROUND2_ACTION_PLAN.md)): dedicated Lung Room dashboard tab & live room controls, native HA Activity Log (`logbook.py`), My Setup & Hardware Advisor (`setup_advisor.py`), live Field Guide tent comparisons, 27 illustrated triage symptoms, 4 live calculators, 54-term bilingual glossary, opt-in read-only `kraut_control.analyze_growbox` + AI Grow Check blueprint, centralized EN/DE `i18n.py` + `locale/` catalogs, interactive Field Guide card, and irrigation/dark-period safety hardening
- [x] `v0.11.0` Q&A Round 3 & interactive dashboard cards ([archive/2026-12-15_QA_ROUND3_ACTION_PLAN.md](../archive/plans/2026-12-15_QA_ROUND3_ACTION_PLAN.md)): modular View & Section strategies, standalone self-hydrating cards, 24h Light Cycle card, Regulated Devices exclusion card, Grow Journal & photo timeline, and collapsible subentry forms
- [x] `v0.12.0` Wishlist UX overhaul & deep review (`R1`–`R16`): TypeScript + Lit code-split frontend with Vitest + real-Chromium browser tests, per-tent **Grow Journal** and **Devices & Control** subviews, Climate History chart with WebSocket push subscriptions, Grow Journal 2.0 + ZIP bundles, HRV/ERV & odor negative pressure, standalone AI Check tab, and 80-term glossary
- [x] Home Assistant–first UI & UX redesign across all 9 Lovelace cards ([UI_STYLE_GUIDE.md](../UI_STYLE_GUIDE.md)): unified design tokens, integrated Cockpit alerts/timers and Climate target gauge, decluttered Grow Journal with Photos gallery & Export drawer, live Phase Tip section, and complete 6-tab Field Guide overhaul
- [x] Dashboard UX & card architecture v2 ([2026-12-18_DASHBOARD_UX_V2_PLAN.md](../archive/plans/2026-12-18_DASHBOARD_UX_V2_PLAN.md)): cross-view consistency pass, Cockpit mode/phase guardrails, removal of redundant `report-download-card`, Field Guide tab lazy-loading, and 4 new domain cards (`Irrigation`, `Drying & Curing`, `Run/Energy/Maintenance`, `Growbox Overview`)
- [x] Local brand assets (`custom_components/kraut_control/brand/icon.png` & `logo.png`) and `icons.json`
- [x] Complete UI, runtime, and entity translations (`en` and `de`, structured for community locales)
- [x] User documentation suite (`SETUP.md`, `CONTROLS.md`, `PHASES_AND_VPD.md`, `IRRIGATION.md`, `DRYING_AND_CURING.md`, `DASHBOARD.md`, `AUTOMATION_EXAMPLES.md`, `DIAGNOSTICS.md`, `REMOVE_INTEGRATION.md`)
- [x] Internal Home Assistant Integration Quality Scale review (`docs/dev/INTEGRATION_QUALITY_SCALE.md`)
- [ ] Tag `v1.0.0`, build release archive, and publish to Home Assistant Marketplace

### Post-`v1.0` Backlog

Deferred post-`v1.0` ideas and future feature wishes are tracked centrally in
[IDEAS.md](../IDEAS.md).
