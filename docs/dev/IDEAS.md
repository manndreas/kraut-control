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

### 4. Science-Backed "Kraut Growing Field Guide" & In-Dashboard Knowledge Base

- **Status:** `Implemented`
- **Effort:** `M`
- **Summary:** Added a concise, scientifically grounded bilingual (**English &
  German**) growing handbook under [docs/guide/](../guide/README.md) and
  surfaced actionable guidance directly inside the Home Assistant integration
  (`frontend/field_guide.py`, `frontend/dashboard.py`,
  `frontend/kraut-control-field-guide-card.js`).
- **Decisions applied:**
  - **Language & terminology:** Published in full **English**
    ([docs/guide/en/](../guide/en/README.md)) and **German**
    ([docs/guide/de/](../guide/de/README.md)) with 1-click language switching in
    every chapter and live `EN | DE` switching in the dashboard card,
    consistently using the term **kraut**.
  - **Single source of truth:** All numeric phase targets and substrate VWC /
    pulse-soak parameters in the dashboard tab and interactive card are
    serialized directly from `PHASE_PROFILES` and `SUBSTRATE_PROFILES` so
    guidance never drifts from the physics engine.
  - **Staged capabilities delivered together:**
    - **10-chapter bilingual handbook** (`docs/guide/en/` & `docs/guide/de/`):
      Planning & Setup Basics, Genetics & Botany, Light & Photosynthesis,
      Climate/VPD/Airflow, Substrates & Root Zone, Nutrients/pH/EC, Training &
      Canopy, Diagnostics/Pests/IPM, Harvest/Drying/Curing, and Science vs.
      Bro-Science.
    - **Contextual cockpit phase & substrate tips** on every growbox view plus a
      dedicated **Field Guide** / **Kraut-Guide** dashboard tab (toggleable via
      `show_field_guide` under **Configure → Control, Leaf VPD & Quiet Hours**,
      enabled by default).
    - **Zero-dependency interactive Lovelace card**
      (`custom:kraut-control-field-guide-card`) bundled with the existing
      strategy module, providing interactive leaf-symptom & pest triage, live
      PPFD↔DLI and Leaf-VPD/dew-point calculators, live-highlighted phase &
      substrate matrices, and searchable chapter quick cards.
