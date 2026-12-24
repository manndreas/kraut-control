"""Select entities for KrautControl operating mode, lifecycle phase, and CONFIG enums."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

from homeassistant.components.select import SelectEntity, SelectEntityDescription
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .advisors.capabilities import has_dimmable_grow_light
from .const import CONF_PPFD_SENSOR, DOMAIN
from .coordinator import KrautControlCoordinator
from .engine import LightIntensityMode, OperatingMode
from .entity import KrautControlEntity, KrautControlOptionEntity
from .models import KrautControlConfigEntry
from .settings_catalog import get_setting_spec

PARALLEL_UPDATES = 0


@dataclass(frozen=True, kw_only=True)
class KrautControlSelectDescription(SelectEntityDescription):
    """Declarative ``EntityCategory.CONFIG`` enum selector backed by ``settings_catalog``."""

    option_key: str
    default_value: str
    error_translation_key: str
    options_fn: Callable[[KrautControlCoordinator], list[str]] | None = None
    capability_fn: Callable[[KrautControlCoordinator], bool] = lambda _c: True


def _light_intensity_options(coordinator: KrautControlCoordinator) -> list[str]:
    """Return available light intensity modes (unlocks PPFD mode when sensor exists)."""
    opts = list(get_setting_spec("light_intensity_mode").options)
    if not coordinator.entry.options.get(CONF_PPFD_SENSOR):
        return [opt for opt in opts if opt != LightIntensityMode.PPFD_TARGET.value]
    return opts


def _catalog_select(
    key: str,
    *,
    error_translation_key: str,
    options_fn: Callable[[KrautControlCoordinator], list[str]] | None = None,
    capability_fn: Callable[[KrautControlCoordinator], bool] = lambda _c: True,
) -> KrautControlSelectDescription:
    """Build a select description deriving option key, options, and default from the catalog."""
    spec = get_setting_spec(key)
    return KrautControlSelectDescription(
        key=key,
        translation_key=key,
        option_key=spec.option_key,
        default_value=str(spec.default),
        options=list(spec.options),
        entity_category=EntityCategory.CONFIG,
        error_translation_key=error_translation_key,
        options_fn=options_fn,
        capability_fn=capability_fn,
    )


SELECT_DESCRIPTIONS: tuple[KrautControlSelectDescription, ...] = (
    _catalog_select(
        "manual_target_mode",
        error_translation_key="invalid_manual_target_mode",
    ),
    _catalog_select(
        "light_intensity_mode",
        error_translation_key="invalid_light_intensity_mode",
        options_fn=_light_intensity_options,
        capability_fn=has_dimmable_grow_light,
    ),
)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: KrautControlConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Set up KrautControl select entities."""
    del hass
    coordinator = entry.runtime_data.coordinator
    entities: list[SelectEntity] = [
        KrautControlOperatingModeSelect(coordinator),
        KrautControlGrowthPhaseSelect(coordinator),
        *(
            KrautControlConfigSelect(coordinator, desc)
            for desc in SELECT_DESCRIPTIONS
            if desc.capability_fn(coordinator)
        ),
    ]
    async_add_entities(entities)


class KrautControlOperatingModeSelect(KrautControlEntity, SelectEntity):
    """Primary selector switching between Autopilot, Advisor (Shadow), and Standby."""

    _attr_translation_key = "operating_mode"

    def __init__(self, coordinator: KrautControlCoordinator) -> None:
        super().__init__(coordinator, "operating_mode")
        self._attr_options = [m.value for m in OperatingMode]

    @property
    def current_option(self) -> str:
        """Return the active operating mode."""
        return self.coordinator.stored_state.operating_mode.value

    async def async_select_option(self, option: str) -> None:
        """Change the growbox operating mode."""
        try:
            mode = OperatingMode(option)
        except ValueError as err:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="invalid_operating_mode",
                translation_placeholders={
                    "growbox": self.coordinator.growbox_display_name(),
                    "option": str(option),
                },
            ) from err
        await self.coordinator.async_set_operating_mode(mode)


class KrautControlGrowthPhaseSelect(KrautControlEntity, SelectEntity):
    """Primary selector switching built-in lifecycle phases or custom recipes."""

    _attr_translation_key = "growth_phase"

    def __init__(self, coordinator: KrautControlCoordinator) -> None:
        super().__init__(coordinator, "growth_phase")

    @property
    def options(self) -> list[str]:
        """Return built-in phases plus any configured custom phase recipes."""
        return self.coordinator.available_phase_options()

    @property
    def current_option(self) -> str:
        """Return the currently active phase or custom recipe option."""
        return self.coordinator.active_phase_option()

    async def async_select_option(self, option: str) -> None:
        """Activate the selected lifecycle phase or custom recipe."""
        await self.coordinator.async_select_phase_option(option)


class KrautControlConfigSelect(KrautControlOptionEntity, SelectEntity):
    """Catalog-driven CONFIG enum selector persisted to ``entry.options``."""

    entity_description: KrautControlSelectDescription

    def __init__(
        self,
        coordinator: KrautControlCoordinator,
        description: KrautControlSelectDescription,
    ) -> None:
        super().__init__(
            coordinator,
            description.key,
            option_key=description.option_key,
            default_value=description.default_value,
        )
        self.entity_description = description

    @property
    def options(self) -> list[str]:
        """Return available options (honoring optional dynamic capability filters)."""
        if self.entity_description.options_fn is not None:
            return self.entity_description.options_fn(self.coordinator)
        return list(self.entity_description.options or ())

    @property
    def current_option(self) -> str:
        """Return the stored option, falling back to default if its backing sensor vanished."""
        raw = str(self._read_raw_value())
        if raw in self.options:
            return raw
        return self.entity_description.default_value

    async def async_select_option(self, option: str) -> None:
        """Persist the selected option without reloading the entry."""
        if option not in self.options:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key=self.entity_description.error_translation_key,
                translation_placeholders={
                    "growbox": self.coordinator.growbox_display_name(),
                    "option": str(option),
                },
            )
        await self._async_write_value(option)
