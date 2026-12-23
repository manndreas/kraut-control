"""Select entities for KrautControl operating mode and lifecycle phase."""

from __future__ import annotations

from homeassistant.components.select import SelectEntity
from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .advisors.capabilities import has_dimmable_grow_light
from .const import CONF_PPFD_SENSOR, DOMAIN, OPT_LIGHT_INTENSITY_MODE, OPT_MANUAL_TARGET_MODE
from .coordinator import KrautControlCoordinator
from .engine import LightIntensityMode, ManualTargetMode, OperatingMode
from .entity import KrautControlEntity
from .models import KrautControlConfigEntry

PARALLEL_UPDATES = 0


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
        KrautControlManualTargetModeSelect(coordinator),
    ]
    if has_dimmable_grow_light(coordinator):
        entities.append(KrautControlLightIntensityModeSelect(coordinator))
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


class KrautControlLightIntensityModeSelect(KrautControlEntity, SelectEntity):
    """CONFIG selector choosing between fixed max %, phase-scaled %, and opt-in PPFD target."""

    _attr_translation_key = "light_intensity_mode"
    _attr_entity_category = EntityCategory.CONFIG

    def __init__(self, coordinator: KrautControlCoordinator) -> None:
        super().__init__(coordinator, "light_intensity_mode")

    @property
    def options(self) -> list[str]:
        """Return available light intensity modes (unlocks PPFD mode when sensor exists)."""
        available = [
            LightIntensityMode.MANUAL_PERCENT.value,
            LightIntensityMode.PHASE_PRESET.value,
        ]
        if self.coordinator.entry.options.get(CONF_PPFD_SENSOR):
            available.append(LightIntensityMode.PPFD_TARGET.value)
        return available

    @property
    def current_option(self) -> str:
        """Return the active light intensity control strategy."""
        raw = str(
            self.coordinator.entry.options.get(
                OPT_LIGHT_INTENSITY_MODE,
                LightIntensityMode.MANUAL_PERCENT.value,
            )
        )
        # Fall back if a stored mode (e.g. ppfd_target) lost its backing sensor.
        if raw in self.options:
            return raw
        return LightIntensityMode.MANUAL_PERCENT.value

    async def async_select_option(self, option: str) -> None:
        """Persist the selected light intensity strategy without reloading the entry."""
        if option not in self.options:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="invalid_light_intensity_mode",
                translation_placeholders={
                    "growbox": self.coordinator.growbox_display_name(),
                    "option": str(option),
                },
            )
        await self.coordinator.async_update_option_value(OPT_LIGHT_INTENSITY_MODE, option)


class KrautControlManualTargetModeSelect(KrautControlEntity, SelectEntity):
    """CONFIG selector choosing which climate axes are regulated in Manual mode."""

    _attr_translation_key = "manual_target_mode"
    _attr_entity_category = EntityCategory.CONFIG

    def __init__(self, coordinator: KrautControlCoordinator) -> None:
        super().__init__(coordinator, "manual_target_mode")
        self._attr_options = [m.value for m in ManualTargetMode]

    @property
    def current_option(self) -> str:
        """Return the active manual target-axis combination."""
        raw = str(
            self.coordinator.entry.options.get(
                OPT_MANUAL_TARGET_MODE,
                ManualTargetMode.TEMP_VPD.value,
            )
        )
        if raw in self._attr_options:
            return raw
        return ManualTargetMode.TEMP_VPD.value

    async def async_select_option(self, option: str) -> None:
        """Persist the selected manual target-axis combination without reloading."""
        if option not in self._attr_options:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="invalid_manual_target_mode",
                translation_placeholders={
                    "growbox": self.coordinator.growbox_display_name(),
                    "option": str(option),
                },
            )
        await self.coordinator.async_update_option_value(OPT_MANUAL_TARGET_MODE, option)
