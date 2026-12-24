"""Shared CoordinatorEntity base classes and DeviceInfo helpers for KrautControl."""

from __future__ import annotations

from typing import Any

from homeassistant.config_entries import ConfigSubentry
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .coordinator import KrautControlCoordinator
from .identifiers import (
    entity_unique_id,
    entry_display_name,
    growbox_device_identifier,
    subentry_device_identifier,
)


def growbox_device_info(coordinator: KrautControlCoordinator) -> DeviceInfo:
    """Return the primary Home Assistant ``DeviceInfo`` for one growbox."""
    entry = coordinator.entry
    name = entry_display_name(entry)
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
        name=entry_display_name(entry),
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


class KrautControlOptionEntity(KrautControlEntity):
    """Base for CONFIG entities persisted to ``entry.options`` or the Lung-Room subentry."""

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        entity_key: str,
        *,
        option_key: str,
        default_value: Any,
        subentry: ConfigSubentry | None = None,
        subentry_model: str = "Coupled Lung Room",
    ) -> None:
        super().__init__(
            coordinator,
            entity_key,
            subentry=subentry,
            subentry_model=subentry_model,
        )
        self._option_key = option_key
        self._default_value = default_value
        self._is_lung_room_setting = subentry is not None

    def _read_raw_value(self) -> Any:
        if self._is_lung_room_setting:
            sub = self.coordinator.lung_room_subentry
            if sub is None:
                return self._default_value
            return sub.data.get(self._option_key, self._default_value)
        return self.coordinator.entry.options.get(self._option_key, self._default_value)

    async def _async_write_value(self, value: Any) -> None:
        if self._is_lung_room_setting:
            await self.coordinator.async_update_lung_room_setting(self._option_key, value)
            return
        await self.coordinator.async_update_option_value(self._option_key, value)
