# Technical Debt, UX Defects & Control Logic Gaps

Living backlog for **KrautControl** architectural/tooling debt (`TD-xx`),
verified UX defects (`UX-xx`), and control-logic gaps (`CG-xx`).

- New product features live in [IDEAS.md](./IDEAS.md).
- Durable architectural decisions live in [ADRS.md](./ADRS.md).
- Resolved and intentionally parked debt (`TD-01`–`TD-35`, `TD-37`–`TD-39`,
  `TD-41`–`TD-43`, `TD-46`–`TD-49`, `TD-51`, `TD-53`–`TD-54`, `TD-56`–`TD-57`,
  `UX-01`–`UX-18`, `UX-20`–`UX-32`, `CG-01`–`CG-28`) lives in
  [archive/TECHNICAL_DEBT_ARCHIVE.md](./archive/TECHNICAL_DEBT_ARCHIVE.md).

## How to Use This Register

- **ID namespaces (strictly monotonic — never reuse retired IDs):**
  - `TD-xx` — Architecture, contracts, tooling, CI, and developer docs *(next free: `TD-58`)*
  - `UX-xx` — Verified user-facing UI/UX defects *(next free: `UX-33`)*
  - `CG-xx` — Control-engine, sensor-fusion, irrigation, and arbitration gaps *(next free: `CG-30`)*
- **Workflow:**
  1. Pick an item by ID, re-verify the referenced files and line numbers against
     current `main`, and work on a dedicated branch (`refactor/<topic>` or
     `fix/<topic>`) per [AGENTS.md](../../AGENTS.md).
  2. Add a regression test **first** for every defect or behavior change; for
     control-logic gaps, add or update a closed-loop scenario in
     `tools/simulate_climate.py`.
  3. Every item must obey the invariants in [AGENTS.md](../../AGENTS.md)
     (pure `engine/`, non-negotiable `P0`–`P4` hierarchy, flowering dark-period
     guard, change checklist).
  4. When completed: add a `CHANGELOG.md` entry if user-visible, record any
     durable architectural decision in [ADRS.md](./ADRS.md), and move the
     resolved item into
     [archive/TECHNICAL_DEBT_ARCHIVE.md](./archive/TECHNICAL_DEBT_ARCHIVE.md).
- **Legend:** Effort `S` (< 0.5 day) · `M` (1–2 days) · `L` (> 2 days). Risk is
  regression risk.

## Recommended Next Steps

1. **Material 3 Phase 5 verification (`TD-50`, `TD-55`):** The full Material 3
   redesign across all 14 custom cards (`#53`, `ADR-20`, `ADR-21`) and all
   resolved `UX-10`–`UX-18`, `UX-20`–`UX-32`, and `CG-28` items are merged.
   Next up is expanding `visual_regression.browser.test.ts` to all 14 cards
   with canonical Linux M3 baselines (`TD-50`) and completing the systematic
   Shadow-DOM WCAG 2.2 AA browser audit (`TD-55`).
2. **Data safety & HA `2027.1` verification (`S`):** `TD-52` (backup and
   restore verification of runs, journal, and photos) and remaining live HA
   `2027.1` frontend checks in `TD-40` (monitored weekly by
   `.github/workflows/ha-compat.yml`).
3. **Contracts & tooling (`M`):** `TD-36` (screenshot release gate/bot Steps
   2–3; Step 1 soft CI hint and `[dependency-groups] screenshots` pinning are
   done).
4. **Post-`v1.0` subsystems (`L`):** `CG-29` (sensor plausibility detectors)
   and `UX-19` (multi-HA-device physical grouping edge cases) remain open
   alongside post-`v1.0` ideas in [IDEAS.md](./IDEAS.md).

---

## Overview

### Technical Debt (`TD`)

| ID | Item | Effort | Risk |
| --- | --- | --- | --- |
| [`TD-36`](#td-36--stale-readme-screenshots--release-gate--optional-bot-step-1-done) | Stale README screenshots — release gate & optional bot (Step 1 done) | M (steps 2–3) | Low (CI only; no runtime code) |
| [`TD-40`](#td-40--home-assistant-20271-review-deprecations-and-frontend-changes--code-ready-items-done-in-pr-118-live-20271-verification-pending) | Home Assistant `2027.1` review (deprecations and frontend changes — code-ready items done in PR `#118`, live `2027.1` verification pending) | S (remaining verification) | Low–Medium (frontend internals are not public API) |
| [`TD-44`](#td-44--slow-cold-start-initialization-on-a-medium-sized-installation-optionsflow-reload-path-fixed-in-pr-127-cold-start-timings-still-open) | Slow cold-start initialization on a medium-sized installation (OptionsFlow reload path fixed in PR `#127`; cold-start timings still open) | S–M | Low |
| [`TD-45`](#td-45--pending-review-task-persona-walkthroughs-of-a-complete-home-grow-beginner-intermediate-advanced-expert) | Pending review task: persona walkthroughs of a complete home grow (beginner, intermediate, advanced, expert) | M | Low |
| [`TD-50`](#td-50--visual-regression-tests-for-all-14-cards-step-1-harness--4-smoke-baselines-done-in-pr-132-full-m3-baselines-pending) | Visual regression tests for all 14 cards (Step 1 harness + 4 smoke baselines done in PR `#132`; full M3 baselines pending) | S–M (full 14-card expansion) | Low |
| [`TD-52`](#td-52--data-safety-backup-and-restore-of-runs-journal-and-photos-are-not-documented-or-tested) | Data safety: backup and restore of runs, journal, and photos are not documented or tested | S | Low |
| [`TD-55`](#td-55--no-accessibility-audit-wcag-22-aa-automated-checks-cover-contrast-only) | No accessibility audit (WCAG 2.2 AA); automated checks cover contrast only | M | Low |

### UX Defects (`UX`)

| ID | Item | Effort | Risk |
| --- | --- | --- | --- |
| [`UX-19`](#ux-19--several-entities-of-one-physical-device-circulation-fan-plug--mode--speed-level-are-not-always-treated-as-one-device) | Several entities of one physical device (circulation fan plug + mode + speed level) are not always treated as one device | M | Medium |

### Control Logic Gaps (`CG`)

| ID | Item | Effort | Risk |
| --- | --- | --- | --- |
| [`CG-29`](#cg-29--sensor-plausibility-beyond-staleness-is-missing-stuck-saturation-frozen-values-implausible-jumps-disagreeing-probes) | Sensor plausibility beyond staleness is missing (stuck saturation, frozen values, implausible jumps, disagreeing probes) | M | Medium |

---

## Open Technical Debt (`TD`)

### TD-36 — Stale README screenshots — release gate & optional bot (Step 1 done)

- **Effort:** M (steps 2–3) · **Risk:** Low (CI only; no runtime code)
- **Evidence:** `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `tools/check_changed.py`, `pyproject.toml`, `tools/capture_screenshots.py`, `docs/dev/DEVELOPER.md`, `Makefile`

38 lossless WebPs (`19` views × light/dark) in `docs/images/screenshots/` are regenerated by hand (`make screenshots`, needs a local HA + Playwright in `.venv-screenshots` or `uv sync --group screenshots`). **Step 1 (done):** non-blocking screenshot-staleness check inside the `changes` job in `.github/workflows/ci.yml` (`tools/check_changed.py --github-output`) posts a notice & job summary when `frontend/src/**`, `custom_components/kraut_control/frontend/dashboard/**`, `custom_components/kraut_control/frontend/widgets/**`, `custom_components/kraut_control/frontend/panel.py`, `custom_components/kraut_control/frontend/field_guide.py`, `custom_components/kraut_control/strings.json`, or `custom_components/kraut_control/locale/**` change without `docs/images/screenshots/**`, and `home-assistant-frontend`/`pillow`/`playwright`/`time-machine` are declared under `pyproject.toml` `[dependency-groups] screenshots` (locked in `uv.lock`). **Remaining:** (2) *Release gate (M):* a `workflow_dispatch` + `release.yml` pre-step that runs `tools.capture_screenshots` on the pinned `ubuntu-26.04` runner (fixed clock `DEMO_FIXED_NOW`, pinned `homeassistant` + `home-assistant-frontend`, bundled fonts), compares with perceptual tolerance (e.g. per-image changed-pixel ratio > 2 %), uploads a diff artifact, and **warns** (or fails only on release). (3) *Optional bot (M):* if CI becomes the canonical generator, a manual workflow opens a PR with refreshed WebPs, which also removes the Mac-vs-Linux rendering drift; then (2) can compare like with like. Prerequisite: verify that `capture_screenshots.py` runs headless on Linux. Related existing guards already cover *behavior*: Syrupy snapshots (dashboard structure) and the Vitest browser suite (`make test-browser`).

### TD-40 — Home Assistant `2027.1` review (deprecations and frontend changes — code-ready items done in PR `#118`, live `2027.1` verification pending)

- **Effort:** S (remaining verification) · **Risk:** Low–Medium (frontend internals are not public API)
- **Evidence:** `frontend/src/cards/*/*-card.ts` (`set hass`), `frontend/src/cards/lazy_wrappers.ts`, `pyproject.toml`, `hacs.json`

Sources: HA contributors blog (2026-12-01 to 2026-12-18) and the community thread *HA 2027.1.0(-dev) – Frontend custom plugin development and HA changes to review* (checked against frontend dev `9435d5e`; `2027.1` is not released yet, dev may still change). **(1) Deprecated platform constants & private `Store._*` cleanup (done in PR `#118`):** migrated all 9 deprecated `homeassistant.components.climate` constants in `climate.py` and `adapters/climate.py` to `ClimateEntityStateAttribute`, `ClimateEntityCapabilityAttribute`, `ClimateService`, and `ClimateServiceArgument`; replaced private `Store._*` mutations in `__init__.py` with `KrautControlStore.close()` backed by `Store.make_read_only()`. **(2) Private HA `<ha-camera-stream>` guard (done in PR `#118`):** added `isNativeCameraStreamSupported()` (registration + prototype descriptor writability check for `.hass`/`.stateObj`) and `@error` fallback to live-preview polling in `camera/render_stage.ts` & `camera-card.ts`. **(3) State-update model (to verify against final `2027.1`):** HA no longer rebuilds the root `hass` on every state change (`frontend#57067`); `hass.states` is a one-time getter, while supported custom cards and panels still receive new `hass` through the public `set hass()` setter (compat boundary). All KrautControl cards use that setter (plus `lazy_wrappers.ts`, which forwards `hass` synchronously) and read `hass.states` in render paths, so no change is expected, but hosts outside a normal dashboard (dialogs, Browser Mod popups, iframes), live-key computations (`_computeLiveKey`, `hydration_controller` signatures), and the `callWS` polling gates in `nav-card.ts` have not been tested against the new model. **(4) Card/badge skeleton overlay (`#56106`, to verify against final `2027.1`):** HA now wraps cards in `ha-skeleton-overlay`, which remembers previous dimensions; interaction with our own `.kc-skeleton`, the zero-CLS min-heights (`UX-12`), the lazy wrappers (async element definition), and `grid_options: rows auto` is unverified, and screenshots may change. **(5) Not applicable:** we ship no visual card editors; `strategy.ts` output uses legacy tile keys that remain supported (`#56775`). **Verified not affected:** `UNDEFINED`/`UndefinedType` (unused), `RepairsFlow` (`_KrautRepairsFlow` never sets `issue_id`, no manual `async_init`), notify entity, `ISSUE_KEYS_TO_REDACT` (our issues are not persistent), ingress `X-Ingress-Path` (apps only), Marketplace ZIP/`content_in_root` (cards are served by the integration). The final `2027.1` release notes (expected early January 2027) were not available.

### TD-44 — Slow cold-start initialization on a medium-sized installation (OptionsFlow reload path fixed in PR `#127`; cold-start timings still open)

- **Effort:** S–M · **Risk:** Low
- **Evidence:** `custom_components/kraut_control/__init__.py` (L318-380), `const.py` (L170), `adapters/override.py`, `coordinator/__init__.py`, `coordinator/tick.py` (L788 grace), `docs/dev/TODO.md` in meltem-ha (`TODO-27`)

Non-structural OptionsFlow updates now use `_setup_snapshot` live-option diffing in `__init__.py` (PR `#127`), skipping full reload and preserving `ManualOverrideTracker` holds and `StartupGraceTracker` windows. Still open (static analysis only, no live timings measured): on cold HA start, `async_setup_entry` awaits `coordinator.async_config_entry_first_refresh()` before `async_forward_entry_setups`, so entities/platforms appear after the first full control tick, and `DEFAULT_STARTUP_GRACE_SECONDS = 90` suppresses fault/degraded alerts for 90 s. Counterpart in meltem-ha: `TD-05`. **Assessment (score `B`).** Open: number of growboxes/actuators/sensors, HA startup log lines with durations, and whether any delay remains on cold restart.

### TD-45 — Pending review task: persona walkthroughs of a complete home grow (beginner, intermediate, advanced, expert)

- **Effort:** M · **Risk:** Low
- **Evidence:** `docs/guide/`, `docs/SETUP.md`, `docs/PHASES_AND_VPD.md`, `docs/dev/IDEAS.md`, this file

User request (2026-12-27): mentally play through a whole home grow, from start to finish, for each of the four personas, and think about where the product could support each persona better in different scenarios. **Not performed yet; recorded only as a planned action, no findings.** Existing material that such a review can build on (not analyzed now): the Field Guide handbook and glossary (`docs/guide/{de,en}`), `docs/SETUP.md`, `docs/PHASES_AND_VPD.md`, `docs/IRRIGATION.md`, `docs/DRYING_AND_CURING.md`, `docs/HARDWARE_RECIPES.md`, the setup wizard and Settings Hub, the setup advisor ("My setup" recommendations), the AI check, the operating modes (autopilot / manual / advisor / standby), and the ideas/defects already recorded in `IDEAS.md` and this file, many of which are persona-related (for example `#42` operating presets, `#40` settings wiring overview, `UX-19`, `UX-25`, `UX-29`, `CG-28`). Expected scope of the review (as a frame, to be decided by the user): the lifecycle stages from planning and hardware choice, setup and first start, germination/seedling, vegetative, flowering, harvest, drying, curing, to run archive and the next run; for each stage per persona: needed information, decisions, risks, and where the UI/automation helps or gets in the way; outcome as a prioritized list of findings (new items in `IDEAS.md` / this file). Related: the dashboard-level equivalent for meltem-ha is `TODO-31` there. **Assessment (score `B`).** Open: precise persona definitions (experience, equipment level, expectations of automation), which scenarios (tent size, soil vs. hydro, autoflower vs. photoperiod, with/without sensors and actuators, problems such as pests, heat waves, power loss), and in which form results are kept.

### TD-50 — Visual regression tests for all 14 cards (Step 1 harness + 4 smoke baselines done in PR `#132`; full M3 baselines pending)

- **Effort:** S–M (full 14-card expansion) · **Risk:** Low
- **Evidence:** `frontend/tests/browser/visual_regression.browser.test.ts`, `vitest.browser.config.ts`, `.github/workflows/update-visual-baselines.yml`, `.github/workflows/ci.yml`, `.github/workflows/ha-compat.yml`; related `TD-36`, `IDEAS.md #53`; meltem-ha `TD-23`

**Step 1 (done in PR `#132` + Wave-K9 Close):** Added the canonical Linux (`ubuntu-26.04`) Chromium visual regression harness (`frontend/tests/browser/visual_regression.browser.test.ts`, deterministic `UTC` timezone, shadow-tree animation freeze, `setReducedMotion("reduce")`, `pixelmatch` tolerance), pinned deterministic Linux fonts (`fonts-liberation`, `fonts-noto-core`) in `ci.yml`, `ha-compat.yml`, and `.github/workflows/update-visual-baselines.yml` (native `workflow_dispatch --ref <branch>` selector, `permissions: {}`), failure-only `visual-regression-diffs` artifact uploads in `ci.yml`, and 4 committed canonical Linux smoke baselines (`status-card` and `light-cycle-card` at `light-412` and `dark-880`). **Remaining (`WP-K12`, post-`#53` Material 3 redesign):** Expand `visual_regression.browser.test.ts` to cover all 14 cards across Light/Dark and mobile/tablet/desktop widths, regenerate and commit the full canonical `ubuntu-26.04` M3 baseline set via `update-visual-baselines.yml`, and tighten `vitest.browser.config.ts` to fail-closed unconditionally on Linux (`process.platform === "linux"`).

### TD-52 — Data safety: backup and restore of runs, journal, and photos are not documented or tested

- **Effort:** S · **Risk:** Low
- **Evidence:** `custom_components/kraut_control/persistence/store.py`, `const.py` (`EXPORT_DIR_NAME`), `runs/snapshots.py`, `frontend/export_zip_view.py`, `docs/`

Proposal (2026-12-28). Run state, journal, and archived runs live in the integration store (`.storage`, `KrautControlStore`); photos, snapshots, and exports live in `<config>/kraut_control_exports`. Both are inside the HA config directory, so they should be part of regular HA backups, but this is neither documented nor verified, and a large photo folder can bloat every backup. A journal spanning several runs is valuable to users and cannot be recreated. **Assessment (score `B`):** small effort, prevents a painful loss scenario. **Proposal:** (1) verify full and partial HA backups and a restore on a test instance (store, archived runs, photos, timelapse); (2) document what is backed up, the expected size, and how to exclude or prune photos; (3) optionally warn in diagnostics/repairs when the export folder gets very large; (4) check behavior when a restored store references missing photo files. **Risks/costs:** depends on HA backup behavior across versions.

### TD-55 — No accessibility audit (WCAG 2.2 AA); automated checks cover contrast only

- **Effort:** M · **Risk:** Low
- **Evidence:** `frontend/tests/browser/`, `frontend/src/cards/`, `docs/dev/UI_STYLE_GUIDE.md`; related `IDEAS.md #53`, `TD-48`; meltem-ha `TD-26`

Cross-repo proposal (2026-12-28, same in meltem-ha `TD-26`). Keyboard operation (tabs, sliders, dialogs, lightbox, Settings Hub), screen-reader labels and live updates, focus order and visibility, touch target sizes, and reduced-motion handling (`UI_STYLE_GUIDE` §6) are not audited end to end. **Assessment (score `B`):** the `#53` redesign rebuilds all primitives, the cheapest moment to bake accessibility in. **Proposal:** (1) manual keyboard and screen-reader pass plus an automated checker (e.g. axe) in the browser tests; (2) turn findings into requirements in `UI_STYLE_GUIDE.md` for the `#53` primitives (roles, labels, focus ring, `24×24`/`44×44` px targets, `prefers-reduced-motion`); (3) automated a11y assertions per card.

## Open UX Defects (`UX`)

Resolved `UX-01`–`UX-18` and `UX-20`–`UX-32` defects live in [archive/TECHNICAL_DEBT_ARCHIVE.md](./archive/TECHNICAL_DEBT_ARCHIVE.md). Next free ID: `UX-33`.

### UX-19 — Several entities of one physical device (circulation fan plug + mode + speed level) are not always treated as one device

- **Effort:** M · **Risk:** Medium
- **Evidence:** `custom_components/kraut_control/adapters/discovery.py` (`_group_same_device_entities`, `_group_list_role_entities`, `_is_uis_mode_select_entry`, suffix tables), `custom_components/kraut_control/bindings.py` (`DeviceBinding`, `AmbiguousDeviceBinding`, `_SINGLE_ROLE_FORM_SPECS`), `custom_components/kraut_control/flows/subentry.py` (`DeviceBindingSubentryFlow`), `advisors/setup/recommendations.py`

Reported by the user (2026-12-27): the integration "still does not recognize" when several entities belong to one device, for example *Umluft* with a smart-plug switch, a mode select, and a speed level (`number`), although the "Unified Device Wiring" feature (CHANGELOG: "Automatically groups entities belonging to one physical device (control, mode select, power relay, power sensor)" and the **Device Wiring** subentry) was meant to combine control, power measurement, and so on. **Progress (PRs `#137`, `#144`):** the Settings Hub now includes the read-only **Hardware wiring overview** (`#40`) and wrapped multi-entity chips (`UX-26`), making the active bindings visible directly in the Hub. **Still open (not reproduced; the user's actual entities remain unknown):** (1) Auto-grouping runs only on entities the user **selected for the role** (`_group_list_role_entities` / `_group_same_device_entities`), and only for entities that share one Home Assistant **device_id** (`reg_entry.device_id`); entities on different HA devices (a separate smart plug and a separate controller/fan device, or helper/template entities with no device) are never grouped automatically and need a manual **Device Wiring** subentry. (2) Within one device, a `select` counts as a mode select only if its options contain `on`, `off`, and a conflicting mode (`UIS_CONFLICTING_MODES`), or if the platform is `ac_infinity` with a mode-like name suffix; an ordinary mode select of another brand is not recognized (it would be a primary control instead). Only a `switch` counts as a power relay. (3) Matching of auxiliaries to controls uses entity-ID suffixes (`_modus`, `_mode`, `_steckdose`, `_switch`, `_stufe`, `_speed`, `_level`, and others) and port tokens; entities with other names fall to "unmatched", which marks the group **ambiguous** (`AmbiguousDeviceBinding`) and splits it back into independent entries. (4) Power sensors are found by `discover_device_power_sensor` on the same device by device class or watt unit; another device's sensor is not found. (5) The setup wizard has explicit mode-select/power-switch/power-sensor fields only for the grow light and the exhaust fan (`_SINGLE_ROLE_FORM_SPECS`); circulation fans are a plain multi-select (`CONF_CIRCULATION_FANS`) with no auxiliary fields, so they depend on auto-grouping or on a Device Wiring subentry. (6) The ambiguity result is only surfaced through the Setup Advisor (`recommendations.py`) and is not shown where the user wires the device. Two different notions of "device" are mixed: the Home Assistant device registry vs. the integration's own *physical actuator*, which can span several HA devices.

## Open Control Logic Gaps (`CG`)

All verified `CG-01`–`CG-28` control-logic gaps have been resolved and moved to [archive/TECHNICAL_DEBT_ARCHIVE.md](./archive/TECHNICAL_DEBT_ARCHIVE.md) (the unreachable `CO2_VALVE` prototype tracked under `CG-26` was removed during pre-`v1.0` cleanup; future active CO₂ enrichment is tracked solely under [IDEAS.md #8](./IDEAS.md) Stage 2 with a dedicated `P0` gas-safety plan). Next free ID: `CG-30`.

### CG-29 — Sensor plausibility beyond staleness is missing (stuck saturation, frozen values, implausible jumps, disagreeing probes)

- **Effort:** M · **Risk:** Medium
- **Evidence:** `custom_components/kraut_control/telemetry.py` (`is_state_stale`), `coordinator/faults.py`, `engine/power_faults.py`, `engine/` (RH/VPD control, mold rules), `tools/simulate_climate.py`; related `UX-11`, `TD-51`

Proposal (2026-12-28). `telemetry.is_state_stale()` only detects sensors that stopped **reporting** (`DEFAULT_SENSOR_STALENESS_SECONDS`), and `engine/power_faults.py` checks power plausibility; a sensor that keeps reporting wrong values is trusted. Typical field failure: a capacitive RH sensor saturates at `99–100 %` after condensation (common in late flower or after lights-off) and keeps reporting it, so dehumidification runs nonstop and VPD/dew-point logic acts on garbage; similarly a temperature value frozen at one reading for hours, physically implausible jumps (e.g. `+8 °C` in one minute without an actuator change), or canopy vs. lower probe disagreeing far beyond the expected stratification. **Assessment (score `B+`):** affects control quality and safety rules that depend on RH/temperature (`P1` mold rules); detection is pure engine logic and testable with the closed-loop simulator (`TD-51`). **Proposal:** (1) pure detectors in `engine/`: saturation hold (RH `≥ 99 %` for N minutes while dehumidifying), flatline (zero variance over a window while actuators change), rate-of-change limits, probe disagreement threshold; (2) surface as `sensor_implausible` faults naming the entity (see `UX-11`), degrade gracefully (prefer the other probe, freeze RH-driven actions, never disable `P0` guards); (3) simulator scenarios and unit tests per detector; (4) thresholds conservative and documented to avoid false alarms. **Risks/costs:** false positives in genuinely humid phases (drying room, clone dome) need phase-aware thresholds.

---

## Out of Scope (Intentional Architecture — Keep As Is)

See [ADRS.md](./ADRS.md) for the full rationale behind these boundaries:

- Pure, clock-free `engine/` (`TickSnapshot -> TickResult`).
- `1..N` independent growbox `ConfigEntries` with modular `ConfigSubentries`.
- Unconditional `P0`–`P4` priority stack and flowering dark-period guard.
- Typed Python/TypeScript WS contract via `custom_components/kraut_control/frontend/schemas/` → `frontend/src/generated/ws_types.ts`.
- Code-split lazy-loaded TypeScript + Lit card chunks.
