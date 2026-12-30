"""Cached, fail-silent Home Assistant outdoor weather forecast fetcher."""

from __future__ import annotations

import asyncio
import logging
from collections import defaultdict
from collections.abc import Mapping, Sequence
from datetime import date, datetime, timedelta, tzinfo
from typing import Final

from homeassistant.components.weather import WeatherEntityFeature
from homeassistant.core import HomeAssistant, State
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util

from .coercion import ensure_utc, is_strict_int, opt_float, opt_str
from .const import (
    WEATHER_FORECAST_ERROR_BACKOFF_SECONDS,
    WEATHER_FORECAST_MAX_STALE_SECONDS,
    WEATHER_FORECAST_REFRESH_INTERVAL_SECONDS,
    WEATHER_FORECAST_TIMEOUT_SECONDS,
)
from .engine import OutdoorWeatherForecast, WeatherForecastDay
from .entity_state import live_state
from .telemetry import convert_to_celsius

__all__ = ["WeatherForecastCache"]

_LOGGER: Final = logging.getLogger(__name__)

_MIN_FORECAST_TEMP_C: Final = -60.0
_MAX_FORECAST_TEMP_C: Final = 70.0
_MIN_RH_PCT: Final = 0.0
_MAX_RH_PCT: Final = 100.0


def _to_local_date(
    dt_val: datetime,
    *,
    local_tz: tzinfo | None,
    is_daily: bool = False,
) -> date:
    """Convert an aware or naive ``datetime`` to a local calendar ``date``."""
    if dt_val.tzinfo is None:
        return dt_val.date()
    # Daily forecast providers (e.g. open_meteo) often encode calendar dates as UTC midnight;
    # keep the intended calendar date instead of shifting back a day in negative-UTC timezones.
    if (
        is_daily
        and dt_val.utcoffset() == timedelta(0)
        and dt_val.hour == 0
        and dt_val.minute == 0
        and dt_val.second == 0
        and dt_val.microsecond == 0
    ):
        return dt_val.date()
    if local_tz is not None:
        return dt_val.astimezone(local_tz).date()
    return dt_util.as_local(dt_val).date()


def _parse_forecast_date(
    raw_dt: object,
    *,
    local_tz: tzinfo | None,
    is_daily: bool = False,
) -> date | None:
    """Parse a Home Assistant weather forecast ``datetime`` field into a local ``date``."""
    if isinstance(raw_dt, datetime):
        return _to_local_date(raw_dt, local_tz=local_tz, is_daily=is_daily)
    if isinstance(raw_dt, date):
        return raw_dt
    raw_str = opt_str(raw_dt)
    if raw_str is None:
        return None
    if (parsed_dt := dt_util.parse_datetime(raw_str)) is not None:
        return _to_local_date(parsed_dt, local_tz=local_tz, is_daily=is_daily)
    try:
        return date.fromisoformat(raw_str)
    except ValueError:
        return None


def _plausible_temp_c(raw_val: object, *, temp_unit: object) -> float | None:
    """Parse and convert a forecast temperature into a plausible Celsius float, or ``None``."""
    parsed = opt_float(raw_val)
    if parsed is None:
        return None
    celsius = convert_to_celsius(parsed, temp_unit)
    if not (_MIN_FORECAST_TEMP_C <= celsius <= _MAX_FORECAST_TEMP_C):
        return None
    return round(celsius, 1) + 0.0


def _parse_forecast_entries(
    entries: Sequence[object],
    *,
    entity_id: str,
    temp_unit: object,
    local_tz: tzinfo | None,
    is_daily: bool,
    is_sub_daily: bool,
) -> OutdoorWeatherForecast | None:
    """Aggregate raw forecast items per local calendar date into ``OutdoorWeatherForecast``."""
    highs: dict[date, float] = {}
    lows: dict[date, float] = {}
    humidities: dict[date, list[float]] = defaultdict(list)

    for item in entries:
        if not isinstance(item, Mapping):
            continue
        fdate = _parse_forecast_date(
            item.get("datetime"),
            local_tz=local_tz,
            is_daily=is_daily,
        )
        if fdate is None:
            continue
        high_c = _plausible_temp_c(item.get("temperature"), temp_unit=temp_unit)
        if high_c is None:
            continue

        prev_high = highs.get(fdate)
        if prev_high is None or high_c > prev_high:
            highs[fdate] = high_c

        low_c = _plausible_temp_c(item.get("templow"), temp_unit=temp_unit)
        if low_c is None and is_sub_daily:
            low_c = high_c
        if low_c is not None:
            prev_low = lows.get(fdate)
            if prev_low is None or low_c < prev_low:
                lows[fdate] = low_c

        rh = opt_float(item.get("humidity"))
        if rh is not None and _MIN_RH_PCT <= rh <= _MAX_RH_PCT:
            humidities[fdate].append(rh)

    if not highs:
        return None

    days = tuple(
        WeatherForecastDay(
            forecast_date=fdate,
            high_temp_c=highs[fdate],
            low_temp_c=lows.get(fdate),
            humidity_pct=(
                round(sum(rh_vals) / len(rh_vals), 1) + 0.0
                if (rh_vals := humidities.get(fdate))
                else None
            ),
        )
        for fdate in sorted(highs)
    )
    return OutdoorWeatherForecast(days=days, entity_id=entity_id)


def _select_forecast_type(state: State) -> str | None:
    """Choose preferred supported forecast type (``daily`` > ``twice_daily`` > ``hourly``)."""
    raw_features = state.attributes.get("supported_features", 0)
    features = raw_features if is_strict_int(raw_features) else 0
    if features & int(WeatherEntityFeature.FORECAST_DAILY):
        return "daily"
    if features & int(WeatherEntityFeature.FORECAST_TWICE_DAILY):
        return "twice_daily"
    if features & int(WeatherEntityFeature.FORECAST_HOURLY):
        return "hourly"
    return None


def _extract_entity_forecast_list(
    response: object,
    entity_id: str,
) -> Sequence[object] | None:
    """Extract the forecast sequence for ``entity_id`` from ``weather.get_forecasts`` output."""
    if not isinstance(response, Mapping):
        return None
    entity_payload = response.get(entity_id)
    if entity_payload is None:
        target_lower = entity_id.lower()
        for key, value in response.items():
            if isinstance(key, str) and key.lower() == target_lower:
                entity_payload = value
                break
    if not isinstance(entity_payload, Mapping):
        return None
    raw_list = entity_payload.get("forecast")
    if not isinstance(raw_list, Sequence) or isinstance(raw_list, (str, bytes)):
        return None
    return raw_list


class WeatherForecastCache:
    """Per-coordinator cached fetcher for optional ``weather.get_forecasts`` advisories."""

    __slots__ = (
        "_backoff_until_utc",
        "_cached_forecast",
        "_entity_id",
        "_fetched_at_utc",
    )

    def __init__(self) -> None:
        self._entity_id: str | None = None
        self._cached_forecast: OutdoorWeatherForecast | None = None
        self._fetched_at_utc: datetime | None = None
        self._backoff_until_utc: datetime | None = None

    def clear(self) -> None:
        """Reset all cached forecast data and error-backoff timers."""
        self._entity_id = None
        self._cached_forecast = None
        self._fetched_at_utc = None
        self._backoff_until_utc = None

    def _valid_stale_cache(self, now_u: datetime) -> OutdoorWeatherForecast | None:
        """Return previous valid forecast if within max-stale horizon, else ``None``."""
        if self._cached_forecast is None or self._fetched_at_utc is None:
            return None
        age_s = (now_u - self._fetched_at_utc).total_seconds()
        if 0.0 <= age_s <= WEATHER_FORECAST_MAX_STALE_SECONDS:
            return self._cached_forecast
        return None

    def _set_backoff(self, now_u: datetime) -> OutdoorWeatherForecast | None:
        """Arm error backoff and fall back to any non-expired cached forecast."""
        self._backoff_until_utc = now_u + timedelta(seconds=WEATHER_FORECAST_ERROR_BACKOFF_SECONDS)
        return self._valid_stale_cache(now_u)

    async def async_get_outdoor_forecast(
        self,
        hass: HomeAssistant,
        entity_id: str | None,
        *,
        now_utc: datetime,
        local_dt: datetime,
    ) -> OutdoorWeatherForecast | None:
        """Fetch or reuse cached multi-day outdoor forecast; always fails silently."""
        clean_eid = opt_str(entity_id)
        if clean_eid is None or not clean_eid.lower().startswith("weather."):
            self.clear()
            return None

        now_u = ensure_utc(now_utc)
        if self._entity_id is None or self._entity_id.lower() != clean_eid.lower():
            self.clear()
            self._entity_id = clean_eid

        if self._fetched_at_utc is not None:
            age_s = (now_u - self._fetched_at_utc).total_seconds()
            if 0.0 <= age_s < WEATHER_FORECAST_REFRESH_INTERVAL_SECONDS:
                return self._cached_forecast

        if self._backoff_until_utc is not None and now_u < self._backoff_until_utc:
            return self._valid_stale_cache(now_u)

        state = live_state(hass, clean_eid)
        if state is None or not hass.services.has_service("weather", "get_forecasts"):
            _LOGGER.debug(
                "Outdoor weather forecast unavailable for %s (missing live state or service)",
                clean_eid,
            )
            return self._set_backoff(now_u)

        forecast_type = _select_forecast_type(state)
        if forecast_type is None:
            _LOGGER.debug(
                "Weather entity %s does not advertise daily, twice_daily, or hourly forecast support",
                clean_eid,
            )
            return self._set_backoff(now_u)

        try:
            async with asyncio.timeout(WEATHER_FORECAST_TIMEOUT_SECONDS):
                response = await hass.services.async_call(
                    "weather",
                    "get_forecasts",
                    {"entity_id": clean_eid, "type": forecast_type},
                    blocking=True,
                    return_response=True,
                )
        except (
            HomeAssistantError,
            TimeoutError,
            ValueError,
            TypeError,
            KeyError,
            RuntimeError,
        ) as err:
            _LOGGER.debug(
                "Optional weather forecast fetch failed for %s (%s): %s",
                clean_eid,
                forecast_type,
                err,
            )
            return self._set_backoff(now_u)

        raw_entries = _extract_entity_forecast_list(response, clean_eid)
        if raw_entries is None:
            _LOGGER.debug(
                "Unexpected weather.get_forecasts response format for %s",
                clean_eid,
            )
            return self._set_backoff(now_u)

        temp_unit = (
            opt_str(state.attributes.get("temperature_unit")) or hass.config.units.temperature_unit
        )
        parsed = _parse_forecast_entries(
            raw_entries,
            entity_id=clean_eid,
            temp_unit=temp_unit,
            local_tz=local_dt.tzinfo,
            is_daily=(forecast_type == "daily"),
            is_sub_daily=(forecast_type != "daily"),
        )
        self._cached_forecast = parsed
        self._fetched_at_utc = now_u
        self._backoff_until_utc = None
        return parsed
