# Controls, Entities, and Service Actions

KrautControl follows strict **capability-driven entity creation**: entities are
only created for hardware and modules you actually configure.

## Primary Entities (Growbox Device)

| Platform | Entity | Purpose |
| --- | --- | --- |
| `select` | **Operating mode** | Switch between `autopilot`, `advisor` (shadow dry-run), and `standby`. |
| `select` | **Growth phase** | Select any built-in lifecycle phase or custom phase recipe (`recipe:<id>`). |
| `climate` | **Climate** | Shows active phase temperature corridor and current canopy temp/RH; adjusting setpoints applies a temporary offset until the next phase change. |
| `sensor` | **Controller status** (`ENUM`) | Localized discrete controller state (`optimal`, `cooling_passive`, `dehumidifying`, `paused_maintenance`, `inspection_light`, `manual_override`, etc.) with `reason_key`, `operating_mode`, `inspection_light_ends_at`, `manual_override_actuators`, and `advisor_recommendation` attributes. |
| `sensor` | **Leaf VPD** (`kPa`) | Live canopy leaf-to-air vapor-pressure deficit. |
| `sensor` | **Canopy temperature / humidity** | Fused, outlier-filtered tent environment. |
| `button` | **Maintenance pause (30 min)** | Gently holds odor-safe minimum exhaust, pauses active misting/CO2, and dims grow lights to `15%` inspection level while you tend plants. |
| `button` | **Resume autopilot** | Immediately clears Maintenance Pause, Inspection Light, and any active Manual Override holds. |
| `button` | **Inspection light (10 min)** | Created when a grow light is configured; provides bounded safe work light (including during dark drying, curing, or standby inspection) with automatic turn-off and surfaces `inspection_light` status above routine climate actions so **Resume autopilot** remains accessible. |

## Configuration Entities (`EntityCategory.CONFIG`)

Changes take effect immediately in place without reloading the integration:

- **Day / Night temperature offset** (`-5.0..+5.0 °C`)
- **Leaf VPD target offset** (`-0.5..+0.5 kPa`)
- **Day / Night leaf temperature offset** (`°C`)
- **Minimum / Maximum exhaust speed** (`%`, when an exhaust fan is configured)
- **Minimum / Maximum circulation speed** (`%`, when variable-speed or stepped circulation fans are configured)
- **Maximum grow-light intensity** (`%`, when a dimmable grow light is configured)
- **Light intensity mode** (`select`: `manual_percent`, `phase_preset`, or
  bounded `ppfd_target` when a PPFD/Lux sensor is linked)
- **Sunrise / sunset ramp** (`min`, when a dimmable grow light is configured)
- **Quiet hours** (`switch`, when an exhaust or circulation fan is configured)
- **Door-triggered auto-tending** (`switch`, when a tent door contact sensor is configured)
- **Tending inspection dim** (`switch`, when a grow light is configured)

## Coupled Lung Room Entities (`lung_room` Subentry Device)

When a Lung Room is configured, its subentry device exposes:

- **Room status** (`ENUM`: `idle`, `dehumidifying`, `humidifying`, `cooling`,
  `heating`, `ventilation_boost`, `ventilation_throttled`, `mold_guard`,
  `paused_window_open`, `standby`) with multi-tent arbiter attributes
  (`winning_growbox_id`, `cooling_feasible`, `drying_feasible`)
- **Room temperature** (`°C`) & **Room humidity** (`%`)
- **Room mold / condensation risk** (`binary_sensor`)
- **Room VPD** (`kPa`), **Room dew point** (`°C`), **Room absolute humidity**
  (`g/m³`), and **Tent-to-room moisture delta** (`g/m³`)

## Diagnostic Entities (`EntityCategory.DIAGNOSTIC`)

- **Phase day** & **Grow run day**
- **Dew point** (`°C`), **Leaf dew-point spread** (`°C`, disabled by default),
  and **Absolute humidity** (`g/m³`, disabled by default)
- **Climate stability score** (`0–100%`)
- **Daily light integral (DLI)** (`mol/m²/d`, when light or PPFD sensor is configured)
- **Carbon filter weighted wear** (`h`, disabled by default, when exhaust + AKF are configured)
- **Grow run energy** (`kWh`), **Lifetime energy** (`kWh`, `RestoreSensor` for
  the Home Assistant Energy Dashboard), and **Grow run electricity cost** (when
  power telemetry is configured)
- **Maintenance pause ends** & **Manual hold ends** (`TIMESTAMP` countdowns
  rendered live in the browser without Recorder database churn)
- **Condensation / mold risk**, **Sensor fusion degraded**, **Device or sensor
  fault** (with `fault_reasons` and `affected_entities` attributes covering
  degraded/offline sensors, unavailable actuators, empty tanks, and grow-light
  power faults), and **Drying equilibrium reached** (`binary_sensor`)

## Respectful Manual Override Tracking (`event.context`)

Every service call issued by KrautControl carries an internal Home Assistant
`Context`. If you adjust a fan, light, or plug manually (via the Home Assistant
UI, a physical wall switch, or a vendor app), KrautControl detects the external
context and places **only that actuator** into a timed **Manual Hold** (default
`30 min`) instead of fighting you on the next tick.

- Uncontextualized device updates during boot/reload stabilization (`90 s`
  startup grace and `15 s` post-restart settle window) or readbacks already
  converged with the last commanded state are ignored so slow polling, MQTT,
  Zigbee, or Modbus devices do not trigger false overrides.
- Active manual holds on both tent actuators and shared Lung-Room actuators
  appear in **Manual hold ends** (`manual_hold_ends_at`) and the controller
  status `manual_override_actuators` attribute.
- Critical `P0` / `P1` safety interlocks (water leak, thermal shutoff, late-flower
  mold ceiling) always override a manual hold.
- Press **Resume autopilot** at any time to hand control back immediately.

---

## Service Actions

All actions are registered at domain setup (`kraut_control.*`):

### `kraut_control.start_new_run`

Archives any active grow run into `last_run_summary` and resets run day, phase
day, and per-run energy to Day 1.

- **Target:** Growbox entity/device
- **`initial_phase`** *(optional, default `seedling`)*: Starting lifecycle phase.

### `kraut_control.set_phase_day`

Adjusts the elapsed day counter of the active phase (`1–365`), useful when
onboarding an already running tent.

- **Target:** Growbox entity/device
- **`phase_day`** *(required, `1..365`)*: Current day in phase.

### `kraut_control.finish_run`

Archives total run days, flowering days, `kWh`, cost, and stability score, then
transitions the tent into post-harvest `drying` or `curing`.

- **Target:** Growbox entity/device
- **`next_phase`** *(optional, default `drying`)*: `drying` or `curing`.

### `kraut_control.export_dashboard_config`

Returns the complete Python-generated Lovelace `sections` dashboard
(`SupportsResponse.ONLY`) so you can copy it into a custom dashboard if desired.

- **`format`** *(optional, default `yaml`)*: `yaml` or `json`.
