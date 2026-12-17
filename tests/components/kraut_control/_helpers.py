"""Shared test helper utilities for KrautControl tests."""

from __future__ import annotations

from datetime import datetime, timedelta

from homeassistant.core import HomeAssistant, ServiceCall

from custom_components.kraut_control.engine import ActuatorRole, ActuatorStateSnapshot


def register_recording_services(
    hass: HomeAssistant,
    domains_and_services: dict[str, tuple[str, ...]],
) -> list[ServiceCall]:
    """Register recording stub services for the given domains and return captured calls."""
    calls: list[ServiceCall] = []

    async def _handler(call: ServiceCall) -> None:
        calls.append(call)

    for domain, services in domains_and_services.items():
        for srv in services:
            hass.services.async_register(domain, srv, _handler)
    return calls


def full_actuators(now: datetime) -> tuple[ActuatorStateSnapshot, ...]:
    """Return a full set of nominal tent actuator snapshots for engine tests."""
    changed = now - timedelta(minutes=10)
    return (
        ActuatorStateSnapshot(
            "light.led", ActuatorRole.GROW_LIGHT, True, 100.0, 280.0, last_changed_at=changed
        ),
        ActuatorStateSnapshot(
            "fan.exhaust", ActuatorRole.EXHAUST_FAN, True, 30.0, 18.0, last_changed_at=changed
        ),
        ActuatorStateSnapshot(
            "fan.circ", ActuatorRole.CIRCULATION_FAN, True, 30.0, 18.0, last_changed_at=changed
        ),
        ActuatorStateSnapshot("hum.tent", ActuatorRole.HUMIDIFIER, False, last_changed_at=changed),
        ActuatorStateSnapshot(
            "dehum.tent", ActuatorRole.DEHUMIDIFIER, False, last_changed_at=changed
        ),
        ActuatorStateSnapshot("heater.tent", ActuatorRole.HEATER, False, last_changed_at=changed),
        ActuatorStateSnapshot("cooler.tent", ActuatorRole.COOLER, False, last_changed_at=changed),
        ActuatorStateSnapshot("switch.co2", ActuatorRole.CO2_VALVE, False, last_changed_at=changed),
        ActuatorStateSnapshot(
            "valve.z1", ActuatorRole.IRRIGATION_VALVE, True, 100.0, last_changed_at=changed
        ),
    )
