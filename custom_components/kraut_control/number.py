"""Capability-driven CONFIG number entities for fine-tuning KrautControl."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Final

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
from .coercion import strict_finite_float
from .const import CONF_ROOM_VENTILATION_ENTITY, DOMAIN
from .coordinator import KrautControlCoordinator
from .entity import KrautControlOptionEntity
from .models import KrautControlConfigEntry
from .settings_catalog import SETTING_DEFINITIONS_BY_KEY, get_numeric_bounds, get_setting_spec

PARALLEL_UPDATES = 0


def _validate_and_clamp_number(
    value: Any,
    *,
    entity_key: str,
    min_value: float | None,
    max_value: float | None,
) -> float:
    """Reject non-finite inputs and clamp numeric writes to entity bounds."""
    val = strict_finite_float(value)
    if val is None:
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


_CATALOG_UNIT_TO_HA: Final[dict[str | None, str | None]] = {
    "°C": UnitOfTemperature.CELSIUS,
    "kPa": UnitOfPressure.KPA,
    "min": UnitOfTime.MINUTES,
    "%": PERCENTAGE,
}


def _catalog_number(
    key: str,
    *,
    mode: NumberMode,
    device_class: NumberDeviceClass | None = None,
    entity_registry_enabled_default: bool = True,
    capability_fn: Callable[[KrautControlCoordinator], bool] = lambda _c: True,
) -> KrautControlNumberDescription:
    """Build a number description deriving option key, unit, default, and bounds from catalog."""
    defn = SETTING_DEFINITIONS_BY_KEY[key]
    spec = get_setting_spec(key)
    min_val, max_val, step = get_numeric_bounds(key)
    return KrautControlNumberDescription(
        key=key,
        translation_key=key,
        option_key=spec.option_key,
        default_value=float(spec.default),
        device_class=device_class,
        native_unit_of_measurement=_CATALOG_UNIT_TO_HA.get(defn.unit, defn.unit),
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
        mode=NumberMode.BOX,
    ),
    _catalog_number(
        "night_temp_offset",
        device_class=NumberDeviceClass.TEMPERATURE_DELTA,
        mode=NumberMode.BOX,
    ),
    _catalog_number("vpd_offset", mode=NumberMode.BOX),
    _catalog_number(
        "manual_target_temp",
        device_class=NumberDeviceClass.TEMPERATURE,
        mode=NumberMode.BOX,
    ),
    _catalog_number(
        "manual_target_rh",
        device_class=NumberDeviceClass.HUMIDITY,
        mode=NumberMode.BOX,
    ),
    _catalog_number("manual_target_vpd", mode=NumberMode.BOX),
    _catalog_number(
        "manual_night_temp_drop",
        device_class=NumberDeviceClass.TEMPERATURE_DELTA,
        mode=NumberMode.BOX,
        entity_registry_enabled_default=False,
    ),
    _catalog_number(
        "day_leaf_temp_offset",
        device_class=NumberDeviceClass.TEMPERATURE_DELTA,
        mode=NumberMode.BOX,
        entity_registry_enabled_default=False,
    ),
    _catalog_number(
        "night_leaf_temp_offset",
        device_class=NumberDeviceClass.TEMPERATURE_DELTA,
        mode=NumberMode.BOX,
        entity_registry_enabled_default=False,
    ),
    _catalog_number(
        "min_exhaust_speed",
        mode=NumberMode.SLIDER,
        capability_fn=has_variable_exhaust_fan,
    ),
    _catalog_number(
        "max_exhaust_speed",
        mode=NumberMode.SLIDER,
        capability_fn=has_variable_exhaust_fan,
    ),
    _catalog_number(
        "min_circulation_speed",
        mode=NumberMode.SLIDER,
        capability_fn=has_variable_circulation_fan,
    ),
    _catalog_number(
        "max_circulation_speed",
        mode=NumberMode.SLIDER,
        capability_fn=has_variable_circulation_fan,
    ),
    _catalog_number(
        "max_light_intensity",
        mode=NumberMode.SLIDER,
        capability_fn=has_dimmable_grow_light,
    ),
    _catalog_number(
        "sunrise_ramp_duration",
        mode=NumberMode.BOX,
        entity_registry_enabled_default=False,
        capability_fn=has_dimmable_grow_light,
    ),
)


LUNG_ROOM_NUMBER_DESCRIPTIONS: tuple[KrautControlNumberDescription, ...] = (
    _catalog_number("lung_room_max_rh", mode=NumberMode.SLIDER),
    _catalog_number(
        "lung_room_min_temp",
        device_class=NumberDeviceClass.TEMPERATURE,
        mode=NumberMode.BOX,
    ),
    _catalog_number(
        "lung_room_max_temp",
        device_class=NumberDeviceClass.TEMPERATURE,
        mode=NumberMode.BOX,
    ),
    _catalog_number(
        "lung_room_min_ventilation",
        mode=NumberMode.SLIDER,
        capability_fn=_has_lung_room_ventilation,
    ),
    _catalog_number(
        "lung_room_max_ventilation",
        mode=NumberMode.SLIDER,
        capability_fn=_has_lung_room_ventilation,
    ),
    _catalog_number(
        "lung_room_quiet_max_ventilation",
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
                KrautControlConfigNumber(coordinator, desc, subentry=lung_sub)
                for desc in LUNG_ROOM_NUMBER_DESCRIPTIONS
                if desc.capability_fn(coordinator)
            ],
            config_subentry_id=lung_sub.subentry_id,
        )


class KrautControlConfigNumber(KrautControlOptionEntity, NumberEntity):
    """Number entity persisting fine-tuning limits into ``entry.options`` or the Lung Room."""

    entity_description: KrautControlNumberDescription

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        description: KrautControlNumberDescription,
        *,
        subentry: ConfigSubentry | None = None,
    ) -> None:
        super().__init__(
            coordinator,
            description.key,
            option_key=description.option_key,
            default_value=description.default_value,
            subentry=subentry,
        )
        self.entity_description = description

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
