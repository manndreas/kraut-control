"""Tests for Growbox Overview, Run Overview, mold alerts, and snapshot preview widgets."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant import config_entries
from homeassistant.const import STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from custom_components.kraut_control.coercion import days_since
from custom_components.kraut_control.const import (
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_MAX_ROOM_RH_PCT,
    CONF_PULSE_SECONDS,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SUBSTRATE_TYPE,
    CONF_ZONE_NAME,
    DOMAIN,
    SECTION_IRRIGATION_SCHEDULE,
    SECTION_LUNG_ROOM_LIMITS,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine import (
    ActuatorRole,
    ActuatorStateSnapshot,
    EnergyCounters,
    GeneticsType,
    GrowthPhase,
)
from custom_components.kraut_control.identifiers import entity_unique_id

from ._helpers import FakeWsConnection, make_growbox_entry
from ._widget_test_helpers import setup_widget_tent as _setup_widget_tent


async def test_mold_alert_detail_and_layout_edge_branches(hass: HomeAssistant) -> None:
    """Cover mold alert detail attributes, lung-room status fallback, and fine-offset spans."""
    from dataclasses import replace

    from custom_components.kraut_control.binary_sensor import (
        LUNG_ROOM_MOLD_RISK_DESCRIPTION,
        KrautControlSubentryBinarySensor,
        _condensation_risk_attributes,
    )
    from custom_components.kraut_control.coordinator.formatting import format_mold_alert_detail
    from custom_components.kraut_control.frontend.dashboard.lung_rooms_view import (
        _build_lung_room_status_section,
    )
    from custom_components.kraut_control.frontend.dashboard.sections_climate import (
        _build_fine_offsets_section,
    )
    from custom_components.kraut_control.i18n import t_section

    # Combined RH + dew-point spread detail formatting (EN & DE)
    both_en = format_mold_alert_detail(
        lang="en",
        rh_pct=56.2,
        max_rh_pct=52.0,
        condensation_risk=True,
        dew_point_spread_c=1.8,
        min_dew_point_spread_c=2.5,
    )
    assert "56.2% RH > max 52%" in both_en
    assert "Dew-point spread 1.8 °C < 2.5 °C" in both_en
    assert (
        format_mold_alert_detail(
            lang="de",
            rh_pct=45.0,
            max_rh_pct=52.0,
            condensation_risk=False,
            dew_point_spread_c=6.0,
            min_dew_point_spread_c=2.5,
        )
        == ""
    )

    hass.states.async_set("sensor.s1_temp", "25.0")
    hass.states.async_set("sensor.s1_rh", "58.0")
    hass.states.async_set("sensor.s1_room_temp", "21.0")
    hass.states.async_set("sensor.s1_room_rh", "68.0")
    entry = make_growbox_entry(
        name="Step1 Tent",
        temp_sensors=("sensor.s1_temp",),
        humidity_sensors=("sensor.s1_rh",),
        initial_phase=GrowthPhase.LATE_FLOWER.value,
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Step1 Room",
                "unique_id": "step1_room",
                "data": {
                    CONF_ROOM_NAME: "Step1 Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.s1_room_temp"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.s1_room_rh"],
                },
            }
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    entity_reg = er.async_get(hass)
    lung_sub = coord.lung_room_subentry
    assert lung_sub is not None

    # Condensation & lung-room mold sensor attributes when metrics present vs None
    cond_attrs = _condensation_risk_attributes(coord)
    assert "detail" in cond_attrs and cond_attrs["relative_humidity_pct"] == 58.0

    lung_mold_sensor = KrautControlSubentryBinarySensor(
        coord, LUNG_ROOM_MOLD_RISK_DESCRIPTION, lung_sub
    )
    mold_attrs = lung_mold_sensor.extra_state_attributes
    assert mold_attrs is not None and "detail" in mold_attrs

    orig_data = coord.data
    coord.data = replace(
        orig_data,
        result=replace(orig_data.result, growbox_metrics=None, lung_room_metrics=None),
    )
    try:
        assert _condensation_risk_attributes(coord) == {}
        assert lung_mold_sensor.extra_state_attributes == {}
    finally:
        coord.data = orig_data

    # Lung room status section falls back cleanly to markdown when lung_room_status is disabled,
    # and omits alerts when lung_room_mold_risk is disabled.
    labels = t_section("en", "dashboard")
    mold_eid = entity_reg.async_get_entity_id(
        "binary_sensor",
        DOMAIN,
        entity_unique_id(entry.entry_id, "lung_room_mold_risk", subentry_id=lung_sub.subentry_id),
    )
    assert mold_eid is not None
    entity_reg.async_update_entity(mold_eid, disabled_by=er.RegistryEntryDisabler.USER)
    sec_no_mold = _build_lung_room_status_section(
        entity_reg,
        entry,
        lung_sub,
        room_title="Step1 Room",
        primary_tent_name="Step1 Tent",
        tent_names="Step1 Tent",
        multi_room=False,
        labels=labels,
    )
    status_card = next(
        c for c in sec_no_mold["cards"] if c.get("type") == "custom:kraut-control-status-card"
    )
    assert "alerts" not in status_card

    room_status_eid = entity_reg.async_get_entity_id(
        "sensor",
        DOMAIN,
        entity_unique_id(entry.entry_id, "lung_room_status", subentry_id=lung_sub.subentry_id),
    )
    assert room_status_eid is not None
    entity_reg.async_update_entity(room_status_eid, disabled_by=er.RegistryEntryDisabler.USER)
    sec_fallback = _build_lung_room_status_section(
        entity_reg,
        entry,
        lung_sub,
        room_title="Step1 Room",
        primary_tent_name="Step1 Tent",
        tent_names="Step1 Tent",
        multi_room=False,
        labels=labels,
    )
    assert any(c.get("type") == "markdown" for c in sec_fallback["cards"])

    # Fine Offsets section: column_span=2 without climate (3 x 8-col row), column_span=1, and <3 tiles
    climate_eid = entity_reg.async_get_entity_id(
        "climate", DOMAIN, entity_unique_id(entry.entry_id, "growbox_climate")
    )
    if climate_eid is not None:
        entity_reg.async_update_entity(climate_eid, disabled_by=er.RegistryEntryDisabler.USER)
    sec_no_climate = _build_fine_offsets_section(entity_reg, entry, labels=labels, column_span=2)
    assert sec_no_climate is not None and sec_no_climate["column_span"] == 2
    non_manual_tiles = [
        c
        for c in sec_no_climate["cards"]
        if c.get("type") == "tile"
        and not any(v.get("state") == "manual" for v in c.get("visibility", []))
    ]
    assert len(non_manual_tiles) == 3
    assert all(c["grid_options"]["columns"] == 8 for c in non_manual_tiles)
    manual_tiles = [
        c
        for c in sec_no_climate["cards"]
        if c.get("type") == "tile"
        and any(v.get("state") == "manual" for v in c.get("visibility", []))
    ]
    assert len(manual_tiles) >= 4

    vpd_off_eid = entity_reg.async_get_entity_id(
        "number", DOMAIN, entity_unique_id(entry.entry_id, "vpd_offset")
    )
    assert vpd_off_eid is not None
    entity_reg.async_update_entity(vpd_off_eid, disabled_by=er.RegistryEntryDisabler.USER)
    sec_span1 = _build_fine_offsets_section(entity_reg, entry, labels=labels, column_span=1)
    assert sec_span1 is not None and "column_span" not in sec_span1
    sec_span2 = _build_fine_offsets_section(entity_reg, entry, labels=labels, column_span=2)
    assert sec_span2 is not None and sec_span2["column_span"] == 2


@pytest.mark.parametrize(
    ("score", "expected"),
    [(90.0, "good"), (75.0, "warn"), (62.0, "poor")],
)
def test_run_overview_stability_level_classifier(score: float, expected: str) -> None:
    """Verify stability level thresholds across good/warn/poor bands."""
    from custom_components.kraut_control.coordinator.read_models import classify_stability_level

    assert days_since(None, dt_util.utcnow()) == 1
    assert classify_stability_level(score) == expected


@pytest.mark.parametrize(
    ("wear_pct", "expected"),
    [(40.0, "ok"), (85.0, "warning"), (97.0, "replace")],
)
def test_run_overview_akf_status_classifier(wear_pct: float, expected: str) -> None:
    """Verify AKF wear status thresholds across ok/warning/replace bands."""
    from custom_components.kraut_control.coordinator.read_models import _classify_akf_status

    assert _classify_akf_status(wear_pct) == expected


async def _setup_run_widget_tent(hass: HomeAssistant) -> Any:
    """Set up an autoflower run-overview growbox with seeded energy, AKF, and stability counters."""
    from dataclasses import replace

    from custom_components.kraut_control.const import (
        CONF_ELECTRICITY_PRICE_PER_KWH,
        CONF_POWER_SENSOR,
    )

    hass.states.async_set("sensor.run_w_t", "24.5")
    hass.states.async_set("sensor.run_w_h", "65.0")
    hass.states.async_set("fan.run_w_ex", "on", {"percentage": 45})
    hass.states.async_set("sensor.run_w_power", "310")

    entry = make_growbox_entry(
        name="Run Widget Tent",
        temp_sensors=("sensor.run_w_t",),
        humidity_sensors=("sensor.run_w_h",),
        exhaust_fan="fan.run_w_ex",
        carbon_filter_installed=True,
        genetics_type=GeneticsType.AUTOFLOWER.value,
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
        operating_mode="autopilot",
        options={
            CONF_POWER_SENSOR: "sensor.run_w_power",
            CONF_ELECTRICITY_PRICE_PER_KWH: 0.35,
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    now_utc = dt_util.utcnow()
    coord.stored_state.current_run_metadata = replace(
        coord.stored_state.current_run_metadata, run_name="Summer Auto #2"
    )
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=now_utc - timedelta(days=30),
        phase_started_at=now_utc - timedelta(days=10),
        energy=EnergyCounters(
            energy_kwh_current_run=95.5,
            lifetime_energy_kwh=240.0,
        ),
        carbon_filter_wear_hours=6800.0,
        stability_score_ema=88.5,
        run_stability_sum_hours=65000.0,
        run_stability_hours=720.0,
    )
    await coord.async_refresh()
    return entry


async def test_run_overview_energy_units_akf_wear_reset_and_ws_handler(
    hass: HomeAssistant,
) -> None:
    """Verify run overview energy/cost forecast, unit normalization, AKF reset service, and WS."""
    from dataclasses import replace

    from custom_components.kraut_control.const import (
        CONF_ELECTRICITY_PRICE_PER_KWH,
        CONF_POWER_SENSOR,
        EVENT_KRAUT_CONTROL_ACTIVITY,
        SERVICE_RESET_CARBON_FILTER_WEAR,
    )
    from custom_components.kraut_control.frontend import build_run_overview_response
    from custom_components.kraut_control.frontend.const import WS_TYPE_RUN_OVERVIEW

    missing = build_run_overview_response(hass, growbox="Ghost Run Tent", language="de")
    assert missing["found"] is False

    entry = await _setup_run_widget_tent(hass)
    coord = entry.runtime_data.coordinator

    res = build_run_overview_response(hass, growbox="Run Widget Tent", language="en")
    assert res["found"] is True
    assert res["run_name"] == "Summer Auto #2"
    assert res["genetics_type"] == "autoflower"
    assert res["run_day"] >= 30
    assert res["phase_day"] >= 10
    assert res["stability_run_avg_pct"] == 90.3
    assert res["energy"] is not None
    assert res["energy"]["live_power_w"] == 310.0
    assert res["energy"]["live_power_entity_id"] == "sensor.run_w_power"
    assert res["energy"]["live_power_unavailable"] is False
    assert res["energy"]["power_sensor_entity_ids"] == ["sensor.run_w_power"]
    assert res["energy"]["run_energy_kwh"] == 95.5
    assert res["energy"]["lifetime_energy_kwh"] == 240.0
    assert res["energy"]["warmup_complete"] is True
    assert res["energy"]["projected_cost"] is not None
    # 10d elapsed in Autoflower EARLY_FLOWER trims baseline 33d -> 23d
    assert res["energy"]["assumed_remaining_days"] == 23
    assert res["carbon_filter"] is not None
    assert res["carbon_filter"]["wear_hours"] == 6800.0
    assert res["carbon_filter"]["wear_pct"] == 85.0
    assert res["carbon_filter"]["status"] == "warning"
    assert res["carbon_filter"]["severity"] == "warning"
    assert res["devices_path"] == "/kraut-control/run_widget_tent-devices"
    assert res["settings_path"] == "/kraut-control/settings"
    assert res["journal_entry_count"] == 0
    assert res["journal_photo_count"] == 0
    assert res["carbon_filter"]["current_multiplier"] > 1.0
    # Disabled-by-default AKF sensor is omitted from clickable entity_id until enabled
    assert res["carbon_filter"]["entity_id"] is None

    # kW / mW unit normalization on CONF_POWER_SENSOR
    hass.states.async_set("sensor.run_w_power", "0.45", {"unit_of_measurement": "kW"})
    kw_res = build_run_overview_response(hass, growbox="Run Widget Tent", language="en")
    assert kw_res["energy"] is not None
    assert kw_res["energy"]["live_power_w"] == 450.0
    hass.states.async_set("sensor.run_w_power", "250000", {"unit_of_measurement": "mW"})
    mw_res = build_run_overview_response(hass, growbox="Run Widget Tent", language="en")
    assert mw_res["energy"] is not None
    assert mw_res["energy"]["live_power_w"] == 250.0
    hass.states.async_set("sensor.run_w_power", "310", {"unit_of_measurement": "W"})

    # Single offline power sensor reports honest unavailable status + clickable entity_id
    hass.states.async_set("sensor.run_w_power", STATE_UNAVAILABLE)
    unavail_res = build_run_overview_response(hass, growbox="Run Widget Tent", language="en")
    assert unavail_res["energy"] is not None
    assert unavail_res["energy"]["live_power_w"] is None
    assert unavail_res["energy"]["live_power_unavailable"] is True
    assert unavail_res["energy"]["live_power_entity_id"] == "sensor.run_w_power"
    hass.states.async_set("sensor.run_w_power", "310", {"unit_of_measurement": "W"})

    # run_cost uses unrounded energy_kwh_current_run * price (exact parity with RunCostSensor)
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        energy=replace(coord.stored_state.counters.energy, energy_kwh_current_run=1.014),
        carbon_filter_wear_hours=8800.0,
    )
    hass.config_entries.async_update_entry(
        entry,
        options={CONF_POWER_SENSOR: "sensor.run_w_power", CONF_ELECTRICITY_PRICE_PER_KWH: 3.0},
    )
    await hass.async_block_till_done()
    parity_res = build_run_overview_response(hass, growbox="Run Widget Tent", language="en")
    # 1.014 * 3.0 = 3.042 -> 3.04 (not pre-rounded 1.01 * 3.0 = 3.03)
    assert parity_res["energy"] is not None
    assert parity_res["energy"]["run_cost"] == 3.04
    # Overdue AKF wear_pct stays honest above 100% and escalates severity to error
    assert parity_res["carbon_filter"] is not None
    assert parity_res["carbon_filter"]["wear_pct"] == 110.0
    assert parity_res["carbon_filter"]["status"] == "replace"
    assert parity_res["carbon_filter"]["severity"] == "error"

    # Enabling AKF entity exposes clickable entity_id
    ent_reg = er.async_get(hass)
    akf_eid = "sensor.run_widget_tent_carbon_filter_weighted_wear"
    ent_reg.async_update_entity(akf_eid, disabled_by=None)
    enabled_akf_res = build_run_overview_response(hass, growbox="Run Widget Tent", language="en")
    assert enabled_akf_res["carbon_filter"] is not None
    assert enabled_akf_res["carbon_filter"]["entity_id"] == akf_eid

    # Service kraut_control.reset_carbon_filter_wear resets AKF counter to 0.0, persists, and logs
    akf_events: list[dict[str, Any]] = []
    unsub_ev = hass.bus.async_listen(
        EVENT_KRAUT_CONTROL_ACTIVITY, lambda ev: akf_events.append(dict(ev.data))
    )
    try:
        await hass.services.async_call(
            DOMAIN,
            SERVICE_RESET_CARBON_FILTER_WEAR,
            {"entity_id": "select.run_widget_tent_growth_phase"},
            blocking=True,
        )
        await hass.async_block_till_done()
    finally:
        unsub_ev()
    assert any(ev.get("kind") == "carbon_filter_replaced" for ev in akf_events)
    after_reset = build_run_overview_response(hass, growbox="Run Widget Tent", language="en")
    assert after_reset["carbon_filter"] is not None
    assert after_reset["carbon_filter"]["wear_hours"] == 0.0
    assert after_reset["carbon_filter"]["status"] == "ok"

    # Direct one-shot WS handler returns payload
    handler, schema = hass.data["websocket_api"][WS_TYPE_RUN_OVERVIEW]
    conn = FakeWsConnection()
    validated = schema(
        {
            "id": 91,
            "type": WS_TYPE_RUN_OVERVIEW,
            "growbox": "Run Widget Tent",
            "language": "en",
        }
    )
    handler(hass, conn, validated)
    assert len(conn.results) == 1
    assert conn.results[0][0] == 91
    assert conn.results[0][1]["found"] is True
    assert conn.results[0][1]["carbon_filter"]["wear_hours"] == 0.0


async def test_run_overview_live_power_dedup_offline_stability_bare_tent_and_cold_start(
    hass: HomeAssistant,
) -> None:
    """Verify multi-sensor live power summation/dedup, offline stability, bare tent, & cold start."""
    from dataclasses import replace

    from custom_components.kraut_control.const import CONF_ELECTRICITY_PRICE_PER_KWH
    from custom_components.kraut_control.engine.models import StabilityBreakdown
    from custom_components.kraut_control.frontend import build_run_overview_response
    from custom_components.kraut_control.frontend.widgets.run_overview import (
        _resolve_live_power,
    )
    from custom_components.kraut_control.persistence import RunMetadata

    entry = await _setup_run_widget_tent(hass)
    coord = entry.runtime_data.coordinator
    orig_data = coord.data

    # Multi-sensor live power sums CONF_POWER_SENSOR + separate actuator plugs & omits single entity_id
    act_ex_plug = ActuatorStateSnapshot(
        actuator_id="fan.run_w_ex",
        role=ActuatorRole.EXHAUST_FAN,
        is_on=False,
        power_w=35.0,
        power_sensor_id="sensor.exhaust_w",
    )
    coord.data = replace(
        orig_data,
        snapshot=replace(orig_data.snapshot, actuators=(act_ex_plug,)),
    )
    summed_res = build_run_overview_response(hass, growbox="Run Widget Tent", language="en")
    assert summed_res["energy"] is not None
    assert summed_res["energy"]["live_power_w"] == 345.0
    assert summed_res["energy"]["live_power_entity_id"] is None
    assert summed_res["energy"]["power_sensor_entity_ids"] == [
        "sensor.exhaust_w",
        "sensor.run_w_power",
    ]
    # Exhaust fan OFF suppresses active high-RH wear multiplier warning
    assert summed_res["carbon_filter"] is not None
    assert summed_res["carbon_filter"]["current_multiplier"] == 1.0

    # Exercise actuator power summation fallback (when CONF_POWER_SENSOR is absent) + limiting_factor
    hass.config_entries.async_update_entry(entry, options={CONF_ELECTRICITY_PRICE_PER_KWH: 0.35})
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator
    orig_data = coord.data
    act1 = ActuatorStateSnapshot(
        actuator_id="fan.run_w_ex",
        role=ActuatorRole.EXHAUST_FAN,
        is_on=True,
        power_w=42.0,
        power_sensor_id="sensor.shared_w",
    )
    act2 = ActuatorStateSnapshot(
        actuator_id="fan.dup_ex",
        role=ActuatorRole.CIRCULATION_FAN,
        is_on=True,
        power_w=42.0,
        power_sensor_id="sensor.shared_w",
    )
    act3 = ActuatorStateSnapshot(
        actuator_id="light.aux",
        role=ActuatorRole.GROW_LIGHT,
        is_on=True,
        power_w=None,
    )
    coord.data = replace(
        orig_data,
        snapshot=replace(orig_data.snapshot, actuators=(act1, act2, act3)),
        result=replace(
            orig_data.result,
            stability_breakdown=StabilityBreakdown(
                instant_score=72.0,
                temp_penalty=0.0,
                vpd_penalty=28.0,
                mold_penalty=0.0,
                limiting_factor="vpd",
            ),
        ),
    )
    dedup_res = build_run_overview_response(hass, growbox="Run Widget Tent", language="de")
    assert dedup_res["energy"] is not None
    assert dedup_res["energy"]["live_power_w"] == 42.0
    assert dedup_res["energy"]["live_power_entity_id"] == "sensor.shared_w"
    assert dedup_res["limiting_factor"] == "vpd"

    # Unavailable primary power sensor falls back cleanly without linking the offline entity
    hass.states.async_set("sensor.offline_w", STATE_UNAVAILABLE)
    live_w, live_eid, live_unavail, live_eids = _resolve_live_power(
        hass, coord=coord, power_sensor_eid="sensor.offline_w", data=coord.data
    )
    assert live_w == 42.0
    assert live_eid is None
    assert live_unavail is False
    assert live_eids == ["sensor.offline_w", "sensor.shared_w"]

    # Multiple offline power sensors report unavailable with clickable_eid = None
    act_offline = ActuatorStateSnapshot(
        actuator_id="fan.run_w_ex",
        role=ActuatorRole.EXHAUST_FAN,
        is_on=True,
        power_w=None,
        power_sensor_id="sensor.offline_2",
    )
    off_w, off_eid, off_unavail, _ = _resolve_live_power(
        hass,
        coord=coord,
        power_sensor_eid="sensor.offline_w",
        data=replace(orig_data, snapshot=replace(orig_data.snapshot, actuators=(act_offline,))),
    )
    assert off_w is None
    assert off_eid is None
    assert off_unavail is True

    # Offline climate sensors with zero stability history report None instead of fake 100.0%
    coord.data = replace(
        orig_data,
        result=replace(
            orig_data.result,
            counters=replace(orig_data.result.counters, run_stability_hours=0.0),
            stability_breakdown=StabilityBreakdown(
                instant_score=None,
                temp_penalty=0.0,
                vpd_penalty=0.0,
                mold_penalty=0.0,
                limiting_factor="sensor_unavailable",
            ),
        ),
    )
    offline_stab_res = build_run_overview_response(hass, growbox="Run Widget Tent", language="en")
    assert offline_stab_res["stability_current_pct"] is None
    assert offline_stab_res["stability_level"] == "poor"
    assert offline_stab_res["limiting_factor"] == "sensor_unavailable"

    # Minimal tent without power sensor or AKF omits both optional blocks cleanly
    bare_entry = make_growbox_entry(
        name="Bare Run Tent",
        temp_sensors=("sensor.run_w_t",),
        humidity_sensors=("sensor.run_w_h",),
        initial_phase=GrowthPhase.EARLY_VEG.value,
        operating_mode="autopilot",
        carbon_filter_installed=False,
    )
    bare_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(bare_entry.entry_id)
    await hass.async_block_till_done()
    bare_res = build_run_overview_response(hass, growbox="Bare Run Tent", language="en")
    assert bare_res["found"] is True
    assert bare_res["energy"] is None
    assert bare_res["carbon_filter"] is None
    assert _resolve_live_power(
        hass, coord=bare_entry.runtime_data.coordinator, power_sensor_eid=None, data=None
    ) == (None, None, False, [])

    # Metadata run_name resolution + cold start (coord.data is None)
    coord.stored_state.current_run_metadata = RunMetadata(run_name="Meta Haze #1")
    coord.data = None
    try:
        meta_res = build_run_overview_response(hass, growbox="Run Widget Tent", language="de")
        assert meta_res["run_name"] == "Meta Haze #1"
        assert meta_res["stability_current_pct"] is None
        assert meta_res["stability_level"] == "unknown"

        coord.stored_state.current_run_metadata = RunMetadata()
        cold_res = build_run_overview_response(hass, growbox="Run Widget Tent", language="de")
        assert cold_res["found"] is True
        assert cold_res["run_name"] is None
        assert cold_res["display_name"] == "Durchgang #1"
    finally:
        coord.data = orig_data


async def test_run_overview_live_clock_fresh_targets_and_role_dust_filter(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify live server_now_utc/harvest-slot clock, fresh targets, and role breakdown dust filter."""
    from dataclasses import replace

    from custom_components.kraut_control.const import (
        CONF_ELECTRICITY_PRICE_PER_KWH,
        CONF_LIGHTS_ON_TIME,
        CONF_POWER_SENSOR,
        HARVEST_SLOT_END_OF_DARK,
    )
    from custom_components.kraut_control.frontend import build_run_overview_response
    from custom_components.kraut_control.frontend.widgets.run_overview import (
        _build_role_energy_breakdown,
    )

    # Role breakdown drops sub-0.05% rounding dust while retaining >=0.1% slices
    roles = _build_role_energy_breakdown(
        (("grow_light", 200.0), ("exhaust_fan", 49.5), ("circulation_fan", 0.5), ("other", 0.01)),
        lang="en",
    )
    role_keys = [item["role"] for item in roles]
    assert role_keys == ["grow_light", "exhaust_fan", "circulation_fan"]
    assert "other" not in role_keys
    assert roles[-1]["pct"] == 0.2

    await hass.config.async_set_time_zone("UTC")
    base_utc = datetime(2026, 6, 16, 3, 30, tzinfo=UTC)
    freezer.move_to(base_utc)

    hass.states.async_set("sensor.rl_temp", "23.0")
    hass.states.async_set("sensor.rl_rh", "48.0")
    hass.states.async_set("sensor.rl_power", "220")
    entry = make_growbox_entry(
        name="Run Live Tent",
        temp_sensors=("sensor.rl_temp",),
        humidity_sensors=("sensor.rl_rh",),
        initial_phase=GrowthPhase.LATE_FLOWER.value,
        operating_mode="autopilot",
        options={
            CONF_LIGHTS_ON_TIME: "06:00",
            CONF_POWER_SENSOR: "sensor.rl_power",
            CONF_ELECTRICITY_PRICE_PER_KWH: 0.30,
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    coord.stored_state.current_run_metadata = replace(
        coord.stored_state.current_run_metadata,
        harvest_slot_preference=HARVEST_SLOT_END_OF_DARK,
    )
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        run_started_at=base_utc - timedelta(days=50),
        phase_started_at=base_utc - timedelta(days=10),
        energy=EnergyCounters(
            energy_kwh_current_run=100.0,
            lifetime_energy_kwh=100.0,
            role_energy_kwh=(("grow_light", 99.98), ("other", 0.02)),
        ),
    )
    await coord.async_refresh()

    # Before 04:00 UTC (2h before 06:00 lights-on): slot is not open yet
    before = build_run_overview_response(hass, growbox="Run Live Tent", language="en")
    assert before["harvest_readiness"] is not None
    assert before["harvest_readiness"]["slot_open_now"] is False
    assert before["energy"] is not None
    assert [r["role"] for r in before["energy"].get("role_breakdown", [])] == ["grow_light"]

    # Advance live wall clock into 04:30 UTC WITHOUT running a coordinator tick:
    # server_now_utc and harvest_readiness.slot_open_now must reflect live dt_util.utcnow().
    live_slot_utc = datetime(2026, 6, 16, 4, 30, tzinfo=UTC)
    freezer.move_to(live_slot_utc)
    live_res = build_run_overview_response(hass, growbox="Run Live Tent", language="en")
    assert live_res["server_now_utc"] == live_slot_utc.isoformat()
    assert live_res["harvest_readiness"] is not None
    assert live_res["harvest_readiness"]["slot_open_now"] is True

    # Cold-start (coord.data is None) still resolves live targets cleanly for energy + harvest
    orig_data = coord.data
    coord.data = None
    try:
        cold = build_run_overview_response(hass, growbox="Run Live Tent", language="en")
        assert cold["found"] is True
        assert cold["energy"] is not None
        assert cold["energy"]["projected_cost"] is not None
        assert cold["harvest_readiness"] is not None
        assert cold["harvest_readiness"]["slot_open_now"] is True
    finally:
        coord.data = orig_data


@pytest.mark.parametrize(
    ("value", "unavailable", "band", "hard_max", "expected"),
    [
        (None, False, (20.0, 26.0), None, "unavailable"),
        (22.0, True, (20.0, 26.0), None, "unavailable"),
        (18.0, False, (20.0, 26.0), None, "below"),
        (28.0, False, (20.0, 26.0), None, "above"),
        (23.0, False, (20.0, 26.0), None, "in_range"),
        (65.0, False, (40.0, 50.0), 55.0, "above_ceiling"),
        (0.8, False, None, None, "neutral"),
    ],
)
def test_overview_metric_classifier(
    value: float | None,
    unavailable: bool,
    band: tuple[float, float] | None,
    hard_max: float | None,
    expected: str,
) -> None:
    """Verify pure overview metric band/ceiling/availability classifier."""
    from custom_components.kraut_control.frontend.widgets.overview import (
        _classify_overview_metric,
    )

    assert (
        _classify_overview_metric(
            value=value, unavailable=unavailable, band=band, hard_max=hard_max
        )
        == expected
    )


async def _setup_overview_widget_tent(hass: HomeAssistant, freezer: FrozenDateTimeFactory) -> Any:
    """Set up a lit growbox with camera, lung room, irrigation zone, and curing jar."""
    from custom_components.kraut_control.const import (
        CONF_BURP_ALERT_RH_PCT,
        CONF_CONTAINER_HUMIDITY_SENSOR,
        CONF_CONTAINER_NAME,
        CONF_DAILY_MAX_SECONDS,
        CONF_TENT_CAMERAS,
        SUBENTRY_TYPE_CURING_CONTAINER,
    )

    freezer.move_to(datetime(2026, 6, 15, 12, 0, tzinfo=dt_util.get_default_time_zone()))

    hass.states.async_set("sensor.ov_t", "25.4")
    hass.states.async_set("sensor.ov_h", "58.0")
    hass.states.async_set("sensor.ov_room_t", "20.5")
    hass.states.async_set("sensor.ov_room_h", "68.0")
    hass.states.async_set(
        "light.ov_lamp", "on", {"brightness": 204, "supported_color_modes": ["brightness"]}
    )
    hass.states.async_set("fan.ov_ex", "on", {"percentage": 45})
    hass.states.async_set("switch.ov_pump", "off")
    hass.states.async_set("switch.ov_pump_2", "off")
    hass.states.async_set("sensor.ov_jar_rh", "66.5")
    hass.states.async_set("sensor.ov_jar_rh_2", "65.1")
    hass.states.async_set(
        "camera.ov_cam", "idle", {"entity_picture": "/api/camera_proxy/camera.ov_cam?token=abc"}
    )

    entry = make_growbox_entry(
        name="Overview Tent",
        temp_sensors=("sensor.ov_t",),
        humidity_sensors=("sensor.ov_h",),
        grow_light="light.ov_lamp",
        exhaust_fan="fan.ov_ex",
        initial_phase=GrowthPhase.LATE_FLOWER.value,
        operating_mode="autopilot",
        options={CONF_TENT_CAMERAS: [{"entity_id": "camera.ov_cam"}]},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    lr_flow = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(lr_flow["flow_id"]),
        {
            CONF_ROOM_NAME: "Grow Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.ov_room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.ov_room_h"],
            SECTION_LUNG_ROOM_LIMITS: {CONF_MAX_ROOM_RH_PCT: 62.0},
        },
    )
    iz_flow = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(iz_flow["flow_id"]),
        {
            CONF_ZONE_NAME: "Coco Drip",
            CONF_IRRIGATION_ACTUATOR: "switch.ov_pump",
            CONF_SUBSTRATE_TYPE: "coco_rockwool",
            CONF_IRRIGATION_MODE: "interval",
            SECTION_IRRIGATION_SCHEDULE: {
                CONF_INTERVAL_HOURS: 24,
                CONF_PULSE_SECONDS: 10,
                CONF_MAX_PULSE_WATCHDOG_SECONDS: 45,
                CONF_DAILY_MAX_SECONDS: 120,
            },
        },
    )
    jar_flow = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(jar_flow["flow_id"]),
        {
            CONF_CONTAINER_NAME: "Jar Alpha",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.ov_jar_rh",
            CONF_BURP_ALERT_RH_PCT: 64.0,
        },
    )
    await hass.async_block_till_done()
    return entry


async def test_growbox_overview_alerts_kpis_timers_and_ws(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify overview alerts, KPIs, locale formatting, active timers, and one-shot WS handler."""
    from dataclasses import replace

    from custom_components.kraut_control.engine import IrrigationZoneStatus
    from custom_components.kraut_control.engine.models import SafetyEvent
    from custom_components.kraut_control.frontend import build_growbox_overview_response
    from custom_components.kraut_control.frontend.const import WS_TYPE_GROWBOX_OVERVIEW

    missing = build_growbox_overview_response(hass, growbox="No Such Tent", language="de")
    assert missing["found"] is False
    assert "No Such Tent" in missing["empty_message"]

    entry = await _setup_overview_widget_tent(hass, freezer)
    coord = entry.runtime_data.coordinator
    now_utc = dt_util.utcnow()

    # Inject all alert types + active timers + excluded actuators to exercise full payload
    orig_data = coord.data
    coord.stored_state.maintenance_pause_until = now_utc + timedelta(minutes=20)
    coord.stored_state.inspection_light_until = now_utc + timedelta(minutes=8)

    irr_sid = coord.irrigation_zone_subentries[0].subentry_id
    orig_irr_rt = orig_data.irrigation_zones[irr_sid]
    locked_irr_rt = replace(
        orig_irr_rt,
        result=replace(
            orig_irr_rt.result,
            state=replace(
                orig_irr_rt.result.state,
                locked_status=IrrigationZoneStatus.LOCKED_LEAK,
            ),
        ),
    )
    held_act = ActuatorStateSnapshot(
        actuator_id="fan.ov_ex",
        role=ActuatorRole.EXHAUST_FAN,
        is_on=True,
        excluded=True,
        manual_hold_until=now_utc + timedelta(minutes=12),
    )
    coord.data = replace(
        orig_data,
        in_startup_grace=False,
        sensor_degraded=True,
        device_fault_reasons=("fan_no_power",),
        room_manual_holds={"fan.room_aux": now_utc + timedelta(minutes=25)},
        room_exclusions=frozenset({"fan.room_aux"}),
        irrigation_zones={**orig_data.irrigation_zones, irr_sid: locked_irr_rt},
        snapshot=replace(orig_data.snapshot, actuators=(held_act,)),
        result=replace(
            orig_data.result,
            counters=replace(orig_data.result.counters, carbon_filter_wear_hours=7700.0),
            safety_events=(
                SafetyEvent(
                    code="flowering_dark_period_door_open",
                    priority=orig_data.result.active_priority,
                    message_key="flowering_dark_period_door_open",
                ),
            ),
        ),
    )

    try:
        res = build_growbox_overview_response(hass, growbox="Overview Tent", language="en")
        assert res["found"] is True
        assert res["growbox"] == "Overview Tent"
        assert res["navigation_path"] == "/kraut-control/overview_tent"
        assert res["operating_mode"] == "autopilot"
        assert res["camera_entity_id"] == "camera.ov_cam"
        assert res["metrics"]["rh"]["status"] == "above_ceiling"
        assert res["light"] is not None
        assert res["light"]["is_on"] is True
        assert res["light"]["scheduled_is_on"] is True
        assert res["light"]["is_dimmable"] is True
        assert res["light"]["level_pct"] == 80.0
        assert res["drying"] is None
        assert res["curing"] is not None
        assert res["curing"]["container_count"] == 1
        assert res["curing"]["burp_needed_count"] == 1
        assert res["curing"]["min_rh_pct"] == 66.5
        assert res["curing"]["max_rh_pct"] == 66.5
        assert res["curing"]["entity_id"] is not None
        assert res["is_dark_period"] is False
        assert res["dark_period_light_leak_guard"] is True

        alert_by_kind = {a["kind"]: a for a in res["alerts"]}
        for expected_kind in (
            "dark_period_light_leak",
            "device_fault",
            "condensation_risk",
            "lung_room_mold_risk",
            "irrigation_lockout",
            "sensor_degraded",
            "curing_burp_needed",
            "carbon_filter_replace",
        ):
            assert expected_kind in alert_by_kind
        # Absolute dashboard paths so standalone cards work outside /kraut-control
        assert (
            alert_by_kind["lung_room_mold_risk"]["navigation_path"] == "/kraut-control/lung-rooms"
        )
        assert (
            alert_by_kind["irrigation_lockout"]["navigation_path"] == "/kraut-control/overview_tent"
        )
        assert (
            alert_by_kind["curing_burp_needed"]["navigation_path"] == "/kraut-control/overview_tent"
        )
        assert (
            alert_by_kind["carbon_filter_replace"]["navigation_path"]
            == "/kraut-control/overview_tent-journal"
        )
        assert (
            alert_by_kind["device_fault"]["navigation_path"]
            == "/kraut-control/overview_tent-devices"
        )
        assert (
            alert_by_kind["sensor_degraded"]["navigation_path"]
            == "/kraut-control/overview_tent-devices"
        )
        assert res["devices_path"] == "/kraut-control/overview_tent-devices"
        assert res["journal_path"] == "/kraut-control/overview_tent-journal"
        assert res["settings_path"] == "/kraut-control/settings"
        assert alert_by_kind["carbon_filter_replace"]["severity"] == "warning"
        assert "7,700 / 8,000 h" in alert_by_kind["carbon_filter_replace"]["detail"]

        # German alert details format decimals with comma & consistent % rF suffix
        res_de = build_growbox_overview_response(hass, growbox="Overview Tent", language="de")
        de_alerts = {a["kind"]: a for a in res_de["alerts"]}
        assert "58,0\u00a0% rF" in de_alerts["condensation_risk"]["detail"]
        assert "66,5\u00a0% rF" in de_alerts["curing_burp_needed"]["detail"]
        assert "7.700 / 8.000\u00a0Std. (96\u00a0%)" in de_alerts["carbon_filter_replace"]["detail"]

        # Errors always sort ahead of warnings
        severities = [a["severity"] for a in res["alerts"]]
        assert severities.index("warning") > max(
            i for i, sev in enumerate(severities) if sev == "error"
        )
        # Timers, manual_override_names, and excluded actuators surfaced cleanly
        timer_kinds = {t["kind"] for t in res["status"]["timers"]}
        assert timer_kinds == {"maintenance_pause", "manual_hold", "inspection_light"}
        assert len(res["status"]["manual_override_names"]) == 2
        assert res["status"]["excluded_actuators_count"] == 2
    finally:
        coord.data = orig_data
        coord.stored_state.maintenance_pause_until = None
        coord.stored_state.inspection_light_until = None

    # Direct one-shot WS handler returns payload
    handler, schema = hass.data["websocket_api"][WS_TYPE_GROWBOX_OVERVIEW]
    conn = FakeWsConnection()
    validated = schema(
        {
            "id": 92,
            "type": WS_TYPE_GROWBOX_OVERVIEW,
            "growbox": "Overview Tent",
            "language": "en",
        }
    )
    handler(hass, conn, validated)
    assert len(conn.results) == 1
    assert conn.results[0][0] == 92
    assert conn.results[0][1]["found"] is True
    assert conn.results[0][1]["growbox"] == "Overview Tent"


async def test_growbox_overview_irrigation_warnings_dark_leak_and_missing_light(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify single-zone irrigation warnings, dark-period light leak, RH boundary, & missing lamp."""
    from dataclasses import replace

    from custom_components.kraut_control.engine.models import SafetyEvent
    from custom_components.kraut_control.frontend import build_growbox_overview_response

    entry = await _setup_overview_widget_tent(hass, freezer)
    coord = entry.runtime_data.coordinator
    orig_data = coord.data
    irr_sid = coord.irrigation_zone_subentries[0].subentry_id
    orig_irr_rt = orig_data.irrigation_zones[irr_sid]

    try:
        # Single-zone leak_sensor_unavailable & reservoir_nutrient_drift surface warning alerts
        unavail_leak_rt = replace(
            orig_irr_rt,
            telemetry=replace(orig_irr_rt.telemetry, leak_sensor_unavailable=True, ec_ms_cm=2.9),
            result=replace(
                orig_irr_rt.result,
                nutrient_drift_detected=True,
                state=replace(orig_irr_rt.result.state, locked_status=None),
            ),
        )
        coord.data = replace(
            orig_data,
            irrigation_zones={**orig_data.irrigation_zones, irr_sid: unavail_leak_rt},
        )
        leak_res = build_growbox_overview_response(hass, growbox="Overview Tent", language="en")
        leak_alerts = [a for a in leak_res["alerts"] if a["kind"] == "leak_sensor_unavailable"]
        assert len(leak_alerts) == 1
        assert "Coco Drip" in leak_alerts[0]["title"]
        assert leak_alerts[0]["navigation_path"] == "/kraut-control/overview_tent"
        drift_alerts = [a for a in leak_res["alerts"] if a["kind"] == "reservoir_nutrient_drift"]
        assert len(drift_alerts) == 1
        assert "Coco Drip" in drift_alerts[0]["title"]
        assert drift_alerts[0]["navigation_path"] == "/kraut-control/overview_tent"

        # Engine flags a lamp ON during guarded flowering dark period (single source with binary_sensor)
        freezer.move_to(datetime(2026, 6, 15, 2, 0, tzinfo=dt_util.get_default_time_zone()))
        dark_now = dt_util.utcnow()
        coord.stored_state.inspection_light_until = dark_now + timedelta(minutes=10)
        no_event_data = replace(
            orig_data,
            snapshot=replace(orig_data.snapshot, now_utc=dark_now),
            result=replace(orig_data.result, safety_events=()),
        )
        coord.data = no_event_data
        quiet_res = build_growbox_overview_response(hass, growbox="Overview Tent", language="en")
        assert all(a["kind"] != "dark_period_light_leak" for a in quiet_res["alerts"])
        coord.data = replace(
            no_event_data,
            result=replace(
                no_event_data.result,
                safety_events=(
                    SafetyEvent(
                        code="flowering_dark_period_light_on",
                        priority=orig_data.result.active_priority,
                        message_key="grow_light_on_during_flowering_dark_period",
                    ),
                ),
            ),
        )
        dark_leak_res = build_growbox_overview_response(
            hass, growbox="Overview Tent", language="en"
        )
        assert dark_leak_res["is_dark_period"] is True
        dark_leaks = [a for a in dark_leak_res["alerts"] if a["kind"] == "dark_period_light_leak"]
        assert len(dark_leaks) == 1
        assert "Lamp is on" in dark_leaks[0]["detail"]
        assert dark_leaks[0]["entity_id"] is not None
        assert all(t["kind"] != "inspection_light" for t in dark_leak_res["status"]["timers"])

        # Fractional RH boundary keeps alert and rh.status="above_ceiling" in sync
        frac_targets = replace(orig_data.snapshot.targets, effective_max_rh_pct=52.5)
        frac_metrics = replace(
            orig_data.result.growbox_metrics,
            relative_humidity_pct=52.54,
            condensation_risk=True,
            leaf_dew_point_spread_c=1.2,
        )
        coord.data = replace(
            orig_data,
            snapshot=replace(
                orig_data.snapshot,
                now_utc=dark_now,
                targets=frac_targets,
                growbox=replace(orig_data.snapshot.growbox, relative_humidity_pct=52.54),
            ),
            result=replace(orig_data.result, growbox_metrics=frac_metrics, safety_events=()),
        )
        frac_res = build_growbox_overview_response(hass, growbox="Overview Tent", language="de")
        assert frac_res["metrics"]["rh"]["status"] == "above_ceiling"
        cond_alert = next(a for a in frac_res["alerts"] if a["kind"] == "condensation_risk")
        assert "52,5\u00a0%" in cond_alert["detail"]
        assert "Taupunkt-Abstand" in cond_alert["detail"]

        # Missing light adapter reports unavailable=True & is_on=False (never substitutes schedule)
        saved_adapters = dict(coord.adapters)
        coord.adapters.pop("light.ov_lamp", None)
        try:
            no_adapter_res = build_growbox_overview_response(
                hass, growbox="Overview Tent", language="en"
            )
            assert no_adapter_res["light"] is not None
            assert no_adapter_res["light"]["unavailable"] is True
            assert no_adapter_res["light"]["is_on"] is False
        finally:
            coord.adapters.update(saved_adapters)
    finally:
        coord.data = orig_data
        coord.stored_state.inspection_light_until = None


async def test_growbox_overview_multi_zone_grouping_drying_curing_sidebar_and_cold_start(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify multi-zone/jar grouping, drying/curing phases, sidebar toggle, & cold start."""
    from dataclasses import replace

    from custom_components.kraut_control.const import (
        CONF_BURP_ALERT_RH_PCT,
        CONF_CONTAINER_HUMIDITY_SENSOR,
        CONF_CONTAINER_NAME,
        CONF_DAILY_MAX_SECONDS,
        CONF_REGISTER_SIDEBAR_DASHBOARD,
        SUBENTRY_TYPE_CURING_CONTAINER,
    )
    from custom_components.kraut_control.engine import ControllerStatus
    from custom_components.kraut_control.frontend import build_growbox_overview_response

    entry = await _setup_overview_widget_tent(hass, freezer)

    # Add a second irrigation zone & second curing jar for multi-zone/multi-jar alert grouping
    iz2_flow = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(iz2_flow["flow_id"]),
        {
            CONF_ZONE_NAME: "Soil Drip",
            CONF_IRRIGATION_ACTUATOR: "switch.ov_pump_2",
            CONF_SUBSTRATE_TYPE: "coco_rockwool",
            CONF_IRRIGATION_MODE: "interval",
            SECTION_IRRIGATION_SCHEDULE: {
                CONF_INTERVAL_HOURS: 24,
                CONF_PULSE_SECONDS: 10,
                CONF_MAX_PULSE_WATCHDOG_SECONDS: 45,
                CONF_DAILY_MAX_SECONDS: 120,
            },
        },
    )
    jar2_flow = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(jar2_flow["flow_id"]),
        {
            CONF_CONTAINER_NAME: "Jar Beta",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.ov_jar_rh_2",
            CONF_BURP_ALERT_RH_PCT: 64.0,
        },
    )
    await hass.async_block_till_done()

    # Subentry additions reload the entry and replace its coordinator instance.
    coord = entry.runtime_data.coordinator
    multi_orig = coord.data
    multi_irr_zones = {
        sid: replace(
            rt,
            telemetry=replace(rt.telemetry, leak_sensor_unavailable=True, ph=7.4),
            result=replace(
                rt.result,
                nutrient_drift_detected=True,
                state=replace(rt.result.state, locked_status=None),
            ),
        )
        for sid, rt in multi_orig.irrigation_zones.items()
    }
    coord.data = replace(multi_orig, irrigation_zones=multi_irr_zones)
    try:
        grouped_de = build_growbox_overview_response(hass, growbox="Overview Tent", language="de")
        burp_alerts = [a for a in grouped_de["alerts"] if a["kind"] == "curing_burp_needed"]
        assert len(burp_alerts) == 1
        assert "2 Gläser" in burp_alerts[0]["title"]
        assert "66,5\u00a0%" in burp_alerts[0]["detail"]
        assert "65,1\u00a0%" in burp_alerts[0]["detail"]
        multi_leak = [a for a in grouped_de["alerts"] if a["kind"] == "leak_sensor_unavailable"]
        assert len(multi_leak) == 1
        assert "Coco Drip" in multi_leak[0]["detail"]
        assert "Soil Drip" in multi_leak[0]["detail"]
        multi_drift = [a for a in grouped_de["alerts"] if a["kind"] == "reservoir_nutrient_drift"]
        assert len(multi_drift) == 1
        assert "Coco Drip" in multi_drift[0]["detail"]
        assert "Soil Drip" in multi_drift[0]["detail"]
        assert grouped_de["curing"] is not None
        assert grouped_de["curing"]["container_count"] == 2
        assert grouped_de["curing"]["min_rh_pct"] == 65.1
        assert grouped_de["curing"]["max_rh_pct"] == 66.5
    finally:
        coord.data = multi_orig

    # Dedicated drying tent (no grow light, drying equilibrium summary, reserved slug collision)
    hass.states.async_set("sensor.dry_ov_t", "18.5")
    hass.states.async_set("sensor.dry_ov_h", "59.0")
    dry_entry = make_growbox_entry(
        name="Overview",
        temp_sensors=("sensor.dry_ov_t",),
        humidity_sensors=("sensor.dry_ov_h",),
        initial_phase=GrowthPhase.DRYING.value,
        operating_mode="autopilot",
    )
    dry_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(dry_entry.entry_id)
    await hass.async_block_till_done()

    dry_res = build_growbox_overview_response(hass, growbox="Overview", language="de")
    assert dry_res["found"] is True
    assert dry_res["navigation_path"] is not None
    assert dry_res["navigation_path"].startswith("/kraut-control/overview-")
    assert dry_res["light"] is None
    assert dry_res["drying"] is not None
    assert dry_res["drying"]["equilibrium_target_hours"] == 24.0
    assert dry_res["drying"]["entity_id"] is not None
    assert dry_res["curing"] is None
    assert dry_res["metrics"]["vpd"]["target_band"] is not None

    # Curing phase omits drying equilibrium and treats Leaf VPD as neutral (no target band)
    await dry_entry.runtime_data.coordinator.async_select_phase_option("curing")
    await hass.async_block_till_done()
    cure_res = build_growbox_overview_response(hass, growbox="Overview", language="de")
    assert cure_res["drying"] is None
    assert cure_res["metrics"]["vpd"]["target_band"] is None
    assert cure_res["metrics"]["vpd"]["status"] == "neutral"

    # Unavailable canopy sensors surface honest unavailable status & suppress stale green stability
    hass.states.async_set("sensor.overview_tent_canopy_temperature", STATE_UNAVAILABLE)
    hass.states.async_set("sensor.overview_tent_canopy_humidity", STATE_UNAVAILABLE)
    unavail_res = build_growbox_overview_response(hass, growbox="Overview Tent", language="en")
    assert unavail_res["metrics"]["temp"]["status"] == "unavailable"
    assert unavail_res["metrics"]["temp"]["value"] is None
    assert unavail_res["stability_current_pct"] is None
    assert unavail_res["stability_level"] is None

    # Disabling built-in sidebar dashboard on all entries omits /kraut-control navigation paths
    orig_opts_1 = dict(entry.options)
    orig_opts_2 = dict(dry_entry.options)
    hass.config_entries.async_update_entry(
        entry, options={**orig_opts_1, CONF_REGISTER_SIDEBAR_DASHBOARD: False}
    )
    hass.config_entries.async_update_entry(
        dry_entry, options={**orig_opts_2, CONF_REGISTER_SIDEBAR_DASHBOARD: False}
    )
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator
    no_sidebar_res = build_growbox_overview_response(hass, growbox="Overview Tent", language="en")
    assert no_sidebar_res["navigation_path"] is None
    assert all("navigation_path" not in a for a in no_sidebar_res["alerts"])
    hass.config_entries.async_update_entry(entry, options=orig_opts_1)
    hass.config_entries.async_update_entry(dry_entry, options=orig_opts_2)
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator

    # Cold start (coord.data is None) falls back safely to standby, omits stale stability,
    # and still reads curing jars
    cold_orig = coord.data
    coord.data = None
    try:
        cold = build_growbox_overview_response(hass, growbox="Overview Tent", language="en")
        assert cold["found"] is True
        assert cold["status"]["state"] == ControllerStatus.STANDBY.value
        assert cold["status"]["manual_override_names"] == []
        assert cold["alerts"] == []
        assert cold["stability_current_pct"] is None
        assert cold["stability_level"] is None
        assert cold["curing"] is not None
        assert cold["curing"]["container_count"] == 2
    finally:
        coord.data = cold_orig


async def test_overview_widget_exposes_primary_last_snapshot_url_excluding_ai_uploads(
    hass: HomeAssistant,
) -> None:
    """Overview payload includes latest stored primary-camera snapshot URL for dark-period display."""
    from custom_components.kraut_control.const import CONF_TENT_CAMERAS
    from custom_components.kraut_control.frontend.widgets.overview import (
        build_growbox_overview_response,
    )
    from custom_components.kraut_control.persistence import JournalMedia, RunJournalEntry

    entry = await _setup_widget_tent(hass, name="Dark Snap Tent")
    hass.config_entries.async_update_entry(
        entry,
        options={
            **entry.options,
            CONF_TENT_CAMERAS: [
                {"entity_id": "camera.primary_cam", "label": "Primary"},
                {"entity_id": "camera.side_cam", "label": "Side"},
            ],
        },
    )
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator

    # No stored snapshots yet -> last_snapshot_url is None.
    res_empty = build_growbox_overview_response(hass, growbox="Dark Snap Tent", language="en")
    assert res_empty["camera_entity_id"] == "camera.primary_cam"
    assert res_empty["last_snapshot_url"] is None

    # Add older primary snapshot, newer primary snapshot, secondary snapshot, and newer ai_upload.
    coord.stored_state.current_run_journal = [
        RunJournalEntry(
            entry_id="snap-old",
            timestamp_utc=datetime(2026, 6, 14, 12, 0, tzinfo=UTC),
            run_day=1,
            phase="early_flower",
            phase_day=1,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path="snapshots/dark_snap_tent/run_001/old.jpg",
                    captured_at=datetime(2026, 6, 14, 12, 0, tzinfo=UTC),
                    camera_id="camera.primary_cam",
                ),
            ),
        ),
        RunJournalEntry(
            entry_id="snap-latest-primary",
            timestamp_utc=datetime(2026, 6, 15, 12, 0, tzinfo=UTC),
            run_day=2,
            phase="early_flower",
            phase_day=2,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path="snapshots/dark_snap_tent/run_001/latest_primary.jpg",
                    captured_at=datetime(2026, 6, 15, 12, 0, tzinfo=UTC),
                    camera_id="camera.primary_cam",
                ),
            ),
        ),
        RunJournalEntry(
            entry_id="snap-side",
            timestamp_utc=datetime(2026, 6, 15, 13, 0, tzinfo=UTC),
            run_day=2,
            phase="early_flower",
            phase_day=2,
            tags=("snapshot",),
            media=(
                JournalMedia(
                    file_path="snapshots/dark_snap_tent/run_001/side.jpg",
                    captured_at=datetime(2026, 6, 15, 13, 0, tzinfo=UTC),
                    camera_id="camera.side_cam",
                ),
            ),
        ),
        RunJournalEntry(
            entry_id="snap-ai-upload",
            timestamp_utc=datetime(2026, 6, 15, 14, 0, tzinfo=UTC),
            run_day=2,
            phase="early_flower",
            phase_day=2,
            tags=("ai_check",),
            media=(
                JournalMedia(
                    file_path="snapshots/dark_snap_tent/run_001/ai_closeup.jpg",
                    captured_at=datetime(2026, 6, 15, 14, 0, tzinfo=UTC),
                    slot_key="journal_upload",
                    source="upload",
                    camera_id="camera.primary_cam",
                ),
            ),
        ),
    ]
    res_snap = build_growbox_overview_response(hass, growbox="Dark Snap Tent", language="en")
    assert res_snap["last_snapshot_url"] == (
        f"/api/kraut_control/snapshots/{entry.entry_id}/snapshots/dark_snap_tent/run_001/latest_primary.jpg"
    )


async def test_overview_widget_drying_rounding_edge_and_live_server_clock(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Drying near-ready rounding stays honest and server_now_utc/timers use live wall clock."""
    from dataclasses import replace

    from custom_components.kraut_control.frontend.widgets.overview import (
        build_growbox_overview_response,
    )

    freezer.move_to(datetime(2026, 6, 15, 12, 0, 0, tzinfo=UTC))
    entry = await _setup_widget_tent(hass, name="Clock Dry Tent")
    coord = entry.runtime_data.coordinator
    await coord.async_select_phase_option(GrowthPhase.DRYING.value)
    await hass.async_block_till_done()

    orig_data = coord.data
    assert orig_data is not None

    # 1) 23.96 h with drying_equilibrium_reached=False must display 23.9 (never 24.0 / 24 h)
    coord.data = replace(
        orig_data,
        result=replace(
            orig_data.result,
            drying_equilibrium_reached=False,
            counters=replace(orig_data.result.counters, drying_equilibrium_hours=23.96),
        ),
    )
    try:
        near_res = build_growbox_overview_response(hass, growbox="Clock Dry Tent", language="en")
        assert near_res["drying"] is not None
        assert near_res["drying"]["equilibrium_ready"] is False
        assert near_res["drying"]["equilibrium_hours"] == 23.9

        # Cold start (data is None) also compares unrounded raw_eq_hours >= target
        coord.stored_state.counters = replace(
            coord.stored_state.counters, drying_equilibrium_hours=23.96
        )
        coord.data = None
        cold_near = build_growbox_overview_response(hass, growbox="Clock Dry Tent", language="en")
        assert cold_near["drying"] is not None
        assert cold_near["drying"]["equilibrium_ready"] is False
        assert cold_near["drying"]["equilibrium_hours"] == 23.9

        # 2) Live wall clock advances 45 s past stale tick snapshot: server_now_utc reflects live
        #    time and timers that expired since the last tick are excluded immediately.
        coord.data = orig_data
        coord.stored_state.maintenance_pause_until = datetime(2026, 6, 15, 12, 0, 20, tzinfo=UTC)
        freezer.move_to(datetime(2026, 6, 15, 12, 0, 45, tzinfo=UTC))
        live_res = build_growbox_overview_response(hass, growbox="Clock Dry Tent", language="en")
        assert live_res["server_now_utc"] == "2026-06-15T12:00:45+00:00"
        assert live_res["status"]["timers"] == []
    finally:
        coord.data = orig_data
        coord.stored_state.maintenance_pause_until = None


async def test_nav_card_journal_count_and_ws_journal_perf_caching(
    hass: HomeAssistant,
) -> None:
    """Verify nav-card note count filtering and WS journal caching & single-pass scan."""
    from unittest.mock import patch

    from custom_components.kraut_control.frontend.widgets import journal as journal_widget
    from custom_components.kraut_control.frontend.widgets.journal import (
        _archived_run_media_counts,
        build_journal_response,
    )
    from custom_components.kraut_control.frontend.widgets.nav import build_nav_summary_response
    from custom_components.kraut_control.persistence import (
        AiJournalMetadata,
        JournalMedia,
        LastRunSummary,
        RunJournalEntry,
        TrichomeReading,
    )

    entry = await _setup_widget_tent(hass, name="Nav Perf Tent")
    coord = entry.runtime_data.coordinator
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)

    def _media(name: str, slot: str | None = "2026-06-15:noon") -> tuple[JournalMedia, ...]:
        return (
            JournalMedia(
                file_path=f"snapshots/nav_perf_tent/run_001/{name}.jpg",
                captured_at=now,
                camera_id="camera.nav_top",
                slot_key=slot,
            ),
        )

    coord.stored_state.current_run_journal = [
        # 3 bare captionless photo-only snapshots -> NOT counted as nav notes.
        RunJournalEntry(
            entry_id="bare-1",
            timestamp_utc=now,
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("snapshot",),
            media=_media("b1"),
        ),
        RunJournalEntry(
            entry_id="bare-2",
            timestamp_utc=now + timedelta(minutes=1),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("snapshot",),
            starred=True,
            media=_media("b2", slot="manual"),
        ),
        RunJournalEntry(
            entry_id="bare-3",
            timestamp_utc=now + timedelta(minutes=2),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("snapshot",),
            media=_media("b3"),
        ),
        # 6 non-bare / note-bearing entries -> ALL counted in nav journal_count.
        RunJournalEntry(
            entry_id="note-caption",
            timestamp_utc=now + timedelta(minutes=3),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("snapshot",),
            text="Healthy canopy",
            media=_media("p4"),
        ),
        RunJournalEntry(
            entry_id="note-body",
            timestamp_utc=now + timedelta(minutes=4),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("note",),
            body="## Markdown only",
            media=_media("p5"),
        ),
        RunJournalEntry(
            entry_id="note-tri",
            timestamp_utc=now + timedelta(minutes=5),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("trichome_check",),
            trichome_reading=TrichomeReading(clear_pct=20, cloudy_pct=70, amber_pct=10),
            media=_media("p6"),
        ),
        RunJournalEntry(
            entry_id="note-ai",
            timestamp_utc=now + timedelta(minutes=6),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("ai_check",),
            ai_metadata=AiJournalMetadata(ai_task_entity="ai_task.grow"),
            media=_media("p7"),
        ),
        RunJournalEntry(
            entry_id="note-burp",
            timestamp_utc=now + timedelta(minutes=7),
            run_day=1,
            phase="early_veg",
            phase_day=1,
            tags=("note",),
            burped_container_ids=("jar-1",),
            media=_media("p8"),
        ),
        RunJournalEntry(
            entry_id="note-phase",
            timestamp_utc=now + timedelta(minutes=8),
            run_day=1,
            phase="late_veg",
            phase_day=1,
            tags=("phase_change",),
        ),
    ]

    # nav_summary counts 8 unique photos and 6 notes (excluding 3 bare photo-only snapshots).
    nav_res = build_nav_summary_response(hass, growbox="Nav Perf Tent", language="en")
    assert nav_res["found"] is True
    assert nav_res["snapshot_count"] == 8
    assert nav_res["journal_count"] == 6

    # Add an archived run and verify LRU cache + single active-run unique_run_media scan.
    arch_run = LastRunSummary(
        finished_at=now - timedelta(days=10),
        total_days=40,
        flower_days=20,
        total_energy_kwh=30.0,
        run_id="run-000",
        run_number=0,
        journal=(
            RunJournalEntry(
                entry_id="arch-s1",
                timestamp_utc=now - timedelta(days=20),
                run_day=5,
                phase="early_veg",
                phase_day=5,
                tags=("snapshot",),
                media=(
                    JournalMedia(
                        file_path="snapshots/nav_perf_tent/run_000/a1.jpg",
                        captured_at=now - timedelta(days=20),
                        camera_id="camera.nav_top",
                    ),
                ),
            ),
            RunJournalEntry(
                entry_id="arch-s2",
                timestamp_utc=now - timedelta(days=15),
                run_day=10,
                phase="early_veg",
                phase_day=10,
                tags=("snapshot",),
                media=(
                    JournalMedia(
                        file_path="snapshots/nav_perf_tent/run_000/a2.jpg",
                        captured_at=now - timedelta(days=15),
                        camera_id="camera.nav_top",
                    ),
                ),
            ),
        ),
    )
    coord.stored_state.run_history = [arch_run]
    _archived_run_media_counts.cache_clear()

    # Warm call populates archived run cache.
    res1 = build_journal_response(hass, growbox="Nav Perf Tent", language="en")
    assert res1["found"] is True
    assert len(res1["timeline"]) == 9
    assert res1["timeline"][0]["entry_id"] == "note-phase"
    assert res1["timeline"][-1]["entry_id"] == "bare-1"
    assert res1["runs"][1]["snapshot_count"] == 2
    hits_after_warm = _archived_run_media_counts.cache_info().hits

    # Steady-state tick: archived counts hit cache and unique_run_media runs only ONCE (active run).
    from custom_components.kraut_control.runs.snapshots import unique_run_media

    with patch.object(journal_widget, "unique_run_media", wraps=unique_run_media) as spy_unique:
        res2 = build_journal_response(hass, growbox="Nav Perf Tent", language="en")
        assert res2["runs"][0]["snapshot_count"] == 8
        assert res2["runs"][1]["snapshot_count"] == 2
        assert spy_unique.call_count == 1
    assert _archived_run_media_counts.cache_info().hits == hits_after_warm + 1
