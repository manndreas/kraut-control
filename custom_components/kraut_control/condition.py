"""Purpose-specific Home Assistant conditions for KrautControl."""

from __future__ import annotations

from collections.abc import Mapping
from types import MappingProxyType
from typing import ClassVar, Final, override

from homeassistant.const import STATE_ON
from homeassistant.core import HomeAssistant, State
from homeassistant.helpers.condition import Condition, EntityStateConditionBase

from .automation import (
    AUTOMATION_SPECS,
    BinaryAutomationSpec,
    filter_kraut_binary_entities,
)

__all__ = (
    "CONDITIONS",
    "ActionHintActiveCondition",
    "CondensationRiskCondition",
    "CuringBurpNeededCondition",
    "DarkPeriodLightLeakCondition",
    "DeviceAtCapacityCondition",
    "DeviceFaultCondition",
    "DryingEquilibriumCondition",
    "DryingEquilibriumReadyCondition",
    "FireShutdownCondition",
    "HarvestSlotOpenCondition",
    "IrrigationLockoutCondition",
    "PhasePlanDueCondition",
    "async_get_conditions",
)


class _KrautBinaryConditionBase(EntityStateConditionBase):
    """Shared base for KrautControl binary-sensor state conditions."""

    # HA's default excludes DIAGNOSTIC binary sensors; KrautControl alerts use DIAGNOSTIC.
    _primary_entities_only = False
    _unique_id_suffix: ClassVar[str | tuple[str, ...]]

    @override
    def entity_filter(self, entities: set[str]) -> set[str]:
        """Filter entities by domain and KrautControl binary sensor unique_id."""
        return filter_kraut_binary_entities(
            self._hass,
            super().entity_filter(entities),
            unique_id_suffix=self._unique_id_suffix,
        )

    @override
    def _check_all_match_state(self, states: list[State]) -> bool:
        """Fail closed when no enabled matching entities remain instead of vacuous ``all([])``."""
        if not states:
            return False
        return super()._check_all_match_state(states)


def _build_condition_class(spec: BinaryAutomationSpec) -> type[EntityStateConditionBase]:
    """Build a KrautControl ``EntityStateConditionBase`` subclass from ``spec``."""
    class_name = f"{spec.key.title().replace('_', '')}Condition"

    class _KrautBinaryCondition(_KrautBinaryConditionBase):
        _domain_specs = spec.domain_specs
        # EntityStateConditionBase expects set[str | bool]; keep a fresh set per subclass.
        _states: set[str | bool] = {STATE_ON}
        _unique_id_suffix = spec.unique_id_suffix

    _KrautBinaryCondition.__name__ = class_name
    _KrautBinaryCondition.__qualname__ = class_name
    _KrautBinaryCondition.__doc__ = (
        f"Condition checking whether KrautControl ``{spec.key}`` is active."
    )
    return _KrautBinaryCondition


_CONDITION_CLASSES: Final[Mapping[str, type[EntityStateConditionBase]]] = MappingProxyType(
    {spec.key: _build_condition_class(spec) for spec in AUTOMATION_SPECS}
)
CONDITIONS: Final[Mapping[str, type[Condition]]] = _CONDITION_CLASSES

CondensationRiskCondition: Final[type[EntityStateConditionBase]] = _CONDITION_CLASSES[
    "condensation_risk"
]
DarkPeriodLightLeakCondition: Final[type[EntityStateConditionBase]] = _CONDITION_CLASSES[
    "dark_period_light_leak"
]
DeviceFaultCondition: Final[type[EntityStateConditionBase]] = _CONDITION_CLASSES["device_fault"]
IrrigationLockoutCondition: Final[type[EntityStateConditionBase]] = _CONDITION_CLASSES[
    "irrigation_lockout"
]
CuringBurpNeededCondition: Final[type[EntityStateConditionBase]] = _CONDITION_CLASSES[
    "curing_burp_needed"
]
DryingEquilibriumReadyCondition: Final[type[EntityStateConditionBase]] = _CONDITION_CLASSES[
    "drying_equilibrium_ready"
]
# Keep the shorter pre-existing alias for backwards compatibility with existing imports.
DryingEquilibriumCondition: Final[type[EntityStateConditionBase]] = DryingEquilibriumReadyCondition
DeviceAtCapacityCondition: Final[type[EntityStateConditionBase]] = _CONDITION_CLASSES[
    "device_at_capacity"
]
ActionHintActiveCondition: Final[type[EntityStateConditionBase]] = _CONDITION_CLASSES[
    "action_hint_active"
]
PhasePlanDueCondition: Final[type[EntityStateConditionBase]] = _CONDITION_CLASSES["phase_plan_due"]
HarvestSlotOpenCondition: Final[type[EntityStateConditionBase]] = _CONDITION_CLASSES[
    "harvest_slot_open"
]
FireShutdownCondition: Final[type[EntityStateConditionBase]] = _CONDITION_CLASSES["fire_shutdown"]


async def async_get_conditions(hass: HomeAssistant) -> dict[str, type[Condition]]:
    """Return a shallow copy of custom automation conditions provided by KrautControl."""
    del hass
    return dict(CONDITIONS)
