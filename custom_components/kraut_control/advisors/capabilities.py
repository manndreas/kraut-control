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
from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from ..bindings import get_role_control, get_role_controls, iter_stored_device_bindings
from ..coercion import opt_str
from ..const import (
    CONF_BINDING_POWER_SENSOR,
    CONF_DEHUMIDIFIER_POWER_SENSOR,
    CONF_HUMIDIFIER_POWER_SENSOR,
    CONF_POWER_SENSOR,
    CONF_PUMP_POWER_SENSOR,
)
from ..engine.models import ActuatorRole
from ..entity_state import is_state_unavailable
from ..telemetry import read_power_watts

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
    return TIER_ON_OFF if grow_light_dimmable_status(hass, entity_id) is False else TIER_VARIABLE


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
    """Return True unless the grow light is demonstrably non-dimmable (UI view)."""
    return grow_light_dimmable_status(hass, entity_id) is not False


def has_configured_power_sensors(
    data: Mapping[str, Any],
    options: Mapping[str, Any],
    irr_subs: Any = (),
    binding_subs: Any = (),
) -> bool:
    """Return True when any explicit power-sensor option/data/subentry key is configured."""
    return bool(
        opt_str(options.get(CONF_POWER_SENSOR))
        or opt_str(options.get(CONF_HUMIDIFIER_POWER_SENSOR))
        or opt_str(options.get(CONF_DEHUMIDIFIER_POWER_SENSOR))
        or any(b.power_sensor is not None for b in iter_stored_device_bindings(data))
        or any(opt_str(sub.data.get(CONF_PUMP_POWER_SENSOR)) for sub in irr_subs)
        or any(opt_str(sub.data.get(CONF_BINDING_POWER_SENSOR)) for sub in binding_subs)
    )


def has_configured_power_telemetry(coord: Any) -> bool:
    """Return True when any power sensor (standalone, device, pump, adapter) is configured."""
    entry = coord.entry
    return has_configured_power_sensors(
        entry.data,
        entry.options,
        coord.irrigation_zone_subentries,
        getattr(coord, "device_binding_subentries", ()),
    ) or any(adapter.power_sensor_entity_id is not None for adapter in coord.adapters.values())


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


def _optional_int(raw: Any) -> int | None:
    """Parse an integer bitmask safely, returning ``None`` on ``None``/bool/invalid."""
    if isinstance(raw, bool) or raw is None:
        return None
    try:
        return int(raw)
    except TypeError, ValueError:
        return None


def grow_light_dimmable_status(hass: HomeAssistant, raw_entity_id: Any) -> bool | None:
    """Return ``True`` if dimmable, ``False`` if demonstrably non-dimmable, or ``None`` if unknown.

    Falls back to ``entity_registry`` persisted ``capabilities["supported_color_modes"]``
    when the live state is missing or unavailable during Home Assistant cold boot.
    """
    if not isinstance(raw_entity_id, str) or not raw_entity_id.strip():
        return False
    entity_id = raw_entity_id.strip()
    if entity_id.startswith("switch."):
        return False
    if entity_id.startswith(("number.", "select.")):
        return True
    if entity_id.startswith("light."):
        state = hass.states.get(entity_id)
        if state is not None and state.state not in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            raw_modes = state.attributes.get("supported_color_modes")
            if isinstance(raw_modes, (list, tuple, set, frozenset)) and raw_modes:
                return any(str(mode).lower() not in ("onoff", "unknown") for mode in raw_modes)
            if state.attributes.get("brightness") is not None:
                return True
        reg_entry = er.async_get(hass).async_get(entity_id)
        if reg_entry is not None and isinstance(reg_entry.capabilities, Mapping):
            cap_modes = reg_entry.capabilities.get("supported_color_modes")
            if isinstance(cap_modes, (list, tuple, set, frozenset)) and cap_modes:
                return any(str(mode).lower() not in ("onoff", "unknown") for mode in cap_modes)
        # Return None while offline so orphan cleanup will not delete entities on cold boot;
        # online lights lacking color-mode metadata default to dimmable.
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            return None
        return True
    return False


def has_dimmable_grow_light(coordinator: Any) -> bool:
    """Return True when a dimmable or stepped grow-light actuator is configured."""
    return (
        grow_light_dimmable_status(
            coordinator.hass,
            get_role_control(coordinator.entry.data, ActuatorRole.GROW_LIGHT),
        )
        is True
    )


def fan_variable_speed_status(hass: HomeAssistant, raw_entity_id: Any) -> bool | None:
    """Return ``True`` if variable/stepped, ``False`` if binary/absent, or ``None`` if unknown."""
    if not isinstance(raw_entity_id, str) or not raw_entity_id.strip():
        return False
    entity_id = raw_entity_id.strip()
    if entity_id.startswith("switch."):
        return False
    if entity_id.startswith(("number.", "select.")):
        return True
    if entity_id.startswith("fan."):
        speed_flags = FanEntityFeature.SET_SPEED | FanEntityFeature.PRESET_MODE
        state = hass.states.get(entity_id)
        if state is not None and state.state not in (STATE_UNKNOWN, STATE_UNAVAILABLE):
            if "supported_features" not in state.attributes:
                reg_entry = er.async_get(hass).async_get(entity_id)
                if reg_entry is not None:
                    reg_features = _optional_int(reg_entry.supported_features)
                    if reg_features is not None:
                        return bool(reg_features & speed_flags)
                # Treat minimal/legacy online fan entities omitting supported_features as variable.
                return True
            features = _optional_int(state.attributes.get("supported_features"))
            if features is not None:
                return bool(features & speed_flags)
        reg_entry = er.async_get(hass).async_get(entity_id)
        if reg_entry is not None:
            reg_features = _optional_int(reg_entry.supported_features)
            if reg_features is not None:
                return bool(reg_features & speed_flags)
        return None
    return False


def circulation_fans_variable_status(hass: HomeAssistant, raw_fans: Any) -> bool | None:
    """Return ``True`` if any fan is variable, ``None`` if uncertain, or ``False`` if all binary."""
    if not isinstance(raw_fans, (list, tuple)):
        return False
    saw_unknown = False
    for item in raw_fans:
        status = fan_variable_speed_status(hass, item)
        if status is True:
            return True
        if status is None:
            saw_unknown = True
    return None if saw_unknown else False


# Treat unknown (None) on cold boot as variable so fan speed sliders survive restarts.
def has_variable_exhaust_fan(coordinator: Any) -> bool:
    """Return True when a variable-speed or stepped exhaust fan is configured."""
    return (
        fan_variable_speed_status(
            coordinator.hass,
            get_role_control(coordinator.entry.data, ActuatorRole.EXHAUST_FAN),
        )
        is not False
    )


def has_variable_circulation_fan(coordinator: Any) -> bool:
    """Return True when at least one variable-speed or stepped circulation fan is configured."""
    return (
        circulation_fans_variable_status(
            coordinator.hass,
            get_role_controls(coordinator.entry.data, ActuatorRole.CIRCULATION_FAN),
        )
        is not False
    )
