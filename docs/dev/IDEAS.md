# Feature Ideas & Backlog

Living backlog for open **KrautControl** feature ideas, staged enhancements,
and post-`v1.0` subsystems.

- Technical debt, UX defects, and control-logic gaps live in
  [TECHNICAL_DEBT.md](./TECHNICAL_DEBT.md).
- Durable architectural decisions live in [ADRS.md](./ADRS.md).
- Implemented and closed ideas (`#1`, `#4`, `#6`, `#9`–`#19`, `#21`–`#35`,
  `#37`–`#40`, `#43`–`#45`, `#47`–`#49`, `#52`–`#54`, `#63`) live in
  [archive/IDEAS_ARCHIVE.md](./archive/IDEAS_ARCHIVE.md).

## How to Use This Backlog

- **IDs are permanent and monotonic** (`#2..#73`; *next free ID: `#74`*) so
  cross-references in [TECHNICAL_DEBT.md](./TECHNICAL_DEBT.md),
  [archive/IDEAS_ARCHIVE.md](./archive/IDEAS_ARCHIVE.md), and git history stay
  valid.
- **Promoting an idea:** Compact `S`/`M` slices can be built directly on a
  feature branch (`feat/<topic>`). Larger multi-slice subsystems — and **all**
  `P0` safety features (`#3`, `#5` Stage 3, `#8` Stage 2, `#66`) — require a dedicated
  vertical-slice plan under [plans/](./plans/README.md) first.
- **Closing an idea:** Once shipped, add a user-facing entry to
  [CHANGELOG.md](../../CHANGELOG.md), record any durable design decision in
  [ADRS.md](./ADRS.md), and move a compact summary to
  [archive/IDEAS_ARCHIVE.md](./archive/IDEAS_ARCHIVE.md).
- **Legend:**
  - **Priority:** `P1` (Next / Release) · `P2` (High Impact) · `P3`
    (Medium-Term) · `P4` (Post-`v1.0` / Major Subsystems & Nice-to-Have)
  - **Effort:** `S` (compact, single slice) · `M` (moderate, 1–2 sessions) ·
    `L` (major subsystem)
  - **Risk:** `Low` (docs/UI) · `Medium` (store/flow/engine) · `High` (`P0`
    safety: flood, gas, chemical dosing)

## Prioritized Overview

| Prio | ID | Area | Topic | Effort | Risk | Depends on / Notes |
| --- | --- | --- | --- | --- | --- | --- |
| **P1** | **#7** | Release | Home Assistant Marketplace Default Repository submission | `S` | `Low` | Biggest reach lever for `v1.0` (after live burn-in) |
| **P1** | **#2** | Energy | Dynamic electricity tariff (`CONF_ELECTRICITY_PRICE_ENTITY`) + optional per-binding `energy_sensor` (`kWh`) | `S` | `Medium` | Incremental per-tick cost + `STORAGE_MINOR_VERSION` bump |
| **P2** | **#56** | Runs / Analytics | Compare past runs side by side (yield, g/W, kWh/g, climate stability, phase lengths, strain) | `M` | `Low` | data exists (archived runs, `LastRunSummary`); synergy `#60` |
| **P2** | **#58** | Safety / Hardware | Device-level fail-safe: integration keeps renewing an auto-off timer on supported plugs so heater/humidifier/pump switch off when HA is down | `M` | `Medium` | follow-up of `TD-49`; hardware-dependent (e.g. Shelly) |
| **P2** | **#66** | Safety / Fire | Smoke/heat detector coupling: a bound HA smoke or heat detector triggers a `P0` shutdown of heater, light, and humidifier | `M` | `High` | proposal 2026-12-28; requires a dedicated `P0` safety plan; related `TD-49`, `#58`; meltem-ha `#35` |
| **P2** | **#67** | Sensing | Temperature/RH calibration offsets per sensor with a guided salt test (NaCl ≈ 75 % RH, MgCl₂ ≈ 33 % RH) | `S`–`M` | `Medium` | proposal 2026-12-28; today only nominal PPFD can be calibrated |
| **P2** | **#71** | Diagnostics / Setup | Actuator check: switch each bound actuator briefly and verify state feedback, power draw, and (qualitatively) the expected climate response; controller paused, `P0` guards respected | `M` | `Medium` | proposal 2026-12-28; meltem-ha `#33`; power check benefits from `#2` |
| **P3** | **#20** | i18n | Additional community UI languages via local `locale/<lang>.json` assets + RTL polish | `M` | `Medium` | Per-user WS language already shipped in `v0.10.0` |
| **P3** | **#41** | Camera / Journal | Timelapse viewer: progress feedback and playback controls (pause, play, restart) | `M` | `Low` | Today the GIF is built on demand per request |
| **P3** | **#46** | Services / Flows UX | Use `visible` field conditions in actions and flows | `S` | `Low` | HA `2027.1` for `services.yaml`; flows already support it in `2026.12` |
| **P3** | **#50** | Journal / UX | Rework the journal entry model: replace short note + "extended note (Markdown)" with one title + content per entry | `M`–`L` | `Medium` | — |
| **P3** | **#51** | Camera / Timelapse | Time-faithful timelapse: constant time per day instead of one equal-length frame per snapshot; rules for days with 0, 1, or many frames | `M` | `Low` | — |
| **P3** | **#55** | Guide / Nutrients | Feeding schedules of common brands (BioBizz, Canna, Plagron, …) combined with soil pre-fertilization and mixed products → dosing tips | `L` (staged) | `Medium` | idea only, no plan yet; guide ch. 05/06, EC calculator, run metadata; related `#3` |
| **P3** | **#57** | Runs / HA fit | Calendar entity: phase plan, flip date, harvest window, planned tasks | `S`–`M` | `Low` | shows up in HA calendar, notifications, calendar sync |
| **P3** | **#59** | Automation | Daily grow digest blueprint (stability, events, to-dos) | `S` | `Low` | extends the existing blueprints |
| **P3** | **#60** | Journal / Plants | Plant measurements in the journal (height, lamp distance) → stretch chart, lamp distance/PPFD hint | `M` | `Low` | synergy `#56` |
| **P3** | **#61** | Frontend / HA fit | Fit into the HA ecosystem: tile card features (mode, pause), Assist status queries, HomeKit/Google exposure check | `S`–`M` | `Low` | with `#53`; meltem-ha `#20`, `#22`, `#25` |
| **P3** | **#62** | Frontend / Cross-repo | Shared design tokens & headless controllers after `#53` (3-tier repo-local boundary + drift check, `ADR-19`; no shared npm custom-element package) | `M` | `Low` | decided in `ADR-19`; executes with `#53`; meltem-ha `#26` |
| **P3** | **#64** | Frontend / UX | "What's new" hint after updates (dismissible changelog highlights in the dashboard) | `S`–`M` | `Low` | cross-repo; meltem-ha `#28` |
| **P3** | **#65** | Docs | User documentation website (e.g. MkDocs Material on GitHub Pages, bilingual, search) built from `docs/` | `M` | `Low` | cross-repo; meltem-ha `#29`; Field Guide stays in the dashboard |
| **P3** | **#68** | Sensing / Reliability | Battery and signal warnings for bound wireless sensors before they go stale | `S` | `Low` | proposal 2026-12-28; via the sensor's device battery entity |
| **P3** | **#69** | Phases / Workflow | Mother plants and clones: rooting/propagation phase (humidity dome) and a mother-plant mode (permanent veg, no run end) | `M`–`L` | `Medium` | proposal 2026-12-28; `GrowthPhase` starts at seedling |
| **P3** | **#70** | Planning / Climate | Weather-forecast planning: recommend shifting the light period to night or pre-cooling before a heat wave | `M` | `Low` | proposal 2026-12-28; builds on archived `#37` (manual night shift) |
| **P3** | **#72** | Maintenance | Persistent maintenance history (carbon filter replacements with hours at change, plus optional tasks such as humidifier/fan cleaning, probe calibration, tent cleaning) with optional reminders | `S`–`M` | `Low` | proposal 2026-12-28; meltem-ha `#34`; today only a logbook activity |
| **P3** | **#73** | Guide / Visuals | Editorial redesign of Field Guide diagrams (warmer off-white book aesthetic, simpler less-cluttered layouts, hybrid SVG charts vs. curated `.webp`/`.jpg` illustrations) | `M` | `Low` | proposal 2026-12-29; `tools/generate_guide_svgs.mjs` & `docs/images/guide/`; Ch. 00 simplified as interim baseline |
| **P4** | **#36** | Release / DX | Try-it demo instance (Stage 1 local `make demo` kit; Stage 2 hosted read-only container) | `S` / `M`–`L` | `Low` / `Medium` | Reuses `tools/demo_config` + `capture_screenshots.py` seeding (shared with `TD-36`) |
| **P4** | **#5 (Stage 3)** | Irrigation | Multi-plant irrigation: shared `master_pump` & sequential zone queue | `L` | `High` | Stages 1–2 shipped; requires dedicated `P0` flood-safety plan |
| **P4** | **#8 (Stage 2)** | Climate | Active CO₂ enrichment (`CO2_VALVE`) + HRV/ERV throttling & `P0` gas-safety watchdogs | `L` | `High` | Stage 1 shipped; requires dedicated `P0` gas-safety plan |
| **P4** | **#3** | Irrigation | Active peristaltic nutrient & pH dosing (`nutrient_reservoir` subentry) | `L` | `High` | Post-`v1.0` (`ADR-3`); requires dedicated `P0` dosing-safety plan |
| **P4** | **#42** | Settings Hub / UX | Operating preferences / presets (quiet, eco, max yield, room priority)? Demand unproven | `M` | `Low` | `ADR-7`, `ADR-13`; synergy with `#2` |

---

## Open Ideas

### 2. Dynamic Electricity Tariff Entity (`CONF_ELECTRICITY_PRICE_ENTITY`)

- **Priority:** `P1` · **Effort:** `S` · **Risk:** `Medium`
- **Summary:** Allow linking an optional `sensor.*` or `input_number.*` dynamic
  electricity tariff entity (e.g. Tibber, aWATTar, EPEX Spot) in addition to
  the static `electricity_price_per_kwh` fallback, and optionally attach a
  per-binding cumulative `energy_sensor` (`kWh`) slot on `DeviceBinding`
  records (`ADR-12`).
- **Guardrails:**
  - Requires incremental per-tick cost integration
    (`run_cost += delta_kwh * max(0.0, current_price)`) persisted in
    `StoredGrowboxState` and `LastRunSummary` (`STORAGE_MINOR_VERSION` bump) so
    hourly spot-price changes never retroactively alter historical kWh costs of
    an ongoing grow run.
- **Open questions:**
  - Auto-detect tariff sensors reporting `ct/kWh` / `cent/kWh` and divide by
    `100` *(recommended)*, or require main currency per kWh?

### 3. Active Peristaltic Nutrient & pH Dosing (`nutrient_reservoir` Subentry)

- **Priority:** `P4` · **Effort:** `L` · **Risk:** `High` (`P0` chemical safety)
- **Summary:** Extend `v1.0`'s read-only reservoir EC, pH, and water
  temperature monitoring (`ADR-3`) with active peristaltic acid/base and
  nutrient dosing pumps via a dedicated `nutrient_reservoir` subentry.
- **Guardrails:**
  - Requires a dedicated `P0` dosing-safety plan under `docs/dev/plans/`
    covering guided pump flow-rate calibration (`ml/s`), mandatory mixing
    settle delays between doses, hard per-dose and daily chemical caps, and
    probe-plausibility / staleness lockouts against runaway overdosing.
- **Open questions:**
  - Relative ordering of the three post-`v1.0` `P0` hardware subsystems (`#3`,
    `#5` Stage 3, `#8` Stage 2) — decide after real `v1.0` community feedback.

### 5. Multi-Plant Irrigation: VWC Overrides, Duplicate-Actuator Guard & Shared Master Pump Queue

- **Status:** Stages 1 & 2 shipped (multi-plant topology docs in
  [docs/IRRIGATION.md](../IRRIGATION.md) & Field Guide Ch. 05, hard
  duplicate-actuator guard across all irrigation zones, and optional per-zone
  `custom_vwc_low_pct` / `custom_vwc_high_pct` overrides surfaced in the
  Irrigation card); Stage 3 (shared `master_pump` & sequential zone queue)
  remains open.
- **Priority:** `P4` (Stage 3) · **Effort:** `L` (Stage 3) ·
  **Risk:** `High` (`P0` flood safety)
- **Remaining Stage 3 scope:**
  - **Shared `master_pump` & sequential zone queue (`L`):** Coordinate one
    shared upstream pump with `N` per-pot solenoid valves so only one valve
    opens at a time (constant dripper pressure) with defined valve-before-pump
    sequencing and shared `P0` flood abort.
- **Guardrails:**
  - Stage 3 requires a dedicated `P0` flood-safety plan under `docs/dev/plans/`
    covering reboot persistence, stuck valves, dry-run wattage checks, and
    `ΔVWC` watchdogs across queued zones.
- **Open questions:**
  - Relative priority of Stage 3 vs. `#3` and `#8` Stage 2 after `v1.0`
    feedback.

### 7. Home Assistant Marketplace Default Repository Submission

- **Priority:** `P1` · **Effort:** `S` · **Risk:** `Low`
- **Summary:** After multi-week live hardware burn-in and tagging `v1.0.0`,
  submit `manndreas/kraut-control` to the official Home Assistant Marketplace
  default catalog so newcomers can install KrautControl without adding a custom
  repository URL.
- **Open questions:**
  - Keep the submission strictly to the Marketplace Default PR *(recommended:
    cleaner)*, or also add a subtle documentation/sponsor link to
    `options.step.init.description` across supported locales?
- **Update (HA 2026.11–2027.1 review):** The Marketplace is built into Home
  Assistant since `2026.11`, and Core stopped accepting new integrations on
  `2026-12-01`. From `2026.12` the Marketplace can leave README sections out
  (`<!-- ha-marketplace:exclude-start -->` / `<!-- ha-marketplace:exclude-end -->`,
  ignored on GitHub and older HA). `manifest.json` accepts an optional
  `connectivity` list; KrautControl is `calculated` and talks only to other HA
  entities, so it may not apply (hassfest and the HACS action fail on an
  unknown value). `hacs.json` is unchanged.

### 8. CO₂-Aware HRV/ERV Ventilation & Safe Active CO₂ Enrichment

- **Status:** Stage 1 shipped (`sensor.<growbox>_canopy_co2` when
  `CONF_CO2_SENSOR` is linked, plus gentle `P3` Lung-Room HRV/ERV fresh-air
  boost `arbiter_co2_fresh_air_boost` up to `50%` within comfort/quiet bounds
  when lights-on canopy CO₂ `< 400 ppm` or occupied-room CO₂ `> 1200 ppm`,
  respecting `P1` mold rules, humidification throttling, and cold-outdoor
  guardrails); Stage 2 remains open.
- **Priority:** `P4` (Stage 2) · **Effort:** `L` (Stage 2) ·
  **Risk:** `High` (`P0` gas safety)
- **Remaining Stage 2 scope:**
  - **Active CO₂ enrichment + HRV/ERV throttling (`L`):** Introduce a dedicated
    `CO2_VALVE` actuator into config/options/adapters and coordinate it with
    the Lung Room by throttling `room_ventilation` during active enrichment
    (mirroring `throttle_ventilation` for humidifiers) while pausing dosing
    during high exhaust, dark periods, open doors, or tending.
- **Guardrails:**
  - Never intentionally throttle HRV/ERV in occupied living rooms *without* an
    active CO₂ system just to trap human-exhaled CO₂ (conflicts with health,
    comfort, and mold prevention).
  - Stage 2 requires a dedicated `P0` residential gas-safety plan covering
    mandatory fresh (non-stale) CO₂ sensor readings, configurable hard ceiling
    (e.g. `<= 1400–1500 ppm` in living spaces) with forced HRV/ERV emergency
    purge on breach, pulse/daily watchdogs against stuck solenoid valves, and
    strict dark-period / door-open lockouts.
- **Open questions:**
  - Stage 2: how to distinguish tent-into-room vs. tent-outdoors exhaust?
  - Relative ordering vs. `#3` and `#5` Stage 3 after `v1.0` feedback.

### 20. Additional Community UI Languages via Local `locale/<lang>.json` Assets

- **Priority:** `P3` · **Effort:** `M` · **Risk:** `Medium`
- **Current state:** Per-user `hass.locale.language` resolution via the
  dashboard WebSocket and local EN/DE `locale/{en,de}.json` catalogs are
  already implemented (`v0.10.0`).
- **Remaining scope:**
  1. **Local bundled JSON assets:** Serve additional per-language locale JSON
     files locally via `StaticPathConfig` (versioned with
     `?v={metadata.version_token}`) so adding languages does not bloat the JS
     bundle.
  2. **On-demand loading & RTL:** Lazy-load only the active browser locale in
     the frontend (fallback to `en`, `dir="rtl"` styling for RTL locales).
  3. **Automated parity checks:** Enforce identical keys, placeholders, and
     terminology across all locale files.
- **Guardrails:**
  - Never fetch translation assets from remote CDNs/GitHub at runtime (100%
    local & offline; `ADR-4`) and do not stuff custom frontend trees into
    Hassfest-validated `strings.json`.
  - Keep the 16 full-length handbook Markdown chapters under `docs/guide/` in
    EN + DE (linking other locales cleanly to EN for deep-dive reading) so
    long-form maintenance stays sustainable.
- **Open questions:**
  - Community locale review workflow and minimum completeness bar before
    shipping a new language.

### 36. Try-It Demo Instance for Interested Users

- **Priority:** `P4` · **Effort:** Stage 1 `S` · Stage 2 `M` · Stage 3 `L` ·
  **Risk:** Stage 1 `Low` · Stage 2–3 `Medium` (public hosting & upkeep)
- **Current state:** `tools/capture_screenshots.py` (~3,600 lines) already
  boots real pinned HA (`tools/demo_config/`), completes onboarding, creates
  two growboxes, Lung Room, irrigation zone, and curing jars, and seeds journal
  and 24 h Recorder history — ~70% of a demo exists, wired only for fixed-clock
  screenshots.
- **Stages:**
  1. **Local demo kit (`S`):** Extract shared seeding into `tools/demo.py`
     (`make demo`) that keeps HA running on a live clock with a lightweight
     `simulate_climate` loop driving mock sensors so the dashboard visibly
     reacts; optional Dockerfile/compose + README quickstart.
  2. **Hosted read-only demo (`M`):** Containerized HA behind a reverse proxy
     with an unauthenticated non-admin trusted-network viewer (no config flows,
     no outgoing network/AI/cameras, rate-limited, auto-reset every N hours).
  3. **Ephemeral public sandbox (`L`, optional):** Per-visitor instances
     (likely unnecessary if Stage 2 + short walkthrough video/GIF or GitHub
     Codespaces suffices).
- **Guardrails:** Zero secrets, isolated container, keep HA version pinned with
  `TD-36`, never weaken flowering dark-period guard to make the demo "livelier".
- **Change checklist:** `tools/demo.py` + shared seeding module, `Makefile`,
  `README.md`, `docs/dev/DEVELOPER.md`, optional `Dockerfile`/compose.
- **Open questions:** Docker-only or venv too? Hosting/ops ownership for Stage
  2? Live physics loop vs. deterministic recorded sensor replay?
- **Update (HA frontend `ha-embed-*`, Nov 2026):** Home Assistant publishes
  `https://demo.home-assistant.io/embed.js` with `<ha-embed-provider>` (mocked
  backend with entities/devices) and `<ha-embed-card>` / `<ha-embed-view>` /
  `<ha-embed-dashboard>`, which run custom cards live on any web page without
  a Home Assistant server. Open question: the mocked backend covers standard
  entities, while KrautControl cards also call custom WebSocket commands
  (`kraut_control/*`); whether that works with fixtures is unverified.

### 41. Timelapse Viewer: Progress Feedback and Playback Controls

- **Priority:** `P3` · **Effort:** `M` · **Risk:** `Low`
- **Problem:** Opening a timelapse in the Camera/Journal lightbox shows
  "Building timelapse…" (`timelapse_generating`) until `snapshots_view.py` has
  built the GIF on demand (`async_ensure_run_timelapse`: up to
  `MAX_TIMELAPSE_FRAMES = 120` resized, palette-quantized frames, executor job
  with timeout, semaphore-capped). On a Raspberry Pi-class host this takes
  long and shows only a spinner. The result is an `<img src=*.gif>`, which has
  no pause or restart.
- **User request:** a progress bar for the build, and playback controls for
  the result (at least pause, play, restart).
- **Assessment:** A progress bar on the existing GIF build alone is `C`: a
  determinate bar would need a job-style API (start, progress, fetch), and an
  indeterminate bar is cosmetic. Playback controls are impossible for an
  animated GIF in `<img>`, so the playback requirement points at a different
  playback mechanism. Considerations: bandwidth and memory when loading up to
  120 frames in the browser, an ordered frame list from the backend,
  consistency with `exclude_from_timelapse` and the 2-frame minimum, and the
  GIF still being needed for ZIP export.
- **Open questions:** What are the dimensions and size of stored snapshots?
  Should GIF generation stay for download only?

### 42. Operating Preferences / Presets (Quiet, Eco, Max Yield, Room Priority)

- **Priority:** `P4` · **Effort:** `M` · **Risk:** `Low`
- **Question:** Is there a need for different operating modes or preferences
  (e.g. "Lung Room first", quiet, save energy, max yield)?
- **Assessment (score `C+` overall):**
  - *Already covered:* `OperatingMode` (`autopilot` / `manual` / `advisor` /
    `standby`, `ADR-16`), tent and Lung-Room quiet hours with fan caps and
    appliance pause, Lung-Room comfort limits (`min/max_room_temp_c`,
    `max_room_rh_pct`, min/max room ventilation), min/max exhaust and
    circulation, heat-limited light trim, and expert offsets. "Room priority"
    is thus already expressed as hard constraints the arbiter respects.
  - *Against an engine-level preference mode (`D`):* `ADR-7` deliberately
    resolves `Temperature × Moisture/VPD` trade-offs analytically with no
    mode-picker; a global preference axis would multiply the scenario matrix
    in `tools/simulate_climate.py` and the tests, make arbiter behavior harder
    to explain, and could let users weaken crop outcomes unknowingly. No
    concrete user request or simulated failure case shows a gap.
  - *Settings bundles (`B-`):* The real friction is discoverability: 20+
    knobs spread over several Settings Hub sections. A bundle of existing
    options would be a convenience layer, not a new control path.
- **Open questions:** Which concrete complaints (noise, energy, room comfort)
  would trigger this? Would two Lung-Room "comfort vs. performance" controls
  suffice?

### 46. `visible` Field Conditions in Actions and Flows

- **Priority:** `P3` · **Effort:** `S` · **Risk:** `Low`
- **Background:** Home Assistant `2027.1` lets fields and sections in
  `services.yaml`, `triggers.yaml`, and `conditions.yaml` carry the same
  `visible: {field: <name>, value: <value>}` condition that config flows,
  options flows, and blueprints already support. A hidden field is not
  required and its value is removed from the action data when it becomes
  hidden in the UI editor. The change applies to the editor only: YAML calls
  can still pass hidden fields, so schemas must keep rejecting nonsensical
  combinations ([contributors blog, 2026-12-18](https://contributors.home-assistant.io/blog/2026/12/18/action-trigger-condition-fields-visible/)).
- **Assessment (score `B`):** Small UX gain for the Actions editor and the
  options flows. `services.yaml` support needs Home Assistant `2027.1`, while
  `hacs.json` / `pyproject.toml` pin `2026.12.3` (hassfest of the pinned
  version would not know `visible` there). In config/options flows `visible`
  is already supported in `2026.12.3` (`data_entry_flow`) but unused; the
  options flows currently use collapsible sections instead.
- **Open questions:** Raise the minimum Home Assistant version to `2027.1`
  right after release, or keep supporting `2026.12` until the first
  `2027.1.x` patch?

### 50. Journal Entries: One Title and One Content Instead of Note + Extended Note

- **Priority:** `P3` · **Effort:** `M`–`L` · **Risk:** `Medium`
- **User view (2026-12-27):** The "extended note" aspect of the journal is
  confusing, both the name and the UI. Question: should the journal be reworked
  fundamentally so that each entry simply has a **title** and a **content**?
- **Current state (code analysis):**
  - Each entry has two free-text fields: `text` (short note, max
    `MAX_JOURNAL_TEXT_LENGTH = 1000`, single paragraph) and optional `body`
    ("Ausführliche Notiz (Markdown, optional)", max `MAX_JOURNAL_BODY_LENGTH =
    8000`, rendered via `renderSafeMarkdownHtml`). The composer shows the short
    note field, and the extended note appears behind a toggle
    (`body_toggle_add`, `render_form_parts.ts` `renderBodyField`); in the
    timeline the body is collapsed behind a show/hide control
    (`body_show` / `body_hide`, `render_items.ts` `_renderBodyDisclosure`).
  - There is **no title field**. The "title" of an entry in the timeline is the
    first **tag** label (`tagEntries[0].label`) or, without tags, "Day N"
    (`render_items.ts`). Tags (max 8, 32 chars) therefore double as category and
    headline.
  - Semantics differ between consumers: the short `text` is the primary line
    (activity log detail uses `text`, else the first line of `body`,
    `runs/journal_service.py` `_journal_activity_detail`); the AI context uses a
    240-character preview of `body` (`advisors/ai/context.py`); export schema
    carries `body` as optional (`runs/export_schema.py`); an entry needs at least
    one of text/body/media/trichome reading/burp/tag
    (`_ensure_entry_has_content`).
  - The user's confusion is plausible: two text fields with overlapping purpose,
    a label that only says "extended", Markdown mentioned only in the label, and
    a toggle plus a collapsed display, so it is unclear where to write what and
    why the content is hidden.
- **Assessment (score `B`):**
  - Pros: simpler mental model (what is this entry? + details); matches common
    note UIs; gives entries a real headline in the timeline instead of
    borrowing the first tag; removes the toggle/collapse special case; clearer
    for search, export, and AI context.
  - Cons / risks: touches the stored model, services (`add_journal_entry`,
    `update_journal_entry`), export/import schema and versioning, activity log,
    AI context, the card UI, translations, and docs/screenshots; existing
    entries need a decision (what becomes title/content); quick entries (a
    one-line note) must stay fast, so a mandatory title could add friction;
    tags, title, and category could overlap if not defined clearly; automatic
    entries (phase changes, trichome checks, AI checks, burping) currently get no
    title and use tags/labels.
- **Open questions:**
  - Is the title mandatory or optional (and is it derived when empty)?
  - Does content keep Markdown, and is it always visible or collapsed when long?
  - What happens to existing `text` and `body` values, and to automatic
    entries?
  - Relationship between title and tags (the first tag is the headline today).
  - Compatibility of the export format and the service contracts.
- **Variant from the user (2026-12-27):** Perhaps leave out the title entirely,
  so that an entry has only one content field (plus tags/media as today).
  Assessment of this variant:
  - Pros: simplest model of all; removes the "extended note" concept, the toggle,
    and the collapsed display without adding a new field; quick entries stay as
    fast as today; automatic entries need no title; export/AI context need only
    one text field.
  - Cons / risks: the timeline keeps having no real headline: the first tag or
    "Day N" would remain the only title (`render_items.ts`), and long content then
    needs another rule for the timeline preview (full text, truncated, first
    line, collapsed); the existing split of short `text` (max 1000 characters,
    plain) vs. `body` (max 8000, Markdown) would be merged, so existing entries
    with both fields need a decision; the 1000-character limit vs. the 8000 limit
    and Markdown yes/no apply to all entries; the activity log currently builds
    its detail from `text` or the first line of `body` (this would become the
    first line of the single field).
  - Open: with a single field, is Markdown always rendered, and how long entries
    are shown in the timeline (the reason for collapsing today).

### 51. Time-Faithful Timelapse (Even Time per Day Instead of per Snapshot)

- **Priority:** `P3` · **Effort:** `M` · **Risk:** `Low`
- **User question (2026-12-27):** Does the feature simply string all pictures
  together? Time should be compressed but not distorted: if one day has three
  pictures and the next only one, the days should still take equal time. Edge
  cases: a day without a picture (e.g. show the previous one twice as long?), and
  others.
- **Current state (code analysis, answer: yes):** `build_timelapse_gif`
  (`runs/snapshots.py`) takes the eligible snapshot paths in chronological order
  (`filter_timelapse_media`: camera media of the camera, not excluded from the
  timelapse, de-duplicated) and writes **one GIF frame per snapshot with the same
  duration** (`TIMELAPSE_FRAME_DURATION_MS = 450`, width `640`, loop forever).
  Consequences:
  - Days with more snapshots take proportionally longer, days with fewer take
    less; gaps (no pictures, camera offline, snapshots disabled for a while,
    manual snapshots in addition to scheduled ones) are invisible, and growth
    appears to speed up or slow down with the capture rate rather than with time.
  - Above `MAX_TIMELAPSE_FRAMES = 120` the list is thinned **uniformly by index**
    (keeping first and last), not by time, so the distortion remains and
    dense periods (e.g. many manual photos) are over-represented.
  - Fewer than 2 valid frames produce no timelapse. The timelapse is regenerated
    per camera and stored per run (`timelapse.gif`).
  - No time axis information (day, phase, date) is embedded in the GIF; the
    viewer (see `#41`) only plays it.
- **Assessment (score `B`):**
  - Pros: the visible speed of growth becomes meaningful and comparable between
    runs/cameras; mixed manual and scheduled snapshots no longer distort; fits
    the existing journal/phase day model; a natural basis for day/date overlays
    and phase markers (see `#41`).
  - Cons / risks: more complex frame selection (per-day buckets, which picture
    represents a day, what time of day, light on/off); gaps and one-frame days
    need explicit rules; the frame limit and GIF size (`120` frames, 640 px) cap
    the achievable resolution of time (long runs with day-level steps are
    ~100 days at most); changes the look of existing timelapses on regeneration
    and what users know today; cameras with different capture rates get different
    results.
- **Open questions:**
  - Time unit: calendar day, run day, or a fixed real-time interval (e.g. one
    frame per N hours)?
  - Days without a picture: repeat the last frame, skip, or mark the gap?
  - Days with several pictures: which one represents the day (first, nearest to a
    reference time, lights-on only)?
  - Should the previous behavior stay selectable (for example as a mode)?
  - How should runs longer than the frame limit be handled?

### 55. Brand Feeding Schedules, Soil Pre-Fertilization, and Dosing Tips

- **Priority:** `P3` · **Effort:** `L` (staged; a docs-only first step `S`–`M`) · **Risk:** `Medium` (advice accuracy, data upkeep) · **Status:** idea only, no plan yet (user wish 2026-12-28)
- **User wish:** Add feeding schedules (base nutrients, Cal-Mag, others) of common
  brands (BioBizz, Canna, Plagron, …) to the guide. Possibly combine them with
  the selected soil (unfertilized, lightly, normally pre-fertilized, or even a
  branded soil product) and give feeding tips and dosages when soil and
  fertilizer are known. Allow combining products from different
  manufacturers.
- **Current state (2026-12-28):**
  - Guide chapter 06 (*Nutrients, pH & EC*) is deliberately brand-neutral and
    anti-marketing; it recommends starting at `50–70 %` of the manufacturer
    schedule, since many charts assume `1,000+ µmol/m²/s` with CO₂. Chapter 05
    covers substrates and the built-in substrate profiles.
  - The field guide has an EC calculator; irrigation zones have a
    `substrate_type`, runs only a free-text `substrate_note`; tank EC/pH are
    read-only telemetry. No product, schedule, or feeding-log data model exists.
- **Initial assessment (score `B`, worth it if staged):**
  - Pros: high everyday value, especially for beginners ("what and how much to
    feed this week?"); KrautControl already knows phase, phase day, substrate,
    and light (DLI), so it can put a schedule in context; journal/export could
    record feedings.
  - Key design hint: do not copy brand charts as the core. Model products by
    their **declared label analysis** (N-P-K, Ca, Mg, form, mineral vs.
    organic) and optional published EC per ml/L. Then any brand combination can
    be computed (resulting ppm/EC for mineral products) and checked against the
    guide's evidence-based target ranges and antagonism rules; manufacturer
    charts only appear as a sourced reference. Organic liquids and pre-fertilized
    soils need their own rules (EC not meaningful; "weeks covered" by the soil).
  - Cons / risks: brands change products and charts often (regional variants,
    discontinued lines), so the catalog needs versioning, source URLs, retrieval
    dates, and a contribution path; wrong dosing can cost a harvest, so
    disclaimers and the `50–70 %` start factor are mandatory; trademarks may only
    be used nominatively (no logos), and chart tables should be linked rather
    than copied; it can conflict with the guide's neutral tone if it turns into a
    brand database. Automatic dosing stays out of scope (`#3`, `P0` safety plan).
- **Open questions:**
  - Guide content only, an interactive calculator, or full run integration
    (feeding plan per run, "today's feed" hint, journal entry)?
  - Which brands, substrates (soil, coco, hydro), and regions first?
  - Brand soil presets with "weeks until first feed", or only pre-fertilization
    classes?

### 56. Compare Past Runs Side by Side

- **Priority:** `P2` · **Effort:** `M` · **Risk:** `Low` · **Status:** open (proposal 2026-12-28)
- **Idea:** A run comparison view (subview of the run card or a Field Guide
  tab) that puts archived runs next to each other: strain/genetics, phase
  lengths, yield (g, g/m², g/W), energy (kWh, kWh/g, cost), climate
  stability score, time in VPD/temperature band, notable events, and the
  main photo per phase.
- **Current state:** archived runs with summaries already exist
  (`archived_runs_count`, `find_archived_run()`, `LastRunSummary`, run
  history in the energy read model), but there is no comparison UI.
- **Assessment (score `A-`):**
  - Pros: high value for intermediate and advanced growers ("what did I do
    differently in my best run?"); mostly a read model and a card on top of
    existing data; strong argument for long-term use of the integration.
  - Cons / risks: older runs may lack fields (show gaps honestly); yield
    entry is manual, so g/W is only as good as the input; needs a compact
    layout on mobile.
- **Open questions:** Which metrics first? Compare two runs or a table of
  all runs? Export as CSV (reuse the export pipeline)?

### 57. Calendar Entity for the Run Plan

- **Priority:** `P3` · **Effort:** `S`–`M` · **Risk:** `Low` · **Status:** open (proposal 2026-12-28)
- **Idea:** Provide a Home Assistant `calendar` entity per growbox with the
  phase plan (planned phase starts, flip to flower, expected harvest window
  from the harvest readiness assistant) and, later, planned tasks
  (defoliation, feeding, photo, filter change).
- **Assessment (score `B`):**
  - Pros: appears in the native HA calendar, calendar cards, and calendar
    triggers (notifications "flip tomorrow"), and can sync to external
    calendars; small surface on top of existing phase data.
  - Cons / risks: planned dates change when phases are extended (events must
    update cleanly); task events need a data model if they go beyond derived
    dates; avoid duplicating the journal.
- **Open questions:** Derived events only, or editable tasks (`create_event`)?

### 58. Device-Level Fail-Safe (Auto-Off Heartbeat)

- **Priority:** `P2` · **Effort:** `M` · **Risk:** `Medium` · **Status:** open (proposal 2026-12-28; follow-up of `TD-49`)
- **Idea:** For risky actuators (heater, humidifier, irrigation pump,
  possibly the grow light in the dark period), the integration arms a
  device-side auto-off timer on supported plugs (e.g. Shelly "auto off after
  N minutes") and renews it on every tick while the actuator should stay on.
  If Home Assistant, the integration, or the network fails, the device
  switches itself off after the timeout.
- **Assessment (score `B+`):**
  - Pros: closes the biggest remaining safety gap (actuators keep their last
    state while HA is down) with a real hardware guarantee instead of
    documentation only.
  - Cons / risks: only works with plugs that expose a configurable auto-off
    (vendor-specific services/entities); extra writes on every renewal
    (radio load, flash wear on some devices); wrong configuration could turn
    devices off during normal operation (timeout must exceed the tick and
    retry interval); safety claims must stay modest ("additional layer").
- **Next step:** finish the `TD-49` inventory, then list supported device
  families and their auto-off mechanisms; decide between active renewal and
  a documented static setting (e.g. maximum on-time configured on the plug).

### 59. Daily Grow Digest Blueprint

- **Priority:** `P3` · **Effort:** `S` · **Risk:** `Low` · **Status:** open (proposal 2026-12-28)
- **Idea:** A blueprint next to `critical_safety_alerts` and `ai_grow_check`
  that sends one morning notification per growbox: phase and day, climate
  stability of the last 24 h, notable events (faults, overrides, limits),
  and to-dos (watering due, photo/journal entry, harvest window, filter).
- **Assessment (score `B`):**
  - Pros: low effort, high daily value; uses existing entities and
    attributes; reduces the need to open the dashboard.
  - Cons / risks: the message must stay short and not duplicate critical
    alerts; some to-dos need data that is not exposed as entities yet
    (possibly a small summary attribute or service response).
- **Open questions:** Template-only blueprint or a service that returns a
  ready-made, localized digest text?

### 60. Plant Measurements in the Journal

- **Priority:** `P3` · **Effort:** `M` · **Risk:** `Low` · **Status:** open (proposal 2026-12-28)
- **Idea:** Optional structured fields in journal entries: plant height,
  canopy-to-lamp distance, optionally canopy width. Derived views: height
  and stretch chart (especially the first weeks after the flip), and a hint
  on lamp distance or dimming in relation to the configured PPFD/DLI.
- **Assessment (score `B-`):**
  - Pros: stretch is a key metric for photoperiod growers and for comparing
    runs (`#56`); lamp distance links the journal with the light model.
  - Cons / risks: manual input (must be quick on mobile); the PPFD hint
    depends on the lamp model and is only an estimate; touches the journal
    entry model, which `#50` plans to rework (coordinate both).
- **Open questions:** Which fields? Combine with `#50`?

### 61. Fit into the Home Assistant Ecosystem (Tile Features, Assist, Bridges)

- **Priority:** `P3` · **Effort:** `S`–`M` · **Risk:** `Low` · **Status:** open (proposal 2026-12-28; counterpart: meltem-ha `#20`, `#22`, `#25`)
- **Idea:**
  - **Tile card features:** operating mode, pause/inspection, and key climate
    readouts directly in HA's native tile card.
  - **Assist:** status questions ("Wie geht's dem Zelt?", "Wie hoch ist der
    VPD?") and simple commands (pause, inspection mode) by voice.
  - **Bridges:** check how the growbox entities appear in HomeKit Bridge and
    Google/Alexa, and document what to expose.
- **Assessment (score `B-`):**
  - Pros: makes KrautControl usable outside the custom dashboard; matches the
    "fits perfectly into HA" goal of `#53`.
  - Cons / risks: tile-feature API changes between HA releases (`TD-40`);
    integration-provided Assist sentences are limited for custom integrations;
    must never expose safety-relevant actuators in a way that bypasses the
    `P0`–`P4` hierarchy.
- **Next step:** decide during the `#53` design phase which parts belong to
  the redesign scope.

### 62. Shared Design Tokens and Primitives After the Redesign

- **Priority:** `P3` · **Effort:** `M` · **Risk:** `Low` · **Status:** architecture decided (`ADR-19`; cross-repo counterpart: meltem-ha `#26`)
- **Adopted decision ([ADR-19](./ADRS.md)):**
  - **No shared npm custom-element package:** Home Assistant shares one global
    `window.customElements` registry across all integrations, so unprefixed
    shared packages suffer version skew and break static local `css_parity`
    parsing.
  - **Three-tier repo-local boundary:** (1) strictly integration-prefixed custom
    elements & CSS tokens (`<kc-*>`/`--kc-*` vs. `<mv-*>`/`--mv-*`); (2) pure
    headless Lit controllers & helpers (`confirm_action.ts`, `card_width.ts`,
    `animation_visibility.ts`, `interval.ts`, `escape.ts`, `registry.ts`)
    maintained **byte-identical** across both repos; (3) delimited core
    Material 3 `tokens.ts` block + Top-Layer Popover `<*-tooltip>` checked via
    prefix-normalized (`kc` ↔ `mv`) parity once `#53` ships.
- **Next step:** execute tier 2 & tier 3 alignment during `#53` implementation
  (Wave K3 `WP-K10`–`WP-K12`) and enforce parity with `check_cross_repo_drift.py`.

### 64. "What's New" Hint After Updates

- **Priority:** `P3` · **Effort:** `S`–`M` · **Risk:** `Low` · **Status:** open (cross-repo proposal 2026-12-28; counterpart: meltem-ha `#28`)
- **Idea:**
  - After an update, show a small dismissible hint in the dashboard with the
    two or three user-facing highlights of the new version and a link to the
    full changelog. Remember the last seen version per user.
- **Assessment (score `B-`):**
  - Pros: new features are actually noticed, especially with silent HACS
    updates; can link to the matching Field Guide chapter.
  - Cons / risks: must not nag (one hint per version, easy to dismiss,
    option to disable); highlights need curating per release (see
    [RELEASING.md](./RELEASING.md)) and translation.
- **Open questions:** Per-user or per-installation? Source of highlights: a
  short section in `CHANGELOG.md` or a separate file?

### 65. User Documentation Website

- **Priority:** `P3` · **Effort:** `M` · **Risk:** `Low` · **Status:** open (cross-repo proposal 2026-12-28; counterpart: meltem-ha `#29`)
- **Idea:**
  - Publish the user documentation (installation, configuration, dashboard,
    automations/blueprints, FAQ, troubleshooting) as a website, e.g. MkDocs
    Material on GitHub Pages, built from the existing `docs/` in CI, German
    and English, with search and screenshots.
  - Same structure and look in both repos. The Field Guide stays in the
    dashboard; the site may link to or mirror its chapters from
    `docs/guide/`.
- **Assessment (score `B-`):**
  - Pros: easier to read and search than README and loose Markdown files;
    good target for help links, repairs, and "Report a problem".
  - Cons / risks: extra build and link checks; docs must stay the single
    source (no duplicated content); developer docs stay out.
- **Next step:** inventory existing user docs, define a shared navigation,
  prototype with one repo.

### 66. Smoke and Heat Detector Coupling (`P0` Fire Shutdown)

- **Priority:** `P2` · **Effort:** `M` · **Risk:** `High` (`P0` safety) · **Status:** open (proposal 2026-12-28); **requires a dedicated `P0` safety plan** under [plans/](./plans/README.md) before implementation; counterpart: meltem-ha `#35` (all ventilation units off on alarm)
- **Idea:**
  - Optional binding of one or more HA smoke, heat, or fire detector entities
    (`binary_sensor` with device class `smoke`/`heat`, or a temperature probe
    with a hard fire threshold) per growbox and Lung Room.
  - On alarm: immediate `P0` shutdown of heat and ignition sources (heater,
    grow light, humidifier, irrigation pump), a decision on the exhaust (off to
    avoid feeding the fire vs. on to clear smoke; default and rationale go
    into the plan), a latched fault that needs manual acknowledgement, and a
    critical notification (extend the `critical_safety_alerts` blueprint).
- **Current state:** the engine has a `critical_over_temperature` shutdown for
  climate control, but no detector binding; "smoke" only appears in the guide
  (chapter 00). Grow lights, heaters, and power strips in a closed tent are a
  real fire risk.
- **Assessment (score `B+`):**
  - Pros: highest-severity risk covered with hardware many users already have
    in HA; complements `TD-49` (HA down) and `#58` (device-level fail-safe).
  - Cons / risks: false alarms (steam, dust) must not cause damage (latched
    shutdown is safe, but plants may suffer in the dark/cold, so the
    acknowledgement flow must be clear); the integration only works while HA
    runs, so it must be framed as an **additional** layer, never a substitute
    for proper detectors, wiring, and fuses; test coverage for every
    actuator role.
- **Open questions:** Exhaust on or off on alarm? Also react to the HA core
  `binary_sensor` of a generic smoke detector group? Auto-recovery or
  manual-only?

### 67. Temperature and Humidity Calibration Offsets with a Guided Salt Test

- **Priority:** `P2` · **Effort:** `S`–`M` · **Risk:** `Medium` (affects all climate control) · **Status:** open (proposal 2026-12-28)
- **Idea:**
  - Per bound sensor (canopy, lower probe, Lung Room, leaf temperature) an
    optional offset for temperature and relative humidity, applied before the
    engine sees the value; shown transparently ("raw 62 %, corrected 58 %").
  - A guided salt test in the Field Guide / Settings Hub: put the sensor with
    saturated NaCl solution in a sealed container (≈ 75 % RH, MgCl₂ ≈ 33 %
    for a second point), wait for equilibrium, and let KrautControl compute
    and store the offset; remind yearly.
- **Current state:** only the nominal PPFD can be calibrated
  (`_calibrated_nominal_ppfd`); the existing day/night/VPD offsets shift
  **targets**, not sensor readings. Users can build template sensors in HA,
  which most do not.
- **Assessment (score `B+`):**
  - Pros: cheap hygrometers are often off by ±3–5 % RH, which shifts VPD by
    about 0.1–0.2 kPa and moves the whole control loop; one calibration
    improves every downstream number (VPD, dew point, mold rules).
  - Cons / risks: a wrong offset silently degrades control (hence limits,
    visibility, and an audit entry); offsets must apply consistently in
    engine, charts, exports, and AI context; the salt test needs a stable
    temperature and patience (hours).
- **Open questions:** Single-point offset only, or two-point (offset + slope)?
  Store per entity or per binding?

### 68. Battery and Signal Warnings for Bound Wireless Sensors

- **Priority:** `P3` · **Effort:** `S` · **Risk:** `Low` · **Status:** open (proposal 2026-12-28)
- **Idea:**
  - For every bound sensor, look up battery (and, where available, signal)
    entities of the same HA device and raise an early warning (e.g. below
    20 % battery) before the sensor goes stale.
  - Show it in the existing device/sensor fault area and in the critical
    alerts blueprint as a non-critical item.
- **Current state:** stale detection only fires after a sensor stopped
  reporting; there is no battery handling.
- **Assessment (score `B`):**
  - Pros: turns a sudden control degradation into a planned battery swap;
    small effort via the device registry.
  - Cons / risks: battery entities differ per integration (Zigbee2MQTT, ZHA,
    BLE) and some report only `low`/`ok`; signal quality is rarely
    comparable across stacks, so keep it optional.

### 69. Mother Plants and Clones

- **Priority:** `P3` · **Effort:** `M`–`L` · **Risk:** `Medium` (store/engine) · **Status:** open (proposal 2026-12-28)
- **Idea:**
  - A **propagation/rooting** phase for clones (high RH under a dome, mild
    light, warm root zone) before seedling/veg targets apply.
  - A **mother-plant mode** for a growbox: permanent vegetative targets and
    18/6 light without a planned run end or harvest, with journal and
    cutting-log support ("12 cuttings taken").
  - Optional link between a mother box and the runs started from its
    cuttings (genetics lineage).
- **Current state:** `GrowthPhase` covers seedling → early/late veg → stretch
  → early/late flower → drying → curing; clones and mothers only appear in
  guide texts.
- **Assessment (score `B-`):**
  - Pros: important for advanced and perpetual-harvest growers; reuses most
    of the engine (targets per phase).
  - Cons / risks: new phase affects phase plan, energy forecast, harvest
    assistant, exports, and stores (migration); mother mode breaks the
    "run has an end" assumption; high-RH propagation conflicts with mold
    rules (needs phase-aware thresholds, see `CG-29`).
- **Open questions:** New phase vs. a run type? Lineage tracking needed?

### 70. Weather-Forecast Planning (Heat Waves)

- **Priority:** `P3` · **Effort:** `M` · **Risk:** `Low` (recommendations only) · **Status:** open (proposal 2026-12-28)
- **Idea:**
  - Read the forecast of a configured HA `weather` entity
    (`weather.get_forecasts`) and warn a few days ahead when outdoor or room
    temperatures will likely exceed what the cooling capacity can handle
    (capacity diagnostics already exist).
  - Recommend actions: shift the light period into the night (using the
    existing gradual night-shift from archived `#37`), dim the lamp, pre-cool
    the Lung Room, or plan the flip/harvest around the heat.
- **Current state:** an outdoor weather entity is only an optional auxiliary
  input; the gradual light shift exists but is manual and not
  forecast-driven.
- **Assessment (score `B-`):**
  - Pros: summer heat is one of the most common indoor problems; acting days
    ahead avoids stress during sensitive phases.
  - Cons / risks: forecast quality varies; indoor temperature depends on the
    building, so recommendations must be conservative; never shift the light
    automatically in flower without explicit consent (dark-period guard).
- **Open questions:** Recommendation only, or an opt-in automatic gradual
  shift in veg?

### 71. Actuator Check (Self-Test per Device)

- **Priority:** `P2` · **Effort:** `M` · **Risk:** `Medium` · **Status:** open (proposal 2026-12-28; counterpart: meltem-ha `#33`)
- **Idea:**
  - An opt-in "check devices" action (Settings Hub or setup advisor) that
    pauses the controller (inspection-like state), then switches each bound
    actuator briefly on/off (or to a test level) one after another and
    verifies: (a) the HA entity state follows, (b) the bound power/energy
    sensor shows a plausible draw (where available), (c) optionally a
    qualitative climate response (e.g. exhaust → RH/temperature trend,
    heater → temperature rise) over a short window.
  - Report per device (OK / no state feedback / no power draw / no effect)
    in the dashboard and diagnostics; restore the previous state and resume
    control afterwards.
- **Assessment (score `B+`):**
  - Pros: catches wrong bindings, dead plugs, swapped entities, and
    undersized devices right after setup or after hardware changes; useful
    for support (attach to issues via archived `#63`); complements the capacity
    diagnostics.
  - Cons / risks: real switching, so `P0` guards must stay authoritative (no
    grow light in the flowering dark period, no irrigation pulse without the
    flood-safety rules, no heater test above limits); climate responses are
    slow and noisy (keep them optional and qualitative); power checks depend
    on bound power sensors (`#2`).
- **Next step:** define the test sequence and per-role safety rules; prototype
  with the demo fixtures.

### 72. Persistent Maintenance History

- **Priority:** `P3` · **Effort:** `S`–`M` · **Risk:** `Low` · **Status:** open (proposal 2026-12-28; counterpart: meltem-ha `#34`)
- **Idea:**
  - Store maintenance events persistently in the integration store instead of
    only as a logbook activity: carbon filter replacements (date and weighted
    hours at the time of change, from `reset_carbon_filter_wear`) and
    optional user tasks such as humidifier cleaning, fan cleaning, pH/EC probe
    calibration, or tent cleaning between runs.
  - Show "last done on …" and a short history (e.g. in the Settings Hub or
    the run card), optionally with interval reminders (triggers/alerts).
- **Assessment (score `B`):**
  - Pros: today the carbon filter replacement only emits a
    `carbon_filter_replaced` activity, which disappears with the recorder
    retention; a history shows real filter lifetimes (useful to tune the
    `8,000 h` expectation) and builds good maintenance habits.
  - Cons / risks: store schema change (migration); keep the task list short
    and optional to avoid nagging; reminders must not mix with `P0`/`P1`
    alerts.
- **Open questions:** Which tasks by default? Reminders as alerts, triggers,
  or both?

### 73. Editorial Redesign of Field Guide Diagrams

- **Priority:** `P3` · **Effort:** `M` · **Risk:** `Low` · **Status:** open (proposal 2026-12-29)
- **Idea:**
  - Redesign the 17 Field Guide chapter diagrams under `docs/images/guide/`
    into a calmer, more readable editorial book style: warm off-white paper
    background, muted sage/steel-blue/terracotta palette, open typography
    without nested card boxes, clean architectural dimension lines (`↕`),
    softer gradient airflow ribbons, and fewer micro-labels so every diagram
    communicates its core concept in a few seconds.
  - Evaluate and commit to one asset strategy across the 16 chapters:
    - **(a) Pure Editorial SVG** (`tools/generate_guide_svgs.mjs`): keeps
      small diffs, vector sharpness, automatic terminology checks, and
      single-source-of-truth coupling to `fallbacks.ts` / `physics.ts`.
    - **(b) Curated Raster Illustrations (`.webp`/`.jpg`)**: delivers true
      illustrated-book quality (botanical shading, 3D depth, soft lighting)
      generated from structured layout drafts.
    - **(c) Hybrid *(recommended)***: curated `.webp`/`.jpg` editorial
      illustrations for visual/conceptual chapters (Ch. 00, 01, 02, 07, 09,
      11, 12, 13) paired with matching editorial-styled SVGs for math/data
      plots (Ch. 03 PPFD/DLI, Ch. 04 VPD heatmap, Ch. 05 dryback, Ch. 06 pH
      availability, Ch. 10 terpene boiling points, Ch. 14 evidence hierarchy,
      Ch. 15 priority/dew-point) plus the 2 app-shared symptom posters from
      `svgs.ts`.
- **Current state:** `ch00-tent-airflow-setup.svg` received a first
  decluttering pass (height budget ruler + simplified 4-point key); the
  remaining 16 diagrams still use the denser boxed-card SVG layout.
- **Assessment (score `B+`):**
  - Pros: substantially raises perceived quality and beginner readability of
    the bilingual Field Guide without touching engine logic.
  - Cons / risks: raster assets increase repository size (`~150–300 KB` per
    image in `.webp`), need manual re-generation if targets change, and
    cannot be regex-checked for disallowed terminology automatically (must be
    visually reviewed during generation).
- **Open questions:** Pure SVG vs. Hybrid `.webp` + SVG? Keep `svg-check`
  strictly for SVG charts while tracking raster assets in a manifest?
