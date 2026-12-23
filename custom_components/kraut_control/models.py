"""Home Assistant runtime data structures for KrautControl config entries."""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.util.hass_dict import HassKey

from .adapters import HardwareAdapter, ManualOverrideTracker, StartupGraceTracker
from .const import DOMAIN
from .persistence import KrautControlStore, StoredGrowboxState

if TYPE_CHECKING:
    from .coordinator import KrautControlCoordinator
    from .lung_room import LungRoomDomainCoordinator


@dataclass(slots=True)
class KrautControlRuntimeData:
    """Typed ``entry.runtime_data`` payload attached during ``async_setup_entry``."""

    store: KrautControlStore
    state: StoredGrowboxState
    startup_grace: StartupGraceTracker
    override_tracker: ManualOverrideTracker
    adapters: dict[str, HardwareAdapter]
    coordinator: KrautControlCoordinator


@dataclass(slots=True)
class KrautControlDomainData:
    """Typed ``hass.data[DOMAIN]`` singleton shared by every KrautControl config entry."""

    startup_grace: StartupGraceTracker
    lung_room: LungRoomDomainCoordinator


DATA_DOMAIN: HassKey[KrautControlDomainData] = HassKey(DOMAIN)


@callback
def async_get_domain_data(hass: HomeAssistant) -> KrautControlDomainData:
    """Return (creating on first use) the domain-wide startup grace tracker and room arbiter."""
    existing = hass.data.get(DATA_DOMAIN)
    if isinstance(existing, KrautControlDomainData):
        return existing
    from .lung_room import LungRoomDomainCoordinator

    startup_grace = StartupGraceTracker(hass)
    startup_grace.async_start()
    data = KrautControlDomainData(
        startup_grace=startup_grace,
        lung_room=LungRoomDomainCoordinator(hass, startup_grace=startup_grace),
    )
    hass.data[DATA_DOMAIN] = data
    return data


type KrautControlConfigEntry = ConfigEntry[KrautControlRuntimeData]
