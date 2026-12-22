"""Shared declarative specs and entity-matching helpers for triggers and conditions."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final

from homeassistant.components.binary_sensor.const import (
    DOMAIN as BINARY_SENSOR_DOMAIN,
)
from homeassistant.components.binary_sensor.const import (
    BinarySensorDeviceClass,
)
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.automation import DomainSpec

from .const import DOMAIN

PROBLEM_DOMAIN_SPECS: dict[str, DomainSpec] = {
    BINARY_SENSOR_DOMAIN: DomainSpec(device_class=BinarySensorDeviceClass.PROBLEM),
}

ANY_BINARY_SENSOR_SPECS: dict[str, DomainSpec] = {
    BINARY_SENSOR_DOMAIN: DomainSpec(),
}


@dataclass(frozen=True, slots=True)
class BinaryAutomationSpec:
    """Single source of truth for a paired KrautControl trigger and condition."""

    key: str
    unique_id_suffix: str | tuple[str, ...]
    # Readiness indicators without device_class=PROBLEM match any binary_sensor.
    problem_only: bool = True

    @property
    def domain_specs(self) -> dict[str, DomainSpec]:
        """Return HA ``DomainSpec`` filter matching this binary sensor's device class."""
        return PROBLEM_DOMAIN_SPECS if self.problem_only else ANY_BINARY_SENSOR_SPECS


AUTOMATION_SPECS: Final[tuple[BinaryAutomationSpec, ...]] = (
    BinaryAutomationSpec(
        key="condensation_risk",
        unique_id_suffix=("_condensation_risk", "_lung_room_mold_risk"),
    ),
    BinaryAutomationSpec(
        key="dark_period_light_leak",
        unique_id_suffix="_dark_period_light_leak",
    ),
    BinaryAutomationSpec(
        key="device_fault",
        unique_id_suffix="_device_fault",
    ),
    BinaryAutomationSpec(
        key="irrigation_lockout",
        unique_id_suffix="_irrigation_lockout",
    ),
    BinaryAutomationSpec(
        key="curing_burp_needed",
        unique_id_suffix="_curing_burp_needed",
    ),
    BinaryAutomationSpec(
        key="drying_equilibrium_ready",
        unique_id_suffix="_drying_equilibrium_ready",
        problem_only=False,
    ),
    BinaryAutomationSpec(
        key="device_at_capacity",
        unique_id_suffix="_actuator_at_capacity",
    ),
    BinaryAutomationSpec(
        key="action_hint_active",
        unique_id_suffix="_action_hint_active",
        problem_only=False,
    ),
    BinaryAutomationSpec(
        key="phase_plan_due",
        unique_id_suffix="_phase_plan_due",
        problem_only=False,
    ),
    BinaryAutomationSpec(
        key="harvest_slot_open",
        unique_id_suffix="_harvest_slot_open",
        problem_only=False,
    ),
)


def filter_kraut_binary_entities(
    hass: HomeAssistant,
    entity_ids: set[str],
    *,
    unique_id_suffix: str | tuple[str, ...],
) -> set[str]:
    """Keep only KrautControl binary sensors matching ``unique_id_suffix``."""
    # Match immutable unique_id suffixes (from identifiers.entity_unique_id) so user-renamed
    # entity_ids remain matched across both growbox and subentry devices.
    registry = er.async_get(hass)
    return {
        entity_id
        for entity_id in entity_ids
        if (entry := registry.async_get(entity_id)) is not None
        and entry.platform == DOMAIN
        and entry.unique_id.endswith(unique_id_suffix)
    }
