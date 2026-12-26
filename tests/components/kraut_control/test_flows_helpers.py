"""Unit tests for the 3-step ConfigFlow selector schema builders."""

from __future__ import annotations

from collections.abc import Mapping
from types import MappingProxyType

import probatio as vol
import pytest
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.const import CONF_NAME
from homeassistant.data_entry_flow import section
from homeassistant.helpers import selector

from custom_components.kraut_control.bindings import binding_domains
from custom_components.kraut_control.const import (
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_COOLER,
    CONF_DEHUMIDIFIER,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_MODE_SELECT,
    CONF_EXHAUST_POWER_SENSOR,
    CONF_EXHAUST_POWER_SWITCH,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_GROW_LIGHT_MODE_SELECT,
    CONF_GROW_LIGHT_POWER_SWITCH,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_LIGHTS_ON_TIME,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_TEMP_SENSORS,
    DEFAULT_CARBON_FILTER_INSTALLED,
    DEFAULT_LIGHTS_ON_TIME,
    DEFAULT_NAME,
    SECTION_ADVANCED_EXHAUST,
    SECTION_ADVANCED_LIGHT,
)
from custom_components.kraut_control.engine.models import (
    GeneticsType,
    GrowthPhase,
    OperatingMode,
)
from custom_components.kraut_control.flows import helpers as flow_helpers
from custom_components.kraut_control.flows.helpers import (
    build_step_actuators_schema,
    build_step_climate_schema,
    build_step_user_schema,
)


def _schema_entries(schema: vol.Schema) -> dict[str, tuple[vol.Marker, object]]:
    """Index a Probatio schema's ``(marker, validator)`` pairs by field key name."""
    entries: dict[str, tuple[vol.Marker, object]] = {}
    for marker, validator in schema.schema.items():
        assert isinstance(marker, vol.Marker)
        assert isinstance(marker.schema, str)
        entries[marker.schema] = (marker, validator)
    return entries


def _default_value(marker: vol.Marker) -> object:
    """Return the evaluated default of a Probatio Required/Optional marker."""
    assert isinstance(marker, (vol.Required, vol.Optional))
    assert callable(marker.default)
    return marker.default()


def test_dunder_all_is_sorted_and_complete() -> None:
    """Exported symbols in ``__all__`` stay sorted and resolve cleanly."""
    assert flow_helpers.__all__ == sorted(flow_helpers.__all__)
    assert set(flow_helpers.__all__) == {
        "build_step_actuators_schema",
        "build_step_climate_schema",
        "build_step_user_schema",
    }
    for name in flow_helpers.__all__:
        assert callable(getattr(flow_helpers, name))


def test_step_user_schema_empty_defaults_and_selector_contracts() -> None:
    """Verify field order, defaults, and selector configs for the user basics schema."""
    schema = build_step_user_schema({})
    entries = _schema_entries(schema)
    assert list(entries) == [
        CONF_NAME,
        CONF_TEMP_SENSORS,
        CONF_HUMIDITY_SENSORS,
        CONF_GENETICS_TYPE,
        CONF_INITIAL_PHASE,
        CONF_PHASE_DAY,
    ]

    name_marker, name_sel = entries[CONF_NAME]
    assert isinstance(name_marker, vol.Required)
    assert _default_value(name_marker) == DEFAULT_NAME
    assert isinstance(name_sel, selector.TextSelector)

    temp_marker, temp_sel = entries[CONF_TEMP_SENSORS]
    assert isinstance(temp_marker, vol.Required)
    assert temp_marker.default is vol.UNDEFINED
    assert temp_marker.description is None
    assert isinstance(temp_sel, selector.EntitySelector)
    assert temp_sel.config["domain"] == ["sensor"]
    assert temp_sel.config["device_class"] == [SensorDeviceClass.TEMPERATURE]
    assert temp_sel.config["multiple"] is True

    rh_marker, rh_sel = entries[CONF_HUMIDITY_SENSORS]
    assert isinstance(rh_marker, vol.Required)
    assert rh_marker.default is vol.UNDEFINED
    assert rh_marker.description is None
    assert isinstance(rh_sel, selector.EntitySelector)
    assert rh_sel.config["domain"] == ["sensor"]
    assert rh_sel.config["device_class"] == [SensorDeviceClass.HUMIDITY]
    assert rh_sel.config["multiple"] is True

    gen_marker, gen_sel = entries[CONF_GENETICS_TYPE]
    assert isinstance(gen_marker, vol.Required)
    assert _default_value(gen_marker) == GeneticsType.PHOTOPERIOD.value
    assert isinstance(gen_sel, selector.SelectSelector)
    assert gen_sel.config == {
        "options": [g.value for g in GeneticsType],
        "mode": selector.SelectSelectorMode.DROPDOWN,
        "translation_key": "genetics_type",
        "custom_value": False,
        "multiple": False,
        "sort": False,
    }

    phase_marker, phase_sel = entries[CONF_INITIAL_PHASE]
    assert isinstance(phase_marker, vol.Required)
    assert _default_value(phase_marker) == GrowthPhase.EARLY_VEG.value
    assert isinstance(phase_sel, selector.SelectSelector)
    assert phase_sel.config["options"] == [p.value for p in GrowthPhase]
    assert phase_sel.config["translation_key"] == "growth_phase"
    assert phase_sel.config["mode"] == selector.SelectSelectorMode.DROPDOWN
    assert phase_sel.config["custom_value"] is False

    day_marker, day_sel = entries[CONF_PHASE_DAY]
    assert isinstance(day_marker, vol.Required)
    day_default = _default_value(day_marker)
    assert day_default == 1
    assert type(day_default) is int
    assert isinstance(day_sel, selector.NumberSelector)
    assert day_sel.config == {
        "min": 1,
        "max": 365,
        "step": 1,
        "mode": selector.NumberSelectorMode.BOX,
    }

    validated = schema(
        {
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
        }
    )
    assert validated == {
        CONF_NAME: DEFAULT_NAME,
        CONF_TEMP_SENSORS: ["sensor.t1"],
        CONF_HUMIDITY_SENSORS: ["sensor.h1"],
        CONF_GENETICS_TYPE: GeneticsType.PHOTOPERIOD.value,
        CONF_INITIAL_PHASE: GrowthPhase.EARLY_VEG.value,
        CONF_PHASE_DAY: 1.0,
    }
    with pytest.raises(vol.Invalid):
        schema({})


def test_step_user_schema_preserves_valid_and_enum_defaults() -> None:
    """Trim valid tent names, keep enum members, and accept read-only mappings."""
    defaults: Mapping[str, object] = MappingProxyType(
        {
            CONF_NAME: "  Bloom Tent  ",
            CONF_TEMP_SENSORS: ["sensor.canopy_t", "sensor.lower_t"],
            CONF_HUMIDITY_SENSORS: "sensor.canopy_rh",
            CONF_GENETICS_TYPE: GeneticsType.AUTOFLOWER,
            CONF_INITIAL_PHASE: GrowthPhase.LATE_FLOWER,
            CONF_PHASE_DAY: "42.0",
        }
    )
    entries = _schema_entries(build_step_user_schema(defaults))

    assert _default_value(entries[CONF_NAME][0]) == "Bloom Tent"
    assert entries[CONF_TEMP_SENSORS][0].description == {
        "suggested_value": ["sensor.canopy_t", "sensor.lower_t"]
    }
    assert entries[CONF_HUMIDITY_SENSORS][0].description == {
        "suggested_value": ["sensor.canopy_rh"]
    }
    assert _default_value(entries[CONF_GENETICS_TYPE][0]) == GeneticsType.AUTOFLOWER.value
    assert _default_value(entries[CONF_INITIAL_PHASE][0]) == GrowthPhase.LATE_FLOWER.value
    day_default = _default_value(entries[CONF_PHASE_DAY][0])
    assert day_default == 42
    assert type(day_default) is int


@pytest.mark.parametrize("bad_name", [None, "", "   \t\n ", 123, True, ["Tent"]])
def test_step_user_schema_falls_back_on_invalid_name(bad_name: object) -> None:
    """Explicit None, blank strings, and non-strings fall back to ``DEFAULT_NAME``."""
    schema = build_step_user_schema({CONF_NAME: bad_name})
    entries = _schema_entries(schema)
    assert _default_value(entries[CONF_NAME][0]) == DEFAULT_NAME
    validated = schema(
        {
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
        }
    )
    assert validated[CONF_NAME] == DEFAULT_NAME


@pytest.mark.parametrize(
    "bad_enum",
    [None, "", "   ", "obsolete_value", "  autoflower  ", 42, False, ["photoperiod"]],
)
def test_step_user_schema_falls_back_on_invalid_enums(bad_enum: object) -> None:
    """Explicit None or invalid enum defaults fall back cleanly instead of stringifying None."""
    schema = build_step_user_schema(
        {
            CONF_GENETICS_TYPE: bad_enum,
            CONF_INITIAL_PHASE: bad_enum,
        }
    )
    entries = _schema_entries(schema)
    assert _default_value(entries[CONF_GENETICS_TYPE][0]) == GeneticsType.PHOTOPERIOD.value
    assert _default_value(entries[CONF_INITIAL_PHASE][0]) == GrowthPhase.EARLY_VEG.value
    validated = schema(
        {
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
        }
    )
    assert validated[CONF_GENETICS_TYPE] == GeneticsType.PHOTOPERIOD.value
    assert validated[CONF_INITIAL_PHASE] == GrowthPhase.EARLY_VEG.value


@pytest.mark.parametrize(
    ("raw_day", "expected"),
    [
        (None, 1),
        ("", 1),
        ("   ", 1),
        ("not-a-number", 1),
        (True, 1),
        (False, 1),
        (float("nan"), 1),
        (float("inf"), 1),
        (float("-inf"), 1),
        ([], 1),
        (0, 1),
        (-0.0, 1),
        (-15, 1),
        (-(10**400), 1),
        (1, 1),
        (14.9, 14),
        ("27", 27),
        (365, 365),
        (366, 365),
        (9999, 365),
        (10**400, 365),
    ],
)
def test_step_user_schema_clamps_and_sanitizes_phase_day(
    raw_day: object,
    expected: int,
) -> None:
    """Clamp phase_day into ``1..365`` as an ``int`` and reject bool/non-finite inputs."""
    schema = build_step_user_schema({CONF_PHASE_DAY: raw_day})
    entries = _schema_entries(schema)
    day_default = _default_value(entries[CONF_PHASE_DAY][0])
    assert day_default == expected
    assert type(day_default) is int
    validated = schema(
        {
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
        }
    )
    assert validated[CONF_PHASE_DAY] == float(expected)


def test_step_actuators_schema_empty_defaults_and_selector_contracts() -> None:
    """Verify field order, sections, selectors, and defaults for the actuators schema."""
    schema = build_step_actuators_schema({})
    entries = _schema_entries(schema)
    assert list(entries) == [
        CONF_GROW_LIGHT,
        SECTION_ADVANCED_LIGHT,
        CONF_LIGHTS_ON_TIME,
        CONF_EXHAUST_FAN,
        CONF_CARBON_FILTER_INSTALLED,
        CONF_CIRCULATION_FANS,
        SECTION_ADVANCED_EXHAUST,
    ]

    light_marker, light_sel = entries[CONF_GROW_LIGHT]
    assert isinstance(light_marker, vol.Optional)
    assert light_marker.description is None
    assert isinstance(light_sel, selector.EntitySelector)
    assert light_sel.config["domain"] == binding_domains(CONF_GROW_LIGHT)
    assert light_sel.config["multiple"] is False

    adv_light_marker, adv_light_sec = entries[SECTION_ADVANCED_LIGHT]
    assert isinstance(adv_light_marker, vol.Optional)
    assert isinstance(adv_light_sec, section)
    assert adv_light_sec.options == {"collapsed": True}
    adv_light_entries = _schema_entries(adv_light_sec.schema)
    assert list(adv_light_entries) == [
        CONF_GROW_LIGHT_MODE_SELECT,
        CONF_GROW_LIGHT_POWER_SWITCH,
    ]
    assert isinstance(adv_light_entries[CONF_GROW_LIGHT_MODE_SELECT][1], selector.EntitySelector)
    assert adv_light_entries[CONF_GROW_LIGHT_MODE_SELECT][1].config["domain"] == ["select"]
    assert isinstance(adv_light_entries[CONF_GROW_LIGHT_POWER_SWITCH][1], selector.EntitySelector)
    assert adv_light_entries[CONF_GROW_LIGHT_POWER_SWITCH][1].config["domain"] == ["switch"]

    time_marker, time_sel = entries[CONF_LIGHTS_ON_TIME]
    assert isinstance(time_marker, vol.Required)
    assert _default_value(time_marker) == DEFAULT_LIGHTS_ON_TIME
    assert isinstance(time_sel, selector.TimeSelector)

    exhaust_marker, exhaust_sel = entries[CONF_EXHAUST_FAN]
    assert isinstance(exhaust_marker, vol.Optional)
    assert exhaust_marker.description is None
    assert isinstance(exhaust_sel, selector.EntitySelector)
    assert exhaust_sel.config["domain"] == binding_domains(CONF_EXHAUST_FAN)
    assert exhaust_sel.config["multiple"] is False

    filter_marker, filter_sel = entries[CONF_CARBON_FILTER_INSTALLED]
    assert isinstance(filter_marker, vol.Required)
    assert _default_value(filter_marker) is DEFAULT_CARBON_FILTER_INSTALLED
    assert isinstance(filter_sel, selector.BooleanSelector)

    circ_marker, circ_sel = entries[CONF_CIRCULATION_FANS]
    assert isinstance(circ_marker, vol.Optional)
    assert circ_marker.description is None
    assert isinstance(circ_sel, selector.EntitySelector)
    assert circ_sel.config["domain"] == binding_domains(CONF_CIRCULATION_FANS)
    assert circ_sel.config["multiple"] is True

    adv_ex_marker, adv_ex_sec = entries[SECTION_ADVANCED_EXHAUST]
    assert isinstance(adv_ex_marker, vol.Optional)
    assert isinstance(adv_ex_sec, section)
    assert adv_ex_sec.options == {"collapsed": True}
    adv_ex_entries = _schema_entries(adv_ex_sec.schema)
    assert list(adv_ex_entries) == [
        CONF_EXHAUST_MODE_SELECT,
        CONF_EXHAUST_POWER_SWITCH,
        CONF_EXHAUST_POWER_SENSOR,
    ]
    assert isinstance(adv_ex_entries[CONF_EXHAUST_MODE_SELECT][1], selector.EntitySelector)
    assert adv_ex_entries[CONF_EXHAUST_MODE_SELECT][1].config["domain"] == ["select"]
    assert isinstance(adv_ex_entries[CONF_EXHAUST_POWER_SWITCH][1], selector.EntitySelector)
    assert adv_ex_entries[CONF_EXHAUST_POWER_SWITCH][1].config["domain"] == ["switch"]
    power_sel = adv_ex_entries[CONF_EXHAUST_POWER_SENSOR][1]
    assert isinstance(power_sel, selector.EntitySelector)
    assert power_sel.config["domain"] == ["sensor"]
    assert power_sel.config["device_class"] == [SensorDeviceClass.POWER]

    assert schema({}) == {
        CONF_LIGHTS_ON_TIME: DEFAULT_LIGHTS_ON_TIME,
        CONF_CARBON_FILTER_INSTALLED: DEFAULT_CARBON_FILTER_INSTALLED,
    }


@pytest.mark.parametrize(
    ("raw_time", "expected"),
    [
        ("06:00", "06:00:00"),
        ("20:30:15", "20:30:15"),
        (" 00:05\t", "00:05:00"),
        ("23:59:59", "23:59:59"),
        (None, DEFAULT_LIGHTS_ON_TIME),
        ("", DEFAULT_LIGHTS_ON_TIME),
        ("   ", DEFAULT_LIGHTS_ON_TIME),
        ("6:00", DEFAULT_LIGHTS_ON_TIME),
        ("24:00:00", DEFAULT_LIGHTS_ON_TIME),
        ("25:99", DEFAULT_LIGHTS_ON_TIME),
        ("06:00:00\n", DEFAULT_LIGHTS_ON_TIME),
        ("١٢:٣٠", DEFAULT_LIGHTS_ON_TIME),
        (123, DEFAULT_LIGHTS_ON_TIME),
        (True, DEFAULT_LIGHTS_ON_TIME),
        ([], DEFAULT_LIGHTS_ON_TIME),
    ],
)
def test_step_actuators_schema_normalizes_lights_on_time(
    raw_time: object,
    expected: str,
) -> None:
    """Normalize valid times to ``HH:MM:SS`` and fall back on invalid values for TimeSelector."""
    schema = build_step_actuators_schema({CONF_LIGHTS_ON_TIME: raw_time})
    entries = _schema_entries(schema)
    assert _default_value(entries[CONF_LIGHTS_ON_TIME][0]) == expected
    assert schema({})[CONF_LIGHTS_ON_TIME] == expected


@pytest.mark.parametrize(
    ("raw_bool", "expected"),
    [
        (False, False),
        (True, True),
        (None, DEFAULT_CARBON_FILTER_INSTALLED),
        (0, DEFAULT_CARBON_FILTER_INSTALLED),
        (1, DEFAULT_CARBON_FILTER_INSTALLED),
        ("", DEFAULT_CARBON_FILTER_INSTALLED),
        ("false", DEFAULT_CARBON_FILTER_INSTALLED),
        ("true", DEFAULT_CARBON_FILTER_INSTALLED),
        ([], DEFAULT_CARBON_FILTER_INSTALLED),
        ({}, DEFAULT_CARBON_FILTER_INSTALLED),
    ],
)
def test_step_actuators_schema_uses_strict_bool_for_carbon_filter(
    raw_bool: object,
    expected: bool,
) -> None:
    """Match coordinator config by accepting only strict ``bool`` values for carbon filter."""
    schema = build_step_actuators_schema({CONF_CARBON_FILTER_INSTALLED: raw_bool})
    entries = _schema_entries(schema)
    default = _default_value(entries[CONF_CARBON_FILTER_INSTALLED][0])
    assert default is expected
    assert schema({})[CONF_CARBON_FILTER_INSTALLED] is expected


@pytest.mark.parametrize(
    ("defaults", "light_collapsed", "exhaust_collapsed", "expected_suggested"),
    [
        # Flat advanced-light keys expand only the light section.
        (
            {CONF_GROW_LIGHT_MODE_SELECT: "  select.light_mode  "},
            False,
            True,
            (SECTION_ADVANCED_LIGHT, CONF_GROW_LIGHT_MODE_SELECT, "select.light_mode"),
        ),
        (
            {CONF_GROW_LIGHT_POWER_SWITCH: "switch.light_relay"},
            False,
            True,
            (SECTION_ADVANCED_LIGHT, CONF_GROW_LIGHT_POWER_SWITCH, "switch.light_relay"),
        ),
        # Flat advanced-exhaust keys expand only the exhaust section.
        (
            {CONF_EXHAUST_MODE_SELECT: "select.exhaust_mode"},
            True,
            False,
            (SECTION_ADVANCED_EXHAUST, CONF_EXHAUST_MODE_SELECT, "select.exhaust_mode"),
        ),
        (
            {CONF_EXHAUST_POWER_SWITCH: "switch.exhaust_relay"},
            True,
            False,
            (SECTION_ADVANCED_EXHAUST, CONF_EXHAUST_POWER_SWITCH, "switch.exhaust_relay"),
        ),
        (
            {CONF_EXHAUST_POWER_SENSOR: "  sensor.exhaust_w  "},
            True,
            False,
            (SECTION_ADVANCED_EXHAUST, CONF_EXHAUST_POWER_SENSOR, "sensor.exhaust_w"),
        ),
        # Nested section mappings expand when populated and override flat values when empty.
        (
            {
                SECTION_ADVANCED_LIGHT: {CONF_GROW_LIGHT_POWER_SWITCH: "switch.nested_light"},
                SECTION_ADVANCED_EXHAUST: {},
                CONF_EXHAUST_POWER_SENSOR: "sensor.ignored_flat",
            },
            False,
            True,
            (SECTION_ADVANCED_LIGHT, CONF_GROW_LIGHT_POWER_SWITCH, "switch.nested_light"),
        ),
        # Whitespace-only or non-string values must NOT expand collapsed sections.
        (
            {
                CONF_GROW_LIGHT_MODE_SELECT: "   ",
                CONF_GROW_LIGHT_POWER_SWITCH: 123,
                CONF_EXHAUST_MODE_SELECT: True,
                CONF_EXHAUST_POWER_SWITCH: ["switch.a"],
                CONF_EXHAUST_POWER_SENSOR: "",
            },
            True,
            True,
            None,
        ),
        # Top-level actuators alone leave both advanced sections collapsed.
        (
            {
                CONF_GROW_LIGHT: "light.led",
                CONF_EXHAUST_FAN: "fan.exhaust",
                CONF_CIRCULATION_FANS: ["fan.clip_1"],
            },
            True,
            True,
            None,
        ),
    ],
)
def test_step_actuators_schema_section_collapse_predicates(
    defaults: Mapping[str, object],
    light_collapsed: bool,
    exhaust_collapsed: bool,
    expected_suggested: tuple[str, str, str] | None,
) -> None:
    """Expand advanced sections iff at least one contained selector has a non-blank string."""
    entries = _schema_entries(build_step_actuators_schema(defaults))
    light_sec = entries[SECTION_ADVANCED_LIGHT][1]
    exhaust_sec = entries[SECTION_ADVANCED_EXHAUST][1]
    assert isinstance(light_sec, section)
    assert isinstance(exhaust_sec, section)
    assert light_sec.options == {"collapsed": light_collapsed}
    assert exhaust_sec.options == {"collapsed": exhaust_collapsed}

    if expected_suggested is not None:
        sec_key, field_key, expected_val = expected_suggested
        target_sec = entries[sec_key][1]
        assert isinstance(target_sec, section)
        field_marker = _schema_entries(target_sec.schema)[field_key][0]
        assert field_marker.description == {"suggested_value": expected_val}
    else:
        for sec in (light_sec, exhaust_sec):
            for field_marker, _ in _schema_entries(sec.schema).values():
                assert field_marker.description is None


def test_step_climate_schema_contracts_and_valid_defaults() -> None:
    """Verify field order, appliance domains, and operating-mode defaults for climate step."""
    empty_schema = build_step_climate_schema({})
    empty_entries = _schema_entries(empty_schema)
    assert list(empty_entries) == [
        CONF_HUMIDIFIER,
        CONF_DEHUMIDIFIER,
        CONF_HEATER,
        CONF_COOLER,
        CONF_OPERATING_MODE,
    ]
    for key in (CONF_HUMIDIFIER, CONF_DEHUMIDIFIER, CONF_HEATER, CONF_COOLER):
        marker, ent_sel = empty_entries[key]
        assert isinstance(marker, vol.Optional)
        assert marker.description is None
        assert isinstance(ent_sel, selector.EntitySelector)
        assert ent_sel.config["domain"] == binding_domains(key)
        assert ent_sel.config["multiple"] is False

    mode_marker, mode_sel = empty_entries[CONF_OPERATING_MODE]
    assert isinstance(mode_marker, vol.Required)
    assert _default_value(mode_marker) == OperatingMode.AUTOPILOT.value
    assert isinstance(mode_sel, selector.SelectSelector)
    assert mode_sel.config["options"] == [m.value for m in OperatingMode]
    assert mode_sel.config["translation_key"] == "operating_mode"
    assert mode_sel.config["mode"] == selector.SelectSelectorMode.DROPDOWN
    assert mode_sel.config["custom_value"] is False
    assert empty_schema({}) == {CONF_OPERATING_MODE: OperatingMode.AUTOPILOT.value}

    populated = build_step_climate_schema(
        {
            CONF_HUMIDIFIER: "  humidifier.tent  ",
            CONF_DEHUMIDIFIER: "   ",
            CONF_HEATER: "climate.tent_heat",
            CONF_COOLER: None,
            CONF_OPERATING_MODE: OperatingMode.ADVISOR,
        }
    )
    pop_entries = _schema_entries(populated)
    assert pop_entries[CONF_HUMIDIFIER][0].description == {"suggested_value": "humidifier.tent"}
    assert pop_entries[CONF_DEHUMIDIFIER][0].description is None
    assert pop_entries[CONF_HEATER][0].description == {"suggested_value": "climate.tent_heat"}
    assert pop_entries[CONF_COOLER][0].description is None
    assert _default_value(pop_entries[CONF_OPERATING_MODE][0]) == OperatingMode.ADVISOR.value
    assert populated({}) == {CONF_OPERATING_MODE: OperatingMode.ADVISOR.value}


@pytest.mark.parametrize(
    "bad_mode",
    [None, "", "   ", "obsolete_mode", "  advisor  ", 99, True, ["autopilot"]],
)
def test_step_climate_schema_falls_back_on_invalid_operating_mode(bad_mode: object) -> None:
    """Explicit None or invalid operating modes fall back cleanly to Autopilot."""
    schema = build_step_climate_schema({CONF_OPERATING_MODE: bad_mode})
    entries = _schema_entries(schema)
    assert _default_value(entries[CONF_OPERATING_MODE][0]) == OperatingMode.AUTOPILOT.value
    assert schema({}) == {CONF_OPERATING_MODE: OperatingMode.AUTOPILOT.value}
