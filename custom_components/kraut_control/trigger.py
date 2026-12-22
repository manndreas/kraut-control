"""Purpose-specific Home Assistant triggers for KrautControl."""

from __future__ import annotations

from homeassistant.const import STATE_ON
from homeassistant.core import HomeAssistant
from homeassistant.helpers.trigger import EntityTargetStateTriggerBase, Trigger

from .automation import (
    AUTOMATION_SPECS,
    BinaryAutomationSpec,
    filter_kraut_binary_entities,
)


def _build_trigger_class(spec: BinaryAutomationSpec) -> type[EntityTargetStateTriggerBase]:
    """Build a KrautControl ``EntityTargetStateTriggerBase`` subclass from ``spec``."""
    suffix = spec.unique_id_suffix

    # _primary_entities_only = False because HA's default excludes DIAGNOSTIC binary sensors.
    class _KrautBinaryTrigger(EntityTargetStateTriggerBase):
        _domain_specs = spec.domain_specs
        _to_states = {STATE_ON}
        _primary_entities_only = False

        def entity_filter(self, entities: set[str]) -> set[str]:
            return filter_kraut_binary_entities(
                self._hass,
                super().entity_filter(entities),
                unique_id_suffix=suffix,
            )

    _KrautBinaryTrigger.__name__ = f"{spec.key.title().replace('_', '')}Trigger"
    return _KrautBinaryTrigger


_TRIGGER_CLASSES: dict[str, type[EntityTargetStateTriggerBase]] = {
    spec.key: _build_trigger_class(spec) for spec in AUTOMATION_SPECS
}
TRIGGERS: dict[str, type[Trigger]] = dict(_TRIGGER_CLASSES)

CondensationRiskTrigger = _TRIGGER_CLASSES["condensation_risk"]
DarkPeriodLightLeakTrigger = _TRIGGER_CLASSES["dark_period_light_leak"]
DeviceFaultTrigger = _TRIGGER_CLASSES["device_fault"]
IrrigationLockoutTrigger = _TRIGGER_CLASSES["irrigation_lockout"]
CuringBurpNeededTrigger = _TRIGGER_CLASSES["curing_burp_needed"]
DryingEquilibriumTrigger = _TRIGGER_CLASSES["drying_equilibrium_ready"]
DeviceAtCapacityTrigger = _TRIGGER_CLASSES["device_at_capacity"]
ActionHintActiveTrigger = _TRIGGER_CLASSES["action_hint_active"]
PhasePlanDueTrigger = _TRIGGER_CLASSES["phase_plan_due"]
HarvestSlotOpenTrigger = _TRIGGER_CLASSES["harvest_slot_open"]


async def async_get_triggers(hass: HomeAssistant) -> dict[str, type[Trigger]]:
    """Return custom automation triggers provided by KrautControl."""
    del hass
    return TRIGGERS
