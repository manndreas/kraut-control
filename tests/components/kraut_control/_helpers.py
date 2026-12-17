"""Shared test helper utilities for KrautControl tests."""

from __future__ import annotations

from homeassistant.core import HomeAssistant, ServiceCall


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
