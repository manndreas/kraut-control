# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Harvest Readiness Assistant (`#29`):**
  Added a strictly advisory, flowering-stage **Harvest Readiness** workflow
  across the Field Guide, backend engine, Run card, Journal card, exports, and
  automations (never controlling lights or auto-switching phases, and strictly
  preserving Invariant #4 flowering dark-period protection):
  - **Field Guide myth-check & dark-period note (EN + DE):** Added *"Harvesting
    right before lights-on preserves peak terpenes & lowers leaf starch"*
    (`Plausible, unproven`) to Chapter 09 and a practical Chapter 08 note on
    using an external dim green/low-intensity headlamp during guarded dark
    periods.
  - **Structured trichome log & maturity trend (`STORAGE_MINOR_VERSION = 23`):**
    Added the `trichome_check` journal category (`mdi:magnify`) with validated
    `clear_pct` / `cloudy_pct` / `amber_pct` readings (summing to `100%`) on
    `kraut_control.add_journal_entry` and `kraut_control.update_journal_entry`,
    3-segment readout bars + inline composer/editor in
    `custom:kraut-control-journal-card`, genetics-level reference windows
    (Photoperiod flower days `56–70`, Autoflower total days `65–85`) plus
    optional `expected_harvest_day` (`21–240`) on
    `kraut_control.update_run_metadata`, conservative linear maturity trend
    estimates (`engine/harvest.py`), a 3-item pre-harvest checklist with live
    Lung Room `60/60` drying-readiness evaluation in
    `custom:kraut-control-run-card`, and additive `expected_harvest_day` +
    `trichome_reading` fields in `grow-report.v1` JSON & Markdown exports.
  - **Opt-in one-shot harvest slot hint & trigger:** Added
    `harvest_slot_preference` (`any_time` default vs. `end_of_dark_period`) and
    `harvest_ready_marked` to compute DST-safe `2 h` pre-lights-on advisory
    windows, backed by the disabled-by-default diagnostic
    `binary_sensor.<growbox>_advisory_harvest_slot_open` entity plus
    `kraut_control.harvest_slot_open` trigger & condition that fire at most
    once per activation and stay off on subsequent mornings until re-armed.

- **Save AI Grow Check to Journal & Stateless AI Conversation (`#32`, `#33`):**
  Upgraded the read-only Field Guide **AI Grow Check** tab and
  `kraut_control.analyze_growbox` into a stateless multi-turn conversation (up
  to `6` turns exclusively over `ai_task.generate_data` — never HA
  `conversation.process`, preserving `ADR-8` read-only safety): echoes the
  submitted question (or **General check** badge) with telemetry/media chips
  above each AI answer, adds a follow-up composer with static bilingual
  quick-follow-up chips, visible turn budget (`Turn N of 6`), cancelable
  in-flight requests, per-bubble copy, **New chat**, frozen turn-1 telemetry
  with an optional **Refresh live data** toggle, prompt-injection tag
  sanitization on `history`, and a per-growbox rate limit (`1` in-flight,
  `2 s` cooldown). Added explicit **Save to journal** (`ai_check` journal
  category, `STORAGE_MINOR_VERSION = 22`, extended Markdown `body` up to
  `8000` chars, structured `ai_metadata` provenance, `20` AI entries/run cap,
  and `kraut_control/save_ai_check_to_journal` WebSocket) supporting single
  answers or full Q/A threads, optional dark-period-guarded tent camera
  snapshots (Invariant #4), explicit opt-in (default OFF) persistence of
  resized uploaded photos (`exclude_from_timelapse = true`), *"Last saved
  analysis"* jump banner in the AI tab, **AI-generated** badges + expandable
  XSS-safe Markdown + collapsed provenance in `custom:kraut-control-journal-card`,
  additive `grow-report.v1.schema.json` / Markdown `[AI-generated]` export
  support, and automatic exclusion of `ai_check` entries from
  `AI_SECTION_JOURNAL` to prevent AI feedback loops.

- **Climate Time Series in Grow Reports (`#31`):**
  Extended grow-report exports with optional hourly Home Assistant Recorder
  Long-Term Statistics (`statistics_resolution: "day" | "hour"`, defaulting to
  compact `"day"` in `kraut_control.export_run_data` and `"hour"` in ZIP
  downloads via `?resolution=hour|day`), DST-safe lights-on vs. lights-off
  day/night splitting derived from `phase_history`, `lights_on_time`, genetics,
  and custom phase recipes (`engine/climate_series.py`), tidy UTF-8
  `climate.csv` files inside ZIP bundles (`climate.csv` or
  `<run_slug>/climate.csv` for multi-run exports), zero-dependency Unicode
  trend sparklines (`▁▂▃▄▅▆▇█`) and a **Day vs. Night Climate Summary** table
  in Markdown reports, honest Recorder coverage metadata (`statistics_source:
  "recorder_lts"`, per-metric `coverage_pct`, and `statistics_warning` notes
  when Recorder is unavailable, excludes sensors, or has `< 50%` coverage),
  updated `docs/schemas/grow-report.v1.schema.json` (additive v1 fields), and
  an **Include hourly climate data & `climate.csv`** toggle inside the Grow
  Journal Export drawer.

- **Dedicated Camera Card for Cockpit (`#35`):**
  Replaced Home Assistant's plain `picture-entity` card in the Cockpit section
  with a code-split, capability-gated `custom:kraut-control-camera-card`
  backed by lightweight `kraut_control/camera_overview` and
  `kraut_control/subscribe_camera_overview` WebSocket commands. Renders live
  or periodic camera views (using native `<ha-camera-stream>` in `live` mode
  when available and auto-pausing polling whenever the browser tab is hidden),
  strictly enforces flowering dark-period protection (pausing live view and
  displaying the latest saved snapshot with a **Dark period protected**
  overlay — offering an explicit *Show live view anyway* opt-in only during
  non-flowering nights and never bypassing guarded flowering dark periods per
  Invariant #4), adds a run-day/phase/photo-count header (`N / 500 photos`),
  multi-camera tabs (shown only when `>= 2` cameras are configured), a
  guard-aware **Snapshot** button with a `5 s` cooldown and toast + Journal
  link, an optional side-by-side **Compare** toggle (shown when `>= 5` days of
  snapshot history exist, anchored closest to 7 days prior), **Timelapse**
  playback, a **Fullscreen / more-info** trigger, and a lazy-loaded 6-photo
  recent strip opening an accessible Lightbox with **★ Star** toggle and
  **Open in Journal** shortcut.

- **Multi-camera Journal UI, editable photo Lightbox, multi-photo composer, AI multi-view & Settings Hub / Setup Advisor integration (`#24` + `#27` Complete):**
  Upgraded `custom:kraut-control-journal-card` with multi-camera filter tabs
  (*All cameras* + per-camera tabs with snapshot counts and per-camera
  **Play Timelapse** playback, shown only when `>= 2` cameras exist so
  1-camera tents stay clutter-free), a **Starred** filter toggle across
  gallery and timeline, gallery/timeline badges for stars, camera labels,
  captions, and timelapse exclusions, multi-photo thumbnail strips on journal
  entries, inline Lightbox controls for **★ Star**, **Exclude from timelapse**,
  inline **Photo caption** editing (`kraut_control.update_snapshot`), a
  one-click **Add note about this photo** shortcut (in Lightbox and standalone
  snapshot rows), and a multi-photo picker (up to `8` run snapshots) inside
  the journal composer. Extended `kraut_control.analyze_growbox` and the Field
  Guide **AI Check** tab with `camera_scope: primary | all` (default
  `primary`, with `all` attaching up to `4` configured `camera.*` / `image.*`
  views behind one shared dark-period guard and a `<= 1.5 MB` combined JPEG
  budget, hiding the selector on single-camera tents). Updated the Settings
  Hub camera row to summarize all configured cameras compactly with labels and
  count, and added a subtle Setup Advisor diagnostic detail whenever any
  configured camera is currently `unavailable`.

- **Multi-camera growboxes (up to 4 cameras), photo metadata (`update_snapshot`) & multi-photo journal backend (`#24` + `#27` Backend & Migration):**
  Extended Growbox **Options → Camera & Timelapse** with an optional label on
  the primary camera plus a collapsible **Additional cameras** section for up
  to 3 secondary `camera.*` or `image.*` entities (`tent_cameras`, max 4 per
  growbox, keeping `tent_camera` mirrored to the primary camera and migrating
  existing v1.7 entries automatically via `CONFIG_ENTRY_MINOR_VERSION = 8`).
  Upgraded scheduled and manual snapshot capture to run sequentially across all
  configured cameras behind one shared flowering dark-period light-leak guard,
  with per-camera slot deduplication, independent per-camera failure cooldowns,
  a per-camera `500`-snapshot retention cap, and per-camera timelapse GIFs
  (`timelapse.gif` + `timelapse_<camera_slug>.gif`). Extended persisted
  snapshots (`STORAGE_MINOR_VERSION = 21`) with `camera_id`, `camera_label`,
  `note` (up to `500` chars), `starred`, and `exclude_from_timelapse` (skipped
  during timelapse builds while remaining on disk and in the gallery), added
  the `kraut_control.update_snapshot` service action, extended journal entries
  with multi-photo `snapshot_paths` (up to `8` photos, preserving
  `snapshot_path` backward compatibility), and updated `report.json`
  (`grow-report.v1.schema.json`), Markdown reports, per-camera ZIP folders,
  repair flows, and the `kraut_control/journal` WebSocket contract.

- **Settings Hub inline option editing, shared value-spec catalog, per-row resets & JSON export/import (`#26` Stages 2–3):**
  Upgraded `settings_catalog.py` into the shared single source of truth for
  scalar setting types, defaults, numeric bounds, and allowed options
  (`SettingValueSpec`, consumed directly by `flows/options_schemas.py` and
  enforced by parity tests against `number.py` and `switch.py`). Added three
  strictly `@websocket_api.require_admin`-gated WebSocket commands
  (`kraut_control/update_setting`, `kraut_control/export_settings`, and
  `kraut_control/import_settings` in `frontend/widgets/settings_actions.py`,
  fully typed in `schemas.py` → `ws_types.ts`). Upgraded
  `custom:kraut-control-settings-card` with inline controls (`switch`,
  `select`, `time`, and stepped `number`/`int`) for all 21 scalar
  `entry.options` settings (including global sidebar/Field Guide sync across
  all loaded growboxes, separate editable quiet-hours start/end times, and
  auto-export format), inline confirmation bars for mid-run-risky
  (`fusion_strategy`, `autoflower_hours_on`, `min_dim_percent`,
  `heat_limited_light_max_cut_pct`) and reload-triggering (`min_dim_percent`,
  `manual_hold_minutes`) edits, one-tap per-row reset-to-default buttons on
  modified live and option rows, and a collapsible per-growbox **Export /
  Import** drawer offering pure scalar JSON download/copy (strictly excluding
  hardware entity IDs and PII) and dry-run validated JSON import with diff
  preview, ignored-key notice, and atomic apply.

- **Admin-only Searchable Settings Hub (`#26` Stage 1):**
  Added a declarative backend settings catalog (`settings_catalog.py` &
  `frontend/widgets/settings_hub.py`) served over typed, strictly
  `@websocket_api.require_admin`-gated WebSocket commands
  (`kraut_control/settings_catalog` and
  `kraut_control/subscribe_settings_catalog`) and rendered via a new
  code-split lazy-loaded Lovelace card
  (`custom:kraut-control-settings-card`, supporting `scope: all | global |
  growbox | <group>`). Added a dedicated top-level **Settings** (`settings`,
  `mdi:cog-outline`) tab to the auto-generated KrautControl dashboard (plus
  `view: settings` / `section: settings` strategies and a direct **Open
  Settings Hub** shortcut inside the Field Guide's **My Setup** Settings
  Finder). Groups global multi-tent settings and all 13 growbox topic sections
  with progressive disclosure (unconfigured optional modules collapse into an
  *Add in Integration* drawer), bilingual multi-token/umlaut/synonym/entity-ID
  search, **Changed / Live controls / Expert** filter chips, live effective
  hints (active `limited_actuators` caps, gradual lights-on shifts, quiet-hours
  window state, AKF `68%` ceiling, IR leaf override, shared Lung Rooms),
  direct inline editing via native `hass.callService` + `more-info` for all 23
  `EntityCategory.CONFIG` entities (`number`, `switch`, `select`), Integration
  deep links with exact menu paths for flow-backed settings, a calm admin-only
  notice for non-admin users, and verified `360px` / `820px` zero-overflow
  layout in real Chromium.

- **Settings Map, aligned Options-menu wording & searchable Field Guide Settings Finder (`#26` Stage 0):**
  Added a topic-grouped **Where is each setting?** lookup table in
  `docs/CONTROLS.md` (cross-linked from `docs/SETUP.md` and `docs/DASHBOARD.md`)
  mapping every live `CONFIG` entity, Growbox Options dialog, Reconfigure step,
  and modular sub-entry along with its scope and reload behavior. Aligned the
  bilingual Growbox Options menu titles and guidance text in `strings.json` /
  `translations/{en,de}.json` (preserving all five step IDs) so users see
  immediately which settings live in Options vs. Reconfigure, live device
  controls, or Sub-entries. Added a collapsed, searchable **Where is each
  setting?** quick-reference panel (`settings_map` in
  `locale/field_guide/{en,de}.json`) at the bottom of the Field Guide's **My
  Setup** tab with semantic source badges, umlaut- and multi-token-friendly
  bilingual search, and zero-overflow `360px` mobile layout.

- **Multi-plant irrigation duplicate-actuator guard, per-zone custom VWC bands & topology docs:**
  Added a hard duplicate-actuator validation guard in the `irrigation_zone`
  subentry flow (`actuator_already_assigned`) preventing two irrigation zones
  — on the same growbox or across multiple growboxes — from binding the same
  pump or solenoid valve entity. Added an optional collapsed **Custom VWC band**
  section (`custom_vwc_low_pct` / `custom_vwc_high_pct`, `5–95%`, minimum `3%`
  spread, clearable back to the substrate preset) per `irrigation_zone`
  subentry, applied across both Veg and Flower in `engine/irrigation.py`,
  `coordinator/irrigation.py`, `coordinator/tick.py` action hints, and
  `kraut-control-irrigation-card` (labeled **Custom `low–high%`** on the VWC
  gauge while preserving all five flood/dry-run/daily-cap/`ΔVWC` safety
  layers unchanged). Documented multi-plant pump/solenoid topologies in
  `docs/IRRIGATION.md` and per-zone custom VWC bands in bilingual Field Guide
  Chapter 04.

- **Canopy circulation wind-effect variation, proportional stratification boost & airflow docs:**
  Added the opt-in `EntityCategory.CONFIG` switch **Canopy breeze variation**
  (`circulation_breeze_variation`, default `off`, created when at least one
  variable/stepped circulation fan is configured and surfaced in the
  *Devices & Control* Airflow section) applying a deterministic `P3` sinusoidal
  gust wave (`±15%`, `6 min` period, quantized to `5%` steps to protect
  MQTT/Zigbee/PWM buses) strictly to variable/stepped fans (never duty-cycling
  binary `switch.*` fans via `ActuatorStateSnapshot.is_binary`), always clamped
  within `[effective_min_circ, comfort_max_circ]` (preserving the `20%`
  flowering anti-stagnation floor, quiet-hours cap, and Drying `25%`
  anti-case-hardening lock, and yielding immediately to boosts and `P1`
  overrides). Upgraded `P3` vertical stratification mixing
  (`stratification_mixing_boost`) to scale proportionally (`+15..+30 pp` in
  `5%` steps) with `ΔT`/`ΔRH` severity while surfacing active `LimitInfo` caps
  (`quiet_hours` / `user_max` / `drying_cap`) and localized reasons
  (`canopy_breeze_variation`) in **Regulated Devices**, and documented the full
  circulation hierarchy in `docs/CONTROLS.md`, `docs/PHASES_AND_VPD.md`,
  `docs/dev/ENGINE_OVERVIEW.md`, and bilingual Field Guide Chapter 03.

- **Per-device sensor placement, per-channel safety fusion, and vertical stratification (`STORAGE_MINOR_VERSION` 20):**
  Added a dynamic **Sensor Placement** options step (`sensor_placements`,
  grouped per physical HA device so paired temperature/humidity probes share
  one dropdown) supporting `canopy`, `upper`, `lower`, `controller_probe`, and
  `monitor_only` (retiring unused `ambient`; existing setups without explicit
  placements keep list-order defaults with zero migration). Upgraded
  `engine/fusion.py`, `engine/controller.py`, `engine/climate_plan.py`, and
  `coordinator/read_models.py` with per-channel semantics: `P3` control keeps
  `fusion_strategy` (`average` / `canopy_priority` / `worst_case`), `P1`
  mold/dew-point always evaluates worst-case across `canopy` + `lower` (never
  less conservative than fused readings), `P1`/`P0` thermal dimming/shutoff
  uses `canopy` probes first with deterministic fallback
  (`upper → controller_probe → lower`) and `sensor_degraded` when canopy probes
  fail, and `monitor_only` probes are strictly excluded from fusion, outlier
  rejection, safety guards, and unavailable-sensor fault alerts. Added vertical
  stratification detection (`ΔT > 3.0 °C` or `ΔRH > 10.0%` top↔bottom) driving
  a gentle bounded `P3` circulation mixing boost (`stratification_mixing_boost`,
  respecting quiet hours and Drying caps) plus Setup Advisor hints
  (`no_canopy_probe_assigned` immediate, `vertical_stratification_detected`
  post-warmup). Extended `kraut-control-climate-chart-card` with a subtle
  control-probe min–max spread band, an optional **"Sensors"** legend toggle
  overlaying per-placement Recorder lines (zero extra persistence), and a
  compact `ΔT` stratification chip, added a **Climate Sensors** placement list
  to `kraut-control-actuators-card` (*Devices & Control*), and expanded
  bilingual Field Guide Chapters 03 and 10 with multi-probe placement guidance.

- **Unified Device Bindings & cross-device actuator wiring (`device_binding` subentry):**
  Introduced the pure `DeviceBinding` model (`bindings.py`), generalized
  `SwitchedPowerAdapter` (keeping `SwitchedDimmerAdapter` as a backwards-compatible
  alias) and `ModeGuardedAdapter` (`adapters/composite.py`), and routed all tent
  actuators through a single composable builder (`resolve_tent_bindings` /
  `build_adapter_from_binding` in `adapters/factory.py`) with port/stem
  power-sensor matching on multi-outlet devices, automatic same-device
  slot-grouping for multi-entity lists (such as `circulation_fans` sharing one
  HA device), a duplicate-control guard preventing entities consumed as
  `mode_select` or `power_switch` from spawning standalone actuators, and an
  immediate **Setup Advisor** `ambiguous_device_binding` hint when a shared
  device cannot be grouped unambiguously. Added the internal **Device Wiring**
  (`device_binding`) subentry (no extra Home Assistant device created) to link
  cross-device `mode_select`, `power_switch`, `power_sensor`, and an optional
  display name onto any configured growbox actuator, and harmonized the
  collapsed **Advanced** light and exhaust sections in setup/reconfigure with
  `grow_light_mode_select` and `exhaust_power_switch`.

- **Phase-aware electricity forecast & gain-aware Lung-Room pre-cooling (`STORAGE_MINOR_VERSION` 19):**
  Upgraded `project_run_electricity_cost` (`engine/profiles.py`) from a flat
  run-average to phase-aware light-index scaling (`L = intensity% × hours_on /
  100`, `75%` initial light share, `20%` lights-off Drying baseline, honoring
  the editable phase plan and autoflower photoperiods), per-role energy
  accounting (`grow_light`, `exhaust_fan`, `circulation_fan`, `dehumidifier`,
  `humidifier`, `cooler`, `heater`, and `other` for shared/standalone sensors,
  skipping unavailable power ticks), per-phase `energy_kwh` persistence on
  `PhaseRecord` and archived `LastRunSummary.phase_history` with prior-run
  blending, and automatic 10%-step grow-light dim-curve calibration after
  `>= 5 min` stable operation on dedicated light power sensors; kept
  `sensor.<growbox>_projected_run_electricity_cost` state as the single central
  estimate while exposing `projected_total_cost_low`,
  `projected_total_cost_high`, `forecast_method`, `phase_breakdown`, and
  `role_energy_kwh` attributes, additive `energy_kwh` / `role_energy_kwh`
  fields in `report.json` (`grow-report.v1.schema.json`), and a Forecast
  low–high range plus compact *"Where does my power go?"* stacked role bar on
  `kraut-control-run-card`. Extended dynamic Lung-Room cooling (`engine/lung_demand.py`,
  `engine/arbiter.py`) with bounded EMA `room_to_tent_gain` learning
  (`[0.3, 1.0]`, default `0.75`), automatic setpoint-offset freeze when the
  room cooler is `at_capacity` (`#28`) or pre-cooling yields no tent drop while
  preserving hard `lung_room_min_temp_c` and `room_dew_point_c + 2.5 °C` floors,
  and a calm localized pre-cooling status subtitle (*"Pre-cooling Lung Room
  (21.0 → 19.5 °C) to assist tent"*) on `sensor.<room>_room_status` and the
  Lung Room status card with zero new entities.
- **Light-schedule flexibility — gradual night-phase shift & editable phase-duration plan (`STORAGE_MINOR_VERSION` 18):**
  Added `kraut_control.shift_lights_on_time` (`target_time`,
  `max_minutes_per_day` default `30 min`, `cancel`) to move daily
  `lights_on_time` along the shortest 24-hour path (including across midnight)
  without ever shortening a flowering dark period — later shifts extend
  darkness, earlier shifts shorten the light phase with `P2` Pre-Dark Purge,
  ramps, and camera dark guards aligned automatically, and completed shifts sync
  back into `entry.data` (while manual Reconfigure edits cancel any active
  shift); added editable per-run phase-duration plans (`kraut_control.set_phase_plan`
  plus `keep_phase_plan` on `start_new_run`) prefilled from Photoperiod/Autoflower
  tables and wired into `estimate_remaining_run_days` / energy forecasts; added
  an interactive Phase Plan timeline with inline editor and advisory "planned
  end reached" notice on `kraut-control-run-card` (strictly advisory — never
  auto-switches phases), shift status & cancel controls on
  `kraut-control-light-cycle-card` and `kraut-control-run-card`, an opt-in
  disabled-by-default `phase_plan_due` diagnostic binary sensor with native
  `kraut_control.phase_plan_due` trigger & condition, immediate-impact form
  warnings in Reconfigure and Phase Recipe flows, and a bilingual EN/DE Field
  Guide section in Chapter 02.
- **Live Action Hints for manual interventions (`STORAGE_MINOR_VERSION` 17):**
  Added a pure, strictly advisory `engine/action_hints.py` module evaluating 8
  live manual interventions (`open_window_cool`, `open_window_dry`,
  `close_window_heat`, `refill_or_empty_appliance`, `check_filter`,
  `raise_light`, `water_manually`, and low-priority `open_tent_door_brief`)
  with `10 min` continuous persistence (`2 min` for empty-tank events),
  outdoor/room psychrometric expected-benefit deltas, conditional phrasing when
  no window contact is configured, Lung-Room quiet-hours respect unless urgent,
  and strict flowering dark-period lockout on `open_tent_door_brief`; persisted
  per-hint snooze (`2 h` default via `kraut_control/snooze_action_hint` WS
  command), episode-scoped dismiss, and Stage 3 `30 min` effectiveness tracking
  (auto-cooling down ineffective hints for `6 h` and surfacing recurring manual
  climate hints in **Setup Advisor**); exposed localized `action_hints` on
  `sensor.<growbox>_status`, compact top-1 (`+N`) chips (`0 px` when inactive)
  on `kraut-control-status-card` (with 1-click Snooze/Dismiss) and
  `kraut-control-overview-card`, debounced Activity Log entries, an opt-in
  disabled-by-default `action_hint_active` diagnostic binary sensor with native
  `kraut_control.action_hint_active` trigger & condition, and an opt-in
  `include_action_hints` toggle (default `false`) in the Critical Safety
  blueprint.
- **Generalized capacity & oversizing diagnostics across all actuator roles
  (`STORAGE_MINOR_VERSION` 16):** Added per-role `RoleLoadCounters` and
  `saturation_active_seconds` timers (`30 min` continuous ON with 2x decay
  hysteresis for binary appliances, `>= 95%` / `180 s` debounce for feasible
  exhaust, `100%` unmet `PPFD_TARGET` output and `P1` thermal dimming for grow
  lights — strictly suppressed during user caps, mutual climate conflicts,
  tending, or degraded sensors); fixed Lung-Room assist rollback (`CG-25`) so
  sustained `>= 30 min` KWL boost or room-appliance shortfalls no longer hide
  unmet demand or capacity saturation; expanded **Setup Advisor** with
  brand-neutral Stage 1 saturation advice (`dehumidifier_at_capacity`,
  `heater_at_capacity`, `exhaust_at_capacity`, `light_too_weak`,
  `light_thermally_limited`) and calm `P4` Stage 2 oversizing hints after
  `>= 7 days` (`oversized_appliance_short_cycling`, `oversized_exhaust_fan`);
  exposed `capacity_diagnostics` on `sensor.<growbox>_status`, an opt-in
  disabled-by-default `actuator_at_capacity` diagnostic binary sensor with
  native `kraut_control.device_at_capacity` trigger & condition, and compact
  **At capacity** / **Short-cycling / oversized** chips on
  `kraut-control-actuators-card`.
- **"Limited by Your Settings" transparency (`STORAGE_MINOR_VERSION` 15):**
  Attached additive `LimitInfo` metadata (`user_max`, `user_min`,
  `quiet_hours`, `drying_cap`, `lung_room_cap`, `light_max`, `light_min_dim`)
  to exhaust, circulation, grow-light (excluding thermal and `P3` heat-limited
  dimming), and Lung-Room KWL commands whenever user limits clip demand by
  `>= 5 pp`; added a `10 min` out-of-band relevance filter with decay
  hysteresis (immediate warning escalation when a `P0`/`P1` thermal or mold
  purge is capped by `max_exhaust_speed`); exposed `limited_actuators` on
  `sensor.<growbox>_status`; added compact **Limited** row chips (with
  unconstrained-target tooltip and 1-tap `more-info` drill-down to the
  governing setting) to `kraut-control-actuators-card` and summary chips to
  `kraut-control-status-card` and `kraut-control-overview-card`; tracked
  `user_capped_*_hours` separately in `PersistentCounters` so **Setup Advisor**
  recommends raising existing speed/quiet-hours/intensity limits before
  suggesting hardware upgrades; and removed dead `quiet_hours_*_cap` locale
  keys.
- **Optional `P3` heat-limited light dimming, HRV/ERV summer bypass & CO₂
  visibility / KWL fresh-air boost (`CONFIG_ENTRY_MINOR_VERSION` 7,
  `STORAGE_MINOR_VERSION` 14):** Added an opt-in `heat_limited_light_max_cut_pct`
  setting (`0–20%`, default `0%`) in **Options → Expert offsets** that smoothly
  dims grow lights (`<= 2%/tick`) when cooling authority is exhausted while
  freezing the PPFD closed loop and leaving `P1`/`P0` thermal limits untouched;
  added a **HRV / ERV summer bypass** toggle (`ventilation_summer_bypass`) in
  the Lung Room subentry (treating cool nights `>= 10 °C` as unrecovered while
  preserving winter recovery, and deriving residual `>= 1.5 °C` cooling without
  bypass); and exposed a capability-gated `sensor.<growbox>_canopy_co2` entity
  plus gentle `P3` Lung-Room KWL fresh-air boosts (`arbiter_co2_fresh_air_boost`)
  when lights-on CO₂ drops below `400 ppm` or room CO₂ exceeds `1200 ppm`.
- **Coupled `P3` climate conflict balancing & UI transparency:** Added
  automatic psychrometric conflict balancing across all four temperature ×
  humidity quadrants (`cooling_vs_humidifying`, `heating_vs_dehumidifying`,
  `dehumidifying_heat_trap`, `drying_vs_hot_intake`, and multi-tent
  `shared_lung_room_priority`) while preserving unconditional `P0` / `P1`
  safety tiers. Exposed a discrete, Recorder-clean `climate_conflict` attribute
  on `sensor.<growbox>_status`, calm informational balance chips with tooltips
  on `kraut-control-status-card` and `kraut-control-overview-card` (`0 px`
  footprint when healthy), and truthful per-actuator reasons
  (`balanced_exhaust_cooling_vs_humidity`, `humidifier_suspended_for_exhaust`,
  `dehumidifier_heat_trap_guard`, `arbiter_balanced_cool_humidify`,
  `out_of_range_lung_room_sibling_priority`).
- **Setup Advisor capacity-saturation diagnostics (`STORAGE_MINOR_VERSION` 10):**
  Tracked `saturated_humidify_hours`, `saturated_cooling_hours`, and
  `heat_humidity_conflict_hours` so Setup Advisor detects humidifiers or
  coolers running at capacity after the 72 h warmup instead of reporting no
  bottleneck.
- **Versioned Grow Report JSON Schema (`v1`) & export format docs:** Added a
  formal JSON Schema Draft 2020-12 contract
  (`docs/schemas/grow-report.v1.schema.json`) generated from
  `runs/export_schema.py`, added the release-pinned `"$schema"` reference to
  `report.json` / `kraut_control.export_run_data` payloads, documented all
  fields, units, and versioning rules in `docs/EXPORT_FORMAT.md`, and unified
  the AI Grow Check privacy allowlist with the same typed contract.
- **Self-explanatory `P0`–`P4` priority badges (`<kc-priority-badge>`):**
  Upgraded `P0`–`P4` priority pills across Status, Overview, and Regulated
  Devices cards with an interactive 5-tier priority-stack tooltip (highlighting
  the active tier and linking offline to Field Guide Chapter 10).
- **Optional outdoor humidity sensor (`CONFIG_ENTRY_MINOR_VERSION` 6):** Added
  an optional `outdoor_humidity_sensor` field in **Optional Auxiliary Sensors**
  (redacted in diagnostics) so setups using a standalone outdoor temperature
  `sensor.*` can pair it with a dedicated outdoor hygrometer for full `g/m³`
  Lung-Room ventilation checks; Setup Advisor now also flags single-sensor
  outdoor KWL configurations immediately.
- **Sensor staleness, 2-probe spread & irrigation VWC-loss visibility:**
  Isolated Growbox and Lung-Room climate probes that have not reported for more
  than `60 minutes` (`sensor_stale` / `lung_room_sensor_stale`), flagged
  significant disagreement between two climate probes (`> 4.0 °C` or
  `> 12.0% RH`) as `sensor_degraded` / `sensor_probe_spread`, added the
  explicit `sensor_unavailable` irrigation zone state (`P2` alert
  `irrigation_vwc_sensor_unavailable`) when a Moisture-Autopilot VWC probe goes
  offline, and preserved pending unresponsive-pulse `ΔVWC` watchdog counts
  across overnight dark-window cutoffs.

### Changed

- **Circulation heat boost, warm-intake heating, in-band VPD headroom, staged
  & AH-matched Lung-Room arbitration:** Canopy circulation now reacts to heat
  spikes (`heat_spike_canopy_boost`, keeping the Drying anti-case-hardening
  lock intact); warm Lung-Room intake passively heats cold tents
  (`passive_exhaust_heating`) and stages tent heaters behind it when intake air
  can reach the band; mild in-band VPD deviations gently lean on temperature
  band headroom (`vpd_thermal_headroom_heating` /
  `vpd_thermal_headroom_cooling`) before moving moisture; Lung-Room heating and
  humidification stage behind tent appliances, use error-driven heating
  setpoints and absolute-humidity-projected RH targets, and utilize free
  outdoor heat or moisture via KWL; and multi-tent arbitration now applies
  cold-outdoor guards room-wide during heating, drops losing-side KWL cooling
  boosts, picks `min`/`max` same-direction thermal setpoints, and breaks
  same-tier opposing thermal ties by error magnitude while preserving strict
  `P1` dominance.
- **Day/night transition feed-forward, psychrometric pre-dark purge, smart
  heat-trap guard, drying effort check & curing over-dry alert
  (`STORAGE_MINOR_VERSION` 13):** Smoothly interpolated day/night temperature
  bands over a `45 min` transition window, held tent and Lung-Room heating
  after lights-on (for `sunrise_ramp_minutes + 10 min` plus a learned 30-min
  lamp warming EMA `lamp_warmup_rise_c`, with cold-floor bypass) and held
  active cooling for `30 min` after lights-off (with hot/safety bypass); gated
  the pre-dark purge on predicted constant-AH night RH exceeding
  `target_rh_pct.high` with proportional scaling and heater lockout; relaxed
  the dehumidifier heat-trap guard when heating is needed, cool exhaust has
  `< 65%` spare headroom, or during the `30 min` post-lights-off cooldown and
  engaged a tent cooler as fallback dehumidifier (`active_cooling_dehumidify`)
  when drying is heat-trapped; aligned the Drying `60/60` equilibrium readiness
  band to `55–62% RH`, required passive exhaust effort, and soft-paused brief
  moisture interventions up to `15 min` (`drying_intervention_seconds`) before
  resetting; and added a `P3` over-dry curing jar alert (`curing_jar_too_dry`
  below `55% RH`) alongside `P1` burp alerts.
- **Latched Lung-Room assist, room-appliance cycle protection, tent appliance
  hysteresis & dynamic Lung-Room cooling setpoint (`STORAGE_MINOR_VERSION`
  12):** Latched Lung-Room cooling and dehumidification assist demands until
  the tent recovers into band or the room reaches its target (preventing
  short-cycling across the `1.2 °C` / `0.6 g/m³` gradient boundary), added
  `180 s` min-on/min-off cycle protection with strict mutual exclusion (and
  `P0`/`P1` bypass) for shared Lung-Room coolers, heaters, dehumidifiers,
  humidifiers, and dual-mode heat pumps, latched tent coolers, heaters,
  dehumidifiers, and humidifiers ON until crossing the band midpoint instead of
  bouncing at the band edge, and added an error-driven, rate-limited
  (`0.5 °C / 10 min`, up to `-4.0 °C`) dynamic Lung-Room cooling setpoint
  floored by `lung_room_min_temp_c` and the room dew-point spread while tent
  exhaust is saturated.
- **Unified exhaust-authority control, dynamic PI headroom & manual-hold
  awareness (`STORAGE_MINOR_VERSION` 11):** Replaced the fixed `+40%` exhaust
  PI integral cap with dynamic headroom scaling up to the effective fan cap (so
  sustained moderate heat or humidity errors smoothly ramp exhaust to `100%`
  and reach tent cooler/dehumidifier staging thresholds without a `~1.2 °C`
  dead zone), separated physical intake feasibility from the asymptotic
  gradient floor so exhaust holds steady proportional airflow instead of
  limit-cycling down to minimum speed within `1.2 °C` of the Lung Room, added a
  `3-minute` debounced fan-saturation signal (`exhaust_saturated_seconds`) plus
  immediate `P0`/`P1` escalation into Lung-Room assist and unmet-demand
  counters, and made the climate planner aware of active manual exhaust holds
  below the requested fan speed so tent appliances and Lung-Room assist can
  compensate.
- **Unified domain read models & run resolution:** Consolidated growbox alert
  evaluation (`evaluate_growbox_alerts`), carbon-filter wear calculation,
  stability scoring, mold assessments, run-summary metrics, and active /
  post-harvest / archived run-selector resolution (`RunRepository`) into single
  backend sources of truth shared across sensors, binary sensors, services,
  exports, and dashboard cards.
- **Modular backend & WebSocket push architecture:** Grouped integration
  modules into `persistence/`, `runs/`, `advisors/`, `services/`, and
  `repairs/`, split runtime activity tracking (`activity_log.py`) from the HA
  `logbook` platform, eliminated import-time `manifest.json` disk I/O in
  `const.py`, generated WebSocket widget commands declaratively with topic-scoped
  push signals (`tick`, `journal`, `config`) and static `labels` deduplication,
  and enforced `TypedDict` contracts across widget builders.
- **Frontend controller & CSS architecture:** Extracted shared Lit
  controllers (`WidgetDataController`, `ConfirmActionController`,
  `IntervalController`, `EscapeKeyController`) and focused Journal / Field Guide
  controllers, unified card picker metadata and bilingual EN/DE config forms in
  `cards/meta.ts`, co-located card modules, split Field Guide tab CSS into
  lazy per-tab stylesheets (reducing the initial Field Guide chunk by ~59%), and
  consolidated duplicated cross-card CSS primitives (card shell, alerts/banners,
  priority badges, pill chips, KPI tiles, status tones, footers, drill-down
  icons, skeletons, and tabular/stack utilities) into `styles/tokens.ts` across
  all 12 cards.
- **Accessible Grow Journal inline confirmations:** Upgraded Grow Journal
  entry/snapshot delete confirmation bars to `ConfirmActionController` with
  `role="region"`, `Escape` dismissal (blocked while saving), Cancel auto-focus,
  and trigger focus restoration.
- **Clearer Quiet-Hours schedule toggles, sensor-order docs & Actuators UX:**
  Renamed the growbox and Lung-Room quiet-hours switches to **Quiet-hours
  schedule** / **Nachtruhe-Zeitplan** (keeping `entity_id` and `unique_id`
  unchanged), exposed `quiet_hours_start`, `quiet_hours_end`, and
  `quiet_hours_active_now` attributes plus live *"active until"* / *"next"*
  window status on the Light Cycle card; made diverging `Actual → Target` pills
  in Regulated Devices state-aware (`ramping` / `held` / `fault`) with mobile
  tooltips and narrow-screen labels; tightened vertical spacing on headerless
  Lung-Room device cards; documented Canopy-priority sensor-order weighting; and
  replaced shouted ALL-CAPS emphasis in Field Guide triage and safety warnings
  with bold formatting.
- **Unified run display names across UI & exports:** Replaced raw `run-001`
  identifiers in the Grow Journal switcher, edit-run drawer, timelapse
  lightbox, Run card, Markdown report headings, and export filenames with a
  single canonical display-name resolver (`run_name` →
  `"{cultivar} · {Mon YYYY}"` → localized `Run #N` / `Durchgang #N`), keeping
  `run_id` available in title tooltips, `report.json`, diagnostics, and service
  descriptions.
- **Zero-CLS Climate History switching, crisp mobile Light Cycle cursor &
  active-run ZIP timelapses:** Kept previous series dimmed
  (stale-while-revalidate) with fixed toolbar/bullet/chart/legend heights and
  inline error overlays in `kraut-control-climate-chart-card` so switching
  metrics or ranges no longer jumps the mobile viewport; snapped the
  `kraut-control-light-cycle-card` live cursor to whole device pixels with a
  symmetric `4 px` halo across DPR 1–3; and added cached, on-demand timelapse
  GIF generation for active runs (`>= 2` photos) on both Grow Journal ZIP
  downloads and *Play Timelapse* playback, paired with a dynamic `<kc-tooltip>`
  listing exact bundle contents.

### Fixed

- **Canopy temperature-loss fail-safe & single-axis Lung-Room / outdoor
  feasibility:** Added a `P1` fail-safe when the canopy temperature sensor drops
  out during lights-on — dimmable grow lights are capped to `70%` (without
  hard-cutting non-dimmable relays), PPFD closed-loop integration freezes,
  exhaust holds a `P1` floor (`max(min_exhaust, 60%)` clamped to `max_exhaust`,
  bypassing quiet hours), and a `canopy_temp_sensor_missing` safety event is
  emitted; decoupled temperature and humidity feasibility axes so a missing
  Lung-Room RH probe no longer discards room temperature (preventing hot intake
  air from being pulled in) while freezing exhaust PI integration when room
  temperature is unknown; and enabled temperature-only KWL cooling boosts and
  cold-outdoor guards for single outdoor `sensor.*` bindings.
- **Fixed nighttime stomatal VPD decoupling & cold/humid deadlocks:** Stopped
  enforcing daytime Leaf-VPD transpiration targets during dark periods (keeping
  `24/7` surface VPD for `DRYING`), preventing unnecessary overnight
  dehumidification; eliminated silent PI windup during `retain_heat_or_moisture`,
  unblocked warm/dry Lung-Room intake and compressor-dehumidifier heat synergy
  in cool tents, avoided stripping moisture when low VPD is purely caused by
  cold air, and widened the in-tent humidifier exhaust interlock with a `5%`
  hysteresis band.
- **Field Guide direct-tab styling & fallback CSS cascade:** Moved shared
  `.diag-live-chip*` rules to the Field Guide shell stylesheet and `.status-row`
  / `.result-footer` to their owning Calculators and Setup tab stylesheets so
  opening or reloading directly into Targets, Calculators, or Setup renders
  fully styled; fixed the `<style>` fallback path for browsers without
  `adoptedStyleSheets` to append after static stylesheets instead of inverting
  the cascade; resolved confirm-bar specificity collisions in Run and Journal
  cards.
- **Frontend subscription, backoff, and controller lifecycle edge cases:**
  Prevented `WsSubscriptionController._fallbackInFlight` from getting stuck when
  a manual refresh overlaps a fallback fetch, eliminated redundant subscribed-mode
  watch-key scans in `WidgetDataController`, allowed immediate reconnect and
  language-switch recovery during error backoff, guarded `ConfirmActionController`
  against `Escape` dismissal while busy, ensured foreground Journal Lightbox
  handles `Escape` ahead of sibling confirm bars, fixed `FieldGuideLocaleController`
  update ordering and disconnect recovery, restored `ScrollStripController`
  `ResizeObserver` on reconnect, and added disconnect/target guards to async
  Journal export and Field Guide AI requests.
- **Backend caching, reload suppression, unloaded lifecycle, and DST accuracy:**
  Replaced the `id(data)` cache key in `KrautControlProjectedRunCostSensor` with
  immutable forecast inputs, isolated mutable copies returned from the LRU-cached
  archived run summary serializer, hardened shared Lung-Room reload suppression
  with `try/except` rollback and `ConfigEntryState.LOADED` checks (plus
  `runtime_data` cleanup on setup failure), fixed unloaded run-lifecycle
  genetics validation and default-phase preservation, closed the async TOCTOU
  race and export invalidation gap in `subscribe_journal` timelapse caching,
  aligned `sensor.*_stability_score` with the shared stability read model, fixed
  ±1 h DST drift in `next_eligible_interval_utc`, aligned Lung-Room temperature
  clamping with `TUNING_BOUNDS`, populated `SafetyEvent.target_id` on all
  irrigation events, and guarded `entry_display_name` against empty/`None` names.

## [0.13.0] - 2026-12-19

### Added

- **Growbox Overview Card (`All Growboxes`):** Replaced the stacked per-tent
  tiles on **All Growboxes** (using a balanced 2-column grid for 2-tent setups
  and 3 columns for 3+ tents) with one unified Mission-Control card per growbox
  featuring a full-header 1-tap tent link with heading semantics and read-only
  phase/day and operating-mode pills, a top-first inline-expandable P0/P1 alert
  strip (including flowering dark-period lamp-on leaks, grouped reservoir
  EC/pH/temp drift, multi-jar burp, and offline leak-sensor warnings with
  custom-dashboard and sidebar-disabled navigation awareness), compact
  controller status (`P0`–`P4` tooltip, manual-hold device names & clock-skew-safe
  live timers), target-band colored canopy KPIs (`Temp`, `Humidity`, `Leaf VPD`)
  with WCAG AA Light/Dark contrast and narrow-width RH ceiling priority, a
  contextual light / `60/60` equilibrium / curing jars + honest stability
  footer, a responsive camera preview with dark-period polling pause, resilient
  stale-frame/token-expiry handling, and a bilingual visual Card Picker config
  form.
- **Irrigation & Root-Zone Card:** Replaced the multi-tile per-zone irrigation
  stack with one compact multi-zone card featuring clickable substrate-aware
  VWC target-band gauges with mode-aware tooltips, clock-skew-safe live
  pulse/soak countdowns, daytime-window-aware interval forecasts, daily runtime
  progress, clickable EC/pH/water-temperature chips with inline drift safe
  ranges, Tier-1 offline leak-sensor and Advisor-mode banners plus localized
  Advisor suggestions, honest offline/paused pump-valve warnings, live active-
  fault lockout hints, focus-managed inline confirmation bars (showing
  budget- or watchdog-capped pulse durations and Standby/Drying cautions) for
  **Water now** and **Reset lockout**, and a visual Card Picker config form.
- **Drying & Curing Card:** Added a dedicated harvest-stage card (auto-promoted
  into Column 3 on dedicated drying tents) displaying Drying `60/60` day and
  24-hour equilibrium progress, clickable Temp/RH target checks, curing
  day/week cadence context, `58–62% RH` curing container gauges with a shared
  legend and **Burp needed** alert pills, optional jar temperature probes,
  persistent per-container last-burped timestamps, an interactive Grow Journal
  burp picker, and a visual Card Picker config form.
- **Run, Energy & Maintenance Card & Carbon Filter Reset:** Consolidated the
  Grow Journal sidebar's lifecycle and energy tiles into one card showing
  run/phase days, **Current** vs. **Run average** stability, deduplicated live
  power (with `kW`/`mW` normalization and offline status) and electricity cost
  projections, a humidity-weighted carbon-filter wear bar with guarded reset
  (`kraut_control.reset_carbon_filter_wear`, recorded in the Activity Log),
  inline-confirmed **Finish run (Drying)**, **Finish drying (Curing)**, and
  **New run** controls, and a visual Card Picker configuration form.

### Changed

- **Home Assistant–Native Dashboard Redesign & Cockpit Guardrails:** Unified all
  12 dashboard cards with Home Assistant's native styling, MDI vector icons
  (removing raw emojis), Light/Dark contrast improvements, clickable entity
  detail dialogs, and loading/empty/retry states. Integrated active P0/P1 alerts
  and live timers into **Controller Status** across both Growbox and **Lung
  Room** views, protected **Operating mode** and **Growth phase** switches with
  confirmation dialogs in the Tent Cockpit, aligned **Subview Navigation** with
  native tiles, and elevated it above the fold.
- **Climate History & 24h Light Cycle:** Added an integrated live target gauge
  and instant push updates to **Climate History** (replacing the separate
  Leaf-VPD gauge and deduplicating mold alerts alongside Controller Status) plus
  keyboard/touch scrubbing. Reworked **24h Light Cycle** with top-priority
  safety/mismatch banners, honest unavailable lamp reporting, dedicated Pre-Dark
  Purge and Quiet Hours tracks, and interactive scrubbing.
- **Grow Journal, Phase Tip & Regulated Devices:** Decluttered **Grow Journal**
  with a multi-phase progress bar, collapsible monthly calendar, dedicated
  **Photos** gallery tab, search/category filters, progressive loading, and an
  integrated `Markdown` / `JSON` / `ZIP` **Export** drawer. Upgraded **Phase
  Tip** to a live-updating card and simplified **Regulated Devices** on narrow
  screens with fault counts and clearer pause controls.
- **Field Guide Overhaul & On-Demand Tab Loading (All 6 Tabs):** Redesigned
  **Field Guide** with a Home Assistant–native tab bar that follows HA's
  configured language automatically and lazy-loads each tab on demand:
  side-by-side desktop / carousel mobile **Diagnostics**, dedicated **AI Check**
  with inline data-source selection, live-sync **Calculators**, compact mobile
  **Targets** + `60/60` checklist, tent-scoped **My Setup**, and icon-indexed
  **Handbook** + searchable 80-term **Glossary**.
- **Botanical SVG, Brand & Localization Polish:** Redesigned all 27 Field Guide
  symptom illustrations, 5 plant-zone silhouettes, 12 handbook chapter diagrams,
  README architecture diagrams, and light/dark brand banners/icons; replaced
  German-only abbreviations (`AKF`, `KWL`, `WRG`) with idiomatic English terms
  (`Carbon Filter`, `HRV / ERV`) across English strings and docs; and pinned
  in-app GitHub documentation links to the installed release tag (`v<version>`).

### Removed

- **Standalone Report Download Card:** Removed the redundant standalone
  `custom:kraut-control-report-download-card` from the frontend bundle and Card
  Picker; authenticated 1-click `Markdown`, `JSON`, and `ZIP` exports remain
  available inside the **Grow Journal** card's **Export** drawer.

### Fixed

- **Light leaks are detected consistently:** A grow lamp that stays on during a
  guarded flowering dark period now raises the same alert everywhere. The engine
  reports it (after a 2-minute grace at lights-off), so
  `binary_sensor.<tent>_dark_period_light_leak`, its automation triggers and
  conditions, the Cockpit status card, and the **All Growboxes** card agree. The
  sensor is now also created for tents with a grow light but no door sensor.
- **Inspection-light timers agree across entities and cards:** The status sensor,
  the 24h Light Cycle card, and the Overview card share one rule. Advisor mode, a
  guarded flowering dark period, and P0 emergencies cancel the timer, while
  Standby (curing tents) stays allowed.
- **Camera captures follow one dark-period guard:** Manual snapshots and journal
  photo attachments now also refuse to fire in Standby, with a latched thermal
  shutoff, or during P0 emergencies, exactly like scheduled snapshots and the AI
  Grow Check. The Journal card's snapshot hint uses the same rule.
- **Run switcher during Drying/Curing:** The active run and its archived
  cultivation run share a run ID, which made the archived run unselectable and
  the dropdown ambiguous. Runs now carry an unambiguous `selector` (`current`
  for the active run).
- **AI Grow Check privacy:** Statistics sent to the AI task are built from an
  explicit allowlist instead of removing fields from the export, so newly added
  export fields cannot leak past section opt-outs. The Setup Advisor is no longer
  computed and discarded for AI statistics.

## [0.12.0] - 2026-12-18

### Added

- **Per-Tent Subviews & Live Navigation:** Split each growbox into a focused
  main overview tab plus dedicated **Grow Journal** and **Devices & Control**
  subviews with live photo, note, active, paused, and fault counters.
- **Interactive Climate History Card:** Added a trend chart card below the
  Leaf-VPD gauge with `Leaf VPD`, `Temp`, and `RH` tabs, `6h` / `24h` / `7d`
  ranges, day/night target bands, dark-period shading, and a humidity/mold
  ceiling line.
- **Grow Journal 2.0, Run Metadata & ZIP Export:** Edit and delete journal
  entries, backdate notes on active or archived runs, capture or delete
  snapshots directly from the card, record cultivar, breeder, genetics, plant
  count, substrate note, and dry yield (`g/kWh`), browse runs on a two-level
  grow and calendar timeline, and download complete run bundles as **ZIP**
  alongside Markdown and JSON.
- **Lung-Room Heat/Enthalpy Recovery (WRG / ERV) & Odor Negative Pressure:**
  Added ventilation heat-recovery (`WRG`) and enthalpy (`ERV`) modeling for
  accurate post-exchanger supply air, plus opt-in odor negative pressure
  (`+5%` to `+20%` extract surplus, active only in flowering and drying) for
  split supply/extract ventilation setups.
- **Multi-Line Controller Status Card:** Replaced the truncated single-line
  status tile with a wrapping status card showing `P0`–`P4` priority tooltips,
  paused-device badges, and a 1-click **Resume autopilot** button.
- **Home Assistant Activity Attribution (`Via KrautControl`):** Controlled
  devices now display `Via KrautControl` (or `(Manual)` / `(Manuell)` for
  user-triggered actions) directly in their native Home Assistant Activity
  history.
- **Standalone AI Check Tab & 80-Term Bilingual Glossary:** Promoted **AI
  Check** to its own top-level Field Guide tab with direct handoff from symptom
  diagnostics, and expanded the searchable EN/DE glossary from 54 to 80 terms.
- **Extendable Device Pauses & Scope-Isolated Resume All:** Extend timed
  actuator pauses or manual holds (`+30 min`, `+2 h`, `+24 h`, or indefinitely)
  and resume all paused devices within a tent or Lung Room without affecting
  other scopes or maintenance pauses.
- **Projected Run Electricity Cost, 4×/Day Snapshots & Drying Equilibrium
  Condition:** Added an estimated total electricity cost sensor for active runs
  (available after 24 hours of run energy data), expanded scheduled camera
  snapshots up to `4×/day`, and added the `drying_equilibrium_ready` automation
  condition.
- **Instant Push Updates & Lazy-Loaded Dashboard:** Reactive cards now update
  immediately via Home Assistant WebSocket push subscriptions instead of
  polling, and the frontend loads lazily in small browser-cached chunks.

### Changed

- **Redesigned Field Guide & Regulated Devices Cards:** Switched Field Guide
  calculators to a spacious 1-at-a-time tab view with live charts, streamlined
  Targets, My Setup, and Handbook lists, and upgraded Regulated Devices to a
  responsive desktop table / mobile list with role-colored icons, composite
  Supply/Extract ventilation rows, and capability-accurate `Actual / Target`
  readouts.
- **Decluttered Main Tabs & Clearer 24h Light Cycle:** Moved direct hardware
  overrides and thermostat offset controls into *Devices & Control*, replaced
  the raw dew-point badge with a context-aware leaf dew-point spread (`ΔT`)
  badge, centralized report downloads inside the Grow Journal, and improved
  readability and live light/wattage badges on the 24-hour Light Cycle card.
- **Lower Recorder Database Usage & Cleaner Energy Statistics:** Excluded
  volatile diagnostic attributes from the Home Assistant Recorder database,
  switched DLI and daily irrigation runtime to `TOTAL_INCREASING`, and added
  `last_reset` to run energy and cost sensors to avoid Long-Term Statistics
  spikes.

### Fixed

- **Flowering Dark-Period & High-Temperature Safety:** Entering a protected
  flowering dark period while the Inspection Light is on in Standby now turns
  the light off immediately and clears the timer; high-temperature protection
  (`P1`) also protects tents at night and during Drying (bypassing Quiet Hours
  and cycle delays); daytime thermal-shutoff door openings no longer trigger
  false dark-period light-leak alerts; and unsafe manual actions (`Water Now`,
  `Inspection Light`, `Maintenance Pause`, `Reset Irrigation Lockout`) are
  blocked during `Advisor` mode, `P0` emergencies, or active leak/empty-tank
  faults.
- **Irrigation & Multi-Tent Lung-Room Reliability:** Enforced strict `P0`/`P1`
  priority ordering across irrigation lockouts and shared Lung-Room arbitration
  so lower-priority commands cannot weaken safety shutoffs, closed active
  irrigation valves safely on backward clock jumps, reset daily runtime when
  clearing a daily-cap lockout so it does not re-lock on the next tick,
  evaluated shared Lung-Room assistance before reporting `Out of target` or
  `unmet_demand`, fixed cold-boot `lung_room_config_mismatch` warnings and
  heat-only thermostat setbacks, and serialized concurrent ticks and actions to
  prevent state races.
- **Hardware Adapters, AC Infinity UIS & Manual Overrides:** Made AC Infinity
  UIS shutoffs resilient even if mode switching fails, extended German UIS
  mode-select auto-discovery, detected UIS mode conflicts behind switched power
  plugs, added exponential dispatch backoff with clear timeout logging,
  prevented stepped `number.*` fans/KWL units from rounding low speeds down to
  `0` (off), respected thermostat `target_temp_step` to eliminate 30-second
  write spam and false manual holds on TRVs, and cleaned up orphaned
  dimmable-light helpers on on/off-only grow lights after cold boot.
- **Honest Status, DLI & Sensor Handling:** Prevented `Optimal` status during
  total sensor outages, prioritized `P1` mold risk over manual holds and
  empty-tank faults, preserved `0%` dimmer levels instead of counting them as
  `100%` in DLI tracking, suppressed false empty-tank alarms in Standby, and
  made problem sensors report `unknown` instead of `off` when source sensors
  are offline.
- **Grow Journal Photos, Overnight Snapshots & Repairs:** Switched Grow Journal
  photo loading to authenticated lazy requests (eliminating `401` browser errors
  and Home Assistant `Login attempt failed` notifications), fixed an extra
  midnight snapshot on overnight photoperiod schedules, blocked scheduled
  snapshots during Standby or active `P0`/thermal shutoffs, hardened Repair
  flows (active-leak lockout clearing, missing-entity rebinding, AC Infinity
  mode takeovers), redacted grower notes and server paths from Diagnostics
  exports, and fixed cleared inputs in the AI Grow Check blueprint.
- **AI Grow Check, Setup Advisor & Field Guide:** Fixed section opt-outs in AI
  Grow Check statistics so unchecked sections are omitted completely, translated
  provider token-limit errors into actionable hints, closed a Markdown link
  rendering XSS edge case in AI responses, fixed Setup Advisor false "not
  needed" badges during active bottlenecks, aligned Field Guide calculator
  formulas and handbook SVG diagrams with the engine, and replaced `[object
  Object]` card errors with readable messages.

### Removed

- **CSV Export Format (Breaking Change for `kraut_control.export_run_data`):**
  Removed legacy CSV exports in favor of Markdown, JSON, and the new ZIP run
  archive. Existing installations with `auto_export_format: "csv"`
  automatically migrate to `"markdown"`.

## [0.11.0] - 2026-12-15

### Added

- **Grow Journal & Photo Timeline:** Log dated run notes, milestones,
  watering/training events, and optional lights-on camera snapshots directly in
  the new **Grow Journal** card (or via `kraut_control.add_journal_entry`),
  browse active and archived runs in a photo strip, lightbox, or timelapse view,
  and include journal entries in grow reports and AI Grow Checks.
- **24-Hour Light Cycle Card:** New visual light-schedule card in the
  **Lighting** section (and Lovelace Card Picker) showing day/dark periods,
  sunrise/sunset ramps, Pre-Dark Purge, quiet hours, flowering dark-period
  guard status, and a countdown to the next light transition.
- **Regulated Devices Overview & Temporary Exclusion:** New **Regulated
  Devices** card showing every managed growbox, irrigation, and Lung-Room device
  with its current target, reason, and priority — plus 1-click timed (`30 min` /
  `2 h` / `24 h`) or indefinite exclusion while keeping emergency safety
  shutoffs permanently armed.
- **AI Grow Check 2.0:** Richer growbox analysis with selectable data sources
  (live climate, statistics, hardware, Lung Room, irrigation, energy, journal,
  camera), bilingual quick-prompt chips, formatted Markdown answers, and
  optional mobile-friendly photo uploads (deleted immediately after analysis).
- **1-Click Grow-Report Downloads:** Download current, latest finished, or
  complete grow reports in Markdown, JSON, or CSV directly from each growbox
  dashboard or the Field Guide's *My Setup* tab.
- **Lung-Room Quiet Hours:** Schedule quiet hours for shared Lung Rooms to limit
  ventilation noise, optionally pause noisy room appliances, and hold shading
  covers overnight while mold protection always takes priority.
- **Actuator Power-Loss Protection:** Automatically detects power sensors on
  smart plugs and alerts you via Repairs and the fault sensor when an active
  exhaust fan, circulation fan, heater, cooler, or Lung-Room device stops
  drawing power.
- **AC Infinity UIS Auto-Discovery:** Extended 10-step AC Infinity UIS support
  to circulation fans and other UIS ports with automatic mode-select discovery
  and controller-conflict detection.
- **Modular Dashboard Strategies & Card Picker Cards:** Embed any KrautControl
  tab, section, or standalone card (**Field Guide**, **Phase Tip**, **Light
  Cycle**, **Regulated Devices**, **Grow Journal**, **Report Download**) into
  custom Home Assistant dashboards via the Card Picker or view/section
  strategies.
- **Upgraded Setup Advisor ("My Setup"):** Introduced a `T0`–`T4` hardware
  capability scale, phase-aware priorities, a qualitative setup-stage badge, and
  direct 72-hour feedback per subsystem.
- **Honest "Out of Target" Status & Optional Calibrated DLI:** Reports `Out of
  target` when climate leaves the target band without effective hardware instead
  of claiming `Optimal`, adds human-readable override and fault summaries, and
  lets you enter a calibrated 100% canopy PPFD value to enable an estimated DLI
  sensor without a physical light sensor.
- **Illustrated Botanical Field Guide & Handbook Diagrams:** Upgraded all 27
  Field-Guide diagnostic illustrations to detailed botanical vector art and
  added 10 new scientific diagrams covering all handbook chapters.

### Changed

- **Cleaner Dashboard Layout:** Split *Light & Airflow* into dedicated
  **Lighting** and **Airflow & Climate** sections, aligned paired controls
  across columns, restored full device names on external hardware tiles, made
  the status tile color update live, and removed duplicate tiles.
- **Honest DLI & Dimmer Controls:** Only creates the DLI sensor when a light
  sensor or calibrated PPFD value is configured, and shows the *Inspection Dim*
  switch only for dimmable grow lights.
- **Native Home Assistant Cameras Only:** Removed the third-party
  `webrtc-camera` setup option in favor of native Home Assistant `camera` and
  `image` entities (including built-in live WebRTC/`go2rtc` streams); existing
  configurations are cleaned up automatically on save.
- **Collapsible Setup Sections:** Organized the Lung Room, Irrigation Zone, and
  Custom Phase Recipe forms into collapsible sections for a cleaner setup
  experience.
- **Auto-Live Field Guide Calculators & Charts:** Calculators now sync
  automatically with the active tent (showing a *Reset to live values* button
  only after you drag a slider), and charts label each growbox and irrigation
  zone by name.
- **Unified AI Grow Check Blueprint:** The included AI Grow Check automation
  blueprint now calls `kraut_control.analyze_growbox` directly so dashboard and
  automation checks stay in sync.
- **Modernized Frontend & Marketplace Naming:** Rebuilt all custom cards in
  TypeScript + Lit into a single compact bundle and updated installation docs
  and labels from HACS to the **Home Assistant Marketplace**.

### Fixed

- **Complete Status & Fault Localization:** Localized all controller status and
  device-fault messages in English and German.
- **Manual-Hold & Meltem Ventilation Logbook Entries:** Stopped reporting Meltem
  M-WRG-II `inactive` baseline mode as `0%` and clearly labeled automatic
  commands resuming after a manual hold.
- **AC Infinity UIS Emergency Shutoffs & Dimming:** Safety shutoffs (such as
  overheating protection) now always switch off AC Infinity UIS devices even
  when the controller is locked in an autonomous mode, and dimmable UIS grow
  lights respect the configured minimum dimming level.
- **Shared Lung-Room Standby & Combined Heater/Cooler Devices:** Entering
  Standby no longer overrides manually held Lung-Room devices, and fault or
  repair notices for combined heating/cooling units now show clean device names.
- **Daylight-Saving Light Schedules:** Fixed light-schedule calculations on
  spring-forward days with more than 23 hours of light.
- **Grow-Report Exports (CSV & Markdown):** Improved CSV and Markdown grow
  reports so notes with line breaks, special characters, or leading formula
  symbols export cleanly and safely.
- **Accessibility & Dark-Mode Contrast:** Improved keyboard focus visibility,
  screen-reader labels, and dark-theme contrast across KrautControl cards and
  the Field Guide.

## [0.10.1] - 2026-12-12

### Added

- **Interactive Field Guide Charts:** Added four zero-dependency inline SVG
  visualizations to `custom:kraut-control-field-guide-card` (with live tent
  markers and EN/DE labels):
  - **Targets — Phase Target Progression:** Interactive band chart across all
    growth and drying phases with metric pills for Leaf VPD, Day/Night Temp,
    RH (including max RH cap), and DLI.
  - **Targets — Substrate VWC Corridors:** Horizontal dryback corridor chart
    comparing Veg vs. Flower VWC windows across substrates with live zone dots.
  - **Calculators — Leaf VPD Map:** Interactive 2D Temperature × RH heatmap
    at the selected leaf temperature offset with a live slider crosshair.
  - **Calculators — DLI Band & Night-Spike Bars:** DLI target-band gauge
    and dual Night-Spike RH / absolute humidity (`g/m³`) comparison bars.

### Changed

- **My Setup & Hardware Advisor as Field Guide Tab:** Moved **My Setup &
  Hardware Advisor** from a separate Markdown card below the Field Guide into a
  dedicated pill tab inside `custom:kraut-control-field-guide-card` with
  bilingual EN/DE switching, unified Field Guide table/badge styling, and
  evidence-based upgrade recommendation cards.
- **Light & Dark Mode Screenshots:** Expanded `tools/capture_screenshots.py` to
  generate all 12 views (including the dedicated Lung Room tab and all 5 Field
  Guide tabs) in both light and dark modes, and updated `README.md` to use
  `<picture>` elements that adapt automatically to GitHub's color scheme.

### Fixed

- **Dark-Mode Chart Label Contrast:** Updated Field Guide SVG chart markers and
  labels to fall back to `--card-background-color` when `--ha-card-background`
  is unset, ensuring crisp dark-mode contrast.

## [0.10.0] - 2026-12-12

### Added

- **Dedicated Lung Room Dashboard Tab & Live Room Controls:** When you link one
  or more Lung Rooms, KrautControl now adds a dedicated **Lung Room(s)** tab
  showing room climate history, participating growboxes, window contacts, room
  hardware, and live sliders for room temperature, humidity ceiling, and
  ventilation speed limits (minimum hygienic airflow and maximum comfort speed,
  with mold-protection alerts still able to boost to `100%`). Shared rooms stay
  automatically in sync across all linked growboxes, while the growbox cockpit
  keeps a compact clickable room summary.
- **Native Home Assistant Activity Log:** KrautControl now logs meaningful
  actions — fan and light changes, safety alerts, manual overrides, maintenance
  pauses, phase switches, and run starts/finishes — directly into Home
  Assistant's Activity feed and device pages, plus a new 24-hour **Activity**
  card in every growbox cockpit. Small routine nudges and sunrise/sunset ramps
  are automatically condensed so the log stays easy to read.
- **My Setup & Hardware Upgrade Advisor:** A new **My Setup & Hardware Advisor**
  section in the Field Guide (and in exported grow reports) summarizes what your
  current hardware can control across 10 subsystems. After 72 hours of
  real-world runtime, it highlights evidence-based, brand-neutral hardware
  suggestions only when your tent actually hits climate limits (plus an
  immediate flood-safety reminder if active irrigation has no leak sensor) — or
  confirms that your current setup already covers your room well.
- **Live Tent Readings & Target Comparisons in the Field Guide:** The
  interactive Field Guide now connects directly to your growboxes with a tent
  switcher for multi-tent setups:
  - **Targets:** Live *Actual vs. Target* overview for canopy climate, Leaf
    VPD, light, root-zone/reservoir sensors, drying equilibrium, and curing jars.
  - **Diagnostics:** Shows the relevant live tent readings right alongside each
    symptom's *Check First* checklist.
  - **Calculators:** Compares your slider values against your active phase
    targets and prefills live tent and Lung-Room readings in one click.
- **More Field Guide Calculators:** Added a **Night-Spike & Air-Exchange**
  calculator (predicting lights-off humidity and whether room intake air can
  dry your tent), an **EC ↔ PPM & Tap/RO Water Mix** calculator, and a reverse
  **DLI → PPFD** mode on the light calculator.
- **Expanded Symptom Diagnostics & Schematic Illustrations:** Grew the
  interactive diagnostics triage from 17 to 27 common indoor issues (including
  root rot, wind burn, aphids, whiteflies, underwatering, pH lockout,
  hermaphroditism/"nanners", foxtailing, damping-off, and Sulfur deficiency),
  added **"Often confused with"** hints on every case, and introduced schematic
  symptom illustrations both inside the card and in Handbook Chapters 05 and 07.
- **Dedicated Bilingual Glossary & Search:** Added a 54-term searchable
  **Glossary** in English and German — accessible both as a toggle inside the
  Field Guide's **Handbook** tab and as standalone reference pages linked from
  every handbook chapter.
- **Optional Read-Only AI Grow Check:** If you link a Home Assistant AI Task
  entity in **Configure → Optional Auxiliary Sensors**, you can run an on-demand
  read-only grow check via the `kraut_control.analyze_growbox` action or from
  the bottom of the Field Guide **Diagnostics** tab. It summarizes your current
  run data (and optionally a camera snapshot while lights are on — strictly
  blocked during dark periods) without ever touching your automation or control
  loop. Completely hidden unless enabled.
- **Climate Stability Score Breakdown:** The Climate Stability Score sensor now
  includes breakdown attributes showing instant vs. run-average score,
  temperature/VPD/mold penalties, and the main limiting factor.

### Changed

- **Dashboard & Field Guide UX Polish:**
  - Action button tiles (**Maintenance pause**, **Inspection light**, **Resume
    autopilot**, **Water now**, and **Reset irrigation lockout**) now execute
    `button.press` directly on tap without showing unpressed `Unknown` or
    last-pressed timestamps, and irrigation **Water now** / **Reset lockout**
    buttons require confirmation on both tile and icon taps.
  - Switched **Condensation / mold risk** and **Room mold / condensation risk**
    binary sensors from `moisture` (`Wet`/`Dry`) to `problem` (`Problem`/`OK`)
    so mold warnings never read like floor water leaks.
  - Expanded the **My Setup & Hardware Advisor** card in the Field Guide tab to
    full section width, removed the redundant outer Field Guide section header,
    fixed the calculator grid to a balanced `2×2` layout with a shared top
    **Load live tent values** bar, and improved Field Guide badge styling,
    light-mode WCAG contrast, mobile wrapping, keyboard focus rings, and
    `aria-pressed` semantics.
  - Stopped flagging accumulating daily **DLI** as out-of-band danger before
    end-of-day targets are reached and computed live **Dew-Point Spread**
    automatically in the Field Guide even when the optional diagnostic sensor
    is disabled.
  - Aligned English and German growth-phase labels across dropdowns and the
    Field Guide, replaced raw `drying_equilibrium_ready` references in drying
    tips, and fixed the German late-flower advance button label.
  - Reorganized growbox cockpits and the Multi-Tent Overview for mobile-first
    and balanced desktop scanning: active alerts (including newly surfaced
    **Sensor fusion degraded** and **Reservoir EC/pH/temp drift** banners) and
    a 3-up **Temperature / Humidity / Leaf VPD** vitals row now sit immediately
    above the fold, status tiles escalate truthfully on active P0/P1 alarms and
    display localized `status_reason` in Autopilot (plus held actuators during
    manual override), linked tent actuators appear live in **Light & Airflow**
    alongside compact numeric tuning boxes, short contextual tile labels
    prevent truncation across EN/DE, **Curing** omits irrelevant Leaf-VPD
    gauges, Lung Room drops duplicate temp/RH tiles and shortens single-room
    tab titles, logbook cards size cleanly without clipping, and the dashboard
    WebSocket + Field Guide automatically follow the browser user's Home
    Assistant language while preserving keyboard focus and `sessionStorage`
    state across dashboard reloads.
- **Cleaner Settings Menu:** Moved **Camera, WebRTC & Timelapse** into its own
  menu item under **Configure** and grouped advanced tuning and auxiliary sensor
  settings into collapsible sections so day-to-day adjustments are quicker to
  find.
- **More Accurate Climate Stability Score:** The stability score now reflects
  active condensation or mold-ceiling breaches instead of staying near `100%`,
  and pauses updates during brief sensor dropouts instead of drifting upward.
- **Verified Scientific References in the Field Guide:** Audited all 11
  handbook chapters (English and German), adding clickable DOI links, inline
  citations, 12 new peer-reviewed references, and clear evidence-level ratings
  in Chapter 09 (*Science vs. Bro-Science*).
- **Consistent English & German Localization:** Focused the integration on
  fully maintained English and German translations across settings, entities,
  Activity Log, dashboard, and Field Guide — including externalized JSON
  catalogs for the interactive Field Guide card — removing 8 unreviewed
  machine-translated languages while keeping all translation files cleanly
  structured for future community contributions.
- **Cleaner Dashboard Cards & Tabs:** Simplified dashboard card titles to avoid
  repeating the growbox name, added per-jar headings for multi-container curing
  setups, and displayed both icon and label on every dashboard tab.
- **Interactive Repair Flows & Localization:** Missing-entity Repairs now allow
  reconnecting across compatible Home Assistant domains (e.g. swapping a smart
  plug `switch.*` for a native `humidifier.*`) and unbinding removed optional
  entities directly. Irrigation lockout Repairs now show the affected zone and a
  localized reason in the confirmation step and work even when the growbox entry
  is temporarily unloaded, while empty-tank notices specify whether the
  humidifier or dehumidifier needs attention.
- **Cleaner Options & Entity UX:** Moved the tent-door debounce delay next to
  the tent-door sensor in *Optional Auxiliary Sensors*, hid Autoflower light
  hours on photoperiod growboxes, relaxed the leak-sensor picker to accept all
  `binary_sensor` entities, validated that daily snapshots require a linked tent
  camera, gated the *Reset irrigation lockout* button to active lockouts only,
  and marked the reservoir EC sensor with Home Assistant's native `conductivity`
  device class (`mS/cm`).

### Fixed

- **Irrigation Valve Safety on Mode Switch:** Switching a growbox from
  **Autopilot** to **Standby** or **Advisor** mid-pulse now immediately aborts
  the active automatic pulse and dispatches a valve close command, and all
  safety lockouts (leak, pulse watchdog, daily cap, dry-run, and `ΔVWC`) always
  dispatch shutoffs regardless of operating mode.
- **Actuator Fault Isolation & Safety-First Dispatch:** Service-call failures
  (`HomeAssistantError`) and timeouts (`15 s`) on individual actuators are now
  isolated per adapter and surfaced via the `device_fault` binary sensor
  (`actuator_command_failed`) instead of aborting the tick; `P0`/`P1` safety
  cutoffs (irrigation first) now execute before routine climate commands.
- **Strict Flowering Dark-Period Snapshot Guard:** `kraut_control.capture_snapshot`
  now always refuses capture during guarded photoperiod flowering dark periods
  even when `allow_dark: true` is passed.
- **Fail-Safe Leak Sensor Supervision:** Automatic irrigation now pauses safely
  (`leak_sensor_unavailable`) and closes any active automatic pulse if a
  configured floor leak sensor becomes `unavailable` or `unknown`, resuming
  automatically once the sensor reports healthy again.
- **Exact Pulse & Critical-Sensor Wakeups + Serialized Ticks:** Exact watering
  pulse timers and critical sensor events (leak, door, window, reservoir) now
  trigger immediate refreshes without the 10-second debouncer delay, while an
  internal tick lock serializes concurrent refreshes.
- **Advisor Mode `P0` Emergency Cutoffs:** Advisor shadow mode now keeps `P0`
  emergency shutoffs (water-leak valve lockouts and `>= 43 °C` thermal light
  and heater cutoffs) armed consistently with Standby mode.
- **Shared Lung-Room Conflict Protection:** When multiple growboxes share the
  same Lung Room name with differing hardware or standby settings, KrautControl
  now logs a warning, preserves the active room hardware configuration instead
  of silently overwriting it, and flags `lung_room_config_mismatch` on
  `device_fault`.
- **Reduced Flash/SD-Card Writes:** Routine 30-second climate ticks now use
  Home Assistant's debounced `async_delay_save`, while safety lockouts,
  irrigation state transitions, snapshots, manual holds, and lifecycle actions
  continue persisting immediately.
- **Hardware & Dark-Period Safety:** Guaranteed `SwitchedDimmerAdapter` still
  powers off the zero-watt relay even if the dimmer call fails; added a `3 °C`
  recovery hysteresis to the `43 °C` thermal light cutoff to prevent rapid lamp
  cycling; switched dry-running humidifiers/dehumidifiers off when an empty tank
  is detected; froze PI exhaust integral accumulation during manual overrides
  and reset it on tending pauses; stopped `SelectActuatorAdapter` from falling
  back to the first active speed when no `off` option exists; evaluated the live
  photoperiod window in `kraut_control.analyze_growbox` (and matched the user's
  Home Assistant language); and accounted for DST transitions and tick-boundary
  DLI clipping in the photoperiod scheduler.
- **Flows, Lifecycle & Multi-Zone Hygiene:** Prevented duplicate subentry-name
  crashes with type-scoped IDs, translated form errors, and auto-numbered
  defaults (`Zone 2`, `Jar 2`); kept Lung-Room `unique_id` in sync on rename;
  refreshed live state when Reconfigure reverts phase/mode to initial values;
  stopped accidental phase bounces from double-counting flower days (and clamped
  `run_started_at <= flower_started_at`); deduplicated multi-zone irrigation
  safety Logbook entries per zone; and reported `ServiceNotFound` cleanly in
  `HardwareAdapter`.
- **Diagnostics, Exports, Climate & Frontend:** Redacted `camera_stream_url`
  (including embedded RTSP credentials) from Diagnostics bundles; neutralized
  spreadsheet formula prefixes in CSV exports and prevented same-second export
  overwrites; hardened timelapse GIF generation with export-directory path
  checks and bounded frame counts; inspected `hvac_modes` on Lung-Room
  `climate.*` entities in Setup Advisor; aligned the growbox `climate` entity's
  `OFF` state with read-only Advisor mode and added single-bound temperature
  updates; refused Inspection Light explicitly in read-only Advisor mode;
  omitted disabled entities from generated dashboards; improved Field Guide
  ARIA tab navigation, live-value button gating, localized language switch
  accessibility label, single-quote HTML escaping, and DOM-churn prevention on
  unrelated Home Assistant state updates; and fixed a typo in the German
  reconfigure description.
- **Snapshot Event-Loop Hygiene & Manifest Metadata:** Moved snapshot filename
  collision checks into the executor job, deduplicated phase-change lifecycle
  handling into `run_lifecycle.py` using `dataclasses.replace()`, and aligned
  `manifest.json` `integration_type` to `service`.

## [0.9.2] - 2026-12-11

### Changed

- **Redesigned logo:** Updated the logo throughout the app and implemented a new
  README banner.

## [0.9.1] - 2026-12-11

### Fixed

- **Clean clearing of shutter, window, and fan fields during Reconfigure:**
  Removing all window shading covers, window sensors, circulation fans, or
  temperature/humidity sensors in the setup or reconfigure dialog no longer
  leaves old entity IDs behind as ghost placeholder text and cleanly clears the
  saved list.
- **No humidification when relative humidity is already above target:** High
  canopy temperature (raising Leaf VPD) while relative humidity is already above
  the active phase's target ceiling can no longer trigger the tent humidifier
  or a Lung-Room humidification request at the same time.
- **Preserved lifetime energy and run archiving across edge cases:** Lifetime
  energy (`kWh`) and run stability counters are now preserved during startup
  recovery, and starting or finishing a grow run via **Configure → Manage Run**
  archives the active run even if the integration entry is temporarily unloaded.
- **Shared Lung-Room sync in Repairs:** Rebinding a renamed or replaced
  Lung-Room sensor or actuator via Home Assistant Repairs now updates all
  sibling growboxes sharing that Lung Room.
- **Automatic browser cache refresh after updates:** Dashboard and Field Guide
  frontend scripts now include a version query parameter so browsers load
  updated views immediately after an integration upgrade without requiring a
  manual reload.
- **Consistent pre-dark purge status & irrigation telemetry:** The **Pre-dark
  purge** headline status now only appears when Lung-Room or ambient air can
  actually dry the tent, and daily irrigation runtime counters stay in sync
  even without a separate power sensor.

## [0.9.0] - 2026-12-11

### Added

- **Lung-Room comfort temperature guardrails (`min_room_temp_c` /
  `max_room_temp_c`):** Added configurable room comfort temperature bounds
  (defaults `16.0 °C` / `26.0 °C`, synced across shared Lung-Room subentries)
  so KrautControl never chills a bedroom below your floor with cooling or cold
  outdoor ventilation boosts (while preserving `P1` mold safety) and never
  actively heats the room above your ceiling.
- **`SwitchedDimmerAdapter` & Hardware Recipes guide:** Added a brand-agnostic
  composite adapter pairing an upstream `switch.*` power relay (configurable
  under Step 2's collapsible **Advanced: Separate grow-light power switch**
  section) with any dimmable `light.*`, `number.*`, or `select.*` grow light
  for clean `0 W` dark-period cutoffs, plus a dedicated
  `docs/HARDWARE_RECIPES.md` guide covering popular brand combinations.
- **Optional Read-Only AI Grow Check blueprint:** Added
  `blueprints/automation/kraut_control/ai_grow_check.yaml` (documented in
  `docs/AUTOMATION_EXAMPLES.md`), connecting `kraut_control.export_run_data`
  and an optional lights-on camera image to Home Assistant's native
  `ai_task.generate_data` action (supporting local Ollama or cloud providers,
  strictly opt-in and read-only).
- **Phase-advance orientation in cockpit tips:** Every growth phase in the
  growbox cockpit **Field Guide · Phase Tip** card (EN & DE) now includes a
  concise *"When to advance"* / *"Wann weiter"* cue so newer growers know when
  to switch to the next stage.
- **Active tent overrides surfaced in the Field Guide:** When a tent's
  configured targets deviate from built-in recommendations (via temperature or
  VPD offsets, custom phase recipes, non-default autoflower hours, leaf-temp
  offsets, custom irrigation pulse duration, or custom curing burp threshold),
  both the cockpit phase tip and the **Field Guide → Targets** tab now display
  a concise *configured vs. recommended* comparison (staying hidden when all
  values match defaults).
- **Chapter 10 — Physics, Formulas & Control Theory (EN & DE):** Added a new
  bilingual reference chapter (`docs/guide/{en,de}/10-*.md`) documenting every
  equation and constant in KrautControl's offline engine (Alduchov-Eskridge
  Magnus, Leaf VPD, ideal-gas `g/m³`, AKF humidity wear, DLI/PPFD, Lux
  conversion, linear thermal dimming, multi-sensor fusion, and PI anti-windup)
  with worked examples and direct source links.
- **WebRTC & `go2rtc` dashboard camera support:** Added **Dashboard camera view
  mode** (`auto` vs. `live` for native Home Assistant WebRTC) and optional
  **AlexxIT WebRTC card** (`custom:webrtc-camera` with entity or custom
  RTSP/`go2rtc` stream URL) under **Configure → Optional Auxiliary Sensors &
  Camera**, plus `go2rtc` Generic Camera setup guidance in `docs/SETUP.md` and
  `docs/DIAGNOSTICS.md`.
- **Beginner onboarding & local-first positioning in docs:** Added *"New to
  Home Assistant?"*, *"First 3 Steps After Setup"*, and missing-`device_class`
  troubleshooting notes to `README.md`, `docs/SETUP.md`, and
  `docs/DIAGNOSTICS.md`, highlighted 100% local, offline, deterministic
  operation (no cloud, no AI in the control loop) in `README.md` and
  `docs/PHASES_AND_VPD.md`, and added subtle optional GitHub Sponsors / Ko-fi
  links to `README.md` and the Field Guide card footer.

### Changed

- **Cleaner Step 2 setup wizard:** Tucked external **Controller mode select**
  and **Exhaust power sensor** into a collapsible **Advanced exhaust monitoring
  & external controller** section in Step 2 of the setup wizard (auto-expanded
  during Reconfigure when populated) and clarified first-24h **Advisor** mode,
  **Autoflower**, and **Lung Room** copy across all 10 translations.

- **Streamlined Field Guide dashboard tab:** Removed the duplicate static
  Markdown phase, substrate, and handbook sections below
  `custom:kraut-control-field-guide-card` and moved the compact `60/60` drying
  & curing checklist directly into the card's **Targets** tab.
- **Inline `60/60` drying terminology explanation:** Explained the classic US
  `60 °F (≈ 15.5 °C) / 60% RH` origin alongside KrautControl's practical indoor
  `18–20 °C / 55–60% RH` target directly in the cockpit drying tip, the Field
  Guide card's checklist and Chapter `08` summary, and `docs/DRYING_AND_CURING.md`.

## [0.8.1] - 2026-12-10

### Changed

- **Redesigned project README:** Rewrote the root `README.md` with a clear
  product pitch, an at-a-glance feature overview, a "How It Works" section
  (architecture diagram, 5-tier safety priority stack, operating modes, and
  growth profiles), a prominent Field Guide section, a requirements →
  installation → 60-second setup walkthrough with a 1-click HACS button,
  hardware compatibility, safety notes, and a grouped documentation index.
- **Field Guide accuracy review (EN & DE, dashboard card & phase tips):**
  - Light: aligned saturation guidance with the cited indoor studies (leaf
    photosynthesis saturates near `900–1000 µmol/m²/s`, whole-plant yield can
    rise further), corrected UV-B claims, and split the canopy PPFD band for
    photoperiod vs. autoflower schedules.
  - Nutrients: corrected the phosphorus plateau to the published `25 mg/L`
    finding and restored original study titles in all references.
  - Training: added Mainlining/Manifolding, cola support, sugar-driven apical
    dominance, label-strength bleach dilution for viroid-safe tool hygiene, and
    replaced the non-standard term "Nodie" with "Nodium".
  - Diagnostics: added broad/russet mites, whiteflies, and Hop Latent Viroid
    (HLVd), reclassified *Pythium* as an oomycete, and corrected powdery
    mildew drivers.
  - Added safety & local-law guidance, long-term storage, UV-B and
    Indica/Sativa myth checks, a grow timeline, and a glossary; replaced
    unsupported percentage claims with qualitative wording and marked
    evidence-light recommendations as plausible rather than proven.
- **Documentation, Support & Security Policy refresh:** Expanded
  `docs/PHASES_AND_VPD.md` (hard RH ceilings and minimum dew-point spreads per
  phase), `docs/SETUP.md` (complete Configure menu), `docs/DIAGNOSTICS.md`
  (debug logging), `docs/REMOVE_INTEGRATION.md` (preserved exports/blueprints),
  `docs/IRRIGATION.md`, `SUPPORT.md`, and added `SECURITY.md`.

### Fixed

- **Inspection light no longer interrupts photoperiod flowering nights:** The
  **Inspection light (10 min)** button is now refused with a translated error
  during the dark period of `stretch`, `early_flower`, and `late_flower`
  (photoperiod genetics), and the engine ignores any pending inspection request
  in that window so the uninterrupted night is never broken.

## [0.8.0] - 2026-12-10

### Added

- **Bilingual Kraut Growing Field Guide (English & German) & In-Dashboard
  Knowledge Base:**
  - Added a 10-chapter (`00–09`) science-backed growing handbook in both
    **English** (`docs/guide/en/`) and **German** (`docs/guide/de/`) with
    chapter introductions, quick reading paths, TL;DR summaries, tables,
    chapter-to-chapter navigation, and 1-click language switching covering
    growbox planning & setup basics, genetics & botany, light/PPFD/DLI, Leaf VPD
    & airflow, substrate choice & crop steering, fertilizer selection/pH/EC,
    canopy training, calm diagnostics/pests/IPM, harvest/`60/60` drying &
    curing, and science vs. bro-science.
  - Added `frontend/field_guide.py` derived directly from
    `resolve_effective_targets` / `PHASE_PROFILES` and `SUBSTRATE_PROFILES`
    (honoring AKF `68% RH` caps, propagation domes, autoflower hours, offsets,
    and custom phase recipes), surfacing contextual phase & substrate tips
    inside every growbox cockpit plus a dedicated **Field Guide** /
    **Kraut-Guide** dashboard tab (toggleable via **Show Kraut Field Guide &
    contextual phase tips in dashboard** under **Configure → Control, Leaf VPD &
    Quiet Hours**).
  - Bundled the zero-dependency interactive Lovelace card
    `custom:kraut-control-field-guide-card` (interactive leaf-symptom & pest
    triage, live PPFD↔DLI and Leaf-VPD/dew-point calculators with 1-click live
    tent sensor prefill, multi-tent active phase/substrate badges, searchable
    10-chapter cards, and live `EN | DE` switching).
- **Camera Report Snapshots (JPEG) & Timelapse GIF:** Linked tent cameras
  (`camera.*` / `image.*`) can now automatically capture `1–2` daily JPEG
  snapshots strictly during scheduled lights-on (never in dark periods), save
  them under `config/kraut_control_exports/snapshots/<growbox>/<run_id>/`,
  compile an animated timelapse `timelapse.gif`, and embed both the timelapse
  and captioned daily grow photos in exported Markdown/JSON/CSV reports. Added
  the on-demand `kraut_control.capture_snapshot` action (with dark-period guard)
  and `include_timelapse` option on `kraut_control.export_run_data`.
- **Grow Run Lifecycle UI, Multi-Run History & Data Export:** Added
  confirmation-protected dashboard buttons (**Finish run (Drying)**,
  **Finish drying (Curing)**, **Start new run**), guided **Options → Manage
  Grow Run** dialogs, drying-safe multi-run archiving (up to 25 runs with phase
  timelines, harvest notes, and drying stats), optional automatic post-harvest
  report backups, and the `kraut_control.export_run_data` action (`JSON`,
  `Markdown`, `CSV` enriched with Home Assistant Long-Term Statistics).
- **Flowering Dark-Period Light-Leak Sensor, Trigger & Blueprint Alert:** Added
  a capability-gated `Flowering dark-period light leak` binary sensor (created
  whenever a tent door sensor is linked), matching
  `kraut_control.dark_period_light_leak` trigger and condition, a conditional
  Cockpit alert card, and immediate alert support in the **Critical Safety &
  Outage Alerts** blueprint.
- **PPFD Sensor Occlusion Guard & Expanded Entity Repairs:** Closed-loop
  `ppfd_target` control now freezes output and flags `ppfd_sensor_occluded` on
  `device_fault` if canopy PPFD drops to `<= 10 µmol/m²/s` while the grow light
  is lit, and **Settings → System → Repairs** now offers 1-click rebinding for
  missing or renamed actuators and outdoor weather entities as well as sensors.

### Changed

- **Direct Thermostat-to-Offset Synchronization:** Adjusting setpoints on the
  growbox `Climate` entity now writes directly to **Day temperature offset**
  (during lights-on) or **Night temperature offset** (during lights-off) instead
  of maintaining a separate hidden offset.
- **Localized, Live-Updating Dashboard & Advisor Visibility:** Localized
  built-in dashboard headings and lifecycle prompts (German & English), added
  live sidebar refreshes on phase/mode/VPD changes, dynamic status tile colors
  for emergencies/overrides/standby, inline `advisor_recommendation` display in
  Advisor mode, and automatic min/max fan speed slider coupling.
- **Full-Range `ppfd_target` Dimming:** `ppfd_target` mode can now scale all the
  way up to **Maximum grow-light intensity** so lower-wattage propagation and
  veg fixtures can reach target canopy PPFD.
- **Cleaner Default Entity List & Coordinator Modularization:** Disabled rarely
  touched expert tuning numbers (`day_leaf_temp_offset`,
  `night_leaf_temp_offset`, and `sunrise_ramp_duration`) by default, split
  `lung_room.py` and `run_lifecycle.py` out of `coordinator.py`, and
  consolidated post-`v1.0` ideas in `docs/dev/IDEAS.md`.

### Fixed

- **Dropdown-Drying Run Archive Protection:** Switching into `Drying` via the
  **Growth phase** selector before calling `finish_run` or `start_new_run` now
  archives the active run instead of overwriting an earlier run's summary, and
  starting a new run from `Drying` refreshes auto-exported reports with drying
  metrics.
- **Phase Mold Ceiling in `condensation_risk`:** The growbox **Condensation /
  mold risk** binary sensor and trigger now activate whenever canopy RH exceeds
  the active phase's mold ceiling (not only on leaf dew-point contact).
- **Power Plausibility & Shared-Plug Deduplication:** Eliminated false
  `grow_light_stuck_on`, `grow_light_no_power`, and `empty_tank` alerts after
  Inspection Light shutoff, during low-wattage sunrise/sunset ramps, or on
  shared tent power strips, and deduplicated `kWh` across all shared power
  sensors.
- **Reload, Shared Lung-Room & Home Assistant `2026.12` Stability:** Single-tent
  reloads no longer drop the sidebar dashboard, manual overrides persist across
  reloads and restarts, post-boot reloads no longer trigger a 90-second startup
  grace blackout, reconfiguring a shared Lung Room syncs sibling growboxes, and
  **Reconfigure** pre-fills live phase/day state using `2026.12`-compatible
  update listeners.
- **Lung-Room Setpoints, TRV Setback, Standby & Export Accuracy:** Propagates
  target temperature and RH setpoints to Lung-Room HVAC/humidifiers, supports
  radiator TRVs without `HVACMode.OFF` via idle temperature setback, tracks DLI
  and 24h drying equilibrium in `Standby`, includes temperature deviations and
  tending-free run averaging in **Climate stability score**, preserves
  historical `last_run_cost`, converts `empty_appliance_tank` Repair notices to
  auto-clearing warnings, and formats Recorder daily export dates in local time.

## [0.7.0] - 2026-12-10

### Added

- **Critical Safety & Outage Alert Blueprint:** Added an importable Home
  Assistant automation blueprint
  (`blueprints/automation/kraut_control/critical_safety_alerts.yaml`) that
  monitors selected growboxes, coupled lung rooms, and irrigation zones for
  device or sensor outages, condensation/mold risk, and irrigation lockouts —
  with configurable confirmation delays and delivery via `notify.*` entities,
  persistent sidebar notifications, or custom mobile-app actions.
- **Device & Sensor Fault Detection (`device_fault`):** Added a new diagnostic
  `Device or sensor fault` binary sensor (with `fault_reasons` and
  `affected_entities` attributes) plus matching `kraut_control.device_fault`
  automation trigger and condition. After the 90-second startup grace window,
  it flags degraded or offline sensors, unavailable actuators, empty appliance
  tanks, and grow-light power faults, and highlights active faults directly in
  the cockpit dashboard.
- **Appliance & Irrigation Pump Power Sensors:** Added optional smart-plug
  power sensor bindings for tent humidifiers and dehumidifiers (**Options →
  Optional Auxiliary Sensors & Camera**) and irrigation pumps (**Irrigation
  Zone** subentry), enabling live empty-tank (`< 2.5 W`) and pump dry-run
  (`< 3 W` after `5 s`) detection as well as run energy tracking.

### Changed

- **Lung-Room Mold Trigger & Condition Support:** The existing
  `kraut_control.condensation_risk` trigger and condition now also match the
  coupled lung room's mold-risk sensor when a lung-room device is targeted.
- **Complete Documentation & Screenshot Refresh:** Updated all user and
  developer guides (including light-intensity modes, subentry entities, trigger
  vs. condition options, and Quality Scale metrics) and separated the Growbox
  and Irrigation Zone device screenshots.

## [0.6.1] - 2026-12-10

### Fixed

- **PPFD Auto-Dimming & Stepped Lights:** Target-PPFD mode now remembers its
  dimming level cleanly across sunrise/sunset ramps, high-temperature dimming,
  and tending pauses, and adjusts smoothly in small steps even on stepped or
  0–10 V dimmers.
- **Safer Stepped Lights & Fans (`select` Entities):** Automatically detects
  common off options (`off`, `inactive`, `0%`, etc.) regardless of order, ignores
  `auto` presets when scaling speed steps, and refuses to guess unknown off
  options on grow lights so flowering dark periods stay protected.
- **Inspection Light & Manual Override Visibility:** Turning on the Inspection
  Light now works in Standby and Curing (with automatic shutoff after 10
  minutes) and stays visible in the status and dashboard so **Resume autopilot**
  is always one tap away; manual overrides on shared Lung-Room devices are now
  shown in the tent's override timer and attributes too.
- **Sidebar Dashboard Refresh & Compatibility:** Multi-tent updates and reloads
  no longer briefly drop a growbox tab when refreshing the sidebar dashboard,
  and custom non-KrautControl panels at the same URL path are left untouched.
- **Fewer False Manual Overrides & Shared Room Stability:** Already-converged
  devices, standby transitions, and multi-tent reloads on shared Lung Rooms no
  longer trigger false manual overrides, and a configured standby fan percentage
  is no longer overridden by a fallback `"low"` preset.
- **Control Visibility & Drying Quiet Hours:** Quiet Hours is now available for
  circulation-only setups, circulation speed sliders are hidden for simple
  on/off switches, and quiet-hours circulation limits are also respected during
  Drying (unless mold protection requires higher airflow).

### Changed

- **Multi-Tent Sidebar Hint:** Clarified in the options UI and documentation
  that with multiple growboxes, the sidebar dashboard toggle must be turned off
  on all growboxes to hide the shared entry.

## [0.6.0] - 2026-12-10

### Added

- **Circulation & Grow-Light Controls:** Added minimum/maximum circulation fan
  speed sliders, a circulation quiet-hours ceiling (automatically overridden if
  mold risk rises), a maximum grow-light intensity slider, and a light intensity
  mode selector (fixed maximum, phase-based presets, or target PPFD).
- **Automatic Lux-to-PPFD Conversion:** Illuminance sensors reporting in `lx`
  are automatically converted to `µmol/m²/s` using a configurable conversion
  factor (default `0.0185`) for DLI tracking and PPFD control.
- **Expanded Lung-Room Telemetry:** Added Lung-Room status (showing the active
  winning tent and whether cooling/drying with room air is feasible), room
  temperature, humidity, VPD, dew point, tent-to-room moisture difference
  (`Δg/m³`), and a room mold-risk alert.
- **Tent Camera & Automatic Sidebar Dashboard:** Added optional growbox camera
  support (with an IR night-vision light-leak reminder) and automatic
  registration of the live **KrautControl** dashboard in the Home Assistant
  sidebar.
- **Inspection Light Status & Richer Status Details:** Added a dedicated
  **Inspection light** controller status along with clear attributes for active
  operating mode, maintenance pause, inspection light timer, and manual holds.
- **More Supported Hardware Types:** Added support for `number` and `select`
  entities on circulation fans, `select` on grow lights, and `number` on
  Lung-Room ventilation.

### Changed

- **Dashboard Redesign:** Reorganized the built-in dashboard with a clearer
  cockpit layout, inline dropdowns and sliders, separate 24-hour VPD and
  temperature/humidity graphs, conditional alert cards that stay hidden when
  inactive, a camera section, and a run telemetry & energy section.
- **Smart Lung-Room Standby Setup:** Replaced the generic standby preset text
  box with a context-aware step that offers your device's actual presets or a
  `0–100%` fan speed slider when *Apply baseline ventilation state* is chosen.
- **Door & Window Open-Delay Debounce:** Added configurable open delays (`30 s`
  default for Lung-Room windows/doors, `10 s` for daytime tent auto-tending) so
  brief walk-throughs do not toggle fans or HVAC, while water leaks and
  flowering dark-period light-leak alerts remain instant.

### Fixed

- **No More False Manual Overrides on Startup:** Added startup stabilization and
  readback filtering so slower polling, MQTT, Zigbee, or Modbus devices do not
  falsely enter manual override when Home Assistant boots or reloads.
- **Meltem Quick-Mode Throttling:** When throttling room ventilation for
  humidification on Meltem quick-mode devices, KrautControl now selects `low`
  instead of `inactive` (*Individual*).

## [0.5.0] - 2026-12-10

### Added

- **Multi-Tent Growbox Autopilot:** Manage one or more independent growboxes
  with a quick 3-step setup wizard (safe to start mid-run using lights-on time
  and current phase day), `Autopilot`, `Advisor` (dry-run), and `Standby`
  modes, plus `Photoperiod` and `Autoflower` support.
- **Smart Climate & Leaf-VPD Control:** Calculates Air VPD, day/night Leaf VPD,
  dew point, condensation risk, and whether Lung-Room or outdoor air can
  actually cool or dry the tent before ramping fans—plus anti-windup exhaust
  control and dehumidifier heat-trap protection.
- **Broad Hardware & Shared Lung-Room Support:** Works with standard Home
  Assistant lights (with minimum dimming floor), fans, switches, dimmers,
  humidifiers, dehumidifiers, AC/heaters, valves, and shading covers—including
  external controller conflict detection and 1-click shared Lung-Room
  coordination across multiple tents.
- **Full Lifecycle, Tending, Drying & Curing:** Built-in target profiles from
  *Seedling* through `60/60` *Drying* and *Curing*, custom phase recipes,
  sunrise/sunset light ramps, high-temperature light dimming/shutoff, DLI and
  carbon-filter wear tracking, 30-minute *Maintenance Pause* and *Inspection
  Light* helpers, and curing-jar burp alerts.
- **Modular Irrigation & Flood Safety:** Per-zone *Interval* and *Pulse & Soak*
  moisture-driven watering with *Standard Soil*, *Living Soil*, and
  *Coco/Rockwool* presets, 5-layer flood/dry-run/daily-cap/sensor-check safety
  lockouts, and optional EC/pH/water-temperature monitoring.
- **Native Home Assistant Experience & Dashboard:** Built-in auto-generated
  dashboard with YAML/JSON export, run lifecycle actions (`start_new_run`,
  `set_phase_day`, `finish_run`), energy and cost tracking, automation
  triggers/conditions, interactive Repair wizards, and 10 UI languages.

[Unreleased]: https://github.com/manndreas/kraut-control/compare/v0.13.0...HEAD
[0.13.0]: https://github.com/manndreas/kraut-control/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/manndreas/kraut-control/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/manndreas/kraut-control/compare/v0.10.1...v0.11.0
[0.10.1]: https://github.com/manndreas/kraut-control/compare/v0.10.0...v0.10.1
[0.10.0]: https://github.com/manndreas/kraut-control/compare/v0.9.2...v0.10.0
[0.9.2]: https://github.com/manndreas/kraut-control/compare/v0.9.1...v0.9.2
[0.9.1]: https://github.com/manndreas/kraut-control/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/manndreas/kraut-control/compare/v0.8.1...v0.9.0
[0.8.1]: https://github.com/manndreas/kraut-control/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/manndreas/kraut-control/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/manndreas/kraut-control/compare/v0.6.1...v0.7.0
[0.6.1]: https://github.com/manndreas/kraut-control/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/manndreas/kraut-control/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/manndreas/kraut-control/releases/tag/v0.5.0
