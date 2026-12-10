# Feature Ideas & Backlog

Lightweight scratchpad for future **KrautControl** feature wishes, dogfooding
ideas, and deferred post-`v1.0` enhancements.

Once an idea is selected for implementation, either build it directly (for
small changes) or promote it into a detailed vertical-slice plan under
[docs/dev/plans/](./plans/).

## Status & Effort Legend

- **Status:** `Idea` · `Planned` · `Implemented` · `Declined`
- **Effort:** `S` (compact, single slice) · `M` (moderate, 1–2 sessions) · `L`
  (major subsystem)

---

## Ideas

### 1. Camera Snapshots & Timelapse GIF in Grow Reports

- **Status:** `Implemented`
- **Effort:** `M`
- **Summary:** When a growbox has a linked `tent_camera`, KrautControl can
  automatically capture `1–2` JPEG snapshots per day (strictly during
  `is_lights_on`, never in dark periods) plus on-demand captures via
  `kraut_control.capture_snapshot`, save them under
  `config/kraut_control_exports/snapshots/<growbox>/<run_id>/`, compile an
  animated timelapse `.gif` (`timelapse.gif`), and embed both the timelapse and
  captioned daily photos into exported grow reports (`snapshots.py`,
  `export.py`, `run_lifecycle.py`, `coordinator.py`, `services.py`).
- **Decisions applied:**
  - Snapshot output format is fixed to `.jpg` (EXIF-normalized RGB JPEG via
    Home Assistant Core's built-in Pillow dependency, preserving
    `"requirements": []`).
  - Timelapse output format is animated `.gif` (downscaled to max `640 px`
    wide, requiring at least 2 photos).

### 2. Dynamic Electricity Tariff Entity (`CONF_ELECTRICITY_PRICE_ENTITY`)

- **Status:** `Idea` *(migrated from [MASTER_PLAN.md](./plans/MASTER_PLAN.md)
  and [DOGFOOD_UX_REFINEMENT_PLAN.md](./plans/archive/DOGFOOD_UX_REFINEMENT_PLAN.md))*
- **Effort:** `S`
- **Summary:** Allow linking an optional `sensor.*` or `input_number.*` dynamic
  electricity tariff entity (such as Tibber, aWATTar, or EPEX Spot) in addition
  to the static `electricity_price_per_kwh` fallback.
- **Guardrails & open questions:**
  - Requires incremental per-tick cost integration
    (`run_cost += delta_kwh * max(0.0, current_price)`) persisted in
    `StoredGrowboxState` and `LastRunSummary` so hourly spot-price changes
    never retroactively alter historical kWh costs of the ongoing grow run.

### 3. Active Peristaltic Nutrient & pH Dosing (`nutrient_reservoir` Subentry)

- **Status:** `Idea` *(migrated from [MASTER_PLAN.md](./plans/MASTER_PLAN.md)
  ADR-3)*
- **Effort:** `L`
- **Summary:** Extend `v1.0`'s read-only reservoir EC, pH, and water
  temperature monitoring with active peristaltic acid/base and nutrient dosing
  pumps via a dedicated `nutrient_reservoir` subentry.
- **Guardrails & open questions:**
  - Requires guided pump flow-rate calibration (`ml/s`), mandatory mixing
    settle delays between doses, hard per-dose and daily chemical caps, and
    probe-plausibility / staleness lockouts to prevent runaway overdosing.

### 4. Science-Backed "Kraut Growing Field Guide" & In-Dashboard Knowledge Base

- **Status:** `Implemented` (`v0.8.0`, reviewed in `v0.8.1`, expanded to 11
  chapters & active tent override callouts in `v0.9.0`)
- **Effort:** `M`
- **Summary:** Shipped as an 11-chapter (`00–10`) bilingual (**EN / DE**)
  handbook under [docs/guide/](../guide/README.md) paired with profile-synced
  phase tips, active tent override callouts, a streamlined dashboard tab
  (`frontend/field_guide.py`), and the interactive
  `custom:kraut-control-field-guide-card` (leaf/pest triage and live PPFD/DLI &
  Leaf-VPD calculators).

### 5. Multi-Plant Irrigation: Custom VWC Overrides, Duplicate-Actuator Guard & Shared Master Pump Queue

- **Status:** `Idea` *(migrated from [QA_ACTION_PLAN.md](./plans/archive/QA_ACTION_PLAN.md) #11)*
- **Effort:** `L` (`S` docs/guard · `M` per-zone VWC overrides · `L` shared
  master pump + sequential queue)
- **Summary:** Enhance multi-plant setups sharing one growbox with three
  incremental slices:
  1. **Docs & duplicate-actuator guard (`S`):** Document multi-plant setups
     (individual mini-pumps vs. shared pump + valves) in
     [docs/IRRIGATION.md](../IRRIGATION.md) and warn in `subentry_flow.py` if
     two zones bind the same `irrigation_actuator`.
  2. **Per-zone custom VWC band overrides (`M`):** Allow optional
     `custom_vwc_low_pct` / `custom_vwc_high_pct` per `irrigation_zone` subentry
     so plants in the same substrate (or probes with different calibrations)
     can target distinct dryback corridors.
  3. **Shared `master_pump` & sequential zone queue (`L`):** Coordinate one
     shared upstream pump with `N` per-pot solenoid valves so only one valve
     opens at a time (constant dripper pressure) with defined valve-before-pump
     sequencing and shared `P0` flood abort.
- **Guardrails & open questions:**
  - Irrigation is a `P0` flood-safety subsystem — the shared `master_pump` +
    queue slice requires a dedicated vertical-slice safety plan under
    `docs/dev/plans/` covering reboot persistence, stuck valves, dry-run
    wattage checks, and `ΔVWC` watchdogs across queued zones.

### 6. Native Read-Only AI Grow Check Service (`kraut_control.analyze_growbox`)

- **Status:** `Idea` *(migrated from [QA_ACTION_PLAN.md](./plans/archive/QA_ACTION_PLAN.md) #9 Stage 2)*
- **Effort:** `M`
- **Summary:** Optional follow-up if the `v0.9.0` opt-in blueprint
  (`blueprints/automation/kraut_control/ai_grow_check.yaml`) sees strong user
  adoption: expose a read-only `kraut_control.analyze_growbox` service action
  (`SupportsResponse.OPTIONAL`, `ai_task` in `after_dependencies`) and a
  capability-gated dashboard button shown only when the user explicitly selects
  an `ai_task.*` entity.
- **Guardrails & open questions:**
  - Must remain strictly opt-in and read-only (zero AI in the control loop),
    never capture or switch on lights during photoperiod dark periods, and
    never write long text responses into Recorder entity states.

### 7. HACS Default Repository Submission & Optional Options-Menu Support Link

- **Status:** `Idea` *(migrated from [QA_ACTION_PLAN.md](./plans/archive/QA_ACTION_PLAN.md) #8 & #12)*
- **Effort:** `S`
- **Summary:** Submit `manndreas/kraut-control` to the official HACS Default
  Repository so Home Assistant newcomers can install KrautControl without
  adding a custom repository URL. Optionally also add a subtle documentation /
  sponsor link to `options.step.init.description` across all 10 locales.
