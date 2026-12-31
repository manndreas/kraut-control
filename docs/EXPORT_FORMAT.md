# Grow Report Export Format (`report.json` & ZIP Bundles)

KrautControl exports structured grow-run reports in **JSON** (`report.json` /
`kraut_control.export_run_data`), human-readable **Markdown** (`report.md`), and
authenticated **ZIP bundles** combining Markdown, JSON, optional hourly
`climate.csv`, captured photos, and any compiled timelapse GIFs.

The canonical machine-readable contract is published as a **JSON Schema
(Draft 2020-12)** in
[`docs/schemas/grow-report.v1.schema.json`](./schemas/grow-report.v1.schema.json),
auto-generated from
[`custom_components/kraut_control/runs/export_schema.py`](../custom_components/kraut_control/runs/export_schema.py).

## Formats & Delivery Channels

| Channel | Output | Notes |
| --- | --- | --- |
| **Grow Journal → ZIP download** | `kraut-control-<growbox>-<run>-<date>.zip` | Served from authenticated `/api/kraut_control/export_zip/{entry_id}/{run_selection}`. Contains `report.md`, `report.json`, optional `climate.csv` (or `<run_slug>/climate.csv` for multi-run exports when hourly climate data is enabled), `photos/...`, and `timelapse.gif` / `timelapse_<camera_slug>.gif` (or `<run_slug>/timelapse*.gif` for multi-run exports). Defaults to hourly Long-Term Statistics (`?resolution=hour`), overrideable via `?resolution=day` or the drawer's **Include hourly climate data & climate.csv** checkbox (checked by default). Automatically generates or refreshes per-camera time-faithful timelapse GIFs (`450 ms/day`, splitting multi-shot days up to `4` frames/day and holding empty gap days up to `4×` day duration) on demand for active and archived runs with `>= 2` non-excluded camera snapshots (`source: "camera"`) when **Generate timelapse GIF for grow reports** is enabled (cached when fresh). |
| **Grow Journal → JSON / MD download** | `kraut-control-<growbox>-<run>-<date>.{json,md}` | Calls `kraut_control.export_run_data` (`return_response: true`, `include_timelapse: false`, honoring the drawer's hourly toggle). The JSON response envelope contains `format`, `run_selection`, and `growboxes: [ExportPayload, ...]`; Markdown downloads save the rendered `content` string directly. |
| **`kraut_control.export_run_data` (`save_to_file: true`)** | `<config>/kraut_control_exports/<growbox>_<run>_<stamp>.{json,md}` | Writes one standalone `ExportPayload` JSON or Markdown report per targeted growbox (UTC `YYYYMMDD_HHMMSS` stamp, with `_2`, `_3`, … suffix on collision) and returns `saved_paths`. Defaults to `format: "json"`, `run_selection: "latest"`, and compact `statistics_resolution: "day"` (opt in to `"hour"` for hourly series and day/night splits). Generates timelapse GIFs on disk only when both `include_timelapse: true` and `save_to_file: true`. `kraut_control.finish_run` with `save_export: true` (or the `auto_export_on_finish` option) writes to the same directory. |

### ZIP Archive Layout

In multi-run exports (`run_selection: all` with `> 1` run), per-run folders use
`<run_slug>` — the Home Assistant slugified `run_id` (for example, `run-001`
becomes `run_001`):

```text
# Single-run ZIP
report.md
report.json
climate.csv                              # omitted when resolution=day or no hourly LTS
timelapse.gif                            # primary camera (>= 2 eligible camera photos)
timelapse_<camera_slug>.gif              # secondary camera(s), if any
photos/<file>.jpg                        # single-camera run (and uploaded photos)
photos/<camera_slug>/<file>.jpg          # multi-camera run (camera captures)

# Multi-run ("all") ZIP
report.md
report.json
<run_slug>/climate.csv                   # per run with hourly LTS
<run_slug>/timelapse.gif                 # per run (primary camera)
<run_slug>/timelapse_<camera_slug>.gif   # per run (secondary cameras)
photos/<run_slug>/<file>.jpg             # single-camera run (and uploaded photos)
photos/<run_slug>/<camera_slug>/<file>.jpg  # multi-camera run (camera captures)
```

## General Conventions

- **Schema declaration (`$schema`):** Every `ExportPayload` JSON document
  includes a `"$schema"` URI pointing to the release-pinned raw GitHub URL of
  `docs/schemas/grow-report.v1.schema.json` (pinned to `v<version>` for semver
  releases in `manifest.json`, or `main` on dev builds) alongside integer
  `"schema_version": 1`.
- **Timestamps:** All timestamps (`exported_at`, `started_at`, `ended_at`,
  `finished_at`, `drying_finished_at`, `captured_at`, `timestamp_utc`, and
  hourly bucket `t`) are **ISO-8601 strings with explicit timezone offset**
  (UTC `+00:00`). Daily statistics buckets (`date`) and `climate.csv`
  `local_date` values use local calendar dates (`YYYY-MM-DD`).
- **Units:** Temperatures in `°C`, relative humidity in `%`, Leaf VPD in `kPa`,
  energy in `kWh`, yield in `g`, efficiency in `g/kWh`, currency from Home
  Assistant's `hass.config.currency`, and statistics `unit` copied from each
  sensor's live `unit_of_measurement` attribute (falling back to the entity
  registry, or `null` if unavailable).
- **Media paths:**
  - Inside `report.json` (including inside ZIP bundles), `snapshots[].file_path`,
    `journal[].media[].file_path`, `journal[].snapshot_paths[]`, and
    `timelapse_paths` values are canonical relative POSIX paths rooted under
    `<config>/kraut_control_exports/` (e.g.
    `snapshots/<growbox_slug>/<run_slug>/<file>.jpg`,
    `snapshots/<growbox_slug>/<run_slug>/timelapse.gif`).
  - Inside a ZIP archive, `report.md` automatically rewrites those links to the
    packed archive paths relative to the ZIP root (`photos/<file>.jpg`,
    `photos/<camera_slug>/<file>.jpg`, `photos/<run_slug>/...`,
    `timelapse.gif`, `timelapse_<camera_slug>.gif`, or
    `<run_slug>/timelapse*.gif`). Photos or timelapses missing on disk (for
    example after a store-only restore or manual pruning) are omitted cleanly
    from `report.md` while preserving all journal prose and full `report.json`
    metadata. For Home Assistant backup, restore, and storage-pruning guidance,
    see [Backup, Restore & Storage Management](./DIAGNOSTICS.md#backup-restore--storage-management).
- **Language:** Exported `display_name` defaults (month abbreviations / `Run #N`)
  and `setup_advisor` labels and recommendations are always rendered in English
  (`lang="en"`) for deterministic, portable archives.

## Top-Level Payload (`ExportPayload`)

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `$schema` | `string` (URI) | No | Release-pinned raw GitHub URL of `grow-report.v1.schema.json` (always emitted by KrautControl). |
| `schema_version` | `1` (integer) | Yes | Export schema major version. |
| `exported_at` | `string` (ISO-8601) | Yes | UTC timestamp when the export was generated. |
| `growbox` | `ExportGrowbox` | Yes | Growbox identity, genetics, active phase, mode, and archive count. |
| `run_selection` | `string` | Yes | Normalized selector used (`latest`, `current`, `all`, or a specific `run_id`). |
| `statistics_available` | `boolean` | Yes | `true` when Home Assistant Recorder Long-Term Statistics returned data for at least one selected run. |
| `statistics_source` | `"recorder_lts"` | No | Single source of truth for exported climate time series (Home Assistant Recorder Long-Term Statistics; never mixed with 10-day raw state history). |
| `statistics_resolution` | `"day" \| "hour"` | No | Granularity used for Recorder queries (`"day"` default in `export_run_data`, `"hour"` default in ZIP bundles). |
| `statistics_warning` | `string \| null` | No | Honest coverage note emitted when Recorder is unavailable, no sensors exist, Recorder returned no rows for the run window, configured sensors are missing from Recorder, or average coverage is `< 50%` across the run window. Omitted when no warning applies. |
| `setup_advisor` | `ExportSetupAdvisor` | No | Hardware capability matrix (`T0`–`T4`) and warmup-gated upgrade advice (omitted when `include_setup_advisor=False`). |
| `runs` | `ExportRun[]` | Yes | One or more selected active/archived grow runs. |

## Growbox Object (`ExportGrowbox`)

All fields are required:

| Field | Type | Description |
| --- | --- | --- |
| `entry_id` | `string` | Immutable Home Assistant `ConfigEntry` ID. |
| `name` | `string` | Growbox display name. |
| `genetics_type` | `"photoperiod" \| "autoflower"` | Configured genetics mode. |
| `active_phase` | `ExportGrowthPhase` | Current lifecycle phase (`propagation`, `seedling`, `early_veg`, `late_veg`, `stretch`, `early_flower`, `late_flower`, `drying`, `curing`). |
| `operating_mode` | `"autopilot" \| "manual" \| "advisor" \| "standby"` | Current controller mode. |
| `archived_runs_count` | `integer >= 0` | Number of archived runs currently stored on the growbox. |

## Run Object (`ExportRun`)

| Field | Type | Description |
| --- | --- | --- |
| `run_id` | `string` | Stable per-growbox sequential run key (e.g. `run-001`). |
| `run_number` | `integer >= 1` | Monotonic 1-based run number. |
| `run_name` | `string \| null` | Optional user-assigned run name. |
| `display_name` | `string` | Resolved human-readable run title (`run_name` → `"{cultivar} · {Mon YYYY}"` or bare `cultivar` → `Run #N`). |
| `status` | `"active" \| "completed"` | Whether the run is currently active or archived. |
| `active_phase` | `ExportGrowthPhase` *(optional)* | Present on `active` runs; omitted on `completed` runs. |
| `genetics_type` | `"photoperiod" \| "autoflower" \| null` | Genetics recorded for this run (`null` possible on legacy archived runs). |
| `cultivar`, `breeder`, `substrate_note` | `string \| null` | Optional run metadata. |
| `plant_count` | `integer >= 1 \| null` | Optional plant count. |
| `dry_yield_grams`, `yield_grams_per_kwh` | `number \| null` | Dry harvest yield (`g`) and energy efficiency (`g/kWh`). |
| `expected_harvest_day` | `integer \| null` *(optional)* | Optional cultivar/breeder harvest target day (`21`–`240`; flowering days for photoperiod, total days for autoflower). |
| `run_type` | `"standard" \| "mother"` *(optional)* | Run workflow mode (`"standard"` default or `"mother"` perpetual vegetative mode). |
| `source_mother_entry_id`, `source_mother_run_id`, `source_mother_label` | `string \| null` *(optional)* | Optional genetics lineage identifying the source mother growbox, mother run ID, and label for clone runs. |
| `total_cuttings_taken` | `integer >= 0` *(optional)* | Cumulative number of cuttings logged across the run's journal entries. |
| `started_at`, `finished_at` | `string \| null` | ISO-8601 start/finish timestamps (`finished_at` is `null` while active). |
| `total_days`, `flower_days` | `integer >= 0` | Elapsed total and flowering days. |
| `drying_days`, `drying_energy_kwh`, `drying_finished_at` | `integer (>= 0) / number / string \| null` | Post-harvest drying summary once completed. |
| `total_energy_kwh` | `number` | Cumulative grow energy (`kWh`). |
| `role_energy_kwh` | `Record<string, number>` *(optional)* | Cumulative per-role energy split (`grow_light`, `exhaust_fan`, `circulation_fan`, `dehumidifier`, `humidifier`, `cooler`, `heater`, `other`) in `kWh` when positive per-device or standalone power telemetry was recorded. |
| `electricity_price_per_kwh`, `estimated_cost`, `currency` | `number / number / string \| null` | Tariff snapshot, estimated electricity cost, and currency code. |
| `average_stability_score` | `number \| null` | Average climate stability (`0`–`100` %). |
| `phase_history` | `ExportPhase[]` | Chronological phase segments: required `phase`, `started_at`, `ended_at` (`string \| null`), `duration_days` (`integer >= 1`), `custom_recipe_name` (`string \| null`); optional `energy_kwh` (`number \| null`). |
| `snapshots` | `ExportSnapshot[]` | Flattened `v1` projection of run media from the unified journal: required `captured_at`, `file_path`, `run_day` (`>= 1`), `phase`, `phase_day` (`>= 1`), `slot_key` (`string \| null`), `canopy_temp_c`, `canopy_rh_pct`, `leaf_vpd_kpa` (`number \| null`); optional `camera_id`, `camera_label`, `source` (`"camera" \| "upload"`), `note`, `starred`, `exclude_from_timelapse`. |
| `journal` | `ExportJournalEntry[]` | Unified timestamped journal entries: required `entry_id`, `timestamp_utc`, `run_day` (`>= 1`), `phase`, `phase_day` (`>= 1`), `category` (`note`, `watering_feeding`, `training`, `defoliation`, `transplant`, `cuttings`, `ipm`, `milestone`, `trichome_check`, `ai_check`, `snapshot`, `phase_change`), `content`, `canopy_temp_c`, `canopy_rh_pct`, `leaf_vpd_kpa`; optional `tags` (`string[]`), `title` (`string \| null`), `starred` (`boolean`), `media` (`ExportJournalMedia[]`: required `file_path`, `captured_at`; optional `source`, `camera_id`, `camera_label`, `slot_key`, `exclude_from_timelapse`), `ai_metadata` (`ExportAiJournalMetadata \| null`: required `source: "ai"`; optional `ai_task_entity`, `language`, `focus`, `included_sections`, `camera_attached`, `user_photos_attached`, `turn_count >= 1`), `trichome_reading` (`ExportTrichomeReading \| null`: `clear_pct`, `cloudy_pct`, `amber_pct` integers `0..100`), `cuttings_count` (`integer 1..500 \| null`), and `snapshot_paths` (`string[]`). |
| `timelapse_paths` | `Record<string, string>` *(optional)* | Per-camera timelapse GIF paths keyed by camera entity ID (or `"primary"` when no camera ID is recorded) when one or more timelapses exist. |
| `notes` | `string \| null` | Optional closing harvest notes. |
| `export_path` | `string \| null` | Last saved report path on disk for archived runs. |
| `statistics` | `Record<string, ExportMetricStatistics>` | Per-metric Long-Term Statistics (see below), or `{}` when omitted or unavailable. |

## Setup Advisor Object (`ExportSetupAdvisor`)

Included at the top level unless `include_setup_advisor=False`:

- **Required fields:** `growbox` (`string`), `setup_stage` (`"monitoring" | "starter" | "precision" | "full"`), `setup_stage_label` (`string`), `observed_hours` (`number`), `warmup_hours` (`number`), `warmup_complete` (`boolean`), `capabilities` (`ExportSetupCapability[]`), `recommendations` (`ExportSetupRecommendation[]`).
- **Optional field:** `active_phase` (`ExportGrowthPhase`).
- **`ExportSetupCapability`:** required `subsystem`, `label`, `tier` (`"none" | "passive" | "on_off" | "stepped" | "variable"`), `tier_code` (`"T0"`–`"T4"`), `tier_label`, `importance` (`"core" | "high" | "situational" | "optional" | "not_needed"`), `importance_label`, `advisor_status` (`"" | "not_needed" | "room_ok" | "bottleneck"`), `advisor_status_label`, `detail`; optional `recommendation_code`.
- **`ExportSetupRecommendation`:** required `code`, `priority` (`"P0"`–`"P4"`), `title`, `reason`; optional `observed_pct` (`number`).

## Statistics Metrics, Hourly Series, Day/Night Split & `climate.csv`

### Metric Keys (`run.statistics` & `climate.csv`)

KrautControl discovers Recorder Long-Term Statistics for configured entities on
the growbox and its subentries:

- **Growbox metrics:** `canopy_temperature`, `canopy_humidity`, `leaf_vpd`,
  `dew_point`, `stability_score`, `daily_light_integral`, `run_energy`.
- **Coupled Lung Room metrics (when configured):** `lung_room_temperature`,
  `lung_room_humidity`.
- **Irrigation zone metrics (when configured with a soil moisture sensor):**
  `soil_moisture_<zone_slug>` (disambiguated with `_<subentry_id>` if two zones
  share a slug).

Each `ExportMetricStatistics` object contains required `entity_id`, `unit`
(`string | null`), `samples` (`integer >= 0`), `min`, `mean`, `max`,
`total_change` (`number | null`), and `daily[]` (`ExportDailyStatRow`: required
`date`, optional `min` / `mean` / `max` / `change`), plus optional
`coverage_pct` (`number`), `hourly[]`, `day_night_daily[]`, and
`day_night_summary`.

### Hourly Climate Series & Day/Night Split

When `statistics_resolution: "hour"` is requested (default in ZIP bundles, opt-in
via `kraut_control.export_run_data` or the Journal export drawer checkbox):

- **Single source of truth (`recorder_lts`):** All series come exclusively from
  Home Assistant Recorder Long-Term Statistics, which retains hourly aggregates
  indefinitely. Raw state history (typically purged after ~10 days) is never
  mixed in.
- **Hourly buckets (`statistics.<metric>.hourly[]`):** Each
  `ExportHourlyStatRow` carries required `t` (UTC ISO-8601 bucket start),
  optional `period` (`"day"` for lights-on or `"night"` for lights-off), and
  available `min` / `mean` / `max` / `change` values. The `daily[]` array is
  derived deterministically from the same hourly buckets so existing v1 readers
  continue to work seamlessly.
- **DST-safe Day/Night split (`day_night_daily[]` & `day_night_summary`):**
  Every 1-hour UTC bucket is classified at its midpoint (`+30 min`) against the
  growbox's local timezone, `lights_on_time`, `genetics_type` (including
  `autoflower_hours_on`), and historical `phase_history` (including custom
  phase-recipe photoperiods) via `engine/climate_series.py`.
  `day_night_daily[]` provides per-local-date (`date`) optional `day` / `night`
  `ExportPeriodAggregate | null` objects (`min`, `mean`, `max`, `samples`).
  `day_night_summary` reports run-wide `day_min` / `day_mean` / `day_max` /
  `day_samples`, `night_min` / `night_mean` / `night_max` / `night_samples`,
  and `day_night_delta` (`day_mean - night_mean`).
- **Tabular CSV (`climate.csv` inside ZIP bundles):** Tidy UTF-8 CSV (`\n` line
  endings) with header
  `timestamp_utc,local_date,period,metric,unit,min,mean,max,change` sorted
  chronologically by `timestamp_utc`, then `metric` (`climate.csv` for
  single-run ZIPs; `<run_slug>/climate.csv` for multi-run `all` ZIPs). Text
  cells matching OWASP spreadsheet formula-injection triggers (leading `=`,
  `+`, `-`, `@`, tab/CR/LF, or leading whitespace before `=`, `+`, `-`, `@`)
  are prefixed with `'`. Omitted when hourly statistics are disabled or
  unavailable.

### Markdown Report (`report.md`) Structure

`format_export_markdown` renders one `# KrautControl Grow Run Report` document
containing per growbox:

1. Growbox header (`## <growbox.name>`), metadata line (`Exported at`,
   `Genetics`, `Active phase`, `Operating mode`, `Statistics`), and an optional
   `> **Recorder statistics note:**` callout whenever `statistics_warning` is
   set.
2. Per selected run (`### <display_name> (<status>)`):
   - Summary key-value table (cultivar, breeder, genetics, plants, substrate,
     start/finish timestamps, total/flower/drying days, optional expected
     harvest day, energy, estimated cost, dry yield, and stability score).
   - `#### Phase Timeline` table (when `phase_history` is non-empty).
   - `#### Climate & Telemetry Statistics (HA Long-Term Statistics)` table with
     zero-dependency 24-character Unicode sparklines (`▁▂▃▄▅▆▇█`) and coverage
     percentages, followed by `#### Day vs. Night Climate Summary` when hourly
     day/night summaries are present.
   - Optional `#### Notes`, `#### Grow Journal (<N>)` (with optional bold
     `title`, inline or blockquoted Markdown `content`, `[AI-generated]` badge
     and provenance line on AI entries, `[Trichomes: ...]` badges, climate
     context, and photo links), `#### Timelapse`, and `#### Grow Photos (<N>)`.
3. `### Setup Capabilities & Hardware Recommendations` (when `setup_advisor` is
   present), with the capability table and either `#### Recommendations for Next Run`
   or a no-upgrade-needed summary once warmup is complete.

## Minimal Valid `report.json` Example

```json
{
  "$schema": "https://raw.githubusercontent.com/manndreas/kraut-control/v0.16.0/docs/schemas/grow-report.v1.schema.json",
  "schema_version": 1,
  "exported_at": "2026-06-01T10:00:00+00:00",
  "growbox": {
    "entry_id": "01JEXAMPLEGROWBOXENTRYID",
    "name": "Flower Tent",
    "genetics_type": "photoperiod",
    "active_phase": "drying",
    "operating_mode": "autopilot",
    "archived_runs_count": 1
  },
  "run_selection": "latest",
  "statistics_available": true,
  "statistics_source": "recorder_lts",
  "statistics_resolution": "hour",
  "runs": [
    {
      "run_id": "run-001",
      "run_number": 1,
      "run_name": "Spring Run",
      "display_name": "Spring Run",
      "status": "completed",
      "genetics_type": "photoperiod",
      "cultivar": "Northern Lights",
      "breeder": null,
      "plant_count": 2,
      "substrate_note": "Living soil",
      "dry_yield_grams": 185.0,
      "yield_grams_per_kwh": 0.92,
      "expected_harvest_day": 63,
      "started_at": "2026-03-01T06:00:00+00:00",
      "finished_at": "2026-05-24T06:00:00+00:00",
      "total_days": 85,
      "flower_days": 62,
      "drying_days": 8,
      "drying_energy_kwh": 4.2,
      "drying_finished_at": "2026-06-01T06:00:00+00:00",
      "total_energy_kwh": 201.087,
      "role_energy_kwh": {
        "grow_light": 152.4,
        "exhaust_fan": 34.187,
        "dehumidifier": 14.5
      },
      "electricity_price_per_kwh": 0.32,
      "estimated_cost": 64.35,
      "currency": "EUR",
      "average_stability_score": 93.4,
      "phase_history": [
        {
          "phase": "late_flower",
          "started_at": "2026-04-20T06:00:00+00:00",
          "ended_at": "2026-05-24T06:00:00+00:00",
          "duration_days": 34,
          "custom_recipe_name": null,
          "energy_kwh": 78.5
        }
      ],
      "snapshots": [
        {
          "captured_at": "2026-05-23T12:00:00+00:00",
          "file_path": "snapshots/flower_tent/run_001/20260523_120000.jpg",
          "run_day": 84,
          "phase": "late_flower",
          "phase_day": 34,
          "slot_key": "2026-05-23:solar_noon",
          "canopy_temp_c": 24.4,
          "canopy_rh_pct": 47.8,
          "leaf_vpd_kpa": 1.38,
          "camera_id": "camera.tent_cam",
          "camera_label": "Canopy Cam",
          "source": "camera",
          "note": "Pre-harvest check",
          "starred": true,
          "exclude_from_timelapse": false
        }
      ],
      "journal": [
        {
          "entry_id": "je-001",
          "timestamp_utc": "2026-05-23T12:00:00+00:00",
          "run_day": 84,
          "phase": "late_flower",
          "phase_day": 34,
          "category": "trichome_check",
          "tags": ["trichome_check"],
          "title": "Pre-harvest check",
          "content": "Mostly cloudy trichomes across upper colas.",
          "starred": true,
          "trichome_reading": {
            "clear_pct": 10,
            "cloudy_pct": 75,
            "amber_pct": 15
          },
          "canopy_temp_c": 24.4,
          "canopy_rh_pct": 47.8,
          "leaf_vpd_kpa": 1.38,
          "media": [
            {
              "file_path": "snapshots/flower_tent/run_001/20260523_120000.jpg",
              "captured_at": "2026-05-23T12:00:00+00:00",
              "source": "camera",
              "camera_id": "camera.tent_cam",
              "camera_label": "Canopy Cam",
              "slot_key": "2026-05-23:solar_noon"
            }
          ],
          "snapshot_paths": ["snapshots/flower_tent/run_001/20260523_120000.jpg"]
        }
      ],
      "timelapse_paths": {
        "camera.tent_cam": "snapshots/flower_tent/run_001/timelapse.gif"
      },
      "notes": "Clean finish, jarred at 60% RH.",
      "export_path": null,
      "statistics": {
        "canopy_temperature": {
          "entity_id": "sensor.flower_tent_canopy_temperature",
          "unit": "°C",
          "samples": 2,
          "min": 20.8,
          "mean": 22.9,
          "max": 25.1,
          "total_change": null,
          "coverage_pct": 100.0,
          "daily": [
            { "date": "2026-05-23", "min": 20.8, "mean": 22.9, "max": 25.1 }
          ],
          "hourly": [
            { "t": "2026-05-23T02:00:00+00:00", "period": "night", "min": 20.8, "mean": 21.1, "max": 21.5 },
            { "t": "2026-05-23T12:00:00+00:00", "period": "day", "min": 24.2, "mean": 24.7, "max": 25.1 }
          ],
          "day_night_daily": [
            {
              "date": "2026-05-23",
              "day": { "min": 24.2, "mean": 24.7, "max": 25.1, "samples": 1 },
              "night": { "min": 20.8, "mean": 21.1, "max": 21.5, "samples": 1 }
            }
          ],
          "day_night_summary": {
            "day_min": 24.2,
            "day_mean": 24.7,
            "day_max": 25.1,
            "day_samples": 1,
            "night_min": 20.8,
            "night_mean": 21.1,
            "night_max": 21.5,
            "night_samples": 1,
            "day_night_delta": 3.6
          }
        }
      }
    }
  ]
}
```

## What Is Intentionally Excluded

- **Secrets & credentials:** Camera RTSP URLs, Home Assistant auth tokens,
  API keys, and external weather entity IDs are never written into grow
  reports.
- **Raw high-frequency state dumps:** Exports summarize climate telemetry via
  Home Assistant Long-Term Statistics rather than dumping raw state history
  rows.
- **External AI privacy boundary:** When `kraut_control.analyze_growbox`
  builds statistics context via `build_ai_export_view`
  (`runs/export/ai_view.py`), it projects strictly through the allowlist types
  (`AiExportPayload`, `AiExportGrowbox`, `AiExportRun`, `AiExportRunBase`,
  `AiExportRunEnergy`, `AiExportMetricStatistics`) in `runs/export_schema.py`
  plus explicit nested key allowlists for `phase_history`, `daily`, and
  `day_night_summary`. Internal identifiers, tariffs, disk paths, free-form
  notes/media, and bulky series (such as `entry_id`, `$schema`,
  `statistics.<metric>.entity_id`, `hourly`, `day_night_daily`,
  `electricity_price_per_kwh`, `export_path`, `notes`, `journal`,
  `snapshots`, `timelapse_paths`, `role_energy_kwh`, and
  `expected_harvest_day`) are never projected into the AI export view. Within
  that view, energy fields (`AiExportRunEnergy`,
  `phase_history[*].energy_kwh`, and `statistics.run_energy`), Lung Room
  metrics (`lung_room_*`), and irrigation metrics (`soil_moisture_*`) are
  gated strictly on the `energy`, `lung_room`, and `irrigation` sections — so
  omitting them from `include_sections` keeps their data out of the
  statistics summary as well. Hardware capabilities (`hardware`), live
  energy/tariff figures (`energy`), Lung Room context (`lung_room`),
  irrigation context (`irrigation`), lights-on camera frames (`camera`), and
  recent grower journal notes (`journal`) are likewise controlled by their
  dedicated `include_sections` entries (omitting `include_sections` includes
  all available sections on turn 1, whereas follow-up turns omit `camera` by
  default and dark periods always block tent cameras). Journal entries
  carrying `ai_metadata` provenance (rendered with `[AI-generated]` in
  Markdown reports) and empty photo- or phase-only entries are excluded from
  the `journal` AI context section by default (which is also capped at the 12
  most recent notes) to prevent AI feedback loops.

## Versioning & Compatibility Policy

- **Additive changes keep `schema_version: 1`:** New optional fields, new
  statistics metric keys, or new enum members that preserve backward reading
  extend `grow-report.v1.schema.json` in place. Top-level and nested objects
  declare `"additionalProperties": true` so older v1 readers tolerate newer
  additive fields.
- **Breaking changes bump `schema_version`:** Renaming or removing fields,
  tightening required types, or changing units/semantics increments
  `EXPORT_SCHEMA_VERSION` and publishes a new
  `docs/schemas/grow-report.v<N>.schema.json`. Previous schema files remain
  committed under `docs/schemas/` so archived exports stay validatable.
