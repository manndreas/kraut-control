# Controls, Entities, and Service Actions

KrautControl follows strict **capability-driven entity creation**: entities are
only created for hardware and modules you actually configure. For native Tile
Card features, Home Assistant Assist voice/text intents, and HomeKit / Google /
Alexa / Matter exposure guidance, see the
[Home Assistant Ecosystem Guide](./HA_ECOSYSTEM.md).

## Where is each setting?

> [!TIP]
> Home Assistant administrators can search, inspect, edit, reset, and export or
> import scalar settings in one place on the built-in **Settings** (`settings`)
> dashboard tab (`custom:kraut-control-settings-card`), with direct inline
> editing for live `EntityCategory.CONFIG` entities and validated scalar
> options, inline confirmation for mid-run or reload-triggering changes, and
> one-tap links into the integration menus for hardware re-binding and
> sub-entries.

KrautControl organizes settings into four layers so day-to-day tuning stays
immediate while structural wiring stays safe:

- **Live controls (`EntityCategory.CONFIG` & Settings Hub):** Adjust fan/light
  bounds, day/night temperature & VPD offsets, quiet-hours toggles, and
  breeze variation immediately in place without reloading via the built-in
  **Settings** tab or the Home Assistant device page (keeping the operational
  dashboard calm and free of rarely-changed tuning tiles).
- **Growbox Options (*Settings → Devices & services → KrautControl →
  Configure*):** Fine-tune sensor fusion, probe placements, auxiliary sensors,
  quiet-hours schedule windows, expert offsets, camera/timelapse, and
  dashboard/auto-export.
- **Setup / Reconfigure (*Reconfigure* on a growbox):** Bind core tent sensors,
  grow light, daily `lights_on_time`, exhaust, circulation, carbon filter, and
  climate appliances.
- **Sub-entries (*Add …* under a growbox):** Attach modular **Lung Room**,
  **Irrigation Zone**, **Custom Phase Recipe**, **Curing container**, or
  **Device Wiring** blocks.

| Topic / Setting | Where to change it | Scope | Takes effect |
| --- | --- | --- | --- |
| **Dashboard, sidebar & Field Guide** (`register_sidebar_dashboard`, `show_field_guide`, auto-export on run finish & format) | **Settings** tab (inline) or **Configure → Control, quiet hours, expert offsets & dashboard → Dashboard, Field Guide & auto-export** | Global *(sidebar & Field Guide in Settings Hub)* / Growbox | Immediate in place *(non-structural options do not reload; global toggles sync all growboxes)* |
| **Operating mode, growth phase & phase day** (`operating_mode`, `growth_phase`, `phase_day`, phase plan) | Live `select` entities & **Cockpit** / **Run & Maintenance** cards; initial phase, phase day & genetics in **Reconfigure (1/3)** and mode in **Reconfigure (3/3)**; `set_phase_day` & `set_phase_plan` actions | Growbox | Live entities, cards & actions: immediate (in place); Reconfigure: reloads entry |
| **Primary tent sensors & placement** (`temp_sensors`, `humidity_sensors`, `sensor_placements`, `fusion_strategy`) | Bind probes in **Reconfigure (1/3)**; assign **Canopy / Upper / Lower / Controller probe / Monitor only** in **Configure → Sensor placement**; set `fusion_strategy` inline in **Settings** tab or **Configure → Control, quiet hours, expert offsets & dashboard** | Growbox | `fusion_strategy` & sensor placements: immediate in place; Reconfigure: reloads entry |
| **Sensor calibration offsets & salt test** (`sensor_calibrations`) | Per-probe software offsets (`±5 °C` temperature, `±15%` RH) and inline **Salt test assistant** under **Settings → Sensors & placement** (or **Field Guide → Calculators → Calibration**) | Growbox *(Lung-Room probes sync across sharing growboxes)* | Immediate in place without reloading |
| **Grow light, intensity & photoperiod** (`grow_light`, `lights_on_time`, upstream mode/power switch; `max_light_intensity`, `light_intensity_mode`, `sunrise_ramp_duration`, `inspection_dim_enabled`; `autoflower_hours_on`, `min_dim_percent`, `heat_limited_light_max_cut_pct`) | Hardware & immediate `lights_on_time` in **Reconfigure (2/3)**; safe gradual shifts inline in **Settings → Light & photoperiod → Shift lights-on time gradually** or via `kraut_control.shift_lights_on_time`; live dimmer ceiling, mode, ramps *(once enabled)* & tending dim inline in **Settings** tab (or on Growbox device); autoflower hours *(autoflower tents)* in **Settings** tab or **Configure → Control, quiet hours, expert offsets & dashboard**, and LED floor & `P3` heat-dim cap in **Settings** tab or its **Expert offsets** section | Growbox | Live entities, gradual shift, `autoflower_hours_on` & `heat_limited_light_max_cut_pct`: immediate in place; `min_dim_percent` & Reconfigure: reloads entry |
| **Exhaust fan & carbon filter** (`exhaust_fan`, `carbon_filter_installed`, advanced mode/power switch/wattage; `min_exhaust_speed`, `max_exhaust_speed`; filter wear reset) | Hardware & carbon-filter toggle in **Reconfigure (2/3)**; live min/max speeds *(variable/stepped fans)* inline in **Settings** tab (or Growbox device / opt-in `section: airflow`); wear reset on **Run & Maintenance** card or `reset_carbon_filter_wear` | Growbox | Live entities & wear reset: immediate; Reconfigure: reloads entry |
| **Canopy circulation & breeze variation** (`circulation_fans`; `min_circulation_speed`, `max_circulation_speed`, `circulation_breeze_variation`) | Fan entities in **Reconfigure (2/3)**; live min/max speeds & opt-in breeze variation switch *(variable/stepped fans)* inline in **Settings** tab (or Growbox device / opt-in `section: airflow`) | Growbox | Live entities: immediate; Reconfigure: reloads entry |
| **Climate targets, Manual setpoints, Leaf VPD & custom recipes** (`day_temp_offset`, `night_temp_offset`, `vpd_offset`; `manual_target_mode`, `manual_target_temp`, `manual_target_rh`, `manual_target_vpd`, `manual_night_temp_drop`; `day_leaf_temp_offset`, `night_leaf_temp_offset`; `propagation_dome_used`; custom phase recipes) | Live day/night temp & VPD offsets and direct Manual targets inline in **Settings** tab (or **Cockpit** when in `manual` mode / **Climate** entity / Growbox device / opt-in `section: offsets`); stomatal leaf offsets & optional manual night drop as disabled-by-default `CONFIG` entities (leaf offsets also in Options); `propagation_dome_used` inline in **Settings** tab or Options; custom phase bands via **Custom phase recipe** sub-entry | Growbox / Sub-entry | Live entities, leaf offsets & `propagation_dome_used`: immediate in place; Sub-entry: reloads entry |
| **Tent climate appliances** (`humidifier`, `dehumidifier`, `heater`, `cooler`; per-appliance wattage plugs) | Appliances in **Reconfigure (3/3)**; same-device power sensors auto-discover automatically, and separate smart-plug power sensors for empty-tank / no-power checks and per-role energy tracking are linked via **Device wiring** sub-entries | Growbox / Sub-entry | Reloads entry |
| **Quiet hours (tent & room)** (Tent `quiet_hours_enabled` switch, start/end window & fan caps; Lung-Room quiet switch, schedule, max quiet ventilation & appliance/cover pause) | Tent arm switch, start/end window & fan caps inline in **Settings** tab or **Configure → Control, quiet hours, expert offsets & dashboard → Bedroom quiet hours**; room schedule in **Lung Room** sub-entry + live switch & ceiling inline in **Settings** tab or on Lung Room device | Growbox / Lung Room | Live arm switches, room quiet ceiling & tent window/caps: immediate in place; Lung Room sub-entry: reloads entry |
| **Coupled Lung Room** (room sensors, optional `room_fire_detectors`, HRV/ERV ventilation, extract fan, odor negative pressure, window contacts, room appliances/covers, standby policy; live mold ceiling, min/max comfort temp, min/max HRV speeds) | Add or edit via **Lung Room** sub-entry *(1-click sharing across tents)*; live limits & quiet ceiling inline in **Settings** tab (or on Lung Room device); configured room fire detectors shown read-only under **Settings → Lung Room** | Shared across tents in room | Live entities: immediate *(synced across sharing tents)*; Sub-entry: reloads entry |
| **Irrigation zones & custom VWC bands** (valve/pump, substrate preset, interval vs. moisture autopilot, soil probe, custom VWC band, pulse/soak/daily watchdogs, reservoir/pump sensors; Water now & Reset lockout) | Add or edit via **Irrigation zone** sub-entry; manual pulse & lockout reset on Zone device and **Irrigation** card | Sub-entry | Buttons: immediate; Sub-entry: reloads entry |
| **Drying & curing containers** (`drying` / `curing` phase; jar/bag hygrometers, optional jar temp, burp alert RH threshold) | Switch phase via **Growth phase** `select` or **Run & Maintenance** card; add or edit containers via **Curing container** sub-entry | Growbox / Sub-entry | Phase switch: immediate; Sub-entry: reloads entry |
| **Cross-device actuator wiring** (`device_binding`: cross-device `mode_select`, `power_switch`, `power_sensor`, display name) | Same-device entities auto-group automatically; link separate HA devices (or assign a standalone custom display name) via **Device wiring** sub-entry | Growbox *(internal sub-entry)* | Reloads entry |
| **Auxiliary sensors, fire detectors, energy & AI Grow Check** (IR leaf temp, door contact + debounce, floor leak, optional tent `fire_detectors`, PPFD/Lux + factor + `nominal_ppfd_umol`, CO₂, outdoor weather/RH, `ai_task.*`, grow-light/tent `power_sensor`; `electricity_price_per_kwh`, `manual_hold_minutes`; `auto_tending_enabled`) | Sensors, tent fire detectors & grow-light/tent power sensor in **Configure → Auxiliary sensors, power monitoring & AI check** *(configured fire detectors also shown read-only under **Settings → Sensors & placement**)*; electricity price & manual hold in **Configure → Control, quiet hours, expert offsets & dashboard**; scalar debounce, Lux factor, nominal PPFD, electricity price & manual hold inline in **Settings** tab; door auto-tending as live `CONFIG` switch | Growbox | Live switch & non-structural options (IR leaf temp, outdoor weather/RH, AI Task, door debounce, Lux factor, electricity price): immediate in place; structural sensors (door, leak, fire detectors, PPFD, CO₂, power, toggling calibrated nominal PPFD on/off) & `manual_hold_minutes`: reloads entry |
| **Camera, timelapse & grow run lifecycle** (`tent_camera` / `tent_cameras` up to 4 cameras, `camera_view`, daily snapshots, per-camera timelapse GIFs; start/finish run, metadata, dry yield, export, actuator pause/exclude) | Up to 4 labeled cameras (`camera.*` / `image.*`) in **Configure → Camera & timelapse**; `camera_view`, snapshots/day & timelapse GIF inline in **Settings** tab; guided run transitions on **Run & Maintenance** / **Grow Journal** cards or via `start_new_run` / `finish_run`; live pause/exclude on **Regulated Devices** card | Growbox | Immediate in place *(non-structural camera options sync sidebar automatically without reloading)* |

## Sensor Calibration Offsets & Guided Salt Test

Administrators can apply per-sensor software calibration offsets to any bound
tent, IR leaf, Lung-Room, or curing-container temperature or humidity probe
under **Settings → Sensors & placement** without reloading Home Assistant:

- **Strict safety bounds & fault-safe application:** Offsets are bounded to
  `−5.0..+5.0 °C` for temperature probes and `−15.0..+15.0%` RH for humidity
  probes. Offsets apply only to physically plausible raw readings before
  multi-probe fusion, VPD/dew-point calculation, curing burp alerts, charts,
  exports, and AI Check telemetry — out-of-range or non-finite raw readings
  remain untouched so an offset can never mask a failing probe.
- **Guided salt-test assistant:** Available inline under **Settings → Sensors &
  placement** and as the **Calibration** tab under **Field Guide → Calculators**.
  Uses Greenspan (1977) temperature-compensated equilibrium curves for saturated
  NaCl (`~75.3%` RH at `25 °C`) and MgCl₂ (`~32.8%` RH at `25 °C`) plus custom
  reference RH values, auto-populates the sensor's **raw** (pre-offset) reading
  to avoid double-counting prior offsets, supports an optional 2nd reference
  point to flag non-linear probe drift (`> 3.0%` spread), and applies the
  computed offset in one click for administrators.
- **Shared Lung-Room sync, audit trail & yearly reminder:** Updating a shared
  Lung-Room probe automatically synchronizes across all linked growboxes.
  Every update or reset records an entry in the Home Assistant **Activity**
  logbook, calibrated sensors display transparent `Raw → corrected` readouts in
  **Settings**, **Regulated devices**, and **Drying & curing**, and probes
  verified more than `365` days ago show a calm recalibration reminder badge.

## Sensor Plausibility Guards

Beyond basic sensor staleness (`60 min`), KrautControl runs four conservative,
clock-free plausibility checks on control-active temperature and humidity probes
(`Monitor only` probes are excluded):

- **Saturated RH hold (`>= 99%` raw RH for `30 min` while drying):** Evaluates
  the pre-offset **raw** humidity reading so a negative calibration offset can
  never mask a condensation-logged capacitive sensor stuck near `100%`. Trips
  after `30 min` while active dehumidification is running (tent dehumidifier on,
  exhaust `>= 40%`, or Lung-Room dehumidification assist), stays latched after
  moisture appliances pause until raw RH drops below `98%` (`1%` clear
  hysteresis), and is exempted during **Propagation / Cloning** and
  **Seedling** when **Propagation dome used** is enabled.
- **Zero-variance flatline (`3 h` during active climate control):** Flags a
  temperature or humidity probe whose raw reading stays completely unchanged
  (`<= 0.001`) for `3 hours` while climate control is actively driving actuators
  or crossing a photoperiod transition (suppressed in **Standby** or idle steady
  state).
- **Implausible jump (`> 5.0 °C` or `> 25.0%` RH within `2 min`):** Absorbs a
  single-tick radio or ADC glitch silently on Tick 1 without faulting, and
  raises a persistent jump fault only if the reading stays outside the threshold
  on subsequent ticks. Suppressed automatically while a linked tent door or
  Lung-Room window contact is open, for a `5-minute` cooldown after closing, and
  during the `90 s` startup grace window.
- **Calibrated multi-probe disagreement:** Surfaces sibling probes within the
  same placement that disagree past `4.0 °C` or `12.0%` RH after calibration
  offsets are applied.

**Graceful degradation:**

- On **multi-probe** setups, only the implausible probe is excluded from fusion
  while remaining healthy probes sustain uninterrupted climate control.
- When **all control RH probes** become implausible (for example on a
  single-probe tent), KrautControl safely pauses RH-driven moisture appliances
  (humidifier and dehumidifier) to prevent blind runaway drying or misting,
  while keeping `P0` emergency cutoffs and `P1` thermal protection
  unconditionally active.
- All four detectors and safe-exemption paths are verified end-to-end by five
  closed-loop regression scenarios in `tools/simulate_climate.py`
  (`saturated_rh_single_probe_guard`, `saturated_rh_multi_probe_fallback`,
  `flatline_sensor_guard`, `implausible_jump_door_safe`, and
  `propagation_dome_high_rh_safe`).

## Primary Entities (Growbox Device)

| Platform | Entity | Purpose |
| --- | --- | --- |
| `select` | **Operating mode** | Switch between `autopilot` (phase automation), `manual` (direct custom VPD, temperature, and/or RH targets with full coupled psychrometrics & `P0`–`P1` safety), `advisor` (shadow dry-run), and `standby`. |
| `select` | **Growth phase** | Select any built-in lifecycle phase or custom phase recipe (`recipe:<id>`). In **Mother-plant mode** (`run_type: mother`), options are restricted to vegetative phases (`propagation`, `seedling`, `early_veg`, `late_veg`). |
| `climate` | **Climate** | Shows active temperature corridor and current canopy temp/RH; adjusting setpoints updates **Manual target temperature** while in `manual` mode (when temperature control is enabled) or **Day/Night temperature offset** in phase modes, and toggling `HVACMode.OFF` / `HVACMode.AUTO` switches between `standby` and `autopilot`. |
| `calendar` | **Run plan** | Strictly read-only Home Assistant calendar (`calendar.<growbox>_run_plan`) projecting completed phases, active & upcoming phase spans, planned phase-end milestones, Photoperiod **Flip to flower (12/12)**, **Expected harvest window** (and optional timed **Advisory harvest slot**), active gradual lights-on shifts, advisory **Heat wave forecast** spans (when an outdoor `weather.*` entity is configured), and grouped sensor recalibration due dates. Returns no events (`off`) in **Standby** mode. |
| `sensor` | **Controller status** (`ENUM`) | Localized discrete controller state (`emergency_fire_shutdown`, `optimal`, `out_of_range`, `cooling_passive`, `dehumidifying`, `paused_maintenance`, `inspection_light`, `manual_override`, etc.) with `reason_key`, localized `status_reason`, `active_priority`, `climate_conflict`, `climate_conflict_label`, `climate_conflict_detail`, `limited_actuators`, `capacity_diagnostics`, `action_hints`, `heat_wave_advisory` *(present only when an active heat-wave forecast advisory applies)*, `lights_on_shift`, `phase_plan_due`, `phase_plan_target_days`, `phase_plan_days`, `operating_mode`, `is_lights_on`, `advisor_recommendation`, `maintenance_pause_active`, `inspection_light_active`, `inspection_light_ends_at`, `manual_override_active`, `manual_override_actuators`, human-readable `manual_override_names`, `excluded_actuators_count`, `excluded_actuators`, `excluded_actuator_names`, and `safety_events` attributes. |
| `binary_sensor` | **Emergency fire shutdown** | `SAFETY` sensor *(created when `fire_detectors` or coupled `room_fire_detectors` are configured)*; turns `on` when a latched `P0` fire shutdown cuts all tent and coupled Lung-Room loads. Attributes expose `origin_zone`, `triggered_at_utc`, `triggered_by_entities`, `active_alarm_entities`, `unavailable_detector_entities`, `can_acknowledge`, and `requires_unavailable_confirm`; enables the `kraut_control.fire_shutdown` trigger and condition. |
| `sensor` | **Leaf VPD** (`kPa`) | Live canopy leaf-to-air vapor-pressure deficit. |
| `sensor` | **Canopy temperature / humidity** | Fused, outlier-filtered tent environment. |
| `sensor` | **Canopy CO₂** (`ppm`) | Live canopy CO₂ concentration *(created when `co2_sensor` is linked in Options)*; drives gentle `P3` Lung-Room fresh-air HRV/ERV boosts on lights-on depletion (`< 400 ppm`) or high canopy CO₂ (`> 1200 ppm`, 24/7). |
| `button` | **Maintenance pause (30 min)** | Gently holds odor-safe minimum exhaust, pauses tent climate appliances, and dims dimmable grow lights to `15%` during lights-on *(when **Tending light dimming** is enabled)* while you tend plants. Requires active control (`autopilot` or `manual`) and is refused during active `P0` safety lockouts. |
| `button` | **Resume Autopilot** | Immediately clears Maintenance Pause, Inspection Light, active Manual Override holds, and any explicit per-device exclusions. |
| `button` | **Inspection light (10 min)** | Created when a grow light is configured; provides bounded safe work light (including during dark drying, curing, or standby inspection) with automatic turn-off and surfaces `inspection_light` status above routine climate actions so **Resume Autopilot** remains accessible. Refused (and ignored by the engine) in read-only **Advisor** mode, during active `P0` safety lockouts, and during a photoperiod flowering dark period (`stretch`, `early_flower`, `late_flower`) so the uninterrupted night is never broken — use a green work light there instead. |

### Run-Plan Calendar (`calendar.<growbox>_run_plan`)

Each growbox exposes a strictly read-only Home Assistant `calendar` entity
(`supported_features = 0`) that appears natively in the Home Assistant Calendar
dashboard, calendar cards, and `calendar` automation triggers (including
advance-offset notifications such as *"Flip tomorrow"*). All events are derived
deterministically from persisted run state without creating a separate task
store or emitting spurious Recorder writes on coordinator ticks:

- **Completed phases:** Closed phases from the active run's `phase_history`
  (automatically merged with the archived cultivation run during post-harvest
  `drying` and `curing`).
- **Active phase & planned end milestone:** All-day span for the active phase
  (extending through today if a phase runs past its planned duration) paired
  with a fixed 1-day **Planned end** milestone anchored to the nominal end date
  so overdue milestones never drift daily.
- **Upcoming phase chain:** Consecutive planned all-day spans for every
  remaining phase in the run plan, shifting automatically whenever the active
  phase extends past its nominal end or you update the phase plan via
  `kraut_control.set_phase_plan`.
- **Flip to flower (12/12) *(Photoperiod only)*:** Dedicated 1-day milestone on
  the projected start date of `stretch` while the run is still in `propagation`,
  `seedling`, `early_veg`, or `late_veg`.
- **Mother-plant mode (`run_type: mother`):** Projects a rolling 30-day
  vegetative span and suppresses planned phase-end, flip-to-flower, and harvest
  milestones.
- **Expected harvest window & timed harvest slot:** All-day harvest window
  anchored to `total_day` (Autoflower) or `flower_day` / projected flip date
  (Photoperiod), centered on `expected_harvest_day` when configured. When
  **Mark harvest-ready** is enabled with `end_of_dark_period` preference, also
  adds a timed **Advisory harvest slot** event (`all_day: false`) for the final
  2 hours before lights-on.
- **Gradual lights-on shift:** All-day span covering remaining daily steps while
  `kraut_control.shift_lights_on_time` is in progress.
- **Heat-wave forecast *(advisory)*:** All-day span covering the projected hot
  window whenever an active outdoor heat-wave advisory is triggered from the
  configured `weather.*` entity (with peak outdoor temperature, threshold, and
  tailored preparation options in the event description).
- **Sensor recalibration due dates:** 1-day milestones (`365` days after each
  bound climate sensor's `calibrated_at` date), grouped per due date so sensors
  calibrated together appear as one concise event.
- **Standby mode:** Emits no events (`state: off`) between runs.

## Configuration Entities (`EntityCategory.CONFIG`)

Changes take effect immediately in place without reloading the integration (and
are persisted in `entry.options`):

| Platform | Entity | Condition Created | Purpose, Source & Behavior |
| --- | --- | --- | --- |
| `number` | **Day temperature offset** | Always | Shifts the active phase's lights-on target temperature band by `-5.0..+5.0 °C` (default `0.0 °C`). Combined with the base profile in `engine/profiles.py`. Ignored while **Operating mode** is `manual`. |
| `number` | **Night temperature offset** | Always | Shifts the active phase's lights-off target temperature band by `-5.0..+5.0 °C` (default `0.0 °C`). Ignored while **Operating mode** is `manual`. |
| `number` | **Leaf VPD target offset** | Always | Shifts the active phase's target Leaf VPD band by `-0.50..+0.50 kPa` (default `0.00 kPa`). Ignored while **Operating mode** is `manual`. |
| `select` | **Manual target axes** | Always | Selects which climate axes are actively controlled in `manual` mode (`temp_vpd`, `temp_rh`, `vpd_only`, `rh_only`, `temp_only`). Prevents thermodynamically overdetermined `Temp + RH + VPD` conflicts while keeping `P0`–`P1` safety guards active. |
| `number` | **Manual target temperature** | Always | Direct temperature setpoint (`12.0–32.0 °C`, `±0.5 °C` band, default `24.0 °C`; auto-seeded from the active phase on first switch into `manual`) used when temperature control is active in `manual` mode. |
| `number` | **Manual target humidity** | Always | Direct relative-humidity setpoint (`25–80%`, `±2%` band, default `55%`, bounded by `P1` carbon-filter/mold ceilings) used when RH control is active in `manual` mode. |
| `number` | **Manual target Leaf VPD** | Always | Direct Leaf VPD setpoint (`0.30–2.20 kPa`, `±0.10 kPa` band, default `1.10 kPa`, active 24/7 with stomatal night ramp) used when VPD control is active in `manual` mode. |
| `number` | **Manual night temperature drop** | Always *(disabled by default)* | Optional lights-off temperature setback (`0.0–8.0 °C`, default `0.0 °C` = 24/7 constant temperature) subtracted from **Manual target temperature** during scheduled dark periods. |
| `number` | **Day leaf temperature offset** | Always *(disabled by default)* | Assumed `T_leaf - T_air` difference during lights-on when no IR leaf sensor is linked (default `−1.5 °C`, range `-5.0..+2.0 °C`; also configurable in Options). |
| `number` | **Night leaf temperature offset** | Always *(disabled by default)* | Assumed `T_leaf - T_air` difference during lights-off (default `0.0 °C`, range `-3.0..+2.0 °C`; smoothly interpolated over 15 min at light transitions; also configurable in Options). |
| `number` | **Minimum exhaust speed** | Variable/stepped exhaust fan | Lower exhaust speed floor (`0–100%`, default `25%`) enforcing odor negative pressure whenever the tent is active (except Standby/Curing). Hidden for binary on/off `switch.*` or non-speed fans; automatically coupled so min never exceeds max. |
| `number` | **Maximum exhaust speed** | Variable/stepped exhaust fan | Hard upper exhaust speed ceiling (`20–100%`, default `100%`) applied across all priority tiers (including `P0`/`P1` purges, e.g. to respect carbon-filter flow ratings, acoustics, or negative-pressure limits); hidden for binary on/off fans and coupled with minimum exhaust speed. When set to `95%` or below and a `P0`/`P1` emergency thermal or mold-guard purge is clipped, the Regulated Devices, Status, and Overview cards escalate a warning chip (*"Safety purge limited by max cap"*) and expose it in `limited_actuators`. |
| `number` | **Minimum circulation speed** | Variable/stepped circulation fan | Lower canopy fan floor (`0–100%`, default `30%`). Hidden for simple on/off `switch` fans; automatically coupled with maximum circulation speed. |
| `number` | **Maximum circulation speed** | Variable/stepped circulation fan | Upper canopy fan ceiling (`10–100%`, default `75%`). Also caps Drying circulation if set below `25%`. |
| `switch` | **Canopy breeze variation** | Variable/stepped circulation fan | Opt-in `P3` wind-effect modulation (`off` by default). Applies a deterministic unipolar sinusoidal gust wave (`+0..+15%` over a `6 min` period, quantized to `5%` steps to protect MQTT/Zigbee/PWM buses) above baseline on variable/stepped fans only — never duty-cycles binary `switch.*` fans, never drops below `min_circulation_speed` or the `20%` flowering anti-stagnation floor, respects quiet-hours and `max_circulation_speed` ceilings, and yields immediately to stratification, RH/heat boosts, `P1` overrides, and the Drying cap. |
| `number` | **Maximum grow-light intensity** | Dimmable/stepped grow light | Upper dimmer ceiling (`10–100%`, default `100%`), and the direct target level when **Light intensity mode** is `manual_percent`. An optional `P3` **Heat-limited light dimming cap** (`0–20%`, default `0%` / off) in the **Settings** tab or **Configure → Control, quiet hours, expert offsets & dashboard → Expert offsets** smoothly trims LED output when cooling authority is saturated without changing `P1`/`P0` thermal limits. |
| `select` | **Light intensity mode** | Dimmable/stepped grow light | Chooses between `manual_percent` (fixed max), `phase_preset` (phase-scaled 25–100%), and `ppfd_target` (opt-in closed-loop PPFD control, unlocked when a PPFD/Lux sensor is linked). |
| `number` | **Sunrise / sunset ramp** | Dimmable/stepped grow light *(disabled by default)* | Fade-in / fade-out duration (`0–90 min`, default `20 min`) applied around `lights_on_time` and lights-off, respecting `min_dim_percent` (once enabled via **Enable in HA** under **Settings → Expert** or on the Growbox device, editable inline in the **Settings** tab). |
| `switch` | **Quiet-hours schedule** | Exhaust or circulation fan | Arms the scheduled quiet-hours fan caps configured in the **Settings** tab or **Configure → Control, quiet hours, expert offsets & dashboard → Bedroom quiet hours** (caps apply only inside the configured start–end window; `P0`/`P1` thermal & mold limits still override). State attributes expose `quiet_hours_start`, `quiet_hours_end`, and `quiet_hours_active_now`. |
| `switch` | **Door-triggered auto-tending** | Tent door sensor linked | When `on` (default `off`), opening the tent door during lights-on (after the configured debounce delay) automatically enters tending mode (pauses tent climate appliances, holds minimum exhaust, and lingers `2 min` after closing). |
| `switch` | **Tending light dimming** | Dimmable/stepped grow light | Controls whether tending mode dims a dimmable grow light (`on` by default): when `on`, pressing **Maintenance pause (30 min)** or triggering **Door-triggered auto-tending** during lights-on automatically dims the grow light to `15%` so bright LEDs do not blind you while working in the tent. When `off`, the grow light stays at its normal scheduled intensity during maintenance. *(Note: the standalone **Inspection light (10 min)** button ignores this switch and turns the light to `15%` for 10 minutes — including during dark Drying, Curing, Standby, Veg, or Autoflower periods — except in read-only **Advisor** mode, during active `P0` lockouts, or during a photoperiod flowering dark period, where it is refused to protect the uninterrupted night.)* |
| `button` | **Acknowledge fire shutdown** | `fire_detectors` or coupled `room_fire_detectors` configured | Administrator-only button (`EntityCategory.CONFIG`) that clears a latched `P0` fire shutdown after physical inspection once all bound detectors have cleared. Refuses while any detector is still alarming (`on`) or while a triggering detector is unavailable (use `kraut_control.acknowledge_fire_shutdown` with `allow_unavailable: true` or the dashboard confirmation prompt if a triggering detector is offline). |

## Coupled Lung Room Entities (`lung_room` Subentry Device)

When a Lung Room is configured, its child device exposes live room telemetry and
in-place `CONFIG` tuning controls (automatically synced across all growboxes
sharing the same Lung Room without reloading):

| Platform | Entity | Category | Source & Calculation |
| --- | --- | --- | --- |
| `sensor` | **Status** (`ENUM`) | Primary | Output of the domain-level `LungRoomArbiter` (`emergency_fire_shutdown`, `idle`, `dehumidifying`, `humidifying`, `cooling`, `heating`, `ventilation_boost`, `ventilation_throttled`, `mold_guard`, `paused_window_open`, `standby`) with attributes `winning_growbox_id`, `active_priority`, `effective_max_room_rh_pct`, `window_open_paused`, `ventilation_throttled`, `quiet_hours_active`, `cooling_feasible`, `drying_feasible`, `pre_cooling_active`, `pre_cooling_offset_c`, `pre_cooling_target_temp_c`, `pre_cooling_detail`, `room_to_tent_gain`, and localized `status_reason` while dynamic pre-cooling is active. |
| `binary_sensor` | **Emergency fire shutdown** | Primary *(when `room_fire_detectors` or linked growbox `fire_detectors` configured)* | `SAFETY` sensor (`lung_room_fire_shutdown`); turns `on` while a latched `P0` fire shutdown cuts all room ventilation and climate loads (holding shading covers in place). Enables the `kraut_control.fire_shutdown` trigger and condition. |
| `sensor` | **Temperature** (`°C`) | Primary | Fused, outlier-filtered ambient temperature from the configured `room_temp_sensors`. |
| `sensor` | **Humidity** (`%`) | Primary | Fused, outlier-filtered relative humidity from the configured `room_humidity_sensors`. |
| `binary_sensor` | **Condensation / mold risk** | Primary | Turns `on` (enabling the `kraut_control.condensation_risk` trigger and condition) when fused room **Humidity** exceeds `max_room_rh_pct` (default `62%`) or room dew-point condensation risk triggers. |
| `sensor` | **Air VPD** (`kPa`) | `DIAGNOSTIC` | Air vapor-pressure deficit calculated from room **Temperature** and **Humidity**. |
| `sensor` | **Dew point** (`°C`) | `DIAGNOSTIC` | Room dew point for wall/window condensation tracking. |
| `sensor` | **Absolute humidity** (`g/m³`) | `DIAGNOSTIC` | Water vapor mass per cubic meter of room air. |
| `sensor` | **Tent-to-room moisture delta** (`g/m³`) | `DIAGNOSTIC` | `AH_growbox - AH_lung_room`. Positive values mean exhausting into the Lung Room actively dries the tent; negative values mean room intake air adds moisture. |
| `number` | **Mold ceiling (max RH)** (`%`) | `CONFIG` | Live room humidity mold limit (`45–75%`, default `62%`), synced across sharing tents. |
| `number` | **Minimum comfort temperature** (`°C`) | `CONFIG` | Lower room comfort guardrail (`12–26 °C`, default `16 °C`), coupled with maximum comfort temperature. |
| `number` | **Maximum comfort temperature** (`°C`) | `CONFIG` | Upper room comfort guardrail (`16–32 °C`, default `26 °C`), coupled with minimum comfort temperature. |
| `number` | **Minimum room ventilation** (`%`) | `CONFIG` *(when room ventilation configured)* | Hygienic baseline room ventilation floor (`0–100%`, default `0%`) maintained even during humidification throttling. |
| `number` | **Maximum room ventilation** (`%`) | `CONFIG` *(when room ventilation configured)* | Comfort/noise ceiling (`10–100%`, default `75%`) for `P3` room ventilation boosts (`P1` room mold alerts still override up to `100%`). |
| `switch` | **Quiet-hours schedule** | `CONFIG` *(when any room actuator configured)* | Arms the scheduled Lung-Room quiet window configured on the Lung Room subentry (caps `P3` room ventilation, optionally pauses noisy room appliances, and suppresses automated shading cover moves only inside the start–end window; `P1` mold safety always overrides). State attributes expose `quiet_hours_start`, `quiet_hours_end`, and `quiet_hours_active_now`. Synced across sharing tents. |
| `number` | **Maximum room ventilation (quiet hours)** (`%`) | `CONFIG` *(when room ventilation configured)* | Quiet-hours upper HRV/ERV ventilation speed (`0–100%`, default `25%`, mapping cleanly to `low` on 4-step HRV units) for normal `P3` demand during Lung-Room quiet hours (`P1` mold alerts still override up to `100%`). Synced across sharing tents. |

> [!NOTE]
> **Room ventilation (`select.*` vs. `fan.*` / `number.*`) during `P0` fire shutdown:**
> When shutting down Lung-Room ventilation on a fire alarm, KrautControl
> selects a true-off option (`off`, `aus`, `stop`, `0`, `0%`) on `select.*`
> preset entities whenever exposed. On units whose `select.*` entity offers
> only `"inactive"` (such as Meltem mode-select entities without a dedicated
> off preset), `"inactive"` returns control to the unit's local controller
> rather than guaranteeing `0 m³/h` airflow stop — bind a `fan.*` or `number.*`
> speed entity (or a hardware cutoff relay) if a guaranteed airflow stop is
> required.

## Irrigation Zone Entities (`irrigation_zone` Subentry Device)

Each configured Irrigation Zone creates a child device (see [Irrigation
Guide](./IRRIGATION.md) for substrate presets and 5-layer watchdogs):

| Platform | Entity | Category | Source & Behavior |
| --- | --- | --- | --- |
| `sensor` | **Irrigation status** (`ENUM`) | Primary | State of the zone state machine (`idle`, `pulsing`, `soaking`, `manual_pulse`, `dark_window_blocked`, `leak_sensor_unavailable`, `sensor_unavailable`, `locked_fire`, `locked_*`, `standby`). |
| `binary_sensor` | **Irrigation safety lockout** | Primary | `PROBLEM` sensor; turns `on` (enabling the `kraut_control.irrigation_lockout` trigger and condition) whenever any of the 5 flood, dry-run, watchdog, daily-cap, or `ΔVWC` interlocks latches. |
| `button` | **Water now (bounded pulse)** | Primary | Triggers a single manual watering shot bounded by `max_pulse_watchdog_seconds` and remaining `daily_max_seconds` (refused in read-only **Advisor** mode, during active lockouts/leaks, empty reservoir, exhausted daily cap, unavailable leak sensor, or while the pump/valve is offline or paused). |
| `sensor` | **Soil moisture** (`%`) | Primary | Live volumetric water content (`VWC %`) read from `soil_moisture_sensor` *(created only when linked)*. |
| `sensor` | **Reservoir EC** (`mS/cm`) | Primary | Read-only electrical conductivity from `ec_sensor` *(created only when linked)*. |
| `sensor` | **Reservoir pH** | Primary | Read-only pH measurement from `ph_sensor` *(created only when linked)*. |
| `sensor` | **Reservoir water temperature** (`°C`) | Primary | Read-only solution temperature from `water_temp_sensor` *(created only when linked)*. |
| `button` | **Reset irrigation lockout** | `CONFIG` | Clears a latched safety lockout and its Repair issue after physical inspection (available only while locked; refuses to clear if a leak or empty-reservoir sensor is still active). |
| `sensor` | **Daily irrigation runtime** (`s`) | `DIAGNOSTIC` | Reboot-persisted cumulative pump runtime today (resets at local midnight). |
| `binary_sensor` | **Reservoir EC/pH/temp drift** | `DIAGNOSTIC` | Turns `on` when EC (`0.4–3.2 mS/cm`), pH (`5.4–6.8`), or water temperature (`16–24 °C`) drifts out of bounds *(created when any reservoir probe is linked)*. |

## Curing Container Entities (`curing_container` Subentry Device)

Each configured curing jar or Grove Bag creates a child device (see [Drying &
Curing Guide](./DRYING_AND_CURING.md)):

| Platform | Entity | Category | Source & Behavior |
| --- | --- | --- | --- |
| `sensor` | **Humidity** (`%`) | Primary | Live relative humidity read from the container's wireless/BLE `container_humidity_sensor`. |
| `sensor` | **Temperature** (`°C`) | Primary | Live temperature read from the container's optional `container_temp_sensor` *(created only when linked)*. |
| `binary_sensor` | **Burp needed** | Primary | `PROBLEM` sensor; turns `on` (enabling the `kraut_control.curing_burp_needed` trigger and condition) whenever container **Humidity** meets or exceeds `burp_alert_rh_pct` (default `64.0% RH`). |

## Device Wiring (`device_binding` Internal Subentry)

Physical devices that expose multiple entities on the same Home Assistant device
(for example an AC Infinity speed `number.*` + mode `select.*`, or a fan paired
with a same-device power `switch.*`) are **auto-grouped** into one logical
actuator automatically, with a duplicate-control guard preventing helper
entities (`mode_select` / `power_switch`) from spawning standalone actuators.

When a physical actuator spans **different** Home Assistant devices — for
example an AC Infinity UIS circulation or exhaust fan (`number.*` speed +
`select.*` mode on the UIS controller) plugged into a separate Shelly/Zigbee
smart plug (`switch.*` relay + `sensor.*` wattage on the smart plug), or a
humidifier/dehumidifier/heater/cooler monitored by a third-party power-metering
plug — add a **Device wiring** (`device_binding`) subentry under **Settings →
Devices & services → KrautControl**:

- **Internal only:** Creates no extra Home Assistant device or entities — it
  enriches the matching configured `control_entity` with optional
  `mode_select`, `power_switch`, `power_sensor` (for empty-tank / no-power
  fault detection and per-role energy tracking), and/or a standalone custom
  `binding_name` (which can also be saved without helper entities to rename an
  actuator in **Regulated Devices**).
- **Auto-absorption & smart-plug wattage discovery:** When a **Device wiring**
  subentry bundles a circulation fan's speed `control_entity`, `mode_select`,
  and/or separate `power_switch`, duplicate circulation-fan entries for those
  helper entities are absorbed automatically into one physical actuator row.
  Leaving `power_sensor` blank automatically discovers any wattage sensor on
  the linked `power_switch` device.
- **Consistent power-switch & unpowered-plug handling:** Any bound
  `power_switch` wraps the control entity in `SwitchedPowerAdapter` (energizing
  the relay before turning on and cutting it cleanly to `0 W` on `0%` /
  `turn_off`, while keeping flowering dark-period light-leak protection intact;
  cannot be paired with a `switch.*` primary control entity). While the
  upstream plug is intentionally off, the paired fan reports as cleanly **Off**
  rather than triggering a false unavailable fault.
- **Dashboard & Settings Hub transparency:** Multi-entity actuators expose
  compact clickable **Mode**, **Plug**, and **Power** `more-info` chips on the
  **Regulated Devices** card (with zero extra chips on simple single-entity
  actuators). In the **Settings** tab, the read-only **Hardware wiring
  overview** marks cross-device bindings explicitly and lists any ambiguous
  multi-entity device groups with their entity IDs so you can pair them via
  **Add device wiring**.

## Diagnostic Entities (`EntityCategory.DIAGNOSTIC`)

| Platform | Entity | Condition Created | Source & Calculation |
| --- | --- | --- | --- |
| `sensor` | **Phase day** | Always | Whole days elapsed since `phase_started_at` (starts at `1`, persisted in `Store`; adjustable via `set_phase_day`). |
| `sensor` | **Run day** | Always | Whole days elapsed since `run_started_at` (starts at `1`, reset by `start_new_run`). Attributes expose active run metadata (`run_id`, `run_number`, `run_name`, `archived_runs_count`) and the most recently archived run (`last_run_*`, including `last_run_drying_days` and `last_run_export_path`). |
| `sensor` | **Dew point** (`°C`) | Always | Magnus-formula dew point calculated from fused **Canopy temperature** and **Canopy humidity**. |
| `sensor` | **Leaf dew-point spread** (`°C`) | Always | `T_leaf - T_dew_point`. Values near or below `2.5–3.5 °C` (phase-dependent) indicate condensation/mold risk on leaves. |
| `sensor` | **Absolute humidity** (`g/m³`) | Always *(disabled by default)* | Water vapor mass per cubic meter of tent air, derived from fused canopy temperature and RH for cross-zone drying/cooling comparisons. |
| `sensor` | **Climate stability score** (`%`) | Always | Live exponential moving average (`0–100%`) tracking how consistently canopy temperature, Leaf VPD, and mold/RH ceilings remain inside the active phase targets (freezes internally and reports `unknown` on sensor dropouts; attributes expose `instant_score`, `run_average_score`, `temp_penalty`, `vpd_penalty`, `mold_penalty`, and `limiting_factor`, and archived run reports record the tending-free time-weighted average across the entire grow run). |
| `sensor` | **Daily light integral (DLI)** (`mol/m²/d`) | PPFD/Lux sensor, or grow light + calibrated `nominal_ppfd_umol` | Cumulative daily photon flux integrated over lights-on time from live PPFD/Lux (`source: measured`, converted via `lux_to_ppfd_factor`) or estimated from fixture dim level when a calibrated 100% canopy PPFD is explicitly configured in Options (`source: estimated`); resets daily at `lights_on_time`. |
| `sensor` | **Carbon filter weighted wear** (`h`) | Exhaust fan + carbon filter enabled *(disabled by default)* | Operating hours weighted by humidity stress above `60% RH` (persisted in `Store`; resettable via the **Run & Maintenance** card or `kraut_control.reset_carbon_filter_wear`). |
| `sensor` | **Run energy** (`kWh`) | Any power sensor linked or auto-discovered | Cumulative `kWh` integrated across bound and device-discovered smart-plug power sensors (light, exhaust, circulation, humidifier, dehumidifier, heater, cooler, irrigation pump; deduplicated if shared) for the current grow run. |
| `sensor` | **Lifetime energy** (`kWh`) | Any power sensor linked or auto-discovered | Monotonic `RestoreSensor` (`TOTAL_INCREASING`) compatible with the Home Assistant Energy Dashboard; never resets on `start_new_run`. |
| `sensor` | **Run electricity cost** | Any power sensor linked or auto-discovered | `Run energy × electricity_price_per_kwh` in your Home Assistant currency. Attributes (`last_run_*`, `archived_runs_count`) also surface the latest archived run's ID, name, days, drying days, kWh, cost, and stability score after `finish_run` or `start_new_run`. |
| `sensor` | **Projected run electricity cost** | Any power sensor linked or auto-discovered | Phase-aware end-of-run electricity cost projection (available once `>= 24 h` of run data have accumulated, or immediately in `curing`) scaling remaining planned phases by light index (`intensity% × hours_on`), measured per-role energy split, archived prior-run phase history, and calibrated 10%-step grow-light dim curves (with `warmup_complete`, `projected_total_kwh`, `projected_total_cost_low`, `projected_total_cost_high`, `forecast_method`, `phase_breakdown`, `role_energy_kwh`, `avg_daily_kwh`, `avg_daily_cost`, and `assumed_remaining_days` attributes). |
| `sensor` | **Maintenance pause ends** (`TIMESTAMP`) | Always | UTC timestamp when an active 30-minute Maintenance Pause expires (`unknown` when inactive); rendered as a live browser countdown without Recorder spam. |
| `sensor` | **Manual hold ends** (`TIMESTAMP`) | Always | Latest UTC expiry timestamp across any tent or shared Lung-Room actuators currently in **Manual Hold** (`unknown` when inactive). |
| `sensor` | **Next light transition** (`TIMESTAMP`) | Grow light linked | Exact DST-safe UTC timestamp of the next scheduled grow-light switch (`unknown` during `0/24` drying/curing or `24/0` continuous light); attributes expose `next_state` (`on`, `off`, `continuous_dark`, `continuous_light`), `hours_on`, `hours_off`, `dark_period_light_leak_guard`, and `lights_on_shift` when a gradual daily shift is active. |
| `binary_sensor` | **Condensation / mold risk** | Always | `PROBLEM` diagnostic sensor; turns `on` (enabling the `kraut_control.condensation_risk` trigger and condition) when `Leaf dew-point spread` drops below the phase safety margin or RH exceeds the phase hard mold ceiling. |
| `binary_sensor` | **Flowering dark-period light leak** | Grow light or tent door sensor linked | `PROBLEM` diagnostic sensor; turns `on` (enabling the `kraut_control.dark_period_light_leak` trigger and condition) if the tent door opens during a photoperiod flowering dark period without **Maintenance pause** active, or if the grow light is observed `on` there after the 2-minute lights-off grace window. |
| `binary_sensor` | **Sensor fusion degraded** | Always | `PROBLEM` diagnostic sensor; turns `on` (after the `90 s` startup grace window) when a primary tent temperature/humidity probe is unavailable, stale, implausible (saturated RH, flatlined, or jumping), rejected as a physical outlier, or disagrees significantly with a sibling probe. |
| `binary_sensor` | **Device or sensor fault** | Always | `PROBLEM` diagnostic sensor; turns `on` (after `90 s` startup grace, enabling the `kraut_control.device_fault` trigger and condition) on degraded, stale, implausible (saturated RH, flatline, or implausible jump), or offline primary/auxiliary/Lung-Room sensors, unavailable or failed actuators, external controller mode conflicts (on exhaust, circulation, or any UIS port), shared Lung-Room config mismatches, occluded PPFD probes, empty appliance tanks (`< 2.5 W` after `90 s`), ghost grow-light power in dark periods (`> 5.0 W`), or near-zero power draw on commanded-on grow lights (`< 8.0 W` at 100%, scaled down to `1.5 W` when dimmed, after `90 s`), exhaust/circulation/room ventilation fans (`< 0.5 W` after `60 s`), heaters/coolers (`< 0.3 W` after `90 s`), or Lung-Room climate appliances (`fault_reasons`, localized `fault_summary`, and `affected_entities` attributes, plus auto-clearing Repair notices). |
| `binary_sensor` | **Drying equilibrium reached** | Always | Turns `on` (enabling the `kraut_control.drying_equilibrium_ready` trigger and condition) once a tent in **Drying (`60/60`)** holds steady within `55–62% RH` for `24` continuous hours without active humidification, dehumidification, or elevated drying exhaust (allowing a 15-minute soft pause for brief interventions before resetting, distinct from sealed curing jars at `58–62% RH`). |
| `binary_sensor` | **Actuator at capacity** | Always | `PROBLEM` diagnostic sensor; turns `on` when an actuator runs continuously at maximum useful output while climate stays outside target (not explained by user caps, intake physics, or mutual conflicts). Attributes expose `at_capacity_roles` and `capacity_states`; enables the `kraut_control.device_at_capacity` trigger and condition. |
| `binary_sensor` | **Action hint active** | Always | Advisory diagnostic sensor (no `PROBLEM` class); turns `on` when KrautControl suggests a live manual intervention (for example opening a window when outdoor air is cooler/drier, closing a window when cold, checking an appliance tank, raising a thermally dimmed light, inspecting a worn carbon filter, manually watering a dry locked/monitor-only zone, or preparing ahead of a forecast heat wave via `prepare_heat_wave` — suppressed during Standby, Curing, tending, and `P0` emergencies; climate hints also skip unavailable canopy telemetry, and tent-door hints are strictly blocked during guarded flowering dark periods and pre-dark purge). Attributes expose `hint_codes` and localized `active_hints` (also mirrored in `sensor.<growbox>_controller_status` as `action_hints`); enables the `kraut_control.action_hint_active` trigger and condition. |
| `binary_sensor` | **Planned phase end reached** | Always | Advisory diagnostic sensor (no `PROBLEM` class); turns `on` once the active growth phase exceeds its planned duration in days from the per-run phase plan (strictly advisory — never switches phases automatically). Attributes expose `active_phase`, `phase_day`, `planned_days`, `overdue_days`, and `phase_plan`; enables the `kraut_control.phase_plan_due` trigger and condition. |
| `binary_sensor` | **Advisory harvest slot open** | Always | Opt-in one-shot advisory diagnostic sensor (no `PROBLEM` class); turns `on` once during the final `2 h` before scheduled lights-on for an active flowering run (`early_flower` or `late_flower`) when `harvest_slot_preference: end_of_dark_period` and **Mark harvest-ready** (`harvest_ready_marked`) are enabled. Never controls lights or switches phases automatically; turns `off` when the slot closes and stays `off` on subsequent mornings until re-armed. Enables the `kraut_control.harvest_slot_open` trigger and condition. |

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
  status `manual_override_actuators` / `manual_override_names` attributes;
  explicitly paused/excluded actuators appear in `excluded_actuators`,
  `excluded_actuator_names`, and `excluded_actuators_count` (and in the
  **Regulated Devices** card).
- Critical `P0` / `P1` safety interlocks (fire shutdown, water leak, thermal
  shutoff, late-flower mold ceiling) always override a manual hold; for
  explicitly excluded devices, `P1`–`P4` routine actions are paused while
  **`P0` emergency cutoffs** (fire shutdown, water leak, `>= 43 °C` thermal
  shutoff, irrigation flood/pulse watchdogs) stay armed.
- Press **Resume Autopilot** at any time to clear maintenance pauses, manual
  holds, and explicit exclusions in one click.

## Canopy Circulation Control Hierarchy

Circulation fans follow a deterministic, safety-first hierarchy surfaced with
live reason labels and interactive limit chips on the **Regulated Devices**
card:

1. **Drying anti-case-hardening lock (`drying_gentle_anti_case_hardening`):**
   During `Drying (60/60)`, circulation caps at `25%` (or `max_circulation_speed`
   / `quiet_max_circulation_pct` if lower) to prevent uneven surface drying. If
   `P1` mold risk triggers during drying, the `20%` anti-stagnation floor still
   takes precedence.
2. **`P1` mold & thermal overrides (`humidity_spike_canopy_boost` /
   `heat_spike_canopy_boost`):** Immediately ramps to `max_circulation_speed`
   (bypassing quiet hours).
3. **`P3` climate boosts (`humidity_spike_canopy_boost` /
   `heat_spike_canopy_boost` / `stratification_mixing_boost`):** Ramps to
   `comfort_max_circ` (quiet-hours bounded) on RH spikes (`> target_rh.high +
   3%`) or exhausted cooling authority, or scales proportionally (`+15..+30 pp`
   in `5%` steps) when multi-probe vertical stratification (`ΔT > 3.0 °C` or
   `ΔRH > 10.0%`) is detected — mixing air quietly before exhaust ramps
   unnecessarily.
4. **`P3` canopy baseline & optional breeze variation (`canopy_baseline_breeze`
   / `canopy_breeze_variation`):** Holds `min_circulation_speed` (respecting
   the `20%` flowering anti-stagnation floor whenever humid). When **Canopy
   breeze variation** is switched on, variable/stepped fans gently modulate with
   a deterministic `6 min` unipolar sinusoidal wave (`+0..+15%`, quantized to `5%` steps,
   clamped inside `[effective_min, comfort_max]`), while pure on/off `switch.*`
   fans stay steady to avoid relay wear.

## "Limited by Your Settings" Transparency

When user-configured bounds (`max_exhaust_speed`, `min_exhaust_speed`,
`max_circulation_speed`, `max_light_intensity`, `min_dim_percent`, Drying
circulation cap, quiet-hours ceilings, or Lung-Room ventilation min/max/quiet
bounds) clip an actuator command by `>= 5 pp`:

- **Safety-purge interaction:** `max_exhaust_speed` remains respected as a
  physical/acoustic ceiling even during `P0` emergency thermal purges and `P1`
  mold-guard purges, but any `>= 5 pp` cap on a `P0`/`P1` purge is immediately
  flagged with a **warning** chip on the **Controller Status**, **Overview**,
  and **Regulated Devices** cards (as well as in the `limited_actuators`
  diagnostic attribute on `sensor.<growbox>_controller_status`). Quiet-hours caps never
  restrict `P0`/`P1` safety purges.
- **No alarm fatigue:** Routine `P2`–`P4` limits appear as a calm **Limited**
  row chip on the **Regulated Devices** card (with a tooltip showing the
  unconstrained demand and a 1-tap `more-info` link to the governing `number`
  or `switch` setting). The **Controller Status** and **Overview** summary
  chips only appear after a limit holds an out-of-band climate or PPFD target
  back for `>= 10 min` (with decay hysteresis) — an intentional `80%` max
  light setting without a PPFD sensor never raises a warning.
- **Setup Advisor priority:** User-capped hours are tracked separately from
  hardware saturation in the growbox runtime store, so **Setup Advisor**
  recommends raising your existing speed, quiet-hours, or intensity limits
  *before* suggesting dedicated hardware upgrades.

## Weather-Forecast Heat-Wave Planning (Advisory)

When an outdoor Home Assistant `weather.*` entity is configured on the growbox
(under **Configure → Auxiliary sensors, power monitoring & AI check** or in the
**Settings** tab), KrautControl periodically reads its multi-day forecast via
`weather.get_forecasts` (preferring `daily` forecasts over `hourly`, cached for
`30 min` with `10 min` error backoff, a `5 s` timeout, and up to `6 h` stale
cache retention; failing silently if the weather integration is unavailable or
lacks forecast support).

- **Strictly advisory — never auto-shifts lights or phases:** KrautControl
  never alters your photoperiod or flowering dark period automatically based on
  weather forecasts. All recommended countermeasures — gradually shifting
  lights to cooler night hours via `kraut_control.shift_lights_on_time` (with a
  suggested 30-minute-snapped lights-on time whenever shifting meaningfully
  reduces 12:00–18:00 afternoon overlap), pre-cooling a coupled Lung Room,
  reducing grow-light intensity, or planning phase/harvest timing — remain
  explicit manual decisions.
- **Conservative, phase- and cooling-capacity-aware thresholds:** No extra
  threshold knob is required. KrautControl derives the outdoor heat-wave
  threshold automatically from the active phase's upper temperature target and
  whether cooling capacity is limited (no active tent or Lung-Room cooler, or
  run diagnostics showing cooling saturation, unmet cooling demand, or recent
  thermal light dimming):
  - **Cultivation phases:** `max(28.0 °C, target_high + 2.0 °C)` when
    cooling-limited, or `max(32.0 °C, target_high + 5.0 °C)` with active
    cooling headroom.
  - **Drying (`60/60`):** `max(26.0 °C, target_high + 5.0 °C)` when
    cooling-limited, or `max(30.0 °C, target_high + 9.0 °C)` with cooling
    headroom.
  - **Curing:** `max(28.0 °C, target_high + 4.0 °C)` when cooling-limited, or
    `max(32.0 °C, target_high + 8.0 °C)` with cooling headroom.
  - An advisory fires over the next 5 calendar days when either at least `2`
    days reach the threshold or a single peak exceeds the threshold by at least
    `3.0 °C` (`warning` severity for `>= 3.0 °C` excess, multi-day heat waves
    starting within `2` days on cooling-limited tents, or multi-day heat waves
    during `late_flower` / `drying`; otherwise `info`). Suppressed completely
    in **Standby** mode.
- **Where heat-wave advisories surface:**
  1. **Live Action Hint (`prepare_heat_wave`):** Appears in
     `binary_sensor.<growbox>_action_hint_active`, on the **Controller Status**
     card (with `mdi:weather-sunny-alert`, localized rich detail tooltip, and
     snooze/dismiss controls), and on the **Overview** card.
  2. **Status Sensor Attribute (`heat_wave_advisory`):** Exposed on
     `sensor.<growbox>_controller_status` only while an advisory is active (`severity`,
     `start_date`, `end_date`, `peak_date`, `peak_temp_c`, `threshold_c`,
     `excess_c`, `hot_days_count`, `days_until_start`, `cooling_limited`,
     `recommendations`, `suggested_lights_on_time`, and `source_entity_id`).
  3. **Daily Grow Digest:** Included as a prioritized `heat_wave_forecast`
     to-do item in `kraut_control.get_daily_digest` and the Daily Grow Digest
     blueprint.
  4. **Run-Plan Calendar (`calendar.<growbox>_run_plan`):** Projected as an
     advisory all-day **Heat wave forecast** span across `start_date` through
     `end_date`.

## Grow Run Lifecycle & Multi-Run History

Every growbox maintains a bounded archive (`run_history`, up to `25` completed
runs) in its versioned Home Assistant `Store`, including optional run/strain
names, phase transition timelines, energy/cost totals, stability scores,
drying durations, and harvest notes — preserving full grow context long after
Home Assistant Recorder's default 10-day purge window.

You can finish a harvest or start your next run directly from the UI without
opening Developer Tools:

- **Dashboard Confirmation Buttons:** In the **Run & Maintenance** card
  (`custom:kraut-control-run-card`) of each growbox's **Run & journal** subview,
  phase-aware buttons (**Finish run (Drying)**, **Finish drying (Curing)**, and
  **New run**) open an inline confirmation bar (`Escape` cancels) before
  executing.
- **Service Actions:** Call `kraut_control.start_new_run`,
  `kraut_control.finish_run`, or `kraut_control.update_run_metadata` from
  Developer Tools or automations to enter a strain/run name, starting phase,
  phase day (e.g., for rooted clones), operating mode, harvest notes, or
  immediate report export.
- **Drying-Safe Archiving:** Finishing a cultivation run into `drying`, then
  later moving to `curing` or calling `start_new_run`, **never** overwrites your
  cultivation archive with `flower_days = 0`. Instead, KrautControl enriches the
  archived run with `drying_days` and `drying_energy_kwh`.
- **Automatic Standby / Manual Recovery:** Calling `start_new_run` while a
  growbox is in `standby` (for example after `curing`) or `manual`
  automatically resumes `autopilot` unless you pass an explicit
  `operating_mode` (while preserving `advisor`).

---

## Service Actions

All actions are registered at domain setup (`kraut_control.*`). Every
growbox-scoped action (all actions except `export_dashboard_config`) accepts
any growbox target (`entity_id`, `device_id`, `area_id`, `floor_id`, or
`label_id`):

### `kraut_control.start_new_run`

Archives any active cultivation run into `run_history` (or attaches drying
metrics if currently in `drying`) and resets run day, phase day, and per-run
energy counters for a fresh grow.

- **Target:** Growbox entity, device, area, floor, or label
- **`initial_phase`** *(optional, default `seedling` for `standard` runs,
  `early_veg` for `mother` runs)*: Starting lifecycle phase (`propagation`,
  `seedling`, `early_veg`, or `late_veg` — `run_type: mother` accepts
  vegetative phases only).
- **`run_type`** *(optional, default `standard`)*: `standard` for a normal
  seed-to-harvest cycle or `mother` for perpetual vegetative mother-plant mode
  (hides phase-plan/harvest deadlines, restricts `select.<growbox>_growth_phase`
  to vegetative phases, blocks `finish_run` and `set_phase_plan`, and uses a
  30-day rolling electricity cost rate).
- **`source_mother_entry_id`** *(optional string, max 128 chars)*: Config-entry
  ID of an active mother growbox when starting a clone run from its cuttings.
- **`source_mother_run_id`** *(optional string, max 128 chars)*: Run ID of the
  source mother run (auto-resolved when `source_mother_entry_id` points to a
  loaded mother growbox).
- **`source_mother_label`** *(optional string, max 128 chars)*: Human-readable
  source mother label (auto-resolved from the linked mother growbox, or entered
  freely for external clones).
- **`run_name`** *(optional)*: Cultivar or batch label stored in run history and
  exported reports.
- **`genetics_type`** *(optional)*: `photoperiod` or `autoflower` for the new
  run (updates the growbox's active genetics setting).
- **`cultivar`** *(optional)*: Strain or cultivar name recorded on the run.
- **`breeder`** *(optional)*: Seedbank or breeder recorded on the run.
- **`plant_count`** *(optional integer, `1..500`)*: Number of plants in the run.
- **`substrate_note`** *(optional)*: Substrate / pot setup note (e.g.
  `Living Soil · 20 L fabric pot`).
- **`phase_day`** *(optional, default `1`, range `1..365`)*: Starting day inside
  `initial_phase` (useful for rooted clones or mid-grow transfers).
- **`operating_mode`** *(optional)*: Explicit mode override (`autopilot`,
  `manual`, `advisor`, `standby`). When omitted, `standby` and `manual`
  automatically resume `autopilot` while `advisor` is preserved.
- **`keep_phase_plan`** *(optional, default `false`)*: Preserve the current
  custom per-phase duration plan instead of resetting to genetics defaults.

### `kraut_control.set_phase_day`

Adjusts the elapsed day counter of the active phase (`1–365`), useful when
onboarding an already running tent.

- **Target:** Growbox entity, device, area, floor, or label
- **`phase_day`** *(required, `1..365`)*: Current day in phase.

### `kraut_control.shift_lights_on_time`

Gradually shifts daily `lights_on_time` across cycles along the shortest path on
the 24-hour clock (including across midnight) without ever shrinking a flowering
dark period: later shifts extend darkness by the daily step, while earlier
shifts shorten the light phase so the ensuing dark period stays full length
(with `P2` Pre-Dark Purge, sunrise/sunset ramps, and camera dark guards aligned
automatically). Once the target is reached, `lights_on_time` syncs back into the
growbox configuration automatically (`SupportsResponse.OPTIONAL`). Home
Assistant administrators can also schedule or cancel a gradual shift inline in
**Settings → Light & photoperiod → Shift lights-on time gradually**.

- **Target:** Growbox entity, device, area, floor, or label
- **`target_time`** *(optional time, required unless `cancel: true`)*: Desired
  wall-clock lights-on time (`HH:MM` or `HH:MM:SS`).
- **`max_minutes_per_day`** *(optional integer, `5..120`, default `30`)*:
  Maximum shift applied per photoperiod cycle in minutes.
- **`cancel`** *(optional boolean, default `false`)*: Abort an active gradual
  shift and keep the currently reached effective `lights_on_time`.

### `kraut_control.set_phase_plan`

Sets editable per-phase planned durations (days) for the active grow run,
powering the **Run & Maintenance** phase-plan timeline, remaining-days energy
forecasts, and optional advisory reminders (including
`binary_sensor.<growbox>_phase_plan_due` and
`kraut_control.phase_plan_due` trigger/condition; `SupportsResponse.OPTIONAL`).
Growth phases **never** switch automatically. Blocked while the active run is in
**Mother-plant mode** (`run_type: mother`).

- **Target:** Growbox entity, device, area, floor, or label
- **`propagation` / `seedling` / `early_veg` / `late_veg` / `stretch` /
  `early_flower` / `late_flower` / `drying`** *(optional integers, `1..365`)*:
  Planned days for each respective phase.
- **`reset_to_defaults`** *(optional boolean, default `false`)*: Clear custom
  overrides and restore the typical Photoperiod (`102 d`, including a `14 d`
  default drying plan within the `10–14 d` window) or Autoflower (`79 d`,
  including `14 d` drying) defaults.

### `kraut_control.finish_run`

Archives total run days, flowering days, phase timeline, `kWh`, estimated cost,
stability score, and optional harvest notes, then transitions the tent into
post-harvest `drying` or `curing` (`standby`). When invoked from `drying`, it
enriches the archived run with drying duration and drying energy rather than
overwriting the cultivation summary. Blocked in **Mother-plant mode**
(`run_type: mother`) — use **Retire mother** (`kraut_control.start_new_run`) to
archive and replace a perpetual mother run.

- **Target:** Growbox entity, device, area, floor, or label
- **`next_phase`** *(optional, default `drying`)*: `drying` or `curing`.
- **`dry_yield_grams`** *(optional number, `0..10000`)*: Optional harvested dry
  weight in grams (automatically computes `g/kWh` efficiency on the archived run).
- **`notes`** *(optional)*: Harvest or drying notes archived with the run.
- **`save_export`** *(optional boolean)*: Save a grow report immediately under
  `config/kraut_control_exports/` (defaults to the growbox's
  **Automatically export grow report on run finish** option).

### `kraut_control.export_run_data`

Exports archived and/or active grow run metadata, phase timelines, energy/cost
totals, drying summaries, and Home Assistant Recorder **Long-Term Statistics**
(daily min/mean/max for canopy temperature, RH, Leaf VPD, dew point, stability,
DLI, coupled Lung Room climate, and irrigation soil moisture)
(`SupportsResponse.ONLY`).

- **Target:** Growbox entity, device, area, floor, or label
- **`run_selection`** *(optional, default `latest`)*: `latest` (most recently
  finished run, or active run if none archived yet), `current`, `all`, or a
  specific `run_id` such as `run-001` (shown in the run title tooltip, `report.json`, and diagnostics).
- **`format`** *(optional, default `json`)*: `json` or `markdown`.
- **`include_statistics`** *(optional, default `true`)*: Query Home Assistant
  Long-Term Statistics for each run's time window (gracefully omitted with an
  honest `statistics_warning` if Recorder is unavailable or excludes sensors).
- **`statistics_resolution`** *(optional, default `day`)*: `day` (compact daily
  min/mean/max buckets) or `hour` (hourly UTC Long-Term Statistics plus
  DST-safe lights-on vs. lights-off day/night splits, Markdown day/night
  summary table, and sparklines).
- **`include_timelapse`** *(optional, default `true`)*: Compile captured JPEG
  snapshots into an animated, time-faithful timelapse GIF (`timelapse.gif`, or
  per-camera `timelapse_<camera_slug>.gif`, `450 ms/day`, splitting multi-shot
  days up to `4` frames/day and holding empty gap days up to `4×` day duration)
  when `save_to_file: true` and at least two non-excluded photos exist for a
  camera, and link it inside Markdown/JSON exports.
- **`save_to_file`** *(optional, default `false`)*: Write the report to
  `config/kraut_control_exports/` and return the saved file path(s).

See [docs/EXPORT_FORMAT.md](./EXPORT_FORMAT.md) for the complete `report.json`
field reference, JSON Schema (`v1`), and versioning policy.

### `kraut_control.capture_snapshot`

Captures an immediate JPEG snapshot from one of the growbox's linked cameras
(defaults to the primary `tent_camera`) into
`config/kraut_control_exports/snapshots/<growbox>/<run_id>/` and records it as
a regular, editable journal entry (tagged `snapshot` by default) with camera
ID/label, run day, growth phase, and live climate telemetry on the active grow
run (`SupportsResponse.OPTIONAL`).

- **Target:** Growbox entity, device, area, floor, or label
- **`allow_dark`** *(optional, default `false`)*: Override the photoperiod
  lights-on guard during non-flowering dark periods. Always refused while the
  photoperiod flowering `dark_period_light_leak_guard` is active (enforced for
  **every** configured camera).
- **`camera_entity_id`** *(optional entity ID)*: Specific configured `camera.*`
  or `image.*` entity to capture from (defaults to the primary camera).
- **`text`** *(optional string, max 1000 chars)*: Optional caption or
  observation saved on the captured snapshot's journal entry.
- **`tags`** *(optional list of strings, max `8` tags, max `32` chars each)*:
  Override the default `["snapshot"]` tag with any combination of preset or
  custom tags.

### `kraut_control.analyze_growbox`

Runs a strictly opt-in, **read-only** advisory growbox review via Home
Assistant's native `ai_task.generate_data` action (supporting local Ollama
models for 100% offline privacy as well as cloud providers), combining live
telemetry, active effective target bands, honest DLI/PPFD sensor status, the
installed hardware capability matrix (`T0`–`T4`), optional Lung Room /
Irrigation / Energy / Long-Term Statistics sections, an optional lights-on tent
camera frame, and optional user-uploaded photos (`SupportsResponse.ONLY`, zero
AI in the control loop, zero Recorder state bloat). The bundled
[`ai_grow_check.yaml`](../blueprints/automation/kraut_control/ai_grow_check.yaml)
automation blueprint calls this same service directly as a single source of
truth.

- **Target:** Growbox entity, device, area, floor, or label
- **`ai_task_entity`** *(optional)*: Override the growbox's configured
  `ai_task.*` entity (configured under **Configure → Auxiliary sensors, power
  monitoring & AI check**).
- **`focus`** *(optional string, max `1000` chars)*: Short optional question or
  focus area — prioritized at the top of the analysis (e.g. *"Check leaf tips
  or night humidity spikes"*).
- **`include_sections`** *(optional list)*: Choose which available context
  sections to send (`live_climate`, `statistics`, `hardware`, `lung_room`,
  `irrigation`, `energy`, `camera`, `journal`). When omitted on turn 1, all
  sections available on the growbox are included (attaching tent cameras only
  while `is_lights_on`, strictly skipped during dark periods); omit `camera` or
  `statistics` from `include_sections` to skip them.
- **`camera_scope`** *(optional: `primary` | `all`, default `primary`)*:
  When `camera` is included, chooses whether to attach only the primary tent
  camera (saves tokens/cost) or all configured tent cameras (up to `4` views,
  sequentially fetched, downscaled within a `<= 1.5 MB` combined JPEG budget,
  and strictly guarded by the same dark-period check for every camera).
- **`attachments`** *(optional list, max `3`)*: Additional user images (for
  example close-up leaf or trichome photos) passed via Home Assistant's
  `MediaSelector` or the Field Guide's authenticated `kraut_control/ai_upload_photo`
  WebSocket. Ephemeral uploads live strictly in memory under
  `media-source://kraut_control/ai_upload/<token>` and are deleted immediately
  in a `finally:` block as soon as the analysis finishes or fails. User photos
  are independent of the tent camera's flowering dark-period guard.
- **`history`** *(optional list of `{role: "user" | "assistant", content: str}`,
  max `6` turns)*: Replays prior turns statelessly over `ai_task.generate_data`
  for follow-up questions while preserving KrautControl's read-only guarantee
  (never uses HA `conversation.process`). Prior turns are validated,
  length-bounded, and wrapped in `<user_question>` / `<previous_answer>`
  delimiters marked as untrusted data. Follow-up turns omit tent-camera
  attachments by default unless `camera` is explicitly listed in
  `include_sections` (still dark-period-guarded).
- **`frozen_context`** *(optional string)*: Reuses the `context_markdown`
  snapshot returned on turn 1 so follow-up questions run against consistent
  telemetry without re-querying Recorder statistics.
- **`refresh_context`** *(optional boolean, default `false`)*: Rebuilds fresh
  live climate and statistics context even when `frozen_context` is supplied.
- **Rate limit & feedback-loop protection:** Enforces at most `1` in-flight
  request per growbox with a `2 s` cooldown interval, and excludes saved
  `ai_check` journal entries from the `journal` context section by default so
  the model never re-ingests its own past outputs as observed facts.

### `kraut_control.acknowledge_fire_shutdown`

Administrator-only action that clears a latched `P0` fire shutdown on the
targeted growbox (and any sibling growboxes sharing the same triggered Lung
Room) after you have physically inspected the growbox and room and resolved
the cause. Refuses unconditionally while any bound detector is still reporting
an active alarm (`on`).

- **Target:** Growbox entity, device, area, floor, or label
- **`allow_unavailable`** *(optional boolean, default `false`)*: Set to `true`
  to confirm clearing the latch when a triggering detector is currently
  `unavailable` or `unknown` (for example after battery depletion or radio
  loss). Without `allow_unavailable: true`, acknowledgement is refused while a
  triggering detector is offline.

> [!IMPORTANT]
> **Safety boundary:** KrautControl's `P0` smoke/heat detector coupling runs
> inside Home Assistant and is an **additional risk-mitigation layer only** —
> never a substitute for certified standalone smoke/heat detectors
> (EN 14604 / UL 217), RCD/GFCI and circuit-breaker electrical protection, or
> hardware-level cutoffs.

### `kraut_control.set_actuator_exclusion`

Temporarily or indefinitely excludes one managed growbox, irrigation, or shared
Lung-Room actuator from routine automation (`P1`–`P4`), or resumes automatic
control immediately (persisted across Home Assistant restarts in the versioned
`Store` and synced across tents sharing the same Lung Room). `P0` emergency
shutoffs (fire shutdown, water leak, `>= 43 °C` thermal cutoff, irrigation
flood/pulse watchdogs) always remain active.

- **Target:** Growbox entity, device, area, floor, or label
- **`actuator_entity_id`** *(required entity ID)*: Managed growbox, irrigation,
  or linked Lung-Room actuator entity ID.
- **`excluded`** *(optional, default `true`)*: `true` to exclude the actuator
  from routine control; `false` to resume Autopilot immediately (also clears
  any active manual hold on that actuator).
- **`duration_minutes`** *(optional number, `1..43200`)*: Optional exclusion
  duration in minutes. Leave omitted when `excluded: true` to pause until
  manually re-enabled.
- **`extend`** *(optional boolean, default `false`)*: When `true` and
  `duration_minutes` is supplied, adds `duration_minutes` onto any remaining
  timed exclusion or active manual hold instead of resetting the timer from now.

### `kraut_control.add_journal_entry`

Records a unified timestamped entry in the active (or archived) grow run's
journal (persisted outside the Recorder in the versioned `Store`, archived
automatically in `LastRunSummary.journal`, included in `Markdown` / `JSON` /
`ZIP` reports and optional AI Grow Check context, and logged in the native Home
Assistant Logbook; `SupportsResponse.OPTIONAL`).

- **Target:** Growbox entity, device, area, floor, or label
- **`title`** *(optional string, max 120 chars)*: Short optional headline shown
  prominently on the timeline card, in Markdown reports, and in Activity Log
  entries (when omitted, the timeline falls back cleanly to the primary tag or
  run day).
- **`content`** *(optional string, max 8000 chars)*: Markdown entry content
  (optional when `title`, photos, trichome split, curing burps, or tags are
  supplied; rendered safely inline via the XSS-sanitized Markdown renderer in
  the Journal card and included directly in Markdown reports).
- **`text` / `body`** *(optional legacy aliases)*: Accepted for backward
  compatibility with existing automations (`text` + `body` together map to
  `title` + `content`; either alone maps to `content`).
- **`tags`** *(optional list of strings, max `8` tags, max `32` chars each)*:
  Combine any preset tags (`note`, `watering_feeding`, `training`,
  `defoliation`, `transplant`, `cuttings`, `ipm`, `milestone`,
  `trichome_check`, `ai_check`, `snapshot`, `phase_change`) with custom
  freeform tags (or leave empty).
- **`cuttings_count`** *(optional integer, `1..500`)*: Number of cuttings taken
  in this journal entry (totals automatically into the run's
  `total_cuttings_taken` counter and works standalone without extra text).
- **`category`** *(optional legacy alias)*: Single preset tag alias used when
  `tags` is omitted.
- **`starred`** *(optional boolean, default `false`)*: Mark the entry as a
  favorite highlight.
- **`trichome_clear_pct` / `trichome_cloudy_pct` / `trichome_amber_pct`**
  *(optional integers `0..100`, all three together summing to `100`)*: Structured
  trichome inspection split saved on any entry, driving the Run card's advisory
  maturity trend and exported in JSON & Markdown grow reports.
- **`attach_snapshot`** *(optional, default `false`)*: Capture a new
  lights-on tent-camera JPEG snapshot and embed it on the entry (strictly
  skipped during dark periods and flowering nights while still saving your
  entry).
- **`use_latest_snapshot`** *(optional, default `false`)*: Attach the most
  recently captured photo of the targeted run instead of taking a new photo.
- **`snapshot_paths`** *(optional list of strings, max `8`)*: Attach one or
  more existing photos from the targeted run to the entry.
- **`exclude_from_timelapse`** *(optional boolean, default `false`)*: Exclude
  camera photo(s) attached to this entry (via `attach_snapshot`,
  `use_latest_snapshot`, or `snapshot_paths`) from compiled run timelapse GIFs
  (synced across entries referencing the same photo).
- **`camera_entity_id`** *(optional entity ID)*: Specific configured camera to
  capture from when `attach_snapshot: true` (defaults to the primary camera).
- **`timestamp`** *(optional ISO string)*: Backdate an entry within the run's
  window; automatically backfills canopy Temp/RH/Leaf-VPD from Home Assistant
  Recorder (with Long-Term Statistics fallback for > 10 days).
- **`run_id`** *(optional string)*: Add a retroactive entry to an archived run
  (or pass `current` / leave empty for the active run; `run_id` is shown in the
  run title tooltip, `report.json`, and diagnostics).
- **`curing_container_ids`** *(optional list of strings)*: Curing container
  subentry IDs burped with this entry so per-container last-burped timestamps
  persist across container renames and run rollovers.

### `kraut_control.update_journal_entry` & `kraut_control.delete_journal_entry`

Edit or permanently delete **any** journal entry — notes, snapshots, trichome
checks, AI checks, or phase changes — on the active run or any archived run
(`SupportsResponse.OPTIONAL`):

- **Target:** Growbox entity, device, area, floor, or label
- **`entry_id`** *(required string)*: Unique identifier of the journal entry to
  update or delete.
- **`run_id`** *(optional string)*: Target run ID (defaults to searching the
  active run, then archived runs).
- **Editable fields on `update_journal_entry`** *(all optional)*: `title`
  (pass empty string or `null` to clear), `content` (plus legacy `text`/`body`
  aliases for backward compatibility), `tags` (or legacy `category` alias),
  `starred`, `timestamp`, `snapshot_paths`, `exclude_from_timelapse` (sets the
  timelapse flag for all camera photos on the entry),
  `media_exclude_from_timelapse` (per-photo `{file_path: bool}` map synced
  across shared references), `trichome_clear_pct`, `trichome_cloudy_pct`,
  `trichome_amber_pct`, and `cuttings_count` (`1..500`, or `null` to clear).
- **Automatic media & timelapse cleanup:** Removing an unreferenced photo from
  an entry or deleting an entry deletes unreferenced JPEGs on disk (shared
  photos stay intact while referenced by another entry), revokes authenticated
  HTTP access immediately, and refreshes or removes affected camera
  `timelapse.gif` files automatically.

### `kraut_control.update_run_metadata`

Updates run metadata or harvest planning fields on the active run or any
archived run (`SupportsResponse.OPTIONAL`):

- **Target:** Growbox entity, device, area, floor, or label
- **`run_id`** *(optional string)*: Target archived run ID (e.g. `run-001`),
  `current`, or leave empty to edit the active run.
- **`run_name` / `cultivar` / `breeder` / `substrate_note`** *(optional
  strings)*: Descriptive labels (pass an empty string or `null` to clear).
- **`genetics_type`** *(optional)*: `photoperiod` or `autoflower` (updates the
  growbox's active photoperiod schedule only when editing the active run).
- **`plant_count`** *(optional integer, `0..500`)*: Plant count (`0` or `null`
  clears).
- **`dry_yield_grams`** *(optional number, `0..10000`)*: Dry harvest weight in
  grams (`0` or `null` clears; automatically calculates `g/kWh` yield
  efficiency).
- **`expected_harvest_day`** *(optional integer, `21..240`, or `0`/`null` to
  clear and use genetics defaults)*: Target flower day (photoperiod) or total
  day (autoflower).
- **`harvest_slot_preference`** *(optional)*: `any_time` or
  `end_of_dark_period`.
- **`harvest_ready_marked`** *(optional boolean)*: Arms or resets the one-shot
  advisory `harvest_slot_open` reminder on the active run.
- **`run_type`** *(optional)*: `standard` or `mother` (switches the run between
  standard lifecycle tracking and perpetual vegetative mother-plant mode).
- **`source_mother_entry_id` / `source_mother_run_id` / `source_mother_label`**
  *(optional strings, pass empty string or `null` to clear)*: Genetics lineage
  link identifying the source mother growbox, mother run ID, and human-readable
  mother label.

### `kraut_control.reset_carbon_filter_wear`

Resets the humidity-weighted activated-carbon filter wear counter back to
`0.0 h` and persists the reset in `Store` after installing a replacement filter.

- **Target:** Growbox entity, device, area, floor, or label

### `kraut_control.reset_setup_recommendations`

Clears accumulated hardware-sizing and saturation observation counters for the
Setup Advisor after upgrading equipment mid-run, without altering run history,
energy totals, or safety state.

- **Target:** Growbox entity, device, area, floor, or label

### `kraut_control.export_dashboard_config`

Returns the complete Python-generated Lovelace `sections` dashboard
(`SupportsResponse.ONLY`) so you can copy it into a custom dashboard if desired.

- **`format`** *(optional, default `yaml`)*: `yaml` or `json`.
- **`language`** *(optional string)*: Optional dashboard language override
  (e.g. `en` or `de`; defaults to Home Assistant's language).

### `kraut_control.get_daily_digest`

Read-only action (`SupportsResponse.ONLY`, non-admin allowed) returning both
structured JSON telemetry and concise localized push-notification text
(`title`, `message`, `has_attention_items`, `is_standby`, `run`, plus
requested sections) for one or more targeted growboxes. The bundled
[`daily_grow_digest.yaml`](../blueprints/automation/kraut_control/daily_grow_digest.yaml)
blueprint calls this action directly.

- **Target:** Growbox entity, device, area, floor, or label (returns a single
  digest object for one growbox, or a combined `digests` envelope for multiple
  growboxes).
- **`include_sections`** *(optional list)*: Any subset of
  `climate_stability` (live canopy climate plus 24-hour Recorder Long-Term
  Statistics stability mean with live EMA fallback), `events_limits` (compact
  status pointer for active critical alerts, device/plausibility faults,
  manual holds/exclusions, and active operational limits), and `todos`
  (irrigation lockouts, manual watering, reservoir drift, curing burps,
  drying equilibrium, phase plan, harvest readiness/window, carbon filter
  wear, overdue sensor recalibration, and stale journal/snapshot reminders —
  never leaking private journal text). Defaults to all three sections. Note:
  `is_standby` reflects `OperatingMode.STANDBY` (between runs) so active
  Curing still delivers jar-burp and journal digests while suppressing passive
  tent climate, limit, and watering noise.
- **`language`** *(optional string)*: Language override (`en` or `de`);
  blank or omitted follows Home Assistant's configured language.
