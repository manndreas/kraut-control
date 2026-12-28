"""Capability-driven CONFIG switch entities for comfort and tending automation."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import time
from typing import Any, Final

from homeassistant.components.switch import SwitchEntity, SwitchEntityDescription
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import MATCH_ALL, EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.util import dt as dt_util

from .advisors.capabilities import has_dimmable_grow_light, has_variable_circulation_fan
from .bindings import has_role_binding
from .coercion import opt_str
from .const import (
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
from .entity import KrautControlOptionEntity
from .models import KrautControlConfigEntry
from .settings_catalog import get_setting_spec

__all__ = (
    "LUNG_ROOM_SWITCH_DESCRIPTIONS",
    "PARALLEL_UPDATES",
    "SWITCH_DESCRIPTIONS",
    "KrautControlConfigSwitch",
    "KrautControlSwitchDescription",
    "async_setup_entry",
)

PARALLEL_UPDATES: Final = 0

_LUNG_ROOM_SINGLE_ACTUATOR_KEYS: Final[tuple[str, ...]] = (
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_HUMIDIFIER,
    CONF_ROOM_CLIMATE,
)


def _always_supported(_coordinator: KrautControlCoordinator) -> bool:
    """Default capability predicate for switches available on every growbox."""
    return True


def _strict_bool(raw: object, default: bool) -> bool:
    """Return ``raw`` when it is strictly a ``bool``, else ``default``.

    Mirrors ``coordinator.config._safe_bool`` so switch states never drift from the
    engine when stored options hold legacy or corrupt non-boolean values.
    """
    return raw if isinstance(raw, bool) else default


def _has_non_empty_entity_list(raw: object) -> bool:
    """Return True when ``raw`` is a collection containing at least one non-blank entity ID."""
    # Reject bare strings/bytes/mappings so malformed config never iterates characters or keys.
    return isinstance(raw, (list, tuple, set, frozenset)) and any(
        opt_str(item) is not None for item in raw
    )


def _has_tent_quiet_actuators(coordinator: KrautControlCoordinator) -> bool:
    """Return True when the growbox binds an exhaust or circulation fan."""
    return has_role_binding(coordinator.entry.data, ActuatorRole.EXHAUST_FAN) or has_role_binding(
        coordinator.entry.data, ActuatorRole.CIRCULATION_FAN
    )


def _has_tent_door_sensor(coordinator: KrautControlCoordinator) -> bool:
    """Return True when a non-blank tent door sensor entity ID is configured."""
    return opt_str(coordinator.entry.options.get(CONF_TENT_DOOR_SENSOR)) is not None


def _has_lung_room_quiet_actuators(coordinator: KrautControlCoordinator) -> bool:
    """Return True when the Lung Room has at least one controllable room actuator."""
    lung_sub = coordinator.lung_room_subentry
    if lung_sub is None:
        return False
    data = lung_sub.data
    return any(
        opt_str(data.get(key)) is not None for key in _LUNG_ROOM_SINGLE_ACTUATOR_KEYS
    ) or _has_non_empty_entity_list(data.get(CONF_SHADING_COVERS))


def _quiet_hours_attributes(
    is_on: bool,
    start: time,
    end: time,
    local_now: time,
) -> dict[str, str | bool]:
    """Build quiet-hours schedule bounds and active-now state attributes."""
    return {
        "quiet_hours_start": start.strftime("%H:%M"),
        "quiet_hours_end": end.strftime("%H:%M"),
        "quiet_hours_active_now": is_on and is_time_in_window(local_now, start, end),
    }


def _tent_quiet_hours_attributes(
    is_on: bool,
    cfg: ControllerConfig,
    local_now: time,
) -> dict[str, str | bool]:
    """Build quiet-hours schedule attributes for the growbox fan schedule."""
    return _quiet_hours_attributes(is_on, cfg.quiet_hours_start, cfg.quiet_hours_end, local_now)


def _lung_room_quiet_hours_attributes(
    is_on: bool,
    cfg: ControllerConfig,
    local_now: time,
) -> dict[str, str | bool]:
    """Build quiet-hours schedule attributes for the Lung Room schedule."""
    return _quiet_hours_attributes(
        is_on,
        cfg.lung_room_quiet_hours_start,
        cfg.lung_room_quiet_hours_end,
        local_now,
    )


@dataclass(frozen=True, kw_only=True)
class KrautControlSwitchDescription(SwitchEntityDescription):
    """Declarative ``EntityCategory.CONFIG`` boolean toggle."""

    option_key: str
    default_value: bool
    capability_fn: Callable[[KrautControlCoordinator], bool] = _always_supported
    extra_attrs_fn: Callable[[bool, ControllerConfig, time], Mapping[str, Any]] | None = None


def _catalog_switch(
    key: str,
    *,
    capability_fn: Callable[[KrautControlCoordinator], bool] = _always_supported,
    extra_attrs_fn: Callable[[bool, ControllerConfig, time], Mapping[str, Any]] | None = None,
) -> KrautControlSwitchDescription:
    """Build a switch description deriving option key and default from the catalog."""
    spec = get_setting_spec(key)
    if spec.value_type != "bool" or not isinstance(spec.default, bool):
        msg = f"Catalog setting {key!r} must be a boolean setting for a switch entity"
        raise TypeError(msg)
    return KrautControlSwitchDescription(
        key=key,
        translation_key=key,
        option_key=spec.option_key,
        default_value=spec.default,
        entity_category=EntityCategory.CONFIG,
        capability_fn=capability_fn,
        extra_attrs_fn=extra_attrs_fn,
    )


SWITCH_DESCRIPTIONS: Final[tuple[KrautControlSwitchDescription, ...]] = (
    _catalog_switch(
        "quiet_hours_enabled",
        capability_fn=_has_tent_quiet_actuators,
        extra_attrs_fn=_tent_quiet_hours_attributes,
    ),
    _catalog_switch(
        "circulation_breeze_variation",
        capability_fn=has_variable_circulation_fan,
    ),
    _catalog_switch(
        "auto_tending_enabled",
        capability_fn=_has_tent_door_sensor,
    ),
    # Pass has_dimmable_grow_light directly (unwrapped); entity_cleanup checks identity.
    _catalog_switch(
        "inspection_dim_enabled",
        capability_fn=has_dimmable_grow_light,
    ),
)


LUNG_ROOM_SWITCH_DESCRIPTIONS: Final[tuple[KrautControlSwitchDescription, ...]] = (
    _catalog_switch(
        "lung_room_quiet_hours_enabled",
        capability_fn=_has_lung_room_quiet_actuators,
        extra_attrs_fn=_lung_room_quiet_hours_attributes,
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
                KrautControlConfigSwitch(coordinator, desc, subentry=lung_sub)
                for desc in LUNG_ROOM_SWITCH_DESCRIPTIONS
                if desc.capability_fn(coordinator)
            ],
            config_subentry_id=lung_sub.subentry_id,
        )


class KrautControlConfigSwitch(KrautControlOptionEntity, SwitchEntity):
    """Switch entity persisting boolean toggles into ``entry.options`` or the Lung Room."""

    entity_description: KrautControlSwitchDescription
    # Keep volatile schedule attributes (e.g. quiet_hours_active_now) out of HA Recorder DB.
    _unrecorded_attributes = frozenset({MATCH_ALL})

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        description: KrautControlSwitchDescription,
        *,
        subentry: ConfigSubentry | None = None,
    ) -> None:
        """Initialize a CONFIG switch backed by ``entry.options`` or a Lung-Room subentry."""
        super().__init__(
            coordinator,
            description.key,
            option_key=description.option_key,
            default_value=description.default_value,
            subentry=subentry,
        )
        self.entity_description = description

    @property
    def is_on(self) -> bool:
        """Return True if the option toggle is enabled."""
        return _strict_bool(self._read_raw_value(), self.entity_description.default_value)

    def _config_and_local_time(self) -> tuple[ControllerConfig, time]:
        if (data := self.coordinator.data) is not None:
            return data.snapshot.config, data.snapshot.local_time
        return (
            self.coordinator.build_controller_config(),
            dt_util.as_local(dt_util.utcnow()).time(),
        )

    @property
    def extra_state_attributes(self) -> Mapping[str, Any] | None:
        """Expose configured window bounds and active-now state for quiet-hours schedules."""
        if self.entity_description.extra_attrs_fn is None:
            return None
        if self._is_lung_room_setting and self._active_lung_room_subentry() is None:
            return None
        cfg, local_now = self._config_and_local_time()
        return self.entity_description.extra_attrs_fn(self.is_on, cfg, local_now)

    async def async_turn_on(self, **kwargs: Any) -> None:
        """Enable the toggle."""
        del kwargs
        await self._async_write_value(True)

    async def async_turn_off(self, **kwargs: Any) -> None:
        """Disable the toggle."""
        del kwargs
        await self._async_write_value(False)
