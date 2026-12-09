# Changelog

All notable changes to this project will be documented in this file.

## 0.5.0 — Feature-Complete Release Candidate

### Added

- **Phase 1 — Pure Domain & Physics Engine:** Clock-free psychrometrics (Air &
  dynamic day/night stomatal Leaf VPD, dew-point spread, `g/m³` ventilation
  feasibility, dehumidifier heat-trap model), multi-sensor fusion with outlier
  rejection, and decoupled `Photoperiod` / `Autoflower` phase & substrate
  profiles (`engine/`).
- **Phase 2 — Universal Adapters, Multi-Tent Flows & Persistence:** Adapters for
  `light` (`min_dim_percent`), `fan`, `switch`, `number`, `select`,
  `humidifier`, `climate`, `valve`, `cover`, composite **AC Infinity UIS** and
  **Meltem / HRV** room ventilation, `StartupGraceTracker`, `event.context`
  `ManualOverrideTracker`, 3-step `ConfigFlow`, `OptionsFlow`, 4 modular
  `ConfigSubentryFlow`s (including 1-click Lung-Room sharing), and atomic
  `Store` persistence.
- **Phase 3 — 5-Tier Climate Autopilot, Arbiter, Entities & Simulator:**
  Priority-driven climate/photoperiod controller with PI anti-windup,
  multi-tent `LungRoomArbiter`, tending ergonomics, `60/60` drying & curing jar
  burp alerts, all 7 Home Assistant entity platforms (`select`, `sensor`,
  `binary_sensor`, `number`, `switch`, `button`, `climate`), and standalone
  closed-loop simulator (`tools/simulate_climate.py`).
- **Phase 4 — Modular Irrigation & Substrate Steering:** Pure irrigation state
  machine supporting *Schedule / Interval* and *Pulse & Soak* crop steering
  (*Soil*, *Living Soil*, *Coco/Rockwool*) with 5-layer flood/hardware safety
  watchdogs (including closed-loop `ΔVWC` response verification), read-only
  EC/pH/water-temp drift alerts, and bounded *Water Now* pulses.
- **Phase 5 & 6 — Lovelace Strategy, Ecosystem, Repairs, Brand & Docs:**
  Thin-JS / Fat-Python multi-tent `sections` dashboard (`custom:kraut-control`)
  and YAML/JSON export, run lifecycle actions (`start_new_run`, `set_phase_day`,
  `finish_run`), `RestoreSensor` lifetime energy & cost tracking, custom triggers
  & conditions, interactive Repair flows, redacted diagnostics, system health,
  `icons.json`, local `brand/` assets, 92 Syrupy snapshots, complete user
  documentation suite, and Integration Quality Scale assessment.
