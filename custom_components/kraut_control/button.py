"""Primary tending and override recovery buttons for KrautControl."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any, Final, cast

from homeassistant.components.button import ButtonEntity, ButtonEntityDescription
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import EntityCategory
from homeassistant.core import Context, HomeAssistant, callback
from homeassistant.exceptions import Unauthorized
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .auth import async_require_admin_if_user
from .bindings import has_role_binding
from .const import (
    CONF_FIRE_DETECTORS,
    CONF_ROOM_FIRE_DETECTORS,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
)
from .coordinator import KrautControlCoordinator
from .engine.models import ActuatorRole
from .entity import KrautControlEntity
from .models import KrautControlConfigEntry
from .telemetry import _iter_entity_ids

__all__ = [
    "BUTTON_DESCRIPTIONS",
    "IRRIGATION_BUTTON_DESCRIPTIONS",
    "PARALLEL_UPDATES",
    "KrautControlButton",
    "KrautControlButtonDescription",
    "KrautControlSubentryButton",
    "KrautControlSubentryButtonDescription",
    "async_setup_entry",
]

PARALLEL_UPDATES: Final = 0
_IRRIGATION_ZONE_MODEL: Final = "Modular Irrigation Zone"


def _always_supported(_coordinator: KrautControlCoordinator) -> bool:
    """Return True for buttons that do not require optional actuator bindings."""
    return True


def _has_grow_light(coordinator: KrautControlCoordinator) -> bool:
    """Return True when the growbox has a bound grow light."""
    return has_role_binding(coordinator.entry.data, ActuatorRole.GROW_LIGHT)


def _has_fire_detector_capability(coordinator: KrautControlCoordinator) -> bool:
    """Return True when the growbox or coupled Lung Room binds at least one fire detector."""
    if _iter_entity_ids(coordinator.entry.options.get(CONF_FIRE_DETECTORS)):
        return True
    lung_sub = getattr(coordinator, "lung_room_subentry", None)
    return lung_sub is not None and bool(
        _iter_entity_ids(lung_sub.data.get(CONF_ROOM_FIRE_DETECTORS))
    )


def _is_fire_shutdown_latched(coordinator: KrautControlCoordinator) -> bool:
    """Return True while P0 fire shutdown is latched or active."""
    return coordinator.is_fire_shutdown_active()


def _is_irrigation_zone_locked(coordinator: KrautControlCoordinator, subentry_id: str) -> bool:
    """Return True when the latest coordinator tick reports a latched lockout on the zone."""
    if coordinator.data is None:
        return False
    rt = coordinator.data.irrigation_zones.get(subentry_id)
    return rt is not None and rt.result.state.locked_status is not None


@dataclass(frozen=True, kw_only=True)
class KrautControlButtonDescription(ButtonEntityDescription):
    """Declarative action button description."""

    press_fn: Callable[[KrautControlCoordinator], Awaitable[None]]
    capability_fn: Callable[[KrautControlCoordinator], bool] = _always_supported
    available_fn: Callable[[KrautControlCoordinator], bool] | None = None
    require_admin: bool = False


@dataclass(frozen=True, kw_only=True)
class KrautControlSubentryButtonDescription(ButtonEntityDescription):
    """Declarative subentry-scoped action button description."""

    subentry_model: str
    press_fn: Callable[[KrautControlCoordinator, str], Awaitable[None]]
    subentry_type: str | None = None
    available_fn: Callable[[KrautControlCoordinator, str], bool] | None = None
    require_admin: bool = False


BUTTON_DESCRIPTIONS: Final[tuple[KrautControlButtonDescription, ...]] = (
    KrautControlButtonDescription(
        key="maintenance_pause",
        translation_key="maintenance_pause",
        press_fn=lambda c: c.async_start_maintenance_pause(),
    ),
    KrautControlButtonDescription(
        key="resume_autopilot",
        translation_key="resume_autopilot",
        press_fn=lambda c: c.async_resume_autopilot(),
    ),
    KrautControlButtonDescription(
        key="inspection_light",
        translation_key="inspection_light",
        capability_fn=_has_grow_light,
        press_fn=lambda c: c.async_trigger_inspection_light(),
    ),
    KrautControlButtonDescription(
        key="acknowledge_fire_shutdown",
        translation_key="acknowledge_fire_shutdown",
        entity_category=EntityCategory.CONFIG,
        capability_fn=_has_fire_detector_capability,
        available_fn=_is_fire_shutdown_latched,
        require_admin=True,
        press_fn=lambda c: c.async_acknowledge_fire_shutdown(allow_unavailable=False),
    ),
)

IRRIGATION_BUTTON_DESCRIPTIONS: Final[tuple[KrautControlSubentryButtonDescription, ...]] = (
    KrautControlSubentryButtonDescription(
        key="water_now",
        translation_key="water_now",
        subentry_model=_IRRIGATION_ZONE_MODEL,
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        press_fn=lambda c, sid: c.async_water_zone_now(sid),
    ),
    KrautControlSubentryButtonDescription(
        key="reset_irrigation_lockout",
        translation_key="reset_irrigation_lockout",
        entity_category=EntityCategory.CONFIG,
        subentry_model=_IRRIGATION_ZONE_MODEL,
        subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
        press_fn=lambda c, sid: c.async_clear_zone_lockout(sid),
        available_fn=_is_irrigation_zone_locked,
        require_admin=True,
    ),
)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Set up capability-gated KrautControl button entities."""
    del hass
    coordinator = entry.runtime_data.coordinator
    async_add_entities(
        [
            KrautControlButton(coordinator, desc)
            for desc in BUTTON_DESCRIPTIONS
            if desc.capability_fn(coordinator)
        ]
    )

    for irr_sub in coordinator.irrigation_zone_subentries:
        async_add_entities(
            [
                KrautControlSubentryButton(coordinator, desc, irr_sub)
                for desc in IRRIGATION_BUTTON_DESCRIPTIONS
            ],
            config_subentry_id=irr_sub.subentry_id,
        )


class _KrautAdminButtonBase(KrautControlEntity, ButtonEntity):
    """Shared admin-auth timestamp gating for growbox and subentry action buttons."""

    _require_admin_flag: bool = False

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        key: str,
        *,
        require_admin: bool,
        subentry: ConfigSubentry | None = None,
        subentry_model: str | None = None,
    ) -> None:
        if subentry is not None:
            super().__init__(
                coordinator,
                key,
                subentry=subentry,
                subentry_model=subentry_model or _IRRIGATION_ZONE_MODEL,
            )
        else:
            super().__init__(coordinator, key)
        self._require_admin_flag = require_admin
        self._last_authorized_state: str | None = None
        self._rejected_state: str | None = None
        self._authorized_context: Context | None = None

    def _raw_button_state(self) -> str | None:
        """Read ``ButtonEntity.state`` without populating the instance cache."""
        raw = cast(Any, ButtonEntity.state).func(self)
        return raw if isinstance(raw, str) else None

    def _is_unverified_admin_user_write(self) -> bool:
        """Return True when an admin-gated button has an unverified interactive user context."""
        return (
            self._require_admin_flag
            and self._context is not None
            and self._context.user_id is not None
            and self._context is not self._authorized_context
        )

    @property  # type: ignore[misc]  # Gate ButtonEntity's pre-auth press timestamp until admin auth passes
    def state(self) -> str | None:
        """Return the last authorized press timestamp for admin-gated buttons."""
        if self._is_unverified_admin_user_write():
            return self._last_authorized_state
        raw_state = self._raw_button_state()
        if raw_state is not None and raw_state == self._rejected_state:
            return self._last_authorized_state
        return raw_state

    async def async_internal_added_to_hass(self) -> None:
        """Sync restored button state as the baseline authorized timestamp."""
        await super().async_internal_added_to_hass()
        self._rejected_state = None
        self._last_authorized_state = self._raw_button_state()

    @callback
    def _async_write_ha_state(self) -> None:
        """Defer HA state writes for admin-gated interactive presses until admin auth passes."""
        if self._is_unverified_admin_user_write():
            return
        raw_state = self._raw_button_state()
        if raw_state is None or raw_state != self._rejected_state:
            self._last_authorized_state = raw_state
        super()._async_write_ha_state()

    async def _async_check_admin_press(self) -> None:
        """Enforce admin-only press authorization while suppressing pre-auth timestamps."""
        if not self._require_admin_flag:
            return
        try:
            hass = self.hass if self.hass is not None else self.coordinator.hass
            await async_require_admin_if_user(
                hass,
                self._context,
                entity_id=self.entity_id,
            )
        except Unauthorized:
            # Suppress the press timestamp written by ButtonEntity._async_press_action.
            self._rejected_state = self._raw_button_state()
            raise

    def _reject_admin_press_timestamp(self) -> None:
        """Suppress the press timestamp when an unavailable admin button press is ignored."""
        if self._require_admin_flag:
            self._rejected_state = self._raw_button_state()

    def _commit_admin_press_timestamp(self) -> None:
        """Publish the authorized press timestamp once admin validation succeeds."""
        if not self._require_admin_flag:
            return
        raw_state = self._raw_button_state()
        was_rejected = self._rejected_state is not None and self._rejected_state == raw_state
        self._rejected_state = None
        self._last_authorized_state = raw_state
        context = self._context
        if (
            self.hass is not None
            and self.entity_id is not None
            and ((context is not None and context.user_id is not None) or was_rejected)
        ):
            self._authorized_context = context
            try:
                super()._async_write_ha_state()
            finally:
                self._authorized_context = None


class KrautControlButton(_KrautAdminButtonBase):
    """Action button bound to a ``KrautControlCoordinator`` method."""

    entity_description: KrautControlButtonDescription

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        description: KrautControlButtonDescription,
    ) -> None:
        """Bind a growbox action button to its coordinator."""
        super().__init__(coordinator, description.key, require_admin=description.require_admin)
        self.entity_description = description

    def _is_predicate_met(self) -> bool:
        """Return True when no custom availability predicate exists or it evaluates True."""
        available_fn = self.entity_description.available_fn
        if available_fn is None:
            return True
        return available_fn(self.coordinator)

    @property
    def available(self) -> bool:
        """Return True when the coordinator is healthy, not unloading, and predicate is met."""
        if self.coordinator.is_unloading or not super().available:
            return False
        return self._is_predicate_met()

    async def async_press(self) -> None:
        """Execute the button action when authorized, loaded, and permitted."""
        await self._async_check_admin_press()
        if self.coordinator.is_unloading or not self._is_predicate_met():
            self._reject_admin_press_timestamp()
            return
        self._commit_admin_press_timestamp()
        await self.entity_description.press_fn(self.coordinator)


class KrautControlSubentryButton(_KrautAdminButtonBase):
    """Subentry-scoped action button driven by ``KrautControlSubentryButtonDescription``."""

    entity_description: KrautControlSubentryButtonDescription

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        description: KrautControlSubentryButtonDescription,
        subentry: ConfigSubentry,
    ) -> None:
        """Bind a subentry-scoped button to its immutable subentry device."""
        if (
            description.subentry_type is not None
            and subentry.subentry_type != description.subentry_type
        ):
            msg = (
                f"Button {description.key!r} requires a {description.subentry_type!r} "
                f"subentry, got {subentry.subentry_type!r}"
            )
            raise ValueError(msg)
        super().__init__(
            coordinator,
            description.key,
            require_admin=description.require_admin,
            subentry=subentry,
            subentry_model=description.subentry_model,
        )
        self.entity_description = description
        self._subentry_id = subentry.subentry_id
        self._subentry_type = subentry.subentry_type

    def _active_subentry(self) -> ConfigSubentry | None:
        """Return the backing subentry if it is still attached with the same type."""
        sub = self.coordinator.entry.subentries.get(self._subentry_id)
        if sub is None or sub.subentry_type != self._subentry_type:
            return None
        return sub

    def _is_predicate_met(self) -> bool:
        """Return True when no custom availability predicate exists or it evaluates True."""
        available_fn = self.entity_description.available_fn
        if available_fn is None:
            return True
        return available_fn(self.coordinator, self._subentry_id)

    @property
    def available(self) -> bool:
        """Return availability, honoring unload state, subentry presence, and predicates."""
        if self.coordinator.is_unloading or not super().available:
            return False
        if self._active_subentry() is None:
            return False
        return self._is_predicate_met()

    async def async_press(self) -> None:
        """Execute the subentry button action when authorized, loaded, attached, and permitted."""
        await self._async_check_admin_press()
        # Skip presses while unloading, detached, or blocked by an availability predicate so
        # automations targeting unavailable reset buttons cannot clear active pulse/watchdog state.
        if (
            self.coordinator.is_unloading
            or self._active_subentry() is None
            or not self._is_predicate_met()
        ):
            self._reject_admin_press_timestamp()
            return
        self._commit_admin_press_timestamp()
        await self.entity_description.press_fn(self.coordinator, self._subentry_id)
