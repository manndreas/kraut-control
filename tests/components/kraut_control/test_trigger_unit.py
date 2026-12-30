"""Unit and live HA integration tests for KrautControl automation triggers."""

from __future__ import annotations

import asyncio
import inspect
from collections.abc import Mapping
from datetime import timedelta
from types import MappingProxyType
from typing import cast

import pytest
from homeassistant.components.binary_sensor import BinarySensorDeviceClass
from homeassistant.components.binary_sensor.const import DOMAIN as BINARY_SENSOR_DOMAIN
from homeassistant.const import (
    STATE_OFF,
    STATE_ON,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
    EntityCategory,
)
from homeassistant.core import Context, HomeAssistant, callback
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.trigger import (
    EntityTargetStateTriggerBase,
    Trigger,
    TriggerConfig,
    async_validate_trigger_config,
)
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control import trigger as trigger_mod
from custom_components.kraut_control.automation import AUTOMATION_SPECS, BinaryAutomationSpec
from custom_components.kraut_control.const import DOMAIN
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.trigger import (
    TRIGGERS,
    ActionHintActiveTrigger,
    CondensationRiskTrigger,
    CuringBurpNeededTrigger,
    DarkPeriodLightLeakTrigger,
    DeviceAtCapacityTrigger,
    DeviceFaultTrigger,
    DryingEquilibriumReadyTrigger,
    DryingEquilibriumTrigger,
    FireShutdownTrigger,
    HarvestSlotOpenTrigger,
    IrrigationLockoutTrigger,
    PhasePlanDueTrigger,
    _build_trigger_class,
    async_get_triggers,
)


def test_exports_aliases_and_class_metadata() -> None:
    """Verify RUF022-sorted ``__all__``, alias parity, metadata, and per-class state isolation."""
    expected_exports = (
        "TRIGGERS",
        "ActionHintActiveTrigger",
        "CondensationRiskTrigger",
        "CuringBurpNeededTrigger",
        "DarkPeriodLightLeakTrigger",
        "DeviceAtCapacityTrigger",
        "DeviceFaultTrigger",
        "DryingEquilibriumReadyTrigger",
        "DryingEquilibriumTrigger",
        "FireShutdownTrigger",
        "HarvestSlotOpenTrigger",
        "IrrigationLockoutTrigger",
        "PhasePlanDueTrigger",
        "async_get_triggers",
    )
    assert trigger_mod.__all__ == expected_exports

    alias_by_key: dict[str, type[EntityTargetStateTriggerBase]] = {
        "condensation_risk": CondensationRiskTrigger,
        "dark_period_light_leak": DarkPeriodLightLeakTrigger,
        "device_fault": DeviceFaultTrigger,
        "irrigation_lockout": IrrigationLockoutTrigger,
        "curing_burp_needed": CuringBurpNeededTrigger,
        "drying_equilibrium_ready": DryingEquilibriumReadyTrigger,
        "device_at_capacity": DeviceAtCapacityTrigger,
        "action_hint_active": ActionHintActiveTrigger,
        "phase_plan_due": PhasePlanDueTrigger,
        "harvest_slot_open": HarvestSlotOpenTrigger,
        "fire_shutdown": FireShutdownTrigger,
    }
    assert set(alias_by_key) == {spec.key for spec in AUTOMATION_SPECS} == set(TRIGGERS)
    assert DryingEquilibriumTrigger is DryingEquilibriumReadyTrigger

    base_filter_sig = inspect.signature(
        EntityTargetStateTriggerBase.entity_filter,
        eval_str=True,
    )
    seen_classes: set[type[Trigger]] = set()
    seen_to_states_ids: set[int] = set()

    for spec in AUTOMATION_SPECS:
        trig_cls = TRIGGERS[spec.key]
        assert trig_cls is alias_by_key[spec.key]
        assert issubclass(trig_cls, EntityTargetStateTriggerBase)
        assert trig_cls not in seen_classes
        seen_classes.add(trig_cls)

        expected_name = f"{spec.key.title().replace('_', '')}Trigger"
        assert trig_cls.__name__ == expected_name
        assert trig_cls.__qualname__ == expected_name
        assert trig_cls.__module__ == trigger_mod.__name__
        assert trig_cls.__doc__ is not None and spec.key in trig_cls.__doc__
        assert trig_cls.entity_filter.__qualname__ == f"{expected_name}.entity_filter"
        assert getattr(trigger_mod, trig_cls.__qualname__) is trig_cls

        assert trig_cls._domain_specs is spec.domain_specs
        assert trig_cls._to_states == {STATE_ON}
        assert type(trig_cls._to_states) is set
        assert id(trig_cls._to_states) not in seen_to_states_ids
        seen_to_states_ids.add(id(trig_cls._to_states))
        assert trig_cls._primary_entities_only is False
        assert inspect.signature(trig_cls.entity_filter, eval_str=True) == base_filter_sig


async def test_triggers_immutability_and_async_get_triggers_returns_fresh_copy(
    hass: HomeAssistant,
) -> None:
    """Verify ``TRIGGERS`` is read-only and caller mutation cannot corrupt future lookups."""
    assert isinstance(TRIGGERS, MappingProxyType)
    with pytest.raises(TypeError):
        cast(dict[str, type[Trigger]], TRIGGERS)["injected"] = CondensationRiskTrigger

    first = await async_get_triggers(hass)
    second = await async_get_triggers(hass)

    assert type(first) is dict
    assert type(second) is dict
    assert first == second == dict(TRIGGERS)
    assert first is not second

    first["injected"] = CondensationRiskTrigger
    first.pop("device_fault")

    third = await async_get_triggers(hass)
    assert "injected" not in TRIGGERS
    assert "device_fault" in TRIGGERS
    assert third == dict(TRIGGERS)


def test_build_trigger_class_custom_spec_metadata_and_isolation() -> None:
    """Verify ``_build_trigger_class`` sets clean metadata and isolates mutable state."""
    problem_spec = BinaryAutomationSpec(
        key="custom_mold_alert",
        unique_id_suffix=("_custom_mold", "_alt_mold"),
        problem_only=True,
    )
    advisory_spec = BinaryAutomationSpec(
        key="custom_ready_window",
        unique_id_suffix="_custom_ready_window",
        problem_only=False,
    )

    problem_cls = _build_trigger_class(problem_spec)
    advisory_cls = _build_trigger_class(advisory_spec)

    assert problem_cls.__name__ == "CustomMoldAlertTrigger"
    assert problem_cls.__qualname__ == "CustomMoldAlertTrigger"
    assert problem_cls.entity_filter.__qualname__ == "CustomMoldAlertTrigger.entity_filter"
    assert problem_cls._domain_specs is problem_spec.domain_specs
    assert problem_cls._to_states == {STATE_ON}
    assert problem_cls._primary_entities_only is False

    assert advisory_cls.__name__ == "CustomReadyWindowTrigger"
    assert advisory_cls.__qualname__ == "CustomReadyWindowTrigger"
    assert advisory_cls.entity_filter.__qualname__ == "CustomReadyWindowTrigger.entity_filter"
    assert advisory_cls._domain_specs is advisory_spec.domain_specs
    assert advisory_cls._to_states == {STATE_ON}
    assert advisory_cls._primary_entities_only is False

    # Mutating _to_states on one synthetic trigger class must not affect another.
    problem_cls._to_states.add("custom_state")
    assert advisory_cls._to_states == {STATE_ON}


def test_entity_filter_enforces_platform_unique_id_and_disabled(
    hass: HomeAssistant,
) -> None:
    """Verify KrautControl unique_id filtering excludes disabled/foreign sensors and allows custom device_class."""
    ent_reg = er.async_get(hass)
    config_entry = MockConfigEntry(domain=DOMAIN, entry_id="tent_filter_unit", title="Filter Tent")
    config_entry.add_to_hass(hass)

    fault_problem = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(config_entry.entry_id, "device_fault"),
        config_entry=config_entry,
        original_device_class=BinarySensorDeviceClass.PROBLEM,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_object_id="renamed_tent_fault_alarm",
    )
    fault_custom_class = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        "orphan_device_fault",
        original_device_class=BinarySensorDeviceClass.RUNNING,
        suggested_object_id="custom_class_device_fault",
    )
    fault_disabled = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        "disabled_orphan_device_fault",
        original_device_class=BinarySensorDeviceClass.PROBLEM,
        disabled_by=er.RegistryEntryDisabler.USER,
        suggested_object_id="disabled_device_fault",
    )
    foreign_problem = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        "other_integration",
        entity_unique_id(config_entry.entry_id, "device_fault"),
        original_device_class=BinarySensorDeviceClass.PROBLEM,
        suggested_object_id="foreign_device_fault",
    )
    sensor_wrong_domain = ent_reg.async_get_or_create(
        "sensor",
        DOMAIN,
        entity_unique_id(config_entry.entry_id, "device_fault"),
        config_entry=config_entry,
        suggested_object_id="sensor_device_fault",
    )
    phase_due = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(config_entry.entry_id, "phase_plan_due"),
        config_entry=config_entry,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_object_id="custom_phase_plan_due",
    )
    phase_due_collision = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(config_entry.entry_id, "extra_phase_plan_due"),
        config_entry=config_entry,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_object_id="extra_phase_plan_due",
    )
    harvest_open = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(config_entry.entry_id, "harvest_slot_open"),
        config_entry=config_entry,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_object_id="custom_harvest_slot_open",
    )
    drying_ready = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(config_entry.entry_id, "drying_equilibrium_ready"),
        config_entry=config_entry,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_object_id="custom_drying_equilibrium_ready",
    )

    candidates = {
        fault_problem.entity_id,
        fault_custom_class.entity_id,
        fault_disabled.entity_id,
        foreign_problem.entity_id,
        sensor_wrong_domain.entity_id,
        phase_due.entity_id,
        phase_due_collision.entity_id,
        harvest_open.entity_id,
        drying_ready.entity_id,
    }
    target = {"entity_id": sorted(candidates)}

    fault_trigger = DeviceFaultTrigger(
        hass,
        TriggerConfig(key=f"{DOMAIN}.device_fault", target=target, options={}),
    )
    assert fault_trigger.entity_filter(candidates) == {
        fault_problem.entity_id,
        fault_custom_class.entity_id,
    }
    assert fault_trigger.entity_filter(set()) == set()

    # User-overridden device_class on the config-entry-bound alert sensor still matches.
    ent_reg.async_update_entity(
        fault_problem.entity_id,
        device_class=BinarySensorDeviceClass.SAFETY,
    )
    assert fault_trigger.entity_filter(candidates) == {
        fault_problem.entity_id,
        fault_custom_class.entity_id,
    }

    phase_trigger = PhasePlanDueTrigger(
        hass,
        TriggerConfig(key=f"{DOMAIN}.phase_plan_due", target=target, options={}),
    )
    assert phase_trigger.entity_filter(candidates) == {phase_due.entity_id}

    harvest_trigger = HarvestSlotOpenTrigger(
        hass,
        TriggerConfig(key=f"{DOMAIN}.harvest_slot_open", target=target, options={}),
    )
    assert harvest_trigger.entity_filter(candidates) == {harvest_open.entity_id}

    drying_trigger = DryingEquilibriumTrigger(
        hass,
        TriggerConfig(key=f"{DOMAIN}.drying_equilibrium_ready", target=target, options={}),
    )
    assert drying_trigger.entity_filter(candidates) == {drying_ready.entity_id}


async def test_device_targeted_diagnostic_trigger_transitions_and_validation(
    hass: HomeAssistant,
) -> None:
    """Verify device-targeted triggers track DIAGNOSTIC sensors and fire only on valid edges."""
    config_entry = MockConfigEntry(domain=DOMAIN, entry_id="tent_live_trig", title="Live Tent")
    config_entry.add_to_hass(hass)

    dev_reg = dr.async_get(hass)
    device = dev_reg.async_get_or_create(
        config_entry_id=config_entry.entry_id,
        identifiers={(DOMAIN, config_entry.entry_id)},
        name="Live Tent",
    )

    ent_reg = er.async_get(hass)
    phase_due = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(config_entry.entry_id, "phase_plan_due"),
        config_entry=config_entry,
        device_id=device.id,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_object_id="live_tent_phase_plan_due",
    )
    harvest_open = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(config_entry.entry_id, "harvest_slot_open"),
        config_entry=config_entry,
        device_id=device.id,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_object_id="live_tent_harvest_slot_open",
    )

    validated = await async_validate_trigger_config(
        hass,
        [
            {
                "platform": f"{DOMAIN}.phase_plan_due",
                "target": {"device_id": device.id},
                "options": {"behavior": "each", "for": "00:00:00"},
            },
            {
                "platform": f"{DOMAIN}.harvest_slot_open",
                "target": {"device_id": device.id},
                "options": {"behavior": "first", "for": "00:00:05"},
            },
        ],
    )
    assert len(validated) == 2
    assert validated[1]["options"]["for"] == timedelta(seconds=5)

    hass.states.async_set(phase_due.entity_id, STATE_UNAVAILABLE)
    hass.states.async_set(harvest_open.entity_id, STATE_OFF)

    fired_payloads: list[tuple[Mapping[str, object], str]] = []

    @callback
    def record_action(
        extra_trigger_payload: Mapping[str, object],
        description: str,
        context: Context | None = None,
    ) -> asyncio.Task[None]:
        del context
        fired_payloads.append((dict(extra_trigger_payload), description))
        return hass.async_create_task(asyncio.sleep(0))

    phase_trigger = PhasePlanDueTrigger(
        hass,
        TriggerConfig(
            key=f"{DOMAIN}.phase_plan_due",
            target={"device_id": device.id},
            options={"behavior": "each"},
        ),
    )
    unsub = await phase_trigger.async_attach_runner(record_action)
    try:
        # Startup/recovery edges from unavailable or unknown must never fire spuriously.
        hass.states.async_set(phase_due.entity_id, STATE_ON)
        await hass.async_block_till_done()
        assert fired_payloads == []

        hass.states.async_set(phase_due.entity_id, STATE_UNKNOWN)
        await hass.async_block_till_done()
        hass.states.async_set(phase_due.entity_id, STATE_ON)
        await hass.async_block_till_done()
        assert fired_payloads == []

        # Turning off and turning on an unrelated sensor on the same device must not fire.
        hass.states.async_set(phase_due.entity_id, STATE_OFF)
        hass.states.async_set(harvest_open.entity_id, STATE_ON)
        await hass.async_block_till_done()
        assert fired_payloads == []

        # Genuine off -> on transition on the DIAGNOSTIC binary sensor fires once.
        hass.states.async_set(phase_due.entity_id, STATE_ON, {"overdue_days": 1})
        await hass.async_block_till_done()
        assert len(fired_payloads) == 1
        assert fired_payloads[0][0]["entity_id"] == phase_due.entity_id

        # Attribute update while already on must not re-fire.
        hass.states.async_set(phase_due.entity_id, STATE_ON, {"overdue_days": 2})
        await hass.async_block_till_done()
        assert len(fired_payloads) == 1
    finally:
        unsub()


async def test_trigger_ignores_disabled_entities_and_fires_for_custom_device_class(
    hass: HomeAssistant,
) -> None:
    """Verify disabled alert sensors do not fire triggers while custom device_class sensors do."""
    config_entry = MockConfigEntry(domain=DOMAIN, entry_id="tent_custom_trig", title="Custom Tent")
    config_entry.add_to_hass(hass)

    dev_reg = dr.async_get(hass)
    device = dev_reg.async_get_or_create(
        config_entry_id=config_entry.entry_id,
        identifiers={(DOMAIN, config_entry.entry_id)},
        name="Custom Tent",
    )

    ent_reg = er.async_get(hass)
    custom_fault = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(config_entry.entry_id, "device_fault"),
        config_entry=config_entry,
        device_id=device.id,
        original_device_class=BinarySensorDeviceClass.SAFETY,
        entity_category=EntityCategory.DIAGNOSTIC,
        suggested_object_id="custom_dc_fault_sensor",
    )
    disabled_leak = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        DOMAIN,
        entity_unique_id(config_entry.entry_id, "dark_period_light_leak"),
        config_entry=config_entry,
        device_id=device.id,
        original_device_class=BinarySensorDeviceClass.PROBLEM,
        entity_category=EntityCategory.DIAGNOSTIC,
        disabled_by=er.RegistryEntryDisabler.USER,
        suggested_object_id="disabled_leak_sensor",
    )

    hass.states.async_set(custom_fault.entity_id, STATE_OFF)
    hass.states.async_set(disabled_leak.entity_id, STATE_OFF)

    fired_entities: list[str] = []

    @callback
    def record_action(
        extra_trigger_payload: Mapping[str, object],
        description: str,
        context: Context | None = None,
    ) -> asyncio.Task[None]:
        del description, context
        fired_entities.append(str(extra_trigger_payload["entity_id"]))
        return hass.async_create_task(asyncio.sleep(0))

    fault_trigger = DeviceFaultTrigger(
        hass,
        TriggerConfig(
            key=f"{DOMAIN}.device_fault",
            target={"device_id": device.id},
            options={"behavior": "each"},
        ),
    )
    leak_trigger = DarkPeriodLightLeakTrigger(
        hass,
        TriggerConfig(
            key=f"{DOMAIN}.dark_period_light_leak",
            target={"device_id": device.id},
            options={"behavior": "each"},
        ),
    )
    unsub_fault = await fault_trigger.async_attach_runner(record_action)
    unsub_leak = await leak_trigger.async_attach_runner(record_action)
    try:
        hass.states.async_set(disabled_leak.entity_id, STATE_ON)
        hass.states.async_set(custom_fault.entity_id, STATE_ON)
        await hass.async_block_till_done()
        assert fired_entities == [custom_fault.entity_id]
    finally:
        unsub_fault()
        unsub_leak()
