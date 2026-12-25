"""Unit tests for the Setup Advisor hardware capability matrix builder."""

from __future__ import annotations

from types import MappingProxyType
from typing import Any

import pytest
from homeassistant.components.fan import FanEntityFeature
from homeassistant.components.sensor import SensorDeviceClass
from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.advisors.capabilities import (
    TIER_NONE,
    TIER_ON_OFF,
    TIER_PASSIVE,
    TIER_STEPPED,
    TIER_VARIABLE,
)
from custom_components.kraut_control.advisors.setup.matrix import (
    _best_tier,
    _climate_supports_mode,
    _has_shading_covers,
    _resolve_subsystem_importance,
    build_capability_matrix,
    subentries_of,
)
from custom_components.kraut_control.advisors.setup.models import (
    IMPORTANCE_CORE,
    IMPORTANCE_HIGH,
    IMPORTANCE_NOT_NEEDED,
    IMPORTANCE_OPTIONAL,
    IMPORTANCE_SITUATIONAL,
    DetailSpec,
)
from custom_components.kraut_control.bindings import DeviceBinding, TentBindingsResolution
from custom_components.kraut_control.const import (
    CONF_BINDING_CONTROL_ENTITY,
    CONF_BINDING_POWER_SENSOR,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CO2_SENSOR,
    CONF_EC_SENSOR,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PH_SENSOR,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_PUMP_POWER_SENSOR,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHADING_COVERS,
    CONF_TENT_CAMERAS,
    CONF_TENT_DOOR_SENSOR,
    CONF_ZONE_NAME,
    IRRIGATION_MODE_INTERVAL,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    SUBENTRY_TYPE_DEVICE_BINDING,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine.models import ActuatorRole, GrowthPhase

from ._helpers import make_growbox_entry


def _lung_subentry_dict(
    data: dict[str, Any],
    *,
    title: str = "Lung Room",
    unique_id: str = "lung_room:main",
) -> dict[str, Any]:
    return {
        "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
        "title": title,
        "unique_id": unique_id,
        "data": MappingProxyType(
            {
                CONF_ROOM_NAME: title,
                CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
                CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
                **data,
            }
        ),
    }


def _irr_subentry_dict(
    name: str,
    *,
    actuator: str | None = "switch.pump",
    mode: Any = IRRIGATION_MODE_INTERVAL,
    extra: dict[str, Any] | None = None,
) -> dict[str, Any]:
    payload: dict[str, Any] = {CONF_ZONE_NAME: name}
    if actuator is not None:
        payload[CONF_IRRIGATION_ACTUATOR] = actuator
    if mode is not None:
        payload[CONF_IRRIGATION_MODE] = mode
    if extra:
        payload.update(extra)
    return {
        "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
        "title": name,
        "unique_id": f"irr:{name.lower().replace(' ', '_')}",
        "data": MappingProxyType(payload),
    }


def test_best_tier_ranking_and_unknown_fallback() -> None:
    """Verify tier ranking order, iterable inputs, and safe fallback on unknown tier strings."""
    assert _best_tier(()) == TIER_NONE
    assert _best_tier(["invalid_tier"]) == TIER_NONE
    assert _best_tier(["invalid_tier", TIER_NONE]) == TIER_NONE
    assert _best_tier((TIER_NONE, TIER_PASSIVE)) == TIER_PASSIVE
    assert _best_tier(t for t in (TIER_PASSIVE, TIER_ON_OFF, TIER_NONE)) == TIER_ON_OFF
    assert _best_tier((TIER_ON_OFF, TIER_STEPPED, TIER_PASSIVE)) == TIER_STEPPED
    assert _best_tier((TIER_STEPPED, TIER_VARIABLE, "unknown")) == TIER_VARIABLE


def test_subentries_of_filters_by_type_preserving_order() -> None:
    """Verify subentries_of returns only matching subentries in registration order."""
    entry = make_growbox_entry(
        name="Multi Sub Tent",
        subentries_data=[
            _lung_subentry_dict({}),
            _irr_subentry_dict("Zone A"),
            {
                "subentry_type": SUBENTRY_TYPE_DEVICE_BINDING,
                "title": "Binding",
                "unique_id": "bind:light",
                "data": MappingProxyType({CONF_BINDING_CONTROL_ENTITY: "light.led"}),
            },
            _irr_subentry_dict("Zone B"),
        ],
    )
    irr = subentries_of(entry, SUBENTRY_TYPE_IRRIGATION_ZONE)
    assert [sub.title for sub in irr] == ["Zone A", "Zone B"]
    assert len(subentries_of(entry, SUBENTRY_TYPE_LUNG_ROOM)) == 1
    assert subentries_of(entry, "nonexistent_type") == []


@pytest.mark.parametrize(
    ("raw_shades", "expected"),
    [
        (None, False),
        ("cover.bare_string", False),
        ("", False),
        (123, False),
        ({"entity_id": "cover.dict"}, False),
        ([], False),
        (["   ", None, 42], False),
        (["  ", "cover.south_window"], True),
        (("cover.west_blind",), True),
    ],
)
def test_shading_covers_validation_and_bare_string_guard(
    hass: HomeAssistant,
    raw_shades: Any,
    expected: bool,
) -> None:
    """Reject bare strings and malformed shading values while accepting valid cover sequences."""
    sub = ConfigSubentry(
        subentry_id="lr_1",
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Room",
        unique_id="room",
        data=MappingProxyType({CONF_SHADING_COVERS: raw_shades}),
    )
    assert _has_shading_covers(None) is False
    assert _has_shading_covers(sub) is expected

    entry = make_growbox_entry(
        name="Shade Tent",
        subentries_data=[_lung_subentry_dict({CONF_SHADING_COVERS: raw_shades})],
    )
    caps = {c.key: c for c in build_capability_matrix(hass, entry)}
    if expected:
        assert caps["cooling"].tier == TIER_ON_OFF
        assert caps["cooling"].details == (DetailSpec("shading_covers"),)
        assert caps["lung_room"].tier == TIER_ON_OFF
    else:
        assert caps["cooling"].tier == TIER_NONE
        assert caps["cooling"].details == ()
        assert caps["lung_room"].tier == TIER_PASSIVE


def test_room_climate_domain_gating_and_case_insensitive_modes(hass: HomeAssistant) -> None:
    """Ignore non-climate room entities and inspect hvac_modes case-insensitively."""
    assert _climate_supports_mode(hass, None, "cool") is False
    assert _climate_supports_mode(hass, "   ", "heat") is False

    # Missing entity defaults to assuming mode support until live/registry metadata exists.
    assert _climate_supports_mode(hass, "climate.unregistered", "COOL") is True

    # Heat-only TRV advertising auto schedule mode must NOT count as cooling.
    hass.states.async_set("climate.trv_auto", "heat", {"hvac_modes": ["off", "heat", "auto"]})
    assert _climate_supports_mode(hass, "climate.trv_auto", "HEAT") is True
    assert _climate_supports_mode(hass, "climate.trv_auto", " Cool ") is False

    # Dual-mode heat_cool supports both heat and cool.
    hass.states.async_set("climate.mini_split", "heat_cool", {"hvac_modes": ["off", "heat_cool"]})
    assert _climate_supports_mode(hass, " Climate.Mini_Split ", "heat") is True
    assert _climate_supports_mode(hass, " Climate.Mini_Split ", "cool") is True

    # Dry-only unit supports neither heating nor cooling.
    hass.states.async_set("climate.dry_unit", "dry", {"hvac_modes": ["off", "dry"]})
    assert _climate_supports_mode(hass, "climate.dry_unit", "heat") is False
    assert _climate_supports_mode(hass, "climate.dry_unit", "cool") is False

    # Registry fallback when entity is unavailable on cold boot.
    ent_reg = er.async_get(hass)
    ent_reg.async_get_or_create(
        "climate",
        "test",
        "cool_only_uid",
        suggested_object_id="cool_only_ac",
        capabilities={"hvac_modes": ["off", "cool"]},
    )
    hass.states.async_set("climate.cool_only_ac", "unavailable", {})
    assert _climate_supports_mode(hass, "Climate.Cool_Only_AC", "COOL") is True
    assert _climate_supports_mode(hass, "Climate.Cool_Only_AC", "HEAT") is False

    # Legacy non-climate CONF_ROOM_CLIMATE is ignored across heating, cooling, and lung_room.
    legacy_entry = make_growbox_entry(
        name="Legacy Room Sw",
        subentries_data=[_lung_subentry_dict({CONF_ROOM_CLIMATE: "switch.legacy_room_sw"})],
    )
    legacy_caps = {c.key: c for c in build_capability_matrix(hass, legacy_entry)}
    assert legacy_caps["heating"].tier == TIER_NONE
    assert legacy_caps["cooling"].tier == TIER_NONE
    assert legacy_caps["lung_room"].tier == TIER_PASSIVE

    # Mixed-case climate entity in lung room routes cleanly to cooling only when cool-only.
    ac_entry = make_growbox_entry(
        name="Mixed Case AC",
        subentries_data=[_lung_subentry_dict({CONF_ROOM_CLIMATE: " Climate.Cool_Only_AC "})],
    )
    ac_caps = {c.key: c for c in build_capability_matrix(hass, ac_entry)}
    assert ac_caps["cooling"].tier == TIER_VARIABLE
    assert ac_caps["cooling"].details == (DetailSpec("room_ac"),)
    assert ac_caps["heating"].tier == TIER_NONE
    assert ac_caps["lung_room"].tier == TIER_VARIABLE


@pytest.mark.parametrize(
    ("raw_carbon", "expect_akf"),
    [
        (True, True),
        (False, False),
        (None, True),
        ("false", True),
        (0, True),
    ],
)
def test_exhaust_carbon_filter_bool_handling(
    hass: HomeAssistant,
    raw_carbon: Any,
    expect_akf: bool,
) -> None:
    """Handle explicit bools and fail-safe to default on missing or non-bool carbon filter flags."""
    entry = make_growbox_entry(
        name="AKF Tent",
        exhaust_fan="switch.exh",
        extra_data={CONF_CARBON_FILTER_INSTALLED: raw_carbon},
    )
    caps = {c.key: c for c in build_capability_matrix(hass, entry)}
    detail_keys = [d.key for d in caps["exhaust"].details]
    assert ("akf_cap" in detail_keys) is expect_akf

    # Without an exhaust fan, akf_cap is never emitted even if carbon_filter_installed is True.
    no_exh = make_growbox_entry(name="No Exh", carbon_filter_installed=True)
    no_exh_caps = {c.key: c for c in build_capability_matrix(hass, no_exh)}
    assert no_exh_caps["exhaust"].tier == TIER_NONE
    assert no_exh_caps["exhaust"].details == ()


def test_light_and_exhaust_details_and_stored_binding_fallbacks(hass: HomeAssistant) -> None:
    """Verify light/exhaust details both from resolved bindings and stored-binding fallback."""
    hass.states.async_set("light.dim_bar", "on", {"supported_color_modes": ["brightness"]})
    hass.states.async_set("number.uis_exh", "5", {"min": 0, "max": 10, "step": 1})

    entry = make_growbox_entry(
        name="Aux Tent",
        grow_light="light.dim_bar",
        grow_light_mode_select="select.light_mode",
        grow_light_power_switch="switch.light_relay",
        exhaust_fan="number.uis_exh",
        exhaust_mode_select="select.exh_mode",
        exhaust_power_switch="switch.exh_relay",
        carbon_filter_installed=True,
        options={CONF_PPFD_SENSOR: "sensor.ppfd_canopy"},
    )

    # 1) Normal binding resolution path
    caps = {c.key: c for c in build_capability_matrix(hass, entry)}
    assert caps["light"].tier == TIER_VARIABLE
    assert [d.key for d in caps["light"].details] == [
        "zero_watt_relay",
        "ppfd_sensor",
        "controller_guard",
    ]
    assert caps["exhaust"].tier == TIER_STEPPED
    assert [d.key for d in caps["exhaust"].details] == [
        "akf_cap",
        "controller_guard",
        "zero_watt_relay",
    ]

    # 2) Empty pre-built binding_resolution falls back cleanly to stored device_bindings
    caps_fallback = {
        c.key: c
        for c in build_capability_matrix(
            hass,
            entry,
            binding_resolution=TentBindingsResolution(bindings=()),
        )
    }
    assert caps_fallback["light"] == caps["light"]
    assert caps_fallback["exhaust"] == caps["exhaust"]

    # 3) Partial resolution (control present, aux slots None) merges stored aux slots
    partial_res = TentBindingsResolution(
        bindings=(
            DeviceBinding(role=ActuatorRole.GROW_LIGHT, control="light.dim_bar"),
            DeviceBinding(role=ActuatorRole.EXHAUST_FAN, control="number.uis_exh"),
        )
    )
    caps_partial = {
        c.key: c for c in build_capability_matrix(hass, entry, binding_resolution=partial_res)
    }
    assert caps_partial["light"] == caps["light"]
    assert caps_partial["exhaust"] == caps["exhaust"]

    # 4) PPFD sensor without a configured grow light keeps TIER_NONE while listing ppfd_sensor
    ppfd_only = make_growbox_entry(
        name="PPFD Only",
        options={CONF_PPFD_SENSOR: "sensor.ppfd"},
    )
    ppfd_caps = {c.key: c for c in build_capability_matrix(hass, ppfd_only)}
    assert ppfd_caps["light"].tier == TIER_NONE
    assert ppfd_caps["light"].details == (DetailSpec("ppfd_sensor"),)


def test_circulation_multi_fan_aggregation_and_aux_details(hass: HomeAssistant) -> None:
    """Aggregate best tier across multiple circulation fans and report relay/guard details."""
    hass.states.async_set(
        "fan.stepped_c", "on", {"supported_features": FanEntityFeature.PRESET_MODE}
    )
    hass.states.async_set("fan.var_c", "on", {"supported_features": FanEntityFeature.SET_SPEED})

    entry_multi = make_growbox_entry(
        name="Multi Fan Tent",
        circulation_fans=("switch.clip_fan", "fan.stepped_c", "fan.var_c"),
    )
    caps_multi = {c.key: c for c in build_capability_matrix(hass, entry_multi)}
    assert caps_multi["circulation"].tier == TIER_VARIABLE
    assert caps_multi["circulation"].details == (DetailSpec("fans_count", params=(("count", 3),)),)

    # Single resolved physical fan with both mode_select and power_switch reports guard + relay.
    res_aux = TentBindingsResolution(
        bindings=(
            DeviceBinding(
                role=ActuatorRole.CIRCULATION_FAN,
                control="fan.stepped_c",
                mode_select="select.circ_mode",
                power_switch="switch.circ_relay",
            ),
        )
    )
    caps_aux = {
        c.key: c
        for c in build_capability_matrix(
            hass,
            make_growbox_entry(name="Single Guarded Fan"),
            binding_resolution=res_aux,
        )
    }
    assert caps_aux["circulation"].tier == TIER_STEPPED
    assert [d.key for d in caps_aux["circulation"].details] == [
        "fans_count_one",
        "controller_guard",
        "zero_watt_relay",
    ]


def test_location_details_and_tier_aggregation_across_climate_appliances(
    hass: HomeAssistant,
) -> None:
    """Verify tent-only, room-only, both, and combined cooling/lung-room tier aggregation."""
    hass.states.async_set("climate.dual_room", "heat_cool", {"hvac_modes": ["off", "heat_cool"]})

    # Tent-only appliances
    tent_only = make_growbox_entry(
        name="Tent Only",
        dehumidifier="switch.tent_dehum",
        humidifier="humidifier.tent_hum",
        heater="switch.tent_heat",
        cooler="switch.tent_cool",
    )
    c_tent = {c.key: c for c in build_capability_matrix(hass, tent_only)}
    assert c_tent["dehumidification"].tier == TIER_ON_OFF
    assert c_tent["dehumidification"].details == (DetailSpec("location_tent"),)
    assert c_tent["humidification"].tier == TIER_VARIABLE
    assert c_tent["humidification"].details == (DetailSpec("location_tent"),)
    assert c_tent["heating"].tier == TIER_ON_OFF
    assert c_tent["heating"].details == (DetailSpec("location_tent"),)
    assert c_tent["cooling"].tier == TIER_ON_OFF
    assert c_tent["cooling"].details == (DetailSpec("tent_ac"),)

    # Room-only appliances (plus ventilation link)
    room_only = make_growbox_entry(
        name="Room Only",
        subentries_data=[
            _lung_subentry_dict(
                {
                    CONF_ROOM_DEHUMIDIFIER: "humidifier.room_dehum",
                    CONF_ROOM_HUMIDIFIER: "switch.room_hum",
                    CONF_ROOM_CLIMATE: "climate.dual_room",
                    CONF_ROOM_VENTILATION_ENTITY: "select.room_kwl",
                }
            )
        ],
    )
    c_room = {c.key: c for c in build_capability_matrix(hass, room_only)}
    assert c_room["dehumidification"].tier == TIER_VARIABLE
    assert c_room["dehumidification"].details == (DetailSpec("location_room"),)
    assert c_room["humidification"].tier == TIER_ON_OFF
    assert c_room["humidification"].details == (DetailSpec("location_room"),)
    assert c_room["heating"].tier == TIER_VARIABLE
    assert c_room["heating"].details == (DetailSpec("location_room"),)
    assert c_room["cooling"].tier == TIER_VARIABLE
    assert c_room["cooling"].details == (DetailSpec("room_ac"),)
    assert c_room["lung_room"].tier == TIER_VARIABLE
    assert c_room["lung_room"].details == (DetailSpec("kwl_linked"),)

    # Both tent and room appliances + shading covers -> best tier & combined details
    both = make_growbox_entry(
        name="Both Tent And Room",
        dehumidifier="switch.tent_dehum",
        humidifier="switch.tent_hum",
        heater="switch.tent_heat",
        cooler="switch.tent_cool",
        subentries_data=[
            _lung_subentry_dict(
                {
                    CONF_ROOM_DEHUMIDIFIER: "humidifier.room_dehum",
                    CONF_ROOM_HUMIDIFIER: "humidifier.room_hum",
                    CONF_ROOM_CLIMATE: "climate.dual_room",
                    CONF_ROOM_EXTRACT_FAN: "switch.room_extract",
                    CONF_SHADING_COVERS: ["cover.window_1"],
                }
            )
        ],
    )
    c_both = {c.key: c for c in build_capability_matrix(hass, both)}
    assert c_both["dehumidification"].tier == TIER_VARIABLE
    assert c_both["dehumidification"].details == (DetailSpec("location_both"),)
    assert c_both["humidification"].tier == TIER_VARIABLE
    assert c_both["humidification"].details == (DetailSpec("location_both"),)
    assert c_both["heating"].tier == TIER_VARIABLE
    assert c_both["heating"].details == (DetailSpec("location_both"),)
    assert c_both["cooling"].tier == TIER_VARIABLE
    assert [d.key for d in c_both["cooling"].details] == ["tent_ac", "room_ac", "shading_covers"]
    assert c_both["lung_room"].details == (DetailSpec("kwl_linked"),)


def test_irrigation_multi_zone_aggregation_and_mode_normalization(hass: HomeAssistant) -> None:
    """Aggregate VWC autopilot tier, EC/pH presence, and singular/plural details across zones."""
    # Single zone with padded mixed-case VWC mode and pH sensor only (no EC sensor)
    single_ph = make_growbox_entry(
        name="Single pH Zone",
        subentries_data=[
            _irr_subentry_dict(
                "Pot 1",
                mode=f"  {IRRIGATION_MODE_MOISTURE_AUTOPILOT.upper()}  ",
                extra={CONF_PH_SENSOR: "sensor.zone_ph"},
            )
        ],
    )
    c_single = {c.key: c for c in build_capability_matrix(hass, single_ph)}
    assert c_single["irrigation"].tier == TIER_VARIABLE
    assert c_single["irrigation"].details == (
        DetailSpec(
            "irrigation_summary_ec_ph_one",
            params=(),
            nested_keys=(("mode", "irrigation_mode_vwc"),),
        ),
    )

    # Multi-zone: mixed interval + malformed mode + VWC autopilot + EC sensor + blank actuator
    multi_mixed = make_growbox_entry(
        name="Multi Mixed Zones",
        subentries_data=[
            _irr_subentry_dict("Z1", actuator="switch.v1", mode=IRRIGATION_MODE_INTERVAL),
            _irr_subentry_dict(
                "Z2",
                actuator="   ",
                mode=123,
                extra={CONF_EC_SENSOR: "sensor.ec_z2"},
            ),
            _irr_subentry_dict(
                "Z3",
                actuator="valve.v3",
                mode=IRRIGATION_MODE_MOISTURE_AUTOPILOT,
            ),
        ],
    )
    c_multi = {c.key: c for c in build_capability_matrix(hass, multi_mixed)}
    assert c_multi["irrigation"].tier == TIER_VARIABLE
    assert c_multi["irrigation"].details == (
        DetailSpec(
            "irrigation_summary_ec_ph",
            params=(("count", 3),),
            nested_keys=(("mode", "irrigation_mode_vwc"),),
        ),
    )

    # Multi-zone schedule-only without EC/pH -> TIER_ON_OFF
    multi_sched = make_growbox_entry(
        name="Multi Schedule",
        subentries_data=[
            _irr_subentry_dict("S1", mode=IRRIGATION_MODE_INTERVAL),
            _irr_subentry_dict("S2", mode=None),
        ],
    )
    c_sched = {c.key: c for c in build_capability_matrix(hass, multi_sched)}
    assert c_sched["irrigation"].tier == TIER_ON_OFF
    assert c_sched["irrigation"].details == (
        DetailSpec(
            "irrigation_summary",
            params=(("count", 2),),
            nested_keys=(("mode", "irrigation_mode_schedule"),),
        ),
    )


def test_safety_sensors_outdoor_variants_and_camera_availability(hass: HomeAssistant) -> None:
    """Verify default fallback, outdoor combinations, and camera present-but-unavailable checks."""
    # Empty options -> default_canopy fallback
    bare = make_growbox_entry(name="Bare Tent")
    c_bare = {c.key: c for c in build_capability_matrix(hass, bare)}
    assert c_bare["safety_sensors"].tier == TIER_PASSIVE
    assert c_bare["safety_sensors"].details == (DetailSpec("default_canopy"),)

    # Dedicated outdoor humidity sensor alone -> outdoor_single_sensor
    hum_only = make_growbox_entry(
        name="Outdoor RH Only",
        options={CONF_OUTDOOR_HUMIDITY_SENSOR: "sensor.out_rh"},
    )
    c_hum_only = {c.key: c for c in build_capability_matrix(hass, hum_only)}
    assert c_hum_only["safety_sensors"].details == (DetailSpec("outdoor_single_sensor"),)

    # Mixed-case single temperature sensor.* without humidity -> outdoor_single_sensor
    mixed_sensor = make_growbox_entry(
        name="Outdoor Temp Mixed Case",
        options={CONF_OUTDOOR_WEATHER_ENTITY: "Sensor.Balcony_Temp"},
    )
    c_mixed = {c.key: c for c in build_capability_matrix(hass, mixed_sensor)}
    assert c_mixed["safety_sensors"].details == (DetailSpec("outdoor_single_sensor"),)

    # Paired sensor.* + outdoor humidity -> full outdoor
    paired_outdoor = make_growbox_entry(
        name="Outdoor Paired",
        options={
            CONF_OUTDOOR_WEATHER_ENTITY: "Sensor.Balcony_Temp",
            CONF_OUTDOOR_HUMIDITY_SENSOR: "sensor.balcony_rh",
        },
    )
    c_paired = {c.key: c for c in build_capability_matrix(hass, paired_outdoor)}
    assert c_paired["safety_sensors"].details == (DetailSpec("outdoor"),)

    # Single camera NOT in hass.states (cold boot) -> present_but_unavailable is False -> "camera"
    cam_cold = make_growbox_entry(
        name="Cold Cam",
        options={CONF_TENT_CAMERAS: [{"entity_id": "camera.unregistered_cam"}]},
    )
    c_cam_cold = {c.key: c for c in build_capability_matrix(hass, cam_cold)}
    assert c_cam_cold["safety_sensors"].details == (DetailSpec("camera"),)

    # Single camera reporting unknown -> camera_unavailable
    hass.states.async_set("camera.unknown_cam", "unknown")
    cam_unk = make_growbox_entry(
        name="Unknown Cam",
        options={CONF_TENT_CAMERAS: [{"entity_id": "camera.unknown_cam"}]},
    )
    c_cam_unk = {c.key: c for c in build_capability_matrix(hass, cam_unk)}
    assert c_cam_unk["safety_sensors"].details == (DetailSpec("camera_unavailable"),)

    # Multi-camera: 1 unavailable, 1 unknown, 1 absent -> count=3, unavailable=2
    hass.states.async_set("camera.cam_a", "unavailable")
    hass.states.async_set("image.cam_b", "unknown")
    multi_cam = make_growbox_entry(
        name="Multi Cam",
        options={
            CONF_TENT_CAMERAS: [
                {"entity_id": "camera.cam_a"},
                {"entity_id": "image.cam_b"},
                {"entity_id": "camera.cam_absent"},
            ]
        },
    )
    c_multi_cam = {c.key: c for c in build_capability_matrix(hass, multi_cam)}
    assert c_multi_cam["safety_sensors"].details == (
        DetailSpec("cameras_count_unavailable", params=(("count", 3), ("unavailable", 2))),
    )

    # Multi-camera all healthy -> cameras_count
    hass.states.async_set("camera.cam_a", "idle")
    hass.states.async_set("image.cam_b", "2026-06-15T12:00:00+00:00")
    c_multi_ok = {c.key: c for c in build_capability_matrix(hass, multi_cam)}
    assert c_multi_ok["safety_sensors"].details == (
        DetailSpec("cameras_count", params=(("count", 3),)),
    )

    # All safety + aux sensors together keep canonical detail order
    full_sec = make_growbox_entry(
        name="Full Safety",
        options={
            CONF_LEAK_SENSOR: "binary_sensor.leak",
            CONF_TENT_DOOR_SENSOR: "binary_sensor.door",
            CONF_IR_LEAF_TEMP_SENSOR: "sensor.ir_leaf",
            CONF_POWER_SENSOR: "sensor.box_w",
            CONF_CO2_SENSOR: "sensor.co2",
            CONF_OUTDOOR_WEATHER_ENTITY: "weather.home",
            CONF_TENT_CAMERAS: [{"entity_id": "camera.cam_a"}],
        },
    )
    c_full = {c.key: c for c in build_capability_matrix(hass, full_sec)}
    assert [d.key for d in c_full["safety_sensors"].details] == [
        "leak_p0",
        "door_guard",
        "ir_leaf",
        "power_kwh",
        "co2",
        "outdoor",
        "camera",
    ]


def test_power_kwh_detection_via_subentries_and_relay_auto_discovery(
    hass: HomeAssistant,
) -> None:
    """Detect power_kwh from device_binding subentries, pump power, and relay sibling discovery."""
    # 1) Device-binding subentry power sensor
    bind_sub_entry = make_growbox_entry(
        name="Binding Sub Power",
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_DEVICE_BINDING,
                "title": "Exhaust Binding",
                "unique_id": "bind:exh",
                "data": MappingProxyType(
                    {
                        CONF_BINDING_CONTROL_ENTITY: "fan.exh",
                        CONF_BINDING_POWER_SENSOR: "sensor.exh_watts",
                    }
                ),
            }
        ],
    )
    c_bind = {c.key: c for c in build_capability_matrix(hass, bind_sub_entry)}
    assert c_bind["safety_sensors"].details == (DetailSpec("power_kwh"),)

    # 2) Irrigation zone explicit pump power sensor
    pump_entry = make_growbox_entry(
        name="Pump Sub Power",
        subentries_data=[_irr_subentry_dict("Z1", extra={CONF_PUMP_POWER_SENSOR: "sensor.pump_w"})],
    )
    c_pump = {c.key: c for c in build_capability_matrix(hass, pump_entry)}
    assert c_pump["safety_sensors"].details == (DetailSpec("power_kwh"),)

    # 3) Auto-discovered device power sensor on an exhaust power_switch relay, even when a
    #    pre-built binding_resolution leaves power_sensor=None.
    plug_entry = MockConfigEntry(domain="shelly", title="Shelly")
    plug_entry.add_to_hass(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)
    dev = dev_reg.async_get_or_create(
        config_entry_id=plug_entry.entry_id,
        identifiers={("shelly", "exh_relay_plug")},
        name="Exhaust Relay Plug",
    )
    ent_reg.async_get_or_create(
        "switch",
        "shelly",
        "exh_relay_sw",
        suggested_object_id="exh_relay_plug",
        device_id=dev.id,
    )
    ent_reg.async_get_or_create(
        "sensor",
        "shelly",
        "exh_relay_w",
        suggested_object_id="exh_relay_plug_power",
        device_id=dev.id,
        original_device_class=SensorDeviceClass.POWER,
    )

    relay_tent = make_growbox_entry(
        name="Relay Discovery Tent",
        exhaust_fan="number.exh_spd",
        exhaust_power_switch="switch.exh_relay_plug",
    )
    synthetic_res = TentBindingsResolution(
        bindings=(
            DeviceBinding(
                role=ActuatorRole.EXHAUST_FAN,
                control="number.exh_spd",
                power_switch="switch.exh_relay_plug",
                power_sensor=None,
            ),
        )
    )
    c_relay = {
        c.key: c
        for c in build_capability_matrix(hass, relay_tent, binding_resolution=synthetic_res)
    }
    assert c_relay["safety_sensors"].details == (DetailSpec("power_kwh"),)


@pytest.mark.parametrize(
    "phase",
    [
        None,
        GrowthPhase.SEEDLING,
        GrowthPhase.EARLY_VEG,
        GrowthPhase.LATE_VEG,
        GrowthPhase.STRETCH,
        GrowthPhase.EARLY_FLOWER,
        GrowthPhase.LATE_FLOWER,
    ],
)
def test_growing_phase_importance_and_deterministic_ordering(
    hass: HomeAssistant,
    phase: GrowthPhase | None,
) -> None:
    """Verify exact subsystem order and importance tiers across all active growing phases."""
    entry = make_growbox_entry(name="Growing Tent")
    items = build_capability_matrix(hass, entry, active_phase=phase)
    assert [(item.key, item.importance) for item in items] == [
        ("light", IMPORTANCE_CORE),
        ("exhaust", IMPORTANCE_CORE),
        ("circulation", IMPORTANCE_CORE),
        ("safety_sensors", IMPORTANCE_CORE),
        ("lung_room", IMPORTANCE_HIGH),
        ("dehumidification", IMPORTANCE_HIGH),
        ("humidification", IMPORTANCE_SITUATIONAL),
        ("heating", IMPORTANCE_SITUATIONAL),
        ("cooling", IMPORTANCE_SITUATIONAL),
        ("irrigation", IMPORTANCE_OPTIONAL),
    ]
    assert _resolve_subsystem_importance("unknown_subsystem", active_phase=phase) == (
        IMPORTANCE_OPTIONAL
    )


@pytest.mark.parametrize("phase", [GrowthPhase.DRYING, GrowthPhase.CURING])
def test_post_harvest_phase_demotes_light_and_irrigation(
    hass: HomeAssistant,
    phase: GrowthPhase,
) -> None:
    """Demote light and irrigation to not_needed at the bottom during drying and curing."""
    entry = make_growbox_entry(name="Post Harvest Tent")
    items = build_capability_matrix(hass, entry, active_phase=phase)
    assert [(item.key, item.importance) for item in items] == [
        ("exhaust", IMPORTANCE_CORE),
        ("circulation", IMPORTANCE_CORE),
        ("safety_sensors", IMPORTANCE_CORE),
        ("lung_room", IMPORTANCE_HIGH),
        ("dehumidification", IMPORTANCE_HIGH),
        ("humidification", IMPORTANCE_SITUATIONAL),
        ("heating", IMPORTANCE_SITUATIONAL),
        ("cooling", IMPORTANCE_SITUATIONAL),
        ("light", IMPORTANCE_NOT_NEEDED),
        ("irrigation", IMPORTANCE_NOT_NEEDED),
    ]
