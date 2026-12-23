"""Capability-driven CONFIG switch entities for comfort and tending automation."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import time
from typing import Any

from homeassistant.components.switch import SwitchEntity, SwitchEntityDescription
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import MATCH_ALL, EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.util import dt as dt_util

from .advisors.capabilities import has_dimmable_grow_light, has_variable_circulation_fan
from .bindings import has_role_binding
from .const import (
    CONF_LUNG_ROOM_QUIET_HOURS_ENABLED,
    CONF_QUIET_HOURS_ENABLED,
    CONF_ROOM_CLIMATE,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHADING_COVERS,
    CONF_TENT_DOOR_SENSOR,
)
from .coordinator import KrautControlCoordinator
from .engine.models import ActuatorRole, ControllerConfig
from .engine.photoperiod import is_time_in_window
from .entity import KrautControlEntity
from .models import KrautControlConfigEntry
from .settings_catalog import get_setting_spec

PARALLEL_UPDATES = 0


@dataclass(frozen=True, kw_only=True)
class KrautControlSwitchDescription(SwitchEntityDescription):
    """Declarative ``EntityCategory.CONFIG`` boolean toggle."""

    option_key: str
    default_value: bool
    capability_fn: Callable[[KrautControlCoordinator], bool] = lambda _c: True


def _catalog_switch(
    key: str,
    *,
    capability_fn: Callable[[KrautControlCoordinator], bool] = lambda _c: True,
) -> KrautControlSwitchDescription:
    """Build a switch description deriving option key and default from the catalog."""
    spec = get_setting_spec(key)
    return KrautControlSwitchDescription(
        key=key,
        translation_key=key,
        option_key=spec.option_key,
        default_value=bool(spec.default),
        entity_category=EntityCategory.CONFIG,
        capability_fn=capability_fn,
    )


SWITCH_DESCRIPTIONS: tuple[KrautControlSwitchDescription, ...] = (
    _catalog_switch(
        "quiet_hours_enabled",
        capability_fn=lambda c: (
            has_role_binding(c.entry.data, ActuatorRole.EXHAUST_FAN)
            or has_role_binding(c.entry.data, ActuatorRole.CIRCULATION_FAN)
        ),
    ),
    _catalog_switch(
        "circulation_breeze_variation",
        capability_fn=has_variable_circulation_fan,
    ),
    _catalog_switch(
        "auto_tending_enabled",
        capability_fn=lambda c: bool(c.entry.options.get(CONF_TENT_DOOR_SENSOR)),
    ),
    _catalog_switch(
        "inspection_dim_enabled",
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
    _catalog_switch(
        "lung_room_quiet_hours_enabled",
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
    # Keep volatile schedule attributes (e.g. quiet_hours_active_now) out of HA Recorder DB.
    _unrecorded_attributes = frozenset({MATCH_ALL})

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        description: KrautControlSwitchDescription,
        *,
        subentry: ConfigSubentry | None = None,
        subentry_model: str = "Modular Subsystem",
    ) -> None:
        super().__init__(
            coordinator,
            description.key,
            subentry=subentry,
            subentry_model=subentry_model,
        )
        self.entity_description = description

    def _read_raw_value(self) -> Any:
        return self.coordinator.entry.options.get(
            self.entity_description.option_key,
            self.entity_description.default_value,
        )

    async def _async_write_value(self, enabled: bool) -> None:
        await self.coordinator.async_update_option_value(
            self.entity_description.option_key,
            enabled,
        )

    @property
    def is_on(self) -> bool:
        """Return True if the option toggle is enabled."""
        return bool(self._read_raw_value())

    def _config_and_local_time(self) -> tuple[ControllerConfig, time]:
        if (data := self.coordinator.data) is not None:
            return data.snapshot.config, data.snapshot.local_time
        return (
            self.coordinator.build_controller_config(),
            dt_util.as_local(dt_util.utcnow()).time(),
        )

    @property
    def extra_state_attributes(self) -> dict[str, Any] | None:
        """Expose configured window bounds and active-now state for quiet-hours schedules."""
        if self.entity_description.option_key != CONF_QUIET_HOURS_ENABLED:
            return None
        cfg, local_now = self._config_and_local_time()
        return {
            "quiet_hours_start": cfg.quiet_hours_start.strftime("%H:%M"),
            "quiet_hours_end": cfg.quiet_hours_end.strftime("%H:%M"),
            "quiet_hours_active_now": bool(
                self.is_on
                and is_time_in_window(local_now, cfg.quiet_hours_start, cfg.quiet_hours_end)
            ),
        }

    async def async_turn_on(self, **kwargs: Any) -> None:
        """Enable the toggle."""
        del kwargs
        await self._async_write_value(True)

    async def async_turn_off(self, **kwargs: Any) -> None:
        """Disable the toggle."""
        del kwargs
        await self._async_write_value(False)


class KrautControlLungRoomSwitch(KrautControlConfigSwitch):
    """Switch entity persisting Lung-Room boolean toggles onto the shared Lung-Room subentry."""

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        description: KrautControlSwitchDescription,
        subentry: ConfigSubentry,
    ) -> None:
        super().__init__(
            coordinator,
            description,
            subentry=subentry,
            subentry_model="Coupled Lung Room",
        )

    def _read_raw_value(self) -> Any:
        sub = self.coordinator.lung_room_subentry
        if sub is None:
            return self.entity_description.default_value
        return sub.data.get(
            self.entity_description.option_key,
            self.entity_description.default_value,
        )

    async def _async_write_value(self, enabled: bool) -> None:
        await self.coordinator.async_update_lung_room_setting(
            self.entity_description.option_key,
            enabled,
        )

    @property
    def extra_state_attributes(self) -> dict[str, Any] | None:
        """Expose configured window bounds and active-now state for Lung-Room quiet hours."""
        if self.entity_description.option_key != CONF_LUNG_ROOM_QUIET_HOURS_ENABLED:
            return None
        cfg, local_now = self._config_and_local_time()
        return {
            "quiet_hours_start": cfg.lung_room_quiet_hours_start.strftime("%H:%M"),
            "quiet_hours_end": cfg.lung_room_quiet_hours_end.strftime("%H:%M"),
            "quiet_hours_active_now": bool(
                self.is_on
                and is_time_in_window(
                    local_now,
                    cfg.lung_room_quiet_hours_start,
                    cfg.lung_room_quiet_hours_end,
                )
            ),
        }
