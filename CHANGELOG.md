# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Settings Hub (`Settings` dashboard tab):** New admin-only, searchable
  Settings Hub grouping global and per-growbox settings in one place with
  bilingual search, **Changed / Live controls / Expert** filters, direct inline
  editing for live controls and options (with confirmation bars for risky
  mid-run edits), one-tap reset to defaults, and JSON export/import of scalar
  settings. Also adds a searchable *"Where is each setting?"* finder in the
  Field Guide and `docs/CONTROLS.md`.
- **Dedicated Camera Card & Multi-Camera Growboxes (up to 4 cameras):**
  Replaced the plain Cockpit camera card with a dedicated Camera Card featuring
  live/periodic views, strict flowering dark-period protection (pausing live
  view with a protected overlay and latest snapshot), snapshot capture with
  cooldown, a 6-photo recent strip with Lightbox, side-by-side 7-day
  comparison, and timelapse playback. Growboxes now support up to 4 labeled
  cameras with per-camera snapshots, timelapses, Journal filter tabs, and
  optional multi-view attachments in AI Grow Check.
- **Editable Journal Photos & Multi-Photo Notes:** Add captions, star
  favorites, exclude individual frames from timelapses, filter the gallery by
  starred photos or camera, start a note directly from any photo, and attach up
  to 8 photos to a journal entry.
- **AI Grow Check Conversation & Save to Journal:** Ask follow-up questions
  (up to 6 turns, strictly read-only via `ai_task`) with quick follow-up chips,
  frozen turn-1 telemetry (with optional live refresh), and explicit **Save to
  journal** (`ai_check` category with **AI-generated** badge and collapsed
  provenance, automatically excluded from future AI prompts to avoid feedback
  loops).
- **Harvest Readiness Assistant (advisory):** Late-flower readiness view on the
  Run card and Journal with structured trichome logs (`clear / cloudy / amber
  %`), genetics-based flower-day windows and optional target harvest day,
  pre-harvest Lung-Room `60/60` drying checks, Field Guide myth-check &
  dark-period notes, and an opt-in one-shot harvest-slot notification/trigger
  (never switches phases or overrides dark-period light guards).
- **Climate Time Series in Grow Reports & Formal `v1` Schema:** Optional hourly
  Home Assistant Recorder statistics (`climate.csv` in ZIP exports), DST-safe
  day/night summaries with Unicode trend sparklines in Markdown reports, honest
  Recorder coverage notices, and a formal versioned JSON Schema
  (`docs/schemas/grow-report.v1.schema.json` + `docs/EXPORT_FORMAT.md`).
- **Light-Schedule Flexibility & Phase-Duration Plans:** Gradually shift daily
  lights-on times (`kraut_control.shift_lights_on_time`) without shortening
  flowering dark periods, and edit planned phase durations per run with an
  interactive timeline on the Run card (advisory only, with opt-in end-of-phase
  trigger/condition).
- **Phase-Aware Electricity Forecast & Power Breakdown:** More accurate run
  cost forecasts scaling across phases and light schedules with low/high
  uncertainty ranges, automatic dim-curve calibration, and a *"Where does my
  power go?"* breakdown bar on the Run card.
- **Per-Device Sensor Placement & Vertical Stratification:** Assign each tent
  probe as `canopy`, `upper`, `lower`, `controller_probe`, or `monitor_only`
  for channel-specific control and safety fusion (`monitor_only` excluded from
  control/safety), detect top-to-bottom temperature/RH layering (`ΔT` chip,
  spread band, and optional per-probe overlay on the Climate History chart),
  and automatically boost circulation to mix stratified air.
- **Unified Device Bindings & Cross-Device Wiring:** Combine multiple entities
  belonging to one physical device (control + mode select + power relay + power
  sensor) with automatic same-device grouping, cross-flow duplicate-actuator
  protection, a **Device Wiring** subentry for cross-device setups (e.g. a
  humidifier, dehumidifier, heater, or fan paired with a separate smart plug),
  and unified storage under `device_bindings` (keeping the 3-step setup wizard
  unchanged).
- **Live Action Hints, Settings-Limit & Capacity Diagnostics:**
  - Compact live **Action Hints** (e.g. open/close window, refill/empty tank,
    check carbon filter, raise light, water manually) with 1-click Snooze/Dismiss,
    outdoor-air benefit estimates, and opt-in automation triggers (never
    suggesting opening the tent during flowering nights).
  - **Limited by your settings** chips on Regulated Devices, Status, and
    Overview cards when user caps or quiet hours clip demand, so Setup Advisor
    suggests raising limits before buying new hardware.
  - **At capacity** and **Short-cycling / oversized** diagnostics across all
    actuator roles with Setup Advisor hints and opt-in automation triggers.
- **Canopy Breeze Variation & Multi-Plant Irrigation Upgrades:** Opt-in gentle
  sinusoidal breeze variation for variable circulation fans (respecting quiet
  hours, flowering floors, and drying locks), plus per-zone custom VWC target
  bands and a duplicate-actuator guard across irrigation zones.
- **CO₂ Visibility, HRV/ERV Summer Bypass & Optional Outdoor Humidity Sensor:**
  Added a canopy CO₂ sensor with gentle Lung-Room KWL fresh-air boosts, an
  HRV/ERV summer-bypass toggle for cool summer nights, optional `P3`
  heat-limited light dimming (`0–20%`, off by default), and a separate outdoor
  humidity sensor option for standalone outdoor temperature sensors.
- **Interactive `P0`–`P4` Priority Badges:** Priority pills across Status,
  Overview, and Regulated Devices now open a compact 5-tier priority stack
  tooltip with a direct offline link to Field Guide Chapter 10.
- **Capability-Gated Curing Jar Temperature Sensor:** Configuring a container
  temperature probe on a Curing Jar subentry now creates a dedicated
  `curing_jar_temperature` HA sensor (with automatic orphan cleanup if removed).

### Changed

- **Pre-v1.0 Clean-Slate Schema & Uniqueness Guards:** Reset config-entry and
  runtime storage schemas to canonical `v1.1`, removed pre-v1.0 migration chains
  and dual legacy keys (`tent_camera`, `humidifier_power_sensor`,
  `dehumidifier_power_sensor`, flat actuator fallbacks, duplicated
  `last_run_summary` / `current_run_name`), nested persisted counters under
  `counters` and archived run metadata under `metadata`, consolidated photo and
  timelapse fields to plural-only (`snapshot_paths`, `image_urls`,
  `timelapse_paths`) across storage, services, WebSocket payloads, and
  `grow-report.v1.schema.json` (with tighter numeric bounds and required daily
  stat dates), unified Markdown export responses on `content`, simplified
  `kraut_control.analyze_growbox` (and the `ai_grow_check` blueprint) to
  canonical `include_sections`, added live WebSocket push (`subscribe_phase_tip`)
  to the Phase Tip card and a visual config form to the Grow Journal card,
  removed the legacy curing burp-note regex scraper, pruned 28 unused WebSocket
  payload fields, streamlined Growbox Options to its 4 configuration steps (run
  lifecycle lives in the Run card and service actions), raised translated
  `ServiceValidationError`s on invalid select options, added cross-flow
  actuator uniqueness validation across ConfigFlow, subentries, and entity
  rebind repairs (while permitting reversible split-AC `climate.*` dual-use),
  and removed pre-v1.0 dead prototypes, compatibility shims, unused re-exports,
  and 45 orphaned i18n keys (while fixing Settings Hub ventilation recovery
  enum labels for `heat_recovery` / `enthalpy` and making offline Field Guide
  fallback phases symmetric across all 8 phases), modularized the pure
  control engine (splitting climate planning, lighting, counters, power faults,
  energy forecasting, Lung-Room reconciliation, and shared cycle/timer
  primitives, and nesting persisted `climate_loop`, `energy`, and
  `action_hints` sub-models under `counters`), and modularized the backend
  runtime (`settings_catalog/` as single source of truth for entity/flow/hub
  bounds, defaults, steps, and display metadata, `entity_cleanup.py`,
  thematic `services/` modules, `coordinator/run_actions.py` with per-tick
  read-model memoization and centralized in-place entry updates,
  `adapters/discovery.py` + composed `RoomVentilationAdapter` / unified
  `AcInfinityUisAdapter`, and domain packages for `persistence/codec/`,
  `runs/export/`, `advisors/{setup,ai}/`, `frontend/schemas/`, and
  `frontend/widgets/settings/`), and streamlined the frontend & i18n
  architecture (split per-card generated i18n modules eliminating the 92 KB
  monolith chunk, dropped redundant static `"labels"` from all 11 WebSocket
  widget payloads, deep-froze `i18n.py` catalogs, added atomic `--check` /
  HTML-comment / `svg`-template minification to `frontend/build.mjs`, added
  `getConfigForm()` across all 14 cards, introduced shared native `<dialog>`
  lightbox, status-chip, media-loader, and Field Guide UI primitives, and
  decomposed oversized card modules).
- **Smarter Climate, Transition & Multi-Tent Control:**
  - **Unified exhaust authority & hysteresis:** Eliminated exhaust dead zones
    and limit-cycling near Lung-Room temperature, added manual-hold awareness,
    latched tent and Lung-Room appliances with cycle protection to prevent
    short-cycling, and added gain-aware dynamic Lung-Room pre-cooling when tent
    exhaust is saturated.
  - **Smooth day/night transitions & conflict balancing:** Added 45-minute
    band interpolation, learned lamp warm-up heating holds, psychrometric
    pre-dark purges, automatic `P3` Temperature × Humidity conflict balancing
    (with calm status chips), warm-intake passive heating, in-band VPD thermal
    headroom, smarter multi-tent Lung-Room arbitration, gentler `60/60` drying
    equilibrium checks, a `10`-day default `Drying` phase-plan duration
    (matching the `10–14` day `60/60` drying target), and a low-RH warning
    (`< 55%`) for over-dry curing jars.
- **Clearer Dashboard & Run UX:**
  - Replaced raw `run-001` IDs in UI and exports with readable run display
    names (`run_name` or cultivar + month).
  - Eliminated viewport jumps when switching Climate History metrics/ranges,
    sharpened the mobile Light Cycle cursor, added on-demand ZIP & playable
    timelapses for active runs, renamed quiet-hours toggles to **Quiet-hours
    schedule**, made diverging `Actual → Target` pills state-aware
    (`ramping` / `held` / `fault`), and replaced ALL-CAPS emphasis in Field
    Guide warnings with bold text.
  - Upgraded Grow Journal delete confirmations with keyboard-accessible inline
    confirmation bars and streamlined frontend card loading and shared styling.

### Fixed

- **Sensor Safety & Fail-Safes:** Added a `P1` fail-safe when the canopy
  temperature sensor drops out during lights-on (capping dimmable lights to
  `70%` and holding a safe exhaust floor), isolated stale climate probes
  (`> 60 min`), made outlier rejection and spread detection placement-aware so
  vertical hot/humid strata are never discarded, decoupled RH-only `P1`
  mold/carbon-filter ceilings from temperature-probe availability, ensured
  stratified `high_temp_override` / thermal shutoffs engage exhaust and cooling,
  guarded `NaN`/non-finite inputs in thermal shutoffs, decoupled Lung-Room
  temperature and humidity feasibility when one probe is missing, isolated
  per-axis Lung-Room arbiter priorities so `P1` on one axis never bypasses
  compressor cycle guards or quiet hours on unrelated `P3` axes, aligned
  headline status precedence strictly to `P0`–`P3`, hardened multi-lamp and
  dark-period scheduler guards plus DST-safe `shift_lights_on_time` steps, and
  hardened irrigation `sensor_unavailable`, daily-cap completion jitter, and
  overnight `ΔVWC` watchdog preservation.
- **Nighttime VPD, Climate Transitions & Subsystem Accuracy:** Stopped
  enforcing daytime Leaf-VPD transpiration targets during dark periods (keeping
  `24/7` surface VPD for Drying), prevented PI windup during heat/moisture
  retention, widened the in-tent humidifier exhaust interlock, prevented VPD
  thermal-headroom deadlocks during `Drying` without a heat source (with heater
  hysteresis), activated learned lamp warm-up holds in default sunrise windows,
  gated HRV/ERV summer bypass on room comfort temperature (`>= 22 °C`) with
  consistent cold-outdoor conflict detection, scaled `P3` heat-limited light
  dimming by tick interval and froze dimming/pre-cool offsets across brief
  tending/inspection pauses, latched Lung-Room pre-cooling `no_cooling_benefit`
  until tent temperature drops, froze all closed-loop controller state and
  skipped command-based capacity counting in `Advisor` mode, aligned Lung-Room
  assist reconciliation with the 45-minute transition band, reported the actual
  winning axis growbox in multi-tent Lung-Room arbitration, preserved HRV/ERV
  humidification throttling across brief humidifier off-cycle guards, unified
  command deduplication, added hysteresis to exhaust saturation and pre-dark
  purge low-temp cutoffs, smoothed canopy breeze variation, separated Lung-Room
  vs. tent capacity load accounting, preserved dismissed Action Hints across
  brief door/maintenance/emergency pauses (plus cold-window, monitor-only
  `raise_light`, command-based exhaust coverage, and pre-dark door-hint guards),
  and ignored empty/non-finite samples with order-independent phase-window
  selection in climate series aggregation, made `60/60` drying intervention and
  limit-binding timers decay smoothly instead of resetting on single-tick gaps,
  made the stability score EMA time-constant across variable tick cadences,
  aligned empty-tank wattage settle delays (`90 s`) with `NaN` guards, and made
  Layer-3 irrigation watchdog grace monotonic with sanitized `interval_hours`
  and non-past `next_eligible_interval_utc` scheduling.
- **UI, Subscriptions, Caching, Adapters & DST Accuracy:** Fixed direct-tab Field Guide
  styling and fallback CSS ordering, hardened WebSocket reconnection/backoff,
  `WidgetDataController`/`WsSubscriptionController` loading/push/reset races,
  and modal `Escape` handling, blocked live `/api/camera_proxy/` fetches and
  live camera `more-info` on the **All Growboxes** overview card during guarded
  flowering dark periods (showing the latest stored snapshot or protected
  placeholder instead), fixed missing/broken `kc-*` and `.ac-name-btn` CSS
  classes, `run-card` danger confirmation color overrides, `@container` mobile
  stripping on Camera Card, double card padding, sub-12px font floors,
  `prefers-reduced-motion` rules, WCAG warning-accent contrast, and `>= 24px`
  Action-Hint touch targets, aligned `<kc-priority-badge>` pill and tooltip
  stack colors via CSS tokens with WAI-ARIA `role="region"` rich popovers and
  safe Field Guide deep links, eliminated client-clock-skew countdown bugs,
  expired `"1 min"` ghost timers, and render-time timer side effects (adding
  `visibilitychange` tab-resume syncing), preserved loaded card content on
  transient refresh errors across Light Cycle, Regulated Devices, Phase Tip,
  and Grow Journal (migrating Grow Journal onto `WidgetDataController` with
  proper target-switch resets), suppressed redundant cockpit alert banners on
  Light Cycle and fixed `status-card` alert tooltips, fixed
  `formatCompactDecimal` rounding/`-0` handling and consistent EN/DE
  percent/decimal formatting, made the Climate Chart stratification chip honor
  the active `RH` tab and scoped crosshair `aria-live` to keyboard navigation,
  fixed literal `{day}` text in Run Card trichome logs and added confirmation
  gates for phase-plan reset and shift cancellation, hardened Camera Card
  star-toggle races, error toasts, timestamp-based cooldowns, and media-loader
  error/retry states, hardened Settings Hub cross-growbox export/import races,
  risky bulk-import confirmation, watch-key diffing, Safari blob downloads, and
  Settings Hub menu breadcrumbs (including Step 3 `reconfigure_climate`),
  improved Grow Journal caption-save races, filtered lightbox navigation,
  composer thumbnail loading, and 24-photo picker pagination, fixed Curing burp
  clock-skew timestamps and added a `too_dry` (`< 55%` RH) burp-picker warning,
  added `AbortController` cancellation for Field Guide AI photo uploads and
  analysis, made Field Guide live sensors report `unavailable` honestly with a
  live dark-period snapshot-checkbox guard and real `phase` entity tracking,
  fixed Field Guide locale JSON `?v=` cache-busting across content-hashed
  chunks, fixed AI multi-turn session restore, per-bubble save scope, separate
  photo errors, and new-chat saved banners, upgraded Field Guide handbook and
  glossary search to token matching with a new Diagnostics symptom quick-search,
  fixed morning DLI badge colors, `living_soil` pH (`6.2–6.8`), `physics.ts`
  non-finite guards, `0h` drying calculator sync, and localized AI/upload error
  messages, protected AC Infinity UIS repair takeovers and AI
  `media-source://image/` attachments against flowering dark-period light
  leaks, fixed composite-adapter inner timeouts so safety cutoffs never skip
  relays/speed-0 on hung sub-calls, decoupled scheduled camera snapshot I/O
  from the coordinator tick lock so command dispatch and irrigation cutoffs are
  never delayed, sorted `P0` commands strictly ahead of `P1`, added staleness
  checks for VWC/curing/PPFD/CO₂/outdoor probes, eliminated TOCTOU races and
  live-leak gaps on manual actions, expanded Diagnostics redaction to cover
  journal bodies and snapshot paths, strictly allowlisted AI Grow Check
  statistics (stripping internal entity IDs, sanitizing embedded statistics
  markdown, including journal trichome logs, and blocking unintended follow-up
  camera uploads), unified effective photoperiod resolution across dashboard
  widgets, `ClimateEntity`, and Harvest Readiness (honoring active
  `lights_on_shift` schedules and ignoring night inspection lights), fixed
  ±1 h DST drift in irrigation interval scheduling, hardened shared Lung-Room
  reload handling (in-place runtime updates preventing zombie registrations),
  hardened coordinator unload against in-flight tick races and coalesced
  critical sensor events, fixed dual-use Lung-Room `climate.*` adapters
  (`heat`/`cool`/`dry`), guarded numeric config/feature casts, preserved
  `RoomVentilationAdapter` standby snapshots on call failure (with consistent
  `extract_fan` handling and semantic `allow_full_off`), prevented offline
  optional cameras/weather/curing probes from raising growbox `device_fault`,
  improved cold-boot adapter state/registry fallbacks and `has_dimmable_grow_light`
  detection, removed three phantom `finish_run` fields from `services.yaml`,
  honored HA target `exclude` and `"all"`/`"none"` sentinels in service
  targeting, added `_unrecorded_attributes` on subentry binary sensors and
  config switches, enabled the four automation-backing diagnostic binary sensors
  by default, cleaned up orphaned/empty `device_binding` subentries and snapshot
  cadence on entity rebind/unbind repairs, prevented `"Sensor (2)"` placement
  key collisions, preserved `role_load` and `action_hint_counts` on
  `start_new_run` auto-exports, hardened journal trichome `NaN` parsing,
  archived photo uploads, and upload-bucket/evicted-JPEG cleanup, aligned
  disjoint cultivation vs. drying energy accounting, `finish_run` timer cleanup,
  and archived LTS end timestamps, skipped empty Recorder LTS buckets and made
  text exports atomic, preserved `timelapse_paths` on snapshot note/star edits,
  scoped `settings_catalog` subscriptions and fixed exception-rerun/startup
  races, moved export ZIP staging to `<export_dir>/.tmp` with 256 KB streaming
  and `FileResponse` streaming for snapshots/GIFs, emitted absolute
  `/kraut-control/...` links and `subview: False` for standalone dashboard
  strategies, added cross-field `min <= max` validation in Settings Hub imports,
  aligned single-tent cockpit status alerts with the overview card (and
  `device_bindings` power badges in the Energy section), fixed Settings Hub
  per-device `power_sensor` visibility, always-accessible `auto_export_*`
  controls without cameras, and substrate-specific irrigation pulse defaults,
  normalized `OptionsFlow` scalar option types (`int` vs `float`) and `lux`
  calibration steps via `settings_catalog`, prevented emoji/punctuation Lung
  Room slug collisions, packed 2-column Devices fine-offset tiles side-by-side,
  migrated `climate-chart-card` onto `WidgetDataController` (fixing backoff,
  target reset, self-probe overlay, and redundant meta refreshes), unified
  `actuators-card` and `settings-card` confirmation bars onto
  `ConfirmActionController`, made Curing jar gauges keyboard-accessible
  `<button>` controls, preserved Camera Card metadata when `show_header` is
  off, scoped Field Guide Setup Advisor and Targets tabs accurately across
  multi-tent setups (`entry_id` and per-tent autoflower/AKF/dome references),
  aligned the Field Guide *"Where is each setting?"* finder with Settings Hub
  (with admin + sidebar path gating), eliminated remaining hardcoded language
  branches and non-localized JSON/duration strings, and migrated the canopy
  CO₂ unit from deprecated `CONCENTRATION_PARTS_PER_MILLION` to
  `UnitOfRatio.PARTS_PER_MILLION`.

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

[Unreleased]: https://github.com/manndreas/kraut-control/compare/v0.13.0...HEAD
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
