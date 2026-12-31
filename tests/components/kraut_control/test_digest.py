"""Unit and service tests for the Daily Grow Digest builder and get_daily_digest service."""

from __future__ import annotations

import math
from dataclasses import replace
from datetime import UTC, datetime, time, timedelta
from typing import Any, cast
from unittest.mock import AsyncMock, MagicMock, patch

import probatio as vol
import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.coercion import iter_entity_ids
from custom_components.kraut_control.const import (
    CONF_BURP_ALERT_RH_PCT,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_QUIET_HOURS_ENABLED,
    CONF_QUIET_HOURS_END,
    CONF_QUIET_HOURS_START,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SENSOR_CALIBRATIONS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_TENT_CAMERAS,
    CONF_ZONE_NAME,
    DOMAIN,
    JOURNAL_TAG_PHASE_CHANGE,
    JOURNAL_TAG_SNAPSHOT,
    SERVICE_GET_DAILY_DIGEST,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator import GrowboxCoordinatorData
from custom_components.kraut_control.coordinator.faults import DeviceFaultDetail
from custom_components.kraut_control.coordinator.irrigation import IrrigationZoneRuntime
from custom_components.kraut_control.engine import (
    IrrigationZoneConfig,
    IrrigationZonePersistentState,
    IrrigationZoneResult,
    IrrigationZoneStatus,
    IrrigationZoneTelemetry,
)
from custom_components.kraut_control.engine.models import (
    ActuatorCommand,
    ActuatorRole,
    ActuatorStateSnapshot,
    ClimateLoopState,
    ControllerStatus,
    CuringContainerSnapshot,
    FireShutdownLatch,
    GrowthPhase,
    LightsOnShiftState,
    LimitedActuatorSummary,
    OperatingMode,
    PriorityTier,
    RangeBand,
    SafetyEvent,
    SensorPlausibilityFault,
    StabilityBreakdown,
    ZoneEnvironment,
    ZoneKind,
)
from custom_components.kraut_control.persistence import (
    AiJournalMetadata,
    JournalMedia,
    LastRunSummary,
    RunJournalEntry,
    RunMetadata,
    TrichomeReading,
)
from custom_components.kraut_control.runs.digest import (
    ALL_DIGEST_SECTIONS,
    DEFAULT_DIGEST_STALE_JOURNAL_DAYS,
    DEFAULT_DIGEST_STALE_SNAPSHOT_DAYS,
    DIGEST_SECTION_CLIMATE_STABILITY,
    DIGEST_SECTION_EVENTS_LIMITS,
    DIGEST_SECTION_TODOS,
    _format_climate_line,
    _resolve_sections,
    async_build_daily_digest,
    combine_daily_digests,
)
from custom_components.kraut_control.services.digest import (
    GET_DAILY_DIGEST_SCHEMA,
    _optional_language,
)

from ._helpers import make_growbox_entry


async def _setup_tent(
    hass: HomeAssistant,
    *,
    entry_id: str,
    name: str = "Digest Tent",
    initial_phase: str = "early_veg",
    operating_mode: str = "autopilot",
    genetics_type: str = "photoperiod",
    phase_day: int = 1,
    carbon_filter_installed: bool = True,
    exhaust_fan: str | None = "fan.digest_exhaust",
    grow_light: str | None = "light.digest_led",
    options: dict[str, Any] | None = None,
    subentries_data: tuple[dict[str, Any], ...] = (),
) -> MockConfigEntry:
    """Create and load a growbox config entry with sane live sensor states."""
    hass.states.async_set("sensor.digest_temp", "24.5")
    hass.states.async_set("sensor.digest_rh", "58.0")
    if grow_light:
        hass.states.async_set(grow_light, "on")
    if exhaust_fan:
        hass.states.async_set(exhaust_fan, "on", {"percentage": 40})

    entry = make_growbox_entry(
        entry_id=entry_id,
        unique_id=entry_id.lower(),
        name=name,
        temp_sensors=("sensor.digest_temp",),
        humidity_sensors=("sensor.digest_rh",),
        genetics_type=genetics_type,
        initial_phase=initial_phase,
        phase_day=phase_day,
        grow_light=grow_light,
        exhaust_fan=exhaust_fan,
        lights_on_time="06:00:00",
        carbon_filter_installed=carbon_filter_installed,
        operating_mode=operating_mode,
        options=options or {},
        subentries_data=subentries_data,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


async def _build(hass: HomeAssistant, coord: Any, **kwargs: Any) -> dict[str, Any]:
    """Call ``async_build_daily_digest`` and narrow its JSON response for test assertions."""
    return cast(dict[str, Any], await async_build_daily_digest(hass, coord, **kwargs))


def _fake_recorder(stats_result: object, *, raise_on_query: bool = False) -> MagicMock:
    """Create a mock Recorder instance executing executor jobs synchronously."""
    recorder = MagicMock()

    async def _run_job(fn: Any, *args: Any) -> object:
        del fn, args
        if raise_on_query:
            raise RuntimeError("db unavailable")
        return stats_result

    recorder.async_add_executor_job = AsyncMock(side_effect=_run_job)
    return recorder


def test_digest_helper_edge_cases() -> None:
    """Exercise section normalization, entity-id coercion, and language schema validation."""
    assert _resolve_sections(None) == list(ALL_DIGEST_SECTIONS)
    assert _resolve_sections("todos") == [DIGEST_SECTION_TODOS]
    assert _resolve_sections(["TODOS", "climate_stability", "unknown"]) == [
        DIGEST_SECTION_CLIMATE_STABILITY,
        DIGEST_SECTION_TODOS,
    ]
    assert _resolve_sections([]) == []
    assert (
        _format_climate_line(
            lang="en",
            temperature_c=23.5,
            relative_humidity_pct=None,
            leaf_vpd_kpa=None,
            is_lights_on=None,
        )
        == "Climate: 23.5 °C"
    )

    assert iter_entity_ids(" sensor.a ") == ("sensor.a",)
    assert iter_entity_ids("   ") == ()
    assert iter_entity_ids(["sensor.a", " ", None, "sensor.b"]) == ("sensor.a", "sensor.b")
    assert iter_entity_ids({"sensor.a": 1}) == ()
    assert iter_entity_ids(123) == ()

    assert _optional_language(None) is None
    assert _optional_language("   ") is None
    assert _optional_language(" de ") == "de"
    with pytest.raises(vol.Invalid):
        GET_DAILY_DIGEST_SCHEMA({"entity_id": "sensor.x", "language": 123})
    with pytest.raises(vol.Invalid):
        GET_DAILY_DIGEST_SCHEMA({"entity_id": "sensor.x", "language": "a" * 33})
    with pytest.raises(vol.Invalid):
        GET_DAILY_DIGEST_SCHEMA({"entity_id": "sensor.x", "language": "en\x00"})
    with pytest.raises(vol.Invalid):
        GET_DAILY_DIGEST_SCHEMA({"entity_id": "sensor.x", "include_sections": ["bogus"]})


async def test_healthy_morning_digest_recorder_24h_and_localization(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify 24 h Recorder LTS mean, healthy nominal EN/DE rendering, and cultivar header."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T08:30:00+00:00")
    hass.config.language = "en"

    entry = await _setup_tent(
        hass,
        entry_id="01KRAUTDIGEST0000000001",
        name="Morning Tent",
        initial_phase="early_flower",
        phase_day=2,
    )
    coord = entry.runtime_data.coordinator
    now_utc = datetime(2026, 6, 15, 8, 30, tzinfo=UTC)
    coord.stored_state.current_run_metadata = RunMetadata(
        run_name="Summer Bloom",
        cultivar="Northern Lights",
        genetics_type="photoperiod",
    )
    coord.stored_state.flower_started_at = now_utc - timedelta(days=10)
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=now_utc - timedelta(days=1),
        phase_started_at=now_utc - timedelta(days=1),
        stability_score_ema=88.0,
        run_stability_hours=24.0,
        run_stability_sum_hours=24.0 * 91.5,
    )
    assert coord.data is not None
    coord.data = replace(
        coord.data,
        result=replace(coord.data.result, counters=coord.stored_state.counters),
    )

    ent_reg = er.async_get(hass)
    stab_eid = next(
        item.entity_id
        for item in er.async_entries_for_config_entry(ent_reg, entry.entry_id)
        if item.unique_id.endswith("_stability_score")
    )
    fake_rec = _fake_recorder(
        {
            stab_eid: [
                {"mean": 92.0},
                {"mean": 94.0},
                {"mean": float("nan")},
                "not_a_mapping",
            ]
        }
    )

    with patch("homeassistant.components.recorder.get_instance", return_value=fake_rec):
        en_digest = await _build(hass, coord)
        de_digest = await _build(hass, coord, language="de")

    assert en_digest["growbox"] == "Morning Tent"
    assert en_digest["language"] == "en"
    assert en_digest["is_standby"] is False
    assert en_digest["has_attention_items"] is False
    assert en_digest["run"]["run_name"] == "Summer Bloom"
    assert en_digest["run"]["cultivar"] == "Northern Lights"
    assert en_digest["run"]["flower_day"] == 11

    cs = en_digest["climate_stability"]
    assert isinstance(cs, dict)
    assert cs["stability_source"] == "recorder_24h"
    assert cs["stability_24h_pct"] == 93.0
    assert cs["stability_ema_pct"] == 88.0
    assert cs["stability_run_avg_pct"] == 91.5
    assert cs["stability_level"] == "good"
    assert cs["is_lights_on"] is True
    assert cs["temperature_c"] == 24.5
    assert cs["relative_humidity_pct"] == 58.0
    assert isinstance(cs["leaf_vpd_kpa"], float)

    assert "Northern Lights — " in str(en_digest["message"])
    assert "24h Stability: 93.0% (Good)" in str(en_digest["message"])
    assert "All nominal" in str(en_digest["message"])

    assert de_digest["language"] == "de"
    assert "Täglicher Grow-Überblick" in str(de_digest["title"])
    assert "24-Std.-Stabilität: 93,0\u00a0% (Gut)" in str(de_digest["message"])
    assert "Alles im grünen Bereich" in str(de_digest["message"])


async def test_recorder_fallback_paths_and_cold_boot_and_partial_climate(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify Recorder fallbacks (equal values, empty, None, exception, missing entity) and cold boot."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T22:30:00+00:00")

    entry = await _setup_tent(
        hass,
        entry_id="01KRAUTDIGEST0000000002",
        name="Fallback Tent",
        initial_phase="early_veg",
        operating_mode="manual",
    )
    coord = entry.runtime_data.coordinator
    now_utc = datetime(2026, 6, 15, 22, 30, tzinfo=UTC)
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=now_utc - timedelta(days=5),
        phase_started_at=now_utc - timedelta(days=2),
        stability_score_ema=62.5,
    )
    assert coord.data is not None
    coord.data = replace(
        coord.data,
        result=replace(
            coord.data.result,
            is_lights_on=False,
            counters=coord.stored_state.counters,
            stability_breakdown=StabilityBreakdown(
                instant_score=60.0,
                temp_penalty=25.0,
                vpd_penalty=10.0,
                mold_penalty=5.0,
                limiting_factor="temperature",
            ),
        ),
    )

    ent_reg = er.async_get(hass)
    stab_eid = next(
        item.entity_id
        for item in er.async_entries_for_config_entry(ent_reg, entry.entry_id)
        if item.unique_id.endswith("_stability_score")
    )

    # Equal values in Recorder (lo == hi branch) + watch/low limiting factor rendering.
    with patch(
        "homeassistant.components.recorder.get_instance",
        return_value=_fake_recorder({stab_eid: [{"mean": 65.0}, {"mean": 65.0}]}),
    ):
        low_24h = await _build(hass, coord, include_sections=[DIGEST_SECTION_CLIMATE_STABILITY])
    assert low_24h["climate_stability"]["stability_source"] == "recorder_24h"
    assert low_24h["climate_stability"]["stability_24h_pct"] == 65.0
    assert low_24h["climate_stability"]["stability_level"] == "poor"
    assert low_24h["has_attention_items"] is True
    assert "Limited by Temperature" in str(low_24h["message"])
    assert "Lights off" in str(low_24h["message"])
    assert "Manual" in str(low_24h["message"])
    assert "Phase day 3" in str(low_24h["message"])

    # Recorder returns empty rows, non-sequence, non-mapping, None, or raises -> EMA fallback.
    for fake in (
        _fake_recorder({stab_eid: []}),
        _fake_recorder({stab_eid: "bad"}),
        _fake_recorder("not_mapping"),
        _fake_recorder({}, raise_on_query=True),
        None,
    ):
        with patch("homeassistant.components.recorder.get_instance", return_value=fake):
            ema_res = await _build(hass, coord, include_sections=[DIGEST_SECTION_CLIMATE_STABILITY])
        assert ema_res["climate_stability"]["stability_source"] == "ema"
        assert ema_res["climate_stability"]["stability_ema_pct"] == 62.5
        assert "Stability (live):" in str(ema_res["message"])

    with patch(
        "homeassistant.components.recorder.get_instance", side_effect=RuntimeError("no rec")
    ):
        exc_res = await _build(hass, coord, include_sections=[DIGEST_SECTION_CLIMATE_STABILITY])
    assert exc_res["climate_stability"]["stability_source"] == "ema"

    # Partial snapshot fallback when growbox_metrics is None but temperature is finite.
    coord.data = replace(
        coord.data,
        snapshot=replace(
            coord.data.snapshot,
            growbox=ZoneEnvironment(
                zone=ZoneKind.GROWBOX,
                temperature_c=-0.0,
                relative_humidity_pct=None,
            ),
        ),
        result=replace(coord.data.result, growbox_metrics=None),
    )
    with patch("homeassistant.components.recorder.get_instance", return_value=None):
        partial_res = await _build(hass, coord, include_sections=[DIGEST_SECTION_CLIMATE_STABILITY])
    assert partial_res["climate_stability"]["temperature_c"] == 0.0
    assert math.copysign(1.0, partial_res["climate_stability"]["temperature_c"]) == 1.0
    assert partial_res["climate_stability"]["relative_humidity_pct"] is None
    assert partial_res["climate_stability"]["leaf_vpd_kpa"] is None
    assert partial_res["climate_stability"]["stability_source"] == "unavailable"
    assert partial_res["has_attention_items"] is True

    # Missing stability entity in registry + cold boot (coord.data is None).
    ent_reg.async_remove(stab_eid)
    coord.data = None
    cold_res = await _build(hass, coord)
    assert cold_res["climate_stability"]["temperature_c"] is None
    assert cold_res["climate_stability"]["is_lights_on"] is None
    assert cold_res["climate_stability"]["stability_source"] == "unavailable"
    assert cold_res["events_limits"]["controller_status"] is None
    assert cold_res["events_limits"]["manual_override_count"] == 0
    assert "Climate: sensors unavailable" in str(cold_res["message"])
    assert "Stability: unavailable" in str(cold_res["message"])
    assert cold_res["has_attention_items"] is True

    # Standby cold boot: unavailable sensors do not trigger attention on climate_stability alone.
    coord.stored_state.operating_mode = OperatingMode.STANDBY
    standby_res = await _build(hass, coord, include_sections=[DIGEST_SECTION_CLIMATE_STABILITY])
    assert standby_res["is_standby"] is True
    assert standby_res["has_attention_items"] is False
    assert "Standby mode active" in str(standby_res["message"])


async def test_events_limits_all_critical_faults_overrides_and_limits(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify every critical alert code, fault, plausibility fault, override, exclusion, and limit."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T23:00:00+00:00")

    hass.states.async_set("sensor.lr_ev_temp", "20.0")
    hass.states.async_set("sensor.lr_ev_rh", "78.0")

    entry = await _setup_tent(
        hass,
        entry_id="01KRAUTDIGEST0000000003",
        name="Events Tent",
        initial_phase="late_flower",
        options={
            CONF_QUIET_HOURS_ENABLED: True,
            CONF_QUIET_HOURS_START: "22:00:00",
            CONF_QUIET_HOURS_END: "07:00:00",
        },
        subentries_data=(
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "unique_id": "lr_ev",
                "title": "Grow Room",
                "data": {
                    CONF_ROOM_NAME: "Grow Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.lr_ev_temp"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lr_ev_rh"],
                },
            },
        ),
    )
    hass.states.async_set("fan.digest_exhaust", "on", {"friendly_name": "Tent Exhaust"})
    hass.states.async_set("light.digest_led", "on", {"friendly_name": "Canopy LED"})
    hass.states.async_set("sensor.digest_rh", "85.0", {"friendly_name": "Canopy RH"})
    coord = entry.runtime_data.coordinator
    now_utc = datetime(2026, 6, 15, 23, 0, tzinfo=UTC)
    assert coord.data is not None

    coord.stored_state.fire_shutdown = FireShutdownLatch(
        active=True,
        triggered_at_utc=now_utc - timedelta(minutes=5),
        triggered_by_entities=("binary_sensor.smoke",),
        origin_zone="growbox",
    )
    coord.stored_state.maintenance_pause_until = now_utc + timedelta(minutes=20)

    counters = replace(
        coord.data.result.counters,
        thermal_shutoff_latched=True,
        climate_loop=ClimateLoopState(heat_limited_light_cut_pct=10.0),
        lights_on_shift=LightsOnShiftState(
            start_time=time(6, 0),
            current_time=time(6, 30),
            target_time=time(8, 0),
            max_minutes_per_day=30,
            total_steps=4,
            completed_steps=1,
        ),
    )
    safety_events = (
        SafetyEvent("emergency_fire_shutdown", PriorityTier.P0_LIFE_AND_FLOOD_SAFETY, "fire"),
        SafetyEvent("critical_over_temperature", PriorityTier.P0_LIFE_AND_FLOOD_SAFETY, "thermal"),
        SafetyEvent("water_leak_detected", PriorityTier.P0_LIFE_AND_FLOOD_SAFETY, "leak"),
        SafetyEvent("high_temperature_dimming", PriorityTier.P1_CROP_AND_MOLD_GUARD, "dim"),
        SafetyEvent("flowering_dark_period_light_on", PriorityTier.P1_CROP_AND_MOLD_GUARD, "on"),
        SafetyEvent("flowering_dark_period_door_open", PriorityTier.P1_CROP_AND_MOLD_GUARD, "door"),
    )
    actuators = (
        ActuatorStateSnapshot(
            actuator_id="fan.digest_exhaust",
            role=ActuatorRole.EXHAUST_FAN,
            is_on=True,
            manual_hold_until=now_utc + timedelta(minutes=15),
        ),
        ActuatorStateSnapshot(
            actuator_id="light.digest_led",
            role=ActuatorRole.GROW_LIGHT,
            is_on=False,
            excluded=True,
        ),
    )
    assert coord.data.result.growbox_metrics is not None
    assert coord.data.result.lung_room_metrics is not None
    gb_metrics = replace(coord.data.result.growbox_metrics, condensation_risk=True)
    lr_metrics = replace(coord.data.result.lung_room_metrics, condensation_risk=True)

    coord.data = GrowboxCoordinatorData(
        snapshot=replace(
            coord.data.snapshot,
            actuators=actuators,
            targets=replace(coord.data.snapshot.targets, akf_rh_cap_active=True),
        ),
        result=replace(
            coord.data.result,
            status=ControllerStatus.EMERGENCY_FIRE_SHUTDOWN,
            active_priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
            reason_key="emergency_fire_shutdown",
            counters=counters,
            safety_events=safety_events,
            growbox_metrics=gb_metrics,
            lung_room_metrics=lr_metrics,
            limited_actuators=(
                LimitedActuatorSummary(
                    role=ActuatorRole.EXHAUST_FAN,
                    actuator_id="fan.digest_exhaust",
                    kind="quiet_hours",
                    unconstrained_pct=80.0,
                    applied_pct=45.0,
                    relevant=True,
                ),
            ),
            capacity_states=(("exhaust_fan", "at_capacity"),),
        ),
        room_arbitration=coord.data.room_arbitration,
        irrigation_zones=coord.data.irrigation_zones,
        sensor_degraded=True,
        in_startup_grace=False,
        device_fault_reasons=("actuator_unavailable",),
        device_fault_entities=("fan.digest_exhaust",),
        device_fault_details=(
            DeviceFaultDetail(reason="actuator_unavailable", entity_ids=("fan.digest_exhaust",)),
        ),
        sensor_plausibility_faults=(
            SensorPlausibilityFault(
                sensor_id="sensor.digest_rh",
                metric="rh",
                kind="saturated_rh",
                zone=ZoneKind.GROWBOX,
            ),
        ),
    )

    digest = await _build(hass, coord, include_sections=[DIGEST_SECTION_EVENTS_LIMITS])
    assert digest["has_attention_items"] is True
    assert DIGEST_SECTION_CLIMATE_STABILITY not in digest
    assert DIGEST_SECTION_TODOS not in digest

    ev = digest["events_limits"]
    assert ev["controller_status"] == "emergency_fire_shutdown"
    assert ev["active_priority"] == "P0"
    assert ev["critical_alert_active"] is True
    assert ev["critical_alert_codes"] == [
        "emergency_fire_shutdown",
        "critical_over_temperature",
        "water_leak_detected",
        "condensation_risk",
        "lung_room_condensation_risk",
        "flowering_dark_period_light_on",
        "flowering_dark_period_door_open",
    ]
    assert ev["device_fault_count"] == 1
    assert ev["device_fault_reasons"] == ["actuator_unavailable"]
    assert ev["sensor_degraded"] is True
    assert ev["sensor_plausibility_faults"] == [
        {
            "sensor": "Canopy RH",
            "zone": "growbox",
            "metric": "rh",
            "kind": "saturated_rh",
        }
    ]
    assert ev["manual_override_count"] == 1
    assert ev["manual_overrides"] == ["Tent Exhaust"]
    assert ev["excluded_actuator_count"] == 1
    assert ev["excluded_actuators"] == ["Canopy LED"]
    assert ev["active_limits"] == [
        "quiet_hours",
        "thermal_dimming",
        "akf_rh_cap",
        "maintenance_pause",
        "device_at_capacity",
        "lights_on_shift_active",
    ]
    assert len(ev["items"]) == 7
    msg = str(digest["message"])
    assert "Critical alert active:" in msg
    assert "Tent Exhaust" in msg
    assert "Canopy LED" in msg
    assert "Quiet hours" in msg
    assert "Carbon filter RH cap" in msg


async def test_todos_all_actionable_items_and_journal_privacy(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify every to-do item, ordering, thresholds, and that journal text is never leaked."""
    await hass.config.async_set_time_zone("UTC")
    now_utc = datetime(2026, 6, 15, 8, 30, tzinfo=UTC)
    freezer.move_to(now_utc.isoformat())

    hass.states.async_set("sensor.digest_temp", "24.0", {"friendly_name": "Canopy Temp"})
    hass.states.async_set("sensor.digest_rh", "54.0", {"friendly_name": "Canopy RH"})
    hass.states.async_set("sensor.ir_leaf", "22.5", {"friendly_name": "IR Leaf"})
    hass.states.async_set("sensor.lr_t", "20.0", {"friendly_name": "Room Temp"})
    hass.states.async_set("sensor.lr_rh", "50.0", {"friendly_name": "Room RH"})
    hass.states.async_set("sensor.jar1_t", "19.0", {"friendly_name": "Jar 1 Temp"})
    hass.states.async_set("sensor.jar1_rh", "67.0", {"friendly_name": "Jar 1 RH"})
    hass.states.async_set("sensor.z1_vwc", "20.0")
    hass.states.async_set("sensor.z2_vwc", "15.0")
    hass.states.async_set("camera.tent_cam", "idle")

    entry = await _setup_tent(
        hass,
        entry_id="01KRAUTDIGEST0000000004",
        name="Todo Tent",
        initial_phase="late_flower",
        operating_mode="advisor",
        options={
            CONF_IR_LEAF_TEMP_SENSOR: "sensor.ir_leaf",
            CONF_TENT_CAMERAS: [{"entity_id": "camera.tent_cam"}],
            CONF_SENSOR_CALIBRATIONS: {
                "sensor.digest_temp": {"offset": 0.4, "calibrated_at": "2024-01-01"},
                "sensor.ir_leaf": {"offset": -0.2, "calibrated_at": "2026-06-01"},
                "sensor.lr_rh": {"offset": 1.0, "calibrated_at": "2024-05-01"},
                "sensor.jar1_rh": {"offset": -1.0, "calibrated_at": "2024-05-01"},
            },
        },
        subentries_data=(
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "unique_id": "lr_todo",
                "title": "Room",
                "data": {
                    CONF_ROOM_NAME: "Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.lr_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lr_rh"],
                },
            },
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "unique_id": "zone_locked",
                "title": "Zone A",
                "data": {
                    CONF_ZONE_NAME: "Zone A",
                    CONF_SOIL_MOISTURE_SENSOR: "sensor.z1_vwc",
                },
            },
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "unique_id": "zone_dry",
                "title": "Zone B",
                "data": {
                    CONF_ZONE_NAME: "Zone B",
                    CONF_SOIL_MOISTURE_SENSOR: "sensor.z2_vwc",
                },
            },
            {
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "unique_id": "jar_1",
                "title": "Jar Alpha",
                "data": {
                    CONF_CONTAINER_NAME: "Jar Alpha",
                    CONF_CONTAINER_TEMP_SENSOR: "sensor.jar1_t",
                    CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar1_rh",
                    CONF_BURP_ALERT_RH_PCT: 64.0,
                },
            },
        ),
    )
    hass.states.async_set("sensor.digest_temp", "24.0", {"friendly_name": "Canopy Temp"})
    hass.states.async_set("sensor.digest_rh", "54.0", {"friendly_name": "Canopy RH"})
    coord = entry.runtime_data.coordinator
    assert coord.data is not None

    irr_subs = {sub.title: sub for sub in coord.irrigation_zone_subentries}
    jar_sub = coord.curing_container_subentries[0]

    # Configure overdue phase plan, harvest window approaching (in 4 days), carbon filter >= 100%,
    # stale private manual journal entry, and stale snapshot.
    coord.stored_state.current_run_phase_plan = {"late_flower": 14}
    coord.stored_state.flower_started_at = now_utc - timedelta(
        days=51
    )  # flower_day = 52 -> 4d to 56
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=now_utc - timedelta(days=70),
        phase_started_at=now_utc - timedelta(days=15),
        carbon_filter_wear_hours=8100.0,
    )
    secret_note_text = "SUPER_PRIVATE_GROWER_SECRET_42"
    secret_title = "SECRET_TITLE_XYZ"
    coord.stored_state.current_run_journal = [
        RunJournalEntry(
            entry_id="note1",
            timestamp_utc=now_utc - timedelta(days=5),
            run_day=65,
            phase="late_flower",
            phase_day=10,
            title=secret_title,
            content=secret_note_text,
        ),
        # Recent auto phase change, AI check, and bare auto snapshot must not satisfy manual note check.
        RunJournalEntry(
            entry_id="auto_phase",
            timestamp_utc=now_utc - timedelta(hours=4),
            run_day=70,
            phase="late_flower",
            phase_day=15,
            tags=(JOURNAL_TAG_PHASE_CHANGE,),
            content="Custom Recipe",
        ),
        RunJournalEntry(
            entry_id="ai_check",
            timestamp_utc=now_utc - timedelta(hours=2),
            run_day=70,
            phase="late_flower",
            phase_day=15,
            title="AI review",
            content="Looks healthy",
            ai_metadata=AiJournalMetadata(ai_task_entity="ai_task.local"),
        ),
        RunJournalEntry(
            entry_id="old_snap",
            timestamp_utc=now_utc - timedelta(days=4),
            run_day=66,
            phase="late_flower",
            phase_day=11,
            tags=(JOURNAL_TAG_SNAPSHOT,),
            content="",
            media=(
                JournalMedia(
                    file_path="snapshots/a.jpg",
                    captured_at=now_utc - timedelta(days=4),
                ),
            ),
        ),
    ]

    z_a = irr_subs["Zone A"]
    z_b = irr_subs["Zone B"]
    rt_a = IrrigationZoneRuntime(
        config=IrrigationZoneConfig(zone_id=z_a.subentry_id, name="Zone A", actuator_id=""),
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=20.0, ec_ms_cm=4.5),
        result=IrrigationZoneResult(
            zone_id=z_a.subentry_id,
            status=IrrigationZoneStatus.LOCKED_LEAK,
            command=ActuatorCommand("", ActuatorRole.IRRIGATION_VALVE, False),
            state=IrrigationZonePersistentState(locked_status=IrrigationZoneStatus.LOCKED_LEAK),
            target_vwc_band=RangeBand(30.0, 50.0),
            nutrient_drift_detected=True,
        ),
    )
    rt_b = IrrigationZoneRuntime(
        config=IrrigationZoneConfig(zone_id=z_b.subentry_id, name="Zone B", actuator_id=""),
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=15.0, ec_ms_cm=1.8),
        result=IrrigationZoneResult(
            zone_id=z_b.subentry_id,
            status=IrrigationZoneStatus.IDLE,
            command=ActuatorCommand("", ActuatorRole.IRRIGATION_VALVE, False),
            state=IrrigationZonePersistentState(),
            target_vwc_band=RangeBand(30.0, 50.0),
            nutrient_drift_detected=False,
        ),
    )
    coord.data = replace(
        coord.data,
        snapshot=replace(
            coord.data.snapshot,
            now_utc=now_utc,
            curing_containers=(
                CuringContainerSnapshot(
                    container_id=jar_sub.subentry_id,
                    name="Jar Alpha",
                    humidity_pct=67.0,
                    burp_alert_rh_pct=64.0,
                ),
            ),
        ),
        result=replace(
            coord.data.result,
            counters=coord.stored_state.counters,
            curing_burp_container_ids=(jar_sub.subentry_id,),
        ),
        irrigation_zones={z_a.subentry_id: rt_a, z_b.subentry_id: rt_b},
    )

    digest = await _build(hass, coord, include_sections=[DIGEST_SECTION_TODOS])
    assert digest["has_attention_items"] is True
    todos = digest["todos"]
    assert isinstance(todos, list)
    codes = [item["code"] for item in todos]
    assert codes == [
        "irrigation_lockout",
        "watering_due",
        "reservoir_drift",
        "curing_burp_needed",
        "phase_plan_due",
        "harvest_window_soon",
        "carbon_filter_replace",
        "sensor_calibration_due",
        "journal_entry_due",
        "snapshot_due",
    ]
    by_code = {item["code"]: item for item in todos}
    assert by_code["irrigation_lockout"]["severity"] == "critical"
    assert "Zone A" in by_code["irrigation_lockout"]["text"]
    assert "Zone B" in by_code["watering_due"]["text"]
    assert "Zone A" not in by_code["watering_due"]["text"]
    assert "Zone A" in by_code["reservoir_drift"]["text"]
    assert "Jar Alpha" in by_code["curing_burp_needed"]["text"]
    assert "in 4 day(s)" in by_code["harvest_window_soon"]["text"]
    assert by_code["carbon_filter_replace"]["severity"] == "critical"
    assert "Canopy Temp" in by_code["sensor_calibration_due"]["text"]
    assert "Room RH" in by_code["sensor_calibration_due"]["text"]
    assert "Jar 1 RH" in by_code["sensor_calibration_due"]["text"]
    assert "IR Leaf" not in by_code["sensor_calibration_due"]["text"]
    assert "5 days" in by_code["journal_entry_due"]["text"]
    assert "4 days" in by_code["snapshot_due"]["text"]

    # Strict privacy check: journal note title & body must never leak into payload or message.
    serialized = repr(digest)
    assert secret_note_text not in serialized
    assert secret_title not in serialized


async def test_todos_secondary_branches_drying_harvest_filter_journal_and_curing(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Cover harvest_ready_marked, harvest overdue, filter warning, drying equilibrium, and fresh notes."""
    await hass.config.async_set_time_zone("UTC")
    now_utc = datetime(2026, 6, 15, 8, 30, tzinfo=UTC)
    freezer.move_to(now_utc.isoformat())

    entry = await _setup_tent(
        hass,
        entry_id="01KRAUTDIGEST0000000005",
        name="Branch Tent",
        initial_phase="late_flower",
        options={CONF_TENT_CAMERAS: [{"entity_id": "camera.tent_cam"}]},
    )
    coord = entry.runtime_data.coordinator
    assert coord.data is not None

    # 1) harvest_ready_marked + carbon_filter_warning (85%) + never-logged journal/snapshot.
    coord.stored_state.harvest_ready_marked = True
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=now_utc - timedelta(days=DEFAULT_DIGEST_STALE_JOURNAL_DAYS),
        phase_started_at=now_utc - timedelta(days=DEFAULT_DIGEST_STALE_SNAPSHOT_DAYS),
        carbon_filter_wear_hours=6800.0,  # 85%
    )
    coord.stored_state.current_run_journal = []
    coord.data = replace(
        coord.data,
        result=replace(coord.data.result, counters=coord.stored_state.counters),
    )
    d1 = await _build(hass, coord, include_sections=[DIGEST_SECTION_TODOS])
    by_code_1 = {item["code"]: item for item in d1["todos"]}
    assert "harvest_ready_marked" in by_code_1
    assert by_code_1["carbon_filter_warning"]["severity"] == "info"
    assert "logged yet" in by_code_1["journal_entry_due"]["text"]
    assert "captured yet" in by_code_1["snapshot_due"]["text"]

    # 2) harvest past_window (warning) + filter replace 96% (warning) + fresh trichome note + fresh snapshot.
    coord.stored_state.harvest_ready_marked = False
    coord.stored_state.flower_started_at = now_utc - timedelta(days=75)
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        carbon_filter_wear_hours=7680.0,  # 96%
    )
    coord.stored_state.current_run_journal = [
        RunJournalEntry(
            entry_id="fresh_trich",
            timestamp_utc=now_utc - timedelta(days=1),
            run_day=75,
            phase="late_flower",
            phase_day=20,
            trichome_reading=TrichomeReading(clear_pct=10, cloudy_pct=70, amber_pct=20),
            media=(
                JournalMedia(
                    file_path="snapshots/recent.jpg",
                    captured_at=now_utc - timedelta(days=1),
                ),
            ),
        )
    ]
    coord.data = replace(
        coord.data,
        result=replace(coord.data.result, counters=coord.stored_state.counters),
    )
    d2 = await _build(hass, coord, include_sections=[DIGEST_SECTION_TODOS])
    by_code_2 = {item["code"]: item for item in d2["todos"]}
    assert by_code_2["harvest_window_soon"]["severity"] == "warning"
    assert by_code_2["carbon_filter_replace"]["severity"] == "warning"
    assert "journal_entry_due" not in by_code_2
    assert "snapshot_due" not in by_code_2

    # 3) Drying phase with equilibrium ready + archived post-harvest journal merge.
    coord.stored_state.active_phase = GrowthPhase.DRYING
    coord.stored_state.run_counter = 1
    coord.stored_state.current_run_journal = []
    coord.stored_state.run_history = [
        LastRunSummary(
            run_id="run-001",
            started_at=now_utc - timedelta(days=80),
            finished_at=now_utc - timedelta(days=3),
            total_days=77,
            flower_days=56,
            total_energy_kwh=100.0,
            average_stability_score=90.0,
            journal=(
                RunJournalEntry(
                    entry_id="arch_note",
                    timestamp_utc=now_utc - timedelta(hours=12),
                    run_day=78,
                    phase="drying",
                    phase_day=2,
                    content="Checking stems",
                    media=(
                        JournalMedia(
                            file_path="snapshots/dry.jpg",
                            captured_at=now_utc - timedelta(hours=12),
                        ),
                    ),
                ),
            ),
        )
    ]
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        carbon_filter_wear_hours=100.0,
        drying_equilibrium_hours=24.0,
    )
    coord.data = replace(
        coord.data,
        result=replace(
            coord.data.result,
            counters=coord.stored_state.counters,
            drying_equilibrium_reached=True,
        ),
    )
    d3 = await _build(hass, coord, include_sections=[DIGEST_SECTION_TODOS])
    codes_3 = [item["code"] for item in d3["todos"]]
    assert codes_3 == ["drying_equilibrium_ready"]

    # 4) Curing in manual mode (not standby) suppresses snapshot_due while keeping journal check.
    coord.stored_state.active_phase = GrowthPhase.CURING
    coord.stored_state.operating_mode = OperatingMode.MANUAL
    coord.stored_state.run_history = []
    coord.stored_state.current_run_journal = []
    d4 = await _build(hass, coord, include_sections=[DIGEST_SECTION_TODOS])
    codes_4 = [item["code"] for item in d4["todos"]]
    assert "journal_entry_due" in codes_4
    assert "snapshot_due" not in codes_4

    # 5) Empty sections produces zero attention items and header-only message.
    d5 = await _build(hass, coord, include_sections=[])
    assert d5["has_attention_items"] is False
    assert d5["included_sections"] == []
    assert DIGEST_SECTION_CLIMATE_STABILITY not in d5
    assert DIGEST_SECTION_EVENTS_LIMITS not in d5
    assert DIGEST_SECTION_TODOS not in d5


async def test_todos_remaining_negative_and_dedup_branches(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Cover non-dry irrigation zone, calibration dedup without IR/Lung/jar sensors, and unready drying."""
    await hass.config.async_set_time_zone("UTC")
    now_utc = datetime(2026, 6, 15, 8, 30, tzinfo=UTC)
    freezer.move_to(now_utc.isoformat())

    hass.states.async_set("sensor.z_ok_vwc", "45.0")
    entry = await _setup_tent(
        hass,
        entry_id="01KRAUTDIGEST0000000006",
        name="Edge Tent",
        initial_phase="drying",
        options={
            CONF_SENSOR_CALIBRATIONS: {
                "sensor.digest_temp": {"offset": 0.2, "calibrated_at": "2026-06-01"},
            }
        },
        subentries_data=(
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "unique_id": "zone_ok",
                "title": "Zone OK",
                "data": {
                    CONF_ZONE_NAME: "Zone OK",
                    CONF_SOIL_MOISTURE_SENSOR: "sensor.z_ok_vwc",
                },
            },
            {
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "unique_id": "jar_empty",
                "title": "Jar Empty",
                "data": {
                    CONF_CONTAINER_NAME: "Jar Empty",
                },
            },
        ),
    )
    coord = entry.runtime_data.coordinator
    assert coord.data is not None

    # Inject duplicate temp sensor in entry.data to cover dedup branch in calibration scanner.
    hass.config_entries.async_update_entry(
        entry,
        data={
            **entry.data,
            "temp_sensors": ["sensor.digest_temp", "SENSOR.DIGEST_TEMP"],
        },
    )

    # Archived run with empty journal + drying equilibrium NOT yet reached + healthy VWC zone.
    coord.stored_state.run_counter = 1
    coord.stored_state.run_history = [
        LastRunSummary(
            run_id="run-001",
            started_at=now_utc - timedelta(days=2),
            finished_at=now_utc - timedelta(days=1),
            total_days=2,
            flower_days=0,
            total_energy_kwh=1.0,
            journal=(),
        )
    ]
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=now_utc - timedelta(days=1),
        phase_started_at=now_utc - timedelta(days=1),
        drying_equilibrium_hours=10.0,
    )
    z_ok = coord.irrigation_zone_subentries[0]
    rt_ok = IrrigationZoneRuntime(
        config=IrrigationZoneConfig(zone_id=z_ok.subentry_id, name="Zone OK", actuator_id=""),
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=45.0),
        result=IrrigationZoneResult(
            zone_id=z_ok.subentry_id,
            status=IrrigationZoneStatus.IDLE,
            command=ActuatorCommand("", ActuatorRole.IRRIGATION_VALVE, False),
            state=IrrigationZonePersistentState(),
            target_vwc_band=RangeBand(30.0, 50.0),
        ),
    )
    coord.data = replace(
        coord.data,
        result=replace(
            coord.data.result,
            counters=coord.stored_state.counters,
            drying_equilibrium_reached=False,
        ),
        irrigation_zones={z_ok.subentry_id: rt_ok},
    )

    digest = await _build(hass, coord, include_sections=[DIGEST_SECTION_TODOS])
    assert digest["todos"] == []
    assert digest["has_attention_items"] is False


async def test_active_curing_is_not_standby_and_delivers_curing_todos_without_tent_noise(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify active Curing (Autopilot) returns is_standby=False, suppresses tent noise, and keeps curing todos."""
    await hass.config.async_set_time_zone("UTC")
    now_utc = datetime(2026, 6, 15, 23, 0, tzinfo=UTC)
    freezer.move_to(now_utc.isoformat())

    hass.states.async_set("sensor.cur_jar_rh", "68.0")
    hass.states.async_set("sensor.cur_z_vwc", "15.0")
    hass.states.async_set("camera.cur_cam", "idle")

    entry = await _setup_tent(
        hass,
        entry_id="01KRAUTDIGEST0000000007",
        name="Curing Tent",
        initial_phase="curing",
        operating_mode="autopilot",
        options={
            CONF_QUIET_HOURS_ENABLED: True,
            CONF_QUIET_HOURS_START: "22:00:00",
            CONF_QUIET_HOURS_END: "07:00:00",
            CONF_TENT_CAMERAS: [{"entity_id": "camera.cur_cam"}],
        },
        subentries_data=(
            {
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "unique_id": "cur_jar_1",
                "title": "Jar Curing",
                "data": {
                    CONF_CONTAINER_NAME: "Jar Curing",
                    CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.cur_jar_rh",
                    CONF_BURP_ALERT_RH_PCT: 64.0,
                },
            },
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "unique_id": "cur_zone_1",
                "title": "Idle Zone",
                "data": {
                    CONF_ZONE_NAME: "Idle Zone",
                    CONF_SOIL_MOISTURE_SENSOR: "sensor.cur_z_vwc",
                },
            },
        ),
    )
    coord = entry.runtime_data.coordinator
    assert coord.data is not None

    jar_sub = coord.curing_container_subentries[0]
    zone_sub = coord.irrigation_zone_subentries[0]
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=now_utc - timedelta(days=5),
        phase_started_at=now_utc - timedelta(days=5),
        stability_score_ema=50.0,
    )
    coord.stored_state.current_run_journal = []
    dry_rt = IrrigationZoneRuntime(
        config=IrrigationZoneConfig(zone_id=zone_sub.subentry_id, name="Idle Zone", actuator_id=""),
        telemetry=IrrigationZoneTelemetry(soil_moisture_vwc_pct=15.0),
        result=IrrigationZoneResult(
            zone_id=zone_sub.subentry_id,
            status=IrrigationZoneStatus.STANDBY,
            command=ActuatorCommand("", ActuatorRole.IRRIGATION_VALVE, False),
            state=IrrigationZonePersistentState(),
            target_vwc_band=RangeBand(30.0, 50.0),
        ),
    )
    coord.data = replace(
        coord.data,
        snapshot=replace(
            coord.data.snapshot,
            now_utc=now_utc,
            targets=replace(coord.data.snapshot.targets, akf_rh_cap_active=True),
            curing_containers=(
                CuringContainerSnapshot(
                    container_id=jar_sub.subentry_id,
                    name="Jar Curing",
                    humidity_pct=68.0,
                    burp_alert_rh_pct=64.0,
                ),
            ),
        ),
        result=replace(
            coord.data.result,
            counters=coord.stored_state.counters,
            curing_burp_container_ids=(jar_sub.subentry_id,),
            limited_actuators=(),
        ),
        irrigation_zones={zone_sub.subentry_id: dry_rt},
    )

    with patch("homeassistant.components.recorder.get_instance", return_value=None):
        climate_only = await _build(
            hass, coord, include_sections=[DIGEST_SECTION_CLIMATE_STABILITY]
        )
        events_only = await _build(hass, coord, include_sections=[DIGEST_SECTION_EVENTS_LIMITS])
        full = await _build(hass, coord)

    assert climate_only["is_standby"] is False
    assert climate_only["run"]["is_standby"] is False
    assert climate_only["has_attention_items"] is False

    assert events_only["events_limits"]["active_limits"] == []
    assert events_only["has_attention_items"] is False

    todo_codes = [item["code"] for item in full["todos"]]
    assert "curing_burp_needed" in todo_codes
    assert "journal_entry_due" in todo_codes
    assert "watering_due" not in todo_codes
    assert "snapshot_due" not in todo_codes
    assert full["has_attention_items"] is True


async def test_get_daily_digest_service_single_and_multi_growbox(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify kraut_control.get_daily_digest for single target, multi-target, and missing target."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T08:30:00+00:00")
    hass.config.language = "en"

    e1 = await _setup_tent(
        hass,
        entry_id="01KRAUTDIGEST0000000010",
        name="Alpha Tent",
        initial_phase="early_veg",
    )
    e2 = await _setup_tent(
        hass,
        entry_id="01KRAUTDIGEST0000000011",
        name="Beta Tent",
        initial_phase="early_veg",
        operating_mode="standby",
    )
    del e1, e2

    with patch("homeassistant.components.recorder.get_instance", return_value=None):
        single = await hass.services.async_call(
            DOMAIN,
            SERVICE_GET_DAILY_DIGEST,
            {
                "entity_id": "sensor.alpha_tent_controller_status",
                "include_sections": [DIGEST_SECTION_CLIMATE_STABILITY],
                "language": "   ",
            },
            blocking=True,
            return_response=True,
        )
        assert isinstance(single, dict)
        assert single["growbox"] == "Alpha Tent"
        assert single["language"] == "en"
        assert single["included_sections"] == [DIGEST_SECTION_CLIMATE_STABILITY]

        multi = await hass.services.async_call(
            DOMAIN,
            SERVICE_GET_DAILY_DIGEST,
            {
                "entity_id": [
                    "sensor.alpha_tent_controller_status",
                    "sensor.beta_tent_controller_status",
                ],
                "language": "de",
            },
            blocking=True,
            return_response=True,
        )
        assert isinstance(multi, dict)
        multi_d = cast(dict[str, Any], multi)
        assert multi_d["language"] == "de"
        assert "Täglicher Grow-Überblick (2)" in str(multi_d["title"])
        assert len(multi_d["digests"]) == 2
        assert multi_d["is_standby"] is False
        assert "[Alpha Tent]" in str(multi_d["message"])
        assert "[Beta Tent]" in str(multi_d["message"])

    # combine_daily_digests handles all-standby accurately.
    combined_standby = combine_daily_digests(
        [
            {"growbox": "A", "message": "m1", "has_attention_items": False, "is_standby": True},
            {"growbox": "B", "message": "m2", "has_attention_items": False, "is_standby": True},
        ],
        language="en",
    )
    assert combined_standby["is_standby"] is True
    assert combined_standby["has_attention_items"] is False

    # Targeting an unknown entity raises ServiceValidationError.
    with pytest.raises(ServiceValidationError):
        await hass.services.async_call(
            DOMAIN,
            SERVICE_GET_DAILY_DIGEST,
            {"entity_id": "sensor.does_not_exist"},
            blocking=True,
            return_response=True,
        )


async def test_digest_day1_lts_window_clamping_and_live_sensor_outage_attention(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """24 h Recorder query clamps to run_started_at, and live sensor outage flags attention even with good 24 h LTS."""
    await hass.config.async_set_time_zone("UTC")
    now_utc = datetime(2026, 6, 15, 8, 30, tzinfo=UTC)
    freezer.move_to(now_utc.isoformat())

    entry = await _setup_tent(
        hass,
        entry_id="01KRAUTDIGEST0000000012",
        name="Day1 Tent",
        initial_phase="early_veg",
    )
    coord = entry.runtime_data.coordinator
    assert coord.data is not None

    ent_reg = er.async_get(hass)
    stab_eid = next(
        item.entity_id
        for item in er.async_entries_for_config_entry(ent_reg, entry.entry_id)
        if item.unique_id.endswith("_stability_score")
    )

    recorded_starts: list[datetime] = []
    recorder = MagicMock()

    async def _capture_job(_fn: Any, *args: Any) -> object:
        # args = (hass, start_utc, end_utc, entity_ids, ...)
        recorded_starts.append(args[1])
        return {stab_eid: [{"mean": 94.0}]}

    recorder.async_add_executor_job = AsyncMock(side_effect=_capture_job)

    # 1) Day-1 run started 3 hours ago -> start_utc clamped to run_started_at instead of now - 24h.
    run_start_3h = now_utc - timedelta(hours=3)
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=run_start_3h,
        phase_started_at=run_start_3h,
    )
    coord.data = replace(
        coord.data,
        result=replace(coord.data.result, counters=coord.stored_state.counters),
    )
    with patch("homeassistant.components.recorder.get_instance", return_value=recorder):
        day1_res = await _build(hass, coord, include_sections=[DIGEST_SECTION_CLIMATE_STABILITY])
    assert recorded_starts == [run_start_3h]
    assert day1_res["climate_stability"]["stability_source"] == "recorder_24h"
    assert day1_res["climate_stability"]["stability_24h_pct"] == 94.0

    # 2) Live sensor outage with good 24 h Recorder LTS -> attention=True & limiting factor shown!
    coord.data = replace(
        coord.data,
        snapshot=replace(
            coord.data.snapshot,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX, temperature_c=None, relative_humidity_pct=None
            ),
        ),
        result=replace(
            coord.data.result,
            growbox_metrics=None,
            stability_breakdown=StabilityBreakdown(
                instant_score=None,
                temp_penalty=0.0,
                vpd_penalty=0.0,
                mold_penalty=0.0,
                limiting_factor="sensor_unavailable",
            ),
        ),
    )
    with patch("homeassistant.components.recorder.get_instance", return_value=recorder):
        outage_res = await _build(hass, coord, include_sections=[DIGEST_SECTION_CLIMATE_STABILITY])
    assert outage_res["climate_stability"]["stability_source"] == "recorder_24h"
    assert outage_res["climate_stability"]["stability_level"] == "good"
    assert outage_res["climate_stability"]["limiting_factor"] == "sensor_unavailable"
    assert outage_res["has_attention_items"] is True
    assert "Unavailable sensors" in str(outage_res["message"])

    # 3) Brand-new run started right at now_utc -> start_utc >= now_utc skips Recorder cleanly.
    recorded_starts.clear()
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=now_utc,
        stability_score_ema=90.0,
    )
    coord.data = replace(
        coord.data,
        result=replace(coord.data.result, counters=coord.stored_state.counters),
    )
    with patch("homeassistant.components.recorder.get_instance", return_value=recorder):
        zero_window = await _build(hass, coord, include_sections=[DIGEST_SECTION_CLIMATE_STABILITY])
    assert recorded_starts == []
    assert zero_window["climate_stability"]["stability_24h_pct"] is None

    # 4) Missing run_started_at uses the full 24 h lookback window without clamping.
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=None,
    )
    coord.data = replace(
        coord.data,
        result=replace(coord.data.result, counters=coord.stored_state.counters),
    )
    with patch("homeassistant.components.recorder.get_instance", return_value=recorder):
        unclamped = await _build(hass, coord, include_sections=[DIGEST_SECTION_CLIMATE_STABILITY])
    assert recorded_starts == [now_utc - timedelta(hours=24)]
    assert unclamped["climate_stability"]["stability_24h_pct"] == 94.0


async def test_digest_suppresses_snapshot_due_in_drying_and_zero_hour_dark_recipes(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Drying phase and 0-hour dark custom recipes never emit snapshot_due even with a camera."""
    await hass.config.async_set_time_zone("UTC")
    now_utc = datetime(2026, 6, 15, 8, 30, tzinfo=UTC)
    freezer.move_to(now_utc.isoformat())

    hass.states.async_set("camera.dry_cam", "idle")
    entry = await _setup_tent(
        hass,
        entry_id="01KRAUTDIGEST0000000013",
        name="Drying Cam Tent",
        initial_phase="drying",
        options={CONF_TENT_CAMERAS: [{"entity_id": "camera.dry_cam"}]},
    )
    coord = entry.runtime_data.coordinator
    assert coord.data is not None

    # Day 6 with fresh manual note (so journal_entry_due is clear) and ZERO snapshots.
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=now_utc - timedelta(days=5),
        phase_started_at=now_utc - timedelta(days=5),
    )
    coord.stored_state.current_run_journal = [
        RunJournalEntry(
            entry_id="note_ok",
            timestamp_utc=now_utc - timedelta(hours=6),
            run_day=6,
            phase="drying",
            phase_day=6,
            content="Stems bending",
        )
    ]
    coord.data = replace(
        coord.data,
        result=replace(coord.data.result, counters=coord.stored_state.counters),
    )
    drying_digest = await _build(hass, coord, include_sections=[DIGEST_SECTION_TODOS])
    assert [item["code"] for item in drying_digest["todos"]] == []
    assert drying_digest["has_attention_items"] is False

    # Custom 0-hour dark recipe during cultivation phase also suppresses snapshot_due.
    coord.stored_state.active_phase = GrowthPhase.LATE_FLOWER
    coord.data = replace(
        coord.data,
        snapshot=replace(
            coord.data.snapshot,
            targets=replace(
                coord.data.snapshot.targets,
                phase=GrowthPhase.LATE_FLOWER,
                lock_light_off=False,
                hours_on=0.0,
                hours_off=24.0,
            ),
        ),
    )
    dark_recipe_digest = await _build(hass, coord, include_sections=[DIGEST_SECTION_TODOS])
    assert "snapshot_due" not in [item["code"] for item in dark_recipe_digest["todos"]]


async def test_digest_nominal_seedling_manual_and_informational_limits_do_not_trigger_attention(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Nominal Seedling, Manual TEMP_VPD, unbinding quiet hours, and lights-on shift stay has_attention_items=False."""
    await hass.config.async_set_time_zone("UTC")
    # 06:30 falls inside quiet hours (22:00-07:00), representing a normal morning digest.
    now_utc = datetime(2026, 6, 15, 6, 30, tzinfo=UTC)
    freezer.move_to(now_utc.isoformat())

    # 1) Nominal Seedling with carbon filter installed, exhaust fan bound, quiet hours window active,
    #    active lights-on shift, and live RH=58% (well below 65% AKF cap).
    seedling_entry = await _setup_tent(
        hass,
        entry_id="01KRAUTDIGEST0000000014",
        name="Seedling Tent",
        initial_phase="seedling",
        carbon_filter_installed=True,
        exhaust_fan="fan.digest_exhaust",
        options={
            CONF_QUIET_HOURS_ENABLED: True,
            CONF_QUIET_HOURS_START: "22:00:00",
            CONF_QUIET_HOURS_END: "07:00:00",
        },
    )
    s_coord = seedling_entry.runtime_data.coordinator
    assert s_coord.data is not None
    assert s_coord.data.snapshot.targets.akf_rh_cap_active is True
    s_coord.stored_state.counters = replace(
        s_coord.stored_state.counters,
        lights_on_shift=LightsOnShiftState(
            start_time=time(6, 0),
            current_time=time(7, 0),
            target_time=time(9, 0),
            max_minutes_per_day=60,
            total_steps=3,
            completed_steps=1,
        ),
    )
    s_coord.data = replace(
        s_coord.data,
        result=replace(
            s_coord.data.result,
            counters=s_coord.stored_state.counters,
            limited_actuators=(),
            capacity_states=(),
        ),
    )
    s_ev = await _build(hass, s_coord, include_sections=[DIGEST_SECTION_EVENTS_LIMITS])
    assert "akf_rh_cap" not in s_ev["events_limits"]["active_limits"]
    assert "quiet_hours" in s_ev["events_limits"]["active_limits"]
    assert "lights_on_shift_active" in s_ev["events_limits"]["active_limits"]
    assert s_ev["has_attention_items"] is False

    # When live RH rises to within 2% of effective_max_rh_pct (68% -> 66.5%), akf_rh_cap IS reported
    # as an informational note, still keeping has_attention_items=False without other faults.
    assert s_coord.data.result.growbox_metrics is not None
    s_coord.data = replace(
        s_coord.data,
        result=replace(
            s_coord.data.result,
            growbox_metrics=replace(
                s_coord.data.result.growbox_metrics,
                relative_humidity_pct=66.5,
            ),
        ),
    )
    s_near_cap = await _build(hass, s_coord, include_sections=[DIGEST_SECTION_EVENTS_LIMITS])
    assert "akf_rh_cap" in s_near_cap["events_limits"]["active_limits"]
    assert s_near_cap["has_attention_items"] is False

    # When quiet hours ACTUALLY constrains an actuator (relevant=True), has_attention_items flips True!
    s_coord.data = replace(
        s_coord.data,
        result=replace(
            s_coord.data.result,
            limited_actuators=(
                LimitedActuatorSummary(
                    role=ActuatorRole.EXHAUST_FAN,
                    actuator_id="fan.digest_exhaust",
                    kind="quiet_hours",
                    unconstrained_pct=75.0,
                    applied_pct=40.0,
                    relevant=True,
                ),
            ),
        ),
    )
    s_constrained = await _build(hass, s_coord, include_sections=[DIGEST_SECTION_EVENTS_LIMITS])
    assert s_constrained["has_attention_items"] is True

    # Snapshot fallback when growbox_metrics is None still evaluates live RH from snapshot.growbox.
    s_coord.data = replace(
        s_coord.data,
        snapshot=replace(
            s_coord.data.snapshot,
            growbox=ZoneEnvironment(
                ZoneKind.GROWBOX, temperature_c=None, relative_humidity_pct=67.0
            ),
        ),
        result=replace(s_coord.data.result, growbox_metrics=None, limited_actuators=()),
    )
    s_snap_fallback = await _build(hass, s_coord, include_sections=[DIGEST_SECTION_EVENTS_LIMITS])
    assert "akf_rh_cap" in s_snap_fallback["events_limits"]["active_limits"]
    assert s_snap_fallback["has_attention_items"] is False

    # 2) Nominal Manual TEMP_VPD tent without exhaust fan bound: even at RH=67%, akf_rh_cap is NOT
    #    reported because no exhaust fan is bound, and has_attention_items stays False!
    manual_entry = await _setup_tent(
        hass,
        entry_id="01KRAUTDIGEST0000000015",
        name="Manual Tent",
        initial_phase="early_veg",
        operating_mode="manual",
        carbon_filter_installed=True,
        exhaust_fan=None,
    )
    m_coord = manual_entry.runtime_data.coordinator
    assert m_coord.data is not None
    assert m_coord.data.result.growbox_metrics is not None
    m_coord.data = replace(
        m_coord.data,
        snapshot=replace(
            m_coord.data.snapshot,
            targets=replace(m_coord.data.snapshot.targets, akf_rh_cap_active=True),
        ),
        result=replace(
            m_coord.data.result,
            growbox_metrics=replace(
                m_coord.data.result.growbox_metrics,
                relative_humidity_pct=67.0,
            ),
            limited_actuators=(),
            capacity_states=(),
        ),
    )
    m_ev = await _build(hass, m_coord, include_sections=[DIGEST_SECTION_EVENTS_LIMITS])
    assert m_ev["events_limits"]["active_limits"] == []
    assert m_ev["has_attention_items"] is False


async def test_digest_mother_mode_suppresses_harvest_and_phase_plan_todos_and_surfaces_cuttings(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Mother mode suppresses phase-plan/harvest todos, badges header, and reports cuttings count."""
    await hass.config.async_set_time_zone("UTC")
    now_utc = datetime(2026, 6, 15, 8, 30, tzinfo=UTC)
    freezer.move_to(now_utc.isoformat())

    entry = await _setup_tent(
        hass,
        entry_id="01KRAUTDIGEST0000000016",
        name="Mother Digest Tent",
        initial_phase="early_veg",
    )
    coord = entry.runtime_data.coordinator
    # Switch to mother mode and seed an old phase start + cuttings journal entries.
    await coord.async_update_run_metadata(run_type="mother", cultivar="GG4 Mother")
    coord.stored_state.current_run_phase_plan = {"early_veg": 15}
    coord.stored_state.harvest_ready_marked = True
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=now_utc - timedelta(days=90),
        phase_started_at=now_utc - timedelta(days=90),
    )
    await coord.async_add_journal_entry(title="Batch 1", cuttings_count=10)
    await coord.async_add_journal_entry(title="Batch 2", cuttings_count=6)

    digest_en = await _build(hass, coord, language="en")
    assert digest_en["run"]["run_type"] == "mother"
    assert digest_en["run"]["total_cuttings_taken"] == 16
    assert "Mother plant" in digest_en["message"]
    assert "16 cuttings" in digest_en["message"]
    todo_codes = {item["code"] for item in digest_en["todos"]}
    assert "phase_plan_due" not in todo_codes
    assert not any(code.startswith("harvest_") for code in todo_codes)

    digest_de = await _build(hass, coord, language="de")
    assert "Mutterpflanze" in digest_de["message"]
    assert "16 Stecklinge" in digest_de["message"]

    # Standard run with cuttings logged still reports total_cuttings_taken without mother run_type.
    std_entry = await _setup_tent(
        hass,
        entry_id="01KRAUTDIGEST0000000017",
        name="Standard Cuttings Tent",
        initial_phase="early_veg",
    )
    std_coord = std_entry.runtime_data.coordinator
    await std_coord.async_add_journal_entry(cuttings_count=4)
    std_digest = await _build(hass, std_coord, language="en")
    assert "run_type" not in std_digest["run"]
    assert std_digest["run"]["total_cuttings_taken"] == 4
    assert "4 cuttings" in std_digest["message"]

    # Singular grammar when exactly 1 cutting was taken (EN & DE).
    single_entry = await _setup_tent(
        hass,
        entry_id="01KRAUTDIGEST0000000018",
        name="Single Cutting Tent",
        initial_phase="early_veg",
    )
    single_coord = single_entry.runtime_data.coordinator
    await single_coord.async_add_journal_entry(cuttings_count=1)
    single_en = await _build(hass, single_coord, language="en")
    assert "1 cutting" in single_en["message"]
    assert "1 cuttings" not in single_en["message"]
    single_de = await _build(hass, single_coord, language="de")
    assert "1 Steckling" in single_de["message"]
    assert "1 Stecklinge" not in single_de["message"]

    # Cuttings-only entries (no title/content) count as manual grower notes and clear journal_entry_due.
    from custom_components.kraut_control.runs.digest import _is_manual_grower_note

    cuttings_only = RunJournalEntry(
        entry_id="cut_only_note",
        timestamp_utc=now_utc - timedelta(hours=2),
        run_day=5,
        phase="early_veg",
        phase_day=5,
        tags=("cuttings",),
        content="",
        cuttings_count=4,
    )
    assert _is_manual_grower_note(cuttings_only) is True
    assert _is_manual_grower_note(replace(cuttings_only, tags=("snapshot",))) is True
    assert _is_manual_grower_note(replace(cuttings_only, tags=("phase_change",))) is True
