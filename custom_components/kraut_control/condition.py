"""Purpose-specific Home Assistant conditions for KrautControl."""

from __future__ import annotations

from homeassistant.const import STATE_ON
from homeassistant.core import HomeAssistant
from homeassistant.helpers.condition import Condition, EntityStateConditionBase

from .automation import (
    AUTOMATION_SPECS,
    BinaryAutomationSpec,
    filter_kraut_binary_entities,
)


def _build_condition_class(spec: BinaryAutomationSpec) -> type[EntityStateConditionBase]:
    """Build a KrautControl ``EntityStateConditionBase`` subclass from ``spec``."""
    suffix = spec.unique_id_suffix

    # _primary_entities_only = False because HA's default excludes DIAGNOSTIC binary sensors.
    class _KrautBinaryCondition(EntityStateConditionBase):
        _domain_specs = spec.domain_specs
        _states = {STATE_ON}
        _primary_entities_only = False

        def entity_filter(self, entities: set[str]) -> set[str]:
            return filter_kraut_binary_entities(
                self._hass,
                super().entity_filter(entities),
                unique_id_suffix=suffix,
            )

    _KrautBinaryCondition.__name__ = f"{spec.key.title().replace('_', '')}Condition"
    return _KrautBinaryCondition


_CONDITION_CLASSES: dict[str, type[EntityStateConditionBase]] = {
    spec.key: _build_condition_class(spec) for spec in AUTOMATION_SPECS
}
CONDITIONS: dict[str, type[Condition]] = dict(_CONDITION_CLASSES)

CondensationRiskCondition = _CONDITION_CLASSES["condensation_risk"]
DarkPeriodLightLeakCondition = _CONDITION_CLASSES["dark_period_light_leak"]
DeviceFaultCondition = _CONDITION_CLASSES["device_fault"]
IrrigationLockoutCondition = _CONDITION_CLASSES["irrigation_lockout"]
CuringBurpNeededCondition = _CONDITION_CLASSES["curing_burp_needed"]
DryingEquilibriumCondition = _CONDITION_CLASSES["drying_equilibrium_ready"]
DeviceAtCapacityCondition = _CONDITION_CLASSES["device_at_capacity"]
ActionHintActiveCondition = _CONDITION_CLASSES["action_hint_active"]
PhasePlanDueCondition = _CONDITION_CLASSES["phase_plan_due"]
HarvestSlotOpenCondition = _CONDITION_CLASSES["harvest_slot_open"]


async def async_get_conditions(hass: HomeAssistant) -> dict[str, type[Condition]]:
    """Return custom automation conditions provided by KrautControl."""
    del hass
    return CONDITIONS
