# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Honest `Out of target` Controller Status (`out_of_range`):** Reports when
  canopy temperature, humidity, or Leaf VPD sits outside the phase target band
  without active or effective hardware instead of falsely claiming `Optimal`.
- **Calibrated 100% Canopy PPFD Option (`nominal_ppfd_umol`):** Optional
  calibrated 100% PPFD setting under *Options → Auxiliary Sensors → Power
  monitoring & Lux conversion* to enable an explicitly labeled estimated DLI
  sensor (`source: estimated`) without a physical PPFD/Lux sensor.
- **Human-Readable Override & Fault Attributes:** Added `manual_override_names`
  on `sensor.<name>_controller_status` and localized `fault_summary` on
  `binary_sensor.<name>_device_or_sensor_fault` while preserving raw
  `manual_override_actuators` and `fault_reasons` for automations.
- **AC Infinity 10-Step Circulation & UIS Auto-Discovery:** Extended
  `AcInfinityUisAdapter` support across `1..N` circulation fans and other
  `number.*` UIS ports via automatic `EntityRegistry` sibling `select.*` mode
  discovery (while keeping explicit `exhaust_mode_select` authoritative),
  generalized mode-conflict detection & Repairs across all UIS ports via
  `adapter.mode_entity_id`, and surfaced `controller_guard` in the Setup Advisor
  for auto-discovered UIS circulation and exhaust fans.
- **Actuator Power-Loss Protection & Smart-Plug Power Auto-Discovery:**
  Activated `exhaust_fan_failure` wattage monitoring on configured exhaust power
  sensors and extended power-loss detection to circulation fans, heaters,
  coolers, and Lung-Room actuators via automatic same-device `device_class: power`
  sensor discovery — with false-alarm-safe thresholds (`< 0.5 W` / `60 s` for
  EC fans, `< 0.3 W` / `90 s` for thermostatic appliances), startup-grace /
  manual-hold / shared-strip exclusions, `device_fault` reporting, and
  auto-clearing `actuator_no_power` Repair notices.
- **Lung-Room Quiet Hours:** Added a collapsible **Lung-Room quiet hours**
  schedule to the Lung Room subentry (synced across sharing tents) with live
  `switch.<room>_room_quiet_hours` and
  `number.<room>_maximum_room_ventilation_quiet_hours` controls on the Lung Room
  dashboard tab — capping `P3` KWL/HRV ventilation speed (default `25%`),
  optionally pausing noisy room appliances, and holding shading covers still
  overnight while `P1` room/crop mold safety always overrides.
- **Authenticated 1-Click Grow-Report Downloads:** Added
  `custom:kraut-control-report-download-card` in each growbox's *Run Telemetry
  & Energy* section as well as inline download controls in the Field Guide's
  *My Setup* tab — letting you download interim (`current`), latest finished
  (`latest`), or complete (`all`) grow reports in `Markdown`, `JSON`, or `CSV`
  directly in the browser via Home Assistant's authenticated WebSocket session.
- **2-Axis "My Setup" Capability System:** Upgraded the Setup Advisor with a
  `T0`–`T4` control-tier system and legend (classifying 10-step UIS ports as
  `T3 Stepped`), phase-aware subsystem importance sorting (marking lighting and
  irrigation as *Not needed* in Drying/Curing tents), an honest qualitative
  setup-stage badge (*Basic Monitoring* → *Starter Autopilot* → *Precision
  Autopilot* → *Full Autopilot*), and direct 72-hour feedback per row (*Not
  needed for your room ✓* or jump link to the matching upgrade recommendation).
- **Modular Dashboard View & Section Strategies (`custom:kraut-control`):**
  Added native Home Assistant **View** (`ll-strategy-view-kraut-control`:
  `growbox`, `overview`, `lung_rooms`, `field_guide`) and **Section**
  (`ll-strategy-section-kraut-control`: `cockpit`, `canopy`, `lighting`,
  `airflow`, `irrigation`, `drying_curing`, `telemetry`, `phase_tip`,
  `activity`, `lung_room`, `field_guide`) strategies so any KrautControl tab or
  section can be embedded cleanly into custom user dashboards.
- **AI Grow Check 2.0 (Structured Context, Prompt Chips, Data-Source Selector,
  Ephemeral Photo Uploads & Markdown Output):**
  - Refactored `kraut_control.analyze_growbox` into a dedicated `ai_advisor.py`
    context builder — removing the rigid 8-bullet limit, prioritizing user
    `focus` first, and feeding live canopy metrics, active target bands (with
    AKF cap, dome, custom recipes, and offsets), honest DLI/PPFD source status
    (`measured` / `estimated` / `not configured`), the installed `T0`–`T4`
    hardware capability matrix, and optional Lung Room, Irrigation, and Energy
    telemetry.
  - Added selectable `include_sections` (`live_climate`, `statistics`,
    `hardware`, `lung_room`, `irrigation`, `energy`, `camera`) with a compact
    per-tent multiselect dropdown (`Data: All (N/N) ▾`, persisted in
    `sessionStorage`) while remaining fully backward-compatible with
    `include_camera` and `include_statistics`.
  - Added mobile-friendly user photo attachments (1–3 images, auto-resized on
    `<canvas>` to max 1600 px JPEG) uploaded via the authenticated
    `kraut_control/ai_upload_photo` WebSocket into an ephemeral in-memory
    `media_source.py` (`media-source://kraut_control/ai_upload/<token>`) and
    deleted immediately in `finally:` after `ai_task.generate_data` returns or
    raises — keeping the tent camera's flowering dark-period guard completely
    untouched.
  - Added bilingual clickable prompt chips (including a context-sensitive chip
    for the currently selected Diagnostics triage symptom and a 60/60 drying
    variant) that prefill the focus field without immediately spending tokens,
    plus a zero-dependency XSS-safe Markdown renderer (`.ai-md`) and an offline
    `demo_ai_task` in `tools/capture_screenshots.py` generating light/dark
    screenshots (`field-guide-ai-check-{light,dark}.png`).
- **Standalone Self-Hydrating Live Phase Tip Card & Zero-Config Card Picker
  Cards:** Added `custom:kraut-control-phase-tip-card` (backed by the new
  `kraut_control/phase_tip` WebSocket and reacting live to `growth_phase`
  changes), enabled zero-config WebSocket hydration
  (`kraut_control/field_guide_config`) with optional `initial_tab` and `growbox`
  for `custom:kraut-control-field-guide-card`, and registered all three custom
  cards (`field-guide-card`, `phase-tip-card`, `report-download-card`) with
  previews in Home Assistant's Lovelace Card Picker (`window.customCards`).
- **24-Hour Light Cycle Widget & `next_light_transition` Sensor:** Added the
  zero-dependency Lit `custom:kraut-control-light-cycle-card` (embedded in each
  growbox's **Lighting** section, as standalone `section: light_cycle`, and in
  the Lovelace Card Picker) powered by `kraut_control/light_cycle` and a
  capability-gated DST-safe `SensorDeviceClass.TIMESTAMP` sensor
  `next_light_transition` — visualizing day/dark segments (including overnight
  wrap), a live moving time marker, sunrise/sunset ramps, Pre-Dark Purge, quiet
  hours, flowering dark-period guard status, `0/24` & `24/0` schedules, and the
  next switch countdown.
- **Live Regulated Devices Overview & Per-Device Exclusion:** Added
  `custom:kraut-control-actuators-card` (dedicated **Regulated Devices** section,
  `section: actuators`, and Lovelace Card Picker) backed by
  `kraut_control/actuator_overview` and the new
  `kraut_control.set_actuator_exclusion` service action — showing every managed
  growbox, irrigation, and shared Lung-Room actuator (actual → target state,
  localized reason, `P0`–`P4` priority, active manual holds, tap-for-`more-info`)
  with 1-click timed (`30 min` / `2 h` / `24 h`) or indefinite (*Until resumed*)
  exclusion persisted in the versioned `Store` (schema `v1.6`, synced across
  tents sharing a Lung Room) while keeping `P0` emergency cutoffs (water leak,
  `>= 43 °C` thermal shutoff, irrigation flood/pulse watchdogs) permanently
  armed.
- **Grow Journal & Photo Timeline (`custom:kraut-control-journal-card`,
  `kraut_control.add_journal_entry` & Authenticated Snapshot Endpoint):**
  - Persisted dated `RunJournalEntry` records in the versioned `Store` (schema
    `v1.7`, up to 200 entries per run, automatically archived in
    `LastRunSummary.journal` and enriched during drying/curing) capturing
    category (`note`, `watering_feeding`, `training`, `defoliation`,
    `transplant`, `ipm`, `milestone`), note text, automatic canopy climate
    context (`°C`, `% RH`, Leaf VPD), and an optional lights-on camera snapshot
    (strictly enforcing the flowering dark-period guard) or reference to the
    latest run snapshot.
  - Added the `kraut_control.add_journal_entry` service action, localized
    Logbook entries, automatic journal inclusion in `Markdown` / `JSON` / `CSV`
    grow reports, and an optional `journal` context data source in AI Grow Check
    2.0.
  - Added an authenticated `HomeAssistantView`
    (`/api/kraut_control/snapshots/<entry_id>/<path>`, `requires_auth = True`,
    strict per-entry allowlist and path-traversal/symlink protection — zero
    unauthenticated `/local/` exposure), the `kraut_control/journal` WebSocket,
    and the self-hydrating Lit card `custom:kraut-control-journal-card` (added
    to every growbox tab, standalone `section: journal`, and the Lovelace Card
    Picker) with a run switcher across active and archived runs, quick-add form,
    authenticated photo strip, inline lightbox, animated timelapse viewer,
    chronological milestone/note/photo timeline, and 1-click report downloads
    for any selected run.
- **Illustrated Botanical Field Guide & Full Handbook Visuals (Ch. 00–10):**
  - Upgraded all 27 Field-Guide diagnostic illustrations and the plant-zone
    silhouette in `frontend/src/field_guide/svgs.ts` to detailed botanical
    vector art (serrated palmate leaflets, primary and lateral feather veins,
    organic chlorosis/necrosis gradients, and macro pest/loupe details) and
    regenerated the Chapter 05 & 07 overview posters from the same Single Source
    of Truth.
  - Added 10 new language-neutral, royalty-free scientific diagrams under
    `docs/images/guide/` covering every handbook chapter `00–10` in both English
    and German (growbox/Lung-Room airflow, lifecycle schedules, PPFD/DLI curves,
    Leaf VPD & `g/m³` exchange, substrate dryback curves, pH nutrient
    availability, canopy training methods, trichome maturity & `60/60` drying,
    scientific evidence hierarchy, and `P0`–`P4` safety priorities & dew-point
    control).
  - Refreshed all 26 Light/Dark documentation screenshots via
    `tools/capture_screenshots.py` (including seeded Grow Journal entries, 24h
    Light Cycle, Regulated Devices, AI Grow Check 2.0, and the upgraded
    botanical Field Guide illustrations).

### Changed

- **Unified AI Grow Check Blueprint & Cleaner Card Headline:** Refactored
  `blueprints/automation/kraut_control/ai_grow_check.yaml` to call
  `kraut_control.analyze_growbox` directly (eliminating duplicated prompt and
  export logic as a single source of truth) and streamlined the active Field
  Guide card heading to **AI Grow Check** with a discreet **Read-Only** /
  **Nur Lesen** badge.
- **TypeScript + Lit Frontend Architecture & Single Compact Bundle:** Migrated
  all custom Lovelace cards and strategies from vanilla JS to strict
  **TypeScript + Lit** under `frontend/src/`, compiled via `esbuild` into a
  single compact ES module (`kraut-control-strategy.js`) with automatic Lit
  XSS escaping, native Shadow-DOM diffing, modular typechecked TypeScript
  `happy-dom` Lit component unit tests (`frontend/tests/*.test.ts`), and a CI
  bundle-drift check.
- **Home Assistant Marketplace Terminology:** Updated installation, removal,
  documentation, and WebRTC camera UI labels to reference the built-in **Home
  Assistant Marketplace** instead of HACS.
- **CI & PR Workflow:** Added a unified `CI Gate` check and PR concurrency
  cancellation in GitHub Actions, renamed the marketplace validation job, and
  documented the branch-and-PR workflow in `AGENTS.md` and `CONTRIBUTING.md`.
- **Live-Reactive Status Tile & Cleaner Lighting Controls:** Replaced the
  statically colored status tile with live Home Assistant `visibility`-gated
  variants (color and subtitle update immediately in the browser and never paint
  red on `Optimal`), gated `switch.<name>_tending_inspection_dim` strictly to
  dimmable grow lights, clarified German tending labels (`Inspektion (10m)`,
  `Pflege-Dimmen`), and kept rare config switches on the device page.
- **Honest DLI Sensor Gating:** `sensor.<name>_daily_light_integral_dli` is now
  created only when a PPFD/Lux sensor is linked (`source: measured`) or a
  calibrated 100% canopy PPFD is explicitly configured (`source: estimated`),
  eliminating uncalibrated `750 µmol/m²/s` estimates.
- **Dashboard Cleanup, Split Lighting/Airflow & Grid Alignment:**
  - Restored Home Assistant's full `friendly_name` on external hardware and
    window/door contact tiles (so devices like AC Infinity exhaust/circulation
    fans and individual room contacts keep their device names while KrautControl
    tiles stay compact).
  - Split the growbox *Light & Airflow* section into separate capability-gated
    **Lighting** and **Airflow & Climate** sections.
  - Added systemic 12-column pair and trailing-tile alignment across growbox and
    Lung-Room sections (keeping *Min/Max Exhaust*, *Min/Max Circ.*, *Min/Max
    Temp*, *Min/Max Vent.*, *EC/pH*, *Phase/Run Day*, and *Energy* pairs side by
    side) and switched tile `numeric-input` features to valid `style: "buttons"`.
  - Removed duplicate DLI/dew-point tiles from *Run Telemetry & Energy*,
    removed the duplicate `Δ Moisture` heading badge from the Lung-Room tab,
    removed the redundant Lung-Room summary section from growbox tabs (moving
    only the conditional `lung_room_mold_risk` alert into the Cockpit with
    1-click navigation to the Lung-Room tab), and doubled **Activity** logbook
    card height (`rows: 8`).
- **Collapsible Subentry Form Sections:** Grouped the **Lung Room** (`3` core
  fields + `4` collapsible sections for ventilation/windows, appliances/shading,
  comfort/mold/ventilation limits, and quiet hours), **Irrigation Zone** (`5`
  core fields + *Schedule & flood watchdogs* and *Reservoir, pump & nutrient
  sensors*), and **Custom Phase Recipe** (`4` core fields + *Temperatures* and
  *Humidity & Leaf VPD*) subentry forms into collapsible Home Assistant
  `section(...)` blocks while preserving 100% flat, backward-compatible storage
  in `subentry.data`.
- **Native Home Assistant Camera-Only Setup:** Removed the third-party AlexxIT
  `custom:webrtc-camera` path (`camera_card_type` and `camera_stream_url`) from
  the camera OptionsFlow, dashboard builder, constants, diagnostics,
  translations, and docs. KrautControl now exclusively renders native Home
  Assistant `camera.*`/`image.*` entities via `picture-entity` (including
  `camera_view: live` for built-in HA WebRTC/`go2rtc`), tolerates and cleans up
  legacy stored keys on save, and attaches `camera_required_for_snapshots`
  directly to `camera_snapshots_per_day`.
- **Auto-Live Field Guide Calculators & Named Multi-Tent/Multi-Zone Charts:**
  - Field Guide calculators now initialize and live-sync automatically with the
    active tent (removing the manual *Load live tent values* button) and reveal
    a discreet *Reset to live values* button only after you drag a slider to
    simulate a what-if scenario.
  - The phase progression chart now plots color-coded live markers for every
    configured growbox with named legend items, calculator charts display the
    active tent's name instead of a generic *Live* label, and the substrate VWC
    chart color-codes and labels every irrigation zone in the legend for mobile
    readability.

### Fixed

- **Complete Status & Fault Localization:** Localized all controller headline
  status reasons and device-fault reasons in English and German, protected by an
  AST check in `test_i18n.py`.
- **Manual-Hold Release & Meltem `inactive` Logbook Wording:** Stopped treating
  Meltem M-WRG-II `inactive` baseline mode as `0%` and clearly annotated the
  first automatic command resuming after an expired manual hold (*manually held
  → 20%* / *after manual hold*).
- **Safety, Adapter & Multi-Tent Hardening:**
  - Ensured `P0` emergency cutoffs on AC Infinity UIS ports (such as grow-light
    or heater thermal shutoffs) override autonomous `mode_conflict` locks and
    passed `min_dim_percent` through to UIS grow lights; added `_on_power` /
    `_active_mode` UIS discovery support and guarded multi-port hubs against
    false single-candidate matches.
  - Fixed dual-role actuators (e.g. a single `climate.*` unit bound as both
    heater and cooler) so exclusions apply to both roles and fault/repair
    reports always display clean entity IDs without internal `role:` prefixes.
  - Guarded shared Lung-Room standby transitions and transient ventilation
    snapshots against excluded or manually held room actuators, deduplicated
    shared-room power-fault Repairs, skipped power-loss watchdogs in read-only
    Advisor mode, kept `quiet_hours_active` consistent during Standby and open
    windows, and fixed `next_light_transition` `next_state` during Standby
    inspection lighting as well as DST spring-forward days with `hours_on > 23`.
- **AI Grow Check Privacy, Security & Ephemeral Upload Protection:**
  - Enforced strict `include_sections` isolation so unchecking `journal` or
    `energy` never leaks notes, snapshot paths, or electricity totals via
    `statistics`, blocked `media-source://camera/` caller attachments during
    dark periods, propagated caller `context` to `ai_task.generate_data`, and
    hardened prompts against injection with bounded `<user_question>` and
    `<journal_notes>` delimiters.
  - Added per-user and global RAM caps, automatic `async_call_later` TTL
    cleanup, unload cleanup, and async Base64 decoding for ephemeral AI photo
    uploads.
- **Grow Journal, Export, Flows & Dashboard Reliability:**
  - Preserved Curing-phase journal notes when starting a new run, serialized
    journal persistence against concurrent run rollovers, exposed active-run
    timelapse GIFs via `kraut_control/journal` with `ETag`/`304` caching on the
    authenticated snapshot endpoint, and skipped expensive Pillow GIF
    re-encoding on read-only browser report downloads.
  - Hardened CSV exports against leading-newline formula injection, restored
    permanent `camera_stream_url` redaction in Diagnostics for upgraded entries,
    mapped section-nested subentry validation errors cleanly to `"base"` so they
    render in Home Assistant's UI, merged the `lung_room` section strategy to
    include climate and controls, indexed dashboard Entity Registry lookups, and
    moved `manifest.json` version reading off the import path.
- **Frontend Stability, Auth Lifecycle & Accessibility:**
  - Eliminated the Field Guide locale 404 retry loop and `render()` state
    mutations, removed per-state-change `_nowMs` re-render churn in the Light
    Cycle and Regulated Devices cards, guarded all five Lit cards against
    in-flight and error WebSocket storms, and replaced single-device busy state
    with per-device double-submit protection.
  - Extended signed media URL TTLs (`300 s`) with automatic re-signing on error,
    lazy timelapse signing, and clean `blob:` URL revocation/re-hydration across
    tab switches in `kraut-control-journal-card`, plus Markdown URL protection
    (`__`/`*`), strict client-side image validation, keyboard/focus-visible
    accessibility, and dark-theme WCAG-AA contrast improvements.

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

[Unreleased]: https://github.com/manndreas/kraut-control/compare/v0.10.1...HEAD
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
