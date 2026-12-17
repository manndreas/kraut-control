"""Tests for Phase 5 services, dashboard strategy, triggers/conditions, repairs, & system health."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest
from homeassistant import config_entries
from homeassistant.components.diagnostics import REDACTED
from homeassistant.const import ATTR_ENTITY_ID, CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.condition import ConditionConfig
from homeassistant.helpers.trigger import TriggerConfig

from custom_components.kraut_control.condition import (
    CondensationRiskCondition,
    CuringBurpNeededCondition,
    DarkPeriodLightLeakCondition,
    DeviceFaultCondition,
    IrrigationLockoutCondition,
    async_get_conditions,
)
from custom_components.kraut_control.const import (
    CONF_BURP_ALERT_RH_PCT,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_DAILY_MAX_SECONDS,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_MODE_SELECT,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_HUMIDIFIER,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_MAX_ROOM_RH_PCT,
    CONF_OPERATING_MODE,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PHASE_DAY,
    CONF_POWER_SENSOR,
    CONF_PULSE_SECONDS,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SHADING_COVERS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_SUBSTRATE_TYPE,
    CONF_TEMP_SENSORS,
    CONF_ZONE_NAME,
    DOMAIN,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    SECTION_ADVANCED_EXHAUST,
    SECTION_IRRIGATION_SCHEDULE,
    SECTION_LUNG_ROOM_APPLIANCES,
    SECTION_LUNG_ROOM_LIMITS,
    SECTION_LUNG_ROOM_VENTILATION,
    SECTION_POWER_AND_LUX,
    SERVICE_EXPORT_DASHBOARD_CONFIG,
    SERVICE_EXPORT_RUN_DATA,
    SERVICE_FINISH_RUN,
    SERVICE_SET_PHASE_DAY,
    SERVICE_START_NEW_RUN,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    WS_TYPE_DASHBOARD_CONFIG,
)
from custom_components.kraut_control.diagnostics import async_get_config_entry_diagnostics
from custom_components.kraut_control.frontend import (
    async_setup_frontend,
    build_dashboard_config,
)
from custom_components.kraut_control.repairs import (
    CONF_REPLACEMENT_ENTITY,
    ISSUE_EMPTY_TANK_PREFIX,
    ISSUE_IRRIGATION_LOCKOUT_PREFIX,
    ISSUE_MISSING_ENTITY_PREFIX,
    ISSUE_UIS_CONFLICT_PREFIX,
    AcInfinityConflictRepairFlow,
    IrrigationLockoutRepairFlow,
    RebindMissingEntityRepairFlow,
    async_create_fix_flow,
)
from custom_components.kraut_control.system_health import async_register, system_health_info
from custom_components.kraut_control.trigger import (
    CondensationRiskTrigger,
    CuringBurpNeededTrigger,
    DarkPeriodLightLeakTrigger,
    DeviceFaultTrigger,
    DryingEquilibriumTrigger,
    IrrigationLockoutTrigger,
    async_get_triggers,
)


async def _create_tent(
    hass: HomeAssistant,
    name: str,
    *,
    with_uis: bool = False,
) -> Any:
    hass.states.async_set("sensor.t1", "24.5")
    hass.states.async_set("sensor.h1", "52.0")
    hass.states.async_set("light.led", "on")
    hass.states.async_set("sensor.power_w", "250.0")
    hass.states.async_set("humidifier.hum", "off")
    if with_uis:
        hass.states.async_set("number.uis_speed", "4", {"min": 0, "max": 10})
        hass.states.async_set("select.uis_mode", "VPD")

    s1 = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    fid = str(s1.get("flow_id"))
    await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_NAME: name,
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_flower",
            CONF_PHASE_DAY: 14,
        },
    )
    act_input: dict[str, Any] = {
        CONF_GROW_LIGHT: "light.led",
        CONF_LIGHTS_ON_TIME: "06:00:00",
        CONF_CARBON_FILTER_INSTALLED: True,
        CONF_CIRCULATION_FANS: [],
    }
    if with_uis:
        act_input[CONF_EXHAUST_FAN] = "number.uis_speed"
        act_input[SECTION_ADVANCED_EXHAUST] = {CONF_EXHAUST_MODE_SELECT: "select.uis_mode"}
    await hass.config_entries.flow.async_configure(fid, act_input)

    done = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_HUMIDIFIER: "humidifier.hum",
            CONF_OPERATING_MODE: "autopilot",
        },
    )
    entry = done.get("result")
    assert entry is not None

    opt_menu = await hass.config_entries.options.async_init(entry.entry_id)
    opt_aux = await hass.config_entries.options.async_configure(
        str(opt_menu.get("flow_id")),
        {"next_step_id": "auxiliary_sensors"},
    )
    await hass.config_entries.options.async_configure(
        str(opt_aux.get("flow_id")),
        {
            CONF_LEAK_SENSOR: "binary_sensor.leak",
            CONF_OUTDOOR_WEATHER_ENTITY: "weather.secret_home",
            SECTION_POWER_AND_LUX: {
                CONF_POWER_SENSOR: "sensor.power_w",
            },
        },
    )
    await hass.async_block_till_done()
    return entry


async def test_run_lifecycle_services_restore_energy_and_dashboard_export(
    hass: HomeAssistant,
) -> None:
    """Verify start_new_run, set_phase_day, finish_run, lifetime energy, and dashboard export."""
    # Empty dashboard fallback before any tent is configured
    empty_dash = build_dashboard_config(hass)
    assert len(empty_dash["views"]) == 1

    # Static HTTP path registration branch when hass.http is present
    hass.data.pop("kraut_control_frontend_registered", None)
    mock_http = SimpleNamespace(
        async_register_static_paths=AsyncMock(),
        register_view=MagicMock(),
    )
    hass.http = mock_http  # type: ignore[assignment]
    await async_setup_frontend(hass)
    assert mock_http.register_view.call_count == 2
    mock_http.async_register_static_paths.assert_awaited_once()

    tent1 = await _create_tent(hass, "Bloom Tent")
    tent2 = await _create_tent(hass, "Veg Tent")

    # WebSocket handler returns Multi-Tent Overview + 2*(main + journal + devices) + Field Guide (= 8 views!)
    ws_handlers = hass.data["websocket_api"]
    ws_handler, _ = ws_handlers[WS_TYPE_DASHBOARD_CONFIG]
    mock_conn = MagicMock()
    ws_handler(hass, mock_conn, {"id": 42, "type": WS_TYPE_DASHBOARD_CONFIG})
    ws_payload = mock_conn.send_result.call_args[0][1]
    assert len(ws_payload["views"]) == 8
    assert ws_payload["views"][0]["path"] == "overview"
    assert ws_payload["views"][-1]["path"] == "field-guide"

    # Export service in YAML and JSON modes
    yaml_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_EXPORT_DASHBOARD_CONFIG,
        {"format": "yaml"},
        blocking=True,
        return_response=True,
    )
    assert yaml_resp is not None
    assert "All Growboxes" in str(yaml_resp["yaml"])

    json_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_EXPORT_DASHBOARD_CONFIG,
        {"format": "json"},
        blocking=True,
        return_response=True,
    )
    assert json_resp is not None
    assert json_resp["format"] == "json"

    # Accumulate run energy, verify lifetime_energy & run_electricity_cost, then finish_run!
    coord1 = tent1.runtime_data.coordinator
    coord1.stored_state.counters = coord1.stored_state.counters.__class__(
        run_started_at=datetime.now(tz=UTC) - timedelta(days=60),
        phase_started_at=datetime.now(tz=UTC) - timedelta(days=42),
        energy_kwh_current_run=125.0,
        last_tick_utc=datetime.now(tz=UTC) - timedelta(seconds=60),
    )
    await coord1.async_refresh()

    lifetime_before = float(hass.states.get("sensor.bloom_tent_lifetime_energy").state)  # type: ignore[union-attr]
    assert lifetime_before >= 125.0
    cost_state = hass.states.get("sensor.bloom_tent_grow_run_electricity_cost")
    assert cost_state is not None
    assert float(cost_state.state) == pytest.approx(40.0, rel=0.1)

    # W-33: Projected run electricity cost sensor (MONETARY, state_class=None, >= 24h warmup)
    proj_state = hass.states.get("sensor.bloom_tent_projected_run_electricity_cost")
    assert proj_state is not None
    assert proj_state.attributes.get("state_class") is None
    assert proj_state.attributes["warmup_complete"] is True
    assert proj_state.attributes["assumed_remaining_days"] == 35
    assert float(proj_state.state) > float(cost_state.state)

    # Under 24h elapsed on Tent 2 -> state is unknown (warmup_complete=False)
    coord2 = tent2.runtime_data.coordinator
    coord2.stored_state.counters = coord2.stored_state.counters.__class__(
        run_started_at=datetime.now(tz=UTC) - timedelta(hours=2),
        phase_started_at=datetime.now(tz=UTC) - timedelta(hours=2),
        energy_kwh_current_run=0.5,
        last_tick_utc=datetime.now(tz=UTC) - timedelta(seconds=60),
    )
    await coord2.async_refresh()
    proj_t2 = hass.states.get("sensor.veg_tent_projected_run_electricity_cost")
    assert proj_t2 is not None
    assert proj_t2.state == "unknown"
    assert proj_t2.attributes["warmup_complete"] is False

    # Autoflower genetics branch on projected run cost sensor
    hass.config_entries.async_update_entry(
        tent2, data={**tent2.data, CONF_GENETICS_TYPE: "autoflower"}
    )
    await hass.async_block_till_done()
    coord2 = tent2.runtime_data.coordinator
    coord2.stored_state.counters = coord2.stored_state.counters.__class__(
        run_started_at=datetime.now(tz=UTC) - timedelta(days=5),
        phase_started_at=datetime.now(tz=UTC) - timedelta(days=5),
        energy_kwh_current_run=10.0,
        last_tick_utc=datetime.now(tz=UTC) - timedelta(seconds=60),
    )
    await coord2.async_refresh()
    proj_t2_auto = hass.states.get("sensor.veg_tent_projected_run_electricity_cost")
    assert proj_t2_auto is not None
    assert proj_t2_auto.attributes["genetics"] == "autoflower"
    assert proj_t2_auto.attributes["assumed_remaining_days"] == 26

    # Target by entity_id: set_phase_day -> 30, then finish_run -> drying
    await hass.services.async_call(
        DOMAIN,
        SERVICE_SET_PHASE_DAY,
        {
            ATTR_ENTITY_ID: "sensor.bloom_tent_controller_status",
            "phase_day": 30,
        },
        blocking=True,
    )
    assert int(hass.states.get("sensor.bloom_tent_phase_day").state) == 30  # type: ignore[union-attr]

    dev_reg = dr.async_get(hass)
    tent1_dev = dev_reg.async_get_device_by_identifier((DOMAIN, tent1.entry_id), tent1.entry_id)
    assert tent1_dev is not None

    await hass.services.async_call(
        DOMAIN,
        SERVICE_FINISH_RUN,
        {
            "device_id": tent1_dev.id,
            "next_phase": "curing",
        },
        blocking=True,
    )
    # Run energy reset to 0, previous run archived in cost sensor attributes, lifetime preserved!
    cost_after = hass.states.get("sensor.bloom_tent_grow_run_electricity_cost")
    assert cost_after is not None
    assert cost_after.attributes["last_run_energy_kwh"] >= 125.0
    assert float(hass.states.get("sensor.bloom_tent_lifetime_energy").state) >= 125.0  # type: ignore[union-attr]

    # Start new run while current run has non-zero energy -> archives summary automatically!
    coord1.stored_state.counters = coord1.stored_state.counters.__class__(
        run_started_at=datetime.now(tz=UTC) - timedelta(days=10),
        phase_started_at=datetime.now(tz=UTC) - timedelta(days=5),
        energy_kwh_current_run=12.5,
    )
    await hass.services.async_call(
        DOMAIN,
        SERVICE_START_NEW_RUN,
        {
            ATTR_ENTITY_ID: "sensor.bloom_tent_controller_status",
            "initial_phase": "early_veg",
        },
        blocking=True,
    )
    assert hass.states.get("select.bloom_tent_growth_phase").state == "early_veg"  # type: ignore[union-attr]

    # Invalid target raises translated ServiceValidationError
    with pytest.raises(ServiceValidationError):
        await hass.services.async_call(
            DOMAIN,
            SERVICE_SET_PHASE_DAY,
            {ATTR_ENTITY_ID: "sensor.non_existent_entity", "phase_day": 5},
            blocking=True,
        )

    assert tent2 is not None


async def test_repairs_triggers_conditions_diagnostics_and_system_health(
    hass: HomeAssistant,
) -> None:
    """Verify interactive Repair flows, custom triggers/conditions, diagnostics, and health."""
    # System health with 0 loaded growboxes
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

    entry = await _create_tent(hass, "Repair Tent", with_uis=True)

    # Add Lung Room, Irrigation Zone, and Curing Jar so dashboard & diagnostics cover every section
    lr = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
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
    await hass.async_block_till_done()

    irr = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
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
    await hass.async_block_till_done()

    jar = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(jar.get("flow_id")),
        {
            CONF_CONTAINER_NAME: "Jar A",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar1_rh",
            CONF_BURP_ALERT_RH_PCT: 64.0,
        },
    )
    await hass.async_block_till_done()

    # Single-tent dashboard: Growbox + 2 subviews (-journal, -devices) + Lung Room tab + Field Guide (= 5 views)
    single_dash = build_dashboard_config(hass)
    assert len(single_dash["views"]) == 5
    assert single_dash["views"][1]["subview"] is True
    assert single_dash["views"][1]["path"] == "repair_tent-journal"
    assert single_dash["views"][1]["back_path"] == "repair_tent"
    assert single_dash["views"][2]["subview"] is True
    assert single_dash["views"][2]["path"] == "repair_tent-devices"
    assert single_dash["views"][2]["back_path"] == "repair_tent"
    assert single_dash["views"][3]["path"] == "lung-rooms"
    assert single_dash["views"][4]["path"] == "field-guide"
    # Main tab stays compact: Cockpit + Canopy + Col3(Lighting/Airflow/Nav) + Irrigation + Drying/Curing = 5 sections
    assert len(single_dash["views"][0]["sections"]) == 5

    # Redacted diagnostics hides outdoor_weather_entity!
    diag = await async_get_config_entry_diagnostics(hass, entry)
    assert diag["entry"]["options"][CONF_OUTDOOR_WEATHER_ENTITY] == REDACTED
    assert "runtime" in diag

    # Expire startup grace so automated Repair issue detection activates!
    coord = entry.runtime_data.coordinator
    entry.runtime_data.startup_grace._started_monotonic = -1000.0

    # Trigger 1) missing sensor (remove sensor.t1), 2) UIS VPD conflict, 3) empty tank, 4) leak lockout!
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

    # System health reflects active lockout & degraded sensor zone!
    health = await system_health_info(hass)
    assert health["loaded_growboxes"] == 1
    assert "Pot A" in health["active_safety_lockouts"]
    assert "Repair Tent" in health["degraded_sensor_zones"]

    # Execute Interactive Repair Flow 1: Rebind missing sensor.t1 -> sensor.replacement_t1!
    fix1 = await async_create_fix_flow(
        hass,
        missing_id,
        {"entry_id": entry.entry_id, "missing_entity_id": "sensor.t1"},
    )
    assert isinstance(fix1, RebindMissingEntityRepairFlow)
    fix1.hass = hass
    fix1.issue_id = missing_id
    form1 = await fix1.async_step_init(None)
    assert form1.get("type") is not None
    done1 = await fix1.async_step_init({CONF_REPLACEMENT_ENTITY: "sensor.replacement_t1"})
    assert done1.get("type") is not None
    await hass.async_block_till_done()
    assert entry.data[CONF_TEMP_SENSORS] == ["sensor.replacement_t1"]

    # Also test rebinding a subentry sensor (sensor.z1_vwc -> sensor.z1_vwc_new)
    hass.states.async_set("sensor.z1_vwc_new", "48.0")
    fix_sub = await async_create_fix_flow(
        hass,
        f"{ISSUE_MISSING_ENTITY_PREFIX}{entry.entry_id}_sensor.z1_vwc",
        {"entry_id": entry.entry_id, "missing_entity_id": "sensor.z1_vwc"},
    )
    assert isinstance(fix_sub, RebindMissingEntityRepairFlow)
    fix_sub.hass = hass
    await fix_sub.async_step_init({CONF_REPLACEMENT_ENTITY: "sensor.z1_vwc_new"})
    await hass.async_block_till_done()

    # Abort branch when entry is missing
    fix1_bad = await async_create_fix_flow(hass, missing_id, {"entry_id": "missing"})
    assert isinstance(fix1_bad, RebindMissingEntityRepairFlow)
    fix1_bad.hass = hass
    assert (await fix1_bad.async_step_init(None)).get("type") is not None

    # Execute Interactive Repair Flow 2: AC Infinity mode conflict
    fix2 = await async_create_fix_flow(
        hass,
        uis_id,
        {"entry_id": entry.entry_id, "mode_entity_id": "select.uis_mode"},
    )
    assert isinstance(fix2, AcInfinityConflictRepairFlow)
    fix2.hass = hass
    assert (await fix2.async_step_init(None)).get("type") is not None
    assert (await fix2.async_step_init({})).get("type") is not None

    # Execute Interactive Repair Flow 3: Irrigation lockout reset + verify empty_tank issue
    hass.states.async_set("binary_sensor.leak", "off")
    fix3 = await async_create_fix_flow(
        hass,
        lock_id,
        {"entry_id": entry.entry_id, "zone_id": irr_sub.subentry_id},
    )
    assert isinstance(fix3, IrrigationLockoutRepairFlow)
    fix3.hass = hass
    assert (await fix3.async_step_init(None)).get("type") is not None
    assert (await fix3.async_step_init({})).get("type") is not None

    # With leak cleared and humidifier drawing 0.5W after warmup, empty_tank issue is created!
    hass.states.async_set("sensor.h1", "30.0")
    entry.runtime_data.override_tracker.clear_hold()
    from homeassistant.util import dt as dt_util
    from pytest_homeassistant.common import async_fire_time_changed

    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(minutes=2))
    await coord.async_refresh()

    fix3_bad = await async_create_fix_flow(hass, lock_id, {"entry_id": "missing"})
    assert isinstance(fix3_bad, IrrigationLockoutRepairFlow)
    fix3_bad.hass = hass
    assert (await fix3_bad.async_step_init(None)).get("type") is not None

    # ConfirmRepairFlow fallback for empty_tank notice
    fix4 = await async_create_fix_flow(hass, f"{ISSUE_EMPTY_TANK_PREFIX}{entry.entry_id}", None)
    assert fix4 is not None

    # Custom Triggers & Conditions registration + proper TriggerConfig / ConditionConfig filtering
    triggers = await async_get_triggers(hass)
    conditions = await async_get_conditions(hass)
    assert set(triggers) == {
        "condensation_risk",
        "dark_period_light_leak",
        "device_fault",
        "irrigation_lockout",
        "curing_burp_needed",
        "drying_equilibrium_ready",
    }
    assert set(conditions) == {
        "condensation_risk",
        "dark_period_light_leak",
        "device_fault",
        "irrigation_lockout",
        "curing_burp_needed",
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
    ):
        cond = cond_cls(hass, ConditionConfig(target=target, options={"behavior": "any"}))
        assert len(cond.entity_filter(all_entity_ids)) >= 1
        cond.async_unload()


async def test_device_targeted_automations_frontend_loader_area_service_and_sub6w_energy(
    hass: HomeAssistant,
) -> None:
    """Verify device-targeted triggers/conditions, add_extra_js_url, area_id, & <6W energy."""
    from homeassistant.components.frontend import DATA_EXTRA_MODULE_URL, UrlManager
    from homeassistant.helpers import area_registry as ar
    from homeassistant.helpers.condition import async_from_config as async_cond_from_config
    from homeassistant.helpers.trigger import async_validate_trigger_config

    # 1) Frontend strategy JS auto-registration via DATA_EXTRA_MODULE_URL
    hass.data.pop("kraut_control_frontend_registered", None)
    url_mgr = UrlManager(lambda _act, _url: None, [])
    hass.data[DATA_EXTRA_MODULE_URL] = url_mgr
    await async_setup_frontend(hass)
    assert any(
        u.startswith("/kraut_control_static/kraut-control-strategy.js?v=") for u in url_mgr.urls
    )

    # 2) Dashboard view path collision guard when a tent is named "Overview" (1 overview + 2*3 tent views + 1 guide = 8)
    t_over1 = await _create_tent(hass, "Overview", with_uis=True)
    t_over2 = await _create_tent(hass, "Tent Two")
    dash = build_dashboard_config(hass)
    paths = [v["path"] for v in dash["views"]]
    assert len(paths) == len(set(paths)) == 8

    # 3) Area-targeted service action (area_id on both device and entity)
    from homeassistant.helpers import entity_registry as er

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
    assert int(hass.states.get("sensor.overview_phase_day").state) == 19  # type: ignore[union-attr]
    assert int(hass.states.get("sensor.tent_two_phase_day").state) == 19  # type: ignore[union-attr]

    # 4) Sub-6W (0.00004 kWh/tick) LifetimeEnergySensor accumulation without rounding loss!
    coord1 = t_over1.runtime_data.coordinator
    base_life = float(hass.states.get("sensor.overview_lifetime_energy").state)  # type: ignore[union-attr]
    for step in range(1, 5):
        coord1.stored_state.counters = coord1.stored_state.counters.__class__(
            run_started_at=coord1.stored_state.counters.run_started_at,
            phase_started_at=coord1.stored_state.counters.phase_started_at,
            energy_kwh_current_run=round(step * 0.00004, 5),
        )
        await coord1.async_refresh()
    new_life = float(hass.states.get("sensor.overview_lifetime_energy").state)  # type: ignore[union-attr]
    assert new_life == pytest.approx(base_life + 0.00016, abs=1.1e-4)

    # 5) AC Infinity Repair Flow uses tracked context (does NOT lock fan in Manual Hold!)
    # and removing an entry cleans up any open Repair issues!
    if not hass.services.has_service("select", "select_option"):

        async def _apply_select(call: Any) -> None:
            hass.states.async_set(call.data["entity_id"], call.data["option"], context=call.context)

        hass.services.async_register("select", "select_option", _apply_select)

    t_over1.runtime_data.startup_grace._started_monotonic = -1000.0
    hass.states.async_remove("sensor.t1")
    await coord1.async_refresh()
    uis_fix = await async_create_fix_flow(
        hass,
        f"{ISSUE_UIS_CONFLICT_PREFIX}{t_over1.entry_id}_number.uis_speed",
        {"entry_id": t_over1.entry_id, "mode_entity_id": "select.uis_mode"},
    )
    assert isinstance(uis_fix, AcInfinityConflictRepairFlow)
    uis_fix.hass = hass
    await uis_fix.async_step_init({})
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
    hass.states.async_set("sensor.h1", "98.0")
    await coord1.async_refresh()
    assert hass.states.get("binary_sensor.overview_condensation_mold_risk").state == "on"  # type: ignore[union-attr]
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
    freezer: Any,
) -> None:
    """Verify floor/label service targeting, ULID view path dedup, repairs, & None-data guards."""
    from homeassistant.helpers import (
        area_registry as ar,
    )
    from homeassistant.helpers import (
        entity_registry as er,
    )
    from homeassistant.helpers import (
        floor_registry as fr,
    )
    from homeassistant.helpers import (
        label_registry as lr,
    )
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.const import CONF_EXHAUST_POWER_SENSOR
    from custom_components.kraut_control.engine import OperatingMode
    from custom_components.kraut_control.repairs import (
        _replace_entity_in_mapping,
        _resolve_select_on_option,
        collect_referenced_sensor_entities,
    )

    t1 = await _create_tent(hass, "Floor Tent", with_uis=True)
    t2 = await _create_tent(hass, "Label Tent")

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
    assert int(hass.states.get("sensor.floor_tent_phase_day").state) == 11  # type: ignore[union-attr]

    area_reg.async_update(grow_area.id, labels={lbl.label_id})
    ent_reg.async_update_entity("sensor.label_tent_controller_status", labels={lbl.label_id})
    await hass.services.async_call(
        DOMAIN,
        SERVICE_SET_PHASE_DAY,
        {"label_id": lbl.label_id, "phase_day": 15},
        blocking=True,
    )
    assert int(hass.states.get("sensor.floor_tent_phase_day").state) == 15  # type: ignore[union-attr]
    assert int(hass.states.get("sensor.label_tent_phase_day").state) == 15  # type: ignore[union-attr]

    # 2) Dashboard ULID prefix collision deduplication (shared entry_id[:6] = "01KRAU")
    hass.states.async_set("sensor.u_t", "24.0")
    hass.states.async_set("sensor.u_h", "50.0")
    u1 = MockConfigEntry(
        domain=DOMAIN,
        entry_id="01KRAUTSAMEPREFIX000AAAAAA",
        unique_id="dup_1",
        title="Overview",
        data={
            CONF_NAME: "Overview",
            CONF_TEMP_SENSORS: ["sensor.u_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.u_h"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
            CONF_OPERATING_MODE: "autopilot",
        },
    )
    u2 = MockConfigEntry(
        domain=DOMAIN,
        entry_id="01KRAUTSAMEPREFIX000BBBBBB",
        unique_id="dup_2",
        title="Overview",
        data=dict(u1.data),
    )
    u1.add_to_hass(hass)
    u2.add_to_hass(hass)
    assert await hass.config_entries.async_setup(u1.entry_id)
    assert await hass.config_entries.async_setup(u2.entry_id)
    dash = build_dashboard_config(hass)
    paths = [v["path"] for v in dash["views"]]
    assert len(paths) == len(set(paths))

    # 3) Repairs: CONF_EXHAUST_POWER_SENSOR, deduplicated rebind, lowercase "on", Advisor empty tank
    hass.config_entries.async_update_entry(
        t1,
        data={**t1.data, CONF_EXHAUST_POWER_SENSOR: "sensor.missing_exh_w"},
    )
    await hass.async_block_till_done()
    assert "sensor.missing_exh_w" in collect_referenced_sensor_entities(t1)

    dedup_map: dict[str, Any] = {"temp_sensors": ["sensor.old", "sensor.new"]}
    assert _replace_entity_in_mapping(dedup_map, "sensor.old", "sensor.new") is True
    assert dedup_map["temp_sensors"] == ["sensor.new"]

    hass.states.async_set("select.lc_uis", "auto", {"options": ["off", "on", "auto"]})
    assert _resolve_select_on_option(hass, "select.lc_uis") == "on"

    # Advisor mode with empty humidifier tank still creates empty_appliance_tank Repair issue!
    t1.runtime_data.startup_grace._started_monotonic = -1000.0
    t1.runtime_data.state.operating_mode = OperatingMode.ADVISOR
    hass.states.async_set("humidifier.hum", "on")
    hass.states.async_set("sensor.power_w", "0.5")
    t1.runtime_data.adapters["humidifier.hum"]._power_sensor_entity_id = "sensor.power_w"
    freezer.tick(timedelta(minutes=2))
    await t1.runtime_data.coordinator.async_refresh()
    issue_reg = ir.async_get(hass)
    assert issue_reg.async_get_issue(DOMAIN, f"{ISSUE_EMPTY_TANK_PREFIX}{t1.entry_id}") is not None

    # 4) Diagnostics, System Health, & Dashboard survive coordinator.data is None cleanly
    orig_data = t2.runtime_data.coordinator.data
    t2.runtime_data.coordinator.data = None  # type: ignore[assignment]
    try:
        diag = await async_get_config_entry_diagnostics(hass, t2)
        assert "runtime" not in diag
        health = await system_health_info(hass)
        assert health["loaded_growboxes"] >= 1
        none_dash = build_dashboard_config(hass)
        assert len(none_dash["views"]) >= 1
    finally:
        t2.runtime_data.coordinator.data = orig_data

    # 5) Run reset sets last_tick_utc=now (no pre-reset energy billed to new run) &
    # LifetimeEnergySensor preserves positive energy accrued across a downward reset
    coord2 = t2.runtime_data.coordinator
    hass.states.async_set("sensor.power_w", "600.0")
    coord2.stored_state.counters = coord2.stored_state.counters.__class__(
        run_started_at=datetime.now(tz=UTC) - timedelta(days=3),
        phase_started_at=datetime.now(tz=UTC) - timedelta(days=3),
        energy_kwh_current_run=10.0,
        last_tick_utc=datetime.now(tz=UTC) - timedelta(minutes=10),
    )
    await coord2.async_refresh()
    life_before_reset = float(hass.states.get("sensor.label_tent_lifetime_energy").state)  # type: ignore[union-attr]
    await coord2.async_start_new_run()
    # Immediately after start_new_run, new run energy must start at 0.0 (not +0.1 kWh from prior 10m!)
    assert coord2.data.result.counters.energy_kwh_current_run == pytest.approx(0.0)
    # Simulate downward reset where 0.25 kWh already accrued before sensor read
    life_ent = hass.data["entity_components"]["sensor"].get_entity(
        "sensor.label_tent_lifetime_energy"
    )
    assert life_ent is not None
    life_ent._last_seen_run_kwh = 10.0  # type: ignore[attr-defined]
    coord2.stored_state.counters = coord2.stored_state.counters.__class__(
        run_started_at=coord2.stored_state.counters.run_started_at,
        phase_started_at=coord2.stored_state.counters.phase_started_at,
        energy_kwh_current_run=0.25,
        last_tick_utc=datetime.now(tz=UTC),
    )
    await coord2.async_refresh()
    assert float(hass.states.get("sensor.label_tent_lifetime_energy").state) == pytest.approx(  # type: ignore[union-attr]
        life_before_reset + 0.25, abs=1e-3
    )


async def test_sidebar_dashboard_lifecycle_camera_lux_conversion_and_light_mode_select(
    hass: HomeAssistant,
    freezer: Any,
) -> None:
    """Verify sidebar Lovelace registration, camera card, Lux->PPFD scaling, & light mode select."""
    from homeassistant.components.lovelace import LovelaceData
    from homeassistant.components.lovelace.const import LOVELACE_DATA, MODE_STORAGE
    from homeassistant.const import ATTR_OPTION
    from homeassistant.util import dt as dt_util

    freezer.move_to(datetime(2026, 6, 15, 12, 0, tzinfo=dt_util.get_default_time_zone()))

    from custom_components.kraut_control.const import (
        CONF_LUX_TO_PPFD_FACTOR,
        CONF_PPFD_SENSOR,
        CONF_REGISTER_SIDEBAR_DASHBOARD,
        CONF_TENT_CAMERA,
        DASHBOARD_URL_PATH,
        OPT_LIGHT_INTENSITY_MODE,
    )
    from custom_components.kraut_control.frontend import (
        KrautControlLovelaceDashboard,
        async_sync_sidebar_dashboard,
    )
    from custom_components.kraut_control.number import has_dimmable_grow_light

    # Initialize LOVELACE_DATA in hass.data so sidebar auto-registration is exercised end-to-end
    hass.data[LOVELACE_DATA] = LovelaceData(
        resource_mode=MODE_STORAGE,
        dashboards={None: None},  # type: ignore[dict-item]
        resources=None,  # type: ignore[arg-type]
        yaml_dashboards={},
    )

    hass.states.async_set(
        "sensor.lux_meter",
        "30000",
        {"device_class": "illuminance", "unit_of_measurement": "lx"},
    )
    hass.states.async_set("camera.tent_live", "streaming")
    hass.states.async_set("valve.z_one", "closed", {"supported_features": 0})
    hass.states.async_set("valve.z_two", "closed", {"supported_features": 0})

    t1 = await _create_tent(hass, "Cam Tent")
    t2 = await _create_tent(hass, "Second Cam Tent")

    # Sidebar dashboard was registered automatically and updates on second tent!
    kc_dash = hass.data[LOVELACE_DATA].dashboards.get(DASHBOARD_URL_PATH)
    assert isinstance(kc_dash, KrautControlLovelaceDashboard)
    assert kc_dash.mode == "yaml"
    info = await kc_dash.async_get_info()
    assert info["views"] == 8
    loaded_cfg = await kc_dash.async_load(False)
    assert loaded_cfg["title"] == "KrautControl"
    frag = await kc_dash.async_json(False)
    assert frag is not None

    # Link Lux sensor + camera on Cam Tent, plus 2 irrigation zones to exercise zone subtitles
    opt_m = await hass.config_entries.options.async_init(t1.entry_id)
    opt_aux = await hass.config_entries.options.async_configure(
        str(opt_m["flow_id"]),
        {"next_step_id": "auxiliary_sensors"},
    )
    await hass.config_entries.options.async_configure(
        str(opt_aux["flow_id"]),
        {
            CONF_PPFD_SENSOR: "sensor.lux_meter",
            SECTION_POWER_AND_LUX: {
                CONF_LUX_TO_PPFD_FACTOR: 0.02,
            },
        },
    )
    await hass.async_block_till_done()

    opt_cam_m = await hass.config_entries.options.async_init(t1.entry_id)
    opt_cam = await hass.config_entries.options.async_configure(
        str(opt_cam_m["flow_id"]),
        {"next_step_id": "camera"},
    )
    await hass.config_entries.options.async_configure(
        str(opt_cam["flow_id"]),
        {
            CONF_TENT_CAMERA: "camera.tent_live",
        },
    )
    await hass.async_block_till_done()

    for z_name, z_act in (("Zone Left", "valve.z_one"), ("Zone Right", "valve.z_two")):
        iz = await hass.config_entries.subentries.async_init(
            (t1.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
            context={"source": config_entries.SOURCE_USER},
        )
        await hass.config_entries.subentries.async_configure(
            str(iz["flow_id"]),
            {
                CONF_ZONE_NAME: z_name,
                CONF_IRRIGATION_ACTUATOR: z_act,
                CONF_SUBSTRATE_TYPE: "standard_soil",
                CONF_IRRIGATION_MODE: "interval",
                SECTION_IRRIGATION_SCHEDULE: {
                    CONF_INTERVAL_HOURS: 24,
                    CONF_PULSE_SECONDS: 15,
                    CONF_MAX_PULSE_WATCHDOG_SECONDS: 45,
                    CONF_DAILY_MAX_SECONDS: 120,
                },
            },
        )
    await hass.async_block_till_done()

    # 30,000 lx * 0.02 = 600.0 µmol/m²/s!
    coord1 = t1.runtime_data.coordinator
    assert coord1.data.snapshot.growbox.ppfd_umol == pytest.approx(600.0)

    # Multi-tent dashboard includes picture-entity at bottom of overview AND Cockpit (vitals above fold)
    dash_cfg = build_dashboard_config(hass)
    assert any(
        c.get("type") == "picture-entity"
        for sec in dash_cfg["views"][0]["sections"]
        for c in sec["cards"]
    )
    first_section_cards = dash_cfg["views"][1]["sections"][0]["cards"]
    assert first_section_cards[0].get("type") == "heading"
    assert first_section_cards[-1].get("type") == "picture-entity"

    # Light intensity mode select: ppfd_target unlocked because CONF_PPFD_SENSOR is set!
    lm_eid = "select.cam_tent_light_intensity_mode"
    await hass.services.async_call(
        "select",
        "select_option",
        {ATTR_ENTITY_ID: lm_eid, ATTR_OPTION: "ppfd_target"},
        blocking=True,
    )
    assert hass.states.get(lm_eid).state == "ppfd_target"  # type: ignore[union-attr]

    lm_entity = hass.data["entity_components"]["select"].get_entity(lm_eid)
    assert lm_entity is not None
    with pytest.raises(ValueError, match="Unsupported light_intensity_mode"):
        await lm_entity.async_select_option("bogus_mode")

    # If ppfd_sensor is removed while stored option is ppfd_target, current_option falls back safely
    hass.config_entries.async_update_entry(
        t1,
        options={OPT_LIGHT_INTENSITY_MODE: "ppfd_target"},
    )
    await hass.async_block_till_done()
    lm_entity_reloaded = hass.data["entity_components"]["select"].get_entity(lm_eid)
    assert lm_entity_reloaded is not None
    assert lm_entity_reloaded.current_option == "manual_percent"

    # Verify has_dimmable_grow_light branches (switch=False, number=True, onoff light=False)
    hass.config_entries.async_update_entry(t1, data={**t1.data, CONF_GROW_LIGHT: "switch.plug"})
    await hass.async_block_till_done()
    assert has_dimmable_grow_light(t1.runtime_data.coordinator) is False

    hass.config_entries.async_update_entry(t1, data={**t1.data, CONF_GROW_LIGHT: "number.pwm"})
    await hass.async_block_till_done()
    assert has_dimmable_grow_light(t1.runtime_data.coordinator) is True

    hass.states.async_set("light.only_onoff", "on", {"supported_color_modes": ["onoff"]})
    hass.config_entries.async_update_entry(
        t1, data={**t1.data, CONF_GROW_LIGHT: "light.only_onoff"}
    )
    await hass.async_block_till_done()
    assert has_dimmable_grow_light(t1.runtime_data.coordinator) is False

    # Coordinator live window contact open-delay wakeup scheduling: opening room window schedules
    # exact wakeup timer without immediately pausing room until 30s debounce elapses!
    hass.states.async_set("binary_sensor.cam_win", "off")
    lr_cam = await hass.config_entries.subentries.async_init(
        (t1.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    from custom_components.kraut_control.const import CONF_WINDOW_SENSORS

    await hass.config_entries.subentries.async_configure(
        str(lr_cam["flow_id"]),
        {
            CONF_ROOM_NAME: "Cam Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.t1"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.h1"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_WINDOW_SENSORS: ["binary_sensor.cam_win"],
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 62.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    await hass.async_block_till_done()
    hass.states.async_set("binary_sensor.cam_win", "on")
    await hass.async_block_till_done()
    assert t1.runtime_data.coordinator._unsub_pulse_timer is not None

    # Dashboard resilience when user disables/removes entities in EntityRegistry
    from homeassistant.helpers import entity_registry as er

    ent_reg = er.async_get(hass)
    for item in list(er.async_entries_for_config_entry(ent_reg, t2.entry_id)):
        ent_reg.async_remove(item.entity_id)
    sparse_dash = build_dashboard_config(hass)
    assert len(sparse_dash["views"]) == 9
    lung_view = next(v for v in sparse_dash["views"] if v["path"] == "lung-rooms")
    assert lung_view["title"] == "Cam Room"

    # Disabling register_sidebar_dashboard on both tents removes the sidebar dashboard cleanly
    for entry in (t1, t2):
        hass.config_entries.async_update_entry(
            entry,
            options={**entry.options, CONF_REGISTER_SIDEBAR_DASHBOARD: False},
        )
    await hass.async_block_till_done()
    assert DASHBOARD_URL_PATH not in hass.data[LOVELACE_DATA].dashboards

    # Non-clobbering guard if user registered their own custom dashboard at kraut-control
    hass.data[LOVELACE_DATA].dashboards[DASHBOARD_URL_PATH] = object()  # type: ignore[assignment]
    hass.config_entries.async_update_entry(
        t1,
        options={**t1.options, CONF_REGISTER_SIDEBAR_DASHBOARD: True},
    )
    await hass.async_block_till_done()
    await async_sync_sidebar_dashboard(hass)
    assert not isinstance(
        hass.data[LOVELACE_DATA].dashboards[DASHBOARD_URL_PATH],
        KrautControlLovelaceDashboard,
    )


async def test_drying_safe_run_lifecycle_and_export_run_data_service(
    hass: HomeAssistant,
    tmp_path: Any,
) -> None:
    """Verify drying-safe archiving, standby auto-resume, phase history, and export_run_data."""
    from pathlib import Path
    from unittest.mock import patch

    hass.config.config_dir = str(tmp_path)
    tent = await _create_tent(hass, "Export Tent")
    coord = tent.runtime_data.coordinator
    now = datetime.now(tz=UTC)

    # Start a named cultivation run and transition phases to build a multi-segment phase timeline
    await hass.services.async_call(
        DOMAIN,
        SERVICE_START_NEW_RUN,
        {
            ATTR_ENTITY_ID: "sensor.export_tent_controller_status",
            "initial_phase": "early_flower",
            "run_name": "Amnesia Haze #1",
            "phase_day": 14,
        },
        blocking=True,
    )
    assert coord.stored_state.current_run_name == "Amnesia Haze #1"
    assert int(hass.states.get("sensor.export_tent_phase_day").state) == 14  # type: ignore[union-attr]

    # Transition to late_flower -> closes early_flower phase segment in phase_history
    await coord.async_select_phase_option("late_flower")
    assert len(coord.stored_state.current_run_phase_history) == 2
    assert coord.stored_state.current_run_phase_history[0].ended_at is not None

    # Accumulate 145 kWh and finish into Drying with harvest notes + disk export
    coord.stored_state.counters = coord.stored_state.counters.__class__(
        run_started_at=now - timedelta(days=88),
        phase_started_at=now - timedelta(days=20),
        energy_kwh_current_run=145.0,
        last_tick_utc=now - timedelta(seconds=30),
        stability_score_ema=96.4,
    )
    await hass.services.async_call(
        DOMAIN,
        SERVICE_FINISH_RUN,
        {
            ATTR_ENTITY_ID: "sensor.export_tent_controller_status",
            "next_phase": "drying",
            "notes": "Dense resinous colas",
            "save_export": True,
        },
        blocking=True,
    )
    assert coord.stored_state.active_phase.value == "drying"
    archived = coord.stored_state.last_run_summary
    assert archived is not None
    assert archived.run_name == "Amnesia Haze #1"
    assert archived.flower_days == 14
    assert archived.total_energy_kwh == pytest.approx(145.0)
    assert archived.notes == "Dense resinous colas"
    assert archived.export_path is not None
    assert await hass.async_add_executor_job(Path(archived.export_path).exists)

    # run_day sensor exposes archived metadata even without inspecting cost sensor
    run_day_state = hass.states.get("sensor.export_tent_grow_run_day")
    assert run_day_state is not None
    assert run_day_state.attributes["last_run_name"] == "Amnesia Haze #1"
    assert run_day_state.attributes["archived_runs_count"] >= 1
    assert run_day_state.attributes["last_run_export_path"] == archived.export_path

    # Simulate 9 days of drying (6.5 kWh), then finish_run(curing) -> enriches drying without clobber!
    coord.stored_state.counters = coord.stored_state.counters.__class__(
        run_started_at=now - timedelta(days=8),
        phase_started_at=now - timedelta(days=8),
        energy_kwh_current_run=6.5,
        last_tick_utc=now - timedelta(seconds=30),
    )
    await hass.services.async_call(
        DOMAIN,
        SERVICE_FINISH_RUN,
        {
            ATTR_ENTITY_ID: "sensor.export_tent_controller_status",
            "next_phase": "curing",
            "notes": "Jarred at 61% RH",
            "save_export": False,
        },
        blocking=True,
    )
    assert coord.stored_state.operating_mode.value == "standby"
    enriched = coord.stored_state.last_run_summary
    assert enriched is not None
    assert enriched.run_name == "Amnesia Haze #1"
    assert enriched.flower_days == 14
    assert enriched.drying_days == 9
    assert enriched.drying_energy_kwh == pytest.approx(6.5)
    assert "Dense resinous colas" in (enriched.notes or "")
    assert "Jarred at 61% RH" in (enriched.notes or "")

    # Starting a new run from Curing/Standby preserves archived run AND auto-resumes Autopilot!
    await hass.services.async_call(
        DOMAIN,
        SERVICE_START_NEW_RUN,
        {
            ATTR_ENTITY_ID: "sensor.export_tent_controller_status",
            "initial_phase": "seedling",
            "run_name": "Northern Lights #2",
            "phase_day": 3,
        },
        blocking=True,
    )
    assert coord.stored_state.active_phase.value == "seedling"
    assert coord.stored_state.operating_mode.value == "autopilot"
    assert coord.stored_state.current_run_name == "Northern Lights #2"
    assert int(hass.states.get("sensor.export_tent_phase_day").state) == 3  # type: ignore[union-attr]
    assert coord.stored_state.last_run_summary is not None
    assert coord.stored_state.last_run_summary.run_name == "Amnesia Haze #1"

    # Starting a new run while in Advisor mode preserves Advisor (does not force Autopilot)
    await coord.async_set_operating_mode(coord.stored_state.operating_mode.__class__("advisor"))
    await hass.services.async_call(
        DOMAIN,
        SERVICE_START_NEW_RUN,
        {
            ATTR_ENTITY_ID: "sensor.export_tent_controller_status",
            "initial_phase": "early_veg",
            "run_name": "Advisor Test Run",
        },
        blocking=True,
    )
    assert coord.stored_state.operating_mode.value == "advisor"

    async def _call_export(data: dict[str, Any]) -> dict[str, Any]:
        resp: Any = await hass.services.async_call(
            DOMAIN,
            SERVICE_EXPORT_RUN_DATA,
            data,
            blocking=True,
            return_response=True,
        )
        assert isinstance(resp, dict)
        return resp

    # export_run_data: graceful fallback when Recorder is unavailable
    json_no_rec = await _call_export(
        {
            ATTR_ENTITY_ID: "sensor.export_tent_controller_status",
            "run_selection": "all",
            "format": "json",
            "include_statistics": True,
        }
    )
    assert json_no_rec["format"] == "json"
    gb_data = json_no_rec["growboxes"][0]
    assert gb_data["statistics_available"] is False
    assert len(gb_data["runs"]) >= 2

    # export_run_data: with mocked HA Recorder Long-Term Statistics (JSON, Markdown + save)
    mock_recorder = MagicMock()

    async def _fake_exec(fn: Any, *args: Any) -> dict[str, list[dict[str, Any]]]:
        del fn
        stat_ids = args[3]
        out: dict[str, list[dict[str, Any]]] = {}
        day_ts = int((now - timedelta(days=2)).timestamp())
        for sid in stat_ids:
            if "canopy_temperature" in sid:
                out[sid] = [{"start": day_ts, "min": 21.2, "mean": 24.4, "max": 26.8}]
            elif "canopy_humidity" in sid:
                out[sid] = [{"start": day_ts, "min": 46.0, "mean": 51.5, "max": 58.0}]
            elif "leaf_vpd" in sid:
                out[sid] = [{"start": day_ts, "min": 0.95, "mean": 1.18, "max": 1.42}]
            elif "daily_light_integral" in sid:
                out[sid] = [{"start": day_ts, "min": 32.0, "mean": 38.5, "max": 42.0}]
        return out

    mock_recorder.async_add_executor_job = AsyncMock(side_effect=_fake_exec)

    with patch(
        "homeassistant.components.recorder.get_instance",
        return_value=mock_recorder,
    ):
        md_resp = await _call_export(
            {
                ATTR_ENTITY_ID: "sensor.export_tent_controller_status",
                "run_selection": archived.run_id,
                "format": "markdown",
                "include_statistics": True,
                "save_to_file": True,
            }
        )
        assert md_resp["format"] == "markdown"
        assert "Amnesia Haze #1" in str(md_resp["markdown"])
        assert "canopy_temperature" in str(md_resp["markdown"])
        assert "Dense resinous colas" in str(md_resp["markdown"])
        assert len(md_resp["saved_paths"]) == 1
        assert await hass.async_add_executor_job(Path(md_resp["saved_paths"][0]).exists)

        all_resp = await _call_export(
            {
                ATTR_ENTITY_ID: "sensor.export_tent_controller_status",
                "run_selection": "all",
                "format": "json",
                "include_statistics": True,
            }
        )
        run_names = [r.get("run_name") for r in all_resp["growboxes"][0]["runs"]]
        assert "Amnesia Haze #1" in run_names
        assert "Advisor Test Run" in run_names

    # Invalid run_id raises translated ServiceValidationError
    with pytest.raises(ServiceValidationError):
        await _call_export(
            {
                ATTR_ENTITY_ID: "sensor.export_tent_controller_status",
                "run_selection": "run-999",
            }
        )

    # Edge cases: subentry metrics (lung room + irrigation), current/latest/run_id selection,
    # include_statistics=False, JSON/Markdown file saving, Recorder error fallback, curing notes,
    # and resilient auto-export failure handling
    hass.states.async_set("sensor.exp_room_t", "20.5")
    hass.states.async_set("sensor.exp_room_h", "49.0")
    hass.states.async_set("valve.exp_pot", "closed", {"supported_features": 0})
    hass.states.async_set("sensor.exp_vwc", "50.0")
    lr_exp = await hass.config_entries.subentries.async_init(
        (tent.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(lr_exp["flow_id"]),
        {
            CONF_ROOM_NAME: "Exp Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.exp_room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.exp_room_h"],
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 62.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    irr_exp = await hass.config_entries.subentries.async_init(
        (tent.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(irr_exp["flow_id"]),
        {
            CONF_ZONE_NAME: "Exp Zone",
            CONF_IRRIGATION_ACTUATOR: "valve.exp_pot",
            CONF_SUBSTRATE_TYPE: "coco_rockwool",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
            CONF_SOIL_MOISTURE_SENSOR: "sensor.exp_vwc",
            SECTION_IRRIGATION_SCHEDULE: {
                CONF_INTERVAL_HOURS: 24,
                CONF_PULSE_SECONDS: 10,
                CONF_MAX_PULSE_WATCHDOG_SECONDS: 45,
                CONF_DAILY_MAX_SECONDS: 180,
            },
        },
    )
    await hass.async_block_till_done()
    coord = tent.runtime_data.coordinator

    # Export current active run by keyword and by explicit current_run_id, with include_statistics=False
    cur_resp = await _call_export(
        {
            ATTR_ENTITY_ID: "sensor.export_tent_controller_status",
            "run_selection": "current",
            "format": "json",
            "include_statistics": False,
            "save_to_file": True,
        }
    )
    assert cur_resp["growboxes"][0]["runs"][0]["status"] == "active"
    assert Path(cur_resp["saved_paths"][0]).suffix == ".json"

    by_cur_id = await _call_export(
        {
            ATTR_ENTITY_ID: "sensor.export_tent_controller_status",
            "run_selection": coord.stored_state.current_run_id,
            "format": "markdown",
            "include_statistics": False,
            "save_to_file": True,
        }
    )
    assert Path(by_cur_id["saved_paths"][0]).suffix == ".md"

    # Recorder raising an exception degrades cleanly without crashing export
    failing_rec = MagicMock()
    failing_rec.async_add_executor_job = AsyncMock(side_effect=RuntimeError("db busy"))
    with patch("homeassistant.components.recorder.get_instance", return_value=failing_rec):
        err_resp = await _call_export(
            {
                ATTR_ENTITY_ID: "sensor.export_tent_controller_status",
                "run_selection": "latest",
                "format": "json",
                "include_statistics": True,
            }
        )
        assert err_resp["growboxes"][0]["statistics_available"] is False

    # Recorder returning datetime start objects + subentry metrics (lung room + irrigation)
    dt_rec = MagicMock()

    async def _dt_exec(fn: Any, *args: Any) -> dict[str, list[dict[str, Any]]]:
        del fn
        return {
            sid: [{"start": now - timedelta(days=1), "min": 20.0, "mean": 22.0, "max": 24.0}]
            for sid in args[3]
        }

    dt_rec.async_add_executor_job = AsyncMock(side_effect=_dt_exec)
    with patch("homeassistant.components.recorder.get_instance", return_value=dt_rec):
        sub_resp = await _call_export(
            {
                ATTR_ENTITY_ID: "sensor.export_tent_controller_status",
                "run_selection": "latest",
                "format": "json",
                "include_statistics": True,
            }
        )
        stats_keys = set(sub_resp["growboxes"][0]["runs"][0]["statistics"])
        assert "lung_room_temperature" in stats_keys
        assert "soil_moisture_exp_zone" in stats_keys

    # Latest fallback when no archived runs exist yet + active flower run_dict with no started_at
    coord.stored_state.run_history.clear()
    coord.stored_state.last_run_summary = None
    coord.stored_state.current_run_phase_history.clear()
    await coord.async_select_phase_option("early_flower")
    coord.stored_state.counters = coord.stored_state.counters.__class__(
        run_started_at=None,
        phase_started_at=now - timedelta(days=2),
    )
    coord.stored_state.current_run_phase_history.clear()
    no_arch = await _call_export(
        {
            ATTR_ENTITY_ID: "sensor.export_tent_controller_status",
            "run_selection": "latest",
            "format": "json",
            "include_statistics": True,
        }
    )
    assert no_arch["growboxes"][0]["runs"][0]["status"] == "active"
    assert no_arch["growboxes"][0]["runs"][0]["statistics"] == {}

    # Also test legacy state where last_run_summary is populated while run_history is empty
    from custom_components.kraut_control.store import LastRunSummary

    coord.stored_state.last_run_summary = LastRunSummary(
        finished_at=now,
        total_days=50,
        flower_days=30,
        total_energy_kwh=75.0,
    )
    legacy_exp = await _call_export(
        {
            ATTR_ENTITY_ID: "sensor.export_tent_controller_status",
            "run_selection": "latest",
            "format": "markdown",
            "include_statistics": False,
        }
    )
    assert "run-001" in str(legacy_exp["markdown"])

    # Auto-export filesystem error is logged and does not break finish_run, and curing->curing appends notes
    with patch(
        "custom_components.kraut_control.run_lifecycle.async_save_export_file",
        side_effect=OSError("disk full"),
    ):
        await coord.async_finish_run(
            next_phase=coord.stored_state.active_phase.__class__("curing"),
            notes="Note A",
            save_export=True,
        )
    assert coord.stored_state.active_phase.value == "curing"
    assert coord.stored_state.last_run_summary is not None
    await coord.async_finish_run(
        next_phase=coord.stored_state.active_phase.__class__("curing"),
        notes="Note B",
        save_export=False,
    )
    assert "Note B" in (coord.stored_state.last_run_summary.notes or "")


async def test_v061_standby_fan_pct_room_holds_panel_guard_and_capability_gating(
    hass: HomeAssistant,
) -> None:
    """Verify v0.6.1 standby_fan_pct, room holds, non-lovelace panel guard, & fan gating."""
    from homeassistant.components import frontend as ha_frontend
    from homeassistant.components.fan import FanEntityFeature
    from homeassistant.components.lovelace import LovelaceData
    from homeassistant.components.lovelace.const import LOVELACE_DATA, MODE_STORAGE
    from homeassistant.core import Context
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.const import (
        CONF_CIRCULATION_FANS,
        CONF_ROOM_EXTRACT_FAN,
        CONF_ROOM_HUMIDITY_SENSORS,
        CONF_ROOM_NAME,
        CONF_ROOM_TEMP_SENSORS,
        CONF_ROOM_VENTILATION_ENTITY,
        CONF_STANDBY_BASELINE_FAN_PCT,
        CONF_STANDBY_RELEASE_POLICY,
        DASHBOARD_URL_PATH,
        SUBENTRY_TYPE_LUNG_ROOM,
    )
    from custom_components.kraut_control.coordinator import LungRoomDomainCoordinator
    from custom_components.kraut_control.engine import OperatingMode
    from custom_components.kraut_control.frontend import async_sync_sidebar_dashboard
    from custom_components.kraut_control.number import has_variable_circulation_fan

    calls: list[Any] = []

    async def _cap(call: Any) -> None:
        calls.append(call)

    for domain, srvs in (
        ("fan", ("turn_on", "turn_off", "set_percentage", "set_preset_mode")),
        ("switch", ("turn_on", "turn_off")),
        ("number", ("set_value",)),
    ):
        for srv in srvs:
            hass.services.async_register(domain, srv, _cap)

    # Foreign non-lovelace panel at kraut-control must never be clobbered!
    hass.data[LOVELACE_DATA] = LovelaceData(
        resource_mode=MODE_STORAGE,
        dashboards={None: None},  # type: ignore[dict-item]
        resources=None,  # type: ignore[arg-type]
        yaml_dashboards={},
    )
    ha_frontend.async_register_built_in_panel(
        hass,
        "custom_panel",
        sidebar_title="Foreign Panel",
        frontend_url_path=DASHBOARD_URL_PATH,
    )

    hass.states.async_set("sensor.v061_t", "24.0")
    hass.states.async_set("sensor.v061_h", "55.0")
    hass.states.async_set("sensor.v061_rt", "21.0")
    hass.states.async_set("sensor.v061_rh", "50.0")
    hass.states.async_set("switch.v061_circ_plug", "on")
    hass.states.async_set(
        "fan.v061_hrv",
        "on",
        {
            "percentage": 50,
            "preset_modes": ["low", "high"],
            "supported_features": int(FanEntityFeature.SET_SPEED | FanEntityFeature.PRESET_MODE),
        },
    )
    hass.states.async_set("number.v061_kwl", "2", {"min": 0, "max": 4, "step": 1})

    # Tent 1: binary switch.* circulation fan only (no exhaust) -> quiet_hours created,
    # min/max_circulation_speed omitted; standby_baseline_fan_pct=40% without preset!
    t1 = MockConfigEntry(
        domain=DOMAIN,
        title="Binary Circ Tent",
        data={
            CONF_NAME: "Binary Circ Tent",
            CONF_TEMP_SENSORS: ["sensor.v061_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.v061_h"],
            CONF_CIRCULATION_FANS: ["switch.v061_circ_plug"],
            CONF_INITIAL_PHASE: "early_veg",
            CONF_OPERATING_MODE: "autopilot",
        },
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Shared V061 Room",
                "unique_id": "shared_v061_room",
                "data": {
                    CONF_ROOM_NAME: "Shared V061 Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.v061_rt"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.v061_rh"],
                    CONF_ROOM_VENTILATION_ENTITY: "number.v061_kwl",
                    CONF_ROOM_EXTRACT_FAN: "fan.v061_hrv",
                    CONF_STANDBY_RELEASE_POLICY: "apply_baseline_preset",
                    CONF_STANDBY_BASELINE_FAN_PCT: 40.0,
                },
            }
        ],
    )
    t1.add_to_hass(hass)
    assert await hass.config_entries.async_setup(t1.entry_id)
    await hass.async_block_till_done()

    # Foreign panel was preserved
    assert DASHBOARD_URL_PATH not in hass.data[LOVELACE_DATA].dashboards
    await async_sync_sidebar_dashboard(hass)
    assert DASHBOARD_URL_PATH not in hass.data[LOVELACE_DATA].dashboards

    # Capability gating: quiet_hours exists for circulation-only tent; speed sliders omitted for switch.*
    assert hass.states.get("switch.binary_circ_tent_quiet_hours") is not None
    assert hass.states.get("number.binary_circ_tent_minimum_circulation_speed") is None
    assert hass.states.get("number.binary_circ_tent_maximum_circulation_speed") is None

    # Exercise has_variable_circulation_fan across number.*, binary fan.*, and SET_SPEED fan.*
    hass.states.async_set("fan.v061_onoff_only", "on", {"supported_features": 0})
    fake_coord = SimpleNamespace(
        hass=hass,
        entry=SimpleNamespace(data={CONF_CIRCULATION_FANS: ["number.v061_kwl"]}),
    )
    assert has_variable_circulation_fan(fake_coord) is True  # type: ignore[arg-type]
    fake_coord.entry.data = {CONF_CIRCULATION_FANS: ["fan.v061_onoff_only"]}
    assert has_variable_circulation_fan(fake_coord) is False  # type: ignore[arg-type]
    fake_coord.entry.data = {CONF_CIRCULATION_FANS: ["fan.v061_hrv"]}
    assert has_variable_circulation_fan(fake_coord) is True  # type: ignore[arg-type]
    fake_coord.entry.data = {CONF_CIRCULATION_FANS: [""]}
    assert has_variable_circulation_fan(fake_coord) is False  # type: ignore[arg-type]

    # Switching to Standby honors standby_baseline_fan_pct=40% on fan.v061_hrv (NOT preset "low"!)
    arbiter = LungRoomDomainCoordinator.async_get(hass)
    room_rt = arbiter._rooms["shared_v061_room"]
    room_rt.was_standby = False
    calls.clear()
    await t1.runtime_data.coordinator.async_set_operating_mode(OperatingMode.STANDBY)
    await hass.async_block_till_done()
    assert any(
        c.domain == "fan" and c.service == "set_percentage" and c.data.get("percentage") == 40
        for c in calls
    )
    assert not any(c.service == "set_preset_mode" for c in calls)

    # Lung-room manual override surfaces on growbox manual_hold_ends_at & status attributes
    hass.states.async_set(
        "fan.v061_hrv",
        "on",
        {
            "percentage": 80,
            "preset_modes": ["low", "high"],
            "supported_features": int(FanEntityFeature.SET_SPEED | FanEntityFeature.PRESET_MODE),
        },
        context=Context(user_id="grower"),
    )
    await hass.async_block_till_done()
    await t1.runtime_data.coordinator.async_refresh()
    hold_st = hass.states.get("sensor.binary_circ_tent_manual_hold_ends")
    assert hold_st is not None and hold_st.state not in ("unknown", "unavailable")
    st = hass.states.get("sensor.binary_circ_tent_controller_status")
    assert st is not None
    assert st.attributes["manual_override_active"] is True
    assert "number.v061_kwl" in st.attributes["manual_override_actuators"]

    # Second tent joins shared room -> existing ventilation adapter instance is preserved
    orig_vent_adapter = room_rt.ventilation_adapter
    t2 = MockConfigEntry(
        domain=DOMAIN,
        title="Partner Tent",
        data={
            CONF_NAME: "Partner Tent",
            CONF_TEMP_SENSORS: ["sensor.v061_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.v061_h"],
            CONF_INITIAL_PHASE: "early_veg",
            CONF_OPERATING_MODE: "autopilot",
        },
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Shared V061 Room",
                "unique_id": "shared_v061_room",
                "data": {
                    CONF_ROOM_NAME: "Shared V061 Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.v061_rt"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.v061_rh"],
                    CONF_ROOM_VENTILATION_ENTITY: "number.v061_kwl",
                    CONF_ROOM_EXTRACT_FAN: "fan.v061_hrv",
                    CONF_STANDBY_RELEASE_POLICY: "apply_baseline_preset",
                    CONF_STANDBY_BASELINE_FAN_PCT: 40.0,
                },
            }
        ],
    )
    t2.add_to_hass(hass)
    assert await hass.config_entries.async_setup(t2.entry_id)
    await hass.async_block_till_done()
    assert arbiter._rooms["shared_v061_room"].ventilation_adapter is orig_vent_adapter

    # Unloading tent 1 keeps room's own StartupGraceTracker alive for tent 2
    assert await hass.config_entries.async_unload(t1.entry_id)
    assert "shared_v061_room" in arbiter._rooms
    assert await hass.config_entries.async_unload(t2.entry_id)
    assert "shared_v061_room" not in arbiter._rooms


def _install_blueprint_for_test(config_dir: str, bp_rel: str) -> dict[str, Any]:
    """Load, validate, and copy a repository blueprint into the HA test config directory."""
    from pathlib import Path

    from homeassistant.util.yaml import load_yaml_dict

    repo_root = Path(__file__).resolve().parents[3]
    bp_path = repo_root / "blueprints" / "automation" / bp_rel
    assert bp_path.is_file()
    bp_raw = load_yaml_dict(str(bp_path))
    target_bp = Path(config_dir) / "blueprints" / "automation" / bp_rel
    target_bp.parent.mkdir(parents=True, exist_ok=True)
    target_bp.write_text(bp_path.read_text(encoding="utf-8"), encoding="utf-8")
    return bp_raw


async def test_device_fault_detection_and_critical_safety_alerts_blueprint(
    hass: HomeAssistant,
    freezer: Any,
    tmp_path: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify device_fault branches, lung-room mold targeting, and end-to-end blueprint alerts."""
    from homeassistant.components.blueprint.schemas import BLUEPRINT_SCHEMA
    from homeassistant.components.fan import FanEntityFeature
    from homeassistant.const import STATE_UNAVAILABLE
    from homeassistant.helpers.condition import async_from_config as async_cond_from_config
    from homeassistant.helpers.trigger import async_validate_trigger_config
    from homeassistant.setup import async_setup_component
    from homeassistant.util import dt as dt_util
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.const import (
        CONF_ROOM_DEHUMIDIFIER,
        CONF_ROOM_HUMIDITY_SENSORS,
        CONF_ROOM_NAME,
        CONF_ROOM_TEMP_SENSORS,
        CONF_STANDBY_RELEASE_POLICY,
        CONF_TENT_DOOR_SENSOR,
        SUBENTRY_TYPE_LUNG_ROOM,
    )

    monkeypatch.setattr(hass.config, "config_dir", str(tmp_path))
    freezer.move_to(datetime(2026, 6, 15, 9, 0, tzinfo=dt_util.get_default_time_zone()))

    # 1) Validate blueprint YAML schema directly against Home Assistant's BLUEPRINT_SCHEMA
    bp_rel = "kraut_control/critical_safety_alerts.yaml"
    bp_raw = await hass.async_add_executor_job(
        _install_blueprint_for_test,
        hass.config.config_dir,
        bp_rel,
    )
    BLUEPRINT_SCHEMA(bp_raw)

    persistent_calls: list[dict[str, Any]] = []
    notify_calls: list[dict[str, Any]] = []

    async def _on_persistent(call: Any) -> None:
        persistent_calls.append(dict(call.data))

    async def _on_notify(call: Any) -> None:
        notify_calls.append(dict(call.data))

    async def _noop(_call: Any) -> None:
        return None

    hass.services.async_register("persistent_notification", "create", _on_persistent)
    hass.services.async_register("notify", "send_message", _on_notify)
    for dom, srvs in (
        ("light", ("turn_on", "turn_off")),
        ("fan", ("turn_on", "turn_off", "set_percentage")),
        ("humidifier", ("turn_on", "turn_off")),
        ("switch", ("turn_on", "turn_off")),
    ):
        for srv in srvs:
            if not hass.services.has_service(dom, srv):
                hass.services.async_register(dom, srv, _noop)

    hass.states.async_set("sensor.bp_t", "24.0")
    hass.states.async_set("sensor.bp_h", "55.0")
    hass.states.async_set("sensor.bp_rt", "21.0")
    hass.states.async_set("sensor.bp_rh", "50.0")
    hass.states.async_set("sensor.bp_power", "220.0")
    hass.states.async_set("binary_sensor.bp_door", "off")
    hass.states.async_set("light.bp_led", "on")
    hass.states.async_set(
        "fan.bp_exhaust",
        "on",
        {"percentage": 40, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    hass.states.async_set("humidifier.bp_hum", "off")
    hass.states.async_set("switch.bp_room_dehum", "off")
    hass.states.async_set("notify.grower_phone", "2026-12-10T10:00:00+00:00")

    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Blueprint Tent",
        data={
            CONF_NAME: "Blueprint Tent",
            CONF_TEMP_SENSORS: ["sensor.bp_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.bp_h"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_flower",
            CONF_PHASE_DAY: 10,
            CONF_GROW_LIGHT: "light.bp_led",
            CONF_LIGHTS_ON_TIME: "00:00:00",
            CONF_EXHAUST_FAN: "fan.bp_exhaust",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
            CONF_HUMIDIFIER: "humidifier.bp_hum",
            CONF_OPERATING_MODE: "autopilot",
        },
        options={
            CONF_POWER_SENSOR: "sensor.bp_power",
            CONF_TENT_DOOR_SENSOR: "binary_sensor.bp_door",
        },
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Blueprint Room",
                "unique_id": "blueprint_room",
                "data": {
                    CONF_ROOM_NAME: "Blueprint Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.bp_rt"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.bp_rh"],
                    CONF_ROOM_DEHUMIDIFIER: "switch.bp_room_dehum",
                    CONF_MAX_ROOM_RH_PCT: 62.0,
                    CONF_STANDBY_RELEASE_POLICY: "release_only",
                },
            }
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    fault_eid = "binary_sensor.blueprint_tent_device_or_sensor_fault"

    # During startup grace window, even unavailable sensors do NOT trip device_fault!
    hass.states.async_set("sensor.bp_t", STATE_UNAVAILABLE)
    await coord.async_refresh()
    assert hass.states.get(fault_eid).state == "off"  # type: ignore[union-attr]
    hass.states.async_set("sensor.bp_t", "24.0")
    await coord.async_refresh()

    # Expire startup grace window
    entry.runtime_data.startup_grace._started_monotonic = -1000.0
    await coord.async_refresh()
    assert hass.states.get(fault_eid).state == "off"  # type: ignore[union-attr]

    # Resolve devices for Blueprint Tent and Blueprint Room
    dev_reg = dr.async_get(hass)
    tent_dev = dev_reg.async_get_device_by_identifier((DOMAIN, entry.entry_id), entry.entry_id)
    assert tent_dev is not None
    lung_sub = coord.lung_room_subentry
    assert lung_sub is not None
    room_dev = dev_reg.async_get_device_by_identifier(
        (DOMAIN, f"{entry.entry_id}_{lung_sub.subentry_id}"),
        entry.entry_id,
    )
    assert room_dev is not None

    # Validate condensation_risk trigger & condition also target Lung-Room devices
    lung_trigs = await async_validate_trigger_config(
        hass,
        [
            {
                "platform": f"{DOMAIN}.condensation_risk",
                "target": {"device_id": room_dev.id},
                "options": {"behavior": "each", "for": "00:00:00"},
            },
            {
                "platform": f"{DOMAIN}.device_fault",
                "target": {"device_id": tent_dev.id},
                "options": {"behavior": "each", "for": "00:00:00"},
            },
        ],
    )
    assert len(lung_trigs) == 2

    fault_cond = await async_cond_from_config(
        hass,
        {
            "condition": f"{DOMAIN}.device_fault",
            "target": {"device_id": tent_dev.id},
            "options": {"behavior": "any"},
        },
    )
    room_mold_cond = await async_cond_from_config(
        hass,
        {
            "condition": f"{DOMAIN}.condensation_risk",
            "target": {"device_id": room_dev.id},
            "options": {"behavior": "any"},
        },
    )
    assert fault_cond(hass) is False
    assert room_mold_cond(hass) is False

    # Set up real Home Assistant automation using our blueprint!
    assert await async_setup_component(
        hass,
        "automation",
        {
            "automation": [
                {
                    "alias": "KrautControl Critical Alerts Test",
                    "use_blueprint": {
                        "path": bp_rel,
                        "input": {
                            "monitored_devices": [tent_dev.id, room_dev.id],
                            "notify_entities": ["notify.grower_phone"],
                            "create_persistent_notification": True,
                            "include_device_fault": True,
                            "fault_for": "00:00:00",
                            "include_mold_risk": True,
                            "mold_for": "00:00:00",
                            "include_irrigation_lockout": True,
                        },
                    },
                }
            ]
        },
    )
    await hass.async_block_till_done()

    # A) Actuator outage fires device_fault trigger & sends blueprint notification!
    hass.states.async_set("fan.bp_exhaust", STATE_UNAVAILABLE)
    await coord.async_refresh()
    await hass.async_block_till_done()
    fault_st = hass.states.get(fault_eid)
    assert fault_st is not None and fault_st.state == "on"
    assert fault_cond(hass) is True
    assert "actuator_unavailable" in fault_st.attributes["fault_reasons"]
    assert "fan.bp_exhaust" in fault_st.attributes["affected_entities"]
    assert any("Device or sensor fault" in c["title"] for c in persistent_calls)
    assert any(
        "fan.bp_exhaust" in c["message"] and c["entity_id"] == ["notify.grower_phone"]
        for c in notify_calls
    )

    # Restore exhaust fan -> device_fault clears
    hass.states.async_set(
        "fan.bp_exhaust",
        "on",
        {"percentage": 40, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    await coord.async_refresh()
    assert hass.states.get(fault_eid).state == "off"  # type: ignore[union-attr]

    # B) Lung Room mold risk fires condensation_risk trigger & sends blueprint notification!
    persistent_calls.clear()
    notify_calls.clear()
    hass.states.async_set("sensor.bp_rh", "78.0")
    await coord.async_refresh()
    await hass.async_block_till_done()
    assert room_mold_cond(hass) is True
    assert any("Condensation / mold risk" in c["title"] for c in persistent_calls)
    assert any("mold" in c["title"].lower() for c in notify_calls)
    hass.states.async_set("sensor.bp_rh", "50.0")
    await coord.async_refresh()

    # C) Cover remaining device_fault branches: sensor_degraded, lung room sensor/actuator,
    # auxiliary sensor_unavailable, empty_tank, grow_light_no_power, grow_light_stuck_on
    hass.states.async_set("sensor.bp_t", STATE_UNAVAILABLE)
    hass.states.async_set("sensor.bp_rt", STATE_UNAVAILABLE)
    hass.states.async_set("switch.bp_room_dehum", STATE_UNAVAILABLE)
    hass.states.async_set("binary_sensor.bp_door", STATE_UNAVAILABLE)
    await coord.async_refresh()
    st_multi = hass.states.get(fault_eid)
    assert st_multi is not None and st_multi.state == "on"
    assert set(st_multi.attributes["fault_reasons"]) >= {
        "sensor_degraded",
        "lung_room_sensor_unavailable",
        "lung_room_actuator_unavailable",
        "sensor_unavailable",
    }

    # Restore sensors and test empty_tank + grow_light_no_power
    hass.states.async_set("sensor.bp_t", "24.0")
    hass.states.async_set("sensor.bp_rt", "21.0")
    hass.states.async_set("switch.bp_room_dehum", "off")
    hass.states.async_set("binary_sensor.bp_door", "off")
    hass.states.async_set("sensor.bp_h", "25.0")
    hass.states.async_set("humidifier.bp_hum", "on")
    hass.states.async_set("sensor.bp_power", "0.0")
    entry.runtime_data.adapters["humidifier.bp_hum"]._power_sensor_entity_id = "sensor.bp_power"
    entry.runtime_data.adapters["light.bp_led"]._power_sensor_entity_id = "sensor.bp_power"
    freezer.tick(timedelta(minutes=2))
    await coord.async_refresh()
    st_hw = hass.states.get(fault_eid)
    assert st_hw is not None and st_hw.state == "on"
    assert "empty_tank" in st_hw.attributes["fault_reasons"]
    assert "grow_light_no_power" in st_hw.attributes["fault_reasons"]

    # Test grow_light_stuck_on during drying dark period
    await coord.async_select_phase_option("drying")
    hass.states.async_set("sensor.bp_power", "150.0")
    hass.states.async_set("humidifier.bp_hum", "off")
    await coord.async_refresh()
    st_stuck = hass.states.get(fault_eid)
    assert st_stuck is not None and st_stuck.state == "on"
    assert "grow_light_stuck_on" in st_stuck.attributes["fault_reasons"]

    # D) Dark-period flowering light-leak trigger, condition, binary_sensor, & blueprint alert!
    await coord.async_select_phase_option("early_flower")
    hass.states.async_set("sensor.bp_power", "0.0")
    hass.states.async_set("light.bp_led", "off")
    # Move lights_on_time to 18:00 so 12:00 local is inside the 12/12 flowering dark period
    hass.config_entries.async_update_entry(
        entry,
        data={**entry.data, CONF_LIGHTS_ON_TIME: "18:00:00"},
    )
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator

    light_leak_eid = "binary_sensor.blueprint_tent_flowering_dark_period_light_leak"
    assert hass.states.get(light_leak_eid) is not None
    assert hass.states.get(light_leak_eid).state == "off"  # type: ignore[union-attr]

    all_eids = {s.entity_id for s in hass.states.async_all()}
    ll_trig = DarkPeriodLightLeakTrigger(
        hass,
        TriggerConfig(
            key=f"{DOMAIN}.dark_period_light_leak",
            target={"entity_id": sorted(all_eids)},
            options={},
        ),
    )
    assert light_leak_eid in ll_trig.entity_filter(all_eids)
    ll_cond = DarkPeriodLightLeakCondition(
        hass,
        ConditionConfig(target={"entity_id": sorted(all_eids)}, options={"behavior": "any"}),
    )
    assert light_leak_eid in ll_cond.entity_filter(all_eids)
    ll_cond.async_unload()

    persistent_calls.clear()
    notify_calls.clear()
    hass.states.async_set("binary_sensor.bp_door", "on")
    await hass.async_block_till_done()
    assert hass.states.get(light_leak_eid).state == "on"  # type: ignore[union-attr]
    assert any("light leak" in c["title"].lower() for c in persistent_calls)
    assert any("light leak" in c["title"].lower() for c in notify_calls)


async def test_v080_dropdown_drying_archive_thermostat_sync_slider_coupling_and_de_dashboard(
    hass: HomeAssistant,
    tmp_path: Any,
    freezer: Any,
) -> None:
    """Verify dropdown-drying archive safety, thermostat->offset sync, slider coupling, & DE UI."""
    from homeassistant.components.climate import (
        ATTR_TARGET_TEMP_HIGH,
        ATTR_TARGET_TEMP_LOW,
        SERVICE_SET_TEMPERATURE,
    )
    from homeassistant.components.climate import (
        DOMAIN as CLIMATE_DOMAIN,
    )
    from homeassistant.components.lovelace import LovelaceData
    from homeassistant.components.lovelace.const import LOVELACE_DATA, MODE_STORAGE
    from homeassistant.core import Context
    from homeassistant.util import dt as dt_util

    freezer.move_to(datetime(2026, 6, 15, 12, 0, tzinfo=dt_util.get_default_time_zone()))

    from custom_components.kraut_control.const import (
        CONF_AUTO_EXPORT_ON_FINISH,
        CONF_CIRCULATION_FANS,
        CONF_EXHAUST_FAN,
        CONF_PPFD_SENSOR,
        CONF_TENT_DOOR_SENSOR,
        DASHBOARD_URL_PATH,
        OPT_DAY_TEMP_OFFSET_C,
        OPT_LIGHT_INTENSITY_MODE,
        OPT_MAX_CIRCULATION_PCT,
        OPT_MAX_EXHAUST_PCT,
        OPT_MIN_CIRCULATION_PCT,
        OPT_MIN_EXHAUST_PCT,
        OPT_VPD_OFFSET_KPA,
    )
    from custom_components.kraut_control.engine.models import ControllerStatus
    from custom_components.kraut_control.frontend import status_tile_color

    hass.config.config_dir = str(tmp_path)
    hass.data[LOVELACE_DATA] = LovelaceData(
        resource_mode=MODE_STORAGE,
        dashboards={None: None},  # type: ignore[dict-item]
        resources=None,  # type: ignore[arg-type]
        yaml_dashboards={},
    )
    hass.states.async_set("fan.exh_v080", "on", {"percentage": 35, "supported_features": 1})
    hass.states.async_set("fan.circ_v080", "on", {"percentage": 30, "supported_features": 1})
    hass.states.async_set("binary_sensor.door_v080", "off")
    hass.states.async_set("sensor.ppfd_v080", "2.0")

    tent = await _create_tent(hass, "V080 Tent")
    hass.config_entries.async_update_entry(
        tent,
        data={
            **tent.data,
            CONF_EXHAUST_FAN: "fan.exh_v080",
            CONF_CIRCULATION_FANS: ["fan.circ_v080"],
        },
        options={
            **tent.options,
            CONF_AUTO_EXPORT_ON_FINISH: True,
            CONF_TENT_DOOR_SENSOR: "binary_sensor.door_v080",
            CONF_PPFD_SENSOR: "sensor.ppfd_v080",
            OPT_LIGHT_INTENSITY_MODE: "ppfd_target",
        },
    )
    await hass.async_block_till_done()
    # Single-tent reload kept sidebar dashboard registered continuously!
    assert DASHBOARD_URL_PATH in hass.data[LOVELACE_DATA].dashboards

    coord = tent.runtime_data.coordinator
    now = datetime.now(tz=UTC)

    # 1) Archive Run #1 normally, then grow Run #2, switch to 'drying' via dropdown (NOT finish_run),
    # and call start_new_run -> Run #2 MUST be archived (Run #1 untouched)!
    coord.stored_state.current_run_name = "Run One"
    await coord.async_finish_run(
        next_phase=coord.stored_state.active_phase.__class__("drying"),
        save_export=True,
    )
    await coord.async_start_new_run(run_name="Run Two")
    assert coord.stored_state.current_run_id == "run-002"

    coord.stored_state.counters = coord.stored_state.counters.__class__(
        run_started_at=now - timedelta(days=75),
        phase_started_at=now - timedelta(days=50),
        energy_kwh_current_run=190.0,
        last_tick_utc=now - timedelta(seconds=30),
    )
    # Grower switches Growth Phase dropdown to drying instead of calling finish_run
    await coord.async_select_phase_option("drying")
    assert len(coord.stored_state.run_history) == 1
    # 8 days later, grower clicks Finish Run (curing) -> archives Run Two without clobbering Run One!
    await coord.async_finish_run(
        next_phase=coord.stored_state.active_phase.__class__("curing"),
    )
    await coord.async_start_new_run(
        run_name="Run Three",
        initial_phase=coord.stored_state.active_phase.__class__("early_flower"),
    )
    assert len(coord.stored_state.run_history) == 2
    assert coord.stored_state.run_history[0].run_name == "Run One"
    assert coord.stored_state.run_history[1].run_name == "Run Two"
    assert coord.stored_state.run_history[1].drying_days is not None

    # Also test dropdown -> drying -> start_new_run directly on Run Three
    coord.stored_state.counters = coord.stored_state.counters.__class__(
        run_started_at=now - timedelta(days=20),
        phase_started_at=now - timedelta(days=10),
        energy_kwh_current_run=55.0,
        last_tick_utc=now - timedelta(seconds=30),
    )
    await coord.async_select_phase_option("drying")
    await coord.async_start_new_run(
        run_name="Run Four", initial_phase=coord.stored_state.active_phase.__class__("early_flower")
    )
    assert len(coord.stored_state.run_history) == 3

    # Expire startup grace -> occluded PPFD sensor (2.0 µmol while LED is on) surfaces in device_fault!
    tent.runtime_data.startup_grace._started_monotonic = -1000.0
    await coord.async_update_option_value(OPT_VPD_OFFSET_KPA, 0.1)
    assert "ppfd_sensor_occluded" in coord.data.device_fault_reasons

    # 2) Thermostat writes directly to OPT_DAY_TEMP_OFFSET_C (single source of truth!)
    await hass.services.async_call(
        CLIMATE_DOMAIN,
        SERVICE_SET_TEMPERATURE,
        {
            ATTR_ENTITY_ID: "climate.v080_tent_climate",
            ATTR_TARGET_TEMP_LOW: 25.5,
            ATTR_TARGET_TEMP_HIGH: 26.5,
        },
        blocking=True,
    )
    assert tent.options[OPT_DAY_TEMP_OFFSET_C] == pytest.approx(1.5)

    # 3) Min/max speed slider coupling maintains min <= max in both directions
    await coord.async_update_option_value(OPT_MAX_EXHAUST_PCT, 50.0)
    await coord.async_update_option_value(OPT_MIN_EXHAUST_PCT, 70.0)
    assert tent.options[OPT_MAX_EXHAUST_PCT] == pytest.approx(70.0)
    await coord.async_update_option_value(OPT_MAX_EXHAUST_PCT, 40.0)
    assert tent.options[OPT_MIN_EXHAUST_PCT] == pytest.approx(40.0)

    await coord.async_update_option_value(OPT_MAX_CIRCULATION_PCT, 45.0)
    await coord.async_update_option_value(OPT_MIN_CIRCULATION_PCT, 60.0)
    assert tent.options[OPT_MAX_CIRCULATION_PCT] == pytest.approx(60.0)
    await coord.async_update_option_value(OPT_MAX_CIRCULATION_PCT, 35.0)
    assert tent.options[OPT_MIN_CIRCULATION_PCT] == pytest.approx(35.0)

    # 4) Manual Hold survives a full ConfigEntry reload!
    hass.states.async_set(
        "fan.exh_v080",
        "on",
        {"percentage": 80, "supported_features": 1},
        context=Context(user_id="grower"),
    )
    await hass.async_block_till_done()
    assert tent.runtime_data.override_tracker.is_on_hold("fan.exh_v080") is True
    assert await hass.config_entries.async_reload(tent.entry_id)
    await hass.async_block_till_done()
    assert tent.runtime_data.override_tracker.is_on_hold("fan.exh_v080") is True

    # 5) German dashboard localization + status_tile_color coverage + Advisor state_content
    orig_lang = hass.config.language
    try:
        hass.config.language = "de"
        await tent.runtime_data.coordinator.async_set_operating_mode(
            tent.runtime_data.state.operating_mode.__class__("advisor")
        )
        de_dash = build_dashboard_config(hass)
        headings = [
            sec["cards"][0].get("heading")
            for sec in de_dash["views"][0]["sections"]
            if sec["cards"]
        ]
        assert "Blätterdach & Blatt-VPD" in headings
        status_cards = [
            c
            for c in de_dash["views"][0]["sections"][0]["cards"]
            if c.get("type") == "custom:kraut-control-status-card"
            and "controller_status" in str(c.get("entity"))
        ]
        assert len(status_cards) == 1
        assert status_cards[0]["resume_entity"] == "button.v080_tent_resume_autopilot"
    finally:
        hass.config.language = orig_lang

    assert status_tile_color(ControllerStatus.EMERGENCY_LEAK_LOCKOUT) == "red"
    assert status_tile_color(ControllerStatus.FAULT_EMPTY_TANK) == "red"
    assert status_tile_color(ControllerStatus.MANUAL_OVERRIDE) == "orange"
    assert status_tile_color(ControllerStatus.OUT_OF_RANGE) == "amber"
    assert status_tile_color(ControllerStatus.PAUSED_MAINTENANCE) == "amber"
    assert status_tile_color(ControllerStatus.COOLING_PASSIVE) == "blue"
    assert status_tile_color(ControllerStatus.ADVISOR_OBSERVING) == "cyan"
    assert status_tile_color(ControllerStatus.STANDBY) == "grey"
    assert status_tile_color(ControllerStatus.OPTIMAL) == "green"

    # Removing the sole growbox removes the sidebar dashboard cleanly
    assert await hass.config_entries.async_remove(tent.entry_id)
    assert DASHBOARD_URL_PATH not in hass.data[LOVELACE_DATA].dashboards


async def test_dashboard_tabs_and_short_card_names(hass: HomeAssistant) -> None:
    """Verify views show icon+title and cards omit the growbox prefix."""
    t1 = await _create_tent(hass, "Growbox Andi")
    t2 = await _create_tent(hass, "Drying Tent")

    # Add two curing containers to verify subtitle headings when >1 jar exists
    for idx, jar_name in enumerate(("Jar Alpha", "Jar Beta"), start=1):
        hass.states.async_set(f"sensor.jar_{idx}_rh", "61.0")
        sub = await hass.config_entries.subentries.async_init(
            (t1.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
            context={"source": "user"},
        )
        res = await hass.config_entries.subentries.async_configure(
            sub["flow_id"],
            {
                CONF_CONTAINER_NAME: jar_name,
                CONF_CONTAINER_HUMIDITY_SENSOR: f"sensor.jar_{idx}_rh",
                CONF_BURP_ALERT_RH_PCT: 62.0,
            },
        )
        assert res.get("type") == "create_entry"
    await hass.async_block_till_done()

    # Customize one entity's name in the registry to verify user overrides win
    from homeassistant.helpers import entity_registry as er

    ent_reg = er.async_get(hass)
    ent_reg.async_update_entity("select.growbox_andi_operating_mode", name="Custom Mode")

    dash = build_dashboard_config(hass)
    # Overview + 2*(main + journal + devices) + Field Guide = 8 views (4 top-level tabs + 4 subviews)
    assert len(dash["views"]) == 8
    for view in dash["views"]:
        assert view.get("icon")
        assert view.get("title")
        if not view.get("subview"):
            assert view.get("show_icon_and_title") is True

    tent_view = dash["views"][1]
    devices_subview = dash["views"][3]
    all_cards = [card for sec in tent_view["sections"] for card in sec["cards"]]
    by_entity = {
        (c.get("type"), c.get("entity")): c for c in all_cards if isinstance(c.get("entity"), str)
    }

    # W-03: Main tent Cockpit heading omits redundant growbox name prefix
    assert tent_view["sections"][0]["cards"][0]["heading"] == "Cockpit"
    # W-48: No duplicate Temp/RH/VPD tiles in Cockpit (kept in Multi-Tent Overview & Canopy)
    cockpit_entities = {c.get("entity") for c in tent_view["sections"][0]["cards"]}
    assert "sensor.growbox_andi_canopy_temperature" not in cockpit_entities
    assert "sensor.growbox_andi_canopy_humidity" not in cockpit_entities
    assert "sensor.growbox_andi_leaf_vpd" not in cockpit_entities

    status_card = by_entity[
        ("custom:kraut-control-status-card", "sensor.growbox_andi_controller_status")
    ]
    assert status_card["resume_entity"] == "button.growbox_andi_resume_autopilot"
    st_obj = hass.states.get("sensor.growbox_andi_controller_status")
    assert st_obj is not None
    assert isinstance(st_obj.attributes.get("status_reason"), str)
    assert st_obj.attributes["status_reason"] != ""
    assert by_entity[("tile", "select.growbox_andi_operating_mode")]["name"] == "Custom Mode"
    assert by_entity[("gauge", "sensor.growbox_andi_leaf_vpd")]["name"] == "Leaf VPD (1.20–1.40)"
    # W-06: Climate history chart replaces the 3 unnamed standard sensor sparklines below Leaf VPD gauge
    canopy_cards = tent_view["sections"][1]["cards"]
    assert all(c.get("type") != "sensor" for c in canopy_cards)
    chart_cards = [
        c for c in canopy_cards if c.get("type") == "custom:kraut-control-climate-chart-card"
    ]
    assert len(chart_cards) == 1
    assert chart_cards[0]["growbox"] == "Growbox Andi"
    assert chart_cards[0]["show_header"] is False

    # W-60: growbox_climate moved to Devices & Control subview with clear temporary offset framing
    assert ("tile", "climate.growbox_andi_climate") not in by_entity
    devices_cards = [card for sec in devices_subview["sections"] for card in sec["cards"]]
    climate_card = next(
        c for c in devices_cards if c.get("entity") == "climate.growbox_andi_climate"
    )
    assert climate_card["name"] == "Temporary phase offset"
    assert climate_card["features"] == [{"type": "target-temperature"}]

    # Per-user language override produces German headings & labels regardless of hass.config.language
    dash_de_override = build_dashboard_config(hass, language="de")
    assert dash_de_override["views"][0]["title"] == "Alle Growboxen"
    assert dash_de_override["views"][-1]["title"] == "Kraut-Guide"

    # Multi-tent overview surfaces conditional safety alerts (condensation_risk, device_fault, sensor_degraded)
    overview_entities = {
        c.get("entity")
        for sec in dash["views"][0]["sections"]
        for c in sec["cards"]
        if isinstance(c.get("entity"), str)
    }
    assert "binary_sensor.growbox_andi_condensation_mold_risk" in overview_entities
    assert "binary_sensor.growbox_andi_device_or_sensor_fault" in overview_entities
    assert "binary_sensor.growbox_andi_sensor_fusion_degraded" in overview_entities

    # Curing phase hides Leaf VPD gauge & sparkline (no target VPD band in curing)
    await t2.runtime_data.coordinator.async_select_phase_option("curing")
    await hass.async_block_till_done()
    dash_curing = build_dashboard_config(hass)
    t2_view = next(v for v in dash_curing["views"] if v["title"] == "Drying Tent")
    t2_canopy_cards = t2_view["sections"][1]["cards"]
    assert all(c.get("type") != "gauge" for c in t2_canopy_cards)
    assert all(
        not (c.get("type") == "sensor" and "leaf_vpd" in str(c.get("entity")))
        for c in t2_canopy_cards
    )

    # Multi-line reactive status card replaces single-line truncated status tiles (W-01)
    status_cards = [
        c
        for c in dash["views"][1]["sections"][0]["cards"]
        if c.get("entity") == "sensor.growbox_andi_controller_status"
    ]
    assert len(status_cards) == 1
    st_card = status_cards[0]
    assert st_card["type"] == "custom:kraut-control-status-card"
    assert st_card["resume_entity"] == "button.growbox_andi_resume_autopilot"
    assert st_card["grid_options"] == {"columns": "full", "rows": "auto"}

    # Overview view also uses the multi-line status card per tent
    overview_status_cards = [
        c
        for sec in dash["views"][0]["sections"]
        for c in sec["cards"]
        if c.get("type") == "custom:kraut-control-status-card"
    ]
    assert len(overview_status_cards) == 2

    fault_tile = next(
        c
        for c in dash["views"][1]["sections"][0]["cards"]
        if c.get("entity") == "binary_sensor.growbox_andi_device_or_sensor_fault"
    )
    assert fault_tile["state_content"] == ["state", "fault_summary"]

    # No entity card on the tent view should be prefixed with the growbox name
    for (ctype, _eid), card in by_entity.items():
        if ctype in ("tile", "gauge", "sensor", "thermostat"):
            assert not str(card.get("name", "")).startswith("Growbox Andi")

    subtitles = [
        c.get("heading")
        for c in all_cards
        if c.get("type") == "heading" and c.get("heading_style") == "subtitle"
    ]
    assert "Jar Alpha" in subtitles
    assert "Jar Beta" in subtitles

    assert await hass.config_entries.async_unload(t1.entry_id)
    assert await hass.config_entries.async_unload(t2.entry_id)


async def test_ai_grow_check_blueprint_schema_validation(
    hass: HomeAssistant,
    tmp_path: Any,
) -> None:
    """Validate optional ai_grow_check.yaml against Home Assistant's real BLUEPRINT_SCHEMA."""
    from homeassistant.components.blueprint.schemas import BLUEPRINT_SCHEMA

    bp_raw = await hass.async_add_executor_job(
        _install_blueprint_for_test,
        str(tmp_path),
        "kraut_control/ai_grow_check.yaml",
    )
    validated = BLUEPRINT_SCHEMA(bp_raw)
    assert validated["blueprint"]["domain"] == "automation"


async def test_repairs_cross_domain_rebind_optional_unbind_errors_and_localization(
    hass: HomeAssistant,
) -> None:
    """Verify Repair UX: cross-domain rebind, optional unbind, error handling, & localization."""
    from homeassistant.data_entry_flow import FlowResultType
    from homeassistant.exceptions import HomeAssistantError
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.const import (
        CONF_CONTAINER_HUMIDITY_SENSOR,
        CONF_CONTAINER_NAME,
        CONF_HUMIDIFIER,
        CONF_IR_LEAF_TEMP_SENSOR,
        CONF_IRRIGATION_ACTUATOR,
        CONF_IRRIGATION_MODE,
        CONF_ROOM_HUMIDITY_SENSORS,
        CONF_ROOM_NAME,
        CONF_ROOM_TEMP_SENSORS,
        CONF_SOIL_MOISTURE_SENSOR,
        CONF_WINDOW_SENSORS,
        CONF_ZONE_NAME,
        IRRIGATION_MODE_MOISTURE_AUTOPILOT,
        SUBENTRY_TYPE_CURING_CONTAINER,
        SUBENTRY_TYPE_IRRIGATION_ZONE,
        SUBENTRY_TYPE_LUNG_ROOM,
    )
    from custom_components.kraut_control.engine import (
        IrrigationZonePersistentState,
        IrrigationZoneStatus,
    )
    from custom_components.kraut_control.repairs import (
        CONF_REMOVE_ENTITY,
        CONF_REPLACEMENT_ENTITY,
        AcInfinityConflictRepairFlow,
        IrrigationLockoutRepairFlow,
        RebindMissingEntityRepairFlow,
        _can_unbind_entity,
        _localize_lockout_reason,
        _resolve_allowed_domains,
    )
    from custom_components.kraut_control.store import KrautControlStore

    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Repair Tent",
        data={
            CONF_NAME: "Repair Tent",
            CONF_TEMP_SENSORS: ["sensor.t_req"],
            CONF_HUMIDITY_SENSORS: ["sensor.h_req"],
            CONF_HUMIDIFIER: "switch.old_hum_plug",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_OPERATING_MODE: "autopilot",
        },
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

    sibling = MockConfigEntry(
        domain=DOMAIN,
        title="Repair Sibling",
        data={
            CONF_NAME: "Repair Sibling",
            CONF_TEMP_SENSORS: ["sensor.t_sib"],
            CONF_HUMIDITY_SENSORS: ["sensor.h_sib"],
        },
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
    assert err_cross.get("errors") == {CONF_REPLACEMENT_ENTITY: "replacement_or_remove_required"}
    done_cross = await f_cross.async_step_init(
        {CONF_REPLACEMENT_ENTITY: "humidifier.new_smart_hum"}
    )
    assert done_cross.get("type") is FlowResultType.CREATE_ENTRY
    assert entry.data[CONF_HUMIDIFIER] == "humidifier.new_smart_hum"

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

    # Required entity form has no remove_entity toggle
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
    assert (await f_uis_missing.async_step_init()).get("reason") == "entry_not_found"

    async def _fail_select(_call: Any) -> None:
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
            "reason": _localize_lockout_reason("de", "locked_no_moisture_response"),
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
    assert _localize_lockout_reason("en", "unknown_reason") == "unknown_reason"


async def test_dashboard_omits_disabled_entities(hass: HomeAssistant) -> None:
    """Verify disabled KrautControl entities are omitted from the generated dashboard."""
    from homeassistant.helpers import entity_registry as er
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.frontend import build_dashboard_config

    hass.states.async_set("sensor.dash_dis_t", "24.0")
    hass.states.async_set("sensor.dash_dis_h", "55.0")
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Disabled Entity Tent",
        data={
            CONF_NAME: "Disabled Entity Tent",
            CONF_TEMP_SENSORS: ["sensor.dash_dis_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.dash_dis_h"],
            CONF_INITIAL_PHASE: "early_veg",
            CONF_OPERATING_MODE: "autopilot",
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    ent_reg = er.async_get(hass)
    target_eid = "sensor.disabled_entity_tent_canopy_temperature"
    assert target_eid in str(build_dashboard_config(hass))
    ent_reg.async_update_entity(target_eid, disabled_by=er.RegistryEntryDisabler.USER)
    assert target_eid not in str(build_dashboard_config(hass))
    assert await hass.config_entries.async_unload(entry.entry_id)


async def test_dashboard_grid_alignment_external_names_split_sections_and_dedup(
    hass: HomeAssistant,
) -> None:
    """Verify AP 3: external friendly names, split lighting/airflow, 12-col grid pairs, & dedup."""
    from homeassistant.helpers import entity_registry as er
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.const import (
        CONF_CIRCULATION_FANS,
        CONF_EC_SENSOR,
        CONF_EXHAUST_FAN,
        CONF_HUMIDIFIER,
        CONF_IRRIGATION_ACTUATOR,
        CONF_IRRIGATION_MODE,
        CONF_MAX_ROOM_RH_PCT,
        CONF_PH_SENSOR,
        CONF_POWER_SENSOR,
        CONF_PPFD_SENSOR,
        CONF_ROOM_DEHUMIDIFIER,
        CONF_ROOM_HUMIDITY_SENSORS,
        CONF_ROOM_NAME,
        CONF_ROOM_TEMP_SENSORS,
        CONF_ROOM_VENTILATION_ENTITY,
        CONF_SOIL_MOISTURE_SENSOR,
        CONF_SUBSTRATE_TYPE,
        CONF_WATER_TEMP_SENSOR,
        CONF_WINDOW_SENSORS,
        CONF_ZONE_NAME,
        IRRIGATION_MODE_INTERVAL,
        SUBENTRY_TYPE_IRRIGATION_ZONE,
        SUBENTRY_TYPE_LUNG_ROOM,
    )
    from custom_components.kraut_control.frontend import build_dashboard_config

    def _simulate_section_rows(cards: list[dict[str, Any]]) -> dict[str, tuple[int, int, int]]:
        """Map entity_id -> (row_idx, col_offset, col_span) for non-visibility-gated cards."""
        positions: dict[str, tuple[int, int, int]] = {}
        row = 0
        col = 0
        for card in cards:
            if card.get("visibility") is not None:
                continue
            ctype = card.get("type")
            if ctype in ("heading", "markdown", "gauge", "logbook", "picture-entity"):
                span = 12
            else:
                raw_cols = card.get("grid_options", {}).get("columns", 6)
                span = 12 if raw_cols == "full" else int(raw_cols)
            if col + span > 12:
                row += 1
                col = 0
            eid = card.get("entity")
            if isinstance(eid, str):
                positions[eid] = (row, col, span)
            col += span
            if col >= 12:
                row += 1
                col = 0
        return positions

    # Register external entities in entity registry with generic sub-names to verify no stripping
    ent_reg = er.async_get(hass)
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "exh_lvl",
        suggested_object_id="exhaust_lvl",
        original_name="On power level",
    )
    ent_reg.async_get_or_create(
        "binary_sensor", "zigbee", "win_1", suggested_object_id="win_left", original_name="Contact"
    )
    ent_reg.async_get_or_create(
        "binary_sensor", "zigbee", "win_2", suggested_object_id="win_right", original_name="Contact"
    )
    ent_reg.async_get_or_create(
        "binary_sensor",
        "zigbee",
        "win_3",
        suggested_object_id="balcony_door",
        original_name="Contact",
    )

    hass.states.async_set("sensor.ap3_t", "24.0")
    hass.states.async_set("sensor.ap3_h", "55.0")
    hass.states.async_set("light.ap3_led", "on", {"supported_color_modes": ["brightness"]})
    hass.states.async_set("number.exhaust_lvl", "4", {"min": 0, "max": 10})
    hass.states.async_set("fan.ap3_circ_1", "on", {"percentage": 40, "supported_features": 1})
    hass.states.async_set("fan.ap3_circ_2", "on", {"percentage": 40, "supported_features": 1})
    hass.states.async_set("switch.ap3_hum", "off")
    hass.states.async_set("sensor.ap3_ppfd", "500.0")
    hass.states.async_set("sensor.ap3_power", "220.0")
    hass.states.async_set("sensor.ap3_room_t", "21.0")
    hass.states.async_set("sensor.ap3_room_h", "48.0")
    hass.states.async_set("select.ap3_kwl", "inactive", {"options": ["inactive", "low", "high"]})
    hass.states.async_set("switch.ap3_room_dehum", "off")
    hass.states.async_set("binary_sensor.win_left", "off")
    hass.states.async_set("binary_sensor.win_right", "off")
    hass.states.async_set("binary_sensor.balcony_door", "off")
    hass.states.async_set("valve.ap3_irr", "closed")
    hass.states.async_set("sensor.ap3_vwc", "45.0")
    hass.states.async_set("sensor.ap3_ec", "1.4")
    hass.states.async_set("sensor.ap3_ph", "6.1")
    hass.states.async_set("sensor.ap3_wtemp", "20.0")

    # Tent 1: Full setup with odd counts of external actuators (4 airflow/climate -> even; 3 windows -> odd)
    # Plus Tent 2: Drying tent with NO grow light (tests omitted Lighting section & full-width Pause button)
    t1 = MockConfigEntry(
        domain=DOMAIN,
        title="Flower Box",
        data={
            CONF_NAME: "Flower Box",
            CONF_TEMP_SENSORS: ["sensor.ap3_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.ap3_h"],
            CONF_INITIAL_PHASE: "early_flower",
            CONF_OPERATING_MODE: "autopilot",
            CONF_GROW_LIGHT: "light.ap3_led",
            CONF_EXHAUST_FAN: "number.exhaust_lvl",
            CONF_CIRCULATION_FANS: ["fan.ap3_circ_1", "fan.ap3_circ_2"],
            CONF_HUMIDIFIER: "switch.ap3_hum",
        },
        options={
            CONF_PPFD_SENSOR: "sensor.ap3_ppfd",
            CONF_POWER_SENSOR: "sensor.ap3_power",
        },
        subentries_data=[
            {
                "subentry_id": "01KRAUTAP3LR0000000001",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Andis Room",
                "unique_id": "andis_room",
                "data": {
                    CONF_ROOM_NAME: "Andis Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.ap3_room_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.ap3_room_h"],
                    CONF_ROOM_VENTILATION_ENTITY: "select.ap3_kwl",
                    CONF_ROOM_DEHUMIDIFIER: "switch.ap3_room_dehum",
                    CONF_WINDOW_SENSORS: [
                        "binary_sensor.win_left",
                        "binary_sensor.win_right",
                        "binary_sensor.balcony_door",
                    ],
                    CONF_MAX_ROOM_RH_PCT: 62.0,
                },
            },
            {
                "subentry_id": "01KRAUTAP3IRR000000001",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Bed A",
                "unique_id": "bed_a",
                "data": {
                    CONF_ZONE_NAME: "Bed A",
                    CONF_IRRIGATION_ACTUATOR: "valve.ap3_irr",
                    CONF_SUBSTRATE_TYPE: "coco_rockwool",
                    CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
                    CONF_SOIL_MOISTURE_SENSOR: "sensor.ap3_vwc",
                    CONF_EC_SENSOR: "sensor.ap3_ec",
                    CONF_PH_SENSOR: "sensor.ap3_ph",
                    CONF_WATER_TEMP_SENSOR: "sensor.ap3_wtemp",
                },
            },
        ],
    )
    t2 = MockConfigEntry(
        domain=DOMAIN,
        title="Dry Box",
        data={
            CONF_NAME: "Dry Box",
            CONF_TEMP_SENSORS: ["sensor.ap3_t"],
            CONF_HUMIDITY_SENSORS: ["sensor.ap3_h"],
            CONF_INITIAL_PHASE: "drying",
            CONF_OPERATING_MODE: "autopilot",
            CONF_EXHAUST_FAN: "number.exhaust_lvl",
        },
    )
    t1.add_to_hass(hass)
    assert await hass.config_entries.async_setup(t1.entry_id)
    t2.add_to_hass(hass)
    assert await hass.config_entries.async_setup(t2.entry_id)
    await hass.async_block_till_done()

    dash = build_dashboard_config(hass, language="de")
    views_by_title = {v["title"]: v for v in dash["views"]}
    t1_view = views_by_title["Flower Box"]
    t1_journal = next(v for v in dash["views"] if v["path"] == "flower_box-journal")
    t1_devices = next(v for v in dash["views"] if v["path"] == "flower_box-devices")
    t2_view = views_by_title["Dry Box"]
    room_view = next(v for v in dash["views"] if v["path"] == "lung-rooms")

    # 1) External window contact tiles MUST NOT override `name` (HA displays full friendly_name),
    # while direct hardware actuator toggles are removed from Autopilot main tabs (W-60) and
    # represented via Regulated Devices cards in Devices subview (scope=tent) & Lung Room (scope=lung_room).
    all_dash_cards = [card for v in dash["views"] for sec in v["sections"] for card in sec["cards"]]
    for win_eid in (
        "binary_sensor.win_left",
        "binary_sensor.win_right",
        "binary_sensor.balcony_door",
    ):
        ext_cards = [c for c in all_dash_cards if c.get("entity") == win_eid]
        assert ext_cards, f"Missing external tile for {win_eid}"
        for c in ext_cards:
            assert "name" not in c, f"External tile {win_eid} must not strip device name"

    for hw_eid in ("light.ap3_led", "number.exhaust_lvl", "fan.ap3_circ_1", "switch.ap3_hum"):
        assert not any(c.get("entity") == hw_eid for c in all_dash_cards)

    # Devices subview uses wide scope="tent" actuators card; Lung Room uses scope="lung_room"
    t1_act_card = next(
        c
        for sec in t1_devices["sections"]
        for c in sec["cards"]
        if c.get("type") == "custom:kraut-control-actuators-card"
    )
    assert t1_act_card["scope"] == "tent"
    assert t1_devices["sections"][0]["column_span"] == 2
    room_act_card = next(
        c
        for sec in room_view["sections"]
        for c in sec["cards"]
        if c.get("type") == "custom:kraut-control-actuators-card"
    )
    assert room_act_card["scope"] == "lung_room"

    # 2) No invalid numeric-input style: "box" anywhere in dashboard
    for card in all_dash_cards:
        for feat in card.get("features", ()):
            if feat.get("type") == "numeric-input":
                assert feat.get("style") == "buttons"

    # 3) Column 3 combines Lighting + Airflow + reactive Nav Card on Flower Box; Lighting omitted on Dry Box
    t1_all_headings = [
        c.get("heading")
        for sec in t1_view["sections"]
        for c in sec["cards"]
        if c.get("type") == "heading"
    ]
    assert "Cockpit" in t1_all_headings
    assert "Beleuchtung" in t1_all_headings
    assert "Luftstrom" in t1_all_headings
    assert "Abluft" in t1_all_headings
    assert "Umluft" in t1_all_headings
    assert all("Lung Room" not in str(h) for h in t1_all_headings)
    t1_nav = next(
        c
        for sec in t1_view["sections"]
        for c in sec["cards"]
        if c.get("type") == "custom:kraut-control-nav-card"
    )
    assert t1_nav["journal_path"] == "flower_box-journal"
    assert t1_nav["devices_path"] == "flower_box-devices"

    t2_all_headings = [
        c.get("heading")
        for sec in t2_view["sections"]
        for c in sec["cards"]
        if c.get("type") == "heading"
    ]
    assert "Beleuchtung" not in t2_all_headings
    assert "Luftstrom" in t2_all_headings
    # Pause button expands to full width when no inspection_light exists on Dry Box
    t2_cockpit_pos = _simulate_section_rows(t2_view["sections"][0]["cards"])
    assert t2_cockpit_pos["button.dry_box_maintenance_pause_30_min"][2] == 12

    # 4) Conditional Lung Room mold alert in Cockpit with navigation to lung-rooms
    t1_cockpit_cards = t1_view["sections"][0]["cards"]
    room_mold_alert = next(
        c
        for c in t1_cockpit_cards
        if c.get("entity") == "binary_sensor.andis_room_room_mold_condensation_risk"
    )
    assert room_mold_alert["visibility"] == [
        {
            "condition": "state",
            "entity": "binary_sensor.andis_room_room_mold_condensation_risk",
            "state": "on",
        }
    ]
    assert room_mold_alert["tap_action"] == {"action": "navigate", "navigation_path": "lung-rooms"}

    # 5) Zero duplicates & W-05 context-sensitive dew-point spread badge (ΔT)
    t1_json = str(t1_view)
    assert t1_json.count("sensor.flower_box_daily_light_integral_dli") == 1
    assert "sensor.flower_box_dew_point'" not in t1_json
    canopy_heading = t1_view["sections"][1]["cards"][0]
    assert canopy_heading["badges"][0]["entity"] == "sensor.flower_box_leaf_dew_point_spread"
    dp_vis = canopy_heading["badges"][0]["visibility"][0]
    assert dp_vis["condition"] == "or"
    assert dp_vis["conditions"][0]["condition"] == "numeric_state"
    assert dp_vis["conditions"][0]["below"] == 4.0
    room_json = str(room_view)
    assert room_json.count("sensor.andis_room_tent_to_room_moisture_delta") == 1

    # 6) Taller Activity logbook cards (rows == 8) on Journal subviews and Lung Room tab
    logbook_cards = [c for c in all_dash_cards if c.get("type") == "logbook"]
    assert len(logbook_cards) >= 3
    assert all(c["grid_options"]["rows"] == 8 for c in logbook_cards)

    # 7) Systemic 12-column grid alignment: every semantic pair sits side-by-side at col 0 & 6
    def _assert_pair_aligned(
        sec_cards: list[dict[str, Any]], left_eid: str, right_eid: str
    ) -> None:
        pos = _simulate_section_rows(sec_cards)
        l_row, l_col, l_span = pos[left_eid]
        r_row, r_col, r_span = pos[right_eid]
        assert l_row == r_row, f"{left_eid} (row {l_row}) and {right_eid} (row {r_row}) split!"
        assert (l_col, l_span) == (0, 6)
        assert (r_col, r_span) == (6, 6)

    t1_by_heading = {sec["cards"][0]["heading"]: sec["cards"] for sec in t1_view["sections"]}
    _assert_pair_aligned(
        t1_by_heading["Cockpit"],
        "select.flower_box_operating_mode",
        "select.flower_box_growth_phase",
    )
    _assert_pair_aligned(
        t1_by_heading["Cockpit"],
        "button.flower_box_maintenance_pause_30_min",
        "button.flower_box_inspection_light_10_min",
    )
    _assert_pair_aligned(
        t1_view["sections"][2]["cards"],
        "number.flower_box_minimum_exhaust_speed",
        "number.flower_box_maximum_exhaust_speed",
    )
    _assert_pair_aligned(
        t1_view["sections"][2]["cards"],
        "number.flower_box_minimum_circulation_speed",
        "number.flower_box_maximum_circulation_speed",
    )
    _assert_pair_aligned(
        t1_by_heading["Bewässerung & Substrat"],
        "sensor.bed_a_irrigation_status",
        "button.bed_a_water_now_bounded_pulse",
    )
    _assert_pair_aligned(
        t1_by_heading["Bewässerung & Substrat"],
        "sensor.bed_a_soil_moisture",
        "sensor.bed_a_daily_irrigation_runtime",
    )
    _assert_pair_aligned(
        t1_by_heading["Bewässerung & Substrat"],
        "sensor.bed_a_reservoir_ec",
        "sensor.bed_a_reservoir_ph",
    )

    # Journal subview: wide column_span=2 journal + right sidebar with separated Run Lifecycle & Energy (W-32/W-33)
    assert t1_journal["sections"][0]["column_span"] == 2
    journal_sidebar_cards = t1_journal["sections"][1]["cards"]
    sidebar_headings = [
        c.get("heading") for c in journal_sidebar_cards if c.get("type") == "heading"
    ]
    assert "Durchgang & Lebenszyklus" in sidebar_headings
    assert "Energie & Kosten" in sidebar_headings
    _assert_pair_aligned(
        journal_sidebar_cards,
        "sensor.flower_box_phase_day",
        "sensor.flower_box_grow_run_day",
    )
    _assert_pair_aligned(
        journal_sidebar_cards,
        "sensor.flower_box_grow_run_energy",
        "sensor.flower_box_lifetime_energy",
    )
    _assert_pair_aligned(
        journal_sidebar_cards,
        "sensor.flower_box_grow_run_electricity_cost",
        "sensor.flower_box_projected_run_electricity_cost",
    )

    # Lung Room: single room omits redundant tab-name prefix, 3 balanced columns, window & tuning pairs align
    assert len(room_view["sections"]) == 3
    room_by_heading = {sec["cards"][0]["heading"]: sec["cards"] for sec in room_view["sections"]}
    room_status_pos = _simulate_section_rows(room_by_heading["Raum-Status"])
    assert room_status_pos["binary_sensor.balcony_door"][2] == 12
    _assert_pair_aligned(
        room_by_heading["Geregelte Raum-Geräte"],
        "number.andis_room_minimum_room_comfort_temperature",
        "number.andis_room_maximum_room_comfort_temperature",
    )
    _assert_pair_aligned(
        room_by_heading["Geregelte Raum-Geräte"],
        "number.andis_room_minimum_room_ventilation_speed",
        "number.andis_room_maximum_room_ventilation_speed",
    )

    assert await hass.config_entries.async_unload(t1.entry_id)
    assert await hass.config_entries.async_unload(t2.entry_id)
