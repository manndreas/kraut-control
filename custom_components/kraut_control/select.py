"""Select entities for KrautControl operating mode and lifecycle phase."""

# pyright: reportIncompatibleVariableOverride=false
from __future__ import annotations

from homeassistant.components.select import SelectEntity
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .coordinator import KrautControlCoordinator
from .engine import OperatingMode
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
    async_add_entities(
        [
            KrautControlOperatingModeSelect(coordinator),
            KrautControlGrowthPhaseSelect(coordinator),
        ]
    )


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
        await self.coordinator.async_set_operating_mode(OperatingMode(option))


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
