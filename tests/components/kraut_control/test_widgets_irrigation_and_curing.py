"""Tests for Irrigation Overview and Drying & Curing Overview widgets and WS handlers."""

from __future__ import annotations

from datetime import datetime, time, timedelta
from typing import Any

from homeassistant.const import STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant
from homeassistant.util import dt as dt_util

from custom_components.kraut_control.coercion import days_since
from custom_components.kraut_control.const import (
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_PULSE_SECONDS,
    CONF_SUBSTRATE_TYPE,
    CONF_ZONE_NAME,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from custom_components.kraut_control.engine import (
    GrowthPhase,
)

from ._helpers import make_growbox_entry


async def test_irrigation_overview_widget_and_ws_handler(hass: HomeAssistant) -> None:
    """Cover irrigation_overview payload builder across modes, VWC bands, drift, lockouts, and WS."""
    from dataclasses import replace

    from custom_components.kraut_control.const import (
        CONF_EC_SENSOR,
        CONF_PH_SENSOR,
        CONF_SOIL_MOISTURE_SENSOR,
        CONF_WATER_TEMP_SENSOR,
    )
    from custom_components.kraut_control.coordinator.irrigation import IrrigationZoneRuntime
    from custom_components.kraut_control.engine import (
        IrrigationMode,
        IrrigationZonePersistentState,
        IrrigationZoneStatus,
        SubstrateType,
    )
    from custom_components.kraut_control.frontend import build_irrigation_overview_response
    from custom_components.kraut_control.frontend.const import WS_TYPE_IRRIGATION_OVERVIEW
    from custom_components.kraut_control.frontend.widgets.irrigation import (
        _status_severity,
    )

    # Not-found payload when no growboxes exist
    missing = build_irrigation_overview_response(hass, growbox="Ghost Tent", language="en")
    assert missing["found"] is False
    assert missing["zones"] == []

    # Pure severity classification edge cases
    assert _status_severity(IrrigationZoneStatus.LOCKED_LEAK) == "error"
    assert _status_severity(IrrigationZoneStatus.LEAK_SENSOR_UNAVAILABLE) == "warning"
    assert _status_severity(IrrigationZoneStatus.SENSOR_UNAVAILABLE) == "warning"
    assert _status_severity(IrrigationZoneStatus.PULSING) == "active"
    assert _status_severity(IrrigationZoneStatus.SOAKING) == "info"
    assert _status_severity(IrrigationZoneStatus.DARK_WINDOW_BLOCKED) == "info"
    assert _status_severity(IrrigationZoneStatus.STANDBY) == "info"
    assert _status_severity(IrrigationZoneStatus.IDLE) == "ok"

    # Seed sensors for 2 zones: Zone 1 (Coco VWC + EC/pH/Water temp), Zone 2 (Interval-only)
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

    # 1) Normal multi-zone response (EN & DE)
    res_en = build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")
    assert res_en["found"] is True
    assert len(res_en["zones"]) == 2
    z1, z2 = res_en["zones"]
    assert z1["name"] == "Coco Drip"
    assert z1["target_vwc_band"] == (35.0, 62.0)
    assert "vwc_status" not in z1
    assert z1["ec"]["status"] == "low"
    assert z1["ph"]["status"] == "high"
    assert z1["water_temp"]["status"] == "unavailable"
    assert z1["can_water_now"] is True
    assert z1["can_reset_lockout"] is False

    assert z2["name"] == "Soil Interval"
    assert z2["has_vwc_sensor"] is False
    assert "vwc_status" not in z2
    assert z2["mode_label"] == "Interval (12.5h)"
    assert z2["ec"] is None and z2["ph"] is None and z2["water_temp"] is None

    res_de = build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="de")
    assert res_de["zones"][0]["substrate_label"] == "Coco / Steinwolle"
    assert res_de["zones"][1]["mode_label"] == "Intervall (12,5 h)"
    assert res_de["operating_mode_entity_id"] is not None
    assert res_de["phase_entity_id"] is not None

    # 2) Active pulse (with & without next_transition_utc), soaking, lockout, and coord.data=None
    coord = entry.runtime_data.coordinator
    orig_data = coord.data
    z1_sid = coord.irrigation_zone_subentries[0].subentry_id
    rt1 = orig_data.irrigation_zones[z1_sid]
    now_utc = dt_util.utcnow()

    # Pulsing with explicit next_transition_utc + soaking with soak_until fallback
    pulsing_rt = IrrigationZoneRuntime(
        config=rt1.config,
        telemetry=rt1.telemetry,
        result=replace(
            rt1.result,
            status=IrrigationZoneStatus.PULSING,
            next_transition_utc=now_utc + timedelta(seconds=12),
            state=replace(rt1.result.state, pulse_started_at=now_utc, pulse_target_seconds=15.0),
        ),
    )
    coord.data = replace(
        orig_data, irrigation_zones={**orig_data.irrigation_zones, z1_sid: pulsing_rt}
    )
    pulsing_res = build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")
    assert pulsing_res["zones"][0]["is_pulsing"] is True
    assert pulsing_res["zones"][0]["pulse_ends_at_iso"] is not None
    assert pulsing_res["zones"][0]["can_water_now"] is False

    # Pulsing without next_transition_utc uses pulse_started_at + pulse_target_seconds
    pulsing_fallback = IrrigationZoneRuntime(
        config=rt1.config,
        telemetry=rt1.telemetry,
        result=replace(
            rt1.result,
            status=IrrigationZoneStatus.MANUAL_PULSE,
            next_transition_utc=None,
            state=replace(rt1.result.state, pulse_started_at=now_utc, pulse_target_seconds=15.0),
        ),
    )
    coord.data = replace(
        orig_data, irrigation_zones={**orig_data.irrigation_zones, z1_sid: pulsing_fallback}
    )
    assert (
        build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")["zones"][
            0
        ]["pulse_ends_at_iso"]
        is not None
    )

    # Soaking + last_completed_watering_at + lockout state
    soaking_rt = IrrigationZoneRuntime(
        config=rt1.config,
        telemetry=rt1.telemetry,
        result=replace(
            rt1.result,
            status=IrrigationZoneStatus.SOAKING,
            next_transition_utc=None,
            state=replace(
                rt1.result.state,
                soak_until=now_utc + timedelta(minutes=5),
                last_completed_watering_at=now_utc - timedelta(minutes=10),
                pulses_in_current_cycle=2,
            ),
        ),
    )
    coord.data = replace(
        orig_data, irrigation_zones={**orig_data.irrigation_zones, z1_sid: soaking_rt}
    )
    soak_z = build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")[
        "zones"
    ][0]
    assert soak_z["is_soaking"] is True
    assert soak_z["soak_until_iso"] is not None
    assert soak_z["last_watered_iso"] is not None
    assert soak_z["pulses_in_cycle"] == 2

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
    locked_z = build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="de")[
        "zones"
    ][0]
    assert locked_z["is_locked"] is True
    assert locked_z["can_reset_lockout"] is True
    assert locked_z["can_water_now"] is False
    assert locked_z["lockout_reason"] == "kein Bodenfeuchte-Anstieg nach Bewässerung"

    # Advisor localized formatting, budget-capped effective_pulse_seconds, and next_interval_at_iso
    z2_sid = coord.irrigation_zone_subentries[1].subentry_id
    rt2 = orig_data.irrigation_zones[z2_sid]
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
    assert (
        adv_en["zones"][0]["advisor_recommendation"] == "Irrigate for 5 s (dryback target reached)"
    )
    assert adv_de["zones"][0]["advisor_recommendation"] == "Für 5 s gießen (Dryback-Ziel erreicht)"
    assert adv_en["zones"][0]["effective_pulse_seconds"] == 5.0
    assert adv_en["zones"][0]["pulse_cap_reason"] == "budget"
    assert adv_en["zones"][0]["next_interval_at_iso"] is None
    assert adv_en["zones"][1]["advisor_recommendation"] == "Legacy custom recommendation"
    assert adv_en["zones"][1]["next_interval_at_iso"] is not None

    # Watchdog cap vs budget cap, zero daily_max_s, rounded drift boundary, active lockout condition,
    # and actuator unavailable/excluded honesty

    from custom_components.kraut_control.frontend.widgets.irrigation import (
        _compute_next_interval_iso,
    )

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
    assert cap_res["zones"][0]["effective_pulse_seconds"] == 30.0
    assert cap_res["zones"][0]["pulse_cap_reason"] == "watchdog"
    assert cap_res["zones"][0]["water_temp"]["value"] == 24.0
    assert cap_res["zones"][0]["water_temp"]["status"] == "ok"
    assert cap_res["zones"][0]["vwc_pct"] == 35.0
    assert cap_res["zones"][1]["effective_pulse_seconds"] == 0.0
    assert cap_res["zones"][1]["can_water_now"] is False

    # Tied budget & pulse watchdog boundary (remaining == pulse_seconds > watchdog vs remaining == effective)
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
        build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")["zones"][
            0
        ]["pulse_cap_reason"]
        == "budget"
    )
    # Exact tie where remaining_budget == min(pulse, watchdog) and watchdog == pulse (fallback budget branch)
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
        build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")["zones"][
            0
        ]["pulse_cap_reason"]
        == "budget"
    )

    # Live leak/empty-reservoir lockout blocks reset_lockout until condition clears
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
    assert (
        build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="en")["zones"][
            0
        ]["status_label"]
        == "Standby"
    )
    assert (
        build_irrigation_overview_response(hass, growbox="Irr Widget Tent", language="de")["zones"][
            0
        ]["status_label"]
        == "Standby"
    )

    # Actuator unavailable (including secondary composite watched_entity_ids) & excluded
    from custom_components.kraut_control.adapters import (
        SwitchActuatorAdapter,
        SwitchedPowerAdapter,
    )
    from custom_components.kraut_control.engine import ActuatorRole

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

    # _compute_next_interval_iso covers all photoperiod steering branches
    base_day = datetime(2026, 6, 15, 0, 0, tzinfo=dt_util.get_default_time_zone())
    cfg_day = replace(orig_data.snapshot.config, lights_on_time=time(6, 0))
    targets_12h = replace(orig_data.snapshot.targets, hours_on=12.0, lock_light_off=False)
    snap_12h = replace(
        orig_data, snapshot=replace(orig_data.snapshot, config=cfg_day, targets=targets_12h)
    )
    # 1) Candidate in daytime steering window (10:00) stays unchanged
    in_win_iso = _compute_next_interval_iso(
        now_utc=dt_util.as_utc(base_day.replace(hour=8)),
        last_watered_utc=dt_util.as_utc(base_day.replace(hour=9)),
        interval_hours=1.0,
        substrate=SubstrateType.STANDARD_SOIL,
        coord_data=snap_12h,
    )
    assert in_win_iso == dt_util.as_utc(base_day.replace(hour=10)).isoformat()
    # 2) Candidate during post-lights-on delay (06:10) shifts to 06:30
    ramp_iso = _compute_next_interval_iso(
        now_utc=dt_util.as_utc(base_day.replace(hour=5)),
        last_watered_utc=dt_util.as_utc(base_day.replace(hour=5, minute=10)),
        interval_hours=1.0,
        substrate=SubstrateType.STANDARD_SOIL,
        coord_data=snap_12h,
    )
    assert ramp_iso == dt_util.as_utc(base_day.replace(hour=6, minute=30)).isoformat()
    # 3) Candidate during pre-lights-off cutoff (17:00) shifts to next morning 06:30
    cutoff_iso = _compute_next_interval_iso(
        now_utc=dt_util.as_utc(base_day.replace(hour=15)),
        last_watered_utc=dt_util.as_utc(base_day.replace(hour=16)),
        interval_hours=1.0,
        substrate=SubstrateType.STANDARD_SOIL,
        coord_data=snap_12h,
    )
    assert (
        cutoff_iso
        == dt_util.as_utc((base_day + timedelta(days=1)).replace(hour=6, minute=30)).isoformat()
    )
    # 4) Candidate during dark period (22:00) shifts to next morning 06:30
    dark_iso = _compute_next_interval_iso(
        now_utc=dt_util.as_utc(base_day.replace(hour=20)),
        last_watered_utc=dt_util.as_utc(base_day.replace(hour=21)),
        interval_hours=1.0,
        substrate=SubstrateType.STANDARD_SOIL,
        coord_data=snap_12h,
    )
    assert (
        dark_iso
        == dt_util.as_utc((base_day + timedelta(days=1)).replace(hour=6, minute=30)).isoformat()
    )
    # 5) 24h continuous light returns unshifted candidate; 0h/lock_light_off & short day return None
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
        assert no_data_res["found"] is True
        assert no_data_res["zones"][0]["daily_runtime_s"] == 25.0
        assert no_data_res["zones"][0]["vwc_unavailable"] is True
        assert no_data_res["zones"][0]["status"] == "idle"

        coord.stored_state.active_phase = GrowthPhase.DRYING
        drying_cold = build_irrigation_overview_response(
            hass, growbox="Irr Widget Tent", language="en"
        )
        assert drying_cold["zones"][0]["status"] == "standby"
        assert drying_cold["zones"][0]["status_label"] == "Standby"
    finally:
        coord.stored_state.active_phase = orig_phase
        coord.data = orig_data

    # 3) Direct one-shot WS handler returns the same payload
    ws_handlers = hass.data["websocket_api"]
    handler, schema = ws_handlers[WS_TYPE_IRRIGATION_OVERVIEW]
    sent: list[tuple[int, dict[str, Any]]] = []

    class _Conn:
        def send_result(self, msg_id: int, payload: dict[str, Any]) -> None:
            sent.append((msg_id, payload))

    validated = schema(
        {
            "id": 77,
            "type": WS_TYPE_IRRIGATION_OVERVIEW,
            "growbox": "Irr Widget Tent",
            "language": "en",
        }
    )
    handler(hass, _Conn(), validated)
    assert len(sent) == 1
    assert sent[0][0] == 77
    assert sent[0][1]["found"] is True
    assert len(sent[0][1]["zones"]) == 2


async def test_curing_overview_widget_and_ws_handler(hass: HomeAssistant) -> None:
    """Verify drying 60/60 equilibrium states, multi-jar classification, cold start, and WS."""
    from dataclasses import replace

    from custom_components.kraut_control.const import (
        CONF_BURP_ALERT_RH_PCT,
        CONF_CONTAINER_HUMIDITY_SENSOR,
        CONF_CONTAINER_NAME,
        CONF_CONTAINER_TEMP_SENSOR,
        SUBENTRY_TYPE_CURING_CONTAINER,
    )
    from custom_components.kraut_control.engine import GrowthPhase
    from custom_components.kraut_control.frontend import build_curing_overview_response
    from custom_components.kraut_control.frontend.const import WS_TYPE_CURING_OVERVIEW
    from custom_components.kraut_control.frontend.widgets.curing import (
        _classify_climate_check,
        _classify_jar_rh_status,
    )

    # Pure helper branch coverage
    now_utc = dt_util.utcnow()
    assert days_since(None, now_utc) == 1
    assert (
        _classify_climate_check(value=None, low=18.0, high=20.0, unit="°C", entity_id=None)[
            "status"
        ]
        == "unavailable"
    )
    assert (
        _classify_climate_check(value=16.5, low=18.0, high=20.0, unit="°C", entity_id=None)[
            "status"
        ]
        == "low"
    )
    assert (
        _classify_climate_check(value=22.0, low=18.0, high=20.0, unit="°C", entity_id=None)[
            "status"
        ]
        == "high"
    )
    assert (
        _classify_climate_check(value=19.0, low=18.0, high=20.0, unit="°C", entity_id=None)[
            "status"
        ]
        == "ok"
    )
    # Rounded boundary parity: values rounding onto band edges stay "ok" instead of contradicting UI
    # Rounded boundary parity: values rounding onto band edges stay "ok" instead of contradicting UI
    assert _classify_climate_check(value=17.96, low=18.0, high=20.0, unit="°C", entity_id=None)[
        "status"
    ] == "ok"
    assert _classify_climate_check(value=20.04, low=18.0, high=20.0, unit="°C", entity_id=None)[
        "status"
    ] == "ok"
    assert _classify_climate_check(value=17.94, low=18.0, high=20.0, unit="°C", entity_id=None)[
        "status"
    ] == "low"
    assert (
        _classify_climate_check(value=17.96, low=18.0, high=20.0, unit="°C", entity_id=None)[
            "status"
        ]
        == "ok"
    )
    assert (
        _classify_climate_check(value=20.04, low=18.0, high=20.0, unit="°C", entity_id=None)[
            "status"
        ]
        == "ok"
    )
    assert (
        _classify_climate_check(value=17.94, low=18.0, high=20.0, unit="°C", entity_id=None)[
            "status"
        ]
        == "low"
    )
    assert (
        _classify_jar_rh_status(
            humidity_pct=None,
            target_low=58.0,
            target_high=62.0,
            burp_needed=False,
        )
        == "unavailable"
    )
    assert (
        _classify_jar_rh_status(
            humidity_pct=63.0,
            target_low=58.0,
            target_high=62.0,
            burp_needed=False,
        )
        == "elevated"
    )
    assert (
        _classify_jar_rh_status(
            humidity_pct=57.96,
            target_low=58.0,
            target_high=62.0,
            burp_needed=False,
        )
        == "in_band"
    )
    assert (
        _classify_jar_rh_status(
            humidity_pct=62.04,
            target_low=58.0,
            target_high=62.0,
            burp_needed=False,
        )
        == "in_band"
    )
    assert (
        _classify_jar_rh_status(
            humidity_pct=56.5,
            target_low=58.0,
            target_high=62.0,
            burp_needed=False,
        )
        == "dry"
    )
    assert (
        _classify_jar_rh_status(
            humidity_pct=54.96,
            target_low=58.0,
            target_high=62.0,
            burp_needed=False,
        )
        == "dry"
    )
    assert (
        _classify_jar_rh_status(
            humidity_pct=52.0,
            target_low=58.0,
            target_high=62.0,
            burp_needed=False,
        )
        == "too_dry"
    )

    # Not-found response
    missing = build_curing_overview_response(hass, growbox="Ghost Drying Tent", language="en")
    assert missing["found"] is False
    assert missing["containers"] == []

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

    # 1) Drying phase holding in 58-62% + 3 jars with burp_needed / in_band / too_dry
    coord = entry.runtime_data.coordinator
    burp_ts = dt_util.utcnow()
    coord.stored_state.curing_last_burped[coord.curing_container_subentries[0].subentry_id] = (
        burp_ts
    )
    res = build_curing_overview_response(hass, growbox="Dry Cure Widget Tent", language="en")
    assert res["found"] is True
    assert res["phase"] == "drying"
    assert res["burp_needed_count"] == 1
    assert str(res["journal_path"]).endswith("-journal")
    assert res["drying"] is not None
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

    # 2) Exercise remaining equilibrium states: ready, paused_intervention, reset_high_rh, waiting_rh, unavailable
    orig_data = coord.data

    coord.data = replace(
        orig_data,
        result=replace(
            orig_data.result,
            drying_equilibrium_reached=True,
            counters=replace(orig_data.result.counters, drying_equilibrium_hours=24.0),
        ),
    )
    ready_res = build_curing_overview_response(hass, growbox="Dry Cure Widget Tent", language="de")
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
    assert near_ready_res["drying"]["equilibrium_ready"] is False
    assert near_ready_res["drying"]["equilibrium_hours"] == 23.9
    assert near_ready_res["drying"]["equilibrium_pct"] == 99.8

    # Reset due to engine-canonical active moisture intervention
    coord.data = replace(
        orig_data,
        result=replace(orig_data.result, active_moisture_intervention=True),
    )
    paused_res = build_curing_overview_response(hass, growbox="Dry Cure Widget Tent", language="en")
    assert paused_res["drying"] is not None
    assert paused_res["drying"]["equilibrium_state"] == "paused_intervention"
    assert "active_moisture_intervention" not in paused_res["drying"]

    # Unrounded boundary accuracy: 54.96% stays waiting_rh, 57.96% holds inside aligned 55-62% band,
    # 64.04% triggers reset_high_rh; jar at 63.96% with burp_needed=False stays elevated.
    coord.data = replace(
        orig_data,
        result=replace(
            orig_data.result,
            growbox_metrics=replace(orig_data.result.growbox_metrics, relative_humidity_pct=54.96),
        ),
    )
    assert (
        build_curing_overview_response(hass, growbox="Dry Cure Widget Tent", language="en")[
            "drying"
        ]["equilibrium_state"]
        == "waiting_rh"
    )
    coord.data = replace(
        orig_data,
        result=replace(
            orig_data.result,
            growbox_metrics=replace(orig_data.result.growbox_metrics, relative_humidity_pct=57.96),
        ),
    )
    assert (
        build_curing_overview_response(hass, growbox="Dry Cure Widget Tent", language="en")[
            "drying"
        ]["equilibrium_state"]
        == "holding"
    )
    coord.data = replace(
        orig_data,
        result=replace(
            orig_data.result,
            growbox_metrics=replace(orig_data.result.growbox_metrics, relative_humidity_pct=64.04),
        ),
    )
    assert (
        build_curing_overview_response(hass, growbox="Dry Cure Widget Tent", language="en")[
            "drying"
        ]["equilibrium_state"]
        == "reset_high_rh"
    )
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

    # Reset above 64% RH (> eq_max + 2%)
    coord.data = replace(
        orig_data,
        result=replace(
            orig_data.result,
            growbox_metrics=replace(orig_data.result.growbox_metrics, relative_humidity_pct=67.0),
        ),
    )
    reset_res = build_curing_overview_response(hass, growbox="Dry Cure Widget Tent", language="en")
    assert reset_res["drying"]["equilibrium_state"] == "reset_high_rh"

    # Waiting for passive RH (< 55% or 62-64% holds without resetting)
    coord.data = replace(
        orig_data,
        result=replace(
            orig_data.result,
            growbox_metrics=replace(orig_data.result.growbox_metrics, relative_humidity_pct=53.5),
        ),
    )
    wait_res = build_curing_overview_response(hass, growbox="Dry Cure Widget Tent", language="en")
    assert wait_res["drying"]["equilibrium_state"] == "waiting_rh"

    # Unavailable canopy sensor
    coord.data = replace(
        orig_data,
        result=replace(orig_data.result, growbox_metrics=None),
    )
    unavail_res = build_curing_overview_response(
        hass, growbox="Dry Cure Widget Tent", language="en"
    )
    assert unavail_res["drying"]["equilibrium_state"] == "unavailable"

    # Cold start (coord.data is None) falls back cleanly to live HA states + stored counters
    coord.data = None
    coord.stored_state.counters = replace(
        coord.stored_state.counters, drying_equilibrium_hours=23.96
    )
    try:
        cold_near = build_curing_overview_response(
            hass, growbox="Dry Cure Widget Tent", language="en"
        )
        assert cold_near["found"] is True
        assert cold_near["drying"]["equilibrium_ready"] is False
        assert cold_near["drying"]["equilibrium_hours"] == 23.9
        assert cold_near["drying"]["equilibrium_pct"] == 99.8

        coord.stored_state.counters = replace(
            coord.stored_state.counters, drying_equilibrium_hours=12.0
        )
        cold_res = build_curing_overview_response(
            hass, growbox="Dry Cure Widget Tent", language="en"
        )
        assert cold_res["found"] is True
        assert cold_res["drying"]["equilibrium_hours"] == 12.0
        assert cold_res["containers"][0]["burp_needed"] is True
    finally:
        coord.data = orig_data

    # Non-drying phase (e.g., curing) hides the drying 60/60 equilibrium block
    coord.stored_state.active_phase = GrowthPhase.CURING
    try:
        curing_res = build_curing_overview_response(
            hass, growbox="Dry Cure Widget Tent", language="en"
        )
        assert curing_res["drying"] is None
        assert len(curing_res["containers"]) == 3
    finally:
        coord.stored_state.active_phase = GrowthPhase.DRYING

    # 3) Direct one-shot WS handler returns the same payload
    ws_handlers = hass.data["websocket_api"]
    handler, schema = ws_handlers[WS_TYPE_CURING_OVERVIEW]
    sent: list[tuple[int, dict[str, Any]]] = []

    class _CuringConn:
        def send_result(self, msg_id: int, payload: dict[str, Any]) -> None:
            sent.append((msg_id, payload))

    validated = schema(
        {
            "id": 88,
            "type": WS_TYPE_CURING_OVERVIEW,
            "growbox": "Dry Cure Widget Tent",
            "language": "en",
        }
    )
    handler(hass, _CuringConn(), validated)
    assert len(sent) == 1
    assert sent[0][0] == 88
    assert sent[0][1]["found"] is True
    assert len(sent[0][1]["containers"]) == 3

    # 4) Structured burp tracking via add/update/delete journal entry + run rollover + night_temp_offset
    # + disabled sidebar journal_path + schema contract conformance
    from custom_components.kraut_control.const import (
        CONF_REGISTER_SIDEBAR_DASHBOARD,
        OPT_NIGHT_TEMP_OFFSET_C,
    )
    from custom_components.kraut_control.frontend.schemas import (
        CuringContainerPayload,
        CuringDryingPayload,
        CuringOverviewPayload,
    )
    from custom_components.kraut_control.frontend.widgets.curing import _resolve_journal_path
    from custom_components.kraut_control.runs.journal_service import _recompute_curing_last_burped

    # Unknown entry_id falls back to root dashboard path -> _resolve_journal_path returns None
    assert _resolve_journal_path(hass, "nonexistent_entry_id") is None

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

    # Schema contract conformance: all returned keys must exist on CuringOverviewPayload TypedDicts
    assert set(offset_res.keys()) <= set(CuringOverviewPayload.__annotations__.keys())
    assert set(offset_res["drying"].keys()) <= set(CuringDryingPayload.__annotations__.keys())
    for jar_payload in offset_res["containers"]:
        assert set(jar_payload.keys()) <= set(CuringContainerPayload.__annotations__.keys())
