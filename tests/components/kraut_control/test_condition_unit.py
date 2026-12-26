"""Dedicated unit tests for KrautControl Home Assistant automation conditions."""

from __future__ import annotations

from datetime import timedelta
from typing import cast

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.binary_sensor import BinarySensorDeviceClass
from homeassistant.components.binary_sensor.const import DOMAIN as BINARY_SENSOR_DOMAIN
from homeassistant.config_entries import ConfigSubentryData
from homeassistant.const import (
    ATTR_DEVICE_CLASS,
    STATE_OFF,
    STATE_ON,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
    EntityCategory,
)
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.condition import (
    Condition,
    ConditionConfig,
    ConditionProtocol,
    EntityStateConditionBase,
    async_from_config,
)
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control import condition as condition_mod
from custom_components.kraut_control.automation import (
    ANY_BINARY_SENSOR_SPECS,
    AUTOMATION_SPECS,
    PROBLEM_DOMAIN_SPECS,
    BinaryAutomationSpec,
)
from custom_components.kraut_control.condition import (
    CONDITIONS,
    ActionHintActiveCondition,
    CondensationRiskCondition,
    CuringBurpNeededCondition,
    DarkPeriodLightLeakCondition,
    DeviceAtCapacityCondition,
    DeviceFaultCondition,
    DryingEquilibriumCondition,
    DryingEquilibriumReadyCondition,
    HarvestSlotOpenCondition,
    IrrigationLockoutCondition,
    PhasePlanDueCondition,
    _build_condition_class,
    async_get_conditions,
)
from custom_components.kraut_control.const import DOMAIN, SUBENTRY_TYPE_LUNG_ROOM
from custom_components.kraut_control.identifiers import entity_unique_id


def test_exports_aliases_and_class_metadata() -> None:
    """Verify sorted ``__all__``, alias parity across all specs, and generated class metadata."""
    expected_all = (
        "ActionHintActiveCondition",
        "CONDITIONS",
        "CondensationRiskCondition",
        "CuringBurpNeededCondition",
        "DarkPeriodLightLeakCondition",
        "DeviceAtCapacityCondition",
        "DeviceFaultCondition",
        "DryingEquilibriumCondition",
        "DryingEquilibriumReadyCondition",
        "HarvestSlotOpenCondition",
        "IrrigationLockoutCondition",
        "PhasePlanDueCondition",
        "async_get_conditions",
    )
    assert condition_mod.__all__ == expected_all
    assert list(condition_mod.__all__) == sorted(condition_mod.__all__)
    for symbol in condition_mod.__all__:
        assert hasattr(condition_mod, symbol)

    expected_aliases: dict[str, type[EntityStateConditionBase]] = {
        "condensation_risk": CondensationRiskCondition,
        "dark_period_light_leak": DarkPeriodLightLeakCondition,
        "device_fault": DeviceFaultCondition,
        "irrigation_lockout": IrrigationLockoutCondition,
        "curing_burp_needed": CuringBurpNeededCondition,
        "drying_equilibrium_ready": DryingEquilibriumReadyCondition,
        "device_at_capacity": DeviceAtCapacityCondition,
        "action_hint_active": ActionHintActiveCondition,
        "phase_plan_due": PhasePlanDueCondition,
        "harvest_slot_open": HarvestSlotOpenCondition,
    }
    assert list(CONDITIONS) == [spec.key for spec in AUTOMATION_SPECS]
    assert set(expected_aliases) == set(CONDITIONS)
    assert DryingEquilibriumCondition is DryingEquilibriumReadyCondition
    assert DryingEquilibriumCondition is CONDITIONS["drying_equilibrium_ready"]

    seen_state_set_ids: set[int] = set()
    for spec in AUTOMATION_SPECS:
        cls = expected_aliases[spec.key]
        assert CONDITIONS[spec.key] is cls
        assert issubclass(cls, EntityStateConditionBase)
        assert issubclass(cls, Condition)

        expected_name = f"{spec.key.title().replace('_', '')}Condition"
        assert cls.__name__ == expected_name
        assert cls.__qualname__ == expected_name
        assert cls.__module__ == condition_mod.__name__
        assert cls.__doc__ is not None and spec.key in cls.__doc__
        assert getattr(condition_mod, expected_name) is cls
        assert expected_name in condition_mod.__all__

        assert cls._primary_entities_only is False
        assert cls._domain_specs is spec.domain_specs
        assert cls._states == {STATE_ON}
        seen_state_set_ids.add(id(cls._states))

    # Each generated condition class owns an isolated _states set instance.
    assert len(seen_state_set_ids) == len(AUTOMATION_SPECS)


async def test_conditions_mapping_immutability_and_shallow_copy(hass: HomeAssistant) -> None:
    """Verify ``CONDITIONS`` is read-only and ``async_get_conditions`` isolates callers."""
    protocol_module: ConditionProtocol = condition_mod
    assert protocol_module is condition_mod

    mutable_view = cast(dict[str, type[Condition]], CONDITIONS)
    with pytest.raises(TypeError):
        mutable_view["injected"] = DeviceFaultCondition
    with pytest.raises(TypeError):
        del mutable_view["device_fault"]

    first = await async_get_conditions(hass)
    second = await async_get_conditions(hass)
    assert isinstance(first, dict)
    assert first == dict(CONDITIONS)
    assert first == second
    assert first is not second

    # Mutating the returned copy must never affect CONDITIONS or later calls.
    first.pop("device_fault")
    first["synthetic_extra"] = DeviceFaultCondition

    third = await async_get_conditions(hass)
    assert "device_fault" in CONDITIONS
    assert "synthetic_extra" not in CONDITIONS
    assert third == dict(CONDITIONS)


def test_entity_filter_enforces_device_class_unique_id_and_preserves_input(
    hass: HomeAssistant,
) -> None:
    """Verify ``entity_filter`` checks device_class and unique_id without mutating caller input."""
    ent_reg = er.async_get(hass)
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="cond_tent_1",
        title="Condition Tent",
        subentries_data=(
            ConfigSubentryData(
                data={},
                subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
                title="Condition Lung Room",
                unique_id="cond_lung_1",
            ),
        ),
    )
    entry.add_to_hass(hass)
    lung_sub_id = next(iter(entry.subentries.values())).subentry_id

    condensation = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(entry.entry_id, "condensation_risk"),
        config_entry=entry,
        original_device_class=BinarySensorDeviceClass.PROBLEM,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_object_id="tent_condensation_risk",
    )
    lung_mold = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(entry.entry_id, "lung_room_mold_risk", subentry_id=lung_sub_id),
        config_entry=entry,
        config_subentry_id=lung_sub_id,
        original_device_class=BinarySensorDeviceClass.PROBLEM,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_object_id="lung_room_mold_risk",
    )
    wrong_device_class_fault = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(entry.entry_id, "device_fault"),
        config_entry=entry,
        original_device_class=BinarySensorDeviceClass.SAFETY,
        suggested_object_id="wrong_dc_device_fault",
    )
    foreign_problem = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        "other_domain",
        entity_unique_id(entry.entry_id, "condensation_risk"),
        original_device_class=BinarySensorDeviceClass.PROBLEM,
        suggested_object_id="foreign_condensation_risk",
    )
    phase_due = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(entry.entry_id, "phase_plan_due"),
        config_entry=entry,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_object_id="tent_phase_plan_due",
    )
    harvest_open = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(entry.entry_id, "harvest_slot_open"),
        config_entry=entry,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_object_id="tent_harvest_slot_open",
    )
    drying_ready = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(entry.entry_id, "drying_equilibrium_ready"),
        config_entry=entry,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_object_id="tent_drying_ready",
    )

    candidate_set = {
        condensation.entity_id,
        lung_mold.entity_id,
        wrong_device_class_fault.entity_id,
        foreign_problem.entity_id,
        phase_due.entity_id,
        harvest_open.entity_id,
        drying_ready.entity_id,
        "sensor.unrelated_temp",
    }
    candidate_snapshot = set(candidate_set)
    target = {"entity_id": sorted(candidate_set)}

    cond_risk = CondensationRiskCondition(
        hass, ConditionConfig(target=target, options={"behavior": "any"})
    )
    fault_cond = DeviceFaultCondition(
        hass, ConditionConfig(target=target, options={"behavior": "any"})
    )
    phase_cond = PhasePlanDueCondition(
        hass, ConditionConfig(target=target, options={"behavior": "any"})
    )
    harvest_cond = HarvestSlotOpenCondition(
        hass, ConditionConfig(target=target, options={"behavior": "any"})
    )
    drying_cond = DryingEquilibriumReadyCondition(
        hass, ConditionConfig(target=target, options={"behavior": "any"})
    )
    try:
        expected_risk = {condensation.entity_id, lung_mold.entity_id}
        assert cond_risk.entity_filter(candidate_set) == expected_risk
        assert cond_risk.entity_filter(set()) == set()
        assert candidate_set == candidate_snapshot

        # PROBLEM_DOMAIN_SPECS rejects a binary_sensor whose device_class is not PROBLEM.
        assert fault_cond.entity_filter(candidate_set) == set()

        # Readiness/advisory conditions match binary_sensors without device_class=PROBLEM.
        assert phase_cond.entity_filter(candidate_set) == {phase_due.entity_id}
        assert harvest_cond.entity_filter(candidate_set) == {harvest_open.entity_id}
        assert drying_cond.entity_filter(candidate_set) == {drying_ready.entity_id}
    finally:
        for cond in (cond_risk, fault_cond, phase_cond, harvest_cond, drying_cond):
            cond.async_unload()


async def test_device_target_diagnostic_any_all_and_duration_evaluation(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify HA condition evaluation for diagnostic sensors, any/all behavior, and ``for:``."""
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id="eval_tent_1",
        title="Eval Tent",
        subentries_data=(
            ConfigSubentryData(
                data={},
                subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
                title="Eval Lung Room",
                unique_id="eval_lung_1",
            ),
        ),
    )
    entry.add_to_hass(hass)
    lung_sub_id = next(iter(entry.subentries.values())).subentry_id

    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)
    tent_device = dev_reg.async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={(DOMAIN, entry.entry_id)},
        name="Eval Tent",
    )
    lung_device = dev_reg.async_get_or_create(
        config_entry_id=entry.entry_id,
        config_subentry_id=lung_sub_id,
        identifiers={(DOMAIN, f"{entry.entry_id}_{lung_sub_id}")},
        name="Eval Lung Room",
    )

    tent_cond = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(entry.entry_id, "condensation_risk"),
        config_entry=entry,
        device_id=tent_device.id,
        original_device_class=BinarySensorDeviceClass.PROBLEM,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_object_id="eval_tent_condensation_risk",
    )
    lung_cond = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(entry.entry_id, "lung_room_mold_risk", subentry_id=lung_sub_id),
        config_entry=entry,
        config_subentry_id=lung_sub_id,
        device_id=lung_device.id,
        original_device_class=BinarySensorDeviceClass.PROBLEM,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_object_id="eval_lung_mold_risk",
    )
    phase_due = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(entry.entry_id, "phase_plan_due"),
        config_entry=entry,
        device_id=tent_device.id,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_object_id="eval_phase_plan_due",
    )
    harvest_open = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(entry.entry_id, "harvest_slot_open"),
        config_entry=entry,
        device_id=tent_device.id,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_object_id="eval_harvest_slot_open",
    )

    hass.states.async_set(
        tent_cond.entity_id,
        STATE_OFF,
        {ATTR_DEVICE_CLASS: BinarySensorDeviceClass.PROBLEM},
    )
    hass.states.async_set(
        lung_cond.entity_id,
        STATE_OFF,
        {ATTR_DEVICE_CLASS: BinarySensorDeviceClass.PROBLEM},
    )
    hass.states.async_set(phase_due.entity_id, STATE_OFF)
    hass.states.async_set(harvest_open.entity_id, STATE_OFF)

    # Single-state conditions without attribute tracking use state.last_changed directly.
    raw_phase = PhasePlanDueCondition(
        hass,
        ConditionConfig(
            target={"device_id": tent_device.id},
            options={"behavior": "any", "for": timedelta(minutes=5)},
        ),
    )
    try:
        assert raw_phase._needs_duration_tracking is False
    finally:
        raw_phase.async_unload()

    any_risk = await async_from_config(
        hass,
        {
            "condition": f"{DOMAIN}.condensation_risk",
            "target": {"device_id": [tent_device.id, lung_device.id]},
            "options": {"behavior": "any"},
        },
    )
    all_risk = await async_from_config(
        hass,
        {
            "condition": f"{DOMAIN}.condensation_risk",
            "target": {"device_id": [tent_device.id, lung_device.id]},
            "options": {"behavior": "all"},
        },
    )
    phase_for = await async_from_config(
        hass,
        {
            "condition": f"{DOMAIN}.phase_plan_due",
            "target": {"device_id": tent_device.id},
            "options": {"behavior": "any", "for": timedelta(minutes=5)},
        },
    )
    harvest_any = await async_from_config(
        hass,
        {
            "condition": f"{DOMAIN}.harvest_slot_open",
            "target": {"device_id": tent_device.id},
            "options": {"behavior": "any"},
        },
    )

    try:
        assert any_risk(hass) is False
        assert all_risk(hass) is False
        assert phase_for(hass) is False
        assert harvest_any(hass) is False

        # One device active: behavior="any" passes, behavior="all" remains False.
        hass.states.async_set(
            tent_cond.entity_id,
            STATE_ON,
            {ATTR_DEVICE_CLASS: BinarySensorDeviceClass.PROBLEM},
        )
        assert any_risk(hass) is True
        assert all_risk(hass) is False

        # Both devices active: behavior="all" now passes.
        hass.states.async_set(
            lung_cond.entity_id,
            STATE_ON,
            {ATTR_DEVICE_CLASS: BinarySensorDeviceClass.PROBLEM},
        )
        assert all_risk(hass) is True

        # Excluded states (unavailable / unknown) never count as active.
        hass.states.async_set(harvest_open.entity_id, STATE_UNAVAILABLE)
        assert harvest_any(hass) is False
        hass.states.async_set(harvest_open.entity_id, STATE_UNKNOWN)
        assert harvest_any(hass) is False
        hass.states.async_set(harvest_open.entity_id, STATE_ON)
        assert harvest_any(hass) is True

        # Duration check honors `for:` threshold via state.last_changed.
        hass.states.async_set(phase_due.entity_id, STATE_ON)
        assert phase_for(hass) is False
        freezer.tick(timedelta(minutes=4, seconds=59))
        assert phase_for(hass) is False
        freezer.tick(timedelta(seconds=2))
        assert phase_for(hass) is True
    finally:
        for checker in (any_risk, all_risk, phase_for, harvest_any):
            checker.async_unload()


def test_build_condition_class_custom_spec_and_state_isolation() -> None:
    """Verify ``_build_condition_class`` sets class metadata and isolates ``_states``."""
    problem_spec = BinaryAutomationSpec(
        key="custom_problem_check",
        unique_id_suffix="_custom_problem_check",
        problem_only=True,
    )
    advisory_spec = BinaryAutomationSpec(
        key="custom_ready_window",
        unique_id_suffix=("_custom_ready_a", "_custom_ready_b"),
        problem_only=False,
    )

    problem_cls = _build_condition_class(problem_spec)
    advisory_cls = _build_condition_class(advisory_spec)

    assert problem_cls.__name__ == "CustomProblemCheckCondition"
    assert problem_cls.__qualname__ == "CustomProblemCheckCondition"
    assert problem_cls.__doc__ is not None and "custom_problem_check" in problem_cls.__doc__
    assert problem_cls._domain_specs is PROBLEM_DOMAIN_SPECS
    assert problem_cls._primary_entities_only is False
    assert problem_cls._states == {STATE_ON}

    assert advisory_cls.__name__ == "CustomReadyWindowCondition"
    assert advisory_cls.__qualname__ == "CustomReadyWindowCondition"
    assert advisory_cls._domain_specs is ANY_BINARY_SENSOR_SPECS
    assert advisory_cls._states == {STATE_ON}

    # Mutating a dynamically built subclass's _states must not leak into any other class.
    problem_cls._states.add(STATE_OFF)
    assert advisory_cls._states == {STATE_ON}
    assert DeviceFaultCondition._states == {STATE_ON}
