# Grow Run Lifecycle UX, Multi-Run History & Data Export Plan

> **Status:** Archived — completed in `v0.8.0` across `store.py`, `coordinator.py`, `export.py`, `services.py`, `sensor.py`, `options_flow.py`, `frontend/dashboard.py`, i18n, docs, and test suite  
> **Parent specification:** [MASTER_PLAN.md](../../plans/MASTER_PLAN.md)  
> **Scope:** Confirmation-protected dashboard run controls, interactive
> `OptionsFlow` run management, drying-safe multi-run archive with phase
> timelines, optional automatic post-harvest backup export, and on-demand
> `kraut_control.export_run_data` service combining stored run metadata with
> Home Assistant Long-Term Statistics (`JSON`, `Markdown`, `CSV`).

This plan makes repeating grow cycles (harvest → drying → curing → next run)
effortless directly from the Home Assistant UI while guaranteeing that
historical grow context is preserved cleanly beyond Home Assistant Recorder's
default 10-day purge window.

---

## 1. Architectural Guardrails & Non-Negotiables

1. **Pure, Clock-Free `engine/`:** Zero Home Assistant, Recorder, filesystem, or
   clock imports inside `custom_components/kraut_control/engine/`. All archive,
   Recorder statistics queries, and file-export helpers live in
   `store.py`, `coordinator.py`, `export.py`, `options_flow.py`, `services.py`,
   and `frontend/dashboard.py`.
2. **Zero Entity Bloat & Recorder Hygiene (ADR-4):**
   - Do not add noisy per-run entities or duplicate time-series storage.
   - Surface run metadata and archived run summaries on the always-present
     `run_day` sensor (and preserve backwards-compatible `last_run_*` attributes
     on `run_electricity_cost`).
   - Query Home Assistant's existing Long-Term Statistics (`statistics_during_period`)
     on demand via the Recorder executor so the event loop is never blocked.
3. **Accidental-Reset Protection:**
   - Never expose unconfirmed `button` entities that could reset a 100-day grow
     from an accidental mobile tap.
   - Use Lovelace `button` cards with native `confirmation` dialogs and
     phase-aware `visibility` rules, paired with guided `OptionsFlow` forms.
4. **Full Backwards Compatibility & 10-Locale Parity:**
   - Legacy `Store` files containing only `last_run_summary` migrate seamlessly
     into `run_history`.
   - All new flow fields have `data_description` entries in `strings.json` and
     all 10 translation files (`ar`, `de`, `en`, `es`, `fr`, `it`, `pl`, `pt`,
     `tr`, `uk`), plus `icons.json` and Syrupy snapshot parity.

---

## 2. Implementation Slices

### Slice 1 — Multi-Run History, Phase Timelines & Drying-Safe Archiving

**Files:** `const.py`, `store.py`, `coordinator.py`, `__init__.py`

- Extend `store.py` with:
  - `PhaseRecord` (`phase`, `started_at`, `ended_at`, `duration_days`,
    `custom_recipe_name`).
  - Enriched `LastRunSummary` (retaining full constructor compatibility) with
    `run_id`, `run_number`, `run_name`, `genetics_type`, `started_at`,
    `electricity_price_per_kwh`, `estimated_cost`, `currency`, `phase_history`,
    `drying_days`, `drying_energy_kwh`, `drying_finished_at`, `notes`, and
    `export_path`.
  - `StoredGrowboxState` additions: `run_counter`, `current_run_name`,
    `current_run_phase_history`, and bounded `run_history` (`MAX_RUN_HISTORY = 25`),
    keeping `last_run_summary` synchronized with the latest archived run.
- Record phase transitions in `async_select_phase_option` and initialize an
  initial `PhaseRecord` on first entry setup in `__init__.py`.
- Fix post-harvest archiving semantics:
  - `async_finish_run(next_phase, notes=None, save_export=None)`:
    - From an active cultivation phase: archives the full run (including closed
      phase timeline, energy, estimated cost, and optional harvest notes) into
      `run_history` & `last_run_summary`, transitions to `drying` or `curing`
      (setting `operating_mode = STANDBY` for `curing`), and triggers optional
      file export.
    - From `drying` → `curing`: **does not** overwrite the cultivation summary
      with `flower_days = 0`; instead enriches the latest archived run with
      `drying_days`, `drying_energy_kwh`, `drying_finished_at`, and appended
      notes.
  - `async_start_new_run(initial_phase=SEEDLING, run_name=None, phase_day=1, operating_mode=None)`:
    - From `drying`: enriches the latest archived run with drying metrics
      without clobbering the cultivation run summary.
    - From `curing`: preserves the archived cultivation run untouched.
    - From an active cultivation phase: archives the active run before reset
      (and triggers auto-export if enabled).
    - Increments `run_counter`, applies `run_name` and `phase_day` (`1..365`),
      clears stale maintenance/inspection timers, and automatically resumes
      `AUTOPILOT` when coming out of `STANDBY` unless an explicit
      `operating_mode` was requested (while preserving `ADVISOR`).

### Slice 2 — Run Data Export Engine & Service (`kraut_control.export_run_data`)

**Files:** `export.py`, `services.py`, `services.yaml`, `const.py`

- Implement `custom_components/kraut_control/runs/export.py`:
  - Resolves requested runs (`"latest"`, `"current"`, `"all"`, or a specific
    `run_id` such as `"run-001"`).
  - Queries Home Assistant Long-Term Statistics (`statistics_during_period`,
    period `"day"`) via `recorder.get_instance(hass).async_add_executor_job(...)`
    for the growbox's key telemetry sensors (`canopy_temperature`,
    `canopy_humidity`, `leaf_vpd`, `dew_point`, `stability_score`,
    `daily_light_integral`, `run_energy`, plus coupled Lung Room temp/RH and
    irrigation soil moisture when configured), aggregating period `min`/`mean`/`max`
    and daily series. Gracefully falls back when Recorder is unavailable.
  - Formats complete grow reports in **`json`**, **`markdown`**, or **`csv`**.
  - Optional safe file writer saving reports to
    `<config_dir>/kraut_control_exports/<tent_slug>_<run_label>_<timestamp>.<ext>`
    via `hass.async_add_executor_job` with strict slug sanitization.
- Register `kraut_control.export_run_data` (`SupportsResponse.ONLY`) in
  `services.py` and `services.yaml`.
- Extend `kraut_control.start_new_run` (`run_name`, `phase_day`,
  `operating_mode`) and `kraut_control.finish_run` (`notes`, `save_export`).

### Slice 3 — Sensor Enrichment, Interactive `OptionsFlow` & Dashboard Controls

**Files:** `sensor.py`, `flow_helpers.py`, `options_flow.py`, `frontend/dashboard.py`

- Enrich the always-present `run_day` sensor attributes with active run identity
  (`run_id`, `run_number`, `run_name`, `run_started_at`, `archived_runs_count`)
  and `last_run_*` summary fields, and add `last_run_id`, `last_run_name`,
  `last_run_drying_days`, and `archived_runs_count` to `run_electricity_cost`.
- Expand `KrautControlOptionsFlow`:
  - Add **`auto_export_on_finish`** (`bool`, default `False`) and
    **`auto_export_format`** (`markdown` / `json` / `csv`, default `markdown`)
    to the **Tuning** step.
  - Add a **Manage grow run** (`manage_run`) submenu with guided forms for
    **Start new grow run** (`run_name`, `initial_phase`, `phase_day`,
    `operating_mode`) and **Finish grow run** (`next_phase`, `notes`,
    `save_export`), executing directly against the coordinator without forcing a
    full entry reload.
- Update `frontend/dashboard.py` (Section 8 **Run Telemetry & Energy**):
  - Add confirmation-protected native Lovelace `button` cards calling
    `kraut_control.finish_run` (Drying / Curing) and `kraut_control.start_new_run`
    with phase-aware `visibility` rules so growers can complete and restart
    cycles directly from the dashboard without accidental taps.

### Slice 4 — Translations, Icons, Documentation & Verification

**Files:** `strings.json`, `translations/*.json` (all 10 locales), `icons.json`,
`docs/*.md`, `docs/dev/*.md`, `tests/components/kraut_control/*.py`,
`tests/components/kraut_control/snapshots/test_snapshots.ambr`

- Update `strings.json`, all 10 translation files, and `icons.json`.
- Add focused unit and integration tests for multi-run history, drying-safe
  archiving, `OptionsFlow` run management, `export_run_data` (JSON/Markdown/CSV,
  mocked Recorder LTS, missing-Recorder fallback, file saving, auto-export), and
  update Syrupy snapshots.
- Update user & developer documentation (`CONTROLS.md`, `DRYING_AND_CURING.md`,
  `DASHBOARD.md`, `DIAGNOSTICS.md`, `AUTOMATION_EXAMPLES.md`,
  `INTEGRATION_QUALITY_SCALE.md`, `MASTER_PLAN.md`, `README.md`).
- Validate with `pytest`, `ruff format --check`, `ruff check`, `mypy`,
  `pyright`, and `markdownlint-cli2`.
