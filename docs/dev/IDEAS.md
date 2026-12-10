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

- **Status:** `Implemented` (`v0.8.0`, reviewed in `v0.8.1`)
- **Effort:** `M`
- **Summary:** Shipped as a 10-chapter bilingual (**EN / DE**) handbook under
  [docs/guide/](../guide/README.md) paired with profile-synced phase tips, a
  dedicated dashboard tab (`frontend/field_guide.py`), and the interactive
  `custom:kraut-control-field-guide-card` (leaf/pest triage and live PPFD/DLI &
  Leaf-VPD calculators).
