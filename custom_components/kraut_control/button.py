"""Primary tending and override recovery buttons for KrautControl."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Final

from homeassistant.components.button import ButtonEntity, ButtonEntityDescription
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .bindings import has_role_binding
from .const import SUBENTRY_TYPE_IRRIGATION_ZONE
from .coordinator import KrautControlCoordinator
from .engine.models import ActuatorRole
from .entity import KrautControlEntity
from .models import KrautControlConfigEntry

__all__ = [
    "BUTTON_DESCRIPTIONS",
    "IRRIGATION_BUTTON_DESCRIPTIONS",
    "KrautControlButton",
    "KrautControlButtonDescription",
    "KrautControlSubentryButton",
    "KrautControlSubentryButtonDescription",
    "PARALLEL_UPDATES",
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


@dataclass(frozen=True, kw_only=True)
class KrautControlSubentryButtonDescription(ButtonEntityDescription):
    """Declarative subentry-scoped action button description."""

    subentry_model: str
    press_fn: Callable[[KrautControlCoordinator, str], Awaitable[None]]
    subentry_type: str | None = None
    available_fn: Callable[[KrautControlCoordinator, str], bool] | None = None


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


class KrautControlButton(KrautControlEntity, ButtonEntity):
    """Action button bound to a ``KrautControlCoordinator`` method."""

    entity_description: KrautControlButtonDescription

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        description: KrautControlButtonDescription,
    ) -> None:
        """Bind a growbox action button to its coordinator."""
        super().__init__(coordinator, description.key)
        self.entity_description = description

    @property
    def available(self) -> bool:
        """Return True when the coordinator is healthy and not unloading."""
        return not self.coordinator.is_unloading and super().available

    async def async_press(self) -> None:
        """Execute the button action unless the coordinator is unloading."""
        if self.coordinator.is_unloading:
            return
        await self.entity_description.press_fn(self.coordinator)


class KrautControlSubentryButton(KrautControlEntity, ButtonEntity):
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
        """Execute the subentry button action when loaded, attached, and permitted."""
        # Skip presses while unloading, detached, or blocked by an availability predicate so
        # automations targeting unavailable reset buttons cannot clear active pulse/watchdog state.
        if (
            self.coordinator.is_unloading
            or self._active_subentry() is None
            or not self._is_predicate_met()
        ):
            return
        await self.entity_description.press_fn(self.coordinator, self._subentry_id)
