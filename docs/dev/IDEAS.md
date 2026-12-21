# Feature Ideas & Backlog

Living backlog for open **KrautControl** feature ideas, staged enhancements,
and post-`v1.0` subsystems.

- Technical debt, UX defects, and control-logic gaps live in
  [TECHNICAL_DEBT.md](./TECHNICAL_DEBT.md).
- Durable architectural decisions live in [ADRS.md](./ADRS.md).
- Implemented ideas (`#1`, `#4`, `#6`, `#9`–`#19`) live in
  [archive/IDEAS_ARCHIVE.md](./archive/IDEAS_ARCHIVE.md).

## How to Use This Backlog

- **IDs are permanent and monotonic** (`#2..#39`; *next free ID: `#40`*) so
  cross-references in [TECHNICAL_DEBT.md](./TECHNICAL_DEBT.md),
  [archive/IDEAS_ARCHIVE.md](./archive/IDEAS_ARCHIVE.md), and git history stay
  valid.
- **Promoting an idea:** Compact `S`/`M` slices can be built directly on a
  feature branch (`feat/<topic>`). Larger multi-slice subsystems — and **all**
  `P0` safety features (`#3`, `#5` Stage 3, `#8` Stage 2) — require a dedicated
  vertical-slice plan under [plans/](./plans/README.md) first.
- **Closing an idea:** Once shipped, add a user-facing entry to
  [CHANGELOG.md](../../CHANGELOG.md), record any durable design decision in
  [ADRS.md](./ADRS.md), and move a compact summary to
  [archive/IDEAS_ARCHIVE.md](./archive/IDEAS_ARCHIVE.md).
- **Legend:**
  - **Priority:** `P1` (Next / Release) · `P2` (High Impact) · `P3`
    (Medium-Term) · `P4` (Post-`v1.0` / Major Subsystems & Nice-to-Have)
  - **Effort:** `S` (compact, single slice) · `M` (moderate, 1–2 sessions) ·
    `L` (major subsystem)
  - **Risk:** `Low` (docs/UI) · `Medium` (store/flow/engine) · `High` (`P0`
    safety: flood, gas, chemical dosing)

## Prioritized Overview

| Prio | ID | Area | Topic | Effort | Risk | Depends on / Notes |
| --- | --- | --- | --- | --- | --- | --- |
| **P1** | **#7** | Release | Home Assistant Marketplace Default Repository submission | `S` | `Low` | Biggest reach lever for `v1.0` (after live burn-in) |
| **P1** | **#2** | Energy | Dynamic electricity tariff (`CONF_ELECTRICITY_PRICE_ENTITY`) | `S` | `Medium` | Incremental per-tick cost + `STORAGE_MINOR_VERSION` bump |
| **P1** | **#26** | UX | Settings Hub: one searchable, tiered place for every setting backed by a declarative catalog | `M` / `L` | `Low` → `Medium` | Stage 0–1 read-only (`Low` risk); Stage 2 inline edit |
| **P1** | **#34** | Energy | Phase-aware electricity forecast (light-index scaling, per-phase & per-device history, dim-curve calibration) | `S` / `M` | `Low` | Replaces flat run-average forecast; pairs with `#2`, `TD-37` |
| **P2** | **#8 (Stage 1)** | Climate | CO₂ visibility & KWL fresh-air boost on CO₂ depletion | `S` | `Low–Medium` | Builds cleanly on Lung-Room / KWL controls |
| **P2** | **#22 (Stage 1)** | Hardware | Unified device bindings: composable adapter, same-device auto-grouping & duplicate-control guard | `M` | `Medium` | Fixes multi-entity fans showing as N devices; no config migration |
| **P2** | **#25** | Climate / UX | "Limited by your settings" transparency (engine `LimitInfo`, Actuators/Status chips, Setup Advisor) | `M` | `Low–Medium` | Surfaces when user caps (`max_exhaust`, quiet hours) bind |
| **P2** | **#28** | Diagnostics | Capacity diagnostics for all actuator roles (undersized & oversized / short-cycling) | `M`–`L` | `Low–Medium` | Generalizes humidifier/cooling saturation; pairs with `CG-25`, `#25` |
| **P2** | **#30** | Climate / UX | Live action hints for manual interventions (open window, check filter, raise light, …) | `M` | `Low` | Advisory only; reuses feasibility + `#25`/`#28` flags |
| **P2** | **#37** | Light | Light-schedule flexibility: gradual night-phase shift, per-phase photoperiod & phase-duration plan | `S` / `M` | `Low–Medium` | Must honor flowering dark-period guard & `P2` pre-dark purge |
| **P2** | **#39** | Climate | Demand-derived Lung-Room cooling setpoint (pre-cool room further when exhaust is saturated) | `S` / `M` | `Low–Medium` | **Depends on** `CG-01`–`CG-03` (exhaust authority signal) |
| **P3** | **#5 (Stage 1–2)** | Irrigation | Multi-plant irrigation: docs, duplicate-actuator guard & per-zone VWC overrides | `S`–`M` | `Low–Medium` | Standalone without shared master-pump complexity |
| **P3** | **#23** | Sensors | Sensor placement (`canopy` / `upper` / `lower` / `controller_probe` / `monitor_only`) & stratification | `M`–`L` | `Medium` | Short-term doc fix is `UX-03`; pairs with `CG-13`, `#22` |
| **P3** | **#24** | Media | Multiple cameras per growbox (named views, per-camera snapshots, journal, timelapse, AI) | `M`–`L` | `Medium` | Dark-period guard must cover every camera; pairs with `TD-37` |
| **P3** | **#27** | Journal | Editable photos in the journal (caption, star, exclude from timelapse, "add note about photo") | `S`–`M` | `Low` | Builds on existing journal services; pairs with `#24`, `TD-37` |
| **P3** | **#31** | Export | Export climate time series (hourly LTS, day/night split, `climate.csv`, report sparklines) | `S`–`M` | `Low` | **Depends on** `TD-37` (export JSON Schema & versioning) |
| **P3** | **#32** | AI / Journal | Save AI Grow Check results to the journal (one click, optional photo, labeled AI-generated) | `S`–`M` | `Low` | Builds on `#27` & `TD-37`; excludes `ai_check` from future AI prompts |
| **P3** | **#33** | AI | AI Grow Check as a stateless conversation (echo question, follow-ups via `ai_task`) | `M` | `Low–Medium` | Builds on `#32`; never uses HA `conversation.process` (`ADR-8`) |
| **P3** | **#35** | Media / UX | Dedicated Camera card (live view, guard-aware snapshot button, recent photo strip, timelapse) | `M` | `Low–Medium` | Replaces plain `picture-entity`; verify dark-period live-view IR |
| **P3** | **#38** | Climate | Circulation fan control: wind-effect variation (pulse/oscillation), stratification boost, clearer settings | `S` / `M` | `Low–Medium` | Single-probe heat boost is `CG-16`; stratification needs `#23` |
| **P3** | **#20** | i18n | Additional community UI languages via local `locale/<lang>.json` assets + RTL polish | `M` | `Medium` | Per-user WS language already shipped in `v0.10.0` |
| **P3** | **#22 (Stage 2)** | Hardware | Unified device bindings: `device_binding` subentry for cross-device wiring (fan + smart plug) | `M` | `Medium` | `CONFIG_ENTRY_MINOR_VERSION` bump after Stage 1 |
| **P3** | **#21** | UX | Self-explanatory `P0`–`P4` badge (full-stack tooltip with active tier highlighted + Field Guide link) | `S` | `Low` | Pure UI/i18n quick win; `prio_p0..p4` strings already exist |
| **P4** | **#29** | Harvest / UX | Harvest readiness assistant (trichome log, flower-day window, optional end-of-dark harvest slot hint) | `S` / `M` | `Low` | Advisory only; includes Field Guide myth-check on pre-harvest timing |
| **P4** | **#36** | Release / DX | Try-it demo instance (Stage 1 local `make demo` kit; Stage 2 hosted read-only container) | `S` / `M`–`L` | `Low` / `Medium` | Reuses `tools/demo_config` + `capture_screenshots.py` seeding |
| **P4** | **#5 (Stage 3)** | Irrigation | Multi-plant irrigation: shared `master_pump` & sequential zone queue | `L` | `High` | Post-`v1.0`; requires dedicated `P0` flood-safety plan |
| **P4** | **#8 (Stage 2)** | Climate | Active CO₂ enrichment (`CO2_VALVE`) + KWL throttling & `P0` gas-safety watchdogs | `L` | `High` | Post-`v1.0`; addresses `CG-26`; requires dedicated `P0` plan |
| **P4** | **#3** | Irrigation | Active peristaltic nutrient & pH dosing (`nutrient_reservoir` subentry) | `L` | `High` | Post-`v1.0` (`ADR-3`); requires dedicated `P0` dosing-safety plan |

---

## Open Ideas

### 2. Dynamic Electricity Tariff Entity (`CONF_ELECTRICITY_PRICE_ENTITY`)

- **Priority:** `P1` · **Effort:** `S` · **Risk:** `Medium`
- **Summary:** Allow linking an optional `sensor.*` or `input_number.*` dynamic
  electricity tariff entity (e.g. Tibber, aWATTar, EPEX Spot) in addition to
  the static `electricity_price_per_kwh` fallback.
- **Guardrails:**
  - Requires incremental per-tick cost integration
    (`run_cost += delta_kwh * max(0.0, current_price)`) persisted in
    `StoredGrowboxState` and `LastRunSummary` (`STORAGE_MINOR_VERSION` bump) so
    hourly spot-price changes never retroactively alter historical kWh costs of
    an ongoing grow run.
- **Open questions:**
  - Auto-detect tariff sensors reporting `ct/kWh` / `cent/kWh` and divide by
    `100` *(recommended)*, or require main currency per kWh?

### 3. Active Peristaltic Nutrient & pH Dosing (`nutrient_reservoir` Subentry)

- **Priority:** `P4` · **Effort:** `L` · **Risk:** `High` (`P0` chemical safety)
- **Summary:** Extend `v1.0`'s read-only reservoir EC, pH, and water
  temperature monitoring (`ADR-3`) with active peristaltic acid/base and
  nutrient dosing pumps via a dedicated `nutrient_reservoir` subentry.
- **Guardrails:**
  - Requires a dedicated `P0` dosing-safety plan under `docs/dev/plans/`
    covering guided pump flow-rate calibration (`ml/s`), mandatory mixing
    settle delays between doses, hard per-dose and daily chemical caps, and
    probe-plausibility / staleness lockouts against runaway overdosing.
- **Open questions:**
  - Relative ordering of the three post-`v1.0` `P0` hardware subsystems (`#3`,
    `#5` Stage 3, `#8` Stage 2) — decide after real `v1.0` community feedback.

### 5. Multi-Plant Irrigation: VWC Overrides, Duplicate-Actuator Guard & Shared Master Pump Queue

- **Priority:** `P3` (Stages 1–2) / `P4` (Stage 3) · **Effort:** `S` / `M` /
  `L` · **Risk:** `Low–Medium` → `High` (`P0` flood safety)
- **Summary:** Enhance multi-plant setups sharing one growbox in three
  incremental slices:
  1. **Docs & duplicate-actuator guard (`S`):** Document multi-plant topologies
     (individual mini-pumps vs. shared pump + valves) in
     [docs/IRRIGATION.md](../IRRIGATION.md) and warn in `subentry_flow.py` if
     two zones bind the same `irrigation_actuator`.
  2. **Per-zone custom VWC band overrides (`M`):** Allow optional
     `custom_vwc_low_pct` / `custom_vwc_high_pct` per `irrigation_zone`
     subentry so plants in the same substrate (or probes with differing
     calibrations) can target distinct dryback corridors.
  3. **Shared `master_pump` & sequential zone queue (`L`):** Coordinate one
     shared upstream pump with `N` per-pot solenoid valves so only one valve
     opens at a time (constant dripper pressure) with defined valve-before-pump
     sequencing and shared `P0` flood abort.
- **Guardrails:**
  - Stage 3 requires a dedicated `P0` flood-safety plan under `docs/dev/plans/`
    covering reboot persistence, stuck valves, dry-run wattage checks, and
    `ΔVWC` watchdogs across queued zones.
- **Open questions:**
  - Relative priority of Stage 3 vs. `#3` and `#8` Stage 2 after `v1.0`
    feedback.

### 7. Home Assistant Marketplace Default Repository Submission

- **Priority:** `P1` · **Effort:** `S` · **Risk:** `Low`
- **Summary:** After multi-week live hardware burn-in and tagging `v1.0.0`,
  submit `manndreas/kraut-control` to the official Home Assistant Marketplace
  default catalog so newcomers can install KrautControl without adding a custom
  repository URL.
- **Open questions:**
  - Keep the submission strictly to the Marketplace Default PR *(recommended:
    cleaner)*, or also add a subtle documentation/sponsor link to
    `options.step.init.description` across supported locales?

### 8. CO₂-Aware KWL Ventilation & Safe Active CO₂ Enrichment

- **Priority:** `P2` (Stage 1) / `P4` (Stage 2) · **Effort:** `S` / `L` ·
  **Risk:** `Low–Medium` → `High` (`P0` gas safety)
- **Summary:** Extend the existing `CONF_CO2_SENSOR` input and prototype
  `ActuatorRole.CO2_VALVE` engine hook (see `CG-26` in
  [TECHNICAL_DEBT.md](./TECHNICAL_DEBT.md)) in two stages:
  1. **CO₂ visibility & KWL fresh-air boost (`S`):** Surface tent `co2_ppm` in
     diagnostics/dashboard when configured and let the Lung-Room arbiter gently
     boost `room_ventilation` (KWL) under `P3` when lights-on canopy CO₂ drops
     below ambient (preventing photosynthetic depletion in unoccupied sealed
     rooms) — respecting `P1` mold rules and comfort temperature guardrails —
     plus opt-in high-CO₂ fresh-air purge for occupied living spaces.
  2. **Active CO₂ enrichment + KWL throttling (`L`):** Wire an optional
     `CO2_VALVE` actuator into config/options/adapters and coordinate it with
     the Lung Room by throttling `room_ventilation` during active enrichment
     (mirroring `throttle_ventilation` for humidifiers) while pausing dosing
     during high exhaust, dark periods, open doors, or tending.
- **Guardrails:**
  - Never intentionally throttle KWL in occupied living rooms *without* an
    active CO₂ system just to trap human-exhaled CO₂ (conflicts with health,
    comfort, and mold prevention).
  - Stage 2 requires a dedicated `P0` residential gas-safety plan covering
    mandatory fresh (non-stale) CO₂ sensor readings, configurable hard ceiling
    (e.g. `<= 1400–1500 ppm` in living spaces) with forced KWL emergency purge
    on breach, pulse/daily watchdogs against stuck solenoid valves, and strict
    dark-period / door-open lockouts.
- **Open questions:**
  - Stage 1 thresholds: depletion boost below `400 ppm` *(recommended)* and
    opt-in living-space boost above `1200–1400 ppm`?
  - Stage 2: how to distinguish tent-into-room vs. tent-outdoors exhaust?
  - Relative ordering vs. `#3` and `#5` Stage 3 after `v1.0` feedback.

### 20. Additional Community UI Languages via Local `locale/<lang>.json` Assets

- **Priority:** `P3` · **Effort:** `M` · **Risk:** `Medium`
- **Current state:** Per-user `hass.locale.language` resolution via the
  dashboard WebSocket and local EN/DE `locale/{en,de}.json` catalogs are
  already implemented (`v0.10.0`).
- **Remaining scope:**
  1. **Local bundled JSON assets:** Serve additional per-language locale JSON
     files locally via `StaticPathConfig` (versioned with
     `?v={_MANIFEST_VERSION}`) so adding languages does not bloat the JS
     bundle.
  2. **On-demand loading & RTL:** Lazy-load only the active browser locale in
     the frontend (fallback to `en`, `dir="rtl"` styling for RTL locales).
  3. **Automated parity checks:** Enforce identical keys, placeholders, and
     terminology across all locale files.
- **Guardrails:**
  - Never fetch translation assets from remote CDNs/GitHub at runtime (100%
    local & offline; `ADR-4`) and do not stuff custom frontend trees into
    Hassfest-validated `strings.json`.
  - Keep the 11 full-length handbook Markdown chapters under `docs/guide/` in
    EN + DE (linking other locales cleanly to EN for deep-dive reading) so
    long-form maintenance stays sustainable.
- **Open questions:**
  - Community locale review workflow and minimum completeness bar before
    shipping a new language.

### 21. Self-Explanatory `P0`–`P4` Badge (Full-Stack Tooltip + Learn-More Link)

- **Priority:** `P3` · **Effort:** `S` · **Risk:** `Low`
- **Problem:** The `P3` badge in the Status, Overview, and Actuators cards only
  shows the *active* tier (`prio_pN`), without explaining that `P0`–`P4` is a
  ranking where lower numbers always win. Actuator rows show the bare code with
  no tooltip at all.
- **Proposal (progressive disclosure):**
  1. **Compact stack in tooltip:** List all five tiers as one line each
     (`P0 Safety`, `P1 Crop & Mold Guard`, `P2 Equipment`, `P3 Optimization`,
     `P4 Comfort & Energy`) with the active tier highlighted and a header such
     as *"Priority 3 of 5 — lower numbers always win"*. Only the active tier
     displays its detailed `prio_pN` sentence underneath (~7 lines total,
     scannable on `360px` mobile).
  2. **Learn-more link:** *"How the priority stack works"* navigating to the
     in-dashboard Field Guide (Ch. 10 / glossary), staying 100% offline.
  3. **Actuators card:** Reuse the same tooltip on every actuator row badge.
- **Plumbing:** Extend `kc-tooltip` (`components/tooltip.ts`) with a rich
  content slot (or dedicated `kc-priority-tip`) preserving hover/focus/tap-
  toggle/`Escape`/outside-tap behavior without triggering parent row clicks.
- **Rejected:** An always-visible 5-step segmented meter on the card (clutter)
  or five long paragraphs per tooltip (unreadable on mobile).
- **Change checklist:** `components/tooltip.ts`, Status/Overview/Actuators
  cards, `locale/{en,de}.json` (`make i18n-sync` + `npm run build`),
  `docs/DASHBOARD.md`, Vitest for highlight & navigation.
- **Open questions:** Target Field Guide Ch. 10 vs. glossary? Include active
  reason inside tooltip (card subtitle already shows it, so likely not)?

### 22. Unified Device Bindings (One Physical Device = One Actuator, Many Entities)

- **Priority:** `P2` (Stage 1) / `P3` (Stage 2) · **Effort:** `M` per stage ·
  **Risk:** `Medium` (touches light power-switch / dark-period guard path)
- **Problem:** Physical devices often expose multiple entities (e.g. AC
  Infinity fan: speed `number`, mode `select`, smart-plug `switch`, power
  `sensor`), whereas KrautControl binds one entity = one actuator:
  - Flat lists like `CONF_CIRCULATION_FANS` create one adapter per entity in
    `adapters/factory.py::build_tent_adapters` (2 fans × 3 entities = 6
    "devices" in Actuators, energy stats, and fault detection).
  - Mode `select` and plug `switch` can be driven independently and fight the
    speed adapter (control-conflict risk).
  - Multi-entity composition exists only ad hoc for light, exhaust, and a few
    power sensors; circulation, heater, and cooler rely solely on same-device
    auto-discovery (which gives up with `>= 2` power sensors and cannot link a
    separate smart plug).
- **Target model:** A pure `DeviceBinding` (`role`, `name`, `control`, optional
  `mode_select`, `power_switch`, `power_sensor`; later `energy_sensor`) and one
  composable adapter builder: `domain adapter(control)` → wrap in UIS mode
  guard if `mode_select` → wrap in generic `SwitchedPowerAdapter` (generalized
  from `SwitchedDimmerAdapter`) if `power_switch` → attach `power_sensor`.
- **Stages:**
  1. **Internal model + same-device auto-grouping (`M`, no config change):**
     Map all existing keys onto `DeviceBinding` (snapshot-identical refactor);
     auto-merge entities selected for the same role sharing an HA `device_id`
     by slot (reusing multi-port heuristics; if ambiguous, keep separate and
     raise a Setup Advisor / Repair hint); add a **duplicate-control guard** so
     an entity consumed as `mode_select` / `power_switch` never spawns a
     standalone actuator.
  2. **Explicit cross-device wiring (`M`, `device_binding` subentry):** For
     entities spanning different HA devices (fan + smart plug, third-party
     power meter), add a *"Device wiring"* subentry enriching the matching
     control entity rather than duplicating it, and harmonize light/exhaust
     advanced sections to the same three-slot shape.
     `CONFIG_ENTRY_MINOR_VERSION` bump + `migration.py` only if keys move.
  3. **Optional long-term (`L`):** Store all actuators uniformly as bindings
     once Stage 2 proves out.
- **Rejected:** Dynamic add-another loops in the setup flow (breaks `<= 3`-step
  setup); requiring HA template fans (loses mode-guard semantics and power
  attribution; workaround only).
- **Change checklist:** `bindings.py`, `flows/` + strings/translations,
  `adapters/{factory,composite}.py`, Actuators card grouping,
  `docs/CONTROLS.md`, `docs/HARDWARE_RECIPES.md`, Setup Advisor tips, grouping
  & duplicate-guard tests.
- **Open questions:** Should a binding create its own HA device or stay
  internal? Power switch behavior on fans (hard off at 0% vs. manual pause
  only)? Should `energy_sensor` (`kWh`) replace per-tick `W` integration where
  available (ties into `#2`)?

### 23. Sensor Placement for Temperature / Humidity Probes

- **Priority:** `P3` · **Effort:** `M`–`L` (3 stages) · **Risk:** `Medium`
  (changes fused inputs to `P0`/`P1` guards; simulator verification required)
- **Problem:** `engine/models.py::SensorPlacement` and `engine/fusion.py`
  already support placement-weighted fusion (`3.0 / 1.0 / 1.5 / 1.0`), but
  `telemetry.py::read_sensor_list` assigns placement by **list order only**
  (first probe = `canopy`, rest = `lower`; `controller_probe` and `ambient` are
  never produced; temp and RH lists are placed independently). See `UX-03` in
  [TECHNICAL_DEBT.md](./TECHNICAL_DEBT.md) for the short-term documentation fix
  and `CG-13` for disagreeing/frozen probe detection.
- **Placement choices:** `canopy`, `upper` (near lamp/exhaust), `lower` (below
  canopy / near substrate), `controller_probe`, `monitor_only` (UI only,
  excluded from control and safety). Retire unused `ambient` (belongs to Lung
  Room).
- **Stages:**
  1. **Config + per-channel engine semantics (`M`):** Dynamic *"Sensor
     placement"* options step grouped per physical HA device (ties into `#22`),
     stored as `sensor_placements: {entity_id: placement}` (defaults to current
     order rule when absent — no migration needed). Per-channel policies:
     - *Control (`P3` Leaf VPD / temp):* canopy-weighted with fallback.
     - *Mold / dew-point (`P1`):* worst-case (max RH, min dew-point spread)
       across `canopy` + `lower` (never less conservative than today).
     - *Thermal dimming / shutoff (`P1`/`P0`):* canopy-based (`upper` fallback
       only when no canopy probe exists; verify against Invariant #3).
     - `monitor_only` excluded from fusion, outlier rejection, and safety.
  2. **UI (`M`):** Climate History card keeps the fused line bold, adds a
     subtle min–max spread band across control probes, and a *"Sensors"* legend
     toggle revealing per-placement lines from HA Recorder history (no new
     persistence); small `"ΔT top ↔ bottom"` chip when `>= 2` placements exist;
     probe list with placement in *Devices & Control* + Setup Advisor hint if
     no canopy probe is configured. Respect `360px` zero-overflow and `UX-01`.
  3. **Stratification intelligence (`S`–`M`):** Detect vertical stratification
     (e.g. `ΔT > 3 °C` or `ΔRH > 10%`) → Setup Advisor tip and optional `P3`
     circulation boost (feeds `#38` Stage 3) + Field Guide placement guide.
- **Change checklist:** `telemetry.py`, `engine/{fusion,models}.py`, options
  flow + strings/translations, `bindings.py`, `schemas.py` → `ws_types.ts`,
  `docs/{PHASES_AND_VPD,SETUP,DASHBOARD}.md`, Field Guide Ch. 3/10, simulator +
  policy tests.
- **Open questions:** Keep global `fusion_strategy` as a control-only override
  or retire it once placements exist? Keep `monitor_only` alerts strictly on
  `curing_container` subentries?

### 24. Multiple Cameras per Growbox

- **Priority:** `P3` · **Effort:** `M`–`L` (3 stages) · **Risk:** `Medium`
  (store schema bump; flowering dark-period guard must cover **every** camera)
- **Current state:** Each growbox supports exactly one optional `tent_camera`
  (`camera.*` / `image.*`). `RunSnapshotRecord` has no camera field, scheduled
  slots deduplicate on `slot_key` alone, `MAX_SNAPSHOTS_PER_RUN = 500` is
  shared, timelapse mixes all snapshots, and `RunJournalEntry.snapshot_path`
  holds a single path.
- **Target model:** Ordered list of named camera views per growbox:
  `{camera_id, label, role?}` (e.g. *Canopy / Overview / Roots / Front*). First
  entry is *primary* (preserves current defaults and migrates existing
  `tent_camera` cleanly).
- **Stages:**
  1. **Config + capture pipeline (`M`):** Repeatable camera list (up to e.g. 4)
     with `CONFIG_ENTRY_MINOR_VERSION` bump + `migration.py`; add `camera_id` /
     `camera_label` to `RunSnapshotRecord` (`STORAGE_MINOR_VERSION` bump),
     dedupe slots on `(camera_id, slot_key)`, include camera slug in filenames,
     apply `MAX_SNAPSHOTS_PER_RUN` **per camera**, capture sequentially behind
     one shared `camera_capture_block_key()` check (with per-camera failure
     cooldown), and build timelapse GIFs & ZIP folders per camera.
  2. **Journal + UI (`M`):** Support multi-photo journal attachments
     (`snapshot_paths` / attachments tuple with camera labels), camera tabs on
     Camera card (`#35`) and Journal gallery (respecting `360px` and `UX-01`),
     and camera labels in `media_source.py` + WS schemas.
  3. **AI + extras (`S`–`M`):** Allow AI Grow Check to attach up to N views
     (token/size cap, user-selectable *primary only / all*); optional
     per-camera snapshot cadence; Setup Advisor hint for unavailable cameras.
- **Change checklist:** `const.py`, `flows/options*.py`, `bindings.py`,
  `persistence/{store,codec,migration}.py`, `runs/*`, `media_source.py`,
  `frontend/{schemas.py,widgets/*}` + `ws_types.ts`, camera/journal cards,
  `advisors/{ai,setup}.py`, `docs/DASHBOARD.md`, strings/translations, export
  schema (`TD-37`), snapshot tests.
- **Open questions:** Hard cap on cameras per growbox? Global vs. per-camera
  snapshot cadence? Keep `image.*` entities supported alongside `camera.*`?

### 25. "Limited by Your Settings" Transparency

- **Priority:** `P2` · **Effort:** `M` · **Risk:** `Low–Medium` (additive
  engine output + `STORAGE_MINOR_VERSION` bump for counters)
- **Problem:** The engine silently clamps commands to user limits
  (`max_exhaust_pct`, `min_exhaust`, quiet-hours caps, circulation/drying caps,
  light `min_dim_percent`/max, Lung-Room ventilation bounds):
  - User `max_exhaust_pct` currently caps `P0`/`P1` purges too
    (`emergency_thermal_purge`, `mold_guard_purge`) without surfacing that the
    user limit is constraining a safety purge.
  - `quiet_hours_exhaust_cap` and `quiet_hours_circulation_cap` exist in
    `locale/{en,de}.json` but are never emitted by the engine.
  - Setup Advisor cannot distinguish hardware at 100% from hardware held at a
    60% user slider, risking misleading upgrade advice.
- **Proposal:**
  1. **Additive engine metadata:** Attach `limit: LimitInfo | None`
     (`{kind, unconstrained_pct, applied_pct}` with `kind` in
     `{user_max, user_min, quiet_hours, drying_cap, lung_room_cap, light_max,
     light_min_dim}`) to `ActuatorCommand` whenever unconstrained demand
     exceeds applied output by `>= 5 pp`. Wire or remove dead
     `quiet_hours_*_cap` locale keys.
  2. **Relevance filter (no alarm fatigue):** Flag a limit as relevant only
     when it binds **and** the related target is out of band for `~10 min` with
     hysteresis.
  3. **UI & Advisor surfaces:**
     - *Actuators card:* Compact row chip (`"Limited: max 60 %"` with tooltip
       showing unconstrained target and tap opening the relevant `number`
       entity's `more-info`).
     - *Status / Overview cards:* Neutral info chip (*"Limited by your
       settings"*), escalating to **warning tone** if a `P0`/`P1` purge is
       capped.
     - *Setup Advisor:* Track `user_capped_*_hours` separately from hardware
       saturation (`#28`) to suggest raising the slider before buying hardware.
     - Diagnostic attribute `limited_actuators` on the status sensor (no new
       default entities).
  4. **Docs:** Document in `docs/CONTROLS.md` how min/max bounds interact with
     safety purges.
- **Change checklist:** `engine/{models,climate_plan,arbiter}.py`,
  `persistence/{store,codec}.py`, `frontend/schemas.py` + `ws_types.ts`,
  Actuators/Status/Overview cards, `advisors/setup.py`, `locale/{en,de}.json`,
  `docs/{CONTROLS,DASHBOARD}.md`, engine/advisor tests.
- **Open questions:** Should `P0`/`P1` purges be allowed to exceed a *comfort
  max* while respecting an optional *hardware max* (separate safety-semantics
  decision + simulator run)? Include grow light in the chip (thermal dimming is
  already surfaced separately)?

### 26. Settings Hub — All Configuration in One Searchable, Tiered Place

- **Priority:** `P1` · **Effort:** Stage 0 `S` · Stage 1 `M` · Stage 2 `L` ·
  **Risk:** Stage 0–1 `Low` · Stage 2 `Medium`
- **Problem:** Growbox settings are spread across five UIs with different
  mental models (Config/Reconfigure flow + collapsed advanced sections, Options
  flow menu, 4 Subentry types, 20+ config entities, and dashboard panels/
  services). Single topics like quiet hours or exhaust are split across
  multiple locations (see also `UX-04`).
- **Information architecture:**
  - **All growboxes (global):** Dashboard/sidebar, export, language, shared
    Lung Rooms.
  - **Growbox → topic groups:** *Sensors & placement* (`#23`), *Light &
    photoperiod*, *Exhaust*, *Circulation*, *Climate & Leaf VPD*,
    *Humidity/heat appliances*, *Irrigation zones*, *Camera & timelapse*,
    *Run & journal*, *Quiet hours*, *Safety & alerts*, *Expert*.
  - **Sub-elements:** One block per device/subentry (aligns with `#22`).
  - Only configured capabilities appear (progressive disclosure); unconfigured
    groups collapse to *"Add …"* links.
  - **Row anatomy:** Label, current value + unit, *changed from default*
    marker, tooltip, source badge (*Live control*, *Option*, *Setup*,
    *Sub-device*), effective-state hint (`UX-04`, `#25`), and one edit action
    (inline for entity-backed settings, deep link for flow-backed ones).
  - **Client-side search:** Active locale + English labels/descriptions,
    synonyms (*Abluft/exhaust*, *Nachtruhe/quiet*), entity IDs, config keys,
    plus filter chips (*Changed from default*, *Live controls*, *Expert*) with
    tier breadcrumbs.
- **Stages:**
  - **Stage 0 (`S`):** Settings map table in `docs/CONTROLS.md`, options menu
    regrouping/wording alignment, and a *"Where is …?"* section in the Field
    Guide setup tab.
  - **Stage 1 (`M`, read-only hub):** Declarative backend settings catalog
    served via typed WS (`schemas.py` → `ws_types.ts`) and lazy-loaded
    admin-only `custom:kraut-control-settings-card` (`scope: all | growbox |
    <group>`), with inline editing for entity-backed settings and deep links
    for flows.
  - **Stage 2 (`L`, single source of truth + inline edit):** Generate options
    flow schemas, config-entity descriptions, docs settings map, and hub from
    one catalog; add validated admin-only WS writes for option-backed settings
    reusing flow validators with confirm dialogs for mid-run-risky changes
    (photoperiod, phase targets). Keep hardware re-binding in native
    Reconfigure flow.
  - **Stage 3 (optional):** Per-growbox settings export/import, diff vs.
    defaults, and per-row reset.
- **Guardrails:** Flow validators remain the sole write path; `P0`–`P4` safety
  bounds stay read-only or clamped by `TUNING_BOUNDS`; `360px` zero-overflow;
  HA-native styling per `UI_STYLE_GUIDE.md`; no entities for unconfigured
  capabilities.
- **Open questions:** Replace *Devices & Control* tuning tiles or link to them?
  Accept "open integration entry" as the deep link until Stage 2 inline edit
  ships? How to host the global tier across `1..N` config entries?

### 27. Editable Photos in the Journal (Note, Star, Timelapse Control)

- **Priority:** `P3` · **Effort:** Stage 0 `S` · Stage 1 `M` · Stage 2
  `S`–`M` · **Risk:** `Low` (metadata only; dark-period capture guard
  untouched)
- **Current state:** Journal notes (`RunJournalEntry`) support full add/update/
  delete, while snapshots (`RunSnapshotRecord`) carry no user-editable fields —
  only delete. Commenting on a snapshot requires creating a separate note.
- **Stages:**
  - **Stage 0 (`S`, no schema change):** *"Add note about this photo"* button
    in the lightbox and snapshot timeline prefilling the composer with
    `snapshot_path` (avoiding duplicate display of linked snapshots).
  - **Stage 1 (`M`, photo metadata):** Add `note`, `starred`, and
    `exclude_from_timelapse` to `RunSnapshotRecord` (`STORAGE_MINOR_VERSION`
    bump, active and archived runs), add `update_snapshot` service +
    `JournalSnapshotItem` WS fields, expose controls in lightbox/timeline +
    star filter, skip excluded frames in timelapse builds, and include captions/
    stars in exports (`TD-37`).
  - **Stage 2 (`S`–`M`, optional):** Unify photos as first-class journal
    entries (category `photo`) alongside `#24` (`snapshot_paths`) to avoid
    migrating twice.
- **Rejected:** Image editing/uploading/replacing captured frames (provenance &
  privacy); editable capture timestamps (breaks filenames, slot dedupe, and
  timelapse order).
- **Change checklist:** `persistence/{store,codec,migration}.py`,
  `runs/{journal_service,snapshot_service,export,snapshots}.py`,
  `services/__init__.py` + `services.yaml` + strings/translations/icons,
  `frontend/{schemas.py,widgets/journal.py}` + `ws_types.ts`, journal card,
  `docs/{CONTROLS,DASHBOARD}.md`, migration & timelapse tests.
- **Open questions:** Single `note` caption vs. full categories/tags? Pin
  starred frames in day groups? Do excluded frames still count toward
  `MAX_SNAPSHOTS_PER_RUN`?

### 28. Capacity Diagnostics for All Actuators (Undersized / Oversized)

- **Priority:** `P2` · **Effort:** Stage 1 `M` · Stage 2 `M`–`L` · Stage 3
  `S` · **Risk:** `Low–Medium` (additive counters + `STORAGE_MINOR_VERSION`
  bump; no control changes)
- **Current state:** Saturation diagnostics exist only for humidifiers
  (`humidifier_at_capacity_or_heat_conflict`) and cooling
  (`cooling_at_capacity`). Dehumidifier, heater, exhaust, circulation, and grow
  light only detect *missing* hardware (`add_*`) or have no capacity tracking;
  oversizing / short-cycling is not detected anywhere. See also `CG-25` in
  [TECHNICAL_DEBT.md](./TECHNICAL_DEBT.md) for the Lung-Room rollback bug.
- **Core principle:** Report saturation only when demand persists at maximum
  useful output **and** is not explained by a user cap (`#25`), intake-air
  physics (`can_vent_*` false), mutual `climate_conflict`, or degraded sensors
  (`#23`/`CG-13`), gated by persistence, hysteresis, and the 72 h warmup
  (`SETUP_ADVISOR_WARMUP_HOURS`).
- **Stages:**
  1. **Generalized per-role saturation counters (`M`):** Replace ad hoc
     `saturated_*` fields with `RoleLoadCounters{demand_hours, saturated_hours,
     user_capped_hours, idle_overshoot_hours, cycles}` keyed by `ActuatorRole`:
     - *Dehumidifier / humidifier / heater / cooler / AC:* continuous demand at
       max output (`>= 95%` or on `>= N min`) with non-shrinking error.
     - *Exhaust:* output `>= 95%` of effective cap while error persists and
       intake can help (`can_vent_*`).
     - *Grow light:* unmet closed-loop PPFD at 100% (`light_too_weak`) or heavy
       `P1` thermal dimming (`light_thermally_limited`).
     - *Circulation:* evidence-only via stratification (`#23` Stage 3) or
       persistent RH pocket.
     - New brand-neutral Setup Advisor codes: `dehumidifier_at_capacity`,
       `heater_at_capacity`, `exhaust_at_capacity`, `light_too_weak`,
       `light_thermally_limited`.
  2. **Oversizing detection (`M`–`L`):** Evidence-based (never volume
     formulas), info-level only after `>= 7 days` of data: compressor-guard
     short-cycling (`P2` hits / high cycles per hour), repeated target-band
     overshoot, or exhaust pinned at `min_exhaust` `>= 90%` of lights-on time
     while comfortably in band.
  3. **Live surfacing (`S`):** Per-device `capacity_state` (`ok | at_capacity |
     user_limited | idle_overshoot`) in Actuators WS payload + chip sharing the
     `#25` pattern; optional `device_at_capacity` trigger/condition (no new
     default entities).
- **Change checklist:** `engine/{models,climate_plan,lung_demand,
  tick_status}.py`, `persistence/{store,codec,migration}.py`,
  `advisors/setup.py`, `locale/{en,de}.json`, `frontend/schemas.py` +
  `ws_types.ts`, Actuators card, `docs/DASHBOARD.md`, Field Guide, simulator
  fixtures proving zero false positives on the 24 h reference run.
- **Open questions:** Continuous-runtime threshold for on/off devices without
  level feedback? Should oversizing tips be opt-in? Per-run vs. rolling-window
  counters (rolling reacts faster to hardware swaps)?

### 29. Harvest Readiness Assistant (Trichomes, Flower-Day Window, Harvest Slot)

- **Priority:** `P4` · **Effort:** Stage 0 `S` · Stage 1 `M` · Stage 2 `S` ·
  **Risk:** `Low` (advisory only; never touches lighting or phase control)
- **Scientific assessment of pre-harvest timing:** Harvesting a few hours
  before lights-on is plausible (lower canopy temp, reduced transpiration,
  lower leaf starch) but lacks controlled peer-reviewed kraut studies showing
  measurable quality gains (similar to the 48 h darkness myth in Field Guide
  Ch. 9). It should be treated strictly as an optional low-cost preference,
  never overriding trichome maturity or safe working visibility.
- **Stages:**
  - **Stage 0 — Field Guide (`S`, EN + DE):** Add *"Harvest right before
    lights-on"* to Ch. 9 (*Plausible, unproven*) and a practical Ch. 8 note on
    using a green/low-intensity headlamp during guarded dark periods (the
    in-app inspection light stays blocked per Invariant #4).
  - **Stage 1 — Readiness section (`M`):** Advisory late-flower section in the
    Run card / Journal subview: flower-day reference window (genetics/recipe +
    optional `expected_harvest_day` in run metadata), structured trichome log
    (`clear % / cloudy % / amber %` + optional macro photo linking to `#27`)
    with trend estimate, and a pre-harvest checklist leading into *"Start
    Drying"* (`60/60`).
  - **Stage 2 — Optional harvest slot hint (`S`):** Opt-in run setting (`any
    time` default / `end of dark period`) showing a photoperiod-derived slot
    hint and optional one-shot `harvest_slot_open` trigger when marked ready.
- **Rejected:** Automatic "ready to harvest" decisions or phase switches;
  forced pre-harvest dark windows; any grow-light control around harvest.
- **Change checklist:** `docs/guide/{en,de}/08-*.md` + `09-*.md` (strict EN/DE
  parity, `Ca…is` citation rule), `locale/{en,de}.json`, `locale/field_guide/*`,
  run metadata & journal services, `persistence/*` if structured,
  `frontend/schemas.py` + `ws_types.ts`, Run/Journal cards, `docs/DASHBOARD.md`,
  DST-safe photoperiod tests.
- **Open questions:** Genetics-level typical windows vs. per-cultivar free
  entry? Check drying-space readiness in the hint? Dedicated `trichome_check`
  category vs. structured note?

### 30. Live Action Hints for Manual Interventions ("Open the Window", …)

- **Priority:** `P2` · **Effort:** Stage 1 `M` · Stage 2 `S`–`M` · Stage 3
  `S` · **Risk:** `Low` (advisory only; additive WS fields)
- **Current state:** Setup Advisor emits long-term hardware upgrade advice
  after 72 h, and window contacts only *suppress* room requests — nothing
  suggests live manual actions even though the engine already computes
  `VentilationFeasibility` (room + outdoor), `_ClimateNeeds`, window state,
  filter wear, and (`#25`/`#28`) user-limited / at-capacity flags.
- **Concept:** Pure clock-free `engine/action_hints.py::compute_action_hints`
  returning `tuple[ActionHint, ...]` (`code`, `severity`, `target`, `since`,
  expected benefit). Fires only when: (1) demand persists with hysteresis,
  (2) automation cannot fix it, (3) manual action improves the error sign, and
  (4) preconditions are observed (sensor present, sensors healthy).
- **Initial hint catalog:**
  - `open_window_cool` / `open_window_dry` / `close_window_heat` (outdoor
    weather + window state)
  - `refill_or_empty_appliance` (exposed tank/bucket state)
  - `check_filter` (`carbon_filter_wear_hours` threshold)
  - `raise_light` (persistent `P1` thermal dimming with saturated cooling)
  - `water_manually` (monitor-only/locked-out irrigation zone below dryback)
  - `open_tent_door_brief` (opt-in, low priority; strictly suppressed during
    guarded flowering dark periods)
- **Stages:**
  1. **Engine + surfaces (`M`):** `TickResult.action_hints`, cooldown/dismiss
     state in `PersistentCounters` (`STORAGE_MINOR_VERSION` bump), compact
     Status/Overview chip (`top hint + N`, zero layout shift per `UX-01`,
     Snooze/Dismiss), status attribute `action_hints`, native
     `action_hint_active` trigger/condition (`AUTOMATION_SPECS`), optional
     blueprint support, and debounced Activity Log entries.
  2. **Outdoor & window physics (`S`–`M`):** Expected-benefit estimates from
     psychrometrics when `outdoor_weather_entity` is configured; conditional
     phrasing without window contacts; respect Lung-Room quiet hours unless
     urgent.
  3. **Effectiveness feedback (`S`, optional):** Track whether the error
     improved within `~30 min` and suppress ineffective hints; surface counts
     in Setup Advisor.
- **Guardrails:** Never actuate on a hint; supplement (never replace) `P0`/`P1`
  alerts; suppress during warmup, degraded fusion (`#23`/`CG-13`), or guarded
  flowering dark periods (Invariant #4); cap visible hints to `<= 1` + counter;
  no default push notifications.
- **Change checklist:** `engine/{models,action_hints,controller,
  lung_demand}.py`, `persistence/*`, `coordinator/tick.py`, `sensor.py`,
  `frontend/schemas.py` → `ws_types.ts`, Status/Overview cards,
  `automation.py` + `triggers.yaml`/`conditions.yaml`, blueprint,
  `locale/{en,de}.json`, `docs/{AUTOMATION_EXAMPLES,DASHBOARD,CONTROLS}.md`,
  simulator tests proving zero flapping.
- **Open questions:** Per-category enable toggles? Ask once during setup
  whether a window/door can be opened? Persist dismissals across restarts or
  per day?

### 31. Climate Time Series in the Export (Hourly, Day/Night, CSV)

- **Priority:** `P3` · **Effort:** `S`–`M` · **Risk:** `Low` (export-only;
  coordinate with `TD-37` schema/versioning)
- **Current state (`runs/export.py`):** Exports include daily Long-Term
  Statistics (`mean/min/max/change`) in JSON (Markdown shows only run-wide
  min/mean/max), point samples on journal/photo entries, and phase timelines —
  no intraday day/night curve.
- **Why hourly LTS fits well:** HA retains hourly LTS indefinitely (raw state
  history purges after ~10 days). A 100-day run × 10 metrics is ~24k rows
  (`~1–2 MB` JSON, `~0.5 MB` CSV).
- **Stages:**
  1. **Hourly series (`S`):** Add `statistics_resolution: "day" | "hour"`
     (default `day`; opt-in or ZIP toggle *"Include hourly climate data"*)
     adding `statistics.<metric>.hourly: [{t, min, mean, max}]` in UTC.
  2. **Day/night split (`S`):** Per-day lights-on vs. lights-off stats derived
     from hourly LTS + recorded photoperiod (`phase_history` +
     `lights_on_time`, DST-safe).
  3. **CSV + report charts (`M`):** Include `climate.csv` in ZIP bundles and
     offline-rendered SVG/PNG sparklines (or daily summary table) in Markdown
     reports; optionally pass recent hourly series to AI Grow Check within
     allowlist/size caps.
  4. **Honest coverage metadata:** Report `statistics_available`,
     `statistics_source` (`recorder_lts`), `resolution`, per-metric
     `coverage_pct`, and an explicit warning when Recorder excludes sensors.
- **Change checklist:** `runs/export.py`, `frontend/export_zip_view.py`,
  `services/__init__.py` + `services.yaml` + strings/translations, journal
  export drawer, `docs/EXPORT_FORMAT.md` (`TD-37`), `docs/DASHBOARD.md`, DST &
  empty-recorder tests.
- **Open questions:** Hourly on by default in ZIP or opt-in? Keep LTS as the
  single source of truth (no raw 10-day state history mix)? Put day/night
  splitting in pure `engine/` or export helpers?

### 32. Save AI Grow Check Results to the Journal

- **Priority:** `P3` · **Effort:** Stage 1 `S` · Stage 2 `M` · Stage 3 `S` ·
  **Risk:** `Low` (privacy & feedback-loop guardrails below)
- **Problem:** `analyze_growbox` output in the Field Guide AI tab is ephemeral
  (*Copy* / *Clear* only) and lost on tab close, preventing growers from
  tracking past AI observations alongside run phases and climate snapshots.
- **Stages:**
  1. **Save to journal (`S`):** Add a *"Save to journal"* button creating an
     entry with a new `ai_check` category (`JOURNAL_CATEGORIES`, icon, filter
     chip), rendered via `renderSafeMarkdownHtml`, clearly badged as
     **AI-generated** (`source: "ai"`) with collapsed provenance
     (`ai_task_entity`, language, focus, `included_sections`,
     `camera_attached`). Handle length beyond `MAX_JOURNAL_TEXT_LENGTH = 1000`
     (either higher bounded cap for `ai_check` or summary + expandable body).
  2. **Optional photos (`M`):** Checkbox *"Save photos with the entry"*.
     Tent camera frames go through the dark-period-guarded snapshot pipeline
     (`async_capture_run_snapshot`, Invariant #4). User-uploaded photos
     currently promise immediate deletion after analysis — persisting them
     requires an explicit per-upload opt-in (*"keep a copy in the journal"*),
     storing resized JPEGs in the run snapshot folder. Ties into `#24`/`#27`.
  3. **Review loop (`S`, optional):** Show *"Last saved analysis: N days ago"*
     link in the AI tab and allow attaching a follow-up user note.
- **Guardrails:**
  - **No AI feedback loop:** Exclude `ai_check` journal entries from
    `AI_SECTION_JOURNAL` in `build_ai_export_view` by default (explicit opt-in
    only) so the model never re-ingests its own output as observed facts.
  - Always explicit user-clicked save (never automatic); cap AI entries per run
    (e.g. 20); mark AI blocks clearly in Markdown/JSON exports (`TD-37`).
- **Change checklist:** `const.py`, `runs/{journal,journal_service}.py`,
  `persistence/{store,codec}.py` (`STORAGE_MINOR_VERSION` if provenance fields
  added), `services/ai.py`, `advisors/ai.py` (allowlist), `frontend/schemas.py`
  → `ws_types.ts`, `ai_check.ts`, journal card, `locale/{en,de}.json`,
  strings/translations/icons, `docs/{CONTROLS,DASHBOARD}.md`, Field Guide,
  security/XSS/allowlist/guard tests.
- **Open questions:** Raise cap for `ai_check` vs. add a separate `body` field
  (also useful for `#29`)? Save verbatim only or with a 1-line title?

### 33. AI Grow Check as a Conversation (Echoed Question + Follow-Ups)

- **Priority:** `P3` · **Effort:** Stage 1 `S` · Stage 2 `M` · Stage 3 `S` ·
  **Risk:** `Low–Medium` (token cost, prompt-injection surface; stays strictly
  read-only)
- **Current state:** `analyze_growbox` is single-turn over
  `ai_task.generate_data`; the focus prompt is not echoed next to the answer,
  and follow-up questions require starting from scratch.
- **Architecture constraint (`ADR-8`):** Keep `ai_task.generate_data` with
  **stateless history replay** rather than switching to HA's
  `conversation.process` (Assist agents may expose device-control tools,
  breaking KrautControl's read-only AI guarantee).
- **Stages:**
  1. **Echo the question (`S`):** Render user prompt bubble (or *"General
     check"* + metadata chips: included sections, photo count, timestamp) above
     the AI bubble; echo `focus` and `generated_at` in the response.
  2. **Stateless follow-ups (`M`):** Thread UI + composer under the response
     (Enter to send, Cancel while busy, *New chat*, per-bubble *Copy*, 3–4
     static translated follow-up chips, `360px` & `UX-01` safe). Extend
     `analyze_growbox` with optional validated `history` (max 6 turns,
     per-message + total character caps, whitelisted roles `user|assistant`);
     wrap prior user/assistant turns in `<user_question>` / `<previous_answer>`
     tagged as untrusted data. Freeze turn-1 telemetry context (with optional
     *"Refresh data"* toggle); attach photos on turn 1 only (explicit new
     camera capture stays dark-period-guarded). Conversation lives in card
     session memory only (nothing persisted).
  3. **Save thread (`S`, with `#32`):** Save full Q/A thread or single answer
     to the journal as `ai_check`.
- **Guardrails:** Visible turn budget (*"3 of 6"*), per-entry rate limit
  (1 in-flight, min 2 s interval), prompt-injection sanitization tests on
  history, and clear cloud-privacy notice next to the composer.
- **Change checklist:** `services/ai.py` + `services.yaml`, `advisors/ai.py`,
  `frontend/schemas.py` → `ws_types.ts`, `field_guide/tabs/ai_check.ts`,
  `locale/{en,de}.json`, strings/translations, `docs/{CONTROLS,DASHBOARD}.md`,
  Field Guide, history/injection/guard tests.
- **Open questions:** Default to frozen context vs. refresh each turn? Is 6
  turns the right cap? Static follow-up chips vs. AI-generated suggestions?

### 34. Phase-Aware Electricity Forecast (Light-Index Scaling & Per-Device History)

- **Priority:** `P1` · **Effort:** Stage 1 `S` · Stage 2/2b `M` · Stage 3 `S` ·
  Stage 4 `M` · **Risk:** `Low` (read model + attributes; Stage 2 needs
  `STORAGE_MINOR_VERSION` bump)
- **Problem:** `project_run_electricity_cost` (`engine/profiles.py`) projects
  `kwh_so_far + avg_daily_kwh * remaining_days` using a flat run-to-date daily
  average. Early in seedling (`35% × 18 h` light index `6.3`) this
  systematically under-forecasts full-run energy (~35% low on default
  profiles); in drying (`0%` light) it over-forecasts. Energy accounting
  (`engine/tick_status.py::_compute_delta_kwh`) currently stores only a single
  total without per-phase or per-device breakdowns.
- **Model:** `kwh_day(phase) = baseline + k * L(phase)` with light index
  `L = intensity% * hours_on / 100` (works without a PPFD sensor; refines with
  PPFD/DLI when configured).
- **Stages:**
  1. **Light-index scaling (`S`, no storage change):** Estimate `baseline` and
     `k` from the current phase (default ~75% light share) and sum remaining
     phases using effective recipe/profile `L` (and a lights-off drying factor
     ~20%). Pure function in `engine/profiles.py`.
  2. **Per-phase & per-device learning (`M`):** Persist per-phase and per-role
     (light, exhaust, circulation, dehum, hum, AC, other) `energy_kwh` in
     `PhaseRecord` and archived `LastRunSummary.phase_history`. Works even for
     manual-dial (non-dimmable) lights behind a power plug because measured
     watts reflect the dial setting. Blend current-run measurements → prior-run
     observations → Stage 1 fallback; also powers a *"where does my power go"*
     breakdown on the Run card.
  3. **Uncertainty band & transparency (`S`):** Expose
     `projected_total_cost_low/high`, `forecast_method`, and per-phase table in
     attributes / Run card while keeping the single central estimate as sensor
     state. Reuse `expected_harvest_day` (`#29`) / phase plan (`#37`) and
     dynamic tariffs (`#2`) when configured.
  4. **Dim-curve calibration (`M`, optional):** Record `(dim %, median W)`
     buckets (`10%` steps, stable `>= 5 min`) when the grow light has a power
     sensor to replace the linear power assumption.
- **Caveats & acceptance:** Skip `unavailable` ticks (never fill 0); keep
  existing total as source of truth; simulator multi-phase runs must show lower
  error than flat projection at day 3, day 30, and day 70 and never drop below
  consumed energy.
- **Change checklist:** `engine/{profiles,tick_status}.py`,
  `coordinator/read_models.py`, `persistence/{store,codec,migration}.py`,
  `sensor.py`, `frontend/schemas.py` → `ws_types.ts`, Run card, `runs/export.py`
  and export schema (`TD-37`), `locale/{en,de}.json`,
  `docs/{CONTROLS,DASHBOARD}.md`, Field Guide.
- **Open questions:** Fixed 75% initial light share vs. learning after first
  completed phase? Include non-light devices only when a total power sensor
  exists?

### 35. Dedicated Camera Card (Live View, Snapshot Button, Photo Strip)

- **Priority:** `P3` · **Effort:** Stage 1 `S` · Stage 2 `M` · Stage 3 `S` ·
  **Risk:** `Low–Medium` (dark-period live-view behavior needs verification)
- **Current state:** Cockpit renders a plain HA `picture-entity`
  (`frontend/dashboard/common.py::_build_camera_card`); the only UI button for
  `capture_snapshot` lives inside the journal composer, so users cannot snap a
  photo or inspect recent frames from the Cockpit.
- **Proposal (`custom:kraut-control-camera-card`, lazy chunk, capability-gated):**
  1. **Snapshot + status (`S`):** Live view + overlay toolbar (*Snapshot*
     calling `capture_snapshot` with `can_capture_snapshot_now` guard, honest
     dark-period tooltip, 5 s cooldown, toast *"Open in journal"*, and
     *Fullscreen/more-info*) plus header chip (`Day 34 · Early flower`, last
     photo time, `"142 / 500 photos"`).
  2. **Photo strip + journal link (`M`):** Lazy-loaded strip of last ~6
     snapshots (no layout shift per `UX-01`), lightbox on tap, *"Add note"*
     (`#27` Stage 0), *Star*, *Timelapse* play (`UX-06`), and optional one-tap
     *"Snapshot + note"*.
  3. **Multi-camera & extras (`S`):** Camera tabs (`#24`), today vs. 7-day
     compare, auto-pause live stream when tab hidden.
- **Dark-period live-view check:** Verify on real hardware whether viewing a
  camera stream wakes IR LEDs. If yes, pause frame polling while
  `camera_capture_block_key()` is set and show the last snapshot with a paused
  overlay (allow explicit *"Show live view anyway"* only in non-flowering
  phases; never weaken guarded flowering dark periods or the server-side
  snapshot block).
- **Change checklist:** `frontend/src/cards/camera/*`, `meta.ts`,
  `frontend/dashboard/{common,sections_climate}.py`,
  `frontend/widgets/*` + `schemas.py` → `ws_types.ts`, `locale/{en,de}.json`,
  `docs/DASHBOARD.md`, screenshots (`TD-36`), Vitest + browser tests.
- **Open questions:** Also expose *Snapshot* as a native `button` entity for
  automations? Show whole-run vs. last-24h frames in the strip?

### 36. Try-It Demo Instance for Interested Users

- **Priority:** `P4` · **Effort:** Stage 1 `S` · Stage 2 `M` · Stage 3 `L` ·
  **Risk:** Stage 1 `Low` · Stage 2–3 `Medium` (public hosting & upkeep)
- **Current state:** `tools/capture_screenshots.py` (~1,500 lines) already
  boots real pinned HA (`tools/demo_config/`), completes onboarding, creates
  two growboxes, Lung Room, irrigation zone, and curing jars, and seeds journal
  and 24 h Recorder history — ~70% of a demo exists, wired only for fixed-clock
  screenshots.
- **Stages:**
  1. **Local demo kit (`S`):** Extract shared seeding into `tools/demo.py`
     (`make demo`) that keeps HA running on a live clock with a lightweight
     `simulate_climate` loop driving mock sensors so the dashboard visibly
     reacts; optional Dockerfile/compose + README quickstart.
  2. **Hosted read-only demo (`M`):** Containerized HA behind a reverse proxy
     with an unauthenticated non-admin trusted-network viewer (no config flows,
     no outgoing network/AI/cameras, rate-limited, auto-reset every N hours).
  3. **Ephemeral public sandbox (`L`, optional):** Per-visitor instances
     (likely unnecessary if Stage 2 + short walkthrough video/GIF or GitHub
     Codespaces suffices).
- **Guardrails:** Zero secrets, isolated container, keep HA version pinned with
  `TD-36`, never weaken flowering dark-period guard to make the demo "livelier".
- **Change checklist:** `tools/demo.py` + shared seeding module, `Makefile`,
  `README.md`, `docs/dev/DEVELOPER.md`, optional `Dockerfile`/compose.
- **Open questions:** Docker-only or venv too? Hosting/ops ownership for Stage
  2? Live physics loop vs. deterministic recorded sensor replay?

### 37. Light-Schedule Flexibility (Gradual Night Shift & Phase-Duration Plan)

- **Priority:** `P2` · **Effort:** Stage 1 `S` · Stage 2 `M` · Stage 3 `M` ·
  **Risk:** Stage 1 `Low` · Stage 2 `Medium` (interacts with flowering dark
  guard, camera guard, `P2` pre-dark purge, and ramps)
- **Current state:** `lights_on_time` can only be moved via an immediate hard
  cut in Reconfigure; changing photoperiod length requires an Autoflower option
  or a custom `phase_recipe` subentry; phase durations exist only as internal
  forecast tables (`_PHOTOPERIOD_REMAINING_DAYS` / `_AUTOFLOWER_REMAINING_DAYS`).
- **Stages:**
  1. **Discoverability (`S`):** Field Guide section on shifting light cycles &
     photoperiods + form hints in Reconfigure and Recipe flows warning that
     changes apply immediately and can disturb a flowering dark period.
  2. **Gradual schedule shift (`M`):** Service/option
     `shift_lights_on_time(target, max_minutes_per_day)` storing a pending
     target and stepping effective `lights_on_time` daily through the existing
     guard logic (in flowering, dark-period length must never shrink — shift
     both edges together). Read-only status `"shifting: 06:00 → 08:00, day 3/8"`.
  3. **Phase plan with durations (`M`):** Editable per-phase target days
     (prefilled from typical tables) shown as a Run-card timeline with optional
     reminder when a phase's planned length ends. **No automatic phase
     switching** (remains manual or explicitly confirmed). Feeds `#34`
     (forecast) and `#29` (harvest window).
- **Change checklist:** `flows/{helpers,subentry_schemas}.py`,
  `coordinator/config.py`, pure `engine/` photoperiod helper, `services.yaml` +
  `services/`, `persistence/*` (`STORAGE_MINOR_VERSION`), Run card,
  `locale/{en,de}.json`, `docs/CONTROLS.md`, Field Guide, DST/midnight/guard
  tests.
- **Open questions:** Default daily shift limit (15, 30, or 60 min)? Allow
  shifts crossing midnight? Per-run plan only or reusable template per genetics?

### 38. Circulation Fan: Wind-Effect Variation & Stratification-Aware Control

- **Priority:** `P3` · **Effort:** Stage 1 `S` · Stage 2 `M` · Stage 3 `M` ·
  **Risk:** `Low` → `Medium` (touches mold-defense airflow; never weaken `P1`
  or `20%` floor)
- **Current state (`engine/climate_plan.py::_compute_circulation_commands`):**
  Circulation reacts only to RH (`min` baseline, `max` on RH spike `> target +
  3%` or `P1` mold risk, `drying_circulation_pct` during drying, quiet-hours
  cap). No temperature reaction (single-probe heat boost is tracked as `CG-16`),
  no wind-effect variation, and no dark-period differentiation.
- **Stages:**
  1. **Explain & expose (`S`):** Document the 3-level circulation logic in
     `docs/CONTROLS.md` & Field Guide; surface active reason + active cap
     (`#25`) in the Actuators card.
  2. **Wind effect (`M`):** Optional `breeze_variation` (`P3` only): gentle
     sinusoidal/random variation around baseline (`±15%` over `3–10 min`) for
     variable fans, or optional bounded duty cycle for on/off fans — strictly
     respecting write coalescing and minimum step deltas so relays/fans are not
     worn out. `P1` mold boost, drying cap, and `20%` floor unchanged.
  3. **Stratification-aware speed (`M`):** When `#23` supplies canopy vs. lower
     probes, boost circulation on vertical `ΔT`/`ΔRH` before ramping exhaust
     (quieter and cheaper). Stays off without multi-placement probes.
  4. **Optional:** Per-phase circulation baseline (gentle in seedling, stronger
     in flower) instead of one global min/max pair.
- **Change checklist:** `engine/{climate_plan,models}.py`,
  `coordinator/config.py`, `flows/*`, number/switch entities,
  `locale/{en,de}.json`, `docs/CONTROLS.md`, Field Guide, simulator scenarios &
  `P1`/drying/floor invariant tests.
- **Open questions:** Wind effect opt-in by default? Separate dark-period
  circulation setting? Relay wear threshold for duty-cycled on/off fans?

### 39. Demand-Derived Lung-Room Cooling Setpoint

- **Priority:** `P2` · **Effort:** Stage 1 `S` · Stage 2 `M` · **Risk:**
  `Low–Medium` (`P3` assist inside user min/max & room dew-point guards)
- **Prerequisite:** Fix `CG-01`–`CG-03` in
  [TECHNICAL_DEBT.md](./TECHNICAL_DEBT.md) first (today `cooling_saturated`
  checks only temperature gradient, not exhaust saturation, so room cooling is
  never even requested while the room is cooler than the tent).
- **Problem:** Once room cooling *is* requested, `build_lung_room_demand` sends
  a fixed setpoint `clamp(tent_band.low - 1.5 °C, room_min, room_max)`. If the
  room is already at e.g. `21 °C` (below a `22 °C` setpoint) while the tent
  sits at `26 °C` (target `25 °C`) with saturated exhaust, the room cooler stays
  idle even though pre-cooling intake air to `19–20 °C` would close the gap.
- **Stages:**
  1. **Error-driven setpoint (`S`):** While exhaust authority is used up
     (`CG-02`) and tent remains above target for `N min`, step the room cooling
     setpoint down proportionally (`clamp(base - k * tent_err)`, rate-limited
     e.g. `0.5 °C / 10 min`, hard-floored by `lung_room_min_temp_c` and room
     condensation/dew-point margin; `P1` mold ceiling unchanged), releasing
     slowly with hysteresis once the tent returns in band (and stopping when
     error `< 0.3 °C` or exhaust is no longer saturated).
  2. **Gain-aware pre-cooling (`M`):** Estimate room-to-tent thermal gain from
     history to weigh energy cost (`#34`) vs. cooling benefit, respect room
     cooler capacity (`#28`), and surface *"pre-cooling Lung Room (21 → 19 °C)
     to assist tent"* in the Lung Room card.
- **Change checklist:** `engine/{lung_demand,arbiter,models}.py`,
  `tools/simulate_climate.py` (hot tent / saturated exhaust / cool room
  scenario), unit tests (min-temp floor, dew-point margin, hysteresis),
  `locale/{en,de}.json`, `docs/CONTROLS.md`, Field Guide.
- **Open questions:** Max pre-cooling depth below room comfort minimum? Trigger
  only after saturation or also during fast ramp? Clamp against the room
  cooler entity's own `min_temp` attribute in the adapter?
