# First-Run Dogfooding, Hardware Ergonomics & Dashboard UX Plan

> **Status:** Implemented across `engine/`, `adapters/`, platforms, flows, `frontend/`, i18n, and test suite  
> **Parent specification:** [MASTER_PLAN.md](./MASTER_PLAN.md)  
> **Scope:** Startup override hardening, contact-sensor hysteresis, circulation &
> grow-light control parity, de-branding, smart standby presets, Lung-Room
> telemetry, optional tent camera, and Lovelace dashboard UX overhaul.

This plan translates findings from initial local setup and live hardware
dogfooding into concrete, vertical-slice engineering work while preserving all
architectural invariants in [DEVELOPER.md](../DEVELOPER.md) and
[MASTER_PLAN.md](./MASTER_PLAN.md) (ADRs 1–6).

---

## 1. Architectural Guardrails & Non-Negotiables

Every slice in this plan adheres to the existing project rules:

1. **Pure, Clock-Free `engine/`:** All debounce windows, light-intensity curves,
   circulation bounds, and Lung-Room status derivations remain 100% deterministic
   pure functions (`TickSnapshot -> TickResult`) with zero `homeassistant`,
   `datetime.now()`, `time.monotonic()`, or `asyncio` imports.
2. **Concise `<= 3`-Step Initial `ConfigFlow`:** New optional peripherals (such
   as tent cameras) and expert tuning live in `OptionsFlow`, `ConfigSubentryFlow`,
   or `EntityCategory.CONFIG` entities — never bloating the 60-second setup.
3. **Zero Entity Bloat & Recorder Hygiene (ADR-4):**
   - Create entities strictly for configured capabilities.
   - Preserve all existing `entry.entry_id` / `subentry.subentry_id` entity
     `unique_id`s without breaking history or automations.
   - Use `SensorDeviceClass.ENUM`, `SensorDeviceClass.TIMESTAMP`, and static
     structured attributes rather than dynamic text strings or per-minute
     countdown sensors.
4. **Full i18n, Icon & Snapshot Parity:** Update `strings.json`, all 10 locale
   files in `custom_components/kraut_control/translations/` (`ar`, `de`, `en`,
   `es`, `fr`, `it`, `pl`, `pt`, `tr`, `uk`), `icons.json`, and Syrupy snapshots
   together so Hassfest and `test_strings.py` pass at every step.

---

## 2. Hardware Ecosystem Assessment (Brand-Agnosticism)

### 2.1 Tent Controllers & Actuators (Beyond AC Infinity)

Review of common Home Assistant growbox hardware integrations shows **no need
for additional vendor-specific adapters** if generic entity-domain selectors and
composite mode checks are kept vendor-neutral:

| Hardware Ecosystem | Typical HA Integration & Entities | Required Action in KrautControl |
| --- | --- | --- |
| **AC Infinity UIS** (Controller 69 / Pro+) | `number.*` (`0–10`) + `select.*` (`Off`, `On`, `Auto`, `VPD`, `Cycle`, `Schedule`) | Generalize UI copy & adapter naming from *AC Infinity UIS* to a vendor-neutral **External Controller Mode Guard** (still catching autonomous mode conflicts). |
| **Mars Hydro / Spider Farmer / Vivosun** | Tuya / LocalTuya / HACS custom integrations exposing `light.*`, `fan.*`, `switch.*`, `number.*` (`0–100%`), and optional `select.*` mode | Covered by generalized controller-mode select + opening `circulation_fans` and `grow_light` selectors to `number.*` and `select.*`. |
| **Sanlight** (BT / M-Dimmer) & stepped dimmers | BLE / custom integrations exposing `light.*` or discrete `select.*` (`0%`, `20%`, `40%`, `60%`, `80%`, `100%`) | Add `select` domain support to `CONF_GROW_LIGHT` (`["light", "switch", "number", "select"]`). |
| **Prima Klima / Systemair / Ruck EC Fans** & PWM clip fans | ESPHome / Shelly Plus `0–10 V` / Zigbee DAC exposing `fan.*` or `number.*` (`0–10 V`, `0–100%`, `0–255`) | Already scaled dynamically via `min`/`max`/`step` on `NumberActuatorAdapter`; add `number` and `select` domain support to `CONF_CIRCULATION_FANS`. |

### 2.2 Lung-Room Ventilation / KWL Units (Beyond Meltem)

Common residential heat-recovery ventilation (HRV / KWL) integrations in Home
Assistant:

- **Meltem (`meltem_ventilation` / `meltem_cloud`):** Exposes `fan.*` (`0–100%`
  airflow) **and** quick-mode `select.*` (`inactive`, `low`, `medium`, `high`,
  `intensive`). *Important Meltem detail:* `inactive` on the quick-mode `select`
  means *"Individual / leave quick-mode shortcut"*, **not** `0 m³/h` off!
- **Zehnder ComfoAir (`comfoconnect` / ESPHome), Vallox (`vallox`), Brink,
  Bayernluft, Maico:** Expose `fan.*` with `percentage` and/or `preset_modes`
  (such as `away`, `low`, `medium`, `high`, `boost`, `auto`).
- **Helios EasyControls / Wolf CWL / Modbus & KNX KWLs:** Expose either `fan.*`,
  preset `select.*` (`level_0`..`level_4`), or continuous/stepped `number.*`.

**Planned KWL improvements:**

1. Add `number` domain support to `CONF_ROOM_VENTILATION_ENTITY`
   (`["select", "fan", "number"]`) in `RoomVentilationAdapter`.
2. Keep *"Meltem"* only as an explicit example where Meltem quick-mode behavior
   is relevant, while framing all primary field titles generically (e.g.
   *Raumlüftung (Lüfter oder Stufen-Auswahl)*).
3. When throttling Lung-Room ventilation during active humidification
   (`throttle_ventilation`), prefer a configurable **minimum / reduced KWL state**
   (or lowest active preset such as `low` / `away` when `select.*` has
   `inactive` = *Individual*) rather than blindly assuming `select` option `[0]`
   stops airflow.

---

## 3. Critical Engineering & Horticultural Design Guardrails (Review Notes)

Before implementation, three user ideas require deliberate safety refinements to
prevent plant damage or safety regressions:

### 3.1 Guardrail A — Automatic Grow-Light Dimming via Light Sensor (Partial Objection)

- **Risk:** Automatically enabling closed-loop LED dimming whenever a light
  sensor is linked is hazardous in real tents:
  1. **Shadow / Canopy Overgrowth Hazard:** If a fan leaf grows over the probe,
     the sensor tilts, or the grower reaches into the tent, measured light drops
     sharply and a naive closed-loop controller ramps the LED to `100%`,
     bleaching seedlings or heat-stressing flowers.
  2. **Lux vs. PPFD Unit Mismatch:** Cheap Zigbee/BLE illuminance sensors report
     `lx` (`10,000–40,000 lx`), whereas canopy targets are in `µmol/m²/s`
     (`200–900 µmol/m²/s`). Treating raw `lx` as `PPFD` corrupts both DLI
     integration and closed-loop dimming.
- **Safe Design:**
  - Make **Target Light Intensity (`%`)** directly configurable and optionally
    **phase-scaled by default** (e.g. *Seedling* `35%`, *Early Veg* `55%`,
    *Late Veg* `75%`, *Stretch* `85%`, *Early/Late Flower* `100%`, user-tunable).
  - Offer **Sensor-Guided PPFD Control** strictly as an **explicit opt-in mode**
    (never auto-activated silently), bounded hard within
    `[min_dim_percent, max_light_intensity]`, slewed slowly (`<= 2%` per 30 s
    tick), frozen during sunrise/sunset ramps and door-open/maintenance tending,
    and gated on genuine PPFD input (with explicit `device_class != illuminance`
    check or configurable `lux_to_ppfd_factor` instead of mixing `lx` and
    `µmol/m²/s`).

### 3.2 Guardrail B — Circulation Fan Minimum & Quiet-Hours Mold Protection

- **Risk:** Allowing circulation fans to be configured like exhaust with `0%`
  nighttime/quiet-hours shutoff during *Stretch*, *Flower*, or *Drying* creates
  stagnant boundary layers around dense colas right when lights-off temperature
  drops spike local relative humidity — the primary trigger for *Botrytis*
  (bud rot).
- **Safe Design:**
  - Provide full configuration for circulation fans (`min_circulation_speed`,
    `max_circulation_speed`, and Quiet-Hours cap `quiet_max_circulation_pct`).
  - Enforce `P1` mold/condensation priority: whenever `mold_risk` /
    `condensation_risk` is active, circulation overrides Quiet Hours.
  - Preserve the strict `Drying` anti-case-hardening ceiling so high-RH boost
    never blasts drying flowers directly.

### 3.3 Guardrail C — Door/Window Contact Hysteresis vs. Safety Interlocks

- **Agreement & Refinement:** Adding an open-delay debounce (e.g. `30–45 s`)
  before shutting off room ventilation/HVAC or engaging tent auto-tending when a
  room door or tent zipper opens briefly is **essential** to stop relay chatter
  and fan hunting when someone simply walks into the room.
- **Non-Negotiable Exceptions:**
  1. **`P0` Water-Leak Sensors (`leak_sensor`)** must remain **instant (`0 s`)**.
  2. **`P1` Flowering Dark-Period Light-Leak Alerts
     (`flowering_dark_period_door_open`)** must remain immediate (or `<= 2 s`)
     because even 5 seconds of room light entering a photoperiod flowering tent
     during dark hours matters — only *actuator mode switching* is debounced.

---

## 4. Implementation Workstreams (Vertical Slices)

### Slice 1 — Startup Stabilization & False Manual-Override Elimination

**Problem:** On initial startup or reload, `ManualOverrideTracker` starts before
the first tick and only suppresses `user_id=None` state echoes for `3.0 s` with
strict `expected_state` matching. Delayed state reports from polling, MQTT,
Zigbee, BLE, or dimmer ramps (> 3 s, or intermediate brightness/percentage
steps) falsely trigger a 30-minute `Manual Hold`, putting the growbox into
`manual_override` immediately on boot.

**Files:** `adapters/override.py`, `adapters/base.py`, `adapters/entities.py`,
`adapters/composite.py`, `__init__.py`, `const.py`

**Changes:**

1. **Startup & Reload Grace Integration:**
   - Pass `StartupGraceTracker` (or a dedicated setup-stabilization window,
     e.g. while `hass.is_running` is `False` plus `15 s` after first refresh)
     into `ManualOverrideTracker`.
   - During this startup stabilization window, ignore `event.context.user_id is
     None` background attribute/state settlements while **still honoring**
     explicit human UI interactions (`event.context.user_id is not None`).
2. **Convergence-Aware Echo Filtering:**
   - Register an actuator convergence predicate (`is_converged_with_last_command`)
     on `ManualOverrideTracker` from `HardwareAdapter`.
   - When a state-change event arrives with `ctx.user_id is None` (no HA user
     clicked anything): if the entity's new state/attributes **match or move
     within deadband of `_last_applied_command`**, treat it as asynchronous
     hardware readback convergence — **never** a manual override.
3. **Extended Hardware Echo Window:**
   - Increase `DEFAULT_ECHO_SUPPRESSION_SECONDS` from `3.0 s` to `15.0 s` for
     `user_id=None` transitions, and ensure `NumberActuatorAdapter`,
     `SelectActuatorAdapter`, `AcInfinityUisAdapter`, and
     `RoomVentilationAdapter` pass accurate expected states/values when creating
     command contexts.
4. **Activation Order in `async_setup_entry`:**
   - Perform `await coordinator.async_config_entry_first_refresh()` with command
     contexts registered cleanly so initial boot synchronization never self-trips
     an override hold.

---

### Slice 2 — Contact-Sensor Open-Delay Hysteresis (Door / Window Debounce)

**Problem:** Opening a room door linked to `window_sensors` (or a tent door with
auto-tending) triggers `_async_on_critical_sensor_event` at `0 ms`, immediately
turning off room conditioning or restoring transient ventilation snapshots even
when someone only walks through the door for 5 seconds.

**Files:** `const.py`, `engine/models.py`, `engine/controller.py`,
`engine/arbiter.py`, `coordinator.py`, `options_flow.py`, `flow_helpers.py`

**Changes:**

1. **Clock-Free Timestamp Modeling in `ZoneEnvironment`:**
   - Add `contact_open_since_utc: datetime | None = None` to `ZoneEnvironment`
     (`engine/models.py`).
   - In `coordinator.py`, compute `contact_open_since_utc` from Home Assistant
     `State.last_changed` across open contact sensors (`max` or `min` earliest
     currently-open contact sensor `last_changed`).
2. **Configurable Open-Delay Thresholds (`ControllerConfig`):**
   - `window_open_delay_seconds: float = 30.0` (configurable in Lung-Room /
     tuning options, e.g. `0–300 s`, default `30 s`).
   - `auto_tending_open_delay_seconds: float = 10.0` (tent zipper debounce before
     dropping exhaust / dimming lights during daytime auto-tending, paired with
     the existing `120 s` close-linger hysteresis).
3. **Exact Scheduled Wakeup (Zero Polling Lag):**
   - When `contact_open` is `True` but `(now_utc - contact_open_since_utc) <
     delay_s`, `evaluate_tick` keeps normal actuator operation **and** sets
     `next_wakeup_utc = min(next_wakeup_utc, contact_open_since_utc + delay)`!
   - `coordinator.py` schedules an exact point-in-time refresh for pending
     contact debounce deadlines (reusing the `_schedule_pulse_wakeup` timer
     pattern). If the door closes before `30 s`, zero actuators ever switched; if
     it stays open `>= 30 s`, pause engages on the exact second.
   - Keep `leak_detected` (`P0`) and `flowering_dark_period_door_open` (`P1`)
     instant (`0 s` delay).

---

### Slice 3 — Circulation Fan & Grow-Light Configurability

**Problem:** Circulation fans currently use hardcoded speeds (`30%` / `25%` /
`75%`) and only accept `fan`/`switch` entities. Grow lights lack a configurable
maximum/target intensity per phase (always driving to `100%` outside ramps),
lack `select` domain support, and risk misinterpreting Lux sensors as PPFD.

**Files:** `const.py`, `engine/models.py`, `engine/profiles.py`,
`engine/photoperiod.py`, `engine/controller.py`, `number.py`, `select.py`,
`options_flow.py`, `flow_helpers.py`, `coordinator.py`

**Changes:**

1. **Broadened Entity Domain Selectors (`flow_helpers.py`):**
   - `CONF_CIRCULATION_FANS`: `["fan", "switch", "number", "select"]`.
   - `CONF_GROW_LIGHT`: `["light", "switch", "number", "select"]`.
   - `CONF_ROOM_VENTILATION_ENTITY`: `["select", "fan", "number"]`.
2. **Circulation Fan Controls (`EntityCategory.CONFIG` + Options):**
   - Add capability-gated `CONFIG` `number` entities (created only when
     `circulation_fans` is non-empty):
     - `min_circulation_speed` (`0–100%`, step `5%`, default `30%`).
     - `max_circulation_speed` (`10–100%`, step `5%`, default `75%`).
   - Add `quiet_max_circulation_pct` (`10–100%`, default `35%`) to Quiet-Hours
     options in `OptionsFlow -> tuning`, capping circulation speed during sleep
     hours unless `P1` `mold_risk` / `condensation_risk` overrides it.
   - Enforce anti-stagnation protection in `Flower` / `Drying` (minimum safe
     breeze floor when RH is elevated) and clamp `Drying` circulation to
     `min(max_circulation_speed, drying_circulation_pct)`.
3. **Grow-Light Intensity Modes & Phase Scaling:**
   - Add `PhaseProfile.default_light_intensity_pct` to built-in profiles
     (*Seedling* `35%`, *Early Veg* `55%`, *Late Veg* `75%`, *Stretch* `85%`,
     *Early Flower* `100%`, *Late Flower* `95%`, *Drying/Curing* `0%`) and allow
     custom phase recipes to specify `target_light_intensity_pct`.
   - Add capability-gated `CONFIG` entities (created when a dimmable
     `light`/`number`/`select` grow light is configured):
     - `max_light_intensity` (`number`, `10–100%`, step `5%`, default `100%`):
       hard ceiling / manual dimmer target.
     - `light_intensity_mode` (`select`, `EntityCategory.CONFIG`):
       - `manual_percent` (*Feste Maximalstufe* — drives to `max_light_intensity`,
         preserving current behavior as a predictable baseline or `phase_preset`
         as default).
       - `phase_preset` (*Phasen-Automatik* — scales automatically by active
         growth phase, capped by `max_light_intensity`).
       - `ppfd_target` (*PPFD-Sensorregelung* — selectable/active when a PPFD
         sensor is configured; modulates slowly at `<= 2% / tick` toward
         `target_ppfd_umol.midpoint`, strictly clamped to
         `[min_dim_percent, max_light_intensity]`, frozen during ramps and
         tending).
   - **Lux vs. PPFD Safety Fix:** Inspect `device_class == "illuminance"` /
     `unit_of_measurement == "lx"` on `ppfd_sensor` in `coordinator.py`: convert
     `lx` using a configurable `lux_to_ppfd_factor` (default `0.0185` for
     full-spectrum white LEDs, exposed in `auxiliary_sensors` options) instead of
     feeding raw `20,000 lx` as `20,000 µmol/m²/s` into DLI or PPFD control!

---

### Slice 4 — Zero-Bloat Mode & Override Status Visibility

**Problem:** Active 10-minute `Inspection Light` is completely invisible in the
UI, and when `Manual Override` activates, there is no indication of *which*
actuator is held — yet we must not create a flood of extra single-purpose status
entities.

**Files:** `engine/models.py`, `engine/controller.py`, `sensor.py`,
`strings.json`, `translations/*.json`, `icons.json`

**Changes:**

1. **Add `ControllerStatus.INSPECTION_LIGHT` (`"inspection_light"`):**
   - When `inspection_light_until > now_utc` (and no higher-priority `P0`/`P1`
     emergency or `paused_maintenance` headline supersedes it),
     `sensor.<name>_status` displays `"Inspektionslicht aktiv"` /
     `"Inspection light active"` — **zero new entities required**.
2. **Structured, Recorder-Clean `extra_state_attributes` on `sensor.<name>_status`:**
   - Expose static state flags and ISO timestamps (only changing on actual mode
     transitions, causing zero per-tick DB writes):
     - `operating_mode`: `"autopilot" | "advisor" | "standby"`
     - `maintenance_pause_active`: `bool`
     - `inspection_light_active`: `bool`
     - `inspection_light_ends_at`: ISO-8601 `str | None`
     - `manual_override_active`: `bool`
     - `manual_override_actuators`: `tuple[str, ...]` (exact entity/actuator IDs
       currently on hold, making override diagnosis effortless).

---

### Slice 5 — De-Branding & Smart Lung-Room Standby Configuration

**Problem:** Setup strings mention *AC Infinity UIS* even for generic setups, and
the Lung-Room setup forces a required free-text `standby_baseline_preset`
(`"low"`) even when `"Steuerung freigeben"` (`release_only`) is chosen or when a
percentage-only `fan.*` without presets is selected.

**Files:** `subentry_flow.py`, `flow_helpers.py`, `adapters/composite.py`,
`coordinator.py`, `const.py`, `strings.json`, `translations/*.json`

**Changes:**

1. **Vendor-Neutral Wording:**
   - Update `exhaust_fan`, `exhaust_mode_select`, and Repair strings across all
     translations to neutral terminology (e.g. *Abluftventilator oder
     Drehzahl-Entität* / *Controller-Modus-Auswahl (optional, bei externen
     Controllern)*), mentioning AC Infinity only as one parenthetical example in
     `data_description` if helpful, and keeping *Meltem* specifically scoped to
     Meltem quick-mode preset hints.
2. **Two-Step / Context-Aware Standby Baseline in `LungRoomSubentryFlow`:**
   - In the main Lung-Room form (`details` / `reconfigure`), remove the
     unconditional free-text `standby_baseline_preset` field.
   - If `standby_release_policy == "release_only"` (the default), finish
     immediately — zero confusing preset questions!
   - If `standby_release_policy == "apply_baseline_preset"`, transition to a
     compact `standby_preset` step that inspects the selected
     `room_ventilation_entity` in `hass.states`:
     - If `select.*` with `options` or `fan.*` with `preset_modes`: present a
       **`SelectSelector` dropdown** populated with the device's actual options
       (plus custom-value fallback if offline).
     - If percentage `fan.*` or `number.*` without presets: present a
       **`NumberSelector` (`0–100%`, default `25%`)** stored as
       `standby_baseline_fan_pct` and applied via `fan.set_percentage` /
       `number.set_value` in `RoomVentilationAdapter.async_apply_standby()`.

---

### Slice 6 — Expanded Coupled Lung-Room Entity Suite

**Problem:** The `Coupled Lung Room` device currently exposes only a single
diagnostic sensor (`lung_room_absolute_humidity`), hiding fused room conditions,
mold-ceiling breaches, moisture-exchange potential, and multi-tent arbitration
decisions.

**Files:** `engine/models.py`, `engine/arbiter.py`, `sensor.py`,
`binary_sensor.py`, `icons.json`, `strings.json`, `translations/*.json`

**Changes:**

Add a focused, Recorder-clean capability suite to the `Coupled Lung Room`
subentry device (preserving `lung_room_absolute_humidity`'s `unique_id`):

| Platform | Key (`translation_key`) | Category / Class | Purpose |
| --- | --- | --- | --- |
| `sensor` | `lung_room_status` | Primary · `ENUM` | Live room/arbiter state: `idle`, `dehumidifying`, `humidifying`, `cooling`, `heating`, `ventilation_boost`, `ventilation_throttled`, `mold_guard`, `paused_window_open`, `standby`. Includes attributes: `winning_growbox`, `active_priority`, `effective_max_rh_pct`, `cooling_feasible`, `drying_feasible`. |
| `sensor` | `lung_room_temperature` | Primary · `TEMPERATURE` (`°C`) | Fused room intake temperature. |
| `sensor` | `lung_room_humidity` | Primary · `HUMIDITY` (`%`) | Fused room relative humidity. |
| `binary_sensor` | `lung_room_mold_risk` | Primary · `MOISTURE` | Alerts when room RH exceeds `max_room_rh_pct` or room dew-point condensation risk triggers. |
| `sensor` | `lung_room_vpd` | `DIAGNOSTIC` · `PRESSURE` (`kPa`) | Ambient Lung-Room Air VPD. |
| `sensor` | `lung_room_dew_point` | `DIAGNOSTIC` · `TEMPERATURE` (`°C`) | Room dew point for wall/window condensation tracking. |
| `sensor` | `lung_room_absolute_humidity` | `DIAGNOSTIC` · `ABSOLUTE_HUMIDITY` (`g/m³`) | Existing absolute moisture load (unchanged `unique_id`). |
| `sensor` | `lung_room_moisture_delta` | `DIAGNOSTIC` · `g/m³` | `AH_growbox - AH_lung_room`: positive means passive exhaust dries the tent; negative means intake air adds moisture (no `ABSOLUTE_HUMIDITY` device class because signed negative deltas are valid). |

*(Architectural note: All Lung-Room subentry entities remain read-only telemetry
and diagnostics so multi-tent shared Lung Rooms never suffer config-write
desynchronization across sibling `ConfigEntries`.)*

---

### Slice 7 — Optional Tent Camera & Lovelace Dashboard UX Overhaul

**Problem:**

1. Users cannot easily discover how to add the built-in dashboard.
2. The generated dashboard (`frontend/dashboard.py`) renders a flat grid of
   plain tiles without interactive controls, mixes diagnostic day counters into
   primary controls, clutters the screen with inactive reset/resume buttons, and
   squashes `1.2 kPa` VPD flat inside a shared `0–70` Temp/RH `history-graph`.
3. Growbox cameras (`camera.*` / `image.*`) cannot yet be linked and surfaced.

**Files:** `const.py`, `options_flow.py`, `flow_helpers.py`,
`frontend/__init__.py`, `frontend/dashboard.py`, `docs/DASHBOARD.md`,
`strings.json`, `translations/*.json`

**Changes:**

1. **Optional Tent Camera Binding (`CONF_TENT_CAMERA`):**
   - Add `tent_camera` (`EntitySelector(domain=["camera", "image"])`) to
     `OptionsFlow -> auxiliary_sensors`.
   - Include a horticultural safety hint in `data_description` advising growers
     to disable automatic `850 nm` IR night-vision LEDs on cameras inside
     photoperiod flowering tents to prevent dark-period light stress.
2. **One-Click Sidebar Dashboard Registration (`CONF_REGISTER_SIDEBAR_DASHBOARD`):**
   - Automatically register (or offer a default-enabled boolean toggle in
     Options) a built-in Lovelace strategy panel (`kraut-control` in the Home
     Assistant sidebar using `custom:kraut-control`) so the dashboard works out
     of the box after setup without manual Raw YAML pasting, while keeping
     `kraut_control.export_dashboard_config` available for custom dashboards.
3. **Visual & UX Redesign of `build_dashboard_config` (`sections` View):**
   - **Section 1 — Status & Cockpit (Top Priority, Clean Hierarchy):**
     - Prominent status tile (`color` semantic states) + dynamic Markdown/status
       context card showing active mode, photoperiod state, advisor
       recommendation, or active override reason.
     - Interactive `tile` cards with native `features: [{"type": "select-options"}]`
       for **Operating Mode** and **Growth Phase** (1-click switching directly on
       the dashboard).
     - Compact tending action buttons (**Maintenance Pause**, **Inspection Light**).
     - **Conditional Alert Visibility:** Wrap **Resume Autopilot**,
       `maintenance_pause_ends_at`, and `manual_hold_ends_at` in native Lovelace
       `visibility` conditions so they **only appear prominently when a pause,
       inspection light, or manual hold is actually active**!
   - **Section 2 — Canopy Climate & Leaf VPD (Decoupled Scales):**
     - Phase-calibrated **Leaf-VPD Gauge** paired with a dedicated **24h VPD
       sparkline/graph** (separate from `°C` / `%` RH so `0.8–1.4 kPa` curves are
       clearly legible instead of flatlined!).
     - Native **`thermostat`** card (or `target-temperature` feature tile) for
       `growbox_climate`, plus Canopy Temperature, Humidity, Dew Point, and
       Condensation Risk tiles.
   - **Section 3 — Tent Camera** *(rendered only when `tent_camera` is set)*:
     - Native `picture-entity` card (`camera_view: "auto"`, `show_state: false`)
       paired with the `Inspection Light (10 min)` quick button for dark-tent
       checks.
   - **Section 4 — Light & Airflow Controls** *(when actuators exist)*:
     - Interactive `tile` cards with inline `numeric-input` slider features for
       **Max Light Intensity**, **Light Mode**, **Exhaust Min/Max**, **Circulation
       Min/Max**, and **Quiet Hours** switch.
   - **Section 5 — Coupled Lung Room** *(when configured)*:
     - Displays the new **Lung-Room Status**, Room Temp, Room RH, `g/m³` Moisture
       Delta, and Mold Risk indicator.
   - **Section 6 — Irrigation & Post-Harvest** *(when configured)*:
     - Clean per-zone sub-headings, **Water Now** button, live VWC/EC/pH, and
       conditional `visibility` on **Reset Lockout** (only shown when locked out).
   - **Section 7 — Run Progress, DLI & Energy (Secondary Telemetry):**
     - Cleanly groups Grow Day, Phase Day, DLI, Stability Score, kWh, and
       Electricity Cost so diagnostic counters no longer crowd primary controls.
   - **Multi-Tent Overview Tab (`>= 2` Growboxes):**
     - Upgraded per-tent summary cards with inline status, VPD badge, phase,
       canopy temp/RH, optional camera thumbnail, and quick navigation.

---

## 5. Deferred Post-`v1.0` Feature Backlog

Recorded explicitly from dogfooding feedback (not implemented in this iteration):

- [ ] **Dynamic Electricity Price Entity (`CONF_ELECTRICITY_PRICE_ENTITY`):**
  Allow linking an optional `sensor.*` / `input_number.*` tariff entity (e.g.
  Tibber, Awattar, EPEX Spot) in addition to the static `electricity_price_per_kwh`
  fallback. Requires **incremental per-tick cost integration**
  (`run_cost += delta_kwh * max(0.0, current_price)`) persisted in
  `StoredGrowboxState` and `LastRunSummary` so hourly spot-price changes never
  retroactively alter historical kWh costs of the ongoing grow run.

---

## 6. Recommended Execution Order & Verification Plan

Execute in self-contained commits so tests and snapshots stay green throughout:

1. **Step 1 (Core Reliability):** Slice 1 (Startup & Manual-Override fix) +
   Slice 2 (Contact-sensor open-delay hysteresis).
   - *Tests:* `test_adapters.py`, `test_init.py`, `test_engine_controller.py`.
2. **Step 2 (Actuator Control & De-Branding):** Slice 3 (Circulation & Grow-Light
   controls + Lux/PPFD handling) + Slice 4 (`INSPECTION_LIGHT` status &
   attributes) + Slice 5 (De-branding & smart Lung-Room standby flow).
   - *Tests:* `test_engine_profiles.py`, `test_engine_controller.py`,
     `test_flows.py`, `test_strings.py`.
3. **Step 3 (Lung-Room Telemetry, Camera & Dashboard UX):** Slice 6 (Lung-Room
   entity suite) + Slice 7 (Camera option, auto-registered sidebar dashboard,
   and Lovelace `sections` redesign) + documentation updates (`SETUP.md`,
   `CONTROLS.md`, `DASHBOARD.md`, `MASTER_PLAN.md`).
   - *Tests:* `test_coordinator_and_entities.py`, `test_ecosystem.py`,
     `test_snapshots.py` (`--snapshot-update` reviewed line-by-line).

**Mandatory Quality Gates on Completion:**

- `pytest -n auto --dist worksteal --cov --cov-report=term` (`>= 98%` coverage)
- `ruff format --check custom_components tests tools`
- `ruff check custom_components tests tools`
- `mypy`
- `npx --yes pyright@1.1.414 --pythonpath "$(command -v python)" custom_components tests tools`
- `git ls-files -z -- '*.md' | xargs -0 npx --yes markdownlint-cli2@0.24.0`
