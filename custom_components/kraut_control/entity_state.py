"""Explicit entity-availability and power-reading helpers.

Two availability semantics exist; the names state which one is meant:

* ``is_missing_or_unavailable`` - an entity that is absent from the state machine counts
  as unavailable (faults, hardware readiness).
* ``is_present_but_unavailable`` - only an entity that exists and reports
  ``unavailable``/``unknown`` counts (UI hints for discovered, possibly unregistered sensors).
"""

from __future__ import annotations

import math
from typing import Final

from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN, UnitOfPower
from homeassistant.core import HomeAssistant, State

from .coercion import is_strict_int, opt_float, opt_str

_UNAVAILABLE_STATES: Final[frozenset[str]] = frozenset((STATE_UNKNOWN, STATE_UNAVAILABLE))


def is_state_unavailable(state: State | None) -> bool:
    """Return True for a missing state object or ``unavailable``/``unknown``."""
    return state is None or state.state in _UNAVAILABLE_STATES


def live_state(hass: HomeAssistant, entity_id: str | None) -> State | None:
    """Return the entity's ``State`` when present and available, else ``None``."""
    eid = opt_str(entity_id)
    if eid is None:
        return None
    state = hass.states.get(eid)
    return None if is_state_unavailable(state) else state


def is_missing_or_unavailable(hass: HomeAssistant, entity_id: str) -> bool:
    """Return True when the entity is absent or reports ``unavailable``/``unknown``."""
    eid = opt_str(entity_id)
    if eid is None:
        return True
    return is_state_unavailable(hass.states.get(eid))


def is_present_but_unavailable(hass: HomeAssistant, entity_id: str | None) -> bool:
    """Return True only when the entity exists and reports ``unavailable``/``unknown``."""
    eid = opt_str(entity_id)
    if eid is None:
        return False
    state = hass.states.get(eid)
    return state is not None and is_state_unavailable(state)


def supported_features(state: State | None) -> int:
    """Return non-negative ``supported_features`` bitmask from ``state``, or ``0`` if invalid."""
    if state is None:
        return 0
    raw = state.attributes.get("supported_features", 0)
    # Reject negative sentinels (e.g. -1) whose two's-complement bits match every flag.
    return int(raw) if is_strict_int(raw) and raw >= 0 else 0


def power_watts_from_state(state: State | None) -> float | None:
    """Normalize a power sensor state to non-negative Watts (supports W, kW, mW, MW)."""
    if state is None or is_state_unavailable(state):
        return None
    watts = opt_float(state.state)
    if watts is None or watts < 0.0:
        return None
    unit = opt_str(state.attributes.get("unit_of_measurement")) or ""
    if unit == UnitOfPower.MEGA_WATT:
        watts *= 1_000_000.0
    elif (unit_lower := unit.lower()) == "kw":
        watts *= 1000.0
    elif unit_lower == "mw":
        watts /= 1000.0
    if not math.isfinite(watts):
        return None
    # Normalize -0.0 (e.g. CT clamp reporting "-0.0") to +0.0.
    return round(watts, 2) + 0.0
