"""Purpose-specific Home Assistant triggers for KrautControl."""

from __future__ import annotations

from collections.abc import Mapping
from types import MappingProxyType
from typing import Final, override

from homeassistant.const import STATE_ON
from homeassistant.core import HomeAssistant
from homeassistant.helpers.trigger import EntityTargetStateTriggerBase, Trigger

from .automation import (
    AUTOMATION_SPECS,
    BinaryAutomationSpec,
    filter_kraut_binary_entities,
)

__all__ = (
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


def _trigger_class_name(spec_key: str) -> str:
    """Return the PascalCase ``*Trigger`` class name for a declarative spec key."""
    return f"{spec_key.title().replace('_', '')}Trigger"


def _build_trigger_class(spec: BinaryAutomationSpec) -> type[EntityTargetStateTriggerBase]:
    """Build a KrautControl ``EntityTargetStateTriggerBase`` subclass from ``spec``."""
    suffix = spec.unique_id_suffix
    class_name = _trigger_class_name(spec.key)

    # _primary_entities_only = False because HA's default excludes DIAGNOSTIC binary sensors.
    class _KrautBinaryTrigger(EntityTargetStateTriggerBase):
        _domain_specs = spec.domain_specs
        _to_states = {STATE_ON}
        _primary_entities_only = False

        @override
        def entity_filter(self, entities: set[str]) -> set[str]:
            """Filter target entities to KrautControl binary sensors matching ``spec``."""
            return filter_kraut_binary_entities(
                self._hass,
                super().entity_filter(entities),
                unique_id_suffix=suffix,
            )

    _KrautBinaryTrigger.__name__ = class_name
    _KrautBinaryTrigger.__qualname__ = class_name
    _KrautBinaryTrigger.__doc__ = (
        f"Trigger firing when the KrautControl ``{spec.key}`` binary sensor turns on."
    )
    _KrautBinaryTrigger.entity_filter.__qualname__ = f"{class_name}.entity_filter"
    return _KrautBinaryTrigger


_TRIGGER_CLASSES: Final[Mapping[str, type[EntityTargetStateTriggerBase]]] = MappingProxyType(
    {spec.key: _build_trigger_class(spec) for spec in AUTOMATION_SPECS}
)
TRIGGERS: Final[Mapping[str, type[Trigger]]] = _TRIGGER_CLASSES

CondensationRiskTrigger: Final[type[EntityTargetStateTriggerBase]] = _TRIGGER_CLASSES[
    "condensation_risk"
]
DarkPeriodLightLeakTrigger: Final[type[EntityTargetStateTriggerBase]] = _TRIGGER_CLASSES[
    "dark_period_light_leak"
]
DeviceFaultTrigger: Final[type[EntityTargetStateTriggerBase]] = _TRIGGER_CLASSES["device_fault"]
IrrigationLockoutTrigger: Final[type[EntityTargetStateTriggerBase]] = _TRIGGER_CLASSES[
    "irrigation_lockout"
]
CuringBurpNeededTrigger: Final[type[EntityTargetStateTriggerBase]] = _TRIGGER_CLASSES[
    "curing_burp_needed"
]
DryingEquilibriumReadyTrigger: Final[type[EntityTargetStateTriggerBase]] = _TRIGGER_CLASSES[
    "drying_equilibrium_ready"
]
# Backwards-compatible alias kept for existing callers of the drying_equilibrium_ready trigger.
DryingEquilibriumTrigger: Final[type[EntityTargetStateTriggerBase]] = DryingEquilibriumReadyTrigger
DeviceAtCapacityTrigger: Final[type[EntityTargetStateTriggerBase]] = _TRIGGER_CLASSES[
    "device_at_capacity"
]
ActionHintActiveTrigger: Final[type[EntityTargetStateTriggerBase]] = _TRIGGER_CLASSES[
    "action_hint_active"
]
PhasePlanDueTrigger: Final[type[EntityTargetStateTriggerBase]] = _TRIGGER_CLASSES["phase_plan_due"]
HarvestSlotOpenTrigger: Final[type[EntityTargetStateTriggerBase]] = _TRIGGER_CLASSES[
    "harvest_slot_open"
]
FireShutdownTrigger: Final[type[EntityTargetStateTriggerBase]] = _TRIGGER_CLASSES["fire_shutdown"]


async def async_get_triggers(hass: HomeAssistant) -> dict[str, type[Trigger]]:
    """Return custom automation triggers provided by KrautControl."""
    del hass
    # Return a fresh dict so caller mutation cannot corrupt the module-level registry.
    return dict(TRIGGERS)
