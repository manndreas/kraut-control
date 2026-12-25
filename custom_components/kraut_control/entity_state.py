"""Explicit entity-availability and power-reading helpers.

Two availability semantics exist; the names state which one is meant:

* ``is_missing_or_unavailable`` - an entity that is absent from the state machine counts
  as unavailable (faults, hardware readiness).
* ``is_present_but_unavailable`` - only an entity that exists and reports
  ``unavailable``/``unknown`` counts (UI hints for discovered, possibly unregistered sensors).
"""

from __future__ import annotations

import math

from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant, State

from .coercion import is_strict_int


def is_state_unavailable(state: State | None) -> bool:
    """Return True for a missing state object or ``unavailable``/``unknown``."""
    return state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE)


def live_state(hass: HomeAssistant, entity_id: str) -> State | None:
    """Return the entity's ``State`` when present and available, else ``None``."""
    state = hass.states.get(entity_id)
    return None if state is None or is_state_unavailable(state) else state


def is_missing_or_unavailable(hass: HomeAssistant, entity_id: str) -> bool:
    """Return True when the entity is absent or reports ``unavailable``/``unknown``."""
    return is_state_unavailable(hass.states.get(entity_id))


def is_present_but_unavailable(hass: HomeAssistant, entity_id: str | None) -> bool:
    """Return True only when the entity exists and reports ``unavailable``/``unknown``."""
    if not entity_id:
        return False
    state = hass.states.get(entity_id)
    return state is not None and is_state_unavailable(state)


def supported_features(state: State | None) -> int:
    """Return integer ``supported_features`` bitmask from ``state``, or ``0`` if invalid."""
    if state is None:
        return 0
    raw = state.attributes.get("supported_features", 0)
    return raw if is_strict_int(raw) else 0


def power_watts_from_state(state: State | None) -> float | None:
    """Normalize a power sensor state to non-negative Watts (supports W, kW, mW)."""
    if state is None or is_state_unavailable(state):
        return None
    try:
        watts = float(state.state)
    except ValueError:
        return None
    if not math.isfinite(watts) or watts < 0.0:
        return None
    unit = str(state.attributes.get("unit_of_measurement", "")).strip().lower()
    if unit == "kw":
        watts *= 1000.0
    elif unit == "mw":
        watts /= 1000.0
    return round(watts, 2)
