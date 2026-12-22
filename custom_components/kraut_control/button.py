"""Primary tending and override recovery buttons for KrautControl."""

from __future__ import annotations

from collections.abc import Callable, Coroutine
from dataclasses import dataclass
from typing import Any

from homeassistant.components.button import ButtonEntity, ButtonEntityDescription
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .bindings import has_role_binding
from .coordinator import KrautControlCoordinator
from .engine.models import ActuatorRole
from .entity import KrautControlEntity
from .models import KrautControlConfigEntry

PARALLEL_UPDATES = 0


@dataclass(frozen=True, kw_only=True)
class KrautControlButtonDescription(ButtonEntityDescription):
    """Declarative action button description."""

    press_fn: Callable[[KrautControlCoordinator], Coroutine[Any, Any, None]]
    capability_fn: Callable[[KrautControlCoordinator], bool] = lambda _c: True


@dataclass(frozen=True, kw_only=True)
class KrautControlSubentryButtonDescription(ButtonEntityDescription):
    """Declarative subentry-scoped action button description."""

    subentry_model: str
    press_fn: Callable[[KrautControlCoordinator, str], Coroutine[Any, Any, None]]
    available_fn: Callable[[KrautControlCoordinator, str], bool] | None = None


def _is_irrigation_zone_locked(coordinator: KrautControlCoordinator, subentry_id: str) -> bool:
    if coordinator.data is None:
        return False
    rt = coordinator.data.irrigation_zones.get(subentry_id)
    return rt is not None and rt.result.state.locked_status is not None


BUTTON_DESCRIPTIONS: tuple[KrautControlButtonDescription, ...] = (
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
        capability_fn=lambda c: has_role_binding(c.entry.data, ActuatorRole.GROW_LIGHT),
        press_fn=lambda c: c.async_trigger_inspection_light(),
    ),
)

IRRIGATION_BUTTON_DESCRIPTIONS: tuple[KrautControlSubentryButtonDescription, ...] = (
    KrautControlSubentryButtonDescription(
        key="water_now",
        translation_key="water_now",
        subentry_model="Modular Irrigation Zone",
        press_fn=lambda c, sid: c.async_water_zone_now(sid),
    ),
    KrautControlSubentryButtonDescription(
        key="reset_irrigation_lockout",
        translation_key="reset_irrigation_lockout",
        entity_category=EntityCategory.CONFIG,
        subentry_model="Modular Irrigation Zone",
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
        super().__init__(coordinator, description.key)
        self.entity_description = description

    async def async_press(self) -> None:
        """Execute the button action."""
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
        super().__init__(
            coordinator,
            description.key,
            subentry=subentry,
            subentry_model=description.subentry_model,
        )
        self.entity_description = description
        self._subentry_id = subentry.subentry_id

    @property
    def available(self) -> bool:
        """Return availability, honoring optional per-subentry predicates."""
        if not super().available:
            return False
        if self.entity_description.available_fn is not None:
            return self.entity_description.available_fn(self.coordinator, self._subentry_id)
        return True

    async def async_press(self) -> None:
        """Execute the subentry button action."""
        await self.entity_description.press_fn(self.coordinator, self._subentry_id)
