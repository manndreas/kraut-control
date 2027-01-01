# Implemented Feature Ideas Archive

Archive of completed **KrautControl** feature ideas moved out of
[IDEAS.md](../IDEAS.md) to keep the active backlog focused and readable.
Original idea numbers are preserved so references from
[CHANGELOG.md](../../../CHANGELOG.md) and git history stay traceable.

## Summary

| # | Idea | Effort | Shipped |
| --- | --- | --- | --- |
| **1** | Camera Snapshots & Timelapse GIF in Grow Reports | `M` | `v0.8.0` |
| **4** | Science-Backed "Kraut Growing Field Guide" & In-Dashboard Knowledge Base | `M` | `v0.8.0`–`v0.9.0` |
| **6** | Native Read-Only AI Grow Check Service (`kraut_control.analyze_growbox`) | `M` | `v0.10.0` |
| **9** | Climate Stability Score Polish (Breakdown Attributes, Mold Penalty & Dropout Freeze) | `S` | `v0.10.0` |
| **10** | Live Tent Telemetry & Settings Comparisons Across the Interactive Field Guide | `M` | `v0.10.0` |
| **11** | Field Guide Citation Upgrade (Inline Citations, Verified DOIs & Evidence Gaps) | `M` | `v0.10.0` |
| **12** | Native Home Assistant Activity Log (`logbook.py` + Dashboard Logbook Card) | `M` | `v0.10.0` |
| **13** | Dedicated Bilingual Glossary (`docs/guide/{en,de}/glossary` + In-Card Search) | `S` | `v0.10.0` |
| **14** | Dedicated Lung Room Dashboard Tab & Live Room / KWL Tuning Controls | `M` | `v0.10.0` |
| **15** | Additional Field Guide Calculators (Night-Spike / Air-Exchange `g/m³`, EC/PPM & RO-Mix) | `S` | `v0.10.0` |
| **16** | Expand Field Guide Diagnostics Triage (Common Indoor Cases & Confusion Pairs) | `S` | `v0.10.0` |
| **17** | Schematic SVG Symptom Illustrations for Field Guide Diagnostics | `M` | `v0.10.0` |
| **18** | Setup Capabilities Overview & Data-Driven Hardware Recommendations | `M` | `v0.10.0` |
| **19** | Declutter OptionsFlow (Dedicated Camera Menu Item & Collapsible Sections) | `S` | `v0.10.0` |
| **21** | Self-Explanatory `P0`–`P4` Badge (Full-Stack Tooltip + Field Guide Ch. 10 Link) | `S` | `v0.14.0` |
| **22** | Unified Device Bindings (Model, Auto-Grouping, Cross-Device Wiring & Canonical `device_bindings` Storage) | `M`–`L` | `v0.14.0` |
| **23** | Sensor Placement, Per-Channel Safety Fusion & Vertical Stratification | `M`–`L` | `v0.14.0` |
| **24** | Multiple Cameras per Growbox (Named Views, Per-Camera Snapshots, Timelapse, Journal & AI) | `M`–`L` | `v0.14.0` |
| **25** | "Limited by Your Settings" Transparency (`LimitInfo`, UI Chips & Setup Advisor) | `M` | `v0.14.0` |
| **26** | Settings Hub — All Configuration in One Searchable, Tiered Place | `M`–`L` | `v0.14.0` |
| **27** | Editable Photos in the Journal (Caption, Star, Timelapse Exclusion & Multi-Photo Linking) | `S`–`M` | `v0.14.0` |
| **28** | Capacity Diagnostics for All Actuators (Undersized & Oversized) | `M`–`L` | `v0.14.0` |
| **29** | Harvest Readiness Assistant (Trichomes, Flower-Day Window, One-Shot Harvest Slot) | `S`–`M` | `v0.14.0` |
| **30** | Live Action Hints for Manual Interventions ("Open the Window", …) | `M` | `v0.14.0` |
| **31** | Climate Time Series in the Export (Hourly LTS, Day/Night Split, `climate.csv`, Sparklines) | `S`–`M` | `v0.14.0` |
| **32** | Save AI Grow Check Results to the Journal | `S`–`M` | `v0.14.0` |
| **33** | AI Grow Check as a Conversation (Echoed Question + Follow-Ups) | `M` | `v0.14.0` |
| **34** | Phase-Aware Electricity Forecast (Light-Index Scaling, Role Breakdown & Dim-Curve Calibration) | `M` | `v0.14.0` |
| **35** | Dedicated Camera Card (Live View, Dark-Period Guard, Snapshot Button, Recent Strip & Compare) | `M` | `v0.14.0` |
| **37** | Light-Schedule Flexibility (Gradual Night Shift & Phase-Duration Plan) | `M` | `v0.14.0` |
| **38** | Circulation Fan: Wind-Effect Variation & Stratification-Aware Control | `S`–`M` | `v0.14.0` |
| **39** | Demand-Derived & Gain-Aware Lung-Room Cooling Setpoint | `M` | `v0.14.0` |
| **47** | Release Checklist & Runbook for Maintainers and Agents (`docs/dev/RELEASING.md`) | `S` | `Unreleased` (PR `#128`) |
| **63** | "Report a Problem" Button with a Redacted Prefilled GitHub Issue | `S` | `Unreleased` (PR `#119`) |
| **40** | Read-Only Hardware Wiring Overview in the Settings Hub | `S` | `Unreleased` (PRs `#137`, `#144`) |
| **43** | Subtle Motion Polish & Shared Motion Tokens | `S` | `Unreleased` (PRs `#138`, `#141`–`#146`) |
| **44** | Run & Journal Section Content Indent *(Declined)* | `S` | `Declined` (`TD-48` / PR `#145`) |
| **45** | Merge Identical Healthy Actuator Pills in Cockpit Status Card | `S` | `Unreleased` (PR `#142`) |
| **48** | Inline Genetics Type Editing in the Settings Hub | `S` | `Unreleased` (PRs `#137`, `#144`) |
| **49** | Journal Entry Inline `timestamp · climate` Row | `S` | `Unreleased` (PR `#145`) |
| **52** | Compact Run Header with Count Badges & Larger Grow Name | `S` | `Unreleased` (PR `#145`) |
| **53** | Material 3 Dashboard Redesign Fitting Home Assistant (`ADR-20`, `ADR-21`) | `L` | `Unreleased` (PRs `#135`–`#146`) |
| **54** | Interactive `P0`–`P4` Priority Badge Tooltip Preview (Stage 1) | `S` | `Unreleased` (PR `#138`) |
| **62** | Shared Design Tokens & Headless Lit Controllers (`ADR-19` 3-Tier Boundary) | `M` | `Unreleased` (PRs `#138`, `#148`) |
| **67** | Temperature & Humidity Sensor Calibration Offsets with Guided Salt Test | `S`–`M` | `Unreleased` |
| **66** | Smoke and Heat Detector Coupling (`P0` Fire Shutdown, `ADR-22`) | `M` | `Unreleased` |
| **50** | Journal Entries: One Title and One Content Instead of Note + Extended Note | `M`–`L` | `Unreleased` |
| **59** | Daily Grow Digest Blueprint & Read-Only `kraut_control.get_daily_digest` Service | `S` | `Unreleased` |
| **57** | Calendar Entity for the Run Plan (`Platform.CALENDAR`, `runs/calendar_plan.py`) | `S`–`M` | `Unreleased` |
| **61** | Fit into the Home Assistant Ecosystem (Native Tile Card Features, Assist Intents & Bridge Exposure Guide) | `S`–`M` | `Unreleased` |
| **70** | Weather-Forecast Planning (Heat Waves) | `M` | `Unreleased` |
| **69** | Mother Plants and Clones (Propagation Phase, Mother Mode, Cuttings Log & Lineage) | `M`–`L` | `Unreleased` |
| **73** | Editorial Redesign of Bilingual Field Guide Diagrams & Brand/README Assets | `M` | `Unreleased` |

---

## Archived Ideas

### 1. Camera Snapshots & Timelapse GIF in Grow Reports

- **Status:** `Implemented` (`v0.8.0`)
- **Effort:** `M`
- **Summary:** When a growbox has a linked `tent_camera`, KrautControl can
  automatically capture `1–2` JPEG snapshots per day (strictly during
  `is_lights_on`, never in dark periods) plus on-demand captures via
  `kraut_control.capture_snapshot`, save them under
  `config/kraut_control_exports/snapshots/<growbox>/<run_id>/`, compile an
  animated timelapse `.gif` (`timelapse.gif`), and embed both the timelapse and
  captioned daily photos into exported grow reports (`snapshots.py`,
  `export.py`, `run_lifecycle.py`, `coordinator.py`, `services.py`).
- **Decisions applied:**
  - Snapshot output format is fixed to `.jpg` (EXIF-normalized RGB JPEG via
    Home Assistant Core's built-in Pillow dependency, preserving
    `"requirements": []`).
  - Timelapse output format is animated `.gif` (downscaled to max `640 px`
    wide, requiring at least 2 photos).

### 4. Science-Backed "Kraut Growing Field Guide" & In-Dashboard Knowledge Base

- **Status:** `Implemented` (`v0.8.0`, reviewed in `v0.8.1`, expanded to 11
  chapters & active tent override callouts in `v0.9.0`)
- **Effort:** `M`
- **Summary:** Shipped as an 11-chapter (`00–10`) bilingual (**EN / DE**)
  handbook under [docs/guide/](../../guide/README.md) paired with profile-synced
  phase tips, active tent override callouts, a streamlined dashboard tab
  (`frontend/field_guide.py`), and the interactive
  `custom:kraut-control-field-guide-card` (leaf/pest triage and live PPFD/DLI &
  Leaf-VPD calculators).

### 6. Native Read-Only AI Grow Check Service (`kraut_control.analyze_growbox`)

- **Status:** `Implemented` (`v0.10.0`)
- **Effort:** `M`
- **Summary:** Exposed a strictly opt-in, read-only `kraut_control.analyze_growbox`
  service action (`SupportsResponse.OPTIONAL`, `ai_task` in `after_dependencies`)
  and a capability-gated trigger (with optional one-line focus prompt in the
  Field Guide *Diagnostics* tab) shown **only** when the user explicitly links
  an `ai_task.*` entity — with dark-period camera lockouts and no custom chat UI.

### 9. Climate Stability Score Polish (Breakdown Attributes, Mold Penalty & Dropout Freeze)

- **Status:** `Implemented` (`v0.10.0`)
- **Effort:** `S`
- **Summary:** Kept `stability_score` as the single `0–100%` climate-optimality
  sensor and added diagnostic breakdown attributes (`instant_score`,
  `run_average_score`, `temp_penalty`, `vpd_penalty`, `limiting_factor`),
  mold/ceiling penalties (`condensation_risk` / `effective_max_rh_pct`), and
  EMA freeze on sensor dropouts (`grow_metrics is None`).

### 10. Live Tent Telemetry & Settings Comparisons Across the Interactive Field Guide

- **Status:** `Implemented` (`v0.10.0`)
- **Effort:** `M`
- **Summary:** Upgraded `custom:kraut-control-field-guide-card` from a single
  static `first_entry` snapshot to live `hass.states`-backed comparisons across
  all growboxes with a compact tent selector, *Actual vs. Optimal* bars in
  *Targets*, symptom-matched live readings in *Diagnostics*, and active-phase
  target evaluation in *Calculators* using targeted DOM updates.

### 11. Field Guide Citation Upgrade (Inline Citations, Verified DOIs & Evidence Gaps)

- **Status:** `Implemented` (`v0.10.0`)
- **Effort:** `M`
- **Summary:** Upgraded all 11 bilingual chapters under
  [docs/guide/](../../guide/README.md) with inline `(Author, Year)` citations,
  Crossref-verified clickable `https://doi.org/...` links, closed citation gaps
  in Chapters `01`, `04`, `05`, `07`, and `08`, and explicit evidence-level
  labels in Chapter `09`.

### 12. Native Home Assistant Activity Log (`logbook.py` + Dashboard Logbook Card)

- **Status:** `Implemented` (`v0.10.0`)
- **Effort:** `M`
- **Summary:** Added compact `kraut_control_activity` events (strictly filtered
  on dispatched commands with continuous-actuator debouncing), a native
  `logbook.py` (`async_describe_events`) platform with `logbook` in
  `after_dependencies`, and a native Lovelace `type: logbook` card in each
  growbox cockpit.

### 13. Dedicated Bilingual Glossary (`docs/guide/{en,de}/glossary` + In-Card Search)

- **Status:** `Implemented` (`v0.10.0`)
- **Effort:** `S`
- **Summary:** Promoted the 19-item inline README glossary into dedicated
  bilingual glossary pages (`docs/guide/en/glossary.md` &
  `docs/guide/de/glossar.md`) with chapter links, replaced the inline README
  block with a prominent link, and added searchable in-card glossary lookup
  inside the *Handbook* tab of `custom:kraut-control-field-guide-card`.

### 14. Dedicated Lung Room Dashboard Tab & Live Room / KWL Tuning Controls

- **Status:** `Implemented` (`v0.10.0`)
- **Effort:** `M`
- **Summary:** Added a capability-gated, `room_key`-deduplicated **Lung Room(s)**
  dashboard tab with arbiter status, room climate, room actuators, and live
  `EntityCategory.CONFIG` room tuning controls (`min_room_ventilation_pct`,
  `max_room_ventilation_pct`, `max_room_rh_pct`, `min_room_temp_c`,
  `max_room_temp_c`) synced across sibling tents while slimming in-tent Lung
  Room sections and preserving `P1` mold overrides.

### 15. Additional Field Guide Calculators (Night-Spike / Air-Exchange `g/m³`, EC/PPM & RO-Mix)

- **Status:** `Implemented` (`v0.10.0`)
- **Effort:** `S`
- **Summary:** Expanded the *Calculators* tab in
  `custom:kraut-control-field-guide-card` into a clean `2×2` grid by adding the
  **Night-Spike & Air-Exchange (`g/m³`) Calculator**, the **EC ↔ PPM
  (`500`/`640`/`700`) & Tap/RO Water Mix Calculator**, and a reverse
  DLI → PPFD toggle in the light calculator.

### 16. Expand Field Guide Diagnostics Triage (Common Indoor Cases & Confusion Pairs)

- **Status:** `Implemented` (`v0.10.0`)
- **Effort:** `S`
- **Summary:** Expanded interactive symptom triage in
  `custom:kraut-control-field-guide-card` (synced with Chapter `07` EN/DE) to
  `27` high-frequency indoor cases (adding *Pythium*, wind burn, aphids,
  whiteflies, underwatering, pH-fluctuation lockout, hermaphroditism/nanners,
  foxtailing, damping-off, and Sulfur deficiency) plus *"Often confused with"*
  cues on each result.

### 17. Schematic SVG Symptom Illustrations for Field Guide Diagnostics

- **Status:** `Implemented` (`v0.10.0`)
- **Effort:** `M`
- **Summary:** Added a lightweight parametric schematic SVG illustration builder
  for all triage entries and plant zones in
  `custom:kraut-control-field-guide-card` (Light & Dark mode safe) along with
  static SVG exports for handbook Chapters `05` and `07`.

### 18. Setup Capabilities Overview & Data-Driven Hardware Recommendations

- **Status:** `Implemented` (`v0.10.0`)
- **Effort:** `M`
- **Summary:** Added a deterministic per-growbox hardware capability matrix and
  telemetry-backed upgrade advisor (backed by compact unmet-demand counters in
  `PersistentCounters` with warmup filtering, brand-neutral recommendations,
  and a positive *"well covered ✓"* state) surfaced in the Field Guide and
  exported grow reports.

### 19. Declutter OptionsFlow (Dedicated Camera Menu Item & Collapsible Sections)

- **Status:** `Implemented` (`v0.10.0`)
- **Effort:** `S`
- **Summary:** Split **Configure** (`OptionsFlow`) with a dedicated `camera`
  menu step (`6` camera/WebRTC/timelapse fields) and organized `tuning` and
  `auxiliary_sensors` using collapsible `section(...)` blocks while keeping all
  flattened `entry.options` keys 100% backwards-compatible.

### 21. Self-Explanatory `P0`–`P4` Badge (Full-Stack Tooltip + Field Guide Ch. 10 Link)

- **Status:** `Implemented` (`v0.14.0`)
- **Effort:** `S`
- **Summary:** Extended `<kc-tooltip>` with a rich `content` slot and
  introduced `<kc-priority-badge>` across Status, Overview, and Regulated
  Devices cards, displaying a compact 5-tier priority stack (`P0`–`P4`) with the
  active tier highlighted, its detailed explanation, and an offline deep-link
  to Field Guide Handbook Chapter 10.

### 25. "Limited by Your Settings" Transparency (`LimitInfo`, UI Chips & Setup Advisor)

- **Status:** `Implemented` (`v0.14.0`)
- **Effort:** `M`
- **Summary:** Added additive `LimitInfo` metadata (`user_max`, `user_min`,
  `quiet_hours`, `drying_cap`, `lung_room_cap`, `light_max`, `light_min_dim`)
  to constrained exhaust, circulation, grow-light, and Lung-Room KWL commands
  (`>= 5 pp` delta), a `10 min` out-of-band relevance filter with decay
  hysteresis (immediate warning escalation when `max_exhaust_speed` clips a
  `P0`/`P1` safety purge), the `limited_actuators` diagnostic attribute on
  `sensor.<growbox>_status`, compact **Limited** row chips (with 1-tap setting
  `more-info`) on the Regulated Devices card, summary chips on Status and
  Overview cards, and separate `user_capped_*_hours` counters
  (`STORAGE_MINOR_VERSION` 15) so Setup Advisor recommends raising existing
  user limits before buying hardware.

### 28. Capacity Diagnostics for All Actuators (Undersized & Oversized)

- **Status:** `Implemented` (`v0.14.0`, Stages 1–3 + `CG-25`)
- **Effort:** `M`–`L`
- **Summary:** Added pure per-role `RoleLoadCounters`, continuous saturation
  timers (`30 min` for binary appliances, `180 s` at `>= 95%` for feasible
  exhaust, `100%` unmet `PPFD_TARGET` + `P1` thermal dimming for grow lights),
  and 7-day (`>= 168 h`) evidence-based oversizing detection (short-cycling,
  `min_on_cycle_guard` band overshoot, and `>= 90%` min-pinned exhaust) in
  `engine/capacity.py` (`STORAGE_MINOR_VERSION` 16), fixed Lung-Room assist
  shortfall rollback (`CG-25`), expanded Setup Advisor with 5 saturation codes
  and 2 calm `P4` oversizing info hints, added `capacity_diagnostics` on
  `sensor.<growbox>_status`, added a disabled-by-default `actuator_at_capacity`
  binary sensor with `kraut_control.device_at_capacity` trigger/condition, and
  surfaced **At capacity** / **Short-cycling / oversized** chips in
  `custom:kraut-control-actuators-card`.

### 30. Live Action Hints for Manual Interventions ("Open the Window", …)

- **Status:** `Implemented` (`v0.14.0`, Stages 1–3)
- **Effort:** `M`
- **Summary:** Added pure, strictly advisory `engine/action_hints.py`
  (`compute_action_hints`, `apply_irrigation_action_hints`,
  `apply_action_hint_snooze`) covering 8 manual intervention hints
  (`open_window_cool`, `open_window_dry`, `close_window_heat`,
  `refill_or_empty_appliance`, `check_filter`, `raise_light`,
  `water_manually`, and low-priority `open_tent_door_brief`) with `10 min`
  hysteresis (`2 min` for empty-tank), outdoor/room psychrometric
  expected-benefit deltas, conditional phrasing without window contacts,
  Lung-Room quiet-hours respect unless urgent, strict flowering dark-period
  lockout on `open_tent_door_brief`, persisted snooze/dismiss and Stage 3
  `30 min` effectiveness auto-cooldown (`6 h`, `STORAGE_MINOR_VERSION` 17),
  Setup Advisor recurring climate-hint surfacing, `kraut_control/snooze_action_hint`
  WS command, compact Status (with 1-click Snooze/Dismiss) and Overview chips,
  debounced Activity Log events, opt-in disabled-by-default
  `action_hint_active` diagnostic binary sensor with native
  `kraut_control.action_hint_active` trigger/condition, and opt-in
  `include_action_hints` toggle (default `false`) in the Critical Safety
  blueprint.

### 37. Light-Schedule Flexibility (Gradual Night Shift & Phase-Duration Plan)

- **Status:** `Implemented` (`v0.14.0`, Stages 1–3)
- **Effort:** `M`
- **Summary:** Added bilingual EN/DE Field Guide guidance in Chapter 02 and
  immediate-effect form hints in Reconfigure and Phase Recipe flows; added
  pure DST- and midnight-safe gradual `lights_on_time` stepping
  (`engine/photoperiod.py`, `kraut_control.shift_lights_on_time`, default
  `30 min/day`, `STORAGE_MINOR_VERSION` 18) that never shrinks a flowering dark
  period (extending darkness when shifting later, shortening the light phase
  when shifting earlier with aligned `P2` Pre-Dark Purge, ramps, and camera
  dark guards) and syncs completed shifts into `entry.data`; added editable
  per-run phase-duration plans (`kraut_control.set_phase_plan`,
  `keep_phase_plan` on `start_new_run`) wired into `estimate_remaining_run_days`
  and energy forecasts, an interactive Phase Plan timeline & inline editor on
  `custom:kraut-control-run-card` (strictly advisory, never auto-switching),
  active shift status & cancel controls on `custom:kraut-control-light-cycle-card`
  and `custom:kraut-control-run-card`, and an opt-in disabled-by-default
  `phase_plan_due` diagnostic binary sensor with native
  `kraut_control.phase_plan_due` trigger/condition.

### 34. Phase-Aware Electricity Forecast (Light-Index Scaling, Role Breakdown & Dim-Curve Calibration)

- **Status:** `Implemented` (`v0.14.0`, Stages 1–4)
- **Effort:** `M`
- **Summary:** Replaced the flat run-average projection in `engine/profiles.py`
  with phase-aware light-index scaling (`L = intensity% × hours_on / 100`,
  `75%` initial light share, `20%` Drying baseline, honoring custom phase plans
  and autoflower photoperiods), per-role energy accounting (`grow_light`,
  `exhaust_fan`, `circulation_fan`, `dehumidifier`, `humidifier`, `cooler`,
  `heater`, and `other` for shared/standalone sensors, skipping unavailable
  ticks), per-phase `energy_kwh` persistence on `PhaseRecord` and archived
  `LastRunSummary.phase_history` with prior-run blending, and automatic
  10%-step grow-light dim-curve calibration (`>= 5 min` stable operation,
  `STORAGE_MINOR_VERSION` 19). Exposed `projected_total_cost_low/high`,
  `forecast_method`, `phase_breakdown`, and `role_energy_kwh` on
  `sensor.<growbox>_projected_run_electricity_cost`, additive `energy_kwh` and
  `role_energy_kwh` fields in `report.json` (`grow-report.v1.schema.json`), and
  a forecast range plus compact *"Where does my power go?"* stacked role bar on
  `custom:kraut-control-run-card`.

### 39. Demand-Derived & Gain-Aware Lung-Room Cooling Setpoint

- **Status:** `Implemented` (`v0.14.0`, Stage 1 in `v12`, Stage 2 in `v19`)
- **Effort:** `M`
- **Summary:** Added dynamic exhaust-saturation-driven Lung-Room cooling
  setpoint stepping (`engine/lung_demand.py::_compute_dynamic_cool_setpoint`,
  `0.5 °C / 10 min` up to `-4.0 °C`, hard-floored by `lung_room_min_temp_c`,
  `room_dew_point_c + 2.5 °C`, and the `climate.*` entity's `min_temp`), plus
  Stage 2 bounded EMA `room_to_tent_gain` learning (`[0.3, 1.0]`, default
  `0.75`), automatic setpoint-offset freeze when the room cooler is
  `at_capacity` (`#28`) or yields no tent cooling benefit, arbiter pre-cooling
  metadata, and a calm localized *"Pre-cooling Lung Room (… → … °C) to assist
  tent"* status subtitle on `sensor.<room>_room_status` and the Lung Room
  status card with zero new entities.

### 23. Sensor Placement for Temperature / Humidity Probes

- **Status:** `Implemented` (`v0.14.0`, Stages 1–3)
- **Effort:** `M`–`L`
- **Summary:** Added a dynamic **Sensor Placement** options step grouped per
  physical Home Assistant device (`sensor_placements: {entity_id: placement}`
  supporting `canopy`, `upper`, `lower`, `controller_probe`, and
  `monitor_only`; retired unused `ambient`; list-order defaults preserved when
  absent). Upgraded `engine/fusion.py`, `engine/controller.py`,
  `engine/climate_plan.py`, and `coordinator/read_models.py` with per-channel
  semantics (`P3` control keeps `fusion_strategy`, `P1` mold/dew-point always
  uses worst-case across `canopy` + `lower`, `P1`/`P0` thermal protection uses
  `canopy` first with `upper → controller_probe → lower` fallback and
  `sensor_degraded`, and `monitor_only` is strictly excluded from fusion,
  outlier checks, safety, and fault alerts). Added vertical stratification
  detection (`ΔT > 3.0 °C` or `ΔRH > 10.0%`, `STORAGE_MINOR_VERSION` 20) with a
  gentle bounded `P3` circulation mixing boost (`stratification_mixing_boost`),
  Setup Advisor hints (`no_canopy_probe_assigned` and
  `vertical_stratification_detected`), Climate History control-probe spread
  band + *"Sensors"* legend toggle + `ΔT` chip, *Devices & Control* **Climate
  Sensors** placement list, and bilingual Field Guide Ch. 03 & 10 updates.

### 38. Circulation Fan: Wind-Effect Variation & Stratification-Aware Control

- **Status:** `Implemented` (`v0.14.0`, Stages 1–3; optional per-phase
  baselines intentionally omitted to avoid entity bloat)
- **Effort:** `S`–`M`
- **Summary:** Added the opt-in, capability-gated `EntityCategory.CONFIG`
  switch **Canopy breeze variation** (`circulation_breeze_variation`, default
  `off`, created when at least one variable/stepped circulation fan is
  configured and shown in the *Devices & Control* Airflow section) implementing
  a deterministic `P3` sinusoidal gust wave (`±15%`, `6 min` period, quantized
  to `5%` steps) exclusively on variable/stepped fans (`is_binary=False` on
  `ActuatorStateSnapshot` keeps binary `switch.*` fans steady to prevent relay
  wear), strictly bounded by `[effective_min_circ, comfort_max_circ]`
  (`20%` flowering anti-stagnation floor, quiet hours, Drying `25%` lock, and
  immediate yield to boosts/`P1` overrides). Upgraded `P3` vertical
  stratification mixing (`stratification_mixing_boost`) to proportional
  `+15..+30 pp` (`5%` steps) scaling with `ΔT`/`ΔRH` severity and `#25`
  `LimitInfo` reporting, and documented the full circulation hierarchy in
  `docs/CONTROLS.md`, `docs/PHASES_AND_VPD.md`, `docs/dev/ENGINE_OVERVIEW.md`,
  and bilingual Field Guide Chapter 03.

### 26. Settings Hub — All Configuration in One Searchable, Tiered Place

- **Status:** `Implemented` (`v0.14.0`, Stages 0–3)
- **Effort:** `M`–`L`
- **Summary:** Shipped the complete Settings Hub across four layers: (Stage 0)
  15-topic Settings Map in `docs/CONTROLS.md`, aligned EN/DE Options-menu
  wording, and a collapsed searchable Settings Finder in the Field Guide **My
  Setup** tab; (Stage 1) declarative backend catalog (`settings_catalog.py` &
  `frontend/widgets/settings_hub.py`), dedicated top-level **Settings**
  (`settings`) dashboard tab, and lazy-loaded admin-only
  `custom:kraut-control-settings-card` with multi-token/umlaut/synonym search,
  **Changed / Live controls / Expert** filters, live effective-state hints,
  progressive disclosure, and inline controls for all 23
  `EntityCategory.CONFIG` entities; (Stage 2) shared single-source-of-truth
  `SettingValueSpec` & validators reused by `flows/options_schemas.py` and
  enforced via parity tests against `number.py` / `switch.py`, plus strictly
  admin-gated `kraut_control/update_setting` inline editing for all 21 scalar
  `entry.options` with inline confirmation bars for mid-run-risky and
  reloading edits; (Stage 3) one-tap per-row reset-to-default buttons and a
  collapsible per-growbox **Export / Import** drawer (`export_settings` /
  `import_settings`) exporting pure scalar JSON without hardware entity IDs and
  applying validated dry-run diff-previewed imports atomically.

### 24. Multiple Cameras per Growbox

- **Status:** `Implemented` (`v0.14.0`, Slices 7.1a–7.1b)
- **Effort:** `M`–`L`
- **Summary:** Extended growboxes from a single `tent_camera` to up to `4`
  ordered, labeled `camera.*` / `image.*` views (`tent_cameras`, with index 0
  mirrored to `tent_camera` via `CONFIG_ENTRY_MINOR_VERSION = 8` migration in
  `persistence/migration.py`, collapsible *Additional cameras* section in
  **Options → Camera & Timelapse**, and full repair-flow rebinding). Upgraded
  scheduled and manual captures to run sequentially behind one shared
  `camera_capture_block_key()` dark-period guard (Invariant #4 for every
  camera) with per-camera slot deduplication, independent per-camera failure
  cooldowns, a `500`-snapshot retention cap per camera, per-camera timelapse
  GIFs (`timelapse.gif` + `timelapse_<camera_slug>.gif`), per-camera ZIP
  folders, Journal multi-camera filter tabs with per-camera timelapse
  playback (hidden on single-camera tents), AI Grow Check `camera_scope:
  primary | all` (`<= 1.5 MB` combined JPEG budget), compact Settings Hub
  multi-camera display, and Setup Advisor unavailable-camera diagnostics.

### 27. Editable Photos in the Journal (Note, Star, Timelapse Control)

- **Status:** `Implemented` (`v0.14.0`, Slices 7.1a–7.1b)
- **Effort:** `S`–`M`
- **Summary:** Extended `RunSnapshotRecord` (`STORAGE_MINOR_VERSION = 21`) with
  `note` (max `500` chars), `starred`, and `exclude_from_timelapse` (skipped
  during timelapse GIF builds while remaining on disk and in the gallery),
  added `kraut_control.update_snapshot` (supporting active and archived runs
  and rebuilding timelapses on exclusion changes), extended `RunJournalEntry`
  with multi-photo `snapshot_paths` (up to `8` photos, synced with legacy
  `snapshot_path` and partial unlink on `delete_snapshot`), exported metadata
  in `grow-report.v1.schema.json` / Markdown reports, and shipped full Journal
  UI controls: Lightbox **★ Star**, **Exclude from timelapse**, inline **Photo
  caption** editing, one-click **Add note about this photo**, multi-photo
  composer picker & timeline strips, and a **Starred** filter across gallery
  and timeline.

### 35. Dedicated Camera Card (Live View, Snapshot Button, Photo Strip)

- **Status:** `Implemented` (`v0.14.0`, Slice 7.2)
- **Effort:** `M`
- **Summary:** Replaced Cockpit's plain `picture-entity` card with a dedicated,
  code-split, capability-gated `custom:kraut-control-camera-card` powered by
  lightweight `kraut_control/camera_overview` and
  `kraut_control/subscribe_camera_overview` WebSocket commands
  (`frontend/widgets/camera.py`, `frontend/src/cards/camera/*`). Supports live
  and periodic camera preview (using native `<ha-camera-stream>` in `live` mode
  when available and auto-pausing when `document.hidden`), enforces strict
  flowering dark-period protection (pausing live view and showing the latest
  saved snapshot with a protected overlay; non-flowering dark periods offer an
  explicit *Show live view anyway* opt-in while guarded flowering dark periods
  never allow bypassing Invariant #4), adds run-day/phase/photo-count header
  metadata, multi-camera tabs (only when `>= 2` cameras exist), guard-aware
  **Snapshot** button with `5 s` cooldown and toast + Journal link, side-by-side
  **Compare** view (anchored closest to 7 days prior when `>= 5` days exist),
  **Timelapse** playback (`UX-06`), **more-info / fullscreen** shortcut, and a
  lazy-loaded 6-photo recent strip with Lightbox starring and Journal jump.
  Kept snapshot capture on the service action + Cockpit button (no redundant
  native `button` entity).

### 31. Climate Time Series in the Export (Hourly, Day/Night, CSV)

- **Status:** `Implemented` (`v0.14.0`, Slice 7.3)
- **Effort:** `S`–`M`
- **Summary:** Added a pure, DST-safe `engine/climate_series.py` module for
  photoperiod-aware hourly bucket classification (`day` vs. `night` across
  `phase_history`, genetics, autoflower schedules, and custom recipes),
  per-day/run-wide day/night aggregation, honest Recorder coverage computation,
  and zero-dependency Unicode sparklines (`▁▂▃▄▅▆▇█`). Extended
  `async_build_growbox_export`, `kraut_control.export_run_data` (default
  `statistics_resolution: "day"`, opt-in `"hour"`), and the streaming ZIP
  endpoint (`/api/kraut_control/export_zip/...?resolution=hour|day`, defaulting
  to `"hour"` and packing tidy UTF-8 `climate.csv` / `<run_slug>/climate.csv`)
  using Home Assistant Recorder Long-Term Statistics exclusively as single
  source of truth. Added additive v1 contract fields to
  `runs/export_schema.py` → `docs/schemas/grow-report.v1.schema.json`
  (`statistics_source`, `statistics_resolution`, `statistics_warning`,
  `coverage_pct`, `hourly`, `day_night_daily`, `day_night_summary`), Markdown
  sparklines + **Day vs. Night Climate Summary** table + coverage notes, AI
  allowlist stripping of bulky hourly arrays, and an **Include hourly climate
  data & `climate.csv`** toggle in the Grow Journal Export drawer.

### 32. Save AI Grow Check Results to the Journal

- **Status:** `Implemented` (`v0.14.0`, Slice 7.4, Stages 1–3)
- **Effort:** `S`–`M`
- **Summary:** Added the `ai_check` journal category (`JOURNAL_CATEGORIES`,
  `mdi:creation` icon, purple accent, category filter chip), extended
  `RunJournalEntry` (`STORAGE_MINOR_VERSION = 22`) with optional `body` (up to
  `8000` chars) and hashable `AiJournalMetadata` provenance (`source: "ai"`,
  `ai_task_entity`, `language`, `focus`, `included_sections`,
  `camera_attached`, `user_photos_attached`, `turn_count`), enforced a
  `20`-entry per-run cap on `ai_check` entries, and excluded `ai_check` entries
  from `AI_SECTION_JOURNAL` by default to prevent AI feedback loops. Added the
  authenticated `kraut_control/save_ai_check_to_journal` WebSocket supporting
  single-answer or full-thread saves, dark-period-guarded fresh tent-camera
  snapshots (Invariant #4), and explicit opt-in (default OFF) persistence of
  resized user-uploaded photos (`exclude_from_timelapse = true`). Upgraded
  `custom:kraut-control-journal-card` to render **AI-generated** badges,
  expandable XSS-safe Markdown (`frontend/src/markdown.ts`), collapsed
  provenance `<details>`, and body search, surfaced a *"Last saved analysis"*
  banner with Journal shortcut in the Field Guide AI tab, and updated
  `grow-report.v1.schema.json` and Markdown exports (`[AI-generated]`).

### 33. AI Grow Check as a Conversation (Echoed Question + Follow-Ups)

- **Status:** `Implemented` (`v0.14.0`, Slice 7.4, Stages 1–3)
- **Effort:** `M`
- **Summary:** Extended `kraut_control.analyze_growbox` and the Field Guide AI
  tab with stateless multi-turn conversations strictly over
  `ai_task.generate_data` (preserving `ADR-8` read-only AI without HA
  `conversation.process`): echoed user question / **General check** bubbles
  with metadata chips (`focus`, `generated_at`, `language`, `turn_number`,
  `max_turns`), follow-up thread composer (Enter to send, Cancel while busy,
  **New chat**, per-bubble Copy, 4 static bilingual quick-follow-up chips,
  visible `Turn N of 6` budget, cloud-privacy notice, `360px`-safe layout),
  validated `history` replay (max `6` turns, strict `user|assistant` role
  whitelist, per-message and total char caps, untrusted XML wrapper tag
  sanitization), frozen turn-1 telemetry (`context_markdown` / `frozen_context`)
  with an optional **Refresh live data** toggle, turn-1-only default camera
  attachments (dark-period-guarded when re-requested), per-growbox concurrency
  & `2 s` cooldown rate-limiting, and in-memory-only thread state unless
  explicitly saved via `#32`.

### 29. Harvest Readiness Assistant (Trichomes, Flower-Day Window, Harvest Slot)

- **Status:** `Implemented` (`v0.14.0`, Slice 7.5, Stages 0–2)
- **Effort:** `S`–`M`
- **Summary:** Shipped a strictly advisory harvest-readiness workflow (zero
  light control, zero automatic phase switches, strict Invariant #4 dark-period
  protection). Stage 0 added the *"Harvesting right before lights-on"*
  (`Plausible, unproven`) myth-check to Field Guide Ch. 09 and the practical
  dark-period external headlamp note to Ch. 08 (EN + DE). Stage 1 added pure
  clock-free `engine/harvest.py` (genetics-level Photoperiod `56–70` flower-day
  and Autoflower `65–85` total-day windows, optional `expected_harvest_day`
  override, structured `TrichomeReading` + linear maturity trend, and Lung Room
  `60/60` drying-readiness assessment), bumped `STORAGE_MINOR_VERSION` to `23`
  with `trichome_check` journal category + structured split validation, exposed
  additive `expected_harvest_day` and `trichome_reading` in `grow-report.v1`
  JSON & Markdown exports, and rendered the flowering-stage **Harvest
  Readiness** section in `custom:kraut-control-run-card` alongside 3-segment
  trichome readouts and composer/edit inputs in
  `custom:kraut-control-journal-card`. Stage 2 added opt-in
  `harvest_slot_preference` (`any_time` default vs. `end_of_dark_period`) +
  `harvest_ready_marked`, DST-safe `2 h` pre-lights-on advisory slot hints, and
  the disabled-by-default diagnostic `harvest_slot_open` binary sensor,
  trigger, and condition with strict one-shot latching per activation.

### 22. Unified Device Bindings (One Physical Device = One Actuator, Many Entities)

- **Status:** `Implemented` (`v0.14.0`, Stages 1–3; optional `energy_sensor`
  `kWh` field parked alongside `#2`)
- **Effort:** `M`–`L`
- **Summary:** Unified all tent actuators under the declarative `DeviceBinding`
  model (`bindings.py`), generalized `SwitchedPowerAdapter` and
  `ModeGuardedAdapter`, routed adapter creation through
  `resolve_tent_bindings` / `build_adapter_from_binding` with same-device
  auto-grouping and duplicate-control guards, added the internal
  `device_binding` subentry for cross-device wiring overrides, and migrated all
  12 legacy flat tent actuator keys in `entry.data` into canonical
  `entry.data["device_bindings"]` (`CONFIG_ENTRY_MINOR_VERSION = 9`, `ADR-12`)
  while preserving the concise 3-step `ConfigFlow` UI (Invariant #1).

### 63. "Report a Problem" Button with a Redacted Prefilled GitHub Issue

- **Status:** `Implemented` (`Unreleased`, PR `#119`)
- **Effort:** `S`
- **Summary:** Added `issue_report.py` (import-time warmed manifest metadata,
  lazy `system_info` caching, deterministic `Growbox 1..N` / `Room 1..M`
  anonymization, active repairs by `translation_key` only, progressive
  compaction capped at `4096` characters), exposed via the admin-only
  `kraut_control/issue_report` WebSocket command (`IssueReportPayload`) and a
  **Report issue** (`Problem melden`) action button in the Settings Hub header
  opening the validated GitHub issue URL with `noopener,noreferrer`.

### 47. Release Checklist & Runbook for Maintainers and Agents

- **Status:** `Implemented` (`Unreleased`, PR `#128`)
- **Effort:** `S`
- **Summary:** Added [RELEASING.md](../RELEASING.md) documenting the complete
  maintainer and agent release flow (SemVer/manifest policy, `make sync`,
  `make check-full`, `make screenshots`, annual Field Guide source/DOI review,
  live HA deploy smoke check, local offline `python3 -m tools.release_helpers dry-run`,
  release PR & `main` CI verification, `vX.Y.Z` tagging, post-release checks,
  and rollback), paired with pure-stdlib `tools/release_helpers.py` (`TD-42`).

### 40. Read-Only Hardware Wiring Overview in the Settings Hub

- **Status:** `Implemented` (`Unreleased`, PRs `#137`, `#144`; Stage 1 only —
  inline binding editing remains intentionally rejected per `ADR-13`)
- **Effort:** `S`
- **Summary:** Added `frontend/widgets/settings/wiring.py` and the read-only
  `render_wiring.ts` disclosure block in the Settings Hub showing all bound
  actuators, sensors, cameras, and subentry modules with links to Home
  Assistant's native Reconfigure and Subentry flows.

### 43. Subtle Motion Polish & Shared Motion Tokens

- **Status:** `Implemented` (`Unreleased`, PRs `#138`, `#141`–`#146`)
- **Effort:** `S`
- **Summary:** Consolidated shared motion duration and easing tokens
  (`--kc-dur-fast/normal/slow/enter`, `--kc-ease-standard/out`,
  `@keyframes kc-panel-in`) in `styles/tokens.ts`, added smooth target-band and
  bullet-gauge segment transitions across Climate Chart, Irrigation, and
  Curing, and paired every animation/transition with `prefers-reduced-motion`
  overrides (`ADR-20`).

### 44. Run & Journal Card: Align Section Content with the Heading Text

- **Status:** `Declined` (`TD-48` / PR `#145`)
- **Effort:** `S`
- **Summary:** Evaluated during the holistic UX review (`TD-48`) and rejected
  because indenting section content by `22 px` sacrifices ~6 % of usable width
  on narrow `360 px` 1-column cards and cramps full-bleed visuals (phase-plan
  bar, carbon-filter bar, KPI tiles). Visual balance was addressed instead via
  symmetric divider/header rhythm (`UX-31`).

### 45. Merge Identical Healthy Actuator Pills in the Cockpit Status Card

- **Status:** `Implemented` (`Unreleased`, PR `#142`)
- **Effort:** `S`
- **Summary:** Collapsed identical healthy same-role actuator pills in
  `custom:kraut-control-status-card` into compact `N× Role` summary chips while
  automatically splitting any actuator carrying a fault, manual hold, or active
  user limit, and simplified idle appliance pills to calm `"Off"` readouts.

### 48. Inline Genetics Type Editing in the Settings Hub

- **Status:** `Implemented` (`Unreleased`, PRs `#137`, `#144`)
- **Effort:** `S`
- **Summary:** Exposed `genetics_type` as an inline mid-run-confirmed setting
  in the Settings Hub under **Light & photoperiod**, syncing active growbox
  genetics cleanly without requiring a full Reconfigure reload while keeping
  hardware entity binding in native Home Assistant flows (`ADR-13`).

### 49. Journal Entry Inline `timestamp · climate` Row

- **Status:** `Implemented` (`Unreleased`, PR `#145`)
- **Effort:** `S`
- **Summary:** Moved the journal entry timestamp into a unified
  `timestamp · climate` metadata line beneath the entry text (wrapping cleanly
  on narrow widths and matching the lightbox subtitle format), decluttering the
  timeline header row.

### 52. Compact Run Header with Count Badges & Larger Grow Name

- **Status:** `Implemented` (`Unreleased`, PR `#145`)
- **Effort:** `S`
- **Summary:** Upgraded the compact Cockpit Run & Journal card header with a
  prominent card-title-sized grow name and compact tonal entry/photo count
  badges consistent with the other Material 3 card headers.

### 53. Material 3 Dashboard Redesign Fitting Home Assistant

- **Status:** `Implemented` (`Unreleased`, PRs `#135`–`#146`, `ADR-20`, `ADR-21`)
- **Effort:** `L`
- **Summary:** Completed all 6 phases of the Home Assistant-aligned Material 3
  redesign across all 14 custom cards (`tokens.ts`, `cards/chrome.ts`,
  `cards/base_card.ts`, `<kc-tooltip>`, `<kc-priority-badge>`, and all 7 card
  slices), incorporating `K1`–`K5` (`K4` borderless tonal actuator tiles),
  approved `TD-48` IA improvements (`P-01`–`P-12`), and regenerating all 38
  lossless WebP README screenshots.

### 54. Priority Badge Tooltip: Interactive `P0`–`P4` Tier Preview (Stage 1)

- **Status:** `Implemented` (`Unreleased`, PR `#138`, `ADR-21`; optional Stage 2
  per-tier live engine telemetry remains unscheduled)
- **Effort:** `S`
- **Summary:** Made all five `P0`–`P4` rows inside `<kc-priority-badge>`'s
  Top-Layer popover interactive on hover, keyboard focus, and tap, previewing
  each tier's explanation inside a height-stabilized `aria-live="polite"` panel
  paired with section-anchored links to Field Guide Chapter 15 (`UX-32`).

### 62. Shared Design Tokens & Headless Lit Controllers (`ADR-19` 3-Tier Boundary)

- **Status:** `Implemented` (`Unreleased`, PRs `#138`, `#148`, `ADR-19`)
- **Effort:** `M`
- **Summary:** Established the 3-tier repo-local frontend sharing boundary with
  `meltem-ha` (no shared custom-element npm package): integration-prefixed
  custom elements & tokens (`<kc-*>`/`--kc-*`), harmonized pure headless Lit
  controllers (`confirm_action.ts`, `card_width.ts`, `animation_visibility.ts`,
  `interval.ts`, `escape.ts`, `registry.ts`), and a delimited core Material 3
  block in `styles/tokens.ts` verified statically by `css_parity.test.ts`.

### 67. Temperature & Humidity Sensor Calibration Offsets with Guided Salt Test

- **Status:** `Implemented` (`Unreleased`)
- **Effort:** `S`–`M`
- **Summary:** Added pure `calibration.py` helpers (fault-safe `±5.0 °C` /
  `±15.0%` RH bounds preserving out-of-range faults, `365`-day reminder, and
  Greenspan 1977 NaCl / MgCl₂ curves), persisted `sensor_calibrations` in
  `entry.options` with automatic shared Lung-Room sibling sync via admin-only
  `kraut_control/set_sensor_calibration` WS API, Activity Log audit entries,
  and diagnostics reporting; paired with a reusable `<kc-salt-test-assistant>`
  (raw-value live sensor prefill, optional 2nd-point `3.0%` linearity check,
  1-click admin apply) in both Settings Hub (**Sensors & placement**) and
  **Field Guide → Calculators → Calibration**, plus transparent `raw →
  corrected` chips in **Regulated devices** and **Drying & curing**.

### 66. Smoke and Heat Detector Coupling (`P0` Fire Shutdown)

- **Status:** `Implemented` (`Unreleased`, `ADR-22`)
- **Effort:** `M`
- **Summary:** Added optional smoke, heat, and fire `binary_sensor` coupling
  for growboxes (`fire_detectors`) and coupled Lung Rooms
  (`room_fire_detectors`) at the top of the `P0` safety stack
  (`EMERGENCY_FIRE_SHUTDOWN > EMERGENCY_LEAK_LOCKOUT > EMERGENCY_THERMAL_CUTOFF`).
  On alarm, KrautControl immediately latches a restart-persisted shutdown
  (union-synced across sharing entries) that cuts **all** tent, irrigation
  (`locked_fire`), and coupled Lung-Room electrical and air-moving loads —
  including exhaust, circulation, and HRV/ERV ventilation — while holding
  `SHADING_COVER` in place, cascading across sibling tents sharing the room
  (1A) and enforcing cutoffs even in `STANDBY`, `CURING`, and `ADVISOR` modes
  (2A). Shipped capability-gated `SAFETY` binary sensors (`fire_shutdown`,
  `lung_room_fire_shutdown`), admin-only `acknowledge_fire_shutdown` button,
  service action, and WebSocket command with `allow_unavailable` override for
  offline triggering detectors while unconditionally refusing active alarms
  (3A), persistent Repairs, `kraut_control.fire_shutdown` trigger & condition,
  `critical_safety_alerts.yaml` blueprint coverage, read-only Settings Hub /
  wiring visibility, assertive `P0` banners with inline confirmation in the
  **Controller Status** and **Overview** cards (zero extra DOM nodes when
  inactive), and EN 14604 / UL 217 runtime safety-boundary guidance in user
  docs and Field Guide Chapter 00.

### 50. Journal Entries: One Title and One Content Instead of Note + Extended Note

- **Status:** `Implemented` (`Unreleased`)
- **Effort:** `M`–`L`
- **Summary:** Replaced the two-field `text` + hidden toggled `body` ("extended
  note") journal model with an optional single-line `title` (max `120` chars)
  and one always-visible Markdown `content` field (max `8000` chars) across the
  storage model (lossless `v1.4 → v1.5` store migration), services (retaining
  backward-compatible `text`/`body` aliases), WebSocket API, Activity Log, AI
  context, JSON/Markdown export schema, and the Journal card UI. Timeline cards
  now render Markdown directly inline without a hidden extended-note toggle,
  display explicit titles alongside all tag pills (falling back cleanly to the
  primary tag or `Day N` when untitled), and smoothly clamp only long entries
  (`> 400` chars or `> 6` lines) behind an accessible **Show more / Show less**
  disclosure control.

### 51. Time-Faithful Timelapse (Even Time per Day Instead of per Snapshot)

- **Status:** `Implemented` (`Unreleased`)
- **Effort:** `M`
- **Summary:** Replaced uniform per-snapshot GIF timing with a deterministic
  time-faithful planner (`plan_timelapse_frames` in `runs/snapshots.py`) wired
  across playback (`frontend/snapshots_view.py`), journal edit/delete sync
  (`runs/snapshot_service.py`), archival auto-export (`runs/lifecycle.py`), and
  ZIP/report exports (`runs/export/builder.py`). Every real local calendar day
  receives a `450 ms` base budget (`TIMELAPSE_FRAME_DURATION_MS`) split in exact
  `10 ms` GIF centisecond ticks across up to `4` timestamp-thinned shots/day
  (`TIMELAPSE_MAX_FRAMES_PER_DAY = 4`, always keeping first & last shot); empty
  gap days extend the preceding day's final frame via GIF per-frame duration up
  to `4×` day budget (`TIMELAPSE_MAX_GAP_DAYS = 4`, `1800 ms`, zero duplicate
  frame bytes); long runs exceeding `MAX_TIMELAPSE_FRAMES = 120` apply
  water-filling (when `days <= 120`) or real-calendar-axis day thinning (when
  `days > 120`). Embedded a GIF89a comment fingerprint (`kc-tl:v2:<sha256-16>`)
  so `is_timelapse_fresh()` automatically rebuilds pre-v2 legacy GIFs and
  detects timestamp, exclusion, or frame-selection changes on next playback or
  export.

### 59. Daily Grow Digest Blueprint & Read-Only `kraut_control.get_daily_digest` Service

- **Status:** `Implemented` (`Unreleased`)
- **Effort:** `S`
- **Summary:** Added a read-only digest builder (`runs/digest.py`), registered
  `kraut_control.get_daily_digest` (`services/digest.py`,
  `SupportsResponse.ONLY`, non-admin allowed), and shipped the importable
  `blueprints/automation/kraut_control/daily_grow_digest.yaml` blueprint. The
  service returns both structured JSON and concise localized (`en` / `de`) push
  text covering run phase/day, live canopy climate + 24 h Recorder LTS
  stability (with live EMA fallback), active events/overrides/limits (including
  a 1-line critical alert status pointer without duplicating
  `critical_safety_alerts.yaml`), and ordered actionable to-dos (irrigation
  lockouts, manual watering, reservoir drift, curing burps, drying equilibrium,
  phase plan, harvest window, carbon filter wear, overdue sensor recalibration,
  and stale journal/snapshot reminders without ever leaking private journal
  note text). The blueprint adds configurable time/weekday scheduling, Standby
  and attention-only gating, selectable sections, language override, persistent
  notifications, `notify.*` fan-out, and custom `additional_actions`.

### 57. Calendar Entity for the Run Plan

- **Status:** `Implemented` (`Unreleased`)
- **Effort:** `S`–`M`
- **Summary:** Added a strictly read-only Home Assistant `calendar` platform
  (`calendar.py`, `KrautControlRunPlanCalendarEntity`,
  `CalendarEntityFeature(0)`) backed by the pure derived planner
  `runs/calendar_plan.py` and registered in `PLATFORMS` with zero storage
  migration. Each growbox exposes `calendar.<growbox>_run_plan` with localized
  (`en` / `de`) derived events: closed `phase_history` spans (merged with the
  archived run during post-harvest `drying` and `curing`), the active phase
  span paired with a fixed 1-day planned phase-end milestone, the dynamically
  shifting upcoming phase chain, Photoperiod **Flip to flower (12/12)**,
  **Expected harvest window** plus an optional timed end-of-dark-period
  **Advisory harvest slot**, active gradual lights-on shift spans, and
  date-grouped 365-day sensor recalibration milestones. Returns no events
  (`off`) in **Standby** mode and keeps all `CalendarEvent` fields free of
  wall-clock timestamps or ticking counters so repeated coordinator ticks emit
  zero spurious Recorder writes.

### 61. Fit into the Home Assistant Ecosystem (Tile Features, Assist & Bridges)

- **Status:** `Implemented` (`Unreleased`)
- **Effort:** `S`–`M`
- **Summary:** Expanded KrautControl's native Home Assistant integration across
  three surfaces without weakening `P0`–`P4` safety guards:
  1. **Native HA Tile Card features (`window.customCardFeatures`,
     `frontend/src/features/`):** Added lazy-loaded
     `custom:kraut-control-mode-feature` (operating mode switcher +
     maintenance pause / resume autopilot / inspection light toolbar with
     `focusgroup` + roving-tabindex fallback, WCAG 2.2 AA contrast & touch
     targets, and `P0` fire-shutdown / Advisor / flowering dark-period
     lockouts) and `custom:kraut-control-climate-feature` (compact read-only
     Temp, RH, Leaf VPD, growth phase/day, and optional climate stability pill
     strip), backed by zero-WS-roundtrip sibling entity resolution from
     `hass.entities` + `hass.states`.
  2. **Home Assistant Assist intents (`intent.py`):** Registered localized
     (`en` / `de`) `KrautControlStatus`, `KrautControlMaintenancePause`, and
     `KrautControlInspectionLight` handlers with multi-growbox ambiguity
     refusal, `P0` fire / Advisor / dark-period lockouts, and offline
     `custom_sentences` YAML templates.
  3. **Smart-home bridge exposure audit & guide (`docs/HA_ECOSYSTEM.md`,
     `test_ecosystem_exposure.py`):** Verified `device_class`, units, and
     `EntityCategory.CONFIG` isolation across KrautControl entities and
     documented the recommended **HomeKit Bridge**, **Google Assistant**,
     **Alexa**, and **Matter** exposure matrix.

### 70. Weather-Forecast Planning (Heat Waves)

- **Status:** `Implemented` (`Unreleased`)
- **Effort:** `M`
- **Summary:** Added a strictly advisory, clock-free 5-day outdoor heat-wave
  planner (`engine/weather_forecast.py`) paired with a cached, fail-silent Home
  Assistant forecast fetcher (`weather_forecast.py`, `weather.get_forecasts`,
  `daily` preferred over `hourly`, `30 min` TTL, `10 min` error backoff, `6 h`
  stale fallback, `5 s` timeout) using the growbox's configured outdoor
  `weather.*` entity with zero extra configuration knobs and zero automatic
  photoperiod or phase changes. Derives conservative phase- and
  cooling-capacity-aware outdoor thresholds (checking tent/Lung-Room cooler
  presence and run diagnostics for cooling saturation, unmet cooling demand, or
  thermal dimming), emits tailored manual recommendations (`shift_lights_to_night`
  with a 30-minute-snapped target time for `kraut_control.shift_lights_on_time`,
  `pre_cool_lung_room`, `dim_grow_light`, `plan_phase_or_harvest_timing`), and
  surfaces active advisories via the `prepare_heat_wave` live action hint
  (`mdi:weather-sunny-alert`, snooze/dismiss on Status Card), a conditional
  `heat_wave_advisory` attribute on `sensor.<growbox>_status`, the Daily Grow
  Digest (`heat_wave_forecast` to-do), and an all-day **Heat wave forecast**
  span on `calendar.<growbox>_run_plan` (suppressed in **Standby** mode).

### 69. Mother Plants and Clones (Propagation Phase, Mother Mode, Cuttings Log & Lineage)

- **Status:** `Implemented` (`Unreleased`)
- **Effort:** `M`–`L`
- **Summary:** Added full clone-propagation and perpetual mother-plant support
  across the pure engine, persistence store, services, read models, calendar,
  daily digest, grow-report exports, and frontend cards:
  1. **Propagation / Cloning phase (`GrowthPhase.PROPAGATION`):** Added before
     `seedling` with warm rooting targets (`24.5–26.0 °C` day / `22.0–23.5 °C`
     night), high humidity (`75–85% RH`, `88%` max under a dome or without a
     carbon filter; `68%` carbon-filter cap otherwise), `0.30–0.60 kPa` Leaf
     VPD, `6–12 mol/m²/d` DLI (`25%` dim preset), `1.5 °C` dew-point spread,
     and `saturated_rh` sensor-plausibility exemption while keeping `P1` mold
     ceilings armed.
  2. **Mother-Plant Mode (`RunType.MOTHER`):** Supported on `start_new_run` and
     `update_run_metadata` with persistent `run_type` storage (`Store`
     migration); hides phase-plan and harvest-readiness deadlines (cards,
     calendar, digest), switches electricity projections to a `rolling_30d`
     30-day rolling cost model, and surfaces a dedicated **Retire mother**
     workflow and Mother-Plant badge.
  3. **Cuttings Log & Genetics Lineage:** Added the `cuttings` preset journal
     tag with structured `cuttings_count` (`1–500`, contextual composer & edit
     input, timeline chip, and run-level `total_cuttings_taken` total) plus
     source-mother lineage links (`source_mother_entry_id`,
     `source_mother_run_id`, `source_mother_label`) selectable in the **Run &
     Maintenance** card's **New run** confirm bar and exported in
     `grow-report.v1` JSON/Markdown reports.

### 74. Unified Control Activity History & Climate-Chart Event Markers

- **Status:** `Implemented` (`Unreleased`)
- **Effort:** `M`
- **Summary:** Replaced the scattered native Home Assistant `logbook` cards
  with a unified Material 3 `custom:kraut-control-activity-card` and curated
  Climate History chart markers:
  1. **Zero-write-overhead backend:** Combined a dedicated-`HassKey` live
     in-memory ringbuffer (`maxlen=300`) with an indexed read-only HA Recorder
     query (`async_query_activity_events`), canonical ULID deduplication,
     shared Lung-Room zone attribution fixes (exclusions, calibrations,
     deduplicated `lung_room_mold_ceiling`, and rising-edge
     `paused_window_open`), and scoped async WebSocket commands
     (`kraut_control/activity_history` & `subscribe_activity_history`) with
     separate `activity` and `activity_marker` push topics.
  2. **Consistent subviews & calm 2-column Lung Room:** Added native Home
     Assistant `heading` button badges in the Growbox Cockpit, **Devices &
     Control**, **Lung Room**, and multi-tent **Overview** linking to dedicated
     `<tent>-activity`, `lung-rooms-activity` (per-room on multi-room setups),
     and global `activity` subviews, slimming Lung Rooms to a balanced 2-column
     layout while keeping the Lung-Room Status Card's zero-WS invariant intact.
  3. **Material 3 Activity Card & Climate-Chart Markers:** Built
     `custom:kraut-control-activity-card` (`6h / 24h / 7d`, mutually exclusive
     **Safety / Climate / Irrigation / Manual & Phases** filters, zone
     switching, day-grouped keyed timeline with scroll/focus-safe live-push
     buffering, and `more-info` drill-downs) plus distortion-free HTML-overlay
     clustered event markers on `custom:kraut-control-climate-chart-card` with
     pointer/touch mid-gap matching, keyboard Voronoi scrubbing, and Zero-CLS
     baseline preservation.

### 73. Editorial Redesign of Bilingual Field Guide Diagrams & Brand/README Assets

- **Status:** `Implemented` (`Unreleased`)
- **Effort:** `M`
- **Summary:** Replaced the 17 programmatic Field Guide SVGs with 32 curated
  bilingual (`EN`/`DE`), light/dark-adaptive editorial SVG diagrams
  (`docs/images/guide/ch00..ch15-{en,de}.svg`) in a warm paper/charcoal book
  aesthetic, consolidating the legacy Ch. 06/Ch. 08 symptom sheets into the new
  Ch. 06 pH/EC and Ch. 08 diagnostics/leaf-patterns/IPM diagrams while keeping
  the interactive in-app botanical SVGs in `frontend/src/cards/field_guide/svgs.ts`.
  Refreshed the Home Assistant integration icon (`docs/images/brand/logo-icon.svg`
  and `custom_components/kraut_control/brand/*.png`), switched the README header
  to a single adaptive light/dark vectorized SVG (`docs/images/logo-banner.svg`,
  editable text source in `docs/images/brand/logo-banner.svg`), switched the
  README architecture diagram to a single adaptive light/dark
  `docs/images/how-it-works.svg`, and retired `tools/generate_guide_svgs.mjs`
  and `tools/generate_brand_assets.py`.
