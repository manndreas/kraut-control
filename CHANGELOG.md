# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Mother Plants, Clone Propagation Phase & Genetics Lineage:**
  - Added a dedicated **Propagation / Cloning** (`propagation`) growth phase
    before `seedling` (`24.5–26.0 °C` day, `22.0–23.5 °C` night, `75–85% RH` /
    `88%` max under a propagation dome or without an activated carbon filter —
    capped at `68% RH` with an active carbon filter and no dome — `0.30–0.60
    kPa` Leaf VPD, `6–12 mol/m²/d` DLI, `0.5 °C` dew-point spread, `25%` dim
    preset, and high-RH `saturated_rh` sensor-plausibility exemption while
    keeping `P1` mold ceilings armed).
  - Added **Mother-Plant Mode** (`run_type: mother`) for perpetual vegetative
    tents: hides phase-plan and harvest-readiness deadlines (including calendar
    flip/harvest milestones and digest phase-plan/harvest to-dos), replaces the
    remaining-days electricity projection with a 30-day rolling cost rate
    (`rolling_30d`), and provides a clean **Retire mother** lifecycle action on
    the **Run & Maintenance** card.
  - Added structured **Cuttings Log** support in the **Grow Journal** (`cuttings`
    preset tag plus contextual `cuttings_count` integer input `1–500` in both
    composer and inline entry editor, timeline cutting-count chips, and
    per-run `total_cuttings_taken` summaries across cards, AI Grow Check
    context, and JSON/Markdown grow-report exports).
  - Added **Genetics Lineage** tracking (`source_mother_entry_id`,
    `source_mother_run_id`, `source_mother_label`) selectable directly inside
    the **Run & Maintenance** card's **New run** confirmation bar (choose run
    type, initial phase `propagation`/`seedling`/`early_veg`/`late_veg`, and
    an active mother growbox or custom mother label) as well as via
    `kraut_control.start_new_run` and `kraut_control.update_run_metadata`,
    surfaced as lineage chips on the **Run & Maintenance** and **Grow Journal**
    cards and exported in `grow-report.v1` JSON/Markdown reports.
- **Weather-Forecast Planning (Heat Waves):**
  - Added a strictly advisory, clock-free outdoor heat-wave planner
    (`engine/weather_forecast.py`) paired with a cached, fail-silent Home
    Assistant forecast fetcher (`weather_forecast.py`) that reads multi-day
    `weather.get_forecasts` data (`daily` preferred over `hourly`, `30 min`
    cache, `10 min` error backoff, `6 h` stale fallback, `5 s` timeout) from
    the growbox's configured outdoor `weather.*` entity with zero extra
    configuration knobs and zero automatic photoperiod or phase changes.
  - Derives conservative, phase- and cooling-capacity-aware outdoor thresholds
    (accounting for active tent/Lung-Room cooling presence and run-diagnostic
    cooling strain or thermal dimming) over a 5-day lookahead and recommends
    tailored manual countermeasures: gradually shifting lights to night via
    `kraut_control.shift_lights_on_time` (with a suggested 30-minute-snapped
    lights-on time when afternoon overlap can be reduced), pre-cooling the
    coupled Lung Room, reducing grow-light intensity, or planning phase/harvest
    timing.
  - Surfaced active advisories across the live `prepare_heat_wave` action hint
    (`binary_sensor.<growbox>_action_hint_active`, **Controller Status** and
    **Overview** cards with `mdi:weather-sunny-alert`, rich localized detail
    tooltip, and snooze/dismiss actions), a structured `heat_wave_advisory`
    attribute on `sensor.<growbox>_status` (emitted only when active), the
    **Daily Grow Digest** (`heat_wave_forecast` to-do), and an all-day
    **Heat wave forecast** span on `calendar.<growbox>_run_plan` (suppressed in
    **Standby** mode).
- **Home Assistant Ecosystem Fit (Native Tile Card Features, Assist Intents & Smart-Home Bridge Guide):**
  - Added two native Home Assistant Tile Card features registered in
    `window.customCardFeatures` (with lazy-loaded Lit chunks, visual config
    forms, and zero-WS-roundtrip sibling entity resolution):
    `custom:kraut-control-mode-feature` (accessible operating-mode selector
    plus **Maintenance pause (30 min)** / **Resume Autopilot** and **Inspection
    light** tending actions enforcing `P0` fire-shutdown, Advisor, and
    flowering dark-period lockouts) and `custom:kraut-control-climate-feature`
    (compact read-only canopy temperature, relative humidity, Leaf VPD, growth
    phase/day, and optional climate stability readout).
  - Added three native Home Assistant **Assist** intents (`intent.py`,
    localized in `en` / `de`): read-only `KrautControlStatus` (climate, VPD,
    temperature, humidity, phase, stability, or active alerts across one or all
    growboxes), `KrautControlMaintenancePause` (`start` / `resume`, refusing
    multi-growbox ambiguity and `P0` fire shutdowns), and
    `KrautControlInspectionLight` (enforcing light binding, `P0` fire,
    Advisor, and flowering dark-period light-leak lockouts), paired with
    ready-to-use `custom_sentences` YAML templates for offline rule-based
    Assist pipelines.
  - Added [docs/HA_ECOSYSTEM.md](docs/HA_ECOSYSTEM.md) documenting Tile Card
    YAML, Assist LLM & `custom_sentences` setup, and the audited **HomeKit
    Bridge**, **Google Assistant**, **Amazon Alexa**, and **Matter** entity
    exposure matrix (keeping admin-only `EntityCategory.CONFIG` recovery
    controls and raw underlying actuators out of unsafe voice or guest
    exposure).
- **Read-only Run-Plan Calendar entity (`calendar.<growbox>_run_plan`):**
  - Added a read-only Home Assistant `calendar` platform (`calendar.py`,
    backed by the pure derived planner `runs/calendar_plan.py`) exposing each
    growbox's run timeline natively in Home Assistant's Calendar view, calendar
    cards, `calendar.get_events`, and `calendar` automation triggers (for
    example 24-hour advance reminders before flipping to 12/12 or entering the
    expected harvest window).
  - Derives localized (`en` / `de`) completed phase spans (including archived
    cultivation history during post-harvest `drying` and `curing`), the active
    phase span paired with a non-drifting planned phase-end milestone, the
    dynamically shifting upcoming phase chain, Photoperiod **Flip to flower
    (12/12)**, **Expected harvest window** plus an optional timed
    end-of-dark-period **Advisory harvest slot**, active gradual lights-on
    shifts, and date-grouped 365-day sensor recalibration reminders — while
    returning no events (`off`) in **Standby** mode and emitting zero spurious
    Recorder state writes across coordinator ticks.
- **Daily Grow Digest blueprint & read-only `kraut_control.get_daily_digest` service:**
  - Added the read-only `kraut_control.get_daily_digest` service action
    (`SupportsResponse.ONLY`, non-admin allowed) backed by `runs/digest.py`
    that builds both structured JSON data and concise localized (`en` / `de`)
    notification text for one or more growboxes, combining live canopy climate,
    24-hour Recorder Long-Term Statistics stability (with live EMA fallback),
    active events/overrides/limits (including a 1-line critical alert status
    pointer), and ordered actionable to-dos (irrigation lockouts, manual
    watering, reservoir drift, curing burps, drying equilibrium, phase plan,
    harvest window, carbon filter wear, sensor recalibration, and stale
    journal/snapshot reminders without echoing private journal note text).
  - Added the ready-to-import
    `blueprints/automation/kraut_control/daily_grow_digest.yaml` automation
    blueprint with configurable delivery time, weekday filter, Standby and
    attention-only gating, selectable sections, language override, persistent
    sidebar notifications, `notify.*` fan-out, and custom `additional_actions`
    exposing `{{ digest_title }}`, `{{ digest_message }}`, and
    `{{ digest_data }}`.
- **`P0` smoke & heat detector coupling (emergency fire shutdown):**
  - Added optional smoke, heat, and fire `binary_sensor` bindings for
    growboxes (`fire_detectors` under **Configure → Auxiliary sensors, power
    monitoring & AI check**) and coupled Lung Rooms (`room_fire_detectors`
    under the **Lung Room** sub-entry), surfaced read-only in the Settings Hub
    (**Sensors & placement** / **Lung Room**) and hardware wiring summary when
    configured.
  - Added a latched, restart-persisted `P0` emergency fire shutdown
    (`emergency_fire_shutdown` on growbox & Lung-Room status, `locked_fire` on
    irrigation zones) that cuts **all** electrical and air-moving loads —
    lights, heaters, coolers, humidifiers, dehumidifiers, irrigation
    pumps/valves, tent exhaust and circulation fans, and coupled Lung-Room
    HRV/ERV ventilation and extract fans — while holding automated shading
    covers in place. Cascades across all growboxes sharing a triggered Lung
    Room and enforces cutoffs even in **Standby**, **Curing**, and **Advisor**
    modes, bypassing manual holds, cycle guards, tending, and actuator
    exclusions.
  - Added capability-gated `SAFETY` binary sensors (`fire_shutdown` and
    `lung_room_fire_shutdown`), an admin-only `acknowledge_fire_shutdown`
    configuration button, the `kraut_control.acknowledge_fire_shutdown`
    service action (with optional `allow_unavailable` override when a
    triggering detector is offline, while unconditionally refusing active
    alarms), the `kraut_control/acknowledge_fire_shutdown` WebSocket command,
    a high-priority persistent Repair notice, `kraut_control.fire_shutdown`
    automation trigger and condition, and automatic coverage inside the
    `critical_safety_alerts.yaml` blueprint.
  - Added an assertive `P0` fire-shutdown banner and inline administrator
    confirmation flow at the top of the **Controller Status** and **Overview**
    cards (rendering zero extra DOM nodes when inactive), plus EN 14604 /
    UL 217 runtime safety-boundary guidance in the user docs and Field Guide
    Chapter 00.
- **Sensor plausibility guards beyond staleness:**
  - Added four conservative, clock-free engine detectors
    (`engine/sensor_plausibility.py`) for control-active tent and Lung-Room
    probes: pre-offset raw capacitive RH saturation (`>= 99%` for `30 min`
    while drying, clearing below `98%`, exempted during `seedling` with a
    propagation dome), `3 h` zero-variance flatlines during active climate
    control, single-tick spike absorption plus persistent implausible jumps
    (`> 5.0 °C` or `> 25.0%` RH within `2 min`, suppressed while a tent door or
    Lung-Room window is open plus a `5 min` cooldown and during the `90 s`
    startup grace window), and calibrated multi-probe disagreement.
  - Added graceful degradation: multi-probe setups exclude only the faulty
    probe seamlessly, while losing all control RH probes pauses RH-driven
    moisture appliances safely without weakening `P0` emergency cutoffs or `P1`
    thermal protection.
  - Surfaced named `sensor_implausible`, `sensor_saturated_rh`,
    `sensor_flatline`, `sensor_implausible_jump`, and
    `lung_room_sensor_implausible` fault details in active alert banners, a
    compact **Implausible** sensor badge and reason tooltip in **Regulated
    devices**, factual plausibility notes in **AI Grow Check** live climate
    context, and five closed-loop regression scenarios in
    `tools/simulate_climate.py`.
- **Per-sensor temperature & humidity calibration offsets with guided salt-test assistant:**
  - Added fault-safe per-probe calibration offsets (`±5.0 °C` temperature,
    `±15.0%` RH) for all bound tent, IR leaf, Lung-Room, and curing-container
    sensors (`calibration.py`), applied in place without reloading before
    multi-probe fusion, VPD/dew-point psychrometrics, curing burp alerts,
    charts, exports, and AI Check context — while preserving out-of-range raw
    fault readings untouched so an offset can never mask a broken probe.
  - Added the admin-only `kraut_control/set_sensor_calibration` WebSocket
    endpoint with automatic sibling synchronization for shared Lung-Room
    probes, Activity Log audit entries, diagnostics reporting, and a calm
    `365`-day recalibration reminder.
  - Added a **Sensor calibration** section (transparent `raw → corrected`
    readouts, per-probe save/clear controls, and expandable **Salt test
    assistant**) under **Settings → Sensors & placement**, a 5th
    **Calibration** sub-tab under **Field Guide → Calculators** implementing
    Greenspan (1977) temperature-compensated NaCl / MgCl₂ equilibrium RH,
    pre-offset raw-value live sensor selection, optional 2nd-point linearity
    verification, and admin 1-click apply, plus compact calibration offset and
    recalibration-due badges in **Regulated devices** and **Drying & curing**.
- **Native Home Assistant backup hook, export storage diagnostics & restore verification:**
  - Added a native Home Assistant `backup` platform (`backup.py`) implementing
    `async_pre_backup` / `async_post_backup` to flush pending debounced
    `KrautControlStore` writes to `<config>/.storage/kraut_control.<entry_id>`
    under `tick_lock` before Home Assistant archives `<config>`, with per-entry
    error and timeout isolation.
  - Added a non-PII `storage` summary to **Download diagnostics** measuring
    `<config>/kraut_control_exports/` and `snapshots/` disk usage off the event
    loop (without following symlinks), flagging `large_export_warning` at
    `500 MiB`, and reporting `referenced_media_count` / `missing_media_count`
    for loaded entries.
  - Hardened ZIP export `report.md` generation to omit missing photo and
    timelapse links cleanly after a store-only restore or manual photo pruning
    while preserving all journal prose and full `report.json` metadata.
  - Added end-to-end Home Assistant full, partial, DB-only, and store-only
    backup/restore verification tests (`test_backup_restore.py`) and documented
    backup coverage, disk footprint, pruning, and graceful degradation in
    `docs/DIAGNOSTICS.md`.
- **Material 3 dashboard redesign across all 14 custom cards & operational UX upgrades:**
  - Upgraded the shared frontend design system (`styles/tokens.ts`,
    `cards/chrome.ts`, `cards/base_card.ts`, `ADR-19`–`ADR-21`) with Home
    Assistant-aligned Material 3 tonal surfaces, circular `36 px` tinted header
    icon badges (`<h2>` landmarks, retiring outer `3 px` card-edge status
    stripes), hybrid tonal alerts with `3 px` start accent, symmetric pill
    centering with progressive `text-box: trim-both cap alphabetic`, subtle
    shared motion tokens (including smooth bullet-gauge band transitions),
    centralized `@media (forced-colors: active)` support, and native Top-Layer
    `popover="manual"` `<kc-tooltip>` bubbles that never hide behind
    neighbouring cards.
  - Upgraded `<kc-priority-badge>` to hybrid tonal styling (neutral calm
    `P3`/`P4`, semantic tinted `P0`–`P2`) with interactive hover/focus/tap
    `P0`–`P4` tier previews and section-anchored deep links straight to the
    priority-stack subsection of Field Guide Chapter 15.
  - Redesigned **Status**, **Overview**, and **Nav** cards with a compact
    `<= 520 px` mobile climate strip, merged identical healthy actuator pills
    (auto-splitting on fault, hold, or limit), calm idle appliance readouts,
    localized Advisor recommendations, named affected devices in
    `device_fault` alerts, startup-grace chip, and a folded **Devices &
    control** footer inside the Cockpit status card (removing the separate
    single-row Cockpit navigation card).
  - Redesigned **Actuators**, **Irrigation**, and **Drying & curing** with
    borderless Material 3 tonal actuator tiles (`1`-column `< 680 px`,
    `2`-column `>= 680 px`) aligned identically to the Lung Room status card
    above it, omitting the empty Devices `logbook` when no actuators are bound.
  - Redesigned **Climate History** (borderless plot, tinted target band,
    dark-phase shading, aligned live endpoint dot, compact borderless legend,
    and Drying/Curing default `RH`/`Temp` metric) and **Light Cycle** (inline
    lamp, photoperiod, and flowering-guard header pills).
  - Redesigned **Tent Camera** & **Lightbox** with a non-overlapping
    live-region snapshot confirmation toast and 7-day compare panes/enlarge
    button that open stored snapshots directly in the lightbox (even during
    guarded flowering dark periods, preserving Invariant #4).
  - Redesigned **Run**, **Journal**, and **Phase Tip** with compact Run header
    count badges and prominent grow name, persisted actual completed phase
    durations (`✓`, muting unconfirmed genetics-default phase-plan warnings),
    symmetrically centered Energy headers, inline `timestamp · climate`
    timeline metadata, collapsible Markdown/trichome edit sections, mobile
    `8`-entry pagination, and a trimmed Phase Tip summary.
  - Redesigned **Field Guide** with borderless top-level pill tabs (horizontal
    scroll-snap on mobile), aligned external-link icons, `Temperature` column
    header with day/night sun/moon icons, explicit `user-select: text`
    copyability, headline-first glossary/chapter search ranking, an
    admin-gated **Reset recommendations** button (`kraut_control/reset_setup_recommendations`)
    in **My Setup**, and retirement of the redundant Settings Finder.
  - Redesigned **Settings Hub** with a read-only **Hardware wiring** overview,
    inline `genetics_type` editing, de-noised changed/reload/mid-run markings
    with explanatory tooltips, desktop label-column wrapping for multi-entity
    hardware rows, sticky rail `--header-height` stacking isolation, a mobile
    `< 640 px` overflow menu, localized HA WebSocket/core error messages across
    all cards, fixed the missing curing container icon (`mdi:bottle-tonic-outline`),
    and added a `25 s` WS update timeout guard.
  - Verified the complete Material 3 frontend in real Chromium with a
    systematic Shadow-DOM **WCAG 2.2 AA** audit across all 14 cards & secondary
    states (`a11y_wcag.browser.test.ts`, fixing 5 keyboard/ARIA/label-in-name
    issues), 3-theme contrast probes (`#f0f0f0`, `#e5e5e5`, `#282828`) with
    Porter-Duff alpha compositing and IACVT token sentinels, 6 static CSS
    parity guards + eager Lit-free bundle closure checks, and **31 canonical
    Ubuntu Linux visual regression baselines** covering all 14 cards
    (fail-closed on Linux CI via `update-visual-baselines.yml`).
- **Scheduled HA beta/dev compatibility CI, weekly link checker & release runbook:**
  - Added `.github/workflows/ha-compat.yml` (weekly + manual compatibility
    checks against Home Assistant beta/dev), `.github/workflows/link-check.yml`
    and `.lychee.toml` (weekly external/DOI link checks across docs and Field
    Guide catalogs), pure-stdlib `tools/{ci,release,scheduled_ci}_helpers.py`
    with local offline `python3 -m tools.release_helpers dry-run`, and
    `docs/dev/RELEASING.md`.
- **Device-level offline fail-safe guidance & Recorder footprint guide:**
  - Added Section 9 (*Device-Level Fail-Safe Protection When Home Assistant Is
    Offline*) to `docs/HARDWARE_RECIPES.md` with vendor-neutral power-on state
    and hardware fail-safe recommendations per actuator role, backed by 6
    full-Home-Assistant E2E unload/reload recovery tests and an 11-scenario
    closed-loop climate simulator regression suite.
  - Added a **Recorder & Database Footprint** section to `docs/DIAGNOSTICS.md`
    documenting measured 24-hour entity write budgets and copy-pasteable
    `recorder: exclude:` recommendations for SD-card / small-SSD setups.
  - Modularized `tools/capture_screenshots.py` into `tools/_screenshots/` and
    added `make screenshots-debug` supporting 6 responsive viewports
    (`360`–`1280 px`) and graded debug equipment fixtures (`minimal`, `basic`,
    `degraded`, `full`) writing strictly outside `docs/images/screenshots/`.
- **Redacted "Report issue" button in Settings Hub & one-click Blueprint import badges:**
  - Added an admin-only **Report issue** (`Problem melden`) button in the
    Settings Hub header backed by `issue_report.py` and the
    `kraut_control/issue_report` WebSocket command, generating a strictly
    redacted, multi-entry-anonymized prefilled GitHub bug-report URL (capped at
    `4096` characters without exposing user titles, entity IDs, notes, secrets,
    or host paths).
  - Added My Home Assistant one-click blueprint import badges in `README.md`
    for both shipped automation blueprints (`critical_safety_alerts.yaml` and
    `ai_grow_check.yaml`).
- **Expanded 16-Chapter Bilingual Kraut Field Guide (3-Part Structure):**
  - Expanded the bilingual Field Guide (`docs/guide/{en,de}/`, dashboard
    Handbook tab, and `locale/field_guide/{en,de}.json`) from 11 to **16
    chapters across 3 parts** (*Part I: Cultivation & Harvest* Ch. 00–09,
    *Part II: Aroma, Processing & Effects* Ch. 10–12, *Part III: Background,
    Science & Engineering* Ch. 13–15), adding five peer-reviewed chapters:
    **02 Propagation, Clones & Breeding**, **10 Terpenes, Aroma & Connoisseur
    Science**, **11 Processing: Hash, Rosin & Edibles**, **12 ECS, Active
    Compounds & Responsible Use**, and **13 Cultural History, Domestication &
    Utility Plant**, along with 5 matching chapter SVGs and a 103-term
    bilingual glossary across 7 categories.
  - Added **Quick & Simple Summary** (`Kurz & einfach zusammengefasst`)
    callouts at the top of every chapter, curated **Recommended Standard
    Works** (9 academic/technical books) in `docs/guide/{en,de}/README.md`,
    neutral statute-free **legal & safety notices** across relevant chapters
    and the dashboard Handbook footer, and **3-part section headers + part
    filter chips** in the Field Guide card's Handbook tab.
- **Enriched Cockpit Status Card & compact Run Summary in Column 1:**
  - Added the live push WebSocket endpoint `kraut_control/status_telemetry`
    (`kraut_control/subscribe_status_telemetry`) and an optional
    `show_telemetry: true` mode on `custom:kraut-control-status-card` (enabled
    automatically in each growbox's Cockpit while keeping Lung-Room and legacy
    entity-only status cards zero-WS) displaying **Climate stability** (current
    and run average), configured **CO₂** and total **Power** readings, active
    **Quiet hours** / **Door open** pills, linked **Lung Room** intake climate
    (`°C`, `% RH`, `Δ g/m³`, and intake feasibility tooltip with 1-tap
    navigation), and clickable **Active climate control** actuator chips
    (exhaust, circulation, humidifier, dehumidifier, heater, cooler).
  - Added a read-only `compact: true` summary mode (with `navigation_path`) to
    `custom:kraut-control-run-card` and placed it beneath a **Run & journal**
    heading at the bottom of Cockpit Column 1 — surfacing the clickable run
    identity header, journal note & photo counts, advisory phase-plan /
    harvest-window / trichome progress, run cost forecast, and a slim read-only
    carbon-filter bar deep-linking directly into the matching **Run &
    maintenance** tab/section while keeping lifecycle actions safely inside
    **Run & journal** (and focusing the Cockpit navigation card cleanly on
    **Devices & control**).
- **Cross-tab UX handoffs, Lung Room climate chart & inline gradual light shift:**
  - Upgraded the **Lung Room** tab with a unified
    `custom:kraut-control-climate-chart-card` (`scope: lung_room`) showing
    `Temp | RH | Air VPD` history, comfort band and mold ceiling overlays, and
    clickable dew-point, absolute humidity, and per-tent moisture-delta
    diagnostic chips, paired with clickable linked-growbox `context_links` on
    the zero-WS Lung Room status card.
  - Added an inline **Shift lights-on time gradually** control in **Settings →
    Light & photoperiod** with live push updates, plus bidirectional navigation
    links, cross-tab Settings/Run/Field Guide handoffs (deep-linking into
    in-app Handbook chapters, Diagnostics, Calculators, My Setup, and filtered
    Settings views), optional `dry_yield_grams` entry when finishing drying, a
    direct **Finish run (Drying)** button on **Plan & harvest**, post-harvest
    Column 2 promotion of **Drying & curing**, admin-only **Add curing
    container** shortcuts, monitor-only 2-column compaction, and icon-only
    utility tabs for setups with `4+` growboxes.
- **Local Home Assistant deploy, rollback & official-release CLI:** Added
  `tools/deploy_ha.py` (backed by `tools/_ha_deploy/`, `.env.example`, and
  `make deploy-check` / `make deploy` / `make deploy-official`) to install or
  update KrautControl on a Home Assistant instance over SSH or a local config
  mount, optionally sync automation blueprints (`--blueprints`), back up and
  roll back previous installs, or restore any official GitHub Release
  (`--release`).

### Changed

- **Time-faithful timelapse GIFs (constant duration per calendar day):**
  - Switched timelapse GIF generation across playback, auto-export, ZIP
    bundles, and journal updates to a time-faithful per-day cadence
    (`450 ms/day`) so growth speed reflects real elapsed time rather than
    snapshot capture frequency.
  - Multi-shot days split the `450 ms` day budget evenly across up to `4`
    timestamp-thinned shots per day (always keeping the day's first and last
    shot), days without photos hold the preceding day's final frame via GIF
    per-frame durations up to `4×` day duration (`1800 ms`, adding zero
    duplicate frame bytes), and long runs thin cleanly along the calendar axis
    within the `120`-frame limit.
  - Embedded a compact GIF89a cache fingerprint (`kc-tl:v2:…`) so existing
    legacy GIFs on disk and any GIFs affected by timestamp or exclusion edits
    refresh automatically on the next playback or export.
- **Simplified Grow Journal entry model (optional title + single Markdown content):**
  - Replaced the two-field note + hidden "extended note" model with an optional
    single-line **Title** (max `120` chars) and one always-visible **Markdown
    content** field (max `8000` chars) across the Journal composer, inline
    editor, AI Grow Check saves, Activity Log, AI context, and JSON/Markdown
    exports, while keeping legacy `text` / `body` service parameters accepted
    for backward compatibility.
  - Timeline cards now render entry Markdown directly inline (no hidden
    extended-note toggle), show explicit titles alongside all tag pills (falling
    back cleanly to the primary tag or `Day N` when untitled), and smoothly
    clamp only long entries (`> 400` chars or `> 6` lines) behind an accessible
    **Show more / Show less** control.
  - Automatically migrates existing stored journal entries losslessly on
    upgrade (store schema `v1.4 → v1.5`).
- **Unified multi-entity & cross-device physical actuator wiring:**
  - Extended automatic device grouping and **Device wiring** (`device_binding`)
    subentries to handle cross-device physical setups cleanly (for example an
    AC Infinity UIS speed `number.*` + mode `select.*` plugged into a separate
    smart plug `switch.*` + wattage sensor): **Device wiring** subentries now
    auto-absorb duplicate circulation-fan helper selections into one logical
    actuator, auto-discover wattage sensors on the linked `power_switch` device
    when `power_sensor` is left blank, and keep intentionally unpowered
    downstream fans cleanly **Off** instead of faulting as unavailable.
  - Added compact, interactive **Mode**, **Plug** (On / Off / unavailable), and
    **Power** `more-info` chips to unified actuator rows on the **Regulated
    Devices** card (rendering zero extra chips on simple single-entity rows)
    with `mode_conflict` warning escalation.
  - Upgraded **Settings → Hardware wiring overview** with explicit
    **Cross-device** badges and concrete per-group ambiguity listings
    (role, reason, and entity IDs) guiding administrators to pair unmatched
    entities via **Add device wiring**.
- **Faster non-structural option saves, native repair links & entity-group service targeting:**
  - Non-structural OptionsFlow edits now refresh coordinator state, frontend
    cards, and sidebar visibility live without tearing down entities or
    resetting `ManualOverrideTracker` holds and `StartupGraceTracker` windows
    (full reloads run only on structural data/subentry/entity-gating changes),
    and rapid sidebar config-entry bursts coalesce over a 1-tick debounce.
  - Bound all 5 automated Repair issue types natively to their live
    `config_entry_id` / `config_subentry_id` in Home Assistant's Repairs UI,
    wrapped service targeting on HA's native `TargetSelection` (adding
    entity-group expansion alongside `'all'`/`'none'` sentinels), aligned the
    frontend toolchain to `ES2023` with `0755`/`0644` bundle permissions, and
    converged the pure-stdlib developer/deploy `tools/` core (`_atomic_io.py`,
    `_ha_deploy/` `/api/error_log` → `ha core logs` fallback & rollback hints,
    `ship_pr.py`, `check_changed.py`, `Makefile` `PYTEST_WORKERS` &
    `coverage-tools`).
- **Lower Recorder database footprint (quantized sensors & change-gated volatile writes):**
  - Quantized continuous derived climate, curing, irrigation, and run-energy
    sensors to their display precision (keeping `lifetime_energy` at
    `0.0001 kWh` for `RestoreSensor` accuracy and preserving all dashboard and
    Grow Report LTS sensors enabled by default), expanded
    `_unrecorded_attributes = frozenset({MATCH_ALL})` across all sensor,
    binary-sensor, and switch entity classes, and gated redundant
    unrecorded-attribute-only state writes on `projected_run_electricity_cost`
    (`-91%` rows/day; `0` during warmup), `stability_score`,
    `condensation_risk`, and `lung_room_mold_risk`.
- **Explicit Admin vs. Non-Admin authorization matrix & diagnostics redaction (`SECURITY.md`):**
  - Enforced administrator authorization on all `EntityCategory.CONFIG`
    entities (`KrautControlOptionEntity`), the `reset_irrigation_lockout`
    button (checked before any state or timestamp write), 9 administrative
    domain services (`export_dashboard_config`, `start_new_run`, `finish_run`,
    `set_phase_day`, `set_phase_plan`, `update_run_metadata`,
    `reset_carbon_filter_wear`, `shift_lights_on_time`,
    `set_actuator_exclusion`), standalone `view/section="settings"` WebSocket
    requests, and matching dashboard card controls — while keeping daily grow
    controls (`KrautControlClimateEntity`, `KrautControlGrowthPhaseSelect`,
    `KrautControlOperatingModeSelect`, and journal/snapshot/AI/export services)
    operational for authenticated non-admin users.
  - Expanded diagnostics redaction to scrub user-chosen growbox/room/zone/jar/camera
    titles and labels plus sensitive URLs, tokens, API keys, and host paths
    from diagnostics downloads.
- **Home Assistant `2027.1` readiness (`climate`, `Store`, `<ha-camera-stream>`):**
  - Migrated all 9 deprecated `homeassistant.components.climate` constants to
    Home Assistant `2027.1` enum APIs (`ClimateEntityCapabilityAttribute`,
    `ClimateEntityStateAttribute`, `ClimateService`, `ClimateServiceArgument`).
  - Replaced private `Store._*` cleanup mutations in `__init__.py` with a
    public `KrautControlStore.close()` lifecycle API backed by
    `Store.make_read_only()`, and added registration/writability detection plus
    `@error` fallback to live-preview polling around `<ha-camera-stream>`.
- **Comprehensive EN/DE copy, terminology & handbook review:** Audited all
  English and German catalog string pairs (`strings.json`,
  `translations/de.json`, `locale/{en,de}.json`, `locale/field_guide/{en,de}.json`),
  hardcoded UI/backend error messages, blueprints, AI Grow Check prompts,
  Markdown exports, and all 16 bilingual Kraut Field Guide chapters (`docs/guide/{en,de}/`):
  - Tightened automated KrautControl terminology guards across all handbook
    Markdown files, generated guide SVGs, and locale catalogs (masking
    botanical genus and derivative stems in scientific citations while using
    natural KrautControl prose), simplified technical phrasing without losing
    scientific detail, and streamlined `ch00-tent-airflow-setup.svg` with an
    integrated 180 cm height-budget ruler.
  - Standardized American English spelling (`mold`, `gray`, `canceled`,
    `midday`, `nighttime`), Home Assistant Sentence case, and German
    HA-standard impersonal tone, DIN 5008 non-breaking spaces/units (`Std.`,
    `Min.`, `T.`, `%`), and unified German terminology (`Durchgang`,
    `Tagebuch`, `Schaltsteckdose`, `Kokos`, `Geräte & Regelung`,
    `Geräte-Verknüpfung`, `Advisor (Schattenmodus)`, `Curing-Behälter`).
  - Removed redundant device-name prefixes from 14 Lung-Room and
    Curing-Container subentry entities (`has_entity_name = True`, e.g.
    `Room temperature` → `Temperature`, `Burp jar needed` → `Burp needed`) and
    pruned 15 dead/orphaned translation keys across runtime and Field Guide
    catalogs.

### Fixed

- **Assist security, native Tile Card features & dashboard UX hardening:**
  - Enforced Home Assistant entity permissions (`POLICY_READ` / `POLICY_CONTROL`),
    Voice Assistant exposure filtering (`async_should_expose`), and admin-gated
    actuator-exclusion clearing on Assist intents; prevented `resume` from
    falsely reporting `"Autopilot resumed"` in Standby, Advisor, or non-fire
    `P0` lockouts; checked all non-disabled growbox entries during multi-tent
    disambiguation; accepted entity names/aliases alongside growbox names; and
    updated `docs/HA_ECOSYSTEM.md` `custom_sentences` templates to use a
    `growbox` wildcard list and accurate entity IDs.
  - Exposed `dark_period_light_leak_guard` and `active_phase` on
    `sensor.<growbox>_controller_status` and hardened native HA Tile Card
    features (`custom:kraut-control-mode-feature`,
    `custom:kraut-control-climate-feature`) to reject subentry child devices,
    disable global slug fallback once a device matches, support all 19
    controller statuses and real HA entity suffixes, guard Autoflower nights
    and custom flowering recipes accurately, show visible `hass-notification`
    toasts on lockout taps and service errors, add `15 s` lazy-chunk retry
    backoff, align German `"rF"`, and switch to borderless HA-native tonal
    tracks with responsive 1-column / narrow-grid reflow.
  - Protected multiline Markdown and AI journal entries from silent newline
    flattening in the Journal Lightbox, added timelapse loading spinner and
    daily pacing subtitles, and added a Markdown-supported composer hint plus
    plain-text phase-header summaries.
  - Surfaced the `P0` fire-shutdown alert and recovery banner on the Lung
    Rooms view and standalone Status cards during active fire shutdowns while
    hiding blocked `[Resume Autopilot]` actions and keeping the Overview tent
    `<h2>` header above the banner; made detector chips clickable for
    `more-info`.
  - Replaced raw `shift_lights_on_time` copy in heat-wave advisories with
    natural EN/DE grower guidance and wired clicking the heat-wave chip to hand
    off admins directly to **Settings → Light & photoperiod → Lights-on time**
    with multiline tooltips.
  - Upgraded Sensor Calibration, Salt Test, Unified Wiring, Plausibility, and
    Curing UX: included calibration in Settings Search and Shared Lung Room
    scopes, added live `raw → corrected` previews, `Implausible` sensor badges
    and degraded-sensor alert details, Lung Room sensor rows on the Lung Rooms
    view, single-sensor Salt Test auto-selection without overwriting typed
    readings, clickable wattage `more-info` drill-downs, WCAG-sized clickable
    calibration labels and `"Recalibration due"` Settings handoffs, and aligned
    German wiring copy on `"Geräte-Verknüpfung hinzufügen"`.
- **Timelapse, Markdown rendering, weather-forecast, calendar & digest hardening:**
  - Merged archived cultivation and active post-harvest journals when building,
    syncing, deleting, or exporting `timelapse.gif` on shared `run_id`s so
    Drying/Curing snapshots never overwrite or unlink the archived run's
    timelapse; fixed a corrupt-frame replanning `IndexError`, enforced
    homogeneous day axes (rejecting non-positive `run_day` values), and clamped
    GIF89a `uint16` centisecond frame durations.
  - Capped Markdown pipe tables at `32` columns in `renderSafeMarkdownHtml` to
    prevent quadratic DOM amplification on wide tables, and preserved valid
    CommonMark backslash-escaped punctuation inside link URLs.
  - Preserved UTC-midnight daily weather-forecast calendar dates in
    negative-UTC timezones, added `FORECAST_TWICE_DAILY` fallback support,
    grouped heat-wave alerts strictly into contiguous calendar-date streaks,
    treated 0-hour dark custom recipes as lights-off in threshold/dimming logic,
    and excluded paused/unavailable/heat-only Lung-Room climate entities from
    `lung_room_has_cooler`.
  - Fixed `calendar.<growbox>_run_plan` midnight and harvest-slot boundary
    transitions against stale tick timestamps while suppressing redundant 30 s
    unchanged state writes, and synthesized the completed Drying phase span
    after transitioning from Drying to Curing.
  - Clamped Daily Grow Digest 24 h Recorder LTS queries to `run_started_at`,
    surfaced live total climate-sensor outages as attention items even when
    historical 24 h LTS is good, suppressed `snapshot_due` during dark Drying
    or 0-hour recipes, and separated passive schedule/ceiling notes from
    attention-worthy operational limits.
- **Safety, sensor plausibility, cross-device `P0` shutoff & persistence hardening:**
  - Measured jump-plausibility elapsed time against Home Assistant sensor
    report timestamps (`last_reported` / `last_updated`) with bounded `5 min`
    plateau re-baselining so sparse battery sensors and unmonitored step
    changes never permanently lock out a probe; stopped steady-state grow-light
    operation from tripping `flatline` faults and cleared sticky flatline
    activity flags in **Standby** and passive **Curing**.
  - Included Lung-Room physically out-of-range outliers and multi-probe spread
    in `device_fault` and `sensor_degraded`.
  - Hardened cross-device `SwitchedPowerAdapter`, AC Infinity UIS
    `ModeGuardedAdapter`, and Meltem KWL `"inactive"` select handling so `P0`
    emergency cutoffs always verify and dispatch inner control/mode shutoffs,
    an offline smart plug never blinds live `is_on` / dark-period light-leak
    telemetry, and external turn-ons during active `P0` fire shutdown trigger
    immediate OFF re-assertion.
  - Unified shared Lung-Room sibling fire-detector scope across entities,
    orphan cleanup, listeners, and ticks so sibling growboxes without own
    detectors still receive fire entities and live `P0` cutoffs even when the
    detector-owning sibling is disabled/unloaded, and enforced per-sibling
    unavailable-detector confirmation before clearing shared fire latches.
  - Redacted `binding_name`, `room_key`, `source_entity_id`, and
    `outdoor_forecast.entity_id` in downloaded diagnostics, preserved
    naming-only `device_binding` subentries when unbinding missing auxiliary
    entities in Repairs, synchronized shared Lung-Room sensor calibrations
    across 1-click room adoption and unloaded siblings while pruning orphaned
    offsets on reconfigure, closed a settings-import concurrent-options /
    unload race, and fixed dual-role `climate.*` cooling kWh attribution plus
    case-insensitive power-sensor deduplication.
- **Automation condition fail-closed behavior & `coercion.py` edge cases:**
  - Fixed custom binary-sensor automation conditions (`behavior: all`)
    evaluating vacuously to `True` on empty or disabled targets, excluded
    disabled entities from both triggers and conditions, and relaxed
    `PROBLEM_DOMAIN_SPECS` so alert sensors still match by exact `unique_id`
    even if a user customizes their `device_class`.
  - Guarded `coercion.iso_to_dt()` and `days_since()` against UTC-conversion
    `OverflowError` on boundary ISO-8601 timestamps and canonicalized IEEE-754
    `-0.0` to `+0.0`.
- **WebSocket & DOM-sink security hardening:**
  - Capped WebSocket subscriptions at `64` per connection, flipped
    `include_settings` defaults to fail-closed `False`, added bounded clean
    string and allowlist validation across services and WebSocket handlers, and
    re-evaluated admin permissions live on every subscription push.
  - Replaced the remaining 5 Field Guide chart `unsafeHTML` sinks with safe
    Lit `svg` templates and enforced a static CI DOM-sink allowlist guard
    covering the 12 remaining sanitized-Markdown / static-SVG call sites.
- **Safety, engine-parity & UI-reference accuracy across strings, blueprints & Field Guide:**
  Corrected misleading or outdated descriptions across UI strings, Settings
  Finder paths, blueprints, the bilingual glossary, and handbook chapters
  (including `leak_sensor` P0 scope, Lung-Room window-open dehumidifier pause
  and P1 mold override, `dark_period_light_leak` door-or-lamp coverage,
  dehumidifier tank-full wording, unipolar `+0..+15%` canopy breeze variation,
  4 operating modes including `Manual`, Living Soil `45–60% VWC`, carbon-filter
  `60% RH` wear threshold, `dli_bands.veg` `18–40`, Chapter 09 equilibrium SVG
  values, raw Markdown in plain-text empty states and HA `data_description`,
  double `(P3)` logbook tags, singular/plural grammar bugs, and missing TOC
  entries).
- **German localization of runtime, WebSocket & export errors:** Wired language
  propagation into all frontend `extractHaErrorMessage` call sites, localized
  Settings Hub validation, WebSocket upload/action, ZIP export, AI empty-response,
  and System Health fallback messages, and localized German time units in
  `i18n.format_unit`, Settings Hub controls, and Logbook light-shift rates.
- **Sidebar sync on setting updates:** Changing `autoflower_hours_on`,
  `propagation_dome_used`, or `camera_view` now refreshes the managed sidebar
  dashboard automatically via the Settings Catalog `sync_sidebar` flag (and
  avoids duplicate sidebar sync / frontend refresh calls when editing via the
  Settings Hub).
- **Shared Lung-Room rename & sibling sync:** Reconfiguring or validating a
  shared Lung Room now uses the same normalized `lung_room_key` helper across
  flows and sibling sync, preventing missed sibling updates or false name
  collisions on edge-case room names.
- **Settings Hub pump power sensors:** Configured irrigation-zone pump power
  sensors (`pump_power_sensor`) are now included in the Settings Hub power
  sensors summary alongside tent and device-binding power meters.
- **AI Grow Check RGBA camera frames:** Multi-view / `image.*` camera frames
  with an alpha channel (RGBA) now composite cleanly onto RGB during JPEG
  encoding via the shared `encode_snapshot_jpeg` pipeline.
- **Grow Journal search & Settings Hub portability UX:** Grow Journal timeline
  and photo search now supports German umlaut folding (`ue`/`u` ↔ `ü`) and
  multi-word token matching; Settings Hub export filenames normalize umlauts
  cleanly (`NFKD`); and *Copy JSON* now includes an HTTP LAN clipboard
  fallback.
- **Blueprints:** Removed the stale note claiming `action_hint_active` must be
  manually enabled in `critical_safety_alerts.yaml`, and simplified
  `ai_grow_check.yaml` now that `kraut_control.analyze_growbox` accepts blank
  or `None` optional `ai_task_entity` values.
- **Config & subentry flow messages:** Reconfigure flows now preserve their
  custom confirmation messages instead of Home Assistant's generic abort text,
  and added the missing `already_in_progress` abort translation across English
  and German flow strings.
- **Sidebar dashboard cleanup & snapshot cooldown:** Failed reloads and
  disabled config entries now clean up orphaned KrautControl sidebar panels
  reliably, and scheduled snapshot failure cooldowns now use a monotonic clock
  so NTP or DST clock jumps cannot stall or skip retry delays.
- **Frontend reconnect, accessibility & UI polish:** Cards now recover
  automatically after Home Assistant WebSocket reconnects (`ready` event),
  preserve active styling when hovering buttons, chips, KPI tiles, and
  segmented controls, enforce a `>= 24px` clickable compact chip height floor,
  harden `<kc-tooltip>` hover and cleanup behavior, keep live status
  announcement regions mounted for assistive technologies, and guard in-flight
  async card requests when cards detach.
- **Frontend layout-shift (CLS) elimination across all dashboard cards:**
  Eliminated vertical and horizontal layout shifts across every KrautControl
  card and dialog — including a fixed-height Media Lightbox stage across
  Prev/Next navigation, a 16:9 camera hydration placeholder in Overview cards,
  border-box parity and overlay toasts in Camera compare mode, fixed Y-axis
  width and container-aware legend reservation in Climate Chart, a persistent
  below-tabs harvest alert region and reserved validation slots in Run &
  Maintenance, free-side Reset ordering and gutter accent bars in Settings Hub,
  bottom-placed photo picks and a fixed 6-row calendar grid in Grow Journal,
  atomic config hydration and overlay symptom search in Field Guide, identical
  normal/burp jar geometry in Curing, deterministic narrow-container stacking
  in Irrigation and Light Cycle, stabilized narrow action/telemetry tracks in
  Actuators, single-line ellipsized Nav rows, and temporary `minHeight`
  reservation on lazy card wrappers.
- **Light-mode WCAG 2.1 AA contrast:** Darkened info alert icons, muted alert
  details, empty-state boxes, Climate Chart tab/sensor captions, Irrigation
  dry-zone gauge needles, and Priority Badge (`P1`–`P3`) dots so all text and
  non-text UI indicators meet WCAG 2.1 AA contrast ratios in both Light and
  Dark Home Assistant themes.

## [0.14.0] - 2026-12-24

### Added

- **Manual Target Operating Mode (`operating_mode: manual`):** Set direct live
  climate targets (**Temperature**, **Leaf VPD**, and/or **Relative Humidity**)
  with selectable target axes and optional night temperature drop — switching
  instantly without reload, editable directly via the `climate` entity, and
  protected by full `P0`–`P1` safety guards while keeping photoperiods,
  phase/run history, and irrigation intact.
- **Settings Hub (`Settings` dashboard tab):** Admin-only searchable
  Master-Detail workspace for growboxes, shared Lung Rooms, and Global
  settings — featuring cross-scope EN/DE search, **Active limits** and
  **Changed** quick filters, optional **Expert** view, inline editing with
  confirmation for risky mid-run changes, 1-tap default resets, JSON
  export/import, and a searchable *"Where is each setting?"* guide in the Field
  Guide and `docs/CONTROLS.md`.
- **Dedicated Camera Card & Multi-Camera Growboxes (up to 4 cameras):** New
  Cockpit Camera Card with live/periodic views, strict flowering dark-period
  protection (protected overlay + latest snapshot), snapshot capture, 6-photo
  recent strip with Lightbox, 7-day side-by-side comparison, and timelapse
  playback. Growboxes now support up to 4 labeled cameras across snapshots,
  timelapses, Journal filters, and AI Grow Check.
- **Unified Grow Journal Entries, Flexible Tags & Multi-Photo Notes:** Manual
  notes, camera snapshots, trichome checks, AI Grow Checks, and phase changes
  now share a unified entry model with identical editing, starring, multi-tag
  (preset + custom), multi-photo (up to 8 photos), timelapse-exclusion, and
  deletion controls. All mutations flow through `add_journal_entry`,
  `update_journal_entry`, and `delete_journal_entry` (replacing legacy
  `update_snapshot` and `delete_snapshot`, while keeping `capture_snapshot` and
  protecting manual notes from scheduled snapshot retention limits).
- **AI Grow Check Follow-Up Chat & Save to Journal:** Ask up to 6 read-only
  follow-up questions with quick reply chips and optional live data refresh, and
  save responses directly to the Grow Journal with an **AI-generated** badge
  (automatically excluded from future AI prompts).
- **Harvest Readiness Assistant (Advisory):** Late-flower readiness view on the
  Run card and Journal with structured trichome logs (`clear / cloudy / amber
  %`), flower-day reference windows and optional target harvest day,
  pre-harvest Lung-Room `60/60` drying checks, and an opt-in harvest-slot
  notification/trigger (never switches phases or overrides dark-period guards).
- **Climate Time Series in Grow Reports & `v1` Export Schema:** Optional hourly
  Home Assistant climate statistics (`climate.csv` in ZIP exports), DST-safe
  day/night summaries with trend sparklines in Markdown reports, honest
  Recorder coverage notices, and a formal versioned JSON report schema
  (`docs/EXPORT_FORMAT.md`).
- **Light-Schedule Shifts & Per-Run Phase Plans:** Gradually shift daily
  lights-on times (`kraut_control.shift_lights_on_time`) without shortening
  flowering dark periods, and plan per-run phase durations on an interactive
  Run-card timeline (advisory, with opt-in end-of-phase trigger/condition).
- **Phase-Aware Electricity Forecast & Power Breakdown:** Run electricity cost
  forecasts that scale across phases and light schedules with low/high
  uncertainty ranges, automatic dim-curve calibration, and a *"Where does my
  power go?"* breakdown bar on the Run card.
- **Sensor Placement & Vertical Stratification:** Assign each tent probe as
  Canopy, Upper, Lower, Controller probe, or Monitor only so control and safety
  use the right sensors, visualize top-to-bottom temperature/RH layering on the
  Climate History chart, and automatically boost circulation to mix stratified
  air.
- **Unified Device Wiring (Same-Device & Cross-Device):** Automatically groups
  entities belonging to one physical device (control, mode select, power relay,
  power sensor), blocks duplicate actuator assignments across flows, and adds a
  **Device Wiring** subentry to pair any device with a separate smart plug or
  power meter.
- **Live Action Hints, Setting-Limit & Capacity Diagnostics:**
  - Compact live **Action Hints** (e.g. open/close window, refill/empty tank,
    check carbon filter, raise light, water manually) with 1-click
    Snooze/Dismiss, outdoor-air benefit estimates, and opt-in triggers (never
    suggesting opening the tent during flowering nights).
  - **Limited by your settings** chips on Regulated Devices, Status, and
    Overview cards when user limits or quiet hours cap demand, so Setup Advisor
    suggests raising limits before buying new hardware.
  - **At capacity** and **Short-cycling / oversized** diagnostics with Setup
    Advisor guidance and opt-in automation triggers.
- **Canopy Breeze Variation & Multi-Plant Irrigation Upgrades:** Opt-in gentle
  sinusoidal breeze variation for variable circulation fans (respecting quiet
  hours, flowering floors, and drying locks), plus per-zone custom VWC target
  bands and duplicate-actuator protection across irrigation zones.
- **CO₂ Visibility, HRV/ERV Summer Bypass & Auxiliary Sensors:** Added canopy
  CO₂ sensor support with gentle Lung-Room HRV/ERV fresh-air boosts, an HRV/ERV
  summer-bypass toggle for cool summer nights, opt-in heat-limited light
  dimming (`0–20%`, off by default), a standalone outdoor humidity sensor
  option, and a dedicated Curing Jar temperature sensor when a container probe
  is configured.
- **Interactive `P0`–`P4` Priority Badges:** Priority badges on Status,
  Overview, and Regulated Devices now open a 5-tier priority stack tooltip with
  a direct offline link to Field Guide Chapter 10.

### Changed

- **Breaking — Minimum Home Assistant version:** Requires Home Assistant
  `2026.12.3` or newer.
- **Breaking — Pre-v1.0 Clean-Slate Schema & API Cleanup:** Reset config-entry
  and runtime storage to a clean `v1.1` schema (dropping pre-v1.0 legacy
  migration paths), consolidated report and service media fields to plural
  lists (`snapshot_paths`, `image_urls`, `timelapse_paths`), unified Markdown
  exports on `content`, simplified `kraut_control.analyze_growbox` to
  `include_sections`, and streamlined Growbox Options to 4 steps.
- **Cleaner Operational Dashboard & Balanced Layouts:** Removed rarely-changed
  configuration tiles (**Airflow** / **Lighting** mode tiles, **Fine Offsets**,
  and **Room Tuning**) from operational views now that they are editable inline
  in the **Settings** tab (keeping active limit and quiet-hours shortcuts),
  rebalanced 3-column growbox and Lung Room layouts (pairing **Irrigation**
  under **Canopy & Leaf VPD** and **Lighting** + **Camera** in Column 3),
  switched Overview camera previews to `16:9`, anchored Climate History curves
  flush to the left window edge, added RTL layout support, and unified badge
  and button styling across custom cards.
- **Decluttered Grow Journal & Timeline Card:** Streamlined the header to a
  1-line run summary with inline **Edit run**, grouped timeline entries by
  growth phase, replaced per-row action stacks with an accessible `⋮` menu,
  unified **Starred** and **Filter** controls across **Timeline** and
  **Photos** views, and simplified the composer with progressive tag and photo
  controls.
- **Redesigned Run & Maintenance Card:** Replaced the long sidebar stack with a
  tabbed workspace (**Overview** | **Plan & Harvest** | **Energy**) pinned
  below active alerts and phase progress, added 1-line teasers on Overview, and
  placed **Run & Maintenance** above **Phase Tip** in the Journal sidebar.
- **Smoother Climate, Exhaust & Multi-Tent Control:** Eliminated exhaust dead
  zones and oscillation near Lung-Room temperature, added short-cycle
  protection for tent and Lung-Room appliances, added dynamic Lung-Room
  pre-cooling when tent exhaust is saturated, and improved manual-hold
  awareness.
- **Smoother Day/Night Transitions & Drying/Curing Tuning:** Added 45-minute
  day/night target blending, learned lamp warm-up holds, psychrometric pre-dark
  purges, automatic `P3` temperature-vs.-humidity conflict balancing,
  warm-intake passive heating, smarter multi-tent Lung-Room arbitration,
  gentler `60/60` drying checks (`10`-day default drying plan), and a
  `< 55% RH` over-dry warning for curing jars.
- **Clearer Dashboard & Climate History UX:** Replaced raw `run-001` IDs with
  readable run names, eliminated scroll jumps when switching Climate History
  metrics or ranges, renamed quiet-hours toggles to **Quiet-hours schedule**,
  and made `Actual → Target` arrows state-aware (shown only while ramping,
  held, or lagging).
- **Upgraded Journal, Phase Tip & Card Config UX:** Added on-demand ZIP
  downloads and playable timelapses for active runs, live push updates for the
  Phase Tip card, visual Card Picker configuration forms across all custom
  cards, and inline confirmation bars for destructive Journal and Run actions.
- **Per-User Sidebar Dashboard Language & Live Entity Sync:** The built-in
  **KrautControl** sidebar dashboard now adapts tabs, headings, confirmation
  dialogs, and custom cards automatically to each logged-in user's Home
  Assistant profile language, refreshes live when entities are enabled,
  disabled, or renamed, and supports an optional `language` parameter on
  `kraut_control.export_dashboard_config`.
- **Upgraded Blueprints & Harmonized EN/DE Terminology:** Updated the AI Grow
  Check blueprint with selectable `include_sections` and multi-camera
  `camera_scope`, upgraded Critical Safety Alerts to use human-readable fault
  summaries, mold-risk details, and multi-hint listings, and aligned EN/DE
  status labels, `CO₂` formatting, and German DIN 5008 number, unit, and dash
  typography across entities, cards, and the Kraut Field Guide.

### Fixed

- **Sensor Loss Safety:** Added a `P1` fail-safe when the canopy temperature
  sensor drops out while lights are on (`70%` dim cap + safe exhaust floor),
  isolated stale sensors (`> 60 min`), and kept `P1` mold and carbon-filter
  limits active without a temperature probe.
- **Flowering Dark-Period & Emergency Cutoff Guards:** Blocked live camera
  streams on the **All Growboxes** card during guarded flowering nights,
  protected AC Infinity UIS repairs, AI attachments, and manual actions against
  dark-period leaks, and ensured `P0` emergency cutoffs always run ahead of
  lower-priority commands, hanging device calls, or scheduled snapshots.
- **Nighttime VPD, Transitions & Advisor Accuracy:** Stopped enforcing daytime
  Leaf VPD at night (keeping `24/7` surface VPD for Drying), prevented Drying
  heater deadlocks, froze closed-loop state in `Advisor` mode, isolated
  Lung-Room `P1` overrides per axis, and smoothed drying timers across brief
  pauses.
- **Irrigation & DST Scheduling:** Fixed ±1 hour DST drift in irrigation
  intervals, and hardened unavailable-sensor handling, daily runtime caps,
  overnight dry-run (`ΔVWC`) tracking, and empty-tank wattage detection.
- **Dashboard Navigation, Live Sync & Multi-Tent Reliability:** Eliminated
  empty-dashboard flashes during config reloads, fixed cross-wired cards on
  growboxes with similar names (e.g. `Tent-1` vs. `Tent 1`), kept custom
  strategy dashboards and exported YAML links inside the active dashboard
  (including Curing and Phase Tip links), showed the Canopy dew-point spread
  badge during custom flowering/drying recipes, omitted empty heading-only
  sections, and fixed Lovelace Card Picker documentation links.
- **Cockpit, Climate, Light & Control Cards:** Fixed dual-role device controls
  and override counters on **Regulated Devices** and **Subview Navigation**,
  standalone Card Picker defaults on **Controller Status** and **Navigation**,
  unclipped **Climate History** target tooltips and offline refresh loops,
  fail-closed offline leak-sensor gating on **Irrigation**, honest `60/60`
  drying equilibrium rounding and pause feedback on **Drying & Curing**, and
  camera-error flicker on **All Growboxes**.
- **Journal, Run, Phase Tip & Field Guide:** Fixed live dark-period and target
  sync across **Journal**, **Run**, **Phase Tip**, and **Field Guide**
  (including multi-tent live phase updates and DLI calculator edge cases),
  immediate timelapse refreshes, Lightbox focus and error handling, LAN
  clipboard copy and tightened privacy in **AI Grow Check**, multi-word
  handbook/glossary and Diagnostics search, and `Living Soil` pH (`6.2–6.8`).
- **Accessibility, Light/Dark Contrast & Mobile Polish:** Completed a full
  WCAG 2.1 AA contrast, keyboard navigation (tabs, `Escape` & focus return,
  visible focus rings), screen-reader, and mobile touch-target pass across
  dashboard cards, preserved card content during brief refresh errors, and
  fixed countdown timer drift and tab-resume refreshes.
- **Adapters, Services, Exports & Privacy:** Hardened shared Lung-Room reloads
  and dual-use `climate.*` / ventilation adapters, prevented offline optional
  sensors from raising growbox faults, removed unused `finish_run` fields and
  honored service `exclude` targets, separated cultivation vs. drying energy
  totals, and redacted journal bodies and snapshot paths in Diagnostics
  downloads.

## [0.13.0] - 2026-12-19

### Added

- **Growbox Overview Card (`All Growboxes`):** Replaced the stacked per-tent
  tiles on **All Growboxes** (using a balanced 2-column grid for 2-tent setups
  and 3 columns for 3+ tents) with one unified Mission-Control card per growbox
  featuring a full-header 1-tap tent link with heading semantics and read-only
  phase/day and operating-mode pills, a top-first inline-expandable P0/P1 alert
  strip (including flowering dark-period lamp-on leaks, grouped reservoir
  EC/pH/temp drift, multi-jar burp, and offline leak-sensor warnings with
  custom-dashboard and sidebar-disabled navigation awareness), compact
  controller status (`P0`–`P4` tooltip, manual-hold device names & clock-skew-safe
  live timers), target-band colored canopy KPIs (`Temp`, `Humidity`, `Leaf VPD`)
  with WCAG AA Light/Dark contrast and narrow-width RH ceiling priority, a
  contextual light / `60/60` equilibrium / curing jars + honest stability
  footer, a responsive camera preview with dark-period polling pause, resilient
  stale-frame/token-expiry handling, and a bilingual visual Card Picker config
  form.
- **Irrigation & Root-Zone Card:** Replaced the multi-tile per-zone irrigation
  stack with one compact multi-zone card featuring clickable substrate-aware
  VWC target-band gauges with mode-aware tooltips, clock-skew-safe live
  pulse/soak countdowns, daytime-window-aware interval forecasts, daily runtime
  progress, clickable EC/pH/water-temperature chips with inline drift safe
  ranges, Tier-1 offline leak-sensor and Advisor-mode banners plus localized
  Advisor suggestions, honest offline/paused pump-valve warnings, live active-
  fault lockout hints, focus-managed inline confirmation bars (showing
  budget- or watchdog-capped pulse durations and Standby/Drying cautions) for
  **Water now** and **Reset lockout**, and a visual Card Picker config form.
- **Drying & Curing Card:** Added a dedicated harvest-stage card (auto-promoted
  into Column 3 on dedicated drying tents) displaying Drying `60/60` day and
  24-hour equilibrium progress, clickable Temp/RH target checks, curing
  day/week cadence context, `58–62% RH` curing container gauges with a shared
  legend and **Burp needed** alert pills, optional jar temperature probes,
  persistent per-container last-burped timestamps, an interactive Grow Journal
  burp picker, and a visual Card Picker config form.
- **Run, Energy & Maintenance Card & Carbon Filter Reset:** Consolidated the
  Grow Journal sidebar's lifecycle and energy tiles into one card showing
  run/phase days, **Current** vs. **Run average** stability, deduplicated live
  power (with `kW`/`mW` normalization and offline status) and electricity cost
  projections, a humidity-weighted carbon-filter wear bar with guarded reset
  (`kraut_control.reset_carbon_filter_wear`, recorded in the Activity Log),
  inline-confirmed **Finish run (Drying)**, **Finish drying (Curing)**, and
  **New run** controls, and a visual Card Picker configuration form.

### Changed

- **Home Assistant–Native Dashboard Redesign & Cockpit Guardrails:** Unified all
  12 dashboard cards with Home Assistant's native styling, MDI vector icons
  (removing raw emojis), Light/Dark contrast improvements, clickable entity
  detail dialogs, and loading/empty/retry states. Integrated active P0/P1 alerts
  and live timers into **Controller Status** across both Growbox and **Lung
  Room** views, protected **Operating mode** and **Growth phase** switches with
  confirmation dialogs in the Tent Cockpit, aligned **Subview Navigation** with
  native tiles, and elevated it above the fold.
- **Climate History & 24h Light Cycle:** Added an integrated live target gauge
  and instant push updates to **Climate History** (replacing the separate
  Leaf-VPD gauge and deduplicating mold alerts alongside Controller Status) plus
  keyboard/touch scrubbing. Reworked **24h Light Cycle** with top-priority
  safety/mismatch banners, honest unavailable lamp reporting, dedicated Pre-Dark
  Purge and Quiet Hours tracks, and interactive scrubbing.
- **Grow Journal, Phase Tip & Regulated Devices:** Decluttered **Grow Journal**
  with a multi-phase progress bar, collapsible monthly calendar, dedicated
  **Photos** gallery tab, search/category filters, progressive loading, and an
  integrated `Markdown` / `JSON` / `ZIP` **Export** drawer. Upgraded **Phase
  Tip** to a live-updating card and simplified **Regulated Devices** on narrow
  screens with fault counts and clearer pause controls.
- **Field Guide Overhaul & On-Demand Tab Loading (All 6 Tabs):** Redesigned
  **Field Guide** with a Home Assistant–native tab bar that follows HA's
  configured language automatically and lazy-loads each tab on demand:
  side-by-side desktop / carousel mobile **Diagnostics**, dedicated **AI Check**
  with inline data-source selection, live-sync **Calculators**, compact mobile
  **Targets** + `60/60` checklist, tent-scoped **My Setup**, and icon-indexed
  **Handbook** + searchable 80-term **Glossary**.
- **Botanical SVG, Brand & Localization Polish:** Redesigned all 27 Field Guide
  symptom illustrations, 5 plant-zone silhouettes, 12 handbook chapter diagrams,
  README architecture diagrams, and light/dark brand banners/icons; replaced
  German-only abbreviations (`AKF`, `KWL`, `WRG`) with idiomatic English terms
  (`Carbon Filter`, `HRV / ERV`) across English strings and docs; and pinned
  in-app GitHub documentation links to the installed release tag (`v<version>`).

### Removed

- **Standalone Report Download Card:** Removed the redundant standalone
  `custom:kraut-control-report-download-card` from the frontend bundle and Card
  Picker; authenticated 1-click `Markdown`, `JSON`, and `ZIP` exports remain
  available inside the **Grow Journal** card's **Export** drawer.

### Fixed

- **Light leaks are detected consistently:** A grow lamp that stays on during a
  guarded flowering dark period now raises the same alert everywhere. The engine
  reports it (after a 2-minute grace at lights-off), so
  `binary_sensor.<tent>_dark_period_light_leak`, its automation triggers and
  conditions, the Cockpit status card, and the **All Growboxes** card agree. The
  sensor is now also created for tents with a grow light but no door sensor.
- **Inspection-light timers agree across entities and cards:** The status sensor,
  the 24h Light Cycle card, and the Overview card share one rule. Advisor mode, a
  guarded flowering dark period, and P0 emergencies cancel the timer, while
  Standby (curing tents) stays allowed.
- **Camera captures follow one dark-period guard:** Manual snapshots and journal
  photo attachments now also refuse to fire in Standby, with a latched thermal
  shutoff, or during P0 emergencies, exactly like scheduled snapshots and the AI
  Grow Check. The Journal card's snapshot hint uses the same rule.
- **Run switcher during Drying/Curing:** The active run and its archived
  cultivation run share a run ID, which made the archived run unselectable and
  the dropdown ambiguous. Runs now carry an unambiguous `selector` (`current`
  for the active run).
- **AI Grow Check privacy:** Statistics sent to the AI task are built from an
  explicit allowlist instead of removing fields from the export, so newly added
  export fields cannot leak past section opt-outs. The Setup Advisor is no longer
  computed and discarded for AI statistics.

## [0.12.0] - 2026-12-18

### Added

- **Per-Tent Subviews & Live Navigation:** Split each growbox into a focused
  main overview tab plus dedicated **Grow Journal** and **Devices & Control**
  subviews with live photo, note, active, paused, and fault counters.
- **Interactive Climate History Card:** Added a trend chart card below the
  Leaf-VPD gauge with `Leaf VPD`, `Temp`, and `RH` tabs, `6h` / `24h` / `7d`
  ranges, day/night target bands, dark-period shading, and a humidity/mold
  ceiling line.
- **Grow Journal 2.0, Run Metadata & ZIP Export:** Edit and delete journal
  entries, backdate notes on active or archived runs, capture or delete
  snapshots directly from the card, record cultivar, breeder, genetics, plant
  count, substrate note, and dry yield (`g/kWh`), browse runs on a two-level
  grow and calendar timeline, and download complete run bundles as **ZIP**
  alongside Markdown and JSON.
- **Lung-Room Heat/Enthalpy Recovery (WRG / ERV) & Odor Negative Pressure:**
  Added ventilation heat-recovery (`WRG`) and enthalpy (`ERV`) modeling for
  accurate post-exchanger supply air, plus opt-in odor negative pressure
  (`+5%` to `+20%` extract surplus, active only in flowering and drying) for
  split supply/extract ventilation setups.
- **Multi-Line Controller Status Card:** Replaced the truncated single-line
  status tile with a wrapping status card showing `P0`–`P4` priority tooltips,
  paused-device badges, and a 1-click **Resume autopilot** button.
- **Home Assistant Activity Attribution (`Via KrautControl`):** Controlled
  devices now display `Via KrautControl` (or `(Manual)` / `(Manuell)` for
  user-triggered actions) directly in their native Home Assistant Activity
  history.
- **Standalone AI Check Tab & 80-Term Bilingual Glossary:** Promoted **AI
  Check** to its own top-level Field Guide tab with direct handoff from symptom
  diagnostics, and expanded the searchable EN/DE glossary from 54 to 80 terms.
- **Extendable Device Pauses & Scope-Isolated Resume All:** Extend timed
  actuator pauses or manual holds (`+30 min`, `+2 h`, `+24 h`, or indefinitely)
  and resume all paused devices within a tent or Lung Room without affecting
  other scopes or maintenance pauses.
- **Projected Run Electricity Cost, 4×/Day Snapshots & Drying Equilibrium
  Condition:** Added an estimated total electricity cost sensor for active runs
  (available after 24 hours of run energy data), expanded scheduled camera
  snapshots up to `4×/day`, and added the `drying_equilibrium_ready` automation
  condition.
- **Instant Push Updates & Lazy-Loaded Dashboard:** Reactive cards now update
  immediately via Home Assistant WebSocket push subscriptions instead of
  polling, and the frontend loads lazily in small browser-cached chunks.

### Changed

- **Redesigned Field Guide & Regulated Devices Cards:** Switched Field Guide
  calculators to a spacious 1-at-a-time tab view with live charts, streamlined
  Targets, My Setup, and Handbook lists, and upgraded Regulated Devices to a
  responsive desktop table / mobile list with role-colored icons, composite
  Supply/Extract ventilation rows, and capability-accurate `Actual / Target`
  readouts.
- **Decluttered Main Tabs & Clearer 24h Light Cycle:** Moved direct hardware
  overrides and thermostat offset controls into *Devices & Control*, replaced
  the raw dew-point badge with a context-aware leaf dew-point spread (`ΔT`)
  badge, centralized report downloads inside the Grow Journal, and improved
  readability and live light/wattage badges on the 24-hour Light Cycle card.
- **Lower Recorder Database Usage & Cleaner Energy Statistics:** Excluded
  volatile diagnostic attributes from the Home Assistant Recorder database,
  switched DLI and daily irrigation runtime to `TOTAL_INCREASING`, and added
  `last_reset` to run energy and cost sensors to avoid Long-Term Statistics
  spikes.

### Fixed

- **Flowering Dark-Period & High-Temperature Safety:** Entering a protected
  flowering dark period while the Inspection Light is on in Standby now turns
  the light off immediately and clears the timer; high-temperature protection
  (`P1`) also protects tents at night and during Drying (bypassing Quiet Hours
  and cycle delays); daytime thermal-shutoff door openings no longer trigger
  false dark-period light-leak alerts; and unsafe manual actions (`Water Now`,
  `Inspection Light`, `Maintenance Pause`, `Reset Irrigation Lockout`) are
  blocked during `Advisor` mode, `P0` emergencies, or active leak/empty-tank
  faults.
- **Irrigation & Multi-Tent Lung-Room Reliability:** Enforced strict `P0`/`P1`
  priority ordering across irrigation lockouts and shared Lung-Room arbitration
  so lower-priority commands cannot weaken safety shutoffs, closed active
  irrigation valves safely on backward clock jumps, reset daily runtime when
  clearing a daily-cap lockout so it does not re-lock on the next tick,
  evaluated shared Lung-Room assistance before reporting `Out of target` or
  `unmet_demand`, fixed cold-boot `lung_room_config_mismatch` warnings and
  heat-only thermostat setbacks, and serialized concurrent ticks and actions to
  prevent state races.
- **Hardware Adapters, AC Infinity UIS & Manual Overrides:** Made AC Infinity
  UIS shutoffs resilient even if mode switching fails, extended German UIS
  mode-select auto-discovery, detected UIS mode conflicts behind switched power
  plugs, added exponential dispatch backoff with clear timeout logging,
  prevented stepped `number.*` fans/KWL units from rounding low speeds down to
  `0` (off), respected thermostat `target_temp_step` to eliminate 30-second
  write spam and false manual holds on TRVs, and cleaned up orphaned
  dimmable-light helpers on on/off-only grow lights after cold boot.
- **Honest Status, DLI & Sensor Handling:** Prevented `Optimal` status during
  total sensor outages, prioritized `P1` mold risk over manual holds and
  empty-tank faults, preserved `0%` dimmer levels instead of counting them as
  `100%` in DLI tracking, suppressed false empty-tank alarms in Standby, and
  made problem sensors report `unknown` instead of `off` when source sensors
  are offline.
- **Grow Journal Photos, Overnight Snapshots & Repairs:** Switched Grow Journal
  photo loading to authenticated lazy requests (eliminating `401` browser errors
  and Home Assistant `Login attempt failed` notifications), fixed an extra
  midnight snapshot on overnight photoperiod schedules, blocked scheduled
  snapshots during Standby or active `P0`/thermal shutoffs, hardened Repair
  flows (active-leak lockout clearing, missing-entity rebinding, AC Infinity
  mode takeovers), redacted grower notes and server paths from Diagnostics
  exports, and fixed cleared inputs in the AI Grow Check blueprint.
- **AI Grow Check, Setup Advisor & Field Guide:** Fixed section opt-outs in AI
  Grow Check statistics so unchecked sections are omitted completely, translated
  provider token-limit errors into actionable hints, closed a Markdown link
  rendering XSS edge case in AI responses, fixed Setup Advisor false "not
  needed" badges during active bottlenecks, aligned Field Guide calculator
  formulas and handbook SVG diagrams with the engine, and replaced `[object
  Object]` card errors with readable messages.

### Removed

- **CSV Export Format (Breaking Change for `kraut_control.export_run_data`):**
  Removed legacy CSV exports in favor of Markdown, JSON, and the new ZIP run
  archive. Existing installations with `auto_export_format: "csv"`
  automatically migrate to `"markdown"`.

## [0.11.0] - 2026-12-15

### Added

- **Grow Journal & Photo Timeline:** Log dated run notes, milestones,
  watering/training events, and optional lights-on camera snapshots directly in
  the new **Grow Journal** card (or via `kraut_control.add_journal_entry`),
  browse active and archived runs in a photo strip, lightbox, or timelapse view,
  and include journal entries in grow reports and AI Grow Checks.
- **24-Hour Light Cycle Card:** New visual light-schedule card in the
  **Lighting** section (and Lovelace Card Picker) showing day/dark periods,
  sunrise/sunset ramps, Pre-Dark Purge, quiet hours, flowering dark-period
  guard status, and a countdown to the next light transition.
- **Regulated Devices Overview & Temporary Exclusion:** New **Regulated
  Devices** card showing every managed growbox, irrigation, and Lung-Room device
  with its current target, reason, and priority — plus 1-click timed (`30 min` /
  `2 h` / `24 h`) or indefinite exclusion while keeping emergency safety
  shutoffs permanently armed.
- **AI Grow Check 2.0:** Richer growbox analysis with selectable data sources
  (live climate, statistics, hardware, Lung Room, irrigation, energy, journal,
  camera), bilingual quick-prompt chips, formatted Markdown answers, and
  optional mobile-friendly photo uploads (deleted immediately after analysis).
- **1-Click Grow-Report Downloads:** Download current, latest finished, or
  complete grow reports in Markdown, JSON, or CSV directly from each growbox
  dashboard or the Field Guide's *My Setup* tab.
- **Lung-Room Quiet Hours:** Schedule quiet hours for shared Lung Rooms to limit
  ventilation noise, optionally pause noisy room appliances, and hold shading
  covers overnight while mold protection always takes priority.
- **Actuator Power-Loss Protection:** Automatically detects power sensors on
  smart plugs and alerts you via Repairs and the fault sensor when an active
  exhaust fan, circulation fan, heater, cooler, or Lung-Room device stops
  drawing power.
- **AC Infinity UIS Auto-Discovery:** Extended 10-step AC Infinity UIS support
  to circulation fans and other UIS ports with automatic mode-select discovery
  and controller-conflict detection.
- **Modular Dashboard Strategies & Card Picker Cards:** Embed any KrautControl
  tab, section, or standalone card (**Field Guide**, **Phase Tip**, **Light
  Cycle**, **Regulated Devices**, **Grow Journal**, **Report Download**) into
  custom Home Assistant dashboards via the Card Picker or view/section
  strategies.
- **Upgraded Setup Advisor ("My Setup"):** Introduced a `T0`–`T4` hardware
  capability scale, phase-aware priorities, a qualitative setup-stage badge, and
  direct 72-hour feedback per subsystem.
- **Honest "Out of Target" Status & Optional Calibrated DLI:** Reports `Out of
  target` when climate leaves the target band without effective hardware instead
  of claiming `Optimal`, adds human-readable override and fault summaries, and
  lets you enter a calibrated 100% canopy PPFD value to enable an estimated DLI
  sensor without a physical light sensor.
- **Illustrated Botanical Field Guide & Handbook Diagrams:** Upgraded all 27
  Field-Guide diagnostic illustrations to detailed botanical vector art and
  added 10 new scientific diagrams covering all handbook chapters.

### Changed

- **Cleaner Dashboard Layout:** Split *Light & Airflow* into dedicated
  **Lighting** and **Airflow & Climate** sections, aligned paired controls
  across columns, restored full device names on external hardware tiles, made
  the status tile color update live, and removed duplicate tiles.
- **Honest DLI & Dimmer Controls:** Only creates the DLI sensor when a light
  sensor or calibrated PPFD value is configured, and shows the *Inspection Dim*
  switch only for dimmable grow lights.
- **Native Home Assistant Cameras Only:** Removed the third-party
  `webrtc-camera` setup option in favor of native Home Assistant `camera` and
  `image` entities (including built-in live WebRTC/`go2rtc` streams); existing
  configurations are cleaned up automatically on save.
- **Collapsible Setup Sections:** Organized the Lung Room, Irrigation Zone, and
  Custom Phase Recipe forms into collapsible sections for a cleaner setup
  experience.
- **Auto-Live Field Guide Calculators & Charts:** Calculators now sync
  automatically with the active tent (showing a *Reset to live values* button
  only after you drag a slider), and charts label each growbox and irrigation
  zone by name.
- **Unified AI Grow Check Blueprint:** The included AI Grow Check automation
  blueprint now calls `kraut_control.analyze_growbox` directly so dashboard and
  automation checks stay in sync.
- **Modernized Frontend & Marketplace Naming:** Rebuilt all custom cards in
  TypeScript + Lit into a single compact bundle and updated installation docs
  and labels from HACS to the **Home Assistant Marketplace**.

### Fixed

- **Complete Status & Fault Localization:** Localized all controller status and
  device-fault messages in English and German.
- **Manual-Hold & Meltem Ventilation Logbook Entries:** Stopped reporting Meltem
  M-WRG-II `inactive` baseline mode as `0%` and clearly labeled automatic
  commands resuming after a manual hold.
- **AC Infinity UIS Emergency Shutoffs & Dimming:** Safety shutoffs (such as
  overheating protection) now always switch off AC Infinity UIS devices even
  when the controller is locked in an autonomous mode, and dimmable UIS grow
  lights respect the configured minimum dimming level.
- **Shared Lung-Room Standby & Combined Heater/Cooler Devices:** Entering
  Standby no longer overrides manually held Lung-Room devices, and fault or
  repair notices for combined heating/cooling units now show clean device names.
- **Daylight-Saving Light Schedules:** Fixed light-schedule calculations on
  spring-forward days with more than 23 hours of light.
- **Grow-Report Exports (CSV & Markdown):** Improved CSV and Markdown grow
  reports so notes with line breaks, special characters, or leading formula
  symbols export cleanly and safely.
- **Accessibility & Dark-Mode Contrast:** Improved keyboard focus visibility,
  screen-reader labels, and dark-theme contrast across KrautControl cards and
  the Field Guide.

## [0.10.1] - 2026-12-12

### Added

- **Interactive Field Guide Charts:** Added four zero-dependency inline SVG
  visualizations to `custom:kraut-control-field-guide-card` (with live tent
  markers and EN/DE labels):
  - **Targets — Phase Target Progression:** Interactive band chart across all
    growth and drying phases with metric pills for Leaf VPD, Day/Night Temp,
    RH (including max RH cap), and DLI.
  - **Targets — Substrate VWC Corridors:** Horizontal dryback corridor chart
    comparing Veg vs. Flower VWC windows across substrates with live zone dots.
  - **Calculators — Leaf VPD Map:** Interactive 2D Temperature × RH heatmap
    at the selected leaf temperature offset with a live slider crosshair.
  - **Calculators — DLI Band & Night-Spike Bars:** DLI target-band gauge
    and dual Night-Spike RH / absolute humidity (`g/m³`) comparison bars.

### Changed

- **My Setup & Hardware Advisor as Field Guide Tab:** Moved **My Setup &
  Hardware Advisor** from a separate Markdown card below the Field Guide into a
  dedicated pill tab inside `custom:kraut-control-field-guide-card` with
  bilingual EN/DE switching, unified Field Guide table/badge styling, and
  evidence-based upgrade recommendation cards.
- **Light & Dark Mode Screenshots:** Expanded `tools/capture_screenshots.py` to
  generate all 12 views (including the dedicated Lung Room tab and all 5 Field
  Guide tabs) in both light and dark modes, and updated `README.md` to use
  `<picture>` elements that adapt automatically to GitHub's color scheme.

### Fixed

- **Dark-Mode Chart Label Contrast:** Updated Field Guide SVG chart markers and
  labels to fall back to `--card-background-color` when `--ha-card-background`
  is unset, ensuring crisp dark-mode contrast.

## [0.10.0] - 2026-12-12

### Added

- **Dedicated Lung Room Dashboard Tab & Live Room Controls:** When you link one
  or more Lung Rooms, KrautControl now adds a dedicated **Lung Room(s)** tab
  showing room climate history, participating growboxes, window contacts, room
  hardware, and live sliders for room temperature, humidity ceiling, and
  ventilation speed limits (minimum hygienic airflow and maximum comfort speed,
  with mold-protection alerts still able to boost to `100%`). Shared rooms stay
  automatically in sync across all linked growboxes, while the growbox cockpit
  keeps a compact clickable room summary.
- **Native Home Assistant Activity Log:** KrautControl now logs meaningful
  actions — fan and light changes, safety alerts, manual overrides, maintenance
  pauses, phase switches, and run starts/finishes — directly into Home
  Assistant's Activity feed and device pages, plus a new 24-hour **Activity**
  card in every growbox cockpit. Small routine nudges and sunrise/sunset ramps
  are automatically condensed so the log stays easy to read.
- **My Setup & Hardware Upgrade Advisor:** A new **My Setup & Hardware Advisor**
  section in the Field Guide (and in exported grow reports) summarizes what your
  current hardware can control across 10 subsystems. After 72 hours of
  real-world runtime, it highlights evidence-based, brand-neutral hardware
  suggestions only when your tent actually hits climate limits (plus an
  immediate flood-safety reminder if active irrigation has no leak sensor) — or
  confirms that your current setup already covers your room well.
- **Live Tent Readings & Target Comparisons in the Field Guide:** The
  interactive Field Guide now connects directly to your growboxes with a tent
  switcher for multi-tent setups:
  - **Targets:** Live *Actual vs. Target* overview for canopy climate, Leaf
    VPD, light, root-zone/reservoir sensors, drying equilibrium, and curing jars.
  - **Diagnostics:** Shows the relevant live tent readings right alongside each
    symptom's *Check First* checklist.
  - **Calculators:** Compares your slider values against your active phase
    targets and prefills live tent and Lung-Room readings in one click.
- **More Field Guide Calculators:** Added a **Night-Spike & Air-Exchange**
  calculator (predicting lights-off humidity and whether room intake air can
  dry your tent), an **EC ↔ PPM & Tap/RO Water Mix** calculator, and a reverse
  **DLI → PPFD** mode on the light calculator.
- **Expanded Symptom Diagnostics & Schematic Illustrations:** Grew the
  interactive diagnostics triage from 17 to 27 common indoor issues (including
  root rot, wind burn, aphids, whiteflies, underwatering, pH lockout,
  hermaphroditism/"nanners", foxtailing, damping-off, and Sulfur deficiency),
  added **"Often confused with"** hints on every case, and introduced schematic
  symptom illustrations both inside the card and in Handbook Chapters 05 and 07.
- **Dedicated Bilingual Glossary & Search:** Added a 54-term searchable
  **Glossary** in English and German — accessible both as a toggle inside the
  Field Guide's **Handbook** tab and as standalone reference pages linked from
  every handbook chapter.
- **Optional Read-Only AI Grow Check:** If you link a Home Assistant AI Task
  entity in **Configure → Optional Auxiliary Sensors**, you can run an on-demand
  read-only grow check via the `kraut_control.analyze_growbox` action or from
  the bottom of the Field Guide **Diagnostics** tab. It summarizes your current
  run data (and optionally a camera snapshot while lights are on — strictly
  blocked during dark periods) without ever touching your automation or control
  loop. Completely hidden unless enabled.
- **Climate Stability Score Breakdown:** The Climate Stability Score sensor now
  includes breakdown attributes showing instant vs. run-average score,
  temperature/VPD/mold penalties, and the main limiting factor.

### Changed

- **Dashboard & Field Guide UX Polish:**
  - Action button tiles (**Maintenance pause**, **Inspection light**, **Resume
    autopilot**, **Water now**, and **Reset irrigation lockout**) now execute
    `button.press` directly on tap without showing unpressed `Unknown` or
    last-pressed timestamps, and irrigation **Water now** / **Reset lockout**
    buttons require confirmation on both tile and icon taps.
  - Switched **Condensation / mold risk** and **Room mold / condensation risk**
    binary sensors from `moisture` (`Wet`/`Dry`) to `problem` (`Problem`/`OK`)
    so mold warnings never read like floor water leaks.
  - Expanded the **My Setup & Hardware Advisor** card in the Field Guide tab to
    full section width, removed the redundant outer Field Guide section header,
    fixed the calculator grid to a balanced `2×2` layout with a shared top
    **Load live tent values** bar, and improved Field Guide badge styling,
    light-mode WCAG contrast, mobile wrapping, keyboard focus rings, and
    `aria-pressed` semantics.
  - Stopped flagging accumulating daily **DLI** as out-of-band danger before
    end-of-day targets are reached and computed live **Dew-Point Spread**
    automatically in the Field Guide even when the optional diagnostic sensor
    is disabled.
  - Aligned English and German growth-phase labels across dropdowns and the
    Field Guide, replaced raw `drying_equilibrium_ready` references in drying
    tips, and fixed the German late-flower advance button label.
  - Reorganized growbox cockpits and the Multi-Tent Overview for mobile-first
    and balanced desktop scanning: active alerts (including newly surfaced
    **Sensor fusion degraded** and **Reservoir EC/pH/temp drift** banners) and
    a 3-up **Temperature / Humidity / Leaf VPD** vitals row now sit immediately
    above the fold, status tiles escalate truthfully on active P0/P1 alarms and
    display localized `status_reason` in Autopilot (plus held actuators during
    manual override), linked tent actuators appear live in **Light & Airflow**
    alongside compact numeric tuning boxes, short contextual tile labels
    prevent truncation across EN/DE, **Curing** omits irrelevant Leaf-VPD
    gauges, Lung Room drops duplicate temp/RH tiles and shortens single-room
    tab titles, logbook cards size cleanly without clipping, and the dashboard
    WebSocket + Field Guide automatically follow the browser user's Home
    Assistant language while preserving keyboard focus and `sessionStorage`
    state across dashboard reloads.
- **Cleaner Settings Menu:** Moved **Camera, WebRTC & Timelapse** into its own
  menu item under **Configure** and grouped advanced tuning and auxiliary sensor
  settings into collapsible sections so day-to-day adjustments are quicker to
  find.
- **More Accurate Climate Stability Score:** The stability score now reflects
  active condensation or mold-ceiling breaches instead of staying near `100%`,
  and pauses updates during brief sensor dropouts instead of drifting upward.
- **Verified Scientific References in the Field Guide:** Audited all 11
  handbook chapters (English and German), adding clickable DOI links, inline
  citations, 12 new peer-reviewed references, and clear evidence-level ratings
  in Chapter 09 (*Science vs. Bro-Science*).
- **Consistent English & German Localization:** Focused the integration on
  fully maintained English and German translations across settings, entities,
  Activity Log, dashboard, and Field Guide — including externalized JSON
  catalogs for the interactive Field Guide card — removing 8 unreviewed
  machine-translated languages while keeping all translation files cleanly
  structured for future community contributions.
- **Cleaner Dashboard Cards & Tabs:** Simplified dashboard card titles to avoid
  repeating the growbox name, added per-jar headings for multi-container curing
  setups, and displayed both icon and label on every dashboard tab.
- **Interactive Repair Flows & Localization:** Missing-entity Repairs now allow
  reconnecting across compatible Home Assistant domains (e.g. swapping a smart
  plug `switch.*` for a native `humidifier.*`) and unbinding removed optional
  entities directly. Irrigation lockout Repairs now show the affected zone and a
  localized reason in the confirmation step and work even when the growbox entry
  is temporarily unloaded, while empty-tank notices specify whether the
  humidifier or dehumidifier needs attention.
- **Cleaner Options & Entity UX:** Moved the tent-door debounce delay next to
  the tent-door sensor in *Optional Auxiliary Sensors*, hid Autoflower light
  hours on photoperiod growboxes, relaxed the leak-sensor picker to accept all
  `binary_sensor` entities, validated that daily snapshots require a linked tent
  camera, gated the *Reset irrigation lockout* button to active lockouts only,
  and marked the reservoir EC sensor with Home Assistant's native `conductivity`
  device class (`mS/cm`).

### Fixed

- **Irrigation Valve Safety on Mode Switch:** Switching a growbox from
  **Autopilot** to **Standby** or **Advisor** mid-pulse now immediately aborts
  the active automatic pulse and dispatches a valve close command, and all
  safety lockouts (leak, pulse watchdog, daily cap, dry-run, and `ΔVWC`) always
  dispatch shutoffs regardless of operating mode.
- **Actuator Fault Isolation & Safety-First Dispatch:** Service-call failures
  (`HomeAssistantError`) and timeouts (`15 s`) on individual actuators are now
  isolated per adapter and surfaced via the `device_fault` binary sensor
  (`actuator_command_failed`) instead of aborting the tick; `P0`/`P1` safety
  cutoffs (irrigation first) now execute before routine climate commands.
- **Strict Flowering Dark-Period Snapshot Guard:** `kraut_control.capture_snapshot`
  now always refuses capture during guarded photoperiod flowering dark periods
  even when `allow_dark: true` is passed.
- **Fail-Safe Leak Sensor Supervision:** Automatic irrigation now pauses safely
  (`leak_sensor_unavailable`) and closes any active automatic pulse if a
  configured floor leak sensor becomes `unavailable` or `unknown`, resuming
  automatically once the sensor reports healthy again.
- **Exact Pulse & Critical-Sensor Wakeups + Serialized Ticks:** Exact watering
  pulse timers and critical sensor events (leak, door, window, reservoir) now
  trigger immediate refreshes without the 10-second debouncer delay, while an
  internal tick lock serializes concurrent refreshes.
- **Advisor Mode `P0` Emergency Cutoffs:** Advisor shadow mode now keeps `P0`
  emergency shutoffs (water-leak valve lockouts and `>= 43 °C` thermal light
  and heater cutoffs) armed consistently with Standby mode.
- **Shared Lung-Room Conflict Protection:** When multiple growboxes share the
  same Lung Room name with differing hardware or standby settings, KrautControl
  now logs a warning, preserves the active room hardware configuration instead
  of silently overwriting it, and flags `lung_room_config_mismatch` on
  `device_fault`.
- **Reduced Flash/SD-Card Writes:** Routine 30-second climate ticks now use
  Home Assistant's debounced `async_delay_save`, while safety lockouts,
  irrigation state transitions, snapshots, manual holds, and lifecycle actions
  continue persisting immediately.
- **Hardware & Dark-Period Safety:** Guaranteed `SwitchedDimmerAdapter` still
  powers off the zero-watt relay even if the dimmer call fails; added a `3 °C`
  recovery hysteresis to the `43 °C` thermal light cutoff to prevent rapid lamp
  cycling; switched dry-running humidifiers/dehumidifiers off when an empty tank
  is detected; froze PI exhaust integral accumulation during manual overrides
  and reset it on tending pauses; stopped `SelectActuatorAdapter` from falling
  back to the first active speed when no `off` option exists; evaluated the live
  photoperiod window in `kraut_control.analyze_growbox` (and matched the user's
  Home Assistant language); and accounted for DST transitions and tick-boundary
  DLI clipping in the photoperiod scheduler.
- **Flows, Lifecycle & Multi-Zone Hygiene:** Prevented duplicate subentry-name
  crashes with type-scoped IDs, translated form errors, and auto-numbered
  defaults (`Zone 2`, `Jar 2`); kept Lung-Room `unique_id` in sync on rename;
  refreshed live state when Reconfigure reverts phase/mode to initial values;
  stopped accidental phase bounces from double-counting flower days (and clamped
  `run_started_at <= flower_started_at`); deduplicated multi-zone irrigation
  safety Logbook entries per zone; and reported `ServiceNotFound` cleanly in
  `HardwareAdapter`.
- **Diagnostics, Exports, Climate & Frontend:** Redacted `camera_stream_url`
  (including embedded RTSP credentials) from Diagnostics bundles; neutralized
  spreadsheet formula prefixes in CSV exports and prevented same-second export
  overwrites; hardened timelapse GIF generation with export-directory path
  checks and bounded frame counts; inspected `hvac_modes` on Lung-Room
  `climate.*` entities in Setup Advisor; aligned the growbox `climate` entity's
  `OFF` state with read-only Advisor mode and added single-bound temperature
  updates; refused Inspection Light explicitly in read-only Advisor mode;
  omitted disabled entities from generated dashboards; improved Field Guide
  ARIA tab navigation, live-value button gating, localized language switch
  accessibility label, single-quote HTML escaping, and DOM-churn prevention on
  unrelated Home Assistant state updates; and fixed a typo in the German
  reconfigure description.
- **Snapshot Event-Loop Hygiene & Manifest Metadata:** Moved snapshot filename
  collision checks into the executor job, deduplicated phase-change lifecycle
  handling into `run_lifecycle.py` using `dataclasses.replace()`, and aligned
  `manifest.json` `integration_type` to `service`.

## [0.9.2] - 2026-12-11

### Changed

- **Redesigned logo:** Updated the logo throughout the app and implemented a new
  README banner.

## [0.9.1] - 2026-12-11

### Fixed

- **Clean clearing of shutter, window, and fan fields during Reconfigure:**
  Removing all window shading covers, window sensors, circulation fans, or
  temperature/humidity sensors in the setup or reconfigure dialog no longer
  leaves old entity IDs behind as ghost placeholder text and cleanly clears the
  saved list.
- **No humidification when relative humidity is already above target:** High
  canopy temperature (raising Leaf VPD) while relative humidity is already above
  the active phase's target ceiling can no longer trigger the tent humidifier
  or a Lung-Room humidification request at the same time.
- **Preserved lifetime energy and run archiving across edge cases:** Lifetime
  energy (`kWh`) and run stability counters are now preserved during startup
  recovery, and starting or finishing a grow run via **Configure → Manage Run**
  archives the active run even if the integration entry is temporarily unloaded.
- **Shared Lung-Room sync in Repairs:** Rebinding a renamed or replaced
  Lung-Room sensor or actuator via Home Assistant Repairs now updates all
  sibling growboxes sharing that Lung Room.
- **Automatic browser cache refresh after updates:** Dashboard and Field Guide
  frontend scripts now include a version query parameter so browsers load
  updated views immediately after an integration upgrade without requiring a
  manual reload.
- **Consistent pre-dark purge status & irrigation telemetry:** The **Pre-dark
  purge** headline status now only appears when Lung-Room or ambient air can
  actually dry the tent, and daily irrigation runtime counters stay in sync
  even without a separate power sensor.

## [0.9.0] - 2026-12-11

### Added

- **Lung-Room comfort temperature guardrails (`min_room_temp_c` /
  `max_room_temp_c`):** Added configurable room comfort temperature bounds
  (defaults `16.0 °C` / `26.0 °C`, synced across shared Lung-Room subentries)
  so KrautControl never chills a bedroom below your floor with cooling or cold
  outdoor ventilation boosts (while preserving `P1` mold safety) and never
  actively heats the room above your ceiling.
- **`SwitchedDimmerAdapter` & Hardware Recipes guide:** Added a brand-agnostic
  composite adapter pairing an upstream `switch.*` power relay (configurable
  under Step 2's collapsible **Advanced: Separate grow-light power switch**
  section) with any dimmable `light.*`, `number.*`, or `select.*` grow light
  for clean `0 W` dark-period cutoffs, plus a dedicated
  `docs/HARDWARE_RECIPES.md` guide covering popular brand combinations.
- **Optional Read-Only AI Grow Check blueprint:** Added
  `blueprints/automation/kraut_control/ai_grow_check.yaml` (documented in
  `docs/AUTOMATION_EXAMPLES.md`), connecting `kraut_control.export_run_data`
  and an optional lights-on camera image to Home Assistant's native
  `ai_task.generate_data` action (supporting local Ollama or cloud providers,
  strictly opt-in and read-only).
- **Phase-advance orientation in cockpit tips:** Every growth phase in the
  growbox cockpit **Field Guide · Phase Tip** card (EN & DE) now includes a
  concise *"When to advance"* / *"Wann weiter"* cue so newer growers know when
  to switch to the next stage.
- **Active tent overrides surfaced in the Field Guide:** When a tent's
  configured targets deviate from built-in recommendations (via temperature or
  VPD offsets, custom phase recipes, non-default autoflower hours, leaf-temp
  offsets, custom irrigation pulse duration, or custom curing burp threshold),
  both the cockpit phase tip and the **Field Guide → Targets** tab now display
  a concise *configured vs. recommended* comparison (staying hidden when all
  values match defaults).
- **Chapter 10 — Physics, Formulas & Control Theory (EN & DE):** Added a new
  bilingual reference chapter (`docs/guide/{en,de}/10-*.md`) documenting every
  equation and constant in KrautControl's offline engine (Alduchov-Eskridge
  Magnus, Leaf VPD, ideal-gas `g/m³`, AKF humidity wear, DLI/PPFD, Lux
  conversion, linear thermal dimming, multi-sensor fusion, and PI anti-windup)
  with worked examples and direct source links.
- **WebRTC & `go2rtc` dashboard camera support:** Added **Dashboard camera view
  mode** (`auto` vs. `live` for native Home Assistant WebRTC) and optional
  **AlexxIT WebRTC card** (`custom:webrtc-camera` with entity or custom
  RTSP/`go2rtc` stream URL) under **Configure → Optional Auxiliary Sensors &
  Camera**, plus `go2rtc` Generic Camera setup guidance in `docs/SETUP.md` and
  `docs/DIAGNOSTICS.md`.
- **Beginner onboarding & local-first positioning in docs:** Added *"New to
  Home Assistant?"*, *"First 3 Steps After Setup"*, and missing-`device_class`
  troubleshooting notes to `README.md`, `docs/SETUP.md`, and
  `docs/DIAGNOSTICS.md`, highlighted 100% local, offline, deterministic
  operation (no cloud, no AI in the control loop) in `README.md` and
  `docs/PHASES_AND_VPD.md`, and added subtle optional GitHub Sponsors / Ko-fi
  links to `README.md` and the Field Guide card footer.

### Changed

- **Cleaner Step 2 setup wizard:** Tucked external **Controller mode select**
  and **Exhaust power sensor** into a collapsible **Advanced exhaust monitoring
  & external controller** section in Step 2 of the setup wizard (auto-expanded
  during Reconfigure when populated) and clarified first-24h **Advisor** mode,
  **Autoflower**, and **Lung Room** copy across all 10 translations.

- **Streamlined Field Guide dashboard tab:** Removed the duplicate static
  Markdown phase, substrate, and handbook sections below
  `custom:kraut-control-field-guide-card` and moved the compact `60/60` drying
  & curing checklist directly into the card's **Targets** tab.
- **Inline `60/60` drying terminology explanation:** Explained the classic US
  `60 °F (≈ 15.5 °C) / 60% RH` origin alongside KrautControl's practical indoor
  `18–20 °C / 55–60% RH` target directly in the cockpit drying tip, the Field
  Guide card's checklist and Chapter `08` summary, and `docs/DRYING_AND_CURING.md`.

## [0.8.1] - 2026-12-10

### Changed

- **Redesigned project README:** Rewrote the root `README.md` with a clear
  product pitch, an at-a-glance feature overview, a "How It Works" section
  (architecture diagram, 5-tier safety priority stack, operating modes, and
  growth profiles), a prominent Field Guide section, a requirements →
  installation → 60-second setup walkthrough with a 1-click HACS button,
  hardware compatibility, safety notes, and a grouped documentation index.
- **Field Guide accuracy review (EN & DE, dashboard card & phase tips):**
  - Light: aligned saturation guidance with the cited indoor studies (leaf
    photosynthesis saturates near `900–1000 µmol/m²/s`, whole-plant yield can
    rise further), corrected UV-B claims, and split the canopy PPFD band for
    photoperiod vs. autoflower schedules.
  - Nutrients: corrected the phosphorus plateau to the published `25 mg/L`
    finding and restored original study titles in all references.
  - Training: added Mainlining/Manifolding, cola support, sugar-driven apical
    dominance, label-strength bleach dilution for viroid-safe tool hygiene, and
    replaced the non-standard term "Nodie" with "Nodium".
  - Diagnostics: added broad/russet mites, whiteflies, and Hop Latent Viroid
    (HLVd), reclassified *Pythium* as an oomycete, and corrected powdery
    mildew drivers.
  - Added safety & local-law guidance, long-term storage, UV-B and
    Indica/Sativa myth checks, a grow timeline, and a glossary; replaced
    unsupported percentage claims with qualitative wording and marked
    evidence-light recommendations as plausible rather than proven.
- **Documentation, Support & Security Policy refresh:** Expanded
  `docs/PHASES_AND_VPD.md` (hard RH ceilings and minimum dew-point spreads per
  phase), `docs/SETUP.md` (complete Configure menu), `docs/DIAGNOSTICS.md`
  (debug logging), `docs/REMOVE_INTEGRATION.md` (preserved exports/blueprints),
  `docs/IRRIGATION.md`, `SUPPORT.md`, and added `SECURITY.md`.

### Fixed

- **Inspection light no longer interrupts photoperiod flowering nights:** The
  **Inspection light (10 min)** button is now refused with a translated error
  during the dark period of `stretch`, `early_flower`, and `late_flower`
  (photoperiod genetics), and the engine ignores any pending inspection request
  in that window so the uninterrupted night is never broken.

## [0.8.0] - 2026-12-10

### Added

- **Bilingual Kraut Growing Field Guide (English & German) & In-Dashboard
  Knowledge Base:**
  - Added a 10-chapter (`00–09`) science-backed growing handbook in both
    **English** (`docs/guide/en/`) and **German** (`docs/guide/de/`) with
    chapter introductions, quick reading paths, TL;DR summaries, tables,
    chapter-to-chapter navigation, and 1-click language switching covering
    growbox planning & setup basics, genetics & botany, light/PPFD/DLI, Leaf VPD
    & airflow, substrate choice & crop steering, fertilizer selection/pH/EC,
    canopy training, calm diagnostics/pests/IPM, harvest/`60/60` drying &
    curing, and science vs. bro-science.
  - Added `frontend/field_guide.py` derived directly from
    `resolve_effective_targets` / `PHASE_PROFILES` and `SUBSTRATE_PROFILES`
    (honoring AKF `68% RH` caps, propagation domes, autoflower hours, offsets,
    and custom phase recipes), surfacing contextual phase & substrate tips
    inside every growbox cockpit plus a dedicated **Field Guide** /
    **Kraut-Guide** dashboard tab (toggleable via **Show Kraut Field Guide &
    contextual phase tips in dashboard** under **Configure → Control, Leaf VPD &
    Quiet Hours**).
  - Bundled the zero-dependency interactive Lovelace card
    `custom:kraut-control-field-guide-card` (interactive leaf-symptom & pest
    triage, live PPFD↔DLI and Leaf-VPD/dew-point calculators with 1-click live
    tent sensor prefill, multi-tent active phase/substrate badges, searchable
    10-chapter cards, and live `EN | DE` switching).
- **Camera Report Snapshots (JPEG) & Timelapse GIF:** Linked tent cameras
  (`camera.*` / `image.*`) can now automatically capture `1–2` daily JPEG
  snapshots strictly during scheduled lights-on (never in dark periods), save
  them under `config/kraut_control_exports/snapshots/<growbox>/<run_id>/`,
  compile an animated timelapse `timelapse.gif`, and embed both the timelapse
  and captioned daily grow photos in exported Markdown/JSON/CSV reports. Added
  the on-demand `kraut_control.capture_snapshot` action (with dark-period guard)
  and `include_timelapse` option on `kraut_control.export_run_data`.
- **Grow Run Lifecycle UI, Multi-Run History & Data Export:** Added
  confirmation-protected dashboard buttons (**Finish run (Drying)**,
  **Finish drying (Curing)**, **Start new run**), guided **Options → Manage
  Grow Run** dialogs, drying-safe multi-run archiving (up to 25 runs with phase
  timelines, harvest notes, and drying stats), optional automatic post-harvest
  report backups, and the `kraut_control.export_run_data` action (`JSON`,
  `Markdown`, `CSV` enriched with Home Assistant Long-Term Statistics).
- **Flowering Dark-Period Light-Leak Sensor, Trigger & Blueprint Alert:** Added
  a capability-gated `Flowering dark-period light leak` binary sensor (created
  whenever a tent door sensor is linked), matching
  `kraut_control.dark_period_light_leak` trigger and condition, a conditional
  Cockpit alert card, and immediate alert support in the **Critical Safety &
  Outage Alerts** blueprint.
- **PPFD Sensor Occlusion Guard & Expanded Entity Repairs:** Closed-loop
  `ppfd_target` control now freezes output and flags `ppfd_sensor_occluded` on
  `device_fault` if canopy PPFD drops to `<= 10 µmol/m²/s` while the grow light
  is lit, and **Settings → System → Repairs** now offers 1-click rebinding for
  missing or renamed actuators and outdoor weather entities as well as sensors.

### Changed

- **Direct Thermostat-to-Offset Synchronization:** Adjusting setpoints on the
  growbox `Climate` entity now writes directly to **Day temperature offset**
  (during lights-on) or **Night temperature offset** (during lights-off) instead
  of maintaining a separate hidden offset.
- **Localized, Live-Updating Dashboard & Advisor Visibility:** Localized
  built-in dashboard headings and lifecycle prompts (German & English), added
  live sidebar refreshes on phase/mode/VPD changes, dynamic status tile colors
  for emergencies/overrides/standby, inline `advisor_recommendation` display in
  Advisor mode, and automatic min/max fan speed slider coupling.
- **Full-Range `ppfd_target` Dimming:** `ppfd_target` mode can now scale all the
  way up to **Maximum grow-light intensity** so lower-wattage propagation and
  veg fixtures can reach target canopy PPFD.
- **Cleaner Default Entity List & Coordinator Modularization:** Disabled rarely
  touched expert tuning numbers (`day_leaf_temp_offset`,
  `night_leaf_temp_offset`, and `sunrise_ramp_duration`) by default, split
  `lung_room.py` and `run_lifecycle.py` out of `coordinator.py`, and
  consolidated post-`v1.0` ideas in `docs/dev/IDEAS.md`.

### Fixed

- **Dropdown-Drying Run Archive Protection:** Switching into `Drying` via the
  **Growth phase** selector before calling `finish_run` or `start_new_run` now
  archives the active run instead of overwriting an earlier run's summary, and
  starting a new run from `Drying` refreshes auto-exported reports with drying
  metrics.
- **Phase Mold Ceiling in `condensation_risk`:** The growbox **Condensation /
  mold risk** binary sensor and trigger now activate whenever canopy RH exceeds
  the active phase's mold ceiling (not only on leaf dew-point contact).
- **Power Plausibility & Shared-Plug Deduplication:** Eliminated false
  `grow_light_stuck_on`, `grow_light_no_power`, and `empty_tank` alerts after
  Inspection Light shutoff, during low-wattage sunrise/sunset ramps, or on
  shared tent power strips, and deduplicated `kWh` across all shared power
  sensors.
- **Reload, Shared Lung-Room & Home Assistant `2026.12` Stability:** Single-tent
  reloads no longer drop the sidebar dashboard, manual overrides persist across
  reloads and restarts, post-boot reloads no longer trigger a 90-second startup
  grace blackout, reconfiguring a shared Lung Room syncs sibling growboxes, and
  **Reconfigure** pre-fills live phase/day state using `2026.12`-compatible
  update listeners.
- **Lung-Room Setpoints, TRV Setback, Standby & Export Accuracy:** Propagates
  target temperature and RH setpoints to Lung-Room HVAC/humidifiers, supports
  radiator TRVs without `HVACMode.OFF` via idle temperature setback, tracks DLI
  and 24h drying equilibrium in `Standby`, includes temperature deviations and
  tending-free run averaging in **Climate stability score**, preserves
  historical `last_run_cost`, converts `empty_appliance_tank` Repair notices to
  auto-clearing warnings, and formats Recorder daily export dates in local time.

## [0.7.0] - 2026-12-10

### Added

- **Critical Safety & Outage Alert Blueprint:** Added an importable Home
  Assistant automation blueprint
  (`blueprints/automation/kraut_control/critical_safety_alerts.yaml`) that
  monitors selected growboxes, coupled lung rooms, and irrigation zones for
  device or sensor outages, condensation/mold risk, and irrigation lockouts —
  with configurable confirmation delays and delivery via `notify.*` entities,
  persistent sidebar notifications, or custom mobile-app actions.
- **Device & Sensor Fault Detection (`device_fault`):** Added a new diagnostic
  `Device or sensor fault` binary sensor (with `fault_reasons` and
  `affected_entities` attributes) plus matching `kraut_control.device_fault`
  automation trigger and condition. After the 90-second startup grace window,
  it flags degraded or offline sensors, unavailable actuators, empty appliance
  tanks, and grow-light power faults, and highlights active faults directly in
  the cockpit dashboard.
- **Appliance & Irrigation Pump Power Sensors:** Added optional smart-plug
  power sensor bindings for tent humidifiers and dehumidifiers (**Options →
  Optional Auxiliary Sensors & Camera**) and irrigation pumps (**Irrigation
  Zone** subentry), enabling live empty-tank (`< 2.5 W`) and pump dry-run
  (`< 3 W` after `5 s`) detection as well as run energy tracking.

### Changed

- **Lung-Room Mold Trigger & Condition Support:** The existing
  `kraut_control.condensation_risk` trigger and condition now also match the
  coupled lung room's mold-risk sensor when a lung-room device is targeted.
- **Complete Documentation & Screenshot Refresh:** Updated all user and
  developer guides (including light-intensity modes, subentry entities, trigger
  vs. condition options, and Quality Scale metrics) and separated the Growbox
  and Irrigation Zone device screenshots.

## [0.6.1] - 2026-12-10

### Fixed

- **PPFD Auto-Dimming & Stepped Lights:** Target-PPFD mode now remembers its
  dimming level cleanly across sunrise/sunset ramps, high-temperature dimming,
  and tending pauses, and adjusts smoothly in small steps even on stepped or
  0–10 V dimmers.
- **Safer Stepped Lights & Fans (`select` Entities):** Automatically detects
  common off options (`off`, `inactive`, `0%`, etc.) regardless of order, ignores
  `auto` presets when scaling speed steps, and refuses to guess unknown off
  options on grow lights so flowering dark periods stay protected.
- **Inspection Light & Manual Override Visibility:** Turning on the Inspection
  Light now works in Standby and Curing (with automatic shutoff after 10
  minutes) and stays visible in the status and dashboard so **Resume autopilot**
  is always one tap away; manual overrides on shared Lung-Room devices are now
  shown in the tent's override timer and attributes too.
- **Sidebar Dashboard Refresh & Compatibility:** Multi-tent updates and reloads
  no longer briefly drop a growbox tab when refreshing the sidebar dashboard,
  and custom non-KrautControl panels at the same URL path are left untouched.
- **Fewer False Manual Overrides & Shared Room Stability:** Already-converged
  devices, standby transitions, and multi-tent reloads on shared Lung Rooms no
  longer trigger false manual overrides, and a configured standby fan percentage
  is no longer overridden by a fallback `"low"` preset.
- **Control Visibility & Drying Quiet Hours:** Quiet Hours is now available for
  circulation-only setups, circulation speed sliders are hidden for simple
  on/off switches, and quiet-hours circulation limits are also respected during
  Drying (unless mold protection requires higher airflow).

### Changed

- **Multi-Tent Sidebar Hint:** Clarified in the options UI and documentation
  that with multiple growboxes, the sidebar dashboard toggle must be turned off
  on all growboxes to hide the shared entry.

## [0.6.0] - 2026-12-10

### Added

- **Circulation & Grow-Light Controls:** Added minimum/maximum circulation fan
  speed sliders, a circulation quiet-hours ceiling (automatically overridden if
  mold risk rises), a maximum grow-light intensity slider, and a light intensity
  mode selector (fixed maximum, phase-based presets, or target PPFD).
- **Automatic Lux-to-PPFD Conversion:** Illuminance sensors reporting in `lx`
  are automatically converted to `µmol/m²/s` using a configurable conversion
  factor (default `0.0185`) for DLI tracking and PPFD control.
- **Expanded Lung-Room Telemetry:** Added Lung-Room status (showing the active
  winning tent and whether cooling/drying with room air is feasible), room
  temperature, humidity, VPD, dew point, tent-to-room moisture difference
  (`Δg/m³`), and a room mold-risk alert.
- **Tent Camera & Automatic Sidebar Dashboard:** Added optional growbox camera
  support (with an IR night-vision light-leak reminder) and automatic
  registration of the live **KrautControl** dashboard in the Home Assistant
  sidebar.
- **Inspection Light Status & Richer Status Details:** Added a dedicated
  **Inspection light** controller status along with clear attributes for active
  operating mode, maintenance pause, inspection light timer, and manual holds.
- **More Supported Hardware Types:** Added support for `number` and `select`
  entities on circulation fans, `select` on grow lights, and `number` on
  Lung-Room ventilation.

### Changed

- **Dashboard Redesign:** Reorganized the built-in dashboard with a clearer
  cockpit layout, inline dropdowns and sliders, separate 24-hour VPD and
  temperature/humidity graphs, conditional alert cards that stay hidden when
  inactive, a camera section, and a run telemetry & energy section.
- **Smart Lung-Room Standby Setup:** Replaced the generic standby preset text
  box with a context-aware step that offers your device's actual presets or a
  `0–100%` fan speed slider when *Apply baseline ventilation state* is chosen.
- **Door & Window Open-Delay Debounce:** Added configurable open delays (`30 s`
  default for Lung-Room windows/doors, `10 s` for daytime tent auto-tending) so
  brief walk-throughs do not toggle fans or HVAC, while water leaks and
  flowering dark-period light-leak alerts remain instant.

### Fixed

- **No More False Manual Overrides on Startup:** Added startup stabilization and
  readback filtering so slower polling, MQTT, Zigbee, or Modbus devices do not
  falsely enter manual override when Home Assistant boots or reloads.
- **Meltem Quick-Mode Throttling:** When throttling room ventilation for
  humidification on Meltem quick-mode devices, KrautControl now selects `low`
  instead of `inactive` (*Individual*).

## [0.5.0] - 2026-12-10

### Added

- **Multi-Tent Growbox Autopilot:** Manage one or more independent growboxes
  with a quick 3-step setup wizard (safe to start mid-run using lights-on time
  and current phase day), `Autopilot`, `Advisor` (dry-run), and `Standby`
  modes, plus `Photoperiod` and `Autoflower` support.
- **Smart Climate & Leaf-VPD Control:** Calculates Air VPD, day/night Leaf VPD,
  dew point, condensation risk, and whether Lung-Room or outdoor air can
  actually cool or dry the tent before ramping fans—plus anti-windup exhaust
  control and dehumidifier heat-trap protection.
- **Broad Hardware & Shared Lung-Room Support:** Works with standard Home
  Assistant lights (with minimum dimming floor), fans, switches, dimmers,
  humidifiers, dehumidifiers, AC/heaters, valves, and shading covers—including
  external controller conflict detection and 1-click shared Lung-Room
  coordination across multiple tents.
- **Full Lifecycle, Tending, Drying & Curing:** Built-in target profiles from
  *Seedling* through `60/60` *Drying* and *Curing*, custom phase recipes,
  sunrise/sunset light ramps, high-temperature light dimming/shutoff, DLI and
  carbon-filter wear tracking, 30-minute *Maintenance Pause* and *Inspection
  Light* helpers, and curing-jar burp alerts.
- **Modular Irrigation & Flood Safety:** Per-zone *Interval* and *Pulse & Soak*
  moisture-driven watering with *Standard Soil*, *Living Soil*, and
  *Coco/Rockwool* presets, 5-layer flood/dry-run/daily-cap/sensor-check safety
  lockouts, and optional EC/pH/water-temperature monitoring.
- **Native Home Assistant Experience & Dashboard:** Built-in auto-generated
  dashboard with YAML/JSON export, run lifecycle actions (`start_new_run`,
  `set_phase_day`, `finish_run`), energy and cost tracking, automation
  triggers/conditions, interactive Repair wizards, and 10 UI languages.

[Unreleased]: https://github.com/manndreas/kraut-control/compare/v0.14.0...HEAD
[0.14.0]: https://github.com/manndreas/kraut-control/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/manndreas/kraut-control/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/manndreas/kraut-control/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/manndreas/kraut-control/compare/v0.10.1...v0.11.0
[0.10.1]: https://github.com/manndreas/kraut-control/compare/v0.10.0...v0.10.1
[0.10.0]: https://github.com/manndreas/kraut-control/compare/v0.9.2...v0.10.0
[0.9.2]: https://github.com/manndreas/kraut-control/compare/v0.9.1...v0.9.2
[0.9.1]: https://github.com/manndreas/kraut-control/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/manndreas/kraut-control/compare/v0.8.1...v0.9.0
[0.8.1]: https://github.com/manndreas/kraut-control/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/manndreas/kraut-control/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/manndreas/kraut-control/compare/v0.6.1...v0.7.0
[0.6.1]: https://github.com/manndreas/kraut-control/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/manndreas/kraut-control/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/manndreas/kraut-control/releases/tag/v0.5.0
