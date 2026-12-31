"""Unit and integration tests for KrautControl service targeting and numeric validators."""

from __future__ import annotations

import math
from enum import IntEnum
from types import SimpleNamespace
from typing import Any

import probatio as vol
import pytest
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import floor_registry as fr
from homeassistant.helpers import label_registry as lr
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import DOMAIN
from custom_components.kraut_control.models import KrautControlRuntimeData
from custom_components.kraut_control.persistence import KrautControlStore, StoredGrowboxState
from custom_components.kraut_control.services.climate import SET_ACTUATOR_EXCLUSION_SCHEMA
from custom_components.kraut_control.services.runs import (
    FINISH_RUN_SCHEMA,
    SET_PHASE_DAY_SCHEMA,
)
from custom_components.kraut_control.services.targeting import (
    as_str_list,
    loaded_coordinators,
    match_target_entries,
    opt_float,
    opt_int,
    opt_str,
    opt_str_list,
    parse_bool,
    resolve_target_coordinators,
    strict_float,
    strict_int,
)

from ._helpers import make_growbox_entry, status_entity_id


class _SampleIntEnum(IntEnum):
    """Minimal IntEnum for validating numeric normalization."""

    SEVEN = 7


def _call(hass: HomeAssistant, data: dict[str, Any]) -> ServiceCall:
    return ServiceCall(hass, DOMAIN, "set_phase_day", data)


async def _setup_growbox(
    hass: HomeAssistant,
    *,
    entry_id: str,
    name: str,
    suffix: str,
) -> MockConfigEntry:
    temp_eid = f"sensor.tgt_t_{suffix}"
    hum_eid = f"sensor.tgt_h_{suffix}"
    hass.states.async_set(temp_eid, "24.0")
    hass.states.async_set(hum_eid, "55.0")
    entry = make_growbox_entry(
        entry_id=entry_id,
        unique_id=f"tgt_{suffix}",
        name=name,
        temp_sensors=(temp_eid,),
        humidity_sensors=(hum_eid,),
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    return entry


def test_strict_int_accepts_integrals_and_rejects_booleans_fractions_and_invalid() -> None:
    """_strict_int accepts ints, whole finite floats, and int strings; rejects bools and junk."""
    for raw, expected in (
        (0, 0),
        (1, 1),
        (-42, -42),
        (10**400, 10**400),
        (_SampleIntEnum.SEVEN, 7),
        (0.0, 0),
        (-0.0, 0),
        (3.0, 3),
        (-7.0, -7),
        ("0", 0),
        ("42", 42),
        (" -7 ", -7),
        ("\t+9\n", 9),
    ):
        result = strict_int(raw)
        assert result == expected
        assert type(result) is int

    invalid_values: tuple[object, ...] = (
        True,
        False,
        3.7,
        -0.1,
        0.5,
        float("nan"),
        float("inf"),
        float("-inf"),
        "3.0",
        "3.7",
        "nan",
        "inf",
        "-inf",
        "",
        "   ",
        "abc",
        "3 4",
        "1" * 5000,
        None,
        b"3",
        bytearray(b"3"),
        [3],
        {"value": 3},
        object(),
    )
    for bad in invalid_values:
        with pytest.raises(vol.Invalid):
            strict_int(bad)


def test_strict_float_accepts_finite_numbers_normalizes_neg_zero_and_rejects_invalid() -> None:
    """strict_float enforces finite floats, normalizes -0.0, and converts overflow/parse errors."""
    for raw, expected in (
        (0, 0.0),
        (5, 5.0),
        (-3, -3.0),
        (_SampleIntEnum.SEVEN, 7.0),
        (1.5, 1.5),
        (-2.25, -2.25),
        ("1.5", 1.5),
        ("  -2.5\t", -2.5),
        ("42", 42.0),
    ):
        result = strict_float(raw)
        assert result == expected
        assert type(result) is float

    for neg_zero in (-0.0, "-0.0", "-0", "  -0.0  "):
        normalized = strict_float(neg_zero)
        assert normalized == 0.0
        assert math.copysign(1.0, normalized) == 1.0

    invalid_values: tuple[object, ...] = (
        True,
        False,
        float("nan"),
        float("inf"),
        float("-inf"),
        "nan",
        "NaN",
        "inf",
        "-inf",
        "Infinity",
        "-Infinity",
        "1e500",
        "1" * 5000,
        10**400,
        "",
        "   ",
        "\t\n",
        "abc",
        "1 2",
        None,
        b"1.5",
        bytearray(b"1.5"),
        [1.5],
        {"value": 1.5},
        object(),
    )
    for bad in invalid_values:
        with pytest.raises(vol.Invalid):
            strict_float(bad)


def test_optional_field_extractors_and_as_str_list() -> None:
    """Optional field extractors guard booleans, non-finite numbers, None items, and non-lists."""
    # opt_str
    assert opt_str({}, "k") is None
    assert opt_str({"k": None}, "k") is None
    assert opt_str({"k": "  hello  "}, "k") == "  hello  "
    assert opt_str({"k": "  hello  "}, "k", strip=True) == "hello"
    assert opt_str({"k": 42}, "k") == "42"

    # opt_int
    assert opt_int({}, "k") is None
    assert opt_int({"k": None}, "k") is None
    assert opt_int({"k": 5}, "k") == 5
    assert opt_int({"k": 5.0}, "k") == 5
    assert opt_int({"k": " 5 "}, "k") == 5
    for bad_int in (True, False, 3.7, float("nan"), float("inf"), "bad", "1" * 5000):
        with pytest.raises(vol.Invalid):
            opt_int({"k": bad_int}, "k")

    # opt_float
    assert opt_float({}, "k") is None
    assert opt_float({"k": None}, "k") is None
    assert opt_float({"k": 2.5}, "k") == 2.5
    assert opt_float({"k": " 3.5 "}, "k") == 3.5
    neg_zero = opt_float({"k": -0.0}, "k")
    assert neg_zero == 0.0
    assert math.copysign(1.0, neg_zero) == 1.0
    for bad_float in (True, False, float("nan"), float("inf"), float("-inf"), 10**400, "nan"):
        with pytest.raises(vol.Invalid):
            opt_float({"k": bad_float}, "k")

    # opt_str_list
    for non_seq in (None, "abc", b"abc", bytearray(b"abc"), memoryview(b"abc"), {"a": 1}, 123):
        assert opt_str_list({"k": non_seq}, "k") is None
    assert opt_str_list({}, "k") is None
    assert opt_str_list({"k": []}, "k") == []
    assert opt_str_list({"k": ()}, "k") == []
    assert opt_str_list({"k": ("a", None, 2, "b")}, "k") == ["a", "2", "b"]
    assert opt_str_list({"k": ["x", None, "y"]}, "k") == ["x", "y"]

    # parse_bool
    assert parse_bool({}, "k", default=False) is False
    assert parse_bool({"k": None}, "k", default=True) is True
    assert parse_bool({"k": "yes"}, "k", default=False) is True
    assert parse_bool({"k": "false"}, "k", default=True) is False
    with pytest.raises(vol.Invalid):
        parse_bool({"k": "not-a-bool"}, "k", default=False)

    # as_str_list
    empty_inputs: tuple[object, ...] = (
        None,
        123,
        True,
        "",
        "   ",
        b"sensor.a",
        bytearray(b"sensor.a"),
        memoryview(b"sensor.a"),
        {"sensor.a": 1},
        [],
    )
    for empty_input in empty_inputs:
        assert as_str_list(empty_input) == []
    assert as_str_list("  sensor.a  ") == ["sensor.a"]
    assert as_str_list(["  sensor.a  ", None, "", "   ", 42, "sensor.b"]) == [
        "sensor.a",
        "42",
        "sensor.b",
    ]
    assert as_str_list(("x", "y")) == ["x", "y"]
    assert as_str_list({"only"}) == ["only"]


def test_service_schemas_enforce_strict_numeric_validation() -> None:
    """Service schemas reject fractional ints, booleans, and non-finite floats cleanly."""
    assert SET_PHASE_DAY_SCHEMA({"entity_id": "all", "phase_day": 3.0})["phase_day"] == 3
    assert SET_PHASE_DAY_SCHEMA({"entity_id": "all", "phase_day": " 12 "})["phase_day"] == 12
    for bad_day in (3.7, True, False, float("nan"), float("inf"), 10**400, "1" * 5000):
        with pytest.raises(vol.Invalid):
            SET_PHASE_DAY_SCHEMA({"entity_id": "all", "phase_day": bad_day})

    finish_zero = FINISH_RUN_SCHEMA({"entity_id": "all", "dry_yield_grams": -0.0})
    assert finish_zero["dry_yield_grams"] == 0.0
    assert math.copysign(1.0, finish_zero["dry_yield_grams"]) == 1.0
    for bad_yield in (True, float("nan"), float("inf"), "-inf", 10**400, "1" * 5000):
        with pytest.raises(vol.Invalid):
            FINISH_RUN_SCHEMA({"entity_id": "all", "dry_yield_grams": bad_yield})

    for bad_dur in (True, float("nan"), float("inf"), "-inf", 10**400):
        with pytest.raises(vol.Invalid):
            SET_ACTUATOR_EXCLUSION_SCHEMA(
                {
                    "entity_id": "all",
                    "actuator_entity_id": "fan.exhaust",
                    "duration_minutes": bad_dur,
                }
            )


async def test_loaded_coordinators_filters_state_runtime_and_unloading(
    hass: HomeAssistant,
) -> None:
    """_loaded_coordinators includes only actively loaded, non-unloading KrautControl entries."""
    active_entry = await _setup_growbox(
        hass, entry_id="01KRAUT_ACTIVE_01", name="Active Tent", suffix="act"
    )

    unloaded_entry = make_growbox_entry(
        entry_id="01KRAUT_UNLOADED", unique_id="tgt_unloaded", name="Unloaded Tent"
    )
    unloaded_entry.add_to_hass(hass)

    missing_runtime_entry = make_growbox_entry(
        entry_id="01KRAUT_NO_RUNTIME", unique_id="tgt_no_rt", name="No Runtime Tent"
    )
    missing_runtime_entry.add_to_hass(hass)
    missing_runtime_entry.mock_state(hass, ConfigEntryState.LOADED)

    none_runtime_entry = make_growbox_entry(
        entry_id="01KRAUT_NONE_RT", unique_id="tgt_none_rt", name="None Runtime Tent"
    )
    none_runtime_entry.add_to_hass(hass)
    none_runtime_entry.mock_state(hass, ConfigEntryState.LOADED)
    none_runtime_entry.runtime_data = None

    wrong_type_entry = make_growbox_entry(
        entry_id="01KRAUT_WRONG_RT", unique_id="tgt_wrong_rt", name="Wrong Runtime Tent"
    )
    wrong_type_entry.add_to_hass(hass)
    wrong_type_entry.mock_state(hass, ConfigEntryState.LOADED)
    wrong_type_entry.runtime_data = SimpleNamespace(coordinator=SimpleNamespace(is_unloading=False))

    unloading_entry = make_growbox_entry(
        entry_id="01KRAUT_UNLOADING", unique_id="tgt_unloading", name="Unloading Tent"
    )
    unloading_entry.add_to_hass(hass)
    unloading_entry.mock_state(hass, ConfigEntryState.LOADED)
    unloading_coord = SimpleNamespace(is_unloading=True)
    unloading_entry.runtime_data = KrautControlRuntimeData(
        store=KrautControlStore(hass, unloading_entry.entry_id),
        state=StoredGrowboxState(),
        startup_grace=SimpleNamespace(),  # type: ignore[arg-type]
        override_tracker=SimpleNamespace(),  # type: ignore[arg-type]
        adapters={},
        coordinator=unloading_coord,  # type: ignore[arg-type]
    )

    loaded = loaded_coordinators(hass)
    assert list(loaded.keys()) == [active_entry.entry_id]
    assert loaded[active_entry.entry_id] is active_entry.runtime_data.coordinator


async def test_resolve_target_coordinators_raises_when_no_loaded_growboxes(
    hass: HomeAssistant,
) -> None:
    """_resolve_target_coordinators fails with no_target_growbox_found when nothing is loaded."""
    with pytest.raises(ServiceValidationError) as err_empty:
        resolve_target_coordinators(hass, _call(hass, {"entity_id": "all"}))
    assert err_empty.value.translation_domain == DOMAIN
    assert err_empty.value.translation_key == "no_target_growbox_found"

    # An entry whose coordinator is unloading also leaves zero active coordinators.
    unloading_entry = make_growbox_entry(
        entry_id="01KRAUT_ONLY_UNLOAD", unique_id="tgt_only_unload", name="Only Unloading"
    )
    unloading_entry.add_to_hass(hass)
    unloading_entry.mock_state(hass, ConfigEntryState.LOADED)
    unloading_entry.runtime_data = KrautControlRuntimeData(
        store=KrautControlStore(hass, unloading_entry.entry_id),
        state=StoredGrowboxState(),
        startup_grace=SimpleNamespace(),  # type: ignore[arg-type]
        override_tracker=SimpleNamespace(),  # type: ignore[arg-type]
        adapters={},
        coordinator=SimpleNamespace(is_unloading=True),  # type: ignore[arg-type]
    )

    with pytest.raises(ServiceValidationError) as err_unloading:
        resolve_target_coordinators(hass, _call(hass, {"entity_id": "all"}))
    assert err_unloading.value.translation_key == "no_target_growbox_found"


async def test_resolve_target_coordinators_all_target_fields_excludes_and_ordering(
    hass: HomeAssistant,
) -> None:
    """Resolve device, entity, area, floor, label, whitespace, excludes, and sorted order."""
    # Register in unsorted entry_id order to verify deterministic sorted output.
    tent_z = await _setup_growbox(hass, entry_id="01KRAUT_TGT_Z", name="Target Tent Z", suffix="z")
    tent_a = await _setup_growbox(hass, entry_id="01KRAUT_TGT_A", name="Target Tent A", suffix="a")
    tent_m = await _setup_growbox(hass, entry_id="01KRAUT_TGT_M", name="Target Tent M", suffix="m")

    # Foreign config entry + standalone entity (config_entry_id=None) must never match.
    foreign_entry = MockConfigEntry(
        domain="other_domain", entry_id="01FOREIGN_ENTRY", title="Other"
    )
    foreign_entry.add_to_hass(hass)
    foreign_entry.mock_state(hass, ConfigEntryState.LOADED)

    area_reg = ar.async_get(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)
    floor_reg = fr.async_get(hass)
    label_reg = lr.async_get(hass)

    dev_a = next(iter(dr.async_entries_for_config_entry(dev_reg, tent_a.entry_id)))
    dev_m = next(iter(dr.async_entries_for_config_entry(dev_reg, tent_m.entry_id)))
    dev_z = next(iter(dr.async_entries_for_config_entry(dev_reg, tent_z.entry_id)))

    status_a_eid = status_entity_id(hass, tent_a.entry_id)
    status_m_eid = status_entity_id(hass, tent_m.entry_id)
    status_z_eid = status_entity_id(hass, tent_z.entry_id)
    status_a_entry = ent_reg.async_get(status_a_eid)
    assert status_a_entry is not None

    foreign_dev = dev_reg.async_get_or_create(
        config_entry_id=foreign_entry.entry_id,
        identifiers={("other_domain", "foreign_1")},
        name="Foreign Device",
    )
    foreign_ent = ent_reg.async_get_or_create(
        "sensor", "other_domain", "foreign_uid", config_entry=foreign_entry
    )
    standalone_ent = ent_reg.async_get_or_create(
        "sensor", "manual_helper", "standalone_uid", config_entry=None
    )

    # Floors and areas:
    # - area_dev_a holds dev_a + foreign_dev + standalone_ent on floor_main
    # - area_ent_m holds status_m directly (dev_m has no area) on floor_main
    # - area_empty has no devices or entities on floor_main
    floor_main = floor_reg.async_create("Basement")
    area_dev_a = area_reg.async_create("Room Alpha", floor_id=floor_main.floor_id)
    area_ent_m = area_reg.async_create("Room Mid", floor_id=floor_main.floor_id)
    area_reg.async_create("Empty Closet", floor_id=floor_main.floor_id)

    dev_reg.async_update_device(dev_a.id, area_id=area_dev_a.id)
    dev_reg.async_update_device(foreign_dev.id, area_id=area_dev_a.id)
    ent_reg.async_update_entity(standalone_ent.entity_id, area_id=area_dev_a.id)
    ent_reg.async_update_entity(status_m_eid, area_id=area_ent_m.id)

    # Labels covering all three expansion paths (area, device, entity):
    lbl_area = label_reg.async_create("Grow Area Label")
    lbl_dev = label_reg.async_create("Grow Dev Label")
    lbl_ent = label_reg.async_create("Grow Ent Label")
    area_reg.async_update(area_dev_a.id, labels={lbl_area.label_id})
    dev_reg.async_update_device(dev_m.id, labels={lbl_dev.label_id})
    dev_reg.async_update_device(foreign_dev.id, labels={lbl_dev.label_id})
    ent_reg.async_update_entity(status_z_eid, labels={lbl_ent.label_id})
    ent_reg.async_update_entity(standalone_ent.entity_id, labels={lbl_ent.label_id})
    ent_reg.async_update_entity(foreign_ent.entity_id, labels={lbl_ent.label_id})

    # 1) device_id with whitespace, blank/None noise, unknown/foreign IDs, and unsorted order
    by_dev = resolve_target_coordinators(
        hass,
        _call(
            hass,
            {
                "device_id": [
                    f"  {dev_z.id}  ",
                    "",
                    "   ",
                    None,
                    "missing_dev",
                    foreign_dev.id,
                    dev_a.id,
                ]
            },
        ),
    )
    assert [c.entry.entry_id for c in by_dev] == [tent_a.entry_id, tent_z.entry_id]

    # 2) entity_id by stripped entity_id and entity registry UUID; ignores missing/standalone/foreign
    by_ent = resolve_target_coordinators(
        hass,
        _call(
            hass,
            {
                "entity_id": [
                    f"  {status_z_eid}  ",
                    status_a_entry.id,
                    "sensor.does_not_exist",
                    standalone_ent.entity_id,
                    foreign_ent.entity_id,
                ]
            },
        ),
    )
    assert [c.entry.entry_id for c in by_ent] == [tent_a.entry_id, tent_z.entry_id]

    # 3) area_id resolves via device-in-area and entity-in-area
    by_area_dev = resolve_target_coordinators(
        hass, _call(hass, {"area_id": f"  {area_dev_a.id}  "})
    )
    assert [c.entry.entry_id for c in by_area_dev] == [tent_a.entry_id]

    by_area_ent = resolve_target_coordinators(hass, _call(hass, {"area_id": area_ent_m.id}))
    assert [c.entry.entry_id for c in by_area_ent] == [tent_m.entry_id]

    # 4) floor_id resolves all areas on that floor in sorted entry_id order
    by_floor = resolve_target_coordinators(
        hass, _call(hass, {"floor_id": f"  {floor_main.floor_id}  "})
    )
    assert [c.entry.entry_id for c in by_floor] == [tent_a.entry_id, tent_m.entry_id]

    # 5) label_id resolves via labeled area, labeled device, and labeled entity
    by_lbl_area = resolve_target_coordinators(
        hass, _call(hass, {"label_id": f"  {lbl_area.label_id}  "})
    )
    assert [c.entry.entry_id for c in by_lbl_area] == [tent_a.entry_id]

    by_lbl_dev = resolve_target_coordinators(hass, _call(hass, {"label_id": lbl_dev.label_id}))
    assert [c.entry.entry_id for c in by_lbl_dev] == [tent_m.entry_id]

    by_lbl_ent = resolve_target_coordinators(hass, _call(hass, {"label_id": lbl_ent.label_id}))
    assert [c.entry.entry_id for c in by_lbl_ent] == [tent_z.entry_id]

    # 6) Case-insensitive 'ALL' / 'NONE' sentinels with whitespace + sorted output
    by_all = resolve_target_coordinators(hass, _call(hass, {"device_id": "  AlL  "}))
    assert [c.entry.entry_id for c in by_all] == [
        tent_a.entry_id,
        tent_m.entry_id,
        tent_z.entry_id,
    ]

    with pytest.raises(ServiceValidationError) as err_none:
        resolve_target_coordinators(hass, _call(hass, {"area_id": "  NoNe  "}))
    assert err_none.value.translation_key == "no_target_growbox_found"

    # 7) exclude handling: non-mapping ignored, partial exclude works, full exclude raises
    ignored_excl = resolve_target_coordinators(
        hass, _call(hass, {"entity_id": "ALL", "exclude": "all"})
    )
    assert [c.entry.entry_id for c in ignored_excl] == [
        tent_a.entry_id,
        tent_m.entry_id,
        tent_z.entry_id,
    ]

    partial_excl = resolve_target_coordinators(
        hass,
        _call(
            hass,
            {
                "entity_id": "all",
                "exclude": {"floor_id": floor_main.floor_id, "label_id": "NONE"},
            },
        ),
    )
    assert [c.entry.entry_id for c in partial_excl] == [tent_z.entry_id]

    with pytest.raises(ServiceValidationError) as err_all_excl:
        resolve_target_coordinators(
            hass,
            _call(hass, {"entity_id": "all", "exclude": {"label_id": "ALL"}}),
        )
    assert err_all_excl.value.translation_key == "no_target_growbox_found"

    # Empty initial match with exclude mapping still raises no_target_growbox_found
    with pytest.raises(ServiceValidationError) as err_empty_with_excl:
        resolve_target_coordinators(
            hass,
            _call(hass, {"entity_id": "none", "exclude": {"entity_id": status_a_eid}}),
        )
    assert err_empty_with_excl.value.translation_key == "no_target_growbox_found"

    # Direct _match_target_entries check on empty/non-matching target mapping
    loaded = loaded_coordinators(hass)
    assert (
        match_target_entries(
            hass,
            {"device_id": 123, "entity_id": {"bad": "mapping"}},
            dev_reg=dev_reg,
            ent_reg=ent_reg,
            loaded=loaded,
        )
        == set()
    )

    # Native TargetSelection expands entity groups and keeps config/diagnostic entities
    # included during indirect area targeting (primary_entities_only=False).
    hass.states.async_set(
        "group.grow_tents",
        "on",
        {"entity_id": [status_z_eid, status_a_eid]},
    )
    by_group = resolve_target_coordinators(hass, _call(hass, {"entity_id": "group.grow_tents"}))
    assert [c.entry.entry_id for c in by_group] == [tent_a.entry_id, tent_z.entry_id]

    area_cfg_only = area_reg.async_create("Config Entity Room")
    cfg_ent = next(
        ent
        for ent in er.async_entries_for_config_entry(ent_reg, tent_z.entry_id)
        if ent.entity_category is not None
    )
    ent_reg.async_update_entity(cfg_ent.entity_id, area_id=area_cfg_only.id)
    by_cfg_area = resolve_target_coordinators(hass, _call(hass, {"area_id": area_cfg_only.id}))
    assert [c.entry.entry_id for c in by_cfg_area] == [tent_z.entry_id]
