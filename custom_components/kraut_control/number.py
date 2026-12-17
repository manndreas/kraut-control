"""Capability-driven CONFIG number entities for fine-tuning KrautControl."""

# pyright: reportIncompatibleVariableOverride=false
from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any

from homeassistant.components.fan import FanEntityFeature
from homeassistant.components.number import (
    NumberDeviceClass,
    NumberEntity,
    NumberEntityDescription,
    NumberMode,
)
from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import (
    PERCENTAGE,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
    EntityCategory,
    UnitOfPressure,
    UnitOfTemperature,
    UnitOfTime,
)
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .const import (
    CONF_CIRCULATION_FANS,
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_EXHAUST_FAN,
    CONF_GROW_LIGHT,
    CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
    CONF_MAX_ROOM_RH_PCT,
    CONF_MAX_ROOM_TEMP_C,
    CONF_MAX_ROOM_VENTILATION_PCT,
    CONF_MIN_ROOM_TEMP_C,
    CONF_MIN_ROOM_VENTILATION_PCT,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
    CONF_ROOM_VENTILATION_ENTITY,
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
from .entity import KrautControlEntity
from .identifiers import entity_unique_id
from .models import KrautControlConfigEntry

PARALLEL_UPDATES = 0

_DIMMABLE_LIGHT_ENTITY_SPECS: tuple[tuple[str, str], ...] = (
    ("switch", "inspection_dim_enabled"),
    ("number", "max_light_intensity"),
    ("number", "sunrise_ramp_duration"),
    ("select", "light_intensity_mode"),
)


def grow_light_dimmable_status(hass: HomeAssistant, raw_entity_id: Any) -> bool | None:
    """Return ``True`` if dimmable, ``False`` if demonstrably non-dimmable, or ``None`` if unknown.

    Falls back to ``entity_registry`` persisted ``capabilities["supported_color_modes"]``
    when the live state is missing or unavailable during Home Assistant cold boot.
    """
    if not isinstance(raw_entity_id, str) or not raw_entity_id.strip():
        return False
    entity_id = raw_entity_id.strip()
    if entity_id.startswith("switch."):
        return False
    if entity_id.startswith(("number.", "select.")):
        return True
    if entity_id.startswith("light."):
        state = hass.states.get(entity_id)
        if state is not None and state.state not in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            raw_modes = state.attributes.get("supported_color_modes")
            if isinstance(raw_modes, (list, tuple, set, frozenset)) and raw_modes:
                return any(str(mode).lower() not in ("onoff", "unknown") for mode in raw_modes)
            if state.attributes.get("brightness") is not None:
                return True
        reg_entry = er.async_get(hass).async_get(entity_id)
        if reg_entry is not None and isinstance(reg_entry.capabilities, Mapping):
            cap_modes = reg_entry.capabilities.get("supported_color_modes")
            if isinstance(cap_modes, (list, tuple, set, frozenset)) and cap_modes:
                return any(str(mode).lower() not in ("onoff", "unknown") for mode in cap_modes)
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return None
        return True
    return False


def has_dimmable_grow_light(coordinator: KrautControlCoordinator) -> bool:
    """Return True when a dimmable or stepped grow-light actuator is configured."""
    return (
        grow_light_dimmable_status(coordinator.hass, coordinator.entry.data.get(CONF_GROW_LIGHT))
        is True
    )


def cleanup_orphaned_dimmable_light_entities(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
) -> int:
    """Remove stale dimmable-light entities when the configured light is demonstrably non-dimmable."""
    if grow_light_dimmable_status(hass, entry.data.get(CONF_GROW_LIGHT)) is not False:
        return 0
    ent_reg = er.async_get(hass)
    removed = 0
    for domain_name, key in _DIMMABLE_LIGHT_ENTITY_SPECS:
        uid = entity_unique_id(entry.entry_id, key)
        ent_id = ent_reg.async_get_entity_id(domain_name, DOMAIN, uid)
        if ent_id is not None:
            ent_reg.async_remove(ent_id)
            removed += 1
    return removed


def has_variable_circulation_fan(coordinator: KrautControlCoordinator) -> bool:
    """Return True when at least one variable-speed or stepped circulation fan is configured."""
    raw_fans = coordinator.entry.data.get(CONF_CIRCULATION_FANS)
    if not isinstance(raw_fans, (list, tuple)):
        return False
    for item in raw_fans:
        if not isinstance(item, str) or not item.strip():
            continue
        entity_id = item.strip()
        if entity_id.startswith("switch."):
            continue
        if entity_id.startswith(("number.", "select.")):
            return True
        if entity_id.startswith("fan."):
            state = coordinator.hass.states.get(entity_id)
            if state is None or "supported_features" not in state.attributes:
                return True
            if int(state.attributes["supported_features"]) & FanEntityFeature.SET_SPEED:
                return True
    return False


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
        native_min_value=-5.0,
        native_max_value=5.0,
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
        native_min_value=-5.0,
        native_max_value=5.0,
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
        native_min_value=-0.5,
        native_max_value=0.5,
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
        native_min_value=-5.0,
        native_max_value=2.0,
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
        native_min_value=-3.0,
        native_max_value=2.0,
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
        native_min_value=0.0,
        native_max_value=100.0,
        native_step=5.0,
        mode=NumberMode.SLIDER,
        entity_category=EntityCategory.CONFIG,
        capability_fn=lambda c: bool(c.entry.data.get(CONF_EXHAUST_FAN)),
    ),
    KrautControlNumberDescription(
        key="max_exhaust_speed",
        translation_key="max_exhaust_speed",
        option_key=OPT_MAX_EXHAUST_PCT,
        default_value=DEFAULT_MAX_EXHAUST_PCT,
        native_unit_of_measurement=PERCENTAGE,
        native_min_value=20.0,
        native_max_value=100.0,
        native_step=5.0,
        mode=NumberMode.SLIDER,
        entity_category=EntityCategory.CONFIG,
        capability_fn=lambda c: bool(c.entry.data.get(CONF_EXHAUST_FAN)),
    ),
    KrautControlNumberDescription(
        key="min_circulation_speed",
        translation_key="min_circulation_speed",
        option_key=OPT_MIN_CIRCULATION_PCT,
        default_value=DEFAULT_MIN_CIRCULATION_PCT,
        native_unit_of_measurement=PERCENTAGE,
        native_min_value=0.0,
        native_max_value=100.0,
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
        native_min_value=10.0,
        native_max_value=100.0,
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
        native_min_value=45.0,
        native_max_value=75.0,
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
        native_min_value=12.0,
        native_max_value=26.0,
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
        native_min_value=16.0,
        native_max_value=32.0,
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
        native_min_value=0.0,
        native_max_value=100.0,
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
        native_min_value=10.0,
        native_max_value=100.0,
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
        native_min_value=0.0,
        native_max_value=100.0,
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
    ) -> None:
        super().__init__(coordinator, description.key)
        self.entity_description = description

    @property
    def native_value(self) -> float:
        """Return the current configured value."""
        raw = self.coordinator.entry.options.get(
            self.entity_description.option_key,
            self.entity_description.default_value,
        )
        return float(raw)

    async def async_set_native_value(self, value: float) -> None:
        """Persist the updated tuning value and trigger an evaluation tick."""
        await self.coordinator.async_update_option_value(
            self.entity_description.option_key,
            float(value),
        )


class KrautControlLungRoomNumber(KrautControlEntity, NumberEntity):
    """Number entity persisting Lung-Room limits onto the shared Lung-Room subentry."""

    entity_description: KrautControlNumberDescription

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        description: KrautControlNumberDescription,
        subentry: ConfigSubentry,
    ) -> None:
        super().__init__(coordinator, description.key, subentry=subentry)
        self.entity_description = description

    @property
    def native_value(self) -> float:
        """Return the current configured Lung-Room threshold."""
        sub = self.coordinator.lung_room_subentry
        raw = (
            sub.data.get(
                self.entity_description.option_key,
                self.entity_description.default_value,
            )
            if sub is not None
            else self.entity_description.default_value
        )
        return float(raw)

    async def async_set_native_value(self, value: float) -> None:
        """Persist the updated Lung-Room threshold and sync sharing sibling growboxes."""
        await self.coordinator.async_update_lung_room_setting(
            self.entity_description.option_key,
            float(value),
        )
