"""Home Assistant System Health integration for KrautControl."""

from __future__ import annotations

from typing import Any

from homeassistant.components import system_health
from homeassistant.core import HomeAssistant, callback

from .const import DOMAIN
from .engine import ControllerStatus
from .i18n import t
from .lung_room import LungRoomDomainCoordinator
from .models import KrautControlRuntimeData


@callback
def async_register(
    hass: HomeAssistant,
    register: system_health.SystemHealthRegistration,
) -> None:
    """Register KrautControl system health info callback."""
    del hass
    register.async_register_info(system_health_info)


async def system_health_info(hass: HomeAssistant) -> dict[str, Any]:
    """Summarize multi-tent fleet status, shared lung rooms, and safety health."""
    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    if not entries:
        return {"loaded_growboxes": 0}

    autopilot_count = 0
    irrigation_zone_count = 0
    active_lockouts: list[str] = []
    degraded_tents: list[str] = []

    for entry in entries:
        runtime_data: KrautControlRuntimeData | None = getattr(entry, "runtime_data", None)
        if runtime_data is None:
            continue
        if runtime_data.state.operating_mode.is_active_control:
            autopilot_count += 1
        data = runtime_data.coordinator.data
        if data is None:
            continue
        if data.sensor_degraded and not data.in_startup_grace:
            degraded_tents.append(entry.title)
        if data.result.status in (
            ControllerStatus.EMERGENCY_LEAK_LOCKOUT,
            ControllerStatus.EMERGENCY_THERMAL_CUTOFF,
        ):
            active_lockouts.append(f"{entry.title} ({data.result.status.value})")
        irrigation_zone_count += len(data.irrigation_zones)
        for rt in data.irrigation_zones.values():
            if rt.result.state.locked_status is not None:
                active_lockouts.append(
                    f"{entry.title}/{rt.config.name} ({rt.result.state.locked_status.value})"
                )

    arbiter = LungRoomDomainCoordinator.async_get(hass)
    none_label = t(getattr(hass.config, "language", "en"), "format.none_value")
    return {
        "loaded_growboxes": len(entries),
        "autopilot_growboxes": autopilot_count,
        "shared_lung_rooms": arbiter.shared_room_count,
        "configured_irrigation_zones": irrigation_zone_count,
        "active_safety_lockouts": "; ".join(active_lockouts) or none_label,
        "degraded_sensor_zones": ", ".join(degraded_tents) or none_label,
    }
