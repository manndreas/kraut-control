"""Tests for Light Cycle, Climate Targets, photoperiod transitions, and widget status tiles."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime, time, timedelta
from types import MappingProxyType
from zoneinfo import ZoneInfo

from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.fan import FanEntityFeature
from homeassistant.const import STATE_UNAVAILABLE
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.adapters.base import variable_if_feature
from custom_components.kraut_control.bindings import get_role_control
from custom_components.kraut_control.const import (
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_MAX_ROOM_RH_PCT,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SENSOR_PLACEMENTS,
    CONF_ZONE_NAME,
    DOMAIN,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine import (
    ActuatorRole,
    GeneticsType,
    GrowthPhase,
    LightsOnShiftState,
    OperatingMode,
    SensorPlacement,
    SensorSample,
    ZoneEnvironment,
    ZoneKind,
)
from custom_components.kraut_control.engine.photoperiod import compute_next_light_transition_utc
from custom_components.kraut_control.entity_state import is_present_but_unavailable
from custom_components.kraut_control.frontend import (
    build_actuator_overview_response,
    build_climate_targets_response,
    build_dashboard_config,
    build_journal_response,
    build_light_cycle_response,
    build_nav_summary_response,
    build_section_config,
)
from custom_components.kraut_control.frontend.const import (
    WS_TYPE_CLIMATE_TARGETS,
    WS_TYPE_LIGHT_CYCLE,
)
from custom_components.kraut_control.frontend.dashboard.common import (
    _build_status_alert_configs,
    _build_status_tiles,
)
from custom_components.kraut_control.frontend.schemas import (
    ClimateTargetsPayload,
    LightCyclePayload,
)
from custom_components.kraut_control.frontend.widgets.actuators import (
    _format_actual_state,
    _read_vent_channel_pct,
)
from custom_components.kraut_control.frontend.widgets.climate import (
    _build_probes_and_stratification,
    _build_stratification_info,
    _compute_dark_intervals_utc,
    _finite_diff_round,
    _resolve_channel_stratification,
    _resolve_hard_max_rh,
    _resolve_vertical_tier_values,
    _round_finite_band,
    resolve_default_lung_room_entry,
)
from custom_components.kraut_control.frontend.widgets.light_cycle import (
    _read_light_telemetry,
    _resolve_cycle_schedule,
    _resolve_light_adapter,
    _resolve_transition_display,
    _serialize_lights_on_shift,
)
from custom_components.kraut_control.identifiers import entity_unique_id

from ._helpers import FakeWsConnection, assert_matches_typeddict, make_growbox_entry
from ._widget_test_helpers import setup_widget_tent


def test_compute_next_light_transition_utc_dst_wrap_and_continuous_modes() -> None:
    """Verify DST-safe transitions, overnight wrap, 0/24, 24/0, and local_dt=None fallback."""
    berlin = ZoneInfo("Europe/Berlin")

    local_day = datetime(2026, 5, 10, 14, 30, tzinfo=berlin)
    next_off = compute_next_light_transition_utc(
        now_utc=local_day.astimezone(UTC),
        local_time=local_day.time(),
        lights_on_time=time(10, 0),
        hours_on=12.0,
        local_dt=local_day,
    )
    assert next_off is not None
    assert next_off.astimezone(berlin) == datetime(2026, 5, 10, 22, 0, tzinfo=berlin)

    # Overnight wrap 20:00-08:00 evaluated at 02:00 -> next switch is 08:00 same day
    local_wrap_lit = datetime(2026, 7, 15, 2, 0, tzinfo=berlin)
    next_wrap_off = compute_next_light_transition_utc(
        now_utc=local_wrap_lit.astimezone(UTC),
        local_time=local_wrap_lit.time(),
        lights_on_time=time(20, 0),
        hours_on=12.0,
        local_dt=local_wrap_lit,
    )
    assert next_wrap_off is not None
    assert next_wrap_off.astimezone(berlin) == datetime(2026, 7, 15, 8, 0, tzinfo=berlin)

    # Overnight wrap evaluated during dark period at 14:00 -> next switch is 20:00 same day
    local_wrap_dark = datetime(2026, 7, 15, 14, 0, tzinfo=berlin)
    next_wrap_on = compute_next_light_transition_utc(
        now_utc=local_wrap_dark.astimezone(UTC),
        local_time=local_wrap_dark.time(),
        lights_on_time=time(20, 0),
        hours_on=12.0,
        local_dt=local_wrap_dark,
    )
    assert next_wrap_on is not None
    assert next_wrap_on.astimezone(berlin) == datetime(2026, 7, 15, 20, 0, tzinfo=berlin)

    # Spring-forward DST night in Europe/Berlin (2026-03-29: 02:00 jumps to 03:00).
    # Lights turn on at 20:00 on 2026-03-28 for 12 real hours -> off at 09:00 CEST (UTC+2).
    dst_night = datetime(2026, 3, 28, 23, 0, tzinfo=berlin)
    next_dst_off = compute_next_light_transition_utc(
        now_utc=dst_night.astimezone(UTC),
        local_time=dst_night.time(),
        lights_on_time=time(20, 0),
        hours_on=12.0,
        local_dt=dst_night,
    )
    assert next_dst_off is not None
    assert (next_dst_off - dst_night.astimezone(UTC)) == timedelta(hours=9)
    assert next_dst_off.astimezone(berlin).hour == 9

    # Continuous dark (0/24 or lock_light_off) and continuous light (24/0) return None
    assert (
        compute_next_light_transition_utc(
            now_utc=local_day.astimezone(UTC),
            local_time=local_day.time(),
            lights_on_time=time(6, 0),
            hours_on=0.0,
            local_dt=local_day,
        )
        is None
    )
    assert (
        compute_next_light_transition_utc(
            now_utc=local_day.astimezone(UTC),
            local_time=local_day.time(),
            lights_on_time=time(6, 0),
            hours_on=12.0,
            lock_light_off=True,
            local_dt=local_day,
        )
        is None
    )
    assert (
        compute_next_light_transition_utc(
            now_utc=local_day.astimezone(UTC),
            local_time=local_day.time(),
            lights_on_time=time(6, 0),
            hours_on=24.0,
            local_dt=local_day,
        )
        is None
    )

    # Fallback without local_dt uses local_time + now_utc cleanly
    fallback_now = datetime(2026, 5, 10, 12, 0, tzinfo=UTC)
    fallback_next = compute_next_light_transition_utc(
        now_utc=fallback_now,
        local_time=time(12, 0),
        lights_on_time=time(6, 0),
        hours_on=18.0,
        local_dt=None,
    )
    assert fallback_next == datetime(2026, 5, 11, 0, 0, tzinfo=UTC)


async def test_light_cycle_sensor_ws_and_dashboard_sections(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify next_light_transition sensor, WS kraut_control/light_cycle, and dashboard sections."""
    freezer.move_to(datetime(2026, 5, 10, 14, 0, tzinfo=dt_util.get_default_time_zone()))

    empty_lc = build_light_cycle_response(hass, language="de")
    assert empty_lc["found"] is False
    assert_matches_typeddict(empty_lc, LightCyclePayload, label="light_cycle.empty")

    entry = await setup_widget_tent(hass, name="Bloom Tent")
    ent_reg = er.async_get(hass)
    trans_eid = ent_reg.async_get_entity_id(
        "sensor", DOMAIN, entity_unique_id(entry.entry_id, "next_light_transition")
    )
    assert trans_eid is not None
    trans_state = hass.states.get(trans_eid)
    assert trans_state is not None
    assert trans_state.attributes["hours_on"] == 12.0
    assert trans_state.attributes["dark_period_light_leak_guard"] is True
    assert trans_state.attributes["next_state"] == "off"

    ws_handler, ws_schema = hass.data["websocket_api"][WS_TYPE_LIGHT_CYCLE]
    conn = FakeWsConnection()
    ws_handler(
        hass,
        conn,
        ws_schema({"id": 1, "type": WS_TYPE_LIGHT_CYCLE, "language": "de", "entity_id": trans_eid}),
    )
    assert not conn.errors
    assert len(conn.results) == 1
    assert conn.results[0][0] == 1
    lc_payload = conn.results[0][1]
    assert_matches_typeddict(lc_payload, LightCyclePayload, label="light_cycle.normal")
    assert lc_payload["found"] is True
    assert lc_payload["growbox"] == "Bloom Tent"
    assert lc_payload["mode"] == "normal"
    assert lc_payload["is_lights_on"] is True
    assert lc_payload["is_dimmable"] is True
    assert lc_payload["lights_on_time"] == "10:00"
    assert lc_payload["lights_off_time"] == "22:00"
    assert lc_payload["quiet_hours_enabled"] is True
    assert lc_payload["quiet_hours_active_now"] is False
    assert lc_payload["dark_period_light_leak_guard"] is True
    assert lc_payload["next_transition_utc"] is not None
    assert lc_payload["next_transition_local"] == "22:00"
    assert lc_payload["next_transition_action"] == "off"
    assert "labels" not in lc_payload

    missing = build_light_cycle_response(hass, growbox="Nonexistent Tent", language="en")
    assert missing["found"] is False
    assert "Nonexistent Tent" in missing["empty_message"]
    assert_matches_typeddict(missing, LightCyclePayload, label="light_cycle.missing")

    lighting_sec = build_section_config(hass, section="lighting", growbox="Bloom Tent")
    assert any(
        c.get("type") == "custom:kraut-control-light-cycle-card" for c in lighting_sec["cards"]
    )
    lc_sec = build_section_config(hass, section="light_cycle", growbox="Bloom Tent")
    assert any(c.get("type") == "custom:kraut-control-light-cycle-card" for c in lc_sec["cards"])
    act_sec = build_section_config(hass, section="actuators", growbox="Bloom Tent")
    assert any(c.get("type") == "custom:kraut-control-actuators-card" for c in act_sec["cards"])

    coord = entry.runtime_data.coordinator
    await coord.async_select_phase_option(GrowthPhase.DRYING.value)
    dry_lc = build_light_cycle_response(hass, growbox="Bloom Tent")
    assert_matches_typeddict(dry_lc, LightCyclePayload, label="light_cycle.drying")
    assert dry_lc["mode"] == "continuous_dark"
    assert dry_lc["next_transition_utc"] is None
    assert dry_lc["next_transition_action"] is None
    dry_trans = hass.states.get(trans_eid)
    assert dry_trans is not None
    assert dry_trans.attributes["next_state"] == "continuous_dark"

    # Tent without a grow light omits next_light_transition and falls back to markdown.
    auto_entry = await setup_widget_tent(
        hass,
        name="Auto Tent",
        with_light=False,
        with_lung_room=False,
        with_irrigation=False,
        phase=GrowthPhase.EARLY_VEG.value,
        genetics=GeneticsType.AUTOFLOWER.value,
        autoflower_hours=24.0,
    )
    assert (
        ent_reg.async_get_entity_id(
            "sensor", DOMAIN, entity_unique_id(auto_entry.entry_id, "next_light_transition")
        )
        is None
    )
    auto_lc = build_light_cycle_response(hass, growbox="Auto Tent")
    assert_matches_typeddict(auto_lc, LightCyclePayload, label="light_cycle.continuous_light")
    assert auto_lc["mode"] == "continuous_light"
    assert auto_lc["has_grow_light"] is False
    assert auto_lc["next_transition_utc"] is None
    empty_lc_sec = build_section_config(hass, section="light_cycle", growbox="Auto Tent")
    assert empty_lc_sec["cards"][0]["type"] == "markdown"


async def test_climate_targets_ws_and_dark_intervals(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify climate_targets WS endpoint, DST-safe dark intervals, and edge modes."""
    berlin = ZoneInfo("Europe/Berlin")
    # Spring-forward DST transition week (2026-03-29 in Europe/Berlin)
    now_local = datetime(2026, 3, 30, 12, 0, tzinfo=berlin)
    now_utc = now_local.astimezone(UTC)

    normal_iv = _compute_dark_intervals_utc(
        now_utc=now_utc,
        local_dt=now_local,
        lights_on_time=time(6, 0),
        hours_on=18.0,
        lock_light_off=False,
        lookback_days=3,
    )
    assert len(normal_iv) >= 3
    for start_s, end_s in normal_iv:
        assert datetime.fromisoformat(end_s) > datetime.fromisoformat(start_s)

    # Overnight wrap (10:00 -> 04:00)
    overnight_iv = _compute_dark_intervals_utc(
        now_utc=now_utc,
        local_dt=now_local,
        lights_on_time=time(10, 0),
        hours_on=18.0,
        lock_light_off=False,
        lookback_days=2,
    )
    assert len(overnight_iv) >= 2
    for start_s, end_s in overnight_iv:
        span = datetime.fromisoformat(end_s) - datetime.fromisoformat(start_s)
        assert timedelta(0) < span <= timedelta(hours=6)

    dark_iv = _compute_dark_intervals_utc(
        now_utc=now_utc,
        local_dt=now_local,
        lights_on_time=time(6, 0),
        hours_on=0.0,
        lock_light_off=True,
        lookback_days=2,
    )
    assert dark_iv == [((now_utc - timedelta(days=2)).isoformat(), now_utc.isoformat())]

    light_iv = _compute_dark_intervals_utc(
        now_utc=now_utc,
        local_dt=now_local,
        lights_on_time=time(6, 0),
        hours_on=24.0,
        lock_light_off=False,
        lookback_days=2,
    )
    assert light_iv == []

    # Non-positive lookback window returns no intervals cleanly.
    assert (
        _compute_dark_intervals_utc(
            now_utc=now_utc,
            local_dt=now_local,
            lights_on_time=time(6, 0),
            hours_on=18.0,
            lock_light_off=False,
            lookback_days=0,
        )
        == []
    )

    # DST spring-forward 23h day (2026-03-29) with 23.5h lights_on makes next_on_utc <= off_utc;
    # that inverted span is skipped while the normal 2026-03-28 30-minute dark span is retained.
    short_dst_iv = _compute_dark_intervals_utc(
        now_utc=now_utc,
        local_dt=now_local,
        lights_on_time=time(1, 0),
        hours_on=23.5,
        lock_light_off=False,
        lookback_days=2,
    )
    assert short_dst_iv == [("2026-03-28T23:30:00+00:00", "2026-03-29T00:00:00+00:00")]

    # Naive local_dt falls back cleanly to UTC without raising.
    naive_iv = _compute_dark_intervals_utc(
        now_utc=now_utc,
        local_dt=datetime(2026, 3, 30, 10, 0),
        lights_on_time=time(6, 0),
        hours_on=18.0,
        lock_light_off=False,
        lookback_days=1,
    )
    assert len(naive_iv) == 1
    assert datetime.fromisoformat(naive_iv[0][1]) > datetime.fromisoformat(naive_iv[0][0])

    freezer.move_to(datetime(2026, 5, 10, 14, 0, tzinfo=dt_util.get_default_time_zone()))

    empty_res = build_climate_targets_response(hass, language="de")
    assert empty_res["found"] is False
    assert "labels" not in empty_res
    assert_matches_typeddict(empty_res, ClimateTargetsPayload, label="climate.empty")

    missing_res = build_climate_targets_response(hass, growbox="Ghost Tent", language="de")
    assert missing_res["found"] is False
    assert "Ghost Tent" in missing_res["empty_message"]
    assert_matches_typeddict(missing_res, ClimateTargetsPayload, label="climate.missing")

    entry = await setup_widget_tent(hass, name="Chart Tent")
    coord = entry.runtime_data.coordinator
    ws_handlers = hass.data["websocket_api"]
    assert WS_TYPE_CLIMATE_TARGETS in ws_handlers
    ws_handler, ws_schema = ws_handlers[WS_TYPE_CLIMATE_TARGETS]

    conn = FakeWsConnection()
    ws_handler(
        hass,
        conn,
        ws_schema(
            {
                "id": 105,
                "type": WS_TYPE_CLIMATE_TARGETS,
                "growbox": "Chart Tent",
                "language": "de",
            }
        ),
    )
    assert not conn.errors
    assert len(conn.results) == 1
    assert conn.results[0][0] == 105
    res = conn.results[0][1]
    assert_matches_typeddict(res, ClimateTargetsPayload, label="climate.normal")
    assert res["found"] is True
    assert res["growbox"] == "Chart Tent"
    assert res["entities"]["vpd"] is not None
    assert res["entities"]["temp"] is not None
    assert res["entities"]["rh"] is not None
    assert res["targets"]["vpd_kpa"] is not None
    assert len(res["targets"]["day_temp_c"]) == 2
    assert len(res["targets"]["night_temp_c"]) == 2
    assert len(res["targets"]["rh_pct"]) == 2
    assert res["targets"]["hard_max_rh_pct"] > 0
    assert res["photoperiod"]["mode"] == "normal"
    assert res["photoperiod"]["is_lights_on"] is True
    assert len(res["dark_intervals"]) >= 7
    assert "labels" not in res

    await coord.async_select_phase_option("curing")
    await hass.async_block_till_done()
    curing_res = build_climate_targets_response(hass, growbox="Chart Tent", language="en")
    assert_matches_typeddict(curing_res, ClimateTargetsPayload, label="climate.curing")
    assert curing_res["found"] is True
    assert curing_res["photoperiod"]["mode"] == "continuous_dark"
    assert curing_res["photoperiod"]["is_lights_on"] is False
    assert curing_res["targets"]["vpd_kpa"] is None
    assert len(curing_res["dark_intervals"]) == 1

    hass.config_entries.async_update_entry(
        entry,
        data={**entry.data, CONF_GENETICS_TYPE: "autoflower"},
        options={**entry.options, CONF_AUTOFLOWER_HOURS_ON: 24.0},
    )
    await hass.async_block_till_done()
    await entry.runtime_data.coordinator.async_select_phase_option("early_veg")
    await hass.async_block_till_done()
    cont_res = build_climate_targets_response(hass, growbox="Chart Tent", language="en")
    assert_matches_typeddict(cont_res, ClimateTargetsPayload, label="climate.continuous_light")
    assert cont_res["found"] is True
    assert cont_res["photoperiod"]["mode"] == "continuous_light"
    assert cont_res["photoperiod"]["is_lights_on"] is True
    assert cont_res["dark_intervals"] == []
    assert cont_res["unavailable"] == {"vpd": False, "temp": False, "rh": False}

    # Unavailable entity states surface honest unavailability flags without leaking stale live floats
    temp_eid = cont_res["entities"]["temp"]
    assert isinstance(temp_eid, str)
    hass.states.async_set(temp_eid, "unavailable")
    unavail_res = build_climate_targets_response(hass, growbox="Chart Tent", language="en")
    assert_matches_typeddict(unavail_res, ClimateTargetsPayload, label="climate.unavail_temp")
    assert unavail_res["unavailable"]["temp"] is True
    assert unavail_res["live"]["temp_c"] is None


async def test_switched_dimmer_uis_widgets_light_cycle_and_numeric_guards(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """SwitchedDimmer+UIS in light_cycle/actuators/nav & finite numeric guards."""
    freezer.move_to(datetime(2026, 6, 15, 2, 0, tzinfo=dt_util.get_default_time_zone()))

    hass.states.async_set("sensor.sd_t", "24.0")
    hass.states.async_set("sensor.sd_h", "55.0")
    hass.states.async_set("switch.sd_relay", "on", {"friendly_name": "LED Relay"})
    # Share one device for UIS dimmer + mode select so the factory auto-discovers UIS mode.
    uis_entry = MockConfigEntry(domain="ac_infinity", title="UIS Controller")
    uis_entry.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    uis_dev = dev_reg.async_get_or_create(
        config_entry_id=uis_entry.entry_id,
        identifiers={("ac_infinity", "uis_port_led")},
        name="UIS LED Port",
    )
    ent_reg = er.async_get(hass)
    num_reg = ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "uis_led_on_power",
        suggested_object_id="sd_uis_on_power_level",
        device_id=uis_dev.id,
        config_entry=uis_entry,
    )
    mode_reg = ent_reg.async_get_or_create(
        "select",
        "ac_infinity",
        "uis_led_active_mode",
        suggested_object_id="sd_uis_active_mode",
        device_id=uis_dev.id,
        config_entry=uis_entry,
    )
    hass.states.async_set(
        num_reg.entity_id,
        "4",
        {"friendly_name": "LED UIS Dimmer", "min": 0, "max": 10, "step": 1},
    )
    hass.states.async_set(mode_reg.entity_id, "Auto", {"options": ["Off", "On", "Auto", "VPD"]})

    entry = make_growbox_entry(
        name="Switched UIS Tent",
        temp_sensors=("sensor.sd_t",),
        humidity_sensors=("sensor.sd_h",),
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
        operating_mode=OperatingMode.AUTOPILOT.value,
        lights_on_time="10:00:00",
        grow_light=num_reg.entity_id,
        grow_light_power_switch="switch.sd_relay",
        options={
            CONF_ELECTRICITY_PRICE_PER_KWH: None,
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    light_adapter = next(a for a in coord.adapters.values() if a.role is ActuatorRole.GROW_LIGHT)

    # mode_conflict and UIS step formatting on SwitchedDimmerAdapter
    ov = build_actuator_overview_response(hass, growbox="Switched UIS Tent", language="en")
    light_row = next(d for d in ov["devices"] if d["actuator_id"] == light_adapter.actuator_id)
    assert light_row["control_state"] == "mode_conflict"
    assert light_row["actual_label"] == "Level 4 (40%)"

    nav = build_nav_summary_response(hass, growbox="Switched UIS Tent", language="en")
    assert nav["devices_fault"] == 1
    assert "switch.sd_relay" in nav["actuator_entity_ids"]
    assert num_reg.entity_id in nav["actuator_entity_ids"]
    assert mode_reg.entity_id in nav["actuator_entity_ids"]

    # light_cycle suppresses inspection_light_active during guarded dark period
    # and honors thermal_shutoff_latched.
    coord.stored_state.inspection_light_until = dt_util.utcnow() + timedelta(minutes=10)
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        thermal_shutoff_latched=True,
    )
    if coord.data is not None:
        coord.data = replace(
            coord.data,
            result=replace(
                coord.data.result,
                counters=replace(coord.data.result.counters, thermal_shutoff_latched=True),
            ),
        )
    lc = build_light_cycle_response(hass, growbox="Switched UIS Tent", language="en")
    assert_matches_typeddict(lc, LightCyclePayload, label="light_cycle.switched_uis")
    assert lc["is_dimmable"] is True
    assert lc["sunrise_ramp_minutes"] > 0.0
    assert lc["sunset_ramp_minutes"] > 0.0
    assert lc["inspection_light_active"] is False
    assert lc["thermal_shutoff_active"] is True

    # switch.* primary key backed by SwitchedDimmerAdapter still reports dimmable.
    orig_data = dict(entry.data)
    hass.config_entries.async_update_entry(
        entry,
        data={**orig_data, CONF_GROW_LIGHT: "switch.sd_relay"},
    )
    await hass.async_block_till_done()
    entry.runtime_data.coordinator.adapters["switch.sd_relay"] = light_adapter
    lc_sw = build_light_cycle_response(hass, growbox="Switched UIS Tent", language="en")
    assert_matches_typeddict(lc_sw, LightCyclePayload, label="light_cycle.switched_relay")
    assert lc_sw["is_dimmable"] is True
    assert lc_sw["sunrise_ramp_minutes"] > 0.0
    assert lc_sw["actual_light_unavailable"] is False

    # Unavailable grow-light entity reports actual_light_unavailable honestly instead of "off"
    prev_relay_state = hass.states.get("switch.sd_relay")
    hass.states.async_set("switch.sd_relay", "unavailable")
    lc_unavail = build_light_cycle_response(hass, growbox="Switched UIS Tent", language="en")
    assert_matches_typeddict(lc_unavail, LightCyclePayload, label="light_cycle.unavail")
    assert lc_unavail["actual_light_unavailable"] is True
    assert lc_unavail["actual_light_is_on"] is None
    assert lc_unavail["current_light_pct"] is None
    if prev_relay_state is not None:
        hass.states.async_set(
            "switch.sd_relay", prev_relay_state.state, prev_relay_state.attributes
        )

    # Journal survives None electricity_price_per_kwh without crashing
    jr = build_journal_response(hass, growbox="Switched UIS Tent", language="en")
    assert jr["found"] is True
    assert jr["runs"][0]["total_energy_kwh"] >= 0.0

    # actuators numeric/finite guards
    hass.states.async_set("fan.bool_feat", "on", {"supported_features": True})
    assert variable_if_feature(hass, "fan.bool_feat", FanEntityFeature.SET_SPEED) == "binary"

    hass.states.async_set("number.bad_minmax", "5", {"min": float("nan"), "max": True})
    assert _read_vent_channel_pct(hass, "number.bad_minmax") == (True, 5.0)

    hass.states.async_set(num_reg.entity_id, "inf", {"min": 0, "max": 10})
    lbl = _format_actual_state(
        hass,
        light_adapter,
        is_on=True,
        level_pct=40.0,
        is_unavailable=False,
        labels={
            "state_step": "Step {step} ({pct}%)",
            "state_on": "On",
            "state_off": "Off",
            "state_unavailable": "Unavailable",
        },
        capability="variable",
    )
    assert lbl == "Step 4 (40%)"


async def test_shared_lung_room_operating_mode_truthfulness(
    hass: HomeAssistant,
) -> None:
    """Shared Lung Room stays 'active' in actuators & anchors on autopilot member."""
    tent_standby = await setup_widget_tent(
        hass,
        name="Standby Box",
        operating_mode=OperatingMode.STANDBY.value,
        with_light=False,
        with_irrigation=False,
        with_lung_room=True,
    )
    tent_auto = await setup_widget_tent(
        hass,
        name="Active Box",
        operating_mode=OperatingMode.AUTOPILOT.value,
        with_light=False,
        with_irrigation=False,
        with_lung_room=True,
        share_lung_room_from=tent_standby,
    )
    await tent_standby.runtime_data.coordinator.async_refresh()
    await tent_auto.runtime_data.coordinator.async_refresh()
    await hass.async_block_till_done()

    # Even when queried via Standby Box, shared room devices MUST show 'active' (not 'standby')
    room_ov = build_actuator_overview_response(
        hass, growbox="Standby Box", scope="lung_room", language="en"
    )
    assert room_ov["found"] is True
    kwl_row = next(d for d in room_ov["devices"] if d["actuator_id"] == "fan.wt_kwl")
    assert kwl_row["control_state"] == "active"

    # Lung Room dashboard tab anchors on Active Box (AUTOPILOT member)
    dash = build_dashboard_config(hass, language="en")
    lr_view = next(v for v in dash["views"] if v["path"] == "lung-rooms")
    act_card = next(
        c
        for sec in lr_view["sections"]
        for c in sec["cards"]
        if c.get("type") == "custom:kraut-control-actuators-card"
    )
    assert act_card["growbox"] == "Active Box"


async def test_widget_unavailable_and_optional_status_tile_branches(
    hass: HomeAssistant,
) -> None:
    """Cover unavailable telemetry, missing light adapter, and disabled status-card sub-entities."""
    assert is_present_but_unavailable(hass, None) is False

    entry = await setup_widget_tent(
        hass,
        name="Edge Branch Tent",
        with_light=True,
        with_irrigation=True,
        with_lung_room=False,
    )
    coord = entry.runtime_data.coordinator
    now_utc = dt_util.utcnow()

    # Light telemetry: missing adapter falls back to HA state machine; lamp off -> 0.0%.
    light_eid = str(get_role_control(entry.data, ActuatorRole.GROW_LIGHT))
    hass.states.async_set(light_eid, STATE_UNAVAILABLE)
    assert _read_light_telemetry(hass, {}, light_eid, now_utc) == (
        None,
        True,
        None,
        None,
        None,
    )
    hass.states.async_set(light_eid, "off")
    off_tel = _read_light_telemetry(hass, coord.adapters, light_eid, now_utc)
    assert off_tel[0] is False
    assert off_tel[1] is False
    assert off_tel[2] == 0.0

    # Climate targets: unavailable VPD & RH mask live readings; coord.data=None leaves live None.
    entity_reg = er.async_get(hass)
    vpd_eid = entity_reg.async_get_entity_id(
        "sensor", DOMAIN, entity_unique_id(entry.entry_id, "leaf_vpd")
    )
    rh_eid = entity_reg.async_get_entity_id(
        "sensor", DOMAIN, entity_unique_id(entry.entry_id, "canopy_humidity")
    )
    assert vpd_eid is not None and rh_eid is not None
    hass.states.async_set(vpd_eid, STATE_UNAVAILABLE)
    hass.states.async_set(rh_eid, STATE_UNAVAILABLE)
    clim_unavail = build_climate_targets_response(hass, growbox="Edge Branch Tent", language="en")
    assert_matches_typeddict(clim_unavail, ClimateTargetsPayload, label="climate.unavail_vpd_rh")
    assert clim_unavail["unavailable"]["vpd"] is True
    assert clim_unavail["unavailable"]["rh"] is True
    assert clim_unavail["live"]["vpd_kpa"] is None
    assert clim_unavail["live"]["rh_pct"] is None

    saved_data = coord.data
    coord.data = None
    try:
        clim_no_data = build_climate_targets_response(
            hass, growbox="Edge Branch Tent", language="en"
        )
        assert_matches_typeddict(clim_no_data, ClimateTargetsPayload, label="climate.no_data")
        assert clim_no_data["live"] == {"vpd_kpa": None, "temp_c": None, "rh_pct": None}
    finally:
        coord.data = saved_data

    # Status card builder: blank irrigation zone label omits alert context; disabling optional
    # resume/timer/alert entities cleanly omits those optional status-card config keys.
    irr_sub = coord.irrigation_zone_subentries[0]
    hass.config_entries.async_update_subentry(
        entry, irr_sub, title="   ", data={**irr_sub.data, CONF_ZONE_NAME: "   "}
    )
    await hass.async_block_till_done()
    alerts_blank = _build_status_alert_configs(entity_reg, entry)
    lock_alert = next(a for a in alerts_blank if a["kind"] == "irrigation_lockout")
    assert "context" not in lock_alert

    for platform, key, sid in (
        ("button", "resume_autopilot", None),
        ("sensor", "maintenance_pause_ends_at", None),
        ("sensor", "manual_hold_ends_at", None),
        ("binary_sensor", "dark_period_light_leak", None),
        ("binary_sensor", "device_fault", None),
        ("binary_sensor", "sensor_degraded", None),
        ("binary_sensor", "condensation_risk", None),
        ("binary_sensor", "irrigation_lockout", irr_sub.subentry_id),
    ):
        eid = entity_reg.async_get_entity_id(
            platform, DOMAIN, entity_unique_id(entry.entry_id, key, subentry_id=sid)
        )
        if eid is not None:
            entity_reg.async_update_entity(eid, disabled_by=er.RegistryEntryDisabler.USER)

    tiles = _build_status_tiles(entity_reg, entry)
    assert len(tiles) == 1
    assert "resume_entity" not in tiles[0]
    assert "maintenance_pause_ends_entity" not in tiles[0]
    assert "manual_hold_ends_entity" not in tiles[0]
    assert "alerts" not in tiles[0]


async def test_climate_targets_lung_room_scope_multi_tent_diagnostics_and_edges(
    hass: HomeAssistant,
) -> None:
    """Verify climate_targets scope='lung_room' with multi-tent Δ moisture attribution and edges."""
    # Tent without a Lung Room returns clean found=False for scope='lung_room'
    no_lr_tent = await setup_widget_tent(
        hass,
        name="Solo Tent",
        with_light=False,
        with_irrigation=False,
        with_lung_room=False,
    )
    assert no_lr_tent.runtime_data.coordinator.lung_room_subentry is None
    no_lr_res = build_climate_targets_response(
        hass, growbox="Solo Tent", language="en", scope="lung_room"
    )
    assert_matches_typeddict(no_lr_res, ClimateTargetsPayload, label="climate.lung_room.missing")
    assert no_lr_res["found"] is False
    assert no_lr_res["empty_message"]

    # Unknown scope falls back cleanly to growbox mode
    fallback_res = build_climate_targets_response(
        hass, growbox="Solo Tent", language="en", scope="unexpected_scope"
    )
    assert_matches_typeddict(fallback_res, ClimateTargetsPayload, label="climate.unknown_scope")
    assert fallback_res["found"] is True
    assert fallback_res["scope"] == "growbox"

    # Two tents sharing one Lung Room both appear in per-tent Δ moisture attribution
    tent_a = await setup_widget_tent(
        hass,
        name="Veg Room Tent",
        with_light=False,
        with_irrigation=False,
        with_lung_room=True,
    )
    tent_b = await setup_widget_tent(
        hass,
        name="Bloom Room Tent",
        with_light=False,
        with_irrigation=False,
        with_lung_room=True,
        share_lung_room_from=tent_a,
    )
    # Add a healthy tent in a DIFFERENT Lung Room to ensure room_key filtering excludes unrelated rooms
    hass.states.async_set("sensor.other_room_tent_t", "25.0", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.other_room_tent_h", "55.0", {"unit_of_measurement": "%"})
    hass.states.async_set("sensor.other_room_t", "19.0", {"unit_of_measurement": "°C"})
    hass.states.async_set("sensor.other_room_h", "45.0", {"unit_of_measurement": "%"})
    other_room_tent = make_growbox_entry(
        name="Other Room Tent",
        temp_sensors=("sensor.other_room_tent_t",),
        humidity_sensors=("sensor.other_room_tent_h",),
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Basement Cellar",
                "unique_id": "basement_cellar",
                "data": {
                    CONF_ROOM_NAME: "Basement Cellar",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.other_room_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.other_room_h"],
                },
            }
        ],
    )
    other_room_tent.add_to_hass(hass)
    assert await hass.config_entries.async_setup(other_room_tent.entry_id)
    await hass.async_block_till_done()

    # Give room sensors fractional readings to verify 1-decimal precision on Temp/RH and 2 on VPD
    hass.states.async_set("sensor.wt_room_t", "20.4")
    hass.states.async_set("sensor.wt_room_h", "46.5")
    await tent_a.runtime_data.coordinator.async_refresh()
    await tent_b.runtime_data.coordinator.async_refresh()
    await hass.async_block_till_done()

    # Exercise live WS handler with scope='lung_room'
    ws_handler, ws_schema = hass.data["websocket_api"][WS_TYPE_CLIMATE_TARGETS]
    conn = FakeWsConnection()
    ws_handler(
        hass,
        conn,
        ws_schema(
            {
                "id": 211,
                "type": WS_TYPE_CLIMATE_TARGETS,
                "growbox": "Veg Room Tent",
                "scope": "lung_room",
                "language": "en",
            }
        ),
    )
    assert not conn.errors
    assert len(conn.results) == 1
    assert conn.results[0][0] == 211
    res = conn.results[0][1]
    assert_matches_typeddict(res, ClimateTargetsPayload, label="climate.lung_room.live")
    assert res["found"] is True
    assert res["scope"] == "lung_room"
    assert res["room_name"] == "Living Room"
    assert res["growbox"] == "Veg Room Tent"
    assert res["live"]["temp_c"] == 20.4
    assert res["live"]["rh_pct"] == 46.5
    assert isinstance(res["live"]["vpd_kpa"], float)
    assert res["unavailable"] == {"vpd": False, "temp": False, "rh": False}
    assert res["entities"]["temp"] is not None
    assert res["entities"]["rh"] is not None
    assert res["entities"]["vpd"] is not None
    assert res["entities"]["status"] is not None
    assert res["entities"]["phase"] is None
    assert res["targets"]["vpd_kpa"] is None
    assert res["targets"]["rh_pct"] is None
    assert res["targets"]["day_temp_c"] == res["targets"]["night_temp_c"]
    assert res["targets"]["day_temp_c"] is not None
    assert res["targets"]["hard_max_rh_pct"] == 62.0
    assert res["targets"]["akf_cap_active"] is False
    assert res["dark_intervals"] == []
    assert "photoperiod" not in res
    assert "probes" not in res

    diag = res["room_diagnostics"]
    assert isinstance(diag["dew_point_c"], float)
    assert diag["dew_point_entity_id"] is not None
    assert isinstance(diag["abs_humidity_g_m3"], float)
    assert diag["abs_humidity_entity_id"] is not None
    deltas = diag["moisture_deltas"]
    assert [d["growbox"] for d in deltas] == ["Veg Room Tent", "Bloom Room Tent"]
    for item in deltas:
        assert isinstance(item["delta_g_m3"], float)
        assert item["entity_id"] is not None

    # Unavailable room entities mask live readings & diagnostics honestly
    hass.states.async_set(str(res["entities"]["temp"]), STATE_UNAVAILABLE)
    hass.states.async_set(str(res["entities"]["rh"]), STATE_UNAVAILABLE)
    hass.states.async_set(str(res["entities"]["vpd"]), STATE_UNAVAILABLE)
    hass.states.async_set(str(diag["dew_point_entity_id"]), STATE_UNAVAILABLE)
    hass.states.async_set(str(diag["abs_humidity_entity_id"]), STATE_UNAVAILABLE)
    hass.states.async_set(str(deltas[0]["entity_id"]), STATE_UNAVAILABLE)
    unavail = build_climate_targets_response(
        hass, growbox="Veg Room Tent", language="en", scope="lung_room"
    )
    assert_matches_typeddict(unavail, ClimateTargetsPayload, label="climate.lung_room.unavail")
    assert unavail["unavailable"] == {"vpd": True, "temp": True, "rh": True}
    assert unavail["live"] == {"vpd_kpa": None, "temp_c": None, "rh_pct": None}
    assert unavail["room_diagnostics"]["dew_point_c"] is None
    assert unavail["room_diagnostics"]["abs_humidity_g_m3"] is None
    assert unavail["room_diagnostics"]["moisture_deltas"][0]["delta_g_m3"] is None
    assert unavail["room_diagnostics"]["moisture_deltas"][1]["delta_g_m3"] is not None

    # Graceful fallback when coordinator.data is None on primary & sibling
    orig_a = tent_a.runtime_data.coordinator.data
    orig_b = tent_b.runtime_data.coordinator.data
    tent_a.runtime_data.coordinator.data = None
    tent_b.runtime_data.coordinator.data = None
    try:
        cold = build_climate_targets_response(
            hass, growbox="Veg Room Tent", language="en", scope="lung_room"
        )
        assert_matches_typeddict(cold, ClimateTargetsPayload, label="climate.lung_room.cold")
        assert cold["found"] is True
        assert cold["live"] == {"vpd_kpa": None, "temp_c": None, "rh_pct": None}
        assert cold["room_diagnostics"]["dew_point_c"] is None
        assert cold["room_diagnostics"]["abs_humidity_g_m3"] is None
        assert all(d["delta_g_m3"] is None for d in cold["room_diagnostics"]["moisture_deltas"])
    finally:
        tent_a.runtime_data.coordinator.data = orig_a
        tent_b.runtime_data.coordinator.data = orig_b


async def test_climate_targets_lung_room_omitted_growbox_falls_back_to_active_lung_room_tent(
    hass: HomeAssistant,
) -> None:
    """scope='lung_room' without growbox/entity_id resolves to the first active tent with a room."""
    hass.states.async_set("sensor.fb_t0", "24.0")
    hass.states.async_set("sensor.fb_h0", "55.0")
    hass.states.async_set("sensor.fb_t1", "24.5")
    hass.states.async_set("sensor.fb_h1", "54.0")
    hass.states.async_set("sensor.fb_t2", "23.5")
    hass.states.async_set("sensor.fb_h2", "52.0")
    hass.states.async_set("sensor.fb_rt", "20.2")
    hass.states.async_set("sensor.fb_rh", "47.0")

    # loaded[0]: NO Lung Room
    plain = make_growbox_entry(
        name="Plain First Tent",
        temp_sensors=("sensor.fb_t0",),
        humidity_sensors=("sensor.fb_h0",),
    )
    # loaded[1]: has Lung Room but in Standby
    standby_lr = make_growbox_entry(
        name="Standby LR Tent",
        temp_sensors=("sensor.fb_t1",),
        humidity_sensors=("sensor.fb_h1",),
        operating_mode=OperatingMode.STANDBY.value,
        subentries_data=[
            {
                "subentry_id": "01KRAUTFBLRSTANDBY0001",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Basement Lab",
                "unique_id": "basement_lab",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Basement Lab",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.fb_rt"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.fb_rh"],
                        CONF_MAX_ROOM_RH_PCT: 62.0,
                    }
                ),
            }
        ],
    )
    # loaded[2]: has Lung Room and is actively controlling (Autopilot)
    active_lr = make_growbox_entry(
        name="Active LR Tent",
        temp_sensors=("sensor.fb_t2",),
        humidity_sensors=("sensor.fb_h2",),
        operating_mode=OperatingMode.AUTOPILOT.value,
        subentries_data=[
            {
                "subentry_id": "01KRAUTFBLRACTIVE00001",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Basement Lab",
                "unique_id": "basement_lab",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Basement Lab",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.fb_rt"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.fb_rh"],
                        CONF_MAX_ROOM_RH_PCT: 62.0,
                    }
                ),
            }
        ],
    )
    for entry in (plain, standby_lr, active_lr):
        entry.add_to_hass(hass)
        assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Omitted growbox/entity_id skips plain loaded[0] and prefers actively controlling tent
    res = build_climate_targets_response(hass, scope="lung_room", language="en")
    assert_matches_typeddict(res, ClimateTargetsPayload, label="climate.lung_room.default")
    assert res["found"] is True
    assert res["scope"] == "lung_room"
    assert res["growbox"] == "Active LR Tent"
    assert res["room_name"] == "Basement Lab"

    # Explicit growbox without Lung Room still honestly returns found=False
    explicit = build_climate_targets_response(
        hass, growbox="Plain First Tent", scope="lung_room", language="en"
    )
    assert_matches_typeddict(explicit, ClimateTargetsPayload, label="climate.lung_room.explicit")
    assert explicit["found"] is False

    # Standby-only fallback and missing-runtime entries in resolve_default_lung_room_entry
    default_standby = resolve_default_lung_room_entry([plain, standby_lr])
    assert default_standby is not None
    assert default_standby is standby_lr
    assert resolve_default_lung_room_entry([plain]) is None

    for entry in (plain, standby_lr, active_lr):
        assert await hass.config_entries.async_unload(entry.entry_id)

    # Unloaded entries lacking live runtime_data are safely skipped.
    assert resolve_default_lung_room_entry([standby_lr]) is None


async def test_light_cycle_shift_prefixed_adapter_and_edge_helpers(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Cover gradual lights_on shift serialization, role-prefixed adapter lookup, and edge guards."""
    freezer.move_to(datetime(2026, 5, 10, 14, 0, tzinfo=dt_util.get_default_time_zone()))

    assert _serialize_lights_on_shift(None) is None
    later_shift = _serialize_lights_on_shift(
        LightsOnShiftState(
            start_time=time(6, 0),
            current_time=time(6, 30),
            target_time=time(8, 0),
            max_minutes_per_day=30,
            step_direction=1,
            total_steps=4,
            completed_steps=1,
        )
    )
    assert later_shift == {
        "start_time": "06:00",
        "current_time": "06:30",
        "target_time": "08:00",
        "max_minutes_per_day": 30,
        "direction": "later",
        "completed_steps": 1,
        "total_steps": 4,
    }
    clamped_earlier = _serialize_lights_on_shift(
        LightsOnShiftState(
            start_time=time(10, 0),
            current_time=time(9, 30),
            target_time=time(8, 0),
            max_minutes_per_day=0,
            step_direction=-1,
            total_steps=0,
            completed_steps=5,
        )
    )
    assert clamped_earlier is not None
    assert clamped_earlier["direction"] == "earlier"
    assert clamped_earlier["total_steps"] == 1
    assert clamped_earlier["completed_steps"] == 1
    assert clamped_earlier["max_minutes_per_day"] == 1

    # Non-finite photoperiod schedule inputs fail closed / fall back deterministically.
    nan_dark = _resolve_cycle_schedule(
        raw_hours_on=float("nan"),
        raw_hours_off=float("nan"),
        raw_effective_hours_on=float("nan"),
        lock_light_off=False,
        is_lights_on=True,
    )
    assert nan_dark.mode == "continuous_dark"
    assert nan_dark.hours_on == 0.0
    assert nan_dark.hours_off == 24.0

    nan_eff = _resolve_cycle_schedule(
        raw_hours_on=18.0,
        raw_hours_off=float("nan"),
        raw_effective_hours_on=float("nan"),
        lock_light_off=False,
        is_lights_on=True,
    )
    assert nan_eff.mode == "normal"
    assert nan_eff.hours_off == 6.0
    assert nan_eff.effective_hours_on == 18.0
    assert nan_eff.next_action == "off"

    # Transition display handles missing next_transition_utc, non-finite minutes, and clamping.
    assert _resolve_transition_display(
        is_normal=True,
        next_transition_utc=None,
        raw_minutes_until=float("nan"),
    ) == (None, None, None)
    assert _resolve_transition_display(
        is_normal=True,
        next_transition_utc=None,
        raw_minutes_until=-5.0,
    ) == (None, None, 0.0)
    assert _resolve_transition_display(
        is_normal=False,
        next_transition_utc=dt_util.utcnow(),
        raw_minutes_until=30.0,
    ) == (None, None, None)

    entry = await setup_widget_tent(hass, name="Shift Tent", with_lung_room=False)
    coord = entry.runtime_data.coordinator
    light_adapter = next(a for a in coord.adapters.values() if a.role is ActuatorRole.GROW_LIGHT)

    # Role-prefixed adapter lookup resolves before raw/lowercase keys.
    prefixed_key = f"{ActuatorRole.GROW_LIGHT.value}:light.wt_lamp"
    assert _resolve_light_adapter({prefixed_key: light_adapter}, "light.WT_LAMP") is light_adapter
    assert _read_light_telemetry(hass, {}, None, dt_util.utcnow()) == (
        None,
        False,
        None,
        None,
        None,
    )

    # Active lights_on_shift on coordinator counters serializes end-to-end in LightCyclePayload.
    active_shift = LightsOnShiftState(
        start_time=time(10, 0),
        current_time=time(10, 30),
        target_time=time(12, 0),
        max_minutes_per_day=30,
        step_direction=1,
        next_step_at_utc=dt_util.utcnow() + timedelta(hours=12),
        total_steps=4,
        completed_steps=1,
    )
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        lights_on_shift=active_shift,
    )
    if coord.data is not None:
        coord.data = replace(
            coord.data,
            result=replace(
                coord.data.result,
                counters=replace(coord.data.result.counters, lights_on_shift=active_shift),
            ),
        )
    lc_shift = build_light_cycle_response(hass, growbox="Shift Tent", language="en")
    assert_matches_typeddict(lc_shift, LightCyclePayload, label="light_cycle.active_shift")
    assert lc_shift["lights_on_shift"] == {
        "start_time": "10:00",
        "current_time": "10:30",
        "target_time": "12:00",
        "max_minutes_per_day": 30,
        "direction": "later",
        "completed_steps": 1,
        "total_steps": 4,
    }


def test_climate_widget_numeric_guards_and_stratification_tiers() -> None:
    """Verify climate widget numeric guards, tier-pair selection, and stratification fallback."""
    assert _round_finite_band(float("nan"), 25.0, ndigits=1) is None
    assert _round_finite_band(20.0, None, ndigits=1) is None
    assert _round_finite_band(26.0, 22.0, ndigits=1) == (22.0, 26.0)
    assert _finite_diff_round(None, 10.0, 1) is None
    assert _finite_diff_round(25.0, float("inf"), 1) is None
    assert _resolve_hard_max_rh(None, float("nan"), fallback=65.0) == 65.0
    assert _resolve_hard_max_rh(120.0, fallback=65.0) == 100.0

    # Ignored samples (monitor_only, unavailable, stale, NaN, out-of-range) never pollute tiers.
    ignored = (
        SensorSample("s_mon", 30.0, placement=SensorPlacement.MONITOR_ONLY),
        SensorSample("s_unavail", 29.0, placement=SensorPlacement.UPPER, is_available=False),
        SensorSample("s_stale", 29.0, placement=SensorPlacement.UPPER, is_stale=True),
        SensorSample("s_nan", float("nan"), placement=SensorPlacement.LOWER),
        SensorSample("s_oor", 150.0, placement=SensorPlacement.LOWER),
    )
    assert _resolve_vertical_tier_values(ignored, min_valid=-20.0, max_valid=60.0) == (None, None)

    upper = SensorSample("s_up", 27.0, placement=SensorPlacement.UPPER)
    canopy = SensorSample("s_can", 24.5, placement=SensorPlacement.CANOPY)
    lower = SensorSample("s_low", 22.0, placement=SensorPlacement.LOWER)

    # Tier priority: UPPER+LOWER > UPPER+CANOPY > CANOPY+LOWER.
    assert _resolve_vertical_tier_values(
        (*ignored, upper, canopy, lower), min_valid=-20.0, max_valid=60.0
    ) == (27.0, 22.0)
    assert _resolve_vertical_tier_values((upper, canopy), min_valid=-20.0, max_valid=60.0) == (
        27.0,
        24.5,
    )
    assert _resolve_vertical_tier_values((canopy, lower), min_valid=-20.0, max_valid=60.0) == (
        24.5,
        22.0,
    )

    # Matching snapshot delta is reused directly; divergent/missing delta falls back to fusion.
    assert _resolve_channel_stratification(
        (upper, lower),
        snapshot_delta=5.0,
        min_valid=-20.0,
        max_valid=60.0,
        max_outlier_deviation=6.0,
        cross_placement_max_outlier_deviation=10.0,
    ) == (5.0, 27.0, 22.0)
    assert _resolve_channel_stratification(
        (upper, lower),
        snapshot_delta=None,
        min_valid=-20.0,
        max_valid=60.0,
        max_outlier_deviation=6.0,
        cross_placement_max_outlier_deviation=10.0,
    ) == (5.0, 27.0, 22.0)

    # Stratification summary sets is_stratified based on temp/RH thresholds.
    strat_high = _build_stratification_info(
        temp_samples=(upper, lower),
        rh_samples=(
            SensorSample("rh_up", 48.0, placement=SensorPlacement.UPPER),
            SensorSample("rh_low", 62.0, placement=SensorPlacement.LOWER),
        ),
        growbox_env=ZoneEnvironment(
            ZoneKind.GROWBOX,
            24.5,
            55.0,
            stratification_temp_delta_c=5.0,
            stratification_rh_delta_pct=-14.0,
        ),
    )
    assert strat_high == {
        "temp_delta_c": 5.0,
        "rh_delta_pct": -14.0,
        "temp_top_c": 27.0,
        "temp_bottom_c": 22.0,
        "rh_top_pct": 48.0,
        "rh_bottom_pct": 62.0,
        "is_stratified": True,
    }
    strat_flat = _build_stratification_info(
        temp_samples=(
            SensorSample("t_up", 24.2, placement=SensorPlacement.UPPER),
            SensorSample("t_low", 24.0, placement=SensorPlacement.LOWER),
        ),
        rh_samples=(),
        growbox_env=None,
    )
    assert strat_flat is not None
    assert strat_flat["is_stratified"] is False
    assert strat_flat["temp_delta_c"] == 0.2
    assert strat_flat["rh_delta_pct"] is None


async def test_climate_targets_probes_stratification_and_empty_probe_edges(
    hass: HomeAssistant,
) -> None:
    """Verify multi-tier probe metadata, live stratification payload, and blank/empty probe edges."""
    hass.states.async_set("sensor.st_t_up", "27.5", {"friendly_name": "Upper Temp"})
    hass.states.async_set("sensor.st_t_low", "22.5", {"friendly_name": "Lower Temp"})
    hass.states.async_set("sensor.st_t_mon", "23.0", {"friendly_name": "Monitor Temp"})
    hass.states.async_set("sensor.st_h_up", "46.0", {"friendly_name": "Upper RH"})
    hass.states.async_set("sensor.st_h_low", "60.0", {"friendly_name": "Lower RH"})

    entry = make_growbox_entry(
        name="Stratified Tent",
        temp_sensors=("sensor.st_t_up", "sensor.st_t_low", "sensor.st_t_mon"),
        humidity_sensors=("sensor.st_h_up", "sensor.st_h_low"),
        options={
            CONF_SENSOR_PLACEMENTS: {
                "sensor.st_t_up": SensorPlacement.UPPER.value,
                "sensor.st_t_low": SensorPlacement.LOWER.value,
                "sensor.st_t_mon": SensorPlacement.MONITOR_ONLY.value,
                "sensor.st_h_up": SensorPlacement.UPPER.value,
                "sensor.st_h_low": SensorPlacement.LOWER.value,
            },
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    res = build_climate_targets_response(hass, growbox="Stratified Tent", language="en")
    assert_matches_typeddict(res, ClimateTargetsPayload, label="climate.stratified")
    assert res["found"] is True
    assert "probes" in res
    assert len(res["probes"]) == 5
    mon_probe = next(p for p in res["probes"] if p["entity_id"] == "sensor.st_t_mon")
    assert mon_probe["is_control"] is False
    assert mon_probe["placement"] == "monitor_only"
    assert "stratification" in res
    assert res["stratification"] is not None
    assert res["stratification"]["is_stratified"] is True
    assert res["stratification"]["temp_delta_c"] == 5.0
    assert res["stratification"]["rh_delta_pct"] == -14.0

    # Blank sensor IDs are skipped cleanly and tents with no configured probes omit "probes".
    probes_blank, strat_blank = _build_probes_and_stratification(
        hass,
        entry_data={"temp_sensors": ["   "], "humidity_sensors": []},
        entry_options={},
        now_utc=dt_util.utcnow(),
        lang="en",
    )
    assert probes_blank == []
    assert strat_blank is None

    hass.config_entries.async_update_entry(
        entry,
        data={**entry.data, "temp_sensors": [], "humidity_sensors": []},
    )
    await hass.async_block_till_done()
    no_probes_res = build_climate_targets_response(hass, growbox="Stratified Tent", language="en")
    assert_matches_typeddict(no_probes_res, ClimateTargetsPayload, label="climate.no_probes")
    assert "probes" not in no_probes_res
    assert "stratification" not in no_probes_res
