"""Shared entity-matching helpers for KrautControl triggers and conditions."""

from __future__ import annotations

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
