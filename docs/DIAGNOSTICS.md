# Data Updates, Repairs, Diagnostics & Troubleshooting

## How Data Updates & Control Ticks Work

KrautControl combines a predictable periodic control loop with instant event
reactions and exact sub-minute pulse timers:

1. **Periodic Evaluation Tick (`30 s`):**
   Every `30 s`, `KrautControlCoordinator` fuses sensor probes, computes
   psychrometric metrics across Growbox, Lung Room, and Outdoor zones, runs the
   pure `engine/` priority stack, arbitrates shared Lung-Room hardware, and
   persists counters to disk.
2. **Instant Safety & Tending Event Listeners (`0 s` latency):**
   State changes on linked **floor water-leak**, **tent door/zipper**,
   **reservoir empty float**, and **lung-room window** binary sensors trigger an
   immediate out-of-band evaluation tick.
3. **Exact Point-in-Time Irrigation Timers:**
   Active watering pulses and soak windows schedule exact UTC wakeup callbacks
   so a `12 s` shot closes at `12.0 s` rather than waiting for the next `30 s`
   tick.
4. **Write Coalescing & Rate Limiting:**
   Hardware adapters deduplicate converged setpoints (`1.0%` deadband) and
   enforce a `30 s` minimum adjustment interval on continuous `P3`/`P4` climate
   actuators to protect relays, Zigbee meshes, Cloud APIs, and controller EEPROM
   flash — while `P0`/`P1` emergency cutoffs and irrigation pulses execute
   immediately.

## Startup Grace Period (`90 s`) & Sensor Health Checks

When Home Assistant restarts, Zigbee2MQTT, ESPHome, and BLE proxies often take
`15–60 s` to publish initial states. KrautControl waits for
`EVENT_HOMEASSISTANT_STARTED` plus a **90-second grace window** before flagging
`sensor_degraded` or raising missing-entity Repair issues.

During normal operation, multi-probe climate fusion additionally guards against
silent sensor faults:

- **Staleness timeout (`60 min`):** Any Growbox or Lung-Room climate probe that
  has not reported an update (`last_reported`) for more than `60 minutes` is
  isolated as stale (`sensor_stale` / `lung_room_sensor_stale`), seamlessly
  falling back to remaining healthy probes — or triggering the `P1` canopy
  temperature-loss fail-safe if no live temperature probe remains during
  lights-on.
- **Two-probe spread detection:** When two plausible temperature or humidity
  probes disagree by more than the outlier threshold (`4.0 °C` or `12.0% RH`),
  fusion retains the combined reading so control stays active, while flagging
  `sensor_degraded` and `sensor_probe_spread` for inspection.

## Interactive Repairs (`Settings → System → Repairs`)

KrautControl automatically creates and clears Repair issues:

- **Missing / Renamed Entity:** Detects missing or renamed sensors, outdoor
  weather entities, and bound actuators, opening a selector form that updates
  `ConfigEntry` / `Options` / `Subentries` in one click.
- **AC Infinity Mode Conflict:** Detects when a bound UIS port is running an
  internal `Auto` / `VPD` / `Schedule` loop instead of manual HA control and
  offers a 1-click switch to `On`.
- **Empty Appliance Tank:** Raises a warning notice when an active humidifier or
  dehumidifier with a dedicated **Humidifier power sensor** or **Dehumidifier
  power sensor** (**Configure → Auxiliary Sensors, Power Monitoring & AI Check
  → Power monitoring & Lux conversion**) draws `< 2.5 W` after a `60 s` warm-up,
  clearing automatically once normal power draw resumes.
- **Irrigation Safety Lockout:** Guides you through physical inspection before
  clearing a latched flood/dry-run/`ΔVWC` lockout.

## Grow Run Archive & Data Exports

Home Assistant's Recorder purges granular state history (such as phase changes,
controller statuses, and attributes) after `10` days by default, while keeping
hourly **Long-Term Statistics** for numeric sensors without run boundaries.

To prevent losing historical grow context across repeated cycles:

- **Built-in Multi-Run Archive:** Each growbox persists up to `25` completed
  runs (`run_history`) in its versioned `Store`, including optional strain/run
  names, phase transition timelines, total/flower/drying days, energy/cost
  totals, stability scores, and harvest notes.
- **On-Demand Reports (`kraut_control.export_run_data`):** Combines archived or
  active run metadata with Home Assistant Long-Term Statistics (daily
  min/mean/max climate, VPD, DLI, Lung Room, and soil moisture telemetry) plus
  a **Setup Capabilities & Hardware Recommendations** summary for the next run,
  returning **JSON** or **Markdown** — optionally writing files under
  `<config>/kraut_control_exports/` — or streaming a complete **ZIP bundle**
  (`report.md`, `report.json`, optional `climate.csv` when hourly statistics
  are enabled, `photos/*.jpg` or `photos/<camera_slug>/*.jpg` for multi-camera
  runs, and existing `timelapse.gif` / `timelapse_<camera_slug>.gif`) via
  `/api/kraut_control/export_zip/<entry_id>/<run_selection>`.
- **Automatic Post-Harvest Backups:** Enable **Automatically export grow report
  on run finish** under **Configure → Control, Quiet Hours, Expert Offsets &
  Dashboard** to save a `Markdown` or `JSON` backup automatically whenever a run
  completes.

## Activity Log (Home Assistant Logbook)

KrautControl provides a native Home Assistant `logbook` platform that translates
dispatched autonomous decisions (`kraut_control_activity` events) into concise,
reason-annotated entries — for example *"Exhaust fan 40% → 50% (passive
humidity/VPD modulation · P3)"*, *"Shading cover closed (solar heat-gain
protection · P3)"*, or *"Manual override detected on Exhaust fan (30 min
hold)"*.

- Entries appear automatically on each growbox, Lung-Room, and irrigation-zone
  device page, in Home Assistant's global Activity view, and in each growbox's
  **Devices & control** subview (`<tent>-devices`) 24-hour **Activity** card.
- To prevent Recorder spam, binary switches, shading covers, irrigation pulses,
  `P0`/`P1` safety trips, manual holds, and lifecycle transitions log
  immediately, while continuous fans and dimmers only log on `reason_key`
  changes or `>= 10%` level deltas (and sunrise/sunset ramps log only start and
  completion).

## Downloading Redacted Diagnostics & System Health

- **Diagnostics:** Open **Settings → Devices & services → KrautControl**, open
  the three-dots menu next to a growbox, and select **Download diagnostics**.
  Location-identifying and personal fields (`outdoor_weather_entity`,
  `outdoor_humidity_sensor`, `latitude`, `longitude`, `export_path`,
  `file_path`, `snapshot_paths`, `timelapse_paths`, `run_name`, `cultivar`,
  `breeder`, `substrate_note`, and free-text journal/AI/run `body`, `focus`,
  `notes`, `tags`, and `text`) are automatically redacted (`**REDACTED**`) before
  download so the JSON file is safe to attach to GitHub issues.
- **System Health:** Open **Settings → System → Repairs → ⋮ → System
  information** to view loaded growboxes, active Autopilot count, shared
  Lung-Room arbiters, irrigation zones, and active safety lockouts at a glance.

## Debug Logging

To capture detailed controller decisions, open **Settings → Devices & services
→ KrautControl → ⋮ → Enable debug logging**, reproduce the problem, and select
**Disable debug logging** to download the log file. To keep debug logging
active across restarts, add this to `configuration.yaml`:

```yaml
logger:
  default: warning
  logs:
    custom_components.kraut_control: debug
```

## Troubleshooting

| Symptom | Cause & Resolution |
| --- | --- |
| Status shows **Manual override hold** | Someone changed a bound actuator outside KrautControl (UI click, wall switch, or vendor app). Press **Resume autopilot** or wait for the hold timer to expire. |
| Exhaust fan caps below `100%` at night | **Quiet hours** is enabled and no `P0`/`P1` thermal or mold limit is breached. Toggle **Quiet hours** off if full airflow is desired overnight. |
| Irrigation status shows **Waiting for daytime steering window** | Normal crop-steering protection: watering is held until `post_lights_on_delay` after sunrise and blocked within `pre_lights_off_cutoff` before lights-off. Use **Water now** if you want an immediate manual pulse. |
| Seedling RH stops at `68%` | **Activated carbon filter installed** is protecting your carbon bed from waterlogging. Enable **Propagation dome used** in Options if seedlings are under a humidity dome or no carbon filter is attached yet. |
| A tent temperature or humidity sensor is missing from the setup dropdown | The setup selector filters for standard `device_class: temperature` and `device_class: humidity` sensors. Inspect the entity under **Developer Tools → States** and set the matching `device_class` (via device settings, ESPHome/MQTT config, or `customize`) if it is missing. |
| Camera stream does not play live or snapshots fail | Under **Configure → Camera & Timelapse**, link a native Home Assistant `camera.*` (or `image.*`) entity and set **Dashboard camera view mode** to **Live stream** for Home Assistant's built-in WebRTC/`go2rtc` playback. For RTSP or `go2rtc`-only cameras, add a Home Assistant **Generic Camera** with Still Image URL `http://<go2rtc-host>:1984/api/frame.jpeg?src=<stream_name>` and Stream Source URL `rtsp://<go2rtc-host>:8554/<stream_name>` so live WebRTC, daily snapshots, timelapse GIFs, and AI Grow Check all work through native HA camera services. |
