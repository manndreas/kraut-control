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
`kraut_control/growbox_overview`, `kraut_control/status_telemetry`,
`kraut_control/ai_upload_photo`,
`kraut_control/save_ai_check_to_journal`, `kraut_control/snooze_action_hint`,
and the admin-only `kraut_control/settings_catalog`,
`kraut_control/update_setting`, `kraut_control/export_settings`, and
`kraut_control/import_settings`, plus live server-push subscriptions for all
thirteen reactive cards), paired with a code-split TypeScript + Lit `esbuild`
frontend (a tiny ESM entry shell at
`/kraut_control_static/kraut-control-strategy.js` that lazy-loads immutable
hashed card chunks on demand):

- **Multi-Tent Overview Tab:** Appears automatically as the first tab whenever
  `2` or more growboxes are configured (2-column grid for 2 growboxes, 3 columns
  for 3+), rendering one compact `custom:kraut-control-overview-card` per
  growbox:
  - 1-tap tent navigation with read-only phase/day and mode pills, plus
    top-first inline-expandable `P0`/`P1` alerts (flowering dark-period light
    leaks, reservoir EC/pH/temp drift, offline leak sensors, and curing jar
    burp warnings with `+N more` overflow).
  - Compact controller status with `P0`–`P4` tooltip, discrete `P3`
    climate-conflict balance chip, and *"Limited by your settings"* chip
    (hidden when healthy; warning tone if a `P0`/`P1` safety purge is capped).
  - Target-band colored canopy KPIs (Temperature / Humidity / Leaf VPD),
    contextual light / `60/60` equilibrium / curing jars + stability footer,
    and an optional compact camera snapshot preview (pausing background proxy
    polling during guarded flowering nights) opening native live streaming on
    tap.
- **Clean 1-Screen Growbox Main Tab + Dedicated Subviews:** Each growbox opens
  with a calm, scannable 3-column cockpit (automatically compacting to a balanced
  2-column layout on monitor-only tents without lighting, camera, or irrigation,
  while omitting the **Pause (30 min)** button when no tent or room actuators are
  bound) keeping direct hardware toggles and rarely-changed `EntityCategory.CONFIG`
  sliders off the autopilot main screen (all live configuration bounds, modes,
  quiet hours, and offsets live in the dedicated **Settings** tab; once `4` or
  more growboxes are configured, utility tabs — **Lung Room**, **Field Guide**,
  and **Settings** — compact to icon-only headers to keep tab bars tidy):
  - **Core Cockpit & Telemetry cards:** Column 1 hosts
    `custom:kraut-control-status-card` (integrated `P0`/`P1` alerts, live
    pause/hold/inspection countdowns, `P3` conflict and *"Limited by your
    settings"* chips, semantic accent bar, inline **Resume**, plus live
    telemetry with **Stability**, configured **CO₂** and total **Power**,
    linked **Lung Room** intake climate & feasibility, and clickable **Active
    climate control** actuator chips), guarded **Operating mode** & **Growth
    phase** tiles, **Pause (30 min)** *(when tent or room actuators are bound)* /
    **Inspect (10 min)** tending buttons, the **Navigation Jump Card**
    (`custom:kraut-control-nav-card`, focused on **Devices & control**), and a
    compact read-only **Run & journal** card (`custom:kraut-control-run-card`
    with `compact: true`) linking directly to `<tent>-journal` while surfacing
    run/phase identity, journal note & photo counts, advisory harvest/phase-plan
    progress, cost forecast, and a clickable carbon-filter bar deep-linking
    directly into the matching Run & Maintenance tab/section. Column 2 hosts
    `custom:kraut-control-climate-chart-card` (`Leaf VPD | Temp | RH` tabs,
    live target gauge, target band, dark shading, `6h–7d` ranges with instant
    push updates) paired with **Irrigation & Substrate** (or promoted **Drying
    & Curing** during post-harvest phases). Column 3 hosts the 24-hour graphical
    Light Cycle card (safety/mismatch and active gradual lights-on shift
    banners, `Photoperiod` / `Autoflower` badge, ramps, Pre-Dark Purge, Quiet
    Hours, DST-safe countdown, and live `DLI` heading badge) paired with the
    optional dedicated Camera card (or Drying & Curing / Irrigation when no
    camera is configured).
  - **Grow Journal & Timeline Subview (`<tent>-journal`):** Wide 2-column
    layout combining the main journal stream with a lifecycle sidebar:
    - *Journal column:* Run switcher, 1-line run metadata strip with inline
      editor (including `dry_yield_grams`, `g/kWh`, `expected_harvest_day`, and
      `harvest_slot_preference`), collapsed text-first `+ New entry` composer
      with progressive preset/custom tags, optional Markdown details,
      backdating, and structured 3-segment trichome inputs (`clear / cloudy /
      amber %`), phase-grouped timeline with folded phase-change headers and
      unified overflow `⋮` actions (star, inline edit, and delete across
      **every** entry), dark-period-guarded `Snapshot now`, sleek phase
      progress bar, collapsible monthly calendar, focused `Timeline | Photos`
      tabs with consistent **Starred** toggle, photo gallery, lightbox &
      timelapse viewer, unified **Filter** drawer (search, tags, and **With
      photos**), and contextual `MD` / `JSON` / `ZIP` export drawer (see
      [docs/EXPORT_FORMAT.md](./EXPORT_FORMAT.md)).
    - *Sidebar:* Compact tabbed **Run & Maintenance** card
      (`custom:kraut-control-run-card` pinned at the top of the sidebar with
      Tier-1 alerts above **Overview**, **Plan & Harvest**, and **Energy** tabs,
      clickable 1-line Harvest/Plan & Energy summaries, Current vs. Run average
      stability, proportional **Phase plan**, decluttered flowering-stage
      **Harvest Readiness** with trichome logger, Lung Room `60/60` live
      checks, and direct **Finish run (Drying)** trigger, paired run/forecast
      energy KPIs & *"Where does my power go?"* role bar, carbon-filter wear &
      reset, and inline-confirmed lifecycle actions including optional dry-yield
      entry when finishing drying), followed by the live **Field Guide · Phase
      Tip** card (`custom:kraut-control-phase-tip-card`).
  - **Devices & Control Subview (`<tent>-devices`):** Wide tent-scoped
    `custom:kraut-control-actuators-card` grouped by role (composite HRV
    supply/extract row, state-aware **Actual → Target** display, localized
    reason, interactive `P0`–`P4` tooltip linking to Field Guide Ch. 10,
    compact **"Limited"** — with 1-tap `more-info` or admin **Settings** jump
    — **"At capacity"** linking to Field Guide **My Setup**, and
    **"Short-cycling / oversized"** chips, pause/extend/resume controls,
    fault/pause badges, a grid-aligned **Climate Sensors** list with per-probe
    placement badges — including on monitor-only tents — and `Resume all`),
    paired with the full-width 24-hour **Activity** `logbook` card directly
    below for device troubleshooting. See [Where is each setting?](./CONTROLS.md#where-is-each-setting)
    for a complete lookup across live dashboard controls, the **Settings** tab,
    Options, Reconfigure, and Sub-entries.
  - **Live Manual Action Hints (Status & Overview cards):** Whenever a
    persistent (`>= 10 min`) manual intervention can help while automation is
    absent or at capacity (open/close window, refill/empty tank, check carbon
    filter, raise thermally dimmed light, or water a dry locked/monitor-only
    zone), `kraut-control-status-card` and `kraut-control-overview-card` show a
    single compact top-1 (`+N`) chip (`0 px` when inactive) with expected
    psychrometric benefit in the tooltip and one-click **Snooze 2 h** /
    **Dismiss** controls on the Status card. Hints are strictly advisory,
    respect Lung-Room quiet hours unless urgent, never suggest opening the tent
    during guarded flowering dark periods, and cool down for `6 h` if an error
    does not improve within `30 min`.
- **Dedicated Lung Room(s) Tab (`lung-rooms`):** Appears automatically when at
  least one `lung_room` subentry is configured (deduplicated by `room_key`
  across sharing growboxes) in 3 balanced columns per room:
  - Column 1: Unified `custom:kraut-control-status-card` (zero-WS) with
    integrated `lung_room_mold_risk` alerts, dynamic room pre-cooling
    subtitles, and clickable links back to participating growboxes, plus window
    contacts and the room-scoped **Regulated Room Devices** card (with composite
    HRV `In % · Out %` odor negative-pressure targets and state-aware **Actual
    → Target** indicators).
  - Column 2: Unified `custom:kraut-control-climate-chart-card`
    (`scope: lung_room`) with `Temp | RH | Air VPD` tabs, comfort band and
    mold-ceiling overlays, `6h–7d` Recorder history, and clickable diagnostic
    chips (Room dew point, absolute humidity, and per-tent moisture delta).
  - Column 3: 24-hour room **Activity** `logbook` covering room status, window
    contacts, and room actuators. Live room `CONFIG` limits (mold ceiling,
    comfort temperatures, HRV bounds, and room quiet hours) are edited inline
    on the **Settings** tab.
- **Built-In Bilingual Field Guide Tab (`field-guide`):** Appended
  automatically when enabled (default: on), hosting
  `custom:kraut-control-field-guide-card` (following HA's language) across six
  tabs:
  - **Diagnostics:** 27 illustrated leaf-symptom & pest triage cases with
    desktop Master-Detail / mobile carousel SVGs, live sensor chips, and
    one-click AI handoff.
  - **AI Grow Check** *(when an `ai_task.*` entity is linked)*: Bilingual
    prompt chips, selectable telemetry sources, ephemeral user photo uploads,
    stateless follow-up chat (up to `6` turns over `ai_task.generate_data` with
    frozen turn-1 telemetry + optional *Refresh live data*), cancelable
    requests, and explicit **Save to journal**.
  - **Calculators:** Live-sync PPFD↔DLI, Leaf VPD/dew-point, Night-Spike &
    `g/m³` air exchange, and EC↔PPM / RO water mix calculators.
  - **Targets:** Phase & substrate matrices, progression & VWC charts, live
    chips, and a collapsible `60/60` checklist.
  - **My Setup & Advisor:** Top-first upgrade recommendations, warmup progress
    bar, and tent-scoped `T0`–`T4` setup matrix.
  - **Handbook & Glossary:** 11 icon-indexed chapters plus a searchable 80-term
    bilingual glossary with category filters.
- **Dedicated Admin-Only Settings Tab (`settings`):** Appended automatically
  for Home Assistant administrators as a top-level `mdi:cog-outline` tab
  hosting `custom:kraut-control-settings-card` (hidden from non-admin users in
  the built-in dashboard, with an administrator-only guard on standalone views):
  - Calm **Master-Detail workspace** on desktop (sticky left category rail
    grouped into **Overview**, **Control & Climate**, **Modules & Room**, and
    **Sensors & System**) collapsing into a compact category selector on mobile,
    paired with a single-scope switcher (each growbox, deduplicated shared
    **Lung Room** scopes, and **Global**), bidirectional return links back to
    the active Growbox or Lung Room, session state memory, and instant
    cross-scope bilingual search across settings, terms, and entity IDs.
  - Progressive disclosure: **Active limits** Tier-1 banner & Smart View with
    1-click jump, **Changed** Smart View with inline default captions, opt-in
    **Expert** toggle hiding advanced and HA-disabled controls until needed,
    collapsible inactive contextual blocks (manual targets in Autopilot,
    leaf-temp offsets when an IR sensor is active), paired Min/Max and
    Start/End range controls, an inline **Shift lights-on time gradually**
    trigger under **Light & photoperiod**, and compact **Hardware &
    Integration** sections.
  - Direct inline editing for both live `EntityCategory.CONFIG` entities and
    validated scalar `entry.options` (with inline confirmation for
    mid-run-risky or reloading edits and one-tap per-row reset to defaults),
    plus a collapsible per-growbox **Export / Import** drawer for pure scalar
    JSON backups and dry-run diff-previewed imports.

## Zero-Setup Sidebar Dashboard (Default)

By default, KrautControl automatically registers a live **KrautControl**
(`mdi:sprout`) dashboard directly in your Home Assistant left sidebar as soon as
your first growbox is set up — no YAML copy-pasting required.

- Every time you add a growbox, Lung Room, irrigation zone, camera, or curing
  jar — or switch growth phases, operating modes, or VPD offsets — the
  dashboard updates itself automatically in open browser tabs (without dropping
  the sidebar panel during single-tent reloads).
- Tab titles, section headings, confirmation dialogs, and all 14 custom cards
  automatically adapt to each logged-in user's Home Assistant profile language
  (including English and German) via the built-in dashboard strategy, status
  tiles reflect active emergency/override/standby colors truthfully, and
  **Advisor** mode displays live control recommendations directly on the status
  card.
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
  filter** wear with guarded reset, and inline-confirmed **Finish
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
      section: phase_tip         # overview | cockpit | camera | canopy | lighting | light_cycle | airflow | actuators | offsets | irrigation | drying_curing | telemetry | energy | journal | phase_tip | activity | lung_room | field_guide | settings
      column_span: 2             # optional: forwards 24-column packing to actuators, offsets & journal
```

*(Note: `section: cockpit` embeds the Tent Camera card at the bottom by default
for backwards compatibility and omits the subview Navigation and compact
**Run & journal** cards; use `section: camera` for a separate Tent Camera
section and `section: telemetry` for the Run card in custom section layouts.)*

## Option C — Standalone Self-Hydrating Cards (Lovelace Card Picker)

All fourteen Lit custom cards register themselves in Home Assistant's visual **Add
Card** picker (`window.customCards`) and hydrate their live configuration
automatically via WebSocket:

- **KrautControl Controller Status (`custom:kraut-control-status-card`):**
  Home Assistant–aligned controller status card with integrated active P0/P1
  problem alerts, live pause/hold/inspection countdowns, semantic accent bar,
  `P0`–`P4` priority tooltip, discrete `P3` climate-conflict balance chip with
  tooltip (`0 px` footprint when healthy), paused-device counter, optional live
  telemetry & active climate-actuator chips (`show_telemetry: true`), and
  direct **Resume Autopilot** button (`entity` or `growbox` optional when only
  1 growbox is configured).

  ```yaml
  type: custom:kraut-control-status-card
  growbox: Flower Tent 1            # optional when only 1 growbox is configured
  show_telemetry: true              # optional: show stability, CO2, power, Lung Room & climate actuators
  lung_room_path: /custom/rooms     # optional override (or null to force more-info instead of navigation)
  devices_path: /custom/devices     # optional override for Devices & control alert jumps
  journal_path: /custom/journal     # optional override for Run & journal alert jumps
  field_guide_path: /lovelace/guide # optional override for P0-P4 Handbook Ch. 10 link
  context_links:                    # optional Lung Room quick-jump chips back to linked growboxes
    - label: Flower Tent 1
      path: /kraut-control/flower-tent-1
  ```

- **KrautControl Subview Navigation (`custom:kraut-control-nav-card`):**
  Compact cockpit jump card linking directly into the **Run & Journal** and
  **Devices & Control** subviews with live day/photo/note counts, carbon-filter
  wear (`Filter 85%` / `Filter due`), and deduplicated paused/fault badges.
  Automatically resolves built-in subview URLs when added standalone via the
  Lovelace Card Picker (omitting dead links if the sidebar dashboard is
  disabled):

  ```yaml
  type: custom:kraut-control-nav-card
  growbox: Flower Tent 1         # optional when only 1 growbox is configured
  journal_path: /custom/journal  # optional override for custom dashboards
  devices_path: /custom/devices  # optional override for custom dashboards
  show_journal: true             # optional (default: true)
  show_devices: true             # optional (default: true)
  ```

- **KrautControl Climate History (`custom:kraut-control-climate-chart-card`):**
  Interactive Recorder history chart with selectable `Leaf VPD | Temp | RH`
  tabs, integrated live horizontal target gauge, `6h` / `24h` / `7d` range
  buttons, active target band shading, dark-period intervals, mold/carbon-filter
  ceiling markers, subtle min–max control-probe spread band and optional
  **"Sensors"** legend toggle for per-placement probe lines on multi-probe
  tents, compact `ΔT` vertical stratification chip with top↔bottom tooltip,
  keyboard/touch scrubbing, and instant WebSocket push updates:

  ```yaml
  type: custom:kraut-control-climate-chart-card
  growbox: Flower Tent 1         # optional when only 1 growbox is configured
  scope: growbox                 # optional: growbox | lung_room (default: growbox)
  default_metric: vpd            # optional: vpd | temp | rh (default: vpd; temp on lung_room)
  default_range: 24h             # optional: 6h | 24h | 7d (default: 24h)
  show_header: true              # optional (default: true)
  ```

- **KrautControl 24h Light Cycle (`custom:kraut-control-light-cycle-card`):**
  Compact 24-hour SVG photoperiod bar with overnight wrap support, moving live
  time marker, keyboard/touch scrubbing, sunrise/sunset ramps, Pre-Dark Purge,
  quiet hours, flowering dark-period guard badge, active gradual lights-on shift
  banner with one-click cancel, `0/24` & `24/0` handling, and DST-safe next
  switch countdown:

  ```yaml
  type: custom:kraut-control-light-cycle-card
  growbox: Flower Tent 1         # optional when only 1 growbox is configured
  show_header: true              # optional (default: true)
  suppress_redundant_alerts: false  # optional: hide alerts already shown by Status Card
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
  field_guide_path: /lovelace/guide  # optional override for P0-P4 Handbook & My Setup handoffs
  ```

- **KrautControl Phase Tip (`custom:kraut-control-phase-tip-card`):** Displays
  live contextual phase targets, custom-recipe/offset deviations, growth-stage
  substrate VWC guidance (omitted during post-harvest `drying`/`curing`),
  reliable **Open Field Guide** navigation (automatically hidden when the
  sidebar Field Guide tab is disabled unless overridden), and direct in-app
  Handbook chapter links (falling back to GitHub when the Field Guide tab is
  unavailable), refreshing live whenever the growbox switches phases or targets:

  ```yaml
  type: custom:kraut-control-phase-tip-card
  growbox: Flower Tent 1         # optional when only 1 growbox is configured
  show_header: true              # optional (default: true)
  field_guide_path: /lovelace/guide  # optional override for custom Field Guide tabs
  ```

- **KrautControl Field Guide (`custom:kraut-control-field-guide-card`):**
  Zero-config hydration for standalone placement on any dashboard:

  ```yaml
  type: custom:kraut-control-field-guide-card
  initial_tab: calculators       # optional: diagnostics | ai_check | calculators | targets | setup | chapters
  growbox: Flower Tent 1         # optional pre-selected growbox
  ```

- **KrautControl Grow Journal & Photo Timeline
  (`custom:kraut-control-journal-card`):** Run switcher across active and
  archived runs, calm 1-line run metadata with inline editor, unified
  backdatable journal entries with text-first composer, progressive preset and
  custom tags, optional Markdown details, trichome splits, automatic climate
  context, and lights-on camera snapshots (strictly honoring the flowering
  dark-period guard — every entry, including snapshots and phase-change
  headers, shares unified star, edit, and delete actions via a compact `⋮`
  menu), sleek phase progress bar and calendar, phase-grouped `Timeline` and
  responsive `Photos` gallery tabs with consistent **Starred** filtering,
  lightbox & timelapse GIF viewer, collapsible **Filter** drawer (search,
  tags, and **With photos**), and a dedicated Markdown/JSON/ZIP export drawer
  with an **Include hourly climate data & `climate.csv`** toggle (on by
  default for rich ZIP archives and Markdown day/night sparkline summaries):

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
  growbox: Flower Tent 1            # optional when only 1 growbox is configured
  show_header: true                 # optional (default: true)
  suppress_redundant_alerts: false  # optional: hide lockout/drift alerts already shown by Status Card
  ```

- **KrautControl Drying & Curing (`custom:kraut-control-curing-card`):**
  Harvest-stage overview shown automatically during `drying` / `curing` or when
  curing containers are configured (automatically promoted into Column 3 on
  dedicated drying tents without a grow light). Displays Drying
  `60/60` day count, 24-hour passive equilibrium progress with honest reset and
  status feedback, clickable live `60/60` Temp/RH target-band chips, curing
  day/week context (even before adding jar subentries), top-first **Burp
  needed** alerts, shared-scale `58–62% RH` bullet gauges with `< 55%` stall,
  burp-threshold markers, and a flat gauge legend, jar temperature probes
  (including offline state), persistent last-burped timestamps, an interactive
  Grow Journal burp picker, and a visual Card Picker config form:

  ```yaml
  type: custom:kraut-control-curing-card
  growbox: Drying Tent 60/60        # optional when only 1 growbox is configured
  show_header: true                 # optional (default: true)
  suppress_redundant_alerts: false  # optional: hide burp alerts already shown by Status Card
  journal_path: /kraut-control/drying-tent-60-60-journal  # optional custom-dashboard override
  ```

- **KrautControl Run, Energy & Maintenance (`custom:kraut-control-run-card`):**
  Calm, tabbed Grow Journal sidebar card keeping Tier-1 alerts (overdue carbon
  filter, phase plan end reached, active gradual lights-on shift with guarded
  cancel, and open harvest slot) and active run/phase days (`Phase day 10/14`)
  pinned above three focused tabs (with optional `initial_tab` selection):
  **Overview** (**Current** vs. **Run average** climate stability, clickable
  1-line Harvest/Plan & Energy teasers, humidity-weighted **Carbon filter** wear
  bar with guarded `kraut_control.reset_carbon_filter_wear` reset, and
  inline-confirmed **Finish run (Drying)** / **Finish drying (Curing)** (with
  optional `dry_yield_grams` entry) / **New run** actions), **Plan & Harvest**
  (decluttered advisory **Harvest readiness** with unified target-day button,
  flat trichome quick-logger & trend, live 2-item pre-harvest checklist,
  segmented harvest-slot switch, and direct **Finish run (Drying)** trigger,
  plus proportional **Phase plan** bar, flat phase list, and inline editor),
  and **Energy** (capability-gated — live deduplicated wattage with honest
  unavailable status, paired **This run** cost/kWh + **Forecast** KPI tiles,
  compact lifetime total, and *"Where does my power go?"* role breakdown bar),
  with a visual Card Picker configuration form:

  ```yaml
  type: custom:kraut-control-run-card
  growbox: Flower Tent 1         # optional when only 1 growbox is configured
  show_header: true              # optional (default: true)
  compact: false                 # optional: read-only cockpit summary without tabs/lifecycle actions
  navigation_path: /kraut-control/flower-tent-1-journal  # optional teaser target in compact mode
  initial_tab: overview          # optional: overview | plan | energy (default: overview)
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
  growbox: Flower Tent 1            # optional when only 1 growbox is configured
  show_camera: true                 # optional (default: true)
  navigation_path: flower_tent_1    # optional custom-dashboard view path override
  field_guide_path: /lovelace/guide # optional override for P0-P4 Handbook Ch. 10 link
  ```

- **KrautControl Tent Camera (`custom:kraut-control-camera-card`):**
  Dedicated growbox camera card (capability-gated — rendered automatically
  in Column 3 when at least one tent camera is configured) combining live / periodic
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
  Admin-only searchable Master-Detail Settings Hub consolidating global
  settings, deduplicated shared Lung Rooms, and all 13 growbox topic groups
  with **Active limits** & **Changed** Smart Views, opt-in **Expert** toggle,
  collapsible inactive contextual blocks, paired Min/Max & Start/End range
  controls, compact **Hardware & Integration** sub-blocks, direct inline
  editing for both `EntityCategory.CONFIG` entities (`number`, `switch`,
  `select`) and validated scalar `entry.options` (with inline confirmation for
  mid-run-risky or reloading edits and one-tap per-row reset to defaults), and
  per-growbox scalar JSON export/import with dry-run diff preview:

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
3. Choose `format: yaml` (and optional `language: en` / `de`) and click
   **Perform action**.
4. Copy the returned `yaml` block into the **Raw configuration editor** of any
   Home Assistant dashboard and customize cards freely.

## Screenshots

All views adapt automatically to light and dark themes:

### Multi-Tent Overview

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/dashboard-overview-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./images/screenshots/dashboard-overview-light.webp">
  <img alt="KrautControl multi-tent overview dashboard" src="./images/screenshots/dashboard-overview-dark.webp">
</picture>

### Dedicated Lung Room

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/dashboard-lung-room-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./images/screenshots/dashboard-lung-room-light.webp">
  <img alt="KrautControl dedicated Lung Room dashboard" src="./images/screenshots/dashboard-lung-room-dark.webp">
</picture>

### Drying (`60/60`) & Curing Jars

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/dashboard-drying-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./images/screenshots/dashboard-drying-light.webp">
  <img alt="KrautControl Drying 60/60 and Curing Jars dashboard" src="./images/screenshots/dashboard-drying-dark.webp">
</picture>

### Tent Camera Card

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/dashboard-camera-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./images/screenshots/dashboard-camera-light.webp">
  <img alt="KrautControl Tent Camera card with recent snapshot strip, compare, and timelapse controls" src="./images/screenshots/dashboard-camera-dark.webp">
</picture>

### Irrigation & Root-Zone Card

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/dashboard-irrigation-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./images/screenshots/dashboard-irrigation-light.webp">
  <img alt="KrautControl Irrigation and Root-Zone card" src="./images/screenshots/dashboard-irrigation-dark.webp">
</picture>

### Grow Journal & Harvest Readiness

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/subview-journal-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./images/screenshots/subview-journal-light.webp">
  <img alt="KrautControl Grow Journal, timeline with trichome logs, phase tips, Harvest Readiness, and power breakdown" src="./images/screenshots/subview-journal-dark.webp" width="760">
</picture>

### Field Guide — Diagnostics

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/field-guide-diagnostics-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./images/screenshots/field-guide-diagnostics-light.webp">
  <img alt="KrautControl Field Guide symptom diagnostics" src="./images/screenshots/field-guide-diagnostics-dark.webp">
</picture>

### Field Guide — Calculators

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/field-guide-calculators-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./images/screenshots/field-guide-calculators-light.webp">
  <img alt="KrautControl Field Guide interactive calculators synced with live tent sensors" src="./images/screenshots/field-guide-calculators-dark.webp">
</picture>

### Field Guide — AI Grow Check (Read-Only)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/field-guide-ai-check-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./images/screenshots/field-guide-ai-check-light.webp">
  <img alt="KrautControl Field Guide read-only AI Grow Check tab with telemetry snapshot and follow-up chat" src="./images/screenshots/field-guide-ai-check-dark.webp">
</picture>

### Field Guide — My Setup & Advisor

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/field-guide-setup-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./images/screenshots/field-guide-setup-light.webp">
  <img alt="KrautControl My Setup and Hardware Advisor" src="./images/screenshots/field-guide-setup-dark.webp">
</picture>

### Field Guide — Targets & Progression

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/field-guide-targets-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./images/screenshots/field-guide-targets-light.webp">
  <img alt="KrautControl Field Guide targets and progression chart" src="./images/screenshots/field-guide-targets-dark.webp">
</picture>

### Field Guide — Handbook & Glossary

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/field-guide-handbook-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./images/screenshots/field-guide-handbook-light.webp">
  <img alt="KrautControl Field Guide handbook and 80-term glossary" src="./images/screenshots/field-guide-handbook-dark.webp">
</picture>

### Settings Hub

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/dashboard-settings-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./images/screenshots/dashboard-settings-light.webp">
  <img alt="KrautControl searchable admin Settings Hub showing live inline controls" src="./images/screenshots/dashboard-settings-dark.webp" width="760">
</picture>
