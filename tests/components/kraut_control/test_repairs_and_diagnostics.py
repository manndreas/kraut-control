"""Tests for Repair flows, triggers, conditions, diagnostics redaction, and system health."""

from __future__ import annotations

import dataclasses
import re
from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from pathlib import PurePosixPath
from unittest.mock import AsyncMock, MagicMock

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant import config_entries
from homeassistant.components.diagnostics import REDACTED
from homeassistant.components.frontend import DATA_EXTRA_MODULE_URL, UrlManager
from homeassistant.components.repairs import ConfirmRepairFlow, RepairsFlowResult
from homeassistant.config_entries import ConfigSubentryData
from homeassistant.const import STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import floor_registry as fr
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers import label_registry as lr
from homeassistant.helpers.condition import ConditionConfig
from homeassistant.helpers.condition import async_from_config as async_cond_from_config
from homeassistant.helpers.trigger import TriggerConfig, async_validate_trigger_config

from custom_components.kraut_control.adapters import (
    AcInfinityUisAdapter,
    SwitchedPowerAdapter,
)
from custom_components.kraut_control.bindings import (
    collect_referenced_sensor_entities,
    get_role_control,
)
from custom_components.kraut_control.condition import (
    CondensationRiskCondition,
    CuringBurpNeededCondition,
    DeviceFaultCondition,
    DryingEquilibriumCondition,
    IrrigationLockoutCondition,
    async_get_conditions,
)
from custom_components.kraut_control.const import (
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_POWER_SENSOR,
    CONF_BINDING_POWER_SWITCH,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_DAILY_MAX_SECONDS,
    CONF_DEVICE_BINDINGS,
    CONF_INTERVAL_HOURS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_MAX_ROOM_RH_PCT,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PULSE_SECONDS,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SENSOR_PLACEMENTS,
    CONF_SHADING_COVERS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_SUBSTRATE_TYPE,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERAS,
    CONF_WINDOW_SENSORS,
    CONF_ZONE_NAME,
    DOMAIN,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    SECTION_IRRIGATION_SCHEDULE,
    SECTION_LUNG_ROOM_APPLIANCES,
    SECTION_LUNG_ROOM_LIMITS,
    SERVICE_SET_PHASE_DAY,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.diagnostics import (
    TO_REDACT,
    _convert,
    async_get_config_entry_diagnostics,
)
from custom_components.kraut_control.engine import (
    ActuatorRole,
    EnergyCounters,
    IrrigationZonePersistentState,
    IrrigationZoneStatus,
    OperatingMode,
    PersistentCounters,
    PriorityTier,
)
from custom_components.kraut_control.engine.models import SafetyEvent
from custom_components.kraut_control.frontend import (
    async_setup_frontend,
    build_dashboard_config,
)
from custom_components.kraut_control.i18n import t_or
from custom_components.kraut_control.persistence import (
    AiJournalMetadata,
    JournalMedia,
    KrautControlStore,
    LastRunSummary,
    RunJournalEntry,
    RunMetadata,
)
from custom_components.kraut_control.repairs import (
    CONF_REMOVE_ENTITY,
    CONF_REPLACEMENT_ENTITY,
    ISSUE_ACTUATOR_POWER_FAULT_PREFIX,
    ISSUE_EMPTY_TANK_PREFIX,
    ISSUE_IRRIGATION_LOCKOUT_PREFIX,
    ISSUE_MISSING_ENTITY_PREFIX,
    ISSUE_UIS_CONFLICT_PREFIX,
    AcInfinityConflictRepairFlow,
    IrrigationLockoutRepairFlow,
    RebindMissingEntityRepairFlow,
    async_create_fix_flow,
    delete_entry_repair_issues,
    sync_coordinator_repairs,
)
from custom_components.kraut_control.repairs.flows import (
    _can_unbind_entity,
    _matching_keys_in_mapping,
    _mutate_entity_in_mapping,
    _resolve_allowed_domains,
    _resolve_select_option,
)
from custom_components.kraut_control.system_health import async_register, system_health_info
from custom_components.kraut_control.trigger import (
    CondensationRiskTrigger,
    CuringBurpNeededTrigger,
    DeviceFaultTrigger,
    DryingEquilibriumTrigger,
    IrrigationLockoutTrigger,
    async_get_triggers,
)

from ._helpers import create_tent, expire_startup_grace, make_growbox_entry, require_state


async def test_repairs_triggers_conditions_diagnostics_and_system_health(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify interactive Repair flows, custom triggers/conditions, diagnostics, and health."""
    reg_mock = MagicMock()
    async_register(hass, reg_mock)
    reg_mock.async_register_info.assert_called_once()
    assert await system_health_info(hass) == {"loaded_growboxes": 0}

    hass.states.async_set("binary_sensor.leak", "off")
    hass.states.async_set("valve.z1", "closed", {"supported_features": 0})
    hass.states.async_set("sensor.z1_vwc", "45.0")
    hass.states.async_set("sensor.room_t", "21.0")
    hass.states.async_set("sensor.room_h", "50.0")
    hass.states.async_set("sensor.jar1_rh", "65.0")

    entry = await create_tent(hass, "Repair Tent", with_uis=True)

    # Add Lung Room, Irrigation Zone, and Curing Jar so dashboard & diagnostics cover every section
    lr = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    lr_done = await hass.config_entries.subentries.async_configure(
        str(lr.get("flow_id")),
        {
            CONF_ROOM_NAME: "Cellar",
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
            SECTION_LUNG_ROOM_APPLIANCES: {
                CONF_SHADING_COVERS: ["cover.cellar_shade"],
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 62.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    assert lr_done.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    irr = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    irr_done = await hass.config_entries.subentries.async_configure(
        str(irr.get("flow_id")),
        {
            CONF_ZONE_NAME: "Pot A",
            CONF_IRRIGATION_ACTUATOR: "valve.z1",
            CONF_SUBSTRATE_TYPE: "coco_rockwool",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
            CONF_SOIL_MOISTURE_SENSOR: "sensor.z1_vwc",
            SECTION_IRRIGATION_SCHEDULE: {
                CONF_INTERVAL_HOURS: 24,
                CONF_PULSE_SECONDS: 12,
                CONF_MAX_PULSE_WATCHDOG_SECONDS: 45,
                CONF_DAILY_MAX_SECONDS: 180,
            },
        },
    )
    assert irr_done.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    jar = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
        context={"source": config_entries.SOURCE_USER},
    )
    jar_done = await hass.config_entries.subentries.async_configure(
        str(jar.get("flow_id")),
        {
            CONF_CONTAINER_NAME: "Jar A",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar1_rh",
            CONF_BURP_ALERT_RH_PCT: 64.0,
        },
    )
    assert jar_done.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    # Single-tent dashboard: Growbox + 3 subviews + Lung Room + Lung-Room Activity + Guide + Settings = 8 views
    single_dash = build_dashboard_config(hass, include_settings=True)
    assert len(single_dash["views"]) == 8
    assert single_dash["views"][1]["subview"] is True
    assert single_dash["views"][1]["path"] == "repair_tent-journal"
    assert single_dash["views"][1]["back_path"] == "repair_tent"
    assert single_dash["views"][2]["subview"] is True
    assert single_dash["views"][2]["path"] == "repair_tent-devices"
    assert single_dash["views"][2]["back_path"] == "repair_tent"
    assert single_dash["views"][3]["subview"] is True
    assert single_dash["views"][3]["path"] == "repair_tent-activity"
    assert single_dash["views"][3]["back_path"] == "repair_tent"
    assert single_dash["views"][4]["path"] == "lung-rooms"
    assert single_dash["views"][5]["subview"] is True
    assert single_dash["views"][5]["path"] == "lung-rooms-activity"
    assert single_dash["views"][5]["back_path"] == "lung-rooms"
    assert single_dash["views"][6]["path"] == "field-guide"
    assert single_dash["views"][7]["path"] == "settings"
    # Main tab stays 3 balanced columns: Cockpit, Canopy+Irrigation, Lighting+Drying/Curing
    assert len(single_dash["views"][0]["sections"]) == 3

    diag = await async_get_config_entry_diagnostics(hass, entry)
    assert diag["entry"]["options"][CONF_OUTDOOR_WEATHER_ENTITY] == REDACTED
    assert "runtime" in diag

    # Expire startup grace so automated Repair issue detection activates!
    coord = entry.runtime_data.coordinator
    expire_startup_grace(entry.runtime_data)

    # Trigger missing sensor, UIS conflict, and leak lockout; seed 0.5W for empty-tank warmup
    hass.states.async_remove("sensor.t1")
    hass.states.async_set("sensor.replacement_t1", "24.2")
    hass.states.async_set("humidifier.hum", "on")
    hass.states.async_set("sensor.power_w", "0.5")
    hass.states.async_set("binary_sensor.leak", "on")
    await coord.async_refresh()

    issue_reg = ir.async_get(hass)
    missing_id = f"{ISSUE_MISSING_ENTITY_PREFIX}{entry.entry_id}_sensor.t1"
    uis_id = f"{ISSUE_UIS_CONFLICT_PREFIX}{entry.entry_id}_number.uis_speed"
    irr_sub = coord.irrigation_zone_subentries[0]
    lock_id = f"{ISSUE_IRRIGATION_LOCKOUT_PREFIX}{entry.entry_id}_{irr_sub.subentry_id}"

    assert issue_reg.async_get_issue(DOMAIN, missing_id) is not None
    assert issue_reg.async_get_issue(DOMAIN, uis_id) is not None
    assert issue_reg.async_get_issue(DOMAIN, lock_id) is not None

    health = await system_health_info(hass)
    assert health["loaded_growboxes"] == 1
    assert "Pot A" in health["active_safety_lockouts"]
    assert "Repair Tent" in health["degraded_sensor_zones"]

    fix1 = await async_create_fix_flow(
        hass,
        missing_id,
        {"entry_id": entry.entry_id, "missing_entity_id": "sensor.t1"},
    )
    assert isinstance(fix1, RebindMissingEntityRepairFlow)
    fix1.hass = hass
    fix1.context = {"issue_id": missing_id}
    form1 = await fix1.async_step_init(None)
    assert form1.get("type") is FlowResultType.FORM
    assert form1.get("errors") == {}
    assert form1.get("description_placeholders") == {"entity_id": "sensor.t1"}
    done1 = await fix1.async_step_init({CONF_REPLACEMENT_ENTITY: "sensor.replacement_t1"})
    assert done1.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert entry.data[CONF_TEMP_SENSORS] == ["sensor.replacement_t1"]

    hass.states.async_set("sensor.z1_vwc_new", "48.0")
    fix_sub = await async_create_fix_flow(
        hass,
        f"{ISSUE_MISSING_ENTITY_PREFIX}{entry.entry_id}_sensor.z1_vwc",
        {"entry_id": entry.entry_id, "missing_entity_id": "sensor.z1_vwc"},
    )
    assert isinstance(fix_sub, RebindMissingEntityRepairFlow)
    fix_sub.hass = hass
    done_sub = await fix_sub.async_step_init({CONF_REPLACEMENT_ENTITY: "sensor.z1_vwc_new"})
    assert done_sub.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert entry.subentries[irr_sub.subentry_id].data[CONF_SOIL_MOISTURE_SENSOR] == (
        "sensor.z1_vwc_new"
    )

    fix1_bad = await async_create_fix_flow(hass, missing_id, {"entry_id": "missing"})
    assert isinstance(fix1_bad, RebindMissingEntityRepairFlow)
    fix1_bad.hass = hass
    res_fix1_bad = await fix1_bad.async_step_init(None)
    assert res_fix1_bad.get("type") is FlowResultType.ABORT
    assert res_fix1_bad.get("reason") == "entry_not_found"

    async def _apply_select(call: ServiceCall) -> None:
        hass.states.async_set(call.data["entity_id"], call.data["option"], context=call.context)

    hass.services.async_register("select", "select_option", _apply_select)
    fix2 = await async_create_fix_flow(
        hass,
        uis_id,
        {"entry_id": entry.entry_id, "mode_entity_id": "select.uis_mode"},
    )
    assert isinstance(fix2, AcInfinityConflictRepairFlow)
    fix2.hass = hass
    form2 = await fix2.async_step_init(None)
    assert form2.get("type") is FlowResultType.FORM
    assert form2.get("errors") == {}
    assert form2.get("description_placeholders") == {"entity_id": "select.uis_mode"}
    done2 = await fix2.async_step_init({})
    assert done2.get("type") is FlowResultType.CREATE_ENTRY
    assert require_state(hass, "select.uis_mode").state == "On"
    assert issue_reg.async_get_issue(DOMAIN, uis_id) is None

    hass.states.async_set("binary_sensor.leak", "off")
    fix3 = await async_create_fix_flow(
        hass,
        lock_id,
        {"entry_id": entry.entry_id, "zone_id": irr_sub.subentry_id},
    )
    assert isinstance(fix3, IrrigationLockoutRepairFlow)
    fix3.hass = hass
    form3 = await fix3.async_step_init(None)
    assert form3.get("type") is FlowResultType.FORM
    assert form3.get("errors") == {}
    done3 = await fix3.async_step_init({})
    assert done3.get("type") is FlowResultType.CREATE_ENTRY
    # Re-fetch coordinator after earlier rebind reloads replaced entry.runtime_data.
    coord = entry.runtime_data.coordinator
    expire_startup_grace(entry.runtime_data)
    assert coord.stored_state.irrigation_zones[irr_sub.subentry_id].locked_status is None

    # Exercise empty-tank warmup path after clearing leak (0.5W draw after 2 min)
    hass.states.async_set("sensor.h1", "30.0")
    entry.runtime_data.override_tracker.clear_hold()
    freezer.tick(timedelta(minutes=2))
    await coord.async_refresh()
    assert issue_reg.async_get_issue(DOMAIN, lock_id) is None

    fix3_bad = await async_create_fix_flow(hass, lock_id, {"entry_id": "missing"})
    assert isinstance(fix3_bad, IrrigationLockoutRepairFlow)
    fix3_bad.hass = hass
    res_fix3_bad = await fix3_bad.async_step_init(None)
    assert res_fix3_bad.get("type") is FlowResultType.ABORT
    assert res_fix3_bad.get("reason") == "entry_not_found"

    # ConfirmRepairFlow fallback for empty_tank notice
    fix4 = await async_create_fix_flow(hass, f"{ISSUE_EMPTY_TANK_PREFIX}{entry.entry_id}", None)
    assert isinstance(fix4, ConfirmRepairFlow)

    triggers = await async_get_triggers(hass)
    conditions = await async_get_conditions(hass)
    assert set(triggers) == {
        "condensation_risk",
        "dark_period_light_leak",
        "device_fault",
        "irrigation_lockout",
        "curing_burp_needed",
        "drying_equilibrium_ready",
        "device_at_capacity",
        "action_hint_active",
        "phase_plan_due",
        "harvest_slot_open",
        "fire_shutdown",
    }
    assert set(conditions) == {
        "condensation_risk",
        "dark_period_light_leak",
        "device_fault",
        "irrigation_lockout",
        "curing_burp_needed",
        "drying_equilibrium_ready",
        "device_at_capacity",
        "action_hint_active",
        "phase_plan_due",
        "harvest_slot_open",
        "fire_shutdown",
    }

    all_entity_ids = {s.entity_id for s in hass.states.async_all()}
    target = {"entity_id": sorted(all_entity_ids)}
    for key, trig_cls in (
        ("condensation_risk", CondensationRiskTrigger),
        ("device_fault", DeviceFaultTrigger),
        ("irrigation_lockout", IrrigationLockoutTrigger),
        ("curing_burp_needed", CuringBurpNeededTrigger),
        ("drying_equilibrium_ready", DryingEquilibriumTrigger),
    ):
        trig = trig_cls(hass, TriggerConfig(key=f"{DOMAIN}.{key}", target=target, options={}))
        assert len(trig.entity_filter(all_entity_ids)) >= 1

    for cond_cls in (
        CondensationRiskCondition,
        DeviceFaultCondition,
        IrrigationLockoutCondition,
        CuringBurpNeededCondition,
        DryingEquilibriumCondition,
    ):
        cond = cond_cls(hass, ConditionConfig(target=target, options={"behavior": "any"}))
        assert len(cond.entity_filter(all_entity_ids)) >= 1
        cond.async_unload()


async def test_device_targeted_automations_frontend_loader_area_service_and_sub6w_energy(
    hass: HomeAssistant,
) -> None:
    """Verify device-targeted triggers/conditions, add_extra_js_url, area_id, & <6W energy."""
    # 1) Frontend strategy JS auto-registration via DATA_EXTRA_MODULE_URL (version + content hash)
    url_mgr = UrlManager(lambda _act, _url: None, [])
    hass.data[DATA_EXTRA_MODULE_URL] = url_mgr
    await async_setup_frontend(hass)
    assert any(
        re.match(r"^/kraut_control_static/kraut-control-strategy\.js\?v=[^-]+-[0-9a-f]{8}$", u)
        for u in url_mgr.urls
    )

    # 2) Path collision guard for tent named "Overview" (1 overview + 1 global activity + 2*4 tent + 1 guide + 1 settings = 12)
    t_over1 = await create_tent(hass, "Overview", with_uis=True)
    t_over2 = await create_tent(hass, "Tent Two")
    dash = build_dashboard_config(hass, include_settings=True)
    paths = [v["path"] for v in dash["views"]]
    assert len(paths) == len(set(paths)) == 12

    # 3) Area-targeted service action (area_id on both device and entity)
    area_reg = ar.async_get(hass)
    cellar_area = area_reg.async_create("Grow Cellar")
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)
    t1_dev = dev_reg.async_get_device_by_identifier((DOMAIN, t_over1.entry_id), t_over1.entry_id)
    assert t1_dev is not None
    dev_reg.async_update_device(t1_dev.id, area_id=cellar_area.id)
    ent_reg.async_update_entity("sensor.tent_two_controller_status", area_id=cellar_area.id)

    await hass.services.async_call(
        DOMAIN,
        SERVICE_SET_PHASE_DAY,
        {"area_id": cellar_area.id, "phase_day": 19},
        blocking=True,
    )
    assert int(require_state(hass, "sensor.overview_phase_day").state) == 19
    assert int(require_state(hass, "sensor.tent_two_phase_day").state) == 19

    # 4) Sub-6W (0.00004 kWh/tick) LifetimeEnergySensor accumulation without rounding loss!
    coord1 = t_over1.runtime_data.coordinator
    base_life = float(require_state(hass, "sensor.overview_lifetime_energy").state)
    for step in range(1, 5):
        coord1.stored_state.counters = PersistentCounters(
            run_started_at=coord1.stored_state.counters.run_started_at,
            phase_started_at=coord1.stored_state.counters.phase_started_at,
            energy=EnergyCounters(energy_kwh_current_run=round(step * 0.00004, 5)),
        )
        await coord1.async_refresh()
    new_life = float(require_state(hass, "sensor.overview_lifetime_energy").state)
    assert new_life == pytest.approx(base_life + 0.00016, abs=1.1e-4)

    # 5) AC Infinity Repair Flow uses tracked context so it does not trigger Manual Hold
    # Override the platform's select_option handler so state-only select.uis_mode actually transitions.
    async def _apply_select(call: ServiceCall) -> None:
        hass.states.async_set(call.data["entity_id"], call.data["option"], context=call.context)

    hass.services.async_register("select", "select_option", _apply_select)

    expire_startup_grace(t_over1.runtime_data)
    hass.states.async_remove("sensor.t1")
    await coord1.async_refresh()
    uis_fix = await async_create_fix_flow(
        hass,
        f"{ISSUE_UIS_CONFLICT_PREFIX}{t_over1.entry_id}_number.uis_speed",
        {"entry_id": t_over1.entry_id, "mode_entity_id": "select.uis_mode"},
    )
    assert isinstance(uis_fix, AcInfinityConflictRepairFlow)
    uis_fix.hass = hass
    uis_fix_res = await uis_fix.async_step_init({})
    assert uis_fix_res.get("type") is FlowResultType.CREATE_ENTRY
    assert require_state(hass, "select.uis_mode").state == "On"
    assert t_over1.runtime_data.override_tracker.is_on_hold("number.uis_speed") is False

    # 6) Device-targeted Trigger & Condition validation (options: {behavior, for})
    # and live evaluation on DIAGNOSTIC binary_sensor (condensation_risk)!
    validated_trigs = await async_validate_trigger_config(
        hass,
        [
            {
                "platform": f"{DOMAIN}.condensation_risk",
                "target": {"device_id": t1_dev.id},
                "options": {"behavior": "each", "for": "00:00:00"},
            },
            {
                "platform": f"{DOMAIN}.drying_equilibrium_ready",
                "target": {"device_id": t1_dev.id},
                "options": {"behavior": "first", "for": "00:00:00"},
            },
        ],
    )
    assert len(validated_trigs) == 2

    cond_checker = await async_cond_from_config(
        hass,
        {
            "condition": f"{DOMAIN}.condensation_risk",
            "target": {"device_id": t1_dev.id},
            "options": {"behavior": "any"},
        },
    )
    hass.states.async_set("sensor.t1", "22.0")
    # Ramp RH in two plausible steps so single-tick +48% jump protection does not reject it.
    hass.states.async_set("sensor.h1", "74.0")
    await coord1.async_refresh()
    hass.states.async_set("sensor.h1", "98.0")
    await coord1.async_refresh()
    assert require_state(hass, "binary_sensor.overview_condensation_mold_risk").state == "on"
    assert cond_checker(hass) is True

    # Removing config entry cleans up remaining Repair issues
    issue_reg = ir.async_get(hass)
    ir.async_create_issue(
        hass,
        DOMAIN,
        f"{ISSUE_EMPTY_TANK_PREFIX}{t_over2.entry_id}",
        is_fixable=True,
        severity=ir.IssueSeverity.WARNING,
        translation_key="empty_appliance_tank",
        translation_placeholders={"growbox": "Tent Two"},
    )
    await hass.config_entries.async_remove(t_over2.entry_id)
    assert issue_reg.async_get_issue(DOMAIN, f"{ISSUE_EMPTY_TANK_PREFIX}{t_over2.entry_id}") is None


async def test_floor_label_targets_ulid_path_dedup_repairs_and_none_data_guards(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify floor/label service targeting, ULID view path dedup, repairs, & None-data guards."""
    t1 = await create_tent(hass, "Floor Tent", with_uis=True)
    t2 = await create_tent(hass, "Label Tent")

    # 1) floor_id and label_id targeting (area, device, and entity labels)
    floor_reg = fr.async_get(hass)
    area_reg = ar.async_get(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)
    label_reg = lr.async_get(hass)

    basement_floor = floor_reg.async_create("Basement")
    grow_area = area_reg.async_create("Basement Room", floor_id=basement_floor.floor_id)
    lbl = label_reg.async_create("Harvest Batch")

    dev1 = dev_reg.async_get_device_by_identifier((DOMAIN, t1.entry_id), t1.entry_id)
    dev2 = dev_reg.async_get_device_by_identifier((DOMAIN, t2.entry_id), t2.entry_id)
    assert dev1 is not None and dev2 is not None
    dev_reg.async_update_device(dev1.id, area_id=grow_area.id)
    dev_reg.async_update_device(dev2.id, labels={lbl.label_id})

    await hass.services.async_call(
        DOMAIN,
        SERVICE_SET_PHASE_DAY,
        {"floor_id": [basement_floor.floor_id], "phase_day": 11},
        blocking=True,
    )
    assert int(require_state(hass, "sensor.floor_tent_phase_day").state) == 11

    area_reg.async_update(grow_area.id, labels={lbl.label_id})
    ent_reg.async_update_entity("sensor.label_tent_controller_status", labels={lbl.label_id})
    await hass.services.async_call(
        DOMAIN,
        SERVICE_SET_PHASE_DAY,
        {"label_id": lbl.label_id, "phase_day": 15},
        blocking=True,
    )
    assert int(require_state(hass, "sensor.floor_tent_phase_day").state) == 15
    assert int(require_state(hass, "sensor.label_tent_phase_day").state) == 15

    # 2) Dashboard ULID prefix collision deduplication (shared entry_id[:6] = "01KRAU")
    hass.states.async_set("sensor.u_t", "24.0")
    hass.states.async_set("sensor.u_h", "50.0")
    u1 = make_growbox_entry(
        entry_id="01KRAUTSAMEPREFIX000AAAAAA",
        unique_id="dup_1",
        name="Overview",
        temp_sensors=("sensor.u_t",),
        humidity_sensors=("sensor.u_h",),
        genetics_type="photoperiod",
        initial_phase="early_veg",
        phase_day=1,
        lights_on_time="06:00:00",
        carbon_filter_installed=True,
        circulation_fans=(),
        operating_mode="autopilot",
    )
    u2 = make_growbox_entry(
        entry_id="01KRAUTSAMEPREFIX000BBBBBB",
        unique_id="dup_2",
        name="Overview",
        temp_sensors=("sensor.u_t",),
        humidity_sensors=("sensor.u_h",),
        genetics_type="photoperiod",
        initial_phase="early_veg",
        phase_day=1,
        lights_on_time="06:00:00",
        carbon_filter_installed=True,
        circulation_fans=(),
        operating_mode="autopilot",
    )
    u1.add_to_hass(hass)
    u2.add_to_hass(hass)
    assert await hass.config_entries.async_setup(u1.entry_id)
    assert await hass.config_entries.async_setup(u2.entry_id)
    dash = build_dashboard_config(hass)
    paths = [v["path"] for v in dash["views"]]
    assert len(paths) == len(set(paths))

    # 3) Repairs: binding power_sensor, deduplicated rebind, lowercase "on", Advisor empty tank
    updated_bindings = [
        {**b, "power_sensor": "sensor.missing_exh_w"} if b.get("role") == "exhaust_fan" else dict(b)
        for b in t1.data.get(CONF_DEVICE_BINDINGS, ())
    ]
    hass.config_entries.async_update_entry(
        t1,
        data={**t1.data, CONF_DEVICE_BINDINGS: updated_bindings},
    )
    await hass.async_block_till_done()
    assert "sensor.missing_exh_w" in collect_referenced_sensor_entities(t1)

    dedup_map: dict[str, object] = {"temp_sensors": ["sensor.old", "sensor.new"]}
    assert _mutate_entity_in_mapping(dedup_map, "sensor.old", "sensor.new") is True
    assert dedup_map["temp_sensors"] == ["sensor.new"]

    hass.states.async_set("select.lc_uis", "auto", {"options": ["off", "on", "auto"]})
    assert _resolve_select_option(hass, "select.lc_uis", "on", default="On") == "on"

    # Advisor mode with empty humidifier tank still creates empty_appliance_tank Repair issue!
    expire_startup_grace(t1.runtime_data)
    t1.runtime_data.state.operating_mode = OperatingMode.ADVISOR
    hass.states.async_set("humidifier.hum", "on")
    hass.states.async_set("sensor.power_w", "0.5")
    t1.runtime_data.adapters["humidifier.hum"]._power_sensor_entity_id = "sensor.power_w"
    freezer.tick(timedelta(minutes=2))
    await t1.runtime_data.coordinator.async_refresh()
    issue_reg = ir.async_get(hass)
    assert issue_reg.async_get_issue(DOMAIN, f"{ISSUE_EMPTY_TANK_PREFIX}{t1.entry_id}") is not None

    # 4) Diagnostics, System Health, & Dashboard survive coordinator.data is None cleanly
    with monkeypatch.context() as mp:
        mp.setattr(t2.runtime_data.coordinator, "data", None)
        diag = await async_get_config_entry_diagnostics(hass, t2)
        assert "runtime" not in diag
        health = await system_health_info(hass)
        assert health["loaded_growboxes"] >= 1
        none_dash = build_dashboard_config(hass)
        assert len(none_dash["views"]) >= 1

    # 5) Run reset sets last_tick_utc=now (no pre-reset energy billed to new run) &
    # LifetimeEnergySensor preserves positive energy accrued across a downward reset
    coord2 = t2.runtime_data.coordinator
    hass.states.async_set("sensor.power_w", "600.0")
    coord2.stored_state.counters = PersistentCounters(
        run_started_at=datetime.now(tz=UTC) - timedelta(days=3),
        phase_started_at=datetime.now(tz=UTC) - timedelta(days=3),
        energy=EnergyCounters(energy_kwh_current_run=10.0),
        last_tick_utc=datetime.now(tz=UTC) - timedelta(minutes=10),
    )
    await coord2.async_refresh()
    life_before_reset = float(require_state(hass, "sensor.label_tent_lifetime_energy").state)
    await coord2.async_start_new_run()
    # New run energy starts at 0.0, not +0.1 kWh carried over from the prior 10 min
    assert coord2.data.result.counters.energy.energy_kwh_current_run == pytest.approx(0.0)
    # Simulate downward reset where 0.25 kWh already accrued before sensor read
    life_ent = hass.data["entity_components"]["sensor"].get_entity(
        "sensor.label_tent_lifetime_energy"
    )
    assert life_ent is not None
    life_ent._last_seen_run_kwh = 10.0
    coord2.stored_state.counters = PersistentCounters(
        run_started_at=coord2.stored_state.counters.run_started_at,
        phase_started_at=coord2.stored_state.counters.phase_started_at,
        energy=EnergyCounters(energy_kwh_current_run=0.25),
        last_tick_utc=datetime.now(tz=UTC),
    )
    await coord2.async_refresh()
    assert float(require_state(hass, "sensor.label_tent_lifetime_energy").state) == pytest.approx(
        life_before_reset + 0.25, abs=1e-3
    )


async def test_repairs_cross_domain_rebind_optional_unbind_errors_and_localization(
    hass: HomeAssistant,
) -> None:
    """Verify Repair UX: cross-domain rebind, optional unbind, error handling, & localization."""
    entry = make_growbox_entry(
        name="Repair Tent",
        temp_sensors=("sensor.t_req",),
        humidity_sensors=("sensor.h_req",),
        humidifier="switch.old_hum_plug",
        initial_phase="early_veg",
        operating_mode="autopilot",
        options={
            CONF_IR_LEAF_TEMP_SENSOR: "sensor.old_ir_leaf",
        },
        subentries_data=[
            {
                "subentry_id": "sub_room",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Shared Repair Room",
                "unique_id": "lung_room:shared_repair_room",
                "data": {
                    CONF_ROOM_NAME: "Shared Repair Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.rt_req"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh_req"],
                    CONF_WINDOW_SENSORS: ["binary_sensor.old_win"],
                },
            },
            {
                "subentry_id": "sub_irr",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Bed 1",
                "unique_id": "irrigation_zone:bed_1",
                "data": {
                    CONF_ZONE_NAME: "Bed 1",
                    CONF_IRRIGATION_ACTUATOR: "switch.irr_req",
                    CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
                    CONF_SOIL_MOISTURE_SENSOR: "sensor.vwc_req",
                },
            },
            {
                "subentry_id": "sub_jar",
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Jar 1",
                "unique_id": "curing_container:jar_1",
                "data": {
                    CONF_CONTAINER_NAME: "Jar 1",
                    CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_req",
                },
            },
        ],
    )
    entry.add_to_hass(hass)

    sibling = make_growbox_entry(
        name="Repair Sibling",
        temp_sensors=("sensor.t_sib",),
        humidity_sensors=("sensor.h_sib",),
        subentries_data=[
            {
                "subentry_id": "sub_room_sib",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Shared Repair Room",
                "unique_id": "lung_room:shared_repair_room",
                "data": {
                    CONF_ROOM_NAME: "Shared Repair Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.rt_req"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh_req"],
                    CONF_WINDOW_SENSORS: ["binary_sensor.old_win", "binary_sensor.keep_win"],
                },
            }
        ],
    )
    sibling.add_to_hass(hass)

    # 1) Cross-domain allowed domains & required vs optional unbind checks
    assert _resolve_allowed_domains(entry, "switch.old_hum_plug") == [
        "humidifier",
        "switch",
        "fan",
    ]
    assert _resolve_allowed_domains(entry, "unknown.unreferenced") == ["unknown"]
    assert _can_unbind_entity(entry, "sensor.t_req") is False
    assert _can_unbind_entity(entry, "sensor.rt_req") is False
    assert _can_unbind_entity(entry, "switch.irr_req") is False
    assert _can_unbind_entity(entry, "sensor.vwc_req") is False
    assert _can_unbind_entity(entry, "sensor.jar_req") is False
    assert _can_unbind_entity(entry, "switch.old_hum_plug") is True
    assert _can_unbind_entity(entry, "sensor.old_ir_leaf") is True
    assert _can_unbind_entity(entry, "binary_sensor.old_win") is True

    # Cross-domain rebind: switch.old_hum_plug -> humidifier.new_smart_hum
    f_cross = RebindMissingEntityRepairFlow(
        {"entry_id": entry.entry_id, "missing_entity_id": "switch.old_hum_plug"}
    )
    f_cross.hass = hass
    form_cross = await f_cross.async_step_init()
    assert form_cross.get("type") is FlowResultType.FORM
    err_cross = await f_cross.async_step_init({})
    assert err_cross.get("type") is FlowResultType.FORM
    assert err_cross.get("errors") == {CONF_REPLACEMENT_ENTITY: "replacement_or_remove_required"}
    done_cross = await f_cross.async_step_init(
        {CONF_REPLACEMENT_ENTITY: "humidifier.new_smart_hum"}
    )
    assert done_cross.get("type") is FlowResultType.CREATE_ENTRY
    assert get_role_control(entry.data, ActuatorRole.HUMIDIFIER) == "humidifier.new_smart_hum"

    # Optional entity unbind (options + shared Lung Room sibling subentry!)
    f_unbind_opt = RebindMissingEntityRepairFlow(
        {"entry_id": entry.entry_id, "missing_entity_id": "sensor.old_ir_leaf"}
    )
    f_unbind_opt.hass = hass
    res_unbind = await f_unbind_opt.async_step_init({CONF_REMOVE_ENTITY: True})
    assert res_unbind.get("type") is FlowResultType.CREATE_ENTRY
    assert CONF_IR_LEAF_TEMP_SENSOR not in entry.options

    f_unbind_win = RebindMissingEntityRepairFlow(
        {"entry_id": entry.entry_id, "missing_entity_id": "binary_sensor.old_win"}
    )
    f_unbind_win.hass = hass
    res_win = await f_unbind_win.async_step_init({CONF_REMOVE_ENTITY: True})
    assert res_win.get("type") is FlowResultType.CREATE_ENTRY
    assert CONF_WINDOW_SENSORS not in entry.subentries["sub_room"].data
    assert sibling.subentries["sub_room_sib"].data[CONF_WINDOW_SENSORS] == [
        "binary_sensor.keep_win"
    ]

    f_req = RebindMissingEntityRepairFlow(
        {"entry_id": entry.entry_id, "missing_entity_id": "sensor.t_req"}
    )
    f_req.hass = hass
    req_form = await f_req.async_step_init()
    req_schema = req_form.get("data_schema")
    assert req_schema is not None
    assert CONF_REMOVE_ENTITY not in {k.schema for k in req_schema.schema}

    # 2) AcInfinityConflictRepairFlow: entry_not_found abort & HomeAssistantError form error
    f_uis_missing = AcInfinityConflictRepairFlow(
        {"entry_id": "missing_entry_id", "mode_entity_id": "select.uis_mode"}
    )
    f_uis_missing.hass = hass
    uis_missing_res = await f_uis_missing.async_step_init()
    assert uis_missing_res.get("type") is FlowResultType.ABORT
    assert uis_missing_res.get("reason") == "entry_not_found"

    async def _fail_select(_call: ServiceCall) -> None:
        raise HomeAssistantError("controller offline")

    hass.services.async_register("select", "select_option", _fail_select)
    f_uis_err = AcInfinityConflictRepairFlow(
        {"entry_id": entry.entry_id, "mode_entity_id": "select.uis_mode"}
    )
    f_uis_err.hass = hass
    uis_res = await f_uis_err.async_step_init({})
    assert uis_res.get("type") is FlowResultType.FORM
    assert uis_res.get("errors") == {"base": "mode_switch_failed"}

    # 3) IrrigationLockoutRepairFlow: placeholders on form + direct store clear when unloaded!
    store = KrautControlStore(hass, entry.entry_id)
    st = await store.async_load()
    st.irrigation_zones["sub_irr"] = IrrigationZonePersistentState(
        daily_runtime_seconds=90.0,
        locked_status=IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE,
    )
    await store.async_save(st)

    f_lock = IrrigationLockoutRepairFlow(
        {
            "entry_id": entry.entry_id,
            "zone_id": "sub_irr",
            "zone": "Bed 1",
            "reason": t_or(
                "de",
                "repairs.lockout_reasons.locked_no_moisture_response",
                "locked_no_moisture_response",
            ),
        }
    )
    f_lock.hass = hass
    lock_form = await f_lock.async_step_init()
    assert lock_form.get("description_placeholders") == {
        "zone": "Bed 1",
        "reason": "kein Bodenfeuchte-Anstieg nach Bewässerung",
    }
    lock_done = await f_lock.async_step_init({})
    assert lock_done.get("type") is FlowResultType.CREATE_ENTRY
    reloaded = await store.async_load()
    assert reloaded.irrigation_zones["sub_irr"].locked_status is None
    assert reloaded.irrigation_zones["sub_irr"].daily_runtime_seconds == 90.0
    assert (
        t_or("en", "repairs.lockout_reasons.unknown_reason", "unknown_reason") == "unknown_reason"
    )


async def test_repair_flows_validation_uis_errors_and_unloaded_lockout_reset(
    hass: HomeAssistant,
) -> None:
    """Verify repair domain validation, UIS conflict error handling, and unloaded lockout reset."""
    # 1) _resolve_allowed_domains ignores unknown keys without KeyError
    unknown_key_entry = make_growbox_entry(
        name="Unknown Key Tent",
        temp_sensors=("sensor.shared_x",),
        humidity_sensors=("sensor.h_u",),
        extra_data={"custom_extra_field": "sensor.shared_x"},
        options={CONF_LEAK_SENSOR: "binary_sensor.u_leak"},
        subentries_data=[
            {
                "subentry_id": "sub_lr_a",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Shared Guard Room",
                "unique_id": "lung_room:shared_guard_room",
                "data": {
                    CONF_ROOM_NAME: "Shared Guard Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.rt_shared", "sensor.rt_backup"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh_shared"],
                },
            },
            {
                "subentry_id": "sub_irr_u",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Unloaded Zone",
                "unique_id": "irrigation_zone:unloaded_zone",
                "data": {
                    CONF_ZONE_NAME: "Unloaded Zone",
                    CONF_IRRIGATION_ACTUATOR: "switch.u_pump",
                    CONF_RESERVOIR_EMPTY_SENSOR: "binary_sensor.u_empty",
                },
            },
        ],
    )
    unknown_key_entry.add_to_hass(hass)
    sibling_guard = make_growbox_entry(
        name="Sibling Guard Tent",
        temp_sensors=("sensor.t_s",),
        humidity_sensors=("sensor.h_s",),
        subentries_data=[
            {
                "subentry_id": "sub_lr_b",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Shared Guard Room",
                "unique_id": "lung_room:shared_guard_room",
                "data": {
                    CONF_ROOM_NAME: "Shared Guard Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.rt_shared"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh_shared"],
                },
            }
        ],
    )
    sibling_guard.add_to_hass(hass)

    assert _resolve_allowed_domains(unknown_key_entry, "sensor.shared_x") == ["sensor"]
    # Sibling only has sensor.rt_shared -> cannot unbind even though primary has two temp sensors!
    assert _can_unbind_entity(unknown_key_entry, "sensor.rt_shared", hass=hass) is False

    # Reject invalid/wrong-domain/self replacements; valid rebind clears sibling issue too
    issue_reg = ir.async_get(hass)
    sib_issue_id = f"{ISSUE_MISSING_ENTITY_PREFIX}{sibling_guard.entry_id}_sensor.rt_shared"
    ir.async_create_issue(
        hass,
        DOMAIN,
        sib_issue_id,
        is_fixable=True,
        severity=ir.IssueSeverity.WARNING,
        translation_key="missing_source_entity",
        translation_placeholders={"growbox": "Sibling Guard Tent", "entity_id": "sensor.rt_shared"},
    )
    rebind_flow = RebindMissingEntityRepairFlow(
        {"entry_id": unknown_key_entry.entry_id, "missing_entity_id": "sensor.rt_shared"}
    )
    rebind_flow.hass = hass
    bad_dom = await rebind_flow.async_step_init({CONF_REPLACEMENT_ENTITY: "light.wrong"})
    assert bad_dom.get("type") is FlowResultType.FORM
    assert bad_dom.get("errors") == {CONF_REPLACEMENT_ENTITY: "invalid_replacement_entity"}
    bad_self = await rebind_flow.async_step_init({CONF_REPLACEMENT_ENTITY: "sensor.rt_shared"})
    assert bad_self.get("type") is FlowResultType.FORM
    assert bad_self.get("errors") == {CONF_REPLACEMENT_ENTITY: "invalid_replacement_entity"}
    bad_fmt = await rebind_flow.async_step_init({CONF_REPLACEMENT_ENTITY: "not_valid"})
    assert bad_fmt.get("type") is FlowResultType.FORM
    assert bad_fmt.get("errors") == {CONF_REPLACEMENT_ENTITY: "invalid_replacement_entity"}
    ok_rebind = await rebind_flow.async_step_init({CONF_REPLACEMENT_ENTITY: "sensor.rt_new"})
    assert ok_rebind.get("type") is FlowResultType.CREATE_ENTRY
    assert issue_reg.async_get_issue(DOMAIN, sib_issue_id) is None

    # 2) AcInfinityConflictRepairFlow handles missing entity/service & TimeoutError
    f_no_mode = AcInfinityConflictRepairFlow({"entry_id": unknown_key_entry.entry_id})
    f_no_mode.hass = hass
    res_no_mode = await f_no_mode.async_step_init({})
    assert res_no_mode.get("type") is FlowResultType.FORM
    assert res_no_mode.get("errors") == {"base": "mode_switch_failed"}

    f_no_srv = AcInfinityConflictRepairFlow(
        {"entry_id": unknown_key_entry.entry_id, "mode_entity_id": "select.uis_m"}
    )
    f_no_srv.hass = hass
    res_no_srv = await f_no_srv.async_step_init({})
    assert res_no_srv.get("type") is FlowResultType.FORM
    assert res_no_srv.get("errors") == {"base": "mode_switch_failed"}

    async def _timeout_select(_call: ServiceCall) -> None:
        raise TimeoutError("controller timeout")

    hass.services.async_register("select", "select_option", _timeout_select)
    res_timeout = await f_no_srv.async_step_init({})
    assert res_timeout.get("type") is FlowResultType.FORM
    assert res_timeout.get("errors") == {"base": "mode_switch_failed"}

    # 3) Unloaded IrrigationLockoutRepairFlow blocks active hazards & resets daily cap
    u_store = KrautControlStore(hass, unknown_key_entry.entry_id)
    u_state = await u_store.async_load()
    u_state.irrigation_zones["sub_irr_u"] = IrrigationZonePersistentState(
        daily_runtime_seconds=120.0,
        locked_status=IrrigationZoneStatus.LOCKED_LEAK,
    )
    await u_store.async_save(u_state)
    hass.states.async_set("binary_sensor.u_leak", "on")
    f_u_lock = IrrigationLockoutRepairFlow(
        {"entry_id": unknown_key_entry.entry_id, "zone_id": "sub_irr_u"}
    )
    f_u_lock.hass = hass
    res_leak = await f_u_lock.async_step_init({})
    assert res_leak.get("type") is FlowResultType.FORM
    assert res_leak.get("errors") == {"base": "lockout_condition_active"}

    u_state.irrigation_zones["sub_irr_u"] = IrrigationZonePersistentState(
        daily_runtime_seconds=120.0,
        locked_status=IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR,
    )
    await u_store.async_save(u_state)
    hass.states.async_set("binary_sensor.u_leak", "off")
    hass.states.async_set("binary_sensor.u_empty", "on")
    res_empty = await f_u_lock.async_step_init({})
    assert res_empty.get("type") is FlowResultType.FORM
    assert res_empty.get("errors") == {"base": "lockout_condition_active"}

    # Daily-cap lockout resets daily_runtime_seconds to 0.0 even when unloaded
    u_state.irrigation_zones["sub_irr_u"] = IrrigationZonePersistentState(
        daily_runtime_seconds=180.0,
        locked_status=IrrigationZoneStatus.LOCKED_DAILY_CAP,
    )
    await u_store.async_save(u_state)
    hass.states.async_set("binary_sensor.u_empty", "off")
    res_cap = await f_u_lock.async_step_init({})
    assert res_cap.get("type") is FlowResultType.CREATE_ENTRY
    reloaded_u = await u_store.async_load()
    assert reloaded_u.irrigation_zones["sub_irr_u"].locked_status is None
    assert reloaded_u.irrigation_zones["sub_irr_u"].daily_runtime_seconds == 0.0


async def test_loaded_uis_switched_repair_diagnostics_health_and_drying_condition(
    hass: HomeAssistant,
) -> None:
    """Verify switched UIS conflict repair, diagnostics redaction, health, and drying condition."""
    issue_reg = ir.async_get(hass)

    # Loaded tent setup for lockout repairs, diagnostics redaction, and health reporting
    hass.states.async_set("binary_sensor.leak", "off")
    hass.states.async_set("valve.zone_1", "closed", {"supported_features": 0})
    hass.states.async_set("sensor.vwc", "45.0")
    tent = await create_tent(hass, "Repair Tent")
    irr_init = await hass.config_entries.subentries.async_init(
        (tent.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    irr_cfg = await hass.config_entries.subentries.async_configure(
        str(irr_init.get("flow_id")),
        {
            CONF_ZONE_NAME: "Zone 1",
            CONF_IRRIGATION_ACTUATOR: "valve.zone_1",
            CONF_SUBSTRATE_TYPE: "coco_rockwool",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
            CONF_SOIL_MOISTURE_SENSOR: "sensor.vwc",
            SECTION_IRRIGATION_SCHEDULE: {
                CONF_INTERVAL_HOURS: 24,
                CONF_PULSE_SECONDS: 12,
                CONF_MAX_PULSE_WATCHDOG_SECONDS: 45,
                CONF_DAILY_MAX_SECONDS: 180,
            },
        },
    )
    assert irr_cfg.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    coord = tent.runtime_data.coordinator
    expire_startup_grace(tent.runtime_data)
    await coord.async_refresh()

    # SwitchedPowerAdapter wrapping AcInfinityUisAdapter creates UIS conflict repair
    hass.states.async_set("switch.led_relay", "on")
    hass.states.async_set("number.led_uis", "6", {"min": 0, "max": 10})
    hass.states.async_set("select.led_mode", "Auto", {"options": ["Off", "On", "Auto"]})
    inner_uis = AcInfinityUisAdapter(
        hass,
        actuator_id="number.led_uis",
        role=ActuatorRole.GROW_LIGHT,
        speed_number_entity_id="number.led_uis",
        mode_select_entity_id="select.led_mode",
    )
    coord.adapters["number.led_uis"] = SwitchedPowerAdapter(
        hass,
        actuator_id="number.led_uis",
        role=ActuatorRole.GROW_LIGHT,
        power_switch_entity_id="switch.led_relay",
        control_adapter=inner_uis,
        override_tracker=coord.override_tracker,
    )
    sync_coordinator_repairs(coord, coord.data)
    uis_dim_issue = f"{ISSUE_UIS_CONFLICT_PREFIX}{tent.entry_id}_number.led_uis"
    assert issue_reg.async_get_issue(DOMAIN, uis_dim_issue) is not None

    # Loaded lockout repair path + system_health P0 lockout reporting
    hass.states.async_set("binary_sensor.leak", "on")
    await coord.async_refresh()
    irr_sub = coord.irrigation_zone_subentries[0]
    f_loaded_lock = IrrigationLockoutRepairFlow(
        {"entry_id": tent.entry_id, "zone_id": irr_sub.subentry_id}
    )
    f_loaded_lock.hass = hass
    res_loaded_blocked = await f_loaded_lock.async_step_init({})
    assert res_loaded_blocked.get("type") is FlowResultType.FORM
    assert res_loaded_blocked.get("errors") == {"base": "lockout_condition_active"}

    health = await system_health_info(hass)
    assert "Repair Tent (emergency_leak_lockout)" in health["active_safety_lockouts"]

    # diagnostics redacts export_path, notes, and journal text inside runtime
    now_utc = datetime.now(tz=UTC)
    coord.stored_state.current_run_journal.append(
        RunJournalEntry(
            entry_id="j1",
            timestamp_utc=now_utc,
            run_day=5,
            phase="early_flower",
            phase_day=5,
            tags=("note",),
            content="Secret private grower note",
        )
    )
    coord.stored_state.append_archived_run(
        LastRunSummary(
            finished_at=now_utc,
            total_days=60,
            flower_days=40,
            total_energy_kwh=95.0,
            notes="Private harvest comment",
            export_path="/Users/secret/config/kraut_control_exports/report.md",
        )
    )
    diag = await async_get_config_entry_diagnostics(hass, tent)
    rt_state = diag["runtime"]["stored_state"]
    assert rt_state["current_run_journal"][0]["content"] == REDACTED
    assert rt_state["run_history"][0]["notes"] == REDACTED
    assert rt_state["run_history"][0]["export_path"] == REDACTED
    assert _convert({"vals": frozenset({"b", "a"}), "nan": float("nan")}, set()) == {
        "vals": ["a", "b"],
        "nan": None,
    }

    # DryingEquilibriumCondition live evaluation via async_cond_from_config
    dev_reg = dr.async_get(hass)
    tent_dev = dev_reg.async_get_device_by_identifier((DOMAIN, tent.entry_id), tent.entry_id)
    assert tent_dev is not None
    dry_cond = await async_cond_from_config(
        hass,
        {
            "condition": f"{DOMAIN}.drying_equilibrium_ready",
            "target": {"device_id": tent_dev.id},
            "options": {"behavior": "any"},
        },
    )
    assert dry_cond(hass) is False
    hass.states.async_set("binary_sensor.repair_tent_drying_equilibrium_reached", "on")
    assert dry_cond(hass) is True


async def test_repair_flow_rebinds_and_unbinds_multi_camera_entries(
    hass: HomeAssistant,
) -> None:
    """Missing camera inside tent_cameras can be rebound or cleanly removed via Repairs."""
    tent = await create_tent(hass, "Cam Repair Tent")
    hass.config_entries.async_update_entry(
        tent,
        options={
            **tent.options,
            CONF_TENT_CAMERAS: [
                {"entity_id": "camera.prim", "label": "Primary"},
                {"entity_id": "image.sec", "label": "Secondary"},
            ],
        },
    )
    refs = collect_referenced_sensor_entities(tent)
    assert {"camera.prim", "image.sec"} <= refs
    assert CONF_TENT_CAMERAS in _matching_keys_in_mapping(tent.options, "image.sec")
    assert CONF_TENT_CAMERAS not in _matching_keys_in_mapping(tent.options, "camera.other")
    assert _resolve_allowed_domains(tent, "image.sec") == ["camera", "image"]

    opts_copy: dict[str, object] = dict(tent.options)
    assert _mutate_entity_in_mapping(opts_copy, "image.sec", "camera.sec_new") is True
    assert opts_copy[CONF_TENT_CAMERAS] == [
        {"entity_id": "camera.prim", "label": "Primary"},
        {"entity_id": "camera.sec_new", "label": "Secondary"},
    ]
    # Replacing a camera onto an already-present camera deduplicates cleanly.
    dup_opts: dict[str, object] = {
        CONF_TENT_CAMERAS: [
            "bad_item",
            {"entity_id": ""},
            {"entity_id": "camera.prim", "label": "Primary"},
            {"entity_id": "image.sec", "label": "Secondary"},
        ],
    }
    assert _mutate_entity_in_mapping(dup_opts, "image.sec", "camera.prim") is True
    assert dup_opts[CONF_TENT_CAMERAS] == [{"entity_id": "camera.prim", "label": "Primary"}]

    # Removing primary camera leaves secondary; removing the last camera clears CONF_TENT_CAMERAS.
    assert _mutate_entity_in_mapping(opts_copy, "camera.prim", None) is True
    assert opts_copy[CONF_TENT_CAMERAS] == [{"entity_id": "camera.sec_new", "label": "Secondary"}]
    assert _mutate_entity_in_mapping(opts_copy, "camera.sec_new", None) is True
    assert CONF_TENT_CAMERAS not in opts_copy


async def test_ac_infinity_repair_guards_flowering_dark_light_and_diagnostics_redacts_body_paths(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Repair flow never switches a GROW_LIGHT UIS port to On in flowering dark; diagnostics redacts body & paths."""
    # 02:00 UTC is inside the 12/12 flowering dark period (default lights_on=06:00).
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T02:00:00+00:00")
    hass.states.async_set("sensor.dk_t", "21.0")
    hass.states.async_set("sensor.dk_h", "50.0")
    hass.states.async_set("number.dk_light_lvl", "0", {"min": 0, "max": 10, "step": 1})
    hass.states.async_set(
        "select.dk_light_mode", "Auto", {"options": ["Off", "On", "Auto", "Schedule"]}
    )
    hass.states.async_set("number.dk_fan_lvl", "3", {"min": 0, "max": 10, "step": 1})
    hass.states.async_set("select.dk_fan_mode", "VPD", {"options": ["Off", "On", "Auto", "VPD"]})

    entry = make_growbox_entry(
        name="Dark UIS Tent",
        temp_sensors=("sensor.dk_t",),
        humidity_sensors=("sensor.dk_h",),
        grow_light="number.dk_light_lvl",
        grow_light_mode_select="select.dk_light_mode",
        exhaust_fan="number.dk_fan_lvl",
        initial_phase="early_flower",
        operating_mode="autopilot",
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)

    select_calls: list[dict[str, object]] = []

    async def _rec_select(call: ServiceCall) -> None:
        select_calls.append(dict(call.data))
        hass.states.async_set(
            call.data["entity_id"],
            call.data["option"],
            require_state(hass, call.data["entity_id"]).attributes,
        )

    hass.services.async_register("select", "select_option", _rec_select)
    hass.services.async_register("number", "set_value", AsyncMock())

    coord = entry.runtime_data.coordinator
    expire_startup_grace(entry.runtime_data)
    coord.adapters["number.dk_fan_lvl"] = AcInfinityUisAdapter(
        hass,
        actuator_id="number.dk_fan_lvl",
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.dk_fan_lvl",
        mode_select_entity_id="select.dk_fan_mode",
    )
    await coord.async_refresh()
    sync_coordinator_repairs(coord, coord.data)

    issue_reg = ir.async_get(hass)
    light_issue = issue_reg.async_get_issue(
        DOMAIN, f"{ISSUE_UIS_CONFLICT_PREFIX}{entry.entry_id}_number.dk_light_lvl"
    )
    assert light_issue is not None
    assert light_issue.data is not None
    assert light_issue.data["role"] == ActuatorRole.GROW_LIGHT.value

    # Case A: GROW_LIGHT with "Off" available switches safely to "Off" (never "On"!).
    flow_off = AcInfinityConflictRepairFlow(dict(light_issue.data))
    flow_off.hass = hass
    res_off = await flow_off.async_step_init({})
    assert res_off.get("type") is FlowResultType.CREATE_ENTRY
    assert select_calls[-1] == {"entity_id": "select.dk_light_mode", "option": "Off"}

    # Case B: GROW_LIGHT without an "Off" option refuses takeover during flowering dark period.
    hass.states.async_set("select.dk_light_mode", "Auto", {"options": ["On", "Auto"]})
    calls_before = len(select_calls)
    # Also test live adapter role lookup even when legacy issue data omits "role".
    flow_block = AcInfinityConflictRepairFlow(
        {"entry_id": entry.entry_id, "mode_entity_id": "select.dk_light_mode"}
    )
    flow_block.hass = hass
    res_block = await flow_block.async_step_init({})
    assert res_block.get("type") is FlowResultType.FORM
    assert res_block.get("errors") == {"base": "dark_period_light_blocked"}
    assert len(select_calls) == calls_before

    # Case C: Non-GROW_LIGHT UIS port (EXHAUST_FAN) still switches to "On" during flowering dark.
    flow_fan = AcInfinityConflictRepairFlow(
        {
            "entry_id": entry.entry_id,
            "mode_entity_id": "select.dk_fan_mode",
            "role": ActuatorRole.EXHAUST_FAN.value,
        }
    )
    flow_fan.hass = hass
    res_fan = await flow_fan.async_step_init({})
    assert res_fan.get("type") is FlowResultType.CREATE_ENTRY
    assert select_calls[-1] == {"entity_id": "select.dk_fan_mode", "option": "On"}

    # Case D: Unloaded entry fails closed for GROW_LIGHT via stored binding lookup.
    with monkeypatch.context() as mp:
        mp.setattr(entry, "runtime_data", None)
        flow_unloaded = AcInfinityConflictRepairFlow(
            {"entry_id": entry.entry_id, "mode_entity_id": "select.dk_light_mode"}
        )
        flow_unloaded.hass = hass
        res_unloaded = await flow_unloaded.async_step_init({})
        assert res_unloaded.get("type") is FlowResultType.FORM
        assert res_unloaded.get("errors") == {"base": "dark_period_light_blocked"}

    # Diagnostics redacts journal body, snapshot/timelapse paths, and user run metadata;
    # obsolete camera_stream_url key is removed from TO_REDACT.
    assert "camera_stream_url" not in TO_REDACT
    now_utc = datetime(2026, 6, 15, 2, 0, tzinfo=UTC)
    coord.stored_state.current_run_metadata = RunMetadata(
        run_name="Secret Grow Name",
        cultivar="Secret Cultivar",
        breeder="Secret Breeder",
        substrate_note="Custom living soil recipe",
    )
    coord.stored_state.current_run_journal.append(
        RunJournalEntry(
            entry_id="j_body",
            timestamp_utc=now_utc,
            run_day=3,
            phase="early_flower",
            phase_day=3,
            tags=("note", "custom-secret-tag"),
            title="Short summary",
            content="Long private grower diary and AI output",
            ai_metadata=AiJournalMetadata(
                ai_task_entity="ai_task.grow_advisor",
                language="en",
                focus="Private grower question about purple leaf petioles",
            ),
            media=(
                JournalMedia(
                    file_path="snapshots/tent/run_001/private.jpg",
                    captured_at=now_utc,
                ),
            ),
        )
    )
    coord.stored_state.append_archived_run(
        LastRunSummary(
            finished_at=now_utc,
            total_days=60,
            flower_days=40,
            total_energy_kwh=90.0,
            metadata=RunMetadata(run_name="Archived Private Run"),
            timelapse_paths=(("camera.top", "snapshots/tent/run_000/timelapse.gif"),),
        )
    )
    diag = await async_get_config_entry_diagnostics(hass, entry)
    rt_state = diag["runtime"]["stored_state"]
    assert rt_state["current_run_metadata"]["run_name"] == REDACTED
    assert rt_state["current_run_metadata"]["cultivar"] == REDACTED
    assert rt_state["current_run_metadata"]["breeder"] == REDACTED
    assert rt_state["current_run_metadata"]["substrate_note"] == REDACTED
    j_dump = rt_state["current_run_journal"][0]
    assert j_dump["title"] == REDACTED
    assert j_dump["content"] == REDACTED
    assert j_dump["tags"] == REDACTED
    assert j_dump["ai_metadata"]["focus"] == REDACTED
    assert j_dump["ai_metadata"]["source"] == "ai"
    assert j_dump["media"][0]["file_path"] == REDACTED
    assert "current_run_snapshots" not in rt_state
    arch_dump = rt_state["run_history"][0]
    assert arch_dump["metadata"]["run_name"] == REDACTED
    assert "timelapse_path" not in arch_dump
    assert arch_dump["timelapse_paths"] == REDACTED


async def test_optional_auxiliary_entities_do_not_trigger_growbox_device_fault(
    hass: HomeAssistant,
) -> None:
    """Offline cameras, weather, or curing jars do not raise growbox device_fault; critical sensors do."""
    hass.states.async_set("sensor.aux_t", "24.0")
    hass.states.async_set("sensor.aux_h", "55.0")
    hass.states.async_set("binary_sensor.aux_leak", "off")
    hass.states.async_set("camera.aux_cam", STATE_UNAVAILABLE)
    hass.states.async_set("image.aux_img", STATE_UNAVAILABLE)
    hass.states.async_set("weather.aux_home", STATE_UNAVAILABLE)
    hass.states.async_set("sensor.aux_outdoor_rh", STATE_UNAVAILABLE)
    hass.states.async_set("sensor.aux_jar_rh", STATE_UNAVAILABLE)
    hass.states.async_set("sensor.aux_jar_t", STATE_UNAVAILABLE)

    jar_sub = ConfigSubentryData(
        data={
            CONF_CONTAINER_NAME: "BLE Jar",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.aux_jar_rh",
            CONF_CONTAINER_TEMP_SENSOR: "sensor.aux_jar_t",
        },
        subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
        title="BLE Jar",
        unique_id="aux_jar_uid",
    )
    entry = make_growbox_entry(
        name="Aux Fault Tent",
        temp_sensors=("sensor.aux_t",),
        humidity_sensors=("sensor.aux_h",),
        operating_mode="advisor",
        options={
            CONF_LEAK_SENSOR: "binary_sensor.aux_leak",
            CONF_OUTDOOR_WEATHER_ENTITY: "weather.aux_home",
            CONF_OUTDOOR_HUMIDITY_SENSOR: "sensor.aux_outdoor_rh",
            CONF_TENT_CAMERAS: [
                {"entity_id": "camera.aux_cam"},
                {"entity_id": "image.aux_img"},
            ],
        },
        subentries_data=(jar_sub,),
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    expire_startup_grace(entry.runtime_data)
    coord = entry.runtime_data.coordinator
    await coord.async_refresh()

    # Optional auxiliary entities are still tracked for missing-entity repairs via SSOT
    all_refs = collect_referenced_sensor_entities(entry)
    assert {
        "camera.aux_cam",
        "image.aux_img",
        "weather.aux_home",
        "sensor.aux_outdoor_rh",
        "sensor.aux_jar_rh",
        "sensor.aux_jar_t",
    } <= all_refs

    # But their unavailability does NOT raise growbox-level device_fault sensor_unavailable
    assert "sensor_unavailable" not in coord.data.device_fault_reasons
    assert coord.data.device_fault_entities == ()

    # Conversely, an unavailable control-critical leak sensor DOES trigger sensor_unavailable
    hass.states.async_set("binary_sensor.aux_leak", STATE_UNAVAILABLE)
    await coord.async_refresh()
    assert "sensor_unavailable" in coord.data.device_fault_reasons
    assert "binary_sensor.aux_leak" in coord.data.device_fault_entities


async def test_rebind_repair_cleans_orphaned_device_bindings_camera_cadence_and_checks_irrigation_dups(
    hass: HomeAssistant,
) -> None:
    """Verify device_binding subentry cleanup, camera cadence reset, and irrigation duplicate rejection."""
    hass.states.async_set("sensor.rb_t", "24.0")
    hass.states.async_set("sensor.rb_h", "55.0")
    hass.states.async_set("switch.rb_pump1", "off")
    hass.states.async_set("switch.rb_plug_a", "on")
    hass.states.async_set("fan.rb_circ_b", "on")
    hass.states.async_set("select.rb_mode_c", "On")
    hass.states.async_set("fan.rb_circ_c", "on")
    # Missing entities: fan.rb_circ_a, switch.rb_plug_b, switch.rb_plug_c, camera.rb_last, switch.rb_pump2_gone

    bind_a = ConfigSubentryData(
        data={
            CONF_BINDING_CONTROL_ENTITY: "fan.rb_circ_a",
            CONF_BINDING_POWER_SWITCH: "switch.rb_plug_a",
        },
        subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
        title="Bind A",
        unique_id="bind_a",
    )
    bind_b = ConfigSubentryData(
        data={
            CONF_BINDING_CONTROL_ENTITY: "fan.rb_circ_b",
            CONF_BINDING_POWER_SWITCH: "switch.rb_plug_b",
        },
        subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
        title="Bind B",
        unique_id="bind_b",
    )
    bind_c = ConfigSubentryData(
        data={
            CONF_BINDING_CONTROL_ENTITY: "fan.rb_circ_c",
            CONF_BINDING_MODE_SELECT: "select.rb_mode_c",
            CONF_BINDING_POWER_SENSOR: "sensor.rb_watt_c_gone",
        },
        subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
        title="Bind C",
        unique_id="bind_c",
    )
    irr_z1 = ConfigSubentryData(
        data={CONF_ZONE_NAME: "Zone 1", CONF_IRRIGATION_ACTUATOR: "switch.rb_pump1"},
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Zone 1",
        unique_id="rb_z1",
    )
    irr_z2 = ConfigSubentryData(
        data={CONF_ZONE_NAME: "Zone 2", CONF_IRRIGATION_ACTUATOR: "switch.rb_pump2_gone"},
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Zone 2",
        unique_id="rb_z2",
    )
    entry = make_growbox_entry(
        name="Rebind Consistency Tent",
        temp_sensors=("sensor.rb_t",),
        humidity_sensors=("sensor.rb_h",),
        circulation_fans=("fan.rb_circ_a", "fan.rb_circ_b", "fan.rb_circ_c"),
        operating_mode="advisor",
        options={
            CONF_TENT_CAMERAS: [{"entity_id": "camera.rb_last"}],
            CONF_CAMERA_SNAPSHOTS_PER_DAY: 2,
        },
        subentries_data=(bind_a, bind_b, bind_c, irr_z1, irr_z2),
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    async def _run_repair(missing_eid: str, payload: Mapping[str, object]) -> RepairsFlowResult:
        flow = await async_create_fix_flow(
            hass,
            f"{ISSUE_MISSING_ENTITY_PREFIX}{entry.entry_id}_{missing_eid}",
            {"entry_id": entry.entry_id, "missing_entity_id": missing_eid},
        )
        assert isinstance(flow, RebindMissingEntityRepairFlow)
        flow.hass = hass
        return await flow.async_step_init(payload)

    # 1) Unbinding optional tent actuator fan.rb_circ_a removes orphaned device_binding Bind A
    res_a = await _run_repair("fan.rb_circ_a", {CONF_REMOVE_ENTITY: True})
    assert res_a["type"] is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert not any(sub.title == "Bind A" for sub in entry.subentries.values())

    # 2) Unbinding last aux slot switch.rb_plug_b removes now-empty device_binding Bind B
    res_b = await _run_repair("switch.rb_plug_b", {CONF_REMOVE_ENTITY: True})
    assert res_b["type"] is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert not any(sub.title == "Bind B" for sub in entry.subentries.values())

    # 3) Unbinding one of two aux slots on Bind C preserves Bind C with its remaining mode_select
    res_c = await _run_repair("sensor.rb_watt_c_gone", {CONF_REMOVE_ENTITY: True})
    assert res_c["type"] is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    surviving_c = next((s for s in entry.subentries.values() if s.title == "Bind C"), None)
    assert surviving_c is not None
    assert surviving_c.data.get(CONF_BINDING_MODE_SELECT) == "select.rb_mode_c"
    assert CONF_BINDING_POWER_SENSOR not in surviving_c.data

    # 4) Unbinding last camera resets CONF_CAMERA_SNAPSHOTS_PER_DAY to 0
    res_cam = await _run_repair("camera.rb_last", {CONF_REMOVE_ENTITY: True})
    assert res_cam["type"] is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert CONF_TENT_CAMERAS not in entry.options
    assert entry.options[CONF_CAMERA_SNAPSHOTS_PER_DAY] == 0

    # 5) Rebinding Zone 2's missing irrigation actuator to Zone 1's active actuator is rejected
    res_dup = await _run_repair(
        "switch.rb_pump2_gone",
        {CONF_REPLACEMENT_ENTITY: "switch.rb_pump1"},
    )
    assert res_dup["type"] is FlowResultType.FORM
    assert res_dup["errors"] == {CONF_REPLACEMENT_ENTITY: "actuator_already_assigned"}


async def test_system_health_localized_none_label_en_and_de(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify system_health_info localizes empty lockout/degraded labels ('none' vs 'Keine')."""
    await create_tent(hass, "Health Locale Tent")

    monkeypatch.setattr(hass.config, "language", "en")
    health_en = await system_health_info(hass)
    assert health_en["active_safety_lockouts"] == "none"
    assert health_en["degraded_sensor_zones"] == "none"

    monkeypatch.setattr(hass.config, "language", "de")
    health_de = await system_health_info(hass)
    assert health_de["active_safety_lockouts"] == "Keine"
    assert health_de["degraded_sensor_zones"] == "Keine"


async def test_diagnostics_unloaded_unloading_and_json_safe_edge_types(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify diagnostics omits runtime when unloaded/unloading and serializes edge Python types."""
    unloaded = make_growbox_entry(
        name="Unloaded Diag Tent",
        temp_sensors=("sensor.ud_t",),
        humidity_sensors=("sensor.ud_h",),
        options={CONF_OUTDOOR_WEATHER_ENTITY: "weather.private_home"},
    )
    unloaded.add_to_hass(hass)
    diag_unloaded = await async_get_config_entry_diagnostics(hass, unloaded)
    assert diag_unloaded["entry"]["title"] == REDACTED
    assert diag_unloaded["entry"]["options"][CONF_OUTDOOR_WEATHER_ENTITY] == REDACTED
    assert "runtime" not in diag_unloaded

    loaded = await create_tent(hass, "Unloading Diag Tent")
    monkeypatch.setattr(loaded.runtime_data.coordinator, "_unloading", True)
    diag_unloading = await async_get_config_entry_diagnostics(hass, loaded)
    assert "runtime" not in diag_unloading

    cyclic: dict[str, object] = {}
    cyclic["self"] = cyclic
    opaque = object()
    assert _convert(
        {
            "path": PurePosixPath("/exports/report.md"),
            "raw": b"abcd",
            "cycle": cyclic,
            "opaque": opaque,
        },
        set(),
    ) == {
        "path": "/exports/report.md",
        "raw": "<bytes:4>",
        "cycle": {"self": "<cycle>"},
        "opaque": "<object>",
    }


async def test_power_fault_repairs_lifecycle_and_entry_prefix_disambiguation(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify power-fault repair creation/auto-resolution, primary-room gating, and prefix cleanup."""
    tent = await create_tent(hass, "Power Fault Tent", with_uis=True)
    coord = tent.runtime_data.coordinator
    expire_startup_grace(tent.runtime_data)
    await coord.async_refresh()

    fault_events = (
        SafetyEvent(
            code="grow_light_no_power",
            priority=PriorityTier.P2_EQUIPMENT_AND_FILTER_GUARD,
            message_key="grow_light_no_power",
            target_id=None,
        ),
        SafetyEvent(
            code="exhaust_fan_failure",
            priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
            message_key="exhaust_fan_failure",
            target_id="exhaust_fan:number.uis_speed",
        ),
    )
    fault_data = dataclasses.replace(
        coord.data,
        result=dataclasses.replace(coord.data.result, safety_events=fault_events),
        room_power_fault_entities=("humidifier.shared_room",),
    )

    issue_reg = ir.async_get(hass)
    light_pf_id = f"{ISSUE_ACTUATOR_POWER_FAULT_PREFIX}{tent.entry_id}_light.led"
    exhaust_pf_id = f"{ISSUE_ACTUATOR_POWER_FAULT_PREFIX}{tent.entry_id}_number.uis_speed"
    room_pf_id = f"{ISSUE_ACTUATOR_POWER_FAULT_PREFIX}{tent.entry_id}_humidifier.shared_room"

    # Secondary room entry emits growbox power faults but suppresses shared room duplicates.
    monkeypatch.setattr(coord._domain_arbiter, "is_primary_room_entry", lambda *_a: False)
    sync_coordinator_repairs(coord, fault_data)
    assert issue_reg.async_get_issue(DOMAIN, light_pf_id) is not None
    assert issue_reg.async_get_issue(DOMAIN, exhaust_pf_id) is not None
    assert issue_reg.async_get_issue(DOMAIN, room_pf_id) is None

    # Primary room entry emits the shared lung-room power fault issue as well.
    monkeypatch.setattr(coord._domain_arbiter, "is_primary_room_entry", lambda *_a: True)
    sync_coordinator_repairs(coord, fault_data)
    assert issue_reg.async_get_issue(DOMAIN, room_pf_id) is not None

    # Clearing faults auto-resolves all three power-fault repair issues.
    clean_data = dataclasses.replace(
        coord.data,
        result=dataclasses.replace(coord.data.result, safety_events=()),
        room_power_fault_entities=(),
    )
    sync_coordinator_repairs(coord, clean_data)
    assert issue_reg.async_get_issue(DOMAIN, light_pf_id) is None
    assert issue_reg.async_get_issue(DOMAIN, exhaust_pf_id) is None
    assert issue_reg.async_get_issue(DOMAIN, room_pf_id) is None

    # Deleting issues for "box" must not prune issues owned by "box_1" or fail on blank entry IDs.
    box_issue = f"{ISSUE_MISSING_ENTITY_PREFIX}box_sensor.a"
    box1_issue = f"{ISSUE_MISSING_ENTITY_PREFIX}box_1_sensor.a"
    ir.async_create_issue(
        hass,
        DOMAIN,
        box_issue,
        is_fixable=True,
        severity=ir.IssueSeverity.WARNING,
        translation_key="missing_source_entity",
        data={"entry_id": "box", "missing_entity_id": "sensor.a"},
    )
    ir.async_create_issue(
        hass,
        DOMAIN,
        box1_issue,
        is_fixable=True,
        severity=ir.IssueSeverity.WARNING,
        translation_key="missing_source_entity",
        data={"entry_id": "box_1", "missing_entity_id": "sensor.a"},
    )
    delete_entry_repair_issues(hass, "   ")
    assert issue_reg.async_get_issue(DOMAIN, box_issue) is not None
    assert issue_reg.async_get_issue(DOMAIN, box1_issue) is not None

    delete_entry_repair_issues(hass, "box")
    assert issue_reg.async_get_issue(DOMAIN, box_issue) is None
    assert issue_reg.async_get_issue(DOMAIN, box1_issue) is not None


async def test_rebind_sensor_placements_binding_aux_slots_and_subentry_dark_guard(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify placement migration, canonical binding slot domains, subentry dark guard, and lockout errors."""
    sub_bind = ConfigSubentryData(
        data={
            CONF_BINDING_CONTROL_ENTITY: "number.sub_light_lvl",
            CONF_BINDING_MODE_SELECT: "select.sub_light_mode",
        },
        subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
        title="Grow Light Binding",
        unique_id="sub_light_bind",
    )
    entry = make_growbox_entry(
        name="Placement & Binding Tent",
        temp_sensors=("sensor.p_t1", "sensor.p_t2"),
        humidity_sensors=("sensor.p_h1",),
        grow_light="number.sub_light_lvl",
        exhaust_fan="number.exh_ctrl",
        exhaust_mode_select="select.exh_mode",
        exhaust_power_switch="switch.exh_plug",
        exhaust_power_sensor="sensor.exh_w",
        options={
            CONF_SENSOR_PLACEMENTS: {
                "sensor.p_t1": "canopy",
                "sensor.p_t2": "intake",
            }
        },
        subentries_data=(sub_bind,),
    )
    entry.add_to_hass(hass)

    # 1) Canonical device_bindings auxiliary slots resolve exact allowed domains.
    assert _resolve_allowed_domains(entry, "select.exh_mode") == ["select"]
    assert _resolve_allowed_domains(entry, "switch.exh_plug") == ["switch"]
    assert _resolve_allowed_domains(entry, "sensor.exh_w") == ["sensor"]

    # 2) Rebinding migrates CONF_SENSOR_PLACEMENTS; unbinding prunes it cleanly.
    rebind_t1 = RebindMissingEntityRepairFlow(
        {"entry_id": entry.entry_id, "missing_entity_id": "sensor.p_t1"}
    )
    rebind_t1.hass = hass
    res_t1 = await rebind_t1.async_step_init({CONF_REPLACEMENT_ENTITY: "sensor.p_t1_new"})
    assert res_t1.get("type") is FlowResultType.CREATE_ENTRY
    assert entry.options[CONF_SENSOR_PLACEMENTS] == {
        "sensor.p_t1_new": "canopy",
        "sensor.p_t2": "intake",
    }

    unbind_t2 = RebindMissingEntityRepairFlow(
        {"entry_id": entry.entry_id, "missing_entity_id": "sensor.p_t2"}
    )
    unbind_t2.hass = hass
    res_t2 = await unbind_t2.async_step_init({CONF_REMOVE_ENTITY: True})
    assert res_t2.get("type") is FlowResultType.CREATE_ENTRY
    assert entry.options[CONF_SENSOR_PLACEMENTS] == {"sensor.p_t1_new": "canopy"}

    # Unbinding a canonical binding's control removes the binding record cleanly.
    unbind_exh = RebindMissingEntityRepairFlow(
        {"entry_id": entry.entry_id, "missing_entity_id": "number.exh_ctrl"}
    )
    unbind_exh.hass = hass
    res_exh = await unbind_exh.async_step_init({CONF_REMOVE_ENTITY: True})
    assert res_exh.get("type") is FlowResultType.CREATE_ENTRY
    assert get_role_control(entry.data, ActuatorRole.EXHAUST_FAN) is None

    # 3) Unloaded GROW_LIGHT mode select wired via device_binding subentry fails closed.
    hass.states.async_set("select.sub_light_mode", "Auto", {"options": ["On", "Auto"]})
    hass.services.async_register("select", "select_option", AsyncMock())
    sub_dark_flow = AcInfinityConflictRepairFlow(
        {"entry_id": entry.entry_id, "mode_entity_id": "select.sub_light_mode"}
    )
    sub_dark_flow.hass = hass
    res_sub_dark = await sub_dark_flow.async_step_init({})
    assert res_sub_dark.get("type") is FlowResultType.FORM
    assert res_sub_dark.get("errors") == {"base": "dark_period_light_blocked"}

    # 4) IrrigationLockoutRepairFlow aborts on non-irrigation zone_id and handles ServiceValidationError.
    bad_zone_flow = IrrigationLockoutRepairFlow(
        {"entry_id": entry.entry_id, "zone_id": "nonexistent_zone"}
    )
    bad_zone_flow.hass = hass
    res_bad_zone = await bad_zone_flow.async_step_init()
    assert res_bad_zone.get("type") is FlowResultType.ABORT
    assert res_bad_zone.get("reason") == "entry_not_found"

    irr_entry = make_growbox_entry(
        name="Validation Error Lockout Tent",
        temp_sensors=("sensor.ve_t",),
        humidity_sensors=("sensor.ve_h",),
        subentries_data=[
            {
                "subentry_id": "sub_ve_irr",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Zone VE",
                "unique_id": "irrigation_zone:zone_ve",
                "data": {
                    CONF_ZONE_NAME: "Zone VE",
                    CONF_IRRIGATION_ACTUATOR: "switch.ve_pump",
                },
            }
        ],
    )
    irr_entry.add_to_hass(hass)

    async def _raise_validation(*_args: object, **_kwargs: object) -> bool:
        raise ServiceValidationError("still blocked")

    monkeypatch.setattr(
        "custom_components.kraut_control.repairs.flows.async_clear_irrigation_lockout",
        _raise_validation,
    )
    val_err_flow = IrrigationLockoutRepairFlow(
        {"entry_id": irr_entry.entry_id, "zone_id": "sub_ve_irr"}
    )
    val_err_flow.hass = hass
    res_val_err = await val_err_flow.async_step_init({})
    assert res_val_err.get("type") is FlowResultType.FORM
    assert res_val_err.get("errors") == {"base": "lockout_condition_active"}
