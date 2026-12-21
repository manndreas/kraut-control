# Feature Ideas & Backlog

Single source of truth for open **KrautControl** feature wishes, prioritized
next steps, open design decisions, and deferred post-`v1.0` enhancements.

Completed ideas (`#1`, `#4`, `#6`, `#9–#19`) live in
[archive/IDEAS_ARCHIVE.md](./archive/IDEAS_ARCHIVE.md), and past Q&A rounds /
shipped plans live in [archive/](./archive/README.md). Original idea numbers
are preserved for traceability.

Once an idea is selected for implementation, either build it directly (for
compact `S`/`M` slices) or promote it into a dedicated vertical-slice plan
under [docs/dev/plans/](./plans) (mandatory for `P0` safety subsystems).

## Status & Effort Legend

- **Status:** `Idea` · `Planned` · `Implemented` · `Declined`
- **Effort:** `S` (compact, single slice) · `M` (moderate, 1–2 sessions) · `L`
  (major subsystem)
- **Risk:** `Low` (docs/UI) · `Medium` (store/flow/engine) · `High` (`P0`
  safety: flood, gas, chemical dosing)

## Prioritized Overview

| Prio | Idea # | Topic | Effort | Risk | Notes |
| --- | --- | --- | --- | --- | --- |
| **1** | **#7** | Home Assistant Marketplace Default Repository submission | `S` | `Low` | External default-catalog PR; biggest reach lever for `v1.0` |
| **2** | **#2** | Dynamic electricity tariff (`CONF_ELECTRICITY_PRICE_ENTITY`) | `S` | `Medium` | Incremental per-tick cost + `STORAGE_MINOR_VERSION` bump |
| **2a** | **#26** | Settings Hub: one searchable, tiered place for every setting (global → growbox → light/exhaust/…) backed by a declarative settings catalog | `M` (read-only hub) / `L` (inline edit + generated flows) | `Low` → `Medium` | Biggest UX lever for discoverability; Stage 0–1 are low-risk |
| **2b** | **#34** | Phase-aware electricity forecast: scale by light index (intensity × hours / DLI), per-phase energy history, prior-run learning, uncertainty band | `S` (model) / `M` (learning) | `Low` | Current forecast is a flat run-average × typical remaining days; biased low early in the run |
| **3** | **#8 (Stage 1)** | CO₂ visibility & KWL fresh-air boost on CO₂ depletion | `S` | `Low–Medium` | Builds cleanly on `v0.10.0` Lung-Room / KWL controls |
| **3a** | **#22 (Stage 1)** | Unified device bindings: composable adapter + same-device auto-grouping + duplicate-control guard | `M` | `Medium` | Fixes multi-entity fans (AC Infinity) showing as N devices; no config-schema change |
| **3b** | **#25** | "Limited by your settings" transparency: engine reports when user limits (min/max fan, quiet hours, light caps) bind; Actuators chip, status hint, Setup Advisor | `M` | `Low–Medium` | Additive engine output; user `max_exhaust` also caps `P0`/`P1` purges today |
| **3c** | **#28** | Capacity diagnostics for every actuator role: "at capacity" (undersized) and "oversized / short-cycling" detection, live chip + Setup Advisor tips | `M`–`L` | `Low–Medium` | Today only humidifier and cooling have "at capacity" tips; extends the unmet-demand counters |
| **3d** | **#30** | Live action hints for manual interventions (open window, empty bucket, check filter, …) derived from feasibility + exhausted automation | `M` | `Low` | Advisory only; reuses `VentilationFeasibility`, saturation counters (#28) and the Status chip pattern |
| **4** | **#5 (Stage 1–2)** | Multi-plant irrigation: docs, duplicate-actuator guard & per-zone VWC overrides | `S`–`M` | `Low–Medium` | Standalone without shared master-pump complexity |
| **4a** | **#23** | Sensor placement (canopy / upper / lower / controller probe / monitor-only): placement-aware fusion & safety, stratification hints, multi-sensor chart | `M`–`L` | `Medium` | Engine model `SensorPlacement` already exists but is fed by list order only |
| **4b** | **#24** | Multiple cameras per growbox (named views, per-camera snapshots, journal, timelapse, AI) | `M`–`L` | `Medium` | Today exactly one `tent_camera`; touches store schema + dark-period guard |
| **4c** | **#27** | Editable photos in the journal: note/caption, star, exclude-from-timelapse, "add note about this photo" | `S`–`M` | `Low` | `RunSnapshotRecord` is metadata-free today; builds on existing journal edit/delete services |
| **4d** | **#31** | Export climate time series: hourly resolution, day/night split, CSV, charts in the report | `S`–`M` | `Low` | Export has only daily aggregates today; do together with TD-37 (schema) |
| **4e** | **#32** | Save AI Grow Check results to the journal (one click, optional photo), clearly labeled as AI-generated | `S`–`M` | `Low` | Result is ephemeral today (Copy/Clear only); builds on #27 (photo notes) and TD-37 (export schema) |
| **4f** | **#33** | AI Grow Check as a chat: echo the question, follow-up questions as a conversation (stateless, read-only) | `M` | `Low–Medium` | Builds on #32 (save to journal); must not use HA conversation agents (tool access) |
| **4g** | **#35** | Dedicated Camera card: live view, one-tap snapshot (guard-aware), last photos strip, add to journal, timelapse | `M` | `Low–Medium` | Cockpit uses a plain HA `picture-entity`; snapshot capture exists only in the journal composer; check live-view behavior in guarded dark periods |
| **5** | **#20** | Additional UI languages via local `locale/<lang>.json` assets | `M` | `Medium` | Builds on `v0.10.0` `i18n.py` + `locale/{en,de}.json` |
| **5a** | **#22 (Stage 2)** | Unified device bindings: `device_binding` subentry for cross-device wiring (fan + smart plug) | `M` | `Medium` | `CONFIG_ENTRY_MINOR_VERSION` bump; harmonizes light/exhaust advanced sections |
| **6** | **#5 (Stage 3)** | Multi-plant irrigation: shared `master_pump` & sequential queue | `L` | `High` | Post-`v1.0`; requires dedicated `P0` flood-safety plan |
| **6a** | **#29** | Harvest readiness assistant: trichome log + flower-day window + optional "harvest slot" hint (end of dark period) and Field Guide myth-check | `S` (guide) / `M` (assistant) | `Low` | Guide covers trichomes and the 48 h-dark myth, but not time of day or any in-app support |
| **7** | **#8 (Stage 2)** | Active CO₂ enrichment (`CO2_VALVE`) + KWL throttling & `P0` watchdogs | `L` | `High` | Post-`v1.0`; requires dedicated `P0` residential gas-safety plan |
| **8** | **#3** | Active peristaltic nutrient & pH dosing (`nutrient_reservoir`) | `L` | `High` | Post-`v1.0`; requires dedicated `P0` dosing-safety plan |
| **9** | **#21** | Self-explanatory `P0`–`P4` badge: full-stack tooltip with active tier highlighted + Field Guide link | `S` | `Low` | Pure UI/i18n; texts already exist as `prio_p0..p4` |
| **3f** | **#39** | Demand-derived Lung-Room cooling setpoint: pre-cool the intake room further when exhaust is saturated and the tent is still too warm | `S` (setpoint) / `M` (learning gain) | `Low`–`Medium` | Today the room setpoint is a fixed formula (tent band low − 1.5 °C) and cannot go lower once the room is already below it |
| **4h** | **#38** | Circulation fan control: temperature/stratification-aware speed, wind-effect variation (pulse/oscillation), schedule, clearer settings | `S` (docs/UX) / `M` (logic) | `Low`–`Medium` | Today only RH-driven two-level logic (min baseline ↔ max boost); builds on #23 |
| **3e** | **#37** | Light-schedule flexibility: gradual night-phase shift, per-phase photoperiod without a custom recipe, phase-duration plan | `S` (UX/guide) / `M` (shift + plan) | `Low`–`Medium` | Flowering dark-period guard and `P2` pre-dark purge depend on the schedule |
| **6b** | **#36** | Try-it demo instance for interested users (Stage 1 downloadable demo kit; Stage 2 hosted read-only demo) | `S` (kit) / `M`–`L` (hosted) | `Low` / `Medium` (hosting) | Reuses `tools/demo_config` + `capture_screenshots.py` seeding; hosting needs a security and ops decision |

## Open Decisions

Compact decision log consolidated from
[archive/plans/2026-12-12_QA_ROUND2_ACTION_PLAN.md](./archive/plans/2026-12-12_QA_ROUND2_ACTION_PLAN.md) for
the remaining open ideas:

| ID | Idea # | Open Question | Options & Recommendation |
| --- | --- | --- | --- |
| **O2** | `#7` | Add subtle docs/sponsor link in `options.step.init.description`? | Marketplace Default PR only *(recommended: cleaner)* vs. adding a subtle link across locales. |
| **O3** | `#2` | Handle tariff sensors reporting `ct/kWh` instead of `€/kWh`? | Auto-detect `ct`/`cent` unit and divide by `100` *(recommended)* vs. requiring main currency/kWh. |
| **O7** | `#8` | CO₂ thresholds (Stage 1) & sealed vs. vented room detection (Stage 2)? | Stage 1: depletion boost below **`400 ppm`** *(recommended)*; high-CO₂ living-space boost (`> 1200–1400 ppm`) as opt-in. Stage 2: clarify how to distinguish tent-into-room vs. tent-outdoors exhaust. |
| **O9** | `#20` | Community locale review workflow & RTL polish? | Per-user `hass.locale.language` via the dashboard WebSocket is already implemented in `v0.10.0`; remaining scope is community locale review workflow and `dir="rtl"` styling. |
| **O11** | `#3`, `#5`, `#8` | Ordering of the three post-`v1.0` `P0` hardware subsystems? | Decide after real `v1.0` community feedback *(recommended)*. |

---

## Open Ideas

### 2. Dynamic Electricity Tariff Entity (`CONF_ELECTRICITY_PRICE_ENTITY`)

- **Status:** `Idea` *(migrated from [MASTER_PLAN.md](./plans/MASTER_PLAN.md)
  and [2026-12-10_DOGFOOD_UX_REFINEMENT_PLAN.md](./archive/plans/2026-12-10_DOGFOOD_UX_REFINEMENT_PLAN.md))*
- **Effort:** `S`
- **Summary:** Allow linking an optional `sensor.*` or `input_number.*` dynamic
  electricity tariff entity (such as Tibber, aWATTar, or EPEX Spot) in addition
  to the static `electricity_price_per_kwh` fallback.
- **Guardrails & open questions:**
  - Requires incremental per-tick cost integration
    (`run_cost += delta_kwh * max(0.0, current_price)`) persisted in
    `StoredGrowboxState` and `LastRunSummary` so hourly spot-price changes
    never retroactively alter historical kWh costs of the ongoing grow run.

### 3. Active Peristaltic Nutrient & pH Dosing (`nutrient_reservoir` Subentry)

- **Status:** `Idea` *(migrated from [MASTER_PLAN.md](./plans/MASTER_PLAN.md)
  ADR-3)*
- **Effort:** `L`
- **Summary:** Extend `v1.0`'s read-only reservoir EC, pH, and water
  temperature monitoring with active peristaltic acid/base and nutrient dosing
  pumps via a dedicated `nutrient_reservoir` subentry.
- **Guardrails & open questions:**
  - Requires guided pump flow-rate calibration (`ml/s`), mandatory mixing
    settle delays between doses, hard per-dose and daily chemical caps, and
    probe-plausibility / staleness lockouts to prevent runaway overdosing.

### 5. Multi-Plant Irrigation: Custom VWC Overrides, Duplicate-Actuator Guard & Shared Master Pump Queue

- **Status:** `Idea` *(migrated from [2026-12-11_QA_ROUND1_ACTION_PLAN.md](./archive/plans/2026-12-11_QA_ROUND1_ACTION_PLAN.md) #11)*
- **Effort:** `L` (`S` docs/guard · `M` per-zone VWC overrides · `L` shared
  master pump + sequential queue)
- **Summary:** Enhance multi-plant setups sharing one growbox with three
  incremental slices:
  1. **Docs & duplicate-actuator guard (`S`):** Document multi-plant setups
     (individual mini-pumps vs. shared pump + valves) in
     [docs/IRRIGATION.md](../IRRIGATION.md) and warn in `subentry_flow.py` if
     two zones bind the same `irrigation_actuator`.
  2. **Per-zone custom VWC band overrides (`M`):** Allow optional
     `custom_vwc_low_pct` / `custom_vwc_high_pct` per `irrigation_zone` subentry
     so plants in the same substrate (or probes with different calibrations)
     can target distinct dryback corridors.
  3. **Shared `master_pump` & sequential zone queue (`L`):** Coordinate one
     shared upstream pump with `N` per-pot solenoid valves so only one valve
     opens at a time (constant dripper pressure) with defined valve-before-pump
     sequencing and shared `P0` flood abort.
- **Guardrails & open questions:**
  - Irrigation is a `P0` flood-safety subsystem — the shared `master_pump` +
    queue slice requires a dedicated vertical-slice safety plan under
    `docs/dev/plans/` covering reboot persistence, stuck valves, dry-run
    wattage checks, and `ΔVWC` watchdogs across queued zones.

### 7. Home Assistant Marketplace Default Repository Submission & Optional Options-Menu Support Link

- **Status:** `Idea` *(migrated from [2026-12-11_QA_ROUND1_ACTION_PLAN.md](./archive/plans/2026-12-11_QA_ROUND1_ACTION_PLAN.md) #8 & #12)*
- **Effort:** `S`
- **Summary:** Submit `manndreas/kraut-control` to the official Home Assistant
  Marketplace default catalog so newcomers can install KrautControl without
  adding a custom repository URL. Optionally also add a subtle documentation /
  sponsor link to `options.step.init.description` across supported locales.

### 8. CO₂-Aware KWL Ventilation & Safe Active CO₂ Enrichment

- **Status:** `Idea`
- **Effort:** `L` (`S` CO₂ telemetry & KWL depletion fresh-air boost · `L` active
  `CO2_VALVE` enrichment with KWL throttling & `P0` safety interlocks)
- **Summary:** Extend the existing `CONF_CO2_SENSOR` input and prototype
  `ActuatorRole.CO2_VALVE` engine hook in two clean stages:
  1. **CO₂ visibility & KWL fresh-air boost (`S`):** Surface tent `co2_ppm` in
     diagnostics/dashboard when configured and let the Lung-Room arbiter gently
     boost `room_ventilation` (KWL) under `P3` when lights-on canopy CO₂ drops
     below ambient (`< 400–450 ppm`, preventing photosynthetic depletion in
     unoccupied sealed rooms) — respecting `P1` mold rules and comfort
     temperature guardrails — plus optional high-CO₂ fresh-air purge for
     occupied living spaces.
  2. **Active CO₂ enrichment + KWL throttling (`L`):** Wire an optional
     `CO2_VALVE` actuator into config/options/adapters and coordinate it with
     the Lung Room by throttling `room_ventilation` during active enrichment
     (mirroring the existing `throttle_ventilation` pattern for humidifiers)
     while pausing dosing during high exhaust, dark periods, open doors, or
     tending.
- **Guardrails & open questions:**
  - Never intentionally throttle KWL in occupied living rooms *without* an
    active CO₂ system just to trap human-exhaled CO₂ (conflicts with health,
    comfort, and mold prevention).
  - Active CO₂ dosing in residential spaces is safety-critical (`P0`): requires
    a dedicated safety plan covering mandatory fresh (non-stale) CO₂ sensor
    readings, configurable hard ceiling (e.g. `<= 1400–1500 ppm` in living
    spaces) with forced KWL emergency purge on breach, pulse/daily watchdogs
    against stuck solenoid valves, and strict dark-period / door-open lockouts.

### 20. Additional UI Languages via Local `locale/<lang>.json` Assets

- **Status:** `Idea`
- **Effort:** `M`
- **Summary:** Extend Dashboard labels, cockpit phase tips, and the
  interactive `custom:kraut-control-field-guide-card` beyond the currently
  supported **EN / DE** locales (`i18n.py` + `locale/{en,de}.json`) to
  additional community languages without bloating the JS bundle or breaking
  offline operation:
  1. **Local bundled JSON assets:** Serve per-language locale JSON files
     locally via `StaticPathConfig` (versioned with `?v={_MANIFEST_VERSION}`).
  2. **On-demand loading & RTL:** Lazy-load only the active browser locale in
     `kraut-control-field-guide-card.js` (fallback to `en`, `dir="rtl"` for RTL
     locales) and honor per-user language in the dashboard WebSocket request.
  3. **Automated parity checks:** Enforce identical keys, placeholders, and
     terminology across all locale files.
- **Guardrails & open questions:**
  - Never fetch translation assets from remote CDNs/GitHub at runtime (must
    stay 100% local & offline) and do not stuff custom frontend trees into
    Hassfest-validated `strings.json`.
  - Keep the 11 full-length handbook Markdown chapters under `docs/guide/` in
    EN + DE (linking other locales cleanly to EN for deep-dive reading) so
    long-form maintenance stays sustainable.

### 21. Self-Explanatory `P0`–`P4` Badge (Full-Stack Tooltip + Learn-More Link)

- **Status:** `Idea`
- **Effort:** `S` (frontend + i18n, no engine/WS-contract change)
- **Risk:** `Low`
- **Problem:** The `P3` badge in the Status, Overview, and Actuators cards only
  tells new users the *active* tier (`status-card.ts` / `overview-card.ts`
  resolve `prio_pN` from `locale/{en,de}.json`). Nothing explains that `P0`–`P4`
  is a *ranking* (lower number wins), so `P3` is just an opaque code. The
  actuator rows show the bare code with no tooltip at all.
- **Proposal (progressive disclosure, 3 layers):**
  1. **Compact stack in the tooltip:** list all five tiers as one line each
     (`P0 Safety`, `P1 Crop & Mold Guard`, `P2 Equipment`, `P3 Optimization`,
     `P4 Comfort & Energy`) with the active tier highlighted (accent dot + bold)
     and a header such as "Priority 3 of 5 — lower numbers always win". Only
     the *active* tier keeps its long example sentence (the existing
     `prio_pN` text) directly beneath, so the tooltip stays short (~7 lines)
     instead of showing 5 long paragraphs.
  2. **Learn-more link** at the bottom: "How the priority stack works" →
     in-dashboard Field Guide (Ch. 10 "Deterministic `P0`–`P4` Priority
     Stack" / glossary) via the existing Field Guide navigation. Prefer the
     in-dashboard guide over an external GitHub URL to stay 100 % offline.
  3. **Actuators card:** make the row badge reuse the same tooltip (currently
     none), so the explanation is available wherever `P0`–`P4` appears.
- **Required plumbing:**
  - `components/tooltip.ts` (`kc-tooltip`) only renders a plain `text` string;
    add an optional rich-content slot (or a dedicated `kc-priority-tip`
    component) while keeping hover / focus / tap-toggle / `Escape` / outside-tap
    behavior. Links inside the tooltip must stay tappable on touch (it is
    toggled by tap, so this works) and must not trigger enclosing clickable
    rows.
  - Add short tier names + header/link strings to `locale/{en,de}.json`
    (+ `make i18n-sync` and `npm run build`); keep existing `prio_pN` keys.
  - Update `docs/DASHBOARD.md` (`P0`–`P4` tooltip mentions) and the glossary
    entry; Vitest for "active tier highlighted" and "link navigates".
- **Why not show everything:** Five long sentences per tooltip is too heavy on
  a `360px` mobile screen; the one-line stack + one detailed active tier +
  link keeps it scannable. An always-visible 5-step segmented "stack meter"
  in the card itself was considered but rejected as dashboard clutter.
- **Open questions:** Link target (Field Guide chapter vs. `docs/PHASES_AND_VPD.md`);
  whether the tooltip should also say *why* a tier is currently active (e.g.
  `P1` because of `dark_period_light_on`) — the card subtitle already shows
  the reason, so likely not.

### 22. Unified Device Bindings (One Physical Device = One Actuator, Many Entities)

- **Status:** `Idea`
- **Effort:** `M` per stage (3 stages)
- **Risk:** `Medium` (adapter factory, config schema/migration; no `P0` logic
  change, but the light power-switch path touches the dark-period guard)
- **Problem (verified in code):** One physical device often exposes several
  entities: e.g. an AC Infinity circulation fan has a speed `number`, a mode
  `select`, maybe a mains `switch` (smart plug), and a power `sensor`.
  KrautControl binds **one entity = one actuator**:
  - `CONF_CIRCULATION_FANS` is a flat entity list (`fan`/`switch`/`number`/
    `select`); every entry becomes its own adapter in
    `adapters/factory.py::build_tent_adapters`. Two fans × 3 entities = 6
    "devices" in the Actuators card, energy stats, and fault detection.
  - Worse, it is a **control-conflict risk**: the mode `select` and the
    plug `switch` are driven as independent circulation actuators, so they can
    fight the speed adapter (e.g. writing `On`/`Off` to the UIS mode select
    the `AcInfinityUisAdapter` also guards, or cutting the plug while the
    speed is being raised).
  - Multi-entity composition exists only ad hoc, with role-specific keys:
    grow light (`grow_light` + `grow_light_power_switch` + options
    `power_sensor` → `SwitchedDimmerAdapter`), exhaust (`exhaust_fan` +
    `exhaust_mode_select` + `exhaust_power_sensor` → `AcInfinityUisAdapter`),
    humidifier/dehumidifier (options power sensors), irrigation pump
    (`pump_power_sensor`). Circulation fans, heater, and cooler only get
    same-device auto-discovery (`discover_uis_mode_select`,
    `discover_device_power_sensor`, which gives up when the device has 0 or
    ≥ 2 power sensors and never looks at a separate smart plug).
  - Power readings matter beyond display: `engine/tick_status.py` uses
    per-actuator `power_w` for device-fault detection ("on but 0 W").
- **Target model:** a pure `DeviceBinding` (`role`, `name`, `control`
  entity, optional `mode_select`, `power_switch`, `power_sensor`; later maybe
  `energy_sensor`) and **one** composable adapter builder:
  `domain adapter(control)` → wrap in UIS mode guard if `mode_select` →
  wrap in a generic `SwitchedPowerAdapter` (today's `SwitchedDimmerAdapter`,
  generalized from lights to any role) if `power_switch` → attach
  `power_sensor`. Every role (light, exhaust, circulation, humidifier,
  dehumidifier, heater, cooler, pump, Lung-Room appliances) uses the same
  four slots, so the UI, Actuators card, energy accounting, and fault
  detection count *devices*, not entities.
- **Stage 1 — Internal model + auto-grouping (no config change):**
  1. Introduce `DeviceBinding` and map all existing keys onto it in the
     factory (pure refactor; snapshot tests must stay identical).
  2. **Same-device auto-grouping:** entities selected for the same role that
     share an HA `device_id` merge into one binding by slot (`number`/`fan`/
     `light` → control, `select` with `on`/`off` + conflicting modes → mode,
     `switch` next to a speed control → power switch, `sensor` with
     `device_class=power` → power sensor). Reuse the existing port-matching
     heuristics for multi-port controllers; if ambiguous, keep entities
     separate and raise a Setup Advisor / Repair hint instead of guessing.
  3. **Duplicate-control guard:** never create a standalone actuator for an
     entity already consumed as another binding's `mode_select` /
     `power_switch` (fixes the conflict risk even without Stage 2).
  4. Allow `sensor` (power) entities in role lists only as auxiliary slots,
     or keep sensors out and rely on discovery + Stage 2 (decide in impl).
- **Stage 2 — Explicit cross-device wiring (`device_binding` subentry):**
  For devices whose entities live on different HA devices (fan on a smart
  plug, third-party power meter), add a subentry type *"Device wiring"*:
  role, name, control entity, plus an *Advanced* section with mode select,
  power switch, power sensor. Subentries fit the invariants (1..N, optional
  subsystems as subentries, setup stays ≤ 3 steps, native add/edit/delete per
  device). A binding *enriches* the matching control entity from the flat
  list rather than duplicating it. Harmonize the existing light/exhaust
  advanced sections to the same three-slot shape and wording.
  `CONFIG_ENTRY_MINOR_VERSION` bump + `migration.py` only if keys move.
- **Stage 3 (optional, long-term):** store *all* actuators as bindings
  (single schema for every role, flat lists become a setup convenience that
  creates bindings). Only worth it once Stage 2 proves the model; large
  migration surface.
- **Rejected alternatives:**
  - *Dynamic sections in the setup flow* (one section per fan): HA flow
    sections are static per schema, so N sections need add-another loops,
    which break the ≤ 3-step setup and make editing/removing a single fan
    awkward. Subentries give the same grouping with native CRUD.
  - *Require HA template fans / groups:* works for speed + switch, but loses
    mode-guard semantics and power attribution; acceptable only as a
    documented workaround until Stage 1/2 ship.
- **Change checklist impact:** `bindings.py` (`ENTITY_BINDING_DOMAINS`),
  `flows/` (+ strings/translations), `adapters/factory.py`,
  `adapters/composite.py`, Actuators widget/card grouping, `docs/CONTROLS.md`,
  `docs/HARDWARE_RECIPES.md` (AC Infinity recipe), Hardware Advisor tips,
  tests for grouping heuristics (single-port, multi-port, ambiguous) and the
  duplicate-control guard.
- **Open questions:** Should the binding create its own HA device (per-fan
  entities like power/fault) or stay internal? How to present a power
  switch on fans (hard off at 0 % demand vs. only on manual pause)? Whether
  `energy_sensor` (kWh) should replace per-tick W integration where available
  (ties into #2).

### 23. Sensor Placement for Temperature / Humidity Probes

- **Status:** `Idea`
- **Effort:** `M`–`L` (3 stages)
- **Risk:** `Medium` (changes fused inputs of `P0` thermal shutoff and `P1`
  mold / dew-point guards; must be simulator-verified)
- **Problem (verified in code):** The engine already models placement
  (`engine/models.py::SensorPlacement` = `canopy`, `lower`,
  `controller_probe`, `ambient`) and the *Canopy priority* fusion strategy
  weights them `3.0 / 1.0 / 1.5 / 1.0` (`engine/fusion.py`). But
  `telemetry.py::read_sensor_list` assigns placement **by list order only**:
  the first selected probe is `canopy`, all others are `lower`;
  `controller_probe` and `ambient` are never produced. The user is never told
  this (options label just says "Canopy priority (3x canopy weight)"), so the
  chosen strategy can silently weight the wrong sensor. Temperature and
  humidity lists are also placed independently, so a combo sensor can be
  `canopy` for temp and `lower` for RH. See `UX-03` in
  [TECHNICAL_DEBT.md](./plans/TECHNICAL_DEBT.md) for the short-term fix.
- **Placement choices** (short, common, translatable):
  `canopy` (at canopy height — the control reference),
  `upper` (top of tent, near lamp / exhaust),
  `lower` (below canopy / near substrate),
  `controller_probe` (AC Infinity / Spider Farmer controller probe, usually
  mid-tent), `monitor_only` (shown in UI, excluded from control and safety,
  e.g. a test sensor or a probe in a jar/drawer). Replace the unused
  `ambient` value (room air already belongs to the Lung-Room zone).
- **Stage 1 — Config + engine semantics (`M`):**
  1. Options step *"Sensor placement"*, built dynamically from the selected
     temp/RH entities (one select per **physical device**: temp + RH
     entities of the same HA device share one placement — ties into #22).
     Stored as `sensor_placements: {entity_id: placement}` in options;
     missing entries default to today's order rule, so existing installs
     behave identically without migration.
  2. **Per-channel policy instead of one global strategy:**
     - *Control (`P3` Leaf VPD / day-night temp):* canopy-weighted; fall back
       to the remaining placements when no canopy probe is available.
     - *Mold / dew-point (`P1`):* worst case (max RH, min dew-point spread)
       across `canopy` + `lower` — humidity pockets below the canopy are
       where *Botrytis* starts. Never *less* conservative than today.
     - *Thermal dimming / shutoff (`P1`/`P0`):* canopy-based (a probe
       directly under the lamp would over-dim); `upper` only as a
       fallback when no canopy probe exists. Must be reviewed against
       invariant 3 (never weaken `P0`–`P4`).
     - `monitor_only` never enters fusion, outlier rejection, or safety.
  3. Expose per-placement values as attributes on the fused sensors and in
     diagnostics; verify with `python -m tools.simulate_climate` and new
     engine tests per policy.
- **Stage 2 — UI (`M`):** keep the charts clear by default and reveal detail
  on demand:
  - Climate History card: the fused value stays the single bold line. Add a
    subtle **sensor-spread band** (min–max across control probes) by
    default, and a *"Sensors"* legend toggle that reveals thin per-placement
    lines (color/dash per placement, labeled "Canopy", "Upper", …). The hover
    tooltip lists each probe's value. VPD tab stays fused-only unless temp +
    RH exist at the same placement. Data comes from the probes' own Recorder
    history/statistics (already stored by HA), no new persistence.
  - Tabs / cockpit: small "ΔT top ↔ bottom" chip when ≥ 2 placements exist.
  - Devices & Control subview: list probes with placement and live value;
    Setup Advisor hint when no canopy probe is configured.
  - Must stay inside the `360px` zero-overflow rule and avoid the layout
    shift described in `UX-01`.
- **Stage 3 — Stratification intelligence (`S`–`M`):** detect vertical
  stratification (e.g. ΔT upper↔lower > 3 °C or ΔRH > 10 %) → Setup Advisor
  tip ("circulation insufficient / reposition fan") and optional `P3`
  circulation boost; Field Guide section on probe placement (EN + DE).
- **Change checklist impact:** `telemetry.py`, `engine/fusion.py` +
  `engine/models.py`, options flow + strings/translations, `bindings.py`,
  climate-chart WS schema (`schemas.py` → generated `ws_types.ts`),
  `docs/PHASES_AND_VPD.md`, `docs/SETUP.md`, `docs/DASHBOARD.md`, Field Guide
  (Ch. 3 climate / Ch. 10 control theory).
- **Open questions:** Keep the global `fusion_strategy` option (as an
  override for control only) or retire it once placements exist? Should
  `monitor_only` probes also feed alerts (e.g. jar too humid), or is that
  strictly the curing-container subentry's job?

### 24. Multiple Cameras per Growbox

- **Status:** `Idea`
- **Effort:** `M`–`L` (3 stages)
- **Risk:** `Medium` (store schema bump, snapshot/timelapse pipeline; the
  flowering dark-period guard must apply to **every** camera — invariant 4)
- **Answer to "do we support several cameras today?":** No. A growbox has
  exactly one optional `tent_camera` (`camera.*` or `image.*`) in its options,
  plus a `camera_view` (`auto`/`live`) and `camera_snapshots_per_day`
  (`0/1/2/4`). All consumers read that single key: scheduled and manual
  snapshots (`runs/snapshot_service.py`), journal photo attachment
  (`runs/journal_service.py`), the AI Grow Check image
  (`services/ai.py`, `advisors/ai.py`), the dashboard camera card, overview and
  nav widgets, and Setup Advisor / Repairs binding checks. Workarounds
  (second growbox entry, or a `picture-glance` card) lose the run context.
- **Data-model gaps (verified):**
  - `RunSnapshotRecord` has no camera field; files are stored as
    `snapshots/<growbox>/<run>/day###_<stamp>.jpg`, so two cameras captured in
    the same second would only be disambiguated by the unique-name helper.
  - Scheduled slots are deduplicated by `slot_key` only
    (`captured_slot_keys`), so a second camera would be skipped as "already
    captured". `MAX_SNAPSHOTS_PER_RUN = 500` is shared (N cameras exhaust it
    N× faster; oldest frames are dropped).
  - The timelapse GIF is built from *all* run snapshots; mixed cameras would
    interleave different views into one flickering GIF.
  - `RunJournalEntry.snapshot_path` is a single `str | None` (one photo per
    entry).
- **Target model:** an ordered list of **named camera views** per growbox:
  `{camera_id, label, role?}` (labels like *Canopy / Overview / Roots /
  Front*, with a few presets, free text allowed). The first entry is the
  *primary* camera and keeps today's behavior (AI check, nav, default
  timelapse, existing `tent_camera` migrated to a one-element list).
- **Stage 1 — Config + capture pipeline (`M`):**
  1. Options: replace the single selector by a repeatable camera list
     (up to e.g. 4; native `EntitySelector(multiple=True)` plus a label
     section, or a `camera_view` subentry type — decide with #22's binding
     pattern). `CONFIG_ENTRY_MINOR_VERSION` bump + `migration.py` maps
     `tent_camera` → `cameras: [{entity, label}]`.
  2. Add `camera_id` / `camera_label` to `RunSnapshotRecord`;
     `STORAGE_MINOR_VERSION` bump with default = primary camera for old
     records; slot dedupe key becomes `(camera_id, slot_key)`; file names get
     a camera slug (`day012_<stamp>_canopy.jpg`).
  3. Capture all cameras per slot **sequentially**, guarded once by
     `camera_capture_block_key()` (one decision for all cameras, so a
     dark-period or thermal block can never be bypassed by an additional
     camera). Partial failures: keep successful frames, cool down per camera.
     Snapshot budget: `MAX_SNAPSHOTS_PER_RUN` applies **per camera**.
  4. Timelapse GIF **per camera**; export ZIP groups images per camera.
- **Stage 2 — Journal + UI (`M`):**
  - Journal: `snapshot_path` → `snapshot_paths` (list) or a small
    `attachments` tuple with camera labels; *"Add photo"* captures from all
    cameras (or a chooser when > 1); `MD`/`JSON`/`ZIP` exports list all
    photos with labels.
  - Camera card / Journal gallery: camera tabs or a segmented switch
    (reuse the climate-card tab pattern), per-camera timelapse download,
    "compare cameras" optional. Keep the `360px` zero-overflow and avoid the
    layout shift from `UX-01` when switching cameras.
  - Media source (`media_source.py`) and WS schemas expose camera labels.
- **Stage 3 — AI + extras (`S`–`M`):** AI Grow Check may attach up to N
  camera frames (token/size cap, user-selectable "primary only / all");
  optional per-camera snapshot frequency; Setup Advisor tip when a camera is
  unavailable.
- **Change checklist impact:** `const.py`, `flows/options*.py`,
  `bindings.py`, `persistence/{store,codec,migration}.py`, `runs/*`,
  `media_source.py`, `frontend/{schemas.py,widgets/*}` + generated
  `ws_types.ts`, camera/journal cards, `advisors/{ai,setup}.py`,
  `docs/DASHBOARD.md`, strings + translations, tests with snapshot updates.
- **Open questions:** Hard cap on number of cameras (storage and AI cost)?
  Should each camera have its own snapshots-per-day, or one global
  schedule? Do `image.*` entities count as cameras (supported today)?

### 25. "Limited by Your Settings" Transparency

- **Status:** `Idea`
- **Effort:** `M`
- **Risk:** `Low–Medium` (additive engine output and counters, no change to
  control decisions; `STORAGE_MINOR_VERSION` bump for new counters)
- **Problem (verified in code):** The engine silently clamps commands to user
  limits, and the UI only shows *what* it is trying to do, never that a
  limit is the bottleneck:
  - `engine/climate_plan.py`: `max_exhaust = max(min_exhaust,
    cfg.max_exhaust_pct)`, `comfort_max_exhaust` (quiet hours),
    `effective_fan_cap`; circulation `raw_max_circ` / `comfort_max_circ` /
    `drying_cap`; similar caps exist for light intensity (`min_dim_percent`,
    max intensity) and Lung-Room ventilation (`min/max_room_ventilation_pct`,
    Lung-Room quiet cap).
  - **User `max_exhaust_pct` also caps `P0`/`P1` responses:**
    `_select_exhaust_setpoint` returns `max_exhaust` (the user setting, not
    100 %) for `emergency_thermal_purge` and `mold_guard_purge`. That may be
    intended (filter rating, noise, negative pressure), but the user never
    sees that their limit is constraining a safety purge.
  - `min_exhaust` (odor negative pressure) can prevent
    `retain_heat_or_moisture` from actually retaining heat/moisture.
  - Locale keys `quiet_hours_exhaust_cap` / `quiet_hours_circulation_cap`
    exist in `locale/{en,de}.json` but are **never emitted** by the engine
    (dead strings — the information was planned but got lost).
  - `UnmetDemandCounters` / Setup Advisor count *saturated* hours but cannot
    tell "hardware at 100 %" from "held at your 60 % limit", so the advice
    ("add a cooler") can be wrong when raising a slider would suffice.
- **Proposal:**
  1. **Engine (pure, additive):** every `ActuatorCommand` carries
     `limit: LimitInfo | None` = `{kind, unconstrained_pct, applied_pct}` with
     `kind ∈ {user_max, user_min, quiet_hours, drying_cap, lung_room_cap,
     light_max, light_min_dim}`; set only when the unconstrained demand
     differs from the applied value by ≥ 5 pp. Emit the existing
     `quiet_hours_*_cap` reasons (or delete the dead keys).
  2. **Relevance filter (anti-alarm-fatigue):** a limit is *relevant* only
     when it binds **and** the related target is out of band (temp/RH/VPD),
     with ~10 min persistence and hysteresis. A binding cap while the climate
     is in target is not worth a word.
  3. **Surfaces (progressive disclosure):**
     - *Actuators card:* small chip on the row, e.g. "Limited: max 60 %"
       with tooltip "Would run at 85 %. Change in *Maximum exhaust speed*"
       and a tap target opening that `number` entity's more-info.
     - *Status card / Overview:* one neutral info chip "Limited by your
       settings" (same pattern as the climate-conflict chip) when a limit is
       relevant; **warning tone** when a `P0`/`P1` purge is capped by a user
       limit.
     - *Setup Advisor:* new counters `user_capped_{cooling,drying,…}_hours`
       → actionable tip ("Exhaust was held at your 60 % limit for 18 % of
       the time while too warm — raise it or add cooling"), distinct from
       hardware-saturation tips.
     - Optional diagnostic attributes on the status sensor
       (`limited_actuators`) for automations; no new entities by default.
  4. **Docs:** explain in `docs/CONTROLS.md` that min/max sliders are hard
     limits that also apply to safety purges (or change that — see open
     question).
- **Open questions:** Should `P0`/`P1` purges be allowed to exceed the user
  `max_exhaust` (split into a *comfort max* that safety may override and an
  optional *hardware max* that it may not)? That is a safety-semantics change
  and would need its own decision + simulator run. Should the chip also
  appear for the light (thermal dimming is already explained separately)?
- **Change checklist impact:** `engine/models.py` (`ActuatorCommand`,
  `UnmetDemandCounters`), `engine/climate_plan.py`, `engine/arbiter.py`,
  `persistence/{store,codec}.py`, `frontend/schemas.py` + `ws_types.ts`,
  actuators/status/overview cards, `advisors/setup.py`, `locale/{en,de}.json`,
  `docs/CONTROLS.md`, `docs/DASHBOARD.md`, tests (engine per cap kind,
  relevance filter, advisor tips).

### 26. Settings Hub — All Configuration in One Searchable, Tiered Place

- **Status:** `Idea`
- **Effort:** Stage 0 `S`, Stage 1 `M`, Stage 2 `L`
- **Risk:** Stage 0–1 `Low` (read-only); Stage 2 `Medium` (writes options)
- **Problem (inventory, verified):** A growbox's settings live in **five**
  places with different UIs and mental models, and even experienced users
  have to guess where a setting is:
  1. **Config flow / Reconfigure** (`user`, `actuators`, `climate`): hardware
     bindings (sensors, light, exhaust, circulation, …), plus collapsed
     *Advanced light / exhaust* sections.
  2. **Options flow menu** (`tuning` with sections *quiet hours*, *expert
     offsets*, *dashboard & export*; `auxiliary_sensors` with *power & lux*;
     `camera`; `manage_run`).
  3. **Subentries** (`lung_room`, `irrigation_zone`, `phase_recipe`,
     `curing_container`), each with its own flow on the integration page.
  4. **Config entities** (17 `number`, 5 `switch`, `select`, `button`):
     min/max fan speeds, leaf offsets, quiet-hours toggle, … shown as tiles in
     *Devices & Control* and the *Lung Room* tab.
  5. **Dashboard panels / services**: run metadata (journal edit panel,
     `update_run_metadata`), exclusions, pauses.
  The same topic is split across them (e.g. quiet hours: schedule in options,
  toggle as switch entity, Lung-Room quiet hours in the subentry + entity;
  exhaust: entity in Reconfigure, mode/power in an advanced section, min/max
  as `number` entities). See also `UX-04`.
- **Goal:** one place that answers *"what can I configure, what is it set to,
  where do I change it"* — structured by the user's mental model (device /
  topic), not by HA's storage model, filterable by tier, and searchable.
- **Information architecture (tiers):**
  - **All growboxes** (global): dashboard/sidebar, export, language,
    shared Lung Rooms.
  - **Growbox** → topic groups: *Sensors & placement* (#23), *Light &
    photoperiod*, *Exhaust*, *Circulation*, *Climate & Leaf VPD*,
    *Humidity/heat appliances*, *Irrigation zones*, *Camera & timelapse*,
    *Run & journal*, *Quiet hours*, *Safety & alerts*, *Expert*.
  - **Sub-elements** (one device / subentry): e.g. *Exhaust* shows
    binding, mode select, power sensor, min/max speed, quiet cap, odor
    floor — everything for that device in one block (aligns with #22
    device bindings).
  Only configured capabilities appear (invariant 1 / progressive
  disclosure); unconfigured groups collapse to *"Add …"* links.
- **Each setting row:** label, current value (+ unit), *changed from
  default* marker, short description / tooltip, **source badge**
  (*Live control* = entity, *Option*, *Setup*, *Sub-device*), and one
  **edit action**: inline control for entity-backed settings (native
  `number`/`switch`/`select` feature or `more-info`), deep link for
  flow-backed ones (integration entry page / options flow / subentry).
  Effective-state hints where useful ("quiet hours active until 07:00",
  "limited by your max 60 %" — ties to `UX-04`, #25).
- **Search:** client-side over the catalog: labels and descriptions in the
  active language **and** English, synonyms (*Abluft/exhaust/fan*,
  *Nachtruhe/quiet*), entity IDs, config keys; filter chips *Changed from
  default*, *Live controls*, *Expert*. Results keep their tier breadcrumb
  ("Growbox 1 › Exhaust › Maximum speed").
- **Stage 0 — Quick wins (`S`):** inventory table of every setting
  (key, tier, group, source, editor) in `docs/CONTROLS.md` as a *Settings
  map*; regroup/rename the options menu by topic; consistent wording across
  flow steps, entities, and tiles; a *"Where is …?"* section in the Field
  Guide setup tab.
- **Stage 1 — Read-only Settings Hub (`M`):** backend **settings catalog**
  (declarative descriptors: `key`, `tier`, `group`, `label_key`,
  `description_key`, `source`, `value`, `default`, `unit`, `editor`,
  `capability_fn`, `synonyms`) served by a new WS command with a
  `schemas.py` `TypedDict` (generated `ws_types.ts`). New lazy-loaded card
  `custom:kraut-control-settings-card` with `scope: all | growbox | <group>`
  so the same card works as a full *Settings* subview, embedded in a
  device section, or filtered to one topic. Inline edit only for
  entity-backed settings; deep links for the rest. Admin-only view.
- **Stage 2 — Single source of truth + inline edit (`L`):** generate options
  flow schemas, config-entity descriptions, the docs settings map, and the
  hub from the same catalog (removes today's drift, same direction as
  `TD-11`/`TD-34`). Add a validated, admin-only WS write for
  option-backed settings that reuses the flow validators and the same
  entry-update/reload path as the options flow, with confirm dialogs for
  mid-run-risky changes (photoperiod, phase targets). Keep hardware
  re-binding in the native Reconfigure flow (entity selectors, Repairs).
- **Stage 3 (optional):** settings export/import per growbox (backup,
  sharing setups), diff vs. defaults/presets, "reset to default" per row.
- **Guardrails:** never weaken validation (flow validators are the only
  write path); `P0`–`P4` safety thresholds stay read-only or bounded by
  `TUNING_BOUNDS`; `360px` zero-overflow; HA-native look per
  `UI_STYLE_GUIDE.md`; no entities for unconfigured capabilities.
- **Open questions:** Should the hub replace the *Devices & Control* tuning
  tiles or link to them? Deep-linking directly into a specific options-flow
  step is not a public HA frontend API — accept "open integration entry"
  as the deep link, or rely on Stage 2 inline editing? Where does the
  global tier live with `1..N` config entries (first entry, or a virtual
  "All growboxes" scope in the panel)?

### 27. Editable Photos in the Journal (Note, Star, Timelapse Control)

- **Status:** `Idea`
- **Effort:** `S` (Stage 0) · `M` (Stage 1) · `S`–`M` (Stage 2)
- **Risk:** `Low` (metadata only; `STORAGE_MINOR_VERSION` bump; no engine or
  camera-capture change, so the dark-period guard is untouched)
- **Why photos are not editable today (verified):** The journal has two
  separate data types. *Notes* are `RunJournalEntry` (id, text, category,
  timestamp, optional `snapshot_path`) with full add/update/delete services
  (`runs/journal_service.py`). *Photos* are `RunSnapshotRecord`
  (`captured_at`, `file_path`, `run_day`, `phase`, climate values,
  `slot_key`) and carry **no user-editable field at all**; the only action is
  delete (`async_delete_snapshot`, lightbox). Scheduled and manual snapshots
  therefore show up in the timeline as read-only items, and a comment can only
  be added indirectly by creating a *new* note that attaches the same file.
- **Stage 0 — "Add note about this photo" (`S`, no schema change):** a button
  in the lightbox and on snapshot timeline items that opens the composer
  prefilled with `snapshot_path` of that photo (the update service already
  validates `snapshot_path`, `_validate_updated_snapshot_path`). The note then
  renders directly under the photo (the timeline already links entries with
  `snapshot_path`), and snapshots that have a linked note are not shown twice.
- **Stage 1 — Photo metadata (`M`):** add editable fields to
  `RunSnapshotRecord`: `note` (short caption/comment, same length cap as
  journal text), `starred` (highlight/"best of"), and
  `exclude_from_timelapse` (blurry, door open, light off).
  - Persistence: `persistence/{store,codec}.py` with `STORAGE_MINOR_VERSION`
    bump and defaults for old records; active **and archived** runs.
  - Service `update_snapshot` (target run + `file_path`, fields optional,
    same permission/validation style as `update_journal_entry`), plus WS
    schema fields on `JournalSnapshotItem` (`frontend/schemas.py` →
    `ws_types.ts`).
  - UI: caption field + star + timelapse toggle in the lightbox; caption
    under the thumbnail in the timeline; star filter in the journal.
  - Consumers: Markdown/JSON/ZIP export lists captions and stars; timelapse
    builder skips excluded frames (and rebuilds only if a GIF exists, as in
    the delete path); AI Grow Check may use only starred/recent frames.
  - Keep immutable by design: capture time, file, phase/climate context
    (they are facts). An optional *"correct timestamp"* is **not**
    recommended because file names, slots, and timelapse order depend on it.
- **Stage 2 — Unify later (`S`–`M`, optional):** if photo notes grow
  (categories, tags, multiple photos per entry), show photos as first-class
  journal entries of category `photo` that wrap a snapshot rather than
  keeping two parallel lists. Combine with #24 (multiple cameras,
  `snapshot_paths`) to avoid migrating twice.
- **Rejected:** letting users edit the JPEG, or replacing/uploading photos
  (provenance of auto-captured frames, storage and privacy surface); making
  the capture timestamp editable.
- **Change checklist impact:** `persistence/{store,codec,migration}.py`,
  `runs/{journal_service,snapshot_service,export,snapshots}.py`,
  `services/__init__.py` + `services.yaml` + strings/translations/icons,
  `frontend/{schemas.py,widgets/journal.py}` + generated `ws_types.ts`,
  `frontend/src/cards/journal/*` (lightbox, timeline), `docs/CONTROLS.md`,
  `docs/DASHBOARD.md`, tests incl. migration and timelapse exclusion.
- **Open questions:** Single `note` field or full categories/tags for photos?
  Should starred frames pin to the top of the day group? Should excluded
  frames still count toward `MAX_SNAPSHOTS_PER_RUN`?

### 28. Capacity Diagnostics for All Actuators (Undersized / Oversized)

- **Status:** `Idea`
- **Effort:** `M` (Stage 1: dehumidifier, heater, exhaust, light) · `M`–`L`
  (Stage 2: oversizing) · `S` (Stage 3: live chip)
- **Risk:** `Low–Medium` (additive counters + advisor tips; no control change;
  `STORAGE_MINOR_VERSION` bump)
- **Answer to the question (verified in code):** *No* — a saturation warning
  exists only for the **humidifier** (`humidifier_at_capacity_or_heat_conflict`)
  and **cooling** (`cooling_at_capacity`) in `advisors/setup.py`. Both rely on
  `UnmetDemandCounters.saturated_humidify_hours` / `saturated_cooling_hours`
  (`engine/climate_plan.py`: `saturated_hum`, `saturated_cool`). Everything
  else is "device missing" logic only:
  - **Dehumidifier:** `unmet_dehumidify_hours` counts only
    `(drying_saturated or mold_risk) and not actual_dehum_on`; the tip is
    `add_dehumidifier` **only when none is configured**. A dehumidifier
    running nonstop while RH stays high produces no tip — exactly the
    blind spot the Climate Conflict plan already fixed for humidifiers.
  - **Heater:** `add_heater` only when none exists; no "heater at capacity".
  - **Exhaust:** only `upgrade_ec_exhaust` (on/off → EC). No detection of
    "at 100 % and still too hot/humid" (undersized fan/duct/filter).
  - **Circulation, grow light:** no capacity logic at all.
  - **Oversizing:** not detected anywhere.
- **Principle:** an actuator is *saturated* when demand persists although it
  is already at maximum useful output **and** the shortfall is not explained
  by something else. The "something else" filter is what makes the tips
  trustworthy:
  - not limited by a user setting (`min/max`, quiet hours) → report as
    *"limited by your settings"* instead (see #25),
  - not an intake-air problem (exhaust at 100 % but intake hotter/more
    humid than the tent → `can_vent_*` false is *not* undersizing),
  - not a mutual conflict (`climate_conflict`, heat vs. humidity),
  - sensors healthy (no outlier/degraded fusion, see #23),
  - persistence over time (hours, not ticks), hysteresis, ≥ 72 h warm-up
    (existing `SETUP_ADVISOR_WARMUP_HOURS`).
- **Stage 1 — Generalize saturation counters (`M`):** replace the ad hoc
  `saturated_*` fields by a small per-role structure, e.g.
  `RoleLoadCounters{demand_hours, saturated_hours, user_capped_hours,
  idle_overshoot_hours, cycles}` keyed by `ActuatorRole`, updated in the
  same tick path as today's counters (`engine/lung_demand.py`
  counter update, `climate_plan.py`). Saturation rule per role:
  - *Dehumidifier / humidifier / heater / cooler / AC:* demand present
    **and** device on continuously for ≥ N min (or output ≥ 95 %) **and**
    error not shrinking (slope ≤ 0 over a window).
  - *Exhaust:* output ≥ 95 % of **effective cap** with temp/RH/VPD error
    persisting and intake able to help (`can_vent_*`).
  - *Grow light (too weak):* closed-loop target PPFD (with PPFD sensor)
    unmet at 100 % output; *(too strong):* thermal dimming (`P1`) active for
    a large share of lights-on hours → tip "light too strong for tent
    cooling: raise exhaust/cooling or reduce intensity".
  - *Circulation:* only via evidence — sensor spread / stratification
    (#23 Stage 3) or persistent RH pocket with mold guard; otherwise no tip
    (avoid false confidence).
  New advisor codes: `dehumidifier_at_capacity`, `heater_at_capacity`,
  `exhaust_at_capacity`, `light_too_weak`, `light_thermally_limited`,
  generalizing `humidifier_at_capacity_or_heat_conflict` /
  `cooling_at_capacity`. Wording is brand-neutral and actionable
  ("add a second unit, larger unit, or reduce load"), with the observed
  percentage as today.
- **Stage 2 — Oversizing (`M`–`L`, more heuristic, needs real-world tuning):**
  evidence-based, never from sizing formulas (tent volume is unknown):
  - *Short-cycling / hunting:* compressor-guard hits (`P2` cycle guard) or
    > X on/off cycles per hour → "dehumidifier/AC too large or too close to
    its setpoint band".
  - *Overshoot:* target band repeatedly overshot to the opposite side after a
    run; PI integral near zero with the actuator pinned at its minimum.
  - *Always at minimum:* exhaust at `min_exhaust` ≥ 90 % of lights-on time
    with temp/RH comfortably in band → "fan larger than needed; a lower
    speed/EC fan saves noise & energy" (informational, low priority).
  - Show as *info*-level tips, hidden until ≥ 7 days of data, so we never
    cry wolf.
- **Stage 3 — Live surfacing (`S`):** per-device `capacity_state`
  (`ok | at_capacity | user_limited | idle_overshoot`) in the actuator WS
  payload; chip on the Actuators row ("At capacity — 6 h today") sharing the
  chip component with #25; Setup Advisor card keeps the long-term
  recommendation. Optional trigger/condition `device_at_capacity` for
  automations (notify me), no new default entities.
- **Change checklist impact:** `engine/models.py` (counters),
  `engine/{climate_plan,lung_demand,tick_status}.py`,
  `persistence/{store,codec,migration}.py`, `advisors/setup.py`,
  `locale/{en,de}.json` (advisor texts), `frontend/schemas.py` +
  `ws_types.ts`, actuators card, `docs/DASHBOARD.md`, Field Guide hardware
  advisor; engine tests per role + simulator scenarios
  (`tools/simulate_climate.py` undersized/oversized fixtures) to prove no
  false positives in the 24 h reference run.
- **Open questions:** Which on/off devices without level feedback count as
  saturated (continuous run time threshold)? Should oversizing tips be opt-in
  to avoid nagging? Per-run vs. rolling-window counters (per-run resets at
  `start_new_run`, rolling reacts to hardware changes)?

### 29. Harvest Readiness Assistant (Trichomes, Flower-Day Window, Harvest Slot)

- **Status:** `Idea`
- **Effort:** Stage 0 `S` · Stage 1 `M` · Stage 2 `S`
- **Risk:** `Low` (advisory only, no actuator control; `STORAGE_MINOR_VERSION`
  bump only if trichome fields are persisted structurally)
- **Is "harvest a few hours before lights-on" relevant? (honest assessment):**
  Popular claim, **weak evidence.** Plausible mechanisms exist (leaf sugars /
  starch are drawn down overnight, stomata and transpiration are low,
  tent temperature is lowest so less terpene volatilization while handling),
  but we know of **no peer-reviewed cannabis study** that shows a
  measurable quality difference for time-of-day harvest, and the effect sizes
  are unknown. Compare the related claim "48–72 h total darkness boosts
  resin", already rated *Myth* in Field Guide ch. 9. Verdict: *low-cost
  preference, not a rule* — it must never delay a harvest whose
  **trichome maturity** is right, and a rushed night-time harvest has real
  downsides (poor visibility, trimming errors, fatigue). The solid, testable
  factors are trichome maturity, drying conditions (`60/60`), and handling
  at cool temperatures.
- **What the repo has today (verified):** Field Guide ch. 8 explains
  trichome stages (clear → cloudy → amber) and the drying/curing physics;
  ch. 9 debunks 48 h darkness and flushing; the engine starts the
  Drying phase on `finish_run` / phase switch (`runs/lifecycle.py`, 60/60
  profile). Missing: **no mention of time of day**, no harvest-readiness
  surface in the Run card/journal, no flower-day reference window, no
  structured trichome log.
- **Stage 0 — Field Guide (`S`, EN + DE):** add a *Pre-harvest timing* row
  to the ch. 9 table: *"Harvest right before lights-on is best"* →
  **Plausible, unproven** (no controlled data; mechanisms listed; low
  cost, harmless if convenient; don't sacrifice trichome timing). Add a
  short practical note to ch. 8: *end-of-night harvest is optional; work
  with a green/low-intensity headlamp so a flowering dark period is not
  disturbed until you cut* (relevant to invariant 4: the in-app inspection
  light is intentionally blocked during guarded dark periods, so harvest
  prep in the dark has to use the user's own light source).
- **Stage 1 — Readiness card (`M`):** in late flower show a compact
  *Harvest readiness* section (Run card / journal subview), purely advisory:
  - **Flower-day window:** current flower day vs. a *typical* range from
    the genetics type / phase recipe (`autoflower` vs. photoperiod,
    configurable "expected harvest day" in run metadata, next to `cultivar`
    and `breeder`). Wording: "Day 58 of flower — typical window 56–70
    (check trichomes)", never "ready".
  - **Structured trichome log:** a journal entry template (category
    `milestone` or new `trichome_check`) with fields *clear % / cloudy % /
    amber %* (+ optional macro photo, ties to #27 photo notes); the card
    shows the trend and an estimated days-to-target based on the last 2–3
    checks. Keep the guide's caveat that color is only a loose proxy.
  - **Pre-harvest checklist:** loupe check, stop-feed per recipe, plan drying
    space (`60/60` target), clean snips, "start Drying" button that
    records harvest time.
- **Stage 2 — Optional harvest slot hint (`S`):** an opt-in run setting
  *Harvest timing preference*: `any time` (default) / `end of dark period`.
  With `end of dark period` the card shows "Suggested slot: 04:30–06:00
  (lights on at 06:00)" computed from the photoperiod window — a hint only,
  no notification spam; optionally a one-shot notification (existing
  trigger/condition pattern, `harvest_slot_open`) when the user has marked
  *ready to harvest*. No engine/actuator change; lights are never switched
  for it.
- **Integration points:** `finish_run` / phase switch records the harvest
  timestamp in the journal (milestone), and the 60/60 drying timer should
  start from that timestamp (already the case) so the hint stays consistent
  with `docs/DASHBOARD.md` Drying card. Cross-ref #27 (photo notes) and #24
  (macro camera view).
- **Change checklist impact:** `docs/guide/{en,de}/08-*.md` + `09-*.md`
  (keep EN/DE structurally identical, `Ca…is` citation rule),
  `locale/{en,de}.json`, `locale/field_guide/*`, run metadata
  (`const.py`, `services.yaml`, `services/__init__.py`, journal categories),
  `persistence/*` if structured fields, `frontend/schemas.py` + `ws_types.ts`,
  Run/journal cards, `docs/DASHBOARD.md`, tests incl. photoperiod window
  math across DST.
- **Rejected:** automatic "ready to harvest" decisions or phase switches from
  time/trichome data (unreliable, user's call); forcing a dark/lights-off
  window before harvest (see ch. 9 myth); any grow-light control around
  harvest.
- **Open questions:** Genetics-specific typical windows (`autoflower`
  vs. photoperiod only, or per-cultivar free entry)? Should the hint also
  consider the *dry* side (start drying space conditions ready before the
  cut)? Is `trichome_check` its own category or a structured note?

### 30. Live Action Hints for Manual Interventions ("Open the Window", …)

- **Status:** `Idea`
- **Effort:** Stage 1 `M` · Stage 2 `S`–`M` · Stage 3 `S`
- **Risk:** `Low` (advisory only; never switches anything; additive WS fields)
- **Answer to the question (verified in code):** *No.* Today:
  - **Setup Advisor** (`advisors/setup.py`) emits only nine long-term
    *hardware* codes (`add_dehumidifier`, `add_heater`, `upgrade_ec_exhaust`,
    `cooling_at_capacity`, …) after a 72 h warm-up. They say what to **buy**,
    not what to **do now**.
  - **Window sensors** (Lung-Room subentry) are only used to *suppress*
    requests while a window is open (`window_open` in `engine/lung_demand.py`);
    nothing suggests opening one.
  - `advisor_recommendation` exists only in *Advisor* operating mode
    (autopilot off) as a description of what the controller would do.
  - Existing manual-action messages are faults, not hints (e.g. empty
    appliance tank, `state_fault_empty_tank`; filter wear counted in
    `carbon_filter_wear_hours`).
- **Why the data is already there:** the engine computes exactly the inputs
  such hints need — `VentilationFeasibility` (`can_cool_target`,
  `can_dehumidify_target`, `can_heat_target`) for room *and* outdoor air,
  `_ClimateNeeds` (`need_cooling`, `cooling_saturated`, `drying_saturated`,
  `can_vent_*`), outdoor weather (`outdoor_weather_entity`), window state,
  and (with #25/#28) *user-limited* and *at-capacity* flags.
- **Concept:** a pure engine function `compute_action_hints(...)` →
  `tuple[ActionHint, ...]` with `code`, `severity` (`info` / `suggest` /
  `urgent`), `target` (tent/room/device), `since`, and a computed
  *expected benefit* where physics allows it. A hint fires only when
  **(1) demand persists** (≥ N min with hysteresis), **(2) automation cannot
  fix it** (actuator saturated, missing, user-limited, or blocked by
  conflict), **(3) a manual action would change the sign of the error**,
  and **(4) its precondition is knowable** (sensor/entity present).
- **Hint catalog (first slice, all derived from existing signals):**

  | Code | Trigger | Wording sketch |
  | --- | --- | --- |
  | `open_window_cool` | tent too hot, exhaust saturated, room warmer than outdoor-feasible, window sensor reads *closed*, outdoor air can cool | "Open the window — outdoor air is 6 °C cooler and would cut the tent by ~2 °C." |
  | `open_window_dry` | RH/mold risk, `can_dehumidify_target` via outdoor, no ventilation hardware or saturated | "Outdoor air is drier — airing the room helps." |
  | `close_window_heat` | window open + heat demand / outdoor too cold (`window_open`) | "Window open while the room is below target — close it." |
  | `refill_or_empty_appliance` | humidifier tank empty / dehumidifier bucket full (if the device exposes it) | "Humidifier tank is empty." |
  | `check_filter` | `carbon_filter_wear_hours` above threshold or exhaust power rising at same speed | "Carbon filter wear 90 % — replace soon." |
  | `raise_light` | thermal dimming (`P1`) persistently active, cooling saturated | "Light is thermally dimmed for 4 h/day — raise the lamp or reduce intensity." |
  | `water_manually` | irrigation lock-out/monitor-only zone, VWC below dry-back target | "Soil moisture low and automatic irrigation is off — water now." |
  | `open_tent_door_brief` (opt-in, low priority) | transient humidity spike with exhaust saturated | "Brief door opening can vent humid air." |

  Hints that touch safety (mold, leak, thermal shutoff) **supplement**, never
  replace, `P0`/`P1` alerts and the critical-alert blueprint.
- **Stage 1 — Engine + surfaces (`M`):**
  - New models in `engine/models.py`, pure function in a new
    `engine/action_hints.py` (clock-free, same `TickSnapshot -> TickResult`
    path; hints are part of `TickResult`), hysteresis/cooldown state in
    `PersistentCounters` (`STORAGE_MINOR_VERSION` bump) so a hint doesn't
    flap per tick or reappear instantly after dismissal.
  - Status/Overview card: one neutral chip with the top hint plus `+N`
    (same pattern as the conflict chip and #25 "limited" chip, no
    layout shift — see `UX-01`), tap opens a small list with the reason and
    the expected effect; **Snooze/Dismiss** (1 h / until condition clears).
  - Status sensor attribute `action_hints` and a native trigger/condition
    `action_hint_active` (`trigger.py` / `triggers.yaml`, via
    `AUTOMATION_SPECS`) so users can route it to their phone; extend the
    optional blueprint with a "needs your attention" notification (no
    default push; invariant: nothing noisy by default).
  - Activity Log line when a hint starts/ends (debounced).
- **Stage 2 — Outdoor & window logic (`S`–`M`):** requires
  `outdoor_weather_entity`; compute expected benefit from the existing
  psychrometrics (temperature/absolute-humidity delta, rough dilution
  estimate). If no window sensor exists, phrase conditionally ("if you can,
  open …") and rate-limit harder. Respect Lung-Room quiet hours /
  bedroom context (don't suggest at night unless urgent).
- **Stage 3 — Learning & feedback (`S`, optional):** after a hint was
  shown, record whether the error improved within ~30 min
  ("helped" / "no effect") and stop suggesting a measure that repeatedly
  didn't help; show counts in Setup Advisor ("window hint fired 12× this
  run").
- **Guardrails / rejected:** never auto-open windows or actuate on a hint;
  no hints before warm-up / with degraded sensors (#23 fusion flags); no
  hints that conflict with `dark_period_light_leak_guard` (e.g. "open the
  tent door" or "use a light" during guarded dark periods — suppress, since a
  light-leak or inspection would harm flowering); keep hints off by default
  for post-harvest drying unless relevant (drying has own guidance); cap to
  ≤ 1 visible suggestion + counter to avoid alarm fatigue; all texts
  localized EN/DE with brand-neutral wording.
- **Change checklist impact:** `engine/{models,action_hints,controller,
  lung_demand}.py`, `persistence/{store,codec,migration}.py`,
  `coordinator/tick.py`, `sensor.py` attributes, `frontend/schemas.py` →
  `ws_types.ts`, Status/Overview cards, `automation.py` / `triggers.yaml` /
  `conditions.yaml` + strings, blueprint, `locale/{en,de}.json`,
  `docs/{AUTOMATION_EXAMPLES,DASHBOARD,CONTROLS}.md`, Field Guide
  (hardware advisor), simulator scenarios proving hints neither flap nor fire
  in the 24 h reference run.
- **Open questions:** Should hints be configurable per category (window,
  maintenance, light)? Do we ask the user once during setup whether they can
  open a window/door at all (avoids useless hints)? Should dismissed hints
  persist across restarts (`Store`) or only per day?

### 31. Climate Time Series in the Export (Hourly, Day/Night, CSV)

- **Status:** `Idea`
- **Effort:** `S`–`M`
- **Risk:** `Low` (export-only; payload additions are backward compatible,
  see `TD-37` for the schema/versioning rules)
- **Answer to the question (verified in `runs/export.py`):** The export does
  **not** contain the full climate curve and it is **not just spot samples**
  either. It has three different data sources:
  1. **Daily aggregates from Home Assistant Long-Term Statistics**
     (`_async_query_period_statistics`, period `"day"`, `mean/min/max/change`)
     for `canopy_temperature`, `canopy_humidity`, `leaf_vpd`, `dew_point`,
     `stability_score`, `daily_light_integral`, `run_energy`,
     `lung_room_temperature/humidity` and per-zone `soil_moisture_*`. JSON
     carries one row per day under `statistics.<metric>.daily` plus run-wide
     `min/mean/max`; the **Markdown report shows only the run-wide
     min/mean/max table**, not the daily rows.
  2. **Point samples** attached to journal entries and photos
     (`canopy_temp_c`, `canopy_rh_pct`, `leaf_vpd_kpa` at that moment).
  3. Phase timeline (start/end/duration) — no measurements.
  So you get a daily trend in JSON, but no intraday curve (day vs. night
  swings, lights-on spikes, humidity peaks at lights-off), and statistics are
  empty when the Recorder is unavailable or excluded sensors (the export then
  silently falls back to `{}` with `statistics_available: false`).
- **Why hourly is cheap:** HA keeps **hourly** long-term statistics
  indefinitely (the sensors already use `state_class=measurement`), while
  raw state history is purged after `purge_keep_days` (default 10 days) — so
  the Climate History card (6 h / 24 h / 7 d) cannot cover a 70-day run, but
  `statistics_during_period(..., period="hour")` can. Size: ~24 rows/day ×
  ~10 metrics × ~100 days ≈ 24 k rows (~1–2 MB JSON, ~0.5 MB CSV).
- **Proposal:**
  1. **Stage 1 – Hourly series (`S`):** option `statistics_resolution:
     "day" | "hour"` (default `day`; `hour` for ZIP and file exports, or an
     explicit service field / drawer toggle *"Include hourly climate data"*).
     JSON gets `statistics.<metric>.hourly: [{t, min, mean, max}]`
     (UTC timestamps, one clearly documented timezone) next to `daily`.
  2. **Stage 2 – Day/night split (`S`):** per metric and per day, *lights-on*
     and *lights-off* means/min/max computed from the hourly rows and the
     recorded photoperiod window (needs the light schedule per day:
     `phase_history` + `lights_on_time`; DST-safe). This is the most useful
     derived view for VPD/dew-point and mold analysis.
  3. **Stage 3 – CSV + report charts (`M`):** ZIP adds `climate.csv`
     (`timestamp, run_day, phase, temp, rh, vpd, dew_point, …`, one row per
     hour; opens in Excel/Sheets/pandas without parsing JSON); the Markdown
     report embeds a compact SVG/PNG sparkline per metric (generated
     offline with the existing SVG tooling, no JS) or a daily table.
     AI Grow Check could optionally receive the hourly series for the last
     N days instead of only aggregates (stays inside the AI allowlist and
     size budget).
  4. **Honest metadata:** `statistics_available`, `statistics_source`
     (`recorder_lts`), `resolution`, `coverage_pct` per metric (how many
     expected hours were present), and a warning in the report when the
     Recorder excludes the sensors.
- **Limits to document:** LTS exists only while the Recorder is enabled and
  the entity isn't excluded; values are *aggregates*, so short spikes
  (< 1 h) are smoothed (min/max per hour partly retain them); time zone
  and DST handling must be explicit; a CSV is not a lossless sensor log
  (raw per-minute data is not retained by HA beyond the purge window).
- **Change checklist impact:** `runs/export.py`
  (`_async_query_period_statistics`, `format_export_markdown`),
  `frontend/export_zip_view.py` (`climate.csv`), `services/__init__.py` +
  `services.yaml` (+ strings/translations), journal export drawer
  (toggle + size hint), `docs/EXPORT_FORMAT.md` (from `TD-37`),
  `docs/DASHBOARD.md`, tests incl. DST and empty-recorder cases.
- **Open questions:** Hourly by default in the ZIP, or opt-in only (size)?
  Include the raw tick-level `leaf_vpd`/`stability` from Recorder *state*
  history when still available (10-day window), or keep a single source
  of truth (LTS)? Should lights-on/off splitting live in the engine (pure,
  tested) or in the export helper?

### 32. Save AI Grow Check Results to the Journal

- **Status:** `Idea`
- **Effort:** Stage 1 `S` · Stage 2 `M` · Stage 3 `S`
- **Risk:** `Low` (journal write path already exists; privacy and
  feedback-loop guardrails below are the real design work)
- **Verdict: yes, a good feature.** Today the result of an AI Grow Check is
  **ephemeral**: the `analyze_growbox` response (`analysis` markdown,
  `ai_task_entity`, `included_sections`, `camera_attached`) is shown in the
  Field Guide AI tab (`field_guide/tabs/ai_check.ts`) with only *Copy* and
  *Clear*; closing the tab loses it. For an advisory feature that is run
  repeatedly during a grow, being able to look back ("what did the AI say
  in week 5, and did the issue go away?") is the natural next step, and the
  journal already carries the context (phase, run day, climate snapshot).
- **Stage 1 — "Save to journal" (`S`):** button next to *Copy analysis*
  creating a journal entry via the existing `add_journal_entry` path with a
  new category `ai_check` (add to `JOURNAL_CATEGORIES`, icon, strings, filter
  chip). Prefilled metadata (run day, phase, canopy temp/RH/VPD) comes for
  free. Constraints found in code:
  - `MAX_JOURNAL_TEXT_LENGTH = 1000`; AI answers are longer. Either raise the
    cap for `ai_check` only (e.g. 8000, still bounded; the Store and exports
    grow with it) or save a **summary + full text** (first N chars shown,
    "expand" in the journal; export carries the full text).
  - Journal entries render as plain/inline text. Reuse
    `renderSafeMarkdownHtml` (already used by the AI tab, escapes raw HTML)
    for `ai_check` entries.
  - **Label as AI-generated** (badge + `source: "ai"`; never look like the
    user's own observation) and record provenance: `ai_task_entity`, language,
    focus prompt, `included_sections`, `camera_attached` — shown in a
    collapsed "Details" so the entry stays auditable.
- **Stage 2 — Optional photos (`M`):** checkbox *"Save photos with the
  entry"*. Cases differ:
  - **Tent camera frame** (attached live via `media-source://camera/…`, never
    stored today): on save, capture a normal snapshot through the existing
    pipeline (`async_capture_run_snapshot` + `slot_key="journal"`) so it
    obeys the dark-period guard (invariant 4); if the frame is not available
    anymore (the check was minutes ago), re-capture only if the guard allows
    and clearly say it's a new frame, or save without photo.
  - **User-uploaded photos** are intentionally *deleted right after
    analysis* (UI promise: "Photos are deleted right after analysis").
    Persisting them is a **privacy-relevant change**: require an explicit,
    per-save opt-in at upload time ("keep a copy in the journal"), store the
    already auto-resized JPEG under the run's snapshot folder, include it in
    exports/ZIP, and never keep it silently.
  - Link via `snapshot_path` (today one photo per entry; ties to #24/#27
    `snapshot_paths`/photo notes).
- **Stage 3 — Review loop (`S`, optional):** in the AI tab show "Last saved
  analysis: 5 days ago (Day 34)" with a link to the journal entry; allow
  adding the user's own follow-up note to the entry ("fixed — raised exhaust
  min"). Optional "compare with previous analysis" is explicitly **not** in
  scope (needs a second AI call; keep it manual).
- **Guardrails:**
  - **No feedback loop:** the journal is an opt-in AI section
    (`AI_SECTION_JOURNAL`). Entries of category `ai_check` must be **excluded**
    from that section by default (allowlist in `build_ai_export_view`) so the
    model never re-reads its own previous output as "observed facts".
    A user may opt in explicitly ("include earlier AI analyses").
  - Saving is always a **user click**, never automatic (no hidden writes,
    no cloud-prompt retention concerns); the AI stays read-only with respect
    to devices.
  - Exports: Markdown shows AI entries in a quoted block with the AI
    label; JSON carries `category: "ai_check"` and a `source`/`provenance`
    object (needs `TD-37` schema bump rules — additive field).
  - Retention: the store is bounded; consider a per-run cap of AI entries
    (e.g. 20) and show size in the delete flow.
- **Change checklist impact:** `const.py` (`JOURNAL_CATEGORIES`,
  `MAX_JOURNAL_TEXT_LENGTH` policy), `runs/journal.py` +
  `journal_service.py` (category, provenance), `persistence/{store,codec}.py`
  (+ `STORAGE_MINOR_VERSION` if provenance fields are added),
  `services/ai.py` (optional `keep_photos` field),
  `advisors/ai.py` (allowlist), `frontend/schemas.py` →
  `ws_types.ts`, `field_guide/tabs/ai_check.ts`, journal card/timeline,
  `locale/{en,de}.json` + `strings.json`/translations/icons,
  `docs/CONTROLS.md`, `docs/DASHBOARD.md`, Field Guide AI chapter, tests
  (dark-period guard on photo capture, allowlist excludes `ai_check`,
  long-text bounds, XSS in markdown).
- **Open questions:** Raise the global text cap or introduce a separate
  `body` field for long entries (also useful for #29 trichome logs)? Should
  the AI answer be saved verbatim only, or with an auto-generated 1-line
  title? Is a per-save "keep my uploaded photo" prompt acceptable UX in the
  upload flow?

### 33. AI Grow Check as a Conversation (Echoed Question + Follow-Ups)

- **Status:** `Idea`
- **Effort:** Stage 1 `S` · Stage 2 `M` · Stage 3 `S`
- **Risk:** `Low–Medium` (token cost, prompt-injection surface, UI state;
  no control path — the check stays read-only)
- **Today (verified):** `analyze_growbox` (`services/ai.py`) is a
  **single-turn** call of `ai_task.generate_data` with freshly built
  `instructions` (rules + `<user_question>` focus + live context + statistics)
  and optional attachments. The Field Guide AI tab (`ai_check.ts`) shows only
  the answer (markdown, *Copy*, *Clear*); the focus text you typed is
  **not shown again** next to the answer, and there is no way to ask a
  follow-up without re-running a whole new check.
- **Key constraint (important design decision):** `ai_task.generate_data` has
  **no conversation state**. The tempting alternative — HA's
  `conversation.process` with a `conversation_id` — goes through an
  *Assist conversation agent* that may have **tools / device control**
  exposed, which would break the guarantee "the AI never controls devices"
  (`ai.py` / UI text). So: keep `ai_task` and carry the history ourselves
  (**stateless replay**), no server-side chat storage.
- **Stage 1 — Echo the question (`S`):** render the result as the first
  exchange: a user bubble with the focus text (or *"General check"* when empty
  plus small chips for the included sections, photo count, camera yes/no,
  timestamp "as of 14:02") followed by the AI bubble (markdown). Pure frontend
  and already-returned fields (`included_sections`, `camera_attached`,
  `user_photos_attached`); add `focus` echo and `generated_at` to the
  response.
- **Stage 2 — Follow-ups (`M`):**
  - **Composer** under the thread (single-line textarea, Enter to send,
    *Stop/Cancel* while busy, same `AI_FOCUS_MAX_LENGTH` limit); thread of
    bubbles (user right, AI left), typing indicator, auto-scroll that
    respects `360px` and avoids the layout-shift issues of `UX-01`;
    *New chat* replaces *Clear*; per-bubble *Copy*.
  - **Suggested follow-up chips** (static, translated, 3–4): *"Explain in
    simpler terms"*, *"What should I check first?"*, *"How urgent is this?"*,
    *"What would you change in my settings?"* (answer remains advisory).
  - **Backend:** extend the service with an optional `history`
    (`[{role: user|assistant, content}]`, validated: max 6 turns, per-message
    and total character caps, roles whitelisted). The prompt builder wraps
    prior user turns in `<user_question>` and prior AI answers in
    `<previous_answer>` and marks **both as untrusted data** (extend the
    existing injection rule); instructions say "answer only the latest
    question using the context; do not repeat the whole report". Response
    adds `turn` and `truncated_history: bool`.
  - **Context handling:** freeze the live context/statistics snapshot of turn
    1 (consistent conversation, cheaper) and show its age; a
    *"Refresh data"* toggle rebuilds the context for the next turn
    (default off). Camera frame and uploaded photos are attached **only on the
    first turn** (uploads are deleted after use by design); follow-ups say
    "photos from the first message are not re-sent". An explicit
    *"Take a new photo"* is possible only through the existing
    dark-period-guarded camera path (invariant 4).
  - **State:** conversation lives in the card (session memory); nothing is
    persisted, no retention concerns. Survives tab switches within the card,
    cleared on *New chat*.
- **Stage 3 — Keep it (`S`, with #32):** *Save to journal* stores the whole
  thread (or a selected answer) as an `ai_check` entry: Q/A pairs, clearly
  labeled AI-generated, bounded length; the previous-analysis opt-out for
  future AI runs from #32 applies.
- **Cost & safety guardrails:**
  - Each follow-up re-sends context + history → show a small hint on the
    turn count ("3 of 6 questions") and cap turns/characters (no unbounded
    token growth); on `ai_max_output_tokens_reached` offer *"Answer more
    briefly"*.
  - Prompt-injection: all user and assistant text is data; keep sanitizing
    (`_sanitize_prompt_block`) and add tests with injected instructions in
    history.
  - Rate-limit per entry (e.g. 1 request in flight, min 2 s between
    sends) to avoid accidental cloud-cost loops.
  - Privacy copy unchanged: only the selected sections leave HA; history is
    sent to the same user-chosen `ai_task` entity (maybe cloud) — state this
    next to the composer.
- **Change checklist impact:** `services/ai.py` + `services.yaml`
  (`history`), `advisors/ai.py` (prompt builder, caps, injection rules),
  `frontend/schemas.py` → `ws_types.ts`, `field_guide/tabs/ai_check.ts`
  (+ styles), `locale/{en,de}.json` + Field Guide strings, strings/
  translations for new validation errors, `docs/CONTROLS.md`,
  `docs/DASHBOARD.md`, Field Guide AI chapter; tests (history validation,
  caps, injection, first-turn-only attachments, dark-period guard).
- **Open questions:** Default to frozen context vs. refresh each turn? Is
  6 turns the right cap? Should the first answer end with 2–3 AI-generated
  follow-up suggestions (costs output tokens, but is nicer than static
  chips)? Streaming answers are not available through `ai_task` — acceptable
  with a typing indicator?

### 34. Phase-Aware Electricity Forecast (DLI / Light-Index Scaling)

- **Status:** `Idea`
- **Effort:** Stage 1 `S` · Stage 2 `M` · Stage 3 `S` · Stage 4 `M` (optional)
- **Risk:** `Low` (read model and sensor attributes only; Stage 2 needs a
  `STORAGE_MINOR_VERSION` bump; no control path)
- **Does the current forecast include rising light demand? No (verified).**
  `project_run_electricity_cost` (`engine/profiles.py`) computes
  `avg_daily_kwh = energy_kwh_current_run / elapsed_days` over the **whole run
  so far** and projects `total = kwh_so_far + avg_daily_kwh ×
  estimate_remaining_run_days(...)` (typical remaining days from the
  `_PHOTOPERIOD_REMAINING_DAYS` / `_AUTOFLOWER_REMAINING_DAYS` tables). It
  uses phase and genetics **only** to pick the remaining day count, never to
  scale the daily consumption, and needs ≥ 24 h warm-up.
- **Why this is biased (illustrative, from the engine's own profile
  defaults):** the *light index* `intensity % × photoperiod hours` is
  `35×18 = 6.3` (seedling), `55×18 = 9.9` (early veg), `75×18 = 13.5` (late
  veg), `85×12 = 10.2` (stretch), `100×12 = 12.0` (early flower),
  `95×12 = 11.4` (late flower), and `0` for drying. On seedling day 3 a flat
  projection at index 6.3 over the ~95 remaining days is roughly **35 % below**
  the sum over the real phase sequence (~914 index-days vs. ~598); in
  flower the run average still lags the current daily rate; in drying (lights
  off) the average × remaining days **over**estimates. Real consumption also
  has a non-light baseline (fans, dehumidifier, AC), so the real error is a bit
  smaller, but the *direction* is systematic. (Numbers are a back-of-envelope
  check with default profiles; verify with the simulator before quoting.)
- **Your DLI idea is right in principle:** light energy ∝ delivered photons
  ∝ DLI = `PPFD × hours × 0.0036` (`dli_from_ppfd` exists). Two caveats keep it
  an *estimate*: (1) LED power is only roughly linear in dim level (drivers
  are more efficient at low dim, plus standby draw), and (2) the other devices
  scale with *heat and moisture load*, which itself follows light.
  Intensity % × hours is the better primary index because it does not need a
  PPFD sensor and matches what the controller actually commands; use PPFD/DLI
  only to refine when `ppfd_sensor` or a nominal PPFD (`nominal_ppfd_umol`)
  is configured.
- **Model (simple and explainable):**
  `kwh_day(phase) = baseline + k × L(phase)`, `L = intensity% × hours_on / 100`.
  - **Stage 1 — Scale the observed rate by the light index (`S`, no new
    data):** estimate `baseline` and `k` from the *current* phase using a
    fixed light share (default ~75 %, configurable constant per genetics)
    and the observed `kwh_day`; then forecast every remaining phase with its
    own `L` (user's `phase_recipe`/targets override profile defaults, so
    custom photoperiods and intensities are honored; autoflower uses its
    18–20 h schedule). Drying/curing use a lights-off model (`baseline ×
    drying_factor`, default ~20 %). Pure function in `engine/profiles.py`,
    fully unit-testable; replaces the flat run-average.
  - **Stage 2 — Learn from history (`M`):** persist `energy_kwh` per phase
    in `PhaseRecord` (and in archived `LastRunSummary.phase_history`), so the
    forecast can use **measured kWh/day per phase** from the current run
    (completed phases) and **from the previous run on the same hardware** as a
    prior ("last run: early flower 3.4 kWh/day"). Blend: weight current-run
    observations by elapsed days, fall back to the prior, then to Stage 1.
    This automatically captures the user's real dim curve, AC load, and
    season. Archived runs without per-phase energy fall back gracefully.
  - **Stage 3 — Uncertainty band and transparency (`S`):** expose
    `projected_total_cost_low/high` (e.g. ± from phase-length uncertainty
    and ± 15 % consumption), `forecast_method` (`light_index` / `learned` /
    `flat_fallback`), and a per-phase table (days, kWh/day, kWh, cost) in the
    Run card and sensor attributes, so users see *why* the number moves.
    Keep the single native sensor value as the central estimate.
  - **Stage 4 — Dim-curve calibration (`M`, optional):** if the grow light has
    a power sensor, record `(dim %, W)` pairs from normal operation and fit
    `W(dim)`; use it instead of the linear assumption. Skip when no power
    data exists.
- **Extension: per-device power history (asked later; verified in code).**
  - **Today:** `engine/tick_status.py::_compute_delta_kwh` sums the live
    `power_w` of every actuator with a power sensor each tick (deduplicated by
    `power_sensor_id`) and stores **only the total**
    (`PersistentCounters.energy_kwh_current_run`, `lifetime_energy_kwh`).
    Standalone `CONF_POWER_SENSOR` watts are added on top
    (`coordinator/tick.py`). Nothing is kept per device, per dim level, or per
    phase, and the forecast does not use any of it.
  - **Not-dimmable-by-software lights (manual dial):** the controller does not
    know the dial position, but the **measured watts are the dial position**.
    So the per-phase learning of Stage 2 works even then, as long as the light
    sits behind a power-measuring plug (`grow_light` power sensor). Without a
    power sensor there is no data; the Stage 1 assumption stays flat.
  - **Stage 2b — Per-device energy per phase (`M`):** accumulate kWh per
    device role (light, exhaust, circulation, dehumidifier, humidifier, AC,
    other) next to the total; persist in `PhaseRecord` (same migration as
    Stage 2). Forecast per device: light from its own measured kWh/day per
    phase (carry the last observed value forward when the phase is not yet
    reached, scaled by the light index when the user changes the dim level);
    others from their observed duty. Also yields a "where does my power go"
    breakdown for the Run card.
  - **Stage 4b — Watt per dim level for dimmable lights (`M`):** record
    `(dim %, median W)` buckets (e.g. 10 % steps) from ticks where the level was
    stable ≥ 5 min, per light; use for forecasting later phases at their
    planned intensity. For a dial-only light, use the **observed watt value
    per phase** instead and optionally let the user enter "dial position per
    phase" (low priority, only if learning proves too slow).
  - **Caveats:** sensor gaps/`unavailable` ticks (skip, do not fill with 0);
    plugs that report apparent power; sensors shared by several actuators
    (the dedup key already handles this); standby draw of lights; one run is
    a small sample (first grow has no prior, so Stage 1 stays the fallback);
    storage size is negligible (a few floats per phase and device).
  - **Evaluation:** Nutzen **hoch** for accuracy, because it replaces
    assumptions by measurements and works for dial-only lights;
    Aufwand **M** (counters per role, `PhaseRecord` migration, forecast
    blend, card breakdown, tests); Risiko **niedrig** (read-only accounting,
    additive storage fields; keep the old total as the source of truth so
    cost sensors cannot regress).
- **Also improve the *days* side (cheap):** remaining days come from typical
  tables; use the user's recipe/photoperiod and the planned flowering length
  (`expected_harvest_day` from #29) when set, and show "assumed N days" so the
  user can correct it. Tariff changes during a run (#2) feed the same
  per-day cost integration.
- **Acceptance (tests/simulator):** forecast error vs. actual total energy of
  simulated full runs (`tools/simulate_climate.py` multi-phase scenario)
  must be clearly below the flat method at day 3, day 30, and day 70; the
  forecast is monotone-sane (never below energy already used); unit tests for
  custom recipes, autoflower, missing intensity data, and drying.
- **Change checklist impact:** `engine/profiles.py`
  (`project_run_electricity_cost`, `estimate_remaining_run_days`),
  `coordinator/read_models.py` (`compute_run_energy_projection`),
  `persistence/{store,codec,migration}.py` (`PhaseRecord.energy_kwh`),
  `engine/tick_status.py` (per-phase accumulation),
  `sensor.py` (attributes), `frontend/schemas.py` → `ws_types.ts`, Run card
  (per-phase breakdown), `runs/export.py` + export schema (`TD-37`,
  additive fields), `locale/{en,de}.json`, `docs/CONTROLS.md` /
  `docs/DASHBOARD.md`, Field Guide wording on forecast assumptions.
- **Open questions:** Default light share (75 %) vs. learning it after the
  first completed phase? Show the band in the sensor state (only central
  value) or only in attributes/card? Should the forecast include the
  non-grow-light devices only when a total power sensor exists?

### 35. Camera Card (Live View, Snapshot Button, Photo Strip)

- **Status:** `Idea`
- **Effort:** Stage 1 `S` · Stage 2 `M` · Stage 3 `S`
- **Risk:** `Low–Medium` (UI over existing services; the dark-period
  behavior of the *live view* needs a deliberate decision, see below)
- **Today (verified):**
  - The Cockpit camera is a plain HA **`picture-entity`**
    (`frontend/dashboard/common.py::_build_camera_card`,
    `camera_view: auto|live`, 16:9) — there is no KrautControl camera card.
  - A snapshot service exists (`capture_snapshot`, optional `allow_dark`),
    but the **only UI button for it lives in the journal composer**
    ("Capture now", gated by `payload.can_capture_snapshot_now`,
    `composer_controller.ts::captureSnapshotNow`). From the Cockpit you cannot
    take a photo, see the latest photo, or jump to the journal.
  - All capture paths share one guard, `camera_capture_block_key()`
    (standby, thermal latch, P0 emergency, dark periods; flowering guard is
    unconditional, invariant 4).
- **Concept:** `custom:kraut-control-camera-card` (lazy chunk like the other
  cards, `scope`/`growbox` config, shows only when a camera is configured):
  - **Stage 1 — Snapshot + status (`S`):** keep the live view (reuse
    `hui-image`/`ha-camera-stream` pattern, `camera_view` option) and add an
    overlay toolbar: **Snapshot** (calls `capture_snapshot`; shows spinner,
    success toast with *"Open in journal"*, error text from the guard),
    *Fullscreen/more-info*. Button state is driven by
    `can_capture_snapshot_now` with an honest disabled tooltip
    ("Dark period — camera is paused to protect flowering"). A small
    header chip shows `Day 34 · Early flower` and the time of the last photo.
    A short client-side cooldown (e.g. 5 s) and a per-run counter
    "142 / 500 photos" avoid accidental spam and make the
    `MAX_SNAPSHOTS_PER_RUN` limit visible.
  - **Stage 2 — Photo strip + journal link (`M`):** horizontal strip of the
    last ~6 snapshots (from the existing journal WS payload, lazy-loaded
    thumbnails, no layout shift — see `UX-01`), tap opens the existing
    lightbox; per-photo action *"Add note"* (ties to #27 Stage 0:
    composer prefilled with that photo), *Star*, and the *Timelapse* play
    button when a GIF exists (see `UX-06` for generation). Optional quick
    note field: "Snapshot + note" creates a photo and a journal entry in one
    tap.
  - **Stage 3 — Multi-camera and extras (`S`):** camera tabs when #24 lands
    (primary/overview/roots), image comparison (today vs. 7 days ago),
    optional auto-hide of the live stream when the tab is not visible to
    save bandwidth.
- **Design decision — live view in the dark:** the native `picture-entity`
  keeps requesting frames from the camera (stream or periodic still), also
  during a guarded flowering dark period. The invariant forbids *capturing
  snapshots*, and many cameras switch on IR LEDs when viewed. **Action:**
  verify with a real camera whether viewing causes IR light; if yes, the new
  card must not request frames while `camera_capture_block_key()` is set and
  instead show the *last snapshot* with a "Camera paused: dark period"
  overlay and an explicit **"Show live view anyway"** user action for
  non-flowering phases (never for guarded flowering dark periods). If no
  problem exists, document it and keep live view always on. Either way the
  Snapshot button must stay hard-blocked by the engine/service guard
  (defense in depth: UI state is a hint, the service refuses).
- **Placement:** replace the plain `picture-entity` in the Cockpit
  (`sections_climate.py`), also embeddable in the Overview/Run card as a
  compact variant (thumbnail + snapshot button); respects the `360px`
  zero-overflow rule and `UI_STYLE_GUIDE.md` (HA-native tokens, MDI icons,
  honest unavailable/skeleton states when the camera entity is offline).
- **Change checklist impact:** new `frontend/src/cards/camera/*` (+ lazy
  wrapper, `meta.ts` card registration, esbuild chunk),
  `frontend/dashboard/{common,sections_climate}.py`,
  `frontend/widgets/*` + `schemas.py` → `ws_types.ts` (latest photos,
  `can_capture_snapshot_now`, counts), `locale/{en,de}.json` +
  `make i18n-sync`, `docs/DASHBOARD.md`, screenshots (see `TD-36`), Vitest +
  browser tests incl. dark-period disabled state and cooldown.
- **Open questions:** Should *Snapshot* also be available as a native
  `button` entity (for automations/HA tiles) in addition to the card? Do we
  need a "keep live stream warm" setting for slow cameras? Should the photo
  strip show photos of the whole run or only the last 24 h?

### 36. Try-It Demo Instance for Interested Users

- **Status:** `Idea`
- **Effort:** Stage 1 `S` · Stage 2 `M` · Stage 3 `L` (hosted, optional)
- **Risk:** Stage 1 `Low` · Stage 3 `Medium` (public exposure, upkeep)
- **Today (verified):** `tools/capture_screenshots.py` (1503 lines) already
  starts a real local Home Assistant (pinned `homeassistant==2026.11.0`) from
  `tools/demo_config/` with template/input mock entities, completes
  onboarding, creates two growboxes, a lung room, an irrigation zone and two
  curing jars through the REST flow APIs, and seeds a multi-phase journal,
  drying progress and 24 h Recorder history. It runs with a fixed clock
  (`DEMO_FIXED_NOW`), so the data is deterministic. So ~70 % of a demo exists,
  but it is wired to screenshots, not to interactive use. Missing: a
  "keep it running" mode, **live-moving** mock sensors (the mocks are static
  or seeded), a documented entry point, and any hosting.
- **Proposal in stages:**
  - **Stage 1 — Local demo kit (`S`):** split the seeding out of the
    screenshot script into `tools/demo.py` (`make demo`): start HA, seed,
    print URL and a preset login, and **keep running** without a fixed clock.
    Add a small simulation loop (reuse `tools/simulate_climate.py` physics)
    that writes the mock temperature/RH/VPD/power entities so the dashboard
    visibly reacts (lights on/off, exhaust ramping). Document in README
    ("Try it in 5 minutes without hardware"). Optional Docker image/compose
    file to avoid the venv setup.
  - **Stage 2 — Hosted read-only demo (`M`):** one container (HA + demo
    config) behind a reverse proxy with the **frontend as an unauthenticated
    "trusted network" user limited to a read-only/limited user**, auto-reset
    every N hours, link from README/HACS page. Needs a way to prevent
    changes: a non-admin HA user, no config-flow access, no add-ons, no
    outgoing integrations (no cloud, no camera, no AI).
  - **Stage 3 — Interactive public sandbox (`L`, optional):** per-visitor
    ephemeral instances. Probably not worth it; Stage 2 plus a screen
    recording covers the need.
- **Alternatives (very cheap):** short screen-recording GIF/MP4 or a
  walkthrough in `docs/` (zero ops, low interactivity), or the GitHub
  Codespaces / devcontainer route (visitor runs their own demo in the
  browser; no hosting for us, free tier limits apply).
- **Risks and cautions:** a public HA instance is an attack surface (keep the
  container isolated, no secrets, no real devices, rate limiting, auto
  wipe); HA frontend and `homeassistant` pin must be kept in step with
  releases (reuse TD-36 job); AGENTS invariants stay untouched because the
  demo only uses the public setup flows; do not weaken the flowering
  dark-period guard to make the demo "livelier".
- **Evaluation:** Nutzen **mittel–hoch** (lowers the barrier for sceptical
  users, strong for the `v1.0` / Marketplace submission #7, doubles as a
  dev smoke test); Aufwand Stage 1 **S** (1–2 days), Stage 2 **M**
  (plus ongoing ops); Risiko Stage 1 **niedrig**, hosted **mittel**.
- **Change checklist impact:** `tools/` (new `demo.py`, shared seeding module
  extracted from `capture_screenshots.py`), `Makefile`, `README.md`,
  `docs/dev/DEVELOPER.md`, optional `Dockerfile`/compose, CI smoke job (TD-36).
- **Open questions:** Docker-only or venv too? Hosting location and who pays
  or maintains it? Should the demo mimic live data or replay a recorded
  sensor curve (deterministic, no physics needed)?

### 37. Shifting the Night Phase and Adjusting Phase Durations

- **Status:** `Idea`
- **Effort:** Stage 1 `S` · Stage 2 `M` · Stage 3 `M`
- **Risk:** `Low` (Stage 1) · `Medium` (Stage 2: the schedule drives the
  flowering dark-period guard, camera guard, `P2` pre-dark purge and
  sunrise/sunset ramps)
- **What is possible today (verified in code):**
  - **Move the light cycle:** yes, but only as a **hard cut**. `lights_on_time`
    is a growbox setting (`flows/helpers.py`, `TimeSelector`, parsed in
    `coordinator/config.py`), editable via reconfigure. The new time applies
    immediately; the day/night boundary jumps at once. There is no gradual
    shift (e.g. 15–30 min per day), and no "shift for one day" action.
  - **Change the length of the light period:** only indirectly. Hours on come
    from the active phase profile (`resolve_effective_targets`). Overrides
    exist for (a) autoflowers via `CONF_AUTOFLOWER_HOURS_ON` and (b) a
    **Custom Phase Recipe** subentry with `photoperiod_hours_on` (0–24 h, step
    0.5), which the user must create and then select. There is no simple
    "photoperiod for this phase" field, so the 12/12 flowering switch or an
    18/6 → 20/4 tweak requires a recipe.
  - **Phase duration:** phases do not advance by themselves from a duration
    table. The user switches phase manually; `set_phase_day` (1–365) only
    corrects the day counter (`runs/lifecycle.py::apply_set_phase_day` moves
    `phase_started_at`). The typical-duration tables
    (`_PHOTOPERIOD_REMAINING_DAYS` / `_AUTOFLOWER_REMAINING_DAYS`) exist only
    for the forecast (#34), are not user-editable, and are not shown as a plan.
- **Proposal in stages:**
  - **Stage 1 — Make it discoverable (`S`):** Field Guide section "Moving the
    light cycle and changing photoperiod" and a hint in the reconfigure form
    (e.g. warns that the change is immediate and, in flowering, that a longer
    light period interrupts the dark period). Same hint at the recipe form.
  - **Stage 2 — Gradual schedule shift (`M`):** service/option
    `shift_lights_on_time(target, max_minutes_per_day)` that stores a pending
    target and moves the effective `lights_on_time` a little each day (the
    config value stays the *target*). Every day's window still goes through
    the existing guard logic, so no new path may shorten a flowering dark
    period; shifts in flowering must keep the dark period ≥ the configured
    length at all times (move *both* edges together, never one alone).
    Surfaces as a read-only "shifting: 06:00 → 08:00, day 3/8" state.
  - **Stage 3 — Phase plan with durations (`M`):** optional per-phase target
    days (prefilled from the typical tables, editable in the run settings),
    shown as a timeline in the Run card with a "phase end expected" hint and an
    **optional notification/reminder** when the planned length is reached.
    Explicitly **no automatic phase switch** (changing the photoperiod is a
    grow decision; keep it manual or opt-in with confirmation). The plan
    feeds #34 (forecast days) and #29 (harvest window).
- **Evaluation:** Nutzen **mittel–hoch** (shift/duration are common grow
  routines; today the answer is "hard cut or build a recipe"); Aufwand Stage 1
  **S**, Stage 2 **M**, Stage 3 **M**; Risiko Stage 1 niedrig, Stage 2 mittel
  (guard interplay, DST days, ramps).
- **Change checklist impact:** `flows/helpers.py` + `subentry_schemas.py`
  (hints, optional plan fields), `coordinator/config.py` (effective-time
  resolution), `engine/` photoperiod window (stays pure; receives the
  effective time), `services.yaml` + `services.py` + `locale/{en,de}.json`,
  `persistence/*` (pending shift, plan; `STORAGE_MINOR_VERSION`), Run card
  timeline, `docs/CONTROLS.md`, Field Guide, tests incl. DST,
  midnight-crossing windows, and the dark-period guard in flowering.
- **Open questions:** Per-day shift limit default (15, 30 or 60 min)? Should the
  night phase shift be allowed to span midnight? Show the plan only for the
  current run or also as a template per genetics? Reminder only, or opt-in
  automatic phase switching later?

### 38. Circulation Fan: More Ways to Configure and Control

- **Status:** `Idea`
- **Effort:** Stage 1 `S` · Stage 2 `M` · Stage 3 `M`
- **Risk:** `Low` (Stage 1) · `Medium` (Stages 2–3: new control behavior;
  must not weaken the mold guard or the flowering dark-period rules)
- **What is possible today (verified:
  `engine/climate_plan.py::_compute_circulation_commands`,
  `docs/CONTROLS.md`):**
  - **Configurable:** *minimum* circulation speed (default 30 %), *maximum*
    (default 75 %), a drying cap (`drying_circulation_pct`, default 25 %) and
    a quiet-hours cap (`quiet_max_circulation_pct`, default 35 %). Number
    entities are hidden for plain on/off switch fans. Multiple fans
    (`circulation_fans`) all receive the same command.
  - **Controlled automatically, by one signal only: humidity.** Baseline =
    `min`. If RH > target-high + 3 % (hysteresis) → boost to `max`
    (`humidity_spike_canopy_boost`). Mold risk (`P1`) → `max`, never below the
    20 % safe floor. Drying or no humidity boost allowed → gentle drying cap
    (anti case-hardening). Quiet hours cap the speed unless mold risk.
  - **Not available:** reaction to **temperature** (heat pockets, canopy vs.
    floor stratification), a **schedule/interval** mode, **pulsing or
    oscillating** speed ("wind effect", good for stem strength and less
    stagnant microclimate), manual override that holds a speed, and a separate
    setting for **dark period** vs. day. The fan runs steadily at the
    baseline level.
- **Proposal in stages:**
  - **Stage 1 — Explain and expose (`S`):** one Field Guide/`CONTROLS.md`
    section "How circulation is controlled" (the three levels above, with
    the caps) and a live reason in the card (`reason_key` already exists:
    baseline / humidity boost / drying). Show the currently active cap
    ("limited by quiet hours", see #25).
  - **Stage 2 — Wind effect (`M`):** optional `breeze_variation` option:
    slow sinusoidal or random variation of the level around the baseline
    (e.g. ± 15 % over 3–10 min) for fans that support levels; for on/off
    fans an optional duty cycle (e.g. 10 min on / 2 min off). Applies only in
    `P3`; `P1` mold boost, drying cap and the 20 % floor stay unchanged.
    Beware write rate: respect the coalescing/write guards and a
    minimum change step so slow fans/relays are not stressed.
  - **Stage 3 — Temperature/stratification-aware (`M`):** when #23 provides
    canopy vs. lower probes, raise circulation if the vertical difference
    exceeds a threshold or the canopy exceeds target by a margin before
    the exhaust has to work harder (cheaper than extra exhaust, quieter).
    Without two probes this stage stays off.
  - **Optional:** a per-phase profile for the baseline (seedling gentle,
    flowering stronger) instead of one global min/max pair.
- **Evaluation:** Nutzen **mittel** (today's behavior is sound but opaque and
  not tunable beyond min/max; the wind effect is a known grower wish);
  Aufwand Stage 1 **S**, Stages 2–3 **M**; Risiko niedrig → mittel (new
  behaviour on a fan that is part of the mold defence; extensive tests).
- **Change checklist impact:** `engine/climate_plan.py` (stays pure),
  `engine/models.py` (`ControllerConfig` fields), `coordinator/config.py`,
  `flows/*` (options), number/switch entities, `locale/{en,de}.json`,
  `docs/CONTROLS.md`, Field Guide, `tools/simulate_climate.py` scenarios,
  tests for the P1/drying/floor invariants and hysteresis; no priority tier
  is weakened.
- **Open questions:** Wind effect on by default or opt-in? Should dark-period
  circulation (flowering, no light leaks) differ from day? Do hobby fans
  (relay or stepped) tolerate a duty cycle without wear? Per-phase baseline
  or one global baseline?

### 39. Lung-Room Cooling Setpoint Derived from the Tent's Remaining Error

- **Status:** `Idea`
- **Effort:** Stage 1 `S` · Stage 2 `M`
- **Risk:** `Low`–`Medium` (the room cooler is a tier-`P3` assist; Stage 1
  changes only its setpoint inside user min/max limits; humidity and
  condensation guards of the room stay in force)
- **Question (user):** Tent 26 °C, target 25 °C, Lung Room 21 °C. Does the
  integration realise that cooling the Lung Room *further* would help, even
  though the room is "cool enough"?
- **Answer today: No, not as a gradient (verified in
  `engine/lung_demand.py::build_lung_room_demand` and `engine/arbiter.py`):**
  - The room is asked to cool (`request_cool`) only when the tent needs
    cooling **and** the exhaust cannot do it alone (`cooling_saturated`;
    **correction:** this flag means "no usable temperature gradient left"
    (tent ≤ room + 1.2 °C), *not* "fan at its limit" — see `CG-01`–`CG-03` in
    `TECHNICAL_DEBT.md`, which must be fixed first) **or** cooling is throttled to protect VPD
    (`dry_cooling_constrained`, which additionally requires the room to be
    > setpoint + 0.3 °C), and the room is above `lung_room_min_temp_c`.
  - The **setpoint sent to the room cooler is a fixed formula:**
    `clamp(tent_band.low − 1.5 °C, room_min, room_max)` (comment in code:
    offset for lamp and equipment heat). It does not depend on how far the
    tent is from its target.
  - **Consequences for the example:** while the exhaust can still cool (room
    21 °C is colder than tent 26 °C), no room cooling is requested at all —
    even with the fan at 100 %. In fact the exhaust settles near 73 % (PI
    integral cap, `CG-01`), so not even the tent cooler starts. If
    the exhaust then saturates, the room cooler is asked for e.g. 22 °C
    (band low 23.5 − 1.5); the room is already at 21 °C, so the cooler stays
    idle although a 19–20 °C intake would close the 1 °C gap. The only
    levers are the user's `lung_room_min_temp_c` and the fixed offset.
    (Numbers assume a 23.5–26.5 °C band; the exact band depends on the phase.)
  - The same limit applies to "can this room cool *more*" in general: the
    engine reasons with thresholds, not with the thermal effect of intake air
    temperature on the tent.
- **Proposal in stages:**
  - **Stage 1 — Error-driven setpoint (`S`):** while `cooling_saturated` (or
    the tent is above target after exhaust is at max for N minutes), lower the
    room setpoint step by step: `setpoint = clamp(base − k × tent_error_above_target)`,
    for example 0.5 °C per 0.5 °C error, with a rate limit (e.g. 0.5 °C per
    10 min) and a hard floor at `lung_room_min_temp_c` and the room's dew
    point/condensation margin (room mold ceiling stays `P1`). Release
    slowly (hysteresis) once the tent is back in band.
  - **Stage 2 — Know the effect (`M`):** estimate the gain between room
    temperature and tent temperature from history (exhaust duty, room/tent
    temperatures) to decide whether pre-cooling is worth the energy, and show
    "pre-cooling the Lung Room (21 → 19 °C) to help the tent" as a reason in
    the Lung Room card. Needs the energy cost to be visible (#34).
  - **Also needed:** the room must actually be able to hold the lower
    temperature (cooler capacity, #28), and the status reason should say *why*
    the room is cooled below its comfort value.
- **Related caveat:** cooling an already cool room also adds condensation risk
  (cold intake meets warm humid air) and cost; an energy-aware limit (e.g.
  stop pre-cooling when the tent error is < 0.3 °C or the exhaust is not
  saturated any more) belongs in Stage 1.
- **Evaluation:** Nutzen **mittel–hoch** for setups with a cooled lung room
  and tents running at the exhaust limit (summer, hot lamps); Aufwand Stage 1
  **S**, Stage 2 **M**; Risiko niedrig–mittel (extra AC runtime, dew point,
  oscillation if the gain is wrong; tests with the simulator).
- **Change checklist impact:** `engine/lung_demand.py` (setpoint),
  `engine/arbiter.py` (clamping, ramp), `engine/models.py`
  (`LungRoomDemand`), `tools/simulate_climate.py` scenario (hot tent,
  saturated exhaust, cool room), unit tests incl. min-temp floor, dew point
  margin and hysteresis, `locale/{en,de}.json` reason text, Field Guide /
  `docs/CONTROLS.md`.
- **Open questions:** Maximum pre-cooling depth below the room comfort
  minimum? Should pre-cooling also run when the exhaust is not yet saturated
  but ramping fast? Does the room cooler accept setpoints below its own
  device limits (cap in the adapter)?
