"""Home Assistant runtime data structures for KrautControl config entries."""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

from homeassistant.config_entries import ConfigEntry

from .adapters import HardwareAdapter, ManualOverrideTracker, StartupGraceTracker
from .store import KrautControlStore, StoredGrowboxState

if TYPE_CHECKING:
    from .coordinator import KrautControlCoordinator


@dataclass(slots=True)
class KrautControlRuntimeData:
    """Typed ``entry.runtime_data`` payload attached during ``async_setup_entry``."""

    store: KrautControlStore
    state: StoredGrowboxState
    startup_grace: StartupGraceTracker
    override_tracker: ManualOverrideTracker
    adapters: dict[str, HardwareAdapter]
    coordinator: KrautControlCoordinator


type KrautControlConfigEntry = ConfigEntry[KrautControlRuntimeData]
