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

- **Status:** `Idea`
- **Effort:** `M`
- **Summary:** When a growbox has a linked `tent_camera`, automatically capture
  periodic snapshots (e.g. `1–2` images per day and optionally on phase
  changes) and include them in exported grow run reports.
- **Additional ideas for this feature:**
  - Configurable image output format (e.g. `jpg`, `png`, `webp`, etc.).
  - Automatic timelapse **GIF** generation included in the report to visualize
    the full grow cycle from seedling to harvest.
  - Optional self-contained HTML report or ZIP bundle alongside Markdown/JSON
    exports.
- **Guardrails & open questions:**
  - Strictly capture only while `is_lights_on` (after sunrise ramp / mid-day)
    so dark frames are avoided and camera IR night-vision LEDs never disturb
    photoperiod flowering.
  - Evaluate image format conversion and GIF creation against KrautControl's
    zero-PyPI-dependency design (`"requirements": []` in `manifest.json`) vs.
    pure-Python encoding or optional dependencies.
  - Define storage location (`<config>/kraut_control_exports/` vs. HA
    `/media/kraut_control/`) and retention/cleanup rules so multi-run archives
    do not fill disk space.

### 2. Dynamic Electricity Tariff Entity (`CONF_ELECTRICITY_PRICE_ENTITY`)

- **Status:** `Idea` *(migrated from [MASTER_PLAN.md](./plans/MASTER_PLAN.md)
  and [DOGFOOD_UX_REFINEMENT_PLAN.md](./plans/DOGFOOD_UX_REFINEMENT_PLAN.md))*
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
