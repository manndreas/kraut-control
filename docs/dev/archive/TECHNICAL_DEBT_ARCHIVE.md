# Completed & Parked Technical Debt Archive

Archive of resolved architectural cleanups moved out of
[TECHNICAL_DEBT.md](../TECHNICAL_DEBT.md) so the active register stays focused
on open debt, UX defects, and control-logic gaps. Original `TD-xx` IDs are
preserved for traceability across git history and [CHANGELOG.md](../../../CHANGELOG.md).

All items below (`TD-01`–`TD-35`) originated from the `v0.12.0+` architecture
review (Dec 2026) and were completed and post-review hardened across Phases 1–6.
Intentionally scoped or parked boundaries are explicitly noted so future
contributors do not re-litigate them without new evidence.

---

## Phase 1 — Behavior Drift Between Layers

| ID | Topic | Outcome |
| --- | --- | --- |
| **TD-01** | Light leak | Engine now emits `flowering_dark_period_light_on` (`P1`, 2 min grace); Overview card, `binary_sensor`, triggers, and Cockpit status card all read it consistently (no door sensor required). |
| **TD-02** | Run selector | Added `JournalRunSummary.selector` (`"current"` = active) to eliminate duplicate `run_id` collisions after `finish_run`. |
| **TD-03** | Camera guard | Unified manual, journal, scheduled, and AI capture checks onto a single rule: `coordinator.camera_capture_block_key()`. |
| **TD-04** | Inspection light | Consolidated 3 diverging derivations into one pure engine function `is_manual_inspection_light_active()` (Standby allowed for curing; Advisor disallowed). |
| **TD-05** | AI privacy | Replaced fail-open `.pop()` filtering with explicit `build_ai_export_view()` allowlist; Setup Advisor skipped for AI payloads. |

## Phase 2 — Single Sources of Truth

| ID | Topic | Outcome |
| --- | --- | --- |
| **TD-06** | Dual-truth run state | Made legacy `last_run_summary` / `current_run_name` read-only `@property` facades; introduced `runs/repository.py` (`RunRepository.resolve_selector()` & `resolve_search_order()`) shared across journal, snapshots, lifecycle, and export. |
| **TD-07** | Run summary & journal serialization | Consolidated 3 diverging summary builders and 5 entry serializers into `runs/metrics.py` and `journal_entry_to_dict` (persistence codec retains its own clamping serializer). |
| **TD-08** | Alerts, stability & overrides | Added `coordinator/read_models.py` (`evaluate_growbox_alerts`, `compute_carbon_filter_wear`, `resolve_stability_summary`, `assess_*_mold`, `collect_override_summary`, `compute_run_energy_projection`); aligned sensors/binary sensors/widgets and moved `drying_equilibrium_state`, DST-safe `next_eligible_interval_utc`, and `effective_pulse_seconds` into `engine/`. |
| **TD-09** | Coercion & display names | Consolidated duplicated `opt_str`/`safe_*` helpers into `coercion.py` and `entry_display_name()` in `identifiers.py` (hardened against empty/`None` names). |
| **TD-10** | Hardware capability inspection | Unified 4 diverging capability checks and wattage sums into `advisors/capabilities.py` (including `PRESET_MODE` and cold-boot registry fallback aligned with `adapters/`). |
| **TD-11** | Binding rules & tuning bounds | Centralized all 40 domain bindings, collectors, and `TUNING_BOUNDS` in `bindings.py`, shared across `number.py`, `climate.py`, `coordinator/config.py`, `repairs/`, and flows; removed inverted `telemetry -> repairs` import. |
| **TD-12** | Orphan entity cleanup | Derived orphan cleanup from `*_DESCRIPTIONS` with an explicit `cold_boot_dimmable_light` marker instead of hand-mirrored tuples (5 irrigation-zone subentry entities & 4 class-based entities stay explicit). |
| **TD-13** | Shared Lung-Room sibling sync | Centralized sibling sync in `lung_room_siblings.py` and `LungRoomDomainCoordinator.write_shared_room_settings` with rollback-safe, `ConfigEntryState.LOADED`-checked reload suppression. |
| **TD-14** | Availability & power helpers | Consolidated 6 conflicting `_is_entity_unavailable` variants and duplicated power readers into `entity_state.py` with explicit semantics. |
| **TD-15** | Unloaded-entry run lifecycle | Extracted `runs/entry_runs.py` (`async_start_new_run_for_entry`, `async_finish_run_for_entry`, `async_clear_irrigation_lockout`) handling both loaded and unloaded entries consistently. |

## Phase 3 — Coordinator & Lung Room

| ID | Topic | Outcome |
| --- | --- | --- |
| **TD-16** | Slim `coordinator/__init__.py` | **Done (scoped):** Removed dead shims/twins, moved zone services to `coordinator/irrigation.py`, and split tick execution into `coordinator/tick.py` (`1,721 -> ~1,055 LOC`). **Decision:** Remaining public journal/lifecycle forwarding methods are intentionally kept as the stable coordinator facade. |
| **TD-17** | `ActuatorActivityTracker` | Extracted `activity_log.ActuatorActivityTracker` shared by coordinator and Lung Room; renamed `coordinator/telemetry.py -> faults.py`; moved `emit_safety_and_hold_activities` to `activity.py`. |
| **TD-18** | Slim `lung_room.py` | Moved room adapter creation to `adapters/factory.build_room_adapters`, added entity-guarded `RoomVentilationAdapter.adopt_transient_snapshot()`, and typed domain data in `models.KrautControlDomainData`. |

## Phase 4 — TypeScript / Lit Frontend

| ID | Topic | Outcome |
| --- | --- | --- |
| **TD-19** | Card controllers & base wiring | Added `WidgetDataController` (7 cards), `ConfirmActionController` (a11y/focus/busy guards across 4 cards), `IntervalController`, `EscapeKeyController`, `callHaService`, and `_fallbackSeq`/`_refreshSeq` race guards in `WsSubscriptionController`. |
| **TD-20** | CSS primitives & lazy tab sheets | Split `field_guide/styles.ts` into shell + 6 lazy per-tab stylesheets (`-59%` initial chunk) with cascade-safe `<style>` fallback; consolidated shared card chrome, alerts, confirm bars, gauges, priority badges, chips, KPI tiles, and status tones into `styles/tokens.ts` across all 12 cards (`~1.15k` fewer duplicate CSS lines, `-10.7 KB` bundle, verified via 34-screenshot Light/Dark diff). |
| **TD-21** | Monolith cards | Extracted `JournalLightboxController`, `JournalExportController`, `JournalComposerController`, and `render_header.ts` from `journal-card.ts`; extracted `FieldGuideLocaleController`, `FieldGuideAiController`, `FieldGuideCalcController`, `ScrollStripController`, and `session_state.ts` from `field-guide-card.ts`. |
| **TD-22** | Card metadata | Made Lit-free `cards/meta.ts` the single source of truth for all 12 cards' picker registration, stub config, grid options, and bilingual EN/DE `getConfigForm` (enforced by `lazy_wrappers.test.ts`). |
| **TD-23** | Frontend folder layout | Co-located modules as `cards/<feature>/{<name>-card,helpers,styles}.ts` and moved shared formatters into `shared/format.ts` (`overview` re-exports kept for test compatibility). |
| **TD-24** | Custom Lit-template minifier | **Evaluated & kept (see [ADR-10](../ADRS.md)):** `esbuild-minify-templates` (`0.13.1`) increased total bundle size by `+2.3%` (`866 KB` vs. `847 KB`); kept the unit-tested custom minifier in `frontend/build.mjs`. |
| **TD-25** | Pre-existing `tsc` test errors | Resolved in PR `#29`; `npm run typecheck` covers `frontend/tests/**` cleanly. |

## Phase 5 — WebSocket Layer

| ID | Topic | Outcome |
| --- | --- | --- |
| **TD-26** | Declarative WS command table | Added `WidgetCommandSpec` table in `frontend/ws_api.py` generating all 11 one-shot and 9 subscribe commands; split `frontend/__init__.py` (`768 -> 72 LOC`) into `panel.py` + `ws_api.py`. |
| **TD-27** | Push subscription semantics | Added topic-scoped signals (`tick`/`journal`/`config`/`all`), semantic payload digest dedupe ignoring volatile clocks, one-time static `labels` delivery with client reattachment, and epoch-guarded `active_timelapse_exists` caching. |
| **TD-28** | Typed widget contracts | Annotated all 9 `frontend/widgets/*.py` builders + `build_phase_tip_response` with `schemas.py` `TypedDict`s, enforced alongside `build_field_guide_payload` in `test_ws_contracts.py`. |

## Phase 6 — Package Structure & Hygiene

| ID | Topic | Outcome |
| --- | --- | --- |
| **TD-29** | Package layout | Grouped modules into `persistence/`, `advisors/`, `runs/`, `services/`, and `repairs/`, split runtime `activity_log.py` from HA `logbook.py`, reducing root `.py` files from `43 -> 28`. |
| **TD-30** | Persistence codec | Split JSON dict codec into `persistence/codec.py`, added `@lru_cache(maxsize=128)` for frozen `LastRunSummary` serialization (returning isolated mutable copies), and moved first-boot seeding to `seed_initial_run_state`. |
| **TD-31** | Engine type hygiene | **Done (scoped):** Unified `command_rank`, populated `SafetyEvent.target_id` across climate and all 11 irrigation events, made `TickContext.safety_events` immutable, introduced `UnmetDemandFlags` and `LightScheduleParams` + `evaluate_light_schedule`. **Decision:** `ControllerConfig`, `IrrigationZoneResult` builders, `arbiter._deduplicate_commands` idle guard, and `reason_key` strings were intentionally kept flat to avoid wide fixture churn. |
| **TD-32** | `const.py` hygiene | Eliminated import-time `manifest.json` disk I/O via lazy `docs_git_ref()` / `docs_guide_base_url()` / `docs_hardware_recipes_url()` + `__getattr__`; moved `WS_TYPE_*`/`FRONTEND_*` to `frontend/const.py` and `AI_*` to `advisors/ai.py`. |
| **TD-33** | Adapters | **Partial (remainder parked):** Extracted `adapters/climate.py` and added polymorphic `ui_capability_kind()` / `has_controller_mode_conflict()` / `mode_entity_id` on `HardwareAdapter`. **Decision:** Composing/splitting `RoomVentilationAdapter` (`833 LOC`) is intentionally parked to avoid unnecessary HRV/dual-fan hardware regression risk unless functional changes require touching it. |
| **TD-34** | Flow duplication | Added `_SingleStepSubentryFlow` base class in `flows/subentry.py`, shared `_validate_step_one` in `config_flow.py`, and unified `flatten_sections` + public selector exports in `flows/selectors.py`. |
| **TD-35** | Automation & platform tables | Generated `trigger.py` and `condition.py` from a single `AUTOMATION_SPECS` table in `automation.py`; unified `Config`/`LungRoom` bases in `number.py`/`switch.py`; converted subentry binary sensors and buttons to declarative descriptions; cached `KrautControlProjectedRunCostSensor` by immutable inputs. |
| **TD-37** | Grow-report export contract | Added strict `TypedDict` schemas in `runs/export_schema.py` (shared with `runs/export.py`, `runs/journal.py`, `advisors/setup.py`, and `build_ai_export_view`), stdlib Draft 2020-12 generator (`tools/generate_export_schema.py --check` in `Makefile`/CI) emitting `docs/schemas/grow-report.v1.schema.json`, release-pinned `"$schema"` URL in JSON exports, `docs/EXPORT_FORMAT.md`, and real-export schema + Syrupy key-set contract tests. |
| **UX-01** | Climate History CLS & scroll jumps | Switched `custom:kraut-control-climate-chart-card` to stale-while-revalidate on metric/range switch (dimmed previous chart with `aria-busy` instead of collapsing to skeleton), reserved fixed plot/bullet/toolbar/legend heights, moved series errors into an inline plot overlay, added `overflow-anchor: none`, and verified identical `ha-card` height across 3 metrics × 3 ranges at `360px` in Chromium. |
| **UX-02** | Light Cycle mobile cursor symmetry | Measured `.lc-bar-stage` width with `ResizeObserver`, snapped `.lc-now-cursor` and `.lc-scrub-cursor` to whole device pixels (`snapCursorLeftCss`), and replaced the fractional `1.5px` box-shadow halo with an even `4px` halo housing a centered `2px` line for symmetric rendering at DPR 1/2/3. |
| **UX-03** | Sensor-order semantics | Documented the first-probe = canopy (`3×` Canopy priority weight) rule for `temp_sensors`, `humidity_sensors`, and `fusion_strategy` in EN/DE config/options flows and `docs/SETUP.md`. |
| **UX-04** | Quiet-hours schedule clarity | Renamed tent/room switch display names to *Quiet-hours schedule* / *Nachtruhe-Zeitplan* (stable `unique_id`/`entity_id`), added `quiet_hours_start`, `quiet_hours_end`, and `quiet_hours_active_now` attributes, and surfaced live `"active until"` / `"next"` window status in the Light Cycle card. |
| **UX-05** | Bold instead of ALL-CAPS | Replaced shouted ALL-CAPS emphasis in Field Guide triage and config-flow safety warnings with `**bold**`, wired XSS-safe `renderSafeInlineMarkdownHtml` into Diagnostics, added UI Style Guide rule, and enforced an automated ALL-CAPS guard in `test_i18n.py`. |
| **UX-06** | Active-run ZIP timelapse & dynamic tooltip | Added freshness-cached, timeout-bounded `async_ensure_run_timelapse` inside the shared media semaphore for both ZIP downloads (`KrautControlExportZipView`) and on-demand *Play Timelapse* playback (`KrautControlSnapshotView`) when `CONF_CAMERA_TIMELAPSE_GIF` is enabled and `>= 2` snapshots exist, omitted timelapse claims when disabled, and replaced the static `.jr-field-hint` with a dynamic `<kc-tooltip>` listing actual ZIP contents. |
| **UX-07** | Unified run display names | Added canonical `resolve_run_display_name` / `run_display_name` (`run_name` → `"{cultivar} · {Mon YYYY}"` → localized `Run #N` / `Durchgang #N`) exposed as `display_name` across WS payloads, Run card, Journal switcher/edit/lightbox, Markdown headings, and export filenames while keeping raw `run_id` in tooltips, `report.json`, diagnostics, and service docs. |
| **UX-08** | Lung Room devices whitespace | Added compact `ha-card.no-header` chrome padding in `custom:kraut-control-actuators-card` when `show_header: false` (e.g. Lung Room tab) while preserving fault/pause strip spacing. |
| **UX-09** | Actuators `Actual → Target` clarity | Made diverging `Actual → Target` pills state-aware (`ramping` / `held` / `fault`) with full-sentence `aria-label`, per-row mobile `<kc-tooltip>`, narrow-screen micro-prefixes, and Field Guide / Dashboard explanation. |
| **CG-10** | Canopy temp-loss thermal fail-safe | Added `P1` lights-on temp-loss fail-safe: caps dimmable lights at `70%` (without hard-cutting non-dimmable relays), freezes PPFD closed-loop integration, holds a `P1` exhaust floor (`max(min_exhaust, 60%)` clamped to `max_exhaust`, bypassing quiet-hours cap), and emits the `canopy_temp_sensor_missing` `P1` safety event. |
| **CG-11** | Single-axis Lung-Room feasibility | Split `evaluate_ventilation_feasibility` into independent `temp_axis_known` and `humidity_axis_known` axes so missing Lung-Room RH no longer discards temperature feasibility (preventing hot intake from being pulled in), froze exhaust PI integration when configured Lung-Room temp is unknown, and updated `sensor.py` / `advisors/ai.py` to report per-axis feasibility honestly. |
| **CG-12** | Outdoor `sensor.*` KWL support & RH sensor | Enabled temperature-only KWL cooling boosts and cold-outdoor protection for single outdoor `sensor.*` bindings while keeping humidity-dependent boosts honest; added optional `outdoor_humidity_sensor` (`CONFIG_ENTRY_MINOR_VERSION` 6, redacted in diagnostics) merged in `read_outdoor_zone`, plus an immediate Setup Advisor hint when a single outdoor `sensor.*` is paired with room ventilation without an outdoor humidity sensor. |
| **CG-13** | 2-probe spread & sensor staleness timeout | Added `DEFAULT_SENSOR_STALENESS_SECONDS` (`3600 s`) staleness isolation in `telemetry.py` (`is_state_stale` via `last_reported` fallback `last_updated`) for Growbox and Lung-Room climate sensors, extended `SensorSample`/`FusedChannelResult` with `stale_sensor_ids` and `probe_spread_detected` (flagging 2-probe disagreement `> 4.0 °C` / `> 12.0% RH` while retaining fused readings), and surfaced `sensor_stale`, `sensor_probe_spread`, and `lung_room_sensor_stale` in device faults. |
| **CG-14** | Irrigation VWC-loss status & dripper watchdog | Added `IrrigationZoneStatus.SENSOR_UNAVAILABLE` with `P2` event `irrigation_vwc_sensor_unavailable` when Moisture Autopilot loses VWC telemetry (keeping manual *Water now* available and avoiding unsafe blind interval fallback), wired EN/DE translations and Irrigation card warning styling, and preserved pending unresponsive-pulse `ΔVWC` baselines across overnight `DARK_WINDOW_BLOCKED` windows (capping carried baseline by current VWC on resume to prevent overnight-dryback false positives). |
| **CG-01** | Dynamic exhaust PI headroom cap | Replaced the fixed `_MAX_PI_INTEGRAL = 20.0` (+40 %) cap with dynamic headroom conditional-integration anti-windup up to `balance_cap`, allowing sustained moderate errors to reach `effective_fan_cap` and cross the 75 %/85 % appliance thresholds without a `~1.2 °C` dead zone. |
| **CG-02** | Unified exhaust-authority saturation & P1 escalation | Added persisted `exhaust_saturated_seconds` (`STORAGE_MINOR_VERSION` 11) with a 3-minute debounce at `>= 95%` of `effective_fan_cap`, plus immediate `P0`/`P1` override escalation into `cooling_authority_used_up` / `drying_authority_used_up` feeding tent appliance staging, Lung-Room demand, and unmet-demand counters. |
| **CG-03** | Asymptotic gradient floor P-term retention | Separated physical intake feasibility (`can_vent_cool` / `can_vent_dry`) from the asymptotic gradient floor (`cooling_gradient_exhausted` / `drying_gradient_exhausted`) so proportional airflow stays active within `0.5–1.2 °C` (`0.5–0.6 g/m³`) without dropping to `min_exhaust` / limit-cycling while freezing PI windup and triggering assist. |
| **CG-05** | Manual exhaust-hold awareness | Inspected held non-excluded exhaust actuator levels during `P2`/`P3` control (`hold_constrained` when `held_pct < desired_exhaust - 1.0%`), immediately escalating cooling/drying authority to tent cooler/dehumidifier and Lung-Room assist while keeping PI integral frozen. |
| **CG-04** | Latched Lung-Room assist & room cycle guards | Added persisted `lung_cool_assist_latched` / `lung_dehum_assist_latched` (`STORAGE_MINOR_VERSION` 12) holding room cooling/dehumidification assist until the tent returns in band or the room hits its target, plus `180 s` min-on/min-off cycle protection with strict mutual exclusion (`P0`/`P1` bypass) for separate and dual-mode Lung-Room appliances in `engine/arbiter.py` (wired via `lung_room.py` and `ClimateActuatorAdapter._read_preset_mode`). |
| **CG-06** | Tent appliance midpoint hysteresis latches | Added persisted `cooler_latched`, `heater_latched`, `dehumidifier_latched`, and `humidifier_latched` flags in `engine/climate_plan.py` keeping tent appliances ON until crossing the band midpoint (temp midpoint; leaf-VPD or RH midpoint) with immediate override on safety/conflict/empty-tank/tending/standby/phase-change events and no re-latching on `min_on_cycle_guard` tails. |
| **CG-07** | Day/night transition feed-forward (Stages 1–3) | Added 45-min linear day/night band interpolation (`_resolve_transition_temp_band`), sunrise tent/Lung-Room heater hold (`sunrise_ramp_minutes + 10 min`, bypassed on `< -3.0 °C` day deficit or `< night_low - 1.0 °C`), sunset 30-min active-cooling hold (exhaust stays active; bypassed on `> 2.5 °C` excess or `P0`/`P1`), and persisted 30-min lamp warming EMA (`lamp_warmup_rise_c`, `lights_on_start_temp_c`, `STORAGE_MINOR_VERSION` 13). |
| **CG-08** | Psychrometric pre-dark purge | Replaced time-only pre-dark purge with constant-AH night-RH projection (`estimate_rh_at_temperature_pct` at `night_temp.midpoint`), gating humidification blocking and proportionally scaled dry-exhaust purge floor (`0..10%` excess → `min..70%`) on `predicted_night_rh > target_rh_pct.high`, skipping when `need_heating`, and preventing simultaneous heating + purge. |
| **CG-09** | Smart dehumidifier heat-trap guard & cooler-as-dehumidifier | Allowed in-tent compressor dehumidifiers when `need_heating`, when cool intake exhaust has `< 65%` spare headroom, or during the `30 min` post-lights-off cooldown; engaged a tent cooler as latent dehumidifier (`active_cooling_dehumidify`) when drying is truly heat-trapped and `t_tent >= temp_band.low + 0.5 °C`. |
| **CG-24** | Drying 60/60 equilibrium effort check & soft pause | Aligned `DEFAULT_DRYING_EQUILIBRIUM_MIN_RH_PCT` to `55.0%` (`55–62%` band), flagged active drying exhaust (`desired_exhaust > min + 10%` or `pi_integral > 2.0` while `need_drying`) as `active_moisture_intervention`, and soft-paused brief interventions up to `15 min` (`drying_intervention_seconds`) before resetting while preserving instant reset above `64% RH`. |
| **CG-27** | Curing over-dry jar alert | Added `DEFAULT_CURING_JAR_MIN_RH_PCT` (`55.0%`, shared with `frontend/widgets/curing.py`), `CuringContainerSnapshot.dry_alert_rh_pct`, `TickResult.curing_dry_container_ids`, and `P3` `curing_jar_too_dry:<container_id>` events (`curing_jar_humidity_low_rehydrate`) with EN/DE Logbook reasons. |
