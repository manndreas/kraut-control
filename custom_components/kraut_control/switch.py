"""Capability-driven CONFIG switch entities for comfort and tending automation."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from homeassistant.components.switch import SwitchEntity, SwitchEntityDescription
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .capabilities import has_dimmable_grow_light
from .const import (
    CONF_CIRCULATION_FANS,
    CONF_EXHAUST_FAN,
    CONF_LUNG_ROOM_QUIET_HOURS_ENABLED,
    CONF_QUIET_HOURS_ENABLED,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHADING_COVERS,
    CONF_TENT_DOOR_SENSOR,
    OPT_AUTO_TENDING_ENABLED,
    OPT_INSPECTION_DIM_ENABLED,
)
from .coordinator import KrautControlCoordinator
from .entity import KrautControlEntity
from .models import KrautControlConfigEntry

PARALLEL_UPDATES = 0


@dataclass(frozen=True, kw_only=True)
class KrautControlSwitchDescription(SwitchEntityDescription):
    """Declarative ``EntityCategory.CONFIG`` boolean toggle."""

    option_key: str
    default_value: bool
    capability_fn: Callable[[KrautControlCoordinator], bool] = lambda _c: True


SWITCH_DESCRIPTIONS: tuple[KrautControlSwitchDescription, ...] = (
    KrautControlSwitchDescription(
        key="quiet_hours_enabled",
        translation_key="quiet_hours_enabled",
        option_key=CONF_QUIET_HOURS_ENABLED,
        default_value=False,
        entity_category=EntityCategory.CONFIG,
        capability_fn=lambda c: bool(
            c.entry.data.get(CONF_EXHAUST_FAN) or c.entry.data.get(CONF_CIRCULATION_FANS)
        ),
    ),
    KrautControlSwitchDescription(
        key="auto_tending_enabled",
        translation_key="auto_tending_enabled",
        option_key=OPT_AUTO_TENDING_ENABLED,
        default_value=False,
        entity_category=EntityCategory.CONFIG,
        capability_fn=lambda c: bool(c.entry.options.get(CONF_TENT_DOOR_SENSOR)),
    ),
    KrautControlSwitchDescription(
        key="inspection_dim_enabled",
        translation_key="inspection_dim_enabled",
        option_key=OPT_INSPECTION_DIM_ENABLED,
        default_value=True,
        entity_category=EntityCategory.CONFIG,
        capability_fn=has_dimmable_grow_light,
    ),
)


def _has_lung_room_quiet_actuators(coordinator: KrautControlCoordinator) -> bool:
    """Return True when the Lung Room has at least one controllable room actuator."""
    lung_sub = coordinator.lung_room_subentry
    if lung_sub is None:
        return False
    d = lung_sub.data
    return bool(
        d.get(CONF_ROOM_VENTILATION_ENTITY)
        or d.get(CONF_ROOM_DEHUMIDIFIER)
        or d.get(CONF_ROOM_HUMIDIFIER)
        or d.get(CONF_ROOM_CLIMATE)
        or d.get(CONF_SHADING_COVERS)
    )


LUNG_ROOM_SWITCH_DESCRIPTIONS: tuple[KrautControlSwitchDescription, ...] = (
    KrautControlSwitchDescription(
        key="lung_room_quiet_hours_enabled",
        translation_key="lung_room_quiet_hours_enabled",
        option_key=CONF_LUNG_ROOM_QUIET_HOURS_ENABLED,
        default_value=False,
        entity_category=EntityCategory.CONFIG,
        capability_fn=_has_lung_room_quiet_actuators,
    ),
)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Set up capability-gated KrautControl switch entities."""
    del hass
    coordinator = entry.runtime_data.coordinator
    async_add_entities(
        [
            KrautControlConfigSwitch(coordinator, desc)
            for desc in SWITCH_DESCRIPTIONS
            if desc.capability_fn(coordinator)
        ]
    )
    if (lung_sub := coordinator.lung_room_subentry) is not None:
        async_add_entities(
            [
                KrautControlLungRoomSwitch(coordinator, desc, lung_sub)
                for desc in LUNG_ROOM_SWITCH_DESCRIPTIONS
                if desc.capability_fn(coordinator)
            ],
            config_subentry_id=lung_sub.subentry_id,
        )


class KrautControlConfigSwitch(KrautControlEntity, SwitchEntity):
    """Switch entity persisting boolean toggles into ``entry.options``."""

    entity_description: KrautControlSwitchDescription

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        description: KrautControlSwitchDescription,
    ) -> None:
        super().__init__(coordinator, description.key)
        self.entity_description = description

    @property
    def is_on(self) -> bool:
        """Return True if the option toggle is enabled."""
        return bool(
            self.coordinator.entry.options.get(
                self.entity_description.option_key,
                self.entity_description.default_value,
            )
        )

    async def async_turn_on(self, **kwargs: Any) -> None:
        """Enable the toggle."""
        del kwargs
        await self.coordinator.async_update_option_value(
            self.entity_description.option_key,
            True,
        )

    async def async_turn_off(self, **kwargs: Any) -> None:
        """Disable the toggle."""
        del kwargs
        await self.coordinator.async_update_option_value(
            self.entity_description.option_key,
            False,
        )


class KrautControlLungRoomSwitch(KrautControlEntity, SwitchEntity):
    """Switch entity persisting Lung-Room boolean toggles onto the shared Lung-Room subentry."""

    entity_description: KrautControlSwitchDescription

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        description: KrautControlSwitchDescription,
        subentry: ConfigSubentry,
    ) -> None:
        super().__init__(
            coordinator,
            description.key,
            subentry=subentry,
            subentry_model="Coupled Lung Room",
        )
        self.entity_description = description

    @property
    def is_on(self) -> bool:
        """Return True if the Lung-Room toggle is enabled."""
        sub = self.coordinator.lung_room_subentry
        if sub is None:
            return self.entity_description.default_value
        return bool(
            sub.data.get(
                self.entity_description.option_key,
                self.entity_description.default_value,
            )
        )

    async def async_turn_on(self, **kwargs: Any) -> None:
        """Enable the Lung-Room toggle and sync sharing sibling growboxes."""
        del kwargs
        await self.coordinator.async_update_lung_room_setting(
            self.entity_description.option_key,
            True,
        )

    async def async_turn_off(self, **kwargs: Any) -> None:
        """Disable the Lung-Room toggle and sync sharing sibling growboxes."""
        del kwargs
        await self.coordinator.async_update_lung_room_setting(
            self.entity_description.option_key,
            False,
        )
