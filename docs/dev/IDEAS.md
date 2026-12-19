# Feature Ideas & Backlog

Single source of truth for open **KrautControl** feature wishes, prioritized
next steps, open design decisions, and deferred post-`v1.0` enhancements.

Completed ideas (`#1`, `#4`, `#6`, `#9–#19`) live in
[archive/IDEAS_ARCHIVE.md](./archive/IDEAS_ARCHIVE.md), and past Q&A rounds /
shipped plans live in [archive/](./archive/README.md). Original idea numbers
are preserved for traceability.

Once an idea is selected for implementation, either build it directly (for
compact `S`/`M` slices) or promote it into a dedicated vertical-slice plan
under [docs/dev/plans/](./plans) (mandatory for `P0` safety subsystems).

## Status & Effort Legend

- **Status:** `Idea` · `Planned` · `Implemented` · `Declined`
- **Effort:** `S` (compact, single slice) · `M` (moderate, 1–2 sessions) · `L`
  (major subsystem)
- **Risk:** `Low` (docs/UI) · `Medium` (store/flow/engine) · `High` (`P0`
  safety: flood, gas, chemical dosing)

## Prioritized Overview

| Prio | Idea # | Topic | Effort | Risk | Notes |
| --- | --- | --- | --- | --- | --- |
| **1** | **#7** | Home Assistant Marketplace Default Repository submission | `S` | `Low` | External default-catalog PR; biggest reach lever for `v1.0` |
| **2** | **#2** | Dynamic electricity tariff (`CONF_ELECTRICITY_PRICE_ENTITY`) | `S` | `Medium` | Incremental per-tick cost + `STORAGE_MINOR_VERSION` bump |
| **3** | **#8 (Stage 1)** | CO₂ visibility & KWL fresh-air boost on CO₂ depletion | `S` | `Low–Medium` | Builds cleanly on `v0.10.0` Lung-Room / KWL controls |
| **4** | **#5 (Stage 1–2)** | Multi-plant irrigation: docs, duplicate-actuator guard & per-zone VWC overrides | `S`–`M` | `Low–Medium` | Standalone without shared master-pump complexity |
| **5** | **#20** | Additional UI languages via local `locale/<lang>.json` assets | `M` | `Medium` | Builds on `v0.10.0` `i18n.py` + `locale/{en,de}.json` |
| **6** | **#5 (Stage 3)** | Multi-plant irrigation: shared `master_pump` & sequential queue | `L` | `High` | Post-`v1.0`; requires dedicated `P0` flood-safety plan |
| **7** | **#8 (Stage 2)** | Active CO₂ enrichment (`CO2_VALVE`) + KWL throttling & `P0` watchdogs | `L` | `High` | Post-`v1.0`; requires dedicated `P0` residential gas-safety plan |
| **8** | **#3** | Active peristaltic nutrient & pH dosing (`nutrient_reservoir`) | `L` | `High` | Post-`v1.0`; requires dedicated `P0` dosing-safety plan |

## Open Decisions

Compact decision log consolidated from
[archive/plans/2026-12-12_QA_ROUND2_ACTION_PLAN.md](./archive/plans/2026-12-12_QA_ROUND2_ACTION_PLAN.md) for
the remaining open ideas:

| ID | Idea # | Open Question | Options & Recommendation |
| --- | --- | --- | --- |
| **O2** | `#7` | Add subtle docs/sponsor link in `options.step.init.description`? | Marketplace Default PR only *(recommended: cleaner)* vs. adding a subtle link across locales. |
| **O3** | `#2` | Handle tariff sensors reporting `ct/kWh` instead of `€/kWh`? | Auto-detect `ct`/`cent` unit and divide by `100` *(recommended)* vs. requiring main currency/kWh. |
| **O7** | `#8` | CO₂ thresholds (Stage 1) & sealed vs. vented room detection (Stage 2)? | Stage 1: depletion boost below **`400 ppm`** *(recommended)*; high-CO₂ living-space boost (`> 1200–1400 ppm`) as opt-in. Stage 2: clarify how to distinguish tent-into-room vs. tent-outdoors exhaust. |
| **O9** | `#20` | Community locale review workflow & RTL polish? | Per-user `hass.locale.language` via the dashboard WebSocket is already implemented in `v0.10.0`; remaining scope is community locale review workflow and `dir="rtl"` styling. |
| **O11** | `#3`, `#5`, `#8` | Ordering of the three post-`v1.0` `P0` hardware subsystems? | Decide after real `v1.0` community feedback *(recommended)*. |

---

## Open Ideas

### 2. Dynamic Electricity Tariff Entity (`CONF_ELECTRICITY_PRICE_ENTITY`)

- **Status:** `Idea` *(migrated from [MASTER_PLAN.md](./plans/MASTER_PLAN.md)
  and [2026-12-10_DOGFOOD_UX_REFINEMENT_PLAN.md](./archive/plans/2026-12-10_DOGFOOD_UX_REFINEMENT_PLAN.md))*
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

### 5. Multi-Plant Irrigation: Custom VWC Overrides, Duplicate-Actuator Guard & Shared Master Pump Queue

- **Status:** `Idea` *(migrated from [2026-12-11_QA_ROUND1_ACTION_PLAN.md](./archive/plans/2026-12-11_QA_ROUND1_ACTION_PLAN.md) #11)*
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

### 7. Home Assistant Marketplace Default Repository Submission & Optional Options-Menu Support Link

- **Status:** `Idea` *(migrated from [2026-12-11_QA_ROUND1_ACTION_PLAN.md](./archive/plans/2026-12-11_QA_ROUND1_ACTION_PLAN.md) #8 & #12)*
- **Effort:** `S`
- **Summary:** Submit `manndreas/kraut-control` to the official Home Assistant
  Marketplace default catalog so newcomers can install KrautControl without
  adding a custom repository URL. Optionally also add a subtle documentation /
  sponsor link to `options.step.init.description` across supported locales.

### 8. CO₂-Aware KWL Ventilation & Safe Active CO₂ Enrichment

- **Status:** `Idea`
- **Effort:** `L` (`S` CO₂ telemetry & KWL depletion fresh-air boost · `L` active
  `CO2_VALVE` enrichment with KWL throttling & `P0` safety interlocks)
- **Summary:** Extend the existing `CONF_CO2_SENSOR` input and prototype
  `ActuatorRole.CO2_VALVE` engine hook in two clean stages:
  1. **CO₂ visibility & KWL fresh-air boost (`S`):** Surface tent `co2_ppm` in
     diagnostics/dashboard when configured and let the Lung-Room arbiter gently
     boost `room_ventilation` (KWL) under `P3` when lights-on canopy CO₂ drops
     below ambient (`< 400–450 ppm`, preventing photosynthetic depletion in
     unoccupied sealed rooms) — respecting `P1` mold rules and comfort
     temperature guardrails — plus optional high-CO₂ fresh-air purge for
     occupied living spaces.
  2. **Active CO₂ enrichment + KWL throttling (`L`):** Wire an optional
     `CO2_VALVE` actuator into config/options/adapters and coordinate it with
     the Lung Room by throttling `room_ventilation` during active enrichment
     (mirroring the existing `throttle_ventilation` pattern for humidifiers)
     while pausing dosing during high exhaust, dark periods, open doors, or
     tending.
- **Guardrails & open questions:**
  - Never intentionally throttle KWL in occupied living rooms *without* an
    active CO₂ system just to trap human-exhaled CO₂ (conflicts with health,
    comfort, and mold prevention).
  - Active CO₂ dosing in residential spaces is safety-critical (`P0`): requires
    a dedicated safety plan covering mandatory fresh (non-stale) CO₂ sensor
    readings, configurable hard ceiling (e.g. `<= 1400–1500 ppm` in living
    spaces) with forced KWL emergency purge on breach, pulse/daily watchdogs
    against stuck solenoid valves, and strict dark-period / door-open lockouts.

### 20. Additional UI Languages via Local `locale/<lang>.json` Assets

- **Status:** `Idea`
- **Effort:** `M`
- **Summary:** Extend Dashboard labels, cockpit phase tips, and the
  interactive `custom:kraut-control-field-guide-card` beyond the currently
  supported **EN / DE** locales (`i18n.py` + `locale/{en,de}.json`) to
  additional community languages without bloating the JS bundle or breaking
  offline operation:
  1. **Local bundled JSON assets:** Serve per-language locale JSON files
     locally via `StaticPathConfig` (versioned with `?v={_MANIFEST_VERSION}`).
  2. **On-demand loading & RTL:** Lazy-load only the active browser locale in
     `kraut-control-field-guide-card.js` (fallback to `en`, `dir="rtl"` for RTL
     locales) and honor per-user language in the dashboard WebSocket request.
  3. **Automated parity checks:** Enforce identical keys, placeholders, and
     terminology across all locale files.
- **Guardrails & open questions:**
  - Never fetch translation assets from remote CDNs/GitHub at runtime (must
    stay 100% local & offline) and do not stuff custom frontend trees into
    Hassfest-validated `strings.json`.
  - Keep the 11 full-length handbook Markdown chapters under `docs/guide/` in
    EN + DE (linking other locales cleanly to EN for deep-dive reading) so
    long-form maintenance stays sustainable.
