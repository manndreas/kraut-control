"""Unit and integration tests for ``KrautControlOptionsFlow``."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import probatio as vol
import pytest
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType, section
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    CAMERA_VIEW_AUTO,
    CAMERA_VIEW_LIVE,
    CONF_AI_TASK_ENTITY,
    CONF_AUTO_EXPORT_FORMAT,
    CONF_AUTO_EXPORT_ON_FINISH,
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_CAMERA_SNAPSHOTS_PER_DAY,
    CONF_CAMERA_TIMELAPSE_GIF,
    CONF_CAMERA_VIEW,
    CONF_CO2_SENSOR,
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_EXTRA_CAMERA_2,
    CONF_EXTRA_CAMERA_2_LABEL,
    CONF_EXTRA_CAMERA_3,
    CONF_EXTRA_CAMERA_3_LABEL,
    CONF_EXTRA_CAMERA_4,
    CONF_EXTRA_CAMERA_4_LABEL,
    CONF_FUSION_STRATEGY,
    CONF_GENETICS_TYPE,
    CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    CONF_HUMIDITY_SENSORS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_LEAK_SENSOR,
    CONF_LUX_TO_PPFD_FACTOR,
    CONF_MANUAL_HOLD_MINUTES,
    CONF_MIN_DIM_PERCENT,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_PROPAGATION_DOME_USED,
    CONF_QUIET_HOURS_ENABLED,
    CONF_QUIET_HOURS_END,
    CONF_QUIET_HOURS_START,
    CONF_QUIET_MAX_CIRCULATION_PCT,
    CONF_QUIET_MAX_FAN_PCT,
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_SENSOR_PLACEMENTS,
    CONF_SHOW_FIELD_GUIDE,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERA_LABEL,
    CONF_TENT_CAMERAS,
    CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
    CONF_TENT_DOOR_SENSOR,
    DEFAULT_CAMERA_SNAPSHOTS_PER_DAY,
    DEFAULT_CAMERA_TIMELAPSE_GIF,
    DEFAULT_CAMERA_VIEW,
    DOMAIN,
    EXPORT_FORMAT_JSON,
    EXPORT_FORMAT_MARKDOWN,
    SECTION_ADDITIONAL_CAMERAS,
    SECTION_DASHBOARD_EXPORT,
    SECTION_EXPERT_OFFSETS,
    SECTION_POWER_AND_LUX,
    SECTION_QUIET_HOURS,
)
from custom_components.kraut_control.engine.models import (
    FusionStrategy,
    GeneticsType,
    SensorPlacement,
)
from custom_components.kraut_control.flows import options as mod
from custom_components.kraut_control.flows.options import KrautControlOptionsFlow
from custom_components.kraut_control.flows.options_schemas import (
    FORM_PRIMARY_CAMERA,
    build_options_tuning_schema,
)


def _attach_flow(hass: HomeAssistant, entry: MockConfigEntry) -> KrautControlOptionsFlow:
    """Attach a ``KrautControlOptionsFlow`` instance to ``hass`` and ``entry`` for direct calls."""
    flow = KrautControlOptionsFlow()
    flow.hass = hass
    flow.handler = entry.entry_id
    return flow


def _make_entry(
    hass: HomeAssistant,
    *,
    data: Mapping[str, Any] | None = None,
    options: Mapping[str, Any] | None = None,
    title: str = "Options Unit Tent",
) -> MockConfigEntry:
    """Register and return a minimal ``MockConfigEntry`` for options-flow tests."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        title=title,
        data=dict(data)
        if data is not None
        else {
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: GeneticsType.PHOTOPERIOD.value,
        },
        options=dict(options or {}),
    )
    entry.add_to_hass(hass)
    return entry


def _schema_field_keys(schema: vol.Schema | None) -> set[str]:
    """Return top-level string field keys declared by a Voluptuous/Probatio schema."""
    assert schema is not None
    return {str(marker.schema) for marker in schema.schema}


def test_module_exports_and_tuning_section_field_parity() -> None:
    """Public ``__all__`` is sorted and tuning section field map matches the schema."""
    assert mod.__all__ == sorted(mod.__all__)
    assert mod.__all__ == ["KrautControlOptionsFlow"]

    tuning_schema = build_options_tuning_schema({}, genetics_type=GeneticsType.AUTOFLOWER.value)
    schema_section_fields: set[str] = set()
    for marker, validator in tuning_schema.schema.items():
        if isinstance(validator, section):
            assert str(marker.schema) in mod._TUNING_SECTIONS
            schema_section_fields.update(str(k.schema) for k in validator.schema.schema)
    assert mod._TUNING_SECTION_FIELDS == frozenset(schema_section_fields)


async def test_init_menu_exposes_expected_steps(hass: HomeAssistant) -> None:
    """Menu step shows all four progressive-disclosure options in canonical order."""
    entry = _make_entry(hass)
    flow = _attach_flow(hass, entry)

    res_none = await flow.async_step_init()
    assert res_none.get("type") is FlowResultType.MENU
    assert res_none.get("step_id") == "init"
    assert res_none.get("menu_options") == [
        "tuning",
        "sensor_placements",
        "auxiliary_sensors",
        "camera",
    ]

    res_ignored = await flow.async_step_init({"unused": True})
    assert res_ignored.get("type") is FlowResultType.MENU
    assert res_ignored.get("menu_options") == list(mod._MENU_OPTIONS)


@pytest.mark.parametrize(
    ("raw_genetics", "expect_autoflower_field"),
    [
        (GeneticsType.PHOTOPERIOD.value, False),
        (GeneticsType.PHOTOPERIOD, False),
        ("  PHOTOPERIOD  ", False),
        (GeneticsType.AUTOFLOWER.value, True),
        (None, True),
        ("", True),
        ("   ", True),
        (123, True),
    ],
)
async def test_tuning_form_genetics_handling_avoids_none_coercion(
    hass: HomeAssistant,
    raw_genetics: object,
    expect_autoflower_field: bool,
) -> None:
    """Tuning form normalizes genetics_type safely without coercing None into 'None'."""
    entry = _make_entry(
        hass,
        data={
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: raw_genetics,
        },
    )
    flow = _attach_flow(hass, entry)

    form = await flow.async_step_tuning()
    assert form.get("type") is FlowResultType.FORM
    assert form.get("step_id") == "tuning"
    assert form.get("errors") == {}
    keys = _schema_field_keys(form.get("data_schema"))
    assert (CONF_AUTOFLOWER_HOURS_ON in keys) is expect_autoflower_field


async def test_tuning_missing_genetics_key_defaults_safely(hass: HomeAssistant) -> None:
    """Missing CONF_GENETICS_TYPE in entry.data opens Tuning without crashing."""
    entry = _make_entry(
        hass,
        data={CONF_TEMP_SENSORS: ["sensor.t1"], CONF_HUMIDITY_SENSORS: ["sensor.h1"]},
    )
    flow = _attach_flow(hass, entry)

    form = await flow.async_step_tuning()
    assert form.get("type") is FlowResultType.FORM
    assert CONF_AUTOFLOWER_HOURS_ON in _schema_field_keys(form.get("data_schema"))


async def test_tuning_saves_normalized_options_and_prunes_legacy_sections(
    hass: HomeAssistant,
) -> None:
    """Valid tuning submission flattens sections, normalizes types, and keeps unrelated options."""
    entry = _make_entry(
        hass,
        data={
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: GeneticsType.AUTOFLOWER.value,
        },
        options={
            CONF_LEAK_SENSOR: "binary_sensor.floor_leak",
            CONF_TENT_CAMERAS: [{"entity_id": "camera.tent"}],
            SECTION_QUIET_HOURS: {"stale": True},
            SECTION_EXPERT_OFFSETS: {"stale": True},
            SECTION_DASHBOARD_EXPORT: {"stale": True},
        },
    )
    flow = _attach_flow(hass, entry)

    res = await flow.async_step_tuning(
        {
            CONF_FUSION_STRATEGY: FusionStrategy.WORST_CASE.value,
            CONF_AUTOFLOWER_HOURS_ON: 20.0,
            CONF_PROPAGATION_DOME_USED: True,
            CONF_MANUAL_HOLD_MINUTES: 60.0,
            CONF_ELECTRICITY_PRICE_PER_KWH: 0.42,
            SECTION_QUIET_HOURS: {
                CONF_QUIET_HOURS_ENABLED: True,
                CONF_QUIET_HOURS_START: "22:00",
                CONF_QUIET_HOURS_END: "22:00",
                CONF_QUIET_MAX_FAN_PCT: 35.0,
                CONF_QUIET_MAX_CIRCULATION_PCT: 45.0,
            },
            SECTION_EXPERT_OFFSETS: {
                CONF_DAY_LEAF_TEMP_OFFSET_C: -1.5,
                CONF_NIGHT_LEAF_TEMP_OFFSET_C: -0.0,
                CONF_MIN_DIM_PERCENT: 10.0,
                CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT: 15.0,
            },
            SECTION_DASHBOARD_EXPORT: {
                CONF_REGISTER_SIDEBAR_DASHBOARD: False,
                CONF_SHOW_FIELD_GUIDE: True,
                CONF_AUTO_EXPORT_ON_FINISH: True,
                CONF_AUTO_EXPORT_FORMAT: EXPORT_FORMAT_MARKDOWN,
            },
        }
    )
    assert res.get("type") is FlowResultType.CREATE_ENTRY
    saved = res["data"]
    assert saved[CONF_LEAK_SENSOR] == "binary_sensor.floor_leak"
    assert saved[CONF_TENT_CAMERAS] == [{"entity_id": "camera.tent"}]
    assert saved[CONF_FUSION_STRATEGY] == FusionStrategy.WORST_CASE.value
    assert saved[CONF_AUTOFLOWER_HOURS_ON] == pytest.approx(20.0)
    assert saved[CONF_PROPAGATION_DOME_USED] is True
    assert saved[CONF_MANUAL_HOLD_MINUTES] == 60
    assert type(saved[CONF_MANUAL_HOLD_MINUTES]) is int
    assert saved[CONF_ELECTRICITY_PRICE_PER_KWH] == pytest.approx(0.42)
    assert saved[CONF_QUIET_HOURS_ENABLED] is True
    assert saved[CONF_QUIET_HOURS_START] == "22:00:00"
    assert saved[CONF_QUIET_HOURS_END] == "22:00:00"
    assert saved[CONF_QUIET_MAX_FAN_PCT] == pytest.approx(35.0)
    assert saved[CONF_QUIET_MAX_CIRCULATION_PCT] == pytest.approx(45.0)
    assert saved[CONF_NIGHT_LEAF_TEMP_OFFSET_C] == 0.0
    assert saved[CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT] == pytest.approx(15.0)
    assert saved[CONF_REGISTER_SIDEBAR_DASHBOARD] is False
    assert saved[CONF_SHOW_FIELD_GUIDE] is True
    assert saved[CONF_AUTO_EXPORT_ON_FINISH] is True
    assert saved[CONF_AUTO_EXPORT_FORMAT] == EXPORT_FORMAT_MARKDOWN
    assert SECTION_QUIET_HOURS not in saved
    assert SECTION_EXPERT_OFFSETS not in saved
    assert SECTION_DASHBOARD_EXPORT not in saved


@pytest.mark.parametrize(
    ("user_input", "expected_errors"),
    [
        (
            {CONF_MANUAL_HOLD_MINUTES: 999},
            {CONF_MANUAL_HOLD_MINUTES: "out_of_range"},
        ),
        (
            {CONF_MANUAL_HOLD_MINUTES: float("nan")},
            {CONF_MANUAL_HOLD_MINUTES: "invalid_type"},
        ),
        (
            {CONF_FUSION_STRATEGY: "nonexistent"},
            {CONF_FUSION_STRATEGY: "invalid_option"},
        ),
        (
            {CONF_PROPAGATION_DOME_USED: "yes"},
            {CONF_PROPAGATION_DOME_USED: "invalid_type"},
        ),
        (
            {SECTION_QUIET_HOURS: {CONF_QUIET_HOURS_START: "25:99"}},
            {"base": "invalid_time"},
        ),
        (
            {SECTION_EXPERT_OFFSETS: {CONF_MIN_DIM_PERCENT: 99.0}},
            {"base": "out_of_range"},
        ),
        (
            {SECTION_DASHBOARD_EXPORT: {CONF_AUTO_EXPORT_FORMAT: "xml"}},
            {"base": "invalid_option"},
        ),
        (
            {
                CONF_ELECTRICITY_PRICE_PER_KWH: -1.0,
                SECTION_QUIET_HOURS: {
                    CONF_QUIET_HOURS_START: "bad",
                    CONF_QUIET_MAX_FAN_PCT: 500.0,
                },
            },
            {
                CONF_ELECTRICITY_PRICE_PER_KWH: "out_of_range",
                "base": "invalid_time",
            },
        ),
    ],
)
async def test_tuning_catches_validation_errors_as_form_errors(
    hass: HomeAssistant,
    user_input: dict[str, Any],
    expected_errors: dict[str, str],
) -> None:
    """Invalid tuning inputs return clean form errors instead of crashing."""
    entry = _make_entry(
        hass,
        options={CONF_MIN_DIM_PERCENT: 15.0, CONF_LEAK_SENSOR: "binary_sensor.leak"},
    )
    flow = _attach_flow(hass, entry)

    res = await flow.async_step_tuning(user_input)
    assert res.get("type") is FlowResultType.FORM
    assert res.get("step_id") == "tuning"
    assert res.get("errors") == expected_errors
    assert res.get("data_schema") is not None
    # Existing stored options remain intact on validation failure.
    assert entry.options == {CONF_MIN_DIM_PERCENT: 15.0, CONF_LEAK_SENSOR: "binary_sensor.leak"}


async def test_tuning_nan_bypass_through_ha_flow_manager(hass: HomeAssistant) -> None:
    """NaN values bypassing NumberSelector still produce a form error through HA's flow manager."""
    entry = _make_entry(hass, options={CONF_MANUAL_HOLD_MINUTES: 30})
    init_res = await hass.config_entries.options.async_init(entry.entry_id)
    tuning_form = await hass.config_entries.options.async_configure(
        str(init_res["flow_id"]),
        {"next_step_id": "tuning"},
    )

    err_res = await hass.config_entries.options.async_configure(
        str(tuning_form["flow_id"]),
        {CONF_MANUAL_HOLD_MINUTES: float("nan")},
    )
    assert err_res.get("type") is FlowResultType.FORM
    assert err_res.get("step_id") == "tuning"
    assert err_res.get("errors") == {CONF_MANUAL_HOLD_MINUTES: "invalid_type"}
    assert entry.options[CONF_MANUAL_HOLD_MINUTES] == 30


async def test_sensor_placements_groups_prunes_stale_and_normalizes_tokens(
    hass: HomeAssistant,
) -> None:
    """Sensor placements assigns per device, tolerates case/whitespace, and prunes stale IDs."""
    ext = MockConfigEntry(domain="zigbee", title="Probes")
    ext.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)

    probe_dev = dev_reg.async_get_or_create(
        config_entry_id=ext.entry_id,
        identifiers={("zigbee", "canopy_probe")},
        name="Canopy Probe",
    )
    t1 = ent_reg.async_get_or_create(
        "sensor", "zigbee", "t1", device_id=probe_dev.id, config_entry=ext
    )
    h1 = ent_reg.async_get_or_create(
        "sensor", "zigbee", "h1", device_id=probe_dev.id, config_entry=ext
    )
    hass.states.async_set("sensor.extra_lower", "21.0", {"friendly_name": "Lower Probe"})
    hass.states.async_set("sensor.monitor_probe", "23.0", {"friendly_name": "Monitor Probe"})

    entry = _make_entry(
        hass,
        data={
            CONF_TEMP_SENSORS: [t1.entity_id.upper(), "sensor.extra_lower", "sensor.monitor_probe"],
            CONF_HUMIDITY_SENSORS: [h1.entity_id],
        },
        options={
            CONF_SENSOR_PLACEMENTS: {
                t1.entity_id: SensorPlacement.UPPER.value,
                "sensor.stale_removed": SensorPlacement.LOWER.value,
            },
            CONF_LEAK_SENSOR: "binary_sensor.leak",
        },
    )
    flow = _attach_flow(hass, entry)

    form = await flow.async_step_sensor_placements()
    assert form.get("type") is FlowResultType.FORM
    assert form.get("step_id") == "sensor_placements"
    assert _schema_field_keys(form.get("data_schema")) == {
        "Canopy Probe",
        "Lower Probe",
        "Monitor Probe",
    }

    res = await flow.async_step_sensor_placements(
        {
            "Canopy Probe": "  UPPER  ",
            "Lower Probe": SensorPlacement.MONITOR_ONLY,
            # Invalid token falls back cleanly to group's default placement (LOWER for index > 0).
            "Monitor Probe": "bogus_placement",
        }
    )
    assert res.get("type") is FlowResultType.CREATE_ENTRY
    saved = res["data"]
    assert saved[CONF_LEAK_SENSOR] == "binary_sensor.leak"
    assert saved[CONF_SENSOR_PLACEMENTS] == {
        t1.entity_id.upper(): SensorPlacement.UPPER.value,
        h1.entity_id: SensorPlacement.UPPER.value,
        "sensor.extra_lower": SensorPlacement.MONITOR_ONLY.value,
        "sensor.monitor_probe": SensorPlacement.LOWER.value,
    }
    assert "sensor.stale_removed" not in saved[CONF_SENSOR_PLACEMENTS]


async def test_sensor_placements_non_string_and_empty_groups_prune_key(
    hass: HomeAssistant,
) -> None:
    """Non-string values fall back cleanly and empty sensor lists remove CONF_SENSOR_PLACEMENTS."""
    entry_with_sensor = _make_entry(
        hass,
        data={CONF_TEMP_SENSORS: ["sensor.only_temp"], CONF_HUMIDITY_SENSORS: []},
        options={CONF_SENSOR_PLACEMENTS: {"sensor.only_temp": SensorPlacement.UPPER.value}},
    )
    flow_one = _attach_flow(hass, entry_with_sensor)
    res_one = await flow_one.async_step_sensor_placements({"sensor.only_temp": 42})
    assert res_one.get("type") is FlowResultType.CREATE_ENTRY
    assert res_one["data"][CONF_SENSOR_PLACEMENTS] == {
        "sensor.only_temp": SensorPlacement.UPPER.value,
    }

    entry_empty = _make_entry(
        hass,
        data={CONF_TEMP_SENSORS: [], CONF_HUMIDITY_SENSORS: []},
        options={
            CONF_SENSOR_PLACEMENTS: {"sensor.stale": SensorPlacement.CANOPY.value},
            CONF_FUSION_STRATEGY: FusionStrategy.AVERAGE.value,
        },
    )
    flow_empty = _attach_flow(hass, entry_empty)
    res_empty = await flow_empty.async_step_sensor_placements({})
    assert res_empty.get("type") is FlowResultType.CREATE_ENTRY
    assert CONF_SENSOR_PLACEMENTS not in res_empty["data"]
    assert res_empty["data"][CONF_FUSION_STRATEGY] == FusionStrategy.AVERAGE.value


async def test_auxiliary_sensors_set_strip_clear_and_preserve_unrelated(
    hass: HomeAssistant,
) -> None:
    """Auxiliary sensors trims valid entities, clears omitted/blank ones, and keeps other opts."""
    entry = _make_entry(
        hass,
        options={
            CONF_TENT_CAMERAS: [{"entity_id": "camera.tent"}],
            CONF_FUSION_STRATEGY: FusionStrategy.CANOPY_PRIORITY.value,
            SECTION_POWER_AND_LUX: {"stale": True},
        },
    )
    flow = _attach_flow(hass, entry)

    form = await flow.async_step_auxiliary_sensors()
    assert form.get("type") is FlowResultType.FORM
    assert form.get("step_id") == "auxiliary_sensors"
    assert form.get("errors") == {}

    set_res = await flow.async_step_auxiliary_sensors(
        {
            CONF_IR_LEAF_TEMP_SENSOR: "  sensor.ir_leaf  ",
            CONF_TENT_DOOR_SENSOR: "binary_sensor.tent_door",
            CONF_TENT_DOOR_OPEN_DELAY_SECONDS: 15.0,
            CONF_LEAK_SENSOR: "binary_sensor.leak",
            CONF_PPFD_SENSOR: "sensor.ppfd",
            CONF_CO2_SENSOR: "sensor.co2",
            CONF_OUTDOOR_WEATHER_ENTITY: "weather.home",
            CONF_OUTDOOR_HUMIDITY_SENSOR: "sensor.out_rh",
            CONF_AI_TASK_ENTITY: "ai_task.grow_check",
            SECTION_POWER_AND_LUX: {
                CONF_POWER_SENSOR: "sensor.tent_watts",
                CONF_LUX_TO_PPFD_FACTOR: 0.0192,
                CONF_NOMINAL_PPFD_UMOL: 850,
            },
        }
    )
    assert set_res.get("type") is FlowResultType.CREATE_ENTRY
    saved = set_res["data"]
    assert saved[CONF_IR_LEAF_TEMP_SENSOR] == "sensor.ir_leaf"
    assert saved[CONF_TENT_DOOR_SENSOR] == "binary_sensor.tent_door"
    assert saved[CONF_TENT_DOOR_OPEN_DELAY_SECONDS] == 15
    assert type(saved[CONF_TENT_DOOR_OPEN_DELAY_SECONDS]) is int
    assert saved[CONF_LEAK_SENSOR] == "binary_sensor.leak"
    assert saved[CONF_PPFD_SENSOR] == "sensor.ppfd"
    assert saved[CONF_CO2_SENSOR] == "sensor.co2"
    assert saved[CONF_OUTDOOR_WEATHER_ENTITY] == "weather.home"
    assert saved[CONF_OUTDOOR_HUMIDITY_SENSOR] == "sensor.out_rh"
    assert saved[CONF_AI_TASK_ENTITY] == "ai_task.grow_check"
    assert saved[CONF_POWER_SENSOR] == "sensor.tent_watts"
    assert saved[CONF_LUX_TO_PPFD_FACTOR] == pytest.approx(0.0192)
    assert saved[CONF_NOMINAL_PPFD_UMOL] == pytest.approx(850.0)
    assert saved[CONF_TENT_CAMERAS] == [{"entity_id": "camera.tent"}]
    assert saved[CONF_FUSION_STRATEGY] == FusionStrategy.CANOPY_PRIORITY.value
    assert SECTION_POWER_AND_LUX not in saved

    # Blank / whitespace / omitted optional entity fields are pruned cleanly.
    hass.config_entries.async_update_entry(entry, options=saved)
    clear_res = await flow.async_step_auxiliary_sensors(
        {
            CONF_IR_LEAF_TEMP_SENSOR: "   ",
            CONF_LEAK_SENSOR: "",
            CONF_CO2_SENSOR: None,
            SECTION_POWER_AND_LUX: {
                CONF_POWER_SENSOR: " ",
            },
        }
    )
    assert clear_res.get("type") is FlowResultType.CREATE_ENTRY
    cleared = clear_res["data"]
    for entity_key in mod._AUX_ENTITY_KEYS:
        assert entity_key not in cleared
    assert CONF_NOMINAL_PPFD_UMOL not in cleared
    # Untouched scalar calibration values and unrelated options remain preserved.
    assert cleared[CONF_TENT_DOOR_OPEN_DELAY_SECONDS] == 15
    assert cleared[CONF_LUX_TO_PPFD_FACTOR] == pytest.approx(0.0192)
    assert cleared[CONF_TENT_CAMERAS] == [{"entity_id": "camera.tent"}]


@pytest.mark.parametrize(
    "unset_nominal",
    [None, "", "   ", 0, 0.0, -0.0],
)
async def test_auxiliary_sensors_nominal_ppfd_unset_values_clear(
    hass: HomeAssistant,
    unset_nominal: object,
) -> None:
    """Omitted, blank, None, or finite numeric zero nominal_ppfd_umol clears stored value."""
    entry = _make_entry(hass, options={CONF_NOMINAL_PPFD_UMOL: 900.0})
    flow = _attach_flow(hass, entry)

    res = await flow.async_step_auxiliary_sensors(
        {
            SECTION_POWER_AND_LUX: {
                CONF_NOMINAL_PPFD_UMOL: unset_nominal,
            },
        }
    )
    assert res.get("type") is FlowResultType.CREATE_ENTRY
    assert CONF_NOMINAL_PPFD_UMOL not in res["data"]


@pytest.mark.parametrize(
    ("bad_nominal", "expected_code"),
    [
        (-10.0, "out_of_range"),
        (25.0, "out_of_range"),
        (3000.0, "out_of_range"),
        (float("nan"), "invalid_type"),
        (float("inf"), "invalid_type"),
        (float("-inf"), "invalid_type"),
        (True, "invalid_type"),
        (False, "invalid_type"),
        ("abc", "invalid_type"),
    ],
)
async def test_auxiliary_sensors_invalid_nominal_ppfd_returns_form_error(
    hass: HomeAssistant,
    bad_nominal: object,
    expected_code: str,
) -> None:
    """Out-of-range, negative, bool, string, or non-finite nominal PPFD returns a form error."""
    entry = _make_entry(hass, options={CONF_NOMINAL_PPFD_UMOL: 850.0})
    flow = _attach_flow(hass, entry)

    res = await flow.async_step_auxiliary_sensors(
        {
            SECTION_POWER_AND_LUX: {
                CONF_LUX_TO_PPFD_FACTOR: 0.0185,
                CONF_NOMINAL_PPFD_UMOL: bad_nominal,
            },
        }
    )
    assert res.get("type") is FlowResultType.FORM
    assert res.get("step_id") == "auxiliary_sensors"
    assert res.get("errors") == {"base": expected_code}
    # Stored calibrated value must not be wiped on invalid submission.
    assert entry.options[CONF_NOMINAL_PPFD_UMOL] == 850.0


@pytest.mark.parametrize(
    ("user_input", "expected_errors"),
    [
        (
            {CONF_TENT_DOOR_OPEN_DELAY_SECONDS: -5},
            {CONF_TENT_DOOR_OPEN_DELAY_SECONDS: "out_of_range"},
        ),
        (
            {CONF_TENT_DOOR_OPEN_DELAY_SECONDS: 301},
            {CONF_TENT_DOOR_OPEN_DELAY_SECONDS: "out_of_range"},
        ),
        (
            {CONF_TENT_DOOR_OPEN_DELAY_SECONDS: float("nan")},
            {CONF_TENT_DOOR_OPEN_DELAY_SECONDS: "invalid_type"},
        ),
        (
            {SECTION_POWER_AND_LUX: {CONF_LUX_TO_PPFD_FACTOR: 0.001}},
            {"base": "out_of_range"},
        ),
        (
            {SECTION_POWER_AND_LUX: {CONF_LUX_TO_PPFD_FACTOR: float("nan")}},
            {"base": "invalid_type"},
        ),
        (
            {
                CONF_TENT_DOOR_OPEN_DELAY_SECONDS: 999,
                SECTION_POWER_AND_LUX: {
                    CONF_LUX_TO_PPFD_FACTOR: 0.5,
                    CONF_NOMINAL_PPFD_UMOL: 10.0,
                },
            },
            {
                CONF_TENT_DOOR_OPEN_DELAY_SECONDS: "out_of_range",
                "base": "out_of_range",
            },
        ),
    ],
)
async def test_auxiliary_sensors_scalar_validation_errors(
    hass: HomeAssistant,
    user_input: dict[str, Any],
    expected_errors: dict[str, str],
) -> None:
    """Invalid door delay or lux factor values produce form errors instead of raising."""
    entry = _make_entry(hass)
    flow = _attach_flow(hass, entry)

    res = await flow.async_step_auxiliary_sensors(user_input)
    assert res.get("type") is FlowResultType.FORM
    assert res.get("step_id") == "auxiliary_sensors"
    assert res.get("errors") == expected_errors


async def test_auxiliary_sensors_nan_bypass_through_ha_flow_manager(hass: HomeAssistant) -> None:
    """NaN nominal PPFD bypassing NumberSelector returns a clean error instead of wiping options."""
    entry = _make_entry(hass, options={CONF_NOMINAL_PPFD_UMOL: 700.0})
    init_res = await hass.config_entries.options.async_init(entry.entry_id)
    aux_form = await hass.config_entries.options.async_configure(
        str(init_res["flow_id"]),
        {"next_step_id": "auxiliary_sensors"},
    )

    err_res = await hass.config_entries.options.async_configure(
        str(aux_form["flow_id"]),
        {
            SECTION_POWER_AND_LUX: {
                CONF_LUX_TO_PPFD_FACTOR: 0.0185,
                CONF_NOMINAL_PPFD_UMOL: float("nan"),
            },
        },
    )
    assert err_res.get("type") is FlowResultType.FORM
    assert err_res.get("step_id") == "auxiliary_sensors"
    assert err_res.get("errors") == {"base": "invalid_type"}
    assert entry.options[CONF_NOMINAL_PPFD_UMOL] == 700.0


async def test_camera_step_normalizes_four_slots_and_strips_transient_keys(
    hass: HomeAssistant,
) -> None:
    """Camera step normalizes 4 slots, deduplicates/trims labels, and prunes transient keys."""
    entry = _make_entry(
        hass,
        options={
            CONF_LEAK_SENSOR: "binary_sensor.leak",
            FORM_PRIMARY_CAMERA: "camera.legacy",
            CONF_TENT_CAMERA_LABEL: "Legacy",
            CONF_EXTRA_CAMERA_2: "camera.legacy_2",
            CONF_EXTRA_CAMERA_2_LABEL: "Legacy 2",
            CONF_EXTRA_CAMERA_3: "camera.legacy_3",
            CONF_EXTRA_CAMERA_3_LABEL: "Legacy 3",
            CONF_EXTRA_CAMERA_4: "camera.legacy_4",
            CONF_EXTRA_CAMERA_4_LABEL: "Legacy 4",
            SECTION_ADDITIONAL_CAMERAS: {"stale": True},
        },
    )
    flow = _attach_flow(hass, entry)

    form = await flow.async_step_camera()
    assert form.get("type") is FlowResultType.FORM
    assert form.get("step_id") == "camera"
    assert form.get("errors") == {}

    res = await flow.async_step_camera(
        {
            FORM_PRIMARY_CAMERA: "  CAMERA.Tent_Main  ",
            CONF_TENT_CAMERA_LABEL: "  Main   View  ",
            SECTION_ADDITIONAL_CAMERAS: {
                CONF_EXTRA_CAMERA_2: "image.canopy",
                CONF_EXTRA_CAMERA_2_LABEL: "   ",
                CONF_EXTRA_CAMERA_3: "camera.side_cam",
                CONF_EXTRA_CAMERA_3_LABEL: "Side Angle",
                CONF_EXTRA_CAMERA_4: "camera.res_cam",
                CONF_EXTRA_CAMERA_4_LABEL: "Reservoir",
            },
            CONF_CAMERA_VIEW: CAMERA_VIEW_LIVE,
            CONF_CAMERA_SNAPSHOTS_PER_DAY: "4",
            CONF_CAMERA_TIMELAPSE_GIF: True,
        }
    )
    assert res.get("type") is FlowResultType.CREATE_ENTRY
    saved = res["data"]
    assert saved[CONF_LEAK_SENSOR] == "binary_sensor.leak"
    assert saved[CONF_TENT_CAMERAS] == [
        {"entity_id": "camera.tent_main", "label": "Main View"},
        {"entity_id": "image.canopy"},
        {"entity_id": "camera.side_cam", "label": "Side Angle"},
        {"entity_id": "camera.res_cam", "label": "Reservoir"},
    ]
    assert saved[CONF_CAMERA_VIEW] == CAMERA_VIEW_LIVE
    assert saved[CONF_CAMERA_SNAPSHOTS_PER_DAY] == 4
    assert type(saved[CONF_CAMERA_SNAPSHOTS_PER_DAY]) is int
    assert saved[CONF_CAMERA_TIMELAPSE_GIF] is True
    for transient_key in mod._TRANSIENT_CAMERA_FORM_KEYS:
        assert transient_key not in saved


async def test_camera_step_omitted_scalars_preserve_valid_and_fallback_on_corrupt(
    hass: HomeAssistant,
) -> None:
    """Direct camera calls omitting scalar fields preserve valid options and repair corrupt ones."""
    entry_valid = _make_entry(
        hass,
        options={
            CONF_CAMERA_VIEW: CAMERA_VIEW_LIVE,
            CONF_CAMERA_SNAPSHOTS_PER_DAY: 2,
            CONF_CAMERA_TIMELAPSE_GIF: True,
        },
    )
    flow_valid = _attach_flow(hass, entry_valid)
    res_valid = await flow_valid.async_step_camera({FORM_PRIMARY_CAMERA: "camera.tent"})
    assert res_valid.get("type") is FlowResultType.CREATE_ENTRY
    assert res_valid["data"][CONF_TENT_CAMERAS] == [{"entity_id": "camera.tent"}]
    assert res_valid["data"][CONF_CAMERA_VIEW] == CAMERA_VIEW_LIVE
    assert res_valid["data"][CONF_CAMERA_SNAPSHOTS_PER_DAY] == 2
    assert res_valid["data"][CONF_CAMERA_TIMELAPSE_GIF] is True

    # Corrupt stored scalars fall back to catalog defaults when omitted from user_input.
    entry_corrupt = _make_entry(
        hass,
        options={
            CONF_CAMERA_VIEW: "corrupt_view",
            CONF_CAMERA_SNAPSHOTS_PER_DAY: "99",
            CONF_CAMERA_TIMELAPSE_GIF: "not_a_bool",
        },
    )
    flow_corrupt = _attach_flow(hass, entry_corrupt)
    res_corrupt = await flow_corrupt.async_step_camera({})
    assert res_corrupt.get("type") is FlowResultType.CREATE_ENTRY
    assert CONF_TENT_CAMERAS not in res_corrupt["data"]
    assert res_corrupt["data"][CONF_CAMERA_VIEW] == DEFAULT_CAMERA_VIEW
    assert res_corrupt["data"][CONF_CAMERA_SNAPSHOTS_PER_DAY] == DEFAULT_CAMERA_SNAPSHOTS_PER_DAY
    assert res_corrupt["data"][CONF_CAMERA_TIMELAPSE_GIF] is DEFAULT_CAMERA_TIMELAPSE_GIF

    # Fresh entry with no existing camera scalars also falls back cleanly to catalog defaults.
    entry_fresh = _make_entry(hass, options={})
    flow_fresh = _attach_flow(hass, entry_fresh)
    res_fresh = await flow_fresh.async_step_camera(
        {SECTION_ADDITIONAL_CAMERAS: {CONF_EXTRA_CAMERA_2: "image.extra_only"}}
    )
    assert res_fresh.get("type") is FlowResultType.CREATE_ENTRY
    assert res_fresh["data"][CONF_TENT_CAMERAS] == [{"entity_id": "image.extra_only"}]
    assert res_fresh["data"][CONF_CAMERA_VIEW] == DEFAULT_CAMERA_VIEW
    assert res_fresh["data"][CONF_CAMERA_SNAPSHOTS_PER_DAY] == DEFAULT_CAMERA_SNAPSHOTS_PER_DAY
    assert res_fresh["data"][CONF_CAMERA_TIMELAPSE_GIF] is DEFAULT_CAMERA_TIMELAPSE_GIF


@pytest.mark.parametrize(
    ("user_input", "expected_errors"),
    [
        (
            {
                CONF_CAMERA_VIEW: CAMERA_VIEW_AUTO,
                CONF_CAMERA_SNAPSHOTS_PER_DAY: "1",
                CONF_CAMERA_TIMELAPSE_GIF: False,
            },
            {CONF_CAMERA_SNAPSHOTS_PER_DAY: "camera_required_for_snapshots"},
        ),
        (
            {
                FORM_PRIMARY_CAMERA: "sensor.not_a_camera",
                CONF_CAMERA_VIEW: CAMERA_VIEW_AUTO,
                CONF_CAMERA_SNAPSHOTS_PER_DAY: "2",
                CONF_CAMERA_TIMELAPSE_GIF: False,
            },
            {CONF_CAMERA_SNAPSHOTS_PER_DAY: "camera_required_for_snapshots"},
        ),
        (
            {
                FORM_PRIMARY_CAMERA: "camera.tent",
                CONF_CAMERA_VIEW: "unsupported",
                CONF_CAMERA_SNAPSHOTS_PER_DAY: "1",
                CONF_CAMERA_TIMELAPSE_GIF: False,
            },
            {CONF_CAMERA_VIEW: "invalid_option"},
        ),
        (
            {
                FORM_PRIMARY_CAMERA: "camera.tent",
                CONF_CAMERA_VIEW: CAMERA_VIEW_AUTO,
                CONF_CAMERA_SNAPSHOTS_PER_DAY: "3",
                CONF_CAMERA_TIMELAPSE_GIF: False,
            },
            {CONF_CAMERA_SNAPSHOTS_PER_DAY: "invalid_option"},
        ),
        (
            {
                CONF_CAMERA_VIEW: CAMERA_VIEW_AUTO,
                CONF_CAMERA_SNAPSHOTS_PER_DAY: True,
                CONF_CAMERA_TIMELAPSE_GIF: False,
            },
            {CONF_CAMERA_SNAPSHOTS_PER_DAY: "invalid_type"},
        ),
        (
            {
                FORM_PRIMARY_CAMERA: "camera.tent",
                CONF_CAMERA_VIEW: CAMERA_VIEW_AUTO,
                CONF_CAMERA_SNAPSHOTS_PER_DAY: "0",
                CONF_CAMERA_TIMELAPSE_GIF: "false",
            },
            {CONF_CAMERA_TIMELAPSE_GIF: "invalid_type"},
        ),
    ],
)
async def test_camera_step_validation_errors(
    hass: HomeAssistant,
    user_input: dict[str, Any],
    expected_errors: dict[str, str],
) -> None:
    """Invalid camera scalars or snapshots without a valid camera return clean form errors."""
    entry = _make_entry(hass)
    flow = _attach_flow(hass, entry)

    res = await flow.async_step_camera(user_input)
    assert res.get("type") is FlowResultType.FORM
    assert res.get("step_id") == "camera"
    assert res.get("errors") == expected_errors


async def test_camera_step_empty_dict_does_not_resurrect_stored_cameras_on_error(
    hass: HomeAssistant,
) -> None:
    """Passing an empty dict when stored cadence > 0 keeps cleared cameras empty on re-show."""
    entry = _make_entry(
        hass,
        options={
            CONF_TENT_CAMERAS: [{"entity_id": "camera.old_tent", "label": "Old"}],
            CONF_CAMERA_SNAPSHOTS_PER_DAY: 2,
        },
    )
    flow = _attach_flow(hass, entry)

    res = await flow.async_step_camera({})
    assert res.get("type") is FlowResultType.FORM
    assert res.get("errors") == {CONF_CAMERA_SNAPSHOTS_PER_DAY: "camera_required_for_snapshots"}
    schema = res.get("data_schema")
    assert schema is not None
    primary_marker = next(m for m in schema.schema if str(m.schema) == FORM_PRIMARY_CAMERA)
    assert (primary_marker.description or {}).get("suggested_value") is None


async def test_all_four_menu_substeps_preserve_unrelated_options_end_to_end(
    hass: HomeAssistant,
) -> None:
    """Sequential visits to all four OptionsFlow sub-steps preserve each other's saved options."""
    entry = _make_entry(
        hass,
        data={
            CONF_TEMP_SENSORS: ["sensor.t_canopy", "sensor.t_lower"],
            CONF_HUMIDITY_SENSORS: ["sensor.h_canopy"],
            CONF_GENETICS_TYPE: GeneticsType.PHOTOPERIOD.value,
        },
    )

    # 1. Tuning
    r1 = await hass.config_entries.options.async_init(entry.entry_id)
    f1 = await hass.config_entries.options.async_configure(
        str(r1["flow_id"]), {"next_step_id": "tuning"}
    )
    d1 = await hass.config_entries.options.async_configure(
        str(f1["flow_id"]),
        {
            CONF_FUSION_STRATEGY: FusionStrategy.CANOPY_PRIORITY.value,
            CONF_MANUAL_HOLD_MINUTES: 50,
            SECTION_DASHBOARD_EXPORT: {
                CONF_AUTO_EXPORT_ON_FINISH: True,
                CONF_AUTO_EXPORT_FORMAT: EXPORT_FORMAT_JSON,
            },
        },
    )
    assert d1.get("type") is FlowResultType.CREATE_ENTRY

    # 2. Sensor placements
    r2 = await hass.config_entries.options.async_init(entry.entry_id)
    f2 = await hass.config_entries.options.async_configure(
        str(r2["flow_id"]), {"next_step_id": "sensor_placements"}
    )
    d2 = await hass.config_entries.options.async_configure(
        str(f2["flow_id"]),
        {
            "sensor.t_canopy": SensorPlacement.CANOPY.value,
            "sensor.t_lower": SensorPlacement.LOWER.value,
            "sensor.h_canopy": SensorPlacement.UPPER.value,
        },
    )
    assert d2.get("type") is FlowResultType.CREATE_ENTRY

    # 3. Auxiliary sensors
    r3 = await hass.config_entries.options.async_init(entry.entry_id)
    f3 = await hass.config_entries.options.async_configure(
        str(r3["flow_id"]), {"next_step_id": "auxiliary_sensors"}
    )
    d3 = await hass.config_entries.options.async_configure(
        str(f3["flow_id"]),
        {
            CONF_LEAK_SENSOR: "binary_sensor.leak",
            CONF_TENT_DOOR_OPEN_DELAY_SECONDS: 20,
            SECTION_POWER_AND_LUX: {
                CONF_POWER_SENSOR: "sensor.watt",
                CONF_LUX_TO_PPFD_FACTOR: 0.02,
                CONF_NOMINAL_PPFD_UMOL: 800,
            },
        },
    )
    assert d3.get("type") is FlowResultType.CREATE_ENTRY

    # 4. Camera
    r4 = await hass.config_entries.options.async_init(entry.entry_id)
    f4 = await hass.config_entries.options.async_configure(
        str(r4["flow_id"]), {"next_step_id": "camera"}
    )
    d4 = await hass.config_entries.options.async_configure(
        str(f4["flow_id"]),
        {
            FORM_PRIMARY_CAMERA: "camera.tent",
            CONF_TENT_CAMERA_LABEL: "Canopy",
            CONF_CAMERA_VIEW: CAMERA_VIEW_LIVE,
            CONF_CAMERA_SNAPSHOTS_PER_DAY: "2",
            CONF_CAMERA_TIMELAPSE_GIF: True,
        },
    )
    assert d4.get("type") is FlowResultType.CREATE_ENTRY

    assert entry.options[CONF_FUSION_STRATEGY] == FusionStrategy.CANOPY_PRIORITY.value
    assert entry.options[CONF_MANUAL_HOLD_MINUTES] == 50
    assert entry.options[CONF_AUTO_EXPORT_ON_FINISH] is True
    assert entry.options[CONF_AUTO_EXPORT_FORMAT] == EXPORT_FORMAT_JSON
    assert entry.options[CONF_SENSOR_PLACEMENTS] == {
        "sensor.t_canopy": SensorPlacement.CANOPY.value,
        "sensor.t_lower": SensorPlacement.LOWER.value,
        "sensor.h_canopy": SensorPlacement.UPPER.value,
    }
    assert entry.options[CONF_LEAK_SENSOR] == "binary_sensor.leak"
    assert entry.options[CONF_TENT_DOOR_OPEN_DELAY_SECONDS] == 20
    assert entry.options[CONF_POWER_SENSOR] == "sensor.watt"
    assert entry.options[CONF_LUX_TO_PPFD_FACTOR] == pytest.approx(0.02)
    assert entry.options[CONF_NOMINAL_PPFD_UMOL] == pytest.approx(800.0)
    assert entry.options[CONF_TENT_CAMERAS] == [{"entity_id": "camera.tent", "label": "Canopy"}]
    assert entry.options[CONF_CAMERA_VIEW] == CAMERA_VIEW_LIVE
    assert entry.options[CONF_CAMERA_SNAPSHOTS_PER_DAY] == 2
    assert entry.options[CONF_CAMERA_TIMELAPSE_GIF] is True
