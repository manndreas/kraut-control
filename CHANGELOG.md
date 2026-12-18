# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Home Assistant–First UI & UX Style Guide & Shared Design Primitives:** Added
  `docs/dev/UI_STYLE_GUIDE.md` defining the shared 4-tier card hierarchy,
  exact `56px` `hui-tile-card` alignment rules, single left-accent bar
  hierarchy, WCAG 2.1 AA Light/Dark contrast rules, MDI-only iconography, and
  `360px` / 1-column section responsive baselines. Expanded
  `frontend/src/styles/tokens.ts` and `frontend/src/components/tooltip.ts` with
  reusable `KC_CARD_CHROME_STYLES`, `KC_BUTTON_STYLES` (tonal, secondary, and
  `36×36px` icon buttons), `KC_SEGMENTED_STYLES` (tab/filter tracks),
  `KC_INPUT_STYLES` (`40px` form fields matching `KC_SELECT_STYLES`), card-host
  hover/focus stacking, and automatic vertical viewport flipping on
  `<kc-tooltip>`.

### Changed

- **Redesigned Field Guide Handbook & Glossary Tab (`field-guide-card` Tab 6) &
  Final Legacy CSS Cleanup:** Overhauled the 11-chapter Handbook and 80-term
  Glossary tab to complete the Field Guide HA-native redesign: replaced the
  legacy `.pill` mode buttons, `.mini-btn` category boxes, and `37px`
  `.search-input` with a unified `.kc-segmented` switcher (`Chapters` /
  `Glossary` with MDI icons) and matching `40px` `.kc-input` search bar
  featuring a leading `mdi:magnify` icon, inline `mdi:close` clear button, and
  `tabular-nums` match counter (`11 / 80`) arranged in a single desktop toolbar
  row (`>= 640px`) that stacks cleanly below `640px`; converted the 7 glossary
  category filters into slim HA-native pill chips that collapse into a
  single-row horizontally scrollable strip with fade/chevron cues and automatic
  scroll-into-view below `560px` (eliminating the 5-row mobile button wall);
  replaced low-contrast white-on-cyan `.chapter-num` boxes (`2.66:1`) with
  thematic `32×32px` HA tonal MDI icon badges per chapter (`00`–`10`) paired
  with a subtle tabular chapter number prefix (`03 ·`); restructured
  chapter and glossary rows via CSS Grid so mobile chapter links sit cleanly
  below bullet points (instead of interrupting titles and copy), glossary
  category badges appear only in the `"All"` view (hidden when a specific
  category is filtered), and verbose 80× `"Read full chapter on GitHub ↗"`
  links become concise wrap-safe source links (`Ch. 03` / `Glossary` +
  `mdi:open-in-new`, removing all raw `↗` glyphs); added a `.kc-empty-state`
  with one-click `"Reset filters"` action for zero-match searches; and removed
  all remaining unused legacy CSS rules from `frontend/src/field_guide/styles.ts`
  (`0` orphaned selectors).
- **Redesigned Field Guide My Setup Tab (`field-guide-card` Tab 5):** Overhauled
  the 2-axis My Setup & Hardware Advisor tab for Home Assistant–native visual
  clarity, top-first urgency, WCAG 2.1 AA contrast, and zero `360px` overflow:
  scoped multi-tent reports to follow the global card-header tent selector
  (`#sel-tent`) when 2+ tents are present (falling back cleanly to all reports
  in standalone configs); elevated evidence-based upgrade recommendations and
  warmup/all-good callouts above the capability matrix with a single `3px`
  severity left-accent bar, two-line recommendation titles/reasons, a visual
  warmup progress bar (`role="progressbar"`), and a wrap-safe All-Good banner
  fixing the `360px` card overflow caused by a `nowrap` `.badge`; added a brief
  highlight pulse when jumping to a recommendation from a bottleneck row;
  replaced hand-rolled inline importance SVGs and raw `✓`/`↓`/`↗` symbols with
  100% MDI `<ha-icon>` indicators, WCAG-AA `--primary-text-color` labels/badges,
  and wrap-safe external footer links (`mdi:open-in-new`); fixed the `6px`
  details indent misalignment and the CSS specificity bug that greyed out active
  bottleneck rows; added a responsive, zero-scroll CSS grid row layout for the
  capability matrix below `640px` (hiding empty `—` details on mobile); moved
  the T0–T4 control-tier legend into a lightweight flat strip below the matrix;
  and added clean singular/plural recommendation counts (`1 recommendation` vs.
  `N recommendations` in EN/DE).
- **Redesigned Field Guide Targets & Substrates Tab (`field-guide-card` Tab 4):**
  Overhauled the Phase & Substrate Targets workspace for HA-native consistency,
  zero desktop clipping, and full `360px` mobile legibility: upgraded the
  deviations callout with a `3px` warning left-accent bar, `mdi:tune-variant`
  icon, hairline-separated rows, and clean `tabular-nums` values (removing raw
  monospace `<code>` blocks); switched both the phase-chart metric selector and
  the genetics toggle to `.kc-segmented` tracks with concise `Photoperiod (12/12)`
  labels; fixed the Phase Progression SVG chart's truncated `"Early"` / `"Frühe"`
  X-axis label (`Early Flower` / `Frühe Blüte`), added opaque card-surface value
  halos so the dashed Max RH cap line never strikes through live readings,
  added contrasting outer marker halos, and wrapped narrow viewports in an
  auto-centered horizontal scroll container so SVG text never shrinks below
  readable sizes; fixed `820px` desktop Phase table clipping (`942px` -> fits
  natively inside `788px` with zero scroll) by stacking active tent badges and
  day/night temperatures cleanly; added responsive 1-line key-value mobile rows
  for phases and substrates below `640px` (omitting empty `—` entries on mobile,
  with inline live chips and zero horizontal table scrolling on smartphones and
  1-column HA sections); upgraded inline Phase live chips and the
  supplementary live strip (`renderTargetsExtraLiveBar`) to WCAG-AA
  `--primary-text-color` chips with semantic MDI icons, clickable HA `more-info`
  drill-downs, and removed the raw `✓` checkmark from `live_eq_ready`; rebuilt
  the Substrate VWC corridor chart with crisp `>= 12px` HTML labels, fixed-height
  SVG range bars, circular live zone markers, and numeric live values in the
  legend; repositioned the AKF footnote directly beneath the Phase table; and
  turned the 60/60 Drying & Curing checklist into a context-aware collapsible
  `<details>` card (auto-open in Drying/Curing, compact 1-line disclosure in
  Veg/Flower) with numbered 3-step rows.
- **Redesigned Field Guide Calculators Tab (`field-guide-card` Tab 3):**
  Overhauled all four interactive grow calculators (PPFD ↔ DLI, Leaf VPD &
  Dew Point, Night-Spike & Intake, EC / PPM & RO Mix) to align with Home
  Assistant's native visual language and fix visual/layout bugs: removed the
  nested `.panel-card` box-in-box container in favor of a flat workspace;
  replaced the four emoji-prefixed sub-navigation pills with a 1-row desktop /
  2×2 mobile `.kc-segmented` switcher using 100% MDI `<ha-icon>` glyphs; added
  a zero-CLS live-sync vs. simulation status bar (`Synced with live sensors` /
  `Simulation active` + `mdi:restore` Reset action); introduced HA-native
  range sliders with `tabular-nums`, deduplicated labels, PPFD unit formatting,
  primary-metric tile hierarchy, and `<kc-tooltip>` guidance for White-LED Lux
  and Leaf-Temp Offset; moved DLI direction to `.kc-segmented` and anchored
  photoperiod presets (`12h / 18h / 20h`) directly beneath the photoperiod
  slider; added a daytime tent basis banner with an inline `Edit` jump-link to
  VPD inside the Night-Spike calculator; added PPM scale subtitles
  (`US · Hanna`, `EU · Eutech`, `AU · Truncheon`) and a Tap/RO mix color
  legend; replaced overflowing `nowrap` badges with wrap-safe, WCAG-AA
  `.calc-status-pill` chips carrying semantic MDI icons (fixing the `360px`
  mobile overflow bug); and upgraded the DLI, 2D VPD heatmap, and Night-Spike
  charts with crisp HTML headers, corrected `Simulation` vs. `Target band` vs.
  dashed `Live` legends, contrast halos, collision-free `70%` RH reference
  labeling, and data-rich `aria-label` summaries.
- **Redesigned Field Guide AI Check Tab (`field-guide-card` Tab 2):**
  Overhauled the read-only AI Grow Check workspace to match Home Assistant's
  native UI language and fix desktop/mobile layout defects: removed the outer
  `.panel-card` border soup and duplicated title/tent headers in favor of a flat
  context bar with an accessible `Read-Only` pill and `<kc-tooltip>` privacy
  explanation; replaced the cramped single-line focus input (previously squeezed
  to `~103px` on `360px` mobile and clipping preset sentences on desktop) with a
  full-width 2-row `.kc-textarea` supporting `Enter` submit, `Shift+Enter`
  newlines, and a clear-focus action; fixed Light-Mode WCAG AA contrast on
  active prompt chips, added toggle-off deselection (`aria-pressed`), and tagged
  dynamic symptom chips with `mdi:stethoscope`; replaced the clipped floating
  sources dropdown (which overflowed the card bottom and neighbor cards) with an
  in-flow collapsible 2-column/1-column disclosure drawer with `Select all`
  reset and `Escape` dismiss; unified toolbar actions with `.kc-btn-secondary`
  and `.kc-btn-tonal` (`100%` MDI icons, zero system emojis); added an inline
  loading skeleton (`aria-busy="true"`), `.kc-error-box` with explicit Retry,
  calm `.kc-empty-state` setup guidance, ephemeral-photo privacy note, copy &
  clear result actions, and refined `--kc-font-m` / `tabular-nums` Markdown
  typography.
- **Redesigned Field Guide Diagnostics Tab (`field-guide-card` Tab 1):**
  Overhauled the leaf-symptom & pest triage workspace to match Home Assistant's
  native UI language: unified Step 1 into a single-row `.kc-segmented` zone bar
  with compact plant-silhouette framing (expanding full-width on `< 560px`
  mobile); introduced a desktop (`≥ 680px`) Master-Detail split pairing a flat
  symptom list with scoped `50×40px` botanical mini-SVG previews directly beside
  the diagnosis panel, collapsing on `< 680px` mobile into a compact centered
  horizontal snap strip (`1 / N` counter + `<`/`>` scroll chevrons) that cuts
  above-the-fold selector height by up to `371px`; replaced the nested
  4-layer live-chip grid (fixing the real desktop & `360px` Botrytis
  condensation-risk overflow bug) with flat, wrap-safe, WCAG-AA/AAA live
  telemetry chips carrying target-band tooltips and direct Home Assistant
  `hass-more-info` drill-down; added `box-sizing: border-box` to `.kc-segmented`
  in `tokens.ts`; elevated *Recommended Action* into a single left-accent
  callout; and replaced all remaining raw emojis/arrows (`⚡`, `✨`, `→`, `↗`)
  with MDI `<ha-icon>` icons.
- **Redesigned Field Guide Shell (`field-guide-card`):** Aligned the outer
  chrome of `custom:kraut-control-field-guide-card` with Home Assistant's native
  visual language by wiring all shared `tokens.ts` primitives
  (`KC_CARD_CHROME_STYLES`, `KC_BUTTON_STYLES`, `KC_SEGMENTED_STYLES`,
  `KC_SELECT_STYLES`, `KC_INPUT_STYLES`, `KC_ALERT_STYLES`,
  `KC_DIVIDER_LIST_STYLES`) and `overflow: visible` on `ha-card`; simplified the
  header to a `20px` `mdi:book-open-variant` icon + title + multi-tent selector
  (removing the marketing subtitle and redundant manual language switcher so the
  card always follows Home Assistant's active language); replaced the six
  high-contrast-failing pill tabs and raw `✨` emoji with an HA-native underline
  tab bar (`ha-tab-group` style, WCAG AAA text contrast, uniform `17px` MDI
  icons on all 6 tabs, and single-row horizontal scrolling with subtle left/right
  scroll chevrons on narrow/mobile `360px` viewports); upgraded loading and
  locale-error fallbacks to a localized zero-CLS `.kc-skeleton` and
  `.kc-error-box` with Retry; and polished footer links with wrap-safe
  `mdi:open-in-new` icons.
- **Redesigned Grow Journal & Photo Timeline (`journal-card`) Card:** Overhauled
  `custom:kraut-control-journal-card` to eliminate visual clutter and align with
  Home Assistant's native visual language (`KC_CARD_CHROME_STYLES`,
  `KC_BUTTON_STYLES`, `KC_SEGMENTED_STYLES`, `KC_SELECT_STYLES`,
  `KC_INPUT_STYLES`, `KC_DIVIDER_LIST_STYLES`, `KC_ALERT_STYLES`). Simplified
  the top bar to a human-readable run switcher alongside a primary tonal
  **+ New entry** button and compact `40×40px` icon controls for **Snapshot
  now** (with dark-period guard tooltip), **Edit run**, and a dedicated
  contextual **Export** drawer (`This run` / `All runs` scope + Markdown, JSON,
  and ZIP); replaced the bordered KPI pill wall with a calm two-line flat run
  summary strip (with semantic `mdi:seed-outline`, `mdi:sprout-outline`, and
  `mdi:pot-outline` icons grouping cultivar + breeder, plant count, substrate,
  and run days + flower days) fused with a sleek `10px` pill-segmented WCAG-compliant phase progress bar and flat
  clickable phase legend; moved the collapsible monthly calendar (anchored to
  the latest active month with a dot legend) alongside the search/category
  filter and sort controls next to unified segmented tabs
  (`Timeline | Notes | Photos | Phases`), removing misaligned marker dots, the
  redundant day-chip strip, and the permanently stacked duplicate photo strip;
  added a responsive 2/3/4-column **Photos** gallery grid with untruncated
  climate/VPD captions and Timelapse Lightbox plus progressive **Load more /
  Show all** pagination (`15` timeline entries / `16` photos per page) for long
  runs; upgraded timeline rows and the entry composer with real MDI category
  icons, consistent flush-left timestamps aligned across every row type,
  full-height photo thumbnails, quiet hover-revealed row actions, progressive
  backdating behind a compact toggle on active runs, and 100% MDI `<ha-icon>`
  glyphs (zero emojis or raw Unicode arrows/crosses); and added zero-CLS
  `.kc-skeleton` loading, `.kc-error-box` with Retry recovery, and an
  empty-timeline **Add first entry** CTA.
- **Redesigned Grow Report Download (`report-download-card`) Card:** Aligned
  standalone `custom:kraut-control-report-download-card` with Home Assistant's
  native visual language (`KC_CARD_CHROME_STYLES`, `KC_BUTTON_STYLES`,
  `KC_SELECT_STYLES`, `KC_ALERT_STYLES`) by replacing raw Unicode arrows and
  dismiss symbols with 100% MDI `<ha-icon>` glyphs, adding optional
  `show_header` support with a resolved growbox badge for multi-tent
  dashboards, adding 1-click authenticated **ZIP** bundle downloads
  (Markdown + JSON + photos & timelapse) alongside primary tonal **Markdown**
  and secondary **JSON** actions, making narrow (`< 600px` / `412px` / `360px`)
  button rows align flush with the scope selector while wide cards sit in a
  single crisp row, replacing layout-shifting busy text with an inline button
  spinner (`mdi:loading`) + screen-reader status announcement, updating
  `getGridOptions()` to `{ columns: "full", rows: "auto" }`, and adding
  zero-CLS `.kc-skeleton` loading, `.kc-empty-state` not-found/waiting, and
  `.kc-error-box` with immediate Retry recovery.
- **Redesigned Regulated Devices (`actuators-card`) Card:** Aligned
  `custom:kraut-control-actuators-card` with Home Assistant's native visual
  language (`KC_CARD_CHROME_STYLES`, `KC_BUTTON_STYLES`, `KC_ALERT_STYLES`) by
  replacing all system emojis with 100% MDI `<ha-icon>` glyphs, upgrading row
  icons to `34px` circular role-tinted badges with aligned role-group tree
  connectors and `more-info` drill-down affordances, unifying `P0`–`P4`
  priority badges and `Actual → Target` divergence targets to WCAG 2.1 AA
  contrast across Light and Dark modes, surfacing active device fault counts
  (`1 fault` / `2 faults`, `1 Störung` / `2 Störungen`) alongside paused/held
  chips, a `>= 32px` scope-isolated **Resume all** button, and a compact
  integrated P0 safety reminder in Tier 1, restructuring `< 680px` Lung-Room
  and mobile rows into a clean 2-level telemetry/context layout with zero
  orphaned priority badges, upgrading the inline pause/extend drawer to labeled
  `32px` touch-friendly pills, localizing German/English remaining-time units
  including `< 1 min` / `< 1 Min.`, fixing block `ha-card` sizing and
  `getGridOptions()` (`columns: "full"`), and adding zero-CLS `.kc-skeleton`
  loading, `.kc-empty-state`, `.kc-error-box` with Retry, and dismissible
  action-error alerts.
- **Redesigned Subview Navigation Card & Column 3 Dashboard Heading:** Aligned
  `custom:kraut-control-nav-card` pixel-for-pixel with Home Assistant's native
  `56px` `hui-tile-card` geometry (`X = 28px` icon center, `X = 56px` text
  edge, `22px` icons, `14px / 20px / 500` titles, `12px / 16px` tabular
  subtitles), added WCAG 2.1 AA pause/fault pill badges with semantic MDI icons
  and proper EN/DE singular/plural grammar (`1 fault` / `2 faults`, `1 Störung`
  / `2 Störungen`), simplified the Devices subtitle to calm `active / total`
  ratios without duplicating the pause badge while preserving paused counts
  during active faults, kept navigation rows immediately clickable with
  zero-CLS inline subtitle skeletons and a calm secondary Refresh footer strip
  when live counters fail to load, and added a native **More views** /
  **Weitere Ansichten** section heading above the navigation card in Growbox
  Column 3 so subview links stay clearly separated from Airflow controls.
- **Redesigned Climate History Card with Integrated Target Bullet-Gauge & Live
  Push:** Overhauled `custom:kraut-control-climate-chart-card` into a 4-tier
  Home Assistant–native layout (`KC_CARD_CHROME_STYLES` + `KC_SEGMENTED_STYLES`)
  with a horizontal target Bullet-Gauge (blue/green/amber zones, RH mold/carbon
  ceiling marker, and edge-clamped live halo needle across Leaf VPD,
  Temperature, and Humidity — replacing the separate semicircular Leaf VPD
  `gauge` card in the Canopy dashboard section), accessible shape+color status
  icons (`✓`/`↑`/`↓`/`!`), honest `unavailable` live sensor telemetry and
  top-first exception banners, observed `6h`/`24h`/`7d` window min–max spans,
  clickable Home Assistant `more-info` drill-downs for sensors and growth phase,
  zero-CLS card and plot loading skeletons, error recovery with Retry,
  pixel-aligned X-axis ticks, 100% MDI crosshair tooltip icons, `Home`/`End` and
  `Shift+Arrow` keyboard scrubbing, `<kc-tooltip>` agronomic hints, and instant
  WebSocket push updates via `kraut_control/subscribe_climate_targets`.
- **Redesigned 24h Light Cycle Card & Unavailable Light Telemetry:** Overhauled
  `custom:kraut-control-light-cycle-card` with top-priority active safety,
  schedule-mismatch, and purge alert banners, honest `unavailable` grow-light
  telemetry (`actual_light_unavailable`), a fixed-height 24h photoperiod bar
  with a high-contrast edge-clamped halo marker, dedicated Pre-Dark Purge and
  Quiet Hours sub-tracks, pixel-aligned hour ticks, interactive
  hover/touch/keyboard scrubbing, clickable Home Assistant `more-info` controls,
  shared `KC_CARD_CHROME_STYLES` skeleton/empty/error + Retry states,
  `columns: "full"` section sizing, optically aligned `<kc-tooltip>` triggers,
  and 100% MDI vector icons.
- **Redesigned Live Phase Tip Card & Live Dashboard Section:** Overhauled
  `custom:kraut-control-phase-tip-card` with responsive structured target tiles
  (day/night temperature, target & max RH, leaf VPD, DLI/PPFD), clean inline
  Markdown rendering (borderless tabular numeric emphasis with `≤`/`≥`
  operators) across phase and substrate tips, a highlighted "When to advance"
  milestone strip, structured deviation rows, dedicated substrate VWC guidance,
  direct clickable phase-title `more-info` drill-down, in-app Field Guide
  navigation alongside wrap-safe external chapter links, skeleton loading, and
  Retry recovery. Upgraded the auto-generated dashboard's Phase Tip section from
  a static Markdown card to the live-updating
  `custom:kraut-control-phase-tip-card`.
- **Redesigned Controller Status Card with Integrated Problem Alerts & Timers:**
  Overhauled `custom:kraut-control-status-card` into a focused 3-tier layout
  aligned to native Home Assistant `hui-tile-card` `56px` geometry, integrating
  active P0/P1 problem alerts (`dark_period_light_leak`, `device_fault` with
  full multi-line `fault_summary`, `sensor_degraded`, `condensation_risk`,
  `lung_room_mold_risk` with `lung-rooms` navigation, and `irrigation_lockout`
  across both Cockpit and Multi-Tent Overview) plus live countdown chips for
  maintenance pause, manual hold, and inspection light timers — replacing the
  separate conditional HA alert and timer tiles around the status card while
  keeping zero extra WebSocket traffic. Decoupled controller state icon tones
  from outer card alert escalation, eliminated nested double `3px` left accent
  bars, fixed WCAG 2.1 AA contrast on `P0`–`P4` priority badges and shared
  `.kc-alert.is-error` / `.kc-lazy-error` banners, unified duplicate keyboard
  focus stops into one primary drill-down button, replaced touch-inaccessible
  HTML `title` tooltips on paused devices with `<kc-tooltip>`, added
  skeleton/empty/error + Retry states, and added real-Chromium `360px`
  zero-overflow browser tests.
- **Release-Tag-Pinned Documentation Links:** Field Guide chapter, glossary,
  phase-tip, and Setup Advisor GitHub links now pin to the installed
  integration's release tag (`v<version>` from `manifest.json`, falling back to
  `main` for dev versions) so older installations keep working if documentation
  paths are reorganized on `main`.
- **Terminology & Localization Polish (`Carbon Filter`, `HRV / ERV`, `rF`):**
  Replaced German-only abbreviations (`AKF`, `KWL`, `WRG`, `SF nematodes`)
  across English UI strings, translations, AI Grow Check context,
  documentation, and generated SVG diagrams with idiomatic English terms
  (`Carbon Filter` / `Carbon`, `HRV / ERV`, *Steinernema feltiae* nematodes)
  while keeping `AKF`, `KWL`, and `WRG` intact in German; made generic
  room-ventilation config-flow labels brand-neutral and unified German `rF`,
  `KI-Grow-Check`, and `Klima-Modus` wording.
- **Botanical SVG Redesign (Field Guide, Handbook & README):** Redesigned all
  27 Field Guide symptom illustrations and 5 plant-zone silhouettes with a
  unified botanical leaf generator (strictly interior veins and overlays, plus
  tuned dark-mode contrast) and closed multi-bract flower cones. Harmonized
  margins, typography, alignment, and footer spacing across all 12 handbook
  chapter diagrams (`Ch. 00`–`Ch. 10`) and updated the light/dark README
  architecture diagrams with aligned cards and the new botanical leaf emblem.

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

[Unreleased]: https://github.com/manndreas/kraut-control/compare/v0.12.0...HEAD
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
