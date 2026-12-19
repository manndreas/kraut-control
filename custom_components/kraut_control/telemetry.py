"""Stateless Home Assistant state readers and zone telemetry builders for KrautControl."""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from datetime import datetime
from enum import Enum
from typing import Any

from homeassistant.config_entries import ConfigSubentry
from homeassistant.const import (
    STATE_ON,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
    UnitOfTemperature,
)
from homeassistant.core import HomeAssistant, State
from homeassistant.util.unit_conversion import TemperatureConverter

from .adapters import HardwareAdapter
from .const import (
    CONF_BURP_ALERT_RH_PCT,
    CONF_CO2_SENSOR,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_CONTAINER_TEMP_SENSOR,
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_FUSION_STRATEGY,
    CONF_HUMIDITY_SENSORS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_LEAK_SENSOR,
    CONF_LUX_TO_PPFD_FACTOR,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_TEMP_SENSORS,
    CONF_TEMP_SENSORS,
    CONF_TENT_DOOR_SENSOR,
    CONF_WINDOW_SENSORS,
    DEFAULT_CURING_JAR_BURP_RH_PCT,
    DEFAULT_DAY_LEAF_TEMP_OFFSET_C,
    DEFAULT_LUX_TO_PPFD_FACTOR,
    DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C,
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


def opt_str(val: Any) -> str | None:
    """Return stripped non-empty string or ``None``."""
    if isinstance(val, str) and val.strip():
        return val.strip()
    return None


def safe_enum[EnumT: Enum](cls: type[EnumT], raw: Any, fallback: EnumT) -> EnumT:
    """Parse ``raw`` into ``cls`` or return ``fallback`` on invalid input."""
    if isinstance(raw, str):
        try:
            return cls(raw)
        except ValueError:
            return fallback
    return fallback


def safe_float(raw: Any, default: float) -> float:
    """Coerce a stored numeric setting safely, falling back on ``None``/bool/non-finite."""
    if isinstance(raw, bool) or raw is None:
        return default
    try:
        val = float(raw)
    except TypeError, ValueError:
        return default
    return val if math.isfinite(val) else default


def convert_to_celsius(value: float, unit: Any) -> float:
    """Convert Fahrenheit or Kelvin numeric readings to Celsius."""
    if unit == UnitOfTemperature.FAHRENHEIT:
        return round(
            TemperatureConverter.convert(
                value, UnitOfTemperature.FAHRENHEIT, UnitOfTemperature.CELSIUS
            ),
            3,
        )
    if unit == UnitOfTemperature.KELVIN:
        return round(
            TemperatureConverter.convert(
                value, UnitOfTemperature.KELVIN, UnitOfTemperature.CELSIUS
            ),
            3,
        )
    return value


def read_numeric(hass: HomeAssistant, entity_id: str | None) -> float | None:
    """Read a finite float state from Home Assistant or return ``None``."""
    if entity_id is None:
        return None
    state = hass.states.get(entity_id)
    if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
        return None
    try:
        val = float(state.state)
    except ValueError:
        return None
    return val if math.isfinite(val) else None


def read_temperature_c(hass: HomeAssistant, entity_id: str | None) -> float | None:
    """Read a temperature sensor and normalize it to degrees Celsius."""
    val = read_numeric(hass, entity_id)
    if val is None or entity_id is None:
        return None
    state = hass.states.get(entity_id)
    unit = state.attributes.get("unit_of_measurement") if state is not None else None
    return convert_to_celsius(val, unit)


def read_ppfd_or_lux(
    hass: HomeAssistant,
    entity_id: str | None,
    options: Mapping[str, Any],
) -> float | None:
    """Read a PPFD sensor directly or convert an illuminance (``lx``) sensor to PPFD."""
    val = read_numeric(hass, entity_id)
    if val is None or entity_id is None:
        return None
    state = hass.states.get(entity_id)
    if state is not None:
        dev_class = str(state.attributes.get("device_class", "")).strip().lower()
        unit = str(state.attributes.get("unit_of_measurement", "")).strip().lower()
        # Match unit too; many Zigbee/ESPHome lux sensors omit device_class="illuminance".
        if dev_class == "illuminance" or unit in ("lx", "lux"):
            raw_factor = float(options.get(CONF_LUX_TO_PPFD_FACTOR, DEFAULT_LUX_TO_PPFD_FACTOR))
            factor = raw_factor if math.isfinite(raw_factor) else DEFAULT_LUX_TO_PPFD_FACTOR
            return round(max(0.0, val) * max(0.0001, factor), 2)
    return val


def read_binary(hass: HomeAssistant, entity_id: str | None) -> bool:
    """Return ``True`` when ``entity_id`` currently reports ``on``."""
    if entity_id is None:
        return False
    state = hass.states.get(entity_id)
    return state is not None and state.state == STATE_ON


def is_binary_unavailable(hass: HomeAssistant, entity_id: str | None) -> bool:
    """Return ``True`` when a configured binary sensor is missing, unknown, or unavailable."""
    if entity_id is None:
        return False
    state = hass.states.get(entity_id)
    return state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE)


def read_binary_with_since(
    hass: HomeAssistant,
    entity_id: str | None,
) -> tuple[bool, datetime | None]:
    """Return ``(is_on, last_changed)`` for a binary contact sensor."""
    if entity_id is None:
        return False, None
    state = hass.states.get(entity_id)
    if state is None or state.state != STATE_ON:
        return False, None
    return True, state.last_changed


def read_sensor_list(
    hass: HomeAssistant,
    entity_ids: Any,
    *,
    is_temperature: bool = False,
) -> tuple[SensorSample, ...]:
    """Read a multi-probe sensor list into typed ``SensorSample`` objects."""
    samples: list[SensorSample] = []
    for raw_entity_id in entity_ids or ():
        if not isinstance(raw_entity_id, str):
            continue
        entity_id = raw_entity_id.strip()
        if not entity_id:
            continue
        # First valid probe is treated as canopy-level; subsequent probes are lower-canopy.
        placement = SensorPlacement.CANOPY if not samples else SensorPlacement.LOWER
        val = (
            read_temperature_c(hass, entity_id) if is_temperature else read_numeric(hass, entity_id)
        )
        samples.append(
            SensorSample(
                sensor_id=entity_id,
                value=val,
                placement=placement,
                is_available=val is not None,
            )
        )
    return tuple(samples)


def read_power_watts(hass: HomeAssistant, entity_id: str) -> float | None:
    """Read a power sensor state normalized to non-negative Watts (supports W, kW, mW)."""
    val = read_numeric(hass, entity_id)
    if val is None or val < 0.0:
        return None
    state = hass.states.get(entity_id)
    unit = str(state.attributes.get("unit_of_measurement", "")).strip().lower() if state else ""
    if unit == "kw":
        val *= 1000.0
    elif unit == "mw":
        val /= 1000.0
    return round(val, 2)


def read_standalone_power_watts(
    hass: HomeAssistant,
    options: Mapping[str, Any],
    adapters: Mapping[str, HardwareAdapter],
) -> float:
    """Read ``CONF_POWER_SENSOR`` in Watts when no configured adapter owns it."""
    power_eid = opt_str(options.get(CONF_POWER_SENSOR))
    # Skip if an adapter already owns this sensor to avoid double-counting tent power.
    if power_eid is None or any(
        adapter.power_sensor_entity_id == power_eid for adapter in adapters.values()
    ):
        return 0.0
    watts = read_power_watts(hass, power_eid)
    return watts if watts is not None else 0.0


def read_growbox_zone(
    hass: HomeAssistant,
    *,
    data: Mapping[str, Any],
    options: Mapping[str, Any],
    is_lights_on: bool,
    minutes_into_period: float,
) -> tuple[ZoneEnvironment, FusedChannelResult, FusedChannelResult]:
    """Read and fuse all sensors bound to the primary Growbox zone."""
    strategy = safe_enum(
        FusionStrategy,
        options.get(CONF_FUSION_STRATEGY),
        FusionStrategy.AVERAGE,
    )
    temp_samples = read_sensor_list(hass, data.get(CONF_TEMP_SENSORS, ()), is_temperature=True)
    rh_samples = read_sensor_list(hass, data.get(CONF_HUMIDITY_SENSORS, ()))
    ir_id = opt_str(options.get(CONF_IR_LEAF_TEMP_SENSOR))
    ir_samples = read_sensor_list(hass, (ir_id,) if ir_id else (), is_temperature=True)
    door_open, door_since = read_binary_with_since(
        hass, opt_str(options.get(CONF_TENT_DOOR_SENSOR))
    )
    return fuse_zone_environment(
        ZoneKind.GROWBOX,
        temperature_samples=temp_samples,
        humidity_samples=rh_samples,
        strategy=strategy,
        is_lights_on=is_lights_on,
        ir_leaf_samples=ir_samples,
        day_leaf_offset_c=safe_float(
            options.get(CONF_DAY_LEAF_TEMP_OFFSET_C), DEFAULT_DAY_LEAF_TEMP_OFFSET_C
        ),
        night_leaf_offset_c=safe_float(
            options.get(CONF_NIGHT_LEAF_TEMP_OFFSET_C), DEFAULT_NIGHT_LEAF_TEMP_OFFSET_C
        ),
        minutes_since_light_transition=minutes_into_period,
        co2_ppm=read_numeric(hass, opt_str(options.get(CONF_CO2_SENSOR))),
        ppfd_umol=read_ppfd_or_lux(hass, opt_str(options.get(CONF_PPFD_SENSOR)), options),
        contact_open=door_open,
        contact_open_since_utc=door_since,
        leak_detected=read_binary(hass, opt_str(options.get(CONF_LEAK_SENSOR))),
    )


def read_lung_room_zone(
    hass: HomeAssistant,
    subentry: ConfigSubentry | None,
) -> ZoneEnvironment | None:
    """Read and fuse temperature, humidity, and window contacts for a Lung Room."""
    if subentry is None:
        return None
    temp_samples = read_sensor_list(
        hass,
        subentry.data.get(CONF_ROOM_TEMP_SENSORS, ()),
        is_temperature=True,
    )
    rh_samples = read_sensor_list(hass, subentry.data.get(CONF_ROOM_HUMIDITY_SENSORS, ()))
    open_sinces: list[datetime] = []
    win_open = False
    for wid in subentry.data.get(CONF_WINDOW_SENSORS, ()):
        if not isinstance(wid, str):
            continue
        is_open, since = read_binary_with_since(hass, wid)
        if is_open:
            win_open = True
            if since is not None:
                open_sinces.append(since)
    # Use earliest open timestamp so open-window delay tracks longest continuously open one.
    win_since = min(open_sinces) if open_sinces else None
    env, _, _ = fuse_zone_environment(
        ZoneKind.LUNG_ROOM,
        temperature_samples=temp_samples,
        humidity_samples=rh_samples,
        contact_open=win_open,
        contact_open_since_utc=win_since,
    )
    return env


def read_outdoor_zone(
    hass: HomeAssistant,
    options: Mapping[str, Any],
) -> ZoneEnvironment | None:
    """Read optional outdoor ``weather.*`` or ``sensor.*`` climate telemetry."""
    entity_id = opt_str(options.get(CONF_OUTDOOR_WEATHER_ENTITY))
    if entity_id is None:
        return None
    state: State | None = hass.states.get(entity_id)
    if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
        return None
    if entity_id.startswith("weather."):
        raw_t = state.attributes.get("temperature")
        raw_h = state.attributes.get("humidity")
        # weather.* uses temperature_unit (or HA global unit), not unit_of_measurement.
        t_val = (
            convert_to_celsius(
                float(raw_t),
                state.attributes.get("temperature_unit") or hass.config.units.temperature_unit,
            )
            if isinstance(raw_t, (int, float))
            and not isinstance(raw_t, bool)
            and math.isfinite(raw_t)
            else None
        )
        h_val = (
            float(raw_h)
            if isinstance(raw_h, (int, float))
            and not isinstance(raw_h, bool)
            and math.isfinite(raw_h)
            else None
        )
        return ZoneEnvironment(ZoneKind.OUTDOOR, t_val, h_val)
    if entity_id.startswith("sensor."):
        if state.attributes.get("device_class") == "humidity":
            val = read_numeric(hass, entity_id)
            return ZoneEnvironment(ZoneKind.OUTDOOR, None, val) if val is not None else None
        val = read_temperature_c(hass, entity_id)
        return ZoneEnvironment(ZoneKind.OUTDOOR, val, None) if val is not None else None
    return None


def read_curing_containers(
    hass: HomeAssistant,
    subentries: Sequence[ConfigSubentry],
) -> tuple[CuringContainerSnapshot, ...]:
    """Read live BLE/wireless hygrometer telemetry for all Curing Containers."""
    return tuple(
        CuringContainerSnapshot(
            container_id=sub.subentry_id,
            name=str(sub.data.get(CONF_CONTAINER_NAME, sub.title)),
            humidity_pct=read_numeric(hass, opt_str(sub.data.get(CONF_CONTAINER_HUMIDITY_SENSOR))),
            temperature_c=read_temperature_c(
                hass, opt_str(sub.data.get(CONF_CONTAINER_TEMP_SENSOR))
            ),
            burp_alert_rh_pct=safe_float(
                sub.data.get(CONF_BURP_ALERT_RH_PCT), DEFAULT_CURING_JAR_BURP_RH_PCT
            ),
        )
        for sub in subentries
    )
