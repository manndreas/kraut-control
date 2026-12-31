# Built-In Multi-Tent Lovelace Dashboard

KrautControl includes a built-in Home Assistant `sections` dashboard strategy
(`custom:kraut-control`) requiring **zero** third-party Marketplace frontend
cards.

## Architecture

Dashboard layout and widget data are generated in Python via Home Assistant's
WebSocket API (`kraut_control/dashboard_config`,
`kraut_control/field_guide_config`, `kraut_control/phase_tip`,
`kraut_control/light_cycle`, `kraut_control/actuator_overview`,
`kraut_control/camera_overview`, `kraut_control/journal`,
`kraut_control/nav_summary`, `kraut_control/climate_targets`,
`kraut_control/irrigation_overview`, `kraut_control/curing_overview`,
`kraut_control/run_overview`, `kraut_control/growbox_overview`, `kraut_control/activity_history`,
`kraut_control/status_telemetry`, `kraut_control/ai_upload_photo`,
`kraut_control/save_ai_check_to_journal`, `kraut_control/snooze_action_hint`,
and the admin-only `kraut_control/settings_catalog`,
`kraut_control/update_setting`, `kraut_control/set_sensor_calibration`, `kraut_control/export_settings`,
`kraut_control/import_settings`, `kraut_control/issue_report`,
`kraut_control/reset_setup_recommendations`, and
`kraut_control/acknowledge_fire_shutdown`), paired with live server-push `subscribe_*`
subscriptions for all 14 reactive widget cards (while the Field Guide hydrates
on load and reads live `hass.states`). The TypeScript + Lit `esbuild` frontend
serves a tiny cache-busted ESM entry shell at
`/kraut_control_static/kraut-control-strategy.js` that lazy-loads immutable,
content-hashed card chunks from `/kraut_control_static/chunks/` on demand.

- **Multi-Tent Overview Tab (`overview`):** Appears automatically as the first
  tab (**All growboxes**) whenever `2` or more growboxes are configured (a
  2-column grid for 2 growboxes, 3 columns for 3+), rendering one compact
  `custom:kraut-control-overview-card` per growbox:
  - One-tap tent navigation with read-only phase/day and operating-mode pills,
    plus an assertive **`P0` fire-shutdown banner** with inline admin
    acknowledgement (once detectors clear) and top-first inline-expandable
    `P0`/`P1` and maintenance alerts
    (flowering dark-period light leaks, device or sensor faults, sensor-fusion
    degradation, tent and Lung-Room condensation/mold risks, irrigation
    lockouts, offline leak sensors, reservoir EC/pH/water-temperature drift,
    curing jar burp warnings, and carbon-filter replacement warnings with a
    `+N more` overflow counter).
  - Compact controller status with a `P0`–`P4` tooltip, discrete `P3`
    climate-conflict balance chip, *"Limited by your settings"* chip (hidden
    when healthy; escalates to *"Safety purge limited by max cap"* if a
    `P0`/`P1` safety purge is capped), live manual action hint chip (including
    the `prepare_heat_wave` advisory chip with `mdi:weather-sunny-alert`), and
    live pause/hold/inspection timers.
  - Target-band colored canopy KPIs (Temperature, Humidity, Leaf VPD), a
    contextual light / `60/60` equilibrium / curing jars and stability footer,
    and an optional compact camera snapshot preview (pausing background proxy
    polling during guarded flowering nights) that opens Home Assistant's native
    camera dialog on tap.
- **Clean 1-Screen Growbox Main Tab + Dedicated Subviews:** Each growbox opens
  with a calm, scannable 3-column cockpit. Monitor-only tents without lighting,
  camera, or irrigation automatically compact to a balanced 2-column layout,
  and the **Pause (30 min)** button is omitted when no tent or room actuators
  are bound. Direct hardware toggles and rarely changed `EntityCategory.CONFIG`
  sliders stay off the main autopilot screen and live in the dedicated
  **Settings** tab instead. The **Settings** tab uses a compact icon-only
  header (`mdi:cog-outline`), and once `4` or more growboxes are configured,
  **Lung Rooms** and **Field Guide** also compact to icon-only headers to keep
  the tab bar tidy.
  - **Column 1 — Cockpit & Telemetry:** Hosts
    `custom:kraut-control-status-card` (`show_telemetry: true`) with Material 3
    tonal surfaces, a circular `36 px` tinted header icon badge, an assertive
    **`P0` fire-shutdown banner** with inline admin acknowledgement (when a
    latched fire shutdown is active), integrated
    `P0`/`P1` and maintenance alerts (naming affected devices on faults), live
    pause/hold/inspection countdowns, interactive `P0`–`P4` priority preview
    tooltip linking directly to the priority-stack section of Field Guide
    Ch. 15, an attached `P3` conflict sub-strip beneath the status hero,
    *"Limited by your settings"*, startup-grace, and live manual action hint
    chips (including the `prepare_heat_wave` weather-forecast advisory with
    `mdi:weather-sunny-alert`), inline **Resume Autopilot**, a compact
    `<= 520 px` mobile climate strip, a calm pill-free typographic telemetry
    layout with inline clickable metrics (**Stability**, configured **CO₂**,
    total **Power**, active **Quiet hours** / **Door open** indicators, and
    linked **Lung Room** intake climate & feasibility), and a **Devices &
    control** block embedding indented live climate-actuator readouts and
    linking straight to `<tent>-devices` (`custom:kraut-control-nav-card`
    remains available for custom dashboards). Below sit confirmation-guarded
    **Operating mode** and **Growth phase** tiles (plus conditional **Manual
    target** tiles while **Operating mode** is `manual`), **Pause (30 min)**
    *(when tent or room actuators are bound)* and **Inspect (10 min)** *(when a
    grow light is configured)* tending buttons, and a compact read-only **Run &
    journal** card (`custom:kraut-control-run-card` with `compact: true`)
    linking directly to `<tent>-journal` while surfacing run/phase identity,
    compact note & photo count badges, advisory harvest/phase-plan progress,
    cost forecast, and a clickable carbon-filter bar deep-linking into the
    matching **Run & maintenance** section.
  - **Column 2 — Canopy & Root Zone:** Hosts
    `custom:kraut-control-climate-chart-card` (`Leaf VPD | Temp | RH` tabs,
    defaulting to `RH`/`Temp` during Drying & Curing, conditional leaf **Dew
    spread** heading badge in mold-risk phases or low margin, smooth live
    target gauge, borderless plot with tinted target band, dark shading,
    compact borderless legend chips, and `6h`–`7d` ranges with instant push
    updates) paired with **Irrigation & substrate** (or promoted **Drying &
    curing** during post-harvest `drying`/`curing` phases).
  - **Column 3 — Lighting & Camera:** Hosts the 24-hour graphical Light Cycle
    card (`custom:kraut-control-light-cycle-card` with safety/mismatch and
    active gradual lights-on shift banners, inline `Lamp` / `Photoperiod` /
    `Autoflower` / flowering-guard pills, sunrise/sunset ramps, dedicated
    Pre-Dark Purge & Quiet Hours sub-tracks, DST-safe countdown, and live `DLI`
    heading badge; on lightless tents with a PPFD/Lux probe, a `DLI` tile is
    shown instead), paired with the optional **Tent camera** card (with a
    non-overlapping live-region snapshot toast and 7-day compare panes/enlarge
    button opening stored snapshots in the lightbox even during guarded
    flowering dark periods; or **Drying & curing** / **Irrigation & substrate**
    when no camera is configured; lightless drying tents promote **Drying &
    curing** to the top of Column 3).
  - **Run & Journal Subview (`<tent>-journal`):** Wide 2-column layout
    combining the main journal stream with a lifecycle sidebar:
    - *Journal column:* Run switcher, 1-line run metadata strip (showing
      cultivar, genetics, plant count, genetics lineage chips — source mother
      on clone runs and total cuttings taken on mother runs — substrate note,
      `dry_yield_grams`, and `g/kWh`) with inline editor (including
      `expected_harvest_day`, `harvest_slot_preference`, and source mother
      lineage), collapsed `+ New entry` composer with an optional **Title** and
      single always-visible **Markdown content** area, progressive preset/custom
      tags (including the **`cuttings`** preset tag paired with a
      `cuttings_count` numeric input), backdating, structured 3-segment
      trichome inputs (`clear / cloudy / amber %`), run photo picker (up to `8`
      photos), and dark-period-guarded live photo capture. Entries render in a
      phase-grouped
      timeline (paginated at `8` entries on mobile `< 680 px`, `15` on desktop)
      with inline `timestamp · climate` readouts, folded phase-change headers,
      and unified `⋮` overflow actions (star, symmetric collapsible inline edit,
      and delete across every entry). Also includes dark-period-guarded
      **Snapshot now**, a phase progress bar, a collapsible monthly calendar,
      `Timeline | Photos` tabs with a consistent **Starred** toggle, a photo
      gallery with lightbox and timelapse playback, a unified **Filter** drawer
      (search, tags, and **With photos**), a mobile jump shortcut to the Run
      sidebar, and a contextual `MD` / `JSON` / `ZIP` export drawer (see
      [docs/EXPORT_FORMAT.md](./EXPORT_FORMAT.md)).
    - *Sidebar:* Tabbed **Run & maintenance** card
      (`custom:kraut-control-run-card` pinned at the top with Tier-1 alerts
      above **Overview**, **Plan & harvest** — or **Plan** outside flowering —
      and capability-gated **Energy** tabs). Features clickable 1-line
      Harvest/Plan and Energy teasers, Current vs. Run average stability,
      proportional **Phase plan** tracking actual completed phase durations
      (`✓`, muting unconfirmed genetics-default overdue alerts),
      flowering-stage **Harvest readiness** with trichome quick-logger, live
      Lung Room `60/60` checks, and direct **Finish run (Drying)** trigger,
      paired run/forecast energy KPIs & **Power breakdown by device** bar,
      carbon-filter wear & guarded reset, and inline-confirmed lifecycle
      actions (including optional dry-yield entry when finishing drying, **New
      run** options for run type `standard` / `mother`, initial phase including
      `propagation`, and a genetics lineage source-mother picker, plus
      **Mother-Plant Mode** showing a `rolling_30d` energy rate, hiding
      flip/harvest deadlines, and replacing *Finish run* with **Retire
      mother**). Followed by the streamlined live **Field Guide · Phase Tip**
      card
      (`custom:kraut-control-phase-tip-card`, when Field Guide is enabled).
  - **Devices & Control Subview (`<tent>-devices`):** Wide tent-scoped
    `custom:kraut-control-actuators-card` (`scope: tent`, `column_span: 2`)
    rendering controlled actuators as borderless Material 3 tonal tiles
    (`1`-column `< 680 px`, `2`-column `>= 680 px`) grouped by role — showing
    composite HRV supply/extract rows, state-aware **Actual → Target** display,
    localized reason, interactive `P0`–`P4` tooltip linking to Field Guide
    Ch. 15, compact **"Limited"** (1-tap `more-info` or admin **Settings**
    jump), **"At capacity"** (linking to Field Guide **My Setup**), and
    **"Short-cycling / oversized"** chips, circular tonal pause/extend/resume
    controls (`30 min`, `2 h`, `24 h`, or *Until resumed*), fault/pause badges,
    a grid-aligned **Climate sensors** list with per-probe placement badges
    and transparent calibration chips (`Raw → corrected` tooltips plus calm
    yearly recalibration reminders, including on monitor-only tents), and
    scope-isolated **Resume all** — with a compact **Activity** heading button
    linking straight to the tent's dedicated **Control Activity** subview
    (`<tent>-activity`, also reachable from the `mdi:history` icon button in
    the Cockpit heading and from the Climate History card). See
    [Where is each setting?](./CONTROLS.md#where-is-each-setting) for a
    complete lookup across live controls, the **Settings** tab, Options,
    Reconfigure, and Sub-entries.
  - **Control Activity Subviews (`<tent>-activity`, `lung-rooms-activity`,
    `activity`):** Unified Material 3
    `custom:kraut-control-activity-card` backed by Home Assistant's Recorder
    events plus an instant in-memory live buffer (zero extra database writes),
    offering `6h / 24h / 7d` windows, mutually exclusive category filter chips
    (**All · Safety · Climate · Irrigation · Manual & Phases**), zone switching
    (*Tent only*, *Tent + Lung Room*, *All zones*), day-grouped timelines with
    priority indicators, and one-tap `more-info` drill-downs.
  - **Live Manual Action Hints (Status & Overview cards):** Whenever a
    persistent manual intervention can help while automation is absent or at
    capacity (`>= 10 min`, or `>= 2 min` for empty/full humidifier or
    dehumidifier tanks — covering open/close window, briefly open tent door,
    refill/empty tank, check carbon filter, raise thermally dimmed light,
    prepare for an upcoming outdoor heat wave (`prepare_heat_wave`,
    `mdi:weather-sunny-alert`), or water a dry locked/monitor-only zone),
    `kraut-control-status-card` and
    `kraut-control-overview-card` show a single compact top-1 (`+N`) chip
    (`0 px` when inactive) with expected psychrometric benefit in the tooltip
    and one-click **Snooze 2 h** / **Dismiss** controls on the Status card.
    Hints are strictly advisory, respect Lung-Room quiet hours unless urgent,
    never suggest opening the tent during guarded flowering dark periods, and
    cool down for `6 h` if the climate error does not improve within `30 min`.
- **Dedicated Lung Room(s) Tab (`lung-rooms`):** Appears automatically when at
  least one `lung_room` subentry is configured (deduplicated by `room_key`
  across sharing growboxes) in 2 balanced columns per room:
  - *Column 1:* Zero-WS `custom:kraut-control-status-card` with assertive
    **`P0` fire-shutdown banner** and inline admin recovery flow, integrated
    `lung_room_mold_risk` alert, dynamic room pre-cooling subtitles, and
    clickable links back to participating growboxes, a heading **Activity**
    button linking to the room's dedicated Control Activity subview
    (`lung-rooms-activity`), plus window contacts and
    the room-scoped **Regulated room devices** card (with composite HRV
    `In % · Out %` odor negative-pressure targets, state-aware **Actual →
    Target** indicators, and Lung-Room **Climate sensors** rows with calibration
    and plausibility status).
  - *Column 2:* `custom:kraut-control-climate-chart-card` (`scope: lung_room`)
    with `Temp | RH | Air VPD` tabs, comfort band and mold-ceiling overlays,
    curated event markers, `6h`–`7d` Recorder history, an optional **Activity**
    shortcut button, and clickable diagnostic chips (**Dew point**,
    **Abs. humidity**, and per-tent moisture delta). Live room `CONFIG` limits
    (mold ceiling, comfort temperatures, HRV bounds, and room quiet hours) are
    edited inline on the **Settings** tab.
- **Built-In Bilingual Field Guide Tab (`field-guide`):** Appended
  automatically when enabled (default: on), hosting
  `custom:kraut-control-field-guide-card` (following each user's Home Assistant
  language) across up to six tabs:
  - **Diagnostics:** 27 illustrated leaf, root, and pest triage cases across
    5 plant zones with instant search, desktop Master-Detail / mobile carousel
    SVGs, live sensor chips, and one-click AI handoff (when AI Check is
    linked).
  - **AI Check** *(shown when at least one growbox links an `ai_task.*`
    entity)*: Strictly read-only analysis with bilingual prompt chips, up to
    `8` selectable telemetry sources (including optional dark-period-guarded
    lights-on tent camera frames with primary or all-cameras scope), ephemeral
    user photo uploads (up to `3` photos, auto-resized and deleted right after
    analysis), stateless follow-up chat (up to `6` turns via
    `kraut_control.analyze_growbox` over `ai_task.generate_data` with frozen
    turn-1 telemetry and an optional *Refresh live data* toggle), cancelable
    requests, and explicit **Save to journal** (single answer or full thread,
    with opt-in uploaded photos or a dark-period-guarded camera snapshot).
  - **Calculators:** Five calculators — four live-synced psychrometric/lighting
    tools (**PPFD ↔ DLI**, **VPD & dew point**, **Night & intake** `g/m³` air
    exchange, and **EC & RO mix**) plus the guided **Calibration** salt-test
    assistant (Greenspan 1977 NaCl / MgCl₂ temperature-compensated fixed points,
    raw-value live sensor selection, optional 2nd-point linearity check, and
    admin 1-click offset application).
  - **Targets:** Phase & substrate matrices (with day/night sun/moon icons in
    the **Temperature** column), progression & VWC charts, live chips, and a
    collapsible `60/60` checklist (auto-opened during `drying` and `curing`).
  - **My Setup** *(shown when growboxes are configured)*: Top-first
    evidence-based upgrade recommendations with an admin-gated **Reset
    recommendations** action, warmup progress bar, tent-scoped `T0`–`T4` setup
    matrix, and a direct **Open Settings Hub** shortcut.
  - **Handbook:** 16 icon-indexed chapters (`00`–`15`) grouped across 3 part
    filters plus a searchable 103-term bilingual glossary with 7 category
    filters, headline-first search ranking, and fully selectable/copyable text.
- **Dedicated Admin-Only Settings Tab (`settings`):** Appended automatically
  for Home Assistant administrators as a top-level `mdi:cog-outline` tab
  hosting `custom:kraut-control-settings-card` (hidden from non-admin users in
  the built-in dashboard and protected by an administrator-only guard on
  standalone views):
  - Calm **Master-Detail workspace** on desktop (sticky left category rail
    offset cleanly below HA's header bar, grouped into **Overview**, **Control
    & climate**, **Modules & room**, and **Sensors & system**) collapsing into
    a compact category selector and `⋯` overflow menu on mobile (`< 640 px`),
    paired with a single-scope switcher (each growbox, deduplicated shared
    **Lung Room** scopes, and **Global**), bidirectional return links back to
    the active growbox or Lung Rooms view, session state memory, and instant
    cross-scope bilingual search across settings, terms, and entity IDs.
  - Progressive disclosure: **Active limits** Tier-1 banner & Smart View with
    1-click jump, **Changed** Smart View with calm inline default captions,
    opt-in **Expert** toggle hiding expert and HA-disabled controls until
    needed, collapsible inactive contextual blocks (such as manual targets in
    Autopilot or leaf-temp offsets when an IR sensor is active), paired Min/Max
    and Start/End range controls, an inline **Shift lights-on time gradually**
    trigger under **Light & photoperiod**, inline **Genetics type** editing,
    per-sensor **Sensor calibration** (`±5 °C` / `±15%` RH) with an expandable
    **Salt test assistant** under **Sensors & placement**,
    and a read-only **Hardware wiring** overview linking cleanly to Home
    Assistant's native Reconfigure and Subentry flows.
  - Direct inline editing for both live `EntityCategory.CONFIG` entities and
    validated scalar `entry.options` (with tooltip-explained reload/mid-run
    metadata, inline confirmation for mid-run-risky or reloading edits, `25 s`
    WebSocket timeout protection, localized error reporting, and one-tap
    per-row reset to defaults), plus a redacted **Report issue** action and a
    collapsible per-growbox **Export / Import** drawer for pure scalar JSON
    backups and dry-run diff-previewed imports.

## Zero-Setup Sidebar Dashboard (Default)

By default, KrautControl automatically registers a live **KrautControl**
(`mdi:sprout`) dashboard directly in your Home Assistant left sidebar as soon
as your first growbox is set up — no YAML copy-pasting required.

- Every time you add a growbox, Lung Room, irrigation zone, camera, or curing
  jar — or switch growth phases, operating modes, or VPD offsets — the
  dashboard updates automatically in open browser tabs without dropping the
  sidebar panel during single-tent reloads.
- Tab titles, section headings, confirmation dialogs, and all 15 custom cards
  automatically adapt to each logged-in user's Home Assistant profile language
  (English and German) via the built-in dashboard strategy. Status tiles
  reflect active emergency, override, and standby states truthfully, and
  **Advisor** mode displays live control recommendations directly on the status
  card.
- On the built-in Growbox Cockpit, active `P0`/`P1` and maintenance alerts
  (**Flowering dark-period light leak**, **Device or sensor fault**, **Sensor
  fusion degraded**, **Condensation risk**, **Lung-Room mold risk**,
  **Irrigation lockout**, **Offline leak sensor**, **Reservoir nutrient
  drift**, **Curing burp needed**, and **Carbon filter replacement**) and live
  pause/hold/inspection countdowns consolidate top-first inside the **Controller
  Status** card alongside **Resume Autopilot** (while redundant top-level
  banners on the Light Cycle, Climate Chart, Irrigation, and Drying & Curing
  cards are suppressed automatically, keeping zone lockout/drift controls and
  per-jar burp indicators actionable in place).
- Authenticated 1-click `Markdown`, `JSON`, and `ZIP` report downloads run
  directly inside the **Grow Journal** export drawer without exposing public
  files under `www/`.
- To hide the automatic sidebar entry, toggle **Show KrautControl dashboard in
  Home Assistant sidebar** off under **Settings → Global** (applies immediately
  across all growboxes) or under **Configure → Control, quiet hours, expert
  offsets & dashboard → Dashboard, Field Guide & auto-export** (with multiple
  growboxes via Options, disable it on all growboxes to hide the shared sidebar
  entry).
- To hide the **Field Guide · Phase Tip** card and the **Field Guide** tab for
  a minimalist cockpit, toggle **Show Kraut Field Guide & contextual phase tips
  in dashboard** off in **Settings → Global** or in the same Options section.
  You can still place the standalone **KrautControl Field Guide** card
  (`custom:kraut-control-field-guide-card`) on any custom dashboard via the
  Lovelace Card Picker.

## Option A — Custom Strategy Dashboard

KrautControl also registers `/kraut_control_static/kraut-control-strategy.js`
with the Home Assistant frontend at startup, so you can embed the live strategy
in any custom dashboard:

1. Create a new dashboard in **Settings → Dashboards → Add Dashboard**, open
   its **Raw configuration editor** (three-dots menu), and paste:

   ```yaml
   strategy:
     type: custom:kraut-control
     title: KrautControl
     # language: en               # optional: en | de (defaults to user's HA language)
   ```

2. *(Fallback for custom YAML-mode Lovelace setups only)*: If your Home
   Assistant frontend manages Lovelace resources manually, add
   `/kraut_control_static/kraut-control-strategy.js` as a *JavaScript Module*
   under **Settings → Dashboards → Resources**.

Every time you add a growbox, irrigation zone, lung room, or curing jar, the
dashboard updates itself automatically.

## Option B — Modular View & Section Strategies in Your Own Dashboard

KrautControl also registers native Home Assistant **View** and **Section**
strategies under `custom:kraut-control`, so you can embed individual
KrautControl tabs or modular sections directly into your own `sections`
dashboards while keeping them live and capability-gated:

### Single View Strategy

```yaml
views:
  - strategy:
      type: custom:kraut-control
      view: growbox              # growbox | journal | devices | activity | overview | lung_rooms | field_guide | settings
      growbox: Flower Tent 1     # optional when only 1 growbox is configured
      # title: Flower Tent 1     # optional tab title override
      # icon: mdi:greenhouse     # optional tab icon override
      # path: flower_tent_1      # optional view path override
      # language: en             # optional: en | de
```

### Single Section Strategy

```yaml
sections:
  - strategy:
      type: custom:kraut-control
      growbox: Flower Tent 1     # optional when only 1 growbox is configured
      section: phase_tip         # overview | cockpit | camera | canopy | lighting | light_cycle | airflow | actuators | offsets | irrigation | drying_curing | telemetry | energy | journal | phase_tip | activity | lung_room | field_guide | settings
      # room: Living Room        # optional for section: lung_room (matches room name or key)
      column_span: 2             # optional (1–4): forwards wide packing to actuators, offsets, journal & activity
      # language: en             # optional: en | de
```

*(Note: `section: cockpit` embeds the Tent Camera card at the bottom by default
for backwards compatibility and omits the subview Navigation and compact
**Run & journal** cards; use `section: camera` for a separate Tent Camera
section and `section: telemetry` for the Run card in custom section layouts.)*

## Option C — Standalone Self-Hydrating Cards (Lovelace Card Picker)

All 15 Lit custom cards register themselves in Home Assistant's visual **Add
Card** picker (`window.customCards`) with built-in visual configuration forms
and automatic WebSocket hydration. Every card also accepts an optional
`language` (`en` / `de`) override, and all growbox-scoped cards except the
Settings Hub and Field Guide accept an optional `entity` fallback alongside
`growbox`.

- **KrautControl Controller Status (`custom:kraut-control-status-card`):**
  Home Assistant–aligned controller status card with a Material 3 `36 px`
  circular tinted status icon badge, assertive `P0` fire-shutdown banner with
  inline admin acknowledgement, integrated active `P0`/`P1` and maintenance
  alerts (using a hybrid `3 px` start accent, including named failing actuators
  and specific sensor plausibility fault details), live pause/hold/inspection
  countdowns, `P0`–`P4` priority tooltip, attached `P3` climate-conflict
  sub-strip, *"Limited by your settings"* and live manual action hint chips
  (including `prepare_heat_wave`, `0 px` when inactive), paused-device counter,
  optional calm typographic live telemetry & indented active climate-actuator
  readouts (`show_telemetry: true`; zero extra WebSocket traffic when
  `show_telemetry` is off and `entity` is set), and direct **Resume Autopilot**
  button (`entity` or `growbox` optional when only 1 growbox is configured):

  ```yaml
  type: custom:kraut-control-status-card
  growbox: Flower Tent 1             # optional when only 1 growbox is configured
  name: Flower Tent 1                # optional card title override
  show_telemetry: true               # optional (default: false): show stability, CO2, power, Lung Room & actuators
  lung_room_path: /custom/rooms      # optional override (or null to force more-info instead of navigation)
  devices_path: /custom/devices      # optional override for Devices & control alert jumps
  journal_path: /custom/journal      # optional override for Run & journal alert jumps
  field_guide_path: /lovelace/guide  # optional override for P0–P4 Handbook Ch. 15 link
  context_links:                     # optional Lung Room quick-jump chips back to linked growboxes
    - label: Flower Tent 1
      path: /kraut-control/flower_tent_1
  ```

- **KrautControl Subview Navigation (`custom:kraut-control-nav-card`):**
  Compact cockpit jump card linking directly into the **Run & journal** and
  **Devices & control** subviews with live day/photo/note counts, carbon-filter
  wear (`Filter 85%` / `Filter due`), and deduplicated paused/fault badges.
  Automatically resolves built-in subview URLs when added standalone via the
  Card Picker (omitting dead links if the sidebar dashboard is disabled):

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
  tabs (`Temp | RH | Air VPD` on `lung_room`), integrated live horizontal
  target gauge, `6h` / `24h` / `7d` range buttons, active target band shading,
  dark-period intervals, mold/carbon-filter ceiling markers, subtle min–max
  control-probe spread band and optional **"Sensors"** legend toggle for
  per-placement probe lines on multi-probe tents, compact `ΔT` / `ΔRH` vertical
  stratification chip with top↔bottom tooltip, clickable Lung-Room diagnostic
  chips, curated control-event markers with a one-click **"Events"** toggle and
  optional **"Activity"** shortcut button, keyboard/touch scrubbing, and instant
  WebSocket push updates:

  ```yaml
  type: custom:kraut-control-climate-chart-card
  growbox: Flower Tent 1            # optional when only 1 growbox is configured
  scope: growbox                    # optional: growbox | lung_room (default: growbox)
  default_metric: vpd               # optional: vpd | temp | rh (default: vpd; temp on lung_room)
  default_range: 24h                # optional: 6h | 24h | 7d (default: 24h)
  show_header: true                 # optional (default: true)
  activity_path: /custom/activity   # optional override (or null to hide the Activity button)
  suppress_mold_alert_banner: false # optional: hide sensor-offline / RH-ceiling banners already shown by Status Card
  ```

- **KrautControl Control Activity (`custom:kraut-control-activity-card`):**
  Unified Material 3 chronological timeline of control actions, safety cutoffs,
  irrigation pulses, manual overrides, and phase/mode changes across a growbox,
  a Lung Room, or all zones — backed by Recorder history plus an in-memory live
  ringbuffer with `6h` / `24h` / `7d` windows, category filter chips, zone
  switching, scroll-stable live updates, and one-tap `more-info` drill-downs:

  ```yaml
  type: custom:kraut-control-activity-card
  scope: growbox                    # optional: growbox | lung_room | all
  growbox: Flower Tent 1            # optional when scope is growbox
  room: Living Room                 # optional when scope is lung_room
  include_linked_lung_room: false   # optional: merge linked Lung Room events into a growbox feed
  default_range: 24h                # optional: 6h | 24h | 7d (default: 24h)
  show_header: true                 # optional (default: true)
  ```

- **KrautControl 24h Light Cycle (`custom:kraut-control-light-cycle-card`):**
  Compact 24-hour SVG photoperiod bar with overnight wrap support, moving live
  time marker, keyboard/touch scrubbing, sunrise/sunset ramps, dedicated
  Pre-Dark Purge and Quiet Hours sub-tracks, flowering dark-period guard badge,
  live lamp status and genetics chips, active gradual lights-on shift banner
  with one-click cancel, `0/24` & `24/0` handling, and DST-safe next switch
  countdown:

  ```yaml
  type: custom:kraut-control-light-cycle-card
  growbox: Flower Tent 1            # optional when only 1 growbox is configured
  show_header: true                 # optional (default: true)
  suppress_redundant_alerts: false  # optional: hide alerts already shown by Status Card
  ```

- **KrautControl Regulated Devices (`custom:kraut-control-actuators-card`):**
  Live overview of all regulated growbox, irrigation, and linked Lung-Room
  actuators (`Actual → Target`, localized reason, `P0`–`P4` priority,
  **"Limited"**, **"At capacity"**, and **"Short-cycling / oversized"** chips,
  tap for `more-info`, 1-click timed or indefinite pause/extend with `P0`
  safety preserved, and scope-isolated **Resume all**), plus a **Climate
  sensors** section with per-probe placement badges, calibration offset and
  recalibration-due chips, and **Implausible** fault badges with explanatory
  tooltips whenever a sensor is excluded from control:

  ```yaml
  type: custom:kraut-control-actuators-card
  growbox: Flower Tent 1             # optional when only 1 growbox is configured
  scope: all                         # optional: all | tent | lung_room (default: all)
  show_header: true                  # optional (default: true)
  field_guide_path: /lovelace/guide  # optional override for P0–P4 Handbook & My Setup handoffs
  ```

- **KrautControl Phase Tip (`custom:kraut-control-phase-tip-card`):** Displays
  live contextual phase targets, custom-recipe/offset deviations, growth-stage
  substrate VWC guidance (omitted during post-harvest `drying`/`curing`),
  **Open Field Guide** navigation (automatically hidden when the sidebar Field
  Guide tab is disabled unless overridden), and direct in-app Handbook chapter
  links (falling back to GitHub when the Field Guide tab is unavailable),
  refreshing live whenever the growbox switches phases or targets:

  ```yaml
  type: custom:kraut-control-phase-tip-card
  growbox: Flower Tent 1             # optional when only 1 growbox is configured
  show_header: true                  # optional (default: true)
  field_guide_path: /lovelace/guide  # optional override for custom Field Guide tabs
  ```

- **KrautControl Field Guide (`custom:kraut-control-field-guide-card`):**
  Zero-config hydration for standalone placement on any dashboard:

  ```yaml
  type: custom:kraut-control-field-guide-card
  initial_tab: calculators       # optional: diagnostics | ai_check | calculators | targets | setup | chapters (default: diagnostics)
  growbox: Flower Tent 1         # optional pre-selected growbox
  ```

- **KrautControl Grow Journal & Photo Timeline
  (`custom:kraut-control-journal-card`):** Run switcher across active and
  archived runs, calm 1-line run metadata (including genetics lineage chips for
  source mother and total cuttings taken) with inline editor, unified
  backdatable journal entries with an optional **Title** and single
  always-visible **Markdown content** composer, progressive preset and custom
  tags (including the **`cuttings`** tag + `cuttings_count` input), trichome
  splits, automatic climate context, and lights-on camera snapshots (strictly
  honoring the flowering
  dark-period guard). Every entry — including snapshots and phase-change
  headers — shares unified star, edit, and delete actions via a compact `⋮`
  menu. Includes a phase progress bar and calendar, phase-grouped `Timeline`
  and responsive `Photos` gallery tabs with consistent **Starred** filtering,
  lightbox & timelapse GIF viewer, collapsible **Filter** drawer (search, tags,
  and **With photos**), and a Markdown/JSON/ZIP export drawer with an **Include
  hourly climate data & `climate.csv`** toggle (on by default for rich ZIP
  archives and Markdown day/night sparkline summaries):

  ```yaml
  type: custom:kraut-control-journal-card
  growbox: Flower Tent 1         # optional when only 1 growbox is configured
  show_header: true              # optional (default: true)
  ```

- **KrautControl Irrigation & Root Zone
  (`custom:kraut-control-irrigation-card`):** Multi-zone irrigation overview
  with dynamically padded substrate-aware VWC target-band gauges and mode-aware
  tooltips, clock-skew-safe live pulse and soak countdowns, daytime-window-aware
  interval forecasts, daily runtime budget bars, clickable EC, pH, and water
  temperature reservoir chips with per-metric drift highlights, Tier-1 offline
  leak-sensor and Advisor banners, honest offline/paused pump-valve and active
  lockout-fault warnings, and inline confirmation bars for **Water now** and
  **Reset lockout**:

  ```yaml
  type: custom:kraut-control-irrigation-card
  growbox: Flower Tent 1            # optional when only 1 growbox is configured
  show_header: true                 # optional (default: true)
  suppress_redundant_alerts: false  # optional: hide top-level offline leak-sensor banner when Status Card is present
  ```

- **KrautControl Drying & Curing (`custom:kraut-control-curing-card`):**
  Harvest-stage overview shown automatically during `drying` / `curing` or when
  curing containers are configured (promoted directly under Canopy & Leaf VPD
  on lit tents during post-harvest phases, and to the top of Column 3 on
  dedicated drying tents without a grow light). Displays Drying `60/60` day
  count, 24-hour passive equilibrium progress with honest reset and status
  feedback, clickable live `60/60` Temp/RH target-band chips, curing day/week
  context (even before adding jar subentries), top-first **Burp needed**
  alerts, shared-scale `58–62% RH` bullet gauges with `< 55%` stall and
  burp-threshold markers plus a flat gauge legend, jar temperature probes
  (including offline state), persistent last-burped timestamps, and an
  interactive Grow Journal burp picker:

  ```yaml
  type: custom:kraut-control-curing-card
  growbox: Drying Tent 60/60                               # optional when only 1 growbox is configured
  show_header: true                                        # optional (default: true)
  suppress_redundant_alerts: false                         # optional: hide top-level burp banner when Status Card is present
  journal_path: /kraut-control/drying_tent_60_60-journal   # optional custom-dashboard override
  ```

- **KrautControl Run, Energy & Maintenance (`custom:kraut-control-run-card`):**
  Calm, tabbed Grow Journal sidebar card keeping Tier-1 alerts (overdue carbon
  filter, phase plan end reached, active gradual lights-on shift with guarded
  cancel, and open harvest slot) and active run/phase days (`Phase day 10/14`)
  pinned above three focused tabs (with optional `initial_tab` selection):
  **Overview** (**Current** vs. **Run average** climate stability, clickable
  1-line Harvest/Plan & Energy teasers, humidity-weighted **Carbon filter**
  wear bar with guarded `kraut_control.reset_carbon_filter_wear` reset, and
  inline-confirmed **Finish run (Drying)** / **Finish drying (Curing)** — with
  optional `dry_yield_grams` entry — and **New run** actions with run-type
  selection `standard` / `mother`, initial phase including `propagation`, and
  a genetics lineage source-mother picker; in **Mother-Plant Mode**, flip and
  harvest deadlines stay hidden, **Finish run** becomes **Retire mother**, and
  energy forecasting switches to a `rolling_30d` rate), **Plan &
  harvest** (decluttered advisory **Harvest readiness** with unified target-day
  button, flat trichome quick-logger & trend, live 2-item pre-harvest
  checklist, segmented harvest-slot switch, and direct **Finish run (Drying)**
  trigger, plus proportional **Phase plan** bar, flat phase list, and inline
  editor), and **Energy** (capability-gated — live deduplicated wattage with
  honest unavailable status, paired **This run** cost/kWh + **Forecast** /
  `rolling_30d` KPI tiles, compact lifetime total, and **Power breakdown by
  device** bar):

  ```yaml
  type: custom:kraut-control-run-card
  growbox: Flower Tent 1                                # optional when only 1 growbox is configured
  show_header: true                                     # optional (default: true)
  compact: false                                        # optional: read-only cockpit summary without tabs/lifecycle actions
  navigation_path: /kraut-control/flower_tent_1-journal # optional teaser target in compact mode
  initial_tab: overview                                 # optional: overview | plan | energy (default: overview)
  ```

- **KrautControl Growbox Overview (`custom:kraut-control-overview-card`):**
  Compact Mission-Control summary for multi-tent setups or home dashboards with
  1-tap navigation into the growbox view, read-only phase + phase-day and
  operating-mode pills, top-first inline-expandable `P0`/`P1` and maintenance
  alerts with `+N more` overflow counter, compact controller status with
  `P0`–`P4` tooltip, discrete `P3` climate-conflict balance, *"Limited by your
  settings"*, and live manual action hint chips, and clock-skew-safe live
  pause/hold/inspection timers, 3 target-band colored climate KPIs (`Temp`,
  `Humidity`, `Leaf VPD`), a contextual light / `60/60` equilibrium / curing
  jars + stability footer, and an optional compact camera snapshot preview
  opening Home Assistant's native camera dialog:

  ```yaml
  type: custom:kraut-control-overview-card
  growbox: Flower Tent 1             # optional when only 1 growbox is configured
  show_camera: true                  # optional (default: true)
  navigation_path: flower_tent_1     # optional custom-dashboard view path override
  field_guide_path: /lovelace/guide  # optional override for P0–P4 Handbook Ch. 15 link
  ```

- **KrautControl Tent Camera (`custom:kraut-control-camera-card`):**
  Dedicated growbox camera card (capability-gated — rendered automatically in
  Column 3 when at least one tent camera is configured) combining live /
  periodic camera view (auto-paused when the browser tab is hidden), strict
  flowering dark-period protection (showing the latest saved snapshot behind a
  protected overlay, with an explicit live opt-in only outside guarded
  flowering dark periods), run-day/phase/photo-count header, multi-camera tabs
  (`>= 2` cameras), guard-aware **Snapshot** button with `5 s` cooldown,
  side-by-side **Compare** mode (`>= 5` days snapshot span, targeting 7 days),
  **Timelapse** playback, **Open camera details** (`more-info`) shortcut, a
  **Diagnostics** deep-link into the Field Guide, and a lazy-loaded 6-photo
  recent strip with Lightbox starring and Journal jump:

  ```yaml
  type: custom:kraut-control-camera-card
  growbox: Flower Tent 1             # optional when only 1 growbox is configured
  show_header: true                  # optional (default: true)
  journal_path: flower_tent_1-journal  # optional Journal subview shortcut
  field_guide_path: /lovelace/guide  # optional override for Diagnostics Field Guide shortcut
  ```

- **KrautControl Settings Hub (`custom:kraut-control-settings-card`):**
  Admin-only searchable Master-Detail Settings Hub consolidating **Global**
  settings, deduplicated shared **Lung Room** scopes, and all 13 growbox topic
  groups (`sensors_placement`, `light_photoperiod`, `exhaust`, `circulation`,
  `climate_vpd`, `appliances`, `quiet_hours`, `lung_room`, `irrigation`,
  `curing`, `device_wiring`, `auxiliary_safety`, `camera_export`) with **Active
  limits** & **Changed** Smart Views, opt-in **Expert** toggle, collapsible
  inactive contextual blocks, paired Min/Max & Start/End range controls,
  compact **Hardware & integration** sub-blocks, direct inline editing for both
  `EntityCategory.CONFIG` entities (`number`, `switch`, `select`) and validated
  scalar `entry.options` (with inline confirmation for mid-run-risky or
  reloading edits and one-tap per-row reset to defaults), and per-growbox
  scalar JSON export/import with dry-run diff preview:

  ```yaml
  type: custom:kraut-control-settings-card
  scope: all                     # all | global | growbox | <topic_group> (default: all)
  growbox: Flower Tent 1         # optional when scope is growbox or a topic group
  show_header: true              # optional (default: true)
  ```

- **KrautControl Control Activity (`custom:kraut-control-activity-card`):**
  Unified chronological timeline combining growbox and Lung-Room safety,
  climate, irrigation, and manual lifecycle events with `6h` / `24h` / `7d`
  range switching, mutually exclusive category filter chips with live counts,
  multi-zone / linked Lung-Room scope switching, a header `P0`–`P4` priority
  legend linking to Field Guide Ch. 15, scroll- and focus-stable live-update
  buffering, 50-item pagination, and one-tap `more-info` entity drill-down:

  ```yaml
  type: custom:kraut-control-activity-card
  scope: all                     # optional: all | growbox | lung_room (default: all)
  growbox: Flower Tent 1         # optional when scope is growbox
  room: Grow Room                # optional when scope is lung_room
  include_linked_lung_room: false # optional: include linked Lung Room alongside growbox
  default_range: 24h             # optional: 6h | 24h | 7d (default: 24h)
  show_header: true              # optional (default: true)
  field_guide_path: /lovelace/guide # optional override for P0–P4 Handbook Ch. 15 link
  ```

## Option D — Export Editable YAML / JSON (Zero JS Resource Needed)

If you prefer a standard user-editable dashboard without registering a frontend
resource:

1. Open **Developer Tools → Actions**.
2. Select **KrautControl: Export Lovelace dashboard config**
   (`kraut_control.export_dashboard_config`).
3. Choose `format: yaml` (or `json`, plus optional `language: en` / `de`) and
   click **Perform action**.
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

### Growbox Cockpit

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/dashboard-tent-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./images/screenshots/dashboard-tent-light.webp">
  <img alt="KrautControl growbox cockpit view showing controller status, Leaf VPD history, irrigation, 24h light cycle, and tent camera" src="./images/screenshots/dashboard-tent-dark.webp">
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

### Regulated Devices & Sensors

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/subview-devices-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./images/screenshots/subview-devices-light.webp">
  <img alt="KrautControl Regulated Devices subview showing actuator targets, power, reasons, P0 to P4 priority badges, and sensor placements" src="./images/screenshots/subview-devices-dark.webp">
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
  <img alt="KrautControl Field Guide handbook and 103-term glossary" src="./images/screenshots/field-guide-handbook-dark.webp">
</picture>

### Settings Hub

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/dashboard-settings-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="./images/screenshots/dashboard-settings-light.webp">
  <img alt="KrautControl searchable admin Settings Hub showing live inline controls" src="./images/screenshots/dashboard-settings-dark.webp" width="760">
</picture>
