"""Purpose-specific Home Assistant conditions for KrautControl."""

from __future__ import annotations

from homeassistant.const import STATE_ON
from homeassistant.core import HomeAssistant
from homeassistant.helpers.condition import Condition, EntityStateConditionBase

from .automation import (
    ANY_BINARY_SENSOR_SPECS,
    PROBLEM_DOMAIN_SPECS,
    filter_kraut_binary_entities,
)


# All conditions set _primary_entities_only = False because HA's default (True) excludes
# EntityCategory.DIAGNOSTIC binary sensors used by KrautControl.
class CondensationRiskCondition(EntityStateConditionBase):
    """Check whether a growbox or lung room currently reports condensation / mold risk."""

    _domain_specs = PROBLEM_DOMAIN_SPECS
    _states = {STATE_ON}
    _primary_entities_only = False

    def entity_filter(self, entities: set[str]) -> set[str]:
        return filter_kraut_binary_entities(
            self._hass,
            super().entity_filter(entities),
            unique_id_suffix=("_condensation_risk", "_lung_room_mold_risk"),
        )


class DarkPeriodLightLeakCondition(EntityStateConditionBase):
    """Check whether a growbox currently reports a flowering dark-period light leak."""

    _domain_specs = PROBLEM_DOMAIN_SPECS
    _states = {STATE_ON}
    _primary_entities_only = False

    def entity_filter(self, entities: set[str]) -> set[str]:
        return filter_kraut_binary_entities(
            self._hass,
            super().entity_filter(entities),
            unique_id_suffix="_dark_period_light_leak",
        )


class DeviceFaultCondition(EntityStateConditionBase):
    """Check whether a growbox currently reports a sensor, actuator, or hardware fault."""

    _domain_specs = PROBLEM_DOMAIN_SPECS
    _states = {STATE_ON}
    _primary_entities_only = False

    def entity_filter(self, entities: set[str]) -> set[str]:
        return filter_kraut_binary_entities(
            self._hass,
            super().entity_filter(entities),
            unique_id_suffix="_device_fault",
        )


class IrrigationLockoutCondition(EntityStateConditionBase):
    """Check whether an irrigation zone is currently locked out by a watchdog."""

    _domain_specs = PROBLEM_DOMAIN_SPECS
    _states = {STATE_ON}
    _primary_entities_only = False

    def entity_filter(self, entities: set[str]) -> set[str]:
        return filter_kraut_binary_entities(
            self._hass,
            super().entity_filter(entities),
            unique_id_suffix="_irrigation_lockout",
        )


class CuringBurpNeededCondition(EntityStateConditionBase):
    """Check whether a curing jar currently requires burping."""

    _domain_specs = PROBLEM_DOMAIN_SPECS
    _states = {STATE_ON}
    _primary_entities_only = False

    def entity_filter(self, entities: set[str]) -> set[str]:
        return filter_kraut_binary_entities(
            self._hass,
            super().entity_filter(entities),
            unique_id_suffix="_curing_burp_needed",
        )


class DryingEquilibriumCondition(EntityStateConditionBase):
    """Check whether a drying tent currently reports 24h steady-state jar readiness."""

    # Readiness indicator without device_class=PROBLEM, so match any binary_sensor.
    _domain_specs = ANY_BINARY_SENSOR_SPECS
    _states = {STATE_ON}
    _primary_entities_only = False

    def entity_filter(self, entities: set[str]) -> set[str]:
        return filter_kraut_binary_entities(
            self._hass,
            super().entity_filter(entities),
            unique_id_suffix="_drying_equilibrium_ready",
        )


CONDITIONS: dict[str, type[Condition]] = {
    "condensation_risk": CondensationRiskCondition,
    "dark_period_light_leak": DarkPeriodLightLeakCondition,
    "device_fault": DeviceFaultCondition,
    "irrigation_lockout": IrrigationLockoutCondition,
    "curing_burp_needed": CuringBurpNeededCondition,
    "drying_equilibrium_ready": DryingEquilibriumCondition,
}


async def async_get_conditions(hass: HomeAssistant) -> dict[str, type[Condition]]:
    """Return custom automation conditions provided by KrautControl."""
    del hass
    return CONDITIONS
