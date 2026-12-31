"""Dedicated unit tests for KrautControl capability-gated CONFIG number entities."""

from __future__ import annotations

import math
from collections.abc import Iterable, Mapping
from types import MappingProxyType, SimpleNamespace
from typing import Any, cast
from unittest.mock import AsyncMock

import pytest
from homeassistant.components.fan import FanEntityFeature
from homeassistant.components.number import NumberDeviceClass, NumberMode
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import (
    PERCENTAGE,
    EntityCategory,
    UnitOfPressure,
    UnitOfTemperature,
    UnitOfTime,
)
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers.entity import Entity

from custom_components.kraut_control import number as kc_number
from custom_components.kraut_control.advisors.capabilities import (
    has_dimmable_grow_light,
    has_variable_circulation_fan,
    has_variable_exhaust_fan,
)
from custom_components.kraut_control.const import (
    CONF_DEVICE_BINDINGS,
    CONF_MAX_ROOM_RH_PCT,
    CONF_MIN_ROOM_TEMP_C,
    CONF_ROOM_NAME,
    CONF_ROOM_VENTILATION_ENTITY,
    DOMAIN,
    OPT_DAY_TEMP_OFFSET_C,
    OPT_MIN_EXHAUST_PCT,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator import KrautControlCoordinator
from custom_components.kraut_control.entity import always_supported
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.models import KrautControlConfigEntry
from custom_components.kraut_control.number import (
    _CATALOG_UNIT_TO_HA,
    LUNG_ROOM_NUMBER_DESCRIPTIONS,
    NUMBER_DESCRIPTIONS,
    PARALLEL_UPDATES,
    KrautControlConfigNumber,
    KrautControlNumberDescription,
    _clamp_to_bounds,
    _has_lung_room_ventilation,
    _validate_and_clamp_number,
    async_setup_entry,
)
from custom_components.kraut_control.settings_catalog import (
    SETTING_DEFINITIONS_BY_KEY,
    TUNING_BOUNDS,
    get_numeric_bounds,
    get_setting_spec,
)


def _desc_by_key(
    descriptions: tuple[KrautControlNumberDescription, ...],
    key: str,
) -> KrautControlNumberDescription:
    for desc in descriptions:
        if desc.key == key:
            return desc
    raise AssertionError(f"Description {key!r} not found")


def _make_lung_subentry(
    subentry_id: str = "sub_lung_1",
    *,
    data: Mapping[str, object] | None = None,
    title: str = "Basement Room",
) -> ConfigSubentry:
    payload: dict[str, object] = {CONF_ROOM_NAME: title}
    if data is not None:
        payload.update(data)
    return ConfigSubentry(
        data=MappingProxyType(payload),
        subentry_id=subentry_id,
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title=title,
        unique_id=f"lung_room:{subentry_id}",
    )


def _make_stub_coordinator(
    *,
    hass: HomeAssistant | None = None,
    entry_id: str = "entry_num_1",
    data: Mapping[str, object] | None = None,
    options: Mapping[str, object] | None = None,
    lung_room_subentry: ConfigSubentry | None = None,
    last_update_success: bool = True,
) -> SimpleNamespace:
    fake_hass: object = (
        hass
        if hass is not None
        else SimpleNamespace(
            config_entries=SimpleNamespace(async_get_entry=lambda _eid: None),
        )
    )
    entry = SimpleNamespace(
        entry_id=entry_id,
        title="Test Tent",
        data=dict(data or {}),
        options=dict(options or {}),
    )
    return SimpleNamespace(
        hass=fake_hass,
        entry=entry,
        lung_room_subentry=lung_room_subentry,
        last_update_success=last_update_success,
        async_update_option_value=AsyncMock(),
        async_update_lung_room_setting=AsyncMock(),
    )


def _as_coordinator(stub: SimpleNamespace) -> KrautControlCoordinator:
    return cast(KrautControlCoordinator, stub)


def test_module_exports_and_catalog_unit_mapping_immutability() -> None:
    """Verify explicit ``__all__``, ``PARALLEL_UPDATES``, and immutable unit map."""
    assert kc_number.__all__ == [
        "LUNG_ROOM_NUMBER_DESCRIPTIONS",
        "NUMBER_DESCRIPTIONS",
        "PARALLEL_UPDATES",
        "KrautControlConfigNumber",
        "KrautControlNumberDescription",
        "async_setup_entry",
    ]
    assert PARALLEL_UPDATES == 0
    assert isinstance(_CATALOG_UNIT_TO_HA, MappingProxyType)
    assert _CATALOG_UNIT_TO_HA == {
        "°C": UnitOfTemperature.CELSIUS,
        "kPa": UnitOfPressure.KPA,
        "min": UnitOfTime.MINUTES,
        "%": PERCENTAGE,
    }


def test_descriptions_preserve_catalog_parity_and_capability_identity() -> None:
    """Every number description matches catalog bounds/defaults and preserves gate identity."""
    all_descs = (*NUMBER_DESCRIPTIONS, *LUNG_ROOM_NUMBER_DESCRIPTIONS)
    assert len(NUMBER_DESCRIPTIONS) == 15
    assert len(LUNG_ROOM_NUMBER_DESCRIPTIONS) == 6

    keys = [desc.key for desc in all_descs]
    option_keys = [desc.option_key for desc in all_descs]
    assert len(set(keys)) == len(keys)
    assert len(set(option_keys)) == len(option_keys)

    for desc in all_descs:
        defn = SETTING_DEFINITIONS_BY_KEY[desc.key]
        spec = get_setting_spec(desc.key)
        min_val, max_val, step = get_numeric_bounds(desc.key)

        assert desc.translation_key == desc.key
        assert desc.option_key == spec.option_key
        assert desc.default_value == pytest.approx(float(spec.default))
        assert math.copysign(1.0, desc.default_value) == (
            -1.0 if float(spec.default) < 0.0 else 1.0
        )
        assert desc.native_min_value == pytest.approx(min_val)
        assert desc.native_max_value == pytest.approx(max_val)
        assert desc.native_step == pytest.approx(step)
        assert desc.entity_category is EntityCategory.CONFIG
        assert desc.native_unit_of_measurement == _CATALOG_UNIT_TO_HA.get(defn.unit, defn.unit)

        if desc.option_key in TUNING_BOUNDS:
            bound = TUNING_BOUNDS[desc.option_key]
            assert desc.native_min_value == pytest.approx(bound.minimum)
            assert desc.native_max_value == pytest.approx(bound.maximum)

    # entity_cleanup matches dimmable-light descriptions by function identity (is).
    dimmable_keys = {
        desc.key for desc in NUMBER_DESCRIPTIONS if desc.capability_fn is has_dimmable_grow_light
    }
    assert dimmable_keys == {"max_light_intensity", "sunrise_ramp_duration"}

    exhaust_keys = {
        desc.key for desc in NUMBER_DESCRIPTIONS if desc.capability_fn is has_variable_exhaust_fan
    }
    assert exhaust_keys == {"min_exhaust_speed", "max_exhaust_speed"}

    circulation_keys = {
        desc.key
        for desc in NUMBER_DESCRIPTIONS
        if desc.capability_fn is has_variable_circulation_fan
    }
    assert circulation_keys == {"min_circulation_speed", "max_circulation_speed"}

    vent_keys = {
        desc.key
        for desc in LUNG_ROOM_NUMBER_DESCRIPTIONS
        if desc.capability_fn is _has_lung_room_ventilation
    }
    assert vent_keys == {
        "lung_room_min_ventilation",
        "lung_room_max_ventilation",
        "lung_room_quiet_max_ventilation",
    }

    disabled_keys = {
        desc.key for desc in all_descs if desc.entity_registry_enabled_default is False
    }
    assert disabled_keys == {
        "manual_night_temp_drop",
        "day_leaf_temp_offset",
        "night_leaf_temp_offset",
        "sunrise_ramp_duration",
    }

    assert _desc_by_key(NUMBER_DESCRIPTIONS, "day_temp_offset").device_class is (
        NumberDeviceClass.TEMPERATURE_DELTA
    )
    assert _desc_by_key(NUMBER_DESCRIPTIONS, "manual_target_temp").device_class is (
        NumberDeviceClass.TEMPERATURE
    )
    assert _desc_by_key(NUMBER_DESCRIPTIONS, "manual_target_rh").device_class is (
        NumberDeviceClass.HUMIDITY
    )
    assert _desc_by_key(NUMBER_DESCRIPTIONS, "min_exhaust_speed").mode is NumberMode.SLIDER
    assert _desc_by_key(LUNG_ROOM_NUMBER_DESCRIPTIONS, "lung_room_max_rh").mode is (
        NumberMode.SLIDER
    )
    assert _desc_by_key(LUNG_ROOM_NUMBER_DESCRIPTIONS, "lung_room_min_temp").device_class is (
        NumberDeviceClass.TEMPERATURE
    )
    assert _desc_by_key(LUNG_ROOM_NUMBER_DESCRIPTIONS, "lung_room_max_temp").device_class is (
        NumberDeviceClass.TEMPERATURE
    )


def test_always_supported_default_gate() -> None:
    """Default capability gate returns True for unconditional descriptions."""
    coord = _as_coordinator(_make_stub_coordinator())
    assert always_supported(coord) is True
    custom = KrautControlNumberDescription(
        key="custom_num",
        option_key="custom_opt",
        default_value=1.0,
    )
    assert custom.capability_fn is always_supported
    assert custom.capability_fn(coord) is True


def test_clamp_to_bounds_handles_optional_bounds_and_negative_zero() -> None:
    """Clamp helper normalizes ``-0.0`` and ignores ``None`` or non-finite bounds."""
    pos_zero = _clamp_to_bounds(-0.0, min_value=-5.0, max_value=5.0)
    assert pos_zero == 0.0
    assert math.copysign(1.0, pos_zero) == 1.0

    unbounded_zero = _clamp_to_bounds(-0.0, min_value=None, max_value=None)
    assert unbounded_zero == 0.0
    assert math.copysign(1.0, unbounded_zero) == 1.0

    assert _clamp_to_bounds(-10.0, min_value=0.0, max_value=None) == 0.0
    assert _clamp_to_bounds(250.0, min_value=0.0, max_value=None) == 250.0
    assert _clamp_to_bounds(250.0, min_value=None, max_value=100.0) == 100.0
    assert _clamp_to_bounds(-250.0, min_value=None, max_value=100.0) == -250.0
    assert _clamp_to_bounds(42.0, min_value=float("nan"), max_value=float("inf")) == 42.0


@pytest.mark.parametrize(
    "bad_value",
    [
        float("nan"),
        float("inf"),
        float("-inf"),
        True,
        False,
        "25.0",
        "",
        None,
        10**400,
        object(),
    ],
)
def test_validate_and_clamp_number_rejects_non_finite_and_invalid_types(
    bad_value: object,
) -> None:
    """Non-finite floats, booleans, strings, None, and huge ints raise ServiceValidationError."""
    with pytest.raises(ServiceValidationError) as err:
        _validate_and_clamp_number(
            bad_value,
            entity_key="day_temp_offset",
            min_value=-5.0,
            max_value=5.0,
        )
    assert err.value.translation_domain == DOMAIN
    assert err.value.translation_key == "invalid_numeric_value"
    assert err.value.translation_placeholders == {"entity": "day_temp_offset"}


def test_validate_and_clamp_number_accepts_finite_values_and_clamps() -> None:
    """Finite ints/floats are returned as clamped floats with ``-0.0`` canonicalized."""
    res_int = _validate_and_clamp_number(
        3,
        entity_key="day_temp_offset",
        min_value=-5.0,
        max_value=5.0,
    )
    assert res_int == 3.0
    assert type(res_int) is float

    assert (
        _validate_and_clamp_number(
            99.0,
            entity_key="day_temp_offset",
            min_value=-5.0,
            max_value=5.0,
        )
        == 5.0
    )
    assert (
        _validate_and_clamp_number(
            -99.0,
            entity_key="day_temp_offset",
            min_value=-5.0,
            max_value=5.0,
        )
        == -5.0
    )
    neg_zero = _validate_and_clamp_number(
        -0.0,
        entity_key="day_temp_offset",
        min_value=-5.0,
        max_value=5.0,
    )
    assert neg_zero == 0.0
    assert math.copysign(1.0, neg_zero) == 1.0


@pytest.mark.parametrize(
    ("vent_raw", "expected"),
    [
        (None, False),
        ("", False),
        ("   ", False),
        (True, False),
        (123, False),
        (["fan.room_kwl"], False),
        ("fan.room_kwl", True),
        (" select.hrv_mode ", True),
        ("number.vent_speed", True),
    ],
)
def test_has_lung_room_ventilation_gate(vent_raw: object, expected: bool) -> None:
    """Lung-room ventilation gate requires an attached subentry with a non-empty entity string."""
    coord_no_sub = _as_coordinator(_make_stub_coordinator(lung_room_subentry=None))
    assert _has_lung_room_ventilation(coord_no_sub) is False

    sub_missing_key = _make_lung_subentry(data={})
    assert (
        _has_lung_room_ventilation(
            _as_coordinator(_make_stub_coordinator(lung_room_subentry=sub_missing_key))
        )
        is False
    )

    sub = _make_lung_subentry(data={CONF_ROOM_VENTILATION_ENTITY: vent_raw})
    coord = _as_coordinator(_make_stub_coordinator(lung_room_subentry=sub))
    assert _has_lung_room_ventilation(coord) is expected


@pytest.mark.parametrize(
    ("stored_raw", "expected"),
    [
        (None, 0.0),
        (2.5, 2.5),
        (-3, -3.0),
        ("1.5", 1.5),
        (" -2.0 ", -2.0),
        (-0.0, 0.0),
        ("-0.0", 0.0),
        (float("nan"), 0.0),
        (float("inf"), 0.0),
        (float("-inf"), 0.0),
        ("nan", 0.0),
        ("inf", 0.0),
        ("-inf", 0.0),
        (True, 0.0),
        (False, 0.0),
        ("not-a-number", 0.0),
        ("", 0.0),
        (10**400, 0.0),
        ([], 0.0),
        ({}, 0.0),
        (99.0, 5.0),
        (-99.0, -5.0),
        (1e308, 5.0),
    ],
)
def test_native_value_coerces_clamps_and_normalizes_stored_values(
    stored_raw: object,
    expected: float,
) -> None:
    """``native_value`` safely coerces corrupt stored values, clamps bounds, and drops ``-0.0``."""
    desc = _desc_by_key(NUMBER_DESCRIPTIONS, "day_temp_offset")
    stub = _make_stub_coordinator(options={OPT_DAY_TEMP_OFFSET_C: stored_raw})
    entity = KrautControlConfigNumber(_as_coordinator(stub), desc)

    val = entity.native_value
    assert val == pytest.approx(expected)
    assert type(val) is float
    if expected == 0.0:
        assert math.copysign(1.0, val) == 1.0


def test_native_value_reflects_live_option_updates_without_stale_cache() -> None:
    """Reading ``native_value`` observes subsequent in-place option mutations immediately."""
    desc = _desc_by_key(NUMBER_DESCRIPTIONS, "min_exhaust_speed")
    stub = _make_stub_coordinator(options={})
    entity = KrautControlConfigNumber(_as_coordinator(stub), desc)

    assert entity.native_value == 25.0
    stub.entry.options[OPT_MIN_EXHAUST_PCT] = 40.0
    assert entity.native_value == 40.0
    stub.entry.options[OPT_MIN_EXHAUST_PCT] = -0.0
    assert entity.native_value == 0.0
    assert math.copysign(1.0, entity.native_value) == 1.0


async def test_async_set_native_value_growbox_validation_clamping_and_write() -> None:
    """Growbox number writes validate, clamp, canonicalize ``-0.0``, and delegate to options."""
    desc = _desc_by_key(NUMBER_DESCRIPTIONS, "day_temp_offset")
    stub = _make_stub_coordinator()
    entity = KrautControlConfigNumber(_as_coordinator(stub), desc)

    assert entity.unique_id == entity_unique_id("entry_num_1", "day_temp_offset")
    assert entity.has_entity_name is True
    assert entity.available is True

    await entity.async_set_native_value(-0.0)
    stub.async_update_option_value.assert_awaited_once_with(OPT_DAY_TEMP_OFFSET_C, 0.0)
    written_zero = stub.async_update_option_value.await_args.args[1]
    assert math.copysign(1.0, written_zero) == 1.0

    stub.async_update_option_value.reset_mock()
    await entity.async_set_native_value(12.5)
    stub.async_update_option_value.assert_awaited_once_with(OPT_DAY_TEMP_OFFSET_C, 5.0)

    stub.async_update_option_value.reset_mock()
    await entity.async_set_native_value(-12.5)
    stub.async_update_option_value.assert_awaited_once_with(OPT_DAY_TEMP_OFFSET_C, -5.0)

    stub.async_update_option_value.reset_mock()
    for bad in (float("nan"), float("inf"), float("-inf"), True, False, "2.0", None):
        with pytest.raises(ServiceValidationError) as err:
            await entity.async_set_native_value(cast(float, bad))
        assert err.value.translation_key == "invalid_numeric_value"
        assert err.value.translation_placeholders == {"entity": "day_temp_offset"}
    stub.async_update_option_value.assert_not_awaited()

    stub.last_update_success = False
    assert entity.available is False


async def test_lung_room_number_lifecycle_active_removed_and_replaced() -> None:
    """Lung-Room number handles active writes, subentry removal, and subentry replacement."""
    desc = _desc_by_key(LUNG_ROOM_NUMBER_DESCRIPTIONS, "lung_room_max_rh")
    lung_sub = _make_lung_subentry("sub_lung_a", data={CONF_MAX_ROOM_RH_PCT: 58.0})
    stub = _make_stub_coordinator(lung_room_subentry=lung_sub)
    entity = KrautControlConfigNumber(_as_coordinator(stub), desc, subentry=lung_sub)

    assert entity.unique_id == entity_unique_id(
        "entry_num_1",
        "lung_room_max_rh",
        subentry_id="sub_lung_a",
    )
    assert entity.available is True
    assert entity.native_value == 58.0

    await entity.async_set_native_value(10.0)
    stub.async_update_lung_room_setting.assert_awaited_once_with(CONF_MAX_ROOM_RH_PCT, 45.0)

    stub.async_update_lung_room_setting.reset_mock()
    await entity.async_set_native_value(95.0)
    stub.async_update_lung_room_setting.assert_awaited_once_with(CONF_MAX_ROOM_RH_PCT, 75.0)

    # Removing the Lung Room marks the entity unavailable, falls back on read, and ignores writes.
    stub.async_update_lung_room_setting.reset_mock()
    stub.lung_room_subentry = None
    assert entity.available is False
    assert entity.native_value == desc.default_value

    await entity.async_set_native_value(60.0)
    stub.async_update_lung_room_setting.assert_not_awaited()

    # Non-finite input still fails fast even when the backing Lung Room has been removed.
    with pytest.raises(ServiceValidationError) as err:
        await entity.async_set_native_value(float("nan"))
    assert err.value.translation_key == "invalid_numeric_value"
    assert err.value.translation_placeholders == {"entity": "lung_room_max_rh"}

    # Replacing with a different subentry_id keeps the stale entity unavailable and isolated.
    other_sub = _make_lung_subentry("sub_lung_other", data={CONF_MAX_ROOM_RH_PCT: 50.0})
    stub.lung_room_subentry = other_sub
    assert entity.available is False
    assert entity.native_value == desc.default_value
    await entity.async_set_native_value(55.0)
    stub.async_update_lung_room_setting.assert_not_awaited()

    # Coordinator update failure overrides availability even while the original subentry exists.
    stub.lung_room_subentry = lung_sub
    stub.last_update_success = False
    assert entity.available is False


async def test_lung_room_temperature_clamping_with_corrupt_stored_values() -> None:
    """Lung-Room temperature numbers clamp corrupt out-of-range values and accept numeric strings."""
    desc = _desc_by_key(LUNG_ROOM_NUMBER_DESCRIPTIONS, "lung_room_min_temp")
    lung_sub = _make_lung_subentry("sub_temp", data={CONF_MIN_ROOM_TEMP_C: "18.5"})
    stub = _make_stub_coordinator(lung_room_subentry=lung_sub)
    entity = KrautControlConfigNumber(_as_coordinator(stub), desc, subentry=lung_sub)
    assert entity.native_value == 18.5

    corrupt_sub = _make_lung_subentry("sub_temp", data={CONF_MIN_ROOM_TEMP_C: 99.0})
    stub.lung_room_subentry = corrupt_sub
    assert entity.native_value == 26.0


async def test_async_setup_entry_gates_capabilities_and_lung_room_subentries(
    hass: HomeAssistant,
) -> None:
    """``async_setup_entry`` registers only supported growbox and Lung-Room number entities."""

    def _capture_adder() -> tuple[list[tuple[list[Entity], str | None]], Any]:
        calls: list[tuple[list[Entity], str | None]] = []

        def _add(
            new_entities: Iterable[Entity],
            update_before_add: bool = False,
            *,
            config_subentry_id: str | None = None,
        ) -> None:
            del update_before_add
            calls.append((list(new_entities), config_subentry_id))

        return calls, _add

    # 1) Binary exhaust/circulation + switch grow light + no Lung Room -> 9 base numbers only.
    hass.states.async_set("switch.bin_light", "off")
    hass.states.async_set("switch.bin_exhaust", "off")
    hass.states.async_set("switch.bin_circ", "off")
    minimal_coord = _make_stub_coordinator(
        hass=hass,
        entry_id="entry_min",
        data={
            CONF_DEVICE_BINDINGS: [
                {"role": "grow_light", "control": "switch.bin_light"},
                {"role": "exhaust_fan", "control": "switch.bin_exhaust"},
                {"role": "circulation_fan", "control": "switch.bin_circ"},
            ]
        },
        lung_room_subentry=None,
    )
    minimal_entry = cast(
        KrautControlConfigEntry,
        SimpleNamespace(runtime_data=SimpleNamespace(coordinator=minimal_coord)),
    )
    calls_min, add_min = _capture_adder()
    await async_setup_entry(hass, minimal_entry, add_min)

    assert len(calls_min) == 1
    base_entities, base_sub_id = calls_min[0]
    assert base_sub_id is None
    base_keys = {
        cast(KrautControlConfigNumber, ent).entity_description.key for ent in base_entities
    }
    assert base_keys == {
        "day_temp_offset",
        "night_temp_offset",
        "vpd_offset",
        "manual_target_temp",
        "manual_target_rh",
        "manual_target_vpd",
        "manual_night_temp_drop",
        "day_leaf_temp_offset",
        "night_leaf_temp_offset",
    }

    # 2) Full variable hardware + Lung Room with blank ventilation -> 15 growbox + 3 Lung Room.
    hass.states.async_set("light.dim_led", "on", {"supported_color_modes": ["brightness"]})
    hass.states.async_set(
        "fan.var_exhaust", "on", {"supported_features": int(FanEntityFeature.SET_SPEED)}
    )
    hass.states.async_set(
        "fan.var_circ", "on", {"supported_features": int(FanEntityFeature.SET_SPEED)}
    )
    lung_no_vent = _make_lung_subentry(
        "sub_lung_passive",
        data={CONF_ROOM_VENTILATION_ENTITY: "   "},
    )
    passive_coord = _make_stub_coordinator(
        hass=hass,
        entry_id="entry_passive",
        data={
            CONF_DEVICE_BINDINGS: [
                {"role": "grow_light", "control": "light.dim_led"},
                {"role": "exhaust_fan", "control": "fan.var_exhaust"},
                {"role": "circulation_fan", "control": "fan.var_circ"},
            ]
        },
        lung_room_subentry=lung_no_vent,
    )
    passive_entry = cast(
        KrautControlConfigEntry,
        SimpleNamespace(runtime_data=SimpleNamespace(coordinator=passive_coord)),
    )
    calls_passive, add_passive = _capture_adder()
    await async_setup_entry(hass, passive_entry, add_passive)

    assert len(calls_passive) == 2
    assert calls_passive[0][1] is None
    assert len(calls_passive[0][0]) == len(NUMBER_DESCRIPTIONS)
    lung_entities_passive, lung_sub_id = calls_passive[1]
    assert lung_sub_id == "sub_lung_passive"
    assert {
        cast(KrautControlConfigNumber, ent).entity_description.key for ent in lung_entities_passive
    } == {"lung_room_max_rh", "lung_room_min_temp", "lung_room_max_temp"}

    # 3) Lung Room with active ventilation -> adds all 6 Lung-Room numbers with subentry_id.
    lung_with_vent = _make_lung_subentry(
        "sub_lung_active",
        data={CONF_ROOM_VENTILATION_ENTITY: "fan.room_kwl"},
    )
    active_coord = _make_stub_coordinator(
        hass=hass,
        entry_id="entry_active",
        data=passive_coord.entry.data,
        lung_room_subentry=lung_with_vent,
    )
    active_entry = cast(
        KrautControlConfigEntry,
        SimpleNamespace(runtime_data=SimpleNamespace(coordinator=active_coord)),
    )
    calls_active, add_active = _capture_adder()
    await async_setup_entry(hass, active_entry, add_active)

    assert len(calls_active) == 2
    lung_entities_active, active_sub_id = calls_active[1]
    assert active_sub_id == "sub_lung_active"
    assert {
        cast(KrautControlConfigNumber, ent).entity_description.key for ent in lung_entities_active
    } == {desc.key for desc in LUNG_ROOM_NUMBER_DESCRIPTIONS}
    for ent in lung_entities_active:
        num_ent = cast(KrautControlConfigNumber, ent)
        assert num_ent.unique_id == entity_unique_id(
            "entry_active",
            num_ent.entity_description.key,
            subentry_id="sub_lung_active",
        )
