"""Tests for Irrigation Overview and Drying & Curing Overview widgets and WS handlers."""

from __future__ import annotations

import json
from dataclasses import replace
from datetime import UTC, datetime, time, timedelta

import pytest
from homeassistant.const import STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.adapters import (
    SwitchActuatorAdapter,
    SwitchedPowerAdapter,
)
from custom_components.kraut_control.const import (
    CONF_BURP_ALERT_RH_PCT,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_EC_SENSOR,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_PH_SENSOR,
    CONF_PULSE_SECONDS,
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_SUBSTRATE_TYPE,
    CONF_WATER_TEMP_SENSOR,
    CONF_ZONE_NAME,
    OPT_NIGHT_TEMP_OFFSET_C,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from custom_components.kraut_control.coordinator.irrigation import IrrigationZoneRuntime
from custom_components.kraut_control.engine import (
    ActuatorRole,
    GrowthPhase,
    IrrigationMode,
    IrrigationZonePersistentState,
    IrrigationZoneStatus,
    SubstrateType,
)
from custom_components.kraut_control.frontend import (
    build_curing_overview_response,
    build_irrigation_overview_response,
)
from custom_components.kraut_control.frontend.const import (
    WS_TYPE_CURING_OVERVIEW,
    WS_TYPE_IRRIGATION_OVERVIEW,
)
from custom_components.kraut_control.frontend.schemas import (
    CuringOverviewPayload,
    IrrigationOverviewPayload,
)
from custom_components.kraut_control.frontend.widgets.common import _normalize_band
from custom_components.kraut_control.frontend.widgets.curing import (
    _classify_climate_check,
    _classify_jar_rh_status,
)
from custom_components.kraut_control.frontend.widgets.irrigation import (
    _compute_daily_budget_pct,
    _compute_next_interval_iso,
    _status_severity,
)
from custom_components.kraut_control.runs.journal_service import _recompute_curing_last_burped

from ._helpers import FakeWsConnection, assert_matches_typeddict, make_growbox_entry

_IRRIGATION_STATUS_SEVERITY_CASES: tuple[tuple[IrrigationZoneStatus, str], ...] = (
    (IrrigationZoneStatus.LOCKED_LEAK, "error"),
    (IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR, "error"),
    (IrrigationZoneStatus.LOCKED_DAILY_CAP, "error"),
    (IrrigationZoneStatus.LOCKED_FIRE, "error"),
    (IrrigationZoneStatus.LOCKED_PULSE_WATCHDOG, "error"),
    (IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE, "error"),
    (IrrigationZoneStatus.LEAK_SENSOR_UNAVAILABLE, "warning"),
    (IrrigationZoneStatus.SENSOR_UNAVAILABLE, "warning"),
    (IrrigationZoneStatus.PULSING, "active"),
    (IrrigationZoneStatus.MANUAL_PULSE, "active"),
    (IrrigationZoneStatus.SOAKING, "info"),
    (IrrigationZoneStatus.DARK_WINDOW_BLOCKED, "info"),
    (IrrigationZoneStatus.STANDBY, "info"),
    (IrrigationZoneStatus.IDLE, "ok"),
)


def _assert_irrigation_contract(payload: IrrigationOverviewPayload, *, label: str) -> None:
    """Assert schema conformance and strict JSON serializability (rejecting NaN/Inf)."""
    assert_matches_typeddict(payload, IrrigationOverviewPayload, label=label)
    encoded = json.dumps(payload, allow_nan=False)
    assert encoded.startswith("{")


def _assert_curing_contract(payload: CuringOverviewPayload, *, label: str) -> None:
    """Assert schema conformance and strict JSON serializability (rejecting NaN/Inf)."""
    assert_matches_typeddict(payload, CuringOverviewPayload, label=label)
    encoded = json.dumps(payload, allow_nan=False)
    assert encoded.startswith("{")


@pytest.mark.parametrize(("status", "expected"), _IRRIGATION_STATUS_SEVERITY_CASES)
def test_irrigation_status_severity(status: IrrigationZoneStatus, expected: str) -> None:
    """Verify pure severity classification across every IrrigationZoneStatus member."""
    assert set(dict(_IRRIGATION_STATUS_SEVERITY_CASES)) == set(IrrigationZoneStatus)
    assert _status_severity(status) == expected


def test_irrigation_band_normalization_and_budget_pct_edges() -> None:
    """Verify inverted band swapping, non-finite fallback, and daily budget overflow capping."""
    assert _normalize_band(2.5, 0.5, fallback_low=0.4, fallback_high=3.0) == (0.5, 2.5)
    assert _normalize_band(float("nan"), float("inf"), fallback_low=0.4, fallback_high=3.0) == (
        0.4,
        3.0,
    )
    assert _compute_daily_budget_pct(0.0, 180.0) == 0.0
    assert _compute_daily_budget_pct(90.0, 0.0) == 0.0
    assert _compute_daily_budget_pct(45.0, 180.0) == 25.0
    assert _compute_daily_budget_pct(1e308, 1e-308) == 100.0


@pytest.mark.parametrize(
    ("value", "low", "high", "expected_status", "expected_band", "expected_value"),
    [
        (None, 18.0, 20.0, "unavailable", (18.0, 20.0), None),
        (16.5, 18.0, 20.0, "low", (18.0, 20.0), 16.5),
        (22.0, 18.0, 20.0, "high", (18.0, 20.0), 22.0),
        (19.0, 18.0, 20.0, "ok", (18.0, 20.0), 19.0),
        # Rounded boundary parity: values rounding onto band edges stay "ok" instead of contradicting UI
        (17.96, 18.0, 20.0, "ok", (18.0, 20.0), 18.0),
        (20.04, 18.0, 20.0, "ok", (18.0, 20.0), 20.0),
        (17.94, 18.0, 20.0, "low", (18.0, 20.0), 17.9),
        # Inverted bounds swap cleanly; non-finite bounds fail closed to unavailable
        (19.0, 20.0, 18.0, "ok", (18.0, 20.0), 19.0),
        (19.0, float("nan"), 20.0, "unavailable", (0.0, 0.0), 19.0),
        (19.0, 18.0, float("inf"), "unavailable", (0.0, 0.0), 19.0),
    ],
)
def test_curing_climate_check_classification(
    value: float | None,
    low: float,
    high: float,
    expected_status: str,
    expected_band: tuple[float, float],
    expected_value: float | None,
) -> None:
    """Verify drying climate-check band classification including rounded, inverted, and NaN edges."""
    check = _classify_climate_check(
        value=value, low=low, high=high, unit="°C", entity_id="sensor.cur_t"
    )
    assert check == {
        "value": expected_value,
        "band": expected_band,
        "unit": "°C",
        "status": expected_status,
        "entity_id": "sensor.cur_t",
    }


@pytest.mark.parametrize(
    ("humidity_pct", "target_low", "target_high", "burp_needed", "expected"),
    [
        (None, 58.0, 62.0, False, "unavailable"),
        (None, 58.0, 62.0, True, "unavailable"),
        (65.5, 58.0, 62.0, True, "burp_needed"),
        (63.0, 58.0, 62.0, False, "elevated"),
        (57.96, 58.0, 62.0, False, "in_band"),
        (62.04, 58.0, 62.0, False, "in_band"),
        (56.5, 58.0, 62.0, False, "dry"),
        (54.96, 58.0, 62.0, False, "dry"),
        (52.0, 58.0, 62.0, False, "too_dry"),
        # Inverted and non-finite target bounds normalize to ordered / default curing band
        (60.0, 62.0, 58.0, False, "in_band"),
        (60.0, float("nan"), 62.0, False, "in_band"),
        (63.0, 58.0, float("inf"), False, "elevated"),
    ],
)
def test_curing_jar_rh_status_classification(
    humidity_pct: float | None,
    target_low: float,
    target_high: float,
    burp_needed: bool,
    expected: str,
) -> None:
    """Verify curing container RH status classification including burp, rounded, and band edges."""
    assert (
        _classify_jar_rh_status(
            humidity_pct=humidity_pct,
            target_low=target_low,
            target_high=target_high,
            burp_needed=burp_needed,
        )
        == expected
    )


async def _setup_irrigation_widget_tent(hass: HomeAssistant) -> MockConfigEntry:
    """Set up a growbox with Zone 1 (Coco VWC + EC/pH/water temp) and Zone 2 (Soil Interval)."""
    hass.states.async_set("sensor.irr_t_temp", "24.8")
    hass.states.async_set("sensor.irr_t_rh", "50.0")
    hass.states.async_set("switch.irr_z1_pump", "off")
    hass.states.async_set("switch.irr_z2_valve", "off")
    hass.states.async_set("sensor.irr_z1_vwc", "46.5")
    hass.states.async_set("sensor.irr_z1_ec", "0.2")  # low drift (< 0.4)
    hass.states.async_set("sensor.irr_z1_ph", "7.3")  # high drift (> 6.8)
    hass.states.async_set("sensor.irr_z1_wtemp", STATE_UNAVAILABLE)

    entry = make_growbox_entry(
        name="Irr Widget Tent",
        temp_sensors=("sensor.irr_t_temp",),
        humidity_sensors=("sensor.irr_t_rh",),
        initial_phase=GrowthPhase.LATE_FLOWER.value,
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Coco Drip",
                "unique_id": "irr_z1",
                "data": {
                    CONF_ZONE_NAME: "Coco Drip",
                    CONF_IRRIGATION_ACTUATOR: "switch.irr_z1_pump",
                    CONF_SUBSTRATE_TYPE: SubstrateType.COCO_ROCKWOOL.value,
                    CONF_IRRIGATION_MODE: IrrigationMode.MOISTURE_AUTOPILOT.value,
                    CONF_SOIL_MOISTURE_SENSOR: "sensor.irr_z1_vwc",
                    CONF_EC_SENSOR: "sensor.irr_z1_ec",
                    CONF_PH_SENSOR: "sensor.irr_z1_ph",
                    CONF_WATER_TEMP_SENSOR: "sensor.irr_z1_wtemp",
                    CONF_PULSE_SECONDS: 15,
                },
            },
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Soil Interval",
                "unique_id": "irr_z2",
                "data": {
                    CONF_ZONE_NAME: "Soil Interval",
                    CONF_IRRIGATION_ACTUATOR: "switch.irr_z2_valve",
                    CONF_SUBSTRATE_TYPE: SubstrateType.STANDARD_SOIL.value,
                    CONF_IRRIGATION_MODE: IrrigationMode.INTERVAL.value,
                    CONF_INTERVAL_HOURS: 12.5,
                    CONF_PULSE_SECONDS: 20,
                },
            },
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


async def _setup_curing_widget_tent(hass: HomeAssistant) -> MockConfigEntry:
    """Set up a drying/curing growbox with 3 curing containers spanning all RH bands."""
    hass.states.async_set("sensor.cur_t", "19.2")
    hass.states.async_set("sensor.cur_h", "59.8")
    hass.states.async_set("switch.cur_dehum", "off")
    hass.states.async_set("sensor.jar1_rh", "65.5")
    hass.states.async_set("sensor.jar1_temp", "19.4")
    hass.states.async_set("sensor.jar2_rh", "60.2")
    hass.states.async_set("sensor.jar3_rh", "53.8")

    entry = make_growbox_entry(
        name="Dry Cure Widget Tent",
        temp_sensors=("sensor.cur_t",),
        humidity_sensors=("sensor.cur_h",),
        dehumidifier="switch.cur_dehum",
        initial_phase=GrowthPhase.DRYING.value,
        operating_mode="autopilot",
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Jar 1 Top",
                "unique_id": None,
                "data": {
                    CONF_CONTAINER_NAME: "Jar 1 Top",
                    CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar1_rh",
                    CONF_CONTAINER_TEMP_SENSOR: "sensor.jar1_temp",
                    CONF_BURP_ALERT_RH_PCT: 64.0,
                },
            },
            {
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Jar 2 Mid",
                "unique_id": None,
                "data": {
                    CONF_CONTAINER_NAME: "Jar 2 Mid",
                    CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar2_rh",
                    CONF_BURP_ALERT_RH_PCT: 64.0,
                },
            },
            {
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Grove Bag Dry",
                "unique_id": None,
                "data": {
                    CONF_CONTAINER_NAME: "Grove Bag Dry",
                    CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar3_rh",
                    CONF_BURP_ALERT_RH_PCT: 64.0,
                },
            },
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


async def test_irrigation_overview_multi_zone_en_de_and_ws_handler(hass: HomeAssistant) -> None:
    """Verify missing-growbox fallback, EN/DE multi-zone payloads, and one-shot WS handler."""
    missing = build_irrigation_overview_response(hass, growbox="Ghost Tent", language="en")
    _assert_irrigation_contract(missing, label="irrigation_overview_missing")
    assert missing["found"] is False
    assert missing["zones"] == []
    assert bool(missing.get("empty_message"))

    await _setup_irrigation_widget_tent(hass)

    res_en = build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")
    _assert_irrigation_contract(res_en, label="irrigation_overview_en")
    assert res_en["found"] is True
    assert len(res_en["zones"]) == 2
    z1, z2 = res_en["zones"]
    assert z1["name"] == "Coco Drip"
    assert z1["target_vwc_band"] == (35.0, 62.0)
    assert "vwc_status" not in z1
    assert z1["ec"] is not None
    assert z1["ec"]["status"] == "low"
    assert z1["ph"] is not None
    assert z1["ph"]["status"] == "high"
    assert z1["water_temp"] is not None
    assert z1["water_temp"]["status"] == "unavailable"
    assert z1["can_water_now"] is True
    assert z1["can_reset_lockout"] is False

    assert z2["name"] == "Soil Interval"
    assert z2["has_vwc_sensor"] is False
    assert "vwc_status" not in z2
    assert z2["mode_label"] == "Interval (12.5h)"
    assert z2["ec"] is None and z2["ph"] is None and z2["water_temp"] is None

    res_de = build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="de")
    _assert_irrigation_contract(res_de, label="irrigation_overview_de")
    assert res_de["zones"][0]["substrate_label"] == "Kokos / Steinwolle"
    assert res_de["zones"][1]["mode_label"] == "Intervall (12,5\u00a0Std.)"
    op_mode_eid = res_de.get("operating_mode_entity_id")
    phase_eid = res_de.get("phase_entity_id")
    assert op_mode_eid is not None and op_mode_eid.startswith("select.")
    assert phase_eid is not None and phase_eid.startswith("select.")

    # Direct one-shot WS handler returns the same payload
    handler, schema = hass.data["websocket_api"][WS_TYPE_IRRIGATION_OVERVIEW]
    conn = FakeWsConnection()
    validated = schema(
        {
            "id": 77,
            "type": WS_TYPE_IRRIGATION_OVERVIEW,
            "growbox": "Irr Widget Tent",
            "language": "en",
        }
    )
    handler(hass, conn, validated)
    assert conn.errors == []
    assert len(conn.results) == 1
    assert conn.results[0][0] == 77
    ws_payload: IrrigationOverviewPayload = conn.results[0][1]
    _assert_irrigation_contract(ws_payload, label="irrigation_overview_ws")
    assert {k: v for k, v in ws_payload.items() if k != "server_now_utc"} == {
        k: v for k, v in res_en.items() if k != "server_now_utc"
    }


async def test_irrigation_overview_pulsing_soaking_lockout_and_advisor_budget_caps(
    hass: HomeAssistant,
) -> None:
    """Verify pulsing/soaking/lockout states, localized advisor messages, and cap reasons."""
    entry = await _setup_irrigation_widget_tent(hass)
    coord = entry.runtime_data.coordinator
    orig_data = coord.data
    z1_sid = coord.irrigation_zone_subentries[0].subentry_id
    z2_sid = coord.irrigation_zone_subentries[1].subentry_id
    rt1 = orig_data.irrigation_zones[z1_sid]
    rt2 = orig_data.irrigation_zones[z2_sid]
    now_utc = dt_util.utcnow()

    try:
        # Pulsing with explicit next_transition_utc
        expected_pulse_end = now_utc + timedelta(seconds=12)
        pulsing_rt = IrrigationZoneRuntime(
            config=rt1.config,
            telemetry=rt1.telemetry,
            result=replace(
                rt1.result,
                status=IrrigationZoneStatus.PULSING,
                next_transition_utc=expected_pulse_end,
                state=replace(
                    rt1.result.state, pulse_started_at=now_utc, pulse_target_seconds=15.0
                ),
            ),
        )
        coord.data = replace(
            orig_data, irrigation_zones={**orig_data.irrigation_zones, z1_sid: pulsing_rt}
        )
        pulsing_res = build_irrigation_overview_response(
            hass, growbox="Irr Widget Tent", language="en"
        )
        _assert_irrigation_contract(pulsing_res, label="irrigation_overview_pulsing")
        assert pulsing_res["zones"][0]["is_pulsing"] is True
        assert pulsing_res["zones"][0]["pulse_ends_at_iso"] == expected_pulse_end.isoformat()
        assert pulsing_res["zones"][0]["can_water_now"] is False

        # Pulsing without next_transition_utc uses pulse_started_at + pulse_target_seconds
        pulsing_fallback = IrrigationZoneRuntime(
            config=rt1.config,
            telemetry=rt1.telemetry,
            result=replace(
                rt1.result,
                status=IrrigationZoneStatus.MANUAL_PULSE,
                next_transition_utc=None,
                state=replace(
                    rt1.result.state, pulse_started_at=now_utc, pulse_target_seconds=15.0
                ),
            ),
        )
        coord.data = replace(
            orig_data, irrigation_zones={**orig_data.irrigation_zones, z1_sid: pulsing_fallback}
        )
        assert (
            build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")[
                "zones"
            ][0]["pulse_ends_at_iso"]
            == (now_utc + timedelta(seconds=15)).isoformat()
        )

        # Pulsing with missing pulse_started_at or overflowing pulse duration omits pulse_ends_at_iso
        pulsing_no_start = IrrigationZoneRuntime(
            config=rt1.config,
            telemetry=rt1.telemetry,
            result=replace(
                rt1.result,
                status=IrrigationZoneStatus.PULSING,
                next_transition_utc=None,
                state=replace(rt1.result.state, pulse_started_at=None, pulse_target_seconds=15.0),
            ),
        )
        pulsing_overflow = IrrigationZoneRuntime(
            config=rt2.config,
            telemetry=rt2.telemetry,
            result=replace(
                rt2.result,
                status=IrrigationZoneStatus.PULSING,
                next_transition_utc=None,
                state=replace(
                    rt2.result.state, pulse_started_at=now_utc, pulse_target_seconds=1e20
                ),
            ),
        )
        coord.data = replace(
            orig_data,
            irrigation_zones={
                **orig_data.irrigation_zones,
                z1_sid: pulsing_no_start,
                z2_sid: pulsing_overflow,
            },
        )
        edge_pulse_res = build_irrigation_overview_response(
            hass, growbox="Irr Widget Tent", language="en"
        )
        assert edge_pulse_res["zones"][0]["pulse_ends_at_iso"] is None
        assert edge_pulse_res["zones"][1]["pulse_ends_at_iso"] is None

        # Soaking + last_completed_watering_at
        soak_until = now_utc + timedelta(minutes=5)
        last_watered = now_utc - timedelta(minutes=10)
        soaking_rt = IrrigationZoneRuntime(
            config=rt1.config,
            telemetry=rt1.telemetry,
            result=replace(
                rt1.result,
                status=IrrigationZoneStatus.SOAKING,
                next_transition_utc=None,
                state=replace(
                    rt1.result.state,
                    soak_until=soak_until,
                    last_completed_watering_at=last_watered,
                    pulses_in_current_cycle=2,
                ),
            ),
        )
        coord.data = replace(
            orig_data, irrigation_zones={**orig_data.irrigation_zones, z1_sid: soaking_rt}
        )
        soak_res = build_irrigation_overview_response(
            hass, growbox="Irr Widget Tent", language="en"
        )
        _assert_irrigation_contract(soak_res, label="irrigation_overview_soaking")
        soak_z = soak_res["zones"][0]
        assert soak_z["is_soaking"] is True
        assert soak_z["soak_until_iso"] == soak_until.isoformat()
        assert soak_z["last_watered_iso"] == last_watered.isoformat()
        assert soak_z["pulses_in_cycle"] == 2

        # Lockout state + German localized reason
        locked_rt = IrrigationZoneRuntime(
            config=rt1.config,
            telemetry=rt1.telemetry,
            result=replace(
                rt1.result,
                status=IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE,
                state=replace(
                    rt1.result.state,
                    locked_status=IrrigationZoneStatus.LOCKED_NO_MOISTURE_RESPONSE,
                ),
            ),
        )
        coord.data = replace(
            orig_data, irrigation_zones={**orig_data.irrigation_zones, z1_sid: locked_rt}
        )
        locked_res = build_irrigation_overview_response(
            hass, growbox="Irr Widget Tent", language="de"
        )
        _assert_irrigation_contract(locked_res, label="irrigation_overview_locked")
        locked_z = locked_res["zones"][0]
        assert locked_z["is_locked"] is True
        assert locked_z["can_reset_lockout"] is True
        assert locked_z["can_water_now"] is False
        assert locked_z["lockout_reason"] == "kein Bodenfeuchte-Anstieg nach Bewässerung"

        # Advisor localized formatting, budget-capped effective_pulse_seconds, and next_interval_at_iso
        advisor_rt = IrrigationZoneRuntime(
            config=rt1.config,
            telemetry=rt1.telemetry,
            result=replace(
                rt1.result,
                advisor_recommendation="Irrigate Coco Drip for 5s (dryback_reached)",
                advisor_reason_key="dryback_reached",
                advisor_pulse_seconds=5.0,
                state=replace(rt1.result.state, daily_runtime_seconds=175.0),
            ),
        )
        interval_rt = IrrigationZoneRuntime(
            config=rt2.config,
            telemetry=rt2.telemetry,
            result=replace(
                rt2.result,
                status=IrrigationZoneStatus.IDLE,
                advisor_recommendation="Legacy custom recommendation",
                advisor_reason_key=None,
                advisor_pulse_seconds=None,
                state=replace(
                    rt2.result.state, last_completed_watering_at=now_utc - timedelta(hours=2)
                ),
            ),
        )
        coord.data = replace(
            orig_data,
            irrigation_zones={
                **orig_data.irrigation_zones,
                z1_sid: advisor_rt,
                z2_sid: interval_rt,
            },
        )
        adv_en = build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")
        adv_de = build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="de")
        _assert_irrigation_contract(adv_en, label="irrigation_overview_advisor")
        assert (
            adv_en["zones"][0]["advisor_recommendation"]
            == "Irrigate for 5 s (dryback target reached)"
        )
        assert (
            adv_de["zones"][0]["advisor_recommendation"]
            == "Für 5\u00a0s gießen (Dryback-Ziel erreicht)"
        )
        assert adv_en["zones"][0]["effective_pulse_seconds"] == 5.0
        assert adv_en["zones"][0]["pulse_cap_reason"] == "budget"
        assert adv_en["zones"][0]["next_interval_at_iso"] is None
        assert adv_en["zones"][1]["advisor_recommendation"] == "Legacy custom recommendation"
        next_iso = adv_en["zones"][1]["next_interval_at_iso"]
        assert next_iso is not None
        parsed_next = dt_util.parse_datetime(next_iso)
        assert parsed_next is not None and parsed_next >= now_utc

        # Watchdog cap vs zero daily_max_s + rounded drift boundary
        watchdog_rt = IrrigationZoneRuntime(
            config=replace(rt1.config, pulse_seconds=60.0, max_pulse_watchdog_seconds=30.0),
            telemetry=replace(rt1.telemetry, water_temp_c=24.04, soil_moisture_vwc_pct=34.96),
            result=replace(rt1.result, state=replace(rt1.result.state, daily_runtime_seconds=0.0)),
        )
        zero_cap_rt = IrrigationZoneRuntime(
            config=replace(rt2.config, daily_max_seconds=0.0),
            telemetry=rt2.telemetry,
            result=rt2.result,
        )
        coord.data = replace(
            orig_data,
            irrigation_zones={
                **orig_data.irrigation_zones,
                z1_sid: watchdog_rt,
                z2_sid: zero_cap_rt,
            },
        )
        cap_res = build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")
        _assert_irrigation_contract(cap_res, label="irrigation_overview_caps")
        assert cap_res["zones"][0]["effective_pulse_seconds"] == 30.0
        assert cap_res["zones"][0]["pulse_cap_reason"] == "watchdog"
        cap_water_temp = cap_res["zones"][0]["water_temp"]
        assert cap_water_temp is not None
        assert cap_water_temp["value"] == 24.0
        assert cap_water_temp["status"] == "ok"
        assert cap_res["zones"][0]["vwc_pct"] == 35.0
        assert cap_res["zones"][1]["effective_pulse_seconds"] == 0.0
        assert cap_res["zones"][1]["can_water_now"] is False

        # Tied budget & pulse watchdog boundaries
        tied_budget_rt = IrrigationZoneRuntime(
            config=replace(rt1.config, pulse_seconds=20.0, max_pulse_watchdog_seconds=60.0),
            telemetry=rt1.telemetry,
            result=replace(
                rt1.result,
                state=replace(rt1.result.state, daily_runtime_seconds=165.0),
            ),
        )
        coord.data = replace(
            orig_data,
            irrigation_zones={**orig_data.irrigation_zones, z1_sid: tied_budget_rt},
        )
        assert (
            build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")[
                "zones"
            ][0]["pulse_cap_reason"]
            == "budget"
        )
        tied_eq_rt = IrrigationZoneRuntime(
            config=replace(
                rt1.config,
                pulse_seconds=20.0,
                max_pulse_watchdog_seconds=20.0,
                daily_max_seconds=20.0,
            ),
            telemetry=rt1.telemetry,
            result=replace(
                rt1.result,
                state=replace(rt1.result.state, daily_runtime_seconds=0.05),
            ),
        )
        coord.data = replace(
            orig_data,
            irrigation_zones={**orig_data.irrigation_zones, z1_sid: tied_eq_rt},
        )
        assert (
            build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")[
                "zones"
            ][0]["pulse_cap_reason"]
            == "budget"
        )
    finally:
        coord.data = orig_data


async def test_irrigation_overview_leak_standby_actuator_health_and_cold_start(
    hass: HomeAssistant,
) -> None:
    """Verify leak lockouts, standby label, composite actuator availability, exclusion, & cold start."""
    entry = await _setup_irrigation_widget_tent(hass)
    coord = entry.runtime_data.coordinator
    orig_data = coord.data
    z1_sid = coord.irrigation_zone_subentries[0].subentry_id
    z2_sid = coord.irrigation_zone_subentries[1].subentry_id
    rt1 = orig_data.irrigation_zones[z1_sid]
    rt2 = orig_data.irrigation_zones[z2_sid]
    now_utc = dt_util.utcnow()

    # Live leak lockout blocks reset_lockout until condition clears
    live_leak_lock = IrrigationZoneRuntime(
        config=rt1.config,
        telemetry=replace(rt1.telemetry, leak_detected=True),
        result=replace(
            rt1.result,
            status=IrrigationZoneStatus.LOCKED_LEAK,
            state=replace(rt1.result.state, locked_status=IrrigationZoneStatus.LOCKED_LEAK),
        ),
    )
    coord.data = replace(
        orig_data,
        irrigation_zones={**orig_data.irrigation_zones, z1_sid: live_leak_lock},
    )
    leak_z = build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")[
        "zones"
    ][0]
    assert leak_z["lockout_condition_active"] is True
    assert leak_z["can_reset_lockout"] is False

    # Telemetry fallback lockout checks when no live leak/reservoir sensors are configured
    offline_leak_lock = IrrigationZoneRuntime(
        config=rt1.config,
        telemetry=replace(rt1.telemetry, leak_detected=False, leak_sensor_unavailable=True),
        result=replace(
            rt1.result,
            status=IrrigationZoneStatus.LOCKED_LEAK,
            state=replace(rt1.result.state, locked_status=IrrigationZoneStatus.LOCKED_LEAK),
        ),
    )
    empty_res_lock = IrrigationZoneRuntime(
        config=rt2.config,
        telemetry=replace(rt2.telemetry, reservoir_empty=True),
        result=replace(
            rt2.result,
            status=IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR,
            state=replace(
                rt2.result.state, locked_status=IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR
            ),
        ),
    )
    coord.data = replace(
        orig_data,
        irrigation_zones={
            **orig_data.irrigation_zones,
            z1_sid: offline_leak_lock,
            z2_sid: empty_res_lock,
        },
    )
    fallback_locks = build_irrigation_overview_response(
        hass, growbox="Irr Widget Tent", language="en"
    )
    assert fallback_locks["zones"][0]["lockout_condition_active"] is True
    assert fallback_locks["zones"][0]["can_reset_lockout"] is False
    assert fallback_locks["zones"][1]["lockout_condition_active"] is True
    assert fallback_locks["zones"][1]["can_reset_lockout"] is False

    cleared_locks = replace(
        orig_data,
        irrigation_zones={
            **orig_data.irrigation_zones,
            z1_sid: IrrigationZoneRuntime(
                config=replace(rt1.config, actuator_id=""),
                telemetry=replace(
                    rt1.telemetry, leak_detected=False, leak_sensor_unavailable=False
                ),
                result=offline_leak_lock.result,
            ),
            z2_sid: IrrigationZoneRuntime(
                config=rt2.config,
                telemetry=replace(rt2.telemetry, reservoir_empty=False),
                result=empty_res_lock.result,
            ),
        },
    )
    coord.data = cleared_locks
    cleared_res = build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")
    assert cleared_res["zones"][0]["actuator_unavailable"] is False
    assert cleared_res["zones"][0]["entities"]["actuator"] is None
    assert cleared_res["zones"][0]["lockout_condition_active"] is False
    assert cleared_res["zones"][0]["can_reset_lockout"] is True
    assert cleared_res["zones"][1]["lockout_condition_active"] is False
    assert cleared_res["zones"][1]["can_reset_lockout"] is True

    # Offline leak sensor fails closed on Water now & suppresses interval forecast
    leak_unavail_rt1 = IrrigationZoneRuntime(
        config=rt1.config,
        telemetry=replace(rt1.telemetry, leak_sensor_unavailable=True),
        result=replace(rt1.result, status=IrrigationZoneStatus.LEAK_SENSOR_UNAVAILABLE),
    )
    leak_unavail_rt2 = IrrigationZoneRuntime(
        config=rt2.config,
        telemetry=replace(rt2.telemetry, leak_sensor_unavailable=True),
        result=replace(
            rt2.result,
            status=IrrigationZoneStatus.IDLE,
            state=replace(
                rt2.result.state, last_completed_watering_at=now_utc - timedelta(hours=2)
            ),
        ),
    )
    coord.data = replace(
        orig_data,
        irrigation_zones={
            **orig_data.irrigation_zones,
            z1_sid: leak_unavail_rt1,
            z2_sid: leak_unavail_rt2,
        },
    )
    leak_unavail_res = build_irrigation_overview_response(
        hass, growbox="Irr Widget Tent", language="en"
    )
    assert leak_unavail_res["zones"][0]["can_water_now"] is False
    assert leak_unavail_res["zones"][1]["can_water_now"] is False
    assert leak_unavail_res["zones"][1]["next_interval_at_iso"] is None

    # Standby status uses localized Standby label (never raw lowercase "standby")
    standby_rt = IrrigationZoneRuntime(
        config=rt1.config,
        telemetry=rt1.telemetry,
        result=replace(rt1.result, status=IrrigationZoneStatus.STANDBY),
    )
    coord.data = replace(
        orig_data,
        irrigation_zones={**orig_data.irrigation_zones, z1_sid: standby_rt},
    )
    for lang in ("en", "de"):
        assert (
            build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language=lang)[
                "zones"
            ][0]["status_label"]
            == "Standby"
        )

    # Actuator unavailable (including secondary composite watched_entity_ids) & excluded
    coord.data = orig_data
    hass.states.async_set("switch.irr_z1_pump", STATE_UNAVAILABLE)
    unavail_z = build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")[
        "zones"
    ][0]
    assert unavail_z["actuator_unavailable"] is True
    assert unavail_z["severity"] == "warning"
    assert unavail_z["can_water_now"] is False
    hass.states.async_set("switch.irr_z1_pump", "off")

    orig_adapter = coord.adapters.get("switch.irr_z1_pump")
    coord.adapters["switch.irr_z1_pump"] = SwitchedPowerAdapter(
        hass,
        actuator_id="switch.irr_z1_pump",
        role=ActuatorRole.IRRIGATION_VALVE,
        power_switch_entity_id="switch.irr_z1_mains",
        control_adapter=SwitchActuatorAdapter(
            hass,
            actuator_id="switch.irr_z1_pump",
            role=ActuatorRole.IRRIGATION_VALVE,
            entity_id="switch.irr_z1_pump",
        ),
    )
    try:
        hass.states.async_set("switch.irr_z1_mains", STATE_UNAVAILABLE)
        comp_unavail = build_irrigation_overview_response(
            hass, growbox="Irr Widget Tent", language="en"
        )["zones"][0]
        assert comp_unavail["actuator_unavailable"] is True
        assert comp_unavail["severity"] == "warning"
        assert comp_unavail["can_water_now"] is False

        hass.states.async_set("switch.irr_z1_mains", "on")
        comp_ok = build_irrigation_overview_response(
            hass, growbox="Irr Widget Tent", language="en"
        )["zones"][0]
        assert comp_ok["actuator_unavailable"] is False
        assert comp_ok["can_water_now"] is True
    finally:
        if orig_adapter is not None:
            coord.adapters["switch.irr_z1_pump"] = orig_adapter
        else:
            coord.adapters.pop("switch.irr_z1_pump", None)

    coord.override_tracker.set_exclusion("switch.irr_z1_pump", None)
    excl_z = build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")[
        "zones"
    ][0]
    assert excl_z["actuator_excluded"] is True
    assert excl_z["severity"] == "warning"
    assert excl_z["can_water_now"] is False
    coord.override_tracker.clear_exclusion("switch.irr_z1_pump")

    # Graceful fallback when coord.data is None (including DRYING standby parity)
    coord.data = None
    orig_phase = coord.stored_state.active_phase
    coord.stored_state.irrigation_zones[z1_sid] = IrrigationZonePersistentState(
        daily_runtime_seconds=25.0
    )
    try:
        no_data_res = build_irrigation_overview_response(
            hass, growbox="Irr Widget Tent", language="en"
        )
        _assert_irrigation_contract(no_data_res, label="irrigation_overview_cold_start")
        assert no_data_res["found"] is True
        assert no_data_res["zones"][0]["daily_runtime_s"] == 25.0
        assert no_data_res["zones"][0]["vwc_unavailable"] is True
        assert no_data_res["zones"][0]["status"] == "idle"

        coord.stored_state.active_phase = GrowthPhase.DRYING
        drying_cold = build_irrigation_overview_response(
            hass, growbox="Irr Widget Tent", language="en"
        )
        _assert_irrigation_contract(drying_cold, label="irrigation_overview_drying_cold")
        assert drying_cold["zones"][0]["status"] == "standby"
        assert drying_cold["zones"][0]["status_label"] == "Standby"
    finally:
        coord.stored_state.active_phase = orig_phase
        coord.data = orig_data


async def test_irrigation_overview_live_safety_sensors_and_lockout_gates(
    hass: HomeAssistant,
) -> None:
    """Verify configured HA leak and reservoir sensors gate Water now and Reset lockout live."""
    hass.states.async_set("sensor.irr_safe_t", "24.5")
    hass.states.async_set("sensor.irr_safe_h", "50.0")
    hass.states.async_set("switch.irr_safe_pump", "off")
    hass.states.async_set("binary_sensor.irr_safe_leak", "off")
    hass.states.async_set("binary_sensor.irr_safe_res_empty", "off")

    entry = make_growbox_entry(
        name="Irr Safety Tent",
        temp_sensors=("sensor.irr_safe_t",),
        humidity_sensors=("sensor.irr_safe_h",),
        initial_phase=GrowthPhase.LATE_FLOWER.value,
        options={CONF_LEAK_SENSOR: "binary_sensor.irr_safe_leak"},
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Guarded Zone",
                "unique_id": "irr_safe_z1",
                "data": {
                    CONF_ZONE_NAME: "Guarded Zone",
                    CONF_IRRIGATION_ACTUATOR: "switch.irr_safe_pump",
                    CONF_SUBSTRATE_TYPE: SubstrateType.STANDARD_SOIL.value,
                    CONF_IRRIGATION_MODE: IrrigationMode.INTERVAL.value,
                    CONF_INTERVAL_HOURS: 12.0,
                    CONF_PULSE_SECONDS: 15,
                    CONF_RESERVOIR_EMPTY_SENSOR: "binary_sensor.irr_safe_res_empty",
                },
            }
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    orig_data = coord.data
    sid = coord.irrigation_zone_subentries[0].subentry_id
    rt = orig_data.irrigation_zones[sid]

    try:
        # Nominal live binary sensors allow watering when the zone is idle
        # (independent of whether wall-clock setup happened inside daytime lights-on)
        coord.data = replace(
            orig_data,
            irrigation_zones={
                sid: IrrigationZoneRuntime(
                    config=rt.config,
                    telemetry=rt.telemetry,
                    result=replace(
                        rt.result,
                        status=IrrigationZoneStatus.IDLE,
                        state=replace(
                            rt.result.state,
                            pulse_started_at=None,
                            locked_status=None,
                        ),
                    ),
                )
            },
        )
        nominal = build_irrigation_overview_response(hass, growbox="Irr Safety Tent", language="en")
        _assert_irrigation_contract(nominal, label="irrigation_safety_nominal")
        assert nominal["zones"][0]["can_water_now"] is True
        assert nominal["zones"][0]["leak_detected"] is False
        assert nominal["zones"][0]["reservoir_empty"] is False

        # Live leak active blocks Water now and Reset lockout on LOCKED_LEAK
        hass.states.async_set("binary_sensor.irr_safe_leak", "on")
        coord.data = replace(
            orig_data,
            irrigation_zones={
                sid: IrrigationZoneRuntime(
                    config=rt.config,
                    telemetry=rt.telemetry,
                    result=replace(
                        rt.result,
                        status=IrrigationZoneStatus.LOCKED_LEAK,
                        state=replace(
                            rt.result.state, locked_status=IrrigationZoneStatus.LOCKED_LEAK
                        ),
                    ),
                )
            },
        )
        leak_on = build_irrigation_overview_response(hass, growbox="Irr Safety Tent", language="en")
        assert leak_on["zones"][0]["leak_detected"] is True
        assert leak_on["zones"][0]["lockout_condition_active"] is True
        assert leak_on["zones"][0]["can_reset_lockout"] is False
        assert leak_on["zones"][0]["can_water_now"] is False

        # Live reservoir sensor offline fails closed on Water now and blocks LOCKED_EMPTY_RESERVOIR reset
        hass.states.async_set("binary_sensor.irr_safe_leak", "off")
        hass.states.async_set("binary_sensor.irr_safe_res_empty", STATE_UNAVAILABLE)
        coord.data = replace(
            orig_data,
            irrigation_zones={
                sid: IrrigationZoneRuntime(
                    config=rt.config,
                    telemetry=rt.telemetry,
                    result=replace(
                        rt.result,
                        status=IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR,
                        state=replace(
                            rt.result.state,
                            locked_status=IrrigationZoneStatus.LOCKED_EMPTY_RESERVOIR,
                        ),
                    ),
                )
            },
        )
        res_unavail = build_irrigation_overview_response(
            hass, growbox="Irr Safety Tent", language="en"
        )
        assert res_unavail["zones"][0]["lockout_condition_active"] is True
        assert res_unavail["zones"][0]["can_reset_lockout"] is False
        assert res_unavail["zones"][0]["can_water_now"] is False

        # Once reservoir sensor reports dry/ok ("off"), lockout becomes resettable
        hass.states.async_set("binary_sensor.irr_safe_res_empty", "off")
        res_ok = build_irrigation_overview_response(hass, growbox="Irr Safety Tent", language="en")
        assert res_ok["zones"][0]["lockout_condition_active"] is False
        assert res_ok["zones"][0]["can_reset_lockout"] is True
    finally:
        coord.data = orig_data


async def test_irrigation_next_interval_photoperiod_steering_branches(hass: HomeAssistant) -> None:
    """Verify _compute_next_interval_iso across daytime, ramp, cutoff, dark, 24h, and 0h windows."""
    entry = await _setup_irrigation_widget_tent(hass)
    orig_data = entry.runtime_data.coordinator.data
    now_utc = dt_util.utcnow()

    base_day = datetime(2026, 6, 15, 0, 0, tzinfo=dt_util.get_default_time_zone())
    cfg_day = replace(orig_data.snapshot.config, lights_on_time=time(6, 0))
    targets_12h = replace(orig_data.snapshot.targets, hours_on=12.0, lock_light_off=False)
    snap_12h = replace(
        orig_data, snapshot=replace(orig_data.snapshot, config=cfg_day, targets=targets_12h)
    )
    # 1) Candidate in daytime steering window (10:00) stays unchanged
    assert (
        _compute_next_interval_iso(
            now_utc=dt_util.as_utc(base_day.replace(hour=8)),
            last_watered_utc=dt_util.as_utc(base_day.replace(hour=9)),
            interval_hours=1.0,
            substrate=SubstrateType.STANDARD_SOIL,
            coord_data=snap_12h,
        )
        == dt_util.as_utc(base_day.replace(hour=10)).isoformat()
    )
    # 2) Candidate during post-lights-on delay (06:10) shifts to 06:30
    assert (
        _compute_next_interval_iso(
            now_utc=dt_util.as_utc(base_day.replace(hour=5)),
            last_watered_utc=dt_util.as_utc(base_day.replace(hour=5, minute=10)),
            interval_hours=1.0,
            substrate=SubstrateType.STANDARD_SOIL,
            coord_data=snap_12h,
        )
        == dt_util.as_utc(base_day.replace(hour=6, minute=30)).isoformat()
    )
    # 3) Candidate during pre-lights-off cutoff (17:00) shifts to next morning 06:30
    assert (
        _compute_next_interval_iso(
            now_utc=dt_util.as_utc(base_day.replace(hour=15)),
            last_watered_utc=dt_util.as_utc(base_day.replace(hour=16)),
            interval_hours=1.0,
            substrate=SubstrateType.STANDARD_SOIL,
            coord_data=snap_12h,
        )
        == dt_util.as_utc((base_day + timedelta(days=1)).replace(hour=6, minute=30)).isoformat()
    )
    # 4) Candidate during dark period (22:00) shifts to next morning 06:30
    assert (
        _compute_next_interval_iso(
            now_utc=dt_util.as_utc(base_day.replace(hour=20)),
            last_watered_utc=dt_util.as_utc(base_day.replace(hour=21)),
            interval_hours=1.0,
            substrate=SubstrateType.STANDARD_SOIL,
            coord_data=snap_12h,
        )
        == dt_util.as_utc((base_day + timedelta(days=1)).replace(hour=6, minute=30)).isoformat()
    )
    # 5) 24h continuous light returns unshifted; 0h & short day return None; coord_data=None unshifted
    snap_24h = replace(
        orig_data,
        snapshot=replace(orig_data.snapshot, targets=replace(targets_12h, hours_on=24.0)),
    )
    assert (
        _compute_next_interval_iso(
            now_utc=now_utc,
            last_watered_utc=now_utc,
            interval_hours=2.0,
            substrate=SubstrateType.STANDARD_SOIL,
            coord_data=snap_24h,
        )
        == (now_utc + timedelta(hours=2)).isoformat()
    )
    snap_dark = replace(
        orig_data,
        snapshot=replace(orig_data.snapshot, targets=replace(targets_12h, hours_on=0.0)),
    )
    assert (
        _compute_next_interval_iso(
            now_utc=now_utc,
            last_watered_utc=now_utc,
            interval_hours=2.0,
            substrate=SubstrateType.STANDARD_SOIL,
            coord_data=snap_dark,
        )
        is None
    )
    snap_short = replace(
        orig_data,
        snapshot=replace(orig_data.snapshot, targets=replace(targets_12h, hours_on=2.0)),
    )
    assert (
        _compute_next_interval_iso(
            now_utc=now_utc,
            last_watered_utc=now_utc,
            interval_hours=2.0,
            substrate=SubstrateType.COCO_ROCKWOOL,
            coord_data=snap_short,
        )
        is None
    )
    assert (
        _compute_next_interval_iso(
            now_utc=now_utc,
            last_watered_utc=now_utc,
            interval_hours=2.0,
            substrate=SubstrateType.STANDARD_SOIL,
            coord_data=None,
        )
        == (now_utc + timedelta(hours=2)).isoformat()
    )
    # 6) Non-positive, non-finite, or overflowing intervals fail closed to None
    for bad_interval in (0.0, -1.5, float("nan"), float("inf")):
        assert (
            _compute_next_interval_iso(
                now_utc=now_utc,
                last_watered_utc=now_utc,
                interval_hours=bad_interval,
                substrate=SubstrateType.STANDARD_SOIL,
                coord_data=snap_12h,
            )
            is None
        )
    assert (
        _compute_next_interval_iso(
            now_utc=now_utc,
            last_watered_utc=now_utc,
            interval_hours=1e12,
            substrate=SubstrateType.STANDARD_SOIL,
            coord_data=None,
        )
        is None
    )
    year_max_evening = datetime(9999, 12, 31, 22, 0, tzinfo=UTC)
    assert (
        _compute_next_interval_iso(
            now_utc=year_max_evening,
            last_watered_utc=year_max_evening,
            interval_hours=1.0,
            substrate=SubstrateType.STANDARD_SOIL,
            coord_data=snap_12h,
        )
        is None
    )


async def test_curing_overview_drying_equilibrium_states_and_cold_start(
    hass: HomeAssistant,
) -> None:
    """Verify drying 60/60 equilibrium states, multi-jar classification, cold start, and WS."""
    missing = build_curing_overview_response(hass, growbox="Ghost Drying Tent", language="en")
    _assert_curing_contract(missing, label="curing_overview_missing")
    assert missing["found"] is False
    assert missing["containers"] == []
    assert bool(missing.get("empty_message"))

    entry = await _setup_curing_widget_tent(hass)
    coord = entry.runtime_data.coordinator
    burp_ts = dt_util.utcnow()
    coord.stored_state.curing_last_burped[coord.curing_container_subentries[0].subentry_id] = (
        burp_ts
    )

    # 1) Drying phase holding in 58-62% + 3 jars with burp_needed / in_band / too_dry
    res = build_curing_overview_response(hass, growbox="Dry Cure Widget Tent", language="en")
    _assert_curing_contract(res, label="curing_overview_drying")
    assert res["found"] is True
    assert res["phase"] == "drying"
    assert res["burp_needed_count"] == 1
    journal_path = res.get("journal_path")
    assert journal_path is not None and journal_path.endswith("-journal")
    assert res["drying"] is not None
    assert res["drying"]["planned_drying_days"] == 14
    assert res["drying"]["planned_drying_is_custom"] is False
    assert res["drying"]["equilibrium_state"] == "holding"
    assert res["drying"]["temp_check"]["status"] == "ok"
    assert res["drying"]["rh_check"]["status"] == "ok"
    assert [c["rh_status"] for c in res["containers"]] == ["burp_needed", "in_band", "too_dry"]
    assert res["containers"][0]["has_temp_sensor"] is True
    assert res["containers"][0]["temperature_c"] == 19.4
    assert res["containers"][0]["last_burped_at"] == burp_ts.isoformat()
    assert res["containers"][1]["has_temp_sensor"] is False
    assert res["containers"][1]["temperature_c"] is None
    assert res["containers"][1]["last_burped_at"] is None

    await coord.async_set_phase_plan(phase_days={"drying": 9})
    custom_plan_res = build_curing_overview_response(
        hass, growbox="Dry Cure Widget Tent", language="en"
    )
    _assert_curing_contract(custom_plan_res, label="curing_overview_custom_plan")
    assert custom_plan_res["drying"] is not None
    assert custom_plan_res["drying"]["planned_drying_days"] == 9
    assert custom_plan_res["drying"]["planned_drying_is_custom"] is True
    await coord.async_set_phase_plan(reset_to_defaults=True)

    # 2) Exercise remaining equilibrium states: ready, near-ready, paused, boundary RH, unavailable
    orig_data = coord.data
    orig_counters = coord.stored_state.counters
    try:
        coord.data = replace(
            orig_data,
            result=replace(
                orig_data.result,
                drying_equilibrium_reached=True,
                counters=replace(orig_data.result.counters, drying_equilibrium_hours=24.0),
            ),
        )
        ready_res = build_curing_overview_response(
            hass, growbox="Dry Cure Widget Tent", language="de"
        )
        _assert_curing_contract(ready_res, label="curing_overview_ready_de")
        assert ready_res["drying"] is not None
        assert ready_res["drying"]["equilibrium_state"] == "ready"
        assert ready_res["drying"]["equilibrium_pct"] == 100.0

        # Near-ready 23.96h never rounds up to 24.0 / 100% while engine drying_equilibrium_reached=False
        coord.data = replace(
            orig_data,
            result=replace(
                orig_data.result,
                drying_equilibrium_reached=False,
                counters=replace(orig_data.result.counters, drying_equilibrium_hours=23.96),
            ),
        )
        near_ready_res = build_curing_overview_response(
            hass, growbox="Dry Cure Widget Tent", language="en"
        )
        assert near_ready_res["drying"] is not None
        assert near_ready_res["drying"]["equilibrium_ready"] is False
        assert near_ready_res["drying"]["equilibrium_hours"] == 23.9
        assert near_ready_res["drying"]["equilibrium_pct"] == 99.8

        # Reset due to engine-canonical active moisture intervention
        coord.data = replace(
            orig_data,
            result=replace(orig_data.result, active_moisture_intervention=True),
        )
        paused_res = build_curing_overview_response(
            hass, growbox="Dry Cure Widget Tent", language="en"
        )
        assert paused_res["drying"] is not None
        assert paused_res["drying"]["equilibrium_state"] == "paused_intervention"
        assert "active_moisture_intervention" not in paused_res["drying"]

        # Unrounded boundary accuracy across waiting_rh, holding, and reset_high_rh
        for rh_val, expected_state in (
            (54.96, "waiting_rh"),
            (57.96, "holding"),
            (64.04, "reset_high_rh"),
            (67.0, "reset_high_rh"),
            (53.5, "waiting_rh"),
        ):
            coord.data = replace(
                orig_data,
                result=replace(
                    orig_data.result,
                    growbox_metrics=replace(
                        orig_data.result.growbox_metrics, relative_humidity_pct=rh_val
                    ),
                ),
            )
            rh_drying = build_curing_overview_response(
                hass, growbox="Dry Cure Widget Tent", language="en"
            )["drying"]
            assert rh_drying is not None
            assert rh_drying["equilibrium_state"] == expected_state

        # Jar at 63.96% with burp_needed=False stays elevated
        jar1_snap = orig_data.snapshot.curing_containers[0]
        coord.data = replace(
            orig_data,
            snapshot=replace(
                orig_data.snapshot,
                curing_containers=(
                    replace(jar1_snap, humidity_pct=63.96),
                    *orig_data.snapshot.curing_containers[1:],
                ),
            ),
            result=replace(orig_data.result, curing_burp_container_ids=()),
        )
        boundary_jar_res = build_curing_overview_response(
            hass, growbox="Dry Cure Widget Tent", language="en"
        )
        assert boundary_jar_res["containers"][0]["burp_needed"] is False
        assert boundary_jar_res["containers"][0]["rh_status"] == "elevated"

        # Unavailable canopy sensor
        coord.data = replace(
            orig_data,
            result=replace(orig_data.result, growbox_metrics=None),
        )
        unavail_drying = build_curing_overview_response(
            hass, growbox="Dry Cure Widget Tent", language="en"
        )["drying"]
        assert unavail_drying is not None
        assert unavail_drying["equilibrium_state"] == "unavailable"

        # Cold start (coord.data is None) falls back cleanly to live HA states + stored counters
        coord.data = None
        coord.stored_state.counters = replace(
            orig_counters, phase_started_at=None, drying_equilibrium_hours=23.96
        )
        cold_near = build_curing_overview_response(
            hass, growbox="Dry Cure Widget Tent", language="en"
        )
        _assert_curing_contract(cold_near, label="curing_overview_cold_near")
        assert cold_near["found"] is True
        assert cold_near["phase_day"] == 1
        assert cold_near["drying"] is not None
        assert cold_near["drying"]["equilibrium_ready"] is False
        assert cold_near["drying"]["equilibrium_hours"] == 23.9
        assert cold_near["drying"]["equilibrium_pct"] == 99.8

        coord.stored_state.counters = replace(orig_counters, drying_equilibrium_hours=12.0)
        cold_res = build_curing_overview_response(
            hass, growbox="Dry Cure Widget Tent", language="en"
        )
        assert cold_res["found"] is True
        assert cold_res["drying"] is not None
        assert cold_res["drying"]["equilibrium_hours"] == 12.0
        assert cold_res["containers"][0]["burp_needed"] is True
    finally:
        coord.stored_state.counters = orig_counters
        coord.data = orig_data

    # Non-drying phase (e.g., curing) hides the drying 60/60 equilibrium block
    coord.stored_state.active_phase = GrowthPhase.CURING
    try:
        curing_res = build_curing_overview_response(
            hass, growbox="Dry Cure Widget Tent", language="en"
        )
        _assert_curing_contract(curing_res, label="curing_overview_curing_phase")
        assert curing_res["drying"] is None
        assert len(curing_res["containers"]) == 3
    finally:
        coord.stored_state.active_phase = GrowthPhase.DRYING

    # Direct one-shot WS handler returns the same payload
    handler, schema = hass.data["websocket_api"][WS_TYPE_CURING_OVERVIEW]
    conn = FakeWsConnection()
    validated = schema(
        {
            "id": 88,
            "type": WS_TYPE_CURING_OVERVIEW,
            "growbox": "Dry Cure Widget Tent",
            "language": "en",
        }
    )
    handler(hass, conn, validated)
    assert conn.errors == []
    assert len(conn.results) == 1
    assert conn.results[0][0] == 88
    ws_curing: CuringOverviewPayload = conn.results[0][1]
    _assert_curing_contract(ws_curing, label="curing_overview_ws")
    assert ws_curing["found"] is True
    assert len(ws_curing["containers"]) == 3


async def test_curing_burp_journal_tracking_night_offset_and_schema_contract(
    hass: HomeAssistant,
) -> None:
    """Verify structured burp tracking via journal CRUD, night offset, sidebar toggle, & schema."""
    entry = await _setup_curing_widget_tent(hass)
    coord = entry.runtime_data.coordinator
    now_utc = dt_util.utcnow()

    # Empty affected_ids is a safe no-op
    _recompute_curing_last_burped(coord.stored_state, ())

    # Ensure current run started at least 2h ago so backdated timestamp edits stay inside run bounds
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=now_utc - timedelta(hours=2),
    )

    jar1_id = coord.curing_container_subentries[0].subentry_id
    j_entry, _, _ = await coord.async_add_journal_entry(
        text="Burped Jar 1 Top (65.5% RH)",
        category="note",
        curing_container_ids=[jar1_id],
    )
    assert jar1_id in coord.stored_state.curing_last_burped
    # Backdated burp note must not move curing_last_burped backward (monotonic advance)
    older_note_ts = (j_entry.timestamp_utc - timedelta(minutes=30)).isoformat()
    await coord.async_add_journal_entry(
        text="Earlier burp",
        category="note",
        timestamp=older_note_ts,
        curing_container_ids=[jar1_id],
    )
    assert coord.stored_state.curing_last_burped[jar1_id] == j_entry.timestamp_utc

    # Structured timestamp survives clearing current_run_journal (e.g. run rollover)
    coord.stored_state.current_run_journal.clear()
    rollover_res = build_curing_overview_response(
        hass, growbox="Dry Cure Widget Tent", language="en"
    )
    assert rollover_res["containers"][0]["last_burped_at"] == j_entry.timestamp_utc.isoformat()
    assert rollover_res["containers"][1]["last_burped_at"] is None

    # Re-add structured entry, backdate via update, then delete -> curing_last_burped clears
    j_entry2, _, _ = await coord.async_add_journal_entry(
        text="Burped Jar 1 Top again",
        category="note",
        curing_container_ids=[jar1_id],
    )
    older_ts = (j_entry2.timestamp_utc - timedelta(minutes=10)).isoformat()
    updated_entry, _ = await coord.async_update_journal_entry(
        entry_id=j_entry2.entry_id,
        timestamp=older_ts,
    )
    assert coord.stored_state.curing_last_burped[jar1_id] == updated_entry.timestamp_utc
    await coord.async_delete_journal_entry(entry_id=j_entry2.entry_id)
    assert jar1_id not in coord.stored_state.curing_last_burped

    # night_temp_offset_c shifts Drying temp_check (0/24 dark uses night_temp_c) and disabling
    # sidebar dashboard omits journal_path
    hass.config_entries.async_update_entry(
        entry,
        options={
            **entry.options,
            OPT_NIGHT_TEMP_OFFSET_C: 1.5,
            CONF_REGISTER_SIDEBAR_DASHBOARD: False,
        },
    )
    offset_res = build_curing_overview_response(hass, growbox="Dry Cure Widget Tent", language="en")
    assert offset_res["drying"] is not None
    assert offset_res["drying"]["temp_check"]["band"] == (19.5, 21.5)
    assert offset_res["journal_path"] is None

    # Full recursive schema contract conformance against CuringOverviewPayload
    _assert_curing_contract(offset_res, label="curing_overview_offset")
