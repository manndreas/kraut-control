"""Shared CoordinatorEntity base classes and DeviceInfo helpers for KrautControl."""

from __future__ import annotations

from typing import Final

from homeassistant.config_entries import ConfigSubentry
from homeassistant.core import callback
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.update_coordinator import CoordinatorEntity

from .auth import async_require_admin_if_user
from .coercion import opt_str
from .const import SUBENTRY_TYPE_LUNG_ROOM
from .coordinator import KrautControlCoordinator
from .identifiers import (
    entity_unique_id,
    entry_display_name,
    growbox_device_identifier,
    subentry_device_identifier,
)

__all__ = [
    "KrautControlEntity",
    "KrautControlOptionEntity",
    "always_supported",
    "growbox_device_info",
    "subentry_device_info",
]

_DEVICE_MANUFACTURER: Final = "KrautControl"
_GROWBOX_DEVICE_MODEL: Final = "Physics-Aware Growbox Autopilot"
_DEFAULT_SUBENTRY_MODEL: Final = "KrautControl Module"
_LUNG_ROOM_DEVICE_MODEL: Final = "Coupled Lung Room"
_UNSET_SIGNATURE: Final = object()


def always_supported(_coordinator: KrautControlCoordinator) -> bool:
    """Default entity-description capability predicate for always-present entities."""
    return True


def growbox_device_info(coordinator: KrautControlCoordinator) -> DeviceInfo:
    """Return the primary Home Assistant ``DeviceInfo`` for one growbox."""
    entry = coordinator.entry
    return DeviceInfo(
        identifiers={growbox_device_identifier(entry.entry_id)},
        manufacturer=_DEVICE_MANUFACTURER,
        model=_GROWBOX_DEVICE_MODEL,
        name=entry_display_name(entry),
        entry_type=DeviceEntryType.SERVICE,
    )


def _ensure_parent_device_id(coordinator: KrautControlCoordinator) -> str | None:
    """Register the parent growbox device eagerly and return its registry ID when possible."""
    entry = coordinator.entry
    hass = coordinator.hass
    # Skip registry mutation if the entry was removed concurrently or not yet registered.
    if hass.config_entries.async_get_entry(entry.entry_id) is None:
        return None
    # Register the parent device eagerly so via_device_id resolves even if subentries load first.
    parent = dr.async_get(hass).async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={growbox_device_identifier(entry.entry_id)},
        manufacturer=_DEVICE_MANUFACTURER,
        model=_GROWBOX_DEVICE_MODEL,
        name=entry_display_name(entry),
        entry_type=DeviceEntryType.SERVICE,
    )
    return parent.id


def subentry_device_info(
    coordinator: KrautControlCoordinator,
    subentry: ConfigSubentry,
    *,
    model: str,
) -> DeviceInfo:
    """Return a child ``DeviceInfo`` linked to the parent growbox device via ``via_device_id``."""
    entry = coordinator.entry
    # Validate identifiers before mutating the device registry with an eager parent entry.
    child_identifier = subentry_device_identifier(entry.entry_id, subentry.subentry_id)
    resolved_model = opt_str(model) or _DEFAULT_SUBENTRY_MODEL
    info = DeviceInfo(
        identifiers={child_identifier},
        manufacturer=_DEVICE_MANUFACTURER,
        model=resolved_model,
        name=opt_str(subentry.title) or resolved_model,
        entry_type=DeviceEntryType.SERVICE,
    )
    if (parent_id := _ensure_parent_device_id(coordinator)) is not None:
        info.via_device_id = parent_id
    return info


class KrautControlEntity(CoordinatorEntity[KrautControlCoordinator]):
    """Base entity anchored to immutable ``entry_id`` / ``subentry_id`` identifiers."""

    _attr_has_entity_name = True

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        entity_key: str,
        *,
        subentry: ConfigSubentry | None = None,
        subentry_model: str = _DEFAULT_SUBENTRY_MODEL,
    ) -> None:
        """Bind the entity to an immutable ``unique_id`` and growbox or subentry ``DeviceInfo``."""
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
        self._last_write_signature: object = _UNSET_SIGNATURE
        self._pending_write_signature: object = _UNSET_SIGNATURE

    def _write_signature(self) -> object:
        """Return a low-churn state write signature, or ``None`` to write on every update."""
        return None

    @callback
    def _async_write_ha_state(self) -> None:
        """Record the latest write signature whenever Home Assistant writes entity state."""
        super()._async_write_ha_state()
        if self._pending_write_signature is not _UNSET_SIGNATURE:
            self._last_write_signature = self._pending_write_signature
        elif (sig := self._write_signature()) is not None:
            self._last_write_signature = sig

    @callback
    def _handle_coordinator_update(self) -> None:
        """Skip redundant state writes when a subclass write signature is unchanged."""
        # HA Recorder inserts a states row for every EVENT_STATE_CHANGED even when only
        # _unrecorded_attributes changed; gating avoids redundant rows and calendar churn.
        if (sig := self._write_signature()) is None:
            super()._handle_coordinator_update()
            return
        if sig == self._last_write_signature:
            return
        self._pending_write_signature = sig
        try:
            super()._handle_coordinator_update()
        finally:
            self._pending_write_signature = _UNSET_SIGNATURE


class KrautControlOptionEntity(KrautControlEntity):
    """Base for CONFIG entities persisted to ``entry.options`` or the Lung-Room subentry."""

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        entity_key: str,
        *,
        option_key: str,
        default_value: object,
        subentry: ConfigSubentry | None = None,
        subentry_model: str = _LUNG_ROOM_DEVICE_MODEL,
    ) -> None:
        """Initialize an option-backed entity targeting ``entry.options`` or a Lung Room."""
        if not option_key.strip():
            msg = "option_key must be a non-empty string"
            raise ValueError(msg)
        if subentry is not None and subentry.subentry_type != SUBENTRY_TYPE_LUNG_ROOM:
            msg = (
                f"KrautControlOptionEntity only supports {SUBENTRY_TYPE_LUNG_ROOM!r} "
                f"subentries, got {subentry.subentry_type!r}"
            )
            raise ValueError(msg)
        super().__init__(
            coordinator,
            entity_key,
            subentry=subentry,
            subentry_model=subentry_model,
        )
        self._option_key = option_key
        self._default_value: object = default_value
        self._lung_room_subentry_id: str | None = (
            subentry.subentry_id if subentry is not None else None
        )
        self._is_lung_room_setting = subentry is not None

    def _active_lung_room_subentry(self) -> ConfigSubentry | None:
        """Return the backing Lung-Room subentry if it is still attached to the entry."""
        sub = self.coordinator.lung_room_subentry
        if sub is None or sub.subentry_id != self._lung_room_subentry_id:
            return None
        return sub

    @property
    def available(self) -> bool:
        """Return True when the coordinator is healthy and the backing target exists."""
        if not super().available:
            return False
        if self._is_lung_room_setting:
            return self._active_lung_room_subentry() is not None
        return True

    def _read_raw_value(self) -> object:
        """Read the raw stored value, falling back to ``_default_value`` if absent or ``None``."""
        if self._is_lung_room_setting:
            sub = self._active_lung_room_subentry()
            if sub is None:
                return self._default_value
            raw: object = sub.data.get(self._option_key)
        else:
            raw = self.coordinator.entry.options.get(self._option_key)
        # Treat explicit None as unset so switches with default=True match coordinator coercion.
        return self._default_value if raw is None else raw

    async def _async_require_admin(self) -> None:
        """Reject interactive non-admin writes to CONFIG option entities."""
        hass = self.hass if self.hass is not None else self.coordinator.hass
        await async_require_admin_if_user(
            hass,
            self._context,
            entity_id=self.entity_id,
        )

    async def _async_write_value(self, value: object) -> None:
        """Persist an updated setting value to the Lung-Room subentry or ``entry.options``."""
        await self._async_require_admin()
        if self._is_lung_room_setting:
            if not isinstance(value, (bool, int, float)):
                msg = (
                    f"Lung-room setting {self._option_key!r} requires a numeric or boolean "
                    f"value, got {type(value).__name__}"
                )
                raise TypeError(msg)
            if self._active_lung_room_subentry() is None:
                return
            await self.coordinator.async_update_lung_room_setting(self._option_key, value)
            return
        await self.coordinator.async_update_option_value(self._option_key, value)
