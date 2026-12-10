# Changelog

All notable changes to this project will be documented in this file.

## [0.6.0] - 2026-12-10

### Added

- **Circulation & Grow-Light Controls:** Added configurable minimum/maximum
  circulation fan speed entities (`min_circulation_speed`,
  `max_circulation_speed`), a circulation quiet-hours ceiling
  (`quiet_max_circulation_pct`) with `P1` mold/anti-stagnation override, a
  maximum grow-light intensity slider (`max_light_intensity`), and a
  `light_intensity_mode` selector (`manual_percent`, `phase_preset` auto-scaling
  by growth phase, and bounded opt-in `ppfd_target` control).
- **Lux-to-PPFD Conversion:** Automatically converts illuminance sensors
  reporting in `lx` to `µmol/m²/s` via a configurable `lux_to_ppfd_factor`
  (default `0.0185`) for DLI tracking and PPFD control.
- **Expanded Coupled Lung-Room Telemetry:** Added `lung_room_status` (`ENUM`
  with active arbiter winner and cooling/drying feasibility attributes),
  `lung_room_temperature`, `lung_room_humidity`, `lung_room_vpd`,
  `lung_room_dew_point`, `lung_room_moisture_delta` (`Δg/m³`), and a
  `lung_room_mold_risk` binary sensor.
- **Tent Camera Support & Auto-Registered Sidebar Dashboard:** Added an optional
  `tent_camera` (`camera.*` / `image.*`) auxiliary entity (with an IR
  night-vision light-leak reminder) and automatic registration of the live
  **KrautControl** dashboard in the Home Assistant sidebar (toggleable via
  `register_sidebar_dashboard`).
- **Inspection Light Visibility:** Added `ControllerStatus.INSPECTION_LIGHT` and
  recorder-clean status attributes (`operating_mode`, `maintenance_pause_active`,
  `inspection_light_active`, `inspection_light_ends_at`,
  `manual_override_active`, `manual_override_actuators`).
- **Broadened Actuator Domain Support:** Allowed `number` and `select` entities
  for `circulation_fans`, `select` for `grow_light`, and `number` for
  `room_ventilation_entity`.

### Changed

- **Dashboard UX Overhaul:** Redesigned the generated Lovelace `sections`
  dashboard with clear cockpit hierarchy, inline dropdowns and sliders,
  decoupled 24-hour VPD vs. temperature/humidity graphs, conditional alert
  `visibility` (hiding inactive pause/override/lockout/burp cards), camera view,
  and a dedicated run telemetry & energy section.
- **Smart Lung-Room Standby Flow & De-Branding:** Replaced the unconditional
  free-text standby preset field with a context-aware follow-up step that offers
  real device presets or a `0–100%` fan speed slider only when *Apply baseline
  ventilation state* is selected; generalized vendor-specific UI copy across all
  10 locales while keeping Meltem quick-mode support explicit.
- **Door & Window Contact Open-Delay Hysteresis:** Added configurable
  open-delay debouncing (`30 s` default for Lung-Room windows/doors, `10 s` for
  daytime tent auto-tending) with exact scheduled wakeups so brief walk-throughs
  do not toggle fans or HVAC, while keeping `P0` leak and `P1` flowering
  dark-period light-leak alerts instantaneous.

### Fixed

- **Startup False Manual Overrides:** Hardened `ManualOverrideTracker` with
  startup/reload settle suppression, a `15 s` uncontextualized echo window,
  convergence-aware readback filtering, and first-refresh ordering so slow
  polling, MQTT, Zigbee, or Modbus devices no longer enter `manual_override` on
  boot.
- **Meltem Quick-Mode Throttling:** Mapped humidification ventilation throttling
  on Meltem quick-mode `select` entities to the lowest active preset (`low`)
  rather than `inactive` (*Individual*).

## [0.5.0] - 2026-12-10

### Added

- **Multi-Tent Growbox Autopilot:** Support for `1..N` independent growboxes
  with a 3-step `ConfigFlow` (mid-run safe via `lights_on_time` and `phase_day`),
  `Autopilot`, `Advisor` (shadow dry-run), and `Standby` operating modes, plus
  `Photoperiod` and `Autoflower` genetics handling.
- **Coupled Physics & Sensor Fusion:** Pure Python psychrometrics (Air VPD,
  dynamic day/night stomatal Leaf VPD, dew point, dew-point spread, and
  `g/m³` ventilation feasibility across Growbox, Lung Room, and Outdoor),
  multi-sensor fusion with outlier rejection and offline fallback, and a 5-tier
  priority stack with PI anti-windup and dehumidifier heat-trap protection.
- **Universal Hardware & Lung-Room Support:** Adapters for `light`
  (`min_dim_percent`), `fan`, `switch`, `number`, `select`, `humidifier`,
  `climate`, `valve`, `cover`, external controller mode-conflict detection, and
  shared multi-tent Lung-Room arbitration (`LungRoomSubentryFlow` with 1-click
  room sharing and two-tier standby restore).
- **Lifecycle, Tending, Drying & Curing:** Built-in horticultural profiles from
  *Seedling* through `60/60` *Drying* and *Curing*, custom phase recipes,
  sunrise/sunset ramps, thermal light dimming/shutoff, DLI and AKF wear
  tracking, 30-minute *Maintenance Pause* and *Inspection Light* tending helpers,
  and BLE curing-jar burp alerts.
- **Modular Irrigation & Flood Safety:** Multi-zone irrigation (`Interval` and
  *Pulse & Soak* `Moisture Autopilot`) with *Standard Soil*, *Living Soil*, and
  *Coco/Rockwool* presets, 5-layer safety interlocks (pulse watchdog, persistent
  daily cap, closed-loop `ΔVWC` check, leak cutoff, empty-reservoir guard), and
  read-only EC/pH/water-temperature monitoring.
- **Home Assistant Ecosystem & Dashboard:** All 7 entity platforms with
  recorder-clean `ENUM`/`TIMESTAMP` sensors, `event.context` manual-override
  detection, built-in Lovelace `sections` strategy (`custom:kraut-control`) with
  YAML/JSON export, run lifecycle services (`start_new_run`, `set_phase_day`,
  `finish_run`), lifetime energy/cost tracking, custom triggers and conditions,
  interactive Repair flows, redacted diagnostics, system health, brand assets,
  and 10 UI translations.
