"""Home Assistant System Health integration for KrautControl."""

from __future__ import annotations

from typing import Any, Final

from homeassistant.components import system_health
from homeassistant.core import HomeAssistant, callback

from .coercion import opt_str
from .const import DOMAIN
from .coordinator import GrowboxCoordinatorData
from .coordinator.read_models import sensor_degraded_active
from .engine import ControllerStatus
from .i18n import normalize_language, t
from .identifiers import entry_display_name
from .models import DATA_DOMAIN, KrautControlDomainData, KrautControlRuntimeData

__all__ = [
    "async_register",
    "system_health_info",
]

_EMERGENCY_LOCKOUT_STATUSES: Final[frozenset[ControllerStatus]] = frozenset(
    {
        ControllerStatus.EMERGENCY_FIRE_SHUTDOWN,
        ControllerStatus.EMERGENCY_LEAK_LOCKOUT,
        ControllerStatus.EMERGENCY_THERMAL_CUTOFF,
    }
)


@callback
def async_register(
    hass: HomeAssistant,
    register: system_health.SystemHealthRegistration,
) -> None:
    """Register KrautControl system health info callback."""
    del hass
    register.async_register_info(system_health_info)


def _active_entries(
    hass: HomeAssistant,
) -> list[tuple[str, str, KrautControlRuntimeData]]:
    """Return active, non-unloading growboxes sorted deterministically by display name."""
    active: list[tuple[str, str, KrautControlRuntimeData]] = []
    for entry in hass.config_entries.async_loaded_entries(DOMAIN):
        runtime: object = getattr(entry, "runtime_data", None)
        # HA leaves entry.state as LOADED during async_unload_entry teardown.
        if not isinstance(runtime, KrautControlRuntimeData) or runtime.coordinator.is_unloading:
            continue
        active.append((entry_display_name(entry), entry.entry_id, runtime))
    active.sort(key=lambda item: (item[0].casefold(), item[0], item[1]))
    return active


def _shared_lung_room_count(hass: HomeAssistant) -> int:
    """Return active Lung-Room controller count without lazily initializing domain state."""
    domain_data: object = hass.data.get(DATA_DOMAIN)
    if isinstance(domain_data, KrautControlDomainData):
        return domain_data.lung_room.shared_room_count
    return 0


def _resolve_language(hass: HomeAssistant) -> str:
    """Resolve a normalized locale code from ``hass.config.language``."""
    config: object = getattr(hass, "config", None)
    return normalize_language(opt_str(getattr(config, "language", None)))


def _collect_zone_lockouts(
    growbox_name: str,
    data: GrowboxCoordinatorData,
) -> list[str]:
    """Return deterministically ordered irrigation zone lockouts for one growbox."""
    locked_zones = [
        (opt_str(rt.config.name) or zone_id, zone_id, locked_status)
        for zone_id, rt in data.irrigation_zones.items()
        if (locked_status := rt.result.state.locked_status) is not None
    ]
    locked_zones.sort(key=lambda item: (item[0].casefold(), item[0], item[1]))
    return [
        f"{growbox_name}/{zone_name} ({locked_status.value})"
        for zone_name, _zone_id, locked_status in locked_zones
    ]


async def system_health_info(hass: HomeAssistant) -> dict[str, Any]:
    """Summarize multi-tent fleet status, shared lung rooms, and safety health."""
    active_entries = _active_entries(hass)
    if not active_entries:
        return {"loaded_growboxes": 0}

    autopilot_count = 0
    irrigation_zone_count = 0
    active_lockouts: list[str] = []
    degraded_tents: list[str] = []

    for growbox_name, _entry_id, runtime_data in active_entries:
        if runtime_data.state.operating_mode.is_active_control:
            autopilot_count += 1
        data = runtime_data.coordinator.data
        if data is None:
            continue
        if sensor_degraded_active(data):
            degraded_tents.append(growbox_name)
        if data.result.status in _EMERGENCY_LOCKOUT_STATUSES:
            active_lockouts.append(f"{growbox_name} ({data.result.status.value})")
        irrigation_zone_count += len(data.irrigation_zones)
        active_lockouts.extend(_collect_zone_lockouts(growbox_name, data))

    none_label = t(_resolve_language(hass), "format.none_value")
    return {
        "loaded_growboxes": len(active_entries),
        "autopilot_growboxes": autopilot_count,
        "shared_lung_rooms": _shared_lung_room_count(hass),
        "configured_irrigation_zones": irrigation_zone_count,
        "active_safety_lockouts": "; ".join(active_lockouts) or none_label,
        "degraded_sensor_zones": ", ".join(degraded_tents) or none_label,
    }
