"""Hardware capability inspection and live power aggregation (TD-10).

One implementation of "what can this entity do?" (control tier, dimmability) and of
"what is the growbox drawing right now?" shared by the setup advisor, AI advisor,
sensors and cockpit widgets.
"""

from __future__ import annotations

import math
from collections.abc import Mapping
from typing import Any, Final, NamedTuple

from homeassistant.components.fan import FanEntityFeature
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from .const import (
    CONF_DEHUMIDIFIER_POWER_SENSOR,
    CONF_EXHAUST_POWER_SENSOR,
    CONF_HUMIDIFIER_POWER_SENSOR,
    CONF_POWER_SENSOR,
    CONF_PUMP_POWER_SENSOR,
)
from .entity_state import is_state_unavailable
from .telemetry import read_power_watts

TIER_NONE: Final = "none"
TIER_PASSIVE: Final = "passive"
TIER_ON_OFF: Final = "on_off"
TIER_STEPPED: Final = "stepped"
TIER_VARIABLE: Final = "variable"


def registry_capability(hass: HomeAssistant, entity_id: str, key: str) -> Any:
    reg_entry = er.async_get(hass).async_get(entity_id)
    if reg_entry is not None and isinstance(reg_entry.capabilities, Mapping):
        return reg_entry.capabilities.get(key)
    return None


def _number_control_tier(hass: HomeAssistant, entity_id: str) -> str:
    state = hass.states.get(entity_id)
    if state is not None and not is_state_unavailable(state):
        try:
            n_min = float(state.attributes.get("min", 0.0))
            n_max = float(state.attributes.get("max", 100.0))
            n_step = float(state.attributes.get("step", 1.0))
        except TypeError, ValueError:
            return TIER_VARIABLE
        # Treat discrete low-step controls (e.g. UIS 0-10 fan levels, <= 12 steps) as
        # stepped rather than continuous variable control.
        if (
            math.isfinite(n_min)
            and math.isfinite(n_max)
            and math.isfinite(n_step)
            and n_step >= 1.0
            and 0.0 < (n_max - n_min) / n_step <= 12.0
        ):
            return TIER_STEPPED
    return TIER_VARIABLE


def _light_control_tier(hass: HomeAssistant, entity_id: str) -> str:
    raw_modes: Any = None
    state = hass.states.get(entity_id)
    if state is not None and not is_state_unavailable(state):
        raw_modes = state.attributes.get("supported_color_modes")
    # Fall back to entity-registry capabilities on cold boot before the state loads.
    if not (isinstance(raw_modes, (list, tuple, set, frozenset)) and raw_modes):
        raw_modes = registry_capability(hass, entity_id, "supported_color_modes")
    if isinstance(raw_modes, (list, tuple, set, frozenset)) and raw_modes:
        if not any(m not in ("onoff", "unknown") for m in raw_modes):
            return TIER_ON_OFF
    return TIER_VARIABLE


def _fan_control_tier(hass: HomeAssistant, entity_id: str) -> str:
    raw_feats: Any = None
    state = hass.states.get(entity_id)
    if state is not None and not is_state_unavailable(state):
        raw_feats = state.attributes.get("supported_features")
    # Fall back to entity-registry features on cold boot before the state loads.
    if raw_feats is None:
        reg_entry = er.async_get(hass).async_get(entity_id)
        if reg_entry is not None:
            raw_feats = reg_entry.supported_features
    if raw_feats is not None and not isinstance(raw_feats, bool):
        try:
            feats = int(raw_feats)
        except TypeError, ValueError:
            return TIER_VARIABLE
        if feats & FanEntityFeature.SET_SPEED:
            return TIER_VARIABLE
        if feats & FanEntityFeature.PRESET_MODE:
            return TIER_STEPPED
        return TIER_ON_OFF
    return TIER_VARIABLE


def inspect_entity_control_tier(hass: HomeAssistant, entity_id: str | None) -> str:
    """Classify a Home Assistant actuator entity into none/on_off/stepped/variable."""
    if not entity_id:
        return TIER_NONE
    if entity_id.startswith("switch."):
        return TIER_ON_OFF
    if entity_id.startswith("select."):
        return TIER_STEPPED
    if entity_id.startswith("number."):
        return _number_control_tier(hass, entity_id)
    if entity_id.startswith(("climate.", "humidifier.")):
        return TIER_VARIABLE
    if entity_id.startswith("light."):
        return _light_control_tier(hass, entity_id)
    if entity_id.startswith("fan."):
        return _fan_control_tier(hass, entity_id)
    return TIER_ON_OFF


def is_grow_light_dimmable(hass: HomeAssistant, entity_id: str | None) -> bool:
    """Return True when a configured grow-light entity supports dimming or steps."""
    if not entity_id or entity_id.startswith("switch."):
        return False
    if entity_id.startswith(("number.", "select.")):
        return True
    if entity_id.startswith("light."):
        return inspect_entity_control_tier(hass, entity_id) != TIER_ON_OFF
    return False


def has_configured_power_telemetry(coord: Any) -> bool:
    """Return True when any power sensor (standalone, device, pump, adapter) is configured."""
    entry = coord.entry
    return bool(
        entry.options.get(CONF_POWER_SENSOR)
        or entry.options.get(CONF_HUMIDIFIER_POWER_SENSOR)
        or entry.options.get(CONF_DEHUMIDIFIER_POWER_SENSOR)
        or entry.data.get(CONF_EXHAUST_POWER_SENSOR)
        or any(sub.data.get(CONF_PUMP_POWER_SENSOR) for sub in coord.irrigation_zone_subentries)
        or any(adapter.power_sensor_entity_id is not None for adapter in coord.adapters.values())
    )


def has_energy_data(coord: Any, counters: Any) -> bool:
    """Return True when power telemetry is configured or energy was already recorded."""
    if counters.energy_kwh_current_run > 0.0 or counters.lifetime_energy_kwh > 0.0:
        return True
    return has_configured_power_telemetry(coord)


class LiveGrowboxPower(NamedTuple):
    """Result of :func:`compute_live_growbox_power_watts`."""

    total_w: float | None
    clickable_entity_id: str | None
    is_unavailable: bool
    configured_sensor_ids: list[str]


def compute_live_growbox_power_watts(
    hass: HomeAssistant,
    *,
    coord: Any,
    power_sensor_eid: str | None,
    data: Any,
) -> LiveGrowboxPower:
    """Sum deduplicated live growbox power (W) across standalone and actuator sensors.

    Non-finite values are skipped and negatives clamped, so every consumer shows the same
    number. ``clickable_entity_id`` is only set when a single sensor backs the value.
    """
    configured_sensors: set[str] = set()
    if power_sensor_eid is not None:
        configured_sensors.add(power_sensor_eid)
    for adapter in coord.adapters.values():
        if adapter.power_sensor_entity_id is not None:
            configured_sensors.add(adapter.power_sensor_entity_id)

    seen_sensors: set[str] = set()
    contributing_sensors: list[str] = []
    total = 0.0
    found_any = False

    owned_by_adapter = power_sensor_eid is not None and any(
        adapter.power_sensor_entity_id == power_sensor_eid for adapter in coord.adapters.values()
    )
    if power_sensor_eid is not None and (not owned_by_adapter or data is None):
        val = read_power_watts(hass, power_sensor_eid)
        if val is not None:
            total += val
            found_any = True
            seen_sensors.add(power_sensor_eid)
            contributing_sensors.append(power_sensor_eid)

    if data is not None:
        for act in data.snapshot.actuators:
            if act.power_sensor_id is not None:
                configured_sensors.add(act.power_sensor_id)
            if act.power_w is None or not math.isfinite(act.power_w):
                continue
            if act.power_sensor_id is not None:
                if act.power_sensor_id in seen_sensors:
                    continue
                seen_sensors.add(act.power_sensor_id)
                contributing_sensors.append(act.power_sensor_id)
            total += max(0.0, act.power_w)
            found_any = True

    is_unavailable = bool(configured_sensors) and not found_any
    if found_any and len(contributing_sensors) == 1 and len(configured_sensors) <= 1:
        clickable_eid: str | None = contributing_sensors[0]
    elif is_unavailable and len(configured_sensors) == 1:
        clickable_eid = next(iter(configured_sensors))
    else:
        clickable_eid = None
    return LiveGrowboxPower(
        total_w=total if found_any else None,
        clickable_entity_id=clickable_eid,
        is_unavailable=is_unavailable,
        configured_sensor_ids=sorted(configured_sensors),
    )
