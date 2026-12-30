"""Unit tests for ConfigSubentryFlow selector schemas and default sanitization."""

from __future__ import annotations

import math
from types import MappingProxyType
from typing import Any, cast

import probatio as vol
import pytest
from homeassistant.components.fan import FanEntityFeature
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import UnitOfTemperature, UnitOfTime
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import section
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import selector
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    CONF_BASE_PHASE,
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_MODE_SELECT,
    CONF_BINDING_NAME,
    CONF_BINDING_POWER_SENSOR,
    CONF_BINDING_POWER_SWITCH,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_CUSTOM_VWC_HIGH_PCT,
    CONF_CUSTOM_VWC_LOW_PCT,
    CONF_DAILY_MAX_SECONDS,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
    CONF_DEVICE_BINDINGS,
    CONF_EC_SENSOR,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LUNG_ROOM_QUIET_HOURS_ENABLED,
    CONF_LUNG_ROOM_QUIET_HOURS_END,
    CONF_LUNG_ROOM_QUIET_HOURS_START,
    CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_MAX_ROOM_RH_PCT,
    CONF_NIGHT_TEMP_HIGH_C,
    CONF_NIGHT_TEMP_LOW_C,
    CONF_ODOR_NEGATIVE_PRESSURE_ENABLED,
    CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    CONF_PH_SENSOR,
    CONF_PHOTOPERIOD_HOURS_ON,
    CONF_PULSE_SECONDS,
    CONF_PUMP_POWER_SENSOR,
    CONF_RECIPE_NAME,
    CONF_RESERVOIR_EMPTY_SENSOR,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_FIRE_DETECTORS,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHADING_COVERS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_STANDBY_BASELINE_FAN_PCT,
    CONF_STANDBY_BASELINE_PRESET,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_SUBSTRATE_TYPE,
    CONF_TARGET_LIGHT_INTENSITY_PCT,
    CONF_TARGET_RH_HIGH_PCT,
    CONF_TARGET_RH_LOW_PCT,
    CONF_TARGET_VPD_HIGH_KPA,
    CONF_TARGET_VPD_LOW_KPA,
    CONF_VENTILATION_RECOVERY_TYPE,
    CONF_VENTILATION_SUMMER_BYPASS,
    CONF_WATER_TEMP_SENSOR,
    CONF_WINDOW_OPEN_DELAY_SECONDS,
    CONF_WINDOW_SENSORS,
    CONF_ZONE_NAME,
    DEFAULT_CURING_CONTAINER_NAME,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_DAILY_MAX_SECONDS,
    DEFAULT_INTERVAL_HOURS,
    DEFAULT_IRRIGATION_ZONE_NAME,
    DEFAULT_LUNG_ROOM_NAME,
    DEFAULT_MAX_PULSE_WATCHDOG_SECONDS,
    DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    DEFAULT_PULSE_SECONDS,
    DEFAULT_QUIET_HOURS_END,
    DEFAULT_QUIET_HOURS_START,
    DEFAULT_STANDBY_BASELINE_FAN_PCT,
    DEFAULT_VENTILATION_RECOVERY_TYPE,
    DEFAULT_WINDOW_OPEN_DELAY_SECONDS,
    DOMAIN,
    IRRIGATION_MODE_INTERVAL,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    MAX_CUSTOM_VWC_PCT,
    MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    MIN_CUSTOM_VWC_PCT,
    MIN_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT,
    SECTION_IRRIGATION_CUSTOM_VWC,
    SECTION_IRRIGATION_SCHEDULE,
    SECTION_IRRIGATION_SENSORS,
    SECTION_LUNG_ROOM_APPLIANCES,
    SECTION_LUNG_ROOM_LIMITS,
    SECTION_LUNG_ROOM_QUIET_HOURS,
    SECTION_LUNG_ROOM_VENTILATION,
    SECTION_RECIPE_HUMIDITY_VPD,
    SECTION_RECIPE_TEMPERATURES,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from custom_components.kraut_control.engine.models import (
    GrowthPhase,
    StandbyReleasePolicy,
    SubstrateType,
    VentilationRecoveryType,
)
from custom_components.kraut_control.flows import subentry_schemas as sub_schemas
from custom_components.kraut_control.flows.subentry_schemas import (
    IRRIGATION_SCHEDULE_DEFAULTS,
    PHASE_RECIPE_NUMERIC_DEFAULTS,
    build_curing_container_schema,
    build_device_binding_schema,
    build_irrigation_zone_schema,
    build_lung_room_schema,
    build_lung_room_standby_schema,
    build_phase_recipe_schema,
    collect_bindable_control_entities,
)


def _fields(schema: vol.Schema) -> dict[str, tuple[vol.Required | vol.Optional, Any]]:
    """Return ``{key_name: (marker, value)}`` preserving schema order."""
    out: dict[str, tuple[vol.Required | vol.Optional, Any]] = {}
    for marker, val in schema.schema.items():
        assert isinstance(marker, (vol.Required, vol.Optional))
        out[str(marker.schema)] = (marker, val)
    return out


def _section_fields(
    schema: vol.Schema, section_key: str
) -> tuple[bool, dict[str, tuple[vol.Required | vol.Optional, Any]]]:
    """Extract ``(collapsed, fields)`` for a collapsible HA section."""
    _, sec = _fields(schema)[section_key]
    assert isinstance(sec, section)
    return bool(sec.options["collapsed"]), _fields(sec.schema)


def _default_value(marker: vol.Required | vol.Optional) -> Any:
    """Return the evaluated default value of a Probatio marker."""
    assert callable(marker.default)
    return marker.default()


def test_dunder_all_and_immutable_default_mappings() -> None:
    """Exported symbols stay sorted and shared default mappings are read-only."""
    assert sub_schemas.__all__ == sorted(sub_schemas.__all__)
    assert set(sub_schemas.__all__) == {
        "IRRIGATION_SCHEDULE_DEFAULTS",
        "PHASE_RECIPE_NUMERIC_DEFAULTS",
        "build_curing_container_schema",
        "build_device_binding_schema",
        "build_irrigation_zone_schema",
        "build_lung_room_schema",
        "build_lung_room_standby_schema",
        "build_phase_recipe_schema",
        "collect_bindable_control_entities",
    }
    for name in sub_schemas.__all__:
        assert hasattr(sub_schemas, name)

    assert isinstance(IRRIGATION_SCHEDULE_DEFAULTS, MappingProxyType)
    assert isinstance(PHASE_RECIPE_NUMERIC_DEFAULTS, MappingProxyType)
    with pytest.raises(TypeError):
        cast(dict[str, int], IRRIGATION_SCHEDULE_DEFAULTS)[CONF_PULSE_SECONDS] = 1
    with pytest.raises(TypeError):
        cast(dict[str, float], PHASE_RECIPE_NUMERIC_DEFAULTS)[CONF_DAY_TEMP_LOW_C] = 1.0


def test_lung_room_schema_defaults_and_section_structure() -> None:
    """Empty Lung Room defaults collapse all 4 sections and populate valid selector configs."""
    schema = build_lung_room_schema({})
    top = _fields(schema)
    assert list(top) == [
        CONF_ROOM_NAME,
        CONF_ROOM_TEMP_SENSORS,
        CONF_ROOM_HUMIDITY_SENSORS,
        CONF_ROOM_FIRE_DETECTORS,
        SECTION_LUNG_ROOM_VENTILATION,
        SECTION_LUNG_ROOM_APPLIANCES,
        SECTION_LUNG_ROOM_LIMITS,
        SECTION_LUNG_ROOM_QUIET_HOURS,
    ]
    assert _default_value(top[CONF_ROOM_NAME][0]) == DEFAULT_LUNG_ROOM_NAME
    assert top[CONF_ROOM_TEMP_SENSORS][0].description is None
    assert top[CONF_ROOM_HUMIDITY_SENSORS][0].description is None

    vent_collapsed, vent = _section_fields(schema, SECTION_LUNG_ROOM_VENTILATION)
    assert vent_collapsed is True
    assert (
        _default_value(vent[CONF_VENTILATION_RECOVERY_TYPE][0]) == DEFAULT_VENTILATION_RECOVERY_TYPE
    )
    assert _default_value(vent[CONF_VENTILATION_SUMMER_BYPASS][0]) is False
    assert _default_value(vent[CONF_ODOR_NEGATIVE_PRESSURE_ENABLED][0]) is False
    assert (
        _default_value(vent[CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT][0])
        == DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT
    )
    delay_default = _default_value(vent[CONF_WINDOW_OPEN_DELAY_SECONDS][0])
    assert delay_default == int(DEFAULT_WINDOW_OPEN_DELAY_SECONDS)
    assert type(delay_default) is int
    assert (
        vent[CONF_WINDOW_OPEN_DELAY_SECONDS][1].config["unit_of_measurement"] == UnitOfTime.SECONDS
    )

    app_collapsed, app = _section_fields(schema, SECTION_LUNG_ROOM_APPLIANCES)
    assert app_collapsed is True
    assert list(app) == [
        CONF_ROOM_DEHUMIDIFIER,
        CONF_ROOM_HUMIDIFIER,
        CONF_ROOM_CLIMATE,
        CONF_SHADING_COVERS,
    ]

    lim_collapsed, lim = _section_fields(schema, SECTION_LUNG_ROOM_LIMITS)
    assert lim_collapsed is True
    assert (
        _default_value(lim[CONF_STANDBY_RELEASE_POLICY][0])
        == StandbyReleasePolicy.RELEASE_ONLY.value
    )

    quiet_collapsed, quiet = _section_fields(schema, SECTION_LUNG_ROOM_QUIET_HOURS)
    assert quiet_collapsed is True
    assert _default_value(quiet[CONF_LUNG_ROOM_QUIET_HOURS_ENABLED][0]) is False
    assert _default_value(quiet[CONF_LUNG_ROOM_QUIET_HOURS_START][0]) == DEFAULT_QUIET_HOURS_START
    assert _default_value(quiet[CONF_LUNG_ROOM_QUIET_HOURS_END][0]) == DEFAULT_QUIET_HOURS_END
    assert _default_value(quiet[CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES][0]) is False

    # Schema validates cleanly once required room sensor lists are provided.
    validated = schema(
        {
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
        }
    )
    assert validated[CONF_ROOM_NAME] == DEFAULT_LUNG_ROOM_NAME


@pytest.mark.parametrize(
    ("defaults", "expected_expanded"),
    [
        ({CONF_ROOM_VENTILATION_ENTITY: "select.kwl"}, SECTION_LUNG_ROOM_VENTILATION),
        ({CONF_ROOM_EXTRACT_FAN: "fan.extract"}, SECTION_LUNG_ROOM_VENTILATION),
        ({CONF_WINDOW_SENSORS: ["binary_sensor.win_1"]}, SECTION_LUNG_ROOM_VENTILATION),
        ({CONF_WINDOW_SENSORS: "binary_sensor.win_solo"}, SECTION_LUNG_ROOM_VENTILATION),
        ({CONF_WINDOW_SENSORS: {"binary_sensor.win_set"}}, SECTION_LUNG_ROOM_VENTILATION),
        ({CONF_VENTILATION_RECOVERY_TYPE: "heat_recovery"}, SECTION_LUNG_ROOM_VENTILATION),
        (
            {CONF_VENTILATION_RECOVERY_TYPE: VentilationRecoveryType.ENTHALPY},
            SECTION_LUNG_ROOM_VENTILATION,
        ),
        ({CONF_VENTILATION_SUMMER_BYPASS: True}, SECTION_LUNG_ROOM_VENTILATION),
        ({CONF_ODOR_NEGATIVE_PRESSURE_ENABLED: True}, SECTION_LUNG_ROOM_VENTILATION),
        ({CONF_WINDOW_OPEN_DELAY_SECONDS: 0}, SECTION_LUNG_ROOM_VENTILATION),
        ({CONF_ROOM_DEHUMIDIFIER: "humidifier.room_dehum"}, SECTION_LUNG_ROOM_APPLIANCES),
        ({CONF_ROOM_HUMIDIFIER: "humidifier.room_hum"}, SECTION_LUNG_ROOM_APPLIANCES),
        ({CONF_ROOM_CLIMATE: "climate.room_ac"}, SECTION_LUNG_ROOM_APPLIANCES),
        ({CONF_SHADING_COVERS: ["cover.east"]}, SECTION_LUNG_ROOM_APPLIANCES),
        ({CONF_SHADING_COVERS: "cover.solo"}, SECTION_LUNG_ROOM_APPLIANCES),
        ({CONF_MAX_ROOM_RH_PCT: 58.0}, SECTION_LUNG_ROOM_LIMITS),
        (
            {CONF_STANDBY_RELEASE_POLICY: StandbyReleasePolicy.APPLY_BASELINE_PRESET.value},
            SECTION_LUNG_ROOM_LIMITS,
        ),
        ({CONF_LUNG_ROOM_QUIET_HOURS_ENABLED: True}, SECTION_LUNG_ROOM_QUIET_HOURS),
    ],
)
def test_lung_room_schema_section_expansion_predicates(
    defaults: dict[str, object],
    expected_expanded: str,
) -> None:
    """Each genuine Lung Room customization expands only its owning section."""
    schema = build_lung_room_schema(defaults)
    for sec_key in (
        SECTION_LUNG_ROOM_VENTILATION,
        SECTION_LUNG_ROOM_APPLIANCES,
        SECTION_LUNG_ROOM_LIMITS,
        SECTION_LUNG_ROOM_QUIET_HOURS,
    ):
        collapsed, _ = _section_fields(schema, sec_key)
        assert collapsed is (sec_key != expected_expanded)


def test_lung_room_schema_sanitizes_corrupt_values_and_clamps_bounds() -> None:
    """Corrupt, blank, string-bool, invalid-time, and out-of-range defaults stay safe."""
    corrupt: dict[str, object] = {
        CONF_ROOM_NAME: None,
        CONF_ROOM_VENTILATION_ENTITY: "   ",
        CONF_ROOM_EXTRACT_FAN: 123,
        CONF_WINDOW_SENSORS: ["   ", "", None, 42],
        CONF_VENTILATION_RECOVERY_TYPE: "   ",
        CONF_VENTILATION_SUMMER_BYPASS: "false",
        CONF_ODOR_NEGATIVE_PRESSURE_ENABLED: "0",
        CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT: float("nan"),
        CONF_WINDOW_OPEN_DELAY_SECONDS: 10**400,
        CONF_ROOM_DEHUMIDIFIER: "  ",
        CONF_ROOM_HUMIDIFIER: True,
        CONF_ROOM_CLIMATE: None,
        CONF_SHADING_COVERS: {"not": "a_list"},
        CONF_STANDBY_RELEASE_POLICY: None,
        CONF_LUNG_ROOM_QUIET_HOURS_ENABLED: "false",
        CONF_LUNG_ROOM_QUIET_HOURS_START: "25:99",
        CONF_LUNG_ROOM_QUIET_HOURS_END: None,
        CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT: float("inf"),
        CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES: "false",
    }
    schema = build_lung_room_schema(corrupt)
    assert _default_value(_fields(schema)[CONF_ROOM_NAME][0]) == DEFAULT_LUNG_ROOM_NAME

    vent_collapsed, vent = _section_fields(schema, SECTION_LUNG_ROOM_VENTILATION)
    assert vent_collapsed is True
    assert (
        _default_value(vent[CONF_VENTILATION_RECOVERY_TYPE][0]) == DEFAULT_VENTILATION_RECOVERY_TYPE
    )
    assert _default_value(vent[CONF_VENTILATION_SUMMER_BYPASS][0]) is False
    assert _default_value(vent[CONF_ODOR_NEGATIVE_PRESSURE_ENABLED][0]) is False
    assert (
        _default_value(vent[CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT][0])
        == DEFAULT_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT
    )
    assert _default_value(vent[CONF_WINDOW_OPEN_DELAY_SECONDS][0]) == int(
        DEFAULT_WINDOW_OPEN_DELAY_SECONDS
    )

    app_collapsed, _ = _section_fields(schema, SECTION_LUNG_ROOM_APPLIANCES)
    assert app_collapsed is True

    lim_collapsed, lim = _section_fields(schema, SECTION_LUNG_ROOM_LIMITS)
    assert lim_collapsed is True
    assert (
        _default_value(lim[CONF_STANDBY_RELEASE_POLICY][0])
        == StandbyReleasePolicy.RELEASE_ONLY.value
    )

    quiet_collapsed, quiet = _section_fields(schema, SECTION_LUNG_ROOM_QUIET_HOURS)
    assert quiet_collapsed is True
    assert _default_value(quiet[CONF_LUNG_ROOM_QUIET_HOURS_START][0]) == DEFAULT_QUIET_HOURS_START
    assert _default_value(quiet[CONF_LUNG_ROOM_QUIET_HOURS_END][0]) == DEFAULT_QUIET_HOURS_END
    assert _default_value(quiet[CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES][0]) is False

    # Nested section dicts, time normalization, clamping, and whitespace trimming.
    nested_schema = build_lung_room_schema(
        {
            CONF_ROOM_NAME: "  Basement  ",
            CONF_ROOM_VENTILATION_ENTITY: "select.ignored_by_empty_nested",
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_WINDOW_SENSORS: "   ",
                CONF_VENTILATION_RECOVERY_TYPE: " heat_recovery ",
                CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT: 999.0,
                CONF_WINDOW_OPEN_DELAY_SECONDS: "44.6",
            },
            SECTION_LUNG_ROOM_APPLIANCES: {},
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_STANDBY_RELEASE_POLICY: "invalid_policy",
            },
            SECTION_LUNG_ROOM_QUIET_HOURS: {
                CONF_LUNG_ROOM_QUIET_HOURS_ENABLED: True,
                CONF_LUNG_ROOM_QUIET_HOURS_START: "21:30",
                CONF_LUNG_ROOM_QUIET_HOURS_END: " 06:45:15 ",
                CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES: True,
            },
        }
    )
    assert _default_value(_fields(nested_schema)[CONF_ROOM_NAME][0]) == "Basement"
    n_vent_col, n_vent = _section_fields(nested_schema, SECTION_LUNG_ROOM_VENTILATION)
    assert n_vent_col is False
    assert _default_value(n_vent[CONF_VENTILATION_RECOVERY_TYPE][0]) == "heat_recovery"
    assert (
        _default_value(n_vent[CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT][0])
        == MAX_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT
    )
    assert _default_value(n_vent[CONF_WINDOW_OPEN_DELAY_SECONDS][0]) == 45

    n_app_col, _ = _section_fields(nested_schema, SECTION_LUNG_ROOM_APPLIANCES)
    assert n_app_col is True

    n_lim_col, n_lim = _section_fields(nested_schema, SECTION_LUNG_ROOM_LIMITS)
    assert n_lim_col is True
    assert (
        _default_value(n_lim[CONF_STANDBY_RELEASE_POLICY][0])
        == StandbyReleasePolicy.RELEASE_ONLY.value
    )

    n_quiet_col, n_quiet = _section_fields(nested_schema, SECTION_LUNG_ROOM_QUIET_HOURS)
    assert n_quiet_col is False
    assert _default_value(n_quiet[CONF_LUNG_ROOM_QUIET_HOURS_START][0]) == "21:30:00"
    assert _default_value(n_quiet[CONF_LUNG_ROOM_QUIET_HOURS_END][0]) == "06:45:15"
    assert _default_value(n_quiet[CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES][0]) is True

    # Low-bound clamping and non-string name / newline-injected time fallbacks.
    low_schema = build_lung_room_schema(
        {
            CONF_ROOM_NAME: 42,
            CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT: -5.0,
            CONF_WINDOW_OPEN_DELAY_SECONDS: -20,
            CONF_LUNG_ROOM_QUIET_HOURS_START: "22:00\n",
            CONF_LUNG_ROOM_QUIET_HOURS_END: 123,
        }
    )
    assert _default_value(_fields(low_schema)[CONF_ROOM_NAME][0]) == DEFAULT_LUNG_ROOM_NAME
    _, low_vent = _section_fields(low_schema, SECTION_LUNG_ROOM_VENTILATION)
    assert (
        _default_value(low_vent[CONF_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT][0])
        == MIN_ODOR_NEGATIVE_PRESSURE_OFFSET_PCT
    )
    assert _default_value(low_vent[CONF_WINDOW_OPEN_DELAY_SECONDS][0]) == 0
    _, low_quiet = _section_fields(low_schema, SECTION_LUNG_ROOM_QUIET_HOURS)
    assert (
        _default_value(low_quiet[CONF_LUNG_ROOM_QUIET_HOURS_START][0]) == DEFAULT_QUIET_HOURS_START
    )
    assert _default_value(low_quiet[CONF_LUNG_ROOM_QUIET_HOURS_END][0]) == DEFAULT_QUIET_HOURS_END


def test_lung_room_standby_schema_select_and_fan_capabilities(hass: HomeAssistant) -> None:
    """Probe select options, fan preset support, negative feature sentinels, and slider bounds."""
    # 1) Offline select entity uses fallback preset list with custom_value enabled.
    offline_sel = _fields(
        build_lung_room_standby_schema(
            hass,
            {
                CONF_ROOM_VENTILATION_ENTITY: "select.offline_kwl",
                CONF_STANDBY_BASELINE_PRESET: None,
            },
        )
    )
    preset_marker, preset_sel = offline_sel[CONF_STANDBY_BASELINE_PRESET]
    assert _default_value(preset_marker) == "low"
    assert preset_sel.config["options"] == ["low", "medium", "high", "away", "auto", "eco"]
    assert preset_sel.config["custom_value"] is True

    # 2) Live select entity cleans whitespace/None/duplicates and matches trimmed/custom defaults.
    hass.states.async_set(
        "select.live_kwl",
        "eco",
        {"options": ["  silent  ", None, "", "   ", "eco", "silent", "boost"]},
    )
    live_sel_match = _fields(
        build_lung_room_standby_schema(
            hass,
            {
                CONF_ROOM_VENTILATION_ENTITY: "  SELECT.LIVE_KWL  ",
                CONF_STANDBY_BASELINE_PRESET: "  eco  ",
            },
        )
    )
    assert _default_value(live_sel_match[CONF_STANDBY_BASELINE_PRESET][0]) == "eco"
    assert live_sel_match[CONF_STANDBY_BASELINE_PRESET][1].config["options"] == [
        "silent",
        "eco",
        "boost",
    ]

    # When "low" is absent and saved preset is stale/blank, falls back to first option.
    live_sel_first = _fields(
        build_lung_room_standby_schema(
            hass,
            {
                CONF_ROOM_VENTILATION_ENTITY: "select.live_kwl",
                CONF_STANDBY_BASELINE_PRESET: "   ",
            },
        )
    )
    assert _default_value(live_sel_first[CONF_STANDBY_BASELINE_PRESET][0]) == "silent"

    # Live select with empty/invalid options falls back to standard presets.
    for bad_opts in ([], [None, "   "], "low", None):
        hass.states.async_set("select.bad_opts", "low", {"options": bad_opts})
        bad_sel = _fields(
            build_lung_room_standby_schema(
                hass,
                {CONF_ROOM_VENTILATION_ENTITY: "select.bad_opts"},
            )
        )
        assert bad_sel[CONF_STANDBY_BASELINE_PRESET][1].config["options"] == [
            "low",
            "medium",
            "high",
            "away",
            "auto",
            "eco",
        ]

    # 3) Live fan with PRESET_MODE and valid preset_modes uses preset dropdown.
    hass.states.async_set(
        "fan.preset_hrv",
        "on",
        {
            "supported_features": int(FanEntityFeature.PRESET_MODE | FanEntityFeature.SET_SPEED),
            "preset_modes": ["auto", "low", "auto", None],
        },
    )
    fan_preset = _fields(
        build_lung_room_standby_schema(
            hass,
            {
                CONF_ROOM_VENTILATION_ENTITY: "fan.preset_hrv",
                CONF_STANDBY_BASELINE_PRESET: "stale_mode",
            },
        )
    )
    assert _default_value(fan_preset[CONF_STANDBY_BASELINE_PRESET][0]) == "low"
    assert fan_preset[CONF_STANDBY_BASELINE_PRESET][1].config["options"] == ["auto", "low"]

    # 4) Fan with invalid supported_features (including -1 sentinel, bool, float, str) -> slider.
    for bad_feat in (-1, True, False, 8.0, "8", None, 0, int(FanEntityFeature.SET_SPEED)):
        hass.states.async_set(
            "fan.bad_feat",
            "on",
            {"supported_features": bad_feat, "preset_modes": ["low", "high"]},
        )
        slider_fields = _fields(
            build_lung_room_standby_schema(
                hass,
                {CONF_ROOM_VENTILATION_ENTITY: "fan.bad_feat"},
            )
        )
        assert CONF_STANDBY_BASELINE_FAN_PCT in slider_fields
        assert CONF_STANDBY_BASELINE_PRESET not in slider_fields

    # 5) Fan with PRESET_MODE but empty/corrupt preset_modes, or offline fan -> slider.
    hass.states.async_set(
        "fan.empty_presets",
        "on",
        {"supported_features": int(FanEntityFeature.PRESET_MODE), "preset_modes": [None, "  "]},
    )
    for vent_id in ("fan.empty_presets", "fan.offline", "number.kwl_pct", "", "   ", None, 123):
        slider_fields = _fields(
            build_lung_room_standby_schema(
                hass,
                {CONF_ROOM_VENTILATION_ENTITY: vent_id},
            )
        )
        pct_marker, pct_sel = slider_fields[CONF_STANDBY_BASELINE_FAN_PCT]
        assert _default_value(pct_marker) == DEFAULT_STANDBY_BASELINE_FAN_PCT
        assert pct_sel.config["mode"] == selector.NumberSelectorMode.SLIDER

    # 6) Slider percentage default clamps out-of-range, normalizes -0.0, and guards invalid values.
    pct_low = _fields(
        build_lung_room_standby_schema(
            hass,
            {CONF_ROOM_VENTILATION_ENTITY: "number.kwl", CONF_STANDBY_BASELINE_FAN_PCT: -15.0},
        )
    )
    assert _default_value(pct_low[CONF_STANDBY_BASELINE_FAN_PCT][0]) == 0.0

    pct_neg_zero = _fields(
        build_lung_room_standby_schema(
            hass,
            {CONF_ROOM_VENTILATION_ENTITY: "number.kwl", CONF_STANDBY_BASELINE_FAN_PCT: -0.0},
        )
    )
    val_nz = _default_value(pct_neg_zero[CONF_STANDBY_BASELINE_FAN_PCT][0])
    assert val_nz == 0.0 and math.copysign(1.0, val_nz) == 1.0

    pct_high = _fields(
        build_lung_room_standby_schema(
            hass,
            {CONF_ROOM_VENTILATION_ENTITY: "number.kwl", CONF_STANDBY_BASELINE_FAN_PCT: 150.0},
        )
    )
    assert _default_value(pct_high[CONF_STANDBY_BASELINE_FAN_PCT][0]) == 100.0

    for bad_pct in (None, True, float("nan"), float("inf"), 10**400, "bad"):
        pct_bad = _fields(
            build_lung_room_standby_schema(
                hass,
                {
                    CONF_ROOM_VENTILATION_ENTITY: "number.kwl",
                    CONF_STANDBY_BASELINE_FAN_PCT: bad_pct,
                },
            )
        )
        assert (
            _default_value(pct_bad[CONF_STANDBY_BASELINE_FAN_PCT][0])
            == DEFAULT_STANDBY_BASELINE_FAN_PCT
        )


def test_irrigation_zone_schema_defaults_sections_and_sanitization() -> None:
    """Verify Irrigation Zone defaults, section collapse predicates, bounds clamping, and guards."""
    schema = build_irrigation_zone_schema({})
    top = _fields(schema)
    assert list(top) == [
        CONF_ZONE_NAME,
        CONF_IRRIGATION_ACTUATOR,
        CONF_SUBSTRATE_TYPE,
        CONF_IRRIGATION_MODE,
        CONF_SOIL_MOISTURE_SENSOR,
        SECTION_IRRIGATION_SCHEDULE,
        SECTION_IRRIGATION_CUSTOM_VWC,
        SECTION_IRRIGATION_SENSORS,
    ]
    assert _default_value(top[CONF_ZONE_NAME][0]) == DEFAULT_IRRIGATION_ZONE_NAME
    assert top[CONF_IRRIGATION_ACTUATOR][0].default is vol.UNDEFINED
    assert _default_value(top[CONF_SUBSTRATE_TYPE][0]) == SubstrateType.STANDARD_SOIL.value
    assert _default_value(top[CONF_IRRIGATION_MODE][0]) == IRRIGATION_MODE_INTERVAL
    assert top[CONF_SOIL_MOISTURE_SENSOR][0].description is None
    with pytest.raises(vol.Invalid):
        schema({})

    sched_col, sched = _section_fields(schema, SECTION_IRRIGATION_SCHEDULE)
    assert sched_col is True
    assert _default_value(sched[CONF_INTERVAL_HOURS][0]) == DEFAULT_INTERVAL_HOURS
    assert _default_value(sched[CONF_PULSE_SECONDS][0]) == DEFAULT_PULSE_SECONDS
    assert (
        _default_value(sched[CONF_MAX_PULSE_WATCHDOG_SECONDS][0])
        == DEFAULT_MAX_PULSE_WATCHDOG_SECONDS
    )
    assert _default_value(sched[CONF_DAILY_MAX_SECONDS][0]) == DEFAULT_DAILY_MAX_SECONDS
    assert type(_default_value(sched[CONF_PULSE_SECONDS][0])) is int

    vwc_col, vwc = _section_fields(schema, SECTION_IRRIGATION_CUSTOM_VWC)
    assert vwc_col is True
    assert vwc[CONF_CUSTOM_VWC_LOW_PCT][0].description is None
    assert vwc[CONF_CUSTOM_VWC_HIGH_PCT][0].description is None

    sens_col, sens = _section_fields(schema, SECTION_IRRIGATION_SENSORS)
    assert sens_col is True
    assert list(sens) == [
        CONF_RESERVOIR_EMPTY_SENSOR,
        CONF_PUMP_POWER_SENSOR,
        CONF_EC_SENSOR,
        CONF_PH_SENSOR,
        CONF_WATER_TEMP_SENSOR,
    ]

    # Explicit None / whitespace / invalid defaults must not produce "None" or expand sections.
    corrupt_schema = build_irrigation_zone_schema(
        {
            CONF_ZONE_NAME: None,
            CONF_IRRIGATION_ACTUATOR: "   ",
            CONF_SUBSTRATE_TYPE: None,
            CONF_IRRIGATION_MODE: None,
            CONF_INTERVAL_HOURS: 10**400,
            CONF_PULSE_SECONDS: True,
            CONF_MAX_PULSE_WATCHDOG_SECONDS: float("nan"),
            CONF_DAILY_MAX_SECONDS: "bad",
            CONF_CUSTOM_VWC_LOW_PCT: float("inf"),
            CONF_CUSTOM_VWC_HIGH_PCT: "not_a_number",
            CONF_RESERVOIR_EMPTY_SENSOR: "   ",
            CONF_PUMP_POWER_SENSOR: 123,
            CONF_EC_SENSOR: None,
            CONF_PH_SENSOR: True,
            CONF_WATER_TEMP_SENSOR: "",
        }
    )
    c_top = _fields(corrupt_schema)
    assert _default_value(c_top[CONF_ZONE_NAME][0]) == DEFAULT_IRRIGATION_ZONE_NAME
    assert c_top[CONF_IRRIGATION_ACTUATOR][0].default is vol.UNDEFINED
    assert _default_value(c_top[CONF_SUBSTRATE_TYPE][0]) == SubstrateType.STANDARD_SOIL.value
    assert _default_value(c_top[CONF_IRRIGATION_MODE][0]) == IRRIGATION_MODE_INTERVAL
    assert _section_fields(corrupt_schema, SECTION_IRRIGATION_SCHEDULE)[0] is True
    assert _section_fields(corrupt_schema, SECTION_IRRIGATION_CUSTOM_VWC)[0] is True
    assert _section_fields(corrupt_schema, SECTION_IRRIGATION_SENSORS)[0] is True

    # Valid trimmed values, out-of-range clamping, and custom section expansion.
    custom_schema = build_irrigation_zone_schema(
        {
            CONF_ZONE_NAME: "  Pot 2  ",
            CONF_IRRIGATION_ACTUATOR: "  switch.pump_2  ",
            CONF_SUBSTRATE_TYPE: SubstrateType.COCO_ROCKWOOL,
            CONF_IRRIGATION_MODE: f"  {IRRIGATION_MODE_MOISTURE_AUTOPILOT}  ",
            SECTION_IRRIGATION_SCHEDULE: {
                CONF_INTERVAL_HOURS: 0,
                CONF_PULSE_SECONDS: 9999,
            },
            SECTION_IRRIGATION_CUSTOM_VWC: {
                CONF_CUSTOM_VWC_LOW_PCT: 1.0,
                CONF_CUSTOM_VWC_HIGH_PCT: 150.0,
            },
            SECTION_IRRIGATION_SENSORS: {
                CONF_WATER_TEMP_SENSOR: "  sensor.water_t  ",
            },
        }
    )
    k_top = _fields(custom_schema)
    assert _default_value(k_top[CONF_ZONE_NAME][0]) == "Pot 2"
    assert _default_value(k_top[CONF_IRRIGATION_ACTUATOR][0]) == "switch.pump_2"
    assert _default_value(k_top[CONF_SUBSTRATE_TYPE][0]) == SubstrateType.COCO_ROCKWOOL.value
    assert _default_value(k_top[CONF_IRRIGATION_MODE][0]) == IRRIGATION_MODE_MOISTURE_AUTOPILOT

    k_sched_col, k_sched = _section_fields(custom_schema, SECTION_IRRIGATION_SCHEDULE)
    assert k_sched_col is False
    assert _default_value(k_sched[CONF_INTERVAL_HOURS][0]) == 1
    assert _default_value(k_sched[CONF_PULSE_SECONDS][0]) == 600

    k_vwc_col, k_vwc = _section_fields(custom_schema, SECTION_IRRIGATION_CUSTOM_VWC)
    assert k_vwc_col is False
    assert k_vwc[CONF_CUSTOM_VWC_LOW_PCT][0].description == {"suggested_value": MIN_CUSTOM_VWC_PCT}
    assert k_vwc[CONF_CUSTOM_VWC_HIGH_PCT][0].description == {"suggested_value": MAX_CUSTOM_VWC_PCT}

    k_sens_col, k_sens = _section_fields(custom_schema, SECTION_IRRIGATION_SENSORS)
    assert k_sens_col is False
    assert k_sens[CONF_WATER_TEMP_SENSOR][0].description == {"suggested_value": "sensor.water_t"}

    # High-only VWC still expands section while omitting low suggested_value.
    high_only = build_irrigation_zone_schema({CONF_CUSTOM_VWC_HIGH_PCT: 48.0})
    ho_col, ho_vwc = _section_fields(high_only, SECTION_IRRIGATION_CUSTOM_VWC)
    assert ho_col is False
    assert ho_vwc[CONF_CUSTOM_VWC_LOW_PCT][0].description is None
    assert ho_vwc[CONF_CUSTOM_VWC_HIGH_PCT][0].description == {"suggested_value": 48.0}


def test_phase_recipe_schema_defaults_bounds_and_sanitization() -> None:
    """Verify Phase Recipe schema keeps sections open, clamps bounds, and guards invalid inputs."""
    schema = build_phase_recipe_schema({})
    top = _fields(schema)
    assert list(top) == [
        CONF_RECIPE_NAME,
        CONF_BASE_PHASE,
        CONF_PHOTOPERIOD_HOURS_ON,
        CONF_TARGET_LIGHT_INTENSITY_PCT,
        SECTION_RECIPE_TEMPERATURES,
        SECTION_RECIPE_HUMIDITY_VPD,
    ]
    assert _default_value(top[CONF_RECIPE_NAME][0]) == ""
    assert _default_value(top[CONF_BASE_PHASE][0]) == GrowthPhase.EARLY_FLOWER.value
    assert _default_value(top[CONF_PHOTOPERIOD_HOURS_ON][0]) == 12.0
    assert _default_value(top[CONF_TARGET_LIGHT_INTENSITY_PCT][0]) == 100.0

    temp_col, temp = _section_fields(schema, SECTION_RECIPE_TEMPERATURES)
    assert temp_col is False
    for key in (
        CONF_DAY_TEMP_LOW_C,
        CONF_DAY_TEMP_HIGH_C,
        CONF_NIGHT_TEMP_LOW_C,
        CONF_NIGHT_TEMP_HIGH_C,
    ):
        assert _default_value(temp[key][0]) == PHASE_RECIPE_NUMERIC_DEFAULTS[key]
        assert temp[key][1].config["unit_of_measurement"] == UnitOfTemperature.CELSIUS

    rh_col, rh_vpd = _section_fields(schema, SECTION_RECIPE_HUMIDITY_VPD)
    assert rh_col is False
    for key in (
        CONF_TARGET_RH_LOW_PCT,
        CONF_TARGET_RH_HIGH_PCT,
        CONF_TARGET_VPD_LOW_KPA,
        CONF_TARGET_VPD_HIGH_KPA,
    ):
        assert _default_value(rh_vpd[key][0]) == PHASE_RECIPE_NUMERIC_DEFAULTS[key]

    # Explicit None, bad enum, non-finite numbers, and out-of-range bounds are sanitized.
    sanitized = build_phase_recipe_schema(
        {
            CONF_RECIPE_NAME: None,
            CONF_BASE_PHASE: None,
            CONF_PHOTOPERIOD_HOURS_ON: -5.0,
            CONF_TARGET_LIGHT_INTENSITY_PCT: 250.0,
            SECTION_RECIPE_TEMPERATURES: {
                CONF_DAY_TEMP_LOW_C: 5.0,
                CONF_DAY_TEMP_HIGH_C: 99.0,
                CONF_NIGHT_TEMP_LOW_C: float("nan"),
                CONF_NIGHT_TEMP_HIGH_C: True,
            },
            SECTION_RECIPE_HUMIDITY_VPD: {
                CONF_TARGET_RH_LOW_PCT: 5.0,
                CONF_TARGET_RH_HIGH_PCT: 99.0,
                CONF_TARGET_VPD_LOW_KPA: 0.01,
                CONF_TARGET_VPD_HIGH_KPA: 9.0,
            },
        }
    )
    s_top = _fields(sanitized)
    assert _default_value(s_top[CONF_RECIPE_NAME][0]) == ""
    assert _default_value(s_top[CONF_BASE_PHASE][0]) == GrowthPhase.EARLY_FLOWER.value
    assert _default_value(s_top[CONF_PHOTOPERIOD_HOURS_ON][0]) == 0.0
    assert _default_value(s_top[CONF_TARGET_LIGHT_INTENSITY_PCT][0]) == 100.0
    _, s_temp = _section_fields(sanitized, SECTION_RECIPE_TEMPERATURES)
    assert _default_value(s_temp[CONF_DAY_TEMP_LOW_C][0]) == 10.0
    assert _default_value(s_temp[CONF_DAY_TEMP_HIGH_C][0]) == 35.0
    assert (
        _default_value(s_temp[CONF_NIGHT_TEMP_LOW_C][0])
        == PHASE_RECIPE_NUMERIC_DEFAULTS[CONF_NIGHT_TEMP_LOW_C]
    )
    assert (
        _default_value(s_temp[CONF_NIGHT_TEMP_HIGH_C][0])
        == PHASE_RECIPE_NUMERIC_DEFAULTS[CONF_NIGHT_TEMP_HIGH_C]
    )
    _, s_rh = _section_fields(sanitized, SECTION_RECIPE_HUMIDITY_VPD)
    assert _default_value(s_rh[CONF_TARGET_RH_LOW_PCT][0]) == 20.0
    assert _default_value(s_rh[CONF_TARGET_RH_HIGH_PCT][0]) == 85.0
    assert _default_value(s_rh[CONF_TARGET_VPD_LOW_KPA][0]) == 0.2
    assert _default_value(s_rh[CONF_TARGET_VPD_HIGH_KPA][0]) == 2.5

    # Trimmed recipe name and valid phase selection pass through.
    valid = build_phase_recipe_schema(
        {
            CONF_RECIPE_NAME: "  Autumn Finish  ",
            CONF_BASE_PHASE: f"  {GrowthPhase.LATE_FLOWER.value}  ",
        }
    )
    assert _default_value(_fields(valid)[CONF_RECIPE_NAME][0]) == "Autumn Finish"
    assert _default_value(_fields(valid)[CONF_BASE_PHASE][0]) == GrowthPhase.LATE_FLOWER.value


def test_curing_container_schema_defaults_bounds_and_sanitization() -> None:
    """Verify Curing Container schema omits blank required sensor defaults and clamps burp RH."""
    schema = build_curing_container_schema({})
    fields = _fields(schema)
    assert list(fields) == [
        CONF_CONTAINER_NAME,
        CONF_CONTAINER_HUMIDITY_SENSOR,
        CONF_CONTAINER_TEMP_SENSOR,
        CONF_BURP_ALERT_RH_PCT,
    ]
    assert _default_value(fields[CONF_CONTAINER_NAME][0]) == DEFAULT_CURING_CONTAINER_NAME
    assert fields[CONF_CONTAINER_HUMIDITY_SENSOR][0].default is vol.UNDEFINED
    assert fields[CONF_CONTAINER_HUMIDITY_SENSOR][1].config["device_class"] == [
        SensorDeviceClass.HUMIDITY
    ]
    assert fields[CONF_CONTAINER_TEMP_SENSOR][0].description is None
    assert _default_value(fields[CONF_BURP_ALERT_RH_PCT][0]) == DEFAULT_CURING_JAR_BURP_RH_PCT
    with pytest.raises(vol.Invalid):
        schema({})

    # Corrupt inputs fall back cleanly without injecting invalid defaults.
    corrupt = _fields(
        build_curing_container_schema(
            {
                CONF_CONTAINER_NAME: "   ",
                CONF_CONTAINER_HUMIDITY_SENSOR: "   ",
                CONF_CONTAINER_TEMP_SENSOR: 42,
                CONF_BURP_ALERT_RH_PCT: True,
            }
        )
    )
    assert _default_value(corrupt[CONF_CONTAINER_NAME][0]) == DEFAULT_CURING_CONTAINER_NAME
    assert corrupt[CONF_CONTAINER_HUMIDITY_SENSOR][0].default is vol.UNDEFINED
    assert corrupt[CONF_CONTAINER_TEMP_SENSOR][0].description is None
    assert _default_value(corrupt[CONF_BURP_ALERT_RH_PCT][0]) == DEFAULT_CURING_JAR_BURP_RH_PCT

    # Trimmed valid sensor + out-of-range burp RH clamping (both low and high).
    clamped_low = _fields(
        build_curing_container_schema(
            {
                CONF_CONTAINER_NAME: "  Jar #2  ",
                CONF_CONTAINER_HUMIDITY_SENSOR: "  sensor.jar_rh  ",
                CONF_CONTAINER_TEMP_SENSOR: "  sensor.jar_t  ",
                CONF_BURP_ALERT_RH_PCT: 20.0,
            }
        )
    )
    assert _default_value(clamped_low[CONF_CONTAINER_NAME][0]) == "Jar #2"
    assert _default_value(clamped_low[CONF_CONTAINER_HUMIDITY_SENSOR][0]) == "sensor.jar_rh"
    assert clamped_low[CONF_CONTAINER_TEMP_SENSOR][0].description == {
        "suggested_value": "sensor.jar_t"
    }
    assert _default_value(clamped_low[CONF_BURP_ALERT_RH_PCT][0]) == 55.0

    clamped_high = _fields(build_curing_container_schema({CONF_BURP_ALERT_RH_PCT: 99.0}))
    assert _default_value(clamped_high[CONF_BURP_ALERT_RH_PCT][0]) == 75.0


def test_collect_bindable_control_entities_and_device_binding_schema(
    hass: HomeAssistant,
) -> None:
    """Collect deduplicated control entities and format friendly labels and defaults."""
    # 1) Empty entry produces no options and omits the required control default.
    empty_entry = MockConfigEntry(domain=DOMAIN, title="Empty", data={})
    empty_entry.add_to_hass(hass)
    assert collect_bindable_control_entities(empty_entry) == []
    empty_schema = _fields(build_device_binding_schema(hass, empty_entry, {}))
    assert empty_schema[CONF_BINDING_CONTROL_ENTITY][0].default is vol.UNDEFINED
    assert empty_schema[CONF_BINDING_CONTROL_ENTITY][1].config["options"] == []
    assert empty_schema[CONF_BINDING_NAME][0].description is None

    # 2) Rich entry exercises stored bindings, irrigation zones, non-irrigation subentries,
    #    corrupt/blank actuators, case-insensitive dedup, and include_entity_id.
    subentries = [
        ConfigSubentry(
            data=MappingProxyType({CONF_IRRIGATION_ACTUATOR: "  valve.zone_1  "}),
            subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
            title="Zone 1",
            unique_id="irrigation_zone:zone_1",
        ),
        ConfigSubentry(
            data=MappingProxyType({CONF_IRRIGATION_ACTUATOR: "LIGHT.MAIN"}),
            subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
            title="Zone Dup",
            unique_id="irrigation_zone:zone_dup",
        ),
        ConfigSubentry(
            data=MappingProxyType({CONF_IRRIGATION_ACTUATOR: "   "}),
            subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
            title="Zone Blank",
            unique_id="irrigation_zone:zone_blank",
        ),
        ConfigSubentry(
            data=MappingProxyType({CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_rh"}),
            subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
            title="Jar 1",
            unique_id="curing_container:jar_1",
        ),
    ]
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Tent A",
        data={
            CONF_DEVICE_BINDINGS: [
                {"role": "grow_light", "control": "light.main"},
                {"role": "exhaust_fan", "control": "fan.exh"},
                {"role": "unknown_role", "control": "switch.ignored"},
                "corrupt_item",
            ],
        },
        subentries_data=[
            {
                "subentry_id": f"01KRAUTSUB00000000000000{idx}",
                "subentry_type": sub.subentry_type,
                "title": sub.title,
                "unique_id": sub.unique_id,
                "data": sub.data,
            }
            for idx, sub in enumerate(subentries)
        ],
    )
    entry.add_to_hass(hass)

    assert collect_bindable_control_entities(entry, include_entity_id="   ") == [
        "light.main",
        "fan.exh",
        "valve.zone_1",
    ]
    assert collect_bindable_control_entities(entry, include_entity_id="  switch.extra  ") == [
        "light.main",
        "fan.exh",
        "valve.zone_1",
        "switch.extra",
    ]

    # 3) Friendly label fallback chain: state friendly_name -> registry name -> original_name -> eid.
    ent_reg = er.async_get(hass)
    exh_entry = ent_reg.async_get_or_create("fan", "test", "exh_uid", suggested_object_id="exh")
    ent_reg.async_update_entity(exh_entry.entity_id, name="Exhaust Duct")
    ent_reg.async_get_or_create(
        "valve",
        "test",
        "z1_uid",
        suggested_object_id="zone_1",
        original_name="Zone 1 Valve",
    )
    hass.states.async_set("light.main", "on", {"friendly_name": "Main LED"})
    hass.states.async_set("fan.exh", "on", {"friendly_name": "   "})

    schema = build_device_binding_schema(
        hass,
        entry,
        {
            CONF_BINDING_CONTROL_ENTITY: "  fan.exh  ",
            CONF_BINDING_NAME: "  Duct Wiring  ",
            CONF_BINDING_MODE_SELECT: "select.exh_mode",
            CONF_BINDING_POWER_SWITCH: "switch.exh_plug",
            CONF_BINDING_POWER_SENSOR: "sensor.exh_w",
        },
        current_control="switch.orphan",
    )
    fields = _fields(schema)
    assert _default_value(fields[CONF_BINDING_CONTROL_ENTITY][0]) == "fan.exh"
    assert fields[CONF_BINDING_CONTROL_ENTITY][1].config["options"] == [
        {"value": "light.main", "label": "Grow light · Main LED (light.main)"},
        {"value": "fan.exh", "label": "Exhaust fan · Exhaust Duct (fan.exh)"},
        {"value": "valve.zone_1", "label": "Irrigation · Zone 1 Valve (valve.zone_1)"},
        {"value": "switch.orphan", "label": "switch.orphan"},
    ]
    assert fields[CONF_BINDING_NAME][0].description == {"suggested_value": "Duct Wiring"}
    assert fields[CONF_BINDING_MODE_SELECT][0].description == {"suggested_value": "select.exh_mode"}
    assert fields[CONF_BINDING_POWER_SWITCH][0].description == {
        "suggested_value": "switch.exh_plug"
    }
    assert fields[CONF_BINDING_POWER_SENSOR][0].description == {"suggested_value": "sensor.exh_w"}
    assert fields[CONF_BINDING_POWER_SENSOR][1].config["device_class"] == [SensorDeviceClass.POWER]

    # 4) Case-insensitive default resolution and fallback to first option on unknown/invalid input.
    ci_fields = _fields(
        build_device_binding_schema(
            hass,
            entry,
            {CONF_BINDING_CONTROL_ENTITY: "FAN.EXH", CONF_BINDING_NAME: "   "},
        )
    )
    assert _default_value(ci_fields[CONF_BINDING_CONTROL_ENTITY][0]) == "fan.exh"
    assert ci_fields[CONF_BINDING_NAME][0].description is None

    for raw_ctrl in ("switch.not_in_list", None, "", "   ", 123):
        fb_fields = _fields(
            build_device_binding_schema(
                hass,
                entry,
                {CONF_BINDING_CONTROL_ENTITY: raw_ctrl, CONF_BINDING_NAME: 123},
            )
        )
        assert _default_value(fb_fields[CONF_BINDING_CONTROL_ENTITY][0]) == "light.main"
        assert fb_fields[CONF_BINDING_NAME][0].description is None
