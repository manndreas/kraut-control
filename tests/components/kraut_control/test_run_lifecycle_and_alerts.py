"""Tests for run lifecycle services, drying-safe archiving, run exports, device faults, and blueprint alerts."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime, time, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant import config_entries
from homeassistant.const import ATTR_ENTITY_ID
from homeassistant.core import Event, HomeAssistant, ServiceCall, callback
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers.condition import ConditionConfig
from homeassistant.helpers.trigger import TriggerConfig
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.condition import (
    DarkPeriodLightLeakCondition,
)
from custom_components.kraut_control.const import (
    CONF_DAILY_MAX_SECONDS,
    CONF_GENETICS_TYPE,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LIGHTS_ON_TIME,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_MAX_ROOM_RH_PCT,
    CONF_POWER_SENSOR,
    CONF_PULSE_SECONDS,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_SUBSTRATE_TYPE,
    CONF_ZONE_NAME,
    DOMAIN,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    SECTION_IRRIGATION_SCHEDULE,
    SECTION_LUNG_ROOM_LIMITS,
    SERVICE_EXPORT_DASHBOARD_CONFIG,
    SERVICE_EXPORT_RUN_DATA,
    SERVICE_FINISH_RUN,
    SERVICE_SET_PHASE_DAY,
    SERVICE_START_NEW_RUN,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator import KrautControlCoordinator
from custom_components.kraut_control.engine import (
    ActionHintState,
    EnergyCounters,
    GrowthPhase,
    LightsOnShiftState,
    OperatingMode,
    PersistentCounters,
)
from custom_components.kraut_control.frontend import (
    async_setup_frontend,
    build_dashboard_config,
)
from custom_components.kraut_control.frontend.const import WS_TYPE_DASHBOARD_CONFIG
from custom_components.kraut_control.trigger import (
    DarkPeriodLightLeakTrigger,
)

from ._helpers import (
    async_noop_service,
    create_tent,
    expire_startup_grace,
    make_growbox_entry,
    require_state,
    status_entity_id,
)


async def test_run_lifecycle_services_restore_energy_and_dashboard_export(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify start_new_run, set_phase_day, finish_run, lifetime energy, and dashboard export."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    freezer.move_to(now)

    # Empty dashboard fallback before any tent is configured
    empty_dash = build_dashboard_config(hass)
    assert len(empty_dash["views"]) == 1

    # Static HTTP path registration branch when hass.http is present
    mock_http = SimpleNamespace(
        async_register_static_paths=AsyncMock(),
        register_view=MagicMock(),
    )
    monkeypatch.setattr(hass, "http", mock_http)
    await async_setup_frontend(hass)
    assert mock_http.register_view.call_count == 2
    mock_http.async_register_static_paths.assert_awaited_once()

    tent1 = await create_tent(hass, "Bloom Tent")
    tent2 = await create_tent(hass, "Veg Tent")

    # Overview + global activity + 2*(main + journal + devices + activity) + Field Guide + Settings = 12 views
    ws_handlers = hass.data["websocket_api"]
    ws_handler, _ = ws_handlers[WS_TYPE_DASHBOARD_CONFIG]
    mock_conn = MagicMock()
    mock_conn.user.is_admin = True
    ws_handler(hass, mock_conn, {"id": 42, "type": WS_TYPE_DASHBOARD_CONFIG})
    ws_payload = mock_conn.send_result.call_args[0][1]
    assert len(ws_payload["views"]) == 12
    assert ws_payload["views"][0]["path"] == "overview"
    assert ws_payload["views"][1]["path"] == "activity"
    assert ws_payload["views"][-2]["path"] == "field-guide"
    assert ws_payload["views"][-1]["path"] == "settings"

    yaml_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_EXPORT_DASHBOARD_CONFIG,
        {"format": "yaml"},
        blocking=True,
        return_response=True,
    )
    assert yaml_resp is not None
    assert "All growboxes" in str(yaml_resp["yaml"])

    json_resp = await hass.services.async_call(
        DOMAIN,
        SERVICE_EXPORT_DASHBOARD_CONFIG,
        {"format": "json"},
        blocking=True,
        return_response=True,
    )
    assert json_resp is not None
    assert json_resp["format"] == "json"

    # 125 kWh at default 0.32/kWh -> ~40.0 run electricity cost
    coord1: KrautControlCoordinator = tent1.runtime_data.coordinator
    coord1.stored_state.counters = PersistentCounters(
        run_started_at=now - timedelta(days=60),
        phase_started_at=now - timedelta(days=42),
        energy=EnergyCounters(energy_kwh_current_run=125.0),
        last_tick_utc=now - timedelta(seconds=60),
    )
    await coord1.async_refresh()

    lifetime_before = float(require_state(hass, "sensor.bloom_tent_lifetime_energy").state)
    assert lifetime_before >= 125.0
    cost_state = require_state(hass, "sensor.bloom_tent_run_electricity_cost")
    assert float(cost_state.state) == pytest.approx(40.0, rel=0.1)

    # Projected run electricity cost sensor (MONETARY, state_class=None, >= 24h warmup)
    proj_state = require_state(hass, "sensor.bloom_tent_projected_run_electricity_cost")
    assert proj_state.attributes.get("state_class") is None
    assert proj_state.attributes["warmup_complete"] is True
    # 43d elapsed in EARLY_FLOWER clamps remaining days to the LATE_FLOWER+DRYING baseline (21d)
    assert proj_state.attributes["assumed_remaining_days"] == 21
    assert float(proj_state.state) > float(cost_state.state)

    # Under 24h elapsed on Tent 2 -> state is unknown (warmup_complete=False)
    coord2: KrautControlCoordinator = tent2.runtime_data.coordinator
    coord2.stored_state.counters = PersistentCounters(
        run_started_at=now - timedelta(hours=2),
        phase_started_at=now - timedelta(hours=2),
        energy=EnergyCounters(energy_kwh_current_run=0.5),
        last_tick_utc=now - timedelta(seconds=60),
    )
    await coord2.async_refresh()
    proj_t2 = require_state(hass, "sensor.veg_tent_projected_run_electricity_cost")
    assert proj_t2.state == "unknown"
    assert proj_t2.attributes["warmup_complete"] is False

    # Autoflower genetics uses a shorter remaining-days estimate (33d vs 42d)
    hass.config_entries.async_update_entry(
        tent2, data={**tent2.data, CONF_GENETICS_TYPE: "autoflower"}
    )
    await hass.async_block_till_done()
    coord2 = tent2.runtime_data.coordinator
    coord2.stored_state.counters = PersistentCounters(
        run_started_at=now - timedelta(days=5),
        phase_started_at=now - timedelta(days=5),
        energy=EnergyCounters(energy_kwh_current_run=10.0),
        last_tick_utc=now - timedelta(seconds=60),
    )
    await coord2.async_refresh()
    proj_t2_auto = require_state(hass, "sensor.veg_tent_projected_run_electricity_cost")
    assert proj_t2_auto.attributes["genetics"] == "autoflower"
    # Day 6 of EARLY_FLOWER (5 elapsed days) trims Autoflower baseline 33d -> 28d
    assert proj_t2_auto.attributes["assumed_remaining_days"] == 28

    # Target set_phase_day by entity_id and finish_run(curing) by device_id
    await hass.services.async_call(
        DOMAIN,
        SERVICE_SET_PHASE_DAY,
        {
            ATTR_ENTITY_ID: "sensor.bloom_tent_controller_status",
            "phase_day": 30,
        },
        blocking=True,
    )
    assert int(require_state(hass, "sensor.bloom_tent_phase_day").state) == 30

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
    # Previous run is archived in cost attributes while lifetime energy is preserved
    cost_after = require_state(hass, "sensor.bloom_tent_run_electricity_cost")
    assert cost_after.attributes["last_run_energy_kwh"] >= 125.0
    assert float(require_state(hass, "sensor.bloom_tent_lifetime_energy").state) >= 125.0

    # Start new run with non-zero energy to exercise auto-archive on reset
    coord1.stored_state.counters = PersistentCounters(
        run_started_at=now - timedelta(days=10),
        phase_started_at=now - timedelta(days=5),
        energy=EnergyCounters(energy_kwh_current_run=12.5),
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
    assert require_state(hass, "select.bloom_tent_growth_phase").state == "early_veg"

    with pytest.raises(ServiceValidationError):
        await hass.services.async_call(
            DOMAIN,
            SERVICE_SET_PHASE_DAY,
            {ATTR_ENTITY_ID: "sensor.non_existent_entity", "phase_day": 5},
            blocking=True,
        )


async def test_drying_safe_run_lifecycle_and_standby_auto_resume(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify drying-safe archiving, phase history, drying enrichment, and standby auto-resume."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    freezer.move_to(now)
    hass.config.config_dir = str(tmp_path)
    tent = await create_tent(hass, "Export Tent")
    coord: KrautControlCoordinator = tent.runtime_data.coordinator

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
    assert coord.stored_state.current_run_metadata.run_name == "Amnesia Haze #1"
    assert int(require_state(hass, "sensor.export_tent_phase_day").state) == 14

    await coord.async_select_phase_option("late_flower")
    assert len(coord.stored_state.current_run_phase_history) == 2
    assert coord.stored_state.current_run_phase_history[0].ended_at is not None

    coord.stored_state.counters = PersistentCounters(
        run_started_at=now - timedelta(days=88),
        phase_started_at=now - timedelta(days=20),
        energy=EnergyCounters(energy_kwh_current_run=145.0),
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
    state = coord.stored_state
    assert state.active_phase is GrowthPhase.DRYING
    archived = state.last_run_summary
    assert archived is not None
    assert archived.metadata.run_name == "Amnesia Haze #1"
    assert archived.flower_days == 14
    assert archived.total_energy_kwh == pytest.approx(145.0)
    assert archived.notes == "Dense resinous colas"
    assert archived.export_path is not None
    assert await hass.async_add_executor_job(Path(archived.export_path).exists)

    # run_day sensor exposes archived metadata even without inspecting cost sensor
    run_day_state = require_state(hass, "sensor.export_tent_run_day")
    assert run_day_state.attributes["last_run_name"] == "Amnesia Haze #1"
    assert run_day_state.attributes["archived_runs_count"] >= 1
    assert run_day_state.attributes["last_run_export_path"] == archived.export_path

    # 8d elapsed = 9 inclusive drying days; finish_run(curing) enriches without overwriting
    coord.stored_state.counters = PersistentCounters(
        run_started_at=now - timedelta(days=8),
        phase_started_at=now - timedelta(days=8),
        energy=EnergyCounters(energy_kwh_current_run=6.5),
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
    state = coord.stored_state
    assert state.operating_mode is OperatingMode.STANDBY
    enriched = state.last_run_summary
    assert enriched is not None
    assert enriched.metadata.run_name == "Amnesia Haze #1"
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
    state = coord.stored_state
    assert state.active_phase is GrowthPhase.SEEDLING
    assert state.operating_mode is OperatingMode.AUTOPILOT
    assert state.current_run_metadata.run_name == "Northern Lights #2"
    assert int(require_state(hass, "sensor.export_tent_phase_day").state) == 3
    assert state.last_run_summary is not None
    assert state.last_run_summary.metadata.run_name == "Amnesia Haze #1"

    # Starting a new run while in Advisor mode preserves Advisor (does not force Autopilot)
    await coord.async_set_operating_mode(OperatingMode.ADVISOR)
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
    state = coord.stored_state
    assert state.operating_mode is OperatingMode.ADVISOR


async def test_export_run_data_recorder_lts_formats_and_validation(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify export_run_data with Recorder fallback, mocked LTS JSON/Markdown saves, and validation."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    freezer.move_to(now)
    hass.config.config_dir = str(tmp_path)
    tent = await create_tent(hass, "Export Tent")
    coord: KrautControlCoordinator = tent.runtime_data.coordinator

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
    coord.stored_state.counters = PersistentCounters(
        run_started_at=now - timedelta(days=88),
        phase_started_at=now - timedelta(days=20),
        energy=EnergyCounters(energy_kwh_current_run=145.0),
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
            "save_export": False,
        },
        blocking=True,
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
    archived = coord.stored_state.last_run_summary
    assert archived is not None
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
        assert "markdown" not in md_resp
        assert "Amnesia Haze #1" in str(md_resp["content"])
        assert "canopy_temperature" in str(md_resp["content"])
        assert "Dense resinous colas" in str(md_resp["content"])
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

    with pytest.raises(ServiceValidationError):
        await _call_export(
            {
                ATTR_ENTITY_ID: "sensor.export_tent_controller_status",
                "run_selection": "run-999",
            }
        )


async def test_export_run_data_subentries_fallbacks_and_auto_export_resilience(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
) -> None:
    """Verify subentry metric discovery, Recorder/history fallbacks, and auto-export OSError guard."""
    from custom_components.kraut_control.persistence import LastRunSummary

    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    freezer.move_to(now)
    hass.config.config_dir = str(tmp_path)
    tent = await create_tent(hass, "Export Subentry Tent")
    coord: KrautControlCoordinator = tent.runtime_data.coordinator
    status_eid = "sensor.export_subentry_tent_controller_status"

    coord.stored_state.counters = PersistentCounters(
        run_started_at=now - timedelta(days=30),
        phase_started_at=now - timedelta(days=10),
        energy=EnergyCounters(energy_kwh_current_run=80.0),
        last_tick_utc=now - timedelta(seconds=30),
    )
    await hass.services.async_call(
        DOMAIN,
        SERVICE_FINISH_RUN,
        {
            ATTR_ENTITY_ID: status_eid,
            "next_phase": "drying",
            "save_export": False,
        },
        blocking=True,
    )
    await hass.services.async_call(
        DOMAIN,
        SERVICE_START_NEW_RUN,
        {
            ATTR_ENTITY_ID: status_eid,
            "initial_phase": "early_veg",
            "run_name": "Subentry Run",
        },
        blocking=True,
    )

    # Add lung-room and irrigation subentries to test subentry metric discovery in exports
    hass.states.async_set("sensor.exp_room_t", "20.5")
    hass.states.async_set("sensor.exp_room_h", "49.0")
    hass.states.async_set("valve.exp_pot", "closed", {"supported_features": 0})
    hass.states.async_set("sensor.exp_vwc", "50.0")
    lr_exp = await hass.config_entries.subentries.async_init(
        (tent.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    assert lr_exp.get("type") is FlowResultType.FORM, lr_exp
    lr_done = await hass.config_entries.subentries.async_configure(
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
    assert lr_done.get("type") is FlowResultType.CREATE_ENTRY, lr_done
    irr_exp = await hass.config_entries.subentries.async_init(
        (tent.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    assert irr_exp.get("type") is FlowResultType.FORM, irr_exp
    irr_done = await hass.config_entries.subentries.async_configure(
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
    assert irr_done.get("type") is FlowResultType.CREATE_ENTRY, irr_done
    await hass.async_block_till_done()
    coord = tent.runtime_data.coordinator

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

    # Active run export by "current" keyword and explicit current_run_id
    cur_resp = await _call_export(
        {
            ATTR_ENTITY_ID: status_eid,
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
            ATTR_ENTITY_ID: status_eid,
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
                ATTR_ENTITY_ID: status_eid,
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
                ATTR_ENTITY_ID: status_eid,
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
    coord.stored_state.current_run_phase_history.clear()
    await coord.async_select_phase_option("early_flower")
    coord.stored_state.counters = PersistentCounters(
        run_started_at=None,
        phase_started_at=now - timedelta(days=2),
    )
    coord.stored_state.current_run_phase_history.clear()
    no_arch = await _call_export(
        {
            ATTR_ENTITY_ID: status_eid,
            "run_selection": "latest",
            "format": "json",
            "include_statistics": True,
        }
    )
    assert no_arch["growboxes"][0]["runs"][0]["status"] == "active"
    assert no_arch["growboxes"][0]["runs"][0]["statistics"] == {}

    # Also test legacy state where last_run_summary is populated while run_history is empty
    coord.stored_state.run_history.append(
        LastRunSummary(
            finished_at=now,
            total_days=50,
            flower_days=30,
            total_energy_kwh=75.0,
        )
    )
    legacy_exp = await _call_export(
        {
            ATTR_ENTITY_ID: status_eid,
            "run_selection": "latest",
            "format": "markdown",
            "include_statistics": False,
        }
    )
    assert "markdown" not in legacy_exp
    assert "### Run #1 (completed)" in str(legacy_exp["content"])
    assert "run-001" not in str(legacy_exp["content"])

    # Auto-export OSError must not abort finish_run; curing->curing appends notes
    with patch(
        "custom_components.kraut_control.runs.lifecycle.async_save_export_file",
        side_effect=OSError("disk full"),
    ):
        await coord.async_finish_run(
            next_phase=GrowthPhase.CURING,
            notes="Note A",
            save_export=True,
        )
    assert coord.stored_state.active_phase is GrowthPhase.CURING
    assert coord.stored_state.last_run_summary is not None
    await coord.async_finish_run(
        next_phase=GrowthPhase.CURING,
        notes="Note B",
        save_export=False,
    )
    assert "Note B" in (coord.stored_state.last_run_summary.notes or "")


def _install_blueprint_for_test(config_dir: str, bp_rel: str) -> dict[str, Any]:
    """Load, validate, and copy a repository blueprint into the HA test config directory."""
    from homeassistant.util.yaml import load_yaml_dict

    repo_root = Path(__file__).resolve().parents[3]
    bp_path = repo_root / "blueprints" / "automation" / bp_rel
    assert bp_path.is_file()
    bp_raw = load_yaml_dict(str(bp_path))
    target_bp = Path(config_dir) / "blueprints" / "automation" / bp_rel
    target_bp.parent.mkdir(parents=True, exist_ok=True)
    target_bp.write_text(bp_path.read_text(encoding="utf-8"), encoding="utf-8")
    return bp_raw


async def _setup_blueprint_alert_tent(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> tuple[
    MockConfigEntry,
    KrautControlCoordinator,
    dr.DeviceEntry,
    dr.DeviceEntry,
    list[dict[str, Any]],
    list[dict[str, Any]],
    str,
]:
    """Install critical_safety_alerts blueprint, create tent + Lung Room, and wire automation."""
    from homeassistant.components.blueprint.schemas import BLUEPRINT_SCHEMA
    from homeassistant.components.fan import FanEntityFeature
    from homeassistant.setup import async_setup_component
    from homeassistant.util import dt as dt_util

    from custom_components.kraut_control.const import (
        CONF_ROOM_DEHUMIDIFIER,
        CONF_TENT_DOOR_SENSOR,
    )

    monkeypatch.setattr(hass.config, "config_dir", str(tmp_path))
    freezer.move_to(datetime(2026, 6, 15, 9, 0, tzinfo=dt_util.get_default_time_zone()))

    bp_rel = "kraut_control/critical_safety_alerts.yaml"
    bp_raw = await hass.async_add_executor_job(
        _install_blueprint_for_test,
        hass.config.config_dir,
        bp_rel,
    )
    BLUEPRINT_SCHEMA(bp_raw)

    persistent_calls: list[dict[str, Any]] = []
    notify_calls: list[dict[str, Any]] = []

    async def _on_persistent(call: ServiceCall) -> None:
        persistent_calls.append(dict(call.data))

    async def _on_notify(call: ServiceCall) -> None:
        notify_calls.append(dict(call.data))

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
                hass.services.async_register(dom, srv, async_noop_service)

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

    entry = make_growbox_entry(
        name="Blueprint Tent",
        temp_sensors=("sensor.bp_t",),
        humidity_sensors=("sensor.bp_h",),
        genetics_type="photoperiod",
        initial_phase="early_flower",
        phase_day=10,
        grow_light="light.bp_led",
        lights_on_time="00:00:00",
        exhaust_fan="fan.bp_exhaust",
        carbon_filter_installed=True,
        circulation_fans=(),
        humidifier="humidifier.bp_hum",
        operating_mode="autopilot",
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

    coord: KrautControlCoordinator = entry.runtime_data.coordinator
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
                            "include_action_hints": True,
                        },
                    },
                }
            ]
        },
    )
    await hass.async_block_till_done()
    return (
        entry,
        coord,
        tent_dev,
        room_dev,
        persistent_calls,
        notify_calls,
        "binary_sensor.blueprint_tent_device_or_sensor_fault",
    )


async def test_device_fault_and_condensation_blueprint_alerts(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify startup grace suppression, lung-room condensation triggers, and blueprint outage alerts."""
    from homeassistant.components.fan import FanEntityFeature
    from homeassistant.const import STATE_UNAVAILABLE
    from homeassistant.helpers.condition import async_from_config as async_cond_from_config
    from homeassistant.helpers.trigger import async_validate_trigger_config

    (
        entry,
        coord,
        tent_dev,
        room_dev,
        persistent_calls,
        notify_calls,
        fault_eid,
    ) = await _setup_blueprint_alert_tent(hass, freezer, tmp_path, monkeypatch)

    # During startup grace window, even unavailable sensors do NOT trip device_fault!
    hass.states.async_set("sensor.bp_t", STATE_UNAVAILABLE)
    await coord.async_refresh()
    assert require_state(hass, fault_eid).state == "off"
    hass.states.async_set("sensor.bp_t", "24.0")
    await coord.async_refresh()

    # Expire startup grace window
    expire_startup_grace(entry.runtime_data)
    await coord.async_refresh()
    assert require_state(hass, fault_eid).state == "off"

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

    # A) Actuator outage fires device_fault trigger & sends blueprint notification!
    hass.states.async_set("fan.bp_exhaust", STATE_UNAVAILABLE)
    await coord.async_refresh()
    await hass.async_block_till_done()
    fault_st = hass.states.get(fault_eid)
    assert fault_st is not None and fault_st.state == "on"
    assert fault_cond(hass) is True
    assert "actuator_unavailable" in fault_st.attributes["fault_reasons"]
    assert "fan.bp_exhaust" in fault_st.attributes["affected_entities"]
    assert fault_st.attributes["fault_summary"]
    assert any("Device or sensor fault" in c["title"] for c in persistent_calls)
    assert any(
        fault_st.attributes["fault_summary"] in c["message"]
        and "actuator_unavailable" not in c["message"]
        for c in persistent_calls
    )
    assert any(
        "fan.bp_exhaust" in c["message"] and c["entity_id"] == ["notify.grower_phone"]
        for c in notify_calls
    )

    hass.states.async_set(
        "fan.bp_exhaust",
        "on",
        {"percentage": 40, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    await coord.async_refresh()
    assert require_state(hass, fault_eid).state == "off"

    # B) Lung Room mold risk fires condensation_risk trigger & includes detail in alert message
    persistent_calls.clear()
    notify_calls.clear()
    hass.states.async_set("sensor.bp_rh", "78.0")
    await coord.async_refresh()
    await hass.async_block_till_done()
    assert room_mold_cond(hass) is True
    assert any("Condensation / mold risk" in c["title"] for c in persistent_calls)
    assert any("78.0% RH > max 62%" in c["message"] for c in persistent_calls)
    assert any("mold" in c["title"].lower() for c in notify_calls)

    # C) Multiple active action hints render (+N more) in title and list every hint in message
    persistent_calls.clear()
    notify_calls.clear()
    hass.states.async_set(
        "binary_sensor.blueprint_tent_action_hint_active",
        "on",
        {
            "hint_codes": ["open_window_dry", "check_carbon_filter"],
            "active_hints": [
                {
                    "code": "open_window_dry",
                    "title": "Open room window to dry",
                    "detail": "Outdoor air is drier than the Lung Room.",
                },
                {
                    "code": "check_carbon_filter",
                    "title": "Check carbon filter",
                    "detail": "Estimated wear is nearing replacement.",
                },
            ],
        },
    )
    await hass.async_block_till_done()
    assert any("Open room window to dry (+1 more)" in c["title"] for c in persistent_calls)
    assert any(
        "- Open room window to dry: Outdoor air is drier than the Lung Room." in c["message"]
        and "- Check carbon filter: Estimated wear is nearing replacement." in c["message"]
        for c in persistent_calls
    )


async def test_device_fault_branches_and_dark_period_light_leak_alert(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify remaining device_fault branches (degraded, empty_tank, stuck_on) and dark light-leak alerts."""
    from homeassistant.const import STATE_UNAVAILABLE

    (
        entry,
        coord,
        _tent_dev,
        _room_dev,
        persistent_calls,
        notify_calls,
        fault_eid,
    ) = await _setup_blueprint_alert_tent(hass, freezer, tmp_path, monkeypatch)
    expire_startup_grace(entry.runtime_data)
    await coord.async_refresh()

    # C) Multi-entity outage: sensor_degraded, lung-room, and auxiliary sensor faults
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

    # C2) Staleness timeout (> 60 min without update) isolates tent & lung-room probes
    # and triggers the canopy temp-loss fail-safe during lights-on.
    hass.states.async_set("sensor.bp_t", "24.0")
    hass.states.async_set("sensor.bp_h", "55.0")
    hass.states.async_set("sensor.bp_rt", "21.0")
    hass.states.async_set("sensor.bp_rh", "50.0")
    hass.states.async_set("switch.bp_room_dehum", "off")
    hass.states.async_set("binary_sensor.bp_door", "off")
    await coord.async_refresh()
    freezer.tick(timedelta(minutes=65))
    await coord.async_refresh()
    st_stale = hass.states.get(fault_eid)
    assert st_stale is not None and st_stale.state == "on"
    assert set(st_stale.attributes["fault_reasons"]) >= {
        "sensor_degraded",
        "sensor_stale",
        "lung_room_sensor_stale",
    }
    assert "sensor.bp_t" in st_stale.attributes["affected_entities"]
    assert "sensor.bp_rt" in st_stale.attributes["affected_entities"]
    assert coord.data.snapshot.growbox.temperature_c is None
    assert any(ev.code == "canopy_temp_sensor_missing" for ev in coord.data.result.safety_events)

    # C3) 2-probe spread (> 4 C / > 12 % RH) flags sensor_degraded + sensor_probe_spread
    from custom_components.kraut_control.coordinator.faults import collect_device_fault_details
    from custom_components.kraut_control.engine import FusedChannelResult

    spread_reasons, spread_entities, _ = collect_device_fault_details(
        hass,
        entry=entry,
        adapters=coord.adapters,
        domain_arbiter=coord.domain_arbiter,
        room_key=coord.room_key,
        lung_sub=coord.lung_room_subentry,
        temp_res=FusedChannelResult(
            value=27.5,
            active_sensor_ids=("sensor.t_a", "sensor.t_b"),
            probe_spread_detected=True,
            degraded=True,
        ),
        rh_res=FusedChannelResult(
            value=57.0,
            active_sensor_ids=("sensor.h_a", "sensor.h_b"),
            probe_spread_detected=True,
            degraded=True,
        ),
        result=coord.data.result,
        in_startup_grace=False,
    )
    assert "sensor_degraded" in spread_reasons
    assert "sensor_probe_spread" in spread_reasons
    assert {"sensor.t_a", "sensor.t_b", "sensor.h_a", "sensor.h_b"} <= set(spread_entities)

    # Wire 0W power sensors and advance 2m past debounce for empty_tank + grow_light_no_power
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
    # Move lights_on_time to 18:00 so 09:02 local falls inside the 12/12 flowering dark period
    hass.config_entries.async_update_entry(
        entry,
        data={**entry.data, CONF_LIGHTS_ON_TIME: "18:00:00"},
    )
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator

    light_leak_eid = "binary_sensor.blueprint_tent_flowering_dark_period_light_leak"
    assert require_state(hass, light_leak_eid).state == "off"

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
    assert require_state(hass, light_leak_eid).state == "on"
    assert any("light leak" in c["title"].lower() for c in persistent_calls)
    assert any("light leak" in c["title"].lower() for c in notify_calls)


async def test_dropdown_drying_archive_thermostat_sync_slider_coupling_and_de_dashboard(
    hass: HomeAssistant,
    tmp_path: Path,
    freezer: FrozenDateTimeFactory,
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

    from custom_components.kraut_control.const import (
        CONF_AUTO_EXPORT_ON_FINISH,
        CONF_PPFD_SENSOR,
        CONF_TENT_DOOR_SENSOR,
        OPT_DAY_TEMP_OFFSET_C,
        OPT_LIGHT_INTENSITY_MODE,
        OPT_MAX_CIRCULATION_PCT,
        OPT_MAX_EXHAUST_PCT,
        OPT_MIN_CIRCULATION_PCT,
        OPT_MIN_EXHAUST_PCT,
        OPT_VPD_OFFSET_KPA,
    )
    from custom_components.kraut_control.frontend.const import DASHBOARD_URL_PATH

    freezer.move_to(datetime(2026, 6, 15, 12, 0, tzinfo=dt_util.get_default_time_zone()))
    hass.config.config_dir = str(tmp_path)
    hass.data[LOVELACE_DATA] = LovelaceData(
        resource_mode=MODE_STORAGE,
        dashboards={},
        resources=MagicMock(),
        yaml_dashboards={},
    )
    hass.states.async_set("fan.exh_dsync", "on", {"percentage": 35, "supported_features": 1})
    hass.states.async_set("fan.circ_dsync", "on", {"percentage": 30, "supported_features": 1})
    hass.states.async_set("binary_sensor.door_dsync", "off")
    hass.states.async_set("sensor.ppfd_dsync", "2.0")

    tent = await create_tent(hass, "Drying Sync Tent")
    existing_bindings = [
        b
        for b in tent.data.get("device_bindings", ())
        if b.get("role") not in ("exhaust_fan", "circulation_fan")
    ]
    hass.config_entries.async_update_entry(
        tent,
        data={
            **tent.data,
            "device_bindings": [
                *existing_bindings,
                {"role": "exhaust_fan", "control": "fan.exh_dsync"},
                {"role": "circulation_fan", "control": "fan.circ_dsync"},
            ],
        },
        options={
            **tent.options,
            CONF_AUTO_EXPORT_ON_FINISH: True,
            CONF_TENT_DOOR_SENSOR: "binary_sensor.door_dsync",
            CONF_PPFD_SENSOR: "sensor.ppfd_dsync",
            OPT_LIGHT_INTENSITY_MODE: "ppfd_target",
        },
    )
    await hass.async_block_till_done()
    # Single-tent reload kept sidebar dashboard registered continuously!
    assert DASHBOARD_URL_PATH in hass.data[LOVELACE_DATA].dashboards

    coord: KrautControlCoordinator = tent.runtime_data.coordinator
    now = dt_util.utcnow()

    # 1) Switching to drying via dropdown (not finish_run) must still archive Run Two
    # without clobbering Run One
    coord.stored_state.current_run_metadata = replace(
        coord.stored_state.current_run_metadata, run_name="Run One"
    )
    await coord.async_finish_run(
        next_phase=GrowthPhase.DRYING,
        save_export=True,
    )
    await coord.async_start_new_run(run_name="Run Two")
    assert coord.stored_state.current_run_id == "run-002"

    coord.stored_state.counters = PersistentCounters(
        run_started_at=now - timedelta(days=75),
        phase_started_at=now - timedelta(days=50),
        energy=EnergyCounters(energy_kwh_current_run=190.0),
        last_tick_utc=now - timedelta(seconds=30),
    )
    await coord.async_select_phase_option("drying")
    assert len(coord.stored_state.run_history) == 1
    # Finishing into curing archives Run Two without clobbering Run One
    await coord.async_finish_run(
        next_phase=GrowthPhase.CURING,
    )
    await coord.async_start_new_run(
        run_name="Run Three",
        initial_phase=GrowthPhase.EARLY_FLOWER,
    )
    assert len(coord.stored_state.run_history) == 2
    assert coord.stored_state.run_history[0].metadata.run_name == "Run One"
    assert coord.stored_state.run_history[1].metadata.run_name == "Run Two"
    assert coord.stored_state.run_history[1].drying_days is not None

    # Direct dropdown -> drying -> start_new_run also archives Run Three
    coord.stored_state.counters = PersistentCounters(
        run_started_at=now - timedelta(days=20),
        phase_started_at=now - timedelta(days=10),
        energy=EnergyCounters(energy_kwh_current_run=55.0),
        last_tick_utc=now - timedelta(seconds=30),
    )
    await coord.async_select_phase_option("drying")
    await coord.async_start_new_run(
        run_name="Run Four",
        initial_phase=GrowthPhase.EARLY_FLOWER,
    )
    assert len(coord.stored_state.run_history) == 3

    # Expire startup grace: 2.0 µmol PPFD while LED is on triggers ppfd_sensor_occluded
    expire_startup_grace(tent.runtime_data)
    await coord.async_update_option_value(OPT_VPD_OFFSET_KPA, 0.1)
    assert "ppfd_sensor_occluded" in coord.data.device_fault_reasons

    # 2) Thermostat writes directly to OPT_DAY_TEMP_OFFSET_C (single source of truth!)
    await hass.services.async_call(
        CLIMATE_DOMAIN,
        SERVICE_SET_TEMPERATURE,
        {
            ATTR_ENTITY_ID: "climate.drying_sync_tent_climate",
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
        "fan.exh_dsync",
        "on",
        {"percentage": 80, "supported_features": 1},
        context=Context(user_id="grower"),
    )
    await hass.async_block_till_done()
    assert tent.runtime_data.override_tracker.is_on_hold("fan.exh_dsync") is True
    assert await hass.config_entries.async_reload(tent.entry_id)
    await hass.async_block_till_done()
    assert tent.runtime_data.override_tracker.is_on_hold("fan.exh_dsync") is True

    # 5) German dashboard localization and advisor resume_entity
    orig_lang = hass.config.language
    try:
        hass.config.language = "de"
        await tent.runtime_data.coordinator.async_set_operating_mode(OperatingMode.ADVISOR)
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
        assert status_cards[0]["resume_entity"] == "button.drying_sync_tent_resume_autopilot"
    finally:
        hass.config.language = orig_lang

    # Removing the sole growbox removes the sidebar dashboard cleanly
    assert await hass.config_entries.async_remove(tent.entry_id)
    assert DASHBOARD_URL_PATH not in hass.data[LOVELACE_DATA].dashboards


async def test_ai_grow_check_blueprint_schema_validation(
    hass: HomeAssistant,
    tmp_path: Path,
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
    inputs = validated["blueprint"]["input"]
    assert "camera_scope" in inputs
    assert inputs["camera_scope"]["default"] == "primary"
    assert "include_sections" in inputs
    assert set(inputs["include_sections"]["default"]) == {
        "live_climate",
        "statistics",
        "hardware",
        "lung_room",
        "irrigation",
        "energy",
        "camera",
        "journal",
    }


async def test_ai_blueprint_execution_and_service_validation_hardening(
    hass: HomeAssistant,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify ai_grow_check blueprint null-input execution & service validation."""
    import probatio as vol
    from homeassistant.setup import async_setup_component

    from custom_components.kraut_control.const import (
        CONF_AI_TASK_ENTITY,
        SERVICE_ANALYZE_GROWBOX,
        SERVICE_SET_ACTUATOR_EXCLUSION,
    )

    monkeypatch.setattr(hass.config, "config_dir", str(tmp_path))
    bp_rel = "kraut_control/ai_grow_check.yaml"
    await hass.async_add_executor_job(
        _install_blueprint_for_test,
        hass.config.config_dir,
        bp_rel,
    )

    tent = await create_tent(hass, "AI BP Tent")
    hass.config_entries.async_update_entry(
        tent,
        options={**tent.options, CONF_AI_TASK_ENTITY: "ai_task.grow_ollama"},
    )
    await hass.async_block_till_done()

    ai_calls: list[dict[str, Any]] = []
    persistent_calls: list[dict[str, Any]] = []

    async def _fake_ai_generate(call: ServiceCall) -> dict[str, Any]:
        ai_calls.append(dict(call.data))
        return {"data": "Canopy looks healthy."}

    async def _on_persistent(call: ServiceCall) -> None:
        persistent_calls.append(dict(call.data))

    hass.services.async_register(
        "ai_task",
        "generate_data",
        _fake_ai_generate,
        supports_response=hass.services.supports_response(DOMAIN, SERVICE_ANALYZE_GROWBOX),
    )
    hass.services.async_register("persistent_notification", "create", _on_persistent)

    # Null ai_task_entity, custom_focus, and explicit include_sections + camera_scope inputs
    assert await async_setup_component(
        hass,
        "automation",
        {
            "automation": [
                {
                    "alias": "AI Grow Check Null Inputs",
                    "use_blueprint": {
                        "path": bp_rel,
                        "input": {
                            "growbox_entity": "sensor.ai_bp_tent_controller_status",
                            "ai_task_entity": None,
                            "custom_focus": None,
                            "include_sections": ["live_climate", "hardware"],
                            "camera_scope": "all",
                            "create_persistent_notification": True,
                        },
                    },
                }
            ]
        },
    )
    await hass.async_block_till_done()
    await hass.services.async_call(
        "automation",
        "trigger",
        {"entity_id": "automation.ai_grow_check_null_inputs", "skip_condition": True},
        blocking=True,
    )
    await hass.async_block_till_done()

    assert len(ai_calls) == 1
    assert ai_calls[0]["entity_id"] == "ai_task.grow_ollama"
    assert "<user_question>\nNone" not in ai_calls[0]["instructions"]
    assert "### Installed Hardware Capability Matrix" in ai_calls[0]["instructions"]
    assert len(persistent_calls) == 1
    assert persistent_calls[0]["message"] == "Canopy looks healthy."

    # bool rejected for integer/float service fields
    with pytest.raises(vol.Invalid):
        await hass.services.async_call(
            DOMAIN,
            SERVICE_SET_PHASE_DAY,
            {ATTR_ENTITY_ID: "sensor.ai_bp_tent_controller_status", "phase_day": True},
            blocking=True,
        )
    with pytest.raises(vol.Invalid):
        await hass.services.async_call(
            DOMAIN,
            SERVICE_FINISH_RUN,
            {ATTR_ENTITY_ID: "sensor.ai_bp_tent_controller_status", "dry_yield_grams": True},
            blocking=True,
        )
    with pytest.raises(vol.Invalid):
        await hass.services.async_call(
            DOMAIN,
            SERVICE_SET_ACTUATOR_EXCLUSION,
            {
                ATTR_ENTITY_ID: "sensor.ai_bp_tent_controller_status",
                "actuator_entity_id": "light.led",
                "duration_minutes": True,
            },
            blocking=True,
        )

    # non-ai_task entity rejected both at schema level and from options
    with pytest.raises(vol.Invalid):
        await hass.services.async_call(
            DOMAIN,
            SERVICE_ANALYZE_GROWBOX,
            {
                ATTR_ENTITY_ID: "sensor.ai_bp_tent_controller_status",
                "ai_task_entity": "sensor.not_ai_task",
            },
            blocking=True,
            return_response=True,
        )
    hass.config_entries.async_update_entry(
        tent,
        options={**tent.options, CONF_AI_TASK_ENTITY: "sensor.bad_opt"},
    )
    await hass.async_block_till_done()
    with pytest.raises(ServiceValidationError) as bad_ai_err:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_ANALYZE_GROWBOX,
            {ATTR_ENTITY_ID: "sensor.ai_bp_tent_controller_status"},
            blocking=True,
            return_response=True,
        )
    assert bad_ai_err.value.translation_key == "invalid_ai_task_entity"

    # media-source://camera/ in non-flowering dark uses non-flowering error key
    hass.config_entries.async_update_entry(
        tent,
        options={**tent.options, CONF_AI_TASK_ENTITY: "ai_task.grow_ollama"},
    )
    await hass.async_block_till_done()
    coord: KrautControlCoordinator = tent.runtime_data.coordinator
    await coord.async_select_phase_option("early_veg")
    monkeypatch.setattr(coord, "is_currently_lights_on", lambda: False)
    from custom_components.kraut_control.services import ai as ai_svc_mod

    hass.data.pop(ai_svc_mod._AI_RATE_LIMIT_KEY, None)
    with pytest.raises(ServiceValidationError) as dark_err:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_ANALYZE_GROWBOX,
            {
                ATTR_ENTITY_ID: "sensor.ai_bp_tent_controller_status",
                "include_sections": ["live_climate"],
                "attachments": [{"media_content_id": "media-source://camera/camera.tent"}],
            },
            blocking=True,
            return_response=True,
        )
    assert dark_err.value.translation_key == "dark_period_snapshot_blocked"


async def test_post_harvest_merge_yield_efficiency_and_timelapse_failure(
    hass: HomeAssistant,
    tmp_path: Path,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify post-harvest media/journal merge, g/kWh yield efficiency, and timelapse failure guard."""
    from custom_components.kraut_control.persistence import JournalMedia, RunJournalEntry
    from custom_components.kraut_control.runs.export import async_build_growbox_export
    from custom_components.kraut_control.runs.snapshots import unique_run_media

    now = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    freezer.move_to(now)
    hass.config.config_dir = str(tmp_path)
    hass.states.async_set("sensor.r8_lc_t", "24.0")
    hass.states.async_set("sensor.r8_lc_h", "55.0")
    hass.states.async_set("light.r8_lc_l", "on")

    entry = make_growbox_entry(
        name="R8 Life Tent",
        temp_sensors=("sensor.r8_lc_t",),
        humidity_sensors=("sensor.r8_lc_h",),
        grow_light="light.r8_lc_l",
        genetics_type="photoperiod",
        initial_phase=GrowthPhase.LATE_FLOWER.value,
        phase_day=40,
        operating_mode="autopilot",
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    coord: KrautControlCoordinator = entry.runtime_data.coordinator

    # Finish run -> DRYING with 200 kWh archived, then update dry_yield_grams during DRYING
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=now - timedelta(days=70),
        phase_started_at=now - timedelta(days=40),
        energy=EnergyCounters(energy_kwh_current_run=200.0),
    )
    await coord.async_finish_run(next_phase=GrowthPhase.DRYING, save_export=False)
    assert coord.stored_state.counters.energy.energy_kwh_current_run == 0.0

    # Updating dry_yield_grams during DRYING must compute g/kWh from archived 200 kWh, NOT 0 kWh!
    rid, meta, g_per_kwh = await coord.async_update_run_metadata(dry_yield_grams=150.0)
    assert rid == "run-001"
    assert meta.dry_yield_grams == 150.0
    assert g_per_kwh == pytest.approx(0.75, abs=0.001)

    # Add post-harvest snapshot & backdated journal entry during DRYING
    dry_snap_entry = RunJournalEntry(
        entry_id="drysnap1",
        timestamp_utc=now + timedelta(days=2),
        run_day=2,
        phase=GrowthPhase.DRYING.value,
        phase_day=2,
        tags=("snapshot",),
        media=(
            JournalMedia(
                file_path="snapshots/r8_life_tent/run_001/dry_snap.jpg",
                captured_at=now + timedelta(days=2),
            ),
        ),
    )
    early_j = RunJournalEntry(
        entry_id="early1",
        timestamp_utc=now - timedelta(days=10),
        run_day=60,
        phase=GrowthPhase.LATE_FLOWER.value,
        phase_day=30,
        tags=("note",),
        content="Earlier flower note",
    )
    late_j = RunJournalEntry(
        entry_id="late1",
        timestamp_utc=now + timedelta(days=2, minutes=1),
        run_day=2,
        phase=GrowthPhase.DRYING.value,
        phase_day=2,
        tags=("note",),
        content="Drying check",
    )
    coord.stored_state.current_run_journal = [late_j, early_j, dry_snap_entry]

    # export(all) during DRYING deduplicates run-001 and folds post-harvest media
    all_payload = await async_build_growbox_export(
        hass,
        entry,
        coord.stored_state,
        run_selection="all",
        include_statistics=False,
        include_timelapse=False,
        now_utc=now + timedelta(days=3),
    )
    assert [r["run_id"] for r in all_payload["runs"]] == ["run-001"]
    assert len(all_payload["runs"][0]["snapshots"]) == 1
    assert [j["entry_id"] for j in all_payload["runs"][0]["journal"]] == [
        "early1",
        "drysnap1",
        "late1",
    ]

    # Finish DRYING -> CURING merges snapshots & sorts journal
    freezer.move_to(now + timedelta(days=7))
    await coord.async_finish_run(next_phase=GrowthPhase.CURING, save_export=False)
    assert coord.stored_state.last_run_summary is not None
    assert len(unique_run_media(coord.stored_state.last_run_summary.journal)) == 1
    assert [j.entry_id for j in coord.stored_state.last_run_summary.journal] == [
        "early1",
        "drysnap1",
        "late1",
    ]

    # Add snapshot during CURING, finish_run -> CURING and start_new_run both preserve snapshots
    cure_snap = RunJournalEntry(
        entry_id="curesnap1",
        timestamp_utc=now + timedelta(days=10),
        run_day=3,
        phase=GrowthPhase.CURING.value,
        phase_day=3,
        tags=("snapshot",),
        media=(
            JournalMedia(
                file_path="snapshots/r8_life_tent/run_001/cure_snap.jpg",
                captured_at=now + timedelta(days=10),
            ),
        ),
    )
    coord.stored_state.current_run_journal = [cure_snap]
    freezer.move_to(now + timedelta(days=11))
    await coord.async_finish_run(next_phase=GrowthPhase.CURING, save_export=False)
    assert len(unique_run_media(coord.stored_state.last_run_summary.journal)) == 2

    cure_snap_2 = RunJournalEntry(
        entry_id="curesnap2",
        timestamp_utc=now + timedelta(days=12),
        run_day=4,
        phase=GrowthPhase.CURING.value,
        phase_day=4,
        tags=("snapshot",),
        media=(
            JournalMedia(
                file_path="snapshots/r8_life_tent/run_001/cure_snap2.jpg",
                captured_at=now + timedelta(days=12),
            ),
        ),
    )
    coord.stored_state.current_run_journal = [cure_snap_2]
    freezer.move_to(now + timedelta(days=13))
    await coord.async_start_new_run(initial_phase=GrowthPhase.SEEDLING)
    assert len(unique_run_media(coord.stored_state.last_run_summary.journal)) == 3

    # Timelapse failure during export_run_data is logged and non-fatal
    with patch(
        "custom_components.kraut_control.runs.snapshots.async_generate_run_timelapse",
        new=AsyncMock(side_effect=RuntimeError("pil boom")),
    ):
        tl_payload = await async_build_growbox_export(
            hass,
            entry,
            coord.stored_state,
            run_selection="run-001",
            include_statistics=False,
            include_timelapse=True,
        )
    assert "timelapse_path" not in tl_payload["runs"][0]
    assert tl_payload["runs"][0].get("timelapse_paths") is None


async def test_export_hardening_traversal_nan_stats_zone_disambiguation_and_markdown(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify primitive guards, path traversal rejection, NaN Recorder rows, zone keys, & Markdown escaping."""
    from custom_components.kraut_control.persistence.codec.primitives import (
        optional_positive_float,
        optional_positive_int,
    )
    from custom_components.kraut_control.runs.export import format_export_markdown
    from custom_components.kraut_control.runs.export.statistics import (
        _async_query_period_statistics,
        _discover_metric_entities,
    )
    from custom_components.kraut_control.runs.export.writer import _write_unique_text_file

    now = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    hass.config.config_dir = str(tmp_path)
    hass.states.async_set("sensor.exp_hard_t", "24.0")
    hass.states.async_set("sensor.exp_hard_h", "55.0")
    hass.states.async_set("switch.exp_hard_pump_1", "off")
    hass.states.async_set("switch.exp_hard_pump_2", "off")
    hass.states.async_set("sensor.exp_hard_soil_1", "45.0")
    hass.states.async_set("sensor.exp_hard_soil_2", "48.0")

    entry = make_growbox_entry(
        name="Hardening Tent",
        temp_sensors=("sensor.exp_hard_t",),
        humidity_sensors=("sensor.exp_hard_h",),
        genetics_type="photoperiod",
        initial_phase=GrowthPhase.LATE_FLOWER.value,
        phase_day=40,
        operating_mode="autopilot",
        subentries_data=[
            {
                "data": {
                    CONF_ZONE_NAME: "Zone 1",
                    CONF_IRRIGATION_ACTUATOR: "switch.exp_hard_pump_1",
                    CONF_SOIL_MOISTURE_SENSOR: "sensor.exp_hard_soil_1",
                },
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Zone 1",
                "unique_id": None,
            },
            {
                "data": {
                    CONF_ZONE_NAME: "Zone 1",
                    CONF_IRRIGATION_ACTUATOR: "switch.exp_hard_pump_2",
                    CONF_SOIL_MOISTURE_SENSOR: "sensor.exp_hard_soil_2",
                },
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Zone 1",
                "unique_id": None,
            },
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # optional_positive_int/float safely reject NaN, Inf, and bool
    for bad_num in (float("nan"), float("inf"), float("-inf"), True, False, 0, -5):
        assert optional_positive_int(bad_num) is None
        assert optional_positive_float(bad_num) is None

    # Reject path traversal on export write and NaN/Inf/bool in Recorder stats
    with pytest.raises(ValueError, match="outside export directory"):
        _write_unique_text_file(tmp_path / "exports", "../escape", "json", "{}")

    fake_rec = MagicMock()
    fake_rec.async_add_executor_job = AsyncMock(
        return_value={
            "sensor.test_temp": [
                {"start": True, "min": True, "mean": float("nan"), "max": float("inf")},
                {"start": now.timestamp(), "min": 21.0, "mean": 23.0, "max": 25.0},
            ]
        }
    )
    with patch("homeassistant.components.recorder.get_instance", return_value=fake_rec):
        avail, stats = await _async_query_period_statistics(
            hass,
            start_time=now - timedelta(days=2),
            end_time=now,
            metric_entities={"canopy_temperature": "sensor.test_temp"},
        )
    assert avail is True
    assert stats["canopy_temperature"]["samples"] == 1
    assert stats["canopy_temperature"]["mean"] == 23.0

    # Duplicate irrigation zone names are disambiguated & Markdown cells/headings escaped
    discovered = _discover_metric_entities(hass, entry)
    soil_keys = [k for k in discovered if k.startswith("soil_moisture_zone_1")]
    assert len(soil_keys) == 2

    md = format_export_markdown(
        [
            {
                "exported_at": now.isoformat(),
                "growbox": {
                    "name": "Box\nInjected",
                    "genetics_type": "photoperiod",
                    "active_phase": "seedling",
                },
                "runs": [
                    {
                        "run_id": "run-001",
                        "run_name": "Summer\nRun",
                        "status": "completed",
                        "total_days": 70,
                        "flower_days": 40,
                    }
                ],
                "setup_advisor": {
                    "capabilities": [
                        {
                            "label": "Heating | A",
                            "tier_label": "full",
                            "detail": "Pipe | and\nnewline",
                        }
                    ],
                    "recommendations": [],
                    "warmup_complete": False,
                },
            }
        ]
    )
    assert "## Box Injected" in md
    assert "### Summer Run (completed)" in md
    assert "run-001" not in md
    assert "| **Heating \\| A** | `full` | Pipe \\| and newline |" in md


async def test_run_display_name_precedence_and_consumers(
    hass: HomeAssistant,
) -> None:
    """Single run_display_name resolver powers Run card, Journal, and Markdown exports."""
    from custom_components.kraut_control.frontend.widgets import (
        build_journal_response,
        build_run_overview_response,
    )
    from custom_components.kraut_control.persistence import LastRunSummary, RunMetadata
    from custom_components.kraut_control.runs.export import (
        async_build_growbox_export,
        format_export_markdown,
    )
    from custom_components.kraut_control.runs.metrics import (
        resolve_run_display_name,
        run_display_name,
    )

    # 1) Canonical precedence: run_name > cultivar · Mon YYYY > cultivar > localized default
    started_mar = datetime(2026, 3, 15, 10, 0, tzinfo=UTC)
    assert (
        resolve_run_display_name(
            run_name="  Spring Batch  ",
            cultivar="Northern Lights",
            started_at=started_mar,
            run_number=3,
            run_id="run-003",
            lang="de",
        )
        == "Spring Batch"
    )
    assert (
        resolve_run_display_name(
            run_name=None,
            cultivar="Northern Lights",
            started_at=started_mar,
            run_number=3,
            run_id="run-003",
            lang="en",
        )
        == "Northern Lights · Mar 2026"
    )
    assert (
        resolve_run_display_name(
            run_name="  ",
            cultivar="Northern Lights",
            started_at="2026-03-15T10:00:00+00:00",
            run_number=3,
            run_id="run-003",
            lang="de",
        )
        == "Northern Lights · Mär 2026"
    )
    assert (
        resolve_run_display_name(
            cultivar="Northern Lights",
            started_at="invalid-date",
            run_number=3,
            lang="en",
        )
        == "Northern Lights"
    )
    assert (
        resolve_run_display_name(
            run_name=None,
            cultivar=None,
            run_number=None,
            run_id="run-004",
            lang="de",
        )
        == "Durchgang #4"
    )
    assert resolve_run_display_name(run_number=None, run_id="no-digits", lang="en") == "Run #1"
    assert (
        run_display_name(
            {
                "run_id": "run-002",
                "run_number": 2,
                "cultivar": "Skunk #1",
                "started_at": "2026-10-05T00:00:00+00:00",
            },
            lang="de",
        )
        == "Skunk #1 · Okt 2026"
    )
    archived_item = LastRunSummary(
        finished_at=datetime(2026, 6, 1, tzinfo=UTC),
        started_at=datetime(2026, 5, 1, tzinfo=UTC),
        total_days=31,
        flower_days=0,
        total_energy_kwh=10.0,
        run_id="run-005",
        run_number=5,
        metadata=RunMetadata(cultivar="White Widow"),
    )
    assert run_display_name(archived_item, lang="de") == "White Widow · Mai 2026"

    # 2) Active run without run_name uses cultivar · Mon YYYY across Run Overview, Journal & Export
    tent = await create_tent(hass, "Display Name Tent")
    coord: KrautControlCoordinator = tent.runtime_data.coordinator
    coord.stored_state.current_run_metadata = replace(
        coord.stored_state.current_run_metadata,
        run_name=None,
        cultivar="Amnesia Haze",
    )
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=datetime(2026, 12, 1, 8, 0, tzinfo=UTC),
    )

    run_ov_de = build_run_overview_response(hass, growbox=tent.title, language="de")
    assert run_ov_de["display_name"] == "Amnesia Haze · Dez 2026"
    assert run_ov_de["run_name"] is None

    journal_de = build_journal_response(hass, growbox=tent.title, language="de")
    assert journal_de["selected_run"]["display_name"] == "Amnesia Haze · Dez 2026"
    assert journal_de["selected_run"]["run_name"] is None

    exp = await async_build_growbox_export(
        hass,
        tent,
        coord.stored_state,
        run_selection="current",
        include_statistics=False,
        include_timelapse=False,
    )
    assert exp["runs"][0]["display_name"] == "Amnesia Haze · Dec 2026"
    md = format_export_markdown([exp])
    assert "### Amnesia Haze · Dec 2026 (active)" in md
    assert "### run-001" not in md


async def test_service_targeting_exclude_and_all_none_sentinels(hass: HomeAssistant) -> None:
    """Verify resolve_target_coordinators honors HA exclude targets and 'all'/'none' sentinels."""
    from homeassistant.helpers import area_registry as ar

    from custom_components.kraut_control.services.targeting import resolve_target_coordinators

    tent_a = await create_tent(hass, "Target Tent Alpha")
    tent_b = await create_tent(hass, "Target Tent Beta")
    tent_c = await create_tent(hass, "Target Tent Gamma")

    dev_reg = dr.async_get(hass)
    area_reg = ar.async_get(hass)

    status_a = status_entity_id(hass, tent_a.entry_id)

    dev_b = next(iter(dr.async_entries_for_config_entry(dev_reg, tent_b.entry_id)))
    dev_c = next(iter(dr.async_entries_for_config_entry(dev_reg, tent_c.entry_id)))
    area_gamma = area_reg.async_create("Gamma Room")
    dev_reg.async_update_device(dev_c.id, area_id=area_gamma.id)

    def _call(data: dict[str, Any]) -> ServiceCall:
        return ServiceCall(hass, DOMAIN, "set_phase_day", data)

    # 'all' resolves every loaded growbox
    all_coords = resolve_target_coordinators(hass, _call({"entity_id": "all"}))
    assert {c.entry.entry_id for c in all_coords} == {
        tent_a.entry_id,
        tent_b.entry_id,
        tent_c.entry_id,
    }

    # 'none' resolves nothing and raises ServiceValidationError
    with pytest.raises(ServiceValidationError):
        resolve_target_coordinators(hass, _call({"entity_id": "none"}))

    # exclude by entity_id
    excl_ent = resolve_target_coordinators(
        hass,
        _call({"entity_id": "all", "exclude": {"entity_id": status_a}}),
    )
    assert {c.entry.entry_id for c in excl_ent} == {tent_b.entry_id, tent_c.entry_id}

    # exclude by device_id
    excl_dev = resolve_target_coordinators(
        hass,
        _call({"entity_id": "all", "exclude": {"device_id": dev_b.id}}),
    )
    assert {c.entry.entry_id for c in excl_dev} == {tent_a.entry_id, tent_c.entry_id}

    # exclude by area_id
    excl_area = resolve_target_coordinators(
        hass,
        _call({"entity_id": "all", "exclude": {"area_id": area_gamma.id}}),
    )
    assert {c.entry.entry_id for c in excl_area} == {tent_a.entry_id, tent_b.entry_id}

    # exclude={"entity_id": "none"} excludes nothing; exclude={"entity_id": "all"} excludes all
    excl_none = resolve_target_coordinators(
        hass,
        _call({"entity_id": "all", "exclude": {"entity_id": "none"}}),
    )
    assert len(excl_none) == 3

    with pytest.raises(ServiceValidationError):
        resolve_target_coordinators(
            hass,
            _call({"entity_id": "all", "exclude": {"entity_id": "all"}}),
        )


async def test_start_new_run_auto_export_retains_advisor_counters_and_targets_run_id(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Auto-export on start_new_run keeps pre-reset role_load/action hints and updates exact run."""
    import json

    from custom_components.kraut_control.const import (
        CONF_AUTO_EXPORT_FORMAT,
        CONF_AUTO_EXPORT_ON_FINISH,
        EXPORT_FORMAT_JSON,
    )
    from custom_components.kraut_control.engine import RoleLoadCounters
    from custom_components.kraut_control.engine.models import UnmetDemandCounters
    from custom_components.kraut_control.persistence import LastRunSummary, StoredGrowboxState
    from custom_components.kraut_control.runs.lifecycle import async_maybe_auto_export

    hass.config.config_dir = str(tmp_path)
    hass.states.async_set("sensor.adv_exp_t", "24.0")
    hass.states.async_set("sensor.adv_exp_h", "55.0")
    hass.states.async_set("fan.adv_exp_exhaust", "on", {"percentage": 80, "supported_features": 1})
    entry = make_growbox_entry(
        entry_id="01KRAUTADVEXP00000000001",
        unique_id="advisor_auto_export_tent",
        name="Advisor Export Tent",
        temp_sensors=("sensor.adv_exp_t",),
        humidity_sensors=("sensor.adv_exp_h",),
        exhaust_fan="fan.adv_exp_exhaust",
        initial_phase=GrowthPhase.LATE_FLOWER.value,
        options={
            CONF_AUTO_EXPORT_ON_FINISH: True,
            CONF_AUTO_EXPORT_FORMAT: EXPORT_FORMAT_JSON,
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    now = datetime(2026, 8, 20, 12, 0, tzinfo=UTC)
    # Seed heavy exhaust saturation and repeated action hints on the finishing run.
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=now - timedelta(days=30),
        phase_started_at=now - timedelta(days=15),
        last_tick_utc=now - timedelta(minutes=1),
        energy=EnergyCounters(energy_kwh_current_run=42.0),
        unmet_demand=UnmetDemandCounters(observed_hours=200.0, unmet_dehumidify_hours=40.0),
        role_load=(
            (
                "exhaust_fan",
                RoleLoadCounters(
                    demand_hours=120.0,
                    saturated_hours=80.0,
                ),
            ),
        ),
        action_hints=ActionHintState(counts=(("check_filter", 6),)),
    )

    await coord.async_start_new_run(initial_phase=GrowthPhase.SEEDLING, run_name="Next Run")
    archived = coord.stored_state.last_run_summary
    assert archived is not None
    assert archived.export_path is not None
    export_text = await hass.async_add_executor_job(Path(archived.export_path).read_text, "utf-8")
    exported = json.loads(export_text)
    rec_codes = {rec["code"] for rec in exported["setup_advisor"]["recommendations"]}
    assert "exhaust_at_capacity" in rec_codes

    # async_maybe_auto_export updates the targeted run_id rather than clobbering a newer archive
    run_old = LastRunSummary(
        finished_at=now - timedelta(days=10),
        total_days=20,
        flower_days=10,
        total_energy_kwh=15.0,
        run_id="run-010",
        run_number=10,
    )
    run_new = LastRunSummary(
        finished_at=now,
        total_days=25,
        flower_days=12,
        total_energy_kwh=18.0,
        run_id="run-011",
        run_number=11,
    )
    st = StoredGrowboxState(run_history=[run_old, run_new], counters=PersistentCounters())
    saved_old = await async_maybe_auto_export(
        hass,
        entry,
        st,
        run_old,
        save_export=True,
        now=now,
    )
    assert saved_old is not None
    assert st.run_history[0].export_path == saved_old
    assert st.run_history[1].export_path is None

    assert await hass.config_entries.async_unload(entry.entry_id)


async def test_disjoint_drying_accounting_finish_timer_cleanup_and_lts_drying_end(
    hass: HomeAssistant,
) -> None:
    """Verify unarchived drying subtraction, finish_run timer clearing, and drying_finished_at LTS end."""
    from custom_components.kraut_control.persistence import LastRunSummary, StoredGrowboxState
    from custom_components.kraut_control.runs.export import async_build_growbox_export
    from custom_components.kraut_control.runs.lifecycle import apply_finish_run

    hass.states.async_set("sensor.dry_acc_t", "20.0")
    hass.states.async_set("sensor.dry_acc_h", "60.0")
    entry = make_growbox_entry(
        entry_id="01KRAUTDRYACC00000000001",
        unique_id="dry_acc_tent",
        name="Dry Acc Tent",
        temp_sensors=("sensor.dry_acc_t",),
        humidity_sensors=("sensor.dry_acc_h",),
        initial_phase=GrowthPhase.LATE_FLOWER.value,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    now = datetime(2026, 9, 20, 12, 0, tzinfo=UTC)
    # Run entered DRYING directly via phase dropdown (not yet archived), with 80 kWh total
    # including 12 kWh spent during 7 days of drying, plus active pause/inspection timers.
    st = StoredGrowboxState(
        active_phase=GrowthPhase.DRYING,
        maintenance_pause_until=now + timedelta(minutes=20),
        inspection_light_until=now + timedelta(minutes=10),
        counters=PersistentCounters(
            run_started_at=now - timedelta(days=56),
            phase_started_at=now - timedelta(days=6),
            last_tick_utc=now - timedelta(minutes=1),
            energy=EnergyCounters(
                energy_kwh_current_run=80.0,
                phase_energy_kwh=12.0,
            ),
        ),
    )
    summary = apply_finish_run(hass, entry, st, now=now, next_phase=GrowthPhase.CURING)
    assert summary is not None
    assert summary.drying_days == 7
    assert summary.drying_energy_kwh == 12.0
    assert summary.total_days == 50
    assert summary.total_energy_kwh == 68.0
    assert summary.drying_finished_at == now
    assert st.maintenance_pause_until is None
    assert st.inspection_light_until is None

    # Archived run LTS query uses drying_finished_at when present
    finished_at = now - timedelta(days=7)
    drying_end = now
    arch = LastRunSummary(
        started_at=now - timedelta(days=56),
        finished_at=finished_at,
        drying_finished_at=drying_end,
        total_days=50,
        flower_days=30,
        total_energy_kwh=68.0,
        drying_days=7,
        drying_energy_kwh=12.0,
        run_id="run-001",
    )
    export_state = StoredGrowboxState(run_history=[arch])
    captured_end: list[datetime] = []

    async def _fake_stats(_hass: Any, **kwargs: Any) -> tuple[bool, dict[str, Any]]:
        captured_end.append(kwargs["end_time"])
        return True, {}

    with patch(
        "custom_components.kraut_control.runs.export.builder._async_query_period_statistics",
        side_effect=_fake_stats,
    ):
        await async_build_growbox_export(
            hass,
            entry,
            replace(export_state),
            run_selection="run-001",
            include_statistics=True,
            include_timelapse=False,
            now_utc=now + timedelta(days=2),
        )
    assert captured_end == [drying_end]
    assert await hass.config_entries.async_unload(entry.entry_id)


async def test_custom_recipe_phase_transitions_and_noop_selection(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify custom-recipe phase_change logging and no-op phase selection guard."""
    from custom_components.kraut_control.const import (
        CONF_BASE_PHASE,
        CONF_RECIPE_NAME,
        EVENT_KRAUT_CONTROL_ACTIVITY,
        JOURNAL_TAG_PHASE_CHANGE,
        SUBENTRY_TYPE_PHASE_RECIPE,
    )

    t0 = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    freezer.move_to(t0)
    hass.states.async_set("sensor.rec_l2_t", "24.0")
    hass.states.async_set("sensor.rec_l2_h", "55.0")

    entry = make_growbox_entry(
        entry_id="01KRAUTRECL2000000000001",
        unique_id="rec_l2_tent",
        name="Recipe L2 Tent",
        temp_sensors=("sensor.rec_l2_t",),
        humidity_sensors=("sensor.rec_l2_h",),
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
        subentries_data=[
            {
                "subentry_id": "sub_rec_a",
                "subentry_type": SUBENTRY_TYPE_PHASE_RECIPE,
                "title": "Cool Finish",
                "unique_id": "cool_finish",
                "data": {
                    CONF_RECIPE_NAME: "Cool Finish",
                    CONF_BASE_PHASE: GrowthPhase.EARLY_FLOWER.value,
                },
            },
            {
                "subentry_id": "sub_rec_b",
                "subentry_type": SUBENTRY_TYPE_PHASE_RECIPE,
                "title": "Late Boost",
                "unique_id": "late_boost",
                "data": {
                    CONF_RECIPE_NAME: "Late Boost",
                    CONF_BASE_PHASE: GrowthPhase.EARLY_FLOWER.value,
                },
            },
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord: KrautControlCoordinator = entry.runtime_data.coordinator
    phase_events: list[dict[str, Any]] = []

    @callback
    def _on_activity(event: Event[dict[str, Any]]) -> None:
        if event.data.get("kind") == "phase_change":
            phase_events.append(dict(event.data))

    unsub = hass.bus.async_listen(EVENT_KRAUT_CONTROL_ACTIVITY, _on_activity)
    try:
        # 1) Re-selecting the active built-in phase after 3 days is a clean no-op.
        orig_phase_start = coord.stored_state.counters.phase_started_at
        orig_hist_len = len(coord.stored_state.current_run_phase_history)
        freezer.move_to(t0 + timedelta(days=3))
        await coord.async_select_phase_option(GrowthPhase.EARLY_FLOWER.value)
        await hass.async_block_till_done()
        assert coord.stored_state.counters.phase_started_at == orig_phase_start
        assert len(coord.stored_state.current_run_phase_history) == orig_hist_len
        assert coord.stored_state.current_run_journal == []
        assert phase_events == []

        # 2) Switching built-in early_flower -> custom recipe A (same base phase) logs entry.
        await coord.async_select_phase_option("recipe:sub_rec_a")
        await hass.async_block_till_done()
        rec_a_phase_start = coord.stored_state.counters.phase_started_at
        phase_entries = [
            e for e in coord.stored_state.current_run_journal if JOURNAL_TAG_PHASE_CHANGE in e.tags
        ]
        assert len(phase_entries) == 1
        assert phase_entries[0].content == "Cool Finish"
        assert len(phase_events) == 1

        # 3) Re-selecting recipe:sub_rec_a after 2 days is a no-op (keeps phase_day & no dup).
        hist_len_a = len(coord.stored_state.current_run_phase_history)
        freezer.move_to(t0 + timedelta(days=5))
        await coord.async_select_phase_option("recipe:sub_rec_a")
        await hass.async_block_till_done()
        assert coord.stored_state.counters.phase_started_at == rec_a_phase_start
        assert len(coord.stored_state.current_run_phase_history) == hist_len_a
        assert len(coord.stored_state.current_run_journal) == 1
        assert len(phase_events) == 1

        # 4) Switching recipe A -> recipe B (same base phase) logs a new phase_change entry.
        await coord.async_select_phase_option("recipe:sub_rec_b")
        await hass.async_block_till_done()
        assert len(coord.stored_state.current_run_journal) == 2
        assert coord.stored_state.current_run_journal[-1].content == "Late Boost"
        assert len(phase_events) == 2

        # 5) Switching recipe B -> built-in early_flower (same base phase!) logs phase_change.
        freezer.move_to(t0 + timedelta(days=6))
        await coord.async_select_phase_option(GrowthPhase.EARLY_FLOWER.value)
        await hass.async_block_till_done()
        assert coord.stored_state.custom_recipe_subentry_id is None
        assert len(coord.stored_state.current_run_journal) == 3
        assert coord.stored_state.current_run_journal[-1].tags == (JOURNAL_TAG_PHASE_CHANGE,)
        assert coord.stored_state.current_run_journal[-1].content == ""
        assert len(phase_events) == 3
    finally:
        unsub()
    assert await hass.config_entries.async_unload(entry.entry_id)


def test_lifecycle_primitives_numeric_guards_and_context_resolution() -> None:
    """Verify UNSET sentinel, note/genetics/slot normalization, phase closure, summary guards, and gap lookup."""
    import copy
    import math

    from custom_components.kraut_control.const import (
        HARVEST_SLOT_ANY_TIME,
        HARVEST_SLOT_END_OF_DARK,
    )
    from custom_components.kraut_control.persistence import PhaseRecord
    from custom_components.kraut_control.runs.lifecycle import (
        POST_HARVEST_PHASES,
        UNSET,
        build_run_summary,
        clean_harvest_slot_preference,
        clean_optional_genetics,
        close_open_phase_record,
        merge_notes,
        resolve_run_context_for_timestamp,
    )

    assert copy.copy(UNSET) is UNSET
    assert copy.deepcopy(UNSET) is UNSET
    assert UNSET is not None
    assert POST_HARVEST_PHASES == frozenset({GrowthPhase.DRYING, GrowthPhase.CURING})

    # merge_notes strips whitespace-only inputs and joins non-empty strings
    assert merge_notes(None, None) is None
    assert merge_notes("   ", "") is None
    assert merge_notes("  First ", "   ") == "First"
    assert merge_notes("  ", " Second ") == "Second"
    assert merge_notes("First", "Second") == "First\nSecond"

    # Genetics & harvest slot preference normalization
    assert clean_optional_genetics("  AUTOFLOWER ") == "autoflower"
    assert clean_optional_genetics("invalid") is None
    assert clean_optional_genetics(123) is None
    assert clean_harvest_slot_preference(" END_OF_DARK_PERIOD ") == HARVEST_SLOT_END_OF_DARK
    assert clean_harvest_slot_preference("bogus") is None
    assert clean_harvest_slot_preference(None) is None

    # close_open_phase_record: empty without fallback, backward clock skew, closed tail, tiny/non-finite energy
    t0 = datetime(2026, 7, 10, 12, 0, tzinfo=UTC)
    naive_earlier = datetime(2026, 7, 9, 12, 0)
    assert (
        close_open_phase_record(
            [],
            now=t0,
            fallback_phase="seedling",
            fallback_started_at=None,
        )
        == []
    )
    synthesized = close_open_phase_record(
        [],
        now=naive_earlier,
        fallback_phase="early_veg",
        fallback_started_at=t0,
        phase_energy_kwh=1e-6,
    )
    assert len(synthesized) == 1
    assert synthesized[0].ended_at == t0
    assert synthesized[0].duration_days == 1
    assert synthesized[0].energy_kwh is None

    already_closed = [
        PhaseRecord(
            phase="seedling",
            started_at=t0 - timedelta(days=5),
            ended_at=t0 - timedelta(days=1),
            duration_days=5,
            energy_kwh=4.2,
        )
    ]
    assert (
        close_open_phase_record(
            already_closed,
            now=t0,
            fallback_phase="seedling",
            fallback_started_at=t0,
            phase_energy_kwh=99.0,
        )
        == already_closed
    )

    skew_closed = close_open_phase_record(
        [PhaseRecord(phase="early_flower", started_at=t0)],
        now=naive_earlier,
        fallback_phase="early_flower",
        fallback_started_at=t0,
        phase_energy_kwh=float("inf"),
    )
    assert skew_closed[0].ended_at == t0
    assert skew_closed[0].duration_days == 1
    assert skew_closed[0].energy_kwh is None

    # build_run_summary guards non-finite/negative/overflow prices, role energy, and metadata fields
    counters = PersistentCounters(
        run_started_at=t0 - timedelta(days=10),
        phase_started_at=t0 - timedelta(days=5),
        energy=EnergyCounters(energy_kwh_current_run=50.0),
    )
    summary_nan_price = build_run_summary(
        now=datetime(2026, 7, 10, 12, 0),
        counters=counters,
        active_phase=GrowthPhase.EARLY_VEG,
        run_number=0,
        genetics_type="invalid",
        dry_yield_grams=-5.0,
        harvest_slot_preference="invalid",
        electricity_price_per_kwh=float("nan"),
        currency="  ",
        role_energy_kwh=(
            ("grow_light", 12.34567),
            ("", 5.0),
            ("heater", float("nan")),
            ("fan", 0.0),
            ("dehum", -2.0),
        ),
    )
    assert summary_nan_price.finished_at == t0
    assert summary_nan_price.run_number == 1
    assert summary_nan_price.electricity_price_per_kwh is None
    assert summary_nan_price.estimated_cost is None
    assert summary_nan_price.currency is None
    assert summary_nan_price.metadata.genetics_type is None
    assert summary_nan_price.metadata.dry_yield_grams is None
    assert summary_nan_price.metadata.harvest_slot_preference == HARVEST_SLOT_ANY_TIME
    assert summary_nan_price.role_energy_kwh == (("grow_light", 12.3457),)

    summary_neg_price = build_run_summary(
        now=t0,
        counters=counters,
        active_phase=GrowthPhase.EARLY_VEG,
        electricity_price_per_kwh=-0.5,
    )
    assert summary_neg_price.electricity_price_per_kwh == 0.0
    assert math.copysign(1.0, summary_neg_price.electricity_price_per_kwh) == 1.0
    assert summary_neg_price.estimated_cost == 0.0
    assert math.copysign(1.0, summary_neg_price.estimated_cost) == 1.0

    summary_overflow = build_run_summary(
        now=t0,
        counters=replace(counters, energy=EnergyCounters(energy_kwh_current_run=1e308)),
        active_phase=GrowthPhase.EARLY_VEG,
        electricity_price_per_kwh=10.0,
    )
    assert summary_overflow.electricity_price_per_kwh == 10.0
    assert summary_overflow.estimated_cost is None

    # resolve_run_context_for_timestamp handles naive timestamps, exact boundaries, and history gaps
    gap_history = (
        PhaseRecord(
            phase="early_veg",
            started_at=t0,
            ended_at=t0 + timedelta(days=5),
            duration_days=6,
        ),
        PhaseRecord(
            phase="stretch",
            started_at=t0 + timedelta(days=10),
            ended_at=t0 + timedelta(days=15),
            duration_days=6,
        ),
        PhaseRecord(
            phase="early_flower",
            started_at=t0 + timedelta(days=15),
            ended_at=t0 + timedelta(days=30),
            duration_days=16,
        ),
    )
    # Timestamp inside gap (day 8) resolves to latest already-started phase, not future stretch
    assert resolve_run_context_for_timestamp(
        timestamp_utc=datetime(2026, 7, 17, 12, 0),
        run_started_at=t0,
        phase_history=gap_history,
        fallback_phase="seedling",
        fallback_phase_started_at=t0,
    ) == (8, "early_veg", 8)
    # Exact boundary at day 15 prefers newly entered early_flower over closing stretch
    assert resolve_run_context_for_timestamp(
        timestamp_utc=t0 + timedelta(days=15),
        run_started_at=t0,
        phase_history=gap_history,
        fallback_phase="seedling",
        fallback_phase_started_at=t0,
    ) == (16, "early_flower", 1)
    # Timestamp before the earliest phase record falls back to the first recorded phase
    assert resolve_run_context_for_timestamp(
        timestamp_utc=t0 - timedelta(days=2),
        run_started_at=t0 - timedelta(days=2),
        phase_history=gap_history,
        fallback_phase="seedling",
        fallback_phase_started_at=t0 - timedelta(days=2),
    ) == (1, "early_veg", 1)
    # Empty phase history falls back to active phase & fallback_phase_started_at
    assert resolve_run_context_for_timestamp(
        timestamp_utc=t0 + timedelta(days=4),
        run_started_at=t0,
        phase_history=(),
        fallback_phase="late_veg",
        fallback_phase_started_at=t0 + timedelta(days=2),
    ) == (5, "late_veg", 3)


def test_drying_enrichment_clamping_journal_eviction_and_post_harvest_yield_sync(
    hass: HomeAssistant,
) -> None:
    """Verify drying energy clamping, journal merge eviction, unarchived curing, and yield sync."""
    import math

    from custom_components.kraut_control.const import (
        HARVEST_SLOT_END_OF_DARK,
        MAX_JOURNAL_ENTRIES_PER_RUN,
    )
    from custom_components.kraut_control.persistence import (
        LastRunSummary,
        RunJournalEntry,
        RunMetadata,
        StoredGrowboxState,
    )
    from custom_components.kraut_control.runs.lifecycle import (
        apply_finish_run,
        apply_start_new_run,
        apply_update_run_metadata,
        enrich_latest_run_with_drying,
    )

    entry = make_growbox_entry(name="Drying Guards Tent")
    t0 = datetime(2026, 8, 1, 12, 0, tzinfo=UTC)

    # Empty history -> enrich_latest_run_with_drying returns None cleanly
    empty_state = StoredGrowboxState()
    assert enrich_latest_run_with_drying(empty_state, now=t0) is None

    # Non-finite, negative, and -0.0 drying energy clamp to canonical +0.0
    for bad_energy in (float("nan"), float("inf"), float("-inf"), -4.25, -0.0):
        arch = LastRunSummary(
            finished_at=t0 - timedelta(days=3),
            total_days=60,
            flower_days=40,
            total_energy_kwh=100.0,
            run_id="run-001",
            run_number=1,
        )
        # run_counter=2 so current_already_archived is False (standalone call leaves active meta alone)
        st = StoredGrowboxState(
            run_counter=2,
            current_run_metadata=RunMetadata(dry_yield_grams=None),
            run_history=[arch],
            counters=PersistentCounters(
                phase_started_at=t0 - timedelta(days=3),
                energy=EnergyCounters(energy_kwh_current_run=bad_energy),
            ),
        )
        enriched = enrich_latest_run_with_drying(st, now=t0, dry_yield_grams=111.5)
        assert enriched is not None
        assert enriched.drying_energy_kwh == 0.0
        assert math.copysign(1.0, enriched.drying_energy_kwh) == 1.0
        assert enriched.metadata.dry_yield_grams == 111.5
        assert st.current_run_metadata.dry_yield_grams is None

    # Merging post-harvest journal entries beyond retention cap reports evicted entries
    existing_entries = tuple(
        RunJournalEntry(
            entry_id=f"old-{i:04d}",
            timestamp_utc=t0 - timedelta(days=20) + timedelta(minutes=i),
            run_day=1,
            phase="early_flower",
            phase_day=1,
            tags=("note",),
            content=f"Old note {i}",
        )
        for i in range(MAX_JOURNAL_ENTRIES_PER_RUN)
    )
    arch_full = LastRunSummary(
        finished_at=t0 - timedelta(days=2),
        total_days=70,
        flower_days=45,
        total_energy_kwh=120.0,
        run_id="run-001",
        run_number=1,
        journal=existing_entries,
    )
    extra_drying_entry = RunJournalEntry(
        entry_id="dry-new-1",
        timestamp_utc=t0,
        run_day=2,
        phase="drying",
        phase_day=2,
        tags=("note",),
        content="Stem snap check",
    )
    st_evict = StoredGrowboxState(
        active_phase=GrowthPhase.DRYING,
        run_counter=1,
        run_history=[arch_full],
        current_run_journal=[extra_drying_entry],
        counters=PersistentCounters(
            phase_started_at=t0 - timedelta(days=2),
            energy=EnergyCounters(energy_kwh_current_run=3.25),
        ),
    )
    evicted: list[RunJournalEntry] = []
    enriched_ev = enrich_latest_run_with_drying(
        st_evict,
        now=t0,
        dry_yield_grams=150.0,
        evicted_journal_entries=evicted,
    )
    assert enriched_ev is not None
    assert len(evicted) == 1
    assert evicted[0].entry_id == "old-0000"
    assert st_evict.current_run_metadata.dry_yield_grams == 150.0

    # Active metadata edit during Drying/Curing preserves yield recorded at finish_run
    st_yield = StoredGrowboxState(
        active_phase=GrowthPhase.LATE_FLOWER,
        operating_mode=OperatingMode.MANUAL,
        current_run_metadata=RunMetadata(run_name="Harvest Run"),
        counters=PersistentCounters(
            run_started_at=t0 - timedelta(days=70),
            phase_started_at=t0 - timedelta(days=20),
            last_tick_utc=t0 - timedelta(minutes=1),
            energy=EnergyCounters(energy_kwh_current_run=140.0),
        ),
    )
    # Finishing from MANUAL -> DRYING resets operating mode to AUTOPILOT
    finished_dry = apply_finish_run(
        hass,
        entry,
        st_yield,
        now=t0,
        next_phase=GrowthPhase.DRYING,
        dry_yield_grams=150.0,
    )
    assert finished_dry is not None
    assert st_yield.operating_mode is OperatingMode.AUTOPILOT
    assert st_yield.current_run_metadata.dry_yield_grams == 150.0

    # Updating an unrelated active field + invalid slot pref + unchanged harvest_ready_marked
    st_yield.harvest_slot_fired_at = t0
    st_yield.harvest_slot_active_window_end = t0 + timedelta(hours=2)
    is_act, rid, updated_meta, _ = apply_update_run_metadata(
        entry,
        st_yield,
        breeder="Sensi",
        harvest_slot_preference="invalid_pref",
        harvest_ready_marked=False,
    )
    assert is_act is True and rid == "run-001"
    assert updated_meta.breeder == "Sensi"
    assert updated_meta.dry_yield_grams == 150.0
    assert updated_meta.harvest_slot_preference == "any_time"
    assert st_yield.harvest_slot_fired_at == t0
    assert st_yield.last_run_summary is not None
    assert st_yield.last_run_summary.metadata.dry_yield_grams == 150.0

    # Valid harvest_slot_preference change clears one-shot trigger latch
    apply_update_run_metadata(entry, st_yield, harvest_slot_preference=HARVEST_SLOT_END_OF_DARK)
    assert st_yield.harvest_slot_fired_at is None
    assert st_yield.harvest_slot_active_window_end is None

    # Unarchived CURING run archives cleanly without subtracting drying days
    st_unarch_curing = StoredGrowboxState(
        active_phase=GrowthPhase.CURING,
        counters=PersistentCounters(
            run_started_at=t0 - timedelta(days=40),
            phase_started_at=t0 - timedelta(days=5),
            last_tick_utc=t0 - timedelta(minutes=1),
            energy=EnergyCounters(energy_kwh_current_run=65.0),
        ),
    )
    curing_arch = apply_finish_run(
        hass,
        entry,
        st_unarch_curing,
        now=t0,
        next_phase=GrowthPhase.CURING,
    )
    assert curing_arch is not None
    assert curing_arch.total_days == 41
    assert curing_arch.drying_days is None

    # Starting a new run from untouched empty state skips archiving, keeps run_counter=1,
    # respects keep_phase_plan=True, and honors explicit operating_mode
    st_fresh = StoredGrowboxState(
        run_counter=1,
        current_run_phase_plan={"early_veg": 28},
        counters=PersistentCounters(
            run_started_at=t0,
            energy=EnergyCounters(energy_kwh_current_run=float("inf")),
        ),
    )
    archived_empty = apply_start_new_run(
        hass,
        entry,
        st_fresh,
        now=t0,
        initial_phase=GrowthPhase.SEEDLING,
        operating_mode=OperatingMode.MANUAL,
        keep_phase_plan=True,
    )
    assert archived_empty is None
    assert st_fresh.run_counter == 1
    assert st_fresh.current_run_phase_plan == {"early_veg": 28}
    assert st_fresh.operating_mode is OperatingMode.MANUAL


def test_phase_change_and_phase_day_invariants_and_naive_timestamps() -> None:
    """Verify flower anchor invariants, backdating clamps, eviction, and naive-timestamp safety."""
    from custom_components.kraut_control.persistence import (
        MAX_PHASE_CHANGE_ENTRIES_PER_RUN,
        PhaseRecord,
        RunJournalEntry,
        StoredGrowboxState,
    )
    from custom_components.kraut_control.runs.lifecycle import (
        apply_phase_change,
        apply_set_phase_day,
    )

    t0 = datetime(2026, 9, 1, 12, 0, tzinfo=UTC)

    # Leaving flower with anchor=None does not raise and clears flower_started_at
    st_no_anchor = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_FLOWER,
        flower_started_at=None,
        counters=PersistentCounters(run_started_at=None, phase_started_at=None),
    )
    apply_phase_change(st_no_anchor, now=datetime(2026, 9, 1, 12, 0), next_phase=GrowthPhase.DRYING)
    assert st_no_anchor.completed_flower_days == 0
    assert st_no_anchor.flower_started_at is None
    assert st_no_anchor.counters.run_started_at == t0

    # Backdating into a flower sub-phase clamps flower_started_at <= phase_started_at
    st_backdate = StoredGrowboxState(
        active_phase=GrowthPhase.STRETCH,
        flower_started_at=datetime(2026, 8, 27, 12, 0),  # naive 5d ago
        counters=PersistentCounters(
            run_started_at=t0 - timedelta(days=30),
            phase_started_at=t0 - timedelta(days=5),
        ),
    )
    apply_phase_change(
        st_backdate,
        now=t0,
        next_phase=GrowthPhase.LATE_FLOWER,
        phase_day=20,
    )
    assert st_backdate.counters.phase_started_at == t0 - timedelta(days=19)
    assert st_backdate.flower_started_at == t0 - timedelta(days=19)

    # Re-applying the exact same phase & recipe skips duplicate journal logging
    journal_before = list(st_backdate.current_run_journal)
    apply_phase_change(
        st_backdate,
        now=t0 + timedelta(hours=1),
        next_phase=GrowthPhase.LATE_FLOWER,
        phase_day=20,
    )
    assert st_backdate.current_run_journal == journal_before

    # Exceeding MAX_PHASE_CHANGE_ENTRIES_PER_RUN collects evicted phase entries
    st_many = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_VEG,
        counters=PersistentCounters(run_started_at=t0, phase_started_at=t0),
        current_run_journal=[
            RunJournalEntry(
                entry_id=f"pc-{i:03d}",
                timestamp_utc=t0 + timedelta(minutes=i),
                run_day=1,
                phase="early_veg",
                phase_day=1,
                tags=("phase_change",),
            )
            for i in range(MAX_PHASE_CHANGE_ENTRIES_PER_RUN)
        ],
    )
    evicted_phase: list[RunJournalEntry] = []
    apply_phase_change(
        st_many,
        now=t0 + timedelta(hours=5),
        next_phase=GrowthPhase.LATE_VEG,
        evicted_journal_entries=evicted_phase,
    )
    assert len(evicted_phase) == 1
    assert evicted_phase[0].entry_id == "pc-000"

    # apply_set_phase_day: flower with flower_started_at=None, closed trailing history, and naive now
    st_set_day = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_FLOWER,
        flower_started_at=None,
        counters=PersistentCounters(
            run_started_at=datetime(2026, 8, 25, 12, 0),  # naive
            phase_started_at=datetime(2026, 8, 28, 12, 0),  # naive
        ),
        current_run_phase_history=[
            PhaseRecord(
                phase="early_flower",
                started_at=t0 - timedelta(days=4),
                ended_at=t0 - timedelta(days=1),
                duration_days=4,
            )
        ],
    )
    apply_set_phase_day(st_set_day, now=datetime(2026, 9, 1, 12, 0), phase_day=12)
    assert st_set_day.flower_started_at == t0 - timedelta(days=11)
    assert st_set_day.counters.phase_started_at == t0 - timedelta(days=11)
    assert st_set_day.counters.run_started_at == t0 - timedelta(days=11)
    # Closed trailing phase record is NOT mutated in place
    assert st_set_day.current_run_phase_history[0].ended_at == t0 - timedelta(days=1)

    # Non-flower apply_set_phase_day with run_started_at=None, flower_started_at=None,
    # and empty phase_history synthesizes an open record without touching flower_started_at
    st_veg_empty = StoredGrowboxState(
        active_phase=GrowthPhase.EARLY_VEG,
        flower_started_at=None,
        counters=PersistentCounters(run_started_at=None, phase_started_at=None),
        current_run_phase_history=[],
    )
    apply_set_phase_day(st_veg_empty, now=t0, phase_day=7)
    assert st_veg_empty.flower_started_at is None
    assert st_veg_empty.counters.phase_started_at == t0 - timedelta(days=6)
    assert st_veg_empty.counters.run_started_at == t0 - timedelta(days=6)
    assert st_veg_empty.current_run_phase_history == [
        PhaseRecord(phase="early_veg", started_at=t0 - timedelta(days=6))
    ]

    # Flower sub-phase shift preserves prior flower sub-phase duration by shifting flower_started_at
    st_flower_shift = StoredGrowboxState(
        active_phase=GrowthPhase.LATE_FLOWER,
        flower_started_at=t0 - timedelta(days=30),
        counters=PersistentCounters(
            run_started_at=t0 - timedelta(days=60),
            phase_started_at=t0 - timedelta(days=10),
        ),
        current_run_phase_history=[
            PhaseRecord(phase="late_flower", started_at=t0 - timedelta(days=10))
        ],
    )
    apply_set_phase_day(st_flower_shift, now=t0, phase_day=15)
    assert st_flower_shift.counters.phase_started_at == t0 - timedelta(days=14)
    assert st_flower_shift.flower_started_at == t0 - timedelta(days=34)
    assert st_flower_shift.current_run_phase_history[0].started_at == t0 - timedelta(days=14)


def test_apply_reconfigured_state_mode_phase_day_and_shift_cancellation() -> None:
    """Verify apply_reconfigured_state baseline diffing, mode/phase/day updates, and shift cancel."""
    from custom_components.kraut_control.persistence import (
        PhaseRecord,
        StoredGrowboxState,
    )
    from custom_components.kraut_control.runs.lifecycle import apply_reconfigured_state

    t0 = datetime(2026, 9, 15, 12, 0, tzinfo=UTC)

    # 1) No-op when live state matches target (with phase_started_at=None -> uses fallback_day)
    st_noop = StoredGrowboxState(
        operating_mode=OperatingMode.AUTOPILOT,
        active_phase=GrowthPhase.EARLY_VEG,
        inspection_light_until=t0 + timedelta(minutes=15),
        counters=PersistentCounters(phase_started_at=None, lights_on_shift=None),
    )
    changed_noop = apply_reconfigured_state(
        st_noop,
        now=t0,
        new_mode=OperatingMode.AUTOPILOT,
        new_phase=GrowthPhase.EARLY_VEG,
        phase_day=4,
        fallback_day=4,
        cancel_lights_on_shift=True,
    )
    assert changed_noop is False
    assert st_noop.inspection_light_until == t0 + timedelta(minutes=15)

    # 2) Explicit baseline skips phase/day mutation when form values equal the opening baseline
    st_base = StoredGrowboxState(
        operating_mode=OperatingMode.AUTOPILOT,
        active_phase=GrowthPhase.EARLY_VEG,
        counters=PersistentCounters(
            run_started_at=t0 - timedelta(days=9),
            phase_started_at=t0 - timedelta(days=9),
        ),
    )
    changed_base = apply_reconfigured_state(
        st_base,
        now=t0,
        new_mode=OperatingMode.ADVISOR,
        new_phase=GrowthPhase.EARLY_VEG,
        phase_day=5,
        baseline=("autopilot", "early_veg", 5),
    )
    assert changed_base is True
    assert st_base.operating_mode is OperatingMode.ADVISOR
    assert st_base.counters.phase_started_at == t0 - timedelta(days=9)

    # 3) Phase change clears inspection_light_until and records phase transition
    st_phase = StoredGrowboxState(
        operating_mode=OperatingMode.AUTOPILOT,
        active_phase=GrowthPhase.EARLY_VEG,
        inspection_light_until=t0 + timedelta(minutes=20),
        counters=PersistentCounters(
            run_started_at=t0 - timedelta(days=14),
            phase_started_at=t0 - timedelta(days=14),
        ),
        current_run_phase_history=[
            PhaseRecord(phase="early_veg", started_at=t0 - timedelta(days=14))
        ],
    )
    changed_phase = apply_reconfigured_state(
        st_phase,
        now=t0,
        new_mode=OperatingMode.AUTOPILOT,
        new_phase=GrowthPhase.STRETCH,
        phase_day=3,
    )
    assert changed_phase is True
    assert st_phase.active_phase is GrowthPhase.STRETCH
    assert st_phase.inspection_light_until is None
    assert st_phase.counters.phase_started_at == t0 - timedelta(days=2)

    # 4) Same phase with changed phase_day + active lights_on_shift cancellation
    shift = LightsOnShiftState(
        start_time=time(6, 0),
        current_time=time(7, 0),
        target_time=time(8, 0),
    )
    st_day = StoredGrowboxState(
        operating_mode=OperatingMode.AUTOPILOT,
        active_phase=GrowthPhase.LATE_VEG,
        counters=PersistentCounters(
            run_started_at=t0 - timedelta(days=10),
            phase_started_at=t0 - timedelta(days=4),
            lights_on_shift=shift,
        ),
        current_run_phase_history=[
            PhaseRecord(phase="late_veg", started_at=t0 - timedelta(days=4))
        ],
    )
    changed_day = apply_reconfigured_state(
        st_day,
        now=t0,
        new_mode=OperatingMode.AUTOPILOT,
        new_phase=GrowthPhase.LATE_VEG,
        phase_day=12,
        cancel_lights_on_shift=True,
    )
    assert changed_day is True
    assert st_day.counters.phase_started_at == t0 - timedelta(days=11)
    assert st_day.counters.lights_on_shift is None


def test_apply_update_run_metadata_active_archived_and_harvest_ready_latch() -> None:
    """Verify apply_update_run_metadata for unknown IDs, archived runs, active genetics, and harvest latch."""
    from custom_components.kraut_control.const import HARVEST_SLOT_END_OF_DARK
    from custom_components.kraut_control.persistence import (
        LastRunSummary,
        RunMetadata,
        StoredGrowboxState,
    )
    from custom_components.kraut_control.runs.lifecycle import apply_update_run_metadata

    entry = make_growbox_entry(name="Metadata Tent", genetics_type="photoperiod")
    t0 = datetime(2026, 9, 20, 12, 0, tzinfo=UTC)
    archived_run = LastRunSummary(
        finished_at=t0 - timedelta(days=10),
        total_days=65,
        flower_days=42,
        total_energy_kwh=110.0,
        run_id="run-001",
        run_number=1,
        metadata=RunMetadata(run_name="Old Run", genetics_type="photoperiod"),
    )
    st = StoredGrowboxState(
        run_counter=2,
        active_phase=GrowthPhase.LATE_FLOWER,
        current_run_metadata=RunMetadata(run_name="Active Run"),
        run_history=[archived_run],
        harvest_ready_marked=False,
        harvest_slot_fired_at=t0 - timedelta(hours=1),
        harvest_slot_active_window_end=t0 + timedelta(hours=1),
    )

    # 1) Unknown run_id raises KeyError
    with pytest.raises(KeyError, match="run-999"):
        apply_update_run_metadata(entry, st, run_id="run-999", run_name="Ghost")

    # 2) Editing an archived run updates history in place and NEVER returns new_entry_genetics
    is_active_arch, rid_arch, meta_arch, new_gen_arch = apply_update_run_metadata(
        entry,
        st,
        run_id="run-001",
        run_name="Archived Renamed",
        cultivar="White Widow",
        breeder="Green House",
        genetics_type="autoflower",
        plant_count=3,
        substrate_note="Coco 70/30",
        dry_yield_grams=185.5,
        expected_harvest_day=72,
        harvest_slot_preference=HARVEST_SLOT_END_OF_DARK,
    )
    assert is_active_arch is False
    assert rid_arch == "run-001"
    assert new_gen_arch is None
    assert meta_arch.run_name == "Archived Renamed"
    assert meta_arch.cultivar == "White Widow"
    assert meta_arch.breeder == "Green House"
    assert meta_arch.genetics_type == "autoflower"
    assert meta_arch.plant_count == 3
    assert meta_arch.substrate_note == "Coco 70/30"
    assert meta_arch.dry_yield_grams == 185.5
    assert meta_arch.expected_harvest_day == 72
    assert meta_arch.harvest_slot_preference == HARVEST_SLOT_END_OF_DARK
    assert st.run_history[0].metadata == meta_arch

    # 3) Editing an active unarchived run returns new_entry_genetics and resets harvest_ready latch
    is_active, rid, meta, new_gen = apply_update_run_metadata(
        entry,
        st,
        genetics_type="autoflower",
        harvest_ready_marked=True,
    )
    assert is_active is True
    assert rid == "run-002"
    assert meta.genetics_type == "autoflower"
    assert new_gen == "autoflower"
    assert st.harvest_ready_marked is True
    assert st.harvest_slot_fired_at is None
    assert st.harvest_slot_active_window_end is None
    # Archived run-001 remains untouched when active run-002 is edited
    assert st.run_history[0].metadata.run_name == "Archived Renamed"


async def test_auto_export_timelapse_refresh_format_fallback_and_resilience(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify auto-export timelapse refresh, unchanged/disabled branches, format fallback, and error resilience."""
    from custom_components.kraut_control.const import (
        CONF_AUTO_EXPORT_FORMAT,
        CONF_CAMERA_TIMELAPSE_GIF,
    )
    from custom_components.kraut_control.persistence import (
        JournalMedia,
        LastRunSummary,
        RunJournalEntry,
        StoredGrowboxState,
    )
    from custom_components.kraut_control.runs.lifecycle import async_maybe_auto_export

    hass.config.config_dir = str(tmp_path)
    now = datetime(2026, 10, 1, 12, 0, tzinfo=UTC)
    two_cam_journal = (
        RunJournalEntry(
            entry_id="snap-1",
            timestamp_utc=now - timedelta(days=2),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path="snapshots/tl_tent/run_001/f1.jpg",
                    captured_at=now - timedelta(days=2),
                    source="camera",
                    camera_id="camera.tent_1",
                ),
            ),
        ),
        RunJournalEntry(
            entry_id="snap-2",
            timestamp_utc=now - timedelta(days=1),
            run_day=2,
            phase="early_veg",
            phase_day=2,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path="snapshots/tl_tent/run_001/f2.jpg",
                    captured_at=now - timedelta(days=1),
                    source="camera",
                    camera_id="camera.tent_1",
                ),
            ),
        ),
    )

    def _make_summary(tl_paths: tuple[tuple[str, str], ...] = ()) -> LastRunSummary:
        return LastRunSummary(
            finished_at=now,
            total_days=10,
            flower_days=0,
            total_energy_kwh=12.0,
            run_id="run-001",
            run_number=1,
            timelapse_paths=tl_paths,
            journal=two_cam_journal,
        )

    # 1) Invalid format falls back to default (markdown), timelapse updates archived summary
    entry = make_growbox_entry(
        name="TL Tent",
        options={
            CONF_CAMERA_TIMELAPSE_GIF: True,
            CONF_AUTO_EXPORT_FORMAT: "xml",
        },
    )
    s1 = _make_summary()
    st1 = StoredGrowboxState(run_history=[s1])
    with patch(
        "custom_components.kraut_control.runs.lifecycle.async_generate_run_timelapses_by_camera",
        new=AsyncMock(return_value={"camera.tent_1": "snapshots/tl_tent/run_001/timelapse.gif"}),
    ):
        saved1 = await async_maybe_auto_export(hass, entry, st1, s1, save_export=True, now=now)
    assert saved1 is not None
    assert saved1.endswith(".md")
    assert st1.run_history[0].timelapse_paths == (
        ("camera.tent_1", "snapshots/tl_tent/run_001/timelapse.gif"),
    )
    assert st1.run_history[0].export_path == saved1

    # 2) Unchanged timelapse map skips redundant summary replacement; uppercase json normalizes
    entry_json = make_growbox_entry(
        name="TL Tent",
        options={
            CONF_CAMERA_TIMELAPSE_GIF: True,
            CONF_AUTO_EXPORT_FORMAT: "  JSON ",
        },
    )
    existing_tl = (("camera.tent_1", "snapshots/tl_tent/run_001/timelapse.gif"),)
    s2 = _make_summary(tl_paths=existing_tl)
    st2 = StoredGrowboxState(run_history=[s2])
    with patch(
        "custom_components.kraut_control.runs.lifecycle.async_generate_run_timelapses_by_camera",
        new=AsyncMock(return_value=dict(existing_tl)),
    ):
        saved2 = await async_maybe_auto_export(hass, entry_json, st2, s2, save_export=True, now=now)
    assert saved2 is not None
    assert saved2.endswith(".json")

    # 3) Timelapse exception is logged and non-fatal: report export still succeeds!
    s3 = _make_summary()
    st3 = StoredGrowboxState(run_history=[s3])
    with patch(
        "custom_components.kraut_control.runs.lifecycle.async_generate_run_timelapses_by_camera",
        new=AsyncMock(side_effect=RuntimeError("timelapse boom")),
    ):
        saved3 = await async_maybe_auto_export(hass, entry, st3, s3, save_export=True, now=now)
    assert saved3 is not None
    assert st3.run_history[0].export_path == saved3
    assert st3.run_history[0].timelapse_paths == ()

    # 4) CONF_CAMERA_TIMELAPSE_GIF=False skips timelapse generation completely
    entry_no_tl = make_growbox_entry(
        name="TL Tent",
        options={CONF_CAMERA_TIMELAPSE_GIF: False},
    )
    s4 = _make_summary()
    st4 = StoredGrowboxState(run_history=[s4])
    tl_mock = AsyncMock(return_value={"camera.tent_1": "should_not_run.gif"})
    with patch(
        "custom_components.kraut_control.runs.lifecycle.async_generate_run_timelapses_by_camera",
        new=tl_mock,
    ):
        saved4 = await async_maybe_auto_export(
            hass, entry_no_tl, st4, s4, save_export=True, now=now
        )
    assert saved4 is not None
    tl_mock.assert_not_awaited()
