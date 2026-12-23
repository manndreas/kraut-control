# Built-In Multi-Tent Lovelace Dashboard

KrautControl includes a built-in Home Assistant `sections` dashboard strategy
(`custom:kraut-control`) requiring **zero** third-party Marketplace frontend cards.

## Architecture

All dashboard generation runs in Python via WebSocket
(`kraut_control/dashboard_config`, `kraut_control/field_guide_config`,
`kraut_control/phase_tip`, `kraut_control/light_cycle`,
`kraut_control/actuator_overview`, `kraut_control/camera_overview`,
`kraut_control/journal`, `kraut_control/nav_summary`,
`kraut_control/climate_targets`, `kraut_control/irrigation_overview`,
`kraut_control/curing_overview`, `kraut_control/run_overview`,
`kraut_control/growbox_overview`, `kraut_control/save_ai_check_to_journal`, and
the admin-only `kraut_control/settings_catalog`, plus live server-push
subscriptions for all eleven reactive cards), paired with a
code-split TypeScript + Lit `esbuild` frontend (a tiny ESM entry shell at
`/kraut_control_static/kraut-control-strategy.js` that lazy-loads immutable
hashed card chunks on demand):

- **Multi-Tent Overview Tab:** Automatically appears as the first tab whenever
  `2` or more growboxes are configured (2-column grid for 2 growboxes, 3 columns
  for 3+), rendering one compact `custom:kraut-control-overview-card` per
  growbox with 1-tap tent navigation, read-only phase/day and mode pills,
  top-first inline-expandable P0/P1 alerts (including flowering dark-period
  light leaks, reservoir EC/pH/temp drift, offline leak sensors, and curing jar
  burp warnings with `+N more` overflow), compact controller status with
  `P0`–`P4` tooltip, discrete `P3` climate-conflict balance chip, and
  *"Limited by your settings"* chip (hidden when healthy; escalating to warning
  tone if a `P0`/`P1` safety purge is capped), target-band colored canopy KPIs
  (Temperature / Humidity /
  Leaf VPD), contextual light / `60/60` equilibrium / curing jars + stability
  footer, and an optional compact camera snapshot preview (pausing background
  proxy polling during guarded flowering nights) opening native live streaming
  on tap.
- **Clean 1-Screen Growbox Main Tab + Dedicated Subviews:** Each growbox opens
  with a calm, scannable cockpit using `custom:kraut-control-status-card` (with
  integrated active P0/P1 problem alerts, live pause/hold/inspection countdowns,
  informational `P3` climate-conflict balance and *"Limited by your settings"*
  chips with tooltips when active,
  semantic accent bar, and inline **Resume** button), the interactive
  `custom:kraut-control-climate-chart-card` (selectable `Leaf VPD | Temp | RH`
  tabs, integrated live target gauge, green target band, dark-period shading,
  and `6h–7d` range selector with instant push updates), the 24-hour graphical
  Light Cycle card (with active safety/mismatch banners, active gradual
  lights-on shift banner & cancel button, `Photoperiod` /
  `Autoflower` badge, live marker, ramps, Pre-Dark Purge, Quiet Hours, and
  DST-safe countdown), optional dedicated Camera card (live view with
  flowering dark-period protection, guard-aware snapshot button, recent photo
  strip, compare view, and timelapse), airflow tuning, and a **More views**
  heading above the live **Navigation Jump Card** (`custom:kraut-control-nav-card`)
  into two dedicated subviews (keeping direct hardware toggles off the autopilot
  main screen):
  - **Grow Journal & Timeline Subview (`<tent>-journal`):** Wide 2-column
    layout with run switcher, inline run metadata editor (including
    `dry_yield_grams`, `g/kWh`, `expected_harvest_day`, and
    `harvest_slot_preference`), collapsed `+ New entry` composer with
    optional backdating and structured `trichome_check` percentage inputs
    (`clear / cloudy / amber %`, summing to `100%`), inline edit/delete for
    entries, 3-segment trichome readout bars on timeline rows, direct
    `Snapshot now` (strictly honoring the flowering dark-period guard), sleek
    phase progress bar, collapsible monthly calendar, unified `Timeline |
    Notes | Photos | Phases` tabs with a responsive Photos gallery grid,
    search/category filter, progressive pagination, lightbox & timelapse GIF
    viewer, and contextual `MD` / `JSON` / `ZIP` export drawer (see
    [docs/EXPORT_FORMAT.md](./EXPORT_FORMAT.md) for the versioned `report.json`
    schema) — paired with a right sidebar holding
    the live **Field Guide · Phase Tip** card (`custom:kraut-control-phase-tip-card`),
    the consolidated **Run & Maintenance** card (`custom:kraut-control-run-card`
    with run/phase days, **Current** vs. **Run average** stability, editable
    per-run **Phase plan** timeline with advisory due notice and active
    light-shift chip, an advisory flowering-stage **Harvest Readiness**
    section with genetics/target-day reference window, quick trichome split
    logger + trend estimate, pre-harvest checklist with Lung Room `60/60`
    drying readiness, and opt-in end-of-dark harvest slot hint, phase-aware
    energy & electricity cost forecast with low–high range and compact *"Where
    does my power go?"* stacked role bar, humidity-weighted carbon-filter wear
    & reset, and inline-confirmed lifecycle actions), and the 24-hour
    **Activity** `logbook` card.
  - **Devices & Control Subview (`<tent>-devices`):** Wide tent-scoped
    `custom:kraut-control-actuators-card` grouped by role (with composite HRV
    supply/extract row, state-aware **Actual → Target** display — showing an
    arrow with tooltip only while ramping, held manually, or lagging —
    localized reason, interactive `P0`–`P4` full-stack priority tooltip linking
    to Field Guide Ch. 10, compact **"Limited"** row chips with unconstrained
    target tooltip and 1-tap `more-info` drill-down to the governing setting,
    **"At capacity"** / **"Short-cycling / oversized"** row chips when capacity
    diagnostics trigger, pause/extend/resume controls, fault/pause badges,
    a **Climate Sensors** list with per-probe placement badges (`Canopy`,
    `Upper`, `Lower`, `Controller probe`, `Monitor only`), and
    `Resume all`), plus clearly labeled **Fine Offsets** (phase temperature/VPD
    offsets). See [Where is each setting?](./CONTROLS.md#where-is-each-setting)
    for a complete lookup of live dashboard controls versus Options, Reconfigure,
    and Sub-entry settings.
  - **Live Manual Action Hints (Status & Overview cards):** Whenever a
    persistent (`>= 10 min`) manual intervention can help while automation is
    absent or at capacity (such as opening a window when outdoor air is
    cooler/drier, closing a window when cold, refilling/emptying a tank,
    checking carbon-filter wear, raising a thermally dimmed light, or manually
    watering a dry locked/monitor-only zone), `kraut-control-status-card` and
    `kraut-control-overview-card` display a single compact top-1 (`+N`) chip
    (`0 px` footprint when none are active) with expected outdoor/room
    psychrometric benefit in the tooltip and one-click **Snooze 2 h** /
    **Dismiss** controls on the Status card. Hints are strictly advisory (never
    actuate), respect Lung-Room quiet hours unless urgent, never suggest
    opening the tent door during guarded flowering dark periods, and
    automatically cool down for `6 h` if an error does not improve within
    `30 min`.
- **Dedicated Lung Room(s) Tab (`lung-rooms`):** Automatically appears whenever
  at least one `lung_room` subentry is configured (deduplicated by `room_key`
  across sharing growboxes), centralizing a unified `custom:kraut-control-status-card`
  (with integrated `lung_room_mold_risk` alerts, calm localized pre-cooling
  status subtitles when gain-aware dynamic room pre-cooling is assisting a tent,
  and participating growboxes),
  window contacts, 24-hour room climate sparklines, a room-scoped **Regulated
  Devices** card (showing composite HRV `In % · Out %` supply/extract targets
  when odor negative pressure is active and the same state-aware **Actual →
  Target** divergence indicator), and live room `CONFIG` inline tuning
  controls (mold RH ceiling, min/max room comfort temperatures, min/max HRV
  ventilation speeds, and room quiet-hours schedule toggle + quiet ventilation
  ceiling).
- **Built-In Bilingual Field Guide Tab (`field-guide`):** Automatically
  appended when enabled (default: on), hosting the zero-dependency interactive
  `custom:kraut-control-field-guide-card` with a Home Assistant–native tab bar
  across six focused tabs: **Diagnostics** (27-case leaf-symptom & pest triage
  with desktop Master-Detail / mobile carousel botanical SVG previews, clickable
  live sensor chips, and one-click AI handoff), dedicated **AI Grow Check**
  (shown when an `ai_task.*` entity is linked, with bilingual prompt chips,
  multi-line composer, inline selectable telemetry sources, ephemeral user photo
  uploads, echoed question & stateless follow-up conversation up to `6` turns
  over `ai_task.generate_data` with frozen turn-1 telemetry + optional *Refresh
  live data* toggle, cancelable in-flight requests, quick follow-up chips, and
  explicit **Save to journal** with optional dark-period-guarded tent camera
  snapshot or opt-in uploaded photos), **Calculators** (segmented switcher
  for PPFD↔DLI, Leaf VPD/dew-point, Night-Spike & `g/m³` air exchange, and
  EC↔PPM / RO water mix with live-sync sliders and interactive charts),
  **Targets** (responsive phase & substrate matrices, progression & VWC charts,
  clickable live chips, and a collapsible `60/60` checklist), **My Setup &
  Advisor** (top-first upgrade recommendations, warmup progress bar, and
  `T0`–`T4` setup matrix scoped to the active tent), and **Handbook & Glossary**
  (11 chapters with thematic icons + 80-term bilingual searchable glossary with
  category chips and one-click filter reset), automatically following Home
  Assistant's configured language.
- **Dedicated Admin-Only Settings Tab (`settings`):** Automatically appended as
  a top-level `mdi:cog-outline` tab hosting `custom:kraut-control-settings-card`
  with global settings across `1..N` growboxes, all 13 per-growbox topic
  groups, progressive disclosure for unconfigured optional modules, bilingual
  multi-token/synonym/entity-ID search, **Changed / Live controls / Expert**
  filter chips, live effective-state hints (active speed caps, quiet hours,
  lights-on shifts, shared Lung Rooms), inline editing for both live
  `EntityCategory.CONFIG` entities (`number`, `switch`, `select`) and all
  scalar `entry.options` (with inline confirmation for mid-run-risky or
  reloading edits and one-tap per-row resets to defaults), a collapsible
  per-growbox **Export / Import** drawer for pure scalar JSON backups and
  dry-run diff-previewed imports (excluding hardware entity IDs), and
  Integration deep links with exact menu paths for hardware re-binding and
  sub-entries. Non-admin users see a calm administrator-only notice without
  fetching configuration internals.

## Zero-Setup Sidebar Dashboard (Default)

By default, KrautControl automatically registers a live **KrautControl**
(`mdi:sprout`) dashboard directly in your Home Assistant left sidebar as soon as
your first growbox is set up — no YAML copy-pasting required.

- Every time you add a growbox, Lung Room, irrigation zone, camera, or curing
  jar — or switch growth phases, operating modes, or VPD offsets — the
  dashboard updates itself automatically in open browser tabs (without dropping
  the sidebar panel during single-tent reloads).
- Section headings and run-lifecycle confirmation dialogs automatically adapt
  to your Home Assistant language (including English and German), status tiles
  reflect active emergency/override/standby colors truthfully, and **Advisor**
  mode displays live control recommendations directly on the status card.
- Active P0/P1 safety alerts (**Flowering dark-period light leak**, **Device or
  sensor fault**, **Sensor fusion degraded**, **Condensation risk**, **Lung-Room
  mold risk**, and **Irrigation lockout**) and live pause/hold/inspection
  countdowns render directly inside the **Controller Status** card alongside
  **Resume autopilot**, while zone-level **Irrigation lockout / drift** and
  container-level **Burp needed** alerts surface directly inside the dedicated
  **Irrigation & Root-Zone** and **Drying & Curing** cards so your screen stays
  clean during normal operation.
- The **Run & Maintenance** card (in each growbox's **Grow Journal** subview
  sidebar) consolidates run/phase days, **Current** vs. **Run average** climate
  stability, energy & electricity cost projections, humidity-weighted **Carbon
  filter (AKF)** wear with guarded reset, and inline-confirmed **Finish
  (Drying)**, **Finish (Curing)**, and **New run** lifecycle actions, while
  authenticated 1-click `Markdown`, `JSON`, and `ZIP` report downloads live
  directly inside the **Grow Journal** export drawer without exposing public
  files under `www/`.
- If you prefer to hide the automatic sidebar entry, toggle **Show KrautControl
  dashboard in Home Assistant sidebar** off under **Configure → Control, Quiet
  Hours, Expert Offsets & Dashboard** (with multiple growboxes, disable it on all growboxes to
  hide the shared sidebar entry).
- To hide the contextual **Field Guide · Phase Tip** card and the **Field
  Guide** tab for a minimalist cockpit, toggle **Show Kraut Field Guide &
  contextual phase tips in dashboard** off in the same Tuning options form. You
  can also place the standalone **KrautControl Field Guide** card
  (`custom:kraut-control-field-guide-card`) on any custom dashboard via the
  Lovelace Card Picker.

## Option A — Custom Strategy Dashboard

KrautControl also registers `/kraut_control_static/kraut-control-strategy.js`
with the Home Assistant frontend at startup, so you can embed the live strategy
in any custom dashboard:

1. Create a new dashboard in **Settings → Dashboards → Add Dashboard**, open its
   **Raw configuration editor** (three-dots menu), and paste:

   ```yaml
   strategy:
     type: custom:kraut-control
     title: KrautControl
   ```

2. *(Fallback for custom YAML-mode Lovelace setups only)*: If your Home
   Assistant frontend manages Lovelace resources manually, add
   `/kraut_control_static/kraut-control-strategy.js` as a *JavaScript Module*
   under **Settings → Dashboards → Resources**.

Every time you add a growbox, irrigation zone, lung room, or curing jar, the
dashboard updates itself automatically.

## Option B — Modular View & Section Strategies in Your Own Dashboard

KrautControl also registers native Home Assistant **View** and **Section**
strategies under `custom:kraut-control`, so you can embed individual KrautControl
tabs or modular sections directly into your own `sections` dashboards while
keeping them live and capability-gated:

### Single View Strategy

```yaml
views:
  - strategy:
      type: custom:kraut-control
      view: growbox              # growbox | journal | devices | overview | lung_rooms | field_guide | settings
      growbox: Flower Tent 1     # optional when only 1 growbox is configured
```

### Single Section Strategy

```yaml
sections:
  - strategy:
      type: custom:kraut-control
      growbox: Flower Tent 1     # optional when only 1 growbox is configured
      section: phase_tip         # overview | cockpit | canopy | lighting | light_cycle | airflow | actuators | offsets | irrigation | drying_curing | telemetry | energy | journal | phase_tip | activity | lung_room | field_guide | settings
```

## Option C — Standalone Self-Hydrating Cards (Lovelace Card Picker)

All fourteen Lit custom cards register themselves in Home Assistant's visual **Add
Card** picker (`window.customCards`) and hydrate their live configuration
automatically via WebSocket:

- **KrautControl Controller Status (`custom:kraut-control-status-card`):**
  Home Assistant–aligned controller status card with integrated active P0/P1
  problem alerts, live pause/hold/inspection countdowns, semantic accent bar,
  `P0`–`P4` priority tooltip, discrete `P3` climate-conflict balance chip with
  tooltip (`0 px` footprint when healthy), paused-device counter, and direct
  **Resume Autopilot** button (`entity` or `growbox` optional when only 1
  growbox is configured).

- **KrautControl Subview Navigation (`custom:kraut-control-nav-card`):**
  Compact cockpit jump card linking directly into the **Grow Journal** and
  **Devices & Control** subviews with live day/photo/note counts and
  paused/fault badges.

- **KrautControl Climate History (`custom:kraut-control-climate-chart-card`):**
  Interactive Recorder history chart with selectable `Leaf VPD | Temp | RH`
  tabs, integrated live horizontal target gauge, `6h` / `24h` / `7d` range
  buttons, active target band shading, dark-period intervals, mold/carbon-filter
  ceiling markers, subtle min–max control-probe spread band and optional
  **"Sensors"** legend toggle for per-placement probe lines on multi-probe
  tents, compact `ΔT` vertical stratification chip with top↔bottom tooltip,
  keyboard/touch scrubbing, and instant WebSocket push updates.

- **KrautControl 24h Light Cycle (`custom:kraut-control-light-cycle-card`):**
  Compact 24-hour SVG photoperiod bar with overnight wrap support, moving live
  time marker, sunrise/sunset ramps, Pre-Dark Purge, quiet hours, flowering
  dark-period guard badge, `0/24` & `24/0` handling, and DST-safe next switch
  countdown:

  ```yaml
  type: custom:kraut-control-light-cycle-card
  growbox: Flower Tent 1         # optional when only 1 growbox is configured
  show_header: true              # optional (default: true)
  ```

- **KrautControl Regulated Devices (`custom:kraut-control-actuators-card`):**
  Live overview of all regulated growbox, irrigation, and linked Lung-Room
  actuators (actual → target, localized reason, `P0`–`P4` priority, tap for
  `more-info`, and 1-click timed or indefinite exclusion with `P0` safety
  preserved):

  ```yaml
  type: custom:kraut-control-actuators-card
  growbox: Flower Tent 1         # optional when only 1 growbox is configured
  scope: all                     # optional: all | tent | lung_room (default: all)
  show_header: true              # optional (default: true)
  ```

- **KrautControl Phase Tip (`custom:kraut-control-phase-tip-card`):** Displays
  contextual phase targets, custom-recipe/offset deviations, substrate VWC
  guidance, and handbook chapter links, refreshing live whenever the growbox
  switches phases:

  ```yaml
  type: custom:kraut-control-phase-tip-card
  growbox: Flower Tent 1         # optional when only 1 growbox is configured
  show_header: true              # optional (default: true)
  ```

- **KrautControl Field Guide (`custom:kraut-control-field-guide-card`):**
  Zero-config hydration for standalone placement on any dashboard:

  ```yaml
  type: custom:kraut-control-field-guide-card
  initial_tab: calculators       # optional: diagnostics | ai | calculators | targets | setup | chapters
  growbox: Flower Tent 1         # optional pre-selected growbox
  ```

- **KrautControl Grow Journal & Photo Timeline
  (`custom:kraut-control-journal-card`):** Run switcher across active and
  archived runs, editable run metadata, quick-add backdatable grow notes with
  MDI categories, automatic climate context, and lights-on camera snapshots
  (strictly honoring the flowering dark-period guard), sleek phase progress bar
  and calendar, unified `Timeline | Notes | Photos | Phases` tabs with a
  responsive photo gallery grid, lightbox & timelapse GIF viewer, collapsible
  search/category filter, and a dedicated Markdown/JSON/ZIP export drawer with
  an **Include hourly climate data & `climate.csv`** toggle (on by default for
  rich ZIP archives and Markdown day/night sparkline summaries):

  ```yaml
  type: custom:kraut-control-journal-card
  growbox: Flower Tent 1         # optional when only 1 growbox is configured
  show_header: true              # optional (default: true)
  ```

- **KrautControl Irrigation & Root-Zone
  (`custom:kraut-control-irrigation-card`):** Multi-zone irrigation overview
  with dynamically padded substrate-aware VWC target-band gauges and mode-aware
  tooltips, clock-skew-safe live pulse and soak countdowns, daytime-window-aware
  interval forecasts, daily runtime budget bars, clickable EC, pH, and water
  temperature reservoir chips with per-metric drift highlights, Tier-1 offline
  leak-sensor and Advisor banners, honest offline/paused pump-valve and active
  lockout-fault warnings, inline confirmation bars for **Water now** and
  **Reset lockout**, and a visual Card Picker config form:

  ```yaml
  type: custom:kraut-control-irrigation-card
  growbox: Flower Tent 1         # optional when only 1 growbox is configured
  show_header: true              # optional (default: true)
  ```

- **KrautControl Drying & Curing (`custom:kraut-control-curing-card`):**
  Harvest-stage overview shown automatically during `drying` / `curing` or when
  curing containers are configured (automatically promoted into Column 3 above
  **Airflow** on dedicated drying tents without a grow light). Displays Drying
  `60/60` day count, 24-hour passive equilibrium progress with honest reset and
  status feedback, clickable live `60/60` Temp/RH target-band chips, curing
  day/week context (even before adding jar subentries), top-first **Burp
  needed** alerts, shared-scale `58–62% RH` bullet gauges with `< 55%` stall,
  burp-threshold markers, and a flat gauge legend, jar temperature probes
  (including offline state), persistent last-burped timestamps, an interactive
  Grow Journal burp picker, and a visual Card Picker config form:

  ```yaml
  type: custom:kraut-control-curing-card
  growbox: Drying Tent 60/60     # optional when only 1 growbox is configured
  show_header: true              # optional (default: true)
  journal_path: /kraut-control/drying-tent-60-60-journal  # optional custom-dashboard override
  ```

- **KrautControl Run, Energy & Maintenance (`custom:kraut-control-run-card`):**
  Consolidated Grow Journal sidebar card combining active run/phase days,
  **Current** vs. **Run average** climate stability with limiting-factor
  feedback, live deduplicated wattage (with honest unavailable status) and
  run/lifetime energy + electricity cost forecast (with 24h warmup and
  no-usage states), humidity-weighted **Carbon filter** wear bar with guarded
  `kraut_control.reset_carbon_filter_wear` reset (logged to the Activity Log),
  inline-confirmed lifecycle transitions (**Finish run (Drying)**, **Finish
  drying (Curing)**, **New run**), and a visual Card Picker configuration form:

  ```yaml
  type: custom:kraut-control-run-card
  growbox: Flower Tent 1         # optional when only 1 growbox is configured
  show_header: true              # optional (default: true)
  ```

- **KrautControl Growbox Overview (`custom:kraut-control-overview-card`):**
  Compact Mission-Control summary for multi-tent setups or home dashboards with
  1-tap navigation into the growbox view, read-only phase + phase-day and
  operating-mode pills, top-first inline-expandable P0/P1 alerts with `+N more`
  overflow counter, compact controller status with `P0`–`P4` tooltip, discrete
  `P3` climate-conflict balance chip when active, and clock-skew-safe live
  pause/hold timers, 3 target-band colored climate KPIs
  (`Temp`, `Humidity`, `Leaf VPD`), a contextual light / `60/60` equilibrium /
  curing jars + stability footer, and an optional compact camera snapshot
  preview opening HA's native live camera dialog:

  ```yaml
  type: custom:kraut-control-overview-card
  growbox: Flower Tent 1         # optional when only 1 growbox is configured
  show_camera: true              # optional (default: true)
  ```

- **KrautControl Tent Camera (`custom:kraut-control-camera-card`):**
  Dedicated Cockpit camera card (capability-gated — rendered automatically
  when at least one tent camera is configured) combining live / periodic
  camera view (auto-paused when the browser tab is hidden), strict flowering
  dark-period protection (showing the latest saved snapshot behind a protected
  overlay, with an explicit opt-in only outside guarded flowering dark
  periods), run-day/phase/photo-count header, multi-camera tabs (`>= 2`
  cameras), guard-aware **Snapshot** button with `5 s` cooldown, side-by-side
  **Compare** mode (`>= 5` days snapshot span), **Timelapse** playback,
  **more-info / fullscreen** shortcut, and a lazy-loaded 6-photo recent strip
  with Lightbox starring and Journal jump:

  ```yaml
  type: custom:kraut-control-camera-card
  growbox: Flower Tent 1         # optional when only 1 growbox is configured
  show_header: true              # optional (default: true)
  journal_path: flower_tent_1-journal  # optional Journal subview shortcut
  ```

- **KrautControl Settings Hub (`custom:kraut-control-settings-card`):**
  Admin-only searchable Settings Hub consolidating global settings across
  `1..N` growboxes and all 13 growbox topic groups with progressive disclosure
  for unconfigured modules, **Changed / Live controls / Expert** filter chips,
  live effective-state hints, direct inline editing for `EntityCategory.CONFIG`
  entities (`number`, `switch`, `select`) plus `more-info`, and Integration
  deep links for flow-backed settings:

  ```yaml
  type: custom:kraut-control-settings-card
  scope: all                     # all | global | growbox | <topic_group>
  growbox: Flower Tent 1         # optional when scope is growbox or a topic group
  show_header: true              # optional (default: true)
  ```

## Option D — Export Editable YAML / JSON (Zero JS Resource Needed)

If you prefer a standard user-editable dashboard without registering a frontend
resource:

1. Open **Developer Tools → Actions**.
2. Select **KrautControl: Export Lovelace dashboard config**
   (`kraut_control.export_dashboard_config`).
3. Choose `format: yaml` and click **Perform action**.
4. Copy the returned `yaml` block into the **Raw configuration editor** of any
   Home Assistant dashboard and customize cards freely.

## Screenshots

All views adapt automatically to light and dark themes:

### Multi-Tent Overview

<picture><source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/dashboard-overview-dark.png"><source media="(prefers-color-scheme: light)" srcset="./images/screenshots/dashboard-overview-light.png"><img alt="KrautControl multi-tent overview dashboard" src="./images/screenshots/dashboard-overview-dark.png"></picture>

### Lung Room, Drying & Dedicated Cards

| Dedicated Lung Room | Drying (`60/60`) & Curing |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/dashboard-lung-room-dark.png"><source media="(prefers-color-scheme: light)" srcset="./images/screenshots/dashboard-lung-room-light.png"><img alt="KrautControl dedicated Lung Room dashboard" src="./images/screenshots/dashboard-lung-room-dark.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/dashboard-drying-dark.png"><source media="(prefers-color-scheme: light)" srcset="./images/screenshots/dashboard-drying-light.png"><img alt="KrautControl Drying 60/60 and Curing Jars dashboard" src="./images/screenshots/dashboard-drying-dark.png"></picture> |

| Tent Camera Card | Irrigation & Root-Zone Card |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/dashboard-camera-dark.png"><source media="(prefers-color-scheme: light)" srcset="./images/screenshots/dashboard-camera-light.png"><img alt="KrautControl Tent Camera card with recent snapshot strip, compare, and timelapse controls" src="./images/screenshots/dashboard-camera-dark.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/dashboard-irrigation-dark.png"><source media="(prefers-color-scheme: light)" srcset="./images/screenshots/dashboard-irrigation-light.png"><img alt="KrautControl Irrigation and Root-Zone card" src="./images/screenshots/dashboard-irrigation-dark.png"></picture> |

### Field Guide

| Field Guide — Diagnostics | Field Guide — My Setup & Advisor |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/field-guide-diagnostics-dark.png"><source media="(prefers-color-scheme: light)" srcset="./images/screenshots/field-guide-diagnostics-light.png"><img alt="KrautControl Field Guide symptom diagnostics" src="./images/screenshots/field-guide-diagnostics-dark.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/field-guide-setup-dark.png"><source media="(prefers-color-scheme: light)" srcset="./images/screenshots/field-guide-setup-light.png"><img alt="KrautControl My Setup and Hardware Advisor" src="./images/screenshots/field-guide-setup-dark.png"></picture> |

| Field Guide — Targets & Progression | Field Guide — Handbook & Glossary |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/field-guide-targets-dark.png"><source media="(prefers-color-scheme: light)" srcset="./images/screenshots/field-guide-targets-light.png"><img alt="KrautControl Field Guide targets and progression chart" src="./images/screenshots/field-guide-targets-dark.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/field-guide-handbook-dark.png"><source media="(prefers-color-scheme: light)" srcset="./images/screenshots/field-guide-handbook-light.png"><img alt="KrautControl Field Guide handbook and 80-term glossary" src="./images/screenshots/field-guide-handbook-dark.png"></picture> |

### Settings Hub

<picture><source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/dashboard-settings-dark.png"><source media="(prefers-color-scheme: light)" srcset="./images/screenshots/dashboard-settings-light.png"><img alt="KrautControl searchable admin Settings Hub showing live inline controls" src="./images/screenshots/dashboard-settings-dark.png" width="760"></picture>
