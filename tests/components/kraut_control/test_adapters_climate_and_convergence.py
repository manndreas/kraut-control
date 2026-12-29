"""Tests for climate adapters, unit conversion, quantized convergence, and cold-boot typing."""

from __future__ import annotations

import math
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from types import MappingProxyType
from typing import Final

import pytest
from homeassistant.components.climate import ClimateEntityFeature, HVACMode
from homeassistant.components.cover import CoverEntityFeature
from homeassistant.components.fan import FanEntityFeature
from homeassistant.components.humidifier import HumidifierEntityFeature
from homeassistant.components.valve import ValveEntityFeature
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN, UnitOfTemperature
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er
from homeassistant.util.unit_system import US_CUSTOMARY_SYSTEM
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.adapters import (
    AcInfinityUisAdapter,
    ClimateActuatorAdapter,
    CoverActuatorAdapter,
    FanActuatorAdapter,
    HumidifierActuatorAdapter,
    LightActuatorAdapter,
    ManualOverrideTracker,
    NumberActuatorAdapter,
    RoomVentilationAdapter,
    SelectActuatorAdapter,
    SwitchActuatorAdapter,
    ValveActuatorAdapter,
    WriteGuardConfig,
    build_tent_adapters,
)
from custom_components.kraut_control.const import (
    CONF_DEVICE_BINDINGS,
    CONF_POWER_SENSOR,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_NAME,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine.models import (
    ActuatorCommand,
    ActuatorRole,
    StandbyReleasePolicy,
)
from custom_components.kraut_control.lung_room import (
    LungRoomDomainCoordinator,
    resolve_climate_capabilities,
)

from ._helpers import register_recording_services

_NOW: Final = datetime(2026, 12, 15, 12, 0, tzinfo=UTC)
_NO_GUARD: Final = WriteGuardConfig(min_command_interval_s=0.0)
_CLIMATE_SERVICES: Final[dict[str, tuple[str, ...]]] = {
    "climate": ("set_hvac_mode", "set_temperature"),
}
_TARGET_TEMP_FLAG: Final = int(ClimateEntityFeature.TARGET_TEMPERATURE)
_TARGET_TEMP_RANGE_FLAG: Final = int(ClimateEntityFeature.TARGET_TEMPERATURE_RANGE)


def _make_climate_adapter(
    hass: HomeAssistant,
    entity_id: str,
    *,
    role: ActuatorRole = ActuatorRole.HEATER,
    actuator_id: str | None = None,
    dual_mode: bool = False,
    supports_dry: bool = False,
    override_tracker: ManualOverrideTracker | None = None,
    write_guard: WriteGuardConfig = _NO_GUARD,
    monotonic_fn: Callable[[], float] | None = None,
) -> ClimateActuatorAdapter:
    """Create a ``ClimateActuatorAdapter`` with low-boilerplate test defaults."""
    resolved_id = entity_id if actuator_id is None else actuator_id
    if monotonic_fn is not None:
        return ClimateActuatorAdapter(
            hass,
            actuator_id=resolved_id,
            role=role,
            entity_id=entity_id,
            dual_mode=dual_mode,
            supports_dry=supports_dry,
            override_tracker=override_tracker,
            write_guard=write_guard,
            monotonic_fn=monotonic_fn,
        )
    return ClimateActuatorAdapter(
        hass,
        actuator_id=resolved_id,
        role=role,
        entity_id=entity_id,
        dual_mode=dual_mode,
        supports_dry=supports_dry,
        override_tracker=override_tracker,
        write_guard=write_guard,
    )


@contextmanager
def _fahrenheit_units(hass: HomeAssistant) -> Iterator[None]:
    """Temporarily switch ``hass.config.units`` to US customary (°F) and restore on exit."""
    orig_units = hass.config.units
    hass.config.units = US_CUSTOMARY_SYSTEM
    try:
        assert hass.config.units.temperature_unit == UnitOfTemperature.FAHRENHEIT
        yield
    finally:
        hass.config.units = orig_units


async def test_binary_and_stepped_fan_light_number_switch_convergence(
    hass: HomeAssistant,
) -> None:
    """Verify binary, stepped, dimmable, and numeric entity adapters coalesce and floor cleanly."""
    calls = register_recording_services(
        hass,
        {
            "fan": ("turn_on", "turn_off", "set_percentage"),
            "light": ("turn_on", "turn_off"),
            "number": ("set_value",),
            "switch": ("turn_on", "turn_off"),
        },
    )

    # Binary fan (no SET_SPEED): 45% command converges once ON instead of looping
    hass.states.async_set("fan.bin_exh", "on", {"supported_features": 0})
    bin_fan = FanActuatorAdapter(
        hass,
        actuator_id="fan.bin_exh",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="fan.bin_exh",
        write_guard=_NO_GUARD,
    )
    assert (
        await bin_fan.async_apply(
            ActuatorCommand("fan.bin_exh", ActuatorRole.EXHAUST_FAN, True, level_pct=45.0),
            now_utc=_NOW,
        )
    ).coalesced is True

    # 10-speed fan (percentage_step=10.0) quantized to 30% converges on 25% target
    hass.states.async_set(
        "fan.stepped",
        "on",
        {
            "percentage": 30,
            "percentage_step": 10.0,
            "supported_features": int(FanEntityFeature.SET_SPEED),
        },
    )
    stepped_fan = FanActuatorAdapter(
        hass,
        actuator_id="fan.stepped",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="fan.stepped",
        write_guard=_NO_GUARD,
    )
    assert (
        await stepped_fan.async_apply(
            ActuatorCommand("fan.stepped", ActuatorRole.EXHAUST_FAN, True, level_pct=25.0),
            now_utc=_NOW,
        )
    ).coalesced is True

    # Non-dimmable onoff light and light with supported_color_modes=None coalesce safely
    hass.states.async_set("light.onoff_led", "on", {"supported_color_modes": ["onoff"]})
    onoff_light = LightActuatorAdapter(
        hass,
        actuator_id="light.onoff_led",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="light.onoff_led",
        write_guard=_NO_GUARD,
    )
    assert (
        await onoff_light.async_apply(
            ActuatorCommand("light.onoff_led", ActuatorRole.GROW_LIGHT, True, level_pct=35.0),
            now_utc=_NOW,
        )
    ).coalesced is True

    hass.states.async_set("light.null_modes", "on", {"supported_color_modes": None})
    null_light = LightActuatorAdapter(
        hass,
        actuator_id="light.null_modes",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="light.null_modes",
        write_guard=_NO_GUARD,
    )
    assert (
        await null_light.async_apply(
            ActuatorCommand("light.null_modes", ActuatorRole.GROW_LIGHT, True, level_pct=50.0),
            now_utc=_NOW,
        )
    ).coalesced is True

    # Dimmable light at brightness=31 (~12.16%) with min_dim=12% converges on 4% sunrise command
    hass.states.async_set(
        "light.dim_led",
        "on",
        {"brightness": 31, "supported_color_modes": ["brightness"]},
    )
    dim_light = LightActuatorAdapter(
        hass,
        actuator_id="light.dim_led",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="light.dim_led",
        min_dim_percent=12.0,
        write_guard=_NO_GUARD,
    )
    assert (
        await dim_light.async_apply(
            ActuatorCommand("light.dim_led", ActuatorRole.GROW_LIGHT, True, level_pct=4.0),
            now_utc=_NOW,
        )
    ).coalesced is True

    # Dimmable light missing brightness attribute is not converged -> dispatches
    hass.states.async_set("light.dim_no_attr", "on", {"supported_color_modes": ["brightness"]})
    dim_no_attr = LightActuatorAdapter(
        hass,
        actuator_id="light.dim_no_attr",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="light.dim_no_attr",
        write_guard=_NO_GUARD,
    )
    assert (
        await dim_no_attr.async_apply(
            ActuatorCommand("light.dim_no_attr", ActuatorRole.GROW_LIGHT, True, level_pct=50.0),
            now_utc=_NOW,
        )
    ).dispatched is True

    # Number adapter with coarse step=1.0 (0..10): 24% -> 2.0 converges, bad/nan states do not
    hass.states.async_set("number.ec_fan", "2.0", {"min": 0.0, "max": 10.0, "step": 1.0})
    num_fan = NumberActuatorAdapter(
        hass,
        actuator_id="number.ec_fan",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="number.ec_fan",
        write_guard=_NO_GUARD,
    )
    assert (
        await num_fan.async_apply(
            ActuatorCommand("number.ec_fan", ActuatorRole.EXHAUST_FAN, True, level_pct=24.0),
            now_utc=_NOW,
        )
    ).coalesced is True
    for bad_state in ("bad", "nan"):
        hass.states.async_set("number.ec_fan", bad_state)
        assert (
            num_fan.is_converged_with(
                ActuatorCommand("number.ec_fan", ActuatorRole.EXHAUST_FAN, True, level_pct=20.0)
            )
            is False
        )

    # Number adapter never quantizes positive turn_on=True to min_v (OFF)
    hass.states.async_set("number.ec_ten_step", "0", {"min": 0, "max": 10, "step": 1})
    num_ec = NumberActuatorAdapter(
        hass,
        actuator_id="number.ec_ten_step",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="number.ec_ten_step",
        write_guard=_NO_GUARD,
    )
    res_ec = await num_ec.async_apply(
        ActuatorCommand("number.ec_ten_step", ActuatorRole.EXHAUST_FAN, True, level_pct=4.0),
        now_utc=_NOW,
    )
    assert res_ec.dispatched is True
    assert calls[-1].data["value"] == 1.0

    # Nullable number bounds default safely on readback
    hass.states.async_set("number.null_bounds", "50", {"min": None, "max": None, "step": None})
    num_null = NumberActuatorAdapter(
        hass,
        actuator_id="number.null_bounds",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="number.null_bounds",
        write_guard=_NO_GUARD,
    )
    assert num_null.read_snapshot(now_utc=_NOW).level_pct == pytest.approx(50.0)

    # Binary switch converges cleanly even when controller attaches a target_level (e.g. 24.5 °C)
    hass.states.async_set("switch.heater_plug", "on")
    sw_plug = SwitchActuatorAdapter(
        hass,
        actuator_id="switch.heater_plug",
        role=ActuatorRole.HEATER,
        entity_id="switch.heater_plug",
        write_guard=_NO_GUARD,
    )
    assert (
        await sw_plug.async_apply(
            ActuatorCommand("switch.heater_plug", ActuatorRole.HEATER, True, level_pct=24.5),
            now_utc=_NOW,
        )
    ).coalesced is True


async def test_select_and_uis_option_resolution_and_convergence(
    hass: HomeAssistant,
) -> None:
    """Verify Select and AC Infinity UIS option matching, casing, and quantized convergence."""
    calls = register_recording_services(
        hass,
        {
            "number": ("set_value",),
            "select": ("select_option",),
        },
    )

    # Custom non-Meltem options ["off", "eco", "boost"]: 75% -> "boost"
    hass.states.async_set("select.custom_fan", "off", {"options": ["off", "eco", "boost"]})
    custom_sel = SelectActuatorAdapter(
        hass,
        actuator_id="select.custom_fan",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="select.custom_fan",
        write_guard=_NO_GUARD,
    )
    assert custom_sel.read_snapshot(now_utc=_NOW).is_on is False
    r_sel1 = await custom_sel.async_apply(
        ActuatorCommand("select.custom_fan", ActuatorRole.EXHAUST_FAN, True, level_pct=75.0),
        now_utc=_NOW,
    )
    assert r_sel1.dispatched is True
    assert calls[-1].data["option"] == "boost"
    hass.states.async_set("select.custom_fan", "boost", {"options": ["off", "eco", "boost"]})
    assert (
        await custom_sel.async_apply(
            ActuatorCommand("select.custom_fan", ActuatorRole.EXHAUST_FAN, True, level_pct=75.0),
            now_utc=_NOW,
        )
    ).coalesced is True

    # Meltem-style options containing "inactive"
    hass.states.async_set(
        "select.custom_fan",
        "low",
        {"options": ["inactive", "low", "high"]},
    )
    assert (
        await custom_sel.async_apply(
            ActuatorCommand("select.custom_fan", ActuatorRole.EXHAUST_FAN, True, level_pct=30.0),
            now_utc=_NOW,
        )
    ).coalesced is True

    # Case-insensitive preset_mode resolution against title-cased options
    hass.states.async_set("select.cased_fan", "Off", {"options": ["Off", "Low", "High"]})
    sel_cased = SelectActuatorAdapter(
        hass,
        actuator_id="select.cased_fan",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="select.cased_fan",
        write_guard=_NO_GUARD,
    )
    calls.clear()
    res_sel = await sel_cased.async_apply(
        ActuatorCommand("select.cased_fan", ActuatorRole.EXHAUST_FAN, True, preset_mode="high"),
        now_utc=_NOW,
    )
    assert res_sel.dispatched is True
    assert calls[-1].data["option"] == "High"
    hass.states.async_set("select.cased_fan", "High", {"options": ["Off", "Low", "High"]})
    assert (
        await sel_cased.async_apply(
            ActuatorCommand("select.cased_fan", ActuatorRole.EXHAUST_FAN, True, preset_mode="high"),
            now_utc=_NOW,
        )
    ).coalesced is True

    # AC Infinity UIS at step 2 (20%) converges on 25% command and on OFF at 0/"Off"
    hass.states.async_set("number.uis_conv", "2", {"min": 0, "max": 10})
    hass.states.async_set("select.uis_conv_mode", "On")
    uis_conv = AcInfinityUisAdapter(
        hass,
        actuator_id="uis_conv",
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.uis_conv",
        mode_select_entity_id="select.uis_conv_mode",
        write_guard=_NO_GUARD,
    )
    assert (
        await uis_conv.async_apply(
            ActuatorCommand("uis_conv", ActuatorRole.EXHAUST_FAN, True, level_pct=25.0),
            now_utc=_NOW,
        )
    ).coalesced is True
    hass.states.async_set("number.uis_conv", "0", {"min": 0, "max": 10})
    hass.states.async_set("select.uis_conv_mode", "Off")
    assert (
        await uis_conv.async_apply(
            ActuatorCommand("uis_conv", ActuatorRole.EXHAUST_FAN, False),
            now_utc=_NOW,
        )
    ).coalesced is True
    for bad_state in ("bad", "nan"):
        hass.states.async_set("number.uis_conv", bad_state)
        assert (
            uis_conv.is_converged_with(ActuatorCommand("uis_conv", ActuatorRole.EXHAUST_FAN, False))
            is False
        )

    # AC Infinity UIS lowercase option resolution ("off"/"on"/"auto")
    hass.states.async_set("number.uis_lc", "0", {"min": 0, "max": 10})
    hass.states.async_set("select.uis_lc_mode", "off", {"options": ["off", "on", "auto"]})
    uis_lc = AcInfinityUisAdapter(
        hass,
        actuator_id="uis_lc",
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.uis_lc",
        mode_select_entity_id="select.uis_lc_mode",
        write_guard=_NO_GUARD,
    )
    calls.clear()
    res_uis_lc = await uis_lc.async_apply(
        ActuatorCommand("uis_lc", ActuatorRole.EXHAUST_FAN, True, level_pct=50.0),
        now_utc=_NOW,
    )
    assert res_uis_lc.dispatched is True
    assert [(c.service, c.data) for c in calls] == [
        ("select_option", {"entity_id": "select.uis_lc_mode", "option": "on"}),
        ("set_value", {"entity_id": "number.uis_lc", "value": 5}),
    ]
    hass.states.async_set("select.uis_lc_mode", "on", {"options": ["off", "on", "auto"]})
    hass.states.async_set("number.uis_lc", "5", {"min": 0, "max": 10})
    assert (
        await uis_lc.async_apply(
            ActuatorCommand("uis_lc", ActuatorRole.EXHAUST_FAN, True, level_pct=50.0),
            now_utc=_NOW,
        )
    ).coalesced is True


async def test_humidifier_cover_and_valve_convergence_and_echoes(
    hass: HomeAssistant,
) -> None:
    """Verify humidifier clamping/modes, cover/valve convergence, and transitional valve echoes."""
    calls = register_recording_services(
        hass,
        {
            "humidifier": ("turn_on", "turn_off", "set_humidity", "set_mode"),
            "valve": ("open_valve", "close_valve", "set_valve_position"),
            "cover": ("open_cover", "close_cover", "set_cover_position"),
        },
    )

    # Humidifier min/max clamping & mode attribute convergence
    hass.states.async_set(
        "humidifier.clamp",
        "on",
        {
            "humidity": 40,
            "min_humidity": 40,
            "max_humidity": 70,
            "mode": "eco",
            "supported_features": int(HumidifierEntityFeature.MODES),
        },
    )
    hum_clamp = HumidifierActuatorAdapter(
        hass,
        actuator_id="humidifier.clamp",
        role=ActuatorRole.HUMIDIFIER,
        entity_id="humidifier.clamp",
        write_guard=_NO_GUARD,
    )
    # 30% clamps to min_humidity 40% and mode matches "eco" -> converged
    assert (
        await hum_clamp.async_apply(
            ActuatorCommand(
                "humidifier.clamp",
                ActuatorRole.HUMIDIFIER,
                True,
                level_pct=30.0,
                preset_mode="eco",
            ),
            now_utc=_NOW,
        )
    ).coalesced is True
    # Different mode "boost" is not converged -> dispatches clamped humidity + mode
    assert (
        await hum_clamp.async_apply(
            ActuatorCommand(
                "humidifier.clamp",
                ActuatorRole.HUMIDIFIER,
                True,
                level_pct=30.0,
                preset_mode="boost",
            ),
            now_utc=_NOW,
        )
    ).dispatched is True
    assert calls[-2].data["humidity"] == 40
    assert calls[-1].data["mode"] == "boost"

    # Inverted bounds fallback safely; OFF and attribute-less ON coalesce cleanly
    hass.states.async_set("humidifier.clamp", "off", {"min_humidity": 80, "max_humidity": 20})
    assert hum_clamp._clamped_humidity(hass.states.get("humidifier.clamp"), 55.0) == 55
    assert (
        await hum_clamp.async_apply(
            ActuatorCommand("humidifier.clamp", ActuatorRole.HUMIDIFIER, False),
            now_utc=_NOW,
        )
    ).coalesced is True
    hass.states.async_set("humidifier.clamp", "on", {})
    assert (
        await hum_clamp.async_apply(
            ActuatorCommand("humidifier.clamp", ActuatorRole.HUMIDIFIER, True, level_pct=55.0),
            now_utc=_NOW,
        )
    ).coalesced is True

    # Cover binary & positioned convergence
    hass.states.async_set("cover.bin", "closed", {"supported_features": 0})
    cov_bin = CoverActuatorAdapter(
        hass,
        actuator_id="cover.bin",
        role=ActuatorRole.SHADING_COVER,
        entity_id="cover.bin",
        write_guard=_NO_GUARD,
    )
    assert (
        await cov_bin.async_apply(
            ActuatorCommand("cover.bin", ActuatorRole.SHADING_COVER, True, level_pct=85.0),
            now_utc=_NOW,
        )
    ).coalesced is True
    hass.states.async_set("cover.bin", "open", {"supported_features": 0})
    assert (
        await cov_bin.async_apply(
            ActuatorCommand("cover.bin", ActuatorRole.SHADING_COVER, True, level_pct=0.0),
            now_utc=_NOW,
        )
    ).coalesced is True
    hass.states.async_set(
        "cover.pos",
        "open",
        {"current_position": 15, "supported_features": int(CoverEntityFeature.SET_POSITION)},
    )
    cov_pos = CoverActuatorAdapter(
        hass,
        actuator_id="cover.pos",
        role=ActuatorRole.SHADING_COVER,
        entity_id="cover.pos",
        write_guard=_NO_GUARD,
    )
    assert (
        await cov_pos.async_apply(
            ActuatorCommand("cover.pos", ActuatorRole.SHADING_COVER, True, level_pct=85.0),
            now_utc=_NOW,
        )
    ).coalesced is True

    # Valve binary & positioned convergence
    hass.states.async_set("valve.bin", "open", {"supported_features": 0})
    val_bin = ValveActuatorAdapter(
        hass,
        actuator_id="valve.bin",
        role=ActuatorRole.IRRIGATION_VALVE,
        entity_id="valve.bin",
        write_guard=_NO_GUARD,
    )
    assert (
        await val_bin.async_apply(
            ActuatorCommand("valve.bin", ActuatorRole.IRRIGATION_VALVE, True, level_pct=50.0),
            now_utc=_NOW,
        )
    ).coalesced is True
    hass.states.async_set(
        "valve.pos",
        "open",
        {"current_position": 80, "supported_features": int(ValveEntityFeature.SET_POSITION)},
    )
    val_pos = ValveActuatorAdapter(
        hass,
        actuator_id="valve.pos",
        role=ActuatorRole.IRRIGATION_VALVE,
        entity_id="valve.pos",
        write_guard=_NO_GUARD,
    )
    assert (
        await val_pos.async_apply(
            ActuatorCommand("valve.pos", ActuatorRole.IRRIGATION_VALVE, True, level_pct=80.0),
            now_utc=_NOW,
        )
    ).coalesced is True
    hass.states.async_set("valve.pos", "closed", {"supported_features": 0})
    assert (
        await val_pos.async_apply(
            ActuatorCommand("valve.pos", ActuatorRole.IRRIGATION_VALVE, False),
            now_utc=_NOW,
        )
    ).coalesced is True

    # Transitional valve echo ("opening") past echo window does NOT trigger Manual Hold
    clock = [100.0]
    tracker = ManualOverrideTracker(
        hass, hold_minutes=30.0, echo_suppression_seconds=3.0, monotonic_fn=lambda: clock[0]
    )
    hass.states.async_set("valve.motor", "closed", {"supported_features": 0})
    valve_m = ValveActuatorAdapter(
        hass,
        actuator_id="valve.motor",
        role=ActuatorRole.IRRIGATION_VALVE,
        entity_id="valve.motor",
        override_tracker=tracker,
        write_guard=_NO_GUARD,
    )
    tracker.async_start()
    try:
        await valve_m.async_apply(
            ActuatorCommand("valve.motor", ActuatorRole.IRRIGATION_VALVE, True),
            now_utc=_NOW,
        )
        clock[0] = 106.0
        hass.states.async_set("valve.motor", "opening", {"supported_features": 0})
        await hass.async_block_till_done()
        assert tracker.is_on_hold("valve.motor") is False
    finally:
        tracker.async_stop()


async def test_room_ventilation_convergence_standby_and_error_resilience(
    hass: HomeAssistant,
) -> None:
    """Verify RoomVentilationAdapter convergence, step floor, standby matching, and error handling."""
    calls = register_recording_services(
        hass,
        {
            "fan": ("turn_on", "turn_off", "set_percentage", "set_preset_mode"),
            "number": ("set_value",),
            "select": ("select_option",),
        },
    )

    # Select & single/stepped fan convergence
    hass.states.async_set("select.meltem_conv", "high")
    rv_conv = RoomVentilationAdapter(
        hass,
        actuator_id="rv_conv",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="select.meltem_conv",
        write_guard=_NO_GUARD,
    )
    assert (
        await rv_conv.async_apply(
            ActuatorCommand("rv_conv", ActuatorRole.ROOM_VENTILATION, True, level_pct=75.0),
            now_utc=_NOW,
        )
    ).coalesced is True
    assert (
        await rv_conv.async_apply(
            ActuatorCommand("rv_conv", ActuatorRole.ROOM_VENTILATION, True, preset_mode="high"),
            now_utc=_NOW,
        )
    ).coalesced is True

    hass.states.async_set(
        "fan.rv_fan_conv",
        "on",
        {"percentage": 75, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    rv_fan_conv = RoomVentilationAdapter(
        hass,
        actuator_id="rv_fan_conv",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.rv_fan_conv",
        write_guard=_NO_GUARD,
    )
    assert (
        await rv_fan_conv.async_apply(
            ActuatorCommand("rv_fan_conv", ActuatorRole.ROOM_VENTILATION, True, level_pct=75.0),
            now_utc=_NOW,
        )
    ).coalesced is True

    hass.states.async_set(
        "fan.room_stepped",
        "on",
        {
            "percentage": 66,
            "percentage_step": 33.33,
            "supported_features": int(FanEntityFeature.SET_SPEED),
        },
    )
    rv_stepped = RoomVentilationAdapter(
        hass,
        actuator_id="rv_stepped",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.room_stepped",
        write_guard=_NO_GUARD,
    )
    assert (
        await rv_stepped.async_apply(
            ActuatorCommand("rv_stepped", ActuatorRole.ROOM_VENTILATION, True, level_pct=75.0),
            now_utc=_NOW,
        )
    ).coalesced is True

    # Number HRV (0..4, step=1) at 10% sets Stufe 1 (not 0=OFF)
    hass.states.async_set("number.kwl_four_step", "0", {"min": 0, "max": 4, "step": 1})
    rv_num = RoomVentilationAdapter(
        hass,
        actuator_id="rv_num_step",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="number.kwl_four_step",
        write_guard=_NO_GUARD,
    )
    res_kwl = await rv_num.async_apply(
        ActuatorCommand("rv_num_step", ActuatorRole.ROOM_VENTILATION, True, level_pct=10.0),
        now_utc=_NOW,
    )
    assert res_kwl.dispatched is True
    assert calls[-1].data["value"] == 1.0

    # Custom non-Meltem options & RELEASE_ONLY snapshot restore
    hass.states.async_set(
        "select.custom_hrv", "eco", {"options": ["off", "eco", "normal", "boost"]}
    )
    rv_custom = RoomVentilationAdapter(
        hass,
        actuator_id="rv_custom",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="select.custom_hrv",
        write_guard=_NO_GUARD,
    )
    assert rv_custom.read_snapshot(now_utc=_NOW).is_on is True
    assert rv_custom.capture_transient_snapshot() is not None
    await rv_custom.async_apply(
        ActuatorCommand("rv_custom", ActuatorRole.ROOM_VENTILATION, True, level_pct=100.0),
        now_utc=_NOW,
    )
    assert calls[-1].data["option"] == "boost"
    assert await rv_custom.async_apply_standby(StandbyReleasePolicy.RELEASE_ONLY) is True
    assert calls[-1].data["option"] == "eco"
    assert rv_custom.has_transient_snapshot is False

    # Dual-fan convergence checks BOTH supply and extract fans
    hass.states.async_set(
        "fan.hrv_a",
        "on",
        {"percentage": 80, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    hass.states.async_set(
        "fan.hrv_b",
        "on",
        {"percentage": 40, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    rv_dual = RoomVentilationAdapter(
        hass,
        actuator_id="rv_dual",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.hrv_a",
        extract_fan_entity_id="fan.hrv_b",
        write_guard=_NO_GUARD,
    )
    assert (
        await rv_dual.async_apply(
            ActuatorCommand("rv_dual", ActuatorRole.ROOM_VENTILATION, True, level_pct=80.0),
            now_utc=_NOW,
        )
    ).dispatched is True
    hass.states.async_set(
        "fan.hrv_b",
        "on",
        {"percentage": 80, "supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    assert (
        await rv_dual.async_apply(
            ActuatorCommand("rv_dual", ActuatorRole.ROOM_VENTILATION, True, level_pct=80.0),
            now_utc=_NOW,
        )
    ).coalesced is True

    # Meltem options, preset fan, and binary fan convergence
    hass.states.async_set(
        "select.meltem_opts",
        "eco",
        {"options": ["inactive", "eco", "boost"]},
    )
    rv_meltem_opts = RoomVentilationAdapter(
        hass,
        actuator_id="rv_meltem_opts",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="select.meltem_opts",
        write_guard=_NO_GUARD,
    )
    assert (
        await rv_meltem_opts.async_apply(
            ActuatorCommand("rv_meltem_opts", ActuatorRole.ROOM_VENTILATION, True, level_pct=40.0),
            now_utc=_NOW,
        )
    ).coalesced is True

    hass.states.async_set(
        "fan.bin_hrv",
        "on",
        {"preset_mode": "auto", "supported_features": int(FanEntityFeature.PRESET_MODE)},
    )
    rv_bin = RoomVentilationAdapter(
        hass,
        actuator_id="rv_bin",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.bin_hrv",
        write_guard=_NO_GUARD,
    )
    assert (
        await rv_bin.async_apply(
            ActuatorCommand("rv_bin", ActuatorRole.ROOM_VENTILATION, True, preset_mode="auto"),
            now_utc=_NOW,
        )
    ).coalesced is True
    hass.states.async_set("fan.bin_hrv", "on", {"supported_features": 0})
    assert (
        await rv_bin.async_apply(
            ActuatorCommand("rv_bin", ActuatorRole.ROOM_VENTILATION, True, level_pct=75.0),
            now_utc=_NOW,
        )
    ).coalesced is True
    hass.states.async_set("fan.bin_hrv", "off", {"supported_features": 0})
    assert (
        await rv_bin.async_apply(
            ActuatorCommand("rv_bin", ActuatorRole.ROOM_VENTILATION, True, level_pct=0.0),
            now_utc=_NOW,
        )
    ).coalesced is True
    assert (
        await rv_bin.async_apply(
            ActuatorCommand("rv_bin", ActuatorRole.ROOM_VENTILATION, True, level_pct=50.0),
            now_utc=_NOW,
        )
    ).dispatched is True

    # Standby matches select options case-insensitively, skips invalid presets, and falls back on fans
    hass.states.async_set("select.cased_hrv", "High", {"options": ["Off", "Low", "High"]})
    rv_cased = RoomVentilationAdapter(
        hass,
        actuator_id="rv_cased",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="select.cased_hrv",
        write_guard=_NO_GUARD,
    )
    assert (
        await rv_cased.async_apply_standby(
            StandbyReleasePolicy.APPLY_BASELINE_PRESET, baseline_preset="low"
        )
        is True
    )
    assert calls[-1].data["option"] == "Low"
    assert (
        await rv_cased.async_apply_standby(
            StandbyReleasePolicy.APPLY_BASELINE_PRESET, baseline_preset="nonexistent"
        )
        is False
    )

    hass.states.async_set(
        "fan.no_low_preset",
        "on",
        {
            "preset_modes": ["auto", "sleep"],
            "supported_features": int(FanEntityFeature.PRESET_MODE),
        },
    )
    rv_fallback = RoomVentilationAdapter(
        hass,
        actuator_id="rv_fallback",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="fan.no_low_preset",
        write_guard=_NO_GUARD,
    )
    assert (
        await rv_fallback.async_apply_standby(
            StandbyReleasePolicy.APPLY_BASELINE_PRESET, baseline_preset="low"
        )
        is True
    )
    assert calls[-1].service == "turn_on"
    rv_fallback.clear_transient_snapshot()

    # ServiceNotFound resilience on restore/standby keeps transient snapshot intact
    hass.services.async_remove("select", "select_option")
    hass.states.async_set("select.custom_hrv", "eco", {"options": ["off", "eco", "boost"]})
    rv_custom.capture_transient_snapshot()
    assert await rv_custom.async_restore_transient_snapshot() is False
    assert rv_custom.has_transient_snapshot is True
    assert await rv_custom.async_apply_standby(StandbyReleasePolicy.APPLY_BASELINE_PRESET) is False


async def test_power_unit_normalization_and_factory_power_dedup(
    hass: HomeAssistant,
) -> None:
    """Verify kW/mW power scaling and deduplicated entry-level power sensors in build_tent_adapters."""
    hass.states.async_set("switch.lamp", "on")
    hass.states.async_set("sensor.lamp_kw", "0.35", {"unit_of_measurement": "kW"})
    sw_kw = SwitchActuatorAdapter(
        hass,
        actuator_id="switch.lamp",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="switch.lamp",
        power_sensor_entity_id="sensor.lamp_kw",
        write_guard=_NO_GUARD,
    )
    assert sw_kw.read_snapshot(now_utc=_NOW).power_w == pytest.approx(350.0)
    hass.states.async_set("sensor.lamp_kw", "500", {"unit_of_measurement": "mW"})
    assert sw_kw.read_snapshot(now_utc=_NOW).power_w == pytest.approx(0.5)

    built_dedup = build_tent_adapters(
        hass,
        data={
            CONF_DEVICE_BINDINGS: [
                {"role": "grow_light", "control": "switch.lamp"},
                {
                    "role": "exhaust_fan",
                    "control": "fan.exh",
                    "power_sensor": "sensor.lamp_kw",
                },
            ]
        },
        options={CONF_POWER_SENSOR: "sensor.lamp_kw"},
        override_tracker=ManualOverrideTracker(hass),
    )
    assert built_dedup["fan.exh"].read_snapshot(now_utc=_NOW).power_w is None


async def test_adapters_handle_non_finite_level_pct_safely(
    hass: HomeAssistant,
) -> None:
    """Verify non-finite level_pct (NaN / Inf) never crashes or leaks into service payloads."""
    calls = register_recording_services(
        hass,
        {
            "fan": ("turn_on", "turn_off", "set_percentage", "set_preset_mode"),
            "light": ("turn_on", "turn_off"),
            "number": ("set_value",),
            "select": ("select_option",),
            "humidifier": ("turn_on", "turn_off", "set_humidity", "set_mode"),
            "climate": ("set_hvac_mode", "set_temperature"),
            "valve": ("open_valve", "close_valve", "set_valve_position"),
            "cover": ("open_cover", "close_cover", "set_cover_position"),
        },
    )

    hass.states.async_set(
        "fan.nan_safe",
        "off",
        {"supported_features": int(FanEntityFeature.SET_SPEED)},
    )
    hass.states.async_set("light.nan_safe", "off", {"supported_color_modes": ["brightness"]})
    hass.states.async_set("number.nan_safe", "0", {"min": 0, "max": 100, "step": 1})
    hass.states.async_set("select.nan_safe", "Off", {"options": ["Off", "Low", "High"]})
    hass.states.async_set(
        "humidifier.nan_safe",
        "off",
        {
            "min_humidity": 30,
            "max_humidity": 80,
            "supported_features": int(HumidifierEntityFeature.MODES),
        },
    )
    hass.states.async_set(
        "climate.nan_safe",
        HVACMode.OFF,
        {
            "hvac_modes": [HVACMode.OFF, HVACMode.HEAT],
            "supported_features": _TARGET_TEMP_FLAG,
        },
    )
    hass.states.async_set(
        "valve.nan_safe",
        "closed",
        {"supported_features": int(ValveEntityFeature.SET_POSITION)},
    )
    hass.states.async_set(
        "cover.nan_safe",
        "open",
        {"current_position": 100, "supported_features": int(CoverEntityFeature.SET_POSITION)},
    )
    hass.states.async_set("number.uis_nan", "0", {"min": 0, "max": 10})
    nan_adapters = (
        FanActuatorAdapter(
            hass,
            actuator_id="fan.nan_safe",
            role=ActuatorRole.EXHAUST_FAN,
            entity_id="fan.nan_safe",
            write_guard=_NO_GUARD,
        ),
        LightActuatorAdapter(
            hass,
            actuator_id="light.nan_safe",
            role=ActuatorRole.GROW_LIGHT,
            entity_id="light.nan_safe",
            write_guard=_NO_GUARD,
        ),
        NumberActuatorAdapter(
            hass,
            actuator_id="number.nan_safe",
            role=ActuatorRole.EXHAUST_FAN,
            entity_id="number.nan_safe",
            write_guard=_NO_GUARD,
        ),
        SelectActuatorAdapter(
            hass,
            actuator_id="select.nan_safe",
            role=ActuatorRole.EXHAUST_FAN,
            entity_id="select.nan_safe",
            write_guard=_NO_GUARD,
        ),
        HumidifierActuatorAdapter(
            hass,
            actuator_id="humidifier.nan_safe",
            role=ActuatorRole.HUMIDIFIER,
            entity_id="humidifier.nan_safe",
            write_guard=_NO_GUARD,
        ),
        _make_climate_adapter(hass, "climate.nan_safe", role=ActuatorRole.HEATER),
        ValveActuatorAdapter(
            hass,
            actuator_id="valve.nan_safe",
            role=ActuatorRole.IRRIGATION_VALVE,
            entity_id="valve.nan_safe",
            write_guard=_NO_GUARD,
        ),
        CoverActuatorAdapter(
            hass,
            actuator_id="cover.nan_safe",
            role=ActuatorRole.SHADING_COVER,
            entity_id="cover.nan_safe",
            write_guard=_NO_GUARD,
        ),
        AcInfinityUisAdapter(
            hass,
            actuator_id="number.uis_nan",
            role=ActuatorRole.EXHAUST_FAN,
            speed_number_entity_id="number.uis_nan",
            write_guard=_NO_GUARD,
        ),
        RoomVentilationAdapter(
            hass,
            actuator_id="rv_nan",
            role=ActuatorRole.ROOM_VENTILATION,
            primary_entity_id="fan.nan_safe",
            write_guard=_NO_GUARD,
        ),
    )

    for bad_level in (float("nan"), float("inf"), float("-inf")):
        for ad in nan_adapters:
            res = await ad.async_apply(
                ActuatorCommand(ad.actuator_id, ad.role, True, level_pct=bad_level),
                now_utc=_NOW,
            )
            assert res.failed is False

    assert calls, "Expected adapters to dispatch safe fallback commands"
    for call in calls:
        for val in call.data.values():
            if isinstance(val, float):
                assert math.isfinite(val), (
                    f"Non-finite float leaked in {call.domain}.{call.service}"
                )
    climate_calls = [c for c in calls if c.domain == "climate"]
    assert climate_calls
    assert all(c.service == "set_hvac_mode" for c in climate_calls)


async def test_climate_unavailable_and_missing_state_snapshots(
    hass: HomeAssistant,
) -> None:
    """Verify missing, unavailable, unknown, and unsupported-DRY climate states read safely."""
    ad = _make_climate_adapter(hass, "climate.missing_unit", role=ActuatorRole.HEATER)

    for raw_state in (None, STATE_UNAVAILABLE, STATE_UNKNOWN):
        if raw_state is not None:
            hass.states.async_set("climate.missing_unit", raw_state, {"temperature": 23.0})
        snap = ad.read_snapshot(now_utc=_NOW)
        assert snap.is_on is False
        assert snap.level_pct is None
        assert snap.last_changed_at is None
        assert snap.preset_mode is None
        assert (
            ad.is_converged_with(
                ActuatorCommand("climate.missing_unit", ActuatorRole.HEATER, True, level_pct=23.0)
            )
            is False
        )
        assert (
            ad.is_converged_with(
                ActuatorCommand("climate.missing_unit", ActuatorRole.HEATER, False)
            )
            is False
        )

    # Without supports_dry=True, live DRY state reports neither active nor preset_mode="dry"
    hass.states.async_set("climate.missing_unit", HVACMode.DRY, {"temperature": 23.0})
    snap_dry = ad.read_snapshot(now_utc=_NOW)
    assert snap_dry.is_on is False
    assert snap_dry.preset_mode is None


async def test_climate_mode_mismatch_dry_safety_shared_roles_and_rate_limit(
    hass: HomeAssistant,
) -> None:
    """Verify DRY safety, HEAT/COOL mismatch detection, shared IDs, and preset rate-limit bypass."""
    calls = register_recording_services(hass, _CLIMATE_SERVICES)

    # COOLER command detects when shared mini-split is currently in HEAT mode at same temp
    hass.states.async_set("climate.split", HVACMode.HEAT, {"temperature": 23.0})
    clim_split = _make_climate_adapter(hass, "climate.split", role=ActuatorRole.COOLER)
    r_switch_cool = await clim_split.async_apply(
        ActuatorCommand("climate.split", ActuatorRole.COOLER, True, level_pct=23.0),
        now_utc=_NOW,
    )
    assert r_switch_cool.dispatched is True
    assert [(c.service, c.data) for c in calls] == [
        ("set_hvac_mode", {"entity_id": "climate.split", "hvac_mode": "cool"}),
        ("set_temperature", {"entity_id": "climate.split", "temperature": 23.0}),
    ]

    # DEHUMIDIFIER command never passes RH% to set_temperature
    hass.states.async_set("climate.split", HVACMode.OFF)
    calls.clear()
    r_dry = await clim_split.async_apply(
        ActuatorCommand("climate.split", ActuatorRole.DEHUMIDIFIER, True, level_pct=52.0),
        now_utc=_NOW,
    )
    assert r_dry.dispatched is True
    assert [(c.service, c.data) for c in calls] == [
        ("set_hvac_mode", {"entity_id": "climate.split", "hvac_mode": "dry"}),
    ]

    # Thermal role with explicit preset_mode="dry" also never sends set_temperature
    hass.states.async_set(
        "climate.ac_dry_preset",
        HVACMode.OFF,
        {
            "hvac_modes": [HVACMode.OFF, HVACMode.COOL, HVACMode.DRY],
            "supported_features": _TARGET_TEMP_FLAG,
        },
    )
    ac_dry_preset = _make_climate_adapter(
        hass, "climate.ac_dry_preset", role=ActuatorRole.COOLER, supports_dry=True
    )
    calls.clear()
    res_dry_preset = await ac_dry_preset.async_apply(
        ActuatorCommand(
            "climate.ac_dry_preset",
            ActuatorRole.COOLER,
            True,
            level_pct=22.0,
            preset_mode="dry",
        ),
        now_utc=_NOW,
    )
    assert res_dry_preset.dispatched is True
    assert [(c.service, c.data["hvac_mode"]) for c in calls] == [("set_hvac_mode", "dry")]

    # Shared heater == cooler in build_tent_adapters creates two distinct logical IDs
    shared_built = build_tent_adapters(
        hass,
        data={
            CONF_DEVICE_BINDINGS: [
                {"role": "heater", "control": "climate.split"},
                {"role": "cooler", "control": "climate.split"},
            ]
        },
        options={},
        override_tracker=ManualOverrideTracker(hass),
    )
    assert set(shared_built) == {"climate.split", "cooler:climate.split"}

    # Role-aware _read_hardware_state prevents shared heater/cooler clash
    hass.states.async_set("climate.shared", HVACMode.HEAT, {"temperature": 24.0})
    clim_heat = _make_climate_adapter(hass, "climate.shared", role=ActuatorRole.HEATER)
    clim_cool = _make_climate_adapter(
        hass, "climate.shared", role=ActuatorRole.COOLER, actuator_id="cooler:climate.shared"
    )
    assert clim_heat.read_snapshot(now_utc=_NOW).is_on is True
    assert clim_cool.read_snapshot(now_utc=_NOW).is_on is False

    # Convergence branches: COOL within temp deadband, DRY ignoring RH%, and OFF
    hass.states.async_set("climate.split", HVACMode.COOL, {"temperature": 23.0})
    assert (
        await clim_split.async_apply(
            ActuatorCommand("climate.split", ActuatorRole.COOLER, True, level_pct=23.1),
            now_utc=_NOW,
        )
    ).coalesced is True
    hass.states.async_set("climate.split", HVACMode.DRY)
    assert (
        await clim_split.async_apply(
            ActuatorCommand("climate.split", ActuatorRole.DEHUMIDIFIER, True, level_pct=52.0),
            now_utc=_NOW,
        )
    ).coalesced is True
    hass.states.async_set("climate.split", HVACMode.OFF)
    assert (
        await clim_split.async_apply(
            ActuatorCommand("climate.split", ActuatorRole.COOLER, False),
            now_utc=_NOW,
        )
    ).coalesced is True

    # Rate-limiter allows preset_mode flips (heat -> cool) immediately inside min_command_interval_s
    clock = [100.0]
    hass.states.async_set("climate.split_rl", HVACMode.OFF)
    split_rl = _make_climate_adapter(
        hass,
        "climate.split_rl",
        role=ActuatorRole.HEATER,
        write_guard=WriteGuardConfig(min_command_interval_s=30.0),
        monotonic_fn=lambda: clock[0],
    )
    assert (
        await split_rl.async_apply(
            ActuatorCommand(
                "climate.split_rl", ActuatorRole.HEATER, True, level_pct=24.0, preset_mode="heat"
            ),
            now_utc=_NOW,
        )
    ).dispatched is True
    clock[0] = 105.0
    hass.states.async_set("climate.split_rl", HVACMode.HEAT, {"temperature": 24.0})
    assert (
        await split_rl.async_apply(
            ActuatorCommand(
                "climate.split_rl", ActuatorRole.COOLER, True, level_pct=22.0, preset_mode="cool"
            ),
            now_utc=_NOW,
        )
    ).dispatched is True


async def test_climate_ui_capability_and_role_updates(hass: HomeAssistant) -> None:
    """Verify climate UI capability reporting and sticky supports_dry across role updates."""
    dehum_clim = _make_climate_adapter(hass, "climate.dry_unit", role=ActuatorRole.DEHUMIDIFIER)
    assert dehum_clim.ui_capability_kind() == "binary"
    assert dehum_clim.supports_dry is True

    role_clim = _make_climate_adapter(hass, "climate.role_sync", role=ActuatorRole.HEATER)
    assert role_clim.ui_capability_kind() == "temperature"
    assert role_clim.supports_dry is False
    role_clim.update_climate_role(ActuatorRole.DEHUMIDIFIER, dual_mode=False)
    assert role_clim.supports_dry is True
    assert role_clim.ui_capability_kind() == "binary"

    # Switching back to a thermal role keeps supports_dry=True
    role_clim.update_climate_role(ActuatorRole.COOLER, dual_mode=True)
    assert role_clim.supports_dry is True
    assert role_clim.is_dual_mode is True
    assert role_clim.ui_capability_kind() == "temperature"


async def test_climate_bounds_clamping_normalization_and_step_deadband(
    hass: HomeAssistant,
) -> None:
    """Verify min/max clamping, mode/preset normalization, negative-zero, and step deadbands."""
    calls = register_recording_services(hass, _CLIMATE_SERVICES)

    # Clamps temp to [min_temp, max_temp], handles missing temp, and rejects unsupported modes
    hass.states.async_set(
        "climate.trv",
        HVACMode.HEAT,
        {"hvac_modes": [HVACMode.HEAT, HVACMode.OFF], "min_temp": 16.0, "max_temp": 26.0},
    )
    trv = _make_climate_adapter(hass, "climate.trv", role=ActuatorRole.HEATER)
    r_clamp = await trv.async_apply(
        ActuatorCommand("climate.trv", ActuatorRole.HEATER, True, level_pct=12.0),
        now_utc=_NOW,
    )
    assert r_clamp.dispatched is True
    assert calls[-1].data["temperature"] == pytest.approx(16.0)

    hass.states.async_set(
        "climate.trv",
        HVACMode.HEAT,
        {
            "hvac_modes": [HVACMode.HEAT, HVACMode.OFF],
            "min_temp": 16.0,
            "max_temp": 26.0,
            "temperature": 16.0,
        },
    )
    assert (
        await trv.async_apply(
            ActuatorCommand("climate.trv", ActuatorRole.HEATER, True, level_pct=12.0),
            now_utc=_NOW,
        )
    ).coalesced is True

    # Unsupported COOL request on heat-only TRV returns unsupported_hvac_mode cleanly
    r_unsup = await trv.async_apply(
        ActuatorCommand(
            "climate.trv", ActuatorRole.COOLER, True, level_pct=20.0, preset_mode="cool"
        ),
        now_utc=_NOW,
    )
    assert r_unsup.dispatched is False
    assert r_unsup.reason == "unsupported_hvac_mode"

    # Unsupported OFF mode & inverted bounds / missing state fallback cleanly
    hass.states.async_set(
        "climate.trv",
        HVACMode.HEAT,
        {"hvac_modes": [HVACMode.HEAT], "min_temp": 30.0, "max_temp": 10.0},
    )
    assert trv._clamped_ha_temp(hass.states.get("climate.trv"), 22.0) == pytest.approx(22.0)
    assert trv._clamped_ha_temp(None, 22.0) == pytest.approx(22.0)
    zero_c = trv._clamped_ha_temp(None, -0.01)
    assert zero_c == 0.0 and math.copysign(1.0, zero_c) == 1.0
    r_unsup_off = await trv.async_apply(
        ActuatorCommand("climate.trv", ActuatorRole.HEATER, False),
        now_utc=_NOW,
    )
    assert r_unsup_off.dispatched is False
    assert r_unsup_off.reason == "unsupported_hvac_mode"

    # Fractional bounds stay exact without out-of-range rounding; uppercase/whitespace normalize
    hass.states.async_set(
        "climate.frac_bounds",
        HVACMode.HEAT,
        {
            "hvac_modes": ["HEAT", "OFF"],
            "min_temp": 16.05,
            "max_temp": 29.95,
            "supported_features": _TARGET_TEMP_FLAG,
        },
    )
    frac_ad = _make_climate_adapter(hass, "climate.frac_bounds", role=ActuatorRole.HEATER)
    assert frac_ad._clamped_ha_temp(hass.states.get("climate.frac_bounds"), 12.0) == 16.05
    assert frac_ad._clamped_ha_temp(hass.states.get("climate.frac_bounds"), 35.0) == 29.95

    calls.clear()
    res_upper = await frac_ad.async_apply(
        ActuatorCommand(
            "climate.frac_bounds",
            ActuatorRole.HEATER,
            True,
            level_pct=35.0,
            preset_mode=" HEAT ",
        ),
        now_utc=_NOW,
    )
    assert res_upper.dispatched is True
    assert [(c.service, c.data) for c in calls] == [
        ("set_temperature", {"entity_id": "climate.frac_bounds", "temperature": 29.95}),
    ]

    # Non-finite min_temp is ignored individually; whitespace-only preset falls back to role
    hass.states.async_set(
        "climate.frac_bounds",
        HVACMode.OFF,
        {
            "hvac_modes": ["HEAT", "OFF"],
            "min_temp": float("nan"),
            "max_temp": 26.0,
            "supported_features": _TARGET_TEMP_FLAG,
        },
    )
    calls.clear()
    res_ws_preset = await frac_ad.async_apply(
        ActuatorCommand(
            "climate.frac_bounds",
            ActuatorRole.HEATER,
            True,
            level_pct=30.0,
            preset_mode="   ",
        ),
        now_utc=_NOW,
    )
    assert res_ws_preset.dispatched is True
    assert [(c.service, c.data) for c in calls] == [
        ("set_hvac_mode", {"entity_id": "climate.frac_bounds", "hvac_mode": "heat"}),
        ("set_temperature", {"entity_id": "climate.frac_bounds", "temperature": 26.0}),
    ]

    # Blank-only hvac_modes list is treated as unknown (fail-open)
    hass.states.async_set("climate.blank_modes", HVACMode.OFF, {"hvac_modes": ["  ", ""]})
    blank_ad = _make_climate_adapter(hass, "climate.blank_modes", role=ActuatorRole.HEATER)
    assert blank_ad._supports_hvac_mode(hass.states.get("climate.blank_modes"), HVACMode.HEAT)

    # target_temp_step=1.0 widens deadband to 0.5 °C for convergence and idle setback
    hass.states.async_set(
        "climate.trv_1c",
        HVACMode.HEAT,
        {
            "hvac_modes": [HVACMode.HEAT],
            "supported_features": _TARGET_TEMP_FLAG,
            "min_temp": 15.0,
            "max_temp": 28.0,
            "target_temp_step": 1.0,
            "temperature": 21.0,
        },
    )
    trv_1c = _make_climate_adapter(hass, "climate.trv_1c", role=ActuatorRole.HEATER)
    res_trv_conv = await trv_1c.async_apply(
        ActuatorCommand("climate.trv_1c", ActuatorRole.HEATER, True, level_pct=21.4),
        now_utc=_NOW,
    )
    assert res_trv_conv.coalesced is True
    assert res_trv_conv.reason == "already_converged"

    # Idle setback at 15.4 °C on 1.0 °C step TRV reads is_on=False and converges on OFF
    hass.states.async_set(
        "climate.trv_1c",
        HVACMode.HEAT,
        {
            "hvac_modes": [HVACMode.HEAT],
            "supported_features": _TARGET_TEMP_FLAG,
            "min_temp": 15.0,
            "max_temp": 28.0,
            "target_temp_step": 1.0,
            "temperature": 15.4,
        },
    )
    assert trv_1c.read_snapshot(now_utc=_NOW).is_on is False
    assert (
        await trv_1c.async_apply(
            ActuatorCommand("climate.trv_1c", ActuatorRole.HEATER, False),
            now_utc=_NOW,
        )
    ).coalesced is True

    # Non-positive or small target_temp_step retains default 0.25 °C deadband
    for step_val in (0.0, -1.0, 0.2):
        hass.states.async_set(
            "climate.trv_1c",
            HVACMode.HEAT,
            {"target_temp_step": step_val},
        )
        assert trv_1c._temp_deadband(hass.states.get("climate.trv_1c")) == pytest.approx(0.25)


async def test_climate_fahrenheit_conversion_clamping_and_deadband(
    hass: HomeAssistant,
) -> None:
    """Verify °C <-> °F conversion, clamping, whole-degree 0.5 °F deadband, and -0.0 normalization."""
    calls = register_recording_services(hass, _CLIMATE_SERVICES)
    clim_heat = _make_climate_adapter(hass, "climate.us_tstat", role=ActuatorRole.HEATER)

    with _fahrenheit_units(hass):
        hass.states.async_set("climate.us_tstat", HVACMode.OFF)
        res_on = await clim_heat.async_apply(
            ActuatorCommand("climate.us_tstat", ActuatorRole.HEATER, True, level_pct=25.0),
            now_utc=_NOW,
        )
        assert res_on.dispatched is True
        assert calls[-1].data["temperature"] == pytest.approx(77.0)

        hass.states.async_set(
            "climate.us_tstat",
            HVACMode.HEAT,
            {
                "hvac_modes": [HVACMode.OFF, HVACMode.HEAT],
                "min_temp": 60.0,
                "max_temp": 86.0,
                "temperature": 77.0,
                "supported_features": _TARGET_TEMP_FLAG,
            },
        )
        assert clim_heat.read_snapshot(now_utc=_NOW).level_pct == pytest.approx(25.0)
        assert (
            await clim_heat.async_apply(
                ActuatorCommand("climate.us_tstat", ActuatorRole.HEATER, True, level_pct=25.0),
                now_utc=_NOW,
            )
        ).coalesced is True
        assert clim_heat._clamped_ha_temp(hass.states.get("climate.us_tstat"), 15.0) == 60.0

        # 25.2 °C -> 77.4 °F; whole-degree thermostat at 77.0 °F (delta 0.4 <= 0.5 °F) coalesces
        assert (
            await clim_heat.async_apply(
                ActuatorCommand("climate.us_tstat", ActuatorRole.HEATER, True, level_pct=25.2),
                now_utc=_NOW,
            )
        ).coalesced is True

        # Explicit negative-zero normalization on round(31.999 °F -> -0.0 °C)
        zero_c = clim_heat._from_ha_temp(31.999)
        assert zero_c == 0.0 and math.copysign(1.0, zero_c) == 1.0


async def test_climate_range_thermostats_and_registry_cold_boot_fallbacks(
    hass: HomeAssistant,
) -> None:
    """Verify TARGET_TEMPERATURE_RANGE readback/dispatch and entity registry cold-boot fallbacks."""
    calls = register_recording_services(hass, _CLIMATE_SERVICES)

    # TARGET_TEMPERATURE_RANGE-only thermostat reads low/high bounds by role/mode
    hass.states.async_set(
        "climate.range_only",
        HVACMode.HEAT_COOL,
        {
            "hvac_modes": [HVACMode.OFF, HVACMode.HEAT, HVACMode.COOL, HVACMode.HEAT_COOL],
            "target_temp_low": 20.0,
            "target_temp_high": 26.0,
            "supported_features": _TARGET_TEMP_RANGE_FLAG,
        },
    )
    range_heat = _make_climate_adapter(hass, "climate.range_only", role=ActuatorRole.HEATER)
    range_cool = _make_climate_adapter(
        hass,
        "climate.range_only",
        role=ActuatorRole.COOLER,
        actuator_id="cooler:climate.range_only",
    )
    range_dual = _make_climate_adapter(
        hass,
        "climate.range_only",
        role=ActuatorRole.COOLER,
        actuator_id="dual:climate.range_only",
        dual_mode=True,
    )
    assert range_heat.read_snapshot(now_utc=_NOW).level_pct == pytest.approx(20.0)
    assert range_cool.read_snapshot(now_utc=_NOW).level_pct == pytest.approx(26.0)
    assert range_dual.read_snapshot(now_utc=_NOW).level_pct is None

    # Dual-mode reads low in HEAT and high in COOL
    hass.states.async_set(
        "climate.range_only",
        HVACMode.HEAT,
        {
            "hvac_modes": [HVACMode.OFF, HVACMode.HEAT, HVACMode.COOL],
            "target_temp_low": 21.0,
            "target_temp_high": 26.0,
            "supported_features": _TARGET_TEMP_RANGE_FLAG,
        },
    )
    assert range_dual.read_snapshot(now_utc=_NOW).level_pct == pytest.approx(21.0)

    # Exercise defensive already_converged guard inside _async_dispatch_command directly
    # (normal async_apply short-circuits in _is_already_converged unless state races mid-dispatch).
    direct_res = await range_heat._async_dispatch_command(
        ActuatorCommand("climate.range_only", ActuatorRole.HEATER, True, level_pct=23.0)
    )
    assert direct_res.dispatched is False
    assert direct_res.coalesced is True
    assert direct_res.reason == "already_converged"

    hass.states.async_set(
        "climate.range_only",
        HVACMode.COOL,
        {
            "hvac_modes": [HVACMode.OFF, HVACMode.HEAT, HVACMode.COOL],
            "target_temp_low": 21.0,
            "target_temp_high": 25.5,
            "supported_features": _TARGET_TEMP_RANGE_FLAG,
        },
    )
    assert range_dual.read_snapshot(now_utc=_NOW).level_pct == pytest.approx(25.5)

    # Turning on a range-only entity from OFF switches mode without calling set_temperature
    hass.states.async_set(
        "climate.range_only",
        HVACMode.OFF,
        {
            "hvac_modes": [HVACMode.OFF, HVACMode.HEAT],
            "supported_features": _TARGET_TEMP_RANGE_FLAG,
        },
    )
    calls.clear()
    res_range_on = await range_heat.async_apply(
        ActuatorCommand("climate.range_only", ActuatorRole.HEATER, True, level_pct=23.0),
        now_utc=_NOW,
    )
    assert res_range_on.dispatched is True
    assert [(c.service, c.data["hvac_mode"]) for c in calls] == [("set_hvac_mode", HVACMode.HEAT)]

    # Entity registry cold-boot fallbacks when state is None or omits hvac_modes
    ent_reg = er.async_get(hass)
    ext_entry = MockConfigEntry(domain="test_clim", title="Cold Climate")
    ext_entry.add_to_hass(hass)
    ent_reg.async_get_or_create(
        "climate",
        "test_clim",
        "cold_range_uid",
        suggested_object_id="cold_range",
        config_entry=ext_entry,
        capabilities={"hvac_modes": ["off", "heat"]},
        supported_features=_TARGET_TEMP_RANGE_FLAG,
    )
    cold_ad = _make_climate_adapter(hass, "climate.cold_range", role=ActuatorRole.HEATER)
    res_cold_cool = await cold_ad.async_apply(
        ActuatorCommand(
            "climate.cold_range", ActuatorRole.COOLER, True, level_pct=20.0, preset_mode="cool"
        ),
        now_utc=_NOW,
    )
    assert res_cold_cool.dispatched is False
    assert res_cold_cool.reason == "unsupported_hvac_mode"

    calls.clear()
    res_cold_heat = await cold_ad.async_apply(
        ActuatorCommand("climate.cold_range", ActuatorRole.HEATER, True, level_pct=22.0),
        now_utc=_NOW,
    )
    assert res_cold_heat.dispatched is True
    assert [c.service for c in calls] == ["set_hvac_mode"]

    # Live state with empty hvac_modes falls back to entity registry capabilities
    hass.states.async_set("climate.cold_range", HVACMode.OFF, {"hvac_modes": []})
    assert cold_ad._supports_hvac_mode(hass.states.get("climate.cold_range"), HVACMode.HEAT) is True
    assert (
        cold_ad._supports_hvac_mode(hass.states.get("climate.cold_range"), HVACMode.COOL) is False
    )

    # Negative registry supported_features sentinel (-1) is ignored (fail-open to True)
    ent_reg.async_get_or_create(
        "climate",
        "test_clim",
        "neg_feat_uid",
        suggested_object_id="neg_feat",
        config_entry=ext_entry,
        supported_features=-1,
    )
    neg_ad = _make_climate_adapter(hass, "climate.neg_feat", role=ActuatorRole.HEATER)
    assert neg_ad._can_set_target_temp(None) is True


async def test_climate_idle_setback_direction_safety_and_convergence(
    hass: HomeAssistant,
) -> None:
    """Verify idle setback direction safety across heat-only, cool-only, dual-mode, and OFF."""
    calls = register_recording_services(hass, _CLIMATE_SERVICES)

    # Heat-only TRV without OFF never gets 30 °C setback even if misclassified as COOLER
    hass.states.async_set(
        "climate.trv_heat_only",
        HVACMode.HEAT,
        {
            "hvac_modes": [HVACMode.HEAT],
            "temperature": 22.0,
            "min_temp": 5.0,
            "max_temp": 30.0,
            "supported_features": _TARGET_TEMP_FLAG,
        },
    )
    trv_misclassified = _make_climate_adapter(
        hass, "climate.trv_heat_only", role=ActuatorRole.COOLER
    )
    res_off = await trv_misclassified.async_apply(
        ActuatorCommand("climate.trv_heat_only", ActuatorRole.COOLER, False),
        now_utc=_NOW,
    )
    assert res_off.dispatched is True
    assert [(c.service, c.data) for c in calls] == [
        ("set_temperature", {"entity_id": "climate.trv_heat_only", "temperature": 15.0}),
    ]

    # At 15.0 °C or colder (10.0 °C), TRV reads is_on=False and turn_on=False coalesces
    for setback_temp in (15.0, 10.0):
        hass.states.async_set(
            "climate.trv_heat_only",
            HVACMode.HEAT,
            {
                "hvac_modes": [HVACMode.HEAT],
                "temperature": setback_temp,
                "min_temp": 5.0,
                "max_temp": 30.0,
                "supported_features": _TARGET_TEMP_FLAG,
            },
        )
        trv_heater = _make_climate_adapter(hass, "climate.trv_heat_only", role=ActuatorRole.HEATER)
        assert trv_heater.read_snapshot(now_utc=_NOW).is_on is False
        calls.clear()
        assert (
            await trv_heater.async_apply(
                ActuatorCommand("climate.trv_heat_only", ActuatorRole.HEATER, False),
                now_utc=_NOW,
            )
        ).coalesced is True
        assert calls == []

    # Unsupported preset_mode="cool" on heat-only TRV turn_on=False stays 15.0 °C
    trv_heater = _make_climate_adapter(hass, "climate.trv_heat_only", role=ActuatorRole.HEATER)
    assert (
        trv_heater._idle_setback_ha_temp(
            hass.states.get("climate.trv_heat_only"),
            command=ActuatorCommand(
                "climate.trv_heat_only", ActuatorRole.COOLER, False, preset_mode="cool"
            ),
        )
        == 15.0
    )

    # Cool-only AC without OFF: settles to 30 °C in AUTO and coalesces when already at 32 °C
    hass.states.async_set(
        "climate.cool_only",
        HVACMode.AUTO,
        {
            "hvac_modes": [HVACMode.COOL, HVACMode.AUTO],
            "temperature": 22.0,
            "min_temp": 16.0,
            "max_temp": 35.0,
            "supported_features": _TARGET_TEMP_FLAG,
        },
    )
    cool_only_ad = _make_climate_adapter(hass, "climate.cool_only", role=ActuatorRole.COOLER)
    assert cool_only_ad._idle_setback_ha_temp(hass.states.get("climate.cool_only")) == 30.0

    hass.states.async_set(
        "climate.cool_only",
        HVACMode.COOL,
        {
            "hvac_modes": [HVACMode.COOL],
            "min_temp": 16.0,
            "max_temp": 35.0,
            "temperature": 32.0,
            "supported_features": _TARGET_TEMP_FLAG,
        },
    )
    assert cool_only_ad.read_snapshot(now_utc=_NOW).is_on is False
    assert (
        await cool_only_ad.async_apply(
            ActuatorCommand("climate.cool_only", ActuatorRole.COOLER, False),
            now_utc=_NOW,
        )
    ).coalesced is True

    # Dual-mode adapter picks safe setback direction from active state (HEAT->16, COOL->30)
    hass.states.async_set(
        "climate.split_ac",
        HVACMode.HEAT,
        {
            "hvac_modes": [HVACMode.HEAT, HVACMode.COOL],
            "temperature": 23.0,
            "min_temp": 16.0,
            "max_temp": 30.0,
            "supported_features": _TARGET_TEMP_FLAG,
        },
    )
    dual = _make_climate_adapter(hass, "climate.split_ac", role=ActuatorRole.COOLER, dual_mode=True)
    assert dual.is_dual_mode is True
    assert dual.read_snapshot(now_utc=_NOW).is_on is True
    calls.clear()
    await dual.async_apply(
        ActuatorCommand("climate.split_ac", ActuatorRole.COOLER, False),
        now_utc=_NOW,
    )
    assert [(c.service, c.data["temperature"]) for c in calls] == [("set_temperature", 16.0)]

    hass.states.async_set(
        "climate.split_ac",
        HVACMode.COOL,
        {
            "hvac_modes": [HVACMode.HEAT, HVACMode.COOL],
            "temperature": 21.0,
            "min_temp": 16.0,
            "max_temp": 30.0,
            "supported_features": _TARGET_TEMP_FLAG,
        },
    )
    assert dual.read_snapshot(now_utc=_NOW).is_on is True
    calls.clear()
    await dual.async_apply(
        ActuatorCommand("climate.split_ac", ActuatorRole.COOLER, False),
        now_utc=_NOW,
    )
    assert [(c.service, c.data["temperature"]) for c in calls] == [("set_temperature", 30.0)]

    # Dual-mode in neutral HEAT_COOL: refuses blind setback; only active thermal cmds resolve it
    hass.states.async_set(
        "climate.dual_hc",
        HVACMode.HEAT_COOL,
        {
            "hvac_modes": [HVACMode.HEAT, HVACMode.COOL, HVACMode.HEAT_COOL],
            "min_temp": 16.0,
            "max_temp": 30.0,
            "temperature": 22.0,
            "supported_features": _TARGET_TEMP_FLAG,
        },
    )
    dual_hc = _make_climate_adapter(
        hass, "climate.dual_hc", role=ActuatorRole.COOLER, dual_mode=True
    )
    hc_state = hass.states.get("climate.dual_hc")
    assert dual_hc._idle_setback_ha_temp(hc_state) is None
    assert (
        dual_hc._idle_setback_ha_temp(
            hc_state,
            command=ActuatorCommand(
                "climate.dual_hc", ActuatorRole.HEATER, False, preset_mode="heat"
            ),
        )
        == 16.0
    )
    # Idle OFF and active DRY commands must NOT poison _last_active_thermal_mode
    dual_hc.sync_sibling_command(ActuatorCommand("climate.dual_hc", ActuatorRole.COOLER, False))
    assert dual_hc._idle_setback_ha_temp(hc_state) is None
    dual_hc.sync_sibling_command(
        ActuatorCommand("climate.dual_hc", ActuatorRole.DEHUMIDIFIER, True)
    )
    assert dual_hc._idle_setback_ha_temp(hc_state) is None
    dual_hc.sync_sibling_command(
        ActuatorCommand("climate.dual_hc", ActuatorRole.HEATER, True, level_pct=24.0)
    )
    assert dual_hc._idle_setback_ha_temp(hc_state) == 16.0
    dual_hc.sync_sibling_command(
        ActuatorCommand("climate.dual_hc", ActuatorRole.COOLER, True, level_pct=20.0)
    )
    assert dual_hc._idle_setback_ha_temp(hc_state) == 30.0

    # AUTO-only and missing-hvac_modes entities: dual_mode refuses blind setback, single uses role
    for entity_id, attrs in (
        (
            "climate.auto_only",
            {
                "hvac_modes": [HVACMode.AUTO],
                "min_temp": 15.0,
                "max_temp": 30.0,
                "temperature": 22.0,
                "supported_features": _TARGET_TEMP_FLAG,
            },
        ),
        (
            "climate.no_modes_auto",
            {
                "min_temp": 15.0,
                "max_temp": 30.0,
                "supported_features": _TARGET_TEMP_FLAG,
            },
        ),
    ):
        hass.states.async_set(entity_id, HVACMode.AUTO, attrs)
        dual_auto = _make_climate_adapter(hass, entity_id, role=ActuatorRole.COOLER, dual_mode=True)
        assert dual_auto._idle_setback_ha_temp(hass.states.get(entity_id)) is None

    single_auto_heat = _make_climate_adapter(
        hass, "climate.auto_only", role=ActuatorRole.HEATER, dual_mode=False
    )
    assert single_auto_heat._idle_setback_ha_temp(hass.states.get("climate.auto_only")) == 15.0
    single_no_modes = _make_climate_adapter(
        hass, "climate.no_modes_auto", role=ActuatorRole.COOLER, dual_mode=False
    )
    assert single_no_modes._idle_setback_ha_temp(hass.states.get("climate.no_modes_auto")) == 30.0

    # Inverted bounds, unavailable state, and DEHUMIDIFIER role refuse thermal setback
    hass.states.async_set(
        "climate.bad_bounds",
        HVACMode.HEAT,
        {
            "hvac_modes": [HVACMode.HEAT],
            "min_temp": 30.0,
            "max_temp": 10.0,
            "supported_features": _TARGET_TEMP_FLAG,
        },
    )
    bad_bounds_ad = _make_climate_adapter(hass, "climate.bad_bounds", role=ActuatorRole.HEATER)
    assert bad_bounds_ad._idle_setback_ha_temp(hass.states.get("climate.bad_bounds")) is None
    hass.states.async_set(
        "climate.bad_bounds",
        STATE_UNAVAILABLE,
        {
            "hvac_modes": [HVACMode.HEAT],
            "min_temp": 15.0,
            "max_temp": 30.0,
            "supported_features": _TARGET_TEMP_FLAG,
        },
    )
    assert bad_bounds_ad._idle_setback_ha_temp(hass.states.get("climate.bad_bounds")) is None

    hass.states.async_set(
        "climate.dry_only_no_off",
        HVACMode.DRY,
        {
            "hvac_modes": [HVACMode.DRY],
            "min_temp": 15.0,
            "max_temp": 30.0,
            "supported_features": _TARGET_TEMP_FLAG,
        },
    )
    dehum_no_off = _make_climate_adapter(
        hass, "climate.dry_only_no_off", role=ActuatorRole.DEHUMIDIFIER
    )
    res_dehum_off = await dehum_no_off.async_apply(
        ActuatorCommand("climate.dry_only_no_off", ActuatorRole.DEHUMIDIFIER, False),
        now_utc=_NOW,
    )
    assert res_dehum_off.dispatched is False
    assert res_dehum_off.reason == "unsupported_hvac_mode"

    # Entity already in OFF converges even if hvac_modes omits "off"; entity with OFF dispatches OFF
    hass.states.async_set("climate.quirky_off", HVACMode.OFF, {"hvac_modes": [HVACMode.HEAT]})
    quirky_ad = _make_climate_adapter(hass, "climate.quirky_off", role=ActuatorRole.HEATER)
    assert (
        await quirky_ad.async_apply(
            ActuatorCommand("climate.quirky_off", ActuatorRole.HEATER, False),
            now_utc=_NOW,
        )
    ).coalesced is True

    hass.states.async_set(
        "climate.std_off", HVACMode.HEAT, {"hvac_modes": [HVACMode.OFF, HVACMode.HEAT]}
    )
    std_off = _make_climate_adapter(hass, "climate.std_off", role=ActuatorRole.HEATER)
    calls.clear()
    res_std_off = await std_off.async_apply(
        ActuatorCommand("climate.std_off", ActuatorRole.HEATER, False),
        now_utc=_NOW,
    )
    assert res_std_off.dispatched is True
    assert [(c.service, c.data["hvac_mode"]) for c in calls] == [("set_hvac_mode", HVACMode.OFF)]


async def test_climate_dry_exit_dynamic_bounds_partial_failure_and_override_echo(
    hass: HomeAssistant,
) -> None:
    """Verify DRY exit without OFF, dynamic per-mode bounds, partial failure, and override echoes."""
    calls: list[ServiceCall] = []
    fail_set_temp = False
    cool_bounds_override: tuple[float, float] | None = None

    async def _handle_set_mode(call: ServiceCall) -> None:
        calls.append(call)
        eid = str(call.data["entity_id"])
        mode = str(call.data["hvac_mode"])
        if cool_bounds_override is not None:
            cur = hass.states.get(eid)
            attrs = dict(cur.attributes) if cur is not None else {}
            if mode == HVACMode.COOL:
                attrs["min_temp"], attrs["max_temp"] = cool_bounds_override
            hass.states.async_set(eid, mode, attrs, context=call.context)

    async def _handle_set_temp(call: ServiceCall) -> None:
        calls.append(call)
        if fail_set_temp:
            raise HomeAssistantError("temporary device busy")

    hass.services.async_register("climate", "set_hvac_mode", _handle_set_mode)
    hass.services.async_register("climate", "set_temperature", _handle_set_temp)

    # Unit without OFF running in DRY: reports is_on=True despite stale 30 °C,
    # exits DRY -> COOL, and re-clamps setback temp to post-mode bounds with shared context
    hass.states.async_set(
        "climate.no_off_dry",
        HVACMode.DRY,
        {
            "hvac_modes": [HVACMode.COOL, HVACMode.DRY],
            "min_temp": 16.0,
            "max_temp": 30.0,
            "temperature": 30.0,
            "supported_features": _TARGET_TEMP_FLAG,
        },
    )
    no_off_dry = _make_climate_adapter(
        hass, "climate.no_off_dry", role=ActuatorRole.COOLER, supports_dry=True
    )
    assert no_off_dry.read_snapshot(now_utc=_NOW).is_on is True
    cool_bounds_override = (16.0, 28.0)
    calls.clear()
    res_exit_dry = await no_off_dry.async_apply(
        ActuatorCommand("climate.no_off_dry", ActuatorRole.COOLER, False),
        now_utc=_NOW,
    )
    assert res_exit_dry.dispatched is True
    assert [c.service for c in calls] == ["set_hvac_mode", "set_temperature"]
    assert calls[0].data["hvac_mode"] == HVACMode.COOL
    assert calls[1].data["temperature"] == 28.0
    assert calls[0].context.id == calls[1].context.id
    cool_bounds_override = None

    # Heat+dry unit without OFF also exits DRY -> HEAT + 15.0 °C setback
    hass.states.async_set(
        "climate.no_off_heat_dry",
        HVACMode.DRY,
        {
            "hvac_modes": [HVACMode.HEAT, HVACMode.DRY],
            "min_temp": 15.0,
            "max_temp": 28.0,
            "temperature": 15.0,
            "supported_features": _TARGET_TEMP_FLAG,
        },
    )
    no_off_hd = _make_climate_adapter(
        hass, "climate.no_off_heat_dry", role=ActuatorRole.HEATER, supports_dry=True
    )
    assert no_off_hd.read_snapshot(now_utc=_NOW).is_on is True
    calls.clear()
    res_exit_hd = await no_off_hd.async_apply(
        ActuatorCommand("climate.no_off_heat_dry", ActuatorRole.HEATER, False),
        now_utc=_NOW,
    )
    assert res_exit_hd.dispatched is True
    assert [c.service for c in calls] == ["set_hvac_mode", "set_temperature"]
    assert calls[0].data["hvac_mode"] == HVACMode.HEAT
    assert calls[1].data["temperature"] == 15.0

    # Dynamic per-mode bounds after set_hvac_mode (min_temp shifts 16.0 -> 18.0 on COOL)
    hass.states.async_set(
        "climate.dyn_ac",
        HVACMode.OFF,
        {
            "hvac_modes": [HVACMode.OFF, HVACMode.HEAT, HVACMode.COOL],
            "min_temp": 16.0,
            "max_temp": 30.0,
            "supported_features": _TARGET_TEMP_FLAG,
        },
    )
    dyn_ac = _make_climate_adapter(hass, "climate.dyn_ac", role=ActuatorRole.COOLER, dual_mode=True)
    cool_bounds_override = (18.0, 30.0)
    calls.clear()
    res_dyn = await dyn_ac.async_apply(
        ActuatorCommand("climate.dyn_ac", ActuatorRole.COOLER, True, level_pct=17.0),
        now_utc=_NOW,
    )
    assert res_dyn.dispatched is True
    assert [c.service for c in calls] == ["set_hvac_mode", "set_temperature"]
    assert calls[1].data["temperature"] == 18.0

    # Already in COOL -> changing temperature skips redundant set_hvac_mode
    hass.states.async_set(
        "climate.dyn_ac",
        HVACMode.COOL,
        {
            "hvac_modes": {HVACMode.OFF, HVACMode.HEAT, HVACMode.COOL},
            "min_temp": 16.0,
            "max_temp": 30.0,
            "temperature": 21.0,
            "supported_features": _TARGET_TEMP_FLAG,
        },
    )
    calls.clear()
    res_temp_only = await dyn_ac.async_apply(
        ActuatorCommand(
            "climate.dyn_ac", ActuatorRole.COOLER, True, level_pct=20.0, preset_mode="cool"
        ),
        now_utc=_NOW,
    )
    assert res_temp_only.dispatched is True
    assert [(c.service, c.data) for c in calls] == [
        ("set_temperature", {"entity_id": "climate.dyn_ac", "temperature": 20.0}),
    ]

    # Partial failure: set_hvac_mode succeeds, set_temperature fails -> retry skips mode write
    hass.states.async_set(
        "climate.dyn_ac",
        HVACMode.OFF,
        {
            "hvac_modes": [HVACMode.OFF, HVACMode.HEAT, HVACMode.COOL],
            "min_temp": 16.0,
            "max_temp": 30.0,
            "supported_features": _TARGET_TEMP_FLAG,
        },
    )
    fail_set_temp = True
    calls.clear()
    res_part_fail = await dyn_ac.async_apply(
        ActuatorCommand("climate.dyn_ac", ActuatorRole.COOLER, True, level_pct=21.0),
        now_utc=_NOW,
    )
    assert res_part_fail.failed is True
    assert [c.service for c in calls] == ["set_hvac_mode", "set_temperature"]
    assert calls[0].context.id == calls[1].context.id

    fail_set_temp = False
    cool_bounds_override = None
    calls.clear()
    res_retry = await dyn_ac.async_apply(
        ActuatorCommand("climate.dyn_ac", ActuatorRole.COOLER, True, level_pct=21.0),
        now_utc=_NOW,
    )
    assert res_retry.dispatched is True
    assert [(c.service, c.data) for c in calls] == [
        ("set_temperature", {"entity_id": "climate.dyn_ac", "temperature": 21.0}),
    ]

    # ManualOverrideTracker echo suppression on temperature-only write catches physical OFF
    clock = [200.0]
    tracker = ManualOverrideTracker(
        hass, hold_minutes=30.0, echo_suppression_seconds=5.0, monotonic_fn=lambda: clock[0]
    )
    hass.states.async_set(
        "climate.echo_ac",
        HVACMode.HEAT,
        {
            "hvac_modes": [HVACMode.OFF, HVACMode.HEAT],
            "temperature": 22.0,
            "supported_features": _TARGET_TEMP_FLAG,
        },
    )
    echo_ac = _make_climate_adapter(
        hass, "climate.echo_ac", role=ActuatorRole.HEATER, override_tracker=tracker
    )
    tracker.async_start()
    try:
        res_temp = await echo_ac.async_apply(
            ActuatorCommand("climate.echo_ac", ActuatorRole.HEATER, True, level_pct=24.0),
            now_utc=_NOW,
        )
        assert res_temp.dispatched is True

        # Hardware echo keeping state=heat with updated temperature is suppressed
        clock[0] = 201.0
        hass.states.async_set(
            "climate.echo_ac",
            HVACMode.HEAT,
            {
                "hvac_modes": [HVACMode.OFF, HVACMode.HEAT],
                "temperature": 24.0,
                "supported_features": _TARGET_TEMP_FLAG,
            },
        )
        await hass.async_block_till_done()
        assert tracker.is_on_hold("climate.echo_ac") is False

        # Physical button press to OFF during the echo window latches a manual hold
        clock[0] = 202.0
        hass.states.async_set(
            "climate.echo_ac",
            HVACMode.OFF,
            {
                "hvac_modes": [HVACMode.OFF, HVACMode.HEAT],
                "temperature": 24.0,
                "supported_features": _TARGET_TEMP_FLAG,
            },
        )
        await hass.async_block_till_done()
        assert tracker.is_on_hold("climate.echo_ac") is True
    finally:
        tracker.async_stop()


async def test_climate_lung_room_cold_boot_and_shared_dehumidifier_sync(
    hass: HomeAssistant,
) -> None:
    """Verify Lung-Room cold-boot registry typing, dynamic role sync, and shared climate+dry."""
    calls = register_recording_services(hass, _CLIMATE_SERVICES)

    # Cold-boot entity registry capabilities resolve heat-only before state arrives
    ent_reg = er.async_get(hass)
    ext_trv = MockConfigEntry(domain="homematic", title="TRV")
    ext_trv.add_to_hass(hass)
    ent_reg.async_get_or_create(
        "climate",
        "homematic",
        "trv_cold_uid",
        suggested_object_id="cold_room_trv",
        config_entry=ext_trv,
        capabilities={"hvac_modes": ["off", "heat"]},
    )
    assert resolve_climate_capabilities(hass, "climate.cold_room_trv") == (True, False)

    # Dynamic sync: starts unknown -> live heat-only -> live cool-only -> off
    arbiter = LungRoomDomainCoordinator.async_get(hass)
    sub_dyn = ConfigSubentry(
        data=MappingProxyType(
            {
                CONF_ROOM_NAME: "Dynamic Room",
                CONF_ROOM_CLIMATE: "climate.late_boot_trv",
            }
        ),
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Dynamic Room",
        unique_id="dynamic_room_b01",
    )
    room_key_dyn = arbiter.register_growbox_room("entry_b01", sub_dyn, ManualOverrideTracker(hass))
    try:
        targets_before = arbiter.room_targets(room_key_dyn)
        assert targets_before is not None
        assert targets_before.heater_id == "climate.late_boot_trv"
        assert targets_before.cooler_id == "climate.late_boot_trv"
        ad_before = arbiter.room_adapters(room_key_dyn)["climate.late_boot_trv"]
        assert isinstance(ad_before, ClimateActuatorAdapter)
        assert ad_before.is_dual_mode is True

        hass.states.async_set("climate.late_boot_trv", "heat", {"hvac_modes": ["off", "heat"]})
        await arbiter.async_update_demand(room_key_dyn, "entry_b01", None, now_utc=_NOW)
        targets_heat = arbiter.room_targets(room_key_dyn)
        assert targets_heat is not None
        assert targets_heat.heater_id == "climate.late_boot_trv"
        assert targets_heat.cooler_id is None
        assert ad_before.role is ActuatorRole.HEATER
        assert ad_before.is_dual_mode is False
        assert ad_before.read_snapshot(now_utc=_NOW).preset_mode == "heat"

        hass.states.async_set("climate.late_boot_trv", "cool", {"hvac_modes": ["off", "cool"]})
        await arbiter.async_update_demand(room_key_dyn, "entry_b01", None, now_utc=_NOW)
        targets_cool = arbiter.room_targets(room_key_dyn)
        assert targets_cool is not None
        assert targets_cool.cooler_id == "climate.late_boot_trv"
        assert targets_cool.heater_id is None
        assert ad_before.role is ActuatorRole.COOLER
        assert ad_before.is_dual_mode is False
        assert ad_before.read_snapshot(now_utc=_NOW).preset_mode == "cool"

        hass.states.async_set("climate.late_boot_trv", "off", {"hvac_modes": ["off", "cool"]})
        assert ad_before.read_snapshot(now_utc=_NOW).preset_mode is None
        assert arbiter.room_targets(None) is None
        assert arbiter.unavailable_room_actuator_ids(None) == frozenset()
    finally:
        await arbiter.async_unregister_growbox(room_key_dyn, "entry_b01", now_utc=_NOW)
    assert arbiter.shared_room_count == 0

    # Shared room_dehumidifier == room_climate (reversible split AC with frozenset hvac_modes)
    hass.states.async_set(
        "climate.split_room_ac",
        HVACMode.OFF,
        {
            "hvac_modes": frozenset({HVACMode.OFF, HVACMode.HEAT, HVACMode.COOL, HVACMode.DRY}),
            "supported_features": _TARGET_TEMP_FLAG,
            "min_temp": 16.0,
            "max_temp": 30.0,
        },
    )
    sub_split = ConfigSubentry(
        data=MappingProxyType(
            {
                CONF_ROOM_NAME: "Split AC Room",
                CONF_ROOM_DEHUMIDIFIER: "climate.split_room_ac",
                CONF_ROOM_CLIMATE: "climate.split_room_ac",
            }
        ),
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Split AC Room",
        unique_id="split_ac_dual_room",
    )
    room_key_split = arbiter.register_growbox_room(
        "entry_split", sub_split, ManualOverrideTracker(hass)
    )
    try:
        adapter = arbiter.room_adapters(room_key_split)["climate.split_room_ac"]
        assert isinstance(adapter, ClimateActuatorAdapter)
        assert adapter.is_dual_mode is True
        assert adapter.supports_dry is True

        # Dispatch DRY (no set_temperature)
        calls.clear()
        res_dry = await adapter.async_apply(
            ActuatorCommand("climate.split_room_ac", ActuatorRole.DEHUMIDIFIER, True, level_pct=50),
            now_utc=_NOW,
        )
        assert res_dry.dispatched is True
        assert [(c.service, c.data) for c in calls] == [
            ("set_hvac_mode", {"entity_id": "climate.split_room_ac", "hvac_mode": "dry"})
        ]

        # Running in DRY reports is_on=True and preset_mode="dry"
        hass.states.async_set(
            "climate.split_room_ac",
            HVACMode.DRY,
            {
                "hvac_modes": {HVACMode.OFF, HVACMode.HEAT, HVACMode.COOL, HVACMode.DRY},
                "supported_features": _TARGET_TEMP_FLAG,
                "min_temp": 16.0,
                "max_temp": 30.0,
            },
        )
        snap_dry = adapter.read_snapshot(now_utc=_NOW)
        assert snap_dry.is_on is True
        assert snap_dry.preset_mode == "dry"

        # Dispatch COOL -> switches to cool + sets temperature
        calls.clear()
        res_cool = await adapter.async_apply(
            ActuatorCommand(
                "climate.split_room_ac",
                ActuatorRole.COOLER,
                True,
                level_pct=21.0,
                preset_mode="cool",
            ),
            now_utc=_NOW,
        )
        assert res_cool.dispatched is True
        assert [(c.service, c.data) for c in calls] == [
            ("set_hvac_mode", {"entity_id": "climate.split_room_ac", "hvac_mode": "cool"}),
            ("set_temperature", {"entity_id": "climate.split_room_ac", "temperature": 21.0}),
        ]

        # Dispatch HEAT (preset flip bypasses write guard) -> switches to heat + sets temperature
        hass.states.async_set(
            "climate.split_room_ac",
            HVACMode.COOL,
            {
                "hvac_modes": {HVACMode.OFF, HVACMode.HEAT, HVACMode.COOL, HVACMode.DRY},
                "supported_features": _TARGET_TEMP_FLAG,
                "min_temp": 16.0,
                "max_temp": 30.0,
                "temperature": 21.0,
            },
        )
        calls.clear()
        res_heat = await adapter.async_apply(
            ActuatorCommand(
                "climate.split_room_ac",
                ActuatorRole.HEATER,
                True,
                level_pct=24.0,
                preset_mode="heat",
            ),
            now_utc=_NOW,
        )
        assert res_heat.dispatched is True
        assert [(c.service, c.data) for c in calls] == [
            ("set_hvac_mode", {"entity_id": "climate.split_room_ac", "hvac_mode": "heat"}),
            ("set_temperature", {"entity_id": "climate.split_room_ac", "temperature": 24.0}),
        ]

        # Dynamic capability sync to cool-only preserves supports_dry=True
        hass.states.async_set(
            "climate.split_room_ac",
            HVACMode.OFF,
            {
                "hvac_modes": [HVACMode.OFF, HVACMode.COOL, HVACMode.DRY],
                "supported_features": _TARGET_TEMP_FLAG,
            },
        )
        await arbiter.async_update_demand(room_key_split, "entry_split", None, now_utc=_NOW)
        assert adapter.role is ActuatorRole.COOLER
        assert adapter.is_dual_mode is False
        assert adapter.supports_dry is True
    finally:
        await arbiter.async_unregister_growbox(room_key_split, "entry_split", now_utc=_NOW)
    assert arbiter.shared_room_count == 0
