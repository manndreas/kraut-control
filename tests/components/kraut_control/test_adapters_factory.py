"""Unit tests for hardware adapter factory helpers (`adapters/factory.py`)."""

from __future__ import annotations

import logging
from types import MappingProxyType
from typing import cast

import pytest
from homeassistant.components.climate import HVACMode
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.adapters import (
    AcInfinityUisAdapter,
    ClimateActuatorAdapter,
    CoverActuatorAdapter,
    FanActuatorAdapter,
    HardwareAdapter,
    HumidifierActuatorAdapter,
    LightActuatorAdapter,
    ManualOverrideTracker,
    ModeGuardedAdapter,
    NumberActuatorAdapter,
    RoomVentilationAdapter,
    SelectActuatorAdapter,
    SwitchActuatorAdapter,
    SwitchedPowerAdapter,
    ValveActuatorAdapter,
    WriteGuardConfig,
    build_adapter_from_binding,
    build_room_adapters,
    build_tent_adapters,
    create_entity_adapter,
)
from custom_components.kraut_control.adapters.base import DEFAULT_WRITE_GUARD
from custom_components.kraut_control.adapters.factory import (
    _CLIMATE_ONLY_DOMAINS,
    _ROOM_VENTILATION_DOMAINS,
)
from custom_components.kraut_control.bindings import ENTITY_BINDING_DOMAINS, DeviceBinding
from custom_components.kraut_control.const import (
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_NAME,
    CONF_BINDING_POWER_SENSOR,
    CONF_BINDING_POWER_SWITCH,
    CONF_DEVICE_BINDINGS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_MIN_DIM_PERCENT,
    CONF_POWER_SENSOR,
    CONF_PUMP_POWER_SENSOR,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_VENTILATION_ENTITY,
    DEFAULT_MIN_DIM_PERCENT,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from custom_components.kraut_control.engine.arbiter import SharedLungRoomTargets
from custom_components.kraut_control.engine.models import ActuatorRole
from custom_components.kraut_control.lung_room import (
    _climate_adapter_role,
    resolve_climate_capabilities,
)


def _register_device_with_entities(
    hass: HomeAssistant,
    *,
    domain_entry: MockConfigEntry,
    identifier: str,
    entities: tuple[tuple[str, str, str, SensorDeviceClass | None], ...],
) -> None:
    """Create one HA device and attach registry entries ``(domain, unique_id, obj_id, dev_cls)``."""
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)
    dev = dev_reg.async_get_or_create(
        config_entry_id=domain_entry.entry_id,
        identifiers={("test_hw", identifier)},
        name=identifier,
    )
    for ent_domain, uid, obj_id, dev_cls in entities:
        ent_reg.async_get_or_create(
            ent_domain,
            "test_hw",
            uid,
            suggested_object_id=obj_id,
            device_id=dev.id,
            original_device_class=dev_cls,
        )


@pytest.mark.parametrize(
    ("raw_entity_id", "expected_entity_id", "expected_cls"),
    [
        ("light.grow_led", "light.grow_led", LightActuatorAdapter),
        ("  LIGHT.Grow_LED  ", "light.grow_led", LightActuatorAdapter),
        ("fan.exhaust_main", "fan.exhaust_main", FanActuatorAdapter),
        ("switch.heater_plug", "switch.heater_plug", SwitchActuatorAdapter),
        ("number.ec_dimmer", "number.ec_dimmer", NumberActuatorAdapter),
        ("select.kwl_mode", "select.kwl_mode", SelectActuatorAdapter),
        ("humidifier.tent_mist", "humidifier.tent_mist", HumidifierActuatorAdapter),
        ("climate.split_ac", "climate.split_ac", ClimateActuatorAdapter),
        ("valve.drip_zone_1", "valve.drip_zone_1", ValveActuatorAdapter),
        ("cover.south_shutter", "cover.south_shutter", CoverActuatorAdapter),
    ],
)
def test_create_entity_adapter_routes_all_domains_and_normalizes_ids(
    hass: HomeAssistant,
    raw_entity_id: str,
    expected_entity_id: str,
    expected_cls: type[HardwareAdapter],
) -> None:
    """Route every supported domain cleanly while normalizing case/whitespace and metadata."""
    tracker = ManualOverrideTracker(hass)
    guard = WriteGuardConfig(min_command_interval_s=3.5, level_deadband_pct=2.0)

    adapter = create_entity_adapter(
        hass,
        entity_id=raw_entity_id,
        role=ActuatorRole.GROW_LIGHT,
        override_tracker=tracker,
        power_sensor_entity_id="sensor.act_watts",
        power_sensor_shared=True,
        display_name="Primary Unit",
        min_dim_percent=18.0,
        write_guard=guard,
    )

    assert isinstance(adapter, expected_cls)
    assert adapter.actuator_id == expected_entity_id
    assert adapter.watched_entity_ids == (expected_entity_id,)
    assert adapter.role is ActuatorRole.GROW_LIGHT
    assert adapter.power_sensor_entity_id == "sensor.act_watts"
    assert adapter.power_sensor_shared is True
    assert adapter.display_name == "Primary Unit"
    assert adapter._write_guard == guard
    assert expected_entity_id in tracker._entity_to_actuators
    assert tracker._convergence_checks[expected_entity_id] == adapter.is_converged_with_last_command


def test_create_entity_adapter_actuator_id_dim_floor_and_climate_dry_defaults(
    hass: HomeAssistant,
) -> None:
    """Verify actuator_id fallbacks, grow-light-only number dim floors, and climate dry default."""
    # Explicit actuator_id (including role prefix) is preserved verbatim; whitespace falls back.
    explicit = create_entity_adapter(
        hass,
        entity_id="CLIMATE.Split",
        role=ActuatorRole.COOLER,
        actuator_id="cooler:climate.split",
    )
    assert isinstance(explicit, ClimateActuatorAdapter)
    assert explicit.actuator_id == "cooler:climate.split"
    assert explicit.watched_entity_ids == ("climate.split",)
    assert explicit.is_dual_mode is False
    assert explicit.supports_dry is False

    blank_id = create_entity_adapter(
        hass,
        entity_id="climate.dry_unit",
        role=ActuatorRole.DEHUMIDIFIER,
        actuator_id="   ",
    )
    assert isinstance(blank_id, ClimateActuatorAdapter)
    assert blank_id.actuator_id == "climate.dry_unit"
    assert blank_id.supports_dry is True

    # min_dim_percent applies to number.* ONLY for GROW_LIGHT, never for fans.
    num_light = cast(
        NumberActuatorAdapter,
        create_entity_adapter(
            hass,
            entity_id="number.led_0_10v",
            role=ActuatorRole.GROW_LIGHT,
            min_dim_percent=22.0,
        ),
    )
    num_fan = cast(
        NumberActuatorAdapter,
        create_entity_adapter(
            hass,
            entity_id="number.ec_exhaust",
            role=ActuatorRole.EXHAUST_FAN,
            min_dim_percent=22.0,
        ),
    )
    light_default = cast(
        LightActuatorAdapter,
        create_entity_adapter(
            hass,
            entity_id="light.bar",
            role=ActuatorRole.GROW_LIGHT,
        ),
    )
    assert num_light._min_dim_percent == 22.0
    assert num_fan._min_dim_percent == 0.0
    assert light_default._min_dim_percent == DEFAULT_MIN_DIM_PERCENT


@pytest.mark.parametrize(
    "unknown_entity_id",
    [
        "media_player.tv",
        "SENSOR.temp_1",
        "binary_sensor.door",
        "camera.tent_cam",
    ],
)
def test_create_entity_adapter_rejects_unknown_domains(
    hass: HomeAssistant,
    unknown_entity_id: str,
) -> None:
    """Reject valid entity IDs from unsupported domains with a descriptive ValueError."""
    with pytest.raises(ValueError, match="Unsupported entity domain"):
        create_entity_adapter(hass, entity_id=unknown_entity_id, role=ActuatorRole.HEATER)


@pytest.mark.parametrize(
    "malformed_entity_id",
    [
        "",
        "   ",
        "light",
        "light.",
        ".lamp",
        "light.a.b",
        "light.my lamp",
        "light._leading",
        "light.trailing_",
        "light.double__underscore",
    ],
)
def test_create_entity_adapter_rejects_malformed_entity_ids(
    hass: HomeAssistant,
    malformed_entity_id: str,
) -> None:
    """Reject malformed entity IDs instead of silently constructing broken adapters."""
    with pytest.raises(ValueError, match="Invalid entity ID"):
        create_entity_adapter(hass, entity_id=malformed_entity_id, role=ActuatorRole.GROW_LIGHT)


def test_build_adapter_from_binding_composite_wrapping_order_and_propagation(
    hass: HomeAssistant,
) -> None:
    """Verify every composite combination, wrapping order, single registration, and metadata."""
    guard = WriteGuardConfig(min_command_interval_s=1.0)

    # 1) Plain control (no aux slots)
    tracker_plain = ManualOverrideTracker(hass)
    plain = build_adapter_from_binding(
        hass,
        DeviceBinding(
            role=ActuatorRole.GROW_LIGHT,
            control="light.main_led",
            name="Main Bar",
            power_sensor="sensor.main_w",
            power_sensor_shared=True,
            min_dim_percent=14.0,
        ),
        override_tracker=tracker_plain,
        write_guard=guard,
    )
    assert isinstance(plain, LightActuatorAdapter)
    assert plain.display_name == "Main Bar"
    assert plain.power_sensor_entity_id == "sensor.main_w"
    assert plain.power_sensor_shared is True
    assert plain._min_dim_percent == 14.0
    assert plain._write_guard == guard
    assert tracker_plain._entity_to_actuators == {"light.main_led": {"light.main_led"}}

    # 2) number.* + mode_select -> AcInfinityUisAdapter (case-insensitive normalization)
    tracker_uis = ManualOverrideTracker(hass)
    uis_light = build_adapter_from_binding(
        hass,
        DeviceBinding(
            role=ActuatorRole.GROW_LIGHT,
            control=" NUMBER.Uis_Light ",
            mode_select=" SELECT.Uis_Light_Mode ",
            power_sensor="sensor.uis_w",
            name="UIS Bar",
            min_dim_percent=20.0,
        ),
        override_tracker=tracker_uis,
        write_guard=guard,
    )
    assert isinstance(uis_light, AcInfinityUisAdapter)
    assert isinstance(uis_light.control_adapter, NumberActuatorAdapter)
    assert uis_light.watched_entity_ids == ("number.uis_light", "select.uis_light_mode")
    assert uis_light.control_adapter._min_dim_percent == 20.0
    assert uis_light.control_adapter.override_tracker is tracker_uis
    assert uis_light.display_name == "UIS Bar"
    assert uis_light.power_sensor_entity_id == "sensor.uis_w"
    assert tracker_uis._convergence_checks["number.uis_light"] == (
        uis_light.is_converged_with_last_command
    )

    # Non-grow-light UIS number ignores min_dim_percent
    uis_exh = cast(
        AcInfinityUisAdapter,
        build_adapter_from_binding(
            hass,
            DeviceBinding(
                role=ActuatorRole.EXHAUST_FAN,
                control="number.uis_exh",
                mode_select="select.uis_exh_mode",
                min_dim_percent=30.0,
            ),
        ),
    )
    assert isinstance(uis_exh.control_adapter, NumberActuatorAdapter)
    assert uis_exh.control_adapter._min_dim_percent == 0.0

    # 3) Non-number control + mode_select -> ModeGuardedAdapter(base)
    tracker_mg = ManualOverrideTracker(hass)
    mg = build_adapter_from_binding(
        hass,
        DeviceBinding(
            role=ActuatorRole.EXHAUST_FAN,
            control="fan.inline_exh",
            mode_select="select.inline_mode",
            name="Inline Stack",
            power_sensor="sensor.exh_w",
            power_sensor_shared=True,
        ),
        override_tracker=tracker_mg,
        write_guard=guard,
    )
    assert isinstance(mg, ModeGuardedAdapter)
    assert not isinstance(mg, AcInfinityUisAdapter)
    assert isinstance(mg.control_adapter, FanActuatorAdapter)
    assert mg.watched_entity_ids == ("fan.inline_exh", "select.inline_mode")
    assert mg.display_name == "Inline Stack"
    assert mg.power_sensor_entity_id == "sensor.exh_w"
    assert mg.power_sensor_shared is True
    assert mg.control_adapter.display_name is None
    assert mg.control_adapter.power_sensor_entity_id is None
    assert mg.control_adapter.override_tracker is tracker_mg
    assert tracker_mg._convergence_checks["fan.inline_exh"] == mg.is_converged_with_last_command

    # 4) Plain control + power_switch -> SwitchedPowerAdapter(base)
    tracker_sw = ManualOverrideTracker(hass)
    sw_light = build_adapter_from_binding(
        hass,
        DeviceBinding(
            role=ActuatorRole.GROW_LIGHT,
            control="light.panel_a",
            power_switch=" SWITCH.Panel_Relay ",
            name="Panel A",
            power_sensor="sensor.panel_w",
            power_sensor_shared=False,
            min_dim_percent=12.0,
        ),
        override_tracker=tracker_sw,
        write_guard=guard,
    )
    assert isinstance(sw_light, SwitchedPowerAdapter)
    assert isinstance(sw_light.control_adapter, LightActuatorAdapter)
    assert sw_light.watched_entity_ids == ("switch.panel_relay", "light.panel_a")
    assert sw_light.display_name == "Panel A"
    assert sw_light.power_sensor_entity_id == "sensor.panel_w"
    assert sw_light.control_adapter.display_name is None
    assert sw_light.control_adapter.power_sensor_entity_id is None
    assert sw_light.control_adapter._min_dim_percent == 12.0
    assert sw_light.control_adapter.override_tracker is tracker_sw
    assert tracker_sw._convergence_checks["light.panel_a"] == (
        sw_light.is_converged_with_last_command
    )

    # 5) number.* + mode_select + power_switch -> SwitchedPowerAdapter(AcInfinityUisAdapter)
    tracker_sw_uis = ManualOverrideTracker(hass)
    sw_uis = build_adapter_from_binding(
        hass,
        DeviceBinding(
            role=ActuatorRole.GROW_LIGHT,
            control="number.uis_dimmer",
            mode_select="select.uis_dimmer_mode",
            power_switch="switch.uis_dimmer_plug",
            name="Switched UIS LED",
            power_sensor="sensor.uis_dimmer_w",
            power_sensor_shared=True,
            min_dim_percent=15.0,
        ),
        override_tracker=tracker_sw_uis,
        write_guard=guard,
    )
    assert isinstance(sw_uis, SwitchedPowerAdapter)
    assert isinstance(sw_uis.control_adapter, AcInfinityUisAdapter)
    assert isinstance(sw_uis.control_adapter.control_adapter, NumberActuatorAdapter)
    assert sw_uis.watched_entity_ids == (
        "switch.uis_dimmer_plug",
        "number.uis_dimmer",
        "select.uis_dimmer_mode",
    )
    assert sw_uis.display_name == "Switched UIS LED"
    assert sw_uis.power_sensor_entity_id == "sensor.uis_dimmer_w"
    assert sw_uis.power_sensor_shared is True
    assert sw_uis.control_adapter.display_name is None
    assert sw_uis.control_adapter.power_sensor_entity_id is None
    assert sw_uis.control_adapter.power_sensor_shared is False
    assert sw_uis.control_adapter.override_tracker is tracker_sw_uis
    assert sw_uis.control_adapter.control_adapter.override_tracker is tracker_sw_uis
    assert sw_uis.control_adapter.control_adapter._min_dim_percent == 15.0
    assert tracker_sw_uis._convergence_checks["number.uis_dimmer"] == (
        sw_uis.is_converged_with_last_command
    )

    # 6) fan.* + mode_select + power_switch -> SwitchedPowerAdapter(ModeGuardedAdapter(Fan))
    tracker_sw_mg = ManualOverrideTracker(hass)
    sw_mg = build_adapter_from_binding(
        hass,
        DeviceBinding(
            role=ActuatorRole.CIRCULATION_FAN,
            control="fan.clip_smart",
            mode_select="select.clip_mode",
            power_switch="switch.clip_relay",
            actuator_id="custom:clip_smart",
        ),
        override_tracker=tracker_sw_mg,
        write_guard=guard,
    )
    assert isinstance(sw_mg, SwitchedPowerAdapter)
    assert isinstance(sw_mg.control_adapter, ModeGuardedAdapter)
    assert isinstance(sw_mg.control_adapter.control_adapter, FanActuatorAdapter)
    assert sw_mg.actuator_id == "custom:clip_smart"
    assert sw_mg.watched_entity_ids == (
        "switch.clip_relay",
        "fan.clip_smart",
        "select.clip_mode",
    )
    assert sw_mg.control_adapter.control_adapter.override_tracker is tracker_sw_mg


def test_build_adapter_from_binding_aux_sanitization_and_non_finite_dim_floor(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Drop self-referencing, switch-on-switch, and invalid aux slots; sanitize non-finite dim."""
    # Duplicate self-binding (case-insensitive) drops aux slots cleanly
    self_dup = build_adapter_from_binding(
        hass,
        DeviceBinding(
            role=ActuatorRole.EXHAUST_FAN,
            control="select.fan_steps",
            mode_select="SELECT.FAN_STEPS",
            power_switch="select.fan_steps",
        ),
    )
    assert isinstance(self_dup, SelectActuatorAdapter)
    assert self_dup.watched_entity_ids == ("select.fan_steps",)

    # Redundant power_switch on switch.* control drops power_switch while keeping mode_select
    sw_on_sw = build_adapter_from_binding(
        hass,
        DeviceBinding(
            role=ActuatorRole.HEATER,
            control="switch.heater_plug",
            mode_select="select.heater_mode",
            power_switch="switch.upstream_plug",
        ),
    )
    assert isinstance(sw_on_sw, ModeGuardedAdapter)
    assert isinstance(sw_on_sw.control_adapter, SwitchActuatorAdapter)
    assert sw_on_sw.watched_entity_ids == ("switch.heater_plug", "select.heater_mode")

    # Wrong-domain / malformed aux slots log warnings and never create duplicate watched entities
    caplog.clear()
    with caplog.at_level(logging.WARNING):
        bad_aux = build_adapter_from_binding(
            hass,
            DeviceBinding(
                role=ActuatorRole.GROW_LIGHT,
                control="light.main_bar",
                mode_select="switch.same_entity",
                power_switch="switch.same_entity",
            ),
        )
    assert isinstance(bad_aux, SwitchedPowerAdapter)
    assert isinstance(bad_aux.control_adapter, LightActuatorAdapter)
    assert bad_aux.watched_entity_ids == ("switch.same_entity", "light.main_bar")
    assert "Ignoring invalid mode_select 'switch.same_entity'" in caplog.text

    caplog.clear()
    with caplog.at_level(logging.WARNING):
        bad_switch = build_adapter_from_binding(
            hass,
            DeviceBinding(
                role=ActuatorRole.GROW_LIGHT,
                control="light.main_bar",
                mode_select="select.bad.",
                power_switch="light.not_a_switch",
            ),
        )
    assert isinstance(bad_switch, LightActuatorAdapter)
    assert "Ignoring invalid mode_select 'select.bad.'" in caplog.text
    assert "Ignoring invalid power_switch 'light.not_a_switch'" in caplog.text

    # Non-finite min_dim_percent on UIS grow light clamps safely to 0.0 (never NaN -> 95%)
    uis_nan = cast(
        AcInfinityUisAdapter,
        build_adapter_from_binding(
            hass,
            DeviceBinding(
                role=ActuatorRole.GROW_LIGHT,
                control="number.uis_bar",
                mode_select="select.uis_bar_mode",
                min_dim_percent=float("nan"),
            ),
        ),
    )
    assert isinstance(uis_nan.control_adapter, NumberActuatorAdapter)
    assert uis_nan.control_adapter._min_dim_percent == 0.0

    # Malformed number.* control raises ValueError instead of bypassing into AcInfinityUisAdapter
    with pytest.raises(ValueError, match="Invalid entity ID"):
        build_adapter_from_binding(
            hass,
            DeviceBinding(
                role=ActuatorRole.EXHAUST_FAN,
                control="number.",
                mode_select="select.uis_mode",
            ),
        )


def test_build_tent_adapters_write_guards_subentries_and_shared_power(
    hass: HomeAssistant,
) -> None:
    """Verify irrigation 0s write guard, dim-floor options, subentry wiring, and shared power."""
    tracker = ManualOverrideTracker(hass)
    irr_sub = ConfigSubentry(
        subentry_id="sub_irr_pump",
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        title="Drip Zone 1",
        unique_id="irr_zone_1",
        data=MappingProxyType(
            {
                CONF_IRRIGATION_ACTUATOR: "valve.zone_1",
                CONF_PUMP_POWER_SENSOR: "sensor.pump_watts",
            }
        ),
    )
    binding_sub = ConfigSubentry(
        subentry_id="sub_bind_circ",
        subentry_type=SUBENTRY_TYPE_DEVICE_BINDING,
        title="Left Clip",
        unique_id="bind_clip_left",
        data=MappingProxyType(
            {
                CONF_BINDING_CONTROL_ENTITY: "fan.clip_left",
                CONF_BINDING_NAME: "Canopy Clip Left",
                CONF_BINDING_MODE_SELECT: "select.clip_left_mode",
                CONF_BINDING_POWER_SWITCH: "switch.clip_left_plug",
                CONF_BINDING_POWER_SENSOR: "sensor.clip_left_w",
            }
        ),
    )

    built = build_tent_adapters(
        hass,
        data={
            CONF_DEVICE_BINDINGS: [
                {"role": "grow_light", "control": "light.tent_bar"},
                {"role": "exhaust_fan", "control": "number.ec_exh"},
                {"role": "circulation_fan", "control": "fan.clip_left"},
                {
                    "role": "humidifier",
                    "control": "switch.hum",
                    "power_sensor": "sensor.shared_strip_w",
                },
                {
                    "role": "dehumidifier",
                    "control": "switch.dehum",
                    "power_sensor": "sensor.shared_strip_w",
                },
                {"role": "heater", "control": "climate.split_tent"},
                {"role": "cooler", "control": "climate.split_tent"},
            ]
        },
        options={
            CONF_MIN_DIM_PERCENT: 16.0,
            CONF_POWER_SENSOR: "sensor.light_w",
        },
        override_tracker=tracker,
        subentries=(irr_sub, binding_sub),
    )

    assert all(key == adapter.actuator_id for key, adapter in built.items())

    # Irrigation valve gets 0s rate-limit write guard; all other roles get DEFAULT_WRITE_GUARD.
    irr_adapter = built["valve.zone_1"]
    assert isinstance(irr_adapter, ValveActuatorAdapter)
    assert irr_adapter._write_guard == WriteGuardConfig(min_command_interval_s=0.0)
    assert irr_adapter.power_sensor_entity_id == "sensor.pump_watts"

    light_adapter = cast(LightActuatorAdapter, built["light.tent_bar"])
    assert light_adapter._write_guard == DEFAULT_WRITE_GUARD
    assert light_adapter._min_dim_percent == 16.0
    assert light_adapter.power_sensor_entity_id == "sensor.light_w"
    assert light_adapter.power_sensor_shared is False

    exh_adapter = cast(NumberActuatorAdapter, built["number.ec_exh"])
    assert exh_adapter._min_dim_percent == 0.0
    assert exh_adapter._write_guard == DEFAULT_WRITE_GUARD

    circ_adapter = built["fan.clip_left"]
    assert isinstance(circ_adapter, SwitchedPowerAdapter)
    assert isinstance(circ_adapter.control_adapter, ModeGuardedAdapter)
    assert circ_adapter.display_name == "Canopy Clip Left"
    assert circ_adapter.power_sensor_entity_id == "sensor.clip_left_w"

    assert built["switch.hum"].power_sensor_shared is True
    assert built["switch.dehum"].power_sensor_shared is True

    assert isinstance(built["climate.split_tent"], ClimateActuatorAdapter)
    assert isinstance(built["cooler:climate.split_tent"], ClimateActuatorAdapter)
    assert built["climate.split_tent"].role is ActuatorRole.HEATER
    assert built["cooler:climate.split_tent"].role is ActuatorRole.COOLER


def test_build_room_adapters_all_roles_shared_power_and_climate_capabilities(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify room adapter roles, shared power flagging, split AC dry support, and cold-boot modes."""
    tracker = ManualOverrideTracker(hass)

    # Empty targets return ({}, None)
    empty_adapters, empty_vent = build_room_adapters(
        hass,
        targets=SharedLungRoomTargets(),
        extract_id=None,
        clim_id=None,
        clim_role=ActuatorRole.COOLER,
        clim_dual_mode=False,
        room_tracker=tracker,
        existing_adapters={},
        prev_vent=None,
    )
    assert empty_adapters == {}
    assert empty_vent is None

    # Register devices so power discovery finds:
    # - strip_shared: shared by room ventilation + room dehumidifier -> power_sensor_shared=True
    # - split_ac: dedicated power sensor shared only with itself (clim_id == dehum_id in next test)
    # - hum_dev: dedicated power sensor -> power_sensor_shared=False
    hw_entry = MockConfigEntry(domain="test_hw", title="Room HW")
    hw_entry.add_to_hass(hass)
    _register_device_with_entities(
        hass,
        domain_entry=hw_entry,
        identifier="shared_strip",
        entities=(
            ("fan", "rv_supply", "kwl_supply", None),
            ("switch", "rv_dehum", "room_dehum", None),
            ("sensor", "rv_strip_w", "strip_power", SensorDeviceClass.POWER),
        ),
    )
    _register_device_with_entities(
        hass,
        domain_entry=hw_entry,
        identifier="hum_dev",
        entities=(
            ("humidifier", "rh_unit", "room_hum", None),
            ("sensor", "rh_unit_w", "room_hum_power", SensorDeviceClass.POWER),
        ),
    )
    ent_reg = er.async_get(hass)
    ent_reg.async_get_or_create(
        "climate",
        "test_hw",
        "cold_boot_trv",
        suggested_object_id="room_ac",
        capabilities={"hvac_modes": [HVACMode.OFF, HVACMode.HEAT, HVACMode.COOL, HVACMode.DRY]},
    )
    # Cold boot: climate entity is unavailable -> capabilities fall back to entity registry
    hass.states.async_set("climate.room_ac", "unavailable")
    can_heat, can_cool = resolve_climate_capabilities(hass, "climate.room_ac")
    clim_role, clim_dual_mode = _climate_adapter_role(can_heat, can_cool)
    assert (can_heat, can_cool) == (True, True)
    assert (clim_role, clim_dual_mode) == (ActuatorRole.COOLER, True)

    targets = SharedLungRoomTargets(
        ventilation_id="fan.kwl_supply",
        dehumidifier_id="switch.room_dehum",
        humidifier_id="humidifier.room_hum",
        cooler_id="climate.room_ac",
        heater_id="climate.room_ac",
        shading_cover_ids=("cover.east_shutter", "COVER.EAST_SHUTTER", "cover.west_shutter"),
    )
    adapters, vent = build_room_adapters(
        hass,
        targets=targets,
        extract_id="FAN.KWL_Extract",
        clim_id="climate.room_ac",
        clim_role=clim_role,
        clim_dual_mode=clim_dual_mode,
        room_tracker=tracker,
        existing_adapters={},
        prev_vent=None,
    )

    assert isinstance(vent, RoomVentilationAdapter)
    assert adapters["fan.kwl_supply"] is vent
    assert vent.primary_entity_id == "fan.kwl_supply"
    assert vent.extract_entity_id == "fan.kwl_extract"
    assert vent.power_sensor_entity_id == "sensor.strip_power"
    assert vent.power_sensor_shared is True

    dehum = adapters["switch.room_dehum"]
    assert isinstance(dehum, SwitchActuatorAdapter)
    assert dehum.role is ActuatorRole.DEHUMIDIFIER
    assert dehum.power_sensor_entity_id == "sensor.strip_power"
    assert dehum.power_sensor_shared is True

    hum = adapters["humidifier.room_hum"]
    assert isinstance(hum, HumidifierActuatorAdapter)
    assert hum.role is ActuatorRole.HUMIDIFIER
    assert hum.power_sensor_entity_id == "sensor.room_hum_power"
    assert hum.power_sensor_shared is False

    clim = adapters["climate.room_ac"]
    assert isinstance(clim, ClimateActuatorAdapter)
    assert clim.role is ActuatorRole.COOLER
    assert clim.is_dual_mode is True
    assert clim.supports_dry is False

    assert isinstance(adapters["cover.east_shutter"], CoverActuatorAdapter)
    assert isinstance(adapters["cover.west_shutter"], CoverActuatorAdapter)
    assert "COVER.EAST_SHUTTER" not in adapters
    assert set(adapters) == {
        "fan.kwl_supply",
        "switch.room_dehum",
        "humidifier.room_hum",
        "climate.room_ac",
        "cover.east_shutter",
        "cover.west_shutter",
    }

    # Shared split AC configured as BOTH room_climate and room_dehumidifier (case-insensitive):
    # keeps single ClimateActuatorAdapter with supports_dry=True and non-shared power sensor.
    _register_device_with_entities(
        hass,
        domain_entry=hw_entry,
        identifier="split_ac_dev",
        entities=(
            ("climate", "split_ac_ent", "split_dry_ac", None),
            ("sensor", "split_ac_w", "split_dry_ac_power", SensorDeviceClass.POWER),
        ),
    )
    hass.states.async_set(
        "climate.split_dry_ac",
        HVACMode.OFF,
        {"hvac_modes": ["OFF", "HEAT", "DRY"]},
    )
    ac_heat, ac_cool = resolve_climate_capabilities(hass, "climate.split_dry_ac")
    ac_role, ac_dual = _climate_adapter_role(ac_heat, ac_cool)
    assert (ac_role, ac_dual) == (ActuatorRole.HEATER, False)

    split_adapters, split_vent = build_room_adapters(
        hass,
        targets=SharedLungRoomTargets(
            ventilation_id="select.kwl_preset",
            dehumidifier_id="CLIMATE.SPLIT_DRY_AC",
            heater_id="climate.split_dry_ac",
        ),
        extract_id="switch.not_a_fan",
        clim_id="climate.split_dry_ac",
        clim_role=ac_role,
        clim_dual_mode=ac_dual,
        room_tracker=ManualOverrideTracker(hass),
        existing_adapters={},
        prev_vent=None,
    )
    assert isinstance(split_vent, RoomVentilationAdapter)
    assert split_vent.extract_entity_id is None
    assert "Ignoring invalid extract_fan 'switch.not_a_fan'" in caplog.text
    assert set(split_adapters) == {"select.kwl_preset", "climate.split_dry_ac"}
    split_clim = cast(ClimateActuatorAdapter, split_adapters["climate.split_dry_ac"])
    assert split_clim.role is ActuatorRole.HEATER
    assert split_clim.is_dual_mode is False
    assert split_clim.supports_dry is True
    assert split_clim.power_sensor_entity_id == "sensor.split_dry_ac_power"
    assert split_clim.power_sensor_shared is False

    # Invalid ventilation or climate domains raise ValueError
    with pytest.raises(ValueError, match="Unsupported entity domain"):
        build_room_adapters(
            hass,
            targets=SharedLungRoomTargets(ventilation_id="switch.not_vent"),
            extract_id=None,
            clim_id=None,
            clim_role=ActuatorRole.COOLER,
            clim_dual_mode=False,
            room_tracker=tracker,
            existing_adapters={},
            prev_vent=None,
        )
    with pytest.raises(ValueError, match="Unsupported entity domain"):
        build_room_adapters(
            hass,
            targets=SharedLungRoomTargets(),
            extract_id=None,
            clim_id="switch.not_climate",
            clim_role=ActuatorRole.HEATER,
            clim_dual_mode=False,
            room_tracker=tracker,
            existing_adapters={},
            prev_vent=None,
        )


def test_build_room_adapters_reuse_invalidation_and_snapshot_adoption(
    hass: HomeAssistant,
) -> None:
    """Verify unchanged reuse, invalidation on config/tracker drift, and snapshot carryover."""
    tracker = ManualOverrideTracker(hass)
    hw_entry = MockConfigEntry(domain="test_hw", title="Reuse HW")
    hw_entry.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)
    vent_dev = dev_reg.async_get_or_create(
        config_entry_id=hw_entry.entry_id,
        identifiers={("test_hw", "vent_reuse")},
        name="Vent",
    )
    ent_reg.async_get_or_create(
        "number",
        "test_hw",
        "vent_num",
        suggested_object_id="kwl_airflow",
        device_id=vent_dev.id,
    )

    targets = SharedLungRoomTargets(
        ventilation_id="number.kwl_airflow",
        dehumidifier_id="climate.dry_only",
        humidifier_id="humidifier.room_mist",
        cooler_id="climate.room_split",
        shading_cover_ids=("cover.shutter_1",),
    )

    first_adapters, first_vent = build_room_adapters(
        hass,
        targets=targets,
        extract_id="fan.kwl_extract",
        clim_id="climate.room_split",
        clim_role=ActuatorRole.COOLER,
        clim_dual_mode=True,
        room_tracker=tracker,
        existing_adapters={},
        prev_vent=None,
    )
    assert first_vent is not None

    # Capture transient snapshot on first_vent before rebuild
    hass.states.async_set("number.kwl_airflow", "45")
    hass.states.async_set("fan.kwl_extract", "on", {"percentage": 40})
    assert first_vent.capture_transient_snapshot() is not None

    # 1) Exact same config + tracker reuses EVERY adapter and re-registers on room_tracker
    tracker.reset_registrations()
    reused_adapters, reused_vent = build_room_adapters(
        hass,
        targets=targets,
        extract_id="fan.kwl_extract",
        clim_id="climate.room_split",
        clim_role=ActuatorRole.COOLER,
        clim_dual_mode=True,
        room_tracker=tracker,
        existing_adapters=first_adapters,
        prev_vent=first_vent,
    )
    assert reused_vent is first_vent
    for key, original in first_adapters.items():
        assert reused_adapters[key] is original
    assert set(tracker._entity_to_actuators) == {
        "number.kwl_airflow",
        "fan.kwl_extract",
        "climate.room_split",
        "climate.dry_only",
        "humidifier.room_mist",
        "cover.shutter_1",
    }

    # 2) Duplicate extract_id == vent_id still reuses prev_vent on subsequent rebuilds
    dup_targets = SharedLungRoomTargets(ventilation_id="fan.single_kwl")
    dup_first_map, dup_first_vent = build_room_adapters(
        hass,
        targets=dup_targets,
        extract_id="fan.single_kwl",
        clim_id=None,
        clim_role=ActuatorRole.COOLER,
        clim_dual_mode=False,
        room_tracker=tracker,
        existing_adapters={},
        prev_vent=None,
    )
    assert dup_first_vent is not None
    assert dup_first_vent.extract_entity_id is None
    _, dup_reused_vent = build_room_adapters(
        hass,
        targets=dup_targets,
        extract_id="FAN.SINGLE_KWL",
        clim_id=None,
        clim_role=ActuatorRole.COOLER,
        clim_dual_mode=False,
        room_tracker=tracker,
        existing_adapters=dup_first_map,
        prev_vent=dup_first_vent,
    )
    assert dup_reused_vent is dup_first_vent

    # 3) Adding a power sensor to vent invalidates reuse, yet adopts the transient snapshot
    ent_reg.async_get_or_create(
        "sensor",
        "test_hw",
        "vent_pw",
        suggested_object_id="kwl_airflow_power",
        device_id=vent_dev.id,
        original_device_class=SensorDeviceClass.POWER,
    )
    pw_adapters, pw_vent = build_room_adapters(
        hass,
        targets=targets,
        extract_id="fan.kwl_extract",
        clim_id="climate.room_split",
        clim_role=ActuatorRole.COOLER,
        clim_dual_mode=True,
        room_tracker=tracker,
        existing_adapters=reused_adapters,
        prev_vent=reused_vent,
    )
    assert pw_vent is not None
    assert pw_vent is not reused_vent
    assert pw_vent.power_sensor_entity_id == "sensor.kwl_airflow_power"
    assert pw_vent.has_transient_snapshot is True

    # 4) Changing extract_id rebuilds vent and drops incompatible snapshot
    ext_changed_adapters, ext_changed_vent = build_room_adapters(
        hass,
        targets=targets,
        extract_id="fan.kwl_extract_v2",
        clim_id="climate.room_split",
        clim_role=ActuatorRole.COOLER,
        clim_dual_mode=True,
        room_tracker=tracker,
        existing_adapters=pw_adapters,
        prev_vent=pw_vent,
    )
    assert ext_changed_vent is not None
    assert ext_changed_vent is not pw_vent
    assert ext_changed_vent.has_transient_snapshot is False

    # 5) Changing supports_dry or clim_dual_mode invalidates ClimateActuatorAdapter reuse
    dry_added_adapters, _ = build_room_adapters(
        hass,
        targets=SharedLungRoomTargets(
            dehumidifier_id="climate.room_split",
            cooler_id="climate.room_split",
        ),
        extract_id=None,
        clim_id="climate.room_split",
        clim_role=ActuatorRole.COOLER,
        clim_dual_mode=True,
        room_tracker=tracker,
        existing_adapters=ext_changed_adapters,
        prev_vent=None,
    )
    rebuilt_clim = cast(ClimateActuatorAdapter, dry_added_adapters["climate.room_split"])
    assert rebuilt_clim is not ext_changed_adapters["climate.room_split"]
    assert rebuilt_clim.supports_dry is True

    # clim_role == DEHUMIDIFIER matches ClimateActuatorAdapter's supports_dry=True invariant on reuse
    dehum_role_first, _ = build_room_adapters(
        hass,
        targets=SharedLungRoomTargets(),
        extract_id=None,
        clim_id="climate.dehum_clim",
        clim_role=ActuatorRole.DEHUMIDIFIER,
        clim_dual_mode=False,
        room_tracker=tracker,
        existing_adapters={},
        prev_vent=None,
    )
    dehum_role_second, _ = build_room_adapters(
        hass,
        targets=SharedLungRoomTargets(),
        extract_id=None,
        clim_id="climate.dehum_clim",
        clim_role=ActuatorRole.DEHUMIDIFIER,
        clim_dual_mode=False,
        room_tracker=tracker,
        existing_adapters=dehum_role_first,
        prev_vent=None,
    )
    assert dehum_role_second["climate.dehum_clim"] is dehum_role_first["climate.dehum_clim"]

    # 6) Mismatched existing adapter class or stale dual_mode forces rebuild
    wrong_cls_existing: dict[str, HardwareAdapter] = {
        "climate.room_split": SwitchActuatorAdapter(
            hass,
            entity_id="climate.room_split",
            actuator_id="climate.room_split",
            role=ActuatorRole.COOLER,
            override_tracker=tracker,
        ),
        "climate.dry_only": ClimateActuatorAdapter(
            hass,
            entity_id="climate.dry_only",
            actuator_id="climate.dry_only",
            role=ActuatorRole.DEHUMIDIFIER,
            dual_mode=True,
            supports_dry=True,
            override_tracker=tracker,
        ),
    }
    fixed_adapters, _ = build_room_adapters(
        hass,
        targets=SharedLungRoomTargets(dehumidifier_id="climate.dry_only"),
        extract_id=None,
        clim_id="climate.room_split",
        clim_role=ActuatorRole.COOLER,
        clim_dual_mode=False,
        room_tracker=tracker,
        existing_adapters=wrong_cls_existing,
        prev_vent=None,
    )
    assert isinstance(fixed_adapters["climate.room_split"], ClimateActuatorAdapter)
    fixed_dry = cast(ClimateActuatorAdapter, fixed_adapters["climate.dry_only"])
    assert fixed_dry is not wrong_cls_existing["climate.dry_only"]
    assert fixed_dry.is_dual_mode is False
    assert fixed_dry.supports_dry is True

    # 7) Passing a new room_tracker prevents stale-tracker reuse across all room adapters
    new_tracker = ManualOverrideTracker(hass)
    migrated_adapters, migrated_vent = build_room_adapters(
        hass,
        targets=targets,
        extract_id="fan.kwl_extract_v2",
        clim_id="climate.room_split",
        clim_role=ActuatorRole.COOLER,
        clim_dual_mode=True,
        room_tracker=new_tracker,
        existing_adapters=ext_changed_adapters,
        prev_vent=ext_changed_vent,
    )
    assert migrated_vent is not ext_changed_vent
    for key, prev_adapter in ext_changed_adapters.items():
        assert migrated_adapters[key] is not prev_adapter
        assert migrated_adapters[key].override_tracker is new_tracker

    # Room domain allow-lists stay derived from ENTITY_BINDING_DOMAINS.
    assert _ROOM_VENTILATION_DOMAINS == frozenset(
        ENTITY_BINDING_DOMAINS[CONF_ROOM_VENTILATION_ENTITY]
    )
    assert _CLIMATE_ONLY_DOMAINS == frozenset(ENTITY_BINDING_DOMAINS[CONF_ROOM_CLIMATE])
