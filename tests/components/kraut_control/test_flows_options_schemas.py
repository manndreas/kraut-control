"""Unit tests for OptionsFlow selector schemas and sensor placement grouping."""

from __future__ import annotations

from collections.abc import Mapping
from types import MappingProxyType
from typing import Any, cast

import probatio as vol
import pytest
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import section
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import selector
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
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
    DEFAULT_AUTO_EXPORT_FORMAT,
    DEFAULT_CAMERA_TIMELAPSE_GIF,
    DEFAULT_CAMERA_VIEW,
    DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
    DEFAULT_ELECTRICITY_PRICE_PER_KWH,
    DEFAULT_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    DEFAULT_LUX_TO_PPFD_FACTOR,
    DEFAULT_MANUAL_HOLD_MINUTES,
    DEFAULT_MIN_DIM_PERCENT,
    DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
    DEFAULT_QUIET_HOURS_END,
    DEFAULT_QUIET_HOURS_START,
    DEFAULT_QUIET_MAX_CIRCULATION_PCT,
    DEFAULT_QUIET_MAX_FAN_PCT,
    DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS,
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
from custom_components.kraut_control.flows import options_schemas as mod
from custom_components.kraut_control.flows.options_schemas import (
    FORM_PRIMARY_CAMERA,
    SensorPlacementGroup,
    build_options_auxiliary_sensors_schema,
    build_options_camera_schema,
    build_options_sensor_placements_schema,
    build_options_tuning_schema,
    build_sensor_placement_groups,
)


def _field_map(schema: vol.Schema) -> dict[str, tuple[vol.Marker, Any]]:
    """Index a Probatio schema by string field key."""
    return {str(marker.schema): (marker, val) for marker, val in schema.schema.items()}


def _section_obj(schema: vol.Schema, key: str) -> section:
    """Return the collapsible HA section object for ``key``."""
    _, val = _field_map(schema)[key]
    assert isinstance(val, section)
    return val


def _default_value(marker: vol.Marker) -> Any:
    """Evaluate and return a marker's default value."""
    assert isinstance(marker, (vol.Required, vol.Optional))
    assert callable(marker.default)
    return marker.default()


def _suggested_value(marker: vol.Marker) -> Any:
    """Return ``suggested_value`` from a marker description, or ``None`` when unset."""
    desc = getattr(marker, "description", None)
    if isinstance(desc, Mapping):
        return desc.get("suggested_value")
    return None


def test_dunder_all_is_sorted_and_complete() -> None:
    """Exported symbols in ``__all__`` stay sorted and resolve cleanly."""
    assert FORM_PRIMARY_CAMERA == "tent_camera"
    assert mod.__all__ == sorted(mod.__all__)
    assert set(mod.__all__) == {
        "FORM_PRIMARY_CAMERA",
        "SensorPlacementGroup",
        "build_options_auxiliary_sensors_schema",
        "build_options_camera_schema",
        "build_options_sensor_placements_schema",
        "build_options_tuning_schema",
        "build_sensor_placement_groups",
    }
    for name in mod.__all__:
        assert hasattr(mod, name)


def test_build_sensor_placement_groups_input_sanitization_and_containers(
    hass: HomeAssistant,
) -> None:
    """Handle empty, bare-string, set, corrupt, and duplicate sensor lists cleanly."""
    assert build_sensor_placement_groups(hass, {}, {}) == ()
    for bad_ids in (None, "", "   ", 123, True, b"sensor.t1", {"sensor.t1": 1}):
        assert (
            build_sensor_placement_groups(
                hass,
                {CONF_TEMP_SENSORS: bad_ids, CONF_HUMIDITY_SENSORS: bad_ids},
                {},
            )
            == ()
        )

    # Bare strings are accepted and trimmed rather than dropped or split per character.
    bare_groups = build_sensor_placement_groups(
        hass,
        {
            CONF_TEMP_SENSORS: "  sensor.bare_temp  ",
            CONF_HUMIDITY_SENSORS: "  sensor.bare_rh  ",
        },
        {CONF_SENSOR_PLACEMENTS: "not_a_mapping"},
    )
    assert bare_groups == (
        SensorPlacementGroup("sensor.bare_temp", ("sensor.bare_temp",), SensorPlacement.CANOPY),
        SensorPlacementGroup("sensor.bare_rh", ("sensor.bare_rh",), SensorPlacement.CANOPY),
    )

    # Sets/frozensets produce deterministic sorted groups and deduplicate case-insensitively.
    # In rh_ids, "sensor.h1" sorts before "sensor.T1", so index 0 gives CANOPY.
    set_groups = build_sensor_placement_groups(
        hass,
        {
            CONF_TEMP_SENSORS: {" sensor.t2 ", "sensor.t1", "   ", None, 42},
            CONF_HUMIDITY_SENSORS: frozenset({"sensor.T1", "sensor.h1"}),
        },
        {},
    )
    assert set_groups == (
        SensorPlacementGroup("sensor.t1", ("sensor.t1",), SensorPlacement.CANOPY),
        SensorPlacementGroup("sensor.t2", ("sensor.t2",), SensorPlacement.LOWER),
        SensorPlacementGroup("sensor.h1", ("sensor.h1",), SensorPlacement.CANOPY),
    )

    # Lists/tuples preserve first-seen order and deduplicate case-insensitively across channels.
    list_groups = build_sensor_placement_groups(
        hass,
        {
            CONF_TEMP_SENSORS: [" sensor.a ", "", "   ", None, "SENSOR.A", "sensor.b"],
            CONF_HUMIDITY_SENSORS: ("sensor.A", "sensor.h"),
        },
        {},
    )
    assert [g.entity_ids for g in list_groups] == [
        ("sensor.a",),
        ("sensor.b",),
        ("sensor.h",),
    ]
    assert [g.default_placement for g in list_groups] == [
        SensorPlacement.CANOPY,
        SensorPlacement.LOWER,
        SensorPlacement.LOWER,
    ]


def test_build_sensor_placement_groups_device_labels_and_fallbacks(
    hass: HomeAssistant,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Group probes by HA device and handle blank user names, missing devices, and unpaired probes."""
    ext = MockConfigEntry(domain="esphome", title="Probes")
    ext.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)

    # Device 1: user-defined name wins over device name; case-insensitive entity lookup groups both.
    dev_named = dev_reg.async_get_or_create(
        config_entry_id=ext.entry_id,
        identifiers={("esphome", "dev_named")},
        name="Default Probe",
    )
    dev_reg.async_update_device(dev_named.id, name_by_user="  Custom Canopy  ")

    # Device 2: whitespace-only name_by_user falls back to device name instead of entity name.
    dev_blank_user = dev_reg.async_get_or_create(
        config_entry_id=ext.entry_id,
        identifiers={("esphome", "dev_blank_user")},
        name="  Hardware Probe  ",
    )
    dev_reg.async_update_device(dev_blank_user.id, name_by_user="   ")

    # Device 3: both name_by_user and name are blank -> falls back to friendly_entity_name.
    dev_unnamed = dev_reg.async_get_or_create(
        config_entry_id=ext.entry_id,
        identifiers={("esphome", "dev_unnamed")},
        name="   ",
    )

    # Device 4: deleted device_id on entity -> falls back to friendly_entity_name.
    dev_deleted = dev_reg.async_get_or_create(
        config_entry_id=ext.entry_id,
        identifiers={("esphome", "dev_deleted")},
        name="Gone Device",
    )

    ent_a_t = ent_reg.async_get_or_create(
        "sensor", "esphome", "a_t", suggested_object_id="probe_a_t", device_id=dev_named.id
    )
    ent_a_rh = ent_reg.async_get_or_create(
        "sensor", "esphome", "a_rh", suggested_object_id="probe_a_rh", device_id=dev_named.id
    )
    ent_b_t = ent_reg.async_get_or_create(
        "sensor",
        "esphome",
        "b_t",
        suggested_object_id="probe_b_t",
        device_id=dev_blank_user.id,
    )
    ent_c_t = ent_reg.async_get_or_create(
        "sensor", "esphome", "c_t", suggested_object_id="probe_c_t", device_id=dev_unnamed.id
    )
    ent_d_t = ent_reg.async_get_or_create(
        "sensor", "esphome", "d_t", suggested_object_id="probe_d_t", device_id=dev_deleted.id
    )
    ent_unpaired = ent_reg.async_get_or_create(
        "sensor",
        "esphome",
        "unpaired",
        suggested_object_id="probe_unpaired",
        original_name="Registry Solo",
    )
    # Simulate a stale entity registry entry pointing at a device missing from DeviceRegistry.
    orig_get_device = dev_reg.async_get
    monkeypatch.setattr(
        dev_reg,
        "async_get",
        lambda device_id: None if device_id == dev_deleted.id else orig_get_device(device_id),
    )

    hass.states.async_set(ent_c_t.entity_id, "24.0", {"friendly_name": "Unnamed Device State"})
    hass.states.async_set(ent_d_t.entity_id, "23.0", {"friendly_name": "Dangling Device State"})

    groups = build_sensor_placement_groups(
        hass,
        {
            CONF_TEMP_SENSORS: [
                ent_a_t.entity_id.upper(),
                ent_b_t.entity_id,
                ent_c_t.entity_id,
                ent_d_t.entity_id,
                ent_unpaired.entity_id,
            ],
            CONF_HUMIDITY_SENSORS: [ent_a_rh.entity_id],
        },
        {},
    )
    assert [(g.field_key, g.entity_ids) for g in groups] == [
        ("Custom Canopy", (ent_a_t.entity_id.upper(), ent_a_rh.entity_id)),
        ("Hardware Probe", (ent_b_t.entity_id,)),
        ("Unnamed Device State", (ent_c_t.entity_id,)),
        ("Dangling Device State", (ent_d_t.entity_id,)),
        ("Registry Solo", (ent_unpaired.entity_id,)),
    ]


def test_build_sensor_placement_groups_collisions_and_explicit_inheritance(
    hass: HomeAssistant,
) -> None:
    """Resolve duplicate names cleanly and inherit explicit placements across a shared device."""
    ext = MockConfigEntry(domain="esphome", title="Probes")
    ext.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)

    dev_a = dev_reg.async_get_or_create(
        config_entry_id=ext.entry_id, identifiers={("esphome", "p1")}, name="Probe"
    )
    dev_b = dev_reg.async_get_or_create(
        config_entry_id=ext.entry_id, identifiers={("esphome", "p2")}, name="Probe (2)"
    )
    dev_c = dev_reg.async_get_or_create(
        config_entry_id=ext.entry_id, identifiers={("esphome", "p3")}, name="Probe"
    )
    e_a_t = ent_reg.async_get_or_create("sensor", "esphome", "p1_t", device_id=dev_a.id)
    e_a_rh = ent_reg.async_get_or_create("sensor", "esphome", "p1_rh", device_id=dev_a.id)
    e_b_t = ent_reg.async_get_or_create("sensor", "esphome", "p2_t", device_id=dev_b.id)
    e_c_t = ent_reg.async_get_or_create("sensor", "esphome", "p3_t", device_id=dev_c.id)

    # Device A has an explicit placement only on its RH entity; Device B has an invalid entry.
    groups = build_sensor_placement_groups(
        hass,
        {
            CONF_TEMP_SENSORS: [e_a_t.entity_id, e_b_t.entity_id, e_c_t.entity_id],
            CONF_HUMIDITY_SENSORS: [e_a_rh.entity_id],
        },
        {
            CONF_SENSOR_PLACEMENTS: MappingProxyType(
                {
                    e_a_rh.entity_id.upper(): "  UPPER  ",
                    e_b_t.entity_id: "invalid_value",
                    e_c_t.entity_id: SensorPlacement.CANOPY.value,
                }
            )
        },
    )
    assert [(g.field_key, g.default_placement) for g in groups] == [
        ("Probe", SensorPlacement.UPPER),
        ("Probe (2)", SensorPlacement.LOWER),
        ("Probe (3)", SensorPlacement.CANOPY),
    ]

    # When both entities on a device carry explicit placements, first-entity order wins.
    groups_first_wins = build_sensor_placement_groups(
        hass,
        {
            CONF_TEMP_SENSORS: [e_a_t.entity_id],
            CONF_HUMIDITY_SENSORS: [e_a_rh.entity_id],
        },
        {
            CONF_SENSOR_PLACEMENTS: {
                e_a_t.entity_id: SensorPlacement.MONITOR_ONLY.value,
                e_a_rh.entity_id: SensorPlacement.UPPER.value,
            }
        },
    )
    assert groups_first_wins[0].default_placement is SensorPlacement.MONITOR_ONLY


def test_build_options_sensor_placements_schema_selectors_and_validation() -> None:
    """Build dropdown placement selectors, coerce invalid defaults, and validate inputs."""
    empty_schema = build_options_sensor_placements_schema(())
    assert empty_schema({}) == {}

    groups = [
        SensorPlacementGroup("Canopy Probe", ("sensor.a",), SensorPlacement.UPPER),
        SensorPlacementGroup("Bad Default", ("sensor.b",), cast(Any, "unknown_placement")),
        SensorPlacementGroup("None Default", ("sensor.c",), cast(Any, None)),
    ]
    schema = build_options_sensor_placements_schema(groups)
    fields = _field_map(schema)

    assert list(fields) == ["Canopy Probe", "Bad Default", "None Default"]
    for key, expected_default in (
        ("Canopy Probe", SensorPlacement.UPPER.value),
        ("Bad Default", SensorPlacement.CANOPY.value),
        ("None Default", SensorPlacement.CANOPY.value),
    ):
        marker, sel_obj = fields[key]
        assert isinstance(marker, vol.Required)
        assert _default_value(marker) == expected_default
        assert isinstance(sel_obj, selector.SelectSelector)
        assert sel_obj.config["options"] == [p.value for p in SensorPlacement]
        assert sel_obj.config["translation_key"] == "sensor_placement"
        assert sel_obj.config["mode"] == selector.SelectSelectorMode.DROPDOWN

    assert schema({}) == {
        "Canopy Probe": "upper",
        "Bad Default": "canopy",
        "None Default": "canopy",
    }
    with pytest.raises(vol.Invalid):
        schema({"Canopy Probe": "ambient"})


@pytest.mark.parametrize(
    ("genetics_type", "expect_autoflower_field"),
    [
        (GeneticsType.PHOTOPERIOD, False),
        ("photoperiod", False),
        ("  PHOTOPERIOD  ", False),
        ("PhotoPeriod", False),
        (GeneticsType.AUTOFLOWER, True),
        ("autoflower", True),
        (None, True),
        ("", True),
        ("   ", True),
        ("unknown", True),
        (cast(Any, 123), True),
    ],
)
def test_build_options_tuning_schema_genetics_visibility(
    genetics_type: GeneticsType | str | None,
    expect_autoflower_field: bool,
) -> None:
    """Hide autoflower photoperiod hours strictly for photoperiod tents."""
    schema = build_options_tuning_schema({}, genetics_type=genetics_type)
    fields = _field_map(schema)
    assert (CONF_AUTOFLOWER_HOURS_ON in fields) is expect_autoflower_field


def test_build_options_tuning_schema_defaults_clamping_and_corrupt_values() -> None:
    """Collapse default/corrupt sections and sanitize invalid scalar tuning defaults."""
    default_schema = build_options_tuning_schema({}, genetics_type=GeneticsType.AUTOFLOWER)
    top_fields = _field_map(default_schema)
    assert _default_value(top_fields[CONF_FUSION_STRATEGY][0]) == FusionStrategy.AVERAGE.value
    assert _default_value(top_fields[CONF_AUTOFLOWER_HOURS_ON][0]) == 18.0
    assert _default_value(top_fields[CONF_PROPAGATION_DOME_USED][0]) is False
    assert _default_value(top_fields[CONF_MANUAL_HOLD_MINUTES][0]) == DEFAULT_MANUAL_HOLD_MINUTES
    assert (
        _default_value(top_fields[CONF_ELECTRICITY_PRICE_PER_KWH][0])
        == DEFAULT_ELECTRICITY_PRICE_PER_KWH
    )

    quiet_sec = _section_obj(default_schema, SECTION_QUIET_HOURS)
    expert_sec = _section_obj(default_schema, SECTION_EXPERT_OFFSETS)
    dash_sec = _section_obj(default_schema, SECTION_DASHBOARD_EXPORT)
    assert quiet_sec.options == {"collapsed": True}
    assert expert_sec.options == {"collapsed": True}
    assert dash_sec.options == {"collapsed": True}

    assert quiet_sec.schema({}) == {
        CONF_QUIET_HOURS_ENABLED: False,
        CONF_QUIET_HOURS_START: DEFAULT_QUIET_HOURS_START,
        CONF_QUIET_HOURS_END: DEFAULT_QUIET_HOURS_END,
        CONF_QUIET_MAX_FAN_PCT: DEFAULT_QUIET_MAX_FAN_PCT,
        CONF_QUIET_MAX_CIRCULATION_PCT: DEFAULT_QUIET_MAX_CIRCULATION_PCT,
    }
    assert expert_sec.schema({}) == {
        CONF_DAY_LEAF_TEMP_OFFSET_C: DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
        CONF_NIGHT_LEAF_TEMP_OFFSET_C: DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
        CONF_MIN_DIM_PERCENT: DEFAULT_MIN_DIM_PERCENT,
        CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT: DEFAULT_HEAT_LIMITED_LIGHT_MAX_CUT_PCT,
    }
    assert dash_sec.schema({}) == {
        CONF_REGISTER_SIDEBAR_DASHBOARD: True,
        CONF_SHOW_FIELD_GUIDE: True,
        CONF_AUTO_EXPORT_ON_FINISH: False,
        CONF_AUTO_EXPORT_FORMAT: DEFAULT_AUTO_EXPORT_FORMAT,
    }

    # Corrupt stored values never crash and keep all sections collapsed.
    corrupt: dict[str, object] = {
        CONF_FUSION_STRATEGY: "invalid_fusion",
        CONF_AUTOFLOWER_HOURS_ON: float("nan"),
        CONF_PROPAGATION_DOME_USED: "true",
        CONF_MANUAL_HOLD_MINUTES: True,
        CONF_ELECTRICITY_PRICE_PER_KWH: "not_a_number",
        SECTION_QUIET_HOURS: "not_a_mapping",
        CONF_QUIET_HOURS_ENABLED: "false",
        CONF_QUIET_HOURS_START: "25:99",
        CONF_QUIET_HOURS_END: None,
        CONF_QUIET_MAX_FAN_PCT: float("inf"),
        CONF_QUIET_MAX_CIRCULATION_PCT: None,
        CONF_DAY_LEAF_TEMP_OFFSET_C: None,
        CONF_NIGHT_LEAF_TEMP_OFFSET_C: "bad",
        CONF_MIN_DIM_PERCENT: True,
        CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT: -5.0,
        CONF_REGISTER_SIDEBAR_DASHBOARD: 0,
        CONF_SHOW_FIELD_GUIDE: "false",
        CONF_AUTO_EXPORT_ON_FINISH: 1,
        CONF_AUTO_EXPORT_FORMAT: "csv",
    }
    corrupt_schema = build_options_tuning_schema(corrupt, genetics_type=GeneticsType.AUTOFLOWER)
    assert _section_obj(corrupt_schema, SECTION_QUIET_HOURS).options == {"collapsed": True}
    assert _section_obj(corrupt_schema, SECTION_EXPERT_OFFSETS).options == {"collapsed": True}
    assert _section_obj(corrupt_schema, SECTION_DASHBOARD_EXPORT).options == {"collapsed": True}
    assert _default_value(_field_map(corrupt_schema)[CONF_FUSION_STRATEGY][0]) == "average"
    assert _default_value(_field_map(corrupt_schema)[CONF_AUTOFLOWER_HOURS_ON][0]) == 18.0

    # Out-of-bounds numeric defaults clamp cleanly to catalog bounds.
    clamped_schema = build_options_tuning_schema(
        {CONF_AUTOFLOWER_HOURS_ON: 99, CONF_MANUAL_HOLD_MINUTES: -5},
        genetics_type=GeneticsType.AUTOFLOWER,
    )
    clamped_fields = _field_map(clamped_schema)
    assert _default_value(clamped_fields[CONF_AUTOFLOWER_HOURS_ON][0]) == 24.0
    assert _default_value(clamped_fields[CONF_MANUAL_HOLD_MINUTES][0]) == 0


@pytest.mark.parametrize(
    ("defaults", "section_key", "expected_collapsed"),
    [
        ({CONF_QUIET_HOURS_ENABLED: True}, SECTION_QUIET_HOURS, False),
        ({SECTION_QUIET_HOURS: {CONF_QUIET_HOURS_ENABLED: True}}, SECTION_QUIET_HOURS, False),
        (
            {SECTION_QUIET_HOURS: {}, CONF_QUIET_HOURS_ENABLED: True},
            SECTION_QUIET_HOURS,
            True,
        ),
        ({CONF_QUIET_HOURS_ENABLED: 1}, SECTION_QUIET_HOURS, True),
        ({CONF_DAY_LEAF_TEMP_OFFSET_C: 0.0}, SECTION_EXPERT_OFFSETS, False),
        ({CONF_MIN_DIM_PERCENT: 0.0}, SECTION_EXPERT_OFFSETS, False),
        (
            {SECTION_EXPERT_OFFSETS: {CONF_HEAT_LIMITED_LIGHT_MAX_CUT_PCT: 25.0}},
            SECTION_EXPERT_OFFSETS,
            False,
        ),
        ({CONF_REGISTER_SIDEBAR_DASHBOARD: False}, SECTION_DASHBOARD_EXPORT, False),
        ({CONF_SHOW_FIELD_GUIDE: False}, SECTION_DASHBOARD_EXPORT, False),
        ({CONF_AUTO_EXPORT_ON_FINISH: True}, SECTION_DASHBOARD_EXPORT, False),
        ({CONF_AUTO_EXPORT_FORMAT: "json"}, SECTION_DASHBOARD_EXPORT, False),
        (
            {SECTION_DASHBOARD_EXPORT: {}, CONF_AUTO_EXPORT_FORMAT: "json"},
            SECTION_DASHBOARD_EXPORT,
            True,
        ),
    ],
)
def test_build_options_tuning_schema_section_collapse_states(
    defaults: Mapping[str, object],
    section_key: str,
    expected_collapsed: bool,
) -> None:
    """Expand collapsible tuning sections accurately for flat, nested, and falsy custom values."""
    schema = build_options_tuning_schema(defaults, genetics_type=GeneticsType.PHOTOPERIOD)
    assert _section_obj(schema, section_key).options == {"collapsed": expected_collapsed}


def test_build_options_auxiliary_sensors_schema_entities_and_bounds() -> None:
    """Verify entity domains/device_classes, catalog bounds, and clearing semantics."""
    schema = build_options_auxiliary_sensors_schema({})
    fields = _field_map(schema)

    expected_entities: dict[str, tuple[list[str], list[str] | None]] = {
        CONF_IR_LEAF_TEMP_SENSOR: (["sensor"], [SensorDeviceClass.TEMPERATURE]),
        CONF_TENT_DOOR_SENSOR: (["binary_sensor"], None),
        CONF_LEAK_SENSOR: (["binary_sensor"], None),
        CONF_PPFD_SENSOR: (["sensor"], None),
        CONF_CO2_SENSOR: (["sensor"], [SensorDeviceClass.CO2]),
        CONF_OUTDOOR_WEATHER_ENTITY: (["weather", "sensor"], None),
        CONF_OUTDOOR_HUMIDITY_SENSOR: (["sensor"], [SensorDeviceClass.HUMIDITY]),
        CONF_AI_TASK_ENTITY: (["ai_task"], None),
    }
    for key, (domains, dev_classes) in expected_entities.items():
        marker, sel_obj = fields[key]
        assert isinstance(marker, vol.Optional)
        assert _suggested_value(marker) is None
        assert isinstance(sel_obj, selector.EntitySelector)
        assert sel_obj.config["domain"] == domains
        assert sel_obj.config.get("device_class") == dev_classes

    delay_marker, delay_sel = fields[CONF_TENT_DOOR_OPEN_DELAY_SECONDS]
    assert _default_value(delay_marker) == int(DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS)
    assert isinstance(delay_sel, selector.NumberSelector)

    power_sec = _section_obj(schema, SECTION_POWER_AND_LUX)
    assert power_sec.options == {"collapsed": True}
    power_fields = _field_map(power_sec.schema)

    pwr_marker, pwr_sel = power_fields[CONF_POWER_SENSOR]
    assert _suggested_value(pwr_marker) is None
    assert pwr_sel.config["domain"] == ["sensor"]
    assert pwr_sel.config["device_class"] == [SensorDeviceClass.POWER]

    lux_marker, lux_sel = power_fields[CONF_LUX_TO_PPFD_FACTOR]
    assert _default_value(lux_marker) == pytest.approx(DEFAULT_LUX_TO_PPFD_FACTOR)
    assert lux_sel.config["step"] == pytest.approx(0.001)

    nom_marker, nom_sel = power_fields[CONF_NOMINAL_PPFD_UMOL]
    assert isinstance(nom_marker, vol.Optional)
    assert nom_marker.default is vol.UNDEFINED
    assert _suggested_value(nom_marker) is None
    assert nom_sel.config == {
        "min": 50.0,
        "max": 2500.0,
        "step": 10.0,
        "unit_of_measurement": "µmol/m²/s",
        "mode": selector.NumberSelectorMode.BOX,
    }

    # Submitting empty data clears optional selectors cleanly.
    assert schema({}) == {
        CONF_TENT_DOOR_OPEN_DELAY_SECONDS: float(DEFAULT_TENT_DOOR_OPEN_DELAY_SECONDS)
    }
    assert power_sec.schema({}) == {
        CONF_LUX_TO_PPFD_FACTOR: pytest.approx(DEFAULT_LUX_TO_PPFD_FACTOR)
    }


@pytest.mark.parametrize(
    ("defaults", "expected_collapsed", "expected_power", "expected_nominal"),
    [
        ({}, True, None, None),
        ({CONF_POWER_SENSOR: "   "}, True, None, None),
        ({CONF_POWER_SENSOR: 123}, True, None, None),
        ({CONF_POWER_SENSOR: ["sensor.watt"]}, True, None, None),
        ({CONF_NOMINAL_PPFD_UMOL: None}, True, None, None),
        ({CONF_NOMINAL_PPFD_UMOL: 0}, True, None, None),
        ({CONF_NOMINAL_PPFD_UMOL: -0.0}, True, None, None),
        ({CONF_NOMINAL_PPFD_UMOL: -100.0}, True, None, None),
        ({CONF_NOMINAL_PPFD_UMOL: True}, True, None, None),
        ({CONF_NOMINAL_PPFD_UMOL: False}, True, None, None),
        ({CONF_NOMINAL_PPFD_UMOL: float("nan")}, True, None, None),
        ({CONF_NOMINAL_PPFD_UMOL: float("inf")}, True, None, None),
        ({CONF_NOMINAL_PPFD_UMOL: "bad"}, True, None, None),
        ({CONF_LUX_TO_PPFD_FACTOR: DEFAULT_LUX_TO_PPFD_FACTOR}, True, None, None),
        ({CONF_LUX_TO_PPFD_FACTOR: "bad"}, True, None, None),
        ({CONF_POWER_SENSOR: "  sensor.tent_power  "}, False, "sensor.tent_power", None),
        ({CONF_LUX_TO_PPFD_FACTOR: 0.025}, False, None, None),
        ({CONF_NOMINAL_PPFD_UMOL: 850}, False, None, 850.0),
        ({CONF_NOMINAL_PPFD_UMOL: "750.0"}, False, None, 750.0),
        # Out-of-bounds positive nominal PPFD clamps to catalog bounds [50.0, 2500.0].
        ({CONF_NOMINAL_PPFD_UMOL: 10.0}, False, None, 50.0),
        ({CONF_NOMINAL_PPFD_UMOL: 5000.0}, False, None, 2500.0),
        (
            {SECTION_POWER_AND_LUX: {CONF_POWER_SENSOR: "sensor.nested_w"}},
            False,
            "sensor.nested_w",
            None,
        ),
        (
            {SECTION_POWER_AND_LUX: {}, CONF_POWER_SENSOR: "sensor.flat_w"},
            True,
            None,
            None,
        ),
        (
            {SECTION_POWER_AND_LUX: "not_a_mapping", CONF_NOMINAL_PPFD_UMOL: 600.0},
            False,
            None,
            600.0,
        ),
    ],
)
def test_build_options_auxiliary_sensors_power_and_nominal_ppfd_edge_cases(
    defaults: Mapping[str, object],
    expected_collapsed: bool,
    expected_power: str | None,
    expected_nominal: float | None,
) -> None:
    """Guard blank/invalid power sensors, clamp nominal PPFD, and toggle collapse accurately."""
    schema = build_options_auxiliary_sensors_schema(defaults)
    power_sec = _section_obj(schema, SECTION_POWER_AND_LUX)
    assert power_sec.options == {"collapsed": expected_collapsed}
    power_fields = _field_map(power_sec.schema)
    assert _suggested_value(power_fields[CONF_POWER_SENSOR][0]) == expected_power
    assert _suggested_value(power_fields[CONF_NOMINAL_PPFD_UMOL][0]) == expected_nominal


def test_build_options_camera_schema_stored_cameras_and_corrupt_defaults() -> None:
    """Populate camera slots from canonical stored cameras and sanitize corrupt options."""
    empty_schema = build_options_camera_schema({})
    fields = _field_map(empty_schema)
    assert _suggested_value(fields[FORM_PRIMARY_CAMERA][0]) is None
    assert _suggested_value(fields[CONF_TENT_CAMERA_LABEL][0]) is None
    assert fields[FORM_PRIMARY_CAMERA][1].config["domain"] == ["camera", "image"]
    assert _default_value(fields[CONF_CAMERA_VIEW][0]) == DEFAULT_CAMERA_VIEW
    assert _default_value(fields[CONF_CAMERA_SNAPSHOTS_PER_DAY][0]) == "0"
    assert _default_value(fields[CONF_CAMERA_TIMELAPSE_GIF][0]) is DEFAULT_CAMERA_TIMELAPSE_GIF
    assert _section_obj(empty_schema, SECTION_ADDITIONAL_CAMERAS).options == {"collapsed": True}

    # Single stored camera populates primary only and keeps additional cameras collapsed.
    single_schema = build_options_camera_schema(
        {CONF_TENT_CAMERAS: [{"entity_id": "Camera.Main", "label": "Main View"}]}
    )
    single_fields = _field_map(single_schema)
    assert _suggested_value(single_fields[FORM_PRIMARY_CAMERA][0]) == "camera.main"
    assert _suggested_value(single_fields[CONF_TENT_CAMERA_LABEL][0]) == "Main View"
    assert _section_obj(single_schema, SECTION_ADDITIONAL_CAMERAS).options == {"collapsed": True}

    # Multiple stored cameras (mix of labeled/unlabeled, >4 capped) populate slots 2..4 & expand.
    multi_schema = build_options_camera_schema(
        {
            CONF_TENT_CAMERAS: [
                {"entity_id": "camera.one", "label": "Top"},
                {"entity_id": "image.two"},
                {"entity_id": "camera.three", "label": "Canopy"},
                {"entity_id": "image.four", "label": "Root"},
                {"entity_id": "camera.five_dropped", "label": "Overflow"},
            ],
            CONF_CAMERA_VIEW: "live",
            CONF_CAMERA_SNAPSHOTS_PER_DAY: 4,
            CONF_CAMERA_TIMELAPSE_GIF: False,
        }
    )
    multi_fields = _field_map(multi_schema)
    assert _suggested_value(multi_fields[FORM_PRIMARY_CAMERA][0]) == "camera.one"
    assert _suggested_value(multi_fields[CONF_TENT_CAMERA_LABEL][0]) == "Top"
    assert _default_value(multi_fields[CONF_CAMERA_VIEW][0]) == "live"
    assert _default_value(multi_fields[CONF_CAMERA_SNAPSHOTS_PER_DAY][0]) == "4"
    assert _default_value(multi_fields[CONF_CAMERA_TIMELAPSE_GIF][0]) is False

    extra_sec = _section_obj(multi_schema, SECTION_ADDITIONAL_CAMERAS)
    assert extra_sec.options == {"collapsed": False}
    extra_fields = _field_map(extra_sec.schema)
    assert _suggested_value(extra_fields[CONF_EXTRA_CAMERA_2][0]) == "image.two"
    assert _suggested_value(extra_fields[CONF_EXTRA_CAMERA_2_LABEL][0]) is None
    assert _suggested_value(extra_fields[CONF_EXTRA_CAMERA_3][0]) == "camera.three"
    assert _suggested_value(extra_fields[CONF_EXTRA_CAMERA_3_LABEL][0]) == "Canopy"
    assert _suggested_value(extra_fields[CONF_EXTRA_CAMERA_4][0]) == "image.four"
    assert _suggested_value(extra_fields[CONF_EXTRA_CAMERA_4_LABEL][0]) == "Root"

    # Corrupt stored containers & invalid catalog fields fall back cleanly.
    corrupt_schema = build_options_camera_schema(
        {
            CONF_TENT_CAMERAS: "camera.bare_string_ignored",
            SECTION_ADDITIONAL_CAMERAS: "not_a_mapping",
            CONF_CAMERA_VIEW: "invalid_view",
            CONF_CAMERA_SNAPSHOTS_PER_DAY: True,
            CONF_CAMERA_TIMELAPSE_GIF: "false",
        }
    )
    corrupt_fields = _field_map(corrupt_schema)
    assert _suggested_value(corrupt_fields[FORM_PRIMARY_CAMERA][0]) is None
    assert _default_value(corrupt_fields[CONF_CAMERA_VIEW][0]) == DEFAULT_CAMERA_VIEW
    assert _default_value(corrupt_fields[CONF_CAMERA_SNAPSHOTS_PER_DAY][0]) == "0"
    assert (
        _default_value(corrupt_fields[CONF_CAMERA_TIMELAPSE_GIF][0]) is DEFAULT_CAMERA_TIMELAPSE_GIF
    )
    assert _section_obj(corrupt_schema, SECTION_ADDITIONAL_CAMERAS).options == {"collapsed": True}

    # Non-mapping SECTION_ADDITIONAL_CAMERAS still recovers canonical stored cameras.
    recover_schema = build_options_camera_schema(
        {
            CONF_TENT_CAMERAS: [{"entity_id": "camera.recovered"}],
            SECTION_ADDITIONAL_CAMERAS: "corrupt",
        }
    )
    assert (
        _suggested_value(_field_map(recover_schema)[FORM_PRIMARY_CAMERA][0]) == "camera.recovered"
    )


def test_build_options_camera_schema_form_draft_nested_and_flat() -> None:
    """Preserve nested and flat in-flight camera drafts while ignoring blank/non-string values."""
    # Nested form draft with trimmed entity IDs and labels expands additional cameras.
    nested_schema = build_options_camera_schema(
        {
            FORM_PRIMARY_CAMERA: "  camera.top  ",
            CONF_TENT_CAMERA_LABEL: "  Main Cam  ",
            SECTION_ADDITIONAL_CAMERAS: {
                CONF_EXTRA_CAMERA_2: "  image.side  ",
                CONF_EXTRA_CAMERA_2_LABEL: "  Side Cam  ",
                CONF_EXTRA_CAMERA_3: "   ",
                CONF_EXTRA_CAMERA_3_LABEL: 123,
            },
        }
    )
    nested_fields = _field_map(nested_schema)
    assert _suggested_value(nested_fields[FORM_PRIMARY_CAMERA][0]) == "camera.top"
    assert _suggested_value(nested_fields[CONF_TENT_CAMERA_LABEL][0]) == "Main Cam"
    nested_extra = _section_obj(nested_schema, SECTION_ADDITIONAL_CAMERAS)
    assert nested_extra.options == {"collapsed": False}
    nested_extra_fields = _field_map(nested_extra.schema)
    assert _suggested_value(nested_extra_fields[CONF_EXTRA_CAMERA_2][0]) == "image.side"
    assert _suggested_value(nested_extra_fields[CONF_EXTRA_CAMERA_2_LABEL][0]) == "Side Cam"
    assert _suggested_value(nested_extra_fields[CONF_EXTRA_CAMERA_3][0]) is None
    assert _suggested_value(nested_extra_fields[CONF_EXTRA_CAMERA_3_LABEL][0]) is None

    # Nested section containing only blank or non-string entries remains collapsed.
    blank_nested = build_options_camera_schema(
        {
            FORM_PRIMARY_CAMERA: None,
            CONF_TENT_CAMERA_LABEL: "   ",
            SECTION_ADDITIONAL_CAMERAS: {
                CONF_EXTRA_CAMERA_2: "   ",
                CONF_EXTRA_CAMERA_2_LABEL: None,
                CONF_EXTRA_CAMERA_3: 99,
                CONF_EXTRA_CAMERA_4: True,
                CONF_EXTRA_CAMERA_4_LABEL: ["label"],
            },
        }
    )
    assert _suggested_value(_field_map(blank_nested)[FORM_PRIMARY_CAMERA][0]) is None
    assert _suggested_value(_field_map(blank_nested)[CONF_TENT_CAMERA_LABEL][0]) is None
    assert _section_obj(blank_nested, SECTION_ADDITIONAL_CAMERAS).options == {"collapsed": True}

    # Extra label alone (without camera entity yet) still expands so user input stays visible.
    label_only_nested = build_options_camera_schema(
        {SECTION_ADDITIONAL_CAMERAS: {CONF_EXTRA_CAMERA_2_LABEL: "Canopy Draft"}}
    )
    label_only_extra = _section_obj(label_only_nested, SECTION_ADDITIONAL_CAMERAS)
    assert label_only_extra.options == {"collapsed": False}
    assert (
        _suggested_value(_field_map(label_only_extra.schema)[CONF_EXTRA_CAMERA_2_LABEL][0])
        == "Canopy Draft"
    )

    # Flat form draft (without SECTION_ADDITIONAL_CAMERAS key) preserves typed fields.
    flat_primary = build_options_camera_schema(
        {
            FORM_PRIMARY_CAMERA: "camera.flat_main",
            CONF_TENT_CAMERA_LABEL: "Flat Label",
            CONF_CAMERA_SNAPSHOTS_PER_DAY: "2",
        }
    )
    flat_primary_fields = _field_map(flat_primary)
    assert _suggested_value(flat_primary_fields[FORM_PRIMARY_CAMERA][0]) == "camera.flat_main"
    assert _suggested_value(flat_primary_fields[CONF_TENT_CAMERA_LABEL][0]) == "Flat Label"
    assert _default_value(flat_primary_fields[CONF_CAMERA_SNAPSHOTS_PER_DAY][0]) == "2"
    assert _section_obj(flat_primary, SECTION_ADDITIONAL_CAMERAS).options == {"collapsed": True}

    flat_with_extra = build_options_camera_schema(
        {
            FORM_PRIMARY_CAMERA: "camera.flat_main",
            CONF_EXTRA_CAMERA_2: "image.flat_extra",
        }
    )
    flat_extra_sec = _section_obj(flat_with_extra, SECTION_ADDITIONAL_CAMERAS)
    assert flat_extra_sec.options == {"collapsed": False}
    assert (
        _suggested_value(_field_map(flat_extra_sec.schema)[CONF_EXTRA_CAMERA_2][0])
        == "image.flat_extra"
    )
