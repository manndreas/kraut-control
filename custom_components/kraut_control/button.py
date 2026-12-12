"""Primary tending and override recovery buttons for KrautControl."""

# pyright: reportIncompatibleVariableOverride=false
from __future__ import annotations

from collections.abc import Callable, Coroutine
from dataclasses import dataclass
from typing import Any

from homeassistant.components.button import ButtonEntity, ButtonEntityDescription
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .const import CONF_GROW_LIGHT
from .coordinator import KrautControlCoordinator
from .entity import KrautControlEntity
from .models import KrautControlConfigEntry

PARALLEL_UPDATES = 0


@dataclass(frozen=True, kw_only=True)
class KrautControlButtonDescription(ButtonEntityDescription):
    """Declarative action button description."""

    press_fn: Callable[[KrautControlCoordinator], Coroutine[Any, Any, None]]
    capability_fn: Callable[[KrautControlCoordinator], bool] = lambda _c: True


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
        capability_fn=lambda c: bool(c.entry.data.get(CONF_GROW_LIGHT)),
        press_fn=lambda c: c.async_trigger_inspection_light(),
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
                KrautControlWaterNowButton(coordinator, irr_sub),
                KrautControlResetIrrigationLockoutButton(coordinator, irr_sub),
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


class KrautControlWaterNowButton(KrautControlEntity, ButtonEntity):
    """Primary manual bounded 'Water Now' pulse button for an irrigation zone."""

    _attr_translation_key = "water_now"

    def __init__(self, coordinator: KrautControlCoordinator, subentry: ConfigSubentry) -> None:
        super().__init__(
            coordinator,
            "water_now",
            subentry=subentry,
            subentry_model="Modular Irrigation Zone",
        )
        self._subentry_id = subentry.subentry_id

    async def async_press(self) -> None:
        """Trigger a single watchdog-bounded watering pulse."""
        await self.coordinator.async_water_zone_now(self._subentry_id)


class KrautControlResetIrrigationLockoutButton(KrautControlEntity, ButtonEntity):
    """Configuration button resetting a latched irrigation zone safety lockout."""

    _attr_translation_key = "reset_irrigation_lockout"
    _attr_entity_category = EntityCategory.CONFIG

    def __init__(self, coordinator: KrautControlCoordinator, subentry: ConfigSubentry) -> None:
        super().__init__(
            coordinator,
            "reset_irrigation_lockout",
            subentry=subentry,
            subentry_model="Modular Irrigation Zone",
        )
        self._subentry_id = subentry.subentry_id

    @property
    def available(self) -> bool:
        """Enable lockout reset only while this irrigation zone has an active safety lockout."""
        if not super().available or self.coordinator.data is None:
            return False
        rt = self.coordinator.data.irrigation_zones.get(self._subentry_id)
        return rt is not None and rt.result.state.locked_status is not None

    async def async_press(self) -> None:
        """Clear latched irrigation lockout after grower inspection."""
        await self.coordinator.async_clear_zone_lockout(self._subentry_id)
