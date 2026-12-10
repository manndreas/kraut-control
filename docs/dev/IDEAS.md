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

- **Status:** `Idea`
- **Effort:** `M` *(incremental across 3 stages: `S` docs → `S/M` dashboard
  integration → `M` interactive diagnostic card)*
- **Summary:** Add a concise, scientifically grounded growing handbook to the
  repository and surface actionable excerpts directly inside the Home Assistant
  integration so growers understand both *what* KrautControl automates and
  *why* the underlying horticultural physics matter.
- **Terminology & language:**
  - **Language:** English (consistent with the rest of the repository and HACS
    audience).
  - **Crop terminology:** Consistently refer to the plant simply as **Kraut**
    (and general horticultural terms such as indoor crops / short-day flowering
    plants where appropriate).
- **Proposed handbook chapters (`docs/guide/`, ~2–4 min read each):**
  1. **Genetics & Botany:** Genotype vs. phenotype ($P = G + E + G \times E$),
     photoperiod vs. autoflower cycles, chemotypes (terpene and resin
     profiles), mother plants & cloning, stress-induced hermaphroditism
     prevention.
  2. **Light & Photosynthesis:** PAR spectrum (including far-red / UV basics),
     PPFD vs. **DLI** (Daily Light Integral), photoperiods, light saturation
     point, and CO₂ interplay (Liebig's law of the minimum).
  3. **Climate, VPD & Airflow:** Leaf vs. air temperature, **Leaf VPD**,
     stomatal conductance, dew-point spread, air exchange, and mold prevention
     (cross-linked with [PHASES_AND_VPD.md](../PHASES_AND_VPD.md)).
  4. **Substrates & Root Zone:** Standard Soil, Living Soil (rhizosphere
     microbiome), Coco, and Rockwool/Hydro — CEC, root-zone oxygenation,
     dryback, and crop steering (cross-linked with
     [IRRIGATION.md](../IRRIGATION.md)).
  5. **Nutrients, pH & EC:** Macro- and micronutrients, **mobile vs. immobile**
     nutrients, substrate-specific pH availability windows, EC/osmotic
     pressure, and antagonism / lockout avoidance.
  6. **Training & Canopy Management:** LST, Topping/FIM, SCROG,
     defoliation/lollipopping — physiological basis (apical dominance, light
     penetration) and when less is more.
  7. **Diagnostics — Deficiencies, Toxicities, Pests & Pathogens:** Compact
     leaf-symptom decision tree (lower vs. upper canopy → mobile vs. immobile),
     common pests (fungus gnats, spider mites, thrips), pathogens (powdery
     mildew, *Botrytis* bud rot, root rot), and preventive IPM.
  8. **Harvest, Drying & Curing:** Ripeness indicators (glandular trichome
     progression: clear → cloudy → amber), chlorophyll degradation, water
     activity ($a_w$), and `60/60` preservation (cross-linked with
     [DRYING_AND_CURING.md](../DRYING_AND_CURING.md)).
  9. **Science vs. Bro-Science:** Brief evidence-based reality check on common
     myths (e.g., 48 h pre-harvest darkness, flushing studies, ice-water
     shocks, aggressive late defoliation).
- **Staged rollout across repo & Home Assistant integration:**
  - **Stage 1 — Modular Repository Handbook (`docs/guide/`):** Self-contained
    Markdown chapters linked from [README.md](../../README.md) and
    cross-referenced with existing user docs. Optionally publishable as a
    static docs site (e.g., GitHub Pages / MkDocs) with zero runtime overhead
    in Home Assistant.
  - **Stage 2 — In-Dashboard Field Guide & Contextual Phase Tips:** Extend the
    built-in Lovelace strategy (`frontend/kraut-control-strategy.js`):
    - **Field Guide tab (optional/toggleable):** Compact quick-reference cards
      (VPD target matrix, substrate pH/EC ranges, deficiency cheat sheet,
      `60/60` drying/curing checklist).
    - **Phase- & substrate-contextual cockpit tips:** Dynamically surface 3–4
      relevant targets and pitfalls inside each growbox view based on its live
      `phase` (`Seedling` → `Curing`) and `substrate` (`Standard Soil`,
      `Living Soil`, `Coco/Rockwool`), with deep links to the corresponding
      full chapter.
  - **Stage 3 — Interactive Quick-Diagnostic Frontend Card:** Lightweight,
    zero-dependency card in `frontend/` offering an interactive leaf-symptom
    triage helper (canopy location + visual symptom → likely mobile/immobile
    cause & check steps) and a compact PPFD/DLI/VPD reference calculator.
- **Guardrails & open questions:**
  - Keep structured phase/substrate tip metadata compact and backed by a single
    source of truth so numbers in the dashboard never drift from
    `PHASES_AND_VPD.md`, `IRRIGATION.md`, or `DRYING_AND_CURING.md`.
  - Preserve `"requirements": []` and keep the frontend bundle lightweight (no
    heavy Markdown parsers or external CDNs loaded inside Home Assistant).
  - Decide whether the Field Guide dashboard tab is enabled by default or
    opt-in via dashboard/integration options so minimalist setups stay
    uncluttered.
