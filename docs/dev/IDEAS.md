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

- **Status:** `Implemented` *(migrated from [QA_ACTION_PLAN.md](./plans/archive/QA_ACTION_PLAN.md) #9 Stage 2)*
- **Effort:** `M`
- **Summary:** Optional follow-up if the `v0.9.0` opt-in blueprint
  (`blueprints/automation/kraut_control/ai_grow_check.yaml`) sees strong user
  adoption: expose a read-only `kraut_control.analyze_growbox` service action
  (`SupportsResponse.OPTIONAL`, `ai_task` in `after_dependencies`) and a
  strictly capability-gated dashboard trigger (with an optional one-line focus
  prompt, e.g. in the cockpit or Field Guide *Diagnostics* tab) shown **only**
  when the user explicitly links an `ai_task.*` entity.
- **Guardrails & open questions:**
  - Must remain strictly opt-in, hidden by default, and read-only (zero AI in
    the control loop), never capture or switch on lights during photoperiod
    dark periods, and never write long text responses into Recorder entity
    states.
  - **No custom AI chat agent UI in the dashboard:** Avoid reinventing a chat
    client inside `frontend/`; users who want conversational Q&A should use
    Home Assistant's native **Assist** (`conversation.*`), while KrautControl
    stays focused on structured, guarded one-shot advisory checks.

### 7. HACS Default Repository Submission & Optional Options-Menu Support Link

- **Status:** `Idea` *(migrated from [QA_ACTION_PLAN.md](./plans/archive/QA_ACTION_PLAN.md) #8 & #12)*
- **Effort:** `S`
- **Summary:** Submit `manndreas/kraut-control` to the official HACS Default
  Repository so Home Assistant newcomers can install KrautControl without
  adding a custom repository URL. Optionally also add a subtle documentation /
  sponsor link to `options.step.init.description` across all 10 locales.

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

### 9. Climate Stability Score Polish (Breakdown Attributes, Mold Penalty & Dropout Freeze)

- **Status:** `Implemented`
- **Effort:** `S`
- **Summary:** Keep `stability_score` as the single `0–100%` climate-optimality
  sensor (avoiding a redundant second "score" entity) and make it more
  actionable in three small ways:
  1. **Diagnostic breakdown attributes:** Expose `instant_score`,
     `run_average_score`, `temp_penalty`, `vpd_penalty`, and `limiting_factor`
     on the existing `stability_score` entity so growers immediately see *why*
     a tent sits below `100%`.
  2. **Mold & ceiling penalty:** Penalize `instant_score` when
     `condensation_risk` is active or `relative_humidity_pct` exceeds
     `effective_max_rh_pct` (so a tent cannot display near-`100%` while
     breaching a mold/AKF ceiling).
  3. **Freeze EMA on sensor dropouts:** Preserve `prev.stability_score_ema`
     when `grow_metrics is None` instead of pulling the EMA toward `100.0`.

### 10. Live Tent Telemetry & Settings Comparisons Across the Interactive Field Guide

- **Status:** `Implemented`
- **Effort:** `M`
- **Summary:** Upgrade `custom:kraut-control-field-guide-card` from a single
  static `first_entry` snapshot to live `hass.states`-backed comparisons against
  optimal phase and substrate bands across all growboxes:
  1. **Per-tent entity IDs + tent selector:** Pass each growbox's telemetry
     entity IDs (`canopy_temperature`, `canopy_humidity`, `leaf_vpd`,
     `dew_point_spread`, `daily_light_integral`, optional PPFD, per-zone
     VWC/EC/pH/water temp, drying equilibrium, curing jar RH) from
     `dashboard.py` so the card reads live `hass.states` and offers a compact
     tent switcher in multi-tent setups.
  2. **Targets tab live *Actual vs. Optimal* bar:** Show current canopy,
     substrate (VWC/pH/EC), and drying/curing readings side by side with active
     phase/substrate corridors using subtle in-band / watch / out-of-band
     badges.
  3. **Diagnostics tab symptom-matched live context:** Under *Check First*,
     surface only the physiologically relevant live readings for the selected
     symptom (e.g. Temp/VPD/PPFD for tacoing, VPD/pH/EC for Ca lockout,
     RH/dew-point spread for Botrytis/PM, VWC/water temp for root stress).
  4. **Calculators tab active-phase comparison:** Evaluate slider results
     against the selected tent's effective phase targets (including offsets and
     custom recipes) and prefill configured `day_leaf_temp_offset_c` even
     without an IR probe.
- **Guardrails & open questions:**
  - Keep the Field Guide reference-first (never duplicate the full cockpit or
    clutter the 11 Handbook chapter cards), and update live values via targeted
    DOM updates in `set hass()` so sliders, search input, and scroll state
    never reset on 30 s ticks.

### 11. Field Guide Citation Upgrade (Inline Citations, Verified DOIs & Evidence Gaps)

- **Status:** `Implemented`
- **Effort:** `M`
- **Summary:** Strengthen the scientific backing across all 11 bilingual
  chapters under [docs/guide/](../guide/README.md) without sacrificing
  readability:
  1. **Inline `(Author, Year)` citations:** Link key numerical claims,
     physiological mechanisms, and myth verdicts directly to the chapter's
     reference list (currently only ~6 inline citations across 11 chapters).
  2. **Clickable, verified DOI links (`https://doi.org/...`):** Add verified
     DOI links to every peer-reviewed article in `## Scientific References` /
     `## Wissenschaftliche Quellen` across both EN and DE.
  3. **Close targeted citation gaps:** Add verified primary literature for
     night-interruption / autoflower genetics (Ch. 01), controlled dryback /
     crop steering (Ch. 04), N/K dose-response & soilless pH dynamics (Ch. 05),
     powdery mildew, HLVD (*HpLVd*), and broad/russet mites (Ch. 07), and
     trichome maturation, drying terpene loss, and storage degradation (Ch. 08),
     plus clear evidence-level notes in Ch. 09 (peer-reviewed vs. industry
     trial vs. no published evidence).
- **Guardrails & open questions:**
  - Verify every single citation and DOI against primary publisher/Crossref
    metadata before merging (zero unverified references).
  - Keep EN and DE chapters structurally identical and maintain the `Ca…is`
    title convention checked by `test_field_guide.py`.

### 12. Native Home Assistant Activity Log (`logbook.py` + Dashboard Logbook Card)

- **Status:** `Implemented`
- **Effort:** `M`
- **Summary:** Provide a human-readable, reason-annotated activity log of
  KrautControl's autonomous decisions (e.g. *"08:52 — Shading cover closed
  (solar heat-gain protection · P3)"*, *"08:55 — Exhaust fan 40% → 50%
  (passive humidity/VPD modulation · P3)"*, *"09:15 — Manual override detected
  on exhaust fan (30 min hold)"*) using Home Assistant's native Logbook
  platform:
  1. **Compact `kraut_control_activity` events:** Emit events from
     `coordinator.py` / `lung_room.py` only when `AdapterWriteResult.dispatched`
     is `True` (plus key lifecycle/safety events: `P0/P1` trips, lockouts,
     manual holds, maintenance pauses, phase changes), carrying `device_id`,
     `entity_id`, `role`, `from`/`to` values, `reason_key`, and `priority`.
  2. **Native `logbook.py` platform (`async_describe_events`):** Format events
     into localized human-readable messages so they appear automatically on
     each growbox/lung-room/irrigation device page and in Home Assistant's
     Activity view.
  3. **Zero-JS Dashboard card:** Add a native Lovelace `type: logbook` card
     (e.g. `hours_to_show: 24`) to an *Activity* section in each growbox
     cockpit (`frontend/dashboard.py`).
- **Guardrails & open questions:**
  - **Strict anti-spam / Recorder hygiene:** Always log binary switches,
    covers, irrigation pulses, `P0/P1` safety trips, and manual holds, but
    debounce continuous actuators (PI exhaust/circulation fans, sunrise/sunset
    ramps) so entries fire only on `reason_key` changes or `>= 10%` level
    deltas (and ramp start/finish rather than every 2% step).
  - Declare `logbook` in `manifest.json` (`after_dependencies`) for Hassfest
    compliance, keep event payloads compact, and resolve localized labels for
    all 10 languages.

### 13. Dedicated Bilingual Glossary (`docs/guide/{en,de}/glossary` + In-Card Search)

- **Status:** `Implemented`
- **Effort:** `S`
- **Summary:** Promote the current 19-item inline glossary in
  `docs/guide/{en,de}/README.md` into dedicated bilingual glossary pages
  (`docs/guide/en/glossary.md` & `docs/guide/de/glossar.md`, ~45–60 terms)
  covering all horticulture, physics, and KrautControl-specific terms used
  across the UI and handbook (e.g. dew-point spread, absolute humidity,
  PAR/ePAR, stomata, DIF, 60/60, case hardening, CEC, lockout, IPM, HLVd,
  Pulse & Soak, Pre-Dark Purge, Advisor mode, Manual Hold), each with a
  concise explanation and chapter link, and make the glossary searchable inside
  the *Handbook* tab of `custom:kraut-control-field-guide-card` (via a compact
  *Chapters | Glossary* toggle or unified search, keeping 4 top-level tabs).
- **Guardrails & open questions:**
  - Replace (rather than duplicate) the old 19-line block in
    `docs/guide/{en,de}/README.md` with a prominent link, add footer links
    across chapters, and enforce EN/DE structural parity and terminology checks
    in `test_field_guide.py`.

### 14. Dedicated Lung Room Dashboard Tab & Live Room / KWL Tuning Controls

- **Status:** `Implemented`
- **Effort:** `M`
- **Summary:** Declutter growbox cockpit tabs and centralize shared-room
  monitoring, actuators, and fine-tuning in a capability-gated **Lung Room(s)**
  dashboard tab (shown only when at least one `lung_room` subentry exists,
  deduplicated by `room_key` across sharing tents):
  1. **Dedicated Lung Room tab (`frontend/dashboard.py`):** Display
     arbiter status & participating tents, room climate metrics/sparklines,
     linked room actuators (KWL / room ventilation, room humidifier/dehumidifier,
     room climate, shading covers), and live room tuning tiles — while slimming
     the in-tent Lung Room presence down to a compact status/moisture-delta
     reference plus conditional `lung_room_mold_risk` alert.
  2. **Configurable KWL fan speed bounds & live room `number` entities:**
     Replace hardcoded `0% / 75% / 100%` KWL targets in
     `_build_lung_room_demand` (`engine/controller.py`) with configurable
     `min_room_ventilation_pct` (hygienic floor even when throttling) and
     `max_room_ventilation_pct` (comfort/noise ceiling for `P3`, overridden by
     `P1` mold guard), alongside live `EntityCategory.CONFIG` tuning entities
     for `max_room_rh_pct` and `min_room_temp_c` / `max_room_temp_c`.
- **Guardrails & open questions:**
  - Keep shared-room settings synced across all growboxes sharing the same
    `room_key` (avoiding split-brain values between sibling `lung_room`
    subentries).
  - Preserve `P1` mold safety so a low comfort ceiling on KWL speed cannot
    silently disable emergency room dehumidification when `room_mold_breach`
    triggers.

### 15. Additional Field Guide Calculators (Night-Spike / Air-Exchange `g/m³`, EC/PPM & RO-Mix)

- **Status:** `Implemented`
- **Effort:** `S`
- **Summary:** Expand the *Calculators* tab in
  `custom:kraut-control-field-guide-card` with up to two high-utility,
  physics-exact calculators (plus an optional Chapter 00 tent planner) forming
  a clean `2×2` grid:
  1. **Night-Spike & Air-Exchange (`g/m³`) Calculator:** Simulate lights-off
     RH spikes when tent air cools at constant absolute humidity (showing
     condensation risk), and compare tent vs. Lung-Room `g/m³` to show whether
     higher exhaust can physically dry or cool the tent (prefillable with live
     tent + Lung-Room values).
  2. **EC ↔ PPM (`500` / `640` / `700`) & Tap/RO Water Mix Calculator:**
     Convert cleanly between EC (`mS/cm`) and all three PPM scales, and compute
     the exact tap-to-RO mixing ratio for a target base EC.
  3. **Optional small enhancements:** Reverse DLI → required PPFD toggle in the
     existing light calculator, and (if desired) a Chapter 00 tent/LED/exhaust/
     vertical-clearance sizing calculator.
- **Guardrails & open questions:**
  - Avoid brand-specific fertilizer dosing charts, acid/pH-down calculators
    (unreliable without KH), or speculative yield (`g/W`) estimators.
  - Keep the *Calculators* tab compact (`<= 4` cards or pill-grouped) so mobile
    usability stays crisp.

### 16. Expand Field Guide Diagnostics Triage (Common Indoor Cases & Confusion Pairs)

- **Status:** `Implemented`
- **Effort:** `S`
- **Summary:** Expand the interactive symptom triage in
  `custom:kraut-control-field-guide-card` (and keep Chapter 07 EN/DE in sync)
  from `17` to `~25–27` high-frequency indoor cases while keeping rare edge
  cases out:
  - **Sync missing Chapter 07 entries into the interactive card:** *Pythium*
    root rot, wind burn, aphids, and whiteflies.
  - **Add high-frequency missing indoor issues:** Underwatering (contrast to
    overwatering), pH-fluctuation / multi-nutrient lockout, hermaphroditism /
    "nanners" & pollen sacs, heat/light vs. genetic foxtailing, seedling
    damping-off, and Sulfur (`S`) deficiency (to cleanly distinguish upper
    chlorosis from `N` and `Fe`).
  - **Add an *"Often confused with"* cue** on each triage result (e.g. wind
    burn vs. `N` toxicity, `K` deficiency vs. high-EC salt burn, broad mites
    vs. `Ca` deficiency) to cut misdiagnosis.
- **Guardrails & open questions:**
  - Keep rare trace-element deficiencies (`B`, `Mo`, `Cu`, `Cl`) and outdoor
    pathogens out of the interactive triage so beginners are not steered into
    chasing exotic diagnoses instead of checking pH, EC, VPD, and pests.

### 17. Schematic SVG Symptom Illustrations for Field Guide Diagnostics

- **Status:** `Implemented`
- **Effort:** `M`
- **Summary:** Add clean, botanical-schematic SVG illustrations to each
  triage entry in `custom:kraut-control-field-guide-card` (and optionally to
  handbook Chapters 05 & 07 under `docs/images/guide/`) illustrating diagnostic
  patterns clearly without LED color distortion or copyright issues — e.g.
  uniform yellowing (`N`), interveinal chlorosis (`Mg`, `Fe`), scorched margins
  (`K`), rusty spots (`Ca`), tip burn (`EC`), clawing (`N` tox) vs. tacoing
  (light/heat), over- vs. underwatering posture, powdery mildew patches,
  stippling/webbing (spider mites) vs. silvery trails (thrips), plus a compact
  plant-zone indicator silhouette in Step 1.
- **Guardrails & open questions:**
  - Build from a **small parametric SVG layer helper** (shared leaf/posture/bud
    base shapes + composable symptom overlays) to keep visual style 100%
    consistent, zero-build, and lightweight (`~8–12 KB` total).
  - Ensure crisp contrast in both Home Assistant **Light and Dark modes** (and
    GitHub Markdown if exported), and label illustrations clearly as
    *schematic* so growers account for cultivar/stage variation.

### 18. Setup Capabilities Overview & Data-Driven Hardware Recommendations

- **Status:** `Implemented`
- **Effort:** `M`
- **Summary:** Give growers a clear inventory of what KrautControl can control
  with their currently linked hardware and offer honest, telemetry-backed
  upgrade recommendations tailored to their actual room climate:
  1. **Capability Matrix:** Summarize every subsystem per growbox (Light,
     Exhaust, Circulation, Dehumidification, Humidification, Cooling, Heating,
     Irrigation, Lung Room, Safety/Sensors) with its exact control tier
     (`None` · `Passive / Monitor only` · `On / Off` · `Stepped` · `Variable /
     Dimmable`), derived directly from config/subentries and adapters.
  2. **Evidence-based Upgrade Advisor:** Track unmet climate-demand hours
     compactly in `PersistentCounters` (`store.py`, zero Recorder bloat) — e.g.
     `drying_saturated` / `mold_risk` without dehumidifier, `need_humidifying`
     without humidifier, `need_heating` without heater, `cooling_saturated` /
     `thermal_dimming_active` with fixed light/exhaust, or active irrigation
     without a `P0` `leak_sensor` — and surface concrete, brand-neutral
     recommendations with observed percentages in the Field Guide (e.g. a
     *My Setup* section) and in exported grow-run reports (`export.py`).
- **Guardrails & open questions:**
  - Require a warmup window (`>= 48–72 h`, excluding tending/door-open periods)
    before issuing climate-based recommendations, never nag inside the main
    cockpit, stay 100% brand-neutral (linking to `docs/HARDWARE_RECIPES.md` /
    Chapter 00), and show a positive *"Your current setup covers your room
    well ✓"* state when no bottleneck is detected.

### 19. Declutter OptionsFlow (Dedicated Camera Menu Item & Collapsible Sections)

- **Status:** `Implemented`
- **Effort:** `S`
- **Summary:** Split and organize the increasingly crowded **Configure**
  (`OptionsFlow`) forms (`tuning` currently has `18` flat fields;
  `auxiliary_sensors` has `16` flat fields, `6` of which are camera/WebRTC/
  timelapse settings):
  1. **Dedicated `camera` menu item:** Move `tent_camera`, `camera_view`,
     `camera_card_type`, `camera_stream_url`, `camera_snapshots_per_day`, and
     `camera_timelapse_gif` into their own **Camera, WebRTC & Timelapse** menu
     step so users without a camera never see them and camera tweaking takes
     one click.
  2. **Collapsible `section(...)` blocks (or a dedicated Dashboard/Export
     step):** Group `tuning` into logical sections (Core, Quiet Hours collapsed
     unless enabled, Expert Offsets/Delays, Dashboard/Guide & Auto-Export) and
     group power sensors / Lux factor inside `auxiliary_sensors`.
- **Guardrails & open questions:**
  - Keep the flattened `entry.options` keys unchanged (matching
    `SECTION_ADVANCED_LIGHT` / `SECTION_ADVANCED_EXHAUST` in `config_flow.py`)
    so the UI cleanup is 100% backwards-compatible with zero migration risk,
    and update `strings.json` + all 10 `translations/*.json` together.

### 20. 10-Language Dashboard & Field Guide Card via Local `frontend/i18n/*.json` Assets

- **Status:** `Idea`
- **Effort:** `M`
- **Summary:** Extend Dashboard labels, cockpit phase tips, and the
  interactive `custom:kraut-control-field-guide-card` from EN/DE-only to all
  10 integration languages (`ar, de, en, es, fr, it, pl, pt, tr, uk`) without
  bloating the JS bundle or breaking offline operation:
  1. **Local bundled JSON assets (`frontend/i18n/<lang>.json`):** Extract
     dashboard headings/buttons, cockpit tips, card UI strings, symptom triage,
     chapter summaries, and glossary into per-language JSON files served
     locally via `StaticPathConfig` in `frontend/__init__.py` (versioned with
     `?v={_MANIFEST_VERSION}`).
  2. **On-demand loading & RTL:** Let `kraut-control-field-guide-card.js`
     lazy-load only the active browser locale (`~20 KB`, fallback to `en`),
     enable `dir="rtl"` for `ar`, and load the matching JSON cached in Python
     for `dashboard.py` / `field_guide.py` (optionally honoring per-user
     language in the WebSocket request).
  3. **Automated parity checks:** Add a pytest (mirroring `test_strings.py`)
     enforcing identical keys, placeholders, and terminology across all 10
     `frontend/i18n/*.json` files.
- **Guardrails & open questions:**
  - Never fetch translation assets from remote CDNs/GitHub at runtime (must
    stay 100% local & offline) and do not stuff custom frontend trees into
    Hassfest-validated `strings.json`.
  - Keep the 11 full-length handbook Markdown chapters under `docs/guide/` in
    EN + DE (linking other locales cleanly to EN for deep-dive reading) so
    long-form maintenance stays sustainable.
