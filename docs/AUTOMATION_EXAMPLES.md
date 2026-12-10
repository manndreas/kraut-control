# Automation Examples, Triggers, and Conditions

KrautControl runs climate, VPD, photoperiod, lung-room arbitration, and
irrigation autonomously out of the box. In addition, it provides purpose-built
**Device Triggers**, **Conditions**, and **Service Actions** for mobile push
notifications and custom workflows.

## Available KrautControl Triggers & Conditions

### Triggers (`triggers.yaml`)

- `kraut_control.condensation_risk` — Canopy dew-point spread enters the mold
  danger zone.
- `kraut_control.irrigation_lockout` — An irrigation zone latches any of the 5
  flood/hardware safety watchdogs.
- `kraut_control.curing_burp_needed` — A curing jar or Grove Bag exceeds its
  burp RH threshold (`>= 64%`).
- `kraut_control.drying_equilibrium_ready` — A drying tent holds jar-ready
  equilibrium for 24 hours.

### Conditions (`conditions.yaml`)

- `kraut_control.condensation_risk`
- `kraut_control.irrigation_lockout`
- `kraut_control.curing_burp_needed`

All triggers and conditions support `target` selection (device, area, or entity)
plus `options` (`behavior`: `any` / `all` / `first` / `each`, and `for` duration
holds) in both the visual Automation Editor and YAML.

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
mode: single
```
