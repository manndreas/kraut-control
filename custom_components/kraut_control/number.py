"""Capability-driven CONFIG number entities for fine-tuning KrautControl."""

from __future__ import annotations

import math
from collections.abc import Callable, Iterable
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
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .advisors.capabilities import (
    grow_light_dimmable_status,
    has_configured_power_telemetry,
    has_dimmable_grow_light,
    has_variable_circulation_fan,
    has_variable_exhaust_fan,
)
from .bindings import TUNING_BOUNDS, get_role_control
from .coercion import safe_float as _safe_float
from .const import (
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_EC_SENSOR,
    CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    CONF_MAX_ROOM_RH_PCT,
    CONF_MAX_ROOM_TEMP_C,
    CONF_MAX_ROOM_VENTILATION_PCT,
    CONF_MIN_ROOM_TEMP_C,
    CONF_MIN_ROOM_VENTILATION_PCT,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
    CONF_PH_SENSOR,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_WATER_TEMP_SENSOR,
    DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
    DEFAULT_LUNG_ROOM_MAX_RH_PCT,
    DEFAULT_LUNG_ROOM_MAX_TEMP_C,
    DEFAULT_LUNG_ROOM_MIN_TEMP_C,
    DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    DEFAULT_MAX_CIRCULATION_PCT,
    DEFAULT_MAX_EXHAUST_PCT,
    DEFAULT_MAX_LIGHT_INTENSITY_PCT,
    DEFAULT_MAX_ROOM_VENTILATION_PCT,
    DEFAULT_MIN_CIRCULATION_PCT,
    DEFAULT_MIN_ODOR_EXHAUST_PCT,
    DEFAULT_MIN_ROOM_VENTILATION_PCT,
    DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
    DEFAULT_SUNRISE_RAMP_MINUTES,
    DOMAIN,
    OPT_DAY_TEMP_OFFSET_C,
    OPT_MAX_CIRCULATION_PCT,
    OPT_MAX_EXHAUST_PCT,
    OPT_MAX_LIGHT_INTENSITY_PCT,
    OPT_MIN_CIRCULATION_PCT,
    OPT_MIN_EXHAUST_PCT,
    OPT_NIGHT_TEMP_OFFSET_C,
    OPT_SUNRISE_RAMP_MINUTES,
    OPT_VPD_OFFSET_KPA,
)
from .coordinator import KrautControlCoordinator
from .engine.models import ActuatorRole
from .entity import KrautControlEntity
from .identifiers import entity_unique_id
from .models import KrautControlConfigEntry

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


def _remove_registered_entity(
    ent_reg: er.EntityRegistry,
    entry_id: str,
    domain_name: str,
    key: str,
    *,
    subentry_id: str | None = None,
) -> int:
    uid = entity_unique_id(entry_id, key, subentry_id=subentry_id)
    ent_id = ent_reg.async_get_entity_id(domain_name, DOMAIN, uid)
    if ent_id is not None:
        ent_reg.async_remove(ent_id)
        return 1
    return 0


def _cleanup_subentry_orphans(
    ent_reg: er.EntityRegistry,
    entry_id: str,
    coordinator: KrautControlCoordinator,
) -> int:
    removed = 0
    if (lung_sub := coordinator.lung_room_subentry) is not None:
        removed += _remove_unsupported_descriptions(
            ent_reg,
            entry_id,
            coordinator,
            (
                ("number", LUNG_ROOM_NUMBER_DESCRIPTIONS),
                ("switch", _lung_room_switch_descriptions()),
            ),
            subentry_id=lung_sub.subentry_id,
        )

    for irr_sub in coordinator.irrigation_zone_subentries:
        zd = irr_sub.data
        optional_sensors = (
            (CONF_SOIL_MOISTURE_SENSOR, "soil_moisture"),
            (CONF_EC_SENSOR, "reservoir_ec"),
            (CONF_PH_SENSOR, "reservoir_ph"),
            (CONF_WATER_TEMP_SENSOR, "reservoir_water_temperature"),
        )
        for conf_key, ent_key in optional_sensors:
            if not zd.get(conf_key):
                removed += _remove_registered_entity(
                    ent_reg, entry_id, "sensor", ent_key, subentry_id=irr_sub.subentry_id
                )
        if not any(zd.get(k) for k in (CONF_EC_SENSOR, CONF_PH_SENSOR, CONF_WATER_TEMP_SENSOR)):
            removed += _remove_registered_entity(
                ent_reg,
                entry_id,
                "binary_sensor",
                "reservoir_nutrient_drift",
                subentry_id=irr_sub.subentry_id,
            )

    for jar_sub in coordinator.curing_container_subentries:
        if not jar_sub.data.get(CONF_CONTAINER_TEMP_SENSOR):
            removed += _remove_registered_entity(
                ent_reg,
                entry_id,
                "sensor",
                "curing_jar_temperature",
                subentry_id=jar_sub.subentry_id,
            )
    return removed


def cleanup_orphaned_dimmable_light_entities(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
) -> int:
    """Remove dimmable-light entities when the configured light is demonstrably non-dimmable.

    Derived from the descriptions gated by ``has_dimmable_grow_light`` (plus the class-based
    intensity-mode select). Unknown capability (``None``, cold boot) preserves entities.
    """
    from .switch import SWITCH_DESCRIPTIONS

    if (
        grow_light_dimmable_status(hass, get_role_control(entry.data, ActuatorRole.GROW_LIGHT))
        is not False
    ):
        return 0
    ent_reg = er.async_get(hass)
    specs: list[tuple[str, str]] = [("select", "light_intensity_mode")]
    specs += [
        ("number", d.key) for d in NUMBER_DESCRIPTIONS if d.capability_fn is has_dimmable_grow_light
    ]
    specs += [
        ("switch", d.key) for d in SWITCH_DESCRIPTIONS if d.capability_fn is has_dimmable_grow_light
    ]
    return sum(
        _remove_registered_entity(ent_reg, entry.entry_id, domain_name, key)
        for domain_name, key in specs
    )


def _lung_room_switch_descriptions() -> tuple[Any, ...]:
    from .switch import LUNG_ROOM_SWITCH_DESCRIPTIONS

    return LUNG_ROOM_SWITCH_DESCRIPTIONS


def _remove_unsupported_descriptions(
    ent_reg: er.EntityRegistry,
    entry_id: str,
    coordinator: KrautControlCoordinator,
    groups: tuple[tuple[str, Iterable[Any]], ...],
    *,
    subentry_id: str | None = None,
) -> int:
    """Remove registered entities whose description ``capability_fn`` is currently False.

    Single source of truth: the same ``capability_fn`` that gates entity creation.
    """
    removed = 0
    for domain_name, descriptions in groups:
        for desc in descriptions:
            if desc.capability_fn(coordinator):
                continue
            removed += _remove_registered_entity(
                ent_reg, entry_id, domain_name, desc.key, subentry_id=subentry_id
            )
    return removed


def cleanup_orphaned_capability_entities(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    coordinator: KrautControlCoordinator,
) -> int:
    """Remove stale capability-gated entities whose backing hardware/option was removed.

    The gates are derived from each platform's ``*_DESCRIPTIONS`` ``capability_fn`` so they
    cannot drift from entity creation. Only entities created by dedicated classes (not
    descriptions) are listed explicitly below.
    """
    from .binary_sensor import GROWBOX_BINARY_SENSOR_DESCRIPTIONS
    from .button import BUTTON_DESCRIPTIONS
    from .sensor import GROWBOX_SENSOR_DESCRIPTIONS
    from .switch import SWITCH_DESCRIPTIONS

    ent_reg = er.async_get(hass)
    eid = entry.entry_id
    removed = cleanup_orphaned_dimmable_light_entities(hass, entry)
    removed += _remove_unsupported_descriptions(
        ent_reg,
        eid,
        coordinator,
        (
            ("sensor", GROWBOX_SENSOR_DESCRIPTIONS),
            ("binary_sensor", GROWBOX_BINARY_SENSOR_DESCRIPTIONS),
            ("switch", SWITCH_DESCRIPTIONS),
            ("number", NUMBER_DESCRIPTIONS),
            ("button", BUTTON_DESCRIPTIONS),
        ),
    )

    # Entities created by dedicated classes (no description) and their gates.
    class_gated: tuple[tuple[bool, tuple[tuple[str, str], ...]], ...] = (
        (
            has_configured_power_telemetry(coordinator),
            (
                ("sensor", "lifetime_energy"),
                ("sensor", "run_electricity_cost"),
                ("sensor", "projected_run_electricity_cost"),
            ),
        ),
    )
    for is_supported, specs in class_gated:
        if not is_supported:
            for domain_name, key in specs:
                removed += _remove_registered_entity(ent_reg, eid, domain_name, key)

    return removed + _cleanup_subentry_orphans(ent_reg, eid, coordinator)


@dataclass(frozen=True, kw_only=True)
class KrautControlNumberDescription(NumberEntityDescription):
    """Declarative ``EntityCategory.CONFIG`` number setting stored in ``entry.options``."""

    option_key: str
    default_value: float
    capability_fn: Callable[[KrautControlCoordinator], bool] = lambda _c: True


NUMBER_DESCRIPTIONS: tuple[KrautControlNumberDescription, ...] = (
    KrautControlNumberDescription(
        key="day_temp_offset",
        translation_key="day_temp_offset",
        option_key=OPT_DAY_TEMP_OFFSET_C,
        default_value=0.0,
        device_class=NumberDeviceClass.TEMPERATURE_DELTA,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        native_min_value=TUNING_BOUNDS[OPT_DAY_TEMP_OFFSET_C].minimum,
        native_max_value=TUNING_BOUNDS[OPT_DAY_TEMP_OFFSET_C].maximum,
        native_step=0.5,
        mode=NumberMode.BOX,
        entity_category=EntityCategory.CONFIG,
    ),
    KrautControlNumberDescription(
        key="night_temp_offset",
        translation_key="night_temp_offset",
        option_key=OPT_NIGHT_TEMP_OFFSET_C,
        default_value=0.0,
        device_class=NumberDeviceClass.TEMPERATURE_DELTA,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        native_min_value=TUNING_BOUNDS[OPT_NIGHT_TEMP_OFFSET_C].minimum,
        native_max_value=TUNING_BOUNDS[OPT_NIGHT_TEMP_OFFSET_C].maximum,
        native_step=0.5,
        mode=NumberMode.BOX,
        entity_category=EntityCategory.CONFIG,
    ),
    KrautControlNumberDescription(
        key="vpd_offset",
        translation_key="vpd_offset",
        option_key=OPT_VPD_OFFSET_KPA,
        default_value=0.0,
        native_unit_of_measurement=UnitOfPressure.KPA,
        native_min_value=TUNING_BOUNDS[OPT_VPD_OFFSET_KPA].minimum,
        native_max_value=TUNING_BOUNDS[OPT_VPD_OFFSET_KPA].maximum,
        native_step=0.05,
        mode=NumberMode.BOX,
        entity_category=EntityCategory.CONFIG,
    ),
    KrautControlNumberDescription(
        key="day_leaf_temp_offset",
        translation_key="day_leaf_temp_offset",
        option_key=CONF_DAY_LEAF_TEMP_OFFSET_C,
        default_value=DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
        device_class=NumberDeviceClass.TEMPERATURE_DELTA,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        native_min_value=TUNING_BOUNDS[CONF_DAY_LEAF_TEMP_OFFSET_C].minimum,
        native_max_value=TUNING_BOUNDS[CONF_DAY_LEAF_TEMP_OFFSET_C].maximum,
        native_step=0.1,
        mode=NumberMode.BOX,
        entity_category=EntityCategory.CONFIG,
        entity_registry_enabled_default=False,
    ),
    KrautControlNumberDescription(
        key="night_leaf_temp_offset",
        translation_key="night_leaf_temp_offset",
        option_key=CONF_NIGHT_LEAF_TEMP_OFFSET_C,
        default_value=DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
        device_class=NumberDeviceClass.TEMPERATURE_DELTA,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        native_min_value=TUNING_BOUNDS[CONF_NIGHT_LEAF_TEMP_OFFSET_C].minimum,
        native_max_value=TUNING_BOUNDS[CONF_NIGHT_LEAF_TEMP_OFFSET_C].maximum,
        native_step=0.1,
        mode=NumberMode.BOX,
        entity_category=EntityCategory.CONFIG,
        entity_registry_enabled_default=False,
    ),
    KrautControlNumberDescription(
        key="min_exhaust_speed",
        translation_key="min_exhaust_speed",
        option_key=OPT_MIN_EXHAUST_PCT,
        default_value=DEFAULT_MIN_ODOR_EXHAUST_PCT,
        native_unit_of_measurement=PERCENTAGE,
        native_min_value=TUNING_BOUNDS[OPT_MIN_EXHAUST_PCT].minimum,
        native_max_value=TUNING_BOUNDS[OPT_MIN_EXHAUST_PCT].maximum,
        native_step=5.0,
        mode=NumberMode.SLIDER,
        entity_category=EntityCategory.CONFIG,
        capability_fn=has_variable_exhaust_fan,
    ),
    KrautControlNumberDescription(
        key="max_exhaust_speed",
        translation_key="max_exhaust_speed",
        option_key=OPT_MAX_EXHAUST_PCT,
        default_value=DEFAULT_MAX_EXHAUST_PCT,
        native_unit_of_measurement=PERCENTAGE,
        native_min_value=TUNING_BOUNDS[OPT_MAX_EXHAUST_PCT].minimum,
        native_max_value=TUNING_BOUNDS[OPT_MAX_EXHAUST_PCT].maximum,
        native_step=5.0,
        mode=NumberMode.SLIDER,
        entity_category=EntityCategory.CONFIG,
        capability_fn=has_variable_exhaust_fan,
    ),
    KrautControlNumberDescription(
        key="min_circulation_speed",
        translation_key="min_circulation_speed",
        option_key=OPT_MIN_CIRCULATION_PCT,
        default_value=DEFAULT_MIN_CIRCULATION_PCT,
        native_unit_of_measurement=PERCENTAGE,
        native_min_value=TUNING_BOUNDS[OPT_MIN_CIRCULATION_PCT].minimum,
        native_max_value=TUNING_BOUNDS[OPT_MIN_CIRCULATION_PCT].maximum,
        native_step=5.0,
        mode=NumberMode.SLIDER,
        entity_category=EntityCategory.CONFIG,
        capability_fn=has_variable_circulation_fan,
    ),
    KrautControlNumberDescription(
        key="max_circulation_speed",
        translation_key="max_circulation_speed",
        option_key=OPT_MAX_CIRCULATION_PCT,
        default_value=DEFAULT_MAX_CIRCULATION_PCT,
        native_unit_of_measurement=PERCENTAGE,
        native_min_value=TUNING_BOUNDS[OPT_MAX_CIRCULATION_PCT].minimum,
        native_max_value=TUNING_BOUNDS[OPT_MAX_CIRCULATION_PCT].maximum,
        native_step=5.0,
        mode=NumberMode.SLIDER,
        entity_category=EntityCategory.CONFIG,
        capability_fn=has_variable_circulation_fan,
    ),
    KrautControlNumberDescription(
        key="max_light_intensity",
        translation_key="max_light_intensity",
        option_key=OPT_MAX_LIGHT_INTENSITY_PCT,
        default_value=DEFAULT_MAX_LIGHT_INTENSITY_PCT,
        native_unit_of_measurement=PERCENTAGE,
        native_min_value=10.0,
        native_max_value=100.0,
        native_step=5.0,
        mode=NumberMode.SLIDER,
        entity_category=EntityCategory.CONFIG,
        capability_fn=has_dimmable_grow_light,
    ),
    KrautControlNumberDescription(
        key="sunrise_ramp_duration",
        translation_key="sunrise_ramp_duration",
        option_key=OPT_SUNRISE_RAMP_MINUTES,
        default_value=DEFAULT_SUNRISE_RAMP_MINUTES,
        native_unit_of_measurement=UnitOfTime.MINUTES,
        native_min_value=0.0,
        native_max_value=90.0,
        native_step=5.0,
        mode=NumberMode.BOX,
        entity_category=EntityCategory.CONFIG,
        entity_registry_enabled_default=False,
        capability_fn=has_dimmable_grow_light,
    ),
)


LUNG_ROOM_NUMBER_DESCRIPTIONS: tuple[KrautControlNumberDescription, ...] = (
    KrautControlNumberDescription(
        key="lung_room_max_rh",
        translation_key="lung_room_max_rh",
        option_key=CONF_MAX_ROOM_RH_PCT,
        default_value=DEFAULT_LUNG_ROOM_MAX_RH_PCT,
        native_unit_of_measurement=PERCENTAGE,
        native_min_value=TUNING_BOUNDS[CONF_MAX_ROOM_RH_PCT].minimum,
        native_max_value=TUNING_BOUNDS[CONF_MAX_ROOM_RH_PCT].maximum,
        native_step=1.0,
        mode=NumberMode.SLIDER,
        entity_category=EntityCategory.CONFIG,
    ),
    KrautControlNumberDescription(
        key="lung_room_min_temp",
        translation_key="lung_room_min_temp",
        option_key=CONF_MIN_ROOM_TEMP_C,
        default_value=DEFAULT_LUNG_ROOM_MIN_TEMP_C,
        device_class=NumberDeviceClass.TEMPERATURE,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        native_min_value=TUNING_BOUNDS[CONF_MIN_ROOM_TEMP_C].minimum,
        native_max_value=TUNING_BOUNDS[CONF_MIN_ROOM_TEMP_C].maximum,
        native_step=0.5,
        mode=NumberMode.BOX,
        entity_category=EntityCategory.CONFIG,
    ),
    KrautControlNumberDescription(
        key="lung_room_max_temp",
        translation_key="lung_room_max_temp",
        option_key=CONF_MAX_ROOM_TEMP_C,
        default_value=DEFAULT_LUNG_ROOM_MAX_TEMP_C,
        device_class=NumberDeviceClass.TEMPERATURE,
        native_unit_of_measurement=UnitOfTemperature.CELSIUS,
        native_min_value=TUNING_BOUNDS[CONF_MAX_ROOM_TEMP_C].minimum,
        native_max_value=TUNING_BOUNDS[CONF_MAX_ROOM_TEMP_C].maximum,
        native_step=0.5,
        mode=NumberMode.BOX,
        entity_category=EntityCategory.CONFIG,
    ),
    KrautControlNumberDescription(
        key="lung_room_min_ventilation",
        translation_key="lung_room_min_ventilation",
        option_key=CONF_MIN_ROOM_VENTILATION_PCT,
        default_value=DEFAULT_MIN_ROOM_VENTILATION_PCT,
        native_unit_of_measurement=PERCENTAGE,
        native_min_value=TUNING_BOUNDS[CONF_MIN_ROOM_VENTILATION_PCT].minimum,
        native_max_value=TUNING_BOUNDS[CONF_MIN_ROOM_VENTILATION_PCT].maximum,
        native_step=5.0,
        mode=NumberMode.SLIDER,
        entity_category=EntityCategory.CONFIG,
        capability_fn=lambda c: bool(
            c.lung_room_subentry is not None
            and c.lung_room_subentry.data.get(CONF_ROOM_VENTILATION_ENTITY)
        ),
    ),
    KrautControlNumberDescription(
        key="lung_room_max_ventilation",
        translation_key="lung_room_max_ventilation",
        option_key=CONF_MAX_ROOM_VENTILATION_PCT,
        default_value=DEFAULT_MAX_ROOM_VENTILATION_PCT,
        native_unit_of_measurement=PERCENTAGE,
        native_min_value=TUNING_BOUNDS[CONF_MAX_ROOM_VENTILATION_PCT].minimum,
        native_max_value=TUNING_BOUNDS[CONF_MAX_ROOM_VENTILATION_PCT].maximum,
        native_step=5.0,
        mode=NumberMode.SLIDER,
        entity_category=EntityCategory.CONFIG,
        capability_fn=lambda c: bool(
            c.lung_room_subentry is not None
            and c.lung_room_subentry.data.get(CONF_ROOM_VENTILATION_ENTITY)
        ),
    ),
    KrautControlNumberDescription(
        key="lung_room_quiet_max_ventilation",
        translation_key="lung_room_quiet_max_ventilation",
        option_key=CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
        default_value=DEFAULT_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
        native_unit_of_measurement=PERCENTAGE,
        native_min_value=TUNING_BOUNDS[CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT].minimum,
        native_max_value=TUNING_BOUNDS[CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT].maximum,
        native_step=5.0,
        mode=NumberMode.SLIDER,
        entity_category=EntityCategory.CONFIG,
        capability_fn=lambda c: bool(
            c.lung_room_subentry is not None
            and c.lung_room_subentry.data.get(CONF_ROOM_VENTILATION_ENTITY)
        ),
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
