# Automation Examples, Blueprints, Triggers, and Conditions

KrautControl runs climate, VPD, photoperiod, lung-room arbitration, and
irrigation autonomously out of the box. In addition, it provides a ready-to-use
**Automation Blueprint** as well as purpose-built **Device Triggers**,
**Conditions**, and **Service Actions** for mobile push notifications and
custom workflows.

## Recommended Blueprint — Critical Safety & Outage Alerts

Instead of configuring multiple automations manually, import the built-in
[Critical Safety & Outage Alerts Blueprint](../blueprints/automation/kraut_control/critical_safety_alerts.yaml):

[![Import Blueprint](https://my.home-assistant.io/badges/blueprint_import.svg)](https://my.home-assistant.io/redirect/blueprint_import/?blueprint_url=https%3A%2F%2Fraw.githubusercontent.com%2Fmanndreas%2Fkraut-control%2Fmain%2Fblueprints%2Fautomation%2Fkraut_control%2Fcritical_safety_alerts.yaml)

Or copy `blueprints/automation/kraut_control/critical_safety_alerts.yaml` into
`<config>/blueprints/automation/kraut_control/` and create an automation from
**Settings → Automations & scenes → Blueprints**.

What it monitors out of the box (with configurable confirmation delays):

- **Device or sensor fault (`kraut_control.device_fault`):** Alerts when
  sensors degrade/go offline, bound actuators become unavailable, a
  humidifier/dehumidifier tank runs dry, or a grow-light power fault occurs.
- **Condensation or mold risk (`kraut_control.condensation_risk`):** Alerts
  when canopy dew-point spread or a selected coupled lung room enters the mold
  danger zone.
- **Irrigation safety lockout (`kraut_control.irrigation_lockout`):**
  Immediately alerts on water leaks, empty reservoirs, or watchdog lockouts.
- **Flowering dark-period light leak (`kraut_control.dark_period_light_leak`):**
  Alerts if a linked tent door opens, or the grow light is observed on, during a
  photoperiod flowering dark period without **Maintenance pause** active.

You can target `notify.*` entities (`notify.send_message`), Home Assistant
sidebar notifications (`persistent_notification.create`), and/or custom actions
such as `notify.mobile_app_*` using the `{{ alert_title }}` and
`{{ alert_message }}` variables.

## Optional Blueprint — Read-Only AI Grow Check (via Home Assistant `ai_task`)

KrautControl's control loop is **100% local, offline, and deterministic** (zero
AI in control). If you *optionally* want an on-demand or scheduled advisory
review of your run telemetry and a lights-on tent photo using whatever AI
provider you configured in Home Assistant (including **local Ollama** vision
models for 100% offline privacy, or OpenAI / Claude / Gemini), import the
[Optional AI Grow Check Blueprint](../blueprints/automation/kraut_control/ai_grow_check.yaml):

[![Import AI Grow Check Blueprint](https://my.home-assistant.io/badges/blueprint_import.svg)](https://my.home-assistant.io/redirect/blueprint_import/?blueprint_url=https%3A%2F%2Fraw.githubusercontent.com%2Fmanndreas%2Fkraut-control%2Fmain%2Fblueprints%2Fautomation%2Fkraut_control%2Fai_grow_check.yaml)

Key guardrails built into the blueprint:

- **Strictly opt-in & read-only:** Never modifies any growbox controls,
  setpoints, or `P0`–`P4` safety limits.
- **Dark-period safe:** Only attaches a camera frame when the configured grow
  light is on; during dark periods it sends telemetry only and never turns on
  any lights.
- **On-demand by default:** Scheduled execution is disabled by default so you
  keep full control over privacy and token usage (trigger manually from a
  dashboard button or enable the optional midday schedule).

## Available KrautControl Triggers & Conditions

### Triggers (`triggers.yaml`)

- `kraut_control.condensation_risk` — Canopy dew-point spread or RH mold
  ceiling (or a targeted coupled lung room) enters the mold danger zone.
- `kraut_control.dark_period_light_leak` — A linked tent door opens, or the grow
  light is observed on, during a photoperiod flowering dark period without
  Maintenance Pause active.
- `kraut_control.device_fault` — A configured sensor, bound actuator, or
  appliance reports an outage, controller mode conflict, occluded PPFD sensor,
  empty tank, or grow-light power fault (after the `90 s` startup grace period).
- `kraut_control.irrigation_lockout` — An irrigation zone latches any of the 5
  flood/hardware safety watchdogs.
- `kraut_control.curing_burp_needed` — A curing jar or Grove Bag exceeds its
  burp RH threshold (`>= 64%`).
- `kraut_control.drying_equilibrium_ready` — A drying tent holds jar-ready
  equilibrium for 24 hours.
- `kraut_control.device_at_capacity` — An actuator stays continuously saturated
  at maximum useful output while climate remains out of target (requires
  enabling the disabled-by-default **Actuator at capacity** diagnostic binary
  sensor).
- `kraut_control.action_hint_active` — KrautControl raises an advisory live
  manual action hint (for example opening/closing a window, refilling/emptying a
  tank, or raising a thermally dimmed light; requires enabling the
  disabled-by-default **Action hint active** diagnostic binary sensor; also
  available as an opt-in `include_action_hints` toggle in the Critical Safety
  blueprint, default `false`).
- `kraut_control.phase_plan_due` — The active growth phase exceeds its planned
  duration in days from the per-run phase plan (strictly advisory, never
  switches phases automatically; requires enabling the disabled-by-default
  **Phase plan end reached** diagnostic binary sensor).
- `kraut_control.harvest_slot_open` — The opt-in `2 h` pre-lights-on advisory
  harvest slot opens during flowering once the grower marks the run
  *Ready to harvest* with slot preference `end_of_dark_period` (fires at most
  once per activation; strictly advisory, never switches lights or phases;
  requires enabling the disabled-by-default **Advisory harvest slot open**
  diagnostic binary sensor).

### Conditions (`conditions.yaml`)

- `kraut_control.condensation_risk` — True while a growbox or coupled lung room
  reports condensation/mold risk.
- `kraut_control.dark_period_light_leak` — True while a growbox has an open tent
  door or a grow light that is on during a photoperiod flowering dark period.
- `kraut_control.device_fault` — True while a growbox has an active sensor,
  actuator, mode-conflict, occluded-PPFD, empty-tank, or grow-light power fault.
- `kraut_control.irrigation_lockout` — True while an irrigation zone is latched
  in any safety lockout.
- `kraut_control.curing_burp_needed` — True while a curing jar or Grove Bag
  exceeds its burp RH threshold.
- `kraut_control.drying_equilibrium_ready` — True while a drying tent holds
  jar-ready `58–62% RH` equilibrium for 24 continuous hours.
- `kraut_control.device_at_capacity` — True while an actuator is currently
  running saturated at capacity (requires enabling **Actuator at capacity**).
- `kraut_control.action_hint_active` — True while at least one live manual
  action hint is active (requires enabling **Action hint active**).
- `kraut_control.phase_plan_due` — True while the active growth phase exceeds
  its planned duration in days (requires enabling **Phase plan end reached**).
- `kraut_control.harvest_slot_open` — True while the single latched opt-in
  `2 h` pre-lights-on advisory harvest slot is currently open (requires
  enabling **Advisory harvest slot open**).

In the visual Automation Editor, all triggers and conditions target KrautControl
devices (`target.device_id`; YAML also accepts `entity_id` / `area_id`) and
support `options.for` duration holds plus mode-specific `options.behavior`:

- **Triggers (`triggers.yaml`):** `behavior: each` (default) or `first`.
- **Conditions (`conditions.yaml`):** `behavior: any` (default) or `all`.

---

## Example 1 — Push Alert When a Curing Jar Needs Burping

```yaml
alias: "Grow: Notify when a curing jar needs burping"
description: Send a mobile alert if any curing jar stays above 64% RH for 10 minutes.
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
      message: "Humidity inside a curing jar exceeded threshold — open for 10–15 minutes."
mode: queued
```

## Example 2 — Critical Alert on Irrigation Safety Lockout

```yaml
alias: "Grow: Critical alert on irrigation lockout"
description: Immediately notify on leak, empty reservoir, or missing soil moisture rise.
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
      message: "Check drippers, soil moisture probe, and reservoir level, then clear the Repair issue."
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
      message: "Drying tent held 58–62% RH equilibrium for 24h without active intervention."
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
        Fault detected ({{ state_attr(trigger.entity_id, 'fault_reasons') | join(', ') }}).
        Affected: {{ state_attr(trigger.entity_id, 'affected_entities') | join(', ') }}.
mode: single
```

## Example 6 — Guard Custom Automations With KrautControl Conditions

All ten conditions (`condensation_risk`, `dark_period_light_leak`,
`device_fault`, `irrigation_lockout`, `curing_burp_needed`,
`drying_equilibrium_ready`, `device_at_capacity`, `action_hint_active`,
`phase_plan_due`, `harvest_slot_open`) share the same YAML shape
(`behavior: any` or `all`):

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

```yaml
action: kraut_control.export_run_data
target:
  device_id: YOUR_GROWBOX_DEVICE_ID
data:
  run_selection: latest
  format: markdown
  include_statistics: true
  include_timelapse: true
  save_to_file: true
```

## Example 8 — Capture an On-Demand Grow Snapshot After Tending

```yaml
action: kraut_control.capture_snapshot
target:
  device_id: YOUR_GROWBOX_DEVICE_ID
data:
  allow_dark: false
```

## Example 9 — Opt-In One-Shot End-of-Dark Harvest Slot Reminder

Requires enabling the diagnostic `binary_sensor.<growbox>_advisory_harvest_slot_open`
entity, selecting `end_of_dark_period` as the run's harvest slot preference,
and checking **Mark ready for harvest** in the **Run & Maintenance** card.
Strictly advisory — never switches lights or phases automatically:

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
