"""Capability-driven CONFIG number entities for fine-tuning KrautControl."""

from __future__ import annotations

import math
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from homeassistant.components.number import (
    NumberDeviceClass,
    NumberEntity,
    NumberEntityDescription,
    NumberMode,
)
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import (
    PERCENTAGE,
    EntityCategory,
    UnitOfPressure,
    UnitOfTemperature,
    UnitOfTime,
)
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .advisors.capabilities import (
    has_dimmable_grow_light,
    has_variable_circulation_fan,
    has_variable_exhaust_fan,
)
from .coercion import safe_float as _safe_float
from .const import CONF_ROOM_VENTILATION_ENTITY, DOMAIN
from .coordinator import KrautControlCoordinator
from .entity import KrautControlEntity
from .models import KrautControlConfigEntry
from .settings_catalog import get_numeric_bounds, get_setting_spec

PARALLEL_UPDATES = 0


def _validate_and_clamp_number(
    value: Any,
    *,
    entity_key: str,
    min_value: float | None,
    max_value: float | None,
) -> float:
    """Reject non-finite inputs and clamp numeric writes to entity bounds."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="invalid_numeric_value",
            translation_placeholders={"entity": entity_key},
        )
    val = float(value)
    if not math.isfinite(val):
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="invalid_numeric_value",
            translation_placeholders={"entity": entity_key},
        )
    if min_value is not None:
        val = max(float(min_value), val)
    if max_value is not None:
        val = min(float(max_value), val)
    return val


@dataclass(frozen=True, kw_only=True)
class KrautControlNumberDescription(NumberEntityDescription):
    """Declarative ``EntityCategory.CONFIG`` number setting stored in ``entry.options``."""

    option_key: str
    default_value: float
    capability_fn: Callable[[KrautControlCoordinator], bool] = lambda _c: True


def _has_lung_room_ventilation(coordinator: KrautControlCoordinator) -> bool:
    return bool(
        coordinator.lung_room_subentry is not None
        and coordinator.lung_room_subentry.data.get(CONF_ROOM_VENTILATION_ENTITY)
    )


def _catalog_number(
    key: str,
    *,
    native_unit_of_measurement: str | None,
    mode: NumberMode,
    device_class: NumberDeviceClass | None = None,
    entity_registry_enabled_default: bool = True,
    capability_fn: Callable[[KrautControlCoordinator], bool] = lambda _c: True,
) -> KrautControlNumberDescription:
    """Build a number description deriving option key, default, bounds, and step from the catalog."""
    spec = get_setting_spec(key)
    min_val, max_val, step = get_numeric_bounds(key)
    return KrautControlNumberDescription(
        key=key,
        translation_key=key,
        option_key=spec.option_key,
        default_value=float(spec.default),
        device_class=device_class,
        native_unit_of_measurement=native_unit_of_measurement,
        native_min_value=min_val,
        native_max_value=max_val,
        native_step=step,
        mode=mode,
        entity_category=EntityCategory.CONFIG,
        entity_registry_enabled_default=entity_registry_enabled_default,
        capability_fn=capability_fn,
    )


NUMBER_DESCRIPTIONS: tuple[KrautControlNumberDescription, ...] = (
    _catalog_number(
        "day_temp_offset",
        device_class=NumberDeviceClass.TEMPERATURE_DELTA,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        mode=NumberMode.BOX,
    ),
    _catalog_number(
        "night_temp_offset",
        device_class=NumberDeviceClass.TEMPERATURE_DELTA,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        mode=NumberMode.BOX,
    ),
    _catalog_number(
        "vpd_offset",
        native_unit_of_measurement=UnitOfPressure.KPA,
        mode=NumberMode.BOX,
    ),
    _catalog_number(
        "manual_target_temp",
        device_class=NumberDeviceClass.TEMPERATURE,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        mode=NumberMode.BOX,
    ),
    _catalog_number(
        "manual_target_rh",
        device_class=NumberDeviceClass.HUMIDITY,
        native_unit_of_measurement=PERCENTAGE,
        mode=NumberMode.BOX,
    ),
    _catalog_number(
        "manual_target_vpd",
        native_unit_of_measurement=UnitOfPressure.KPA,
        mode=NumberMode.BOX,
    ),
    _catalog_number(
        "manual_night_temp_drop",
        device_class=NumberDeviceClass.TEMPERATURE_DELTA,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        mode=NumberMode.BOX,
        entity_registry_enabled_default=False,
    ),
    _catalog_number(
        "day_leaf_temp_offset",
        device_class=NumberDeviceClass.TEMPERATURE_DELTA,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        mode=NumberMode.BOX,
        entity_registry_enabled_default=False,
    ),
    _catalog_number(
        "night_leaf_temp_offset",
        device_class=NumberDeviceClass.TEMPERATURE_DELTA,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        mode=NumberMode.BOX,
        entity_registry_enabled_default=False,
    ),
    _catalog_number(
        "min_exhaust_speed",
        native_unit_of_measurement=PERCENTAGE,
        mode=NumberMode.SLIDER,
        capability_fn=has_variable_exhaust_fan,
    ),
    _catalog_number(
        "max_exhaust_speed",
        native_unit_of_measurement=PERCENTAGE,
        mode=NumberMode.SLIDER,
        capability_fn=has_variable_exhaust_fan,
    ),
    _catalog_number(
        "min_circulation_speed",
        native_unit_of_measurement=PERCENTAGE,
        mode=NumberMode.SLIDER,
        capability_fn=has_variable_circulation_fan,
    ),
    _catalog_number(
        "max_circulation_speed",
        native_unit_of_measurement=PERCENTAGE,
        mode=NumberMode.SLIDER,
        capability_fn=has_variable_circulation_fan,
    ),
    _catalog_number(
        "max_light_intensity",
        native_unit_of_measurement=PERCENTAGE,
        mode=NumberMode.SLIDER,
        capability_fn=has_dimmable_grow_light,
    ),
    _catalog_number(
        "sunrise_ramp_duration",
        native_unit_of_measurement=UnitOfTime.MINUTES,
        mode=NumberMode.BOX,
        entity_registry_enabled_default=False,
        capability_fn=has_dimmable_grow_light,
    ),
)


LUNG_ROOM_NUMBER_DESCRIPTIONS: tuple[KrautControlNumberDescription, ...] = (
    _catalog_number(
        "lung_room_max_rh",
        native_unit_of_measurement=PERCENTAGE,
        mode=NumberMode.SLIDER,
    ),
    _catalog_number(
        "lung_room_min_temp",
        device_class=NumberDeviceClass.TEMPERATURE,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        mode=NumberMode.BOX,
    ),
    _catalog_number(
        "lung_room_max_temp",
        device_class=NumberDeviceClass.TEMPERATURE,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        mode=NumberMode.BOX,
    ),
    _catalog_number(
        "lung_room_min_ventilation",
        native_unit_of_measurement=PERCENTAGE,
        mode=NumberMode.SLIDER,
        capability_fn=_has_lung_room_ventilation,
    ),
    _catalog_number(
        "lung_room_max_ventilation",
        native_unit_of_measurement=PERCENTAGE,
        mode=NumberMode.SLIDER,
        capability_fn=_has_lung_room_ventilation,
    ),
    _catalog_number(
        "lung_room_quiet_max_ventilation",
        native_unit_of_measurement=PERCENTAGE,
        mode=NumberMode.SLIDER,
        capability_fn=_has_lung_room_ventilation,
    ),
)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Set up capability-gated CONFIG number entities."""
    del hass
    coordinator = entry.runtime_data.coordinator
    async_add_entities(
        [
            KrautControlConfigNumber(coordinator, desc)
            for desc in NUMBER_DESCRIPTIONS
            if desc.capability_fn(coordinator)
        ]
    )
    if (lung_sub := coordinator.lung_room_subentry) is not None:
        async_add_entities(
            [
                KrautControlLungRoomNumber(coordinator, desc, lung_sub)
                for desc in LUNG_ROOM_NUMBER_DESCRIPTIONS
                if desc.capability_fn(coordinator)
            ],
            config_subentry_id=lung_sub.subentry_id,
        )


class KrautControlConfigNumber(KrautControlEntity, NumberEntity):
    """Number entity persisting fine-tuning offsets into ``entry.options``."""

    entity_description: KrautControlNumberDescription

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        description: KrautControlNumberDescription,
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

    async def _async_write_value(self, clamped: float) -> None:
        await self.coordinator.async_update_option_value(
            self.entity_description.option_key,
            clamped,
        )

    @property
    def native_value(self) -> float:
        """Return the current configured value."""
        return _safe_float(self._read_raw_value(), self.entity_description.default_value)

    async def async_set_native_value(self, value: float) -> None:
        """Persist the updated tuning value and trigger an evaluation tick."""
        clamped = _validate_and_clamp_number(
            value,
            entity_key=self.entity_description.key,
            min_value=self.entity_description.native_min_value,
            max_value=self.entity_description.native_max_value,
        )
        await self._async_write_value(clamped)


class KrautControlLungRoomNumber(KrautControlConfigNumber):
    """Number entity persisting Lung-Room limits onto the shared Lung-Room subentry."""

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        description: KrautControlNumberDescription,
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

    async def _async_write_value(self, clamped: float) -> None:
        await self.coordinator.async_update_lung_room_setting(
            self.entity_description.option_key,
            clamped,
        )
