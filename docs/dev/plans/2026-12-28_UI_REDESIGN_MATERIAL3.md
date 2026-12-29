# UI Redesign: Material 3 Look That Fits Home Assistant

Design plan for [IDEAS.md #53](../IDEAS.md#53-align-the-dashboard-look-more-closely-with-home-assistant-both-repos).
Status: **Phase 1 interactive prototype ready — awaiting Phase 2 joint review (`TD-48` + `K1`–`K5`)** (updated 2026-12-29; no production cards modified yet).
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

To be filled after the Phase 2 review.
