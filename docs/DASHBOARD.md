# Built-In Multi-Tent Lovelace Dashboard

KrautControl includes a built-in Home Assistant `sections` dashboard strategy
(`custom:kraut-control`) requiring **zero** third-party Marketplace frontend cards.

## Architecture

All dashboard generation runs in Python via WebSocket
(`kraut_control/dashboard_config`, `kraut_control/field_guide_config`,
`kraut_control/phase_tip`, `kraut_control/light_cycle`,
`kraut_control/actuator_overview`, `kraut_control/journal`,
`kraut_control/nav_summary`, and `kraut_control/climate_targets`, plus live
server-push subscriptions `subscribe_nav`, `subscribe_actuators`,
`subscribe_light_cycle`, and `subscribe_journal`), paired with a code-split
TypeScript + Lit `esbuild` frontend (a tiny ESM entry shell at
`/kraut_control_static/kraut-control-strategy.js` that lazy-loads immutable
hashed card chunks on demand):

- **Multi-Tent Overview Tab:** Automatically appears as the first tab whenever
  `2` or more growboxes are configured, giving an aligned side-by-side status,
  conditional P0/P1 safety alerts, compact 3-up canopy vitals
  (Temperature / Humidity / Leaf VPD), mode/phase, and optional camera overview
  of your entire perpetual-harvest setup.
- **Clean 1-Screen Growbox Main Tab + Dedicated Subviews:** Each growbox opens
  with a calm, scannable cockpit using `custom:kraut-control-status-card` (two-line
  wrapped status, color accent bar, and inline **Resume** button on holds/pauses),
  conditional P0/P1 alerts, a Leaf-VPD gauge, the interactive
  `custom:kraut-control-climate-chart-card` (selectable `Leaf VPD | Temp | RH`
  tabs with live values, green target band, dark-period shading, and `6h–7d`
  range selector), the 24-hour graphical Light Cycle card (with visible
  `Photoperiod` / `Autoflower` genetics badge, live marker, ramps, Pre-Dark Purge,
  and DST-safe countdown), optional camera, **Run Telemetry & Projected Cost**,
  and live **Navigation Jump Cards** (`custom:kraut-control-nav-card`) into two
  dedicated subviews (keeping direct hardware toggles off the autopilot main
  screen):
  - **Grow Journal & Timeline Subview (`<tent>-journal`):** Wide layout with
    run switcher, inline run metadata editor (including `dry_yield_grams` and
    `g/kWh`), genetics badge, collapsed `+ New entry` composer with optional
    backdating, inline edit/delete for entries, direct `Snapshot now` (strictly
    honoring the flowering dark-period guard), two-level interactive phase/day &
    calendar timeline with daily min/avg/max climate summary, lightbox with
    snapshot delete, timelapse GIF viewer, and bundled `MD` / `JSON` / `ZIP`
    exports.
  - **Devices & Control Subview (`<tent>-devices`):** Responsive tabular
    `custom:kraut-control-actuators-card` grouped by role (with composite HRV
    supply/extract row, actual → target, localized reason, `P0`–`P4` priority,
    pause/extend/resume controls, and `Resume all`), plus clearly labeled
    **Fine Offsets** (phase temperature/VPD offsets) and a 24-hour **Activity**
    `logbook` card.
- **Dedicated Lung Room(s) Tab (`lung-rooms`):** Automatically appears whenever
  at least one `lung_room` subentry is configured (deduplicated by `room_key`
  across sharing growboxes), centralizing arbiter status, participating tents,
  window contacts, 24-hour room climate sparklines, a room-scoped **Regulated
  Devices** card (showing composite HRV `In % · Out %` supply/extract targets
  when odor negative pressure is active), and live room `CONFIG` inline tuning
  controls (mold RH ceiling, min/max room comfort temperatures, min/max HRV
  ventilation speeds, and room quiet-hours toggle + quiet ventilation ceiling).
- **Built-In Bilingual Field Guide Tab (`field-guide`):** Automatically
  appended when enabled (default: on), hosting the zero-dependency interactive
  `custom:kraut-control-field-guide-card` across six focused tabs:
  **Diagnostics** (27-case leaf-symptom & pest triage with SVG illustrations and
  one-click AI handoff), dedicated **AI Grow Check** (shown when an `ai_task.*`
  entity is linked, with bilingual prompt chips, selectable telemetry sources,
  ephemeral user photo uploads, and XSS-safe Markdown output), **Calculators**
  (pill-switched 2-column layout for PPFD↔DLI, Leaf VPD/dew-point, Night-Spike &
  `g/m³` air exchange, and EC↔PPM / RO water mix, synced live with the active
  tent), **Targets** (clean live-in-row phase & substrate matrices with
  progression charts), **My Setup & Advisor** (`T0`–`T4` color-coded setup
  tiers and data-driven hardware advice), and **Handbook & Glossary**
  (single-column 11-chapter guide + 80-term bilingual, fault-tolerant searchable
  glossary with category pills), automatically following Home Assistant's
  configured language.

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
- Active override/pause countdowns, **Resume autopilot**, **Flowering
  dark-period light leak**, **Device or sensor fault**, **Condensation risk**,
  **Irrigation lockout reset**, and **Curing burp** banners use native Lovelace
  conditional `visibility` so your screen stays clean during normal operation.
- The **Run Telemetry & Energy** section includes confirmation-protected
  **Finish run (Drying)**, **Finish drying (Curing)**, and **Start new run**
  buttons with phase-aware visibility plus an authenticated 1-click **Download
  Grow Report** card (`Markdown` or `JSON` for the current interim run,
  latest finished run, or all runs directly in the browser without exposing
  public files under `www/`).
- If you prefer to hide the automatic sidebar entry, toggle **Show KrautControl
  dashboard in Home Assistant sidebar** off under **Configure → Control, Leaf
  VPD & Quiet Hours** (with multiple growboxes, disable it on all growboxes to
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
      view: growbox              # growbox | journal | devices | overview | lung_rooms | field_guide
      growbox: Flower Tent 1     # optional when only 1 growbox is configured
```

### Single Section Strategy

```yaml
sections:
  - strategy:
      type: custom:kraut-control
      growbox: Flower Tent 1     # optional when only 1 growbox is configured
      section: phase_tip         # cockpit | canopy | lighting | light_cycle | airflow | actuators | offsets | irrigation | drying_curing | telemetry | energy | journal | phase_tip | activity | lung_room | field_guide
```

## Option C — Standalone Self-Hydrating Cards (Lovelace Card Picker)

All nine Lit custom cards register themselves in Home Assistant's visual **Add
Card** picker (`window.customCards`) and hydrate their live configuration
automatically via WebSocket:

- **KrautControl Controller Status (`custom:kraut-control-status-card`):**
  Multi-line wrapping controller status card with semantic accent bar, `P0`–`P4`
  priority tooltip, paused-device counter, and direct **Resume Autopilot**
  button on holds or pauses (`entity` or `growbox` optional when only 1 growbox
  is configured).

- **KrautControl Subview Navigation (`custom:kraut-control-nav-card`):**
  Compact cockpit jump card linking directly into the **Grow Journal** and
  **Devices & Control** subviews with live day/photo/note counts and
  paused/fault badges.

- **KrautControl Climate History (`custom:kraut-control-climate-chart-card`):**
  Interactive Recorder history chart with selectable `Leaf VPD | Temp | RH`
  tabs, `6h` / `24h` / `7d` range buttons, active target band shading,
  dark-period intervals, and mold/carbon-filter ceiling markers.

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
  search/category filter, and a dedicated Markdown/JSON/ZIP export drawer:

  ```yaml
  type: custom:kraut-control-journal-card
  growbox: Flower Tent 1         # optional when only 1 growbox is configured
  show_header: true              # optional (default: true)
  ```

- **KrautControl Grow Report Download (`custom:kraut-control-report-download-card`):**
  Authenticated 1-click browser downloads (`Markdown`, `JSON`, and `ZIP` bundle
  with photos & timelapse) for any growbox (`growbox`, `entity`, and
  `show_header` optional when only 1 growbox exists).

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

| Multi-Tent Overview | Dedicated Lung Room |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/dashboard-overview-dark.png"><source media="(prefers-color-scheme: light)" srcset="./images/screenshots/dashboard-overview-light.png"><img alt="KrautControl multi-tent overview dashboard" src="./images/screenshots/dashboard-overview-dark.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/dashboard-lung-room-dark.png"><source media="(prefers-color-scheme: light)" srcset="./images/screenshots/dashboard-lung-room-light.png"><img alt="KrautControl dedicated Lung Room dashboard" src="./images/screenshots/dashboard-lung-room-dark.png"></picture> |

| Field Guide — Diagnostics | Field Guide — Targets & Progression |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/field-guide-diagnostics-dark.png"><source media="(prefers-color-scheme: light)" srcset="./images/screenshots/field-guide-diagnostics-light.png"><img alt="KrautControl Field Guide symptom diagnostics" src="./images/screenshots/field-guide-diagnostics-dark.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/field-guide-targets-dark.png"><source media="(prefers-color-scheme: light)" srcset="./images/screenshots/field-guide-targets-light.png"><img alt="KrautControl Field Guide targets and progression chart" src="./images/screenshots/field-guide-targets-dark.png"></picture> |

| Field Guide — My Setup & Advisor | Field Guide — Handbook & Glossary |
| --- | --- |
| <picture><source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/field-guide-setup-dark.png"><source media="(prefers-color-scheme: light)" srcset="./images/screenshots/field-guide-setup-light.png"><img alt="KrautControl My Setup and Hardware Advisor" src="./images/screenshots/field-guide-setup-dark.png"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="./images/screenshots/field-guide-handbook-dark.png"><source media="(prefers-color-scheme: light)" srcset="./images/screenshots/field-guide-handbook-light.png"><img alt="KrautControl Field Guide handbook and 80-term glossary" src="./images/screenshots/field-guide-handbook-dark.png"></picture> |
