# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Real-Time WebSocket Push Subscriptions for Reactive Cards (`kraut_control/subscribe_*`):**
  Added coalesced Home Assistant WebSocket push subscription endpoints for
  Regulated Devices (`subscribe_actuator_overview`), Subview Navigation
  (`subscribe_nav_summary`), Grow Journal (`subscribe_journal`), and 24h Light
  Cycle (`subscribe_light_cycle`) powered by a reusable Lit
  `WsSubscriptionController` with automatic `callWS` fallback, delivering
  instant multi-client UI updates without periodic polling.
- **Code-Split Lazy Frontend Bundle, Typed Python↔TS WS Contracts & Modern Dev Toolchain:**
  Migrated `esbuild` to ESM code-splitting (`bundle/kraut-control-strategy.js`
  shrunk from **425 KB** to a **7.5 KB** eager entry shell plus immutable,
  browser-cached `bundle/chunks/` with `cache_headers=True` and Lit CSS/HTML
  template minification), introduced strict `TypedDict` WebSocket payload
  schemas (`frontend/schemas.py`) with automated TypeScript generation
  (`tools/generate_ws_types.py`) and backend contract tests, upgraded frontend
  quality tooling to **Biome** + **Vitest** (V8 coverage gate + real-Chromium
  Vitest Browser Mode via Playwright), consolidated Python tooling onto
  `pyproject.toml` `[dependency-groups]` + `uv.lock` with unified `mypy --strict`
  across code, tests, and tools, added `tools/sync_translations.py` for
  deterministic `translations/en.json` sync & locale parity checks, and
  modularized `KrautControlCoordinator` (`activity`, `dispatch`, `irrigation`)
  and large Lit card actions (`journal/actions.ts`, `field_guide/ai_client.ts`).
- **Home Assistant Activity Attribution on Controlled Devices (`Via KrautControl`):**
  Linked outgoing actuator service calls across tent, irrigation, shared Lung-Room
  (including transient snapshot restores and standby baseline releases), composite
  `SwitchedDimmerAdapter`, and AC Infinity UIS repair flows to a shared Home Assistant
  `Context` fired ahead of `services.async_call`. Full debounced activity entries reuse
  `kraut_control_activity`, while sub-10% continuous fine adjustments and ramp steps
  emit a lightweight `kraut_control_command` context event (omitting growbox
  `entity_id`/`device_id` to keep Growbox Activity cards noise-free), so native
  device Activity cards show **`Via KrautControl · <Name>`** (or **`(Manual)`** /
  **`(Manuell)`** for user-triggered KrautControl actions such as Water Now, Inspection
  Light, Maintenance Pause, and AC Infinity mode takeover) whenever the underlying
  device integration propagates service call contexts.
- **Lung-Room Heat/Enthalpy Recovery Physics (WRG / ERV) & Opt-In Odor Negative Pressure (`W-56`):**
  Added `ventilation_recovery_type` (`none` / `heat_recovery` WRG ~88% heat / `enthalpy`
  ERV ~82% heat & ~58% moisture) to the Lung Room subentry (synced across 1-click room
  sharing and multi-tent `_RoomConfigSignature` conflict detection). The pure psychrometric
  engine computes post-exchanger supply air (`T_eff`, `AH_eff`), allowing dry winter air to
  dehumidify rooms safely without false cold-air lockouts (gating only on deep frost
  `<= -5 °C` or unheated chill) while preventing futile summer cooling boosts without a
  summer bypass. Added opt-in **Odor Negative Pressure** (`+5%` to `+20%` extract surplus
  over supply, default `+10%`, validated to require a separate extract fan, with an explicit
  fireplace/combustion-appliance safety warning) that activates automatically **only in
  Early Flower, Late Flower, and Drying**, dispatches asymmetric supply/extract targets
  through `RoomVentilationAdapter`, and displays `In {supply}% · Out {extract}%` in the
  Regulated Devices composite KWL row.
- **Expanded Screenshot Suite & Offline TinyPNG-Level Compression (`W-58`, `W-59`):**
  Extended `tools/capture_screenshots.py` to capture the new `<tent>-journal` and
  `<tent>-devices` subviews plus the standalone Field Guide `AI Check` tab (`#tab-ai_check`),
  added 100% local offline palette-quantization + lossless PNG optimization (`pngquant` or
  Pillow FASTOCTREE + `oxipng`/`optipng`, shrinking 30 light/dark PNGs by **68%**, from
  3.7 MB down to 1.2 MB), slimmed `README.md` to 5 hero screenshots, and organized extended
  dashboard/setup galleries into `docs/DASHBOARD.md` and `docs/SETUP.md`.
- **Grow Journal UI 2.0 & Two-Level Interactive Grow/Calendar Timeline (`custom:kraut-control-journal-card`):**
  Upgraded the Grow Journal card for wide subviews (`@container >= 680 px`) with
  a collapsed **+ New entry** composer supporting optional backdating on both
  active and archived runs, inline **Edit** and confirmation-protected **Delete**
  for journal entries, a direct **Snapshot now** button (respecting the flowering
  dark-period guard with an explanatory `<kc-tooltip>`), snapshot **Delete**
  controls in both the photo lightbox and timeline rows, an inline **Edit run**
  metadata panel (run name, cultivar, breeder, genetics, plant count, substrate
  note, and dry yield with computed `g/kWh` KPI badge), a two-level interactive
  **Grow Timeline** (color-segmented macro phase bar with photo/note/milestone
  markers, clickable day strip, collapsible monthly calendar, and daily summary
  card with day min/avg/max climate context), a bundled **`MD` · `JSON` · `ZIP`**
  export bar with `This run` / `All runs` scope toggle downloading ZIP archives
  over authenticated `hass.fetchWithAuth`, and visible **Genetics** badges
  (`Photoperiod` / `Autoflower`) in both the Grow Journal and 24h Light Cycle
  cards (`custom:kraut-control-light-cycle-card`).
- **Run Metadata, Genetics Selection, Dry Yield (`g/kWh`) & Journal CRUD Backend (`STORAGE_MINOR_VERSION = 8`):**
  Added structured `RunMetadata` (`run_name`, `cultivar`, `breeder`,
  `genetics_type`, `plant_count`, `substrate_note`, `dry_yield_grams` with
  automatic `g/kWh` yield efficiency in run summaries, `kraut_control/journal`
  WS payloads, and Markdown/JSON exports), a new
  `kraut_control.update_run_metadata` service (editable on both active and
  archived runs while syncing `run_history` and `last_run_summary` and only
  updating `entry.data[genetics_type]` in-place via `suppress_next_reload()`
  for the active run), per-run genetics selection on `start_new_run` /
  OptionsFlow, optional `dry_yield_grams` on `finish_run` / OptionsFlow,
  backdated `add_journal_entry` (with HA Recorder history lookup and Long-Term
  Statistics fallback for > 10 days), `update_journal_entry`,
  `delete_journal_entry`, and `delete_snapshot` (synchronously revoking HTTP
  access, unlinking journal references, deleting the JPEG on disk, and
  refreshing or deleting `timelapse.gif`).
- **Authenticated Streaming ZIP Run Export (`/api/kraut_control/export_zip/<entry_id>/<run_selection>`):**
  Added an authenticated streaming HTTP endpoint that builds a complete run
  archive (`report.md` with relative photo/timelapse links, `report.json`,
  verified `photos/*.jpg`, and existing `timelapse.gif` on disk without
  blocking PIL rendering) in a disk temporary file and streams it in 64 KB
  chunks with deterministic cleanup.
- **4×/Day Camera Snapshots:** Expanded `camera_snapshots_per_day` options to
  `0`, `1`, `2`, and `4` photos per day across both photoperiod-relative
  schedules (DST- and overnight-safe) and `24/0` continuous light schedules.
- **Interactive Climate History Card with Target Bands & Dark-Period Shading (`custom:kraut-control-climate-chart-card`):**
  Added a zero-dependency Lit SVG trend chart card (registered in the Lovelace
  Card Picker and placed in *Canopy & Leaf VPD* directly below the Leaf-VPD
  gauge, replacing the 3 unnamed standard `sensor` sparklines) with metric tabs
  showing live values and target-status dots (`Leaf VPD` | `Temp` | `RH`),
  `6h` / `24h` / `7d` timeframe toggles, green ideal target bands (split into
  day & night bands for Temperature), DST-safe dark-period background shading
  via the new `kraut_control/climate_targets` WebSocket endpoint, a dashed red
  mold / AKF humidity ceiling line, peak-preserving min/max downsampling for
  compressed and uncompressed `history/history_during_period` payloads,
  long-term `recorder/statistics_during_period` (`7d`) with min–max envelope,
  an interactive pointer/touch/keyboard crosshair tooltip, and graceful empty
  or recorder-unavailable states.
- **Kraut-Guide Standalone AI Check Tab & 80-Term Bilingual Glossary:**
  Promoted `✨ AI Check` / `✨ KI-Check` out of the bottom of Diagnostics into
  its own top-level Field Guide tab (with a direct **Ask AI about this
  symptom →** handoff button from Diagnostics that switches tabs and prefills
  the prompt, plus a friendly setup hint when a tent has no AI Task entity),
  and expanded the bilingual growing glossary from 54 to **80 terms** (1:1
  synchronized across `locale/field_guide/{en,de}.json` and
  `docs/guide/{en/glossary.md,de/glossar.md}`) with alphabetical
  `localeCompare` sorting, category filter pills, and hyphen/space/umlaut-tolerant
  search (`Pre-Dark-Purge` matches `Pre-Dark Purge`).
- **Extendable Actuator Pauses & Scope-Isolated Bulk Resume (`set_actuator_exclusion`):**
  Added an optional `extend: true` parameter to `kraut_control.set_actuator_exclusion`
  so users can extend an active timed pause or manual hold (`+30 min`, `+2 h`, `+24 h`,
  or `Until resumed`) relative to `max(now, existing_until)` across both tent and
  shared Lung-Room actuators, alongside a strictly scope-isolated **Resume all**
  action in the Regulated Devices card that resumes only paused/held actuators in
  the active scope without touching maintenance pauses or sibling scopes.
- **Per-Tent Subview Architecture & Reactive Navigation Card (`custom:kraut-control-nav-card`):**
  Split each growbox into a clean 1-screen main tab (`Cockpit`, `Canopy & Leaf VPD`,
  and a balanced `Lighting` / `Airflow` / `Navigation` column) plus two dedicated
  Home Assistant subviews (`<tent>-journal` for wide Grow Journal, Phase Tip,
  Run Lifecycle, Energy & Cost, and Activity; `<tent>-devices` for wide tent-scoped
  Regulated Devices and Fine Offsets) with collision-free path reservation,
  explicit `back_path` navigation, `view: "journal" | "devices"` view-strategy
  support, `section: "energy" | "offsets"` section-strategy support, and a new
  `kraut_control/nav_summary` WebSocket endpoint powering live photo, note,
  active, paused, and fault counters without page reloads.
- **Projected Run Electricity Cost Sensor (`projected_run_electricity_cost`):**
  Added a capability-gated `MONETARY` diagnostic sensor (`state_class = None`)
  estimating total electricity cost for the active run from observed daily
  consumption and genetics-aware remaining phase days (`CURING` = `0` remaining
  days, gated on `>= 24 h` elapsed runtime and positive energy consumption).
- **Multi-Line Controller Status Card (`custom:kraut-control-status-card`):**
  Replaced the single-line truncated status tile in the Cockpit and Overview
  with a sleek custom status card featuring wrapping multi-line status reasons,
  a colored status accent bar, `P0`–`P4` priority tooltips, paused-device
  badges, and an inline **Resume Autopilot** button during pauses or holds.
- **Shared Frontend Design System, Tooltips & Native HA Snackbars:** Added
  shared HA-aligned typography/select/divider-list CSS tokens (`tokens.ts`), a
  Shadow-DOM-local accessible `<kc-tooltip>` component (hover, focus, and mobile
  tap with Escape/outside dismiss), and a native `hass-notification` snackbar
  helper (with auto-dismissing non-HA fallback) for report download, journal
  save, and resume confirmations.

### Changed

- **Kraut-Guide UX Overhaul (`custom:kraut-control-field-guide-card`):**
  Replaced the 2×2 calculator wall with a switchable sub-pill navigator
  (`PPFD ↔ DLI`, `Leaf VPD & Dew Point`, `Night-Spike & Intake`, `EC / PPM & RO Mix`)
  rendering one active calculator at a time in a spacious 2-column layout (controls
  left, crisp chart / visual RO mix bar right, persisted in `sessionStorage`);
  removed the redundant `Live in …` box from the *Targets* tab in favor of subtle
  inline live badges on the active phase row plus a compact 1-line strip for
  supplementary telemetry (dew-point spread, root probes, curing jars); added
  global `tbody tr:hover` row highlighting and raised all remaining tiny Field
  Guide fonts to the HA-native typography scale; upgraded *My Setup* with a clear
  5-color `T0`–`T4` badge palette, uniform `14 × 14 px` inline SVG importance
  icons (replacing uneven `★●◐○—` Unicode prefixes in `locale/{en,de}.json`),
  and removed the duplicate grow-report download bar; and converted Handbook
  chapters and Glossary into calm single-column divider lists.
- **Regulated Devices Card 2.0 (`custom:kraut-control-actuators-card`):**
  Redesigned with a container-query (`@container`) responsive layout (compact
  6-column table at `>= 680 px`, sleek 2-line divider list on mobile with no
  box-in-box borders), role-colored active icons with subtle animated status dots
  (respecting `prefers-reduced-motion`), capability-honest `Actual / Target`
  display (no fake `100% → 30%` on binary smart plugs; arrow highlighted only on
  real divergence; `<kc-tooltip>` on the status column header), visual grouping
  for `>= 2` same-role devices (e.g. `Circulation (2)`), compact `36 × 36 px`
  icon-only Pause/Resume/Extend (`+`) buttons, and a single composite
  `Room ventilation (Supply/Extract)` row (`In 20% · Out 20%`) with separate
  supply/extract WebSocket payload fields ready for upcoming negative-pressure
  ventilation control.
- **Decluttered Main Tabs, Lung Room & Safer Autopilot Controls:** Removed
  redundant growbox-name prefixes from the main Cockpit heading (kept on
  standalone `section: cockpit`), removed duplicate Temp/RH/VPD tiles from the
  main Cockpit, centralized report downloads inside the Grow Journal (removing
  the duplicate download card from Telemetry), replaced the raw dew-point
  heading badge with a context-sensitive leaf dew-point spread (`ΔT`) badge
  dynamically thresholded against `effective_targets.min_dew_point_spread_c`
  (automatically shown in flowering/drying or below threshold, with
  `dew_point_spread` now enabled by default), moved direct hardware toggles and
  `climate.growbox_climate` (framed as `Temporary phase offset`) out of the
  Autopilot main tab into the `Devices & Control` subview, added a read-only
  live grow-light status/wattage chip (`On · 75 W`) to the 24h Light Cycle card,
  cleanly grouped exhaust and circulation tuning controls, and upgraded the Lung
  Room tab to 3 balanced columns with `scope: "lung_room"` Regulated Room
  Devices and no duplicate single-room heading prefix.
- **24-Hour Light Cycle Readability & Ramps:** Replaced shrunken SVG axis and
  clock labels with crisp HTML labels, raised chip and countdown font sizes to
  the shared HA-native scale, enforced a minimum visual width with clearer
  sunrise/sunset gradients and window tooltips, and unified `Pre-Dark Purge`
  spelling across English and German locales.
- **Unified `<select>` Controls, Divider Lists & Concise Status Reasons:**
  Styled all dropdowns across the Grow Journal, Report Download, and Field Guide
  cards with consistent `40 px` touch-friendly `.kc-select` controls, replaced
  nested box-in-box timeline/device borders with subtle divider lists, and
  tightened verbose `status_reason` strings in English and German.

### Fixed

- **Test Stability, CI/CD Parity, Supply-Chain & Quality Scale Re-Audit (`R16` Review):**
  - Eliminated a parallel-xdist race condition in `test_ws_contracts.py` by
    awaiting `hass.async_block_till_done(wait_background_tasks=True)` after
    `@websocket_api.async_response` handlers, replaced tight fixed
    `asyncio.sleep(0.08)` waits in `test_ws_subscriptions.py` with
    condition-based polling, and replaced fixed `setTimeout` delays in
    real-Chromium Playwright tests (`frontend/tests/browser/cards.browser.test.ts`)
    with `waitForShadow(...)`.
  - Added an end-to-end integration test in `test_coordinator.py` verifying
    multi-tent shared Lung-Room arbitration with active tent and room manual
    overrides surviving a live `ConfigEntry` reload cleanly.
  - Added `--check` mode to `tools/generate_ws_types.py`, aligned `Makefile`
    `check` / `js-check` / `i18n-check` with CI (non-mutating sync checks plus
    `tools.simulate_climate`), moved generated-file sync checks ahead of
    lint/typecheck/build in `.github/workflows/ci.yml`, sourced CI's `ruff`
    version directly from `pyproject.toml`, switched JS syntax checks to
    NUL-delimited `git ls-files -z`, added real-Chromium Playwright browser
    tests (`frontend-browser`) and a 24h `simulate_climate` smoke check to CI
    and `ci-gate`, added `npm` updates to `.github/dependabot.yml`, and
    hardened `.github/workflows/release.yml` archive exclusions.
  - Tightened `mypy` overrides on `tests.*` in `pyproject.toml` (re-enabling
    `disallow_untyped_defs` and `warn_unused_ignores`) and removed 12 obsolete
    `# type: ignore` comments across 5 test modules.
  - Re-audited and updated `docs/dev/INTEGRATION_QUALITY_SCALE.md` (13 service
    actions, 6 conditions, 120 Syrupy snapshots, unified `mypy --strict` + TS
    `strict` + WS push subscriptions + Chromium browser tests),
    `docs/dev/DEVELOPER.md` (15 screenshot views / 30 PNGs), and `AGENTS.md`.
- **i18n Parity, Centralized Frontend Card i18n (`XB-04`), Hassfest Compliance & Docs Sync (`R15` Review):**
  - Removed Hassfest-forbidden quotes around `{hvac_mode}` in
    `exceptions.invalid_hvac_mode.message` (`strings.json` and
    `translations/{en,de}.json`).
  - Corrected outdated `P0`–`P4` priority tooltip descriptions on
    `<kraut-control-status-card>` to match the actual engine safety hierarchy
    (`P0` life/flood/over-temp safety, `P1` flowering dark guard & mold/thermal
    dimming, `P2` equipment/filter/AKF protection, `P3` agronomic optimization,
    `P4` comfort & energy).
  - Centralized frontend card localization (`XB-04`): extended
    `tools/sync_translations.py` to generate tree-shakeable, typed per-card
    catalogs (`frontend/src/generated/card_i18n.ts`) from `locale/*.json` and
    migrated all Lit cards (`status-card`, `report_download`, `phase-tip-card`,
    `nav-card`, `actuators-card`, `climate-chart-card`, `light-cycle-card`,
    `journal-card`, and `field_guide/live.ts`) onto `tCard()` /
    `resolveCardLabels()`, eliminating duplicated bilingual tables, inline
    `isDe ? ... : ...` ternaries, and stale English fallback strings while
    keeping the eager entry shell at `8.4 KB`.
  - Extended `tools/sync_translations.py` to validate list lengths and
    format-specifier placeholders, `locale/field_guide/*.json` parity,
    Hassfest quoted-placeholder rules, Kraut terminology, and `card_i18n.ts`
    freshness, and made `i18n.t_section()` return a defensive deep copy so
    callers cannot mutate global locale caches.
  - Cleaned up 15 unused locale keys across `locale/{en,de}.json` and
    `locale/field_guide/{en,de}.json`, and unified German terminology
    (`Advisor`, `Lung Room`, `Tageslichtintegral (DLI)`).
  - Synced user documentation (`docs/{CONTROLS,DASHBOARD,AUTOMATION_EXAMPLES,DIAGNOSTICS,SETUP}.md`)
    with current entities (`projected_run_electricity_cost`), service parameters,
    all 6 automation conditions (`drying_equilibrium_ready`), all 9 standalone
    cards, code-split WS push architecture, and diagnostics redaction; aligned
    Field Guide Chapter 10 (EN & DE) worked psychrometric examples with the
    exact Alduchov & Eskridge (1996) engine outputs and updated the glossary
    count in `docs/guide/{en,de}/README.md` from `54` to `80`.
- **Field Guide Card, Markdown XSS, Image Resize, AI Client, Physics & SVG Parity (`R14` Review):**
  - Closed a NUL-sentinel injection and two-pass token expansion XSS bypass in
    `renderSafeMarkdownHtml()` (`frontend/src/field_guide/markdown.ts`) by
    stripping NUL bytes before tokenization, blocking ASCII control characters
    in `SAFE_URL_RE` (preventing inline code spans inside URLs), and restoring
    link and code tokens in separate single passes without nesting.
  - Hardened client-side AI photo preparation (`frontend/src/field_guide/image_resize.ts`):
    decoded via `URL.createObjectURL` with guaranteed `URL.revokeObjectURL` and
    canvas backing-store release (`canvas.width = canvas.height = 0`) when 2D
    canvas is available, enforced the 2 MB upload cap on re-encoded JPEG output
    with automatic lower-quality retry (`0.68`), blocked `image/svg+xml`
    immediately, and restricted fallback payloads to backend-accepted JPEG, PNG,
    and WebP MIME types.
  - Hardened `<kraut-control-field-guide-card>` and `runGrowboxAiAnalysis()`
    lifecycle and concurrency: added `connectedCallback()` /
    `disconnectedCallback()` cleanup and reconnect hydration recovery, guarded
    `_ensureLocale()` callbacks and `_addAiPhotos()` against disconnects,
    language switches, and concurrent `ai.busy` runs, and added a bounded WS
    timeout (`120 s` default) with `clearTimeout` cleanup to prevent stuck
    AI analysis spinners.
  - Aligned Field Guide psychrometric & target edge cases with the Python
    engine: matched `clampRhPct` (`[1, 100]%`, `NaN -> 1`) across
    `absHumidityGm3`/`calcMetrics`, guarded `hours <= 0` and negative mix
    volumes in `physics.ts`, clamped restored `sessionStorage` slider values and
    validated persisted AI results, prioritized live day/night `leafOffset`
    when `is_lights_on` transitions relative to the initial snapshot in
    `live.ts`, and computed offline Autoflower PPFD targets dynamically from
    `autoflower_hours_on` in `targets.ts`.
  - Synchronized `tools/generate_guide_svgs.mjs` with `physics.ts`
    (Alduchov-Eskridge Magnus `svpKpa`) and `FALLBACK_PHASES` /
    `FALLBACK_SUBSTRATES` (Ch. 01 phase bands, Ch. 03 VPD map, Ch. 04 substrate
    VWC corridors, Ch. 05 Coco pH `5.6–6.2`) and regenerated the 12 handbook
    SVG diagrams under `docs/images/guide/`.
  - Upgraded Field Guide CSS, responsiveness, and A11y: added `display: block;
    box-sizing: border-box; container-type: inline-size` on `ha-card`, switched
    `.calc-split` and `.live-grid` breakpoints to `@container` queries, fixed
    the unstyled locale-error retry button (`.pill-btn` -> `.mini-btn`), removed
    unused style imports/rules (`KC_DIVIDER_LIST_STYLES`, `KC_ALERT_STYLES`,
    `.ai-pre`), added `prefers-reduced-motion` support, `aria-label` on
    `role="tablist"`, `aria-pressed` on AI prompt chips, `Escape`-to-close on
    the AI sources `<details>` dropdown, `24 × 24 px` photo-remove buttons,
    unique DLI SVG `clipPath` IDs, `symptomId` sanitization, and a new
    real-Chromium browser test for `<kraut-control-field-guide-card>`.
- **Grow Journal Card, Media Loader, Timeline & Tooltip Overflow Hardening (`R13` Review):**
  - Reconciled `<kraut-control-journal-card>` UI state against live push updates
    and run switches: automatically cleared orphaned day/phase filters (fixing
    empty-timeline lockouts when a selected day's last entry is deleted),
    re-indexed or closed the photo lightbox when `snapshots` change remotely,
    cleared stale inline-edit/delete-confirmation states, and reset composer
    drafts and open lightboxes on both user- and server-initiated run switches.
  - Hardened push/mutation lifecycles in `<kraut-control-journal-card>`: awaited
    `_wsSub.refresh()` after CRUD mutations without firing duplicate `callWS`
    requests on run switches (normalizing the active run subscription key so
    editing on the active run refreshes in place without resubscribing), guarded
    in-flight mutations against run switches or disconnects so stale completions
    never reload an old run, and tore down push subscriptions, fetches, and
    cached media on `hass = null` and `disconnectedCallback()`.
  - Hardened `JournalMediaLoader` (`frontend/src/journal/media_loader.ts`):
    guarded `_inFlightPaths.delete(path)` by media generation to prevent
    duplicate concurrent downloads across teardowns, added per-generation
    `AbortController` cancellation for `fetchWithAuth`, cleaned up and LRU-capped
    `auth/sign_path` fallback URLs alongside Blob URLs on teardown, and pruned
    removed DOM paths from `_visiblePaths` on re-observation.
  - Hardened numeric run-metadata parsing (`saveRunMetadataService`: decimal
    comma normalization, `Number.isFinite` fallback, `[0, 500]` / `[0, 10000]`
    clamping), strict local/rollover-safe date parsing (`datetimeLocalToIso`),
    memoized `buildMacroTimeline()` on payload identity with `NaN`-safe phase
    sorting and explicit backend `run_day` preference, extracted
    `frontend/src/journal/render_items.ts` (~336 LOC) from `journal-card.ts`,
    and added full keyboard focus trapping (`Tab`/`Shift+Tab`), two-stage
    `Escape` (dismiss delete confirm first), modifier-key guards (`Alt`/`Ctrl`/
    `Meta` + arrows), and detached-trigger focus fallback in the lightbox.
  - Fixed HTML5/A11y/CSS issues discovered in review and real-Chromium testing:
    added `display: block; box-sizing: border-box` on `ha-card` (enabling
    `@container (min-width: 680px)` before custom-element upgrade) and
    `display: none` on closed `<kc-tooltip>` bubbles (eliminating `+115 px`
    invisible horizontal card overflow on right-aligned tooltips), replaced
    `<div>` inside `<button class="jr-thumb-card">` with `<span>`, completed
    inline-edit ARIA/label wiring and localized alert-dismiss labels, removed
    unused `KC_DIVIDER_LIST_STYLES`, added `prefers-reduced-motion` and 24 px
    touch hit targets on timeline markers, and expanded real-Chromium layout
    and lightbox focus-trap verification in `cards.browser.test.ts`.
- **Interactive Cockpit Widgets Hardening — Actuators, Climate Chart & 24h Light Cycle (`R12` Review):**
  - Fixed `<kraut-control-climate-chart-card>` periodic 5-minute refresh to skip
    hidden tabs (`document.hidden`), refresh `climate_targets` metadata together
    with series history so dark-period shading and night temperature bands stay
    accurate during long-running dashboard sessions (plus seamless tail extension
    in `resolveDarkIntervals`), align pointer scrubbing with the effective plot
    window end, and cancel in-flight meta/series requests on disconnect.
  - Eliminated the cross-metric data flash in `<kraut-control-climate-chart-card>`
    by clearing the stale series on metric/range switches before awaiting the new
    response, computed Y-axis tick decimals dynamically (`resolveYTickDecimals`)
    so `0.25` VPD and `2.5` °C steps display exact labels instead of rounded
    integers, cleared keyboard tooltips on `blur`, switched axis/tooltip clocks
    to `hourCycle: "h23"` (no `"24:00"` midnight), deduplicated statistic
    timestamps, guarded `splitLightAndDarkSegments` against overlapping dark
    intervals, and suppressed the misleading empty-history box on series errors.
  - Hardened `<kraut-control-actuators-card>` push/action lifecycles: awaited
    `_wsSub.refresh()` on Pause/Resume/Extend so `_busyIds` remains locked until
    fresh state arrives, eliminated duplicate fallback `callWS` calls from the
    30 s timer and skipped idle `_nowMs` re-renders when no timers are active,
    mutually locked single-device actions and scope-isolated **Resume all**,
    closed open duration menus on `Escape` and reconciled them on remote state
    changes, and fixed the `@container (min-width: 680px)` desktop grid track
    minimums (`620px <= 680px`, zero horizontal overflow verified in real
    Chromium) and `.ac-ctrl-pill` `>= 12px` typography floor.
  - Fixed `<kraut-control-light-cycle-card>` transition-boundary refresh in push
    mode (now invokes `_wsSub.refresh()` with a 60 s cooldown and `document.hidden`
    guard), added `hass = null` push teardown and `disconnectedCallback()` fetch
    cancellation across Actuators and Light Cycle cards, expanded fallback watch
    keys (`brightness`, `humidity`, `current_position`, `preset_mode`), aligned
    the HTML live clock label to `nowX / 600`, sanitized SVG `clipPath` IDs,
    localized pre-load placeholders (EN/DE), and fixed ARIA/HTML semantics
    (removed invalid `role="row"`, replaced `<div>` inside `<button>`, added
    `role="alert"`, `role="status"`, and `aria-label`s) with new Playwright
    Chromium layout tests for Actuators and 24h Light Cycle cards.
- **Frontend Core, Code-Splitting, `WsSubscriptionController`, Nav, Status & Report Download Hardening (`R11` Review):**
  - Hardened `WsSubscriptionController` (`frontend/src/controllers/ws_subscription.ts`)
    to track the active `hass.connection` reference (re-subscribing automatically
    after Home Assistant WebSocket reconnects), guard in-flight subscriptions
    against cancellation by rapid `hass` updates (preventing livelock), and apply
    a 15 s retry cooldown after fallback `callWS` responses to prevent WS storms.
  - Hardened lazy card wrappers (`frontend/src/cards/lazy_wrappers.ts`) with a
    `disconnectedCallback()` generation guard so unmounting before a chunk
    resolves never mounts a zombie card or leaks WS subscriptions, plus a 15 s
    error backoff, `role="alert"`, and a clickable **Retry** button on chunk load
    failures.
  - Replaced the flat Lit template scanner in `frontend/build.mjs`
    (`minifyLitTemplates`) with a recursive comment/string/regex-aware lexer that
    safely minifies nested ``html`...` `` / ``css`...` `` templates while
    preserving CSS quoted strings, `url(...)` payloads, `calc()` spacing, and
    `<pre>` / `<textarea>` whitespace, backed by dedicated unit tests.
  - Fixed `<kraut-control-status-card>` and `<kc-tooltip>` accessibility and
    layout: moved `.st-meta-badges` / `<kc-tooltip>` outside the interactive
    `role="button"` wrapper so keyboard `Enter`/`Space` never triggers
    `hass-more-info`, added `excluded_actuator_names` to `_syncStateSignature()`,
    localized error dismiss `aria-label`s (EN/DE), clamped `<kc-tooltip>`
    horizontally within the viewport via `left: calc(50% + var(--kc-tip-shift))`
    (verified in real Chromium), and cleaned up global tooltip listeners when
    `text` is cleared while open.
  - Fixed `<kraut-control-nav-card>` hover styling (`var(--kc-hover-bg)` instead
    of undefined `--kc-surface-hover`), tore down active push subscriptions on
    `hass = null`, invalidated pending fetches on disconnect, and collapsed
    protocol-relative `//...` paths in `resolveNavigationPath` to avoid
    `history.pushState` `SecurityError`s.
  - Hardened `frontend/src/report_download.ts`: sanitized `Content-Disposition`
    filenames (basename, control-char, and leading-dot stripping), moved
    temporary `<a>` cleanup into `finally`, extended ZIP `URL.revokeObjectURL`
    delay to 30 s for Safari/iOS WebView handoff, returned UTF-8 byte counts from
    `downloadGrowReport`, localized dismiss `aria-label`s, and cancelled pending
    hydration on disconnect.
  - Added disconnect / `hass = null` guards, German fallback copy, and empty-list
    suppression to `<kraut-control-phase-tip-card>`, unified `resolveCardLangKey`
    with `isGermanLang` in `cards/shared.ts`, and guarded `showToast` against
    non-finite `durationMs` values.
- **Python Dashboard Generator, Cockpit Widgets, WS Schemas & Push Subscriptions Hardening (`R10` Review — Milestone 3):**
  - Fixed `kraut_control/subscribe_journal` (`frontend/subscriptions.py`) to check
    `active_timelapse_exists` on disk via executor just like the one-shot
    `kraut_control/journal` handler, with an async coalesced subscription helper
    (`_AsyncWidgetSubscription`) that safely cancels in-flight tasks on
    disconnect and re-runs coalesced pushes when signals arrive mid-build.
  - Hardened WebSocket push-subscription lifecycle and protocol compliance:
    notified frontend subscribers on config entry setup, unload, and removal
    (`__init__.py`), reset stale `target_entry_id` pins when an entry unloads or
    is recreated with a new ID, switched initial subscription framing to the
    canonical Home Assistant Core order (`subscriptions[msg_id]` → `send_result`
    → initial `event_message`), caught transient build/send errors inside flush
    callbacks, and normalized optional string parameters consistently across all
    `subscribe_*` handlers.
  - Fixed `frontend/widgets/light_cycle.py` to recognize composite
    `SwitchedDimmerAdapter` grow lights as dimmable (preserving sunrise/sunset
    ramps), reflect latched `thermal_shutoff_latched`, and suppress
    `inspection_light_active` during guarded dark periods.
  - Aligned `frontend/schemas.py`, regenerated `frontend/src/generated/ws_types.ts`,
    and wired `AiUploadPhotoPayload` into `frontend/src/field_guide/ai_client.ts`
    (`media_content_type` + `bytes`, `TentContext.substrates`,
    `SetupAdvisorReport.active_phase`, `SetupRecommendationItem.observed_pct`),
    backed by recursive nested `TypedDict` contract tests in
    `test_ws_contracts.py`.
  - Closed cross-cutting item `XB-03` in `frontend/widgets/{actuators,nav}.py`
    and `adapters/composite.py`: detected AC Infinity UIS `mode_conflict` and
    formatted UIS step readouts (`Level X (Y%)`) on `SwitchedDimmerAdapter`
    grow lights wrapping an inner UIS dimmer, and exposed all
    `watched_entity_ids` in `nav_summary`.
  - Fixed shared Lung-Room operating-mode truthfulness (`widgets/actuators.py`
    & `dashboard/lung_rooms_view.py`): derived `scope="lung_room"` device
    control states from `room_arbitration.all_standby` and anchored multi-tent
    Lung-Room views on an active `AUTOPILOT` member so Standby siblings do not
    mask active room regulation.
  - Updated `_build_field_guide_tip_section` (`dashboard/sections_run.py`) to
    read live `coord.effective_targets()` and replaced raw `float(...)` option
    casts and unguarded attribute reads with `safe_float` / `math.isfinite` /
    non-`bool` checks across `sections_run.py`, `widgets/journal.py`, and
    `widgets/actuators.py`.
  - Fixed `_build_lung_room_section` to return `strategy_growbox_not_found` for
    explicit unknown `growbox` names, packed single Lung-Room sparklines,
    partial Multi-Tent overview climate tiles, and curing jar tiles cleanly to
    the 12-column grid, enabled `_scoped_entity_registry_cache()` in
    `build_view_config` and `build_section_config`, and excluded disabled entries
    consistently in `dashboard/common.py`.
- **AI Grow Check, Setup Advisor & Field Guide Backend Hardening (`R9` Review):**
  - Closed section opt-out privacy leaks in `kraut_control.analyze_growbox`
    statistics reports (`_async_build_ai_statistics_markdown`), stripping
    `yield_grams_per_kwh` and `run_energy` when `energy` is unchecked,
    `lung_room_temperature`/`lung_room_humidity` when `lung_room` is unchecked,
    and `soil_moisture_*` when `irrigation` is unchecked.
  - Hardened AI Grow Check prompts (`ai_advisor.py`) against delimiter breakout
    by neutralizing `<user_question>`/`<journal_notes>` tags inside untrusted
    focus/journal blocks (while preserving normal `<`/`>` climate comparisons)
    and normalizing multiline/backtick user labels, added `max_completion_tokens`
    detection, fixed non-numeric/negative standalone power sensors reporting
    `0.0 W` instead of `n/a`, preserved archived current-run journal entries
    during `DRYING`/`CURING`, and extended `_resolve_ai_attachments` to block
    tent camera attachments immediately in `OperatingMode.STANDBY` or active
    `thermal_shutoff_latched`.
  - Fixed `setup_advisor.py` crashes on `supported_features: None` / malformed
    numeric entity attributes, added cold-boot `EntityRegistry` capability
    fallbacks (`hvac_modes`, `supported_features`, `supported_color_modes`),
    stopped recommending `upgrade_dimmable_light` during dark `DRYING`/`CURING`
    phases, prevented contradictory `"Not needed for your room ✓"` (`room_ok`)
    badges on `cooling`/`lung_room` during active thermal or climate bottlenecks,
    clamped unmet-demand percentages to finite `0–100%` with `observed > 0`
    warmup gating, and detected split-KWL `CONF_ROOM_EXTRACT_FAN`, shading
    covers, Grow-Light UIS controller guards, and irrigation pump power sensors.
  - Fixed `build_phase_tip_response` in `frontend/dashboard/guide_context.py`
    to evaluate live `coordinator.effective_targets()` even before the first
    tick or immediately after offset/recipe changes, hardened all numeric option
    and subentry coercions with `safe_float` (including `coordinator/config.py`,
    `telemetry.py`, and `run_lifecycle.py`), reported VPD deviations when only
    one side is `None`, deduplicated `DOCS_GUIDE_BASE_URL` from `const.py`, and
    normalized multiline names in Setup Advisor and Phase Tip Markdown.
- **Run Lifecycle, Grow Journal, Camera Snapshots & Export Security Hardening (`R8` Review):**
  - Validated `snapshot_path` in `kraut_control.update_journal_entry` strictly
    against the target run's persisted snapshots (blocking cross-growbox HTTP
    whitelist injection, path traversal, and Markdown link injection while
    keeping unlinking via `""`/`None` intact).
  - Fixed post-harvest (`DRYING`/`CURING`) Grow Journal & Snapshot CRUD when
    targeting the already-archived `run_id`: `locate_journal_entry`,
    `_delete_snapshot_from_state`, and backdated `add_journal_entry` now fall
    through to the matching archived run instead of failing against the reset
    post-harvest counters/lists, and `coordinator.async_update_run_metadata`
    computes `yield_grams_per_kwh` against the archived run's
    `total_energy_kwh` rather than the reset drying energy counter.
  - Preserved post-harvest `current_run_snapshots` and chronologically sorted
    merged `journal` entries across `enrich_latest_run_with_drying`,
    `apply_finish_run`, and `apply_start_new_run`, and deduplicated
    `run_selection="all"` exports during `DRYING`/`CURING` (folding unmerged
    post-harvest media into the archived run export copy).
  - Blocked scheduled camera snapshots during `OperatingMode.STANDBY`, active
    `thermal_shutoff_latched`, and `P0` emergency cutoffs, serialized manual
    `async_capture_snapshot` writes under `coordinator.tick_lock` with
    immediate listener notifications, eliminated the lost-update race in
    `async_update_journal_entry` by merging updates onto fresh state under the
    lock, and cleaned up orphaned snapshot JPEGs when a run advances mid-capture.
  - Hardened snapshot/timelapse disk I/O and HTTP endpoints: enforced a 20 MiB
    camera payload cap, deterministic Pillow image cleanup, `snapshots_root`
    containment, symlink rejection, atomic exclusive JPEG writes (`open("xb")`),
    atomic timelapse GIF writes (tempfile + `os.replace`), stale timelapse
    cleanup after growbox rename, zero-read HTTP `304 Not Modified` responses
    with RFC 9110 weak/multi-ETag matching in `KrautControlSnapshotView`, and
    `asyncio.shield`-backed cancellation cleanup, `asyncio.Semaphore(2)` build
    throttling, and vanished-file tolerance in `KrautControlExportZipView`.
  - Added `math.isfinite` and non-`bool` guards across run metadata cleaners,
    Recorder backfill pickers, and Long-Term Statistics queries, wrapped
    export timelapse generation in a non-fatal warning handler, enforced
    `export_dir` containment in `_write_unique_text_file`, escaped Setup Advisor
    Markdown cells and multiline headings, and disambiguated duplicate
    irrigation zone names in export metrics.

- **Services, Repairs, Blueprints, Logbook, Diagnostics & System Health Hardening (`R7` Review — Milestone 2):**
  - Hardened `IrrigationLockoutRepairFlow` to catch `ServiceValidationError`
    from `async_clear_zone_lockout` and render a localized form error
    (`lockout_condition_active`) instead of crashing when a leak or
    empty-reservoir sensor is still active, and aligned the unloaded fallback
    to enforce the same live leak/reservoir guard and reset
    `daily_runtime_seconds` when clearing `LOCKED_DAILY_CAP`.
  - Fixed `blueprints/automation/kraut_control/ai_grow_check.yaml` Jinja2
    default filters (`default('', true)`) so cleared (`null`/`None`)
    `ai_task_entity` or `custom_focus` blueprint inputs no longer serialize as
    literal `"None"` (causing `analyze_growbox` validation failures or
    polluted AI prompts), and trimmed template whitespace in
    `critical_safety_alerts.yaml`.
  - Extended `sync_coordinator_repairs` (`XB-03`) to detect AC Infinity UIS
    autonomous mode conflicts on grow lights wrapped in
    `SwitchedDimmerAdapter`, hardened `AcInfinityConflictRepairFlow` so missing
    `mode_entity_id`, unavailable `select.select_option`, `TimeoutError`, or
    `ServiceNotFound` surface `mode_switch_failed` instead of silently closing
    the repair, and hardened `RebindMissingEntityRepairFlow` (fixed latent
    `KeyError` in `_resolve_allowed_domains`, added server-side
    domain/entity/self-replacement validation `invalid_replacement_entity`,
    protected sibling required Lung-Room sensors on unbind, and cleared
    sibling `missing_entity_*` issues during shared-room sync).
  - Redacted `payload["runtime"]` in `diagnostics.py` (adding `export_path`,
    `notes`, and journal `text` to `TO_REDACT` so absolute server paths and
    private grower notes never leak in shared diagnostics bundles) and made
    `_json_safe` resilient to sets/frozensets and non-finite floats.
  - Hardened `services.py` schemas and handlers: rejected boolean values in
    integer/float fields (`phase_day`, `plant_count`, `dry_yield_grams`,
    `duration_minutes`), enforced `ai_task.*` domain validation both in the
    schema and on stored options (`invalid_ai_task_entity`), used
    `dark_period_snapshot_blocked` for non-flowering dark-period camera
    attachments in `analyze_growbox`, and returned the lock-consistent
    `resolved_run_id` directly from `async_add_journal_entry`.
  - Prevented Logbook Activity-card spam during continuous `P1` slewing
    (such as `thermal_light_dimming` ±2 %/tick) by keeping `P0`, on/off edges,
    and every `reason_key` entry immediate while applying the 10 % delta
    threshold to repeated same-reason `P1` adjustments.
  - Included growbox `P0` emergencies (`emergency_leak_lockout`,
    `emergency_thermal_cutoff`) in `system_health.py` `active_safety_lockouts`
    and added `drying_equilibrium_ready` (`DryingEquilibriumCondition`) to
    `condition.py` / `conditions.yaml` for trigger/condition parity.
- **Home Assistant Entity Platforms, Safety Guards & Recorder Hygiene (`R6` Review):**
  - Enforced strict user-action safety guards across coordinator buttons:
    refused `Water Now` in read-only `Advisor` mode, unknown zones, latched
    lockouts, or active leak/empty-reservoir signals with translated
    `ServiceValidationError`s (`advisor_mode_irrigation_blocked`,
    `irrigation_zone_not_found`, `irrigation_zone_locked_blocked`), refused
    `reset_irrigation_lockout` while the underlying leak or empty-reservoir
    sensor is still active (`irrigation_lockout_condition_active`), refused
    `inspection_light` and `maintenance_pause` during active `P0` emergencies
    (`emergency_lockout_action_blocked`, plus pure-engine Standby leak guard),
    and refused `maintenance_pause` outside `Autopilot`
    (`maintenance_pause_requires_autopilot`).
  - Added `_unrecorded_attributes = frozenset({MATCH_ALL})` to
    `KrautControlSensor`, `KrautControlRunCostSensor`,
    `KrautControlProjectedRunCostSensor`, and `KrautControlBinarySensor` to
    prevent Recorder database bloat from volatile live attributes (e.g.
    `stability_score` penalties, `controller_status` diagnostics, and
    `projected_run_electricity_cost` estimates) while preserving live UI/WS
    attributes.
  - Fixed Home Assistant Long-Term Statistics reset spikes by switching
    `daily_light_integral` and `irrigation_daily_runtime` to
    `SensorStateClass.TOTAL_INCREASING` and exposing `last_reset`
    (`run_started_at`) on `run_energy` and `run_electricity_cost`.
  - Gated `min_exhaust_speed`/`max_exhaust_speed` on variable-speed exhaust
    fans (`has_variable_exhaust_fan`), hardened `fan_variable_speed_status`
    against `supported_features: None` with cold-boot `entity_registry`
    fallback, expanded orphan cleanup to `cleanup_orphaned_capability_entities`
    across growbox, Lung-Room, and irrigation capabilities, and passed
    `subentry_model="Coupled Lung Room"` in `KrautControlLungRoomNumber` and
    `KrautControlLungRoomSwitch` so the Device Registry model is preserved.
  - Made `maintenance_pause_ends_at`, `inspection_light_active`, DST-aware
    `_next_light_transition_attributes`, and problem binary sensors honest
    (clearing expired timers immediately and reporting `unknown` instead of
    `off` when source sensors are offline), hardened `ClimateEntity`
    (`==` HVAC-mode check, finite/ordered temperature validation, `P0` and
    `pre_dark_purge` `HVACAction` mappings), and protected
    `KrautControlLifetimeEnergySensor`, cost sensors, and number entities
    against `None`/`NaN`/`inf`/corrupt stored values.
- **Config/Options/Subentry Flows, Persistent Store & Migration Hardening (`R5` Review):**
  - Routed live `ConfigFlow` reconfigure state mutations through a new
    `_tick_lock`-serialized `KrautControlCoordinator.async_sync_reconfigured_state`
    method, cleared active `inspection_light_until` on reconfigure phase
    changes, added defensive enum/int parsing for corrupt `entry.data`, and set
    explicit `last_step=False`/`True` flags across the 3-step setup and
    reconfigure flow.
  - Prevented silent cross-tent Lung-Room name collisions on new-room creation
    and reconfigure renames (`name_already_exists` while still allowing
    shared-room sibling renames), stripped stale `standby_baseline_preset` /
    `standby_baseline_fan_pct` keys when switching to `release_only` or
    removing the ventilation entity, and neutralized non-baseline standby
    fields in `_RoomConfigSignature` to eliminate false
    `lung_room_config_mismatch` warnings.
  - Fixed Lung-Room negative-pressure validation errors (`extract_fan_required`)
    to surface on `"base"` (visible in Home Assistant collapsible-section
    forms), rejected identical supply/extract entities for negative pressure,
    split ventilation min/max errors into a dedicated
    `invalid_ventilation_range` error key (EN/DE), rejected blank custom
    standby presets (`invalid_preset`) and empty required irrigation/curing
    entities, and preserved cleared optional entities when re-rendering
    reconfigure forms after validation errors.
  - Aligned unloaded `OptionsFlow` `start_new_run` / `finish_run` flows with
    loaded coordinator behavior (passing `default_phase`/`default_mode` to
    `KrautControlStore.async_load`, preserving `Advisor` mode as the unloaded
    `start_new_run` default, forwarding pre-finish `active_phase` and
    `unmet_demand` into `async_maybe_auto_export` in both `OptionsFlow` and
    `coordinator.async_finish_run`, and adding `math.isfinite` guards).
  - Hardened all Config/Options/Subentry schemas against `None` or corrupt
    stored numeric values and `supported_features: None` via shared safe
    coercion helpers, restricted `Store` irrigation `locked_status`
    deserialization to actual `LOCKED_*` statuses, sanitized non-finite floats
    (`NaN`/`Inf`) during `to_dict()` JSON serialization, normalized parsed
    timestamps to UTC, and upgraded `migration.py` to repair `None`/invalid
    legacy entry fields, strip legacy WebRTC camera keys, and log migrations
    and rejected downgrades.
- **Lifecycle, Coordinator Concurrency, Shared Lung-Room & Irrigation Lockout Hardening (`R4` Review):**
  - Added per-room `asyncio.Lock` serialization to `LungRoomDomainCoordinator`
    (`async_update_demand` / `async_unregister_growbox`) and serialized all
    `KrautControlCoordinator` / `async_set_actuator_exclusion` state mutations
    under `_tick_lock` (releasing before refreshes and using deadlock-free
    per-sibling locking) so overlapping ticks or concurrent user actions
    (`Water Now`, `Clear Lockout`, `Start New Run`) never race or clobber state.
  - Cleared `stored_state.inspection_light_until` immediately when
    `dark_period_light_leak_guard` cancels an inspection light upon entering a
    protected flowering dark period (`XB-01`), preventing stale UI state or
    accidental re-illumination after a phase switch.
  - Hardened daily irrigation budget & lockout handling (`XB-02`): made
    `rollover_daily_budget_if_needed` strictly monotonic (`>=`) so backward NTP
    clock jumps across midnight never reset `daily_runtime_seconds`, kept
    `LOCKED_DAILY_CAP` intentionally latched across midnight for flood safety,
    and updated `async_clear_zone_lockout` to reset `daily_runtime_seconds`
    specifically when clearing `LOCKED_DAILY_CAP` (preserving daily totals for
    leak/reservoir/watchdog lockouts) so clearing a daily-cap lockout no longer
    re-locks on the very next tick.
  - Prevented `LungRoomDomainCoordinator` registration and tracker leaks when
    `async_setup_entry` fails during first refresh or platform setup; filtered
    persisted `manual_holds` to active adapters on boot.
  - Decoupled `_RoomConfigSignature` from boot-time `climate.*` capability
    availability so identically configured multi-tent Lung Rooms never emit a
    false `lung_room_config_mismatch` during cold boot, and reconciled room
    adapters automatically when unloading a conflicting tent leaves surviving
    members in agreement.
  - Re-synced and persisted `stored_state.manual_holds` immediately after
    `P0`/`P1` emergency dispatches clear holds, retried transient Lung-Room KWL
    standby dispatch failures instead of latching `was_standby=True`, dispatched
    shared Lung-Room commands in priority order (`P0`/`P1` first), filtered
    wakeup timers against the 30s tick interval with a 500ms floor against
    past-timestamp spin loops, detected UIS mode conflicts behind
    `SwitchedDimmerAdapter` in `coordinator/telemetry.py` (`XB-03`), cleared
    `_pending_hold_release_log` after irrigation dispatches, wired instant
    member refresh callbacks on Lung-Room manual holds, and sanitized non-finite
    durations, inverted recipe bands, boundary Lung-Room temperature clamps, and
    sensor canopy placement.
- **Hardware Adapter, Composite Device, KWL & Manual-Override Hardening (`R3` Review):**
  - Made `AcInfinityUisAdapter` shutoffs resilient (`P0` thermal light cutoff and
    regular OFF): even when `select.select_option("Off")` fails or times out,
    `number.set_value(min_level)` still executes so the port is zeroed instead of
    staying lit/running; also aligned `_read_hardware_state` scaling with non-zero
    `min` bounds.
  - Prevented uncaught `OverflowError` in `HardwareAdapter` exponential dispatch
    backoff during prolonged outages (`> 1024` consecutive failures) by capping
    the shift exponent, recognized effective OFF (`turn_on=True, level_pct <= 0`)
    as a direction flip bypassing both rate-limiting and failure backoff, and
    reused one dispatch `Context` consistently inside `async_apply` even when no
    `before_dispatch` hook is provided.
  - Prevented `NumberActuatorAdapter` and `RoomVentilationAdapter` (`number.*`)
    from quantizing positive `turn_on=True` levels (such as `10%` on a `0..4`
    KWL or `4%` on a `0..10` EC fan) down to `min_v` (`0` = OFF); respected
    `climate.*` `target_temp_step` (`max(0.25, step / 2.0)`) to eliminate 30-second
    write spam and false manual holds on `0.5 °C`/`1.0 °C` TRVs and °F thermostats;
    and sanitized non-finite (`NaN`/`inf`) `level_pct` values across all adapters.
  - Hardened `RoomVentilationAdapter` for asymmetric supply/extract KWL pairs:
    restoring transient snapshots now preserves `secondary_level_pct` and active
    `turn_on` (preventing false manual holds on `0% / 10%` or `20% / 30%` states),
    validates numeric snapshots before firing `before_dispatch`, clamps restored
    sub-1% fan speeds to `1%`, passes the resolved standby baseline percentage to
    paired `SET_SPEED` extract fans, reflects extract-only operation in
    `_read_hardware_state`, and clears failure-backoff counters on successful
    restore or standby release.
  - Scoped `SwitchedDimmerAdapter` echo suppression (`expected_state=STATE_ON/OFF`)
    to its mains power switch so `number.*`/`select.*` dimmers no longer trigger
    false manual holds; preserved AC Infinity UIS mode-conflict protection for
    UIS grow lights behind a power switch; added case-insensitive `preset_mode`
    matching on `SelectActuatorAdapter`; deduplicated `circulation_fans` without
    overwriting `exhaust_fan`/`grow_light` keys in `build_tent_adapters`; and
    fixed `StartupGraceTracker` listener re-start cleanup plus `NaN` attribute
    equality and non-finite duration guards in `ManualOverrideTracker`.
- **Multi-Tent Lung-Room Arbiter, WRG/ERV Physics, Irrigation Safety & Simulator Hardening (`R2` Review):**
  - Enforced strict `P0 → P1 → P2` safety-interlock ordering in
    `engine/irrigation.py` so `P0` max-pulse watchdog cutoffs and latched
    `P0`/`P1` lockouts are never preempted or downgraded by `P2`
    empty-reservoir/dry-run triggers (preserving `P0` override power through
    exclusions and manual holds); added fail-safe valve closure on backward NTP
    clock jumps mid-pulse, soak-window capping on backward jumps, zero-duration
    pulse guards, non-finite (`NaN`/`inf`) telemetry/config sanitization,
    consistent `P2` priority for running manual pulses, and non-latching
    `ADVISOR` handling when the daily runtime budget is already exhausted.
  - Fixed WRG/ERV deep-frost shutoff (`<= -5 °C`) in `engine/lung_demand.py` so
    heat-exchanger icing protection applies regardless of whether the Lung Room
    is above `lung_room_min_temp_c` (while preserving `P1` `room_mold_breach`
    wall-condensation protection); escalated acute tent over-temperature
    overrides (`high_temp_override` / `thermal_shutoff_active`) to `P1` in
    `LungRoomDemand` (bypassing quiet hours and humidification ventilation
    throttling); hardened `evaluate_ventilation_feasibility` against non-finite
    inputs; narrowed `out_of_range_lung_room_mold_guard` to dry-tent reasons;
    and counted active Lung-Room `ROOM_VENTILATION` boosts as assist during
    status and `unmet_demand` reconciliation.
  - Fixed priority inversion in `engine/arbiter.py`: `_deduplicate_commands` no
    longer lets lower-priority `turn_on=True` commands override `P0`/`P1`
    safety cutoffs on shared entities, idle moisture commands no longer inherit
    unrelated `P1` leader priority, opposing thermal/moisture actuators receive
    symmetric `P1` `mutual_exclusion_guard` shutoffs during `P1` interventions,
    multi-tent ventilation boosts clamp each demand against its own quiet-hours
    ceiling, and room temperature/dehumidifier targets clamp cleanly within
    configured bounds.
  - Hardened `tools/simulate_climate.py` to support `--phase curing` without
    `KeyError`, preserve `0.0%` light levels, validate positive `hours` and
    `step_seconds`, bound Euler mixing for large timesteps, pass `local_dt`,
    and return exit code `1` on mutual-exclusion conflicts.
- **Pure Climate & Photoperiod Engine Hardening (`R1` Review):**
  - Enforced the flowering dark-period light-leak guard across Standby
    inspection-light transitions by scheduling exact wakeup at `lights_off` and
    immediately emitting a `P1` `turn_on=False` (`dark_period_light_leak_guard`)
    command once a protected dark period begins.
  - Extended `P1` high-temperature protection (`> thermal_dim_start_c`) to work
    independently of grow-light state (nighttime & Drying), preventing `P4`
    Quiet Hours and cycle guards from throttling emergency exhaust or delaying
    heater shutoff / cooler engagement; elevated Drying `mold_risk` circulation
    to `P1` and blocked `P3` opposing-appliance fights against manually held or
    excluded actuators.
  - Corrected headline status priority and honesty: `P1` `mold_risk` now
    outranks `P2` manual holds and empty-tank faults, reports `OUT_OF_RANGE`
    (`P1`) when no dehumidifying hardware or dry exhaust is available, avoids
    reporting `OPTIMAL` during total sensor outages (`sensor_degraded`), avoids
    reporting `passive_exhaust_dehumidifying` while exhaust is throttled to
    retain heat, and respects excluded or absent exhaust fans so tent
    dehumidifiers and coolers engage without waiting on nonexistent exhaust.
  - Fixed daytime `P0` thermal-shutoff door openings falsely triggering
    `flowering_dark_period_door_open`, preserved `0.0%` reported dimmer levels
    instead of coercing them to `100%` in PPFD-loop/Standby/Advisor DLI
    tracking, prevented phantom DLI at lights-off when lights were already off,
    kept Standby nighttime inspection light stability aligned to the night
    temperature band, prevented active tent dehumidifiers/coolers from accruing
    `unmet_demand` hours, suppressed false empty-tank alarms in `STANDBY`,
    added `rh_excess`, split-authority, and `dt_seconds` scaling to the exhaust
    PI integrator, aligned DST 23 h spring-forward windows with
    `compute_next_light_transition_utc`, and hardened non-finite (`NaN`/`inf`)
    bounds across psychrometrics, profiles, DLI, and energy counters.
- **Grow Journal Photos & Auth Hygiene:** Switched authenticated snapshot
  loading in the Grow Journal card from short-lived `auth/sign_path` URLs to
  `fetchWithAuth` Blob ObjectURLs with viewport lazy loading
  (`IntersectionObserver`), bounded concurrency (max. 4 parallel requests), and
  LRU Blob cleanup (max. 64 cached ObjectURLs) — eliminating `401` console
  errors and Home Assistant `Login attempt failed` notifications.
- **Overnight Photoperiod Snapshots:** Anchored scheduled camera snapshot slot
  keys (`morning`, `afternoon`, `solar_noon`) to the DST-safe local start date
  of the active light cycle instead of the calendar date, fixing an extra
  midnight snapshot on overnight schedules (e.g. `10:00–04:00`).
- **Live Regulated Devices Auto-Refresh:** Observed linked smart-plug power
  sensors (with 0.5 W quantization and 2.5 s throttling) plus controller tick
  updates in the Regulated Devices card so live wattages and targets stay
  current without reloading the page.
- **Readable Frontend Errors & AI Grow Check Token Limit:** Added a shared
  Home Assistant error extractor across all custom cards (eliminating
  `[object Object]` error messages), tightened AI Grow Check prompt conciseness
  (`~250–450` words), and translated provider `max output tokens` failures into
  an actionable hint.
- **Hardware Dispatch Timeout Logging:** Logged `TimeoutError (15s)` (and the
  exception class name for message-less errors) instead of a blank string when
  an actuator service call times out.
- **Lung-Room Assist Status & Unmet Demand:** Evaluated shared Lung-Room
  arbitration before finalizing growbox status and `unmet_demand` counters,
  reporting active Lung-Room assistance (`heating` / `cooling_active` /
  `humidifying` / `dehumidifying` via Lung Room) instead of false
  `out_of_range` warnings and adding differentiated Lung-Room block reasons
  (paused, unavailable, mold guard, quiet hours, temperature/humidity limit).
- **Cold-Boot Room-Thermostat Typing & Safe Setback:** Resolved `room_climate`
  heat/cool capabilities cold-boot-safely from live states with
  `entity_registry` fallback and runtime refresh so heat-only TRVs appear as
  heaters (`mdi:radiator`), report accurate active state, and never receive a
  30 °C cooling setback.
- **Cold-Boot Non-Dimmable Light Cleanup:** Updated `has_dimmable_grow_light()`
  to consult `entity_registry` `supported_color_modes` during cold boot and
  automatically remove orphaned dimmable-light helper entities when the linked
  grow light is demonstrably on/off-only.
- **AC Infinity UIS German Discovery & Cloud Backoff:** Extended
  `discover_uis_mode_select()` with German suffixes (`_einschaltstufe`,
  `_leistungsstufe`, `_stufe`, `_modus`, `_betriebsmodus`) plus `unique_id` and
  port-token matching, and added safe exponential dispatch backoff
  (`30 s → 60 s → 120 s`, immediately bypassed on `turn_on` flips or `P0`–`P2`
  escalations) while keeping fault state stable.

### Removed

- **CSV Export Format (Breaking Change for `kraut_control.export_run_data`):**
  Removed the legacy `csv` export format across `export.py`,
  `kraut_control.export_run_data`, `strings.json` / translations, frontend
  download buttons, tests, and documentation in favor of `Markdown`, `JSON`,
  and the new streaming `ZIP` bundle. Bumped `CONFIG_ENTRY_MINOR_VERSION` to
  `5` so existing installations with `auto_export_format: "csv"` automatically
  migrate to `"markdown"`.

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

[Unreleased]: https://github.com/manndreas/kraut-control/compare/v0.11.0...HEAD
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
