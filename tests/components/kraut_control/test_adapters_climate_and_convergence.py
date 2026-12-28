"""Tests for climate adapters, unit conversion, quantized convergence, and cold-boot typing."""

from __future__ import annotations

from datetime import UTC, datetime
from types import MappingProxyType

import pytest
from homeassistant.components.climate import HVACMode
from homeassistant.components.cover import CoverEntityFeature
from homeassistant.components.fan import FanEntityFeature
from homeassistant.components.humidifier import HumidifierEntityFeature
from homeassistant.components.valve import ValveEntityFeature
from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant, ServiceCall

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
    CONF_POWER_SENSOR,
)
from custom_components.kraut_control.engine.models import (
    ActuatorCommand,
    ActuatorRole,
    StandbyReleasePolicy,
)

from ._helpers import register_recording_services


async def test_quantized_and_binary_adapter_convergence(
    hass: HomeAssistant,
) -> None:
    """Verify quantized/binary fan, light, number, select, UIS, and room-vent adapters coalesce."""
    calls = register_recording_services(
        hass,
        {
            "fan": ("turn_on", "turn_off", "set_percentage"),
            "light": ("turn_on", "turn_off"),
            "number": ("set_value",),
            "select": ("select_option",),
        },
    )
    now = datetime(2026, 12, 9, 21, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)

    # 1) Binary fan (no SET_SPEED): 45% command converges once ON instead of looping
    hass.states.async_set("fan.bin_exh", "on", {"supported_features": 0})
    bin_fan = FanActuatorAdapter(
        hass,
        actuator_id="fan.bin_exh",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="fan.bin_exh",
        write_guard=no_guard,
    )
    assert (
        await bin_fan.async_apply(
            ActuatorCommand("fan.bin_exh", ActuatorRole.EXHAUST_FAN, True, level_pct=45.0),
            now_utc=now,
        )
    ).coalesced is True

    # 2) Non-dimmable onoff light + dimmable light clamped at min_dim_percent
    hass.states.async_set("light.onoff_led", "on", {"supported_color_modes": ["onoff"]})
    onoff_light = LightActuatorAdapter(
        hass,
        actuator_id="light.onoff_led",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="light.onoff_led",
        write_guard=no_guard,
    )
    assert (
        await onoff_light.async_apply(
            ActuatorCommand("light.onoff_led", ActuatorRole.GROW_LIGHT, True, level_pct=35.0),
            now_utc=now,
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
        write_guard=no_guard,
    )
    assert (
        await dim_light.async_apply(
            ActuatorCommand("light.dim_led", ActuatorRole.GROW_LIGHT, True, level_pct=4.0),
            now_utc=now,
        )
    ).coalesced is True

    # 3) Number adapter with coarse step=1.0 (0..10): 24% -> 2.0 converges on repeat
    hass.states.async_set("number.ec_fan", "2.0", {"min": 0.0, "max": 10.0, "step": 1.0})
    num_fan = NumberActuatorAdapter(
        hass,
        actuator_id="number.ec_fan",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="number.ec_fan",
        write_guard=no_guard,
    )
    assert (
        await num_fan.async_apply(
            ActuatorCommand("number.ec_fan", ActuatorRole.EXHAUST_FAN, True, level_pct=24.0),
            now_utc=now,
        )
    ).coalesced is True

    # 4) Select adapter with custom non-Meltem options ["off", "eco", "boost"]: 75% -> "boost"
    hass.states.async_set("select.custom_fan", "off", {"options": ["off", "eco", "boost"]})
    custom_sel = SelectActuatorAdapter(
        hass,
        actuator_id="select.custom_fan",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="select.custom_fan",
        write_guard=no_guard,
    )
    assert custom_sel.read_snapshot(now_utc=now).is_on is False
    r_sel1 = await custom_sel.async_apply(
        ActuatorCommand("select.custom_fan", ActuatorRole.EXHAUST_FAN, True, level_pct=75.0),
        now_utc=now,
    )
    assert r_sel1.dispatched is True
    assert calls[-1].data["option"] == "boost"
    hass.states.async_set("select.custom_fan", "boost", {"options": ["off", "eco", "boost"]})
    assert (
        await custom_sel.async_apply(
            ActuatorCommand("select.custom_fan", ActuatorRole.EXHAUST_FAN, True, level_pct=75.0),
            now_utc=now,
        )
    ).coalesced is True
    # Select with Meltem-style options attribute containing "inactive"
    hass.states.async_set(
        "select.custom_fan",
        "low",
        {"options": ["inactive", "low", "high"]},
    )
    assert (
        await custom_sel.async_apply(
            ActuatorCommand("select.custom_fan", ActuatorRole.EXHAUST_FAN, True, level_pct=30.0),
            now_utc=now,
        )
    ).coalesced is True

    # 5) AC Infinity UIS at 25% (step 2 = 20%) converges on repeat without EEPROM write spam
    hass.states.async_set("number.uis_conv", "2", {"min": 0, "max": 10})
    hass.states.async_set("select.uis_conv_mode", "On")
    uis_conv = AcInfinityUisAdapter(
        hass,
        actuator_id="uis_conv",
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.uis_conv",
        mode_select_entity_id="select.uis_conv_mode",
        write_guard=no_guard,
    )
    assert (
        await uis_conv.async_apply(
            ActuatorCommand("uis_conv", ActuatorRole.EXHAUST_FAN, True, level_pct=25.0),
            now_utc=now,
        )
    ).coalesced is True

    # 6) RoomVentilationAdapter select & fan convergence
    hass.states.async_set("select.meltem_conv", "high")
    rv_conv = RoomVentilationAdapter(
        hass,
        actuator_id="rv_conv",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="select.meltem_conv",
        write_guard=no_guard,
    )
    assert (
        await rv_conv.async_apply(
            ActuatorCommand("rv_conv", ActuatorRole.ROOM_VENTILATION, True, level_pct=75.0),
            now_utc=now,
        )
    ).coalesced is True
    assert (
        await rv_conv.async_apply(
            ActuatorCommand(
                "rv_conv",
                ActuatorRole.ROOM_VENTILATION,
                True,
                preset_mode="high",
            ),
            now_utc=now,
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
        write_guard=no_guard,
    )
    assert (
        await rv_fan_conv.async_apply(
            ActuatorCommand("rv_fan_conv", ActuatorRole.ROOM_VENTILATION, True, level_pct=75.0),
            now_utc=now,
        )
    ).coalesced is True

    hass.states.async_set("number.uis_conv", "0", {"min": 0, "max": 10})
    hass.states.async_set("select.uis_conv_mode", "Off")
    assert (
        await uis_conv.async_apply(
            ActuatorCommand("uis_conv", ActuatorRole.EXHAUST_FAN, False),
            now_utc=now,
        )
    ).coalesced is True
    hass.states.async_set("number.uis_conv", "bad")
    assert (
        uis_conv._is_already_converged(ActuatorCommand("uis_conv", ActuatorRole.EXHAUST_FAN, False))
        is False
    )
    hass.states.async_set("number.uis_conv", "nan")
    assert (
        uis_conv._is_already_converged(ActuatorCommand("uis_conv", ActuatorRole.EXHAUST_FAN, False))
        is False
    )
    hass.states.async_set("number.ec_fan", "bad")
    assert (
        num_fan._is_already_converged(
            ActuatorCommand("number.ec_fan", ActuatorRole.EXHAUST_FAN, True, level_pct=20.0)
        )
        is False
    )
    hass.states.async_set("number.ec_fan", "nan")
    assert (
        num_fan._is_already_converged(
            ActuatorCommand("number.ec_fan", ActuatorRole.EXHAUST_FAN, True, level_pct=20.0)
        )
        is False
    )
    hass.states.async_set("light.dim_no_attr", "on", {"supported_color_modes": ["brightness"]})
    dim_no_attr = LightActuatorAdapter(
        hass,
        actuator_id="light.dim_no_attr",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="light.dim_no_attr",
        write_guard=no_guard,
    )
    assert (
        await dim_no_attr.async_apply(
            ActuatorCommand("light.dim_no_attr", ActuatorRole.GROW_LIGHT, True, level_pct=50.0),
            now_utc=now,
        )
    ).dispatched is True


async def test_climate_mode_mismatch_dry_safety_and_shared_entity_ids(
    hass: HomeAssistant,
) -> None:
    """Verify ClimateActuatorAdapter DRY safety, HEAT/COOL mismatch detection, and shared IDs."""
    calls = register_recording_services(
        hass,
        {"climate": ("set_hvac_mode", "set_temperature")},
    )
    now = datetime(2026, 12, 9, 21, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)

    # ClimateActuatorAdapter: DEHUMIDIFIER never passes RH% to set_temperature,
    # and COOLER command detects when shared mini-split is currently in HEAT mode!
    before_len = len(calls)
    hass.states.async_set("climate.split", HVACMode.HEAT, {"temperature": 23.0})
    clim_split = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.split",
        role=ActuatorRole.COOLER,
        entity_id="climate.split",
        write_guard=no_guard,
    )
    # Same temperature 23.0, but mode is HEAT instead of COOL -> must NOT coalesce!
    r_switch_cool = await clim_split.async_apply(
        ActuatorCommand("climate.split", ActuatorRole.COOLER, True, level_pct=23.0),
        now_utc=now,
    )
    assert r_switch_cool.dispatched is True
    assert calls[-2].data["hvac_mode"] == "cool"
    assert calls[-1].data["temperature"] == 23.0

    hass.states.async_set("climate.split", HVACMode.OFF)
    calls_before_dry = len(calls)
    await clim_split.async_apply(
        ActuatorCommand("climate.split", ActuatorRole.DEHUMIDIFIER, True, level_pct=52.0),
        now_utc=now,
    )
    dry_calls = calls[calls_before_dry:]
    assert [c.service for c in dry_calls] == ["set_hvac_mode"]
    assert dry_calls[0].data["hvac_mode"] == "dry"
    assert len(calls) > before_len

    from custom_components.kraut_control.const import CONF_DEVICE_BINDINGS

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

    # Convergence branches: COOL within temp deadband, DRY ignoring RH%, and OFF
    hass.states.async_set("climate.split", "cool", {"temperature": 23.0})
    assert (
        await clim_split.async_apply(
            ActuatorCommand("climate.split", ActuatorRole.COOLER, True, level_pct=23.1),
            now_utc=now,
        )
    ).coalesced is True
    hass.states.async_set("climate.split", "dry")
    assert (
        await clim_split.async_apply(
            ActuatorCommand("climate.split", ActuatorRole.DEHUMIDIFIER, True, level_pct=52.0),
            now_utc=now,
        )
    ).coalesced is True
    hass.states.async_set("climate.split", HVACMode.OFF)
    assert (
        await clim_split.async_apply(
            ActuatorCommand("climate.split", ActuatorRole.COOLER, False),
            now_utc=now,
        )
    ).coalesced is True


async def test_power_unit_normalization_shared_climate_roles_and_fahrenheit_units(
    hass: HomeAssistant,
) -> None:
    """Verify kW/mW power scaling, role-aware Climate state, and Fahrenheit unit conversions."""
    from homeassistant.const import UnitOfTemperature
    from homeassistant.util.unit_system import US_CUSTOMARY_SYSTEM

    calls = register_recording_services(
        hass,
        {
            "switch": ("turn_on", "turn_off"),
            "climate": ("set_hvac_mode", "set_temperature"),
        },
    )
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)

    # 1) Power sensor unit normalization (kW -> W, mW -> W) and deduplicated factory power sensor
    hass.states.async_set("switch.lamp", "on")
    hass.states.async_set("sensor.lamp_kw", "0.35", {"unit_of_measurement": "kW"})
    sw_kw = SwitchActuatorAdapter(
        hass,
        actuator_id="switch.lamp",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="switch.lamp",
        power_sensor_entity_id="sensor.lamp_kw",
        write_guard=no_guard,
    )
    assert sw_kw.read_snapshot(now_utc=now).power_w == pytest.approx(350.0)
    hass.states.async_set("sensor.lamp_kw", "500", {"unit_of_measurement": "mW"})
    assert sw_kw.read_snapshot(now_utc=now).power_w == pytest.approx(0.5)
    # Binary switch converges cleanly even when controller attaches a target_level (e.g. 24.5 °C)
    assert (
        await sw_kw.async_apply(
            ActuatorCommand("switch.lamp", ActuatorRole.HEATER, True, level_pct=24.5),
            now_utc=now,
        )
    ).coalesced is True

    from custom_components.kraut_control.const import CONF_DEVICE_BINDINGS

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
    assert built_dedup["fan.exh"].read_snapshot(now_utc=now).power_w is None

    # 2) Role-aware ClimateActuatorAdapter._read_hardware_state prevents shared heater/cooler clash
    hass.states.async_set("climate.shared", HVACMode.HEAT, {"temperature": 24.0})
    clim_heat = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.shared",
        role=ActuatorRole.HEATER,
        entity_id="climate.shared",
        write_guard=no_guard,
    )
    clim_cool = ClimateActuatorAdapter(
        hass,
        actuator_id="cooler:climate.shared",
        role=ActuatorRole.COOLER,
        entity_id="climate.shared",
        write_guard=no_guard,
    )
    assert clim_heat.read_snapshot(now_utc=now).is_on is True
    assert clim_cool.read_snapshot(now_utc=now).is_on is False

    # Fahrenheit HA unit system converts °C <-> °F cleanly on climate read/write/convergence
    orig_units = hass.config.units
    try:
        hass.config.units = US_CUSTOMARY_SYSTEM
        assert hass.config.units.temperature_unit == UnitOfTemperature.FAHRENHEIT
        hass.states.async_set("climate.shared", HVACMode.OFF)
        await clim_heat.async_apply(
            ActuatorCommand("climate.shared", ActuatorRole.HEATER, True, level_pct=25.0),
            now_utc=now,
        )
        assert calls[-1].data["temperature"] == pytest.approx(77.0)
        hass.states.async_set("climate.shared", HVACMode.HEAT, {"temperature": 77.0})
        assert clim_heat.read_snapshot(now_utc=now).level_pct == pytest.approx(25.0)
        assert (
            await clim_heat.async_apply(
                ActuatorCommand("climate.shared", ActuatorRole.HEATER, True, level_pct=25.0),
                now_utc=now,
            )
        ).coalesced is True
    finally:
        hass.config.units = orig_units


async def test_humidifier_cover_valve_and_nullable_number_convergence(
    hass: HomeAssistant,
) -> None:
    """Verify humidifier clamping/modes, cover/valve convergence, and nullable number bounds."""
    calls = register_recording_services(
        hass,
        {
            "humidifier": ("turn_on", "turn_off", "set_humidity", "set_mode"),
            "valve": ("open_valve", "close_valve", "set_valve_position"),
            "cover": ("open_cover", "close_cover", "set_cover_position"),
        },
    )
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)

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
        write_guard=no_guard,
    )
    # 30% clamps to min_humidity 40% and mode matches "eco" -> converged!
    assert (
        await hum_clamp.async_apply(
            ActuatorCommand(
                "humidifier.clamp",
                ActuatorRole.HUMIDIFIER,
                True,
                level_pct=30.0,
                preset_mode="eco",
            ),
            now_utc=now,
        )
    ).coalesced is True
    # Different mode "boost" is NOT converged -> dispatches!
    assert (
        await hum_clamp.async_apply(
            ActuatorCommand(
                "humidifier.clamp",
                ActuatorRole.HUMIDIFIER,
                True,
                level_pct=30.0,
                preset_mode="boost",
            ),
            now_utc=now,
        )
    ).dispatched is True
    assert calls[-2].data["humidity"] == 40
    # Inverted bounds fallback safely
    hass.states.async_set("humidifier.clamp", "off", {"min_humidity": 80, "max_humidity": 20})
    assert hum_clamp._clamped_humidity(hass.states.get("humidifier.clamp"), 55.0) == 55
    assert (
        await hum_clamp.async_apply(
            ActuatorCommand("humidifier.clamp", ActuatorRole.HUMIDIFIER, False),
            now_utc=now,
        )
    ).coalesced is True
    hass.states.async_set("humidifier.clamp", "on", {})
    assert (
        await hum_clamp.async_apply(
            ActuatorCommand("humidifier.clamp", ActuatorRole.HUMIDIFIER, True, level_pct=55.0),
            now_utc=now,
        )
    ).coalesced is True

    # Cover & Valve convergence for binary & positioned variants + nullable Number bounds
    hass.states.async_set("cover.bin", "closed", {"supported_features": 0})
    cov_bin = CoverActuatorAdapter(
        hass,
        actuator_id="cover.bin",
        role=ActuatorRole.SHADING_COVER,
        entity_id="cover.bin",
        write_guard=no_guard,
    )
    assert (
        await cov_bin.async_apply(
            ActuatorCommand("cover.bin", ActuatorRole.SHADING_COVER, True, level_pct=85.0),
            now_utc=now,
        )
    ).coalesced is True
    hass.states.async_set("cover.bin", "open", {"supported_features": 0})
    assert (
        await cov_bin.async_apply(
            ActuatorCommand("cover.bin", ActuatorRole.SHADING_COVER, True, level_pct=0.0),
            now_utc=now,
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
        write_guard=no_guard,
    )
    assert (
        await cov_pos.async_apply(
            ActuatorCommand("cover.pos", ActuatorRole.SHADING_COVER, True, level_pct=85.0),
            now_utc=now,
        )
    ).coalesced is True

    hass.states.async_set("valve.bin", "open", {"supported_features": 0})
    val_bin = ValveActuatorAdapter(
        hass,
        actuator_id="valve.bin",
        role=ActuatorRole.IRRIGATION_VALVE,
        entity_id="valve.bin",
        write_guard=no_guard,
    )
    assert (
        await val_bin.async_apply(
            ActuatorCommand("valve.bin", ActuatorRole.IRRIGATION_VALVE, True, level_pct=50.0),
            now_utc=now,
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
        write_guard=no_guard,
    )
    assert (
        await val_pos.async_apply(
            ActuatorCommand("valve.pos", ActuatorRole.IRRIGATION_VALVE, True, level_pct=80.0),
            now_utc=now,
        )
    ).coalesced is True
    hass.states.async_set("valve.pos", "closed", {"supported_features": 0})
    assert (
        await val_pos.async_apply(
            ActuatorCommand("valve.pos", ActuatorRole.IRRIGATION_VALVE, False),
            now_utc=now,
        )
    ).coalesced is True

    hass.states.async_set("number.null_bounds", "50", {"min": None, "max": None, "step": None})
    num_null = NumberActuatorAdapter(
        hass,
        actuator_id="number.null_bounds",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="number.null_bounds",
        write_guard=no_guard,
    )
    assert num_null.read_snapshot(now_utc=now).level_pct == pytest.approx(50.0)


async def test_uis_lowercase_options_and_room_ventilation_hardening(
    hass: HomeAssistant,
) -> None:
    """Verify UIS lowercase option resolution and RoomVentilationAdapter hardening."""
    calls = register_recording_services(
        hass,
        {
            "fan": ("turn_on", "turn_off", "set_percentage", "set_preset_mode"),
            "number": ("set_value",),
            "select": ("select_option",),
        },
    )
    now = datetime(2026, 12, 10, 12, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)

    # AcInfinityUisAdapter lowercase option resolution ("off"/"on"/"auto")
    hass.states.async_set("number.uis_lc", "0", {"min": 0, "max": 10})
    hass.states.async_set("select.uis_lc_mode", "off", {"options": ["off", "on", "auto"]})
    uis_lc = AcInfinityUisAdapter(
        hass,
        actuator_id="uis_lc",
        role=ActuatorRole.EXHAUST_FAN,
        speed_number_entity_id="number.uis_lc",
        mode_select_entity_id="select.uis_lc_mode",
        write_guard=no_guard,
    )
    await uis_lc.async_apply(
        ActuatorCommand("uis_lc", ActuatorRole.EXHAUST_FAN, True, level_pct=50.0),
        now_utc=now,
    )
    assert calls[-2].data["option"] == "on"
    hass.states.async_set("select.uis_lc_mode", "on", {"options": ["off", "on", "auto"]})
    hass.states.async_set("number.uis_lc", "5", {"min": 0, "max": 10})
    assert (
        await uis_lc.async_apply(
            ActuatorCommand("uis_lc", ActuatorRole.EXHAUST_FAN, True, level_pct=50.0),
            now_utc=now,
        )
    ).coalesced is True

    # RoomVentilationAdapter with custom non-Meltem options & RELEASE_ONLY snapshot restore
    hass.states.async_set(
        "select.custom_hrv", "eco", {"options": ["off", "eco", "normal", "boost"]}
    )
    rv_custom = RoomVentilationAdapter(
        hass,
        actuator_id="rv_custom",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="select.custom_hrv",
        write_guard=no_guard,
    )
    assert rv_custom.read_snapshot(now_utc=now).is_on is True
    assert rv_custom.capture_transient_snapshot() is not None
    await rv_custom.async_apply(
        ActuatorCommand("rv_custom", ActuatorRole.ROOM_VENTILATION, True, level_pct=100.0),
        now_utc=now,
    )
    assert calls[-1].data["option"] == "boost"
    # RELEASE_ONLY restores captured transient snapshot ("eco") instead of leaving HRV on "boost"!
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
        write_guard=no_guard,
    )
    # Extract fan is at 40% != 80% -> NOT converged!
    assert (
        await rv_dual.async_apply(
            ActuatorCommand("rv_dual", ActuatorRole.ROOM_VENTILATION, True, level_pct=80.0),
            now_utc=now,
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
            now_utc=now,
        )
    ).coalesced is True
    # Binary fan & preset fan convergence + ServiceNotFound resilience on restore/standby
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
        write_guard=no_guard,
    )
    assert (
        await rv_meltem_opts.async_apply(
            ActuatorCommand("rv_meltem_opts", ActuatorRole.ROOM_VENTILATION, True, level_pct=40.0),
            now_utc=now,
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
        write_guard=no_guard,
    )
    assert (
        await rv_bin.async_apply(
            ActuatorCommand("rv_bin", ActuatorRole.ROOM_VENTILATION, True, preset_mode="auto"),
            now_utc=now,
        )
    ).coalesced is True
    hass.states.async_set("fan.bin_hrv", "on", {"supported_features": 0})
    assert (
        await rv_bin.async_apply(
            ActuatorCommand("rv_bin", ActuatorRole.ROOM_VENTILATION, True, level_pct=75.0),
            now_utc=now,
        )
    ).coalesced is True
    hass.states.async_set("fan.bin_hrv", "off", {"supported_features": 0})
    assert (
        await rv_bin.async_apply(
            ActuatorCommand("rv_bin", ActuatorRole.ROOM_VENTILATION, True, level_pct=0.0),
            now_utc=now,
        )
    ).coalesced is True
    assert (
        await rv_bin.async_apply(
            ActuatorCommand("rv_bin", ActuatorRole.ROOM_VENTILATION, True, level_pct=50.0),
            now_utc=now,
        )
    ).dispatched is True

    hass.services.async_remove("select", "select_option")
    hass.states.async_set("select.custom_hrv", "eco", {"options": ["off", "eco", "boost"]})
    rv_custom.capture_transient_snapshot()
    assert await rv_custom.async_restore_transient_snapshot() is False
    assert rv_custom.has_transient_snapshot is True
    assert await rv_custom.async_apply_standby(StandbyReleasePolicy.APPLY_BASELINE_PRESET) is False


async def test_stepped_fans_climate_bounds_hvac_modes_standby_options_and_transitional_echoes(
    hass: HomeAssistant,
) -> None:
    """Verify stepped fan deadband, climate bounds/modes, standby preset guard, & valve echoes."""
    calls = register_recording_services(
        hass,
        {
            "fan": ("turn_on", "turn_off", "set_percentage", "set_preset_mode"),
            "light": ("turn_on", "turn_off"),
            "climate": ("set_hvac_mode", "set_temperature"),
            "select": ("select_option",),
            "valve": ("open_valve", "close_valve", "set_valve_position"),
            "cover": ("open_cover", "close_cover", "set_cover_position"),
        },
    )
    clock = [100.0]
    now = datetime(2026, 12, 9, 21, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)

    # 1) 10-speed fan (percentage_step=10.0) quantized to 30% converges on 25% target without spam!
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
        write_guard=no_guard,
    )
    assert (
        await stepped_fan.async_apply(
            ActuatorCommand("fan.stepped", ActuatorRole.EXHAUST_FAN, True, level_pct=25.0),
            now_utc=now,
        )
    ).coalesced is True

    # RoomVentilationAdapter stepped fan also converges on quantized percentage_step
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
        write_guard=no_guard,
    )
    assert (
        await rv_stepped.async_apply(
            ActuatorCommand("rv_stepped", ActuatorRole.ROOM_VENTILATION, True, level_pct=75.0),
            now_utc=now,
        )
    ).coalesced is True

    # 2) Light with supported_color_modes=None does not raise TypeError
    hass.states.async_set("light.null_modes", "on", {"supported_color_modes": None})
    null_light = LightActuatorAdapter(
        hass,
        actuator_id="light.null_modes",
        role=ActuatorRole.GROW_LIGHT,
        entity_id="light.null_modes",
        write_guard=no_guard,
    )
    assert (
        await null_light.async_apply(
            ActuatorCommand("light.null_modes", ActuatorRole.GROW_LIGHT, True, level_pct=50.0),
            now_utc=now,
        )
    ).coalesced is True

    # 3) ClimateActuatorAdapter: clamps temp to [min_temp, max_temp], handles missing temp, &
    # gracefully skips unsupported hvac_modes (e.g. cool on heat-only TRV or off unsupported)!
    hass.states.async_set(
        "climate.trv",
        HVACMode.HEAT,
        {"hvac_modes": [HVACMode.HEAT, HVACMode.OFF], "min_temp": 16.0, "max_temp": 26.0},
    )
    trv = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.trv",
        role=ActuatorRole.HEATER,
        entity_id="climate.trv",
        write_guard=no_guard,
    )
    # Missing temperature attr with TARGET_TEMPERATURE is not converged -> dispatches clamped
    r_clamp = await trv.async_apply(
        ActuatorCommand("climate.trv", ActuatorRole.HEATER, True, level_pct=12.0),
        now_utc=now,
    )
    assert r_clamp.dispatched is True
    assert calls[-1].data["temperature"] == pytest.approx(16.0)
    # Now at clamped 16.0 -> repeat 12.0 converges without spamming!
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
            now_utc=now,
        )
    ).coalesced is True
    # Unsupported COOL request on heat-only TRV returns unsupported_hvac_mode cleanly (no crash!)
    r_unsup = await trv.async_apply(
        ActuatorCommand(
            "climate.trv", ActuatorRole.COOLER, True, level_pct=20.0, preset_mode="cool"
        ),
        now_utc=now,
    )
    assert r_unsup.dispatched is False
    assert r_unsup.reason == "unsupported_hvac_mode"
    # Unsupported OFF mode & inverted bounds fallback cleanly
    hass.states.async_set(
        "climate.trv",
        HVACMode.HEAT,
        {"hvac_modes": [HVACMode.HEAT], "min_temp": 30.0, "max_temp": 10.0},
    )
    assert trv._clamped_ha_temp(hass.states.get("climate.trv"), 22.0) == pytest.approx(22.0)
    assert trv._clamped_ha_temp(None, 22.0) == pytest.approx(22.0)
    r_unsup_off = await trv.async_apply(
        ActuatorCommand("climate.trv", ActuatorRole.HEATER, False),
        now_utc=now,
    )
    assert r_unsup_off.dispatched is False
    assert r_unsup_off.reason == "unsupported_hvac_mode"

    # 4) Rate-limiter allows preset_mode flips (heat -> cool) immediately inside the interval
    hass.states.async_set("climate.split_rl", HVACMode.OFF)
    split_rl = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.split_rl",
        role=ActuatorRole.HEATER,
        entity_id="climate.split_rl",
        write_guard=WriteGuardConfig(min_command_interval_s=30.0),
        monotonic_fn=lambda: clock[0],
    )
    assert (
        await split_rl.async_apply(
            ActuatorCommand(
                "climate.split_rl", ActuatorRole.HEATER, True, level_pct=24.0, preset_mode="heat"
            ),
            now_utc=now,
        )
    ).dispatched is True
    clock[0] = 105.0
    hass.states.async_set("climate.split_rl", HVACMode.HEAT, {"temperature": 24.0})
    assert (
        await split_rl.async_apply(
            ActuatorCommand(
                "climate.split_rl", ActuatorRole.COOLER, True, level_pct=22.0, preset_mode="cool"
            ),
            now_utc=now,
        )
    ).dispatched is True

    # 5) RoomVentilationAdapter standby matches option case-insensitively and skips invalid presets
    hass.states.async_set("select.cased_hrv", "High", {"options": ["Off", "Low", "High"]})
    rv_cased = RoomVentilationAdapter(
        hass,
        actuator_id="rv_cased",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="select.cased_hrv",
        write_guard=no_guard,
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
        write_guard=no_guard,
    )
    assert (
        await rv_fallback.async_apply_standby(
            StandbyReleasePolicy.APPLY_BASELINE_PRESET, baseline_preset="low"
        )
        is True
    )
    assert calls[-1].service == "turn_on"
    rv_fallback.clear_transient_snapshot()

    # 6) Transitional valve echo ("opening") past echo window does NOT trigger Manual Hold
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
        write_guard=no_guard,
    )
    tracker.async_start()
    await valve_m.async_apply(
        ActuatorCommand("valve.motor", ActuatorRole.IRRIGATION_VALVE, True),
        now_utc=now,
    )
    clock[0] = 106.0
    hass.states.async_set("valve.motor", "opening", {"supported_features": 0})
    await hass.async_block_till_done()
    assert tracker.is_on_hold("valve.motor") is False
    tracker.async_stop()


async def test_climate_cold_boot_typing_dual_mode_and_safe_setback(
    hass: HomeAssistant,
) -> None:
    """Verify heat-only TRV typing, cold-boot entity registry fallback, and safe setback."""
    from homeassistant.components.climate import ClimateEntityFeature
    from homeassistant.helpers import entity_registry as er
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.lung_room import (
        LungRoomDomainCoordinator,
        resolve_climate_capabilities,
    )

    now = datetime(2026, 12, 15, 12, 0, tzinfo=UTC)
    temp_calls: list[float] = []

    async def _set_temp(call: ServiceCall) -> None:
        temp_calls.append(float(call.data["temperature"]))

    async def _noop(_call: ServiceCall) -> None:
        return None

    hass.services.async_register("climate", "set_temperature", _set_temp)
    hass.services.async_register("climate", "set_hvac_mode", _noop)

    # 1) Safety: heat-only TRV without OFF never gets 30 °C setback even if role=COOLER
    hass.states.async_set(
        "climate.trv_heat_only",
        "heat",
        {
            "hvac_modes": ["heat"],
            "temperature": 22.0,
            "min_temp": 5.0,
            "max_temp": 30.0,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    trv_misclassified = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.trv_heat_only",
        role=ActuatorRole.COOLER,
        entity_id="climate.trv_heat_only",
        write_guard=WriteGuardConfig(min_command_interval_s=0.0),
    )
    res_off = await trv_misclassified.async_apply(
        ActuatorCommand("climate.trv_heat_only", ActuatorRole.COOLER, False),
        now_utc=now,
    )
    assert res_off.dispatched is True
    assert temp_calls == [15.0]

    # When TRV is at 15.0 °C setback, _read_hardware_state reports is_on=False
    hass.states.async_set(
        "climate.trv_heat_only",
        "heat",
        {
            "hvac_modes": ["heat"],
            "temperature": 15.0,
            "min_temp": 5.0,
            "max_temp": 30.0,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    trv_heater = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.trv_heat_only",
        role=ActuatorRole.HEATER,
        entity_id="climate.trv_heat_only",
        write_guard=WriteGuardConfig(min_command_interval_s=0.0),
    )
    assert trv_heater.read_snapshot(now_utc=now).is_on is False

    # 2) Dual-mode adapter reports is_on=True for heat & cool and picks safe setback direction
    hass.states.async_set(
        "climate.split_ac",
        "heat",
        {
            "hvac_modes": ["heat", "cool"],
            "temperature": 23.0,
            "min_temp": 16.0,
            "max_temp": 30.0,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    dual = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.split_ac",
        role=ActuatorRole.COOLER,
        entity_id="climate.split_ac",
        dual_mode=True,
        write_guard=WriteGuardConfig(min_command_interval_s=0.0),
    )
    assert dual.is_dual_mode is True
    assert dual.read_snapshot(now_utc=now).is_on is True
    temp_calls.clear()
    # Turning off while state == "heat" uses 16.0 (clamped 15.0)
    await dual.async_apply(
        ActuatorCommand("climate.split_ac", ActuatorRole.COOLER, False),
        now_utc=now,
    )
    assert temp_calls == [16.0]

    # Turning off while state == "cool" uses 30.0
    hass.states.async_set(
        "climate.split_ac",
        "cool",
        {
            "hvac_modes": ["heat", "cool"],
            "temperature": 21.0,
            "min_temp": 16.0,
            "max_temp": 30.0,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    assert dual.read_snapshot(now_utc=now).is_on is True
    temp_calls.clear()
    await dual.async_apply(
        ActuatorCommand("climate.split_ac", ActuatorRole.COOLER, False),
        now_utc=now,
    )
    assert temp_calls == [30.0]

    # Ambiguous heat_cool with no prior command refuses blind setback cleanly
    hass.states.async_set(
        "climate.split_ac",
        "heat_cool",
        {
            "hvac_modes": ["heat", "cool", "heat_cool"],
            "temperature": 22.0,
            "min_temp": 16.0,
            "max_temp": 30.0,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    fresh_dual = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.split_ac",
        role=ActuatorRole.COOLER,
        entity_id="climate.split_ac",
        dual_mode=True,
        write_guard=WriteGuardConfig(min_command_interval_s=0.0),
    )
    assert fresh_dual._idle_setback_ha_temp(hass.states.get("climate.split_ac")) is None
    # Explicit preset_mode on off command resolves direction cleanly
    assert (
        fresh_dual._idle_setback_ha_temp(
            hass.states.get("climate.split_ac"),
            command=ActuatorCommand(
                "climate.split_ac", ActuatorRole.HEATER, False, preset_mode="heat"
            ),
        )
        == 16.0
    )
    # Cool-only without OFF settles to 30.0 even if state is "auto"
    hass.states.async_set(
        "climate.cool_only",
        "auto",
        {
            "hvac_modes": ["cool", "auto"],
            "temperature": 22.0,
            "min_temp": 16.0,
            "max_temp": 30.0,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    cool_only_ad = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.cool_only",
        role=ActuatorRole.COOLER,
        entity_id="climate.cool_only",
    )
    assert cool_only_ad._idle_setback_ha_temp(hass.states.get("climate.cool_only")) == 30.0

    # 3) Cold-boot entity_registry capabilities fallback + dynamic runtime capability sync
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
    # State is None at cold boot -> registry capabilities still resolve heat-only (True, False)!
    assert resolve_climate_capabilities(hass, "climate.cold_room_trv") == (True, False)

    # Dynamic sync: starts unknown (no state/registry caps) -> live state later arrives heat-only
    arbiter = LungRoomDomainCoordinator.async_get(hass)
    sub = ConfigSubentry(
        data=MappingProxyType(
            {
                "room_name": "Dynamic Room",
                "room_climate": "climate.late_boot_trv",
            }
        ),
        subentry_type="lung_room",
        title="Dynamic Room",
        unique_id="dynamic_room_b01",
    )
    tracker = ManualOverrideTracker(hass)
    room_key = arbiter.register_growbox_room("entry_b01", sub, tracker)
    assert room_key is not None
    targets_before = arbiter.room_targets(room_key)
    assert targets_before is not None
    assert targets_before.heater_id == "climate.late_boot_trv"
    assert targets_before.cooler_id == "climate.late_boot_trv"
    ad_before = arbiter.room_adapters(room_key)["climate.late_boot_trv"]
    assert isinstance(ad_before, ClimateActuatorAdapter) and ad_before.is_dual_mode is True

    # Live state appears as heat-only -> next async_update_demand updates targets & adapter role!
    hass.states.async_set("climate.late_boot_trv", "heat", {"hvac_modes": ["off", "heat"]})
    await arbiter.async_update_demand(room_key, "entry_b01", None, now_utc=now)
    targets_after = arbiter.room_targets(room_key)
    assert targets_after is not None
    assert targets_after.heater_id == "climate.late_boot_trv"
    assert targets_after.cooler_id is None
    assert ad_before.role is ActuatorRole.HEATER
    assert ad_before.is_dual_mode is False
    assert ad_before.read_snapshot(now_utc=now).preset_mode == "heat"

    # Cool-only live state resolves to COOLER / non-dual-mode
    hass.states.async_set("climate.late_boot_trv", "cool", {"hvac_modes": ["off", "cool"]})
    await arbiter.async_update_demand(room_key, "entry_b01", None, now_utc=now)
    targets_cool = arbiter.room_targets(room_key)
    assert targets_cool is not None
    assert targets_cool.cooler_id == "climate.late_boot_trv"
    assert targets_cool.heater_id is None
    assert ad_before.role is ActuatorRole.COOLER
    assert ad_before.is_dual_mode is False
    assert ad_before.read_snapshot(now_utc=now).preset_mode == "cool"
    hass.states.async_set("climate.late_boot_trv", "off", {"hvac_modes": ["off", "cool"]})
    assert ad_before.read_snapshot(now_utc=now).preset_mode is None
    assert arbiter.room_targets(None) is None
    assert arbiter.unavailable_room_actuator_ids(None) == frozenset()
    await arbiter.async_unregister_growbox("entry_b01", room_key, now_utc=now)


async def test_number_step_floor_climate_step_deadband_and_select_case(
    hass: HomeAssistant,
) -> None:
    """Verify number step floor, climate step deadband, and case-insensitive select presets."""
    from homeassistant.components.climate import ClimateEntityFeature

    from custom_components.kraut_control.adapters import SelectActuatorAdapter

    calls = register_recording_services(
        hass,
        {
            "number": ("set_value",),
            "select": ("select_option",),
            "climate": ("set_hvac_mode", "set_temperature"),
        },
    )
    now = datetime(2026, 12, 17, 12, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)

    # NumberActuatorAdapter never quantizes positive turn_on=True to min_v (OFF)
    hass.states.async_set("number.ec_ten_step", "0", {"min": 0, "max": 10, "step": 1})
    num_ec = NumberActuatorAdapter(
        hass,
        actuator_id="number.ec_ten_step",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="number.ec_ten_step",
        write_guard=no_guard,
    )
    res_ec = await num_ec.async_apply(
        ActuatorCommand("number.ec_ten_step", ActuatorRole.EXHAUST_FAN, True, level_pct=4.0),
        now_utc=now,
    )
    assert res_ec.dispatched is True
    assert calls[-1].data["value"] == 1.0

    # RoomVentilationAdapter number.* (0..4, step=1) at 10% sets Stufe 1 (not 0=OFF)
    hass.states.async_set("number.kwl_four_step", "0", {"min": 0, "max": 4, "step": 1})
    rv_num = RoomVentilationAdapter(
        hass,
        actuator_id="rv_num_step",
        role=ActuatorRole.ROOM_VENTILATION,
        primary_entity_id="number.kwl_four_step",
        write_guard=no_guard,
    )
    res_kwl = await rv_num.async_apply(
        ActuatorCommand("rv_num_step", ActuatorRole.ROOM_VENTILATION, True, level_pct=10.0),
        now_utc=now,
    )
    assert res_kwl.dispatched is True
    assert calls[-1].data["value"] == 1.0

    # ClimateActuatorAdapter respects target_temp_step=1.0 for convergence & idle setback
    hass.states.async_set(
        "climate.trv_1c",
        HVACMode.HEAT,
        {
            "hvac_modes": [HVACMode.HEAT],
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
            "min_temp": 15.0,
            "max_temp": 28.0,
            "target_temp_step": 1.0,
            "temperature": 21.0,
        },
    )
    trv = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.trv_1c",
        role=ActuatorRole.HEATER,
        entity_id="climate.trv_1c",
        write_guard=no_guard,
    )
    # 21.4 quantized by 1.0°C TRV to 21.0 -> delta 0.4 <= 0.5 deadband -> already converged!
    res_trv_conv = await trv.async_apply(
        ActuatorCommand("climate.trv_1c", ActuatorRole.HEATER, True, level_pct=21.4),
        now_utc=now,
    )
    assert res_trv_conv.coalesced is True
    assert res_trv_conv.reason == "already_converged"

    # Idle setback at 15.4°C on 1.0°C step heat-only TRV reads is_on=False and converges on OFF
    hass.states.async_set(
        "climate.trv_1c",
        HVACMode.HEAT,
        {
            "hvac_modes": [HVACMode.HEAT],
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
            "min_temp": 15.0,
            "max_temp": 28.0,
            "target_temp_step": 1.0,
            "temperature": 15.4,
        },
    )
    assert trv.read_snapshot(now_utc=now).is_on is False
    res_trv_off = await trv.async_apply(
        ActuatorCommand("climate.trv_1c", ActuatorRole.HEATER, False),
        now_utc=now,
    )
    assert res_trv_off.coalesced is True

    # SelectActuatorAdapter resolves preset_mode case-insensitively against options
    hass.states.async_set("select.cased_fan", "Off", {"options": ["Off", "Low", "High"]})
    sel_cased = SelectActuatorAdapter(
        hass,
        actuator_id="select.cased_fan",
        role=ActuatorRole.EXHAUST_FAN,
        entity_id="select.cased_fan",
        write_guard=no_guard,
    )
    calls.clear()
    res_sel = await sel_cased.async_apply(
        ActuatorCommand("select.cased_fan", ActuatorRole.EXHAUST_FAN, True, preset_mode="high"),
        now_utc=now,
    )
    assert res_sel.dispatched is True
    assert calls[-1].data["option"] == "High"
    hass.states.async_set("select.cased_fan", "High", {"options": ["Off", "Low", "High"]})
    res_sel_conv = await sel_cased.async_apply(
        ActuatorCommand("select.cased_fan", ActuatorRole.EXHAUST_FAN, True, preset_mode="high"),
        now_utc=now,
    )
    assert res_sel_conv.coalesced is True


async def test_adapters_handle_non_finite_level_pct_safely(
    hass: HomeAssistant,
) -> None:
    """Verify non-finite level_pct (NaN / Inf) never crashes any entity or composite adapter."""
    from homeassistant.components.climate import ClimateEntityFeature
    from homeassistant.components.cover import CoverEntityFeature
    from homeassistant.components.humidifier import HumidifierEntityFeature
    from homeassistant.components.valve import ValveEntityFeature

    from custom_components.kraut_control.adapters import (
        CoverActuatorAdapter,
        HumidifierActuatorAdapter,
        LightActuatorAdapter,
        SelectActuatorAdapter,
        ValveActuatorAdapter,
    )

    register_recording_services(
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
    now = datetime(2026, 12, 17, 12, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)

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
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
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
            write_guard=no_guard,
        ),
        LightActuatorAdapter(
            hass,
            actuator_id="light.nan_safe",
            role=ActuatorRole.GROW_LIGHT,
            entity_id="light.nan_safe",
            write_guard=no_guard,
        ),
        NumberActuatorAdapter(
            hass,
            actuator_id="number.nan_safe",
            role=ActuatorRole.EXHAUST_FAN,
            entity_id="number.nan_safe",
            write_guard=no_guard,
        ),
        SelectActuatorAdapter(
            hass,
            actuator_id="select.nan_safe",
            role=ActuatorRole.EXHAUST_FAN,
            entity_id="select.nan_safe",
            write_guard=no_guard,
        ),
        HumidifierActuatorAdapter(
            hass,
            actuator_id="humidifier.nan_safe",
            role=ActuatorRole.HUMIDIFIER,
            entity_id="humidifier.nan_safe",
            write_guard=no_guard,
        ),
        ClimateActuatorAdapter(
            hass,
            actuator_id="climate.nan_safe",
            role=ActuatorRole.HEATER,
            entity_id="climate.nan_safe",
            write_guard=no_guard,
        ),
        ValveActuatorAdapter(
            hass,
            actuator_id="valve.nan_safe",
            role=ActuatorRole.IRRIGATION_VALVE,
            entity_id="valve.nan_safe",
            write_guard=no_guard,
        ),
        CoverActuatorAdapter(
            hass,
            actuator_id="cover.nan_safe",
            role=ActuatorRole.SHADING_COVER,
            entity_id="cover.nan_safe",
            write_guard=no_guard,
        ),
        AcInfinityUisAdapter(
            hass,
            actuator_id="number.uis_nan",
            role=ActuatorRole.EXHAUST_FAN,
            speed_number_entity_id="number.uis_nan",
            write_guard=no_guard,
        ),
        RoomVentilationAdapter(
            hass,
            actuator_id="rv_nan",
            role=ActuatorRole.ROOM_VENTILATION,
            primary_entity_id="fan.nan_safe",
            write_guard=no_guard,
        ),
    )
    for bad_level in (float("nan"), float("inf"), float("-inf")):
        for ad in nan_adapters:
            res = await ad.async_apply(
                ActuatorCommand(ad.actuator_id, ad.role, True, level_pct=bad_level),
                now_utc=now,
            )
            assert res.failed is False


async def test_shared_room_climate_dehumidifier_and_climate_adapter_optimizations(
    hass: HomeAssistant,
) -> None:
    """Verify shared climate+dehumidifier room entity, skipped redundant mode writes, and set modes."""
    from homeassistant.components.climate import ClimateEntityFeature

    from custom_components.kraut_control.const import (
        CONF_ROOM_CLIMATE,
        CONF_ROOM_DEHUMIDIFIER,
        CONF_ROOM_NAME,
        SUBENTRY_TYPE_LUNG_ROOM,
    )
    from custom_components.kraut_control.lung_room import LungRoomDomainCoordinator

    calls = register_recording_services(
        hass,
        {"climate": ("set_hvac_mode", "set_temperature")},
    )
    now = datetime(2026, 12, 21, 12, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)

    # 1) Same climate.* configured as BOTH room_dehumidifier and room_climate (reversible split AC)
    hass.states.async_set(
        "climate.split_room_ac",
        HVACMode.OFF,
        {
            # Pass a frozenset for hvac_modes to verify set/frozenset acceptance too
            "hvac_modes": frozenset({HVACMode.OFF, HVACMode.HEAT, HVACMode.COOL, HVACMode.DRY}),
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
            "min_temp": 16.0,
            "max_temp": 30.0,
        },
    )
    arbiter = LungRoomDomainCoordinator.async_get(hass)
    sub = ConfigSubentry(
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
    tracker = ManualOverrideTracker(hass)
    room_key = arbiter.register_growbox_room("entry_split", sub, tracker)
    adapter = arbiter.room_adapters(room_key)["climate.split_room_ac"]
    assert isinstance(adapter, ClimateActuatorAdapter)
    assert adapter.is_dual_mode is True
    assert adapter.supports_dry is True

    # Dispatch DRY (dehumidifier role -> hvac_mode="dry", no set_temperature!)
    calls.clear()
    res_dry = await adapter.async_apply(
        ActuatorCommand("climate.split_room_ac", ActuatorRole.DEHUMIDIFIER, True, level_pct=50.0),
        now_utc=now,
    )
    assert res_dry.dispatched is True
    assert [(c.service, c.data) for c in calls] == [
        ("set_hvac_mode", {"entity_id": "climate.split_room_ac", "hvac_mode": "dry"})
    ]

    # When running in dry mode, snapshot reports is_on=True and preset_mode="dry"
    hass.states.async_set(
        "climate.split_room_ac",
        HVACMode.DRY,
        {
            "hvac_modes": {HVACMode.OFF, HVACMode.HEAT, HVACMode.COOL, HVACMode.DRY},
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
            "min_temp": 16.0,
            "max_temp": 30.0,
        },
    )
    snap_dry = adapter.read_snapshot(now_utc=now)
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
        now_utc=now,
    )
    assert res_cool.dispatched is True
    assert [c.service for c in calls] == ["set_hvac_mode", "set_temperature"]
    assert calls[0].data["hvac_mode"] == "cool"
    assert calls[1].data["temperature"] == 21.0

    # Already in COOL at 21.0 °C -> changing target to 20.0 °C skips redundant set_hvac_mode!
    hass.states.async_set(
        "climate.split_room_ac",
        HVACMode.COOL,
        {
            "hvac_modes": {HVACMode.OFF, HVACMode.HEAT, HVACMode.COOL, HVACMode.DRY},
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
            "min_temp": 16.0,
            "max_temp": 30.0,
            "temperature": 21.0,
        },
    )
    adapter._write_guard = no_guard
    calls.clear()
    res_temp_only = await adapter.async_apply(
        ActuatorCommand(
            "climate.split_room_ac",
            ActuatorRole.COOLER,
            True,
            level_pct=20.0,
            preset_mode="cool",
        ),
        now_utc=now,
    )
    assert res_temp_only.dispatched is True
    assert [(c.service, c.data) for c in calls] == [
        ("set_temperature", {"entity_id": "climate.split_room_ac", "temperature": 20.0})
    ]

    # Dispatch HEAT -> switches to heat + sets temperature
    calls.clear()
    res_heat = await adapter.async_apply(
        ActuatorCommand(
            "climate.split_room_ac",
            ActuatorRole.HEATER,
            True,
            level_pct=24.0,
            preset_mode="heat",
        ),
        now_utc=now,
    )
    assert res_heat.dispatched is True
    assert [c.service for c in calls] == ["set_hvac_mode", "set_temperature"]
    assert calls[0].data["hvac_mode"] == "heat"
    assert calls[1].data["temperature"] == 24.0

    # Dynamic capability sync to cool-only preserves supports_dry=True
    hass.states.async_set(
        "climate.split_room_ac",
        HVACMode.OFF,
        {
            "hvac_modes": [HVACMode.OFF, HVACMode.COOL, HVACMode.DRY],
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    await arbiter.async_update_demand(room_key, "entry_split", None, now_utc=now)
    assert adapter.role is ActuatorRole.COOLER
    assert adapter.is_dual_mode is False
    assert adapter.supports_dry is True
    await arbiter.async_unregister_growbox(room_key, "entry_split", now_utc=now)


async def test_climate_unit_bounds_fahrenheit_deadband_and_range_thermostats(
    hass: HomeAssistant,
) -> None:
    """Verify exact bound clamping, Fahrenheit deadband, range readback, and registry fallbacks."""
    from homeassistant.components.climate import ClimateEntityFeature
    from homeassistant.helpers import entity_registry as er
    from homeassistant.util.unit_system import US_CUSTOMARY_SYSTEM
    from pytest_homeassistant.common import MockConfigEntry

    calls = register_recording_services(
        hass,
        {"climate": ("set_hvac_mode", "set_temperature")},
    )
    now = datetime(2026, 12, 22, 12, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)

    # 1) Dedicated climate dehumidifier reports binary UI capability; update_climate_role keeps invariant
    dehum_clim = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.dry_unit",
        role=ActuatorRole.DEHUMIDIFIER,
        entity_id="climate.dry_unit",
        write_guard=no_guard,
    )
    assert dehum_clim.ui_capability_kind() == "binary"
    assert dehum_clim.supports_dry is True

    role_clim = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.role_sync",
        role=ActuatorRole.HEATER,
        entity_id="climate.role_sync",
        write_guard=no_guard,
    )
    assert role_clim.ui_capability_kind() == "temperature"
    role_clim.update_climate_role(ActuatorRole.DEHUMIDIFIER, dual_mode=False)
    assert role_clim.supports_dry is True
    assert role_clim.ui_capability_kind() == "binary"

    # 2) Fractional min_temp/max_temp bounds stay inside [min, max] without out-of-range rounding,
    #    and non-finite bounds are ignored individually.
    hass.states.async_set(
        "climate.frac_bounds",
        HVACMode.HEAT,
        {
            "hvac_modes": ["HEAT", "OFF"],
            "min_temp": 16.05,
            "max_temp": 29.95,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    frac_ad = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.frac_bounds",
        role=ActuatorRole.HEATER,
        entity_id="climate.frac_bounds",
        write_guard=no_guard,
    )
    assert frac_ad._clamped_ha_temp(hass.states.get("climate.frac_bounds"), 12.0) == 16.05
    assert frac_ad._clamped_ha_temp(hass.states.get("climate.frac_bounds"), 35.0) == 29.95
    # Uppercase preset_mode & hvac_modes normalize cleanly; whitespace preset falls back to role
    calls.clear()
    res_upper = await frac_ad.async_apply(
        ActuatorCommand(
            "climate.frac_bounds",
            ActuatorRole.HEATER,
            True,
            level_pct=35.0,
            preset_mode=" HEAT ",
        ),
        now_utc=now,
    )
    assert res_upper.dispatched is True
    assert calls[-1].service == "set_temperature"
    assert calls[-1].data["temperature"] == 29.95

    hass.states.async_set(
        "climate.frac_bounds",
        HVACMode.OFF,
        {
            "hvac_modes": ["HEAT", "OFF"],
            "min_temp": float("nan"),
            "max_temp": 26.0,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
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
        now_utc=now,
    )
    assert res_ws_preset.dispatched is True
    assert calls[0].data["hvac_mode"] == "heat"
    assert calls[1].data["temperature"] == 26.0

    # 3) Fahrenheit clamping & whole-degree 0.5 °F deadband prevent setpoint spam
    orig_units = hass.config.units
    try:
        hass.config.units = US_CUSTOMARY_SYSTEM
        hass.states.async_set(
            "climate.us_tstat",
            HVACMode.HEAT,
            {
                "hvac_modes": [HVACMode.OFF, HVACMode.HEAT],
                "min_temp": 60.0,
                "max_temp": 86.0,
                "temperature": 77.0,
                "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
            },
        )
        us_ad = ClimateActuatorAdapter(
            hass,
            actuator_id="climate.us_tstat",
            role=ActuatorRole.HEATER,
            entity_id="climate.us_tstat",
            write_guard=no_guard,
        )
        assert us_ad._clamped_ha_temp(hass.states.get("climate.us_tstat"), 15.0) == 60.0
        # 25.2 °C -> 77.4 °F; whole-degree thermostat reports 77.0 °F (delta 0.4 <= 0.5 °F)
        assert (
            await us_ad.async_apply(
                ActuatorCommand("climate.us_tstat", ActuatorRole.HEATER, True, level_pct=25.2),
                now_utc=now,
            )
        ).coalesced is True
        # Explicit negative-zero normalization on round(31.999 °F -> -0.0 °C)
        zero_c = us_ad._from_ha_temp(31.999)
        assert zero_c == 0.0 and str(zero_c) == "0.0"
    finally:
        hass.config.units = orig_units

    # 4) TARGET_TEMPERATURE_RANGE-only thermostat: skips set_temperature, reads low/high bounds
    hass.states.async_set(
        "climate.range_only",
        HVACMode.HEAT_COOL,
        {
            "hvac_modes": [HVACMode.OFF, HVACMode.HEAT, HVACMode.COOL, HVACMode.HEAT_COOL],
            "target_temp_low": 20.0,
            "target_temp_high": 26.0,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE_RANGE),
        },
    )
    range_heat = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.range_only",
        role=ActuatorRole.HEATER,
        entity_id="climate.range_only",
        write_guard=no_guard,
    )
    range_cool = ClimateActuatorAdapter(
        hass,
        actuator_id="cooler:climate.range_only",
        role=ActuatorRole.COOLER,
        entity_id="climate.range_only",
        write_guard=no_guard,
    )
    range_dual = ClimateActuatorAdapter(
        hass,
        actuator_id="dual:climate.range_only",
        role=ActuatorRole.COOLER,
        entity_id="climate.range_only",
        dual_mode=True,
        write_guard=no_guard,
    )
    assert range_heat.read_snapshot(now_utc=now).level_pct == pytest.approx(20.0)
    assert range_cool.read_snapshot(now_utc=now).level_pct == pytest.approx(26.0)
    assert range_dual.read_snapshot(now_utc=now).level_pct is None

    # Dual-mode reads low in HEAT and high in COOL
    hass.states.async_set(
        "climate.range_only",
        HVACMode.HEAT,
        {
            "hvac_modes": [HVACMode.OFF, HVACMode.HEAT, HVACMode.COOL],
            "target_temp_low": 21.0,
            "target_temp_high": 26.0,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE_RANGE),
        },
    )
    assert range_dual.read_snapshot(now_utc=now).level_pct == pytest.approx(21.0)
    # Direct dispatch when already in HEAT on range-only entity coalesces without set_temperature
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
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE_RANGE),
        },
    )
    assert range_dual.read_snapshot(now_utc=now).level_pct == pytest.approx(25.5)

    # Turning on a range-only entity from OFF switches mode without calling set_temperature
    hass.states.async_set(
        "climate.range_only",
        HVACMode.OFF,
        {
            "hvac_modes": [HVACMode.OFF, HVACMode.HEAT],
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE_RANGE),
        },
    )
    calls.clear()
    res_range_on = await range_heat.async_apply(
        ActuatorCommand("climate.range_only", ActuatorRole.HEATER, True, level_pct=23.0),
        now_utc=now,
    )
    assert res_range_on.dispatched is True
    assert [c.service for c in calls] == ["set_hvac_mode"]

    # 5) Entity registry cold-boot fallbacks for hvac_modes & supported_features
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
        supported_features=int(ClimateEntityFeature.TARGET_TEMPERATURE_RANGE),
    )
    cold_ad = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.cold_range",
        role=ActuatorRole.HEATER,
        entity_id="climate.cold_range",
        write_guard=no_guard,
    )
    # State is None at cold boot -> registry blocks unsupported cool & blocks set_temperature
    res_cold_cool = await cold_ad.async_apply(
        ActuatorCommand(
            "climate.cold_range", ActuatorRole.COOLER, True, level_pct=20.0, preset_mode="cool"
        ),
        now_utc=now,
    )
    assert res_cold_cool.dispatched is False
    assert res_cold_cool.reason == "unsupported_hvac_mode"
    calls.clear()
    res_cold_heat = await cold_ad.async_apply(
        ActuatorCommand("climate.cold_range", ActuatorRole.HEATER, True, level_pct=22.0),
        now_utc=now,
    )
    assert res_cold_heat.dispatched is True
    assert [c.service for c in calls] == ["set_hvac_mode"]

    # Blank-only hvac_modes list is treated as unknown (fail-open)
    hass.states.async_set("climate.blank_modes", HVACMode.OFF, {"hvac_modes": ["  ", ""]})
    blank_ad = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.blank_modes",
        role=ActuatorRole.HEATER,
        entity_id="climate.blank_modes",
        write_guard=no_guard,
    )
    assert blank_ad._supports_hvac_mode(hass.states.get("climate.blank_modes"), HVACMode.HEAT)


async def test_climate_setback_safety_dry_exit_partial_failure_and_override_echo(
    hass: HomeAssistant,
) -> None:
    """Verify idle setback direction/convergence, DRY exit without OFF, partial failure, and echoes."""
    from homeassistant.components.climate import ClimateEntityFeature
    from homeassistant.exceptions import HomeAssistantError

    calls: list[ServiceCall] = []
    fail_set_temp = False
    update_bounds_on_mode = False

    async def _handle_set_mode(call: ServiceCall) -> None:
        calls.append(call)
        eid = str(call.data["entity_id"])
        mode = str(call.data["hvac_mode"])
        if update_bounds_on_mode:
            cur = hass.states.get(eid)
            attrs = dict(cur.attributes) if cur is not None else {}
            if mode == HVACMode.COOL:
                attrs["min_temp"] = 18.0
                attrs["max_temp"] = 30.0
            hass.states.async_set(eid, mode, attrs, context=call.context)

    async def _handle_set_temp(call: ServiceCall) -> None:
        calls.append(call)
        if fail_set_temp:
            raise HomeAssistantError("temporary device busy")

    hass.services.async_register("climate", "set_hvac_mode", _handle_set_mode)
    hass.services.async_register("climate", "set_temperature", _handle_set_temp)

    now = datetime(2026, 12, 22, 14, 0, tzinfo=UTC)
    no_guard = WriteGuardConfig(min_command_interval_s=0.0)

    # 1) Dual-mode entity in heat_cool: last active command resolves direction, idle OFF does NOT
    hass.states.async_set(
        "climate.dual_hc",
        HVACMode.HEAT_COOL,
        {
            "hvac_modes": [HVACMode.HEAT, HVACMode.COOL, HVACMode.HEAT_COOL],
            "min_temp": 16.0,
            "max_temp": 30.0,
            "temperature": 22.0,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    dual_hc = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.dual_hc",
        role=ActuatorRole.COOLER,
        entity_id="climate.dual_hc",
        dual_mode=True,
        write_guard=no_guard,
    )
    # Idle OFF with default role=COOLER must NOT poison _last_active_thermal_mode
    dual_hc._last_applied_command = ActuatorCommand("climate.dual_hc", ActuatorRole.COOLER, False)
    assert dual_hc._idle_setback_ha_temp(hass.states.get("climate.dual_hc")) is None

    # Active DRY command also carries no heating/cooling direction
    dual_hc._last_applied_command = ActuatorCommand(
        "climate.dual_hc", ActuatorRole.DEHUMIDIFIER, True
    )
    assert dual_hc._idle_setback_ha_temp(hass.states.get("climate.dual_hc")) is None

    # Active HEATER command -> setback to clamped 16.0 °C
    dual_hc._last_applied_command = ActuatorCommand(
        "climate.dual_hc", ActuatorRole.HEATER, True, level_pct=24.0
    )
    assert dual_hc._idle_setback_ha_temp(hass.states.get("climate.dual_hc")) == 16.0

    # Active COOLER command -> setback to 30.0 °C
    dual_hc._last_applied_command = ActuatorCommand(
        "climate.dual_hc", ActuatorRole.COOLER, True, level_pct=20.0
    )
    assert dual_hc._idle_setback_ha_temp(hass.states.get("climate.dual_hc")) == 30.0

    # Auto-only dual-mode entity never guesses 30 °C without an active command; non-dual uses role
    hass.states.async_set(
        "climate.auto_only",
        HVACMode.AUTO,
        {
            "hvac_modes": [HVACMode.AUTO],
            "min_temp": 15.0,
            "max_temp": 30.0,
            "temperature": 22.0,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    dual_auto = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.auto_only",
        role=ActuatorRole.COOLER,
        entity_id="climate.auto_only",
        dual_mode=True,
        write_guard=no_guard,
    )
    assert dual_auto._idle_setback_ha_temp(hass.states.get("climate.auto_only")) is None
    single_auto_heat = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.auto_only",
        role=ActuatorRole.HEATER,
        entity_id="climate.auto_only",
        dual_mode=False,
        write_guard=no_guard,
    )
    assert single_auto_heat._idle_setback_ha_temp(hass.states.get("climate.auto_only")) == 15.0

    # Missing hvac_modes in AUTO state also refuses blind setback on dual-mode and uses role on single
    hass.states.async_set(
        "climate.no_modes_auto",
        HVACMode.AUTO,
        {
            "min_temp": 15.0,
            "max_temp": 30.0,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    dual_no_modes = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.no_modes_auto",
        role=ActuatorRole.COOLER,
        entity_id="climate.no_modes_auto",
        dual_mode=True,
        write_guard=no_guard,
    )
    assert dual_no_modes._idle_setback_ha_temp(hass.states.get("climate.no_modes_auto")) is None
    single_no_modes = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.no_modes_auto",
        role=ActuatorRole.COOLER,
        entity_id="climate.no_modes_auto",
        dual_mode=False,
        write_guard=no_guard,
    )
    assert single_no_modes._idle_setback_ha_temp(hass.states.get("climate.no_modes_auto")) == 30.0

    # Inverted bounds and unavailable state return None from _idle_setback_ha_temp
    hass.states.async_set(
        "climate.bad_bounds",
        HVACMode.HEAT,
        {
            "hvac_modes": [HVACMode.HEAT],
            "min_temp": 30.0,
            "max_temp": 10.0,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    bad_bounds_ad = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.bad_bounds",
        role=ActuatorRole.HEATER,
        entity_id="climate.bad_bounds",
        write_guard=no_guard,
    )
    assert bad_bounds_ad._idle_setback_ha_temp(hass.states.get("climate.bad_bounds")) is None
    hass.states.async_set(
        "climate.bad_bounds",
        "unavailable",
        {
            "hvac_modes": [HVACMode.HEAT],
            "min_temp": 15.0,
            "max_temp": 30.0,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    assert bad_bounds_ad._idle_setback_ha_temp(hass.states.get("climate.bad_bounds")) is None

    # Unsupported preset_mode="cool" on heat-only TRV turn_on=False is ignored safely (stays 15 °C)
    hass.states.async_set(
        "climate.trv_only_heat",
        HVACMode.HEAT,
        {
            "hvac_modes": [HVACMode.HEAT],
            "min_temp": 5.0,
            "max_temp": 30.0,
            "temperature": 10.0,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    trv_heat = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.trv_only_heat",
        role=ActuatorRole.HEATER,
        entity_id="climate.trv_only_heat",
        write_guard=no_guard,
    )
    assert (
        trv_heat._idle_setback_ha_temp(
            hass.states.get("climate.trv_only_heat"),
            command=ActuatorCommand(
                "climate.trv_only_heat", ActuatorRole.COOLER, False, preset_mode="cool"
            ),
        )
        == 15.0
    )
    # 2) One-sided idle setback convergence: TRV already at 10 °C (< 15 °C) is idle & coalesces
    assert trv_heat.read_snapshot(now_utc=now).is_on is False
    calls.clear()
    res_already_cold = await trv_heat.async_apply(
        ActuatorCommand("climate.trv_only_heat", ActuatorRole.HEATER, False),
        now_utc=now,
    )
    assert res_already_cold.coalesced is True
    assert calls == []

    # Cool-only AC already at 32 °C (> 30 °C) is idle & coalesces without lowering to 30 °C
    hass.states.async_set(
        "climate.ac_only_cool",
        HVACMode.COOL,
        {
            "hvac_modes": [HVACMode.COOL],
            "min_temp": 16.0,
            "max_temp": 35.0,
            "temperature": 32.0,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    ac_cool = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.ac_only_cool",
        role=ActuatorRole.COOLER,
        entity_id="climate.ac_only_cool",
        write_guard=no_guard,
    )
    assert ac_cool.read_snapshot(now_utc=now).is_on is False
    assert (
        await ac_cool.async_apply(
            ActuatorCommand("climate.ac_only_cool", ActuatorRole.COOLER, False),
            now_utc=now,
        )
    ).coalesced is True

    # Entity already in HVACMode.OFF converges on turn_on=False even if hvac_modes omits "off"
    hass.states.async_set(
        "climate.quirky_off",
        HVACMode.OFF,
        {"hvac_modes": [HVACMode.HEAT]},
    )
    quirky_ad = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.quirky_off",
        role=ActuatorRole.HEATER,
        entity_id="climate.quirky_off",
        write_guard=no_guard,
    )
    assert (
        await quirky_ad.async_apply(
            ActuatorCommand("climate.quirky_off", ActuatorRole.HEATER, False),
            now_utc=now,
        )
    ).coalesced is True

    # Entity supporting OFF while in HEAT is NOT converged on turn_on=False -> calls set_hvac_mode(off)
    hass.states.async_set(
        "climate.std_off",
        HVACMode.HEAT,
        {"hvac_modes": [HVACMode.OFF, HVACMode.HEAT]},
    )
    std_off = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.std_off",
        role=ActuatorRole.HEATER,
        entity_id="climate.std_off",
        write_guard=no_guard,
    )
    calls.clear()
    res_std_off = await std_off.async_apply(
        ActuatorCommand("climate.std_off", ActuatorRole.HEATER, False),
        now_utc=now,
    )
    assert res_std_off.dispatched is True
    assert [(c.service, c.data["hvac_mode"]) for c in calls] == [("set_hvac_mode", HVACMode.OFF)]

    # Thermal role with explicit preset_mode="dry" never sends set_temperature
    hass.states.async_set(
        "climate.ac_dry_preset",
        HVACMode.OFF,
        {
            "hvac_modes": [HVACMode.OFF, HVACMode.COOL, HVACMode.DRY],
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    ac_dry_preset = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.ac_dry_preset",
        role=ActuatorRole.COOLER,
        entity_id="climate.ac_dry_preset",
        supports_dry=True,
        write_guard=no_guard,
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
        now_utc=now,
    )
    assert res_dry_preset.dispatched is True
    assert [c.service for c in calls] == ["set_hvac_mode"]
    assert calls[0].data["hvac_mode"] == "dry"

    # 3) Unit without HVACMode.OFF running in DRY: reports is_on=True despite stale 30 °C,
    #    and turn_on=False exits DRY -> COOL + setback temperature in order!
    hass.states.async_set(
        "climate.no_off_dry",
        HVACMode.DRY,
        {
            "hvac_modes": [HVACMode.COOL, HVACMode.DRY],
            "min_temp": 16.0,
            "max_temp": 30.0,
            "temperature": 30.0,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    no_off_dry = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.no_off_dry",
        role=ActuatorRole.COOLER,
        entity_id="climate.no_off_dry",
        supports_dry=True,
        write_guard=no_guard,
    )
    assert no_off_dry.read_snapshot(now_utc=now).is_on is True
    calls.clear()
    res_exit_dry = await no_off_dry.async_apply(
        ActuatorCommand("climate.no_off_dry", ActuatorRole.COOLER, False),
        now_utc=now,
    )
    assert res_exit_dry.dispatched is True
    assert [c.service for c in calls] == ["set_hvac_mode", "set_temperature"]
    assert calls[0].data["hvac_mode"] == HVACMode.COOL
    assert calls[1].data["temperature"] == 30.0
    assert calls[0].context.id == calls[1].context.id

    # Heat+dry unit without OFF also exits DRY -> HEAT + 15.0 °C setback
    hass.states.async_set(
        "climate.no_off_heat_dry",
        HVACMode.DRY,
        {
            "hvac_modes": [HVACMode.HEAT, HVACMode.DRY],
            "min_temp": 15.0,
            "max_temp": 28.0,
            "temperature": 15.0,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    no_off_hd = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.no_off_heat_dry",
        role=ActuatorRole.HEATER,
        entity_id="climate.no_off_heat_dry",
        supports_dry=True,
        write_guard=no_guard,
    )
    assert no_off_hd.read_snapshot(now_utc=now).is_on is True
    calls.clear()
    res_exit_hd = await no_off_hd.async_apply(
        ActuatorCommand("climate.no_off_heat_dry", ActuatorRole.HEATER, False),
        now_utc=now,
    )
    assert res_exit_hd.dispatched is True
    assert [c.service for c in calls] == ["set_hvac_mode", "set_temperature"]
    assert calls[0].data["hvac_mode"] == HVACMode.HEAT
    assert calls[1].data["temperature"] == 15.0

    # 4) Dynamic per-mode bounds after set_hvac_mode & partial failure recovery
    hass.states.async_set(
        "climate.dyn_ac",
        HVACMode.OFF,
        {
            "hvac_modes": [HVACMode.OFF, HVACMode.HEAT, HVACMode.COOL],
            "min_temp": 16.0,
            "max_temp": 30.0,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    dyn_ac = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.dyn_ac",
        role=ActuatorRole.COOLER,
        entity_id="climate.dyn_ac",
        dual_mode=True,
        write_guard=no_guard,
    )
    update_bounds_on_mode = True
    calls.clear()
    res_dyn = await dyn_ac.async_apply(
        ActuatorCommand("climate.dyn_ac", ActuatorRole.COOLER, True, level_pct=17.0),
        now_utc=now,
    )
    assert res_dyn.dispatched is True
    assert [c.service for c in calls] == ["set_hvac_mode", "set_temperature"]
    # Post-mode state updated min_temp from 16.0 -> 18.0; set_temperature clamped to 18.0!
    assert calls[1].data["temperature"] == 18.0

    # Partial failure: set_hvac_mode succeeds, set_temperature fails -> retry skips mode write
    hass.states.async_set(
        "climate.dyn_ac",
        HVACMode.OFF,
        {
            "hvac_modes": [HVACMode.OFF, HVACMode.HEAT, HVACMode.COOL],
            "min_temp": 16.0,
            "max_temp": 30.0,
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    fail_set_temp = True
    calls.clear()
    res_part_fail = await dyn_ac.async_apply(
        ActuatorCommand("climate.dyn_ac", ActuatorRole.COOLER, True, level_pct=21.0),
        now_utc=now,
    )
    assert res_part_fail.failed is True
    assert [c.service for c in calls] == ["set_hvac_mode", "set_temperature"]
    assert calls[0].context.id == calls[1].context.id
    fail_set_temp = False
    update_bounds_on_mode = False
    calls.clear()
    res_retry = await dyn_ac.async_apply(
        ActuatorCommand("climate.dyn_ac", ActuatorRole.COOLER, True, level_pct=21.0),
        now_utc=now,
    )
    assert res_retry.dispatched is True
    assert [c.service for c in calls] == ["set_temperature"]
    assert calls[0].data["temperature"] == 21.0

    # 5) ManualOverrideTracker echo suppression on temperature-only write catches physical OFF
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
            "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
        },
    )
    echo_ac = ClimateActuatorAdapter(
        hass,
        actuator_id="climate.echo_ac",
        role=ActuatorRole.HEATER,
        entity_id="climate.echo_ac",
        override_tracker=tracker,
        write_guard=no_guard,
    )
    tracker.async_start()
    try:
        res_temp = await echo_ac.async_apply(
            ActuatorCommand("climate.echo_ac", ActuatorRole.HEATER, True, level_pct=24.0),
            now_utc=now,
        )
        assert res_temp.dispatched is True
        # Hardware echo keeps state=heat with updated temperature -> suppressed, no manual hold!
        clock[0] = 201.0
        hass.states.async_set(
            "climate.echo_ac",
            HVACMode.HEAT,
            {
                "hvac_modes": [HVACMode.OFF, HVACMode.HEAT],
                "temperature": 24.0,
                "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
            },
        )
        await hass.async_block_till_done()
        assert tracker.is_on_hold("climate.echo_ac") is False

        # Physical button press to OFF during the echo window DOES latch a manual hold!
        clock[0] = 202.0
        hass.states.async_set(
            "climate.echo_ac",
            HVACMode.OFF,
            {
                "hvac_modes": [HVACMode.OFF, HVACMode.HEAT],
                "temperature": 24.0,
                "supported_features": int(ClimateEntityFeature.TARGET_TEMPERATURE),
            },
        )
        await hass.async_block_till_done()
        assert tracker.is_on_hold("climate.echo_ac") is True
    finally:
        tracker.async_stop()
