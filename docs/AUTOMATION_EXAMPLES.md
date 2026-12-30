# Automation Examples, Blueprints, Triggers, and Conditions

KrautControl runs climate, VPD, photoperiod, Lung Room arbitration, and
irrigation autonomously out of the box. In addition, it provides three
ready-to-use **Automation Blueprints** alongside purpose-built **Triggers**,
**Conditions**, and **Service Actions** for mobile push notifications and
custom workflows. See [`CONTROLS.md`](./CONTROLS.md) for the complete entity
and service-action reference, and [`HA_ECOSYSTEM.md`](./HA_ECOSYSTEM.md) for
Home Assistant Assist voice/text intents, Tile Card features, and smart-home
bridge exposure guidance.

## Recommended Blueprint — Critical Safety & Outage Alerts

Instead of configuring multiple automations manually, import the built-in
[Critical Safety & Outage Alerts Blueprint](../blueprints/automation/kraut_control/critical_safety_alerts.yaml):

[![Import Blueprint](https://my.home-assistant.io/badges/blueprint_import.svg)](https://my.home-assistant.io/redirect/blueprint_import/?blueprint_url=https%3A%2F%2Fraw.githubusercontent.com%2Fmanndreas%2Fkraut-control%2Fmain%2Fblueprints%2Fautomation%2Fkraut_control%2Fcritical_safety_alerts.yaml)

Or copy `blueprints/automation/kraut_control/critical_safety_alerts.yaml` into
`<config>/blueprints/automation/kraut_control/` and create an automation from
**Settings → Automations & scenes → Blueprints**.

Select one or more KrautControl devices (`monitored_devices` — Growbox, Coupled
Lung Room, or Irrigation Zone). What it monitors out of the box:

- **P0 emergency cutoffs (`include_emergency_cutoffs`, default `true`, immediate):**
  Listens to `kraut_control_activity` safety events and alerts immediately on a
  P0 smoke/heat detector fire shutdown (`emergency_fire_shutdown`, covering
  growbox `fire_detectors` and coupled Lung-Room `room_fire_detectors`),
  critical canopy thermal light shutoff (`>= 43 °C`,
  `critical_over_temperature`), or growbox floor water-leak lockout
  (`water_leak_detected`, even when no irrigation zone is configured).
  *(Note: Home Assistant detector coupling and push alerts are an additional
  layer only — never a substitute for certified EN 14604 / UL 217 standalone
  smoke/heat detectors and electrical protection.)*
- **Device or sensor fault (`kraut_control.device_fault`, `include_device_fault`, default `true`, `fault_for` default `2 min`):**
  Alerts when sensors degrade, go stale, or go offline, bound actuators become
  unavailable or fail commands, a controller mode conflict or occluded PPFD
  sensor occurs, a humidifier tank runs empty or a dehumidifier tank is full, or
  an actuator/grow-light power fault is detected.
- **Condensation or mold risk (`kraut_control.condensation_risk`, `include_mold_risk`, default `true`, `mold_for` default `5 min`):**
  Alerts when growbox humidity/dew-point spread or a selected coupled Lung Room
  enters the mold danger zone.
- **Irrigation safety lockout (`kraut_control.irrigation_lockout`, `include_irrigation_lockout`, default `true`, immediate):**
  Alerts immediately when an irrigation zone latches a water leak, pulse
  watchdog, daily runtime cap, missing soil-moisture response, or empty
  reservoir lockout.
- **Flowering dark-period light leak (`kraut_control.dark_period_light_leak`, `include_light_leak`, default `true`, immediate):**
  Alerts immediately if a linked tent door opens, or the grow light stays on,
  during a photoperiod flowering dark period without **Maintenance pause**
  active.
- **Live manual action hints (opt-in — `kraut_control.action_hint_active`, `include_action_hints`, default `false`):**
  Optionally notifies when KrautControl raises a live manual intervention hint
  (for example, opening a window or servicing an appliance tank).

Alerts can be sent to Home Assistant sidebar notifications
(`create_persistent_notification`, default `true`), `notify.*` entities via
`notify.send_message` (`notify_entities`), and/or custom `additional_actions`
such as `notify.mobile_app_*` using the `{{ alert_title }}`,
`{{ alert_message }}`, `{{ alert_kind }}`, and `{{ device_name }}` template
variables.

## Optional Blueprint — Read-Only AI Grow Check (via Home Assistant `ai_task`)

KrautControl's control loop is **100% local, offline, and deterministic** (zero
AI in control). If you *optionally* want an on-demand or scheduled advisory
review of your run telemetry and lights-on tent photo(s) using whatever AI
provider you configured in Home Assistant (including **local Ollama** vision
models for 100% offline privacy, or OpenAI / Claude / Gemini), import the
[Optional AI Grow Check Blueprint](../blueprints/automation/kraut_control/ai_grow_check.yaml):

[![Import AI Grow Check Blueprint](https://my.home-assistant.io/badges/blueprint_import.svg)](https://my.home-assistant.io/redirect/blueprint_import/?blueprint_url=https%3A%2F%2Fraw.githubusercontent.com%2Fmanndreas%2Fkraut-control%2Fmain%2Fblueprints%2Fautomation%2Fkraut_control%2Fai_grow_check.yaml)

Or copy `blueprints/automation/kraut_control/ai_grow_check.yaml` into
`<config>/blueprints/automation/kraut_control/`.

Key guardrails and options built into the blueprint:

- **Strictly opt-in & read-only:** Targets any KrautControl entity on the
  growbox (`growbox_entity`), calls `kraut_control.analyze_growbox`, and never
  modifies any growbox controls, setpoints, or `P0`–`P4` safety limits.
- **Selectable context (`include_sections`):** Pick which telemetry sections to
  share (`live_climate`, `statistics`, `hardware`, `lung_room`, `irrigation`,
  `energy`, `camera`, `journal` — all 8 enabled by default; unconfigured
  subsystems are skipped automatically).
- **Dark-period safe:** Supports `camera_scope: primary` (default) or `all` on
  multi-camera tents, attaching camera frame(s) only when lights are confirmed
  on; during dark periods it sends telemetry only and never turns on any lights.
- **On-demand by default:** `enable_scheduled_check` is `false` by default so
  you keep full control over privacy and token usage (trigger manually from a
  dashboard button or enable the optional `schedule_time`, default `12:00:00`).
- **Flexible delivery:** Supports an optional `ai_task_entity` override,
  `custom_focus`, sidebar notifications (`create_persistent_notification`,
  default `true`), `notify.*` entities via `notify.send_message`
  (`notify_entities`), and custom `additional_actions` using `{{ ai_title }}`,
  `{{ ai_report }}`, and `{{ ai_response }}`.

## Optional Blueprint — Daily Grow Digest

Receive one concise, localized morning summary per growbox without having to
open the dashboard — backed by KrautControl's read-only
`kraut_control.get_daily_digest` service. Import the
[Daily Grow Digest Blueprint](../blueprints/automation/kraut_control/daily_grow_digest.yaml):

[![Import Daily Grow Digest Blueprint](https://my.home-assistant.io/badges/blueprint_import.svg)](https://my.home-assistant.io/redirect/blueprint_import/?blueprint_url=https%3A%2F%2Fraw.githubusercontent.com%2Fmanndreas%2Fkraut-control%2Fmain%2Fblueprints%2Fautomation%2Fkraut_control%2Fdaily_grow_digest.yaml)

Or copy `blueprints/automation/kraut_control/daily_grow_digest.yaml` into
`<config>/blueprints/automation/kraut_control/`.

Key options and guardrails built into the blueprint:

- **Strictly read-only & privacy-safe:** Calls `kraut_control.get_daily_digest`
  for the selected `growbox_entity` without altering any controls or safety
  limits, and never echoes private grow-journal note text into notifications.
- **Schedule & weekday filter:** Runs at your chosen `digest_time` (default
  `08:30:00`) on selected `weekdays` (`mon`–`sun`, all enabled by default).
- **Standby & quiet-day gating:** Skips delivery while the growbox is in
  Standby mode (for example between runs, `skip_when_standby`, default `true`)
  while active Curing still delivers jar-burp and journal digests, and
  optionally notifies only when an enabled section needs attention
  (`only_if_attention_needed`, default `false`).
- **Selectable sections (`include_sections`):** Combine `climate_stability`
  (live climate + 24 h Recorder stability score with EMA fallback),
  `events_limits` (1-line critical alert status pointer, faults, overrides,
  exclusions, and active operational limits), and `todos` (irrigation lockouts,
  manual watering, reservoir drift, curing burps, drying equilibrium, forecast
  heat-wave preparation, phase plan, harvest window, carbon filter wear, sensor
  recalibration, and stale journal/snapshot reminders).
- **Localized delivery:** Supports `language` (`""` Auto, `en`, `de`),
  persistent sidebar notifications (`create_persistent_notification`, default
  `true`, replacing the prior day's notification per growbox), `notify.*`
  entities (`notify_entities`), and custom `additional_actions` with
  `{{ digest_title }}`, `{{ digest_message }}`, and `{{ digest_data }}`.

## Available KrautControl Triggers & Conditions

### Triggers (`triggers.yaml`)

- `kraut_control.fire_shutdown` — A linked growbox (`fire_detectors`) or
  coupled Lung-Room (`room_fire_detectors`) smoke, heat, or fire detector
  triggers a latched `P0` emergency fire shutdown (cuts all electrical and
  air-moving loads until an administrator acknowledges after physical
  inspection; targets Growbox or Coupled Lung Room devices).
- `kraut_control.condensation_risk` — Canopy/lower-probe dew-point spread or RH
  mold ceiling (or a targeted coupled Lung Room) enters the mold danger zone.
- `kraut_control.dark_period_light_leak` — A linked tent door opens, or the grow
  light is observed on, during a photoperiod flowering dark period without
  **Maintenance pause** active (backing entity created when a tent door sensor
  or grow light is configured).
- `kraut_control.device_fault` — A configured tent or Lung Room sensor, bound
  actuator, or appliance reports an outage, stale/degraded reading, failed
  command, controller mode conflict, Lung Room config mismatch, occluded PPFD
  sensor, empty humidifier / full dehumidifier tank, or actuator/grow-light
  power fault (after the `90 s` startup grace period).
- `kraut_control.irrigation_lockout` — An irrigation zone latches any of the 5
  flood/hardware safety watchdogs (water leak, max pulse watchdog, daily
  runtime cap, missing soil-moisture response, or empty reservoir).
- `kraut_control.curing_burp_needed` — A curing jar or Grove Bag reaches or
  exceeds its configured burp RH threshold (default `64%`).
- `kraut_control.drying_equilibrium_ready` — A drying tent holds passive
  `55–62% RH` equilibrium for 24 hours without active humidification,
  dehumidification, or elevated drying exhaust (tolerating brief interventions
  up to 15 minutes before resetting, or resetting immediately above `64% RH`).
- `kraut_control.device_at_capacity` — An actuator stays continuously saturated
  at maximum useful output while climate remains out of target (backed by the
  **Actuator at capacity** diagnostic binary sensor).
- `kraut_control.action_hint_active` — KrautControl raises an advisory live
  manual action hint (for example opening/closing a window, refilling/emptying a
  tank, or raising a thermally dimmed light; backed by the **Action hint
  active** diagnostic binary sensor; also available via the opt-in
  `include_action_hints` toggle in the Critical Safety blueprint, default
  `false`).
- `kraut_control.phase_plan_due` — The active growth phase exceeds its planned
  duration in days from the per-run phase plan (strictly advisory, never
  switches phases automatically; backed by the **Planned phase end reached**
  diagnostic binary sensor).
- `kraut_control.harvest_slot_open` — The opt-in `2 h` pre-lights-on advisory
  harvest slot opens during flowering (`early_flower` or `late_flower`, with a
  dark period) once the grower checks **Mark harvest-ready** with slot
  preference `end_of_dark_period` (fires at most once per activation; strictly
  advisory, never switches lights or phases; backed by the **Advisory harvest
  slot open** diagnostic binary sensor).

### Conditions (`conditions.yaml`)

- `kraut_control.fire_shutdown` — True while a growbox or coupled Lung Room is
  latched in a `P0` emergency fire shutdown.
- `kraut_control.condensation_risk` — True while a growbox or coupled Lung Room
  reports condensation/mold risk.
- `kraut_control.dark_period_light_leak` — True while a growbox has an open tent
  door or a grow light that is on during a photoperiod flowering dark period
  without **Maintenance pause** active.
- `kraut_control.device_fault` — True while a growbox has an active sensor,
  actuator, Lung Room, mode-conflict, occluded-PPFD, empty/full-tank, or
  actuator/grow-light power fault.
- `kraut_control.irrigation_lockout` — True while an irrigation zone is latched
  in any safety lockout.
- `kraut_control.curing_burp_needed` — True while a curing jar or Grove Bag is
  at or above its configured burp RH threshold.
- `kraut_control.drying_equilibrium_ready` — True while a drying tent holds
  passive `55–62% RH` equilibrium for 24 hours (with passive exhaust
  verification and a 15-minute soft pause for brief interventions).
- `kraut_control.device_at_capacity` — True while an actuator is currently
  running saturated at capacity.
- `kraut_control.action_hint_active` — True while at least one live manual
  action hint is active.
- `kraut_control.phase_plan_due` — True while the active growth phase exceeds
  its planned duration in days.
- `kraut_control.harvest_slot_open` — True while the single latched opt-in
  `2 h` pre-lights-on advisory harvest slot is currently open.

In the visual Automation Editor, all triggers and conditions target KrautControl
devices, entities, areas, floors, or labels (`target.device_id`, `entity_id`,
`area_id`, `floor_id`, `label_id`) and support `options.for` duration holds
(default `00:00:00`) plus mode-specific `options.behavior`:

- **Triggers (`triggers.yaml`):** `behavior: each` (default), `first`, or `all`.
- **Conditions (`conditions.yaml`):** `behavior: any` (default) or `all`.

---

## Example 1 — Push Alert When a Curing Jar Needs Burping

```yaml
alias: "Grow: Notify when a curing jar needs burping"
description: Send a mobile alert if any curing jar stays at or above its burp threshold (64% RH by default) for 10 minutes.
triggers:
  - trigger: kraut_control.curing_burp_needed
    target:
      device_id: YOUR_CURING_JAR_DEVICE_ID
    options:
      behavior: each
      for: "00:10:00"
conditions: []
actions:
  - action: notify.mobile_app_phone
    data:
      title: "KrautControl · Burp Curing Jar"
      message: "Humidity inside a curing jar reached its burp threshold — open for 10–15 minutes."
mode: queued
```

## Example 2 — Critical Alert on Irrigation Safety Lockout

```yaml
alias: "Grow: Critical alert on irrigation lockout"
description: Immediately notify on leak, pulse watchdog, daily cap, empty reservoir, or missing soil moisture rise.
triggers:
  - trigger: kraut_control.irrigation_lockout
    target:
      device_id: YOUR_IRRIGATION_ZONE_DEVICE_ID
    options:
      behavior: each
      for: "00:00:00"
conditions: []
actions:
  - action: notify.mobile_app_phone
    data:
      title: "KrautControl · Irrigation Locked Out"
      message: "Check drippers, soil moisture probe, and reservoir level, then clear the lockout via the Repair issue or the Reset irrigation lockout button."
mode: single
```

## Example 3 — Harvest Ready-to-Jar Notification

```yaml
alias: "Grow: Drying tent ready for trim & cure"
description: Notify once 60/60 drying reaches 24h steady-state equilibrium.
triggers:
  - trigger: kraut_control.drying_equilibrium_ready
    target:
      device_id: YOUR_GROWBOX_DEVICE_ID
    options:
      behavior: first
      for: "00:05:00"
conditions: []
actions:
  - action: notify.mobile_app_phone
    data:
      title: "KrautControl · Harvest Ready to Jar"
      message: "Drying tent held 55–62% RH equilibrium for 24h without active intervention."
mode: single
```

## Example 4 — Finish Run & Start 60/60 Drying via Smart Button / NFC Tag

```yaml
alias: "Grow: Harvest button transitions Flower Tent to 60/60 Drying"
description: Archives run kWh/days and locks lights off in 60/60 Drying mode.
triggers:
  - trigger: tag
    tag_id: harvest-flower-tent
conditions:
  - condition: not
    conditions:
      - condition: kraut_control.condensation_risk
        target:
          device_id: YOUR_GROWBOX_DEVICE_ID
        options:
          behavior: any
          for: "00:00:00"
actions:
  - action: kraut_control.finish_run
    target:
      device_id: YOUR_GROWBOX_DEVICE_ID
    data:
      next_phase: drying
      notes: "Harvested via NFC tag"
      save_export: true
mode: single
```

## Example 5 — Critical Alert on Sensor or Device Outage

```yaml
alias: "Grow: Alert on device or sensor fault"
description: Notify if a tent sensor, fan, light, or tank fails for 2 minutes.
triggers:
  - trigger: kraut_control.device_fault
    target:
      device_id: YOUR_GROWBOX_DEVICE_ID
    options:
      behavior: each
      for: "00:02:00"
conditions: []
actions:
  - action: notify.mobile_app_phone
    data:
      title: "KrautControl · Device or Sensor Fault"
      message: >-
        {%- set summary = state_attr(trigger.entity_id, 'fault_summary') -%}
        {%- set reasons = state_attr(trigger.entity_id, 'fault_reasons') or [] -%}
        {%- set affected = state_attr(trigger.entity_id, 'affected_entities') or [] -%}
        Fault detected ({{ summary or (reasons | join(', ')) or 'unknown' }}).
        {%- if affected %} Affected: {{ affected | join(', ') }}.{% endif %}
mode: single
```

## Example 6 — Guard Custom Automations With KrautControl Conditions

All eleven conditions (`fire_shutdown`, `condensation_risk`,
`dark_period_light_leak`, `device_fault`, `irrigation_lockout`,
`curing_burp_needed`, `drying_equilibrium_ready`, `device_at_capacity`,
`action_hint_active`, `phase_plan_due`, `harvest_slot_open`) share the same
YAML shape (`behavior: any` or `all`). Wrapping them in `condition: not` passes
only when none of the listed conditions are active:

```yaml
conditions:
  - condition: not
    conditions:
      - condition: kraut_control.device_fault
        target:
          device_id: YOUR_GROWBOX_DEVICE_ID
        options:
          behavior: any
          for: "00:00:00"
      - condition: kraut_control.irrigation_lockout
        target:
          device_id: YOUR_IRRIGATION_ZONE_DEVICE_ID
        options:
          behavior: any
          for: "00:00:00"
      - condition: kraut_control.curing_burp_needed
        target:
          device_id: YOUR_CURING_JAR_DEVICE_ID
        options:
          behavior: any
          for: "00:00:00"
```

## Example 7 — Export a Markdown Grow Report on Demand (with Statistics & Timelapse GIF)

Set `statistics_resolution: hour` to include hourly series and the Day vs. Night
climate summary (`day` is the default for `export_run_data`). Timelapse GIFs are
generated or refreshed on disk when both `include_timelapse: true` and
`save_to_file: true` are set. Because `kraut_control.export_run_data` returns
response data (`SupportsResponse.ONLY`), automations and scripts must include
`response_variable` (exposing `saved_paths`, `content`, and `growboxes`); see
[`EXPORT_FORMAT.md`](./EXPORT_FORMAT.md) for the output layout and JSON schema:

```yaml
action: kraut_control.export_run_data
target:
  device_id: YOUR_GROWBOX_DEVICE_ID
data:
  run_selection: latest
  format: markdown
  include_statistics: true
  statistics_resolution: hour
  include_timelapse: true
  save_to_file: true
response_variable: export_result
```

## Example 8 — Capture an On-Demand Grow Snapshot After Tending

You can also pass optional `camera_entity_id` (for multi-camera tents), `text`,
and `tags` fields to attach a journal note directly to the snapshot. Flowering
dark periods with `dark_period_light_leak_guard` refuse capture even if
`allow_dark: true`:

```yaml
action: kraut_control.capture_snapshot
target:
  device_id: YOUR_GROWBOX_DEVICE_ID
data:
  allow_dark: false
```

## Example 9 — Opt-In One-Shot End-of-Dark Harvest Slot Reminder

During flowering (`early_flower` or `late_flower`), open **Run & maintenance →
Plan & harvest**, select **End of dark period** (`end_of_dark_period`) as the
run's harvest slot preference, and check **Mark harvest-ready** (or set both via
`kraut_control.update_run_metadata`). The diagnostic
`binary_sensor.<growbox>_advisory_harvest_slot_open` entity is enabled by
default and latches once per activation during the final 2 hours before
lights-on (clamped to the dark duration if shorter). Strictly advisory — never
switches lights or phases automatically:

```yaml
alias: "Grow: Notify once when end-of-dark harvest slot opens"
description: Send a one-shot mobile reminder during the final 2 hours before lights-on.
triggers:
  - trigger: kraut_control.harvest_slot_open
    target:
      device_id: YOUR_GROWBOX_DEVICE_ID
    options:
      behavior: first
      for: "00:00:00"
conditions: []
actions:
  - action: notify.mobile_app_phone
    data:
      title: "KrautControl · Advisory Harvest Slot Open"
      message: "Pre-lights-on harvest window is open (use an external dim green/low-intensity headlamp if harvesting in the dark)."
mode: single
```

## Example 10 — 24-Hour Advance Reminder Before Flip to Flower or Harvest Window

Each growbox exposes a read-only Home Assistant `calendar` entity
(`calendar.<growbox>_run_plan`) with derived phase spans, **Flip to flower
(12/12)**, **Expected harvest window**, optional timed **Advisory harvest
slot**, active lights-on shifts, advisory **Heat wave forecast** spans, and
grouped sensor recalibration due dates.
Use Home Assistant's built-in `calendar` trigger with a negative `offset` to
get advance reminders before upcoming milestones:

```yaml
alias: "Grow: 24h reminder before Flip to Flower or Harvest Window"
description: Send a mobile notification 24 hours before key run-plan calendar milestones start.
triggers:
  - trigger: calendar
    entity_id: calendar.YOUR_GROWBOX_run_plan
    event: start
    offset: "-24:00:00"
conditions:
  - condition: template
    value_template: >-
      {{ 'Flip to flower' in trigger.calendar_event.summary
         or 'Umstellung auf Blüte' in trigger.calendar_event.summary
         or 'Expected harvest window' in trigger.calendar_event.summary
         or 'Erwartetes Erntefenster' in trigger.calendar_event.summary }}
actions:
  - action: notify.mobile_app_phone
    data:
      title: "KrautControl · Tomorrow: {{ trigger.calendar_event.summary }}"
      message: "{{ trigger.calendar_event.description }}"
mode: queued
```

## Example 11 — Heat-Wave Forecast Notification & Manual Night-Shift Preparation

When an outdoor `weather.*` entity is configured on the growbox, KrautControl
evaluates multi-day heat-wave advisories automatically (without ever shifting
your photoperiod on its own). Advisories surface in four places: the live
`prepare_heat_wave` hint on `binary_sensor.<growbox>_action_hint_active`, the
structured `heat_wave_advisory` attribute on `sensor.<growbox>_controller_status` (only
while active), the **Daily Grow Digest** (`todos` → `heat_wave_forecast`), and
as an all-day span on `calendar.<growbox>_run_plan`.

To receive an immediate push alert when a heat-wave advisory appears — including
KrautControl's suggested lights-on time so you can decide whether to start a
gradual shift manually with `kraut_control.shift_lights_on_time` — filter on
`prepare_heat_wave`:

```yaml
alias: "Grow: Notify on heat-wave forecast advisory"
description: Send an advisory push notification with peak forecast and suggested night lights-on time.
triggers:
  - trigger: kraut_control.action_hint_active
    target:
      device_id: YOUR_GROWBOX_DEVICE_ID
    options:
      behavior: first
      for: "00:00:00"
conditions:
  - condition: template
    value_template: >-
      {{ 'prepare_heat_wave' in (state_attr('binary_sensor.YOUR_GROWBOX_action_hint_active', 'hint_codes') or []) }}
actions:
  - variables:
      advisory: "{{ state_attr('sensor.YOUR_GROWBOX_controller_status', 'heat_wave_advisory') or {} }}"
  - action: notify.mobile_app_phone
    data:
      title: "KrautControl · Heat Wave Forecast (up to {{ advisory.get('peak_temp_c', '?') }} °C)"
      message: >-
        {{ advisory.get('hot_days_count', 1) }} hot day(s) starting {{ advisory.get('start_date', 'soon') }}
        (threshold {{ advisory.get('threshold_c', '?') }} °C).
        {% if advisory.get('suggested_lights_on_time') -%}
        Consider a gradual shift via kraut_control.shift_lights_on_time to {{ advisory.suggested_lights_on_time }}.
        {%- else -%}
        Consider pre-cooling the Lung Room or reducing grow-light intensity.
        {%- endif %}
mode: single
```

> [!NOTE]
> KrautControl deliberately keeps photoperiod shifting manual so flowering dark
> periods are never altered unexpectedly. When you choose to shift lights into
> cooler night hours, call `kraut_control.shift_lights_on_time` (or use
> **Settings → Light & photoperiod → Shift lights-on time gradually**), which
> steps the schedule safely across cycles without ever shortening a flowering
> dark period.
