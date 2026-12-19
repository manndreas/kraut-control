# Dashboard UX & Card Architecture v2 — Action Plan

> **Parent specifications:** [MASTER_PLAN.md](../../plans/MASTER_PLAN.md) ·
> [UI_STYLE_GUIDE.md](../../UI_STYLE_GUIDE.md) · [AGENTS.md](../../../../AGENTS.md)
> **Working branch:** `feat/dashboard-ux-v2` (local commits per step; each step
> requires explicit user approval before implementation)
> **Scope:** Follow-up to the Home Assistant–native redesign (`14f0a90` / PR #27)
> — fixing cross-view UX inconsistencies, consolidating redundant cards, adding
> guardrails for destructive controls, and introducing 4 high-value domain cards
> backed by existing KrautControl telemetry.

---

## 1. Progress Tracker

| Step | Work Package | Status | Target Branch / Commit |
| --- | --- | --- | --- |
| **Step 1** | Quick-Win & Cross-View Consistency Pass | `[x] Done` | `feat/dashboard-ux-v2` |
| **Step 2** | Cockpit Mode & Phase Guardrails (`Betriebsmodus` & `Wachstumsphase`) | `[x] Done` | `feat/dashboard-ux-v2` |
| **Step 3** | Remove `report-download-card` & Lazy-Split `field-guide-card` Tabs | `[x] Done` | `feat/dashboard-ux-v2` |
| **Step 4** | New Card: Irrigation & Root-Zone (`kraut-control-irrigation-card`) | `[x] Done` | `feat/dashboard-ux-v2` |
| **Step 5** | New Card: Drying & Curing (`kraut-control-curing-card`) | `[x] Done` | `feat/dashboard-ux-v2` |
| **Step 6** | New Card: Run, Energy & Maintenance (`kraut-control-run-card`) | `[x] Done` | `feat/dashboard-ux-v2` |
| **Step 7** | New Card: Growbox Overview (`kraut-control-overview-card`) | `[x] Done` | `feat/dashboard-ux-v2` |
| **Step 8** | Final Screenshots, Docs Sync, Changelog & PR to `main` | `[x] Done` | `feat/dashboard-ux-v2` |

---

## 2. Standard Step-by-Step Workflow & Guardrails

Every step follows the established review-first cadence:

1. **Detail Review & Spec:** Inspect all affected backend, frontend, i18n, and
   dashboard builder files; present a concise spec + open design choices and
   wait for explicit user approval.
2. **Before Captures:** Capture Light/Dark desktop (`820px`/`1200px`) and mobile
   (`360px`) BEFORE screenshots for every visual change.
3. **Implementation:** Build strictly against [UI_STYLE_GUIDE.md](../../UI_STYLE_GUIDE.md)
   (`KC_TOKENS`, `56px` HA tile alignment, WCAG 2.1 AA contrast, MDI-only icons,
   `360px` zero-overflow, resilient loading/empty/error states) and
   [AGENTS.md](../../../../AGENTS.md) (`1..N` growboxes, pure `engine/`, `"kraut"`
   terminology, EN/DE i18n parity, Hassfest rules, `>= 98%` Python coverage).
4. **Verification & Visual QA:** Run `make check` and `make test-browser`,
   inspect AFTER screenshots (Light/Dark, desktop & mobile), and update
   `CHANGELOG.md` under `## [Unreleased]`.
5. **Local Commit & Tracker Update:** Commit cleanly on `feat/dashboard-ux-v2`,
   mark the step `[x] Done` in this file, and wait for approval to start the
   next step.

---

## 3. Detailed Work Packages

### Step 1 — Quick-Win & Cross-View Consistency Pass

Eliminate cross-view UX friction discovered during the holistic review of
`14f0a90`:

- **Eliminate tautological status/reason copy:** Replace repetitive pairings
  such as `Kühlung (Passive Abluft)` + `passive Abluftkühlung` (and English
  equivalents in `locale/{de,en}.json`) with meaningful cause/context copy.
- **Deduplicate competing red banners on the Tent view:** When `status-card`
  already surfaces an active mold/condensation alert in Column 1, avoid
  repeating a second full-width red banner for the exact same fault inside
  `climate-chart-card` (keep concise detail on the primary alert and clean
  visual highlight on the affected `RH` KPI tile).
- **Reconcile `Journal & History` metrics:**
  - Clearly distinguish **Run Avg Stability** (`average_stability_score` in
    `journal-card`) from **Current Stability** (`stability_score_ema` sensor).
  - Fix the 1-day off-by-one between the journal header (`Day 35`) and the phase
    progress legend (`34 d`).
- **Soften `actuators-card` priority badges on idle devices:** Do not render an
  alarming red `P1` badge on an inactive device (`Off · target band reached`)
  just because the global tick arbiter is at `P1` for another actuator.
- **Elevate `nav-card` into the Cockpit:** Move `kraut-control-nav-card` out of
  the bottom of Column 3 (below Airflow sliders) into the Cockpit so **Grow
  Journal & History** and **Devices & Control** are visible above the fold.
- **Clarify heading badges & minor visual rough edges:**
  - Make unlabeled heading metrics self-explanatory (`Day 35`, dew-point spread
    context).
  - Fix Field Guide `Calculators` DLI target-band marker alignment at the left
    edge and simulation vertical marker overflow.
  - Balance the `Fine Offsets (Phase Tuning)` layout in `Devices & Control`.
- **Unify the Lung Room view:** Replace the raw `lung_room_status` HA tile and
  standalone `Participating growboxes` Markdown box in `lung_rooms_view.py` with
  `kraut-control-status-card` (including integrated `lung_room_mold_risk` alert)
  and evaluate reusing `climate-chart-card` for room climate history.

### Step 2 — Cockpit Mode & Phase Guardrails

Protect high-impact state transitions without sacrificing daily usability:

- **Read-only on `All Growboxes`:** Remove unguarded interactive `select` tiles
  for `operating_mode` and `growth_phase` from the multi-tent overview so
  monitoring views cannot trigger accidental mode/phase changes while scrolling.
- **Confirmation-protected switching in Tent Cockpit:** Guard `operating_mode`
  and `growth_phase` changes in the Tent Cockpit behind an explicit confirmation
  flow (preventing accidental Autopilot disable or mid-flower phase jumps on
  touch devices), while keeping `Pause (30m)` and `Inspect (10m)` immediate and
  aligned with `UI_STYLE_GUIDE.md`.

### Step 3 — Remove `report-download-card` & Lazy-Split Field Guide

Trim dead redundancy and cut frontend payload weight:

- **Remove `custom:kraut-control-report-download-card`:** The full Markdown,
  JSON, and photo-ZIP export already lives inside `journal-card`'s Export
  drawer. Extract/keep only the lean shared download client (`export_client.ts`)
  used by `journal-card`; remove the standalone card custom element, card-picker
  registration, dedicated i18n keys, card tests, and dashboard docs references.
- **Dynamic tab splitting in `field-guide-card`:** Split the `264 KB`
  `field-guide-card` bundle into per-tab lazy chunks (starting with `ai_check`,
  `calculators`, `targets`, `setup`, and `chapters`) so opening the Field Guide
  loads only the shell + active tab.

### Step 4 — New Card: Irrigation & Root-Zone (`kraut-control-irrigation-card`)

Replace the multi-tile per-zone stack in `sections_run.py` (`Irrigation &
Substrate`, Section 4 of the Tent view) with a single HA-native card for all
configured irrigation zones:

- **Multi-zone rows:** Compact per-zone rows scaling cleanly from 1 to N zones
  with hairline dividers, live pulse/soak countdowns, and daily runtime progress.
- **Substrate-aware VWC target-band gauge:** Visual target-band bullet bar
  using a dynamically padded window (`±20%` around `[low, high]`, clamped to
  `0–100%`, matching `climate-chart-card`'s VPD gauge language) with live VWC %,
  status pill, and phase-aware target range.
- **Reservoir & safety chips:** Compact clickable EC, pH, and reservoir
  water-temperature chips with per-metric drift highlighting; integrated red
  `irrigation_lockout` banner and amber `leak_sensor_unavailable` warning.
- **Inline confirmation guardrails:** Inline confirmation bar inside the zone
  row (matching `journal-card`'s `.jr-confirm-bar`, `Escape` cancels) for both
  `Water now` and `Reset lockout`.
- **Full integration:** Thin-JS / Fat-Python widget payload + WebSocket push
  subscription (`WsSubscriptionController`), lazy chunk wrapper, standalone
  self-hydration via `growbox`, EN/DE i18n, unit & Chromium browser tests.

### Step 5 — New Card: Drying & Curing (`kraut-control-curing-card`)

Purpose-built harvest-phase card shown automatically when the active phase is
`drying` / `curing` or curing containers are configured (promoted into Column 3
above **Airflow** on dedicated drying tents without a grow light; standalone
section on lit growboxes):

- **Drying 60/60 equilibrium block:** Drying-day counter (`Day X · 10–14 d`),
  24-hour passive `drying_equilibrium_hours` progress bar with engine readiness
  status (`ready` / `holding` / `paused_intervention` / `waiting_rh`), and 2
  compact clickable `60/60` Temp/RH target-band check chips.
- **Curing jar list:** Per-container rows with focused `45–75%` RH bullet
  gauges (`58–62% RH` sweet spot + `burp_alert_rh_pct` threshold marker),
  clickable live humidity & optional temperature probes, high-contrast WCAG AA
  **`Burp needed`** alert pills, `< 55%` stall hint, and 1-tap footer **`Log
  burp`** Grow Journal action.
- **Full integration:** Thin-JS / Fat-Python widget payload + WebSocket push
  subscription (`WsSubscriptionController`), lazy chunk wrapper, standalone
  self-hydration, EN/DE i18n, unit & Chromium browser tests.

### Step 6 — New Card: Run, Energy & Maintenance (`kraut-control-run-card`)

Consolidate the Grow Journal sidebar's separate **Run & Lifecycle** and
**Energy & Cost** tile stacks into one coherent card (while preserving
standalone `section: energy` backwards compatibility):

- **Run & stability summary:** Active run name, clickable run/phase day, phase
  badge, and clearly separated **Current** vs. **Run average** climate stability
  with limiting-factor context.
- **Energy & cost block:** Live power wattage pill plus clickable `Run energy`,
  `Lifetime`, `Run cost`, and `Forecast` tiles (with daily burn rate / remaining
  days and transparent 24-hour warmup status).
- **Carbon filter (AKF) wear bar:** Humidity-weighted wear-hours progress bar
  (`8,000 h` reference, warning at `80%`, replace alert at `95%`), live
  high-RH wear multiplier hint, and inline-confirmed **Replaced** reset backed
  by `kraut_control.reset_carbon_filter_wear`.
- **Guarded lifecycle actions:** Unified inline confirmation bar (`Escape`
  cancels, toast feedback) for **Finish (Drying)**, **Finish (Curing)**, and
  **New run**.

### Step 7 — New Card: Growbox Overview (`kraut-control-overview-card`)

Upgrade the `All Growboxes` view from 6–7 stacked cards per tent into one
compact, scannable Mission-Control card per growbox (also available standalone
via the Card Picker and `section: overview`):

- **Header & read-only context:** Clickable tent header with 1-tap SPA
  navigation straight into the tent view, combined phase + phase-day badge
  (colored phase dot), and read-only operating mode pill.
- **Integrated status & alerts:** Top-first P0/P1 alert strip (including
  condensation/mold, light leak, device fault, Lung-Room mold, irrigation
  lockout, sensor degradation, and curing jar burp alerts) with `+N more`
  overflow counter, paired with a compact controller status row (`P0`–`P4`
  tooltip + live pause/hold/inspection timers).
- **Target-band colored KPIs:** Clickable Temperature (day/night-aware),
  Humidity (with mold/AKF ceiling awareness), and Leaf VPD (`neutral` in curing)
  tiles with accessible shape+color status indicators and target-band subtitles.
- **Contextual meta footer & optional camera preview:** 1-line hairline footer
  showing live light level (or Drying `60/60` equilibrium progress) + climate
  stability `%`, plus an integrated compact camera snapshot preview
  (`entity_picture`, configurable via `show_camera`) opening native live camera
  streaming on tap.

### Step 8 — Final Polish, Screenshots, Docs Sync & PR to `main`

- Regenerate all repository Light/Dark screenshots (`make screenshots`) with
  **strictly lossless full color depth** (never quantize/reduce PNG bit depth)
  and rich multi-day Grow Journal demo content, including dedicated captures
  for the 4 new cards and refreshed overview/tent/lung-room views.
- Sync user and developer documentation (`README.md`, `docs/DASHBOARD.md`,
  `docs/IRRIGATION.md`, `docs/DRYING_AND_CURING.md`, `docs/CONTROLS.md`,
  `docs/dev/UI_STYLE_GUIDE.md`, `docs/dev/plans/MASTER_PLAN.md`).
- Consolidate user-facing `CHANGELOG.md` entries under `## [Unreleased]`.
- Run full quality gates (`make check`, `make test-browser`), push
  `feat/dashboard-ux-v2`, open PR, verify all CI checks green, and merge to
  `main`.

---

## 4. Explicit Non-Goals (Anti-Bloat Guardrails)

Keep native Home Assistant cards where they are already optimal and zero-maintenance:

- **Airflow bounds (`Min/Max exhaust`, `Min/Max circulation`):** Keep native HA
  `tile` cards with `numeric-input`.
- **Fine Offsets (`Temporary phase offset`, Temp/VPD/Leaf offsets):** Keep
  native HA `climate` and `tile` cards.
- **Activity Log:** Keep native HA `logbook`.
- **Full-size live camera feed:** Keep native HA `picture-entity` (preserves
  WebRTC/HLS streaming).
