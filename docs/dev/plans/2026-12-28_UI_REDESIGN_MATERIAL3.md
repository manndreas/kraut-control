# UI Redesign: Material 3 Look That Fits Home Assistant

Design plan for [IDEAS.md #53](../IDEAS.md#53-align-the-dashboard-look-more-closely-with-home-assistant-both-repos).
Status: **Phase 2 review completed — Phase 3 spec locked & Phase 4a foundation active** (updated 2026-12-29; decisions locked below, shared M3 foundation & controllers landing before Phase 4b card slices).
`meltem-ha` completed its Material 3 redesign pilot (`#114`, `ADR-4`–`ADR-7`,
`ADR-19`) and established the shared tonal surface token ramp (`--kc-*` /
`--mv-*`); KrautControl's pre-redesign discovery (`TD-46`
[FEATURE_INVENTORY.md](../FEATURE_INVENTORY.md), `TD-48`
[ux-review-2026-12.md](ui-redesign/ux-review-2026-12.md)), interactive
prototype ([prototype/index.html](ui-redesign/prototype/index.html)), and
canonical Linux visual-regression harness (`TD-50` Step 1) are now in place.

## Goal

A general design update for all KrautControl cards: **fewer borders, tonal
surfaces, more modern (Material 3 / HA tile-card style)**, while the cards
still blend in seamlessly with native Home Assistant cards in Light and Dark
mode and with third-party themes. Combine it with the open UX fine-tuning items
in the backlog (see below).

Non-goals: new control features, changes to the `engine/` or the `P0`–`P4`
hierarchy, use of private `<ha-*>` elements (keeps the `TD-40` compatibility
risk low).

## Inspiration (user-provided, 2026-12-28)

| File | Shows |
| --- | --- |
| [01-lung-room-view.jpg](ui-redesign/01-lung-room-view.jpg) | Lung Room view: room status, controlled room devices (pause buttons, `P3` chips), room climate chart with comfort band and slider, activity timeline |
| [02-field-guide-diagnosis.jpg](ui-redesign/02-field-guide-diagnosis.jpg) | Kraut-Guide diagnosis tab: pill tabs, search field, segmented symptom area, picture choices, result panel with tinted "recommended action" surface |
| [03-cockpit-overview.jpg](ui-redesign/03-cockpit-overview.jpg) | Cockpit, canopy & leaf-VPD chart, lighting timeline, tent camera with thumbnails, run & journal card |

Common traits: no card-in-card borders, inner tiles as tonal fills, round
tinted icon badges in headers, pill-shaped tabs/buttons/chips, filled active
states instead of borders, large radii, tinted alert surface at the top,
legend chips, generous whitespace. Meltem-ha's six mockups
(`docs/dev/plans/ui-redesign/` in meltem-ha) show the same language and can
serve as additional reference.

## Proposed Process

Same phases as the meltem-ha plan, with two kraut-control specifics. **Run the
holistic UX review `TD-48` (what the dashboards show and where) before Phase 1**,
so the prototype does not polish cards that should be merged, moved, or
removed.

1. **Phase 0 — Baseline & reference (S–M):** current screenshots plus native HA
   reference surfaces (tile card, entities card, more-info dialog, settings
   page; Light/Dark). **Prerequisites from the backlog:** `TD-41` (mobile/tablet
   viewports in `capture_screenshots.py`) and `TD-43` (equipment-level debug
   fixtures), otherwise the reviewers only see one desktop layout of a fully
   equipped tent.
2. **Phase 1 — Interactive prototype (M–L, 1 agent):** one self-contained,
   build-free `prototype/index.html` under `docs/dev/plans/ui-redesign/`, with
   Light/Dark, widths (`360`, `412`, `880`, `1280` px), states (normal, alert,
   pause/inspection, offline sensor, `P0` alarm, empty/loading), and switchable
   variants for open decisions. Screens: cockpit/status, climate chart, lighting
   timeline, camera, run & journal, Lung Room view (room status, actuators,
   activity), Field Guide (tabs + diagnosis), one Settings Hub page. Only HA
   theme variables and the proposed `--kc-*` tokens in one `:root` block.
   **Recommendation: build the prototype for both repos in one go** (shared
   token block, one page per repo), so the design language is reviewed and
   decided once.
3. **Phase 2 — Joint review:** decide the variants, record them in the decision
   log below (and mirror shared decisions into the meltem-ha plan).
4. **Phase 3 — Style guide & token spec (S–M):** adjust
   [UI_STYLE_GUIDE.md](../UI_STYLE_GUIDE.md) exactly to the decisions (radii,
   spacing scale, surfaces, state layers, type ramp, icon badge, chips, tabs,
   motion) and list the tests that change (CSS parity, contrast browser tests,
   snapshots).
5. **Phase 4a — Foundation slice (M, 1 agent, sequential):** `styles/tokens.ts`,
   shared primitives (buttons, chips, segmented/tab pills, KPI tiles, alert
   rows, tooltip incl. `UX-13`), `components/` (`kc-tooltip`,
   `kc-priority-badge`). All cards depend on these files.
6. **Phase 4b — Card fan-out (parallel agents, separate working copies,
   disjoint file ownership):** (1) status/overview/nav, (2) climate chart +
   light cycle, (3) camera, (4) run + journal + phase tip, (5) actuators +
   irrigation + curing, (6) Field Guide, (7) Settings Hub. kraut-control has
   far more surface than meltem-ha (about 1,200 color literals, 179 `:hover`
   rules per the `#53` analysis), so more parallel slices.
7. **Phase 5 — Review (parallel reviewers by angle):** visual match with the
   prototype (Light/Dark × widths), a11y/contrast/RTL/keyboard, regressions and
   code quality (`make check-full`, snapshot diffs), HA-native feel against the
   Phase 0 references. Then a fix loop.
8. **Phase 6 — Wrap-up:** regenerate screenshots (`TD-36`), `CHANGELOG.md`,
   `docs/DASHBOARD.md`, close the absorbed items.

Order across repos: meltem-ha is the smaller pilot (fewer cards) and should go
first through Phase 4–5; kraut-control follows with the proven foundation
slice. Phases 0–3 can run jointly.

## Backlog Items to Combine

Absorbed (visual/layout, touch the primitives the redesign replaces; do not
fix them separately beforehand):

| ID | Topic |
| --- | --- |
| `UX-12` | Climate History (Leaf VPD): live end point too far left, empty space at the bottom |
| `UX-13` | `<kc-tooltip>` bubbles disappear behind neighbouring cards (foundation slice) |
| `UX-14` | Lung Room actuators card not aligned with the status card (icons, padding) |
| `UX-17` | Camera: "Snapshot saved" toast overlaps video controls / compare caption |
| `UX-20` | Settings Hub: "changed" markings too much |
| `UX-21` | Settings Hub: "Lädt neu" / "Im Durchgang" pills unclear (visual part) |
| `UX-22` | Field Guide footer: external-link icons not vertically aligned (same optical-centering class as meltem-ha `UX-07`) |
| `UX-23` | Field Guide targets: column header and day/night icons |
| `UX-24` | Field Guide: text cannot be selected/copied (check `user-select` in the new primitives) |
| `UX-26` | Settings Hub: long entity list squeezes the label column |
| `UX-28` | Settings Hub slides over the HA tab bar when scrolling (stacking/sticky rules) |
| `UX-31` | Run card: "Energie & …" row not vertically centered |
| `#43` | Subtle motion polish |
| `#44` | Run & Journal: align section content with the heading text |
| `#45` | Merge identical actuator pills in the status card |
| `#49` | Journal entry: timestamp in the same line as the climate readout |
| `#52` | Compact run header (badges, larger grow name) |
| `#54` | Priority badge tooltip: explain inactive tiers on hover |

Not absorbed (functional; fix independently): `UX-10`, `UX-11`, `UX-15`,
`UX-16`, `UX-18`, `UX-19`, `UX-25`, `UX-27`, `UX-29`, `UX-30`, `UX-32`.

## Open Design Decisions (prototype variants)

Shared with meltem-ha (decide once): status stripe vs. tinted icon badge,
`12px` readability floor vs. HA sizes, optical `+1px` pill centering vs.
`text-box: trim-both cap alphabetic`, header divider, radii scale.

kraut-control specific:

| ID | Question | Options |
| --- | --- | --- |
| K1 | Alert presentation (`P0`/`P1` stack at the top) | tinted alert surface (mockup 03) / alert rows with icon and start border (today) |
| K2 | Priority badge (`P0`–`P4`) | neutral dot chip (mockups) / tier-colored chip (today) |
| K3 | Field Guide navigation | pill tabs (mockup 02) / segmented track |
| K4 | Actuator rows (Lung Room, actuators card) | list rows with round icon + pause button (mockup 01) / tiles |
| K5 | Chart target band and day/night shading | tinted band + dark-phase area (mockups) / today's style |

## Decision Log

Locked after the Phase 2 joint review (2026-12-29). All Phase 4a foundation and
Phase 4b card slices follow these decisions verbatim and are reflected in
[UI_STYLE_GUIDE.md](../UI_STYLE_GUIDE.md).

### KrautControl-Specific Visual Decisions (`K1`–`K5`)

| ID | Decision | Summary & Rationale |
| --- | --- | --- |
| **`K1`** | **`(b)` Hybrid Alerts** | Borderless Material 3 tonal fill (`--kc-tint-error`, `--kc-tint-warn`, `--kc-tint-info`) **with** `3px` `border-inline-start` (`--kc-error-accent` / `--kc-warn-accent` / `--kc-info-accent`), matching `meltem-ha` `MV_ALERT_STYLES`. Retiring the outer `3px` `ha-card::before` card-edge status stripe in favor of `36px` tinted header icon badges eliminates parallel stripes while keeping `P0`/`P1` urgency unmistakable in Light, Dark, and Forced Colors. |
| **`K2`** | **`(c)` Hybrid Priority Badge** | Borderless neutral tonal dot chip (`--kc-surface-tonal`) for calm `P3`/`P4` states; borderless semantic `--kc-tint-*` + bold label + `>= 3.0:1` dot for `P0`/`P1`/`P2` escalations. Includes `#54` Stage 1 interactive `P0`–`P4` hover/focus/tap tier preview in a height-stabilized `aria-live="polite"` panel inside the rich popover and `UX-32` section-anchor deep-linking into Field Guide Chapter 15 (`#deterministic-p0p4-priority-stack--lung-room-arbitration` / `#deterministische-p0p4-hierarchie--lung-room-arbitrierung`). |
| **`K3`** | **`(a)` Field Guide Pill Tabs** | Borderless pill tabs for the 6 top-level Field Guide tabs (horizontal scroll-snap on `< 640px`), reserving recessed segmented tracks (`KC_SEGMENTED_STYLES`) for 2–4 item in-tab switchers (`6h`/`24h`/`7d`, `Timeline`/`Photos`, `Overview`/`Plan`/`Energy`, `Chapters`/`Glossary`). |
| **`K4`** | **`(b)` Tonal Actuator Tiles** *(user override)* | Controlled actuators (Lung Room & Devices card) render as **borderless Material 3 tonal tiles** (`--kc-surface-tonal`, `36px` tinted icon badge, circular tonal pause button, exact outer card padding alignment with `status-card` resolving `UX-14`). |
| **`K5`** | **`(a)` Chart Target Band & Dark Phase** | Borderless plot surface, tinted target band with crisp AA boundary lines, subtle dark-phase shaded column, and borderless tonal legend chips (zero plot-to-legend divider), absorbing `UX-12` live-dot alignment and compact legend height. |

### Confirmed Shared `meltem-ha` Material 3 Defaults (`ADR-19`)

- **Tonal surface ramp:** `--kc-surface-card`, `--kc-surface-tonal` (`6%`), `--kc-surface-tonal-hover` (`11%`), `--kc-surface-recessed` (`9%`), `--kc-state-hover` (`6%`), `--kc-state-pressed` (`10%`), `--kc-active-fill` (`15%`), `--kc-active-fill-hover` (`22%`), and `--kc-tint-{ok,info,warn,error}` (`14%`), never overriding `<ha-card>`'s theme border or radius.
- **Card status chrome:** Circular `36px` tinted header icon badges (`--kc-badge-size: 36px`, `.kc-icon-badge`) + concise semantic chips retiring outer `3px` `ha-card::before` card-edge status stripes across migrated cards.
- **Header hairline divider:** Keep `1px solid var(--kc-divider)` beneath `.kc-card-header` with semantic `<h2>` headings.
- **Radii, spacing & motion ramps:** Public HA radii (`--ha-border-radius-md: 8px`, `-lg: 12px`, `-xl: 16px`, `--ha-card-border-radius: 12px`, `-pill: 9999px`), `4px` spacing ramp (`--kc-space-1..5`), and shared motion durations/easings (`--kc-dur-fast/normal/slow/enter`, `--kc-ease-standard/out`, `@keyframes kc-panel-in`).
- **Typography & pill centering:** Keep the `>= 12px` (`--kc-font-xs`) readability floor and `tabular-nums`; retire the legacy `+1px/-1px` optical padding and icon `translateY(-1px)` hacks in favor of symmetric `padding-block` + progressive `@supports (text-box: trim-both cap alphabetic)` strictly on non-truncated label `<span>` children (`UX-22`).
- **Top-Layer Popover tooltips (`UX-13`):** Upgrade `<kc-tooltip>` to native Top-Layer `popover="manual"` with explicit `position: fixed; inset: auto; margin: 0; overflow: visible;`, `visualViewport` clamping, capture-phase scroll dismiss, and a genuine `>= 24×24px` DOM hitbox (`.kc-tip-btn` + `.kc-tip-glyph`, WCAG 2.2 SC 2.5.8).
- **Controls & High Contrast (WCAG 2.2 AA):** Mandatory `1px solid var(--kc-control-border)` (`54%` mix, `>= 3.0:1` SC 1.4.11) on `<input>`, `<select>`, and `<textarea>`, plus centralized `@media (forced-colors: active)` fallbacks inside `tokens.ts`.

### Approved `TD-48` Information Architecture Decisions (`P-01`–`P-12`)

| ID | Approved Scope & Delivery |
| --- | --- |
| **`P-01`** | Mobile `360px` daily-check priority & chrome compaction: compact Settings Hub mobile chrome & inline `.sh-select` + `[↗]` row, reduce mobile Journal page size (`8` on `< 680px` vs. `15` desktop), and improve mobile Cockpit climate scanability. |
| **`P-02`** | Material 3 foundation slice & `ADR-19` cross-repo parity (`tokens.ts`, `chrome.ts`, `base_card.ts`, `<kc-tooltip>`, shared headless controllers, `errors.ts`, `toast.ts`, `lazy_wrappers.ts`, `registry.ts`) shipped in Phase 4a. |
| **`P-03`** | Fault, Advisor copy, counter & icon honesty fixes: localize `format_advisor_summary()`, name failed entities in `device_fault` (`UX-11`), clarify `nav-card` active vs. paused/held counts, and replace invalid `mdi:jar-outline` (`UX-15`). |
| **`P-04`** | Cockpit Status actuator declutter: merge identical healthy same-role actuators (`#45`, auto-splitting on fault/hold/limit) and reduce duplicate hold phrasing. |
| **`P-05`** | Climate Chart precision & borderless plot (`K5 = a`, `UX-12`): align live end-point dot cleanly, remove `80–98px` legend void, and default Drying/Curing tents to `RH`/`Temp`. |
| **`P-06`** | Lighting & Tent Camera compaction: inline Lighting header pills, compact Camera action pill row, relocate `.cam-toast` (`UX-17`), and enlarge Compare snapshots in lightbox (`UX-18`). |
| **`P-07`** | Run card reality & visual polish: track completed phase durations and mute unconfirmed default alarms (`UX-29`), raise compact Run grow name (`#52`), normalize teaser alignment (`UX-31`), and reject full `22px` `#44` indent. |
| **`P-08`** | Journal timeline alignment (`#49` inline timestamp + climate), symmetric edit collapse (`UX-30`), and evaluate single-field Markdown journal model (`#50`) separately from CSS migration. |
| **`P-09`** | Settings Hub de-noising (`UX-20`, `UX-21`), desktop label-column grid fix (`UX-26`), sticky rail `--header-height` offset (`UX-28`), WS timeout/refresh decoupling (`UX-16`), and read-only Hardware Wiring block (`#40` / `UX-19`). |
| **`P-10`** | Field Guide cleanup: rename `Targets` column header + sun/moon icons (`UX-23`), explicit `user-select: text` + browser test (`UX-24`), title-first search ranking (`UX-27`), section-anchor deep-links (`UX-32`), `CG-28` observation reset, and retire `UX-25` finder once `#40` lands. |
| **`P-11`** | Interactive `<kc-priority-badge>` tier preview (`#54` Stage 1 in Phase 4a) and mobile tab-bar density relief. |
| **`P-12`** | Structural restraint: add zero new top-level operational cards before `v1.0`, trim duplicated target boxes from `phase-tip-card`, and keep `logbook` heights compact. |

### Affected Test Suites (Phase 4a & 4b)

- **Static CSS & token parity:** `frontend/tests/css_parity.test.ts`, `frontend/tests/styles_tokens_audit.test.ts`, and per-card `*_styles_audit.test.ts` suites (Forced Colors, symmetric pill padding, new `KC_MENU_STYLES`/`KC_DISCLOSURE_STYLES`/`KC_EXTERNAL_LINK_STYLES`, `KC_ALERT_ROW_STYLES`).
- **Component & foundation unit tests:** `frontend/tests/tooltip.test.ts`, `frontend/tests/priority_badge_and_ux.test.ts`, `frontend/tests/errors.test.ts`, `frontend/tests/toast.test.ts`, `frontend/tests/lazy_wrappers.test.ts`, `frontend/tests/controller_*_audit.test.ts`, plus new unit suites for `chrome.ts`, `base_card.ts`, `card_width.ts`, `animation_visibility.ts`, and `escape.ts`.
- **Real-Chromium browser suites:** `a11y_contrast.browser.test.ts` (Light/Dark contrast on tonal surfaces & hybrid priority badges), `cockpit.browser.test.ts` (Top-Layer Popover `<kc-tooltip>` bounds & genuine `24×24px` clearance), `field_guide.browser.test.ts`, `journal_camera.browser.test.ts`, `settings_run.browser.test.ts`, and `visual_regression.browser.test.ts` (canonical Linux baselines refreshed via `update-visual-baselines.yml` after intended visual shifts).
