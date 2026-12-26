"""Focused unit and integration tests for ``frontend.widgets.light_cycle``."""

from __future__ import annotations

import math
from dataclasses import replace
from datetime import UTC, datetime, time, timedelta
from unittest.mock import MagicMock, patch
from zoneinfo import ZoneInfo

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.const import STATE_OFF, STATE_ON, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from custom_components.kraut_control.adapters import HardwareAdapter, SwitchActuatorAdapter
from custom_components.kraut_control.const import (
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_GENETICS_TYPE,
    CONF_QUIET_HOURS_ENABLED,
    CONF_QUIET_HOURS_END,
    CONF_QUIET_HOURS_START,
    DEFAULT_PRE_DARK_PURGE_MINUTES,
    DOMAIN,
    OPT_SUNRISE_RAMP_MINUTES,
)
from custom_components.kraut_control.coordinator import ResolvedPhotoperiod
from custom_components.kraut_control.engine import (
    ActuatorRole,
    ActuatorStateSnapshot,
    ControllerStatus,
    GeneticsType,
    GrowthPhase,
    LightsOnShiftState,
    OperatingMode,
    PhotoperiodWindow,
    PriorityTier,
)
from custom_components.kraut_control.engine.models import SafetyEvent
from custom_components.kraut_control.frontend.schemas import (
    LightCyclePayload,
    LightsOnShiftPayload,
)
from custom_components.kraut_control.frontend.widgets.light_cycle import (
    _clamp_minutes,
    _is_light_entity_unavailable,
    _read_light_telemetry,
    _resolve_cycle_schedule,
    _resolve_light_adapter,
    _resolve_transition_display,
    _serialize_lights_on_shift,
    build_light_cycle_response,
)
from custom_components.kraut_control.identifiers import entity_unique_id

from ._helpers import assert_matches_typeddict, make_growbox_entry
from ._widget_test_helpers import setup_widget_tent


def _assert_positive_zero_or_finite(value: float | None) -> None:
    """Assert an optional float is finite and never negative zero."""
    if value is None:
        return
    assert math.isfinite(value), f"Expected finite float, got {value!r}"
    if value == 0.0:
        assert math.copysign(1.0, value) > 0.0, "Expected +0.0, got -0.0"


def _make_stub_adapter(
    *,
    actuator_id: str = "light.stub",
    watched: tuple[str, ...] = ("light.stub",),
    is_on: bool = True,
    level_pct: float | None = 75.0,
    power_w: float | None = 120.4,
    power_sensor_entity_id: str | None = "sensor.stub_power",
    capability: str = "variable",
) -> MagicMock:
    """Create a minimal ``HardwareAdapter`` stub with deterministic snapshot output."""
    adapter = MagicMock(spec=HardwareAdapter)
    adapter.actuator_id = actuator_id
    adapter.role = ActuatorRole.GROW_LIGHT
    adapter.watched_entity_ids = watched
    adapter.power_sensor_entity_id = power_sensor_entity_id
    adapter.ui_capability_kind.return_value = capability
    adapter.read_snapshot.return_value = ActuatorStateSnapshot(
        actuator_id=actuator_id,
        role=ActuatorRole.GROW_LIGHT,
        is_on=is_on,
        level_pct=level_pct,
        power_w=power_w,
        power_sensor_id=power_sensor_entity_id,
    )
    return adapter


def test_serialize_lights_on_shift_directions_and_counter_bounds() -> None:
    """Shift serialization handles None, both directions, and out-of-range step bounds."""
    assert _serialize_lights_on_shift(None) is None

    later = LightsOnShiftState(
        start_time=time(6, 0),
        current_time=time(7, 30),
        target_time=time(10, 0),
        max_minutes_per_day=30,
        step_direction=1,
        completed_steps=3,
        total_steps=8,
    )
    later_payload = _serialize_lights_on_shift(later)
    assert later_payload == {
        "start_time": "06:00",
        "current_time": "07:30",
        "target_time": "10:00",
        "max_minutes_per_day": 30,
        "direction": "later",
        "completed_steps": 3,
        "total_steps": 8,
    }
    assert_matches_typeddict(later_payload, LightsOnShiftPayload, label="shift_later")

    earlier = LightsOnShiftState(
        start_time=time(10, 0),
        current_time=time(9, 0),
        target_time=time(6, 0),
        max_minutes_per_day=0,
        step_direction=-1,
        completed_steps=9,
        total_steps=4,
    )
    earlier_payload = _serialize_lights_on_shift(earlier)
    assert earlier_payload is not None
    assert earlier_payload["direction"] == "earlier"
    assert earlier_payload["max_minutes_per_day"] == 1
    assert earlier_payload["completed_steps"] == 4
    assert earlier_payload["total_steps"] == 4
    assert_matches_typeddict(earlier_payload, LightsOnShiftPayload, label="shift_earlier")

    negative = LightsOnShiftState(
        start_time=time(8, 0),
        current_time=time(8, 0),
        target_time=time(9, 0),
        max_minutes_per_day=-15,
        step_direction=0,
        completed_steps=-2,
        total_steps=0,
    )
    negative_payload = _serialize_lights_on_shift(negative)
    assert negative_payload is not None
    assert negative_payload["direction"] == "later"
    assert negative_payload["max_minutes_per_day"] == 1
    assert negative_payload["completed_steps"] == 0
    assert negative_payload["total_steps"] == 1


def test_clamp_minutes_and_cycle_schedule_non_finite_and_bounds() -> None:
    """Duration clamping and schedule resolution sanitize NaN, Inf, negatives, and -0.0."""
    for bad in (float("nan"), float("inf"), float("-inf"), -12.5, -0.0, 0.0):
        clamped = _clamp_minutes(bad)
        assert clamped == 0.0
        _assert_positive_zero_or_finite(clamped)
    assert _clamp_minutes(2000.0) == 1440.0
    assert _clamp_minutes(15.26) == 15.3

    # Non-finite hours_on fails closed to continuous_dark; non-finite hours_off derives 24.0.
    for non_finite in (float("nan"), float("inf"), float("-inf")):
        sched = _resolve_cycle_schedule(
            raw_hours_on=non_finite,
            raw_hours_off=float("nan"),
            raw_effective_hours_on=float("nan"),
            lock_light_off=False,
            is_lights_on=True,
        )
        assert sched.mode == "continuous_dark"
        assert sched.next_action is None
        assert sched.hours_on == 0.0
        assert sched.effective_hours_on == 0.0
        assert sched.hours_off == 24.0
        _assert_positive_zero_or_finite(sched.hours_on)
        _assert_positive_zero_or_finite(sched.effective_hours_on)

    # lock_light_off forces continuous_dark even with positive hours_on.
    locked = _resolve_cycle_schedule(
        raw_hours_on=12.0,
        raw_hours_off=12.0,
        raw_effective_hours_on=12.0,
        lock_light_off=True,
        is_lights_on=False,
    )
    assert locked.mode == "continuous_dark"
    assert locked.effective_hours_on == 0.0
    assert locked.next_action is None

    # Continuous light clamps >= 24.0 and normalizes -0.0 hours_off to +0.0.
    cont_light = _resolve_cycle_schedule(
        raw_hours_on=25.0,
        raw_hours_off=-0.0,
        raw_effective_hours_on=24.0,
        lock_light_off=False,
        is_lights_on=True,
    )
    assert cont_light.mode == "continuous_light"
    assert cont_light.hours_on == 24.0
    assert cont_light.effective_hours_on == 24.0
    assert cont_light.hours_off == 0.0
    _assert_positive_zero_or_finite(cont_light.hours_off)

    # Normal mode with non-finite effective_hours_on falls back cleanly to safe_hours_on.
    normal_on = _resolve_cycle_schedule(
        raw_hours_on=12.0,
        raw_hours_off=12.0,
        raw_effective_hours_on=float("nan"),
        lock_light_off=False,
        is_lights_on=True,
    )
    assert normal_on.mode == "normal"
    assert normal_on.next_action == "off"
    assert normal_on.effective_hours_on == 12.0
    assert normal_on.exact_effective_hours_on == 12.0

    # Normal mode with shortened effective_hours_on preserves exact unrounded hours for lights_off.
    exact_short = 11.0 + 20.0 / 60.0
    normal_off = _resolve_cycle_schedule(
        raw_hours_on=12.0,
        raw_hours_off=12.0,
        raw_effective_hours_on=exact_short,
        lock_light_off=False,
        is_lights_on=False,
    )
    assert normal_off.mode == "normal"
    assert normal_off.next_action == "on"
    assert normal_off.effective_hours_on == 11.33
    assert normal_off.exact_effective_hours_on == pytest.approx(exact_short)


def test_resolve_transition_display_handles_modes_naive_utc_and_non_finite() -> None:
    """Transition formatter suppresses continuous modes, anchors naive UTC, and guards NaN/-0.0."""
    target = datetime(2026, 6, 15, 22, 0, tzinfo=UTC)
    assert _resolve_transition_display(
        is_normal=False,
        next_transition_utc=target,
        raw_minutes_until=120.0,
    ) == (None, None, None)

    assert _resolve_transition_display(
        is_normal=True,
        next_transition_utc=None,
        raw_minutes_until=float("nan"),
    ) == (None, None, None)

    naive_target = datetime(2026, 6, 15, 22, 0)
    iso_s, local_s, rem_min = _resolve_transition_display(
        is_normal=True,
        next_transition_utc=naive_target,
        raw_minutes_until=-0.0,
    )
    assert iso_s == "2026-06-15T22:00:00+00:00"
    assert local_s == dt_util.as_local(target).strftime("%H:%M")
    assert rem_min == 0.0
    _assert_positive_zero_or_finite(rem_min)

    _, _, neg_clamped = _resolve_transition_display(
        is_normal=True,
        next_transition_utc=target,
        raw_minutes_until=-4.5,
    )
    assert neg_clamped == 0.0
    _assert_positive_zero_or_finite(neg_clamped)


def test_adapter_resolution_availability_and_telemetry_sanitization(hass: HomeAssistant) -> None:
    """Verify adapter lookup precedence, entity availability checks, and telemetry guards."""
    now_naive = datetime(2026, 6, 15, 12, 0)

    # Blank / None grow light IDs return empty telemetry without flagging unavailable.
    assert _read_light_telemetry(hass, {}, None, now_naive) == (None, False, None, None, None)
    assert _read_light_telemetry(hass, {}, "   ", now_naive) == (None, False, None, None, None)

    # Missing adapter falls back to HA state machine availability.
    hass.states.async_set("light.plain", STATE_ON)
    assert _read_light_telemetry(hass, {}, "light.plain", now_naive) == (
        None,
        False,
        None,
        None,
        None,
    )
    hass.states.async_set("light.plain", STATE_UNKNOWN)
    assert _read_light_telemetry(hass, {}, "light.plain", now_naive) == (
        None,
        True,
        None,
        None,
        None,
    )

    # Role-prefixed key outranks unprefixed key; lowercase fallback resolves mixed-case IDs.
    prefixed_adp = _make_stub_adapter(actuator_id="grow_light:light.shared", level_pct=50.0)
    other_adp = _make_stub_adapter(actuator_id="light.shared", level_pct=10.0)
    lower_adp = _make_stub_adapter(actuator_id="light.mixed", watched=("light.mixed",))
    adapters: dict[str, HardwareAdapter] = {
        "light.shared": other_adp,
        "grow_light:light.shared": prefixed_adp,
        "light.mixed": lower_adp,
    }
    assert _resolve_light_adapter(adapters, "light.shared") is prefixed_adp
    assert _resolve_light_adapter(adapters, "Light.Mixed") is lower_adp
    assert _resolve_light_adapter(adapters, "light.missing") is None

    # Adapter with empty watched_entity_ids falls back to checking grow_light_eid.
    empty_watch_adp = _make_stub_adapter(actuator_id="light.empty_watch", watched=())
    assert _is_light_entity_unavailable(hass, empty_watch_adp, "light.empty_watch") is True
    hass.states.async_set("light.empty_watch", STATE_ON)
    assert _is_light_entity_unavailable(hass, empty_watch_adp, "light.empty_watch") is False

    # Normal ON reading normalizes naive now_utc, rounds power/level, and trims sensor ID.
    hass.states.async_set("light.ok", STATE_ON)
    ok_adp = _make_stub_adapter(
        actuator_id="light.ok",
        watched=("light.ok",),
        is_on=True,
        level_pct=62.36,
        power_w=145.26,
        power_sensor_entity_id="  sensor.led_w  ",
    )
    is_on, unavail, pct, power_w, p_eid = _read_light_telemetry(
        hass, {"light.ok": ok_adp}, "  light.ok  ", now_naive
    )
    assert (is_on, unavail, pct, power_w, p_eid) == (True, False, 62.4, 145.3, "sensor.led_w")
    called_now = ok_adp.read_snapshot.call_args.kwargs["now_utc"]
    assert called_now.tzinfo is UTC

    # Unavailable composite entity still surfaces live wattage while hiding on/dim state.
    hass.states.async_set("switch.led_relay", STATE_ON)
    hass.states.async_set("number.led_dim", STATE_UNAVAILABLE)
    comp_adp = _make_stub_adapter(
        actuator_id="number.led_dim",
        watched=("switch.led_relay", "number.led_dim"),
        is_on=True,
        level_pct=80.0,
        power_w=95.0,
        power_sensor_entity_id="sensor.plug_w",
    )
    assert _read_light_telemetry(
        hass, {"number.led_dim": comp_adp}, "number.led_dim", now_naive
    ) == (
        None,
        True,
        None,
        95.0,
        "sensor.plug_w",
    )

    # Non-finite, out-of-range, negative, and -0.0 telemetry values are sanitized cleanly.
    hass.states.async_set("light.edge", STATE_ON)
    for raw_pct, expected_pct in (
        (None, 100.0),
        (float("nan"), 100.0),
        (float("inf"), 100.0),
        (150.0, 100.0),
        (-10.0, 0.0),
        (-0.0, 0.0),
    ):
        adp = _make_stub_adapter(
            actuator_id="light.edge",
            watched=("light.edge",),
            is_on=True,
            level_pct=raw_pct,
            power_w=-0.0,
            power_sensor_entity_id="   ",
        )
        _, _, got_pct, got_w, got_peid = _read_light_telemetry(
            hass, {"light.edge": adp}, "light.edge", now_naive
        )
        assert got_pct == expected_pct
        _assert_positive_zero_or_finite(got_pct)
        assert got_w == 0.0
        _assert_positive_zero_or_finite(got_w)
        assert got_peid is None

    for bad_power in (float("nan"), float("inf"), float("-inf"), -5.0):
        adp = _make_stub_adapter(
            actuator_id="light.edge",
            watched=("light.edge",),
            is_on=False,
            level_pct=50.0,
            power_w=bad_power,
            power_sensor_entity_id=None,
        )
        res = _read_light_telemetry(hass, {"light.edge": adp}, "light.edge", now_naive)
        assert res == (False, False, 0.0, None, None)


async def test_cold_boot_and_safety_flags_suppress_inspection_light(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Cold boot (coord.data=None) honors persisted latches and flowering dark-period guard."""
    await hass.config.async_set_time_zone("UTC")
    # 02:00 UTC is dark for 10:00..22:00 early_flower schedule.
    freezer.move_to("2026-06-15T02:00:00+00:00")

    entry = await setup_widget_tent(
        hass,
        name="Cold Boot Tent",
        with_light=True,
        with_lung_room=False,
        with_irrigation=False,
        phase=GrowthPhase.EARLY_FLOWER.value,
    )
    coord = entry.runtime_data.coordinator
    now_utc = dt_util.utcnow()

    # Cold boot in flowering dark with an active inspection timer must still block inspection.
    coord.data = None
    coord.stored_state.inspection_light_until = now_utc + timedelta(minutes=15)
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        thermal_shutoff_latched=False,
    )
    dark_cold = build_light_cycle_response(hass, growbox="Cold Boot Tent", language="de")
    assert dark_cold["found"] is True
    assert dark_cold["is_lights_on"] is False
    assert dark_cold["dark_period_light_leak_guard"] is True
    assert dark_cold["inspection_light_active"] is False
    assert dark_cold["thermal_dimming_active"] is False
    assert dark_cold["thermal_shutoff_active"] is False
    assert_matches_typeddict(dark_cold, LightCyclePayload, label="cold_boot_dark")

    # Cold boot during daytime (14:00 UTC) allows inspection until thermal latch overrides it.
    freezer.move_to("2026-06-15T14:00:00+00:00")
    coord.stored_state.inspection_light_until = dt_util.utcnow() + timedelta(minutes=15)
    day_cold = build_light_cycle_response(hass, growbox="Cold Boot Tent", language="en")
    assert day_cold["is_lights_on"] is True
    assert day_cold["inspection_light_active"] is True
    assert day_cold["thermal_shutoff_active"] is False
    assert_matches_typeddict(day_cold, LightCyclePayload, label="cold_boot_day")

    # Persisted P0 thermal shutoff latch suppresses inspection_light_active even on cold boot.
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        thermal_shutoff_latched=True,
    )
    latched_cold = build_light_cycle_response(hass, growbox="Cold Boot Tent", language="en")
    assert latched_cold["thermal_shutoff_active"] is True
    assert latched_cold["inspection_light_active"] is False
    assert_matches_typeddict(latched_cold, LightCyclePayload, label="cold_boot_latched")

    # Live coord.data with thermal dimming, critical over-temperature, and leak lockout events.
    coord.stored_state.counters = replace(
        coord.stored_state.counters,
        thermal_shutoff_latched=False,
    )
    await coord.async_refresh()
    assert coord.data is not None

    coord.data = replace(
        coord.data,
        result=replace(
            coord.data.result,
            safety_events=(
                SafetyEvent(
                    code="high_temperature_dimming",
                    priority=PriorityTier.P1_CROP_AND_MOLD_GUARD,
                    message_key="high_temperature_dimming",
                ),
            ),
        ),
    )
    dim_payload = build_light_cycle_response(hass, growbox="Cold Boot Tent", language="en")
    assert dim_payload["thermal_dimming_active"] is True
    assert dim_payload["thermal_shutoff_active"] is False
    assert dim_payload["inspection_light_active"] is True
    assert_matches_typeddict(dim_payload, LightCyclePayload, label="live_thermal_dimming")

    coord.data = replace(
        coord.data,
        result=replace(
            coord.data.result,
            status=ControllerStatus.EMERGENCY_THERMAL_CUTOFF,
            safety_events=(
                SafetyEvent(
                    code="critical_over_temperature",
                    priority=PriorityTier.P0_LIFE_AND_FLOOD_SAFETY,
                    message_key="critical_over_temperature",
                ),
            ),
        ),
    )
    crit_payload = build_light_cycle_response(hass, growbox="Cold Boot Tent", language="en")
    assert crit_payload["thermal_dimming_active"] is False
    assert crit_payload["thermal_shutoff_active"] is True
    assert crit_payload["inspection_light_active"] is False

    # Advisor mode suppresses inspection light even when no safety event is active.
    coord.data = replace(
        coord.data,
        result=replace(
            coord.data.result,
            status=ControllerStatus.ADVISOR_OBSERVING,
            safety_events=(),
        ),
    )
    coord.stored_state.operating_mode = OperatingMode.ADVISOR
    adv_payload = build_light_cycle_response(hass, growbox="Cold Boot Tent", language="en")
    assert adv_payload["inspection_light_active"] is False

    # Standby in curing keeps inspection light allowed for bud checks.
    coord.stored_state.operating_mode = OperatingMode.STANDBY
    await coord.async_select_phase_option(GrowthPhase.CURING.value)
    curing_payload = build_light_cycle_response(hass, growbox="Cold Boot Tent", language="en")
    assert curing_payload["mode"] == "continuous_dark"
    assert curing_payload["inspection_light_active"] is True
    assert_matches_typeddict(curing_payload, LightCyclePayload, label="curing_standby_inspection")


async def test_dst_transitions_and_active_gradual_shifts(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify DST spring-forward/fall-back local times and earlier/later gradual shift displays."""
    berlin = ZoneInfo("Europe/Berlin")
    await hass.config.async_set_time_zone("Europe/Berlin")

    hass.states.async_set("sensor.dst_t", "24.0")
    hass.states.async_set("sensor.dst_h", "52.0")
    hass.states.async_set(
        "light.dst_led",
        STATE_ON,
        {"brightness": 204, "supported_color_modes": ["brightness"]},
    )

    entry = make_growbox_entry(
        name="DST Tent",
        temp_sensors=("sensor.dst_t",),
        humidity_sensors=("sensor.dst_h",),
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
        lights_on_time="20:00:00",
        grow_light="light.dst_led",
        options={
            OPT_SUNRISE_RAMP_MINUTES: 20.0,
            CONF_QUIET_HOURS_ENABLED: True,
            CONF_QUIET_HOURS_START: "22:00:00",
            CONF_QUIET_HOURS_END: "07:00:00",
        },
    )
    entry.add_to_hass(hass)

    # Spring-forward night (2026-03-29: 02:00 CET -> 03:00 CEST).
    # 20:00 CET + 12 real hours = 09:00 CEST (540 min remaining from 23:00 CET).
    freezer.move_to(datetime(2026, 3, 28, 23, 0, tzinfo=berlin))
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    spring_lc = build_light_cycle_response(hass, growbox="DST Tent", language="de")
    assert spring_lc["found"] is True
    assert spring_lc["mode"] == "normal"
    assert spring_lc["is_lights_on"] is True
    assert spring_lc["lights_on_time"] == "20:00"
    assert spring_lc["lights_off_time"] == "08:00"
    assert spring_lc["next_transition_action"] == "off"
    assert spring_lc["next_transition_local"] == "09:00"
    assert spring_lc["next_transition_utc"] == "2026-03-29T07:00:00+00:00"
    assert spring_lc["minutes_until_transition"] == 540.0
    assert spring_lc["server_local_minutes"] == 1380.0
    assert spring_lc["quiet_hours_active_now"] is True
    assert_matches_typeddict(spring_lc, LightCyclePayload, label="dst_spring_forward")

    # Fall-back night (2026-10-25: 02:00 CEST repeats as 02:00 CET).
    # 20:00 CEST + 12 real hours = 07:00 CET (540 min remaining from 23:00 CEST).
    freezer.move_to(datetime(2026, 10, 24, 23, 0, tzinfo=berlin))
    await entry.runtime_data.coordinator.async_refresh()
    fall_lc = build_light_cycle_response(hass, growbox="DST Tent", language="en")
    assert fall_lc["next_transition_local"] == "07:00"
    assert fall_lc["next_transition_utc"] == "2026-10-25T06:00:00+00:00"
    assert fall_lc["minutes_until_transition"] == 540.0
    assert_matches_typeddict(fall_lc, LightCyclePayload, label="dst_fall_back")

    # Active earlier shift (40 min shorter day -> 11h 20m -> 07:20 off, no double-rounding drift).
    await hass.config.async_set_time_zone("UTC")
    coord = entry.runtime_data.coordinator
    freezer.move_to("2026-06-15T12:00:00+00:00")
    earlier_shift = LightsOnShiftState(
        start_time=time(8, 0),
        current_time=time(8, 0),
        target_time=time(6, 0),
        max_minutes_per_day=40,
        step_direction=-1,
        next_step_at_utc=datetime(2026, 6, 15, 19, 20, tzinfo=UTC),
        total_steps=3,
        completed_steps=0,
    )
    assert coord.data is not None
    coord.data = replace(
        coord.data,
        result=replace(
            coord.data.result,
            counters=replace(coord.data.result.counters, lights_on_shift=earlier_shift),
        ),
    )
    earlier_lc = build_light_cycle_response(hass, growbox="DST Tent", language="en")
    assert earlier_lc["lights_on_time"] == "08:00"
    assert earlier_lc["lights_off_time"] == "19:20"
    assert earlier_lc["next_transition_local"] == "19:20"
    assert earlier_lc["hours_on"] == 12.0
    assert earlier_lc["effective_hours_on"] == 11.33
    assert earlier_lc["lights_on_shift"] is not None
    assert earlier_lc["lights_on_shift"]["direction"] == "earlier"
    assert_matches_typeddict(earlier_lc, LightCyclePayload, label="earlier_shift_40m")

    # Active later shift during dark projects extended next lights-on time.
    freezer.move_to("2026-06-15T05:00:00+00:00")
    later_shift = LightsOnShiftState(
        start_time=time(6, 0),
        current_time=time(6, 0),
        target_time=time(10, 0),
        max_minutes_per_day=60,
        step_direction=1,
        next_step_at_utc=datetime(2026, 6, 15, 6, 0, tzinfo=UTC),
        total_steps=4,
        completed_steps=0,
    )
    coord.data = replace(
        coord.data,
        result=replace(
            coord.data.result,
            counters=replace(coord.data.result.counters, lights_on_shift=later_shift),
        ),
    )
    later_lc = build_light_cycle_response(hass, growbox="DST Tent", language="en")
    assert later_lc["is_lights_on"] is False
    assert later_lc["next_transition_action"] == "on"
    assert later_lc["next_transition_local"] == "07:00"
    assert later_lc["minutes_until_transition"] == 120.0
    assert later_lc["lights_on_shift"] is not None
    assert later_lc["lights_on_shift"]["direction"] == "later"
    assert_matches_typeddict(later_lc, LightCyclePayload, label="later_shift_projected")


async def test_binary_light_genetics_fallback_and_non_finite_resilience(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify binary lamp ramps, missing adapter fallback, genetics opt_str, and NaN/Inf safety."""
    await hass.config.async_set_time_zone("UTC")
    # 21:45 UTC is inside 30 min pre-dark purge before 22:00 lights-off.
    freezer.move_to("2026-06-15T21:45:00+00:00")

    # Not-found payload conforms to LightCyclePayload.
    nf = build_light_cycle_response(hass, growbox="Missing Box", language="en")
    assert nf["found"] is False
    assert "Missing Box" in nf["empty_message"]
    assert_matches_typeddict(nf, LightCyclePayload, label="not_found")

    hass.states.async_set("sensor.bin_t", "24.0")
    hass.states.async_set("sensor.bin_h", "55.0")
    hass.states.async_set("switch.bin_led", STATE_ON)

    entry = make_growbox_entry(
        name="Binary Tent",
        temp_sensors=("sensor.bin_t",),
        humidity_sensors=("sensor.bin_h",),
        initial_phase=GrowthPhase.EARLY_FLOWER.value,
        lights_on_time="10:00:00",
        grow_light="switch.bin_led",
        options={
            OPT_SUNRISE_RAMP_MINUTES: 25.0,
            CONF_QUIET_HOURS_ENABLED: False,
            CONF_AUTOFLOWER_HOURS_ON: 24.0,
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator
    assert isinstance(coord.adapters["switch.bin_led"], SwitchActuatorAdapter)

    # Lookup via entity_id; binary switch suppresses sunrise/sunset ramps but keeps purge active.
    ent_reg = er.async_get(hass)
    status_eid = ent_reg.async_get_entity_id(
        "sensor", DOMAIN, entity_unique_id(entry.entry_id, "status")
    )
    assert status_eid is not None
    bin_lc = build_light_cycle_response(hass, entity_id=status_eid, language="en")
    assert bin_lc["found"] is True
    assert bin_lc["has_grow_light"] is True
    assert bin_lc["is_dimmable"] is False
    assert bin_lc["sunrise_ramp_minutes"] == 0.0
    assert bin_lc["sunset_ramp_minutes"] == 0.0
    assert bin_lc["pre_dark_purge_minutes"] == DEFAULT_PRE_DARK_PURGE_MINUTES
    assert bin_lc["in_pre_dark_purge"] is True
    assert bin_lc["quiet_hours_enabled"] is False
    assert bin_lc["quiet_hours_active_now"] is False
    assert_matches_typeddict(bin_lc, LightCyclePayload, label="binary_in_purge")

    # Missing adapter falls back to is_grow_light_dimmable without crashing.
    saved_adapters = dict(coord.adapters)
    coord.adapters.clear()
    try:
        no_adp_lc = build_light_cycle_response(hass, growbox="Binary Tent", language="en")
        assert no_adp_lc["has_grow_light"] is True
        assert no_adp_lc["is_dimmable"] is False
        assert no_adp_lc["actual_light_is_on"] is None
        assert no_adp_lc["actual_light_unavailable"] is False
        assert_matches_typeddict(no_adp_lc, LightCyclePayload, label="missing_adapter_fallback")
    finally:
        coord.adapters.update(saved_adapters)

    # genetics_type trims whitespace and falls back cleanly instead of emitting "   " or "None".
    hass.config_entries.async_update_entry(
        entry,
        data={**entry.data, CONF_GENETICS_TYPE: "  autoflower  "},
    )
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator
    coord.stored_state.current_run_metadata = replace(
        coord.stored_state.current_run_metadata,
        genetics_type="   ",
    )
    gen_trimmed = build_light_cycle_response(hass, growbox="Binary Tent", language="en")
    assert gen_trimmed["genetics_type"] == "autoflower"
    assert_matches_typeddict(gen_trimmed, LightCyclePayload, label="genetics_trimmed_fallback")

    # Canonical autoflower 24h schedule switches mode to continuous_light and zeroes purge.
    hass.config_entries.async_update_entry(
        entry,
        data={**entry.data, CONF_GENETICS_TYPE: GeneticsType.AUTOFLOWER.value},
    )
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator
    gen_auto = build_light_cycle_response(hass, growbox="Binary Tent", language="en")
    assert gen_auto["genetics_type"] == "autoflower"
    assert gen_auto["mode"] == "continuous_light"
    assert gen_auto["in_pre_dark_purge"] is False
    assert gen_auto["pre_dark_purge_minutes"] == 0.0
    assert_matches_typeddict(gen_auto, LightCyclePayload, label="autoflower_24h")

    hass.config_entries.async_update_entry(
        entry,
        data={**entry.data, CONF_GENETICS_TYPE: None},
    )
    await hass.async_block_till_done()
    coord = entry.runtime_data.coordinator
    coord.stored_state.current_run_metadata = replace(
        coord.stored_state.current_run_metadata,
        genetics_type="  ",
    )
    gen_default = build_light_cycle_response(hass, growbox="Binary Tent", language="en")
    assert gen_default["genetics_type"] == GeneticsType.PHOTOPERIOD.value
    assert_matches_typeddict(gen_default, LightCyclePayload, label="genetics_default_fallback")

    # Non-finite target hours and ramp/purge config values never crash or emit NaN/Inf.
    assert coord.data is not None
    corrupt_targets = replace(
        coord.data.snapshot.targets,
        hours_on=float("nan"),
        hours_off=float("inf"),
        lock_light_off=False,
    )
    corrupt_cfg = replace(
        coord.data.snapshot.config,
        sunrise_ramp_minutes=float("nan"),
        sunset_ramp_minutes=float("inf"),
        pre_dark_purge_minutes=-10.0,
    )
    coord.data = replace(
        coord.data,
        snapshot=replace(
            coord.data.snapshot,
            targets=corrupt_targets,
            config=corrupt_cfg,
        ),
    )
    nan_lc = build_light_cycle_response(hass, growbox="Binary Tent", language="en")
    assert nan_lc["found"] is True
    assert nan_lc["mode"] == "continuous_dark"
    assert nan_lc["hours_on"] == 0.0
    assert nan_lc["effective_hours_on"] == 0.0
    assert nan_lc["hours_off"] == 24.0
    assert nan_lc["lights_off_time"] is None
    assert nan_lc["next_transition_utc"] is None
    assert nan_lc["minutes_until_transition"] is None
    assert nan_lc["sunrise_ramp_minutes"] == 0.0
    assert nan_lc["sunset_ramp_minutes"] == 0.0
    assert nan_lc["pre_dark_purge_minutes"] == 0.0
    assert_matches_typeddict(nan_lc, LightCyclePayload, label="non_finite_targets_and_cfg")

    # Normal mode with non-finite ramp/purge and missing transition timestamp stays finite.
    normal_targets = replace(
        coord.data.snapshot.targets,
        hours_on=12.0,
        hours_off=12.0,
        lock_light_off=False,
    )
    coord.data = replace(
        coord.data,
        snapshot=replace(coord.data.snapshot, targets=normal_targets, config=corrupt_cfg),
    )
    dim_adp = _make_stub_adapter(
        actuator_id="switch.bin_led",
        watched=("switch.bin_led",),
        is_on=True,
        level_pct=50.0,
        power_w=100.0,
        capability="variable",
    )
    coord.adapters["switch.bin_led"] = dim_adp
    fake_resolved = ResolvedPhotoperiod(
        window=PhotoperiodWindow(
            is_lights_on=True,
            minutes_into_period=60.0,
            minutes_until_transition=float("inf"),
            in_pre_dark_purge=False,
        ),
        next_transition_utc=None,
        effective_lights_on_time=time(10, 0),
        effective_hours_on=float("nan"),
        active_shift=None,
        completed_lights_on_time=None,
    )
    with patch.object(coord, "resolve_effective_photoperiod", return_value=fake_resolved):
        resilient = build_light_cycle_response(hass, growbox="Binary Tent", language="en")
    assert resilient["mode"] == "normal"
    assert resilient["effective_hours_on"] == 12.0
    assert resilient["lights_off_time"] == "22:00"
    assert resilient["next_transition_utc"] is None
    assert resilient["next_transition_local"] is None
    assert resilient["minutes_until_transition"] is None
    assert resilient["sunrise_ramp_minutes"] == 0.0
    assert resilient["sunset_ramp_minutes"] == 0.0
    assert resilient["pre_dark_purge_minutes"] == 0.0
    assert_matches_typeddict(resilient, LightCyclePayload, label="non_finite_normal_ramps")


async def test_no_grow_light_tent_omits_telemetry_and_ramps(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Tent without a grow light reports clean None/False telemetry and zero ramps."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T14:00:00+00:00")

    await setup_widget_tent(
        hass,
        name="No Lamp Tent",
        with_light=False,
        with_lung_room=False,
        with_irrigation=False,
        phase=GrowthPhase.EARLY_VEG.value,
        genetics=GeneticsType.PHOTOPERIOD.value,
    )
    payload = build_light_cycle_response(hass, growbox="No Lamp Tent", language="en")
    assert payload["found"] is True
    assert payload["has_grow_light"] is False
    assert payload["grow_light_entity_id"] is None
    assert payload["is_dimmable"] is False
    assert payload["actual_light_is_on"] is None
    assert payload["actual_light_unavailable"] is False
    assert payload["current_light_pct"] is None
    assert payload["current_light_power_w"] is None
    assert payload["light_power_sensor_entity_id"] is None
    assert payload["sunrise_ramp_minutes"] == 0.0
    assert payload["sunset_ramp_minutes"] == 0.0
    assert payload["mode"] == "normal"
    assert_matches_typeddict(payload, LightCyclePayload, label="no_grow_light")


async def test_live_off_lamp_and_naive_utcnow_clock_guard(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify OFF grow light reports 0.0% and naive utcnow() is normalized to UTC."""
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to("2026-06-15T04:00:00+00:00")

    await setup_widget_tent(
        hass,
        name="Off Lamp Tent",
        with_light=True,
        with_lung_room=False,
        with_irrigation=False,
        phase=GrowthPhase.EARLY_FLOWER.value,
    )
    hass.states.async_set("light.wt_lamp", STATE_OFF)

    with patch(
        "custom_components.kraut_control.frontend.widgets.light_cycle.dt_util.utcnow",
        return_value=datetime(2026, 6, 15, 4, 0),
    ):
        payload = build_light_cycle_response(hass, growbox="Off Lamp Tent", language="en")

    assert payload["found"] is True
    assert payload["actual_light_is_on"] is False
    assert payload["actual_light_unavailable"] is False
    assert payload["current_light_pct"] == 0.0
    assert payload["server_now_utc"] == "2026-06-15T04:00:00+00:00"
    assert_matches_typeddict(payload, LightCyclePayload, label="off_lamp_naive_clock")
