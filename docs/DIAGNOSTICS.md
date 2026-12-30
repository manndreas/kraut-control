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
   State changes on linked **smoke / heat / fire detectors** (`fire_detectors`
   / `room_fire_detectors`), **floor water-leak**, **tent door/zipper**,
   **reservoir empty float**, and **lung-room window** binary sensors — as well
   as external manual overrides latched on bound tent or Lung-Room actuators —
   trigger an immediate out-of-band evaluation tick.
3. **Exact Point-in-Time Timers:**
   Active irrigation watering pulses and soak windows — as well as sub-minute
   door/window debounce delays, gradual lights-on shift steps, and
   maintenance/inspection light expiries (including flowering dark-boundary
   cutoffs) — schedule exact UTC wakeup callbacks so a `12 s` shot closes at
   `12.0 s` rather than waiting for the next `30 s` tick.
4. **Write Coalescing & Rate Limiting:**
   Hardware adapters deduplicate converged setpoints (`1.0%` deadband), enforce
   a `30 s` minimum adjustment interval on routine same-direction setpoint
   tweaks, and back off exponentially (`30–120 s`) after failed service calls
   (`15 s` timeout) to protect relays, Zigbee meshes, Cloud APIs, and
   controller EEPROM flash — while on/off reversals, preset shifts, and
   `P0`–`P2` protective commands bypass backoff, and `P0`/`P1` emergency
   commands (both cutoffs and safety purges) as well as irrigation pulses (`0 s`
   guard) execute immediately.

## Startup Grace Period (`90 s`) & Sensor Health Checks

When Home Assistant restarts, Zigbee2MQTT, ESPHome, and BLE proxies often take
`15–60 s` to publish initial states. KrautControl waits for
`EVENT_HOMEASSISTANT_STARTED` plus a **90-second grace window** (or `90 s` from
an in-place integration reload) before flagging `sensor_degraded`,
`device_fault`, raising Repair issues, or latching non-user-initiated manual
override holds (authentic Home Assistant UI clicks with a user context still
latch immediately).

During normal operation, multi-probe climate fusion additionally guards against
silent sensor faults:

- **Staleness timeouts (`60 min` / `120 min` / `180 min`):** Any Growbox,
  Lung-Room, auxiliary (IR leaf, PPFD, CO₂), or irrigation probe that has not
  reported an update (`last_reported`, falling back to `last_updated`) for more
  than `60 minutes` is isolated as stale (`sensor_stale` /
  `lung_room_sensor_stale`), seamlessly falling back to remaining healthy
  probes — or triggering the `P1` canopy temperature-loss fail-safe if no live
  temperature probe remains during lights-on. Curing container BLE hygrometers
  allow `120 minutes` (also surfacing under `sensor_stale`), and optional
  outdoor reference sensors allow `180 minutes` (dropped silently without
  raising `device_fault`).
- **Placement-aware outlier & two-probe spread detection:** Readings outside
  physical plausibility bounds (`-40..70 °C`, `1..100% RH`) are rejected first.
  Within the same probe placement, `3+` sensors reject readings departing from
  the median by more than `4.0 °C` or `12.0% RH`, while `2` probes (or an even
  bimodal split) retaining a disagreement above that threshold keep control
  active and flag `sensor_degraded` + `sensor_probe_spread` for inspection.
  Across distinct placements (`Canopy`, `Upper`, `Lower`, `Controller probe`),
  a wider gross-fault bound (`10.0 °C` or `30.0% RH`) preserves genuine
  vertical stratification while still rejecting faulty probes. Probes marked
  `Monitor only` are strictly excluded from fusion, outlier rejection, and
  fault checks.
- **Fault-safe sensor calibration offsets (`±5 °C` / `±15% RH`):** Optional
  per-probe software offsets configured under **Settings → Sensors & placement**
  (or via the guided **Salt test assistant** using Greenspan 1977 NaCl / MgCl₂
  temperature-compensated equilibrium curves) are applied only to physically
  plausible raw readings before fusion, VPD/dew-point calculation, curing
  burp checks, charts, and exports — out-of-range or non-finite raw readings
  are preserved untouched so an offset can never mask a broken probe. Shared
  Lung-Room probe offsets synchronize automatically across all linked
  growboxes, every change records an entry in the **Activity** logbook, active
  offsets appear in **Download diagnostics**, and calibrated probes surface a
  calm yearly recalibration reminder after `365` days.
- **Sensor plausibility guards beyond staleness:** Control-active tent and
  Lung-Room probes are additionally checked for condensation-saturated capacitive
  RH (`>= 99%` raw RH for `30 min` while drying, clearing below `98%`, exempted
  during `propagation` and `seedling` with a propagation dome), `3 h` zero-variance flatlines
  during active climate control, single-tick spike absorption plus persistent
  implausible jumps (`> 5.0 °C` or `> 25.0%` RH within `2 min`, suppressed
  while a tent door or Lung-Room window is open plus a `5 min` cooldown and
  during the `90 s` startup grace window), and calibrated multi-probe
  disagreement. Multi-probe tents exclude only the faulty probe seamlessly; when
  all control RH probes are implausible, RH-driven moisture appliances pause
  safely while `P0` emergency cutoffs remain active. Active plausibility faults
  are also appended as a concise **Sensor plausibility alerts** fact line in
  **AI Grow Check** live climate context.

## Interactive Repairs (`Settings → System → Repairs`)

KrautControl automatically creates and clears six Repair issue types (four
interactive fix flows and two auto-clearing warning notices — four `WARNING`
issues, `ERROR` severity for latched irrigation lockouts, and `CRITICAL`
severity for active `P0` emergency fire shutdowns):

- **Emergency Fire Shutdown (interactive fix, `CRITICAL`):** Raised immediately
  when a latched `P0` smoke/heat emergency fire shutdown cuts tent and coupled
  Lung-Room loads (including sibling growboxes sharing a triggered Lung Room).
  Guides an administrator through physical inspection and clearing the latch
  once all bound detectors return to `off` (refusing unconditionally while any
  detector is still alarming, and requiring explicit unavailable-detector
  confirmation if a triggering detector is offline).

- **Missing / Renamed Entity (interactive fix, `WARNING`):** Detects missing or
  renamed sensors, cameras, outdoor weather entities, and bound actuators,
  opening a domain-filtered selector form to rebind (or remove if optional)
  across `ConfigEntry`, `Options`, and `Subentries` in one click — mirroring
  shared Lung-Room replacements to sibling growboxes automatically.
- **External Controller Mode Conflict / AC Infinity UIS (interactive fix, `WARNING`):**
  Detects when a bound external controller port is running an autonomous
  internal mode (`Auto`, `VPD`, `Timer to On`, `Timer to Off`, `Cycle`, or
  `Schedule`) instead of manual HA control and offers a 1-click switch to `On`
  (or switches a grow light safely to `Off` / refuses `On` during a protected
  photoperiod flowering dark period or while the growbox entry is unloaded).
- **Empty Appliance Tank (auto-clearing notice, `WARNING`):** Raises a warning
  notice when an active tent humidifier or dehumidifier with a dedicated
  (non-shared) smart-plug power sensor (auto-discovered on the same device or
  linked via a **Device wiring** sub-entry) draws `< 2.5 W` after a `90 s`
  settle delay, clearing automatically once normal power draw resumes.
- **Actuator Drawing No Power (auto-clearing notice, `WARNING`):** Raises a
  warning notice (outside read-only **Advisor** and **Standby** modes) when a
  commanded-on actuator draws near-zero wattage after settling — grow lights
  with a linked grow-light or tent power sensor (`< 8.0 W` at 100%, scaled down
  to `1.5 W` when dimmed, after `90 s`), or actuators with a dedicated
  (non-shared) power sensor: exhaust/circulation/room ventilation fans
  (`< 0.5 W` after `60 s`) and heaters/coolers/Lung-Room climate appliances
  (`< 0.3 W` after `90 s`). Scoped to the primary growbox entry for shared Lung
  Rooms and cleared automatically once normal power draw returns.
- **Irrigation Safety Lockout (interactive fix, `ERROR`):** Guides you through
  physical inspection before clearing a latched floor-leak, empty-reservoir
  (float switch or pump dry-run `< 3.0 W` after `5 s`), max-pulse watchdog,
  daily-cap, or `ΔVWC` lockout — refusing to clear while a linked leak or
  empty-reservoir sensor is still active or unavailable/offline (fail-closed).

## Device Fault Codes & Diagnostic Alerts

Outside the `90 s` startup grace window, `binary_sensor.<growbox>_device_fault`
exposes `fault_reasons` (machine-readable codes), `fault_summary` (localized
summary), and `affected_entities`:

| Category | `fault_reasons` Code(s) | Trigger & Meaning |
| --- | --- | --- |
| Canopy & auxiliary sensors | `sensor_degraded`, `sensor_stale`, `sensor_implausible`, `sensor_saturated_rh`, `sensor_flatline`, `sensor_implausible_jump`, `sensor_probe_spread`, `sensor_unavailable`, `fire_detector_unavailable` | Primary temp/RH probe unavailable, stale (`> 60 min`, or `> 120 min` for curing jars), implausible (raw RH saturated `>= 99%` for `30 min` while drying, flatlined for `3 h` during active control, or persistent jump `> 5.0 °C` / `> 25.0%` RH within `2 min`), rejected as an outlier, or `2` co-located probes disagreeing past `4.0 °C` / `12.0% RH`; also covers unavailable tent smoke/heat/fire detectors (`fire_detector_unavailable`) and control-critical auxiliary/irrigation sensors. |
| Lung-Room sensors & config | `lung_room_sensor_unavailable`, `lung_room_sensor_stale`, `lung_room_sensor_implausible`, `lung_room_fire_detector_unavailable`, `lung_room_actuator_unavailable`, `lung_room_config_mismatch` | Linked Lung-Room probe offline, stale (`> 60 min`), or implausible (saturated RH, flatlined, or persistent jump), linked room smoke/heat detector offline (`lung_room_fire_detector_unavailable`), room actuator unavailable, or sibling growboxes sharing a Lung Room have conflicting hardware/Standby settings. |
| Actuators & UIS mode | `actuator_unavailable`, `actuator_command_failed`, `controller_mode_conflict` | Bound tent actuator entity missing/unavailable, last HA service call failed/timed out (`15 s`), or external controller port is locked in an autonomous mode (`Auto`/`VPD`/`Schedule`, etc.). |
| Lighting & PPFD guards | `grow_light_no_power`, `grow_light_stuck_on`, `ppfd_sensor_occluded` | Grow light drawing below its wattage floor while scheduled on, drawing `> 5.0 W` on a dedicated (non-shared) sensor during lights-off (possible welded relay), or steady-state PPFD reading `<= 10 µmol/m²/s` while lit (shadowed/occluded sensor). |
| Appliance power & tanks | `empty_tank`, `exhaust_fan_failure`, `circulation_fan_failure`, `heater_no_power`, `cooler_no_power`, `lung_room_actuator_no_power` | Active tent humidifier/dehumidifier `< 2.5 W` (`90 s` settle), exhaust/circulation/room ventilation `< 0.5 W` (`60 s`), or heater/cooler/Lung-Room climate appliance `< 0.3 W` (`90 s`) on a dedicated power sensor. |

Dedicated alert binary sensors complement `device_fault` on the growbox, Lung
Room, irrigation-zone, and curing-container devices: **Emergency fire
shutdown** (`fire_shutdown`, `lung_room_fire_shutdown`), **Condensation / mold
risk** (`condensation_risk`, `lung_room_mold_risk`), **Flowering dark-period
light leak** (`dark_period_light_leak`), **Sensor fusion degraded**
(`sensor_degraded`), **Actuator at capacity** (`actuator_at_capacity`),
**Irrigation safety lockout** (`irrigation_lockout`), **Reservoir EC/pH/temp
drift** (`reservoir_nutrient_drift`), and **Burp needed**
(`curing_burp_needed`).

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
  min/mean/max climate, VPD, DLI, Lung Room, and soil moisture telemetry — or
  hourly series with lights-on/lights-off day/night splits when
  `statistics_resolution: hour` is chosen) plus a **Setup Capabilities &
  Hardware Recommendations** summary for the next run, returning **JSON** or
  **Markdown** — optionally writing files under
  `<config>/kraut_control_exports/` — or streaming an authenticated **ZIP
  bundle** (`report.md`, `report.json`, `climate.csv` / `<run_slug>/climate.csv`
  when hourly statistics are enabled — on by default unless `?resolution=day`
  is requested — `photos/*.jpg` or `photos/<camera_slug>/*.jpg` for
  multi-camera runs, and `timelapse.gif` / `timelapse_<camera_slug>.gif`,
  generated or refreshed on demand when timelapse GIFs are enabled with `>= 2`
  non-excluded camera photos) via
  `/api/kraut_control/export_zip/<entry_id>/<run_selection>`.
- **Automatic Post-Harvest Backups:** Enable **Auto-export on run finish**
  inline in the **Settings** tab (or **Automatically export grow report on run
  finish** under **Configure → Control, quiet hours, expert offsets & dashboard
  → Dashboard, Field Guide & auto-export**) to save a `Markdown` or `JSON`
  backup automatically whenever a run completes.

## Activity Log (Home Assistant Logbook)

KrautControl provides a native Home Assistant `logbook` platform that translates
dispatched autonomous decisions (`kraut_control_activity` events, paired with
lightweight `kraut_control_command` context-attribution events) into concise,
reason-annotated entries — for example *"Exhaust fan 40% → 50% (exhausting
moisture with drier intake air · P3)"*, *"Shading cover closed (solar
heat-gain protection · P3)"*, or *"Manual override detected on Exhaust fan
(30 min hold)"*.

- Entries appear automatically on each growbox, Lung-Room, and irrigation-zone
  device page, in Home Assistant's global Activity view, in each growbox's
  **Devices & control** subview (`<tent>-devices`) 24-hour **Activity** card,
  and in the **Lung Rooms** tab's 24-hour **Activity** card.
- To prevent Recorder spam, binary switches, shading covers, irrigation pulses,
  `P0`/`P1` safety trips, manual holds, actuator exclusions, sensor calibration
  updates, action hints, and
  lifecycle transitions log immediately, while continuous fans, room
  ventilation, and dimmers only emit full Activity entries on on/off edges,
  `reason_key` changes, or `>= 10%` level deltas (and sunrise/sunset ramps log
  only start and completion). Debounced ticks still fire lightweight
  `kraut_control_command` events (without `entity_id`/`device_id`) so Home
  Assistant's global Logbook attributes hardware state changes to
  *KrautControl* without cluttering device Activity cards.

## Recorder & Database Footprint

Although `KrautControlCoordinator` evaluates every `30 s` (`2,880` ticks/day),
Home Assistant's Recorder only writes a `states` row when an entity's state or
attributes actually change.

### Built-In Recorder Optimizations

KrautControl minimizes SQLite/PostgreSQL growth out of the box (see
[ADR-4](./dev/ADRS.md) and [ADR-7](./dev/ADRS.md)):

- **ENUM states & TIMESTAMP countdowns:** Controller, Lung-Room, and irrigation
  statuses use discrete `SensorDeviceClass.ENUM` values rather than free-text
  strings, and pause/hold/photoperiod timers expose UTC
  `SensorDeviceClass.TIMESTAMP` deadlines so countdowns never emit per-minute
  database writes.
- **Attribute exclusions (`_unrecorded_attributes = frozenset({MATCH_ALL})`):**
  Every `sensor`, `binary_sensor`, and `switch` platform excludes rich live
  diagnostic attributes (fault lists, action hints, limited-actuator payloads,
  forecast breakdowns, ENUM option lists, and schedule metadata) from the
  `state_attributes` table while keeping them live in Home Assistant UI cards
  and automations.
- **Display-precision quantization:** Continuous climate, psychrometric,
  run-energy, DLI, soil-moisture, and reservoir sensors round their
  `native_value` to match `suggested_display_precision` (`0.1 °C`, `0.1% RH`,
  `0.01 kPa`, `0.01 kWh`, `0.01 mol/m²/d`), preventing sub-display sensor jitter
  and sub-`10 Wh` ticks from writing thousands of redundant rows per day.
  `lifetime_energy` intentionally retains `0.0001 kWh` (`0.1 Wh`) precision so
  `RestoreSensor` preserves `< 6 W` idle loads across Home Assistant restarts.
- **Change-gated diagnostic updates:** `stability_score`,
  `projected_run_electricity_cost`, `condensation_risk`, and
  `lung_room_mold_risk` suppress state writes when only volatile unrecorded
  attributes (such as ticking warmup hours, per-role kWh breakdowns, drifting
  run-average scores, or healthy RH fluctuations while `off`) change.
- **Clean Long-Term Statistics (`state_class`):** Continuous readings use
  `measurement`, resetting per-run totals (`run_energy`,
  `run_electricity_cost`) use `total` with `last_reset`, monotonic counters
  (`daily_light_integral`, `lifetime_energy`, `carbon_filter_wear_hours`,
  `irrigation_daily_runtime`) use `total_increasing`, and ENUM/TIMESTAMP/cost
  forecast sensors omit `state_class` so hourly statistics compact cleanly while
  raw states purge after `10` days.
- **Activity Log debouncing:** Continuous actuator adjustments are debounced in
  `activity_log.py` (`>= 10%` level delta or reason change), keeping `events`
  table growth low.

### Measured Reference Baseline

Entity counts scale with configured hardware (progressive disclosure never
creates entities for unconfigured capabilities):

| Scope | Enabled by default | Disabled by default | Total |
| --- | ---: | ---: | ---: |
| Minimal growbox (temperature + humidity probes only; includes read-only `calendar.<growbox>_run_plan`) | 32 | 4 | 36 |
| Full-capability growbox (light, variable fans, door, CO₂, PPFD, power, fire detector; includes `calendar.<growbox>_run_plan`) | 53 | 6 | 59 |
| Coupled Lung Room (sensors, room ventilation, fire detector) | 16 | 0 | 16 |
| Irrigation Zone (soil moisture + EC/pH/water temperature) | 10 | 0 | 10 |
| Curing Container (humidity + temperature) | 3 | 0 | 3 |
| **Full reference installation (all 4 devices combined)** | **82** | **6** | **88** |

In **steady state** (unchanged physical readings), the default entity set writes
**0 Recorder `states` rows per day**. On a realistic active flowering day
(`12/12` photoperiod, `240 W` lights-on / `25 W` lights-off, `700 µmol/m²/s`
PPFD, diurnal temperature/RH/CO₂ curves, two irrigation pulses, and gentle
curing-jar drift):

| Entity group | Estimated `states` rows / day | Share |
| --- | ---: | ---: |
| Lifetime energy (`lifetime_energy`, `0.0001 kWh` `RestoreSensor` precision when power telemetry is active) | ~2,880 | ~46% |
| Daily Light Integral (`daily_light_integral`, when PPFD or nominal PPFD is configured) | ~1,440 | ~23% |
| Run energy & run electricity cost (`0.01 kWh` / `0.01` currency steps) | ~430 | ~7% |
| Climate stability score (`stability_score`) | ~395 | ~6% |
| Growbox climate (`canopy_temperature`, `canopy_humidity`, `leaf_vpd`, `dew_point`, `dew_point_spread`, `canopy_co2`) | ~335 | ~5% |
| Lung Room climate (`lung_room_*`) | ~300 | ~5% |
| Projected run electricity cost (`projected_run_electricity_cost`; `0` during 24 h warmup) | ~265 | ~4% |
| Curing container & irrigation telemetry (`curing_jar_*`, `soil_moisture`, `irrigation_daily_runtime`) | ~200 | ~3% |
| Status ENUMs, timestamps, day counters & quiet-hours schedule | ~10 | < 1% |
| Diagnostic binary alerts (`condensation_risk`, `lung_room_mold_risk`, `device_fault`, etc., healthy day) | 0 | 0% |
| **Total (active day, full reference setup)** | **~6,255** | **100%** |

At Home Assistant's typical SQLite overhead (`~120–180 bytes` per `states` row
including indexes and deduplicated `state_attributes`), this corresponds to
roughly **0.75–1.1 MB/day** (**~7.5–11 MB** over Home Assistant's default
10-day purge window) — or **~4,815 rows/day** (**~0.6–0.85 MB/day**) without a
PPFD/DLI source, and **~1,240 rows/day** (**~0.15–0.22 MB/day**) without power
or PPFD telemetry. Enabling the optional disabled-by-default **Absolute
humidity** (`absolute_humidity`) or **Carbon filter weighted wear**
(`carbon_filter_wear_hours`, quantized to `0.1 h`) sensors adds up to
`~60–240` rows/day each.

### Recommended `recorder:` Exclusions (SD Cards & Small SSDs)

Most installations do not need custom Recorder filters. If you run Home
Assistant on an SD card or want the smallest possible database, you can exclude
low-value diagnostic entities in `configuration.yaml` (adjust entity globs if
you renamed devices or use a non-English Home Assistant locale).

**Keep recorded** — these sensors power the dashboard **Climate** history
charts, the Home Assistant Energy Dashboard, and **Grow Report** Long-Term
Statistics (`TENT_STAT_KEYS` / `LUNG_STAT_KEYS`):

- Growbox: `canopy_temperature`, `canopy_humidity`, `leaf_vpd`, `dew_point`,
  `dew_point_spread`, `stability_score`, `daily_light_integral`, `run_energy`,
  `lifetime_energy`
- Lung Room: `lung_room_temperature`, `lung_room_humidity`, `lung_room_vpd`
- Irrigation: `soil_moisture`

**Safe to exclude (zero impact on Grow Reports, Energy Dashboard, or live
cards):**

```yaml
recorder:
  exclude:
    entity_globs:
      # Countdown timestamps, day counters & fluctuating cost forecast
      - sensor.*_maintenance_pause_ends
      - sensor.*_manual_hold_ends
      - sensor.*_next_light_transition
      - sensor.*_phase_day
      - sensor.*_run_day
      - sensor.*_projected_run_electricity_cost
      # Optional disabled-by-default sensors (if you enabled them)
      - sensor.*_absolute_humidity
      - sensor.*_carbon_filter_weighted_wear
      # Secondary Lung-Room psychrometric chips (live values still render via WebSocket)
      - sensor.*_tent_to_room_moisture_delta
      # Advisory diagnostic flags (live alerts and automations still work normally)
      - binary_sensor.*_action_hint_active
      - binary_sensor.*_actuator_at_capacity
      - binary_sensor.*_planned_phase_end_reached
      - binary_sensor.*_advisory_harvest_slot_open
```

If you do not inspect historical DLI graphs or the Home Assistant Energy
Dashboard and want the largest further write reduction on an SD card, you can
also add `sensor.*_daily_light_integral_dli` (`~1,440` rows/day) and/or
`sensor.*_lifetime_energy` (`~2,880` rows/day while power is drawn) to
`entity_globs`. Live DLI badges, `run_energy` (`0.01 kWh`), and Grow Report
energy totals stored in KrautControl's runtime `Store` continue working
unaffected (note that excluding `lifetime_energy` removes it from the Home
Assistant Energy Dashboard).

## Backup, Restore & Storage Management

KrautControl stores all persistent grow data inside your Home Assistant
configuration directory so standard Home Assistant backups cover your runs,
grow journal, and photos automatically.

### What Home Assistant Backups Include

| Location | Contents | Included in HA Backup |
| --- | --- | --- |
| `<config>/.storage/kraut_control.<entry_id>` | Active run state, counters, phase history, unified grow journal (notes, trichomes, AI checks, photo metadata), and up to `25` archived runs (`run_history`). | **Yes** (Full & Partial Core backups). KrautControl's native `backup` hook (`async_pre_backup`) flushes pending debounced saves (normally delayed up to `5 min`) to disk before Home Assistant archives `<config>`. |
| `<config>/kraut_control_exports/` | Saved JSON/Markdown reports, captured camera snapshots & uploaded journal photos (`snapshots/<growbox>/<run_NNN>/*.jpg`), and generated timelapse GIFs (`timelapse*.gif`). | **Yes** (Full & Partial Core backups). |
| `<config>/home-assistant_v2.db` *(+ `-wal`)* | Home Assistant Recorder history & hourly **Long-Term Statistics** used for Grow Report climate tables and `climate.csv`. | **Full backups** (or Partial backups with *Database* enabled). Restoring only the database leaves `.storage/kraut_control.<entry_id>` and `kraut_control_exports/` untouched. |

### Expected Disk Footprint

- **Runtime `Store` JSON (`.storage/kraut_control.<entry_id>`):** Typically
  **50–500 KB** per growbox even with multiple archived runs and hundreds of
  journal entries.
- **Camera snapshots & uploads (`snapshots/`):** JPEG quality `85` is typically
  **100–400 KB** per photo (`~15–60 MB` per 90-day run at `1` snapshot/day, or
  `~60–240 MB` at `4` snapshots/day).
- **Timelapse GIFs (`timelapse*.gif`):** Capped at `640 px` width and `120`
  frames using a time-faithful per-day cadence (`450 ms/day`, up to `4`
  frames/day, holding empty gap days up to `4×` day duration via GIF frame
  delays without duplicating image frames), typically **5–25 MB** per camera
  per run.
- **Large-export diagnostics warning (`500 MiB`):** Download Diagnostics
  includes a non-PII `storage` summary (`export_total_mb`, `snapshots_bytes`,
  `export_file_count`, `snapshots_file_count`) and sets
  `storage.large_export_warning: true` once `<config>/kraut_control_exports/`
  reaches **500 MiB** (`500 * 1024 * 1024` bytes) so you can prune or offload
  old media before nightly backups slow down.

### Controlling Backup Size & Pruning Old Photos

- **Tune snapshot cadence:** Keep **Snapshots per day** (`camera_snapshots_per_day`)
  at `1` (or `0` for manual-only captures) under **Settings → Camera &
  timelapse**, and disable **Generate timelapse GIF for grow reports**
  (`camera_timelapse_gif`) if you do not need animated GIFs.
- **Archive & prune completed runs:** Download the self-contained **ZIP
  bundle** from **Run & Journal → Export** (which packs `report.md`,
  `report.json`, `climate.csv`, all photos, and any timelapse GIFs), store it
  off-box, and delete old run folders under
  `<config>/kraut_control_exports/snapshots/<growbox_slug>/<run_NNN>/` when
  you want to reclaim space.
- **External backup tools:** If you mirror `<config>` with rsync, Restic,
  Borg, or NAS snapshots, you can back up `.storage/` on a frequent schedule
  and sync or exclude `<config>/kraut_control_exports/snapshots/` separately
  to keep frequent snapshots small.

### Restoring Without Media Files (Graceful Degradation)

If you restore `.storage/kraut_control.<entry_id>` without
`<config>/kraut_control_exports/` (or after pruning older run folders):

- Growbox startup, climate control, active/archived run metrics, journal text,
  tags, trichome readings, and AI Grow Check notes load cleanly with zero
  errors.
- Requests for missing photos or timelapses via `/api/kraut_control/snapshots/`
  return clean HTTP `404` responses (never `500`), and deleting a journal entry
  whose photo is already absent on disk succeeds cleanly.
- Streaming ZIP exports (`report.md`) automatically omit missing photo and
  timelapse links so no broken `./snapshots/...` Markdown links appear, while
  preserving the full persisted metadata in `report.json`.
- **Download diagnostics** reports `storage.referenced_media_count` and
  `storage.missing_media_count` (without leaking any host paths or filenames)
  so you can verify media completeness after a restore.

## Downloading Redacted Diagnostics & System Health

- **Diagnostics:** Open **Settings → Devices & services → KrautControl**, open
  the three-dots menu next to a growbox, and select **Download diagnostics**.
  The bundle includes the config entry (`title`, schema versions `version` /
  `minor_version`, `data`, `options`, `subentries`), a non-PII `storage`
  summary (`export_dir_exists`, `export_total_bytes` / `export_total_mb`,
  `export_file_count`, `snapshots_bytes`, `snapshots_file_count`,
  `large_export_warning`, and — when loaded — `referenced_media_count` /
  `missing_media_count`), plus live `runtime` state
  (`stored_state`, `in_startup_grace`, `sensor_degraded`, `snapshot`, `result`,
  `room_arbitration`, `irrigation_zones`) when the entry is loaded and
  coordinator data is ready. Location-identifying, personal, and free-text
  fields — including `outdoor_weather_entity`, `outdoor_humidity_sensor`,
  `outdoor_forecast.entity_id`, `latitude`, `longitude`, user-chosen titles and
  names (`name`, `title`, `room_name`, `room_key`, `zone_name`, `recipe_name`,
  `container_name`, `binding_name`, `camera_label`, `label`), run and genetics
  lineage metadata (`run_name`, `cultivar`, `breeder`, `substrate_note`,
  `source_mother_entry_id`, `source_mother_run_id`, `source_mother_label`),
  media/export paths (`export_path`, `file_path`, `snapshot_paths`,
  `timelapse_paths`, `source_entity_id`), journal/AI/run text (`content`,
  `body`, `text`, `focus`, `notes`, `tags`), and credential keys (`access_token`,
  `api_key`, `authorization`, `password`, `secret`, `token`) — are automatically
  redacted (`**REDACTED**`), and surviving string values are additionally
  scrubbed for embedded URLs/credentials (including RTSP/RTMP), bearer/API
  tokens, email addresses, and absolute host filesystem paths before download
  so the JSON file is safe to attach to GitHub issues.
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
| Status shows **Emergency thermal light cutoff** | `P0` over-temperature protection latched the grow light off at `>= 43.0 °C` canopy temp. It clears automatically only once a live canopy temperature probe confirms `< 40.0 °C` (`3.0 °C` recovery hysteresis — it never unlatches while the canopy sensor is offline). |
| Status shows **Paused (room window open)** or **Out of target range** with a Lung-Room reason | Linked Lung-Room window stayed open past its debounce delay (default `30 s`), or Lung-Room assist is held by Lung-Room quiet hours, room comfort temp/humidity limits, the room mold guard, a paused/unavailable room actuator, or a higher-priority sibling growbox sharing the room. |
| Irrigation status shows **Waiting for daytime watering window** | Normal crop-steering protection: automatic watering is blocked during lights-off, held after lights-on for the substrate's post-lights-on delay (`30 min` soil / living soil, `90 min` coco / rockwool), and stopped before lights-off within its cutoff window (`120` / `150` / `180 min`). Use **Water now (bounded pulse)** if you want an immediate manual pulse. |
| Irrigation zone shows **Paused (leak sensor unavailable)** or refuses **Water now** | Fail-closed flood protection: when a floor leak sensor is configured, losing it pauses automatic and manual watering and blocks clearing a `locked_leak` lockout until the sensor returns online. Manual watering is also refused in **Advisor** mode, when the daily cap is reached, when the pump/valve is offline or paused, or when a linked reservoir float switch is active or offline. |
| Propagation or Seedling RH stops at `68%` | **Activated carbon filter installed** is protecting your carbon bed from waterlogging (capping **Propagation / Cloning** to `63–66% RH` / `68%` max and **Seedling / Clone** to `65–68% RH` / `68%` max). Enable **Propagation dome used** in the **Settings** tab or **Configure → Control, quiet hours, expert offsets & dashboard** if clones or seedlings are under a humidity dome, or disable the carbon-filter flag in **Reconfigure (2/3)** if no filter is attached yet. |
| Inspection light or camera snapshot is refused | Both are blocked by the photoperiod flowering dark-period light-leak guard (`stretch`, `early_flower`, `late_flower`) and active `P0` safety lockouts. In addition, read-only **Advisor** mode refuses inspection lights (never switches grow lights), while **Standby** mode and non-flowering dark periods block camera snapshots unless `allow_dark: true` is passed for an on-demand snapshot outside flowering. Wait for lights-on, switch mode, or resolve the active lockout; during flowering nights, use a green work light instead. |
| **Device or sensor fault** or a power/tank Repair notice is active | Check `binary_sensor.<growbox>_device_fault` (`fault_reasons`, `fault_summary`, `affected_entities`) and **Settings → System → Repairs**. Verify sensor updates (`60 min` staleness window, `120 min` for curing jars), inspect probes flagged as **Implausible** (condensation-saturated RH near `100%`, frozen/flatlined readings, or sudden jumps), clear occluded PPFD probes, switch external UIS ports back to `On`, align shared Lung-Room settings across sibling growboxes, refill/empty flagged humidifier or dehumidifier tanks, or inspect smart-plug power draw (including dark-period ghost draw `> 5.0 W`) on the affected actuator. |
| A tent temperature or humidity sensor is missing from the setup dropdown | The setup selector filters for standard `device_class: temperature` and `device_class: humidity` sensors. Inspect the entity under **Developer Tools → States** and set the matching `device_class` (via device settings, ESPHome/MQTT config, or `customize`) if it is missing. |
| Camera stream does not play live or snapshots fail | Under **Configure → Camera & timelapse**, link a native Home Assistant `camera.*` (or `image.*`) entity and set **Dashboard camera view mode** to **Live stream** for Home Assistant's built-in WebRTC/`go2rtc` playback. For RTSP or `go2rtc`-only cameras, add a Home Assistant **Generic Camera** with Still Image URL `http://<go2rtc-host>:1984/api/frame.jpeg?src=<stream_name>` and Stream Source URL `rtsp://<go2rtc-host>:8554/<stream_name>` so live WebRTC, daily snapshots, timelapse GIFs, and AI Grow Check all work through native HA camera services. |
| AI Grow Check cuts off or fails with a token-limit error | Your AI Task provider hit its output token cap before finishing. Increase **Max tokens** in your Home Assistant AI Task integration settings (for example `2,000–4,000` for reasoning models), or narrow `include_sections` and keep `camera_scope: primary`. |
