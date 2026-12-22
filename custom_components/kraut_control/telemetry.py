"""Stateless Home Assistant state readers and zone telemetry builders for KrautControl."""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from datetime import datetime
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
from .coercion import opt_str as opt_str
from .coercion import safe_enum as safe_enum
from .coercion import safe_float as safe_float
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
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_TEMP_SENSORS,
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
from .entity_state import power_watts_from_state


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


def read_numeric(
    hass: HomeAssistant,
    entity_id: str | None,
    *,
    now_utc: datetime | None = None,
    max_staleness_seconds: float | None = DEFAULT_SENSOR_STALENESS_SECONDS,
) -> float | None:
    """Read a finite, non-stale float state from Home Assistant or return ``None``."""
    if entity_id is None:
        return None
    state = hass.states.get(entity_id)
    if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE):
        return None
    if is_state_stale(state, now_utc=now_utc, max_staleness_seconds=max_staleness_seconds):
        return None
    try:
        val = float(state.state)
    except ValueError:
        return None
    return val if math.isfinite(val) else None


def read_temperature_c(
    hass: HomeAssistant,
    entity_id: str | None,
    *,
    now_utc: datetime | None = None,
    max_staleness_seconds: float | None = DEFAULT_SENSOR_STALENESS_SECONDS,
) -> float | None:
    """Read a temperature sensor and normalize it to degrees Celsius."""
    val = read_numeric(
        hass,
        entity_id,
        now_utc=now_utc,
        max_staleness_seconds=max_staleness_seconds,
    )
    if val is None or entity_id is None:
        return None
    state = hass.states.get(entity_id)
    unit = state.attributes.get("unit_of_measurement") if state is not None else None
    return convert_to_celsius(val, unit)


def read_ppfd_or_lux(
    hass: HomeAssistant,
    entity_id: str | None,
    options: Mapping[str, Any],
    *,
    now_utc: datetime | None = None,
    max_staleness_seconds: float | None = DEFAULT_SENSOR_STALENESS_SECONDS,
) -> float | None:
    """Read a PPFD sensor directly or convert an illuminance (``lx``) sensor to PPFD."""
    val = read_numeric(
        hass,
        entity_id,
        now_utc=now_utc,
        max_staleness_seconds=max_staleness_seconds,
    )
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


def is_state_stale(
    state: State | None,
    *,
    now_utc: datetime | None,
    max_staleness_seconds: float | None = DEFAULT_SENSOR_STALENESS_SECONDS,
) -> bool:
    """Return ``True`` when a live HA state has not reported within ``max_staleness_seconds``."""
    if (
        state is None
        or now_utc is None
        or max_staleness_seconds is None
        or max_staleness_seconds <= 0.0
    ):
        return False
    # Prefer HA's last_reported (updates even on identical values) over last_updated (CG-13).
    reported_at = getattr(state, "last_reported", None) or getattr(state, "last_updated", None)
    if not isinstance(reported_at, datetime):
        return False
    if (reported_at.tzinfo is None) != (now_utc.tzinfo is None):
        return False
    return (now_utc - reported_at).total_seconds() > max_staleness_seconds


def resolve_sensor_placement(
    entity_id: str,
    *,
    index: int,
    sensor_placements: Mapping[str, Any] | None = None,
) -> SensorPlacement:
    """Resolve explicit placement or fall back to list-order default (first=canopy, rest=lower)."""
    default_placement = SensorPlacement.CANOPY if index == 0 else SensorPlacement.LOWER
    if isinstance(sensor_placements, Mapping):
        raw = sensor_placements.get(entity_id)
        if raw is not None:
            return safe_enum(SensorPlacement, raw, default_placement)
    return default_placement


def read_sensor_list(
    hass: HomeAssistant,
    entity_ids: Any,
    *,
    is_temperature: bool = False,
    now_utc: datetime | None = None,
    max_staleness_seconds: float | None = DEFAULT_SENSOR_STALENESS_SECONDS,
    sensor_placements: Mapping[str, Any] | None = None,
) -> tuple[SensorSample, ...]:
    """Read a multi-probe sensor list into typed ``SensorSample`` objects."""
    samples: list[SensorSample] = []
    for raw_entity_id in entity_ids or ():
        if not isinstance(raw_entity_id, str):
            continue
        entity_id = raw_entity_id.strip()
        if not entity_id:
            continue
        placement = resolve_sensor_placement(
            entity_id,
            index=len(samples),
            sensor_placements=sensor_placements,
        )
        val = (
            read_temperature_c(hass, entity_id) if is_temperature else read_numeric(hass, entity_id)
        )
        if val is not None and is_state_stale(
            hass.states.get(entity_id),
            now_utc=now_utc,
            max_staleness_seconds=max_staleness_seconds,
        ):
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
    return power_watts_from_state(hass.states.get(entity_id))


def read_standalone_power_watts_optional(
    hass: HomeAssistant,
    options: Mapping[str, Any],
    adapters: Mapping[str, HardwareAdapter],
) -> float | None:
    """Read ``CONF_POWER_SENSOR`` in Watts when unowned, or ``None`` if unconfigured/unavailable."""
    power_eid = opt_str(options.get(CONF_POWER_SENSOR))
    # Skip if an adapter already owns this sensor to avoid double-counting tent power.
    if power_eid is None or any(
        adapter.power_sensor_entity_id == power_eid for adapter in adapters.values()
    ):
        return None
    return read_power_watts(hass, power_eid)


def read_standalone_power_watts(
    hass: HomeAssistant,
    options: Mapping[str, Any],
    adapters: Mapping[str, HardwareAdapter],
) -> float:
    """Read ``CONF_POWER_SENSOR`` in Watts when no configured adapter owns it."""
    watts = read_standalone_power_watts_optional(hass, options, adapters)
    return watts if watts is not None else 0.0


def read_growbox_zone(
    hass: HomeAssistant,
    *,
    data: Mapping[str, Any],
    options: Mapping[str, Any],
    is_lights_on: bool,
    minutes_into_period: float,
    now_utc: datetime | None = None,
) -> tuple[ZoneEnvironment, FusedChannelResult, FusedChannelResult]:
    """Read and fuse all sensors bound to the primary Growbox zone."""
    strategy = safe_enum(
        FusionStrategy,
        options.get(CONF_FUSION_STRATEGY),
        FusionStrategy.AVERAGE,
    )
    raw_placements = options.get(CONF_SENSOR_PLACEMENTS)
    placements: Mapping[str, Any] | None = (
        raw_placements if isinstance(raw_placements, Mapping) else None
    )
    temp_samples = read_sensor_list(
        hass,
        data.get(CONF_TEMP_SENSORS, ()),
        is_temperature=True,
        now_utc=now_utc,
        sensor_placements=placements,
    )
    rh_samples = read_sensor_list(
        hass,
        data.get(CONF_HUMIDITY_SENSORS, ()),
        now_utc=now_utc,
        sensor_placements=placements,
    )
    ir_id = opt_str(options.get(CONF_IR_LEAF_TEMP_SENSOR))
    ir_samples = read_sensor_list(
        hass, (ir_id,) if ir_id else (), is_temperature=True, now_utc=now_utc
    )
    door_eid = opt_str(options.get(CONF_TENT_DOOR_SENSOR))
    door_open, door_since = read_binary_with_since(hass, door_eid)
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
        co2_ppm=read_numeric(hass, opt_str(options.get(CONF_CO2_SENSOR)), now_utc=now_utc),
        ppfd_umol=read_ppfd_or_lux(
            hass, opt_str(options.get(CONF_PPFD_SENSOR)), options, now_utc=now_utc
        ),
        contact_open=door_open,
        contact_open_since_utc=door_since,
        contact_configured=door_eid is not None,
        leak_detected=read_binary(hass, opt_str(options.get(CONF_LEAK_SENSOR))),
    )


def read_lung_room_zone(
    hass: HomeAssistant,
    subentry: ConfigSubentry | None,
    *,
    now_utc: datetime | None = None,
) -> ZoneEnvironment | None:
    """Read and fuse temperature, humidity, and window contacts for a Lung Room."""
    if subentry is None:
        return None
    temp_samples = read_sensor_list(
        hass,
        subentry.data.get(CONF_ROOM_TEMP_SENSORS, ()),
        is_temperature=True,
        now_utc=now_utc,
    )
    rh_samples = read_sensor_list(
        hass, subentry.data.get(CONF_ROOM_HUMIDITY_SENSORS, ()), now_utc=now_utc
    )
    open_sinces: list[datetime] = []
    win_open = False
    window_configured = False
    for wid in subentry.data.get(CONF_WINDOW_SENSORS, ()):
        if not isinstance(wid, str) or not wid.strip():
            continue
        window_configured = True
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
        contact_configured=window_configured,
    )
    return env


def read_outdoor_zone(
    hass: HomeAssistant,
    options: Mapping[str, Any],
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
        state: State | None = hass.states.get(entity_id)
        if (
            state is not None
            and state.state not in (STATE_UNKNOWN, STATE_UNAVAILABLE)
            and not is_state_stale(
                state,
                now_utc=now_utc,
                max_staleness_seconds=DEFAULT_OUTDOOR_STALENESS_SECONDS,
            )
        ):
            if entity_id.startswith("weather."):
                raw_t = state.attributes.get("temperature")
                raw_h = state.attributes.get("humidity")
                # weather.* uses temperature_unit (or HA global unit), not unit_of_measurement.
                t_val = (
                    convert_to_celsius(
                        float(raw_t),
                        state.attributes.get("temperature_unit")
                        or hass.config.units.temperature_unit,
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
            elif entity_id.startswith("sensor."):
                if state.attributes.get("device_class") == "humidity":
                    h_val = read_numeric(
                        hass,
                        entity_id,
                        now_utc=now_utc,
                        max_staleness_seconds=DEFAULT_OUTDOOR_STALENESS_SECONDS,
                    )
                else:
                    t_val = read_temperature_c(
                        hass,
                        entity_id,
                        now_utc=now_utc,
                        max_staleness_seconds=DEFAULT_OUTDOOR_STALENESS_SECONDS,
                    )

    # Dedicated outdoor humidity sensor complements temp-only sensor.* or weather.* without RH.
    if humidity_entity_id is not None:
        extra_h = read_numeric(
            hass,
            humidity_entity_id,
            now_utc=now_utc,
            max_staleness_seconds=DEFAULT_OUTDOOR_STALENESS_SECONDS,
        )
        if extra_h is not None:
            h_val = extra_h

    if t_val is None and h_val is None:
        return None
    return ZoneEnvironment(ZoneKind.OUTDOOR, t_val, h_val)


def read_curing_containers(
    hass: HomeAssistant,
    subentries: Sequence[ConfigSubentry],
    *,
    now_utc: datetime | None = None,
) -> tuple[CuringContainerSnapshot, ...]:
    """Read live BLE/wireless hygrometer telemetry for all Curing Containers."""
    return tuple(
        CuringContainerSnapshot(
            container_id=sub.subentry_id,
            name=str(sub.data.get(CONF_CONTAINER_NAME, sub.title)),
            humidity_pct=read_numeric(
                hass,
                opt_str(sub.data.get(CONF_CONTAINER_HUMIDITY_SENSOR)),
                now_utc=now_utc,
                max_staleness_seconds=DEFAULT_CURING_SENSOR_STALENESS_SECONDS,
            ),
            temperature_c=read_temperature_c(
                hass,
                opt_str(sub.data.get(CONF_CONTAINER_TEMP_SENSOR)),
                now_utc=now_utc,
                max_staleness_seconds=DEFAULT_CURING_SENSOR_STALENESS_SECONDS,
            ),
            burp_alert_rh_pct=safe_float(
                sub.data.get(CONF_BURP_ALERT_RH_PCT), DEFAULT_CURING_JAR_BURP_RH_PCT
            ),
        )
        for sub in subentries
    )
