# Built-In Multi-Tent Lovelace Dashboard

KrautControl includes a built-in Home Assistant `sections` dashboard strategy
(`custom:kraut-control`) requiring **zero** third-party Marketplace frontend cards.

## Architecture

All dashboard generation runs in Python via WebSocket
(`kraut_control/dashboard_config`, `kraut_control/field_guide_config`,
`kraut_control/phase_tip`, `kraut_control/light_cycle`, and
`kraut_control/actuator_overview`), paired with a single compact TypeScript +
Lit `esbuild` frontend bundle served at
`/kraut_control_static/kraut-control-strategy.js`:

- **Multi-Tent Overview Tab:** Automatically appears as the first tab whenever
  `2` or more growboxes are configured, giving an aligned side-by-side status,
  conditional P0/P1 safety alerts, compact 3-up canopy vitals
  (Temperature / Humidity / Leaf VPD), mode/phase, and optional camera overview
  of your entire perpetual-harvest setup.
- **Per-Growbox Capability Tabs:** One tab per growbox using native Home
  Assistant `heading` (with focused inline badges), mobile-first Cockpit alerts
  (including a conditional Lung-Room mold alert linking to the **Lung Room(s)**
  tab) and 3-up live vitals above the fold, live-reactive visibility-gated
  status tiles, interactive `tile` controls (compact mode/phase selectors,
  aligned `6+6` inline numeric button pairs, and direct-press action buttons
  with confirmation on **Water now** / **Reset lockout**), separate
  capability-gated **Lighting** (including the 24-hour graphical Light Cycle
  timeline bar with live marker, ramps, Pre-Dark Purge, quiet hours, flowering
  dark-period guard, and DST-safe next switch countdown), **Airflow & Climate**,
  and **Regulated Devices** (live glass-box overview of every tent, irrigation,
  and shared Lung-Room actuator with actual → target state, localized reason,
  `P0`–`P4` priority, and 1-click temporary or indefinite exclusion while `P0`
  cutoffs stay active) sections with full
  Home Assistant `friendly_name`s on external hardware, `gauge` (with
  phase-calibrated Leaf-VPD color segments and target band in the title, omitted
  in `Curing`), decoupled 24-hour `sensor` line sparklines, compact inline
  climate temperature-offset tile, optional native `picture-entity` camera
  cards (supporting Home Assistant's built-in WebRTC/`go2rtc` live view), a contextual **Field Guide · Phase Tip** card tailored to the active
  phase and substrate, and a taller native 24-hour **Activity** `logbook` card
  (`rows: 8`) showing reason-annotated KrautControl decisions. Unconfigured
  capabilities (such as Lighting in a drying tent, Irrigation, Camera, or Curing
  Jars) are omitted automatically.
- **Dedicated Lung Room(s) Tab (`lung-rooms`):** Automatically appears whenever
  at least one `lung_room` subentry is configured (deduplicated by `room_key`
  across sharing growboxes), centralizing arbiter status, participating tents,
  window contacts, 24-hour room climate sparklines, linked room actuators
  (KWL/HRV, extract fan, dehumidifier, humidifier, climate, shading covers),
  and live room `CONFIG` inline tuning controls (mold RH ceiling,
  min/max room comfort temperatures, min/max KWL ventilation speeds, and room
  quiet-hours toggle + quiet ventilation ceiling).
- **Built-In Bilingual Field Guide Tab (`field-guide`):** Automatically
  appended when enabled (default: on), hosting the zero-dependency interactive
  `custom:kraut-control-field-guide-card` (27-case leaf-symptom & pest triage
  with schematic SVG illustrations, plant-zone indicator, confusion pairs, and
  an optional read-only **AI Grow Check** panel shown strictly when an
  `ai_task.*` entity is linked in Options — featuring bilingual prompt chips
  (including a dynamic chip for the selected triage symptom), a per-tent data
  source selector, client-resized ephemeral user photo uploads (1–3 photos,
  deleted immediately after analysis), and XSS-safe Markdown output
  ([light](./images/screenshots/field-guide-ai-check-light.png) /
  [dark](./images/screenshots/field-guide-ai-check-dark.png)),
  2×2 calculator grid covering PPFD↔DLI with reverse-DLI,
  Leaf-VPD/dew-point, Night-Spike & `g/m³` air-exchange feasibility, and
  EC↔PPM + tap/RO water mixing (automatically pre-filled and synced live with
  the active tent until you drag a slider to simulate, with a discreet reset
  button back to live values), live `hass.states`-backed *Actual vs. Target*
  comparisons across all tents with a multi-tent selector, color-coded
  multi-tent phase progression and multi-zone VWC corridor charts with named
  legends, symptom-matched live diagnostics context, live-highlighted
  phase/substrate matrices with active tent override callouts and a quick
  `60/60` drying & curing checklist, searchable 11-chapter summary + 54-term
  glossary linking to the full [English](./guide/en/README.md) and
  [German](./guide/de/README.md) handbook, and live `EN | DE` toggle) alongside
  a 2-axis **My Setup & Hardware Advisor** tab (compact `T0`–`T4` control-tier
  legend, phase-aware subsystem importance sorting, honest qualitative setup
  stage badge, 72-hour room-fit / bottleneck links per row, immediate `P0`
  leak-sensor reminders, and authenticated 1-click interim/final grow-report
  downloads in `Markdown`, `JSON`, or `CSV`).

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
  Grow Report** card (`Markdown`, `JSON`, or `CSV` for the current interim run,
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
      view: growbox              # growbox | overview | lung_rooms | field_guide
      growbox: Flower Tent 1     # optional when only 1 growbox is configured
```

### Single Section Strategy

```yaml
sections:
  - strategy:
      type: custom:kraut-control
      growbox: Flower Tent 1     # optional when only 1 growbox is configured
      section: phase_tip         # cockpit | canopy | lighting | light_cycle | airflow | actuators | irrigation | drying_curing | telemetry | journal | phase_tip | activity | lung_room | field_guide
```

## Option C — Standalone Self-Hydrating Cards (Lovelace Card Picker)

All six Lit custom cards register themselves in Home Assistant's visual **Add
Card** picker (`window.customCards`) and hydrate their live configuration
automatically via WebSocket:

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
  initial_tab: calculators       # optional: diagnostics | calculators | targets | setup | chapters
  growbox: Flower Tent 1         # optional pre-selected growbox
  ```

- **KrautControl Grow Journal & Photo Timeline
  (`custom:kraut-control-journal-card`):** Run switcher across active and
  archived runs, quick-add grow notes with automatic climate context and
  lights-on camera snapshot (strictly honoring the flowering dark-period guard),
  authenticated photo strip & lightbox, timelapse GIF viewer, chronological
  milestone/note/photo timeline, and 1-click report download for the selected
  run:

  ```yaml
  type: custom:kraut-control-journal-card
  growbox: Flower Tent 1         # optional when only 1 growbox is configured
  show_header: true              # optional (default: true)
  ```

- **KrautControl Grow Report Download (`custom:kraut-control-report-download-card`):**
  Authenticated 1-click browser downloads (`Markdown`, `JSON`, `CSV`) for any
  growbox (`growbox` or `entity` optional when only 1 growbox exists).

## Option D — Export Editable YAML / JSON (Zero JS Resource Needed)

If you prefer a standard user-editable dashboard without registering a frontend
resource:

1. Open **Developer Tools → Actions**.
2. Select **KrautControl: Export Lovelace dashboard config**
   (`kraut_control.export_dashboard_config`).
3. Choose `format: yaml` and click **Perform action**.
4. Copy the returned `yaml` block into the **Raw configuration editor** of any
   Home Assistant dashboard and customize cards freely.
