"""Home Assistant runtime data structures for KrautControl config entries."""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Final

from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.core import HomeAssistant, callback
from homeassistant.util.hass_dict import HassKey

from .const import DOMAIN

if TYPE_CHECKING:
    from .adapters import HardwareAdapter, ManualOverrideTracker, StartupGraceTracker
    from .coordinator import KrautControlCoordinator
    from .lung_room import LungRoomDomainCoordinator
    from .persistence import KrautControlStore, StoredGrowboxState


@dataclass(frozen=True, slots=True)
class KrautControlRuntimeData:
    """Typed ``entry.runtime_data`` payload attached during ``async_setup_entry``."""

    store: KrautControlStore
    state: StoredGrowboxState
    startup_grace: StartupGraceTracker
    override_tracker: ManualOverrideTracker
    adapters: dict[str, HardwareAdapter]
    coordinator: KrautControlCoordinator


@dataclass(frozen=True, slots=True)
class KrautControlDomainData:
    """Typed ``hass.data[DOMAIN]`` singleton shared by every KrautControl config entry."""

    startup_grace: StartupGraceTracker
    lung_room: LungRoomDomainCoordinator


DATA_DOMAIN: Final[HassKey[KrautControlDomainData]] = HassKey(DOMAIN)


@callback
def async_get_domain_data(hass: HomeAssistant) -> KrautControlDomainData:
    """Return (creating on first use) the domain-wide startup grace tracker and room arbiter."""
    existing = hass.data.get(DATA_DOMAIN)
    if isinstance(existing, KrautControlDomainData):
        return existing
    from .adapters import StartupGraceTracker
    from .lung_room import LungRoomDomainCoordinator

    startup_grace = StartupGraceTracker(hass)
    data = KrautControlDomainData(
        startup_grace=startup_grace,
        lung_room=LungRoomDomainCoordinator(hass, startup_grace=startup_grace),
    )
    # Start after construction succeeds so a failed arbiter init cannot leak a bus listener.
    startup_grace.async_start()
    hass.data[DATA_DOMAIN] = data
    return data


def get_loaded_runtime_data(entry: ConfigEntry[Any]) -> KrautControlRuntimeData | None:
    """Return runtime data for a loaded, non-unloading config entry, else ``None``."""
    if entry.state is not ConfigEntryState.LOADED:
        return None
    runtime: object = getattr(entry, "runtime_data", None)
    # HA leaves entry.state as LOADED during async_unload_entry teardown.
    if not isinstance(runtime, KrautControlRuntimeData) or runtime.coordinator.is_unloading:
        return None
    return runtime


type KrautControlConfigEntry = ConfigEntry[KrautControlRuntimeData]
