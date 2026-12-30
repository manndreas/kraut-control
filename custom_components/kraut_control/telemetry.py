"""Stateless Home Assistant state readers and zone telemetry builders for KrautControl."""

from __future__ import annotations

import math
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from typing import Final, Protocol

from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import STATE_ON, UnitOfTemperature
from homeassistant.core import HomeAssistant, State
from homeassistant.util.unit_conversion import TemperatureConverter

from .calibration import (
    SensorCalibrationMetric,
    apply_sensor_calibration,
    resolve_sensor_calibration,
)
from .coercion import (
    ensure_utc,
    is_finite_number,
    opt_float,
    opt_str,
    safe_enum,
    safe_float,
)
from .const import (
    CONF_BURP_ALERT_RH_PCT,
    CONF_CO2_SENSOR,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_FIRE_DETECTORS,
    CONF_FUSION_STRATEGY,
    CONF_HUMIDITY_SENSORS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_LEAK_SENSOR,
    CONF_LUX_TO_PPFD_FACTOR,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_ROOM_FIRE_DETECTORS,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SENSOR_CALIBRATIONS,
    CONF_SENSOR_PLACEMENTS,
    CONF_TEMP_SENSORS,
    CONF_TENT_DOOR_SENSOR,
    CONF_WINDOW_SENSORS,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_CURING_SENSOR_STALENESS_SECONDS,
    DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
    DEFAULT_LUX_TO_PPFD_FACTOR,
    DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
    DEFAULT_OUTDOOR_STALENESS_SECONDS,
    DEFAULT_SENSOR_STALENESS_SECONDS,
    MAX_VALID_RH_PCT,
    MAX_VALID_TEMP_C,
    MIN_VALID_RH_PCT,
    MIN_VALID_TEMP_C,
)
from .engine import (
    CuringContainerSnapshot,
    FusedChannelResult,
    FusionStrategy,
    SensorPlacement,
    SensorSample,
    ZoneEnvironment,
    ZoneKind,
    fuse_zone_environment,
)
from .entity_state import is_missing_or_unavailable, live_state, power_watts_from_state

__all__ = [
    "GrowboxZoneRawInputs",
    "LungRoomZoneRawInputs",
    "convert_to_celsius",
    "fuse_growbox_raw_inputs",
    "fuse_lung_room_raw_inputs",
    "is_state_stale",
    "read_binary",
    "read_binary_with_since",
    "read_curing_containers",
    "read_fire_detectors",
    "read_growbox_raw_inputs",
    "read_growbox_zone",
    "read_lung_room_raw_inputs",
    "read_lung_room_zone",
    "read_numeric",
    "read_outdoor_zone",
    "read_ppfd_or_lux",
    "read_sensor_list",
    "read_standalone_power_watts_optional",
    "read_temperature_c",
    "resolve_sensor_placement",
]

_FAHRENHEIT_UNITS: Final[frozenset[str]] = frozenset({UnitOfTemperature.FAHRENHEIT.lower(), "f"})
_KELVIN_UNITS: Final[frozenset[str]] = frozenset({UnitOfTemperature.KELVIN.lower(), "°k"})
_LUX_UNITS: Final[frozenset[str]] = frozenset({"lx", "lux"})
_MIN_LUX_TO_PPFD_FACTOR: Final = 0.0001


class _PowerAdapterLike(Protocol):
    @property
    def power_sensor_entity_id(self) -> str | None: ...


def _attr_token(raw: object) -> str:
    """Return trimmed lowercase string token from a state attribute, or ``""``."""
    if not isinstance(raw, str):
        return ""
    # Use str.__str__ so legacy (str, Enum) subclasses yield their value instead of "Cls.MEMBER".
    return str.__str__(raw).strip().lower()


def _parse_str_enum[EnumT: StrEnum](cls: type[EnumT], raw: object, fallback: EnumT) -> EnumT:
    """Parse ``raw`` (case/whitespace-insensitively) into ``cls``, else return ``fallback``."""
    if isinstance(raw, cls):
        return raw
    token = _attr_token(raw)
    return safe_enum(cls, token, fallback) if token else fallback


def _normalize_entity_id_key(raw: object) -> str | None:
    """Return trimmed lowercase entity ID for case-insensitive matching, or ``None``."""
    eid = opt_str(raw)
    return eid.lower() if eid is not None else None


def _safe_ensure_utc(value: object) -> datetime | None:
    """Normalize a ``datetime`` to UTC, returning ``None`` for non-datetimes or tz overflow."""
    if not isinstance(value, datetime):
        return None
    try:
        return ensure_utc(value)
    except OverflowError:
        return None


def _state_reported_at_utc(state: State | None) -> datetime | None:
    """Return latest UTC timestamp from ``state.last_reported`` and ``state.last_updated``."""
    if state is None:
        return None
    reported = _safe_ensure_utc(getattr(state, "last_reported", None))
    updated = _safe_ensure_utc(getattr(state, "last_updated", None))
    if reported is not None and updated is not None:
        return max(reported, updated)
    return reported or updated


def _parse_finite_state_float(state: State) -> float | None:
    """Parse ``state.state`` as a finite float normalized so ``-0.0`` becomes ``0.0``."""
    val = opt_float(state.state)
    return val + 0.0 if val is not None else None


def _plausible_temperature_c(value: float | None) -> float | None:
    """Return ``value`` when within ``[MIN_VALID_TEMP_C, MAX_VALID_TEMP_C]`` °C, else ``None``."""
    # Bound checks also exclude NaN/inf and keep all standalone readings above the Magnus pole.
    if value is not None and MIN_VALID_TEMP_C <= value <= MAX_VALID_TEMP_C:
        return value + 0.0
    return None


def _plausible_rh_pct(value: float | None) -> float | None:
    """Return ``value`` when within ``[MIN_VALID_RH_PCT, MAX_VALID_RH_PCT]`` %, else ``None``."""
    if value is not None and MIN_VALID_RH_PCT <= value <= MAX_VALID_RH_PCT:
        return value + 0.0
    return None


def _iter_entity_ids(raw: object) -> tuple[str, ...]:
    """Normalize a bare string or iterable of entity IDs into deduplicated non-empty strings."""
    if isinstance(raw, str):
        stripped = raw.strip()
        return (stripped,) if stripped else ()
    if not isinstance(raw, Iterable) or isinstance(raw, (bytes, bytearray, Mapping)):
        return ()
    out: list[str] = []
    seen_lower: set[str] = set()
    for item in raw:
        if not isinstance(item, str):
            continue
        cleaned = item.strip()
        if not cleaned:
            continue
        key = cleaned.lower()
        if key in seen_lower:
            continue
        seen_lower.add(key)
        out.append(cleaned)
    return tuple(out)


def convert_to_celsius(value: float, unit: object) -> float:
    """Convert Fahrenheit or Kelvin numeric readings to Celsius."""
    if not math.isfinite(value):
        return float(value)
    unit_token = _attr_token(unit)
    if unit_token in _FAHRENHEIT_UNITS:
        return (
            round(
                TemperatureConverter.convert(
                    value, UnitOfTemperature.FAHRENHEIT, UnitOfTemperature.CELSIUS
                ),
                3,
            )
            + 0.0
        )
    if unit_token in _KELVIN_UNITS:
        return (
            round(
                TemperatureConverter.convert(
                    value, UnitOfTemperature.KELVIN, UnitOfTemperature.CELSIUS
                ),
                3,
            )
            + 0.0
        )
    return float(value) + 0.0


def _read_numeric_with_state(
    hass: HomeAssistant,
    entity_id: str | None,
    *,
    now_utc: datetime | None = None,
    max_staleness_seconds: float | None = DEFAULT_SENSOR_STALENESS_SECONDS,
) -> tuple[float | None, State | None, bool]:
    """Read ``(finite_value, live_state, is_stale)`` in a single ``hass.states.get`` lookup."""
    state = live_state(hass, entity_id)
    if state is None:
        return None, None, False
    val = _parse_finite_state_float(state)
    if val is None:
        return None, state, False
    if is_state_stale(state, now_utc=now_utc, max_staleness_seconds=max_staleness_seconds):
        return None, state, True
    return val, state, False


def read_numeric(
    hass: HomeAssistant,
    entity_id: str | None,
    *,
    now_utc: datetime | None = None,
    max_staleness_seconds: float | None = DEFAULT_SENSOR_STALENESS_SECONDS,
) -> float | None:
    """Read a finite, non-stale float state from Home Assistant or return ``None``."""
    val, _, _ = _read_numeric_with_state(
        hass,
        entity_id,
        now_utc=now_utc,
        max_staleness_seconds=max_staleness_seconds,
    )
    return val


def read_temperature_c(
    hass: HomeAssistant,
    entity_id: str | None,
    *,
    now_utc: datetime | None = None,
    max_staleness_seconds: float | None = DEFAULT_SENSOR_STALENESS_SECONDS,
) -> float | None:
    """Read a plausible temperature sensor normalized to ``[MIN_VALID_TEMP_C, MAX_VALID_TEMP_C]`` °C."""
    val, state, _ = _read_numeric_with_state(
        hass,
        entity_id,
        now_utc=now_utc,
        max_staleness_seconds=max_staleness_seconds,
    )
    if val is None or state is None:
        return None
    return _plausible_temperature_c(
        convert_to_celsius(val, state.attributes.get("unit_of_measurement"))
    )


def read_ppfd_or_lux(
    hass: HomeAssistant,
    entity_id: str | None,
    options: Mapping[str, object],
    *,
    now_utc: datetime | None = None,
    max_staleness_seconds: float | None = DEFAULT_SENSOR_STALENESS_SECONDS,
) -> float | None:
    """Read a non-negative PPFD sensor directly or convert an illuminance (``lx``) sensor."""
    val, state, _ = _read_numeric_with_state(
        hass,
        entity_id,
        now_utc=now_utc,
        max_staleness_seconds=max_staleness_seconds,
    )
    if val is None or state is None or val < 0.0:
        return None
    dev_class = _attr_token(state.attributes.get("device_class"))
    unit = _attr_token(state.attributes.get("unit_of_measurement"))
    # Match unit too; many Zigbee/ESPHome lux sensors omit device_class="illuminance".
    if dev_class == "illuminance" or unit in _LUX_UNITS:
        raw_factor = opt_float(options.get(CONF_LUX_TO_PPFD_FACTOR))
        factor = (
            max(_MIN_LUX_TO_PPFD_FACTOR, raw_factor)
            if raw_factor is not None and raw_factor > 0.0
            else DEFAULT_LUX_TO_PPFD_FACTOR
        )
        converted = val * factor
        if not math.isfinite(converted):
            return None
        return round(converted, 2) + 0.0
    return val


def read_binary(hass: HomeAssistant, entity_id: str | None) -> bool:
    """Return ``True`` when ``entity_id`` currently reports ``on``."""
    eid = opt_str(entity_id)
    if eid is None:
        return False
    state = hass.states.get(eid)
    return state is not None and state.state == STATE_ON


def read_binary_with_since(
    hass: HomeAssistant,
    entity_id: str | None,
) -> tuple[bool, datetime | None]:
    """Return ``(is_on, last_changed_utc)`` for a binary contact sensor."""
    eid = opt_str(entity_id)
    if eid is None:
        return False, None
    state = hass.states.get(eid)
    if state is None or state.state != STATE_ON:
        return False, None
    return True, _safe_ensure_utc(getattr(state, "last_changed", None))


def read_fire_detectors(
    hass: HomeAssistant,
    entity_ids: object,
) -> tuple[bool, tuple[str, ...], tuple[str, ...]]:
    """Read bound smoke/heat detectors as ``(any_alarm_on, active_alarm_ids, unavailable_ids)``.

    Missing, ``unavailable``, and ``unknown`` sensors never report an active alarm.
    """
    active_ids: list[str] = []
    unavailable_ids: list[str] = []
    for eid in _iter_entity_ids(entity_ids):
        state = hass.states.get(eid)
        if state is not None and state.state == STATE_ON:
            active_ids.append(eid)
        elif is_missing_or_unavailable(hass, eid):
            unavailable_ids.append(eid)
    return bool(active_ids), tuple(active_ids), tuple(unavailable_ids)


def is_state_stale(
    state: State | None,
    *,
    now_utc: datetime | None,
    max_staleness_seconds: float | None = DEFAULT_SENSOR_STALENESS_SECONDS,
) -> bool:
    """Return ``True`` when a live HA state has not reported within ``max_staleness_seconds``."""
    if state is None or not is_finite_number(max_staleness_seconds) or max_staleness_seconds <= 0.0:
        return False
    now_dt = _safe_ensure_utc(now_utc)
    if now_dt is None:
        return False
    # Prefer HA's last_reported (updates even on identical values) over last_updated.
    reported_at = _safe_ensure_utc(getattr(state, "last_reported", None))
    if reported_at is None:
        reported_at = _safe_ensure_utc(getattr(state, "last_updated", None))
    if reported_at is None:
        return False
    return (now_dt - reported_at).total_seconds() > max_staleness_seconds


def resolve_sensor_placement(
    entity_id: str,
    *,
    index: int,
    sensor_placements: Mapping[str, object] | None = None,
) -> SensorPlacement:
    """Resolve explicit placement or fall back to list-order default (first=canopy, rest=lower)."""
    default_placement = SensorPlacement.CANOPY if index == 0 else SensorPlacement.LOWER
    if not isinstance(sensor_placements, Mapping):
        return default_placement
    raw = sensor_placements.get(entity_id)
    if raw is None and (norm_key := _normalize_entity_id_key(entity_id)) is not None:
        for key, value in sensor_placements.items():
            if _normalize_entity_id_key(key) == norm_key:
                raw = value
                break
    return _parse_str_enum(SensorPlacement, raw, default_placement)


def read_sensor_list(
    hass: HomeAssistant,
    entity_ids: object,
    *,
    is_temperature: bool = False,
    now_utc: datetime | None = None,
    max_staleness_seconds: float | None = DEFAULT_SENSOR_STALENESS_SECONDS,
    sensor_placements: Mapping[str, object] | None = None,
    sensor_calibrations: Mapping[str, object] | None = None,
) -> tuple[SensorSample, ...]:
    """Read a multi-probe sensor list into typed ``SensorSample`` objects."""
    metric: SensorCalibrationMetric = "temp" if is_temperature else "rh"
    samples: list[SensorSample] = []
    for entity_id in _iter_entity_ids(entity_ids):
        placement = resolve_sensor_placement(
            entity_id,
            index=len(samples),
            sensor_placements=sensor_placements,
        )
        val, state, stale = _read_numeric_with_state(
            hass,
            entity_id,
            now_utc=now_utc,
            max_staleness_seconds=max_staleness_seconds,
        )
        if stale:
            samples.append(
                SensorSample(
                    sensor_id=entity_id,
                    value=None,
                    placement=placement,
                    is_available=False,
                    is_stale=True,
                )
            )
            continue
        if val is None:
            samples.append(
                SensorSample(
                    sensor_id=entity_id,
                    value=None,
                    placement=placement,
                    is_available=False,
                )
            )
            continue
        # Keep out-of-range finite values intact here so fuse_sensor_samples records them
        # under rejected_outlier_ids instead of unavailable_sensor_ids.
        raw_val = (
            convert_to_celsius(val, state.attributes.get("unit_of_measurement"))
            if is_temperature and state is not None
            else val
        )
        reported_at = _state_reported_at_utc(state)
        cal = resolve_sensor_calibration(sensor_calibrations, entity_id, metric=metric)
        if cal is not None:
            calibrated = (
                apply_sensor_calibration(raw_val, cal.offset, metric=metric)
                if cal.offset != 0.0
                else raw_val
            )
            samples.append(
                SensorSample(
                    sensor_id=entity_id,
                    value=calibrated,
                    placement=placement,
                    is_available=True,
                    raw_value=raw_val,
                    calibration_offset=cal.offset,
                    reported_at_utc=reported_at,
                )
            )
            continue
        samples.append(
            SensorSample(
                sensor_id=entity_id,
                value=raw_val,
                placement=placement,
                is_available=True,
                raw_value=raw_val,
                reported_at_utc=reported_at,
            )
        )
    return tuple(samples)


def read_standalone_power_watts_optional(
    hass: HomeAssistant,
    options: Mapping[str, object],
    adapters: Mapping[str, _PowerAdapterLike],
) -> float | None:
    """Read ``CONF_POWER_SENSOR`` in Watts when unowned, or ``None`` if unconfigured/unavailable."""
    power_eid = opt_str(options.get(CONF_POWER_SENSOR))
    if power_eid is None:
        return None
    power_key = power_eid.lower()
    # Skip if an adapter already owns this sensor (case-insensitively) to avoid double-counting.
    if any(
        _normalize_entity_id_key(adapter.power_sensor_entity_id) == power_key
        for adapter in adapters.values()
    ):
        return None
    return power_watts_from_state(hass.states.get(power_eid))


@dataclass(frozen=True, slots=True)
class GrowboxZoneRawInputs:
    """Raw growbox sensor samples and auxiliary zone readings prior to plausibility/fusion."""

    strategy: FusionStrategy
    temp_samples: tuple[SensorSample, ...]
    rh_samples: tuple[SensorSample, ...]
    ir_samples: tuple[SensorSample, ...]
    day_leaf_offset_c: float
    night_leaf_offset_c: float
    co2_ppm: float | None
    ppfd_umol: float | None
    door_open: bool
    door_since: datetime | None
    door_configured: bool
    leak_detected: bool
    fire_alarm_active: bool = False
    fire_alarm_entity_ids: tuple[str, ...] = ()
    fire_detectors_configured: bool = False
    fire_unavailable_entity_ids: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class LungRoomZoneRawInputs:
    """Raw lung-room sensor samples and window contact state prior to plausibility/fusion."""

    temp_samples: tuple[SensorSample, ...]
    rh_samples: tuple[SensorSample, ...]
    win_open: bool
    win_since: datetime | None
    win_configured: bool
    fire_alarm_active: bool = False
    fire_alarm_entity_ids: tuple[str, ...] = ()
    fire_detectors_configured: bool = False
    fire_unavailable_entity_ids: tuple[str, ...] = ()


def read_growbox_raw_inputs(
    hass: HomeAssistant,
    *,
    data: Mapping[str, object],
    options: Mapping[str, object],
    now_utc: datetime | None = None,
) -> GrowboxZoneRawInputs:
    """Read raw growbox probe samples and auxiliary sensors before plausibility/fusion."""
    strategy = _parse_str_enum(
        FusionStrategy,
        options.get(CONF_FUSION_STRATEGY),
        FusionStrategy.AVERAGE,
    )
    raw_placements = options.get(CONF_SENSOR_PLACEMENTS)
    placements: Mapping[str, object] | None = (
        raw_placements if isinstance(raw_placements, Mapping) else None
    )
    raw_calibrations = options.get(CONF_SENSOR_CALIBRATIONS)
    calibrations: Mapping[str, object] | None = (
        raw_calibrations if isinstance(raw_calibrations, Mapping) else None
    )
    temp_samples = read_sensor_list(
        hass,
        data.get(CONF_TEMP_SENSORS, ()),
        is_temperature=True,
        now_utc=now_utc,
        sensor_placements=placements,
        sensor_calibrations=calibrations,
    )
    rh_samples = read_sensor_list(
        hass,
        data.get(CONF_HUMIDITY_SENSORS, ()),
        now_utc=now_utc,
        sensor_placements=placements,
        sensor_calibrations=calibrations,
    )
    ir_id = opt_str(options.get(CONF_IR_LEAF_TEMP_SENSOR))
    ir_samples = read_sensor_list(
        hass,
        (ir_id,) if ir_id else (),
        is_temperature=True,
        now_utc=now_utc,
        sensor_calibrations=calibrations,
    )
    door_eid = opt_str(options.get(CONF_TENT_DOOR_SENSOR))
    door_open, door_since = read_binary_with_since(hass, door_eid)
    fire_ids = _iter_entity_ids(options.get(CONF_FIRE_DETECTORS))
    fire_alarm_active, fire_alarm_ids, fire_unavailable_ids = read_fire_detectors(hass, fire_ids)
    return GrowboxZoneRawInputs(
        strategy=strategy,
        temp_samples=temp_samples,
        rh_samples=rh_samples,
        ir_samples=ir_samples,
        day_leaf_offset_c=safe_float(
            options.get(CONF_DAY_LEAF_TEMP_OFFSET_C), DEFAULT_DAY_LEAF_TEMP_OFFSET_C
        ),
        night_leaf_offset_c=safe_float(
            options.get(CONF_NIGHT_LEAF_TEMP_OFFSET_C), DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C
        ),
        co2_ppm=read_numeric(hass, opt_str(options.get(CONF_CO2_SENSOR)), now_utc=now_utc),
        ppfd_umol=read_ppfd_or_lux(
            hass, opt_str(options.get(CONF_PPFD_SENSOR)), options, now_utc=now_utc
        ),
        door_open=door_open,
        door_since=door_since,
        door_configured=door_eid is not None,
        leak_detected=read_binary(hass, opt_str(options.get(CONF_LEAK_SENSOR))),
        fire_alarm_active=fire_alarm_active,
        fire_alarm_entity_ids=fire_alarm_ids,
        fire_detectors_configured=bool(fire_ids),
        fire_unavailable_entity_ids=fire_unavailable_ids,
    )


def fuse_growbox_raw_inputs(
    raw: GrowboxZoneRawInputs,
    *,
    is_lights_on: bool,
    minutes_into_period: float,
    temperature_samples: Sequence[SensorSample] | None = None,
    humidity_samples: Sequence[SensorSample] | None = None,
) -> tuple[ZoneEnvironment, FusedChannelResult, FusedChannelResult]:
    """Fuse growbox probe samples (optionally plausibility-filtered) into a ``ZoneEnvironment``."""
    return fuse_zone_environment(
        ZoneKind.GROWBOX,
        temperature_samples=(
            raw.temp_samples if temperature_samples is None else temperature_samples
        ),
        humidity_samples=raw.rh_samples if humidity_samples is None else humidity_samples,
        strategy=raw.strategy,
        is_lights_on=is_lights_on,
        ir_leaf_samples=raw.ir_samples,
        day_leaf_offset_c=raw.day_leaf_offset_c,
        night_leaf_offset_c=raw.night_leaf_offset_c,
        minutes_since_light_transition=minutes_into_period,
        co2_ppm=raw.co2_ppm,
        ppfd_umol=raw.ppfd_umol,
        contact_open=raw.door_open,
        contact_open_since_utc=raw.door_since,
        contact_configured=raw.door_configured,
        leak_detected=raw.leak_detected,
        fire_alarm_active=raw.fire_alarm_active,
        fire_alarm_entity_ids=raw.fire_alarm_entity_ids,
        fire_detectors_configured=raw.fire_detectors_configured,
    )


def read_growbox_zone(
    hass: HomeAssistant,
    *,
    data: Mapping[str, object],
    options: Mapping[str, object],
    is_lights_on: bool,
    minutes_into_period: float,
    now_utc: datetime | None = None,
) -> tuple[ZoneEnvironment, FusedChannelResult, FusedChannelResult]:
    """Read and fuse all sensors bound to the primary Growbox zone."""
    raw = read_growbox_raw_inputs(hass, data=data, options=options, now_utc=now_utc)
    return fuse_growbox_raw_inputs(
        raw,
        is_lights_on=is_lights_on,
        minutes_into_period=minutes_into_period,
    )


def read_lung_room_raw_inputs(
    hass: HomeAssistant,
    subentry: ConfigSubentry,
    *,
    now_utc: datetime | None = None,
    sensor_calibrations: Mapping[str, object] | None = None,
) -> LungRoomZoneRawInputs:
    """Read raw lung-room probe samples and window contacts before plausibility/fusion."""
    temp_samples = read_sensor_list(
        hass,
        subentry.data.get(CONF_ROOM_TEMP_SENSORS, ()),
        is_temperature=True,
        now_utc=now_utc,
        sensor_calibrations=sensor_calibrations,
    )
    rh_samples = read_sensor_list(
        hass,
        subentry.data.get(CONF_ROOM_HUMIDITY_SENSORS, ()),
        now_utc=now_utc,
        sensor_calibrations=sensor_calibrations,
    )
    open_sinces: list[datetime] = []
    win_open = False
    window_ids = _iter_entity_ids(subentry.data.get(CONF_WINDOW_SENSORS))
    for wid in window_ids:
        is_open, since = read_binary_with_since(hass, wid)
        if is_open:
            win_open = True
            if since is not None:
                open_sinces.append(since)
    # Use earliest open timestamp so open-window delay tracks longest continuously open one.
    win_since = min(open_sinces) if open_sinces else None
    room_fire_ids = _iter_entity_ids(subentry.data.get(CONF_ROOM_FIRE_DETECTORS))
    room_fire_alarm, room_fire_alarm_ids, room_fire_unavailable_ids = read_fire_detectors(
        hass, room_fire_ids
    )
    return LungRoomZoneRawInputs(
        temp_samples=temp_samples,
        rh_samples=rh_samples,
        win_open=win_open,
        win_since=win_since,
        win_configured=bool(window_ids),
        fire_alarm_active=room_fire_alarm,
        fire_alarm_entity_ids=room_fire_alarm_ids,
        fire_detectors_configured=bool(room_fire_ids),
        fire_unavailable_entity_ids=room_fire_unavailable_ids,
    )


def fuse_lung_room_raw_inputs(
    raw: LungRoomZoneRawInputs,
    *,
    temperature_samples: Sequence[SensorSample] | None = None,
    humidity_samples: Sequence[SensorSample] | None = None,
) -> tuple[ZoneEnvironment, FusedChannelResult, FusedChannelResult]:
    """Fuse lung-room probe samples (optionally plausibility-filtered) into a ``ZoneEnvironment``."""
    return fuse_zone_environment(
        ZoneKind.LUNG_ROOM,
        temperature_samples=(
            raw.temp_samples if temperature_samples is None else temperature_samples
        ),
        humidity_samples=raw.rh_samples if humidity_samples is None else humidity_samples,
        contact_open=raw.win_open,
        contact_open_since_utc=raw.win_since,
        contact_configured=raw.win_configured,
        fire_alarm_active=raw.fire_alarm_active,
        fire_alarm_entity_ids=raw.fire_alarm_entity_ids,
        fire_detectors_configured=raw.fire_detectors_configured,
    )


def read_lung_room_zone(
    hass: HomeAssistant,
    subentry: ConfigSubentry | None,
    *,
    now_utc: datetime | None = None,
    sensor_calibrations: Mapping[str, object] | None = None,
) -> ZoneEnvironment | None:
    """Read and fuse temperature, humidity, and window contacts for a Lung Room."""
    if subentry is None:
        return None
    raw = read_lung_room_raw_inputs(
        hass,
        subentry,
        now_utc=now_utc,
        sensor_calibrations=sensor_calibrations,
    )
    env, _, _ = fuse_lung_room_raw_inputs(raw)
    return env


def _read_outdoor_primary_state(
    hass: HomeAssistant,
    state: State,
    entity_id_lower: str,
) -> tuple[float | None, float | None]:
    """Extract plausible ``(temp_c, rh_pct)`` from a live, fresh ``weather.*`` or ``sensor.*``."""
    if entity_id_lower.startswith("weather."):
        raw_t = opt_float(state.attributes.get("temperature"))
        raw_h = opt_float(state.attributes.get("humidity"))
        # weather.* uses temperature_unit (or HA global unit), not unit_of_measurement.
        temp_unit = (
            opt_str(state.attributes.get("temperature_unit")) or hass.config.units.temperature_unit
        )
        t_val = (
            _plausible_temperature_c(convert_to_celsius(raw_t, temp_unit))
            if raw_t is not None
            else None
        )
        return t_val, _plausible_rh_pct(raw_h)

    if entity_id_lower.startswith("sensor."):
        raw_val = _parse_finite_state_float(state)
        if raw_val is None:
            return None, None
        dev_class = _attr_token(state.attributes.get("device_class"))
        unit = _attr_token(state.attributes.get("unit_of_measurement"))
        if dev_class == "humidity" or (not dev_class and unit == "%"):
            return None, _plausible_rh_pct(raw_val)
        return (
            _plausible_temperature_c(
                convert_to_celsius(raw_val, state.attributes.get("unit_of_measurement"))
            ),
            None,
        )

    return None, None


def read_outdoor_zone(
    hass: HomeAssistant,
    options: Mapping[str, object],
    *,
    now_utc: datetime | None = None,
) -> ZoneEnvironment | None:
    """Read optional outdoor ``weather.*`` / ``sensor.*`` temp and humidity telemetry."""
    entity_id = opt_str(options.get(CONF_OUTDOOR_WEATHER_ENTITY))
    humidity_entity_id = opt_str(options.get(CONF_OUTDOOR_HUMIDITY_SENSOR))
    if entity_id is None and humidity_entity_id is None:
        return None

    t_val: float | None = None
    h_val: float | None = None
    if entity_id is not None:
        state = live_state(hass, entity_id)
        if state is not None and not is_state_stale(
            state,
            now_utc=now_utc,
            max_staleness_seconds=DEFAULT_OUTDOOR_STALENESS_SECONDS,
        ):
            t_val, h_val = _read_outdoor_primary_state(hass, state, entity_id.lower())

    # Dedicated outdoor humidity sensor complements temp-only sensor.* or weather.* without RH.
    if humidity_entity_id is not None:
        extra_h = _plausible_rh_pct(
            read_numeric(
                hass,
                humidity_entity_id,
                now_utc=now_utc,
                max_staleness_seconds=DEFAULT_OUTDOOR_STALENESS_SECONDS,
            )
        )
        if extra_h is not None:
            h_val = extra_h

    if t_val is None and h_val is None:
        return None
    return ZoneEnvironment(ZoneKind.OUTDOOR, t_val, h_val)


def _apply_optional_calibration(
    raw_value: float | None,
    entity_id: str | None,
    *,
    metric: SensorCalibrationMetric,
    sensor_calibrations: Mapping[str, object] | None,
) -> float | None:
    """Apply configured calibration offset to a plausible standalone sensor reading."""
    if raw_value is None:
        return None
    cal = resolve_sensor_calibration(sensor_calibrations, entity_id, metric=metric)
    if cal is None or cal.offset == 0.0:
        return raw_value
    return apply_sensor_calibration(raw_value, cal.offset, metric=metric)


def read_curing_containers(
    hass: HomeAssistant,
    subentries: Sequence[ConfigSubentry],
    *,
    now_utc: datetime | None = None,
    sensor_calibrations: Mapping[str, object] | None = None,
) -> tuple[CuringContainerSnapshot, ...]:
    """Read live BLE/wireless hygrometer telemetry for all Curing Containers."""
    snapshots: list[CuringContainerSnapshot] = []
    for sub in subentries:
        rh_eid = opt_str(sub.data.get(CONF_CONTAINER_HUMIDITY_SENSOR))
        temp_eid = opt_str(sub.data.get(CONF_CONTAINER_TEMP_SENSOR))
        raw_rh = _plausible_rh_pct(
            read_numeric(
                hass,
                rh_eid,
                now_utc=now_utc,
                max_staleness_seconds=DEFAULT_CURING_SENSOR_STALENESS_SECONDS,
            )
        )
        raw_temp = read_temperature_c(
            hass,
            temp_eid,
            now_utc=now_utc,
            max_staleness_seconds=DEFAULT_CURING_SENSOR_STALENESS_SECONDS,
        )
        burp_rh = _plausible_rh_pct(opt_float(sub.data.get(CONF_BURP_ALERT_RH_PCT)))
        snapshots.append(
            CuringContainerSnapshot(
                container_id=sub.subentry_id,
                name=opt_str(sub.data.get(CONF_CONTAINER_NAME)) or sub.title,
                humidity_pct=_apply_optional_calibration(
                    raw_rh,
                    rh_eid,
                    metric="rh",
                    sensor_calibrations=sensor_calibrations,
                ),
                temperature_c=_apply_optional_calibration(
                    raw_temp,
                    temp_eid,
                    metric="temp",
                    sensor_calibrations=sensor_calibrations,
                ),
                burp_alert_rh_pct=(
                    burp_rh if burp_rh is not None else DEFAULT_CURING_JAR_BURP_RH_PCT
                ),
            )
        )
    return tuple(snapshots)
