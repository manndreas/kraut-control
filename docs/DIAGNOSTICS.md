# Data Updates, Repairs, Diagnostics & Troubleshooting

## How Data Updates & Control Ticks Work

KrautControl combines a predictable periodic control loop with instant event
reactions and exact sub-minute pulse timers:

1. **Periodic Evaluation Tick (`30 s`):**
   Every `30 s`, `KrautControlCoordinator` fuses sensor probes, computes
   psychrometric metrics across Growbox, Lung Room, and Outdoor zones, runs the
   pure `engine/` priority stack, arbitrates shared Lung-Room hardware,
   evaluates irrigation zones, synchronizes Repair issues, and persists
   counters to disk (delayed up to `5 min` on routine ticks, immediate on state
   transitions, pulses, and lockouts).
2. **Instant Safety & Tending Event Listeners (`0 s` latency):**
   State changes on linked **floor water-leak**, **tent door/zipper**,
   **reservoir empty float**, and **lung-room window** binary sensors trigger an
   immediate out-of-band evaluation tick.
3. **Exact Point-in-Time Timers:**
   Active irrigation watering pulses and soak windows — as well as sub-minute
   door/window debounce delays and maintenance/inspection light expiries —
   schedule exact UTC wakeup callbacks so a `12 s` shot closes at `12.0 s`
   rather than waiting for the next `30 s` tick.
4. **Write Coalescing & Rate Limiting:**
   Hardware adapters deduplicate converged setpoints (`1.0%` deadband), enforce
   a `30 s` minimum adjustment interval on continuous `P3`/`P4` climate
   actuators, and back off exponentially (`30–120 s`) after failed service
   calls (`15 s` timeout) to protect relays, Zigbee meshes, Cloud APIs, and
   controller EEPROM flash — while `P0`/`P1` emergency cutoffs and irrigation
   pulses execute immediately.

## Startup Grace Period (`90 s`) & Sensor Health Checks

When Home Assistant restarts, Zigbee2MQTT, ESPHome, and BLE proxies often take
`15–60 s` to publish initial states. KrautControl waits for
`EVENT_HOMEASSISTANT_STARTED` plus a **90-second grace window** (or `90 s` from
an in-place integration reload) before flagging `sensor_degraded`,
`device_fault`, or raising Repair issues.

During normal operation, multi-probe climate fusion additionally guards against
silent sensor faults:

- **Staleness timeouts (`60 min` / `120 min` / `180 min`):** Any Growbox,
  Lung-Room, auxiliary (IR leaf, PPFD, CO₂), or irrigation probe that has not
  reported an update (`last_reported`) for more than `60 minutes` is isolated
  as stale (`sensor_stale` / `lung_room_sensor_stale`), seamlessly falling back
  to remaining healthy probes — or triggering the `P1` canopy temperature-loss
  fail-safe if no live temperature probe remains during lights-on. Curing
  container BLE hygrometers allow `120 minutes`, and outdoor reference sensors
  allow `180 minutes`.
- **Placement-aware outlier & two-probe spread detection:** Within the same
  probe placement, `3+` sensors reject readings departing from the median by
  more than `4.0 °C` or `12.0% RH`, while `2` probes (or an even bimodal split)
  retaining a disagreement above that threshold keep control active and flag
  `sensor_degraded` + `sensor_probe_spread` for inspection. Across distinct
  vertical strata (`Canopy`, `Upper`, `Lower`), a wider gross-fault bound
  (`10.0 °C` or `30.0% RH`) preserves genuine stratification while still
  rejecting faulty probes.

## Interactive Repairs (`Settings → System → Repairs`)

KrautControl automatically creates and clears five Repair issue types (three
interactive fix flows and two auto-clearing warning notices):

- **Missing / Renamed Entity (interactive fix):** Detects missing or renamed
  sensors, cameras, outdoor weather entities, and bound actuators, opening a
  domain-filtered selector form to rebind (or remove if optional) across
  `ConfigEntry`, `Options`, and `Subentries` in one click — mirroring shared
  Lung-Room replacements to sibling growboxes automatically.
- **External Controller Mode Conflict / AC Infinity UIS (interactive fix):**
  Detects when a bound external controller port is running an autonomous
  internal mode (`Auto`, `VPD`, `Timer to On`, `Timer to Off`, `Cycle`, or
  `Schedule`) instead of manual HA control and offers a 1-click switch to `On`
  (or switches a grow light safely to `Off` / refuses `On` during a protected
  photoperiod flowering dark period).
- **Empty Appliance Tank (auto-clearing notice):** Raises a warning notice when
  an active tent humidifier or dehumidifier with a dedicated smart-plug power
  sensor (auto-discovered on the same device or linked via a **Device wiring**
  sub-entry) draws `< 2.5 W` after a `90 s` settle delay, clearing
  automatically once normal power draw resumes.
- **Actuator Drawing No Power (auto-clearing notice):** Raises a warning notice
  when a commanded-on actuator with a dedicated (non-shared) power sensor draws
  near-zero wattage after settling — grow lights (`< 8.0 W` at 100%, scaled
  down to `1.5 W` when dimmed, after `90 s`), exhaust/circulation/room
  ventilation fans (`< 0.5 W` after `60 s`), or heaters/coolers/Lung-Room
  climate appliances (`< 0.3 W` after `90 s`). Scoped to the primary growbox
  entry for shared Lung Rooms and cleared automatically once normal power draw
  returns.
- **Irrigation Safety Lockout (interactive fix):** Guides you through physical
  inspection before clearing a latched leak, empty-reservoir, max-pulse
  watchdog, daily-cap, or `ΔVWC` lockout (refusing to clear while a live leak
  or empty-reservoir sensor is still active).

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
  `<config>/kraut_control_exports/` — or streaming an authenticated **ZIP
  bundle** (`report.md`, `report.json`, optional `climate.csv` when hourly
  statistics are enabled, `photos/*.jpg` or `photos/<camera_slug>/*.jpg` for
  multi-camera runs, and existing `timelapse.gif` /
  `timelapse_<camera_slug>.gif`) via
  `/api/kraut_control/export_zip/<entry_id>/<run_selection>`.
- **Automatic Post-Harvest Backups:** Enable **Automatically export grow report
  on run finish** inline in the **Settings** tab or under **Configure →
  Control, quiet hours, expert offsets & dashboard → Dashboard, Field Guide &
  auto-export** to save a `Markdown` or `JSON` backup automatically whenever a
  run completes.

## Activity Log (Home Assistant Logbook)

KrautControl provides a native Home Assistant `logbook` platform that translates
dispatched autonomous decisions (`kraut_control_activity` events, paired with
lightweight `kraut_control_command` context-attribution events) into concise,
reason-annotated entries — for example *"Exhaust fan 40% → 50% (exhausting
moisture with drier intake air · P3)"*, *"Shading cover closed (solar
heat-gain protection · P3)"*, or *"Manual override detected on Exhaust fan
(30 min hold)"*.

- Entries appear automatically on each growbox, Lung-Room, and irrigation-zone
  device page, in Home Assistant's global Activity view, and in each growbox's
  **Devices & control** subview (`<tent>-devices`) 24-hour **Activity** card.
- To prevent Recorder spam, binary switches, shading covers, irrigation pulses,
  `P0`/`P1` safety trips, manual holds, actuator exclusions, action hints, and
  lifecycle transitions log immediately, while continuous fans, room
  ventilation, and dimmers only emit full Activity entries on on/off edges,
  `reason_key` changes, or `>= 10%` level deltas (and sunrise/sunset ramps log
  only start and completion).

## Downloading Redacted Diagnostics & System Health

- **Diagnostics:** Open **Settings → Devices & services → KrautControl**, open
  the three-dots menu next to a growbox, and select **Download diagnostics**.
  The bundle includes the config entry (`title`, schema versions, `data`,
  `options`, `subentries`) plus live `runtime` state (`stored_state`,
  `in_startup_grace`, `sensor_degraded`, `snapshot`, `result`,
  `room_arbitration`, `irrigation_zones`) when loaded. Location-identifying and
  personal fields (`outdoor_weather_entity`, `outdoor_humidity_sensor`,
  `latitude`, `longitude`, `export_path`, `file_path`, `snapshot_paths`,
  `timelapse_paths`, `run_name`, `cultivar`, `breeder`, `substrate_note`, and
  free-text journal/AI/run `body`, `focus`, `notes`, `tags`, and `text`) are
  automatically redacted (`**REDACTED**`) before download so the JSON file is
  safe to attach to GitHub issues.
- **System Health:** Open **Settings → System → Repairs → ⋮ → System
  information** to view loaded growboxes, active-control count (Autopilot and
  Manual), active Lung-Room controllers, configured irrigation zones, active
  safety lockouts, and growboxes with degraded sensors at a glance.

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
| Status shows **Manual override hold** | Someone changed a bound actuator outside KrautControl (UI click, wall switch, or vendor app). Press **Resume Autopilot** or wait for the hold timer to expire. |
| Exhaust fan caps below `100%` at night | **Quiet-hours schedule** is enabled (and no `P0`/`P1` thermal or mold limit is breached), or **Maximum exhaust speed** is capped below `100%`. Toggle **Quiet-hours schedule** off or raise the cap in the **Settings** tab if full airflow is desired overnight. |
| Irrigation status shows **Waiting for daytime watering window** | Normal crop-steering protection: watering is held until `post_lights_on_delay` after sunrise and blocked within `pre_lights_off_cutoff` before lights-off. Use **Water now (bounded pulse)** if you want an immediate manual pulse. |
| Seedling RH stops at `68%` | **Activated carbon filter installed** is protecting your carbon bed from waterlogging. Enable **Propagation dome used** in the **Settings** tab or **Configure → Control, quiet hours, expert offsets & dashboard** if seedlings are under a humidity dome, or disable the carbon-filter flag in **Reconfigure (2/3)** if no filter is attached yet. |
| Inspection light or camera snapshot is refused | Blocked by the photoperiod flowering dark-period light-leak guard (`stretch`, `early_flower`, `late_flower`), read-only **Advisor** mode, or an active `P0` safety lockout (and non-flowering dark periods block camera snapshots unless `allow_dark: true`). Wait for lights-on, switch out of Advisor, or resolve the active lockout; during flowering nights, use a green work light instead. |
| **Device or sensor fault** or a power/tank Repair notice is active | Check `binary_sensor.<growbox>_device_fault` (`fault_reasons`, `affected_entities`) and **Settings → System → Repairs**. Verify sensor updates (`60 min` staleness window), switch external UIS ports back to `On`, refill/empty flagged humidifier or dehumidifier tanks, or inspect smart-plug power draw on the affected actuator. |
| A tent temperature or humidity sensor is missing from the setup dropdown | The setup selector filters for standard `device_class: temperature` and `device_class: humidity` sensors. Inspect the entity under **Developer Tools → States** and set the matching `device_class` (via device settings, ESPHome/MQTT config, or `customize`) if it is missing. |
| Camera stream does not play live or snapshots fail | Under **Configure → Camera & timelapse**, link a native Home Assistant `camera.*` (or `image.*`) entity and set **Dashboard camera view mode** to **Live stream** for Home Assistant's built-in WebRTC/`go2rtc` playback. For RTSP or `go2rtc`-only cameras, add a Home Assistant **Generic Camera** with Still Image URL `http://<go2rtc-host>:1984/api/frame.jpeg?src=<stream_name>` and Stream Source URL `rtsp://<go2rtc-host>:8554/<stream_name>` so live WebRTC, daily snapshots, timelapse GIFs, and AI Grow Check all work through native HA camera services. |
| AI Grow Check cuts off or fails with a token-limit error | Your AI Task provider hit its output token cap before finishing. Increase **Max tokens** in your Home Assistant AI Task integration settings (for example `2,000–4,000` for reasoning models), or narrow `include_sections` and keep `camera_scope: primary`. |
