"""Hardware capability inspection and live power aggregation.

One implementation of "what can this entity do?" (control tier, dimmability) and of
"what is the growbox drawing right now?" shared by the setup advisor, AI advisor,
sensors and cockpit widgets.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Iterable, Mapping, Sequence
from types import MappingProxyType
from typing import Final, NamedTuple, Protocol

from homeassistant.components.cover import CoverEntityFeature
from homeassistant.components.fan import FanEntityFeature
from homeassistant.components.valve import ValveEntityFeature
from homeassistant.core import HomeAssistant, valid_entity_id
from homeassistant.helpers import entity_registry as er

from ..bindings import get_role_control, get_role_controls, iter_stored_device_bindings
from ..coercion import is_finite_number, is_strict_int, opt_float, opt_str, strict_finite_float
from ..const import (
    CONF_BINDING_POWER_SENSOR,
    CONF_POWER_SENSOR,
    CONF_PUMP_POWER_SENSOR,
)
from ..engine.models import ActuatorRole
from ..entity_state import live_state, power_watts_from_state

__all__ = [
    "TIER_NONE",
    "TIER_ON_OFF",
    "TIER_PASSIVE",
    "TIER_STEPPED",
    "TIER_VARIABLE",
    "LiveGrowboxPower",
    "circulation_fans_variable_status",
    "compute_live_growbox_power_watts",
    "fan_variable_speed_status",
    "grow_light_dimmable_status",
    "has_configured_power_sensors",
    "has_configured_power_telemetry",
    "has_dimmable_grow_light",
    "has_energy_data",
    "has_variable_circulation_fan",
    "has_variable_exhaust_fan",
    "inspect_entity_control_tier",
    "is_grow_light_dimmable",
    "registry_capability",
    "resolve_entity_features",
    "resolve_entity_modes",
]

TIER_NONE: Final = "none"
TIER_PASSIVE: Final = "passive"
TIER_ON_OFF: Final = "on_off"
TIER_STEPPED: Final = "stepped"
TIER_VARIABLE: Final = "variable"

# HA EntityFeature bitmasks fit well within signed 64-bit bounds; capping bit length
# rejects corrupt/unbounded ints in O(1) without risking overflow downstream.
_MAX_FEATURE_BIT_LENGTH: Final = 63
_STEPPED_NUMBER_MAX_STEPS: Final = 12.0
_NON_DIMMABLE_COLOR_MODES: Final[frozenset[str]] = frozenset({"onoff", "unknown"})
_STATIC_DOMAIN_TIERS: Final[Mapping[str, str]] = MappingProxyType(
    {
        "switch": TIER_ON_OFF,
        "select": TIER_STEPPED,
        "climate": TIER_VARIABLE,
        "humidifier": TIER_VARIABLE,
    }
)


class _EntryDataLike(Protocol):
    @property
    def data(self) -> Mapping[str, object]: ...


class _EntryConfigLike(_EntryDataLike, Protocol):
    @property
    def options(self) -> Mapping[str, object]: ...


class _RoleCoordinatorLike(Protocol):
    @property
    def hass(self) -> HomeAssistant: ...

    @property
    def entry(self) -> _EntryDataLike: ...


class _PowerAdapterLike(Protocol):
    @property
    def power_sensor_entity_id(self) -> str | None: ...


class _PowerCoordinatorLike(Protocol):
    @property
    def adapters(self) -> Mapping[str, _PowerAdapterLike]: ...


class _PowerTelemetryCoordinatorLike(_PowerCoordinatorLike, Protocol):
    @property
    def entry(self) -> _EntryConfigLike: ...

    @property
    def irrigation_zone_subentries(self) -> Iterable[_EntryDataLike]: ...


class _EnergyValuesLike(Protocol):
    @property
    def energy_kwh_current_run(self) -> float: ...

    @property
    def lifetime_energy_kwh(self) -> float: ...


class _EnergyCountersLike(Protocol):
    @property
    def energy(self) -> _EnergyValuesLike: ...


class _PowerActuatorSnapshotLike(Protocol):
    @property
    def power_sensor_id(self) -> str | None: ...

    @property
    def power_w(self) -> float | None: ...


class _PowerTickSnapshotLike(Protocol):
    @property
    def actuators(self) -> Iterable[_PowerActuatorSnapshotLike]: ...


class _PowerDataLike(Protocol):
    @property
    def snapshot(self) -> _PowerTickSnapshotLike: ...


def _normalize_entity_id(raw_entity_id: object) -> str | None:
    """Return canonical lowercase ``domain.object_id`` when valid, else ``None``."""
    eid = opt_str(raw_entity_id)
    if eid is None:
        return None
    normalized = eid.lower()
    return normalized if valid_entity_id(normalized) else None


def _normalize_sensor_id(raw_sensor_id: object) -> str | None:
    """Return trimmed lowercase power-sensor ID for case-insensitive deduplication."""
    eid = opt_str(raw_sensor_id)
    return eid.lower() if eid is not None else None


def _parse_feature_mask(raw: object) -> int | None:
    """Parse a non-negative integer feature bitmask, rejecting bools, floats, negatives, and huge ints."""
    # Reject negative sentinels (e.g. -1) whose two's-complement bits match every flag.
    if is_strict_int(raw) and raw >= 0 and raw.bit_length() <= _MAX_FEATURE_BIT_LENGTH:
        return int(raw)
    return None


def registry_capability(hass: HomeAssistant, entity_id: str, key: str) -> object:
    """Return persisted entity-registry capability ``key`` for ``entity_id``, or ``None``."""
    eid = _normalize_entity_id(entity_id)
    if eid is None:
        return None
    reg_entry = er.async_get(hass).async_get(eid)
    if reg_entry is not None and isinstance(reg_entry.capabilities, Mapping):
        return reg_entry.capabilities.get(key)
    return None


def _normalize_mode_list(raw: object) -> tuple[str, ...] | None:
    """Normalize a collection of mode strings to deduplicated lowercase tokens."""
    if not isinstance(raw, (list, tuple, set, frozenset)) or not raw:
        return None
    # Use str.__str__ so legacy (str, Enum) subclasses yield their value instead of "Cls.MEMBER".
    cleaned = [
        token
        for mode in raw
        if isinstance(mode, str) and (token := str.__str__(mode).strip().lower())
    ]
    if not cleaned:
        return None
    if isinstance(raw, (set, frozenset)):
        return tuple(sorted(set(cleaned)))
    return tuple(dict.fromkeys(cleaned))


def resolve_entity_features(hass: HomeAssistant, entity_id: str) -> int | None:
    """Resolve ``supported_features`` bitmask from live state with entity-registry fallback."""
    eid = _normalize_entity_id(entity_id)
    if eid is None:
        return None
    # Ignore unavailable/unknown state attributes (unlike entity_state.supported_features)
    # so cold-boot placeholders never mask registry metadata or conflate unknown with 0.
    if (state := live_state(hass, eid)) is not None:
        if (live := _parse_feature_mask(state.attributes.get("supported_features"))) is not None:
            return live
    reg_entry = er.async_get(hass).async_get(eid)
    if reg_entry is not None:
        return _parse_feature_mask(reg_entry.supported_features)
    return None


def resolve_entity_modes(
    hass: HomeAssistant,
    entity_id: str,
    attr: str,
) -> tuple[str, ...] | None:
    """Resolve a mode-list attribute from live state with entity-registry fallback."""
    eid = _normalize_entity_id(entity_id)
    if eid is None:
        return None
    if (state := live_state(hass, eid)) is not None:
        if (live := _normalize_mode_list(state.attributes.get(attr))) is not None:
            return live
    return _normalize_mode_list(registry_capability(hass, eid, attr))


def _number_bounds_mapping(hass: HomeAssistant, eid: str) -> Mapping[str, object] | None:
    """Return live or entity-registry attribute mapping holding ``number.*`` bounds."""
    if (state := live_state(hass, eid)) is not None and any(
        key in state.attributes for key in ("min", "max", "step")
    ):
        return state.attributes
    reg_entry = er.async_get(hass).async_get(eid)
    if reg_entry is not None and isinstance(reg_entry.capabilities, Mapping):
        return reg_entry.capabilities
    return None


def _number_control_tier(hass: HomeAssistant, eid: str) -> str:
    attrs = _number_bounds_mapping(hass, eid)
    if attrs is None:
        return TIER_VARIABLE
    n_min = opt_float(attrs.get("min", 0.0))
    n_max = opt_float(attrs.get("max", 100.0))
    n_step = opt_float(attrs.get("step", 1.0))
    if n_min is None or n_max is None or n_step is None or n_step < 1.0:
        return TIER_VARIABLE
    span = n_max - n_min
    # Treat discrete low-step controls (e.g. UIS 0-10 fan levels, <= 12 steps) as
    # stepped rather than continuous variable control.
    if math.isfinite(span) and 0.0 < span / n_step <= _STEPPED_NUMBER_MAX_STEPS:
        return TIER_STEPPED
    return TIER_VARIABLE


def _light_control_tier(hass: HomeAssistant, eid: str) -> str:
    return TIER_ON_OFF if grow_light_dimmable_status(hass, eid) is False else TIER_VARIABLE


def _fan_control_tier(hass: HomeAssistant, eid: str) -> str:
    feats = resolve_entity_features(hass, eid)
    if feats is None:
        return TIER_VARIABLE
    if feats & FanEntityFeature.SET_SPEED:
        return TIER_VARIABLE
    if feats & FanEntityFeature.PRESET_MODE:
        return TIER_STEPPED
    return TIER_ON_OFF


def _cover_control_tier(hass: HomeAssistant, eid: str) -> str:
    feats = resolve_entity_features(hass, eid)
    if feats is not None and (feats & CoverEntityFeature.SET_POSITION):
        return TIER_VARIABLE
    # Some cover integrations omit SET_POSITION while still reporting current_position.
    if (state := live_state(hass, eid)) is not None and (
        opt_float(state.attributes.get("current_position")) is not None
    ):
        return TIER_VARIABLE
    return TIER_ON_OFF


def _valve_control_tier(hass: HomeAssistant, eid: str) -> str:
    feats = resolve_entity_features(hass, eid)
    if feats is not None and (feats & ValveEntityFeature.SET_POSITION):
        return TIER_VARIABLE
    return TIER_ON_OFF


_DOMAIN_TIER_INSPECTORS: Final[Mapping[str, Callable[[HomeAssistant, str], str]]] = (
    MappingProxyType(
        {
            "number": _number_control_tier,
            "light": _light_control_tier,
            "fan": _fan_control_tier,
            "cover": _cover_control_tier,
            "valve": _valve_control_tier,
        }
    )
)


def inspect_entity_control_tier(hass: HomeAssistant, entity_id: str | None) -> str:
    """Classify a Home Assistant actuator entity into none/on_off/stepped/variable."""
    eid = _normalize_entity_id(entity_id)
    if eid is None:
        return TIER_NONE
    domain, _ = eid.split(".", maxsplit=1)
    if (static_tier := _STATIC_DOMAIN_TIERS.get(domain)) is not None:
        return static_tier
    if (inspector := _DOMAIN_TIER_INSPECTORS.get(domain)) is not None:
        return inspector(hass, eid)
    return TIER_ON_OFF


def is_grow_light_dimmable(hass: HomeAssistant, entity_id: str | None) -> bool:
    """Return True unless the grow light is demonstrably non-dimmable (UI view)."""
    return grow_light_dimmable_status(hass, entity_id) is not False


def has_configured_power_sensors(
    data: Mapping[str, object],
    options: Mapping[str, object],
    irr_subs: Iterable[_EntryDataLike] = (),
    binding_subs: Iterable[_EntryDataLike] = (),
) -> bool:
    """Return True when any explicit power-sensor option/data/subentry key is configured."""
    return bool(
        opt_str(options.get(CONF_POWER_SENSOR))
        or any(b.power_sensor is not None for b in iter_stored_device_bindings(data))
        or any(opt_str(sub.data.get(CONF_PUMP_POWER_SENSOR)) for sub in irr_subs)
        or any(opt_str(sub.data.get(CONF_BINDING_POWER_SENSOR)) for sub in binding_subs)
    )


def has_configured_power_telemetry(coord: _PowerTelemetryCoordinatorLike) -> bool:
    """Return True when any power sensor (standalone, device, pump, adapter) is configured."""
    entry = coord.entry
    binding_subs = getattr(coord, "device_binding_subentries", None) or ()
    return has_configured_power_sensors(
        entry.data,
        entry.options,
        coord.irrigation_zone_subentries,
        binding_subs,
    ) or any(
        opt_str(adapter.power_sensor_entity_id) is not None for adapter in coord.adapters.values()
    )


def _has_positive_finite(value: object) -> bool:
    return is_finite_number(value) and float(value) > 0.0


def has_energy_data(
    coord: _PowerTelemetryCoordinatorLike,
    counters: _EnergyCountersLike,
) -> bool:
    """Return True when power telemetry is configured or energy was already recorded."""
    energy = counters.energy
    if _has_positive_finite(energy.energy_kwh_current_run) or _has_positive_finite(
        energy.lifetime_energy_kwh
    ):
        return True
    return has_configured_power_telemetry(coord)


class LiveGrowboxPower(NamedTuple):
    """Result of :func:`compute_live_growbox_power_watts`."""

    total_w: float | None
    clickable_entity_id: str | None
    is_unavailable: bool
    configured_sensor_ids: list[str]


def _collect_cold_boot_adapter_power_readings(
    hass: HomeAssistant,
    adapter_sensor_ids: Sequence[str],
    *,
    seen_sensors: set[str],
    contributing_sensors: list[str],
) -> list[float]:
    """Read deduplicated live watts from adapter sensors before the first tick completes."""
    readings: list[float] = []
    for eid in adapter_sensor_ids:
        if eid in seen_sensors:
            continue
        val = power_watts_from_state(hass.states.get(eid))
        if val is not None:
            readings.append(val)
            seen_sensors.add(eid)
            contributing_sensors.append(eid)
    return readings


def _collect_snapshot_power_readings(
    actuators: Iterable[_PowerActuatorSnapshotLike],
    *,
    configured_sensors: set[str],
    seen_sensors: set[str],
    contributing_sensors: list[str],
) -> tuple[list[float], bool]:
    """Collect deduplicated non-negative watt readings from an evaluated tick snapshot."""
    readings: list[float] = []
    has_anonymous_reading = False
    for act in actuators:
        act_sensor_id = _normalize_sensor_id(act.power_sensor_id)
        if act_sensor_id is not None:
            configured_sensors.add(act_sensor_id)
        watts = strict_finite_float(act.power_w)
        if watts is None:
            continue
        if act_sensor_id is not None:
            if act_sensor_id in seen_sensors:
                continue
            seen_sensors.add(act_sensor_id)
            contributing_sensors.append(act_sensor_id)
        else:
            has_anonymous_reading = True
        readings.append(max(0.0, watts) + 0.0)
    return readings, has_anonymous_reading


def _sum_watts(readings: Sequence[float]) -> float | None:
    """Sum finite non-negative watt readings accurately, returning ``None`` on overflow."""
    if not readings:
        return None
    try:
        total = math.fsum(readings)
    except OverflowError:
        return None
    # Normalize -0.0 to +0.0 so UI and telemetry never render "-0 W".
    return total + 0.0


def _resolve_clickable_power_sensor(
    *,
    has_reading: bool,
    has_anonymous_reading: bool,
    contributing_sensors: Sequence[str],
    configured_sensors: set[str],
) -> str | None:
    """Return a drill-down sensor ID only when a single sensor backs the displayed value."""
    if has_reading:
        if (
            not has_anonymous_reading
            and len(contributing_sensors) == 1
            and len(configured_sensors) == 1
        ):
            return contributing_sensors[0]
        return None
    if len(configured_sensors) == 1:
        return next(iter(configured_sensors))
    return None


def compute_live_growbox_power_watts(
    hass: HomeAssistant,
    *,
    coord: _PowerCoordinatorLike,
    power_sensor_eid: str | None,
    data: _PowerDataLike | None,
) -> LiveGrowboxPower:
    """Sum deduplicated live growbox power (W) across standalone and actuator sensors.

    Non-finite values are skipped and negatives clamped, so every consumer shows the same
    number. ``clickable_entity_id`` is only set when a single sensor backs the value.
    """
    standalone_eid = _normalize_sensor_id(power_sensor_eid)
    adapter_sensor_ids = tuple(
        dict.fromkeys(
            sid
            for adapter in coord.adapters.values()
            if (sid := _normalize_sensor_id(adapter.power_sensor_entity_id)) is not None
        )
    )
    configured_sensors: set[str] = set(adapter_sensor_ids)
    owned_by_adapter = standalone_eid is not None and standalone_eid in configured_sensors
    if standalone_eid is not None:
        configured_sensors.add(standalone_eid)

    seen_sensors: set[str] = set()
    contributing_sensors: list[str] = []
    readings: list[float] = []
    has_anonymous_reading = False

    if standalone_eid is not None and (not owned_by_adapter or data is None):
        val = power_watts_from_state(hass.states.get(standalone_eid))
        if val is not None:
            readings.append(val)
            seen_sensors.add(standalone_eid)
            contributing_sensors.append(standalone_eid)

    if data is not None:
        snap_readings, has_anonymous_reading = _collect_snapshot_power_readings(
            data.snapshot.actuators,
            configured_sensors=configured_sensors,
            seen_sensors=seen_sensors,
            contributing_sensors=contributing_sensors,
        )
        readings.extend(snap_readings)
    else:
        readings.extend(
            _collect_cold_boot_adapter_power_readings(
                hass,
                adapter_sensor_ids,
                seen_sensors=seen_sensors,
                contributing_sensors=contributing_sensors,
            )
        )

    total_w = _sum_watts(readings)
    has_reading = total_w is not None
    is_unavailable = bool(configured_sensors) and not has_reading
    clickable_eid = _resolve_clickable_power_sensor(
        has_reading=has_reading,
        has_anonymous_reading=has_anonymous_reading,
        contributing_sensors=contributing_sensors,
        configured_sensors=configured_sensors,
    )
    return LiveGrowboxPower(
        total_w=total_w,
        clickable_entity_id=clickable_eid,
        is_unavailable=is_unavailable,
        configured_sensor_ids=sorted(configured_sensors),
    )


def grow_light_dimmable_status(hass: HomeAssistant, raw_entity_id: object) -> bool | None:
    """Return ``True`` if dimmable, ``False`` if demonstrably non-dimmable, or ``None`` if unknown.

    Falls back to ``entity_registry`` persisted ``capabilities["supported_color_modes"]``
    when the live state is missing or unavailable during Home Assistant cold boot.
    """
    entity_id = _normalize_entity_id(raw_entity_id)
    if entity_id is None:
        return False
    domain, _ = entity_id.split(".", maxsplit=1)
    if domain == "switch":
        return False
    if domain in ("number", "select"):
        return True
    if domain == "light":
        online = live_state(hass, entity_id) is not None
        if (modes := resolve_entity_modes(hass, entity_id, "supported_color_modes")) is not None:
            return any(mode not in _NON_DIMMABLE_COLOR_MODES for mode in modes)
        # Return None while offline so orphan cleanup will not delete entities on cold boot;
        # online lights lacking color-mode metadata (e.g. legacy brightness-only) default dimmable.
        return True if online else None
    return False


# Treat unknown (None) on cold boot as dimmable so light-dimming entities survive restarts.
def has_dimmable_grow_light(coordinator: _RoleCoordinatorLike) -> bool:
    """Return True when a dimmable or stepped grow-light actuator is configured."""
    return (
        grow_light_dimmable_status(
            coordinator.hass,
            get_role_control(coordinator.entry.data, ActuatorRole.GROW_LIGHT),
        )
        is not False
    )


def fan_variable_speed_status(hass: HomeAssistant, raw_entity_id: object) -> bool | None:
    """Return ``True`` if variable/stepped, ``False`` if binary/absent, or ``None`` if unknown."""
    entity_id = _normalize_entity_id(raw_entity_id)
    if entity_id is None:
        return False
    domain, _ = entity_id.split(".", maxsplit=1)
    if domain == "switch":
        return False
    if domain in ("number", "select"):
        return True
    if domain == "fan":
        speed_flags = FanEntityFeature.SET_SPEED | FanEntityFeature.PRESET_MODE
        if (features := resolve_entity_features(hass, entity_id)) is not None:
            return bool(features & speed_flags)
        state = live_state(hass, entity_id)
        if state is not None and "supported_features" not in state.attributes:
            # Treat minimal/legacy online fan entities omitting supported_features as variable.
            return True
        return None
    return False


def circulation_fans_variable_status(hass: HomeAssistant, raw_fans: object) -> bool | None:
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
def has_variable_exhaust_fan(coordinator: _RoleCoordinatorLike) -> bool:
    """Return True when a variable-speed or stepped exhaust fan is configured."""
    return (
        fan_variable_speed_status(
            coordinator.hass,
            get_role_control(coordinator.entry.data, ActuatorRole.EXHAUST_FAN),
        )
        is not False
    )


def has_variable_circulation_fan(coordinator: _RoleCoordinatorLike) -> bool:
    """Return True when at least one variable-speed or stepped circulation fan is configured."""
    return (
        circulation_fans_variable_status(
            coordinator.hass,
            get_role_controls(coordinator.entry.data, ActuatorRole.CIRCULATION_FAN),
        )
        is not False
    )
