# Home Assistant Integration Quality Scale

Repository review date: **December 31, 2026** (`v0.15.0`).

This document records an internal assessment of **KrautControl** (`kraut_control`)
against the official Home Assistant
[Integration Quality Scale](https://developers.home-assistant.io/docs/core/integration-quality-scale/),
[checklist](https://developers.home-assistant.io/docs/core/integration-quality-scale/checklist),
and [rules](https://developers.home-assistant.io/docs/core/integration-quality-scale/rules).
It is an engineering self-assessment, not an official Home Assistant Core review.

## Summary

`KrautControl` is distributed via Home Assistant Marketplace as a Custom
integration and ships its local brand images under [`custom_components/kraut_control/brand/`](../../custom_components/kraut_control/brand)
(supported natively since Home Assistant `2026.3`).

Excluding the Core-only central `home-assistant/brands` pull request (`brands`),
**every applicable Bronze, Silver, Gold, and Platinum rule is met** — backed by
a pure clock-free `engine/`, unified `mypy --strict` typing across code, tests,
and tools, TypeScript `strict` + Biome `noExplicitAny` frontend checks, `>= 99.5%`
Python statement and branch coverage, Vitest V8 + real-Chromium Playwright
Browser Mode tests, and `140+` Syrupy snapshots.

## Status Legend

- ✅ **Met** — verified by code, tests, or documentation in this repository.
- ➖ **Not applicable** — rule targets hardware discovery, cloud auth, or
  external library I/O that does not apply to a local calculated helper/device
  integration (`iot_class: "calculated"`).
- ❌ **Open (Core-only)** — requires upstream Core repository registration.

---

## Bronze

| Status | Rule | Evidence |
| --- | --- | --- |
| ✅ | `action-setup` | All 18 domain actions (`start_new_run`, `set_phase_day`, `finish_run`, `update_run_metadata`, `export_dashboard_config`, `export_run_data`, `capture_snapshot`, `analyze_growbox`, `set_actuator_exclusion`, `add_journal_entry`, `update_journal_entry`, `delete_journal_entry`, `reset_carbon_filter_wear`, `reset_setup_recommendations`, `shift_lights_on_time`, `set_phase_plan`, `acknowledge_fire_shutdown`, `get_daily_digest`) are registered in `async_setup`. [`__init__.py`](../../custom_components/kraut_control/__init__.py), [`services/__init__.py`](../../custom_components/kraut_control/services/__init__.py) |
| ✅ | `appropriate-polling` | Evaluates a pure local state snapshot every `30 s` alongside event-driven binary-sensor listeners, exact UTC pulse timers, coalesced WebSocket push subscriptions (`kraut_control/subscribe_*`), and `30 s` adapter write coalescing. [`coordinator/`](../../custom_components/kraut_control/coordinator), [`adapters/base.py`](../../custom_components/kraut_control/adapters/base.py), [`frontend/subscriptions.py`](../../custom_components/kraut_control/frontend/subscriptions.py) |
| ❌ | `brands` | Ships `256×256` and `512×512` (`@2x`) RGBA [`icon.png`](../../custom_components/kraut_control/brand/icon.png), [`icon@2x.png`](../../custom_components/kraut_control/brand/icon@2x.png), [`logo.png`](../../custom_components/kraut_control/brand/logo.png), and [`logo@2x.png`](../../custom_components/kraut_control/brand/logo@2x.png) locally for Marketplace / Home Assistant `2026.3+`; central `home-assistant/brands` registration would only be needed for Core inclusion. |
| ✅ | `common-modules` | Cleanly separated into [`engine/`](../../custom_components/kraut_control/engine), [`adapters/`](../../custom_components/kraut_control/adapters), [`frontend/`](../../custom_components/kraut_control/frontend) (including [`frontend/schemas/`](../../custom_components/kraut_control/frontend/schemas)), [`coordinator/`](../../custom_components/kraut_control/coordinator), [`settings_catalog/`](../../custom_components/kraut_control/settings_catalog), [`advisors/`](../../custom_components/kraut_control/advisors), [`services/`](../../custom_components/kraut_control/services), [`repairs/`](../../custom_components/kraut_control/repairs), [`bindings.py`](../../custom_components/kraut_control/bindings.py), [`telemetry.py`](../../custom_components/kraut_control/telemetry.py), [`lung_room/`](../../custom_components/kraut_control/lung_room), [`runs/`](../../custom_components/kraut_control/runs) (including [`runs/export/`](../../custom_components/kraut_control/runs/export) and [`runs/snapshots/`](../../custom_components/kraut_control/runs/snapshots)), [`flows/`](../../custom_components/kraut_control/flows) (including [`flows/subentries/`](../../custom_components/kraut_control/flows/subentries)), and [`persistence/`](../../custom_components/kraut_control/persistence) (including [`persistence/codec/`](../../custom_components/kraut_control/persistence/codec)). |
| ✅ | `config-flow-test-coverage` | Full flow coverage across the 3-step `ConfigFlow`, `Reconfigure`, `OptionsFlow`, and all 5 `ConfigSubentryFlow`s (`lung_room`, `irrigation_zone`, `phase_recipe`, `curing_container`, `device_binding`), enforced by the `>= 99.5%` statement and branch coverage gate. [`test_config_flow.py`](../../tests/components/kraut_control/test_config_flow.py), [`test_options_flow.py`](../../tests/components/kraut_control/test_options_flow.py), [`test_subentry_flow.py`](../../tests/components/kraut_control/test_subentry_flow.py) |
| ✅ | `config-flow` | UI-configured with `data_description` on 100% of fields (enforced by [`test_strings.py`](../../tests/components/kraut_control/test_strings.py)) and complete native English & German translations (`en`, `de`). [`config_flow.py`](../../custom_components/kraut_control/config_flow.py), [`strings.json`](../../custom_components/kraut_control/strings.json) |
| ✅ | `dependency-transparency` | Zero external PyPI runtime dependencies (`"requirements": []` in [`manifest.json`](../../custom_components/kraut_control/manifest.json)). |
| ✅ | `docs-actions` | All 18 service actions and parameters are documented in [`CONTROLS.md`](../CONTROLS.md) and [`AUTOMATION_EXAMPLES.md`](../AUTOMATION_EXAMPLES.md). |
| ✅ | `docs-conditions` | All 11 custom conditions (`condensation_risk`, `dark_period_light_leak`, `device_fault`, `irrigation_lockout`, `curing_burp_needed`, `drying_equilibrium_ready`, `device_at_capacity`, `action_hint_active`, `phase_plan_due`, `harvest_slot_open`, `fire_shutdown`) are documented with YAML examples in [`AUTOMATION_EXAMPLES.md`](../AUTOMATION_EXAMPLES.md). |
| ✅ | `docs-high-level-description` | Clear architecture and capability summary in [`README.md`](../../README.md). |
| ✅ | `docs-installation-instructions` | Home Assistant Marketplace and manual installation documented in [`README.md`](../../README.md) and [`SETUP.md`](../SETUP.md). |
| ✅ | `docs-removal-instructions` | Subentry, config-entry, Marketplace, and manual removal documented in [`REMOVE_INTEGRATION.md`](../REMOVE_INTEGRATION.md). |
| ✅ | `docs-triggers` | All 11 custom triggers (`condensation_risk`, `dark_period_light_leak`, `device_fault`, `irrigation_lockout`, `curing_burp_needed`, `drying_equilibrium_ready`, `device_at_capacity`, `action_hint_active`, `phase_plan_due`, `harvest_slot_open`, `fire_shutdown`) are documented with YAML examples in [`AUTOMATION_EXAMPLES.md`](../AUTOMATION_EXAMPLES.md). |
| ✅ | `entity-event-setup` | State listeners are cleaned up deterministically on unload via `async_stop()` / `async_shutdown_entry()`. [`__init__.py`](../../custom_components/kraut_control/__init__.py) |
| ✅ | `entity-unique-id` | Every entity receives an immutable `entry_id` / `subentry_id`-anchored `unique_id`. [`identifiers.py`](../../custom_components/kraut_control/identifiers.py), [`entity.py`](../../custom_components/kraut_control/entity.py) |
| ✅ | `has-entity-name` | `KrautControlEntity` enforces `_attr_has_entity_name = True` across all platforms. [`entity.py`](../../custom_components/kraut_control/entity.py) |
| ✅ | `runtime-data` | Typed `KrautControlRuntimeData` attached to `ConfigEntry.runtime_data`. [`models.py`](../../custom_components/kraut_control/models.py), [`__init__.py`](../../custom_components/kraut_control/__init__.py) |
| ➖ | `test-before-configure` | Calculated local controller binding existing HA entities; validates non-empty sensor selections and safety bounds in flows. |
| ➖ | `test-before-setup` | No network socket or external hardware bus; gracefully handles booting entities via `StartupGraceTracker`. |
| ✅ | `unique-config-entry` | Slugified growbox `unique_id` prevents duplicate entries while supporting `1..N` distinct growboxes. [`config_flow.py`](../../custom_components/kraut_control/config_flow.py) |

---

## Silver

| Status | Rule | Evidence |
| --- | --- | --- |
| ✅ | `action-exceptions` | Raises translated `ServiceValidationError` (`translation_domain=DOMAIN`) on invalid inputs and unmatched/unloaded targets. [`services/`](../../custom_components/kraut_control/services), [`services/targeting.py`](../../custom_components/kraut_control/services/targeting.py) |
| ✅ | `config-entry-unloading` | Cleanly unloads all 8 platforms (`climate`, `calendar`, `sensor`, `binary_sensor`, `select`, `number`, `switch`, `button`), unregisters shared Lung-Room arbitration, and cancels timers/listeners. [`__init__.py`](../../custom_components/kraut_control/__init__.py) |
| ✅ | `docs-configuration-parameters` | Options, subentries, and tuning entities documented in [`SETUP.md`](../SETUP.md) and [`CONTROLS.md`](../CONTROLS.md). |
| ✅ | `docs-installation-parameters` | Setup wizard fields documented in [`SETUP.md`](../SETUP.md). |
| ✅ | `entity-unavailable` | Entities inherit `CoordinatorEntity` availability (`unavailable` on coordinator update failure or detached subentries), while missing source sensor values propagate `None` (`unknown`) cleanly and surface `sensor_degraded` + Repairs after startup grace. [`entity.py`](../../custom_components/kraut_control/entity.py), [`sensor.py`](../../custom_components/kraut_control/sensor.py), [`repairs/__init__.py`](../../custom_components/kraut_control/repairs/__init__.py) |
| ✅ | `integration-owner` | `@manndreas` declared in `codeowners` in [`manifest.json`](../../custom_components/kraut_control/manifest.json). |
| ➖ | `log-when-unavailable` | No external network/serial transport; missing source entities create structured Repair issues rather than log spam. |
| ✅ | `parallel-updates` | Every entity platform declares `PARALLEL_UPDATES = 0`. [`select.py`](../../custom_components/kraut_control/select.py), [`sensor.py`](../../custom_components/kraut_control/sensor.py), [`climate.py`](../../custom_components/kraut_control/climate.py) |
| ➖ | `reauthentication-flow` | Local calculated integration with no credentials or tokens. |
| ✅ | `test-coverage` | Enforces `>= 99.5%` Python statement **and** branch coverage ([`pyproject.toml`](../../pyproject.toml)), Vitest V8 frontend coverage thresholds ([`vitest.config.ts`](../../vitest.config.ts)), and real-Chromium Playwright Browser Mode tests in CI ([`ci.yml`](../../.github/workflows/ci.yml)). |

---

## Gold

| Status | Rule | Evidence |
| --- | --- | --- |
| ✅ | `devices` | Registers a primary growbox device plus linked child devices (`via_device_id`) for Lung Rooms, Irrigation Zones, and Curing Containers. [`entity.py`](../../custom_components/kraut_control/entity.py) |
| ✅ | `diagnostics` | Redacted diagnostics export implemented and snapshot-tested. [`diagnostics.py`](../../custom_components/kraut_control/diagnostics.py), [`test_snapshots.py`](../../tests/components/kraut_control/test_snapshots.py) |
| ➖ | `discovery` / `discovery-update-info` | Virtual controller over user-selected HA entities; offers 1-click Lung-Room discovery across sibling tents. [`flows/subentries/lung_room.py`](../../custom_components/kraut_control/flows/subentries/lung_room.py) |
| ✅ | `docs-data-update` | Update cadence, instant listeners, pulse timers, and startup grace documented in [`DIAGNOSTICS.md`](../DIAGNOSTICS.md). |
| ✅ | `docs-examples` | Executable YAML automations documented in [`AUTOMATION_EXAMPLES.md`](../AUTOMATION_EXAMPLES.md). |
| ✅ | `docs-known-limitations` | Documented under **Safety and Scope** in [`README.md`](../../README.md#safety-and-scope) (e.g. hardware safety disclaimer and read-only reservoir EC/pH/water-temperature monitoring without active acid/nutrient dosing). |
| ✅ | `docs-supported-devices` | Supported entity domains and composite hardware documented in [`README.md`](../../README.md#supported-entities-and-automations), [`SETUP.md`](../SETUP.md), and [`HARDWARE_RECIPES.md`](../HARDWARE_RECIPES.md). |
| ✅ | `docs-supported-functions` | Documented across [`CONTROLS.md`](../CONTROLS.md), [`PHASES_AND_VPD.md`](../PHASES_AND_VPD.md), [`IRRIGATION.md`](../IRRIGATION.md), and [`DRYING_AND_CURING.md`](../DRYING_AND_CURING.md). |
| ✅ | `docs-troubleshooting` | Symptom/resolution table documented in [`DIAGNOSTICS.md`](../DIAGNOSTICS.md). |
| ✅ | `docs-use-cases` | Single-tent and multi-tent shared Lung-Room control, quiet-hours operation, crop-steering irrigation, `60/60` drying & curing, and Autopilot/Manual/Advisor/Standby workflows documented across [`README.md`](../../README.md), [`SETUP.md`](../SETUP.md), [`IRRIGATION.md`](../IRRIGATION.md), and [`DRYING_AND_CURING.md`](../DRYING_AND_CURING.md). |
| ✅ | `dynamic-devices` | Modular subentries (`lung_room`, `irrigation_zone`, `phase_recipe`, `curing_container`, plus internal cross-device `device_binding`) add/remove child devices and actuator bindings dynamically. |
| ✅ | `entity-category` | Strictly separates primary controls, `EntityCategory.CONFIG`, and `EntityCategory.DIAGNOSTIC`. |
| ✅ | `entity-device-class` | Uses `ENUM`, `TIMESTAMP`, `PRESSURE`, `TEMPERATURE`, `TEMPERATURE_DELTA`, `HUMIDITY`, `ABSOLUTE_HUMIDITY`, `CO2`, `MOISTURE`, `CONDUCTIVITY`, `PH`, `ENERGY`, `MONETARY`, `DURATION`, and `BinarySensorDeviceClass.PROBLEM`. |
| ✅ | `entity-disabled-by-default` | Expert psychrometric/wear diagnostics (`absolute_humidity`, `carbon_filter_wear_hours`) and rarely changed fine-tuning numbers (`manual_night_temp_drop`, `day_leaf_temp_offset`, `night_leaf_temp_offset`, `sunrise_ramp_duration`) are disabled by default, while automation diagnostic binary sensors (`actuator_at_capacity`, `action_hint_active`, `phase_plan_due`, `harvest_slot_open`) are enabled by default so triggers work out of the box. [`sensor.py`](../../custom_components/kraut_control/sensor.py), [`number.py`](../../custom_components/kraut_control/number.py), [`binary_sensor.py`](../../custom_components/kraut_control/binary_sensor.py) |
| ✅ | `entity-translations` | Full English & German translations (`en`, `de`) across native HA UI strings, centralized runtime catalogs (`locale/` and `locale/field_guide/`), and generated per-card typed Lit catalogs (`frontend/src/generated/i18n/`), enforced in CI by `tools/sync_translations.py --check`. [`strings.json`](../../custom_components/kraut_control/strings.json), [`translations/`](../../custom_components/kraut_control/translations), [`locale/`](../../custom_components/kraut_control/locale) |
| ✅ | `exception-translations` | Service exceptions use `translation_domain=DOMAIN` backed by the `exceptions` table in `strings.json`. [`services/`](../../custom_components/kraut_control/services), [`strings.json`](../../custom_components/kraut_control/strings.json) |
| ✅ | `icon-translations` | Complete entity, state, service, trigger, and condition icon mapping in [`icons.json`](../../custom_components/kraut_control/icons.json). |
| ✅ | `reconfiguration-flow` | Full `reconfigure` steps implemented on both `ConfigFlow` and all 5 `ConfigSubentryFlow`s. [`config_flow.py`](../../custom_components/kraut_control/config_flow.py), [`flows/subentries/`](../../custom_components/kraut_control/flows/subentries) |
| ✅ | `repair-issues` | Interactive `RepairsFlow`s (`4` fix flows) for renamed/missing entities, AC Infinity mode conflicts, irrigation lockouts, and `P0` fire shutdowns (`fire_shutdown`), plus auto-clearing warning notices (`is_fixable=False`) for empty appliance tanks and actuator power-loss faults. [`repairs/__init__.py`](../../custom_components/kraut_control/repairs/__init__.py), [`repairs/flows.py`](../../custom_components/kraut_control/repairs/flows.py), [`repairs/issues.py`](../../custom_components/kraut_control/repairs/issues.py) |
| ✅ | `stale-devices` | Subentry removal cleans up child devices automatically via Home Assistant's subentry registry binding. |

---

## Platinum

| Status | Rule | Evidence |
| --- | --- | --- |
| ✅ | `async-dependency` | 100% non-blocking `asyncio` integration layer + pure CPU-instant `engine/` with zero blocking event-loop I/O (runtime file, image, ZIP, and Recorder work offloaded via `async_add_executor_job`; release-ref and locale catalogs loaded once at import in [`docs_links.py`](../../custom_components/kraut_control/docs_links.py) and [`i18n.py`](../../custom_components/kraut_control/i18n.py); Ruff `ASYNC` rules enforced in [`pyproject.toml`](../../pyproject.toml)). |
| ➖ | `inject-websession` | Integration makes zero outbound HTTP requests (`iot_class: "calculated"`). |
| ✅ | `strict-typing` | Enforces `mypy --strict` across `custom_components/kraut_control`, `tests`, and `tools` ([`pyproject.toml`](../../pyproject.toml)) plus TypeScript `strict` (`tsc --noEmit`), Biome `noExplicitAny: "error"`, and generated Python↔TS WebSocket contracts ([`custom_components/kraut_control/frontend/schemas/`](../../custom_components/kraut_control/frontend/schemas) → `frontend/src/generated/ws_types.ts`) with `0` errors. |
