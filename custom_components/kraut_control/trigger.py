"""Purpose-specific Home Assistant triggers for KrautControl."""

from __future__ import annotations

from homeassistant.const import STATE_ON
from homeassistant.core import HomeAssistant
from homeassistant.helpers.trigger import EntityTargetStateTriggerBase, Trigger

from .automation import (
    ANY_BINARY_SENSOR_SPECS,
    PROBLEM_DOMAIN_SPECS,
    filter_kraut_binary_entities,
)


# All triggers set _primary_entities_only = False because HA's default (True) excludes
# EntityCategory.DIAGNOSTIC binary sensors used by KrautControl.
class CondensationRiskTrigger(EntityTargetStateTriggerBase):
    """Trigger when a growbox or lung room reports condensation or mold risk."""

    _domain_specs = PROBLEM_DOMAIN_SPECS
    _to_states = {STATE_ON}
    _primary_entities_only = False

    def entity_filter(self, entities: set[str]) -> set[str]:
        return filter_kraut_binary_entities(
            self._hass,
            super().entity_filter(entities),
            unique_id_suffix=("_condensation_risk", "_lung_room_mold_risk"),
        )


class DarkPeriodLightLeakTrigger(EntityTargetStateTriggerBase):
    """Trigger when a tent door opens during a photoperiod flowering dark period."""

    _domain_specs = PROBLEM_DOMAIN_SPECS
    _to_states = {STATE_ON}
    _primary_entities_only = False

    def entity_filter(self, entities: set[str]) -> set[str]:
        return filter_kraut_binary_entities(
            self._hass,
            super().entity_filter(entities),
            unique_id_suffix="_dark_period_light_leak",
        )


class DeviceFaultTrigger(EntityTargetStateTriggerBase):
    """Trigger when a growbox reports a sensor, actuator, or appliance fault."""

    _domain_specs = PROBLEM_DOMAIN_SPECS
    _to_states = {STATE_ON}
    _primary_entities_only = False

    def entity_filter(self, entities: set[str]) -> set[str]:
        return filter_kraut_binary_entities(
            self._hass,
            super().entity_filter(entities),
            unique_id_suffix="_device_fault",
        )


class IrrigationLockoutTrigger(EntityTargetStateTriggerBase):
    """Trigger when an irrigation zone latches any of the 5 safety watchdogs."""

    _domain_specs = PROBLEM_DOMAIN_SPECS
    _to_states = {STATE_ON}
    _primary_entities_only = False

    def entity_filter(self, entities: set[str]) -> set[str]:
        return filter_kraut_binary_entities(
            self._hass,
            super().entity_filter(entities),
            unique_id_suffix="_irrigation_lockout",
        )


class CuringBurpNeededTrigger(EntityTargetStateTriggerBase):
    """Trigger when a curing jar or Grove Bag exceeds its burp RH threshold."""

    _domain_specs = PROBLEM_DOMAIN_SPECS
    _to_states = {STATE_ON}
    _primary_entities_only = False

    def entity_filter(self, entities: set[str]) -> set[str]:
        return filter_kraut_binary_entities(
            self._hass,
            super().entity_filter(entities),
            unique_id_suffix="_curing_burp_needed",
        )


class DryingEquilibriumTrigger(EntityTargetStateTriggerBase):
    """Trigger when a drying tent reaches 24h steady-state jar readiness."""

    # Readiness indicator without device_class=PROBLEM, so match any binary_sensor.
    _domain_specs = ANY_BINARY_SENSOR_SPECS
    _to_states = {STATE_ON}
    _primary_entities_only = False

    def entity_filter(self, entities: set[str]) -> set[str]:
        return filter_kraut_binary_entities(
            self._hass,
            super().entity_filter(entities),
            unique_id_suffix="_drying_equilibrium_ready",
        )


TRIGGERS: dict[str, type[Trigger]] = {
    "condensation_risk": CondensationRiskTrigger,
    "dark_period_light_leak": DarkPeriodLightLeakTrigger,
    "device_fault": DeviceFaultTrigger,
    "irrigation_lockout": IrrigationLockoutTrigger,
    "curing_burp_needed": CuringBurpNeededTrigger,
    "drying_equilibrium_ready": DryingEquilibriumTrigger,
}


async def async_get_triggers(hass: HomeAssistant) -> dict[str, type[Trigger]]:
    """Return custom automation triggers provided by KrautControl."""
    del hass
    return TRIGGERS
