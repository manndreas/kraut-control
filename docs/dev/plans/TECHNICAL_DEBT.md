# Technical Debt Register & Refactoring Roadmap

> **Source:** Architecture review of `v0.12.0+` (Dec 2026), covering ~44k LOC
> Python (`custom_components/kraut_control/`) and ~46k LOC TypeScript/Lit
> (`frontend/src/`), tests excluded.
> **Status:** All 6 phases done (TD-01 through TD-35 completed; TD-24 evaluated
> and kept).

This is the single backlog for architectural cleanups. Feature ideas stay in
[IDEAS.md](../IDEAS.md); finished work moves to [archive/](../archive/README.md).
Rules for every item are the invariants in [AGENTS.md](../../../AGENTS.md)
(pure `engine/`, `P0`–`P4`, dark-period guard, change checklist).

## Verdict

The foundation is sound and should **not** be redesigned: the pure, clock-free
`engine/` (`TickSnapshot -> TickResult`), the typed WebSocket contract
(`frontend/schemas.py` -> generated `ws_types.ts`), lazy-loaded card chunks, and
the quality gates (≥ 98 % branch coverage, `mypy --strict`).

The debt sits **between** layers. The same domain rule was re-implemented in 3–5
places (engine, entities, dashboard widgets, services, flows), and those copies
already drifted apart. Fixing the *source of truth* matters more than file size.

```mermaid
flowchart LR
    E["engine/ (clean, pure)"] --> C["coordinator/ (God facade)"]
    C --> S["sensor / binary_sensor"]
    C --> W["frontend/widgets (re-evaluate domain logic)"]
    C --> SV["services / journal_service"]
    W -. "duplicates" .-> S
    SV -. "duplicates" .-> W
    W --> TS["TS cards (1,000–2,200 LOC boilerplate each)"]
```

> [!NOTE]
> Items marked **verified** were confirmed directly in the code. Line numbers and
> counts for the rest come from parallel analysis passes and static metrics
> (AST, `wc`); re-check them before starting an item.

## How to use this register

- Pick an item by ID, re-verify the evidence, then work on a topic branch
  (`refactor/<topic>`) per [AGENTS.md](../../../AGENTS.md).
- Add a regression test **first** for every behavior drift; pure moves need none.
- Mark the item `Done` here, add `CHANGELOG.md` entries for user-visible fixes,
  and update docs per the change checklist.
- Prefer one commit per item. Do structural moves (Phase 6) last, after the
  duplicates are gone, otherwise duplicates just get moved.

Effort: `S` < 0.5 day · `M` 1–2 days · `L` > 2 days. Risk is the regression risk.

---

## Phase 1 — Behavior drift between layers (Done)

| ID | Item | Status |
| --- | --- | --- |
| TD-01 | **Light leak.** Overview card flagged a lamp stuck on in a guarded dark period; `binary_sensor`, triggers, and the Cockpit status card did not (and the sensor needed a door sensor). Engine now emits `flowering_dark_period_light_on` (P1, 2 min grace); everything reads it. | Done · verified |
| TD-02 | **Run selector.** After `finish_run`, the active and the archived run share a `run_id`, so the dropdown had duplicate values and the archived run was unselectable. Added `JournalRunSummary.selector` (`"current"` = active). | Done · verified |
| TD-03 | **Camera guard.** Manual snapshots and journal photos only checked the clock window; scheduled snapshots and AI checked Standby/thermal latch/P0 as well. One rule: `coordinator.camera_capture_block_key()`. | Done · verified |
| TD-04 | **Inspection light.** Three different derivations (`sensor.py`, `light_cycle.py`, `overview.py`). One engine function `is_manual_inspection_light_active()`; Standby is allowed (curing), Advisor is not. | Done · verified |
| TD-05 | **AI privacy.** AI statistics were built by `.pop()` on the untyped export dict (fail-open). Now `build_ai_export_view()` allowlist; the Setup Advisor is skipped for AI. | Done · verified |

## Phase 2 — Single sources of truth

| ID | Item | Evidence | Effort | Risk |
| --- | --- | --- | --- | --- |
| TD-06 | **(Done: read-only `last_run_summary`/`current_run_name`, `run_repository.py`)** **Dual-truth run state.** `StoredGrowboxState` keeps `last_run_summary` next to `run_history`, and `current_run_name` next to `current_run_metadata.run_name`. Make the legacy fields read-only `@property`; keep the old JSON keys only in the codec. Introduce a `RunRepository` that is the only place resolving active / post-harvest / archived runs (the selector in TD-02 is a patch on top of this). | ~15 fallback blocks in ~9 modules (`store.py`, `run_lifecycle.py`, `export.py`, `journal_service.py`, `widgets/journal.py`, `ai_advisor.py`, `sensor.py`, `coordinator/__init__.py`) | L | Medium (store migration) |
| TD-07 | **(Done: `run_metrics.py`, `journal_entry_to_dict`)** **Run summary computed 3×** with different rounding: `run_lifecycle.build_run_summary`, `export._build_current_run_dict` (near clone), `widgets/journal._build_active_run_summary`. One typed `RunSummaryView`. Also dedupe the 5 `RunJournalEntry` dict serializers. | `run_lifecycle.py:185-235`, `export.py:660-726`, `widgets/journal.py:191-266`, `store.py`, `services.py` | M | Low |
| TD-08 | **(Done: `coordinator/read_models.py`, engine `drying_equilibrium_state` / `next_eligible_interval_utc` / `effective_pulse_seconds`)** **Alerts / stability / overrides re-derived in widgets.** `widgets/overview.py` (~470 LOC) re-evaluates mold, device-fault, lung-room, curing, carbon-filter, stability. Stability has 4 different rules (`sensor.py`, `widgets/journal.py`, `widgets/run_overview.py`, `widgets/overview.py`). Add `coordinator/read_models.py` (`evaluate_growbox_alerts`, `resolve_stability_summary`, `collect_override_summary`, `compute_run_energy_projection`). Move derived values into the engine where possible (`drying_equilibrium_state`, `effective_pulse_seconds`, `next_eligible_interval_utc`). Drying 60/60 ladder (`widgets/curing.py`) and irrigation window (`widgets/irrigation.py`) are copies of engine logic incl. the magic `2.0` margin. | `widgets/overview.py:121-592`, `widgets/curing.py:54,189-231`, `widgets/irrigation.py:162-210,349-365`, `engine/tick_status.py:609-634` | L | Medium |
| TD-09 | **(Done: `coercion.py`, `entry_display_name()`)** **Shared coercion + display name.** `opt_str` is defined 9×, `safe_float`/`safe_int`/`safe_enum` ~7×. `str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))` appears ~42× (some with a different fallback). Add `coercion.py` and `entry_display_name()` in `identifiers.py`; dedupe `_days_since` (4 defs + 4 inline). | `telemetry.py`, `ai_advisor.py`, `setup_advisor.py`, `lung_room.py`, `store.py`, `flows/selectors.py`, `frontend/*` | S | Low |
| TD-10 | **(Done: `capabilities.py`, incl. tri-state dimmable/fan status moved from `number.py`)** **Hardware capability inspection ×4**, with semantic drift (`widgets/common._is_grow_light_dimmable` lacks the cold-boot registry fallback; fan `PRESET_MODE` is stepped in one place only). Power-telemetry presence ×5, live wattage sum ×3 (`ai_advisor.py:572` skips `isfinite`/clamp). One `capabilities.py` (`inspect_entity_control_tier`, `has_configured_power_telemetry`, `compute_live_growbox_power_watts`). | `setup_advisor.py:275-376`, `number.py:143-299`, `widgets/common.py:92-110`, `widgets/actuators.py`, `ai_advisor.py:108-124,547-573`, `widgets/run_overview.py:66-141`, `sensor.py:176-184` | M | Low |
| TD-11 | **(Done: `bindings.py` owns domains, collectors and `TUNING_BOUNDS` for the shared lung-room/leaf-offset limits)** **Binding rules ×3.** Allowed entity domains and numeric bounds live in `repairs._KEY_ALLOWED_DOMAINS` (38 keys), `flows/*_schemas.py`, and `number.py`/`climate.py`. Add declarative `ENTITY_BINDING_SPECS` / `TUNING_BOUNDS`. This also removes the inverted import `coordinator/telemetry.py -> repairs.py`. | `repairs.py:91-221,526-565`, `flows/helpers.py`, `number.py:575-662`, `flows/subentry_schemas.py:296-391` | M | Medium |
| TD-12 | **(Done: cleanup derived from `*_DESCRIPTIONS`)** **Orphan cleanup hand-mirrors capability gates.** `number.py:96-415` re-encodes every platform's `capability_fn` as `(domain, key)` tuples (the comment admits they must stay in sync). A mismatch deletes valid entities. Derive cleanup from the `*_DESCRIPTIONS` tuples. Note: the light-leak gate changed in TD-01 and had to be edited in both places. | `number.py:379-415` | M | Medium |
| TD-13 | **(Done: `lung_room_siblings.py` + `LungRoomDomainCoordinator.write_shared_room_settings` owns reload suppression)** **Shared Lung-Room sibling sync ×3** with different reload-suppression and repair cleanup: `repairs.py:611`, `coordinator/config.py:430`, `flows/subentry.py:680`. Centralize on `LungRoomDomainCoordinator`, which already tracks members. Uses raw `"room_name"` instead of `CONF_ROOM_NAME` in places. | see left | M | Medium |
| TD-14 | **(Done: `entity_state.py`)** **Availability / power helpers.** Six `_is_entity_unavailable` variants, two with *opposite* semantics for a missing entity. `adapters/base._read_power_watts` copies `telemetry.read_power_watts`. Name the semantics explicitly and consolidate. | `coordinator/telemetry.py:45`, `widgets/climate.py:61`, `widgets/light_cycle.py`, `widgets/actuators.py`, `adapters/base.py:389` | S | Low |
| TD-15 | **(Done: `entry_runs.py`, incl. reconfigure sync)** **Unloaded-entry run lifecycle duplicated** (~95 LOC): `flows/options.py:244-387`, `config_flow.py:294-321`, `repairs.py:850-875` repeat coordinator logic. Add `async_start_new_run_for_entry` / `async_finish_run_for_entry` / `async_clear_irrigation_lockout` that handle loaded and unloaded entries. | see left | M | Medium |

## Phase 3 — Coordinator and Lung Room

| ID | Item | Evidence | Effort | Risk |
| --- | --- | --- | --- | --- |
| TD-16 | **(Done: dead shims/twins removed, zone services in `coordinator/irrigation.py`, tick split into `coordinator/tick.py`; `__init__.py` 1,721 → 1,112 LOC. Remaining trampolines for journal/lifecycle are public coordinator API, left for TD-17/TD-18.)** **Slim `coordinator/__init__.py` (1,702 LOC, 1,478 LOC class).** 7 dead private shims (no callers) and 5 `foo`/`_foo` twin pairs; ~25 trampolines to `journal_service`/`run_lifecycle`; ~200 LOC of `_impl` import aliasing; `_async_execute_tick` is 248 LOC with ~11 duties. Delete dead code, move `async_water_zone_now`/`async_clear_zone_lockout` to `coordinator/irrigation.py`, split the tick into 4 phase helpers. Target ≈ 650 LOC. | `coordinator/__init__.py:594-610,1031-1234,1235-1483,1484-1698` | M | Low |
| TD-17 | **(Done: `logbook.ActuatorActivityTracker` shared by coordinator and Lung Room; `coordinator/telemetry.py` → `faults.py`; `emit_safety_and_hold_activities` in `activity.py`)** **`ActuatorActivityTracker`.** Five logbook/hold fields on the coordinator are mutated from four files via `coordinator._private` reach-ins (`activity.py`, `dispatch.py`, `coordinator/telemetry.py`). Make it a real object, shared with `lung_room.py` (~120 LOC duplicated there). Rename `coordinator/telemetry.py` -> `faults.py` (it reads no telemetry) and move `emit_safety_and_hold_activities` to `activity.py`. | `coordinator/activity.py:73,105`, `dispatch.py:112-153`, `lung_room.py:147-149,855-970` | M | Low |
| TD-18 | **(Done: `adapters/factory.build_room_adapters`, `adopt_transient_snapshot()`, typed `models.KrautControlDomainData`; `lung_room.py` 1,113 → 988 LOC)** **Slim `lung_room.py` (1,095 LOC).** Six duties mixed. Move the room adapter factory to `adapters/factory.py`, reuse `_discover_shared_power_ids`, add `RoomVentilationAdapter.adopt_transient_snapshot()` (removes the `_transient_snapshot` private access), type the domain data (`KrautControlDomainData`) instead of hiding `StartupGraceTracker` in the arbiter. | `lung_room.py:304-430,364-365` | M | Low |

## Phase 4 — TypeScript / Lit frontend

| ID | Item | Evidence | Effort | Risk |
| --- | --- | --- | --- | --- |
| TD-19 | **(Done: `IntervalController` in 8 cards, `EscapeKeyController`, `ConfirmActionController` in curing/irrigation/run, `WidgetDataController` via composition in curing/irrigation/run/overview/actuators/nav/light_cycle, plus shared `callHaService` in `cards/shared.ts` and `_refreshSeq` race guard in `WsSubscriptionController`)** **Missing card base class.** `curing`, `irrigation`, `run`, `overview`, `actuators`, `journal` repeat `_hass/_config/_data/_loading/_error/_retryAfterMs/_lastWatchKey`, `WsSubscriptionController` wiring, `setConfig` target-change detection and the `hass` setter, each with small differences. Add `KrautWidgetCard<TPayload, TConfig>` (or a `WidgetDataController`) plus `ConfirmActionController` (Escape, focus return, busy, service call, toast; today in 4 cards) and `CountdownTimerController` (5 cards). Expect −150…300 LOC per card. | `cards/curing-card.ts:150-249`, `irrigation-card.ts:156-257`, `run-card.ts:129-216`, `overview-card.ts:141-260` | L | Medium (browser tests exist) |
| TD-20 | **(Done: split `field_guide/styles.ts` (3,953 → 426 LOC) into shell styles + 6 lazy per-tab stylesheets (`tabs/styles_*.ts`) adopted via `shadowRoot.adoptedStyleSheets` (with `<style>` fallback), shrinking the initial `field-guide-card` chunk from 116 KB → 47 KB (−59%); promoted shared `KC_CONFIRM_BAR_STYLES` and `KC_BULLET_GAUGE_STYLES` primitives to `styles/tokens.ts` and deduplicated across `curing`, `irrigation`, `run`, and `journal`)** **CSS duplication (12.6k LOC in `*/styles.ts`).** Each card re-declares confirm bars (3×), bullet gauges (2×), chips (5×), alerts (8×), empty/KPI/title/footer. Promote shared primitives into `styles/tokens.ts` or small `<kc-*>` components. `field_guide/styles.ts` is 3,954 LOC (96 KB) and loads with the shell even though tabs are lazy: move tab CSS into tab chunks. | `frontend/src/*/styles.ts` | L | Low–Medium |
| TD-21 | **(Done: extracted `JournalLightboxController`, `JournalExportController`, `JournalComposerController`, and `render_header.ts` from `journal-card.ts` (2,203 → 1,351 LOC; 39 → 19 `@state` props) and `FieldGuideLocaleController`, `FieldGuideAiController`, `FieldGuideCalcController`, `ScrollStripController` (deduplicating 3× ResizeObserver strips), and `session_state.ts` from `field-guide-card.ts` (2,077 → 1,341 LOC; 36 → 14 `@state` props))** **Monolith cards.** `journal-card.ts` (2,199 LOC) holds 39 reactive state fields (composer, calendar, search, export, edit-run, lightbox, confirms). Render helpers are split out, the *state* is not. Extract `<kc-journal-composer>`, `-lightbox`, `-export` or controllers. `field-guide-card.ts` (2,079 LOC) keeps locale cache and session state in the shell. | see left | L | Medium |
| TD-22 | **(Done: `cards/meta.ts` shared by lazy shells and card classes)** **Card metadata ×2.** `cards/lazy_wrappers.ts` duplicates each card's name, description, stub config, grid options and `getConfigForm` (with hard-coded English labels) and says "keep in sync". Add a Lit-free `cards/<name>/meta.ts` imported by both. | `cards/lazy_wrappers.ts:190-482` | S | Low |
| TD-23 | **(Done: cards co-located as `cards/<feature>/{<name>-card,helpers,styles}.ts`, shared `shared/format.ts`; card entry files keep their `-card` name so chunk names stay readable. The `overview` re-exports from `run`/`status` helpers are left as is.)** **Folder layout.** Card in `cards/<n>-card.ts`, helpers/styles in 11 parallel top-level folders; cross-feature imports (`overview/helpers.ts` re-exports from `run/`, `status/`); every card re-exports helpers only for tests; `formatDecimal`/`formatPercent` re-written per feature. Co-locate as `cards/<n>/{card,helpers,styles,meta}.ts`, shared formatters in `shared/format.ts`. | `frontend/src/` | M | Low |
| TD-24 | **(Evaluated, keep: `esbuild-minify-templates` 0.13.1 produced a 866 KB bundle vs 847 KB with the custom plugin (+2.3 %) for ~300 LOC less; the custom minifier is unit-tested, so no change.)** **Custom Lit-template minifier in `frontend/build.mjs`** (~300 LOC of tokenizer/regex). Tested, but a risk; evaluate a standard esbuild plugin. | `frontend/build.mjs:19-300` | S | Low |
| TD-25 | **(Done: not reproducible, `npm run typecheck` is clean on TypeScript 7.0.2 locally and in CI)** **Pre-existing `tsc` errors** in `frontend/tests/run_card.test.ts` (3× `HassConnection.subscribeMessage` generic mismatch at lines 656, 808, 820). Not caused by Phase 1; CI uses `npm run typecheck`, so check why it passes there (TypeScript version?). | `frontend/tests/run_card.test.ts` | S | Low |

## Phase 5 — WebSocket layer

| ID | Item | Evidence | Effort | Risk |
| --- | --- | --- | --- | --- |
| TD-26 | **(Done: `WidgetCommandSpec` table in `frontend/ws_api.py` generates all 11 one-shot and 9 subscribe widget commands; split `frontend/__init__.py` 768 → 67 LOC into `panel.py` + `ws_api.py`; `subscriptions.py` 588 → 195 LOC)** **Declarative command table.** 13 one-shot and 9 subscribe commands repeat the same schema and handler wrapper (~450 LOC across `frontend/__init__.py:154-323` and `subscriptions.py:251-588`). Use `WidgetCommandSpec(name, builder, extra_schema)` to generate both. Split `frontend/__init__.py` (768 LOC) into `panel.py` (dashboard/sidebar) and `ws_api.py`. | see left | M | Low |
| TD-27 | **(Done: topic-scoped signals `tick`/`journal`/`config`/`all`, semantic payload digest dedupe ignoring `server_now_utc`, static `labels` sent once per subscription with transparent client reattachment in `WsSubscriptionController`, and cached `active_timelapse_exists` across routine ticks in `subscribe_journal`. Design check confirmed pauses & manual holds already trigger immediate refreshes, while passive sensors intentionally stay on the 30 s tick cadence.)** **Push semantics.** Subscriptions only listen to `SIGNAL_FRONTEND_UPDATE` (per tick or critical event), while subscribed cards skip their own `hass.states` watch (`overview-card.ts:258-266`, `actuators-card.ts:337-342`). Live changes between ticks (paused actuators, wattage, BLE jar RH) can show up to one tick late. Every tick pushes the full payload incl. static `labels`; `subscribe_journal` runs an executor `stat()` each tick. Add topic-scoped signals (`tick`/`journal`/`config`), send labels once, compare payload hashes, cache `active_timelapse_exists`. *Needs a short design check: this is the least verified finding.* | see left | M | Medium |
| TD-28 | **(Done: all 9 `frontend/widgets/*.py` builders + `build_phase_tip_response` annotated with `schemas.py` `TypedDict`s; fixed `dark_intervals`/`NumberBand` tuples and `RunEnergyProjection.assumed_remaining_days: int`)** **Contract only half enforced.** Only `widgets/curing.py` annotates its return with the `TypedDict`; 8 builders return `dict[str, Any]`, so drift is caught only in tests (e.g. `dark_intervals` is `list[list[str]]` vs schema `list[tuple[str,str]]`). Annotate all builders. | `frontend/widgets/*.py`, `schemas.py` | S | Low |

## Phase 6 — Structure and hygiene (do last, mostly mechanical)

| ID | Item | Evidence | Effort | Risk |
| --- | --- | --- | --- | --- |
| TD-29 | **(Done: grouped into `persistence/` (`store`, `codec`, `migration`), `advisors/` (`capabilities`, `setup`, `ai`), `runs/` (`lifecycle`, `metrics`, `repository`, `entry_runs`, `journal`, `journal_service`, `snapshot_service`, `snapshots`, `export`), `services/` (`__init__`, `targeting`, `ai`), `repairs/` (`__init__`, `issues`, `flows`), and split runtime `activity_log.py` from HA platform `logbook.py`; root `.py` count reduced from 43 → 28)** **Package layout.** 34 files / ~15k LOC sit flat in the package root; HA requires only ~16 there. Group the rest: `persistence/` (store, codec, migration), `runs/` (lifecycle, repository, journal, snapshots, recorder, export), `advisors/` (capabilities, setup, ai), `services/`, `repairs/` (HA discovers `repairs/__init__.py`). Also split `logbook.py` (runtime emit vs HA platform) and keep `journal_service.py`'s ~300 LOC camera/timelapse code in `runs/snapshots.py`. | root of `custom_components/kraut_control/` | L | Low (large diff) |
| TD-30 | **(Done: split dict codec into `store_codec.py` (`store.py` 984 → 283 LOC), cached frozen `LastRunSummary` serialization via `@lru_cache(maxsize=64)`, moved first-boot seeding out of `__init__.py` into `seed_initial_run_state`)** **Persistence codec.** ~700 LOC hand-written dict codec in `store.py`; every 30 s save re-serializes the whole frozen `run_history`. Split models/codec and cache frozen summaries. Move the first-boot seeding block out of `__init__.py:89-122`. | `store.py`, `__init__.py` | M | Medium (migration) |
| TD-31 | **(Done: single `command_rank` in `engine/models.py`, `SafetyEvent.target_id` + `base_code`/`resolved_target_id` replacing ad-hoc `partition(":")` splits, immutable `TickContext.safety_events: tuple[SafetyEvent, ...]` with `ClimatePlanResult.safety_events`, named `UnmetDemandFlags` dataclass replacing positional 4-tuple, `LightScheduleParams` + `evaluate_light_schedule` grouping the 20 light-schedule parameters. `ControllerConfig` kept flat to avoid wide churn across pure-engine fixtures.)** **Engine type hygiene** (not a redesign). `ControllerConfig` has 38 flat fields incl. 13 Lung-Room ones copied into every tent's demand; `TickContext` is `frozen` but holds a mutable `safety_events` list that 3 modules append to; `SafetyEvent.code` packs IDs as `"code:entity"` strings split by `partition(":")` (add `target_id`); positional `unmet_flags` 4-tuple; `compute_light_schedule_decision` has 21 parameters; `IrrigationZoneResult` is built 13×; `command_rank` exists 3×; stringly-typed `reason_key` couplings. | `engine/models.py:441-561`, `engine/tick_status.py:50-79`, `engine/irrigation.py`, `engine/photoperiod.py:285` | M | Low–Medium |
| TD-32 | **(Done: lazy `docs_git_ref()`/`docs_guide_base_url()`/`docs_hardware_recipes_url()` + `__getattr__` in `const.py` — no disk I/O at import time; moved `WS_TYPE_*`/`FRONTEND_*`/path constants to `frontend/const.py` and `AI_*` to `ai_advisor.py`; `const.py` 467 → 418 LOC)** **`const.py` is a dumping ground (467 LOC)** and reads `manifest.json` from disk at import time (for two docs URLs), also for the pure engine. Make it lazy; move `WS_TYPE_*`/`FRONTEND_*` to `frontend/const.py`, `AI_*` to the AI module. | `const.py:5-8,142-174` | S | Low |
| TD-33 | **(Done: extracted `adapters/climate.py` (`entities.py` 1,053 → ~790 LOC); added polymorphic `ui_capability_kind()`, `has_controller_mode_conflict()`, and `mode_entity_id` on `HardwareAdapter`, removing `isinstance` chains across 6 modules. `RoomVentilationAdapter` kept intact because its transient-snapshot & dual-fan standby-release semantics are tightly coupled.)** **Adapters.** `RoomVentilationAdapter` (817 LOC) copies Fan/Number/Select adapter logic instead of composing them (as `SwitchedDimmerAdapter` does); `HardwareAdapter` lacks polymorphic `ui_capability_kind` / `has_controller_mode_conflict()`, causing `isinstance` chains in 6 modules; extract `adapters/climate.py`. | `adapters/room_ventilation.py`, `adapters/entities.py`, `adapters/base.py` | L | Medium |
| TD-34 | **(Done: `_SingleStepSubentryFlow` base class in `flows/subentry.py`, shared `_validate_step_one` in `config_flow.py`, single `flatten_sections` & public selector exports in `flows/selectors.py`)** **Flows.** `user`/`reconfigure` steps duplicated in 5 flow classes (~220 LOC); 3 section-flatten helpers; `flows/selectors.py` exports only `_private` names used by 7 modules. A shared single-step mixin. | `config_flow.py`, `flows/subentry.py`, `flows/options.py` | M | Low |
| TD-35 | **(Done: `AUTOMATION_SPECS` in `automation.py` generates `trigger.py` + `condition.py`; unified `Config`/`LungRoom` bases in `number.py`/`switch.py`; declarative subentry descriptions in `button.py`/`binary_sensor.py`; `KrautControlProjectedRunCostSensor` caches forecast per `(data, phase, price, genetics)`)** **Automation tables.** `trigger.py` and `condition.py` are 1:1 clones for 6 items; generate both from one table in `automation.py`. Entity platforms: `Config*`/`LungRoom*` number and switch classes differ only in the write target; 4 subentry binary sensors and 2 buttons fit declarative descriptions. `KrautControlProjectedRunCostSensor` computes `_compute_projection()` twice per state write. | `trigger.py`, `condition.py`, `number.py:691-771`, `switch.py:129-215`, `sensor.py:919,927` | M | Low |

## Suggested order

```mermaid
flowchart LR
    P1["Phase 1 Behavior drift (done)"] --> P2["Phase 2 Single sources of truth"]
    P2 --> P3["Phase 3 Coordinator / Lung Room"]
    P2 --> P5["Phase 5 WS layer"]
    P3 --> P4["Phase 4 Frontend scaffolding"]
    P5 --> P4
    P4 --> P6["Phase 6 Structure / hygiene"]
```

1. **TD-06 and TD-08 first.** They remove the root cause of the Phase 1 bugs;
   everything else is cheaper afterwards. Do TD-09 early as a quick win.
2. Phases 3 and 5 are independent and low risk.
3. Phase 4 needs the Chromium suite (`make test-browser`).
4. Phase 6 last, one mechanical commit per package.

## Out of scope (intentional, keep as is)

- Pure `engine/` and the `TickSnapshot -> TickResult` contract.
- `1..N` independent `ConfigEntries` with modular `ConfigSubentries`.
- `P0`–`P4` priority stack and the flowering dark-period guard.
- Python/TypeScript WS contract via generated `ws_types.ts`.
- Code-split lazy card chunks.
