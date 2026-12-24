# Grow Report Export Format (`report.json` & ZIP Bundles)

KrautControl exports structured grow-run reports in **JSON** (`report.json` /
`kraut_control.export_run_data`), human-readable **Markdown** (`report.md`), and
authenticated **ZIP bundles** combining Markdown, JSON, captured photos, and any
compiled timelapse GIF.

The canonical machine-readable contract is published as a **JSON Schema
(Draft 2020-12)** in
[`docs/schemas/grow-report.v1.schema.json`](./schemas/grow-report.v1.schema.json),
auto-generated from
[`custom_components/kraut_control/runs/export_schema.py`](../custom_components/kraut_control/runs/export_schema.py).

## Formats & Delivery Channels

| Channel | Output | Notes |
| --- | --- | --- |
| **Grow Journal → ZIP download** | `kraut-control-<growbox>-<run>-<date>.zip` | Contains `report.md`, `report.json`, optional `climate.csv` (or `<run_id>/climate.csv` for multi-run exports when hourly climate data is enabled), `photos/...`, and `timelapse.gif` (or `<run_id>/timelapse.gif` for multi-run exports). Defaults to hourly Long-Term Statistics (`?resolution=hour`, overrideable via `?resolution=day` or the drawer checkbox). Automatically generates or refreshes `timelapse.gif` on demand for active and archived runs with `>= 2` photos when **Generate timelapse GIF for grow reports** is enabled (cached when fresh). |
| **Grow Journal → JSON / MD download** | `.json` / `.md` browser download | Calls `kraut_control.export_run_data` (`return_response: true`, honoring the drawer's hourly toggle); JSON wraps `growboxes: [ExportPayload, ...]`. |
| **`kraut_control.export_run_data` (`save_to_file: true`)** | `<config>/kraut_control_exports/<growbox>_<run>_<stamp>.{json,md}` | Writes one standalone `ExportPayload` JSON or Markdown report per targeted growbox (defaults to compact `statistics_resolution: "day"`; opt in to `"hour"` for hourly series and day/night splits). |

## General Conventions

- **Schema declaration (`$schema`):** Every `ExportPayload` JSON document
  includes a `"$schema"` URI pointing to the release-pinned raw GitHub URL of
  `docs/schemas/grow-report.v1.schema.json` (plus integer `"schema_version": 1`).
- **Timestamps:** All timestamps (`exported_at`, `started_at`, `ended_at`,
  `finished_at`, `drying_finished_at`, `captured_at`, `timestamp_utc`) are
  **ISO-8601 strings with explicit timezone offset** (UTC `+00:00`). Daily
  statistics buckets use local calendar dates (`YYYY-MM-DD`).
- **Units:** Temperatures in `°C`, relative humidity in `%`, Leaf VPD in `kPa`,
  energy in `kWh`, yield in `g`, efficiency in `g/kWh`, currency from Home
  Assistant's `hass.config.currency`, and statistics units copied from each
  sensor's `unit_of_measurement` attribute (or `null` if unavailable).
- **Media paths:**
  - Inside `report.json`, `snapshots[].file_path`,
    `journal[].media[].file_path`, `journal[].snapshot_paths[]`, and
    `timelapse_paths` are relative POSIX paths rooted under
    `<config>/kraut_control_exports/` (e.g.
    `snapshots/<growbox>/<run_id>/<file>.jpg`).
  - Inside a ZIP archive, `report.md` automatically rewrites those links to the
    packed archive paths relative to the ZIP root (`photos/<file>.jpg`,
    `photos/<camera_slug>/<file>.jpg` for multi-camera runs,
    `photos/<run_id>/...`, `timelapse.gif`, and `timelapse_<camera_slug>.gif`
    for secondary cameras).
- **Language:** Exported `setup_advisor` labels and recommendations are always
  rendered in English (`lang="en"`) for deterministic, portable archives.

## Top-Level Payload (`ExportPayload`)

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `$schema` | `string` (URI) | No | Release-pinned URL of `grow-report.v1.schema.json`. |
| `schema_version` | `1` (integer) | Yes | Export schema major version. |
| `exported_at` | `string` (ISO-8601) | Yes | UTC timestamp when the export was generated. |
| `growbox` | `ExportGrowbox` | Yes | Growbox identity, genetics, active phase, mode, and archive count. |
| `run_selection` | `string` | Yes | Normalized selector used (`latest`, `current`, `all`, or a specific `run_id`). |
| `statistics_available` | `boolean` | Yes | `true` when Home Assistant Recorder Long-Term Statistics returned data for at least one selected run. |
| `statistics_source` | `"recorder_lts"` | No | Single source of truth for exported climate time series (Home Assistant Recorder Long-Term Statistics; never mixed with 10-day raw state history). |
| `statistics_resolution` | `"day" \| "hour"` | No | Granularity used for Recorder queries (`"day"` default in `export_run_data`, `"hour"` default in ZIP bundles). |
| `statistics_warning` | `string \| null` | No | Honest coverage note emitted when Recorder is unavailable, excludes configured sensors, or returns `< 50%` average coverage across the run window. |
| `setup_advisor` | `ExportSetupAdvisor` | No | Hardware capability matrix (`T0`–`T4`) and warmup-gated upgrade advice (omitted when `include_setup_advisor=False`). |
| `runs` | `ExportRun[]` | Yes | One or more selected active/archived grow runs. |

## Growbox Object (`ExportGrowbox`)

| Field | Type | Description |
| --- | --- | --- |
| `entry_id` | `string` | Immutable Home Assistant `ConfigEntry` ID. |
| `name` | `string` | Growbox display name. |
| `genetics_type` | `"photoperiod" \| "autoflower"` | Configured genetics mode. |
| `active_phase` | `ExportGrowthPhase` | Current lifecycle phase (`seedling`, `early_veg`, `late_veg`, `stretch`, `early_flower`, `late_flower`, `drying`, `curing`). |
| `operating_mode` | `"autopilot" \| "manual" \| "advisor" \| "standby"` | Current controller mode. |
| `archived_runs_count` | `integer >= 0` | Number of archived runs currently stored on the growbox. |

## Run Object (`ExportRun`)

| Field | Type | Description |
| --- | --- | --- |
| `run_id` | `string` | Stable per-growbox sequential run key (e.g. `run-001`). |
| `run_number` | `integer >= 1` | Monotonic 1-based run number. |
| `run_name` | `string \| null` | Optional user-assigned run name. |
| `display_name` | `string` | Resolved human-readable run title (`run_name` → `"{cultivar} · {Mon YYYY}"` → `Run #N`). |
| `status` | `"active" \| "completed"` | Whether the run is currently active or archived. |
| `active_phase` | `ExportGrowthPhase` *(optional)* | Present on `active` runs; omitted on `completed` runs. |
| `genetics_type` | `"photoperiod" \| "autoflower" \| null` | Genetics recorded for this run (`null` possible on legacy archived runs). |
| `cultivar`, `breeder`, `substrate_note` | `string \| null` | Optional run metadata. |
| `plant_count` | `integer \| null` | Optional plant count. |
| `dry_yield_grams`, `yield_grams_per_kwh` | `number \| null` | Dry harvest yield (`g`) and energy efficiency (`g/kWh`). |
| `expected_harvest_day` | `integer \| null` *(optional)* | Optional cultivar/breeder harvest target day (`21..240`; flowering days for photoperiod, total days for autoflower). |
| `started_at`, `finished_at` | `string \| null` | ISO-8601 start/finish timestamps (`finished_at` is `null` while active). |
| `total_days`, `flower_days` | `integer >= 0` | Elapsed total and flowering days. |
| `drying_days`, `drying_energy_kwh`, `drying_finished_at` | `integer/number/string \| null` | Post-harvest drying summary once completed. |
| `total_energy_kwh` | `number` | Cumulative grow energy (`kWh`). |
| `role_energy_kwh` | `Record<string, number>` *(optional)* | Cumulative per-role energy split (`grow_light`, `exhaust_fan`, `circulation_fan`, `dehumidifier`, `humidifier`, `cooler`, `heater`, `other`) in `kWh` when per-device or standalone power telemetry was recorded. |
| `electricity_price_per_kwh`, `estimated_cost`, `currency` | `number/string \| null` | Tariff snapshot, estimated electricity cost, and currency code. |
| `average_stability_score` | `number \| null` | Average climate stability (`0`–`100` %). |
| `phase_history` | `ExportPhase[]` | Chronological phase segments (`phase`, `started_at`, `ended_at`, `duration_days`, `custom_recipe_name`, optional `energy_kwh`). |
| `snapshots` | `ExportSnapshot[]` | Flattened `v1` projection of captured photos from the run's unified journal with `captured_at`, `file_path`, run/phase day, optional `slot_key`, canopy `T`/`RH`/`VPD`, optional `camera_id` / `camera_label`, `source` (`"camera" \| "upload"`), `note`, `starred`, and `exclude_from_timelapse`. |
| `journal` | `ExportJournalEntry[]` | Unified timestamped journal entries with `entry_id`, `category` (primary preset tag alias from `ExportJournalCategory`: `note`, `watering_feeding`, `training`, `defoliation`, `transplant`, `ipm`, `milestone`, `trichome_check`, `ai_check`, `snapshot`, `phase_change`), optional `tags` (preset + custom tags), `text`, optional `body`, `starred`, `media` (`ExportJournalMedia[]` with `file_path`, `captured_at`, optional `source` (`"camera" \| "upload"`), `camera_id`, `camera_label`, `slot_key`, and `exclude_from_timelapse`), `ai_metadata`, `trichome_reading` (`clear_pct` / `cloudy_pct` / `amber_pct`), climate context, and optional `snapshot_paths`. |
| `timelapse_paths` | `Record<string, string>` *(optional)* | Per-camera timelapse GIF paths keyed by camera entity ID (or `"primary"` when no camera ID is recorded) when one or more timelapses exist. |
| `notes` | `string \| null` | Optional closing harvest notes. |
| `export_path` | `string \| null` | Last saved report path on disk for archived runs. |
| `statistics` | `Record<string, ExportMetricStatistics>` | Per-metric Long-Term Statistics (`entity_id`, `unit`, `samples`, `min`, `mean`, `max`, `total_change`, optional `coverage_pct`, `daily[]`, plus optional `hourly[]`, `day_night_daily[]`, and `day_night_summary` when `statistics_resolution: "hour"`), or `{}` when omitted/unavailable. |

## Hourly Climate Series, Day/Night Split & `climate.csv`

When `statistics_resolution: "hour"` is requested (default in ZIP bundles, opt-in
via `kraut_control.export_run_data` or the Journal export drawer checkbox):

- **Single source of truth (`recorder_lts`):** All series come exclusively from
  Home Assistant Recorder Long-Term Statistics, which retains hourly aggregates
  indefinitely. Raw state history (typically purged after ~10 days) is never
  mixed in.
- **Hourly buckets (`statistics.<metric>.hourly[]`):** Each item carries
  `t` (UTC ISO-8601 bucket start), `period` (`"day"` for lights-on or `"night"`
  for lights-off), and available `min` / `mean` / `max` / `change` values. The
  `daily[]` array is derived deterministically from the same hourly buckets so
  existing v1 readers continue to work seamlessly.
- **DST-safe Day/Night split (`day_night_daily[]` & `day_night_summary`):**
  Every 1-hour UTC bucket is classified at its midpoint (`+30 min`) against the
  growbox's local timezone, `lights_on_time`, `genetics_type` (including
  `autoflower_hours_on`), and historical `phase_history` (including custom
  phase-recipe photoperiods) via the pure `engine/climate_series.py` helper.
  `day_night_summary` reports run-wide day/night min/mean/max, sample counts,
  and `day_night_delta` (`day_mean - night_mean`).
- **Tabular CSV (`climate.csv` inside ZIP bundles):** Tidy UTF-8 CSV with
  header `timestamp_utc,local_date,period,metric,unit,min,mean,max,change`
  sorted chronologically (`climate.csv` for single-run ZIPs;
  `<run_slug>/climate.csv` for multi-run `all` ZIPs). Omitted when hourly
  statistics are disabled or unavailable.
- **Markdown visualization:** `report.md` renders zero-dependency Unicode
  sparklines (`▁▂▃▄▅▆▇█`) and per-metric coverage percentages in the statistics
  table, adds a **Day vs. Night Climate Summary** table when hourly splits are
  present, and surfaces `statistics_warning` as a callout note whenever
  Recorder data is missing or partial.

## What Is Intentionally Excluded

- **Secrets & credentials:** Camera RTSP URLs, Home Assistant auth tokens,
  API keys, and external weather entity IDs are never written into grow
  reports.
- **Raw high-frequency state dumps:** Exports summarize climate telemetry via
  Home Assistant Long-Term Statistics rather than dumping raw state history
  rows.
- **External AI privacy boundary:** When `kraut_control.analyze_growbox`
  builds statistics context via `build_ai_export_view`, it projects strictly
  through the allowlist types (`AiExportGrowbox`, `AiExportRunBase`,
  `AiExportRunEnergy`) in `runs/export_schema.py` — excluding `entry_id`,
  `$schema`, `setup_advisor`, `electricity_price_per_kwh`, `export_path`,
  `notes`, `journal`, `snapshots`, and `timelapse_paths` unless explicitly
  opted in via their dedicated context sections. Saved `ai_check` journal
  entries (carrying additive `body` and `ai_metadata` provenance in
  `report.json` and clearly labeled `[AI-generated]` in Markdown reports) are
  also excluded from the `journal` context section by default to prevent AI
  feedback loops.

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
