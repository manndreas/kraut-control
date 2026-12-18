"""Shared CoordinatorEntity base classes and DeviceInfo helpers for KrautControl."""

from __future__ import annotations

from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import CONF_NAME
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .const import DEFAULT_NAME
from .coordinator import KrautControlCoordinator
from .identifiers import (
    entity_unique_id,
    growbox_device_identifier,
    subentry_device_identifier,
)


def growbox_device_info(coordinator: KrautControlCoordinator) -> DeviceInfo:
    """Return the primary Home Assistant ``DeviceInfo`` for one growbox."""
    entry = coordinator.entry
    name = str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME))
    return DeviceInfo(
        identifiers={growbox_device_identifier(entry.entry_id)},
        manufacturer="KrautControl",
        model="Physics-Aware Growbox Autopilot",
        name=name,
        entry_type=DeviceEntryType.SERVICE,
    )


def subentry_device_info(
    coordinator: KrautControlCoordinator,
    subentry: ConfigSubentry,
    *,
    model: str,
) -> DeviceInfo:
    """Return a child ``DeviceInfo`` linked to the parent growbox device via ``via_device_id``."""
    entry = coordinator.entry
    # Register the parent device eagerly so via_device_id resolves even if subentries load first.
    parent = dr.async_get(coordinator.hass).async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={growbox_device_identifier(entry.entry_id)},
        manufacturer="KrautControl",
        model="Physics-Aware Growbox Autopilot",
        name=str(entry.data.get(CONF_NAME, entry.title or DEFAULT_NAME)),
        entry_type=DeviceEntryType.SERVICE,
    )
    return DeviceInfo(
        identifiers={subentry_device_identifier(entry.entry_id, subentry.subentry_id)},
        via_device_id=parent.id,
        manufacturer="KrautControl",
        model=model,
        name=subentry.title,
        entry_type=DeviceEntryType.SERVICE,
    )


class KrautControlEntity(CoordinatorEntity[KrautControlCoordinator]):
    """Base entity anchored to immutable ``entry_id`` / ``subentry_id`` identifiers."""

    _attr_has_entity_name = True

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        entity_key: str,
        *,
        subentry: ConfigSubentry | None = None,
        subentry_model: str = "KrautControl Module",
    ) -> None:
        super().__init__(coordinator)
        self._attr_unique_id = entity_unique_id(
            coordinator.entry.entry_id,
            entity_key,
            subentry_id=subentry.subentry_id if subentry is not None else None,
        )
        self._attr_device_info = (
            subentry_device_info(coordinator, subentry, model=subentry_model)
            if subentry is not None
            else growbox_device_info(coordinator)
        )
