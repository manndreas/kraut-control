# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- **Refreshed Brand Icon, Vectorized README Banner, Architecture Graphic & Bilingual Field Guide Diagrams:**
  Updated the Home Assistant integration icon (`icon.png`/`logo.png` and `@2x`
  Retina variants), replaced the raster README banners with a single adaptive
  light/dark vectorized SVG (`docs/images/logo-banner.svg`, with editable text
  source under `docs/images/brand/logo-banner.svg`), replaced the split
  light/dark architecture diagrams with a single adaptive light/dark
  `docs/images/how-it-works.svg`, and redesigned all 16 Field Guide chapters
  (`Ch. 00`–`Ch. 15`) with 32 bilingual (`EN`/`DE`), light/dark-adaptive
  editorial SVG diagrams under `docs/images/guide/` (consolidating the legacy
  Ch. 06/Ch. 08 overview sheets into the new Ch. 06 pH/EC and Ch. 08
  diagnostics/leaf-patterns/IPM diagrams).

## [0.16.0] - 2026-12-31

### Added

- **Unified Control Activity History & Climate-Chart Event Markers:** Replaced
  the scattered native Home Assistant Logbook cards with a dedicated Material 3
  **Control Activity** view (`custom:kraut-control-activity-card`) reachable
  from a subtle history button in each Growbox Cockpit heading, **Devices &
  Control**, **Lung Room**, and multi-tent **Overview** — complete with `6h /
  24h / 7d` windows, **Safety · Climate · Irrigation · Manual & Phases**
  filters, zone switching, live updates without extra Recorder writes, and
  curated event markers directly on the **Climate History** chart (showing
  `P0`/`P1` protections, pre-dark purges, maintenance/door/window pauses,
  manual holds, and phase changes in the chart tooltip with a one-click
  **Events** toggle).

### Fixed

- **No False Temperature-Sensor Fault Alerts on Restart or Brief Reconnects:**
  Suppresses false *canopy temperature sensor unavailable* alarms, `70%` light
  derating, and `60%` exhaust fail-safe spikes while Home Assistant is still
  loading third-party sensor integrations after a restart (startup grace) and
  across short single-tick sensor reconnects (`< 60 s`). Lamp and exhaust
  output hold steady during brief dropouts, while `P0` fire/leak/over-temperature
  shutoffs, `P1` humidity mold protection, and confirmed stale (`> 60 min`) or
  implausible sensor faults still trigger immediately.

## [0.15.0] - 2026-12-31

### Upgrade Notes

- **Automatic lossless data migration:** Existing Grow Journal entries and
  stored runtime data migrate automatically on first start after upgrading — no
  manual reconfiguration or data reset is required.
- **Stricter administrator permissions:** Configuration entities, 9 existing
  administrative service actions (`start_new_run`, `finish_run`,
  `set_phase_day`, `set_phase_plan`, `update_run_metadata`,
  `reset_carbon_filter_wear`, `shift_lights_on_time`, `set_actuator_exclusion`,
  `export_dashboard_config`) — alongside the new `acknowledge_fire_shutdown`
  and `reset_setup_recommendations` actions — the irrigation lockout reset and
  fire-shutdown acknowledgement buttons, and the **Settings** tab now require a
  Home Assistant administrator account. Everyday grow controls (climate
  targets, growth phase, operating mode, Grow Journal, snapshots, AI Grow
  Check, Daily Grow Digest, and exports) remain open to authenticated non-admin
  users.
- **Shorter subentry entity display names:** Newly created Lung-Room and
  Curing-Container entities use concise display names without repeating the
  device prefix (for example *Temperature* instead of *Room temperature*, and
  *Burp needed* instead of *Burp jar needed*). Existing entity IDs and
  automations are unchanged.

### Added

- **Material 3 Dashboard Redesign & Calmer Cockpit:** Redesigned all 14 custom
  dashboard cards with Home Assistant–aligned Material 3 tonal surfaces,
  circular tinted header badges, and high-contrast Light and Dark accessibility. The
  Cockpit status card now brings together typographic live telemetry (climate
  stability, CO₂, total power, active quiet hours/door state, and linked
  Lung-Room intake status) with an integrated **Devices & control** subline,
  paired with a compact **Run & journal** summary in Column 1, embedded chip
  tooltips, interactive `P0`–`P4` priority badges, a dedicated **Lung Room**
  climate history chart, inline gradual lights-on shifts in Settings, and
  smooth cross-tab handoffs.
- **Mother Plants, Propagation Phase, Cuttings Log & Genetics Lineage:**
  - Added a **Propagation / Cloning** (`propagation`) growth phase before
    *Seedling* with propagation-dome relative-humidity support (`75–85% RH`,
    capped when an activated carbon filter is active without a dome) and a
    gentle `25%` dim preset.
  - Added perpetual **Mother-Plant Mode** (`mother`) for vegetative mother
    tents: hides phase-plan and harvest deadlines, replaces remaining-run
    electricity forecasts with a 30-day rolling cost rate, guards against
    accidental flowering switches, and adds a **Retire mother** action on **Run
    & Maintenance**.
  - Added structured **Cuttings** count logging (`1–500`) in the **Grow
    Journal** (with per-run cutting totals across cards, AI Grow Check context,
    and grow reports) and **Genetics Lineage** tracking linking new runs to an
    active mother growbox or custom mother label across **Run & Maintenance**,
    **Grow Journal**, and exported grow reports.
- **`P0` Smoke & Heat Detector Emergency Fire Shutdown:** Bind optional growbox
  and shared Lung-Room smoke, heat, or fire sensors to trigger an immediate,
  restart-persisted `P0` emergency shutdown of all electrical and air-moving
  loads across coupled tents (even in *Advisor*, *Standby*, and *Curing*
  modes). Includes assertive dashboard banners, an administrator recovery flow
  (`kraut_control.acknowledge_fire_shutdown`), a persistent Repair notice, a
  `fire_shutdown` automation trigger and condition, and automatic inclusion in
  the **Critical Safety Alerts** blueprint.
- **Per-Sensor Calibration & Guided Salt-Test Assistant:** Apply per-probe
  temperature (`±5.0 °C`) and humidity (`±15.0% RH`) calibration offsets live
  without reloading across tent, leaf, Lung-Room, and curing-container probes,
  with transparent `raw → corrected` previews in **Settings → Sensors &
  placement**, automatic sync for shared Lung Rooms, 365-day recalibration
  reminders, and a 5th **Calibration** calculator in the Field Guide for
  Greenspan temperature-compensated NaCl and MgCl₂ salt tests with 1-click
  apply. Out-of-range raw faults stay unmasked so an offset can never hide a
  broken probe.
- **Sensor Plausibility Guards Beyond Staleness:** Automatically detects
  saturated RH probes (`>= 99%` while drying), flatlined sensors during active
  control, sudden implausible temperature/RH jumps (door- and window-aware),
  and multi-probe disagreement. Multi-probe tents exclude only the faulty probe
  seamlessly, while single-probe RH loss pauses moisture appliances safely
  without weakening `P0` or `P1` thermal protection — surfacing clear
  **Implausible** sensor badges and reasons across alerts, **Regulated
  Devices**, and **AI Grow Check**.
- **Read-Only Run-Plan Calendar (`calendar.<growbox>_run_plan`):** Native Home
  Assistant calendar entity displaying past, active, and planned growth phases,
  photoperiod **Flip to flower (12/12)** milestones, expected harvest windows
  (with optional advisory harvest slots), gradual lights-on shifts, incoming
  heat-wave forecasts, and 365-day recalibration reminders for Calendar cards
  and advance automation triggers (returning no events in *Standby* mode).
- **Daily Grow Digest Service & Blueprint:** Added the read-only
  `kraut_control.get_daily_digest` action and ready-to-import **Daily Grow
  Digest** automation blueprint (`daily_grow_digest.yaml`) delivering a concise
  daily EN/DE summary of canopy climate, 24-hour stability, active
  alerts/limits, and prioritized grower to-dos — joining the **Critical Safety
  Alerts** and **AI Grow Check** blueprints, all now available with 1-click
  import badges in `README.md`.
- **Advisory Heat-Wave Weather Planning:** Uses a growbox's existing outdoor
  `weather.*` entity to warn up to 5 days ahead of incoming heat waves with
  zero extra setup and zero automatic schedule changes, suggesting practical
  countermeasures (shifting lights to night, pre-cooling the Lung Room,
  dimming, or adjusting phase/harvest timing) across action hints, status
  attributes, the **Daily Grow Digest**, and the **Run-Plan Calendar**.
- **Home Assistant Ecosystem: Native Tile Card Features, Assist Voice Intents &
  Bridge Guide:**
  - Added two native Home Assistant Tile Card features with visual editors:
    **Mode & Tending Controls** (`custom:kraut-control-mode-feature`, with
    operating mode, 30-minute Maintenance Pause, and Inspection Light honoring
    `P0` fire and flowering dark-period lockouts) and **Canopy Climate**
    (`custom:kraut-control-climate-feature`, showing compact temperature,
    humidity, Leaf VPD, phase/day, and stability).
  - Added three bilingual (EN/DE) Home Assistant **Assist** voice and text
    intents (**Status**, **Maintenance Pause**, and **Inspection Light**) with
    offline sentence templates, plus a smart-home exposure guide for
    **HomeKit**, **Google Assistant**, **Alexa**, and **Matter** in
    `docs/HA_ECOSYSTEM.md`.
- **Expanded 16-Chapter Bilingual Field Guide (EN / DE):** Expanded the Field
  Guide from 11 to 16 chapters across 3 parts (*Cultivation & Harvest*, *Aroma,
  Processing & Effects*, and *Background, Science & Engineering*), adding five
  new chapters (*Propagation, Clones & Breeding*, *Terpenes, Aroma &
  Connoisseur Science*, *Processing: Hash, Rosin & Edibles*, *ECS, Active
  Compounds & Responsible Use*, and *Cultural History, Domestication & Utility
  Plant*), quick summaries at the top of every chapter, a 103-term bilingual
  glossary, highlighted chapter deep-links, and a Setup Advisor recommendation
  reset (`kraut_control.reset_setup_recommendations`).
- **Native Home Assistant Backup Hook & Export Storage Diagnostics:**
  Automatically flushes pending KrautControl state before Home Assistant
  creates backups, reports export and snapshot disk usage in Diagnostics
  downloads (flagging large export folders and missing media), and builds clean
  ZIP grow reports even after partial restores or manual photo pruning.
- **Redacted "Report Issue" Button & Offline Fail-Safe / Recorder Guides:**
  Added an administrator **Report issue** button in the Settings Hub header
  generating a privacy-redacted GitHub issue link, plus device-level offline
  fail-safe guidance in `docs/HARDWARE_RECIPES.md` and a Recorder database
  tuning guide in `docs/DIAGNOSTICS.md`.

### Changed

- **Simplified Grow Journal Entries:** Replaced the two-field note and hidden
  extended-note model with an optional single-line **Title** and one
  always-visible **Markdown content** field across the composer, inline editor,
  timeline, AI Grow Check saves, and grow reports. Existing stored entries
  migrate losslessly on upgrade, and legacy service fields remain accepted.
- **Time-Faithful Timelapse GIFs:** Switched timelapse playback and exports to
  a constant calendar-day pace (`450 ms/day`) so growth speed reflects real
  elapsed time rather than snapshot frequency, holding the preceding day's
  final frame across photo gaps and refreshing legacy or edited caches
  automatically.
- **Unified Cross-Device Physical Actuator Wiring:** Combine multi-device
  actuators (such as an AC Infinity fan paired with a separate smart plug or
  power meter) into one logical device with automatic wattage discovery,
  standalone custom naming, interactive **Mode**, **Plug**, and **Power** chips
  on **Regulated Devices**, and clear **Cross-device** badges in **Settings →
  Hardware wiring**.
- **Live Option Saves Without Reload:** Non-structural option edits now apply
  immediately without reloading entities or dropping active manual holds and
  startup grace periods, and automated Repairs link directly to affected
  entries.
- **Lower Recorder Database Footprint:** Quantized derived climate, curing,
  irrigation, and energy sensors to their display precision and suppressed
  redundant attribute-only writes to cut Recorder database growth while keeping
  all dashboard and Grow Report statistics intact.
- **Smoother Exhaust, Circulation & Stepped-Fan Control:** Eliminated sawtooth
  fan cycling caused by probe spreads near the carbon-filter or mold humidity
  limit, PI recovery drops, unlatched circulation or high-temperature boosts,
  pre-dark purge jumps, Lung-Room mold-threshold chatter, and discrete
  step-boundary toggling on coarse-stepped fans (such as 10-step AC Infinity
  controllers) — using proactive pre-limit ramping, graduated mild mold
  purges, release hysteresis, slew-rate smoothing, and override-safe
  step-boundary hysteresis while keeping full immediate `P0`/`P1` protection
  for condensation, thermal cutoffs, and severe humidity breaches.
- **Polished EN/DE Copy, Terminology & Compatibility:** Completed a
  comprehensive English and German copy and terminology review across the UI,
  blueprints, and Field Guide, alongside Home Assistant `2027.1` compatibility
  preparation.

### Fixed

- **Dashboard Layout, Typography & Scrolling Polish:** Fixed cards overlapping
  Home Assistant's sticky top navigation bar while scrolling, active phase-plan
  row centering, compact carbon-filter bar overflow, **Light Cycle** and
  **Run** typography and indentation, descender clipping, and **Field Guide**
  chapter deep-link scrolling.
- **Zero Layout Jumps, Contrast & Live Recovery:** Eliminated layout jumps
  while loading across all 14 dashboard cards and dialogs, improved Light-mode
  high-contrast accessibility, and hardened automatic card recovery after Home
  Assistant WebSocket reconnects.
- **Automations, Journal, Localization & Lifecycle Reliability:** Fixed
  automation conditions with empty or disabled targets, German umlaut search
  and multiline preservation in the Grow Journal, RGBA camera snapshot encoding
  for AI Grow Check, German error and unit localization, automatic sidebar
  dashboard sync on setting edits, shared Lung-Room rename synchronization,
  irrigation pump power sensor reporting in Settings Hub, and orphaned sidebar
  panel cleanup when unloading or disabling an entry.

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

[Unreleased]: https://github.com/manndreas/kraut-control/compare/v0.16.0...HEAD
[0.16.0]: https://github.com/manndreas/kraut-control/compare/v0.15.0...v0.16.0
[0.15.0]: https://github.com/manndreas/kraut-control/compare/v0.14.0...v0.15.0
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
