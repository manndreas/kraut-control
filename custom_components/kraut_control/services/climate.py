"""Actuator exclusion and photoperiod schedule-shift service schemas and handlers."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import time
from typing import Final, cast

import probatio as vol
from homeassistant.core import HomeAssistant, ServiceCall, ServiceResponse
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import VolDictType
from homeassistant.util.json import JsonObjectType, JsonValueType

from ..auth import async_require_admin_if_user
from ..coercion import opt_str
from ..const import (
    DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
    DOMAIN,
    MAX_LIGHTS_ON_SHIFT_STEP_MINUTES,
    MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
)
from ..identifiers import entry_display_name
from .const import (
    ATTR_ACTUATOR_ENTITY_ID,
    ATTR_ALLOW_UNAVAILABLE,
    ATTR_CANCEL,
    ATTR_DURATION_MINUTES,
    ATTR_EXCLUDED,
    ATTR_EXTEND,
    ATTR_MAX_MINUTES_PER_DAY,
    ATTR_TARGET_TIME,
)
from .targeting import (
    _opt_float,
    _opt_int,
    _resolve_target_coordinators,
    _strict_float,
    _strict_int,
)

__all__ = [
    "ACKNOWLEDGE_FIRE_SHUTDOWN_SCHEMA",
    "SET_ACTUATOR_EXCLUSION_SCHEMA",
    "SHIFT_LIGHTS_ON_TIME_SCHEMA",
    "_handle_acknowledge_fire_shutdown",
    "_handle_set_actuator_exclusion",
    "_handle_shift_lights_on_time",
]

# Matches services.yaml duration_minutes selector (1 min to 30 days).
_MIN_EXCLUSION_DURATION_MINUTES: Final = 1.0
_MAX_EXCLUSION_DURATION_MINUTES: Final = 43200.0

_SET_ACTUATOR_EXCLUSION_FIELDS: Final[VolDictType] = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Required(ATTR_ACTUATOR_ENTITY_ID): cv.entity_id,
    vol.Optional(ATTR_EXCLUDED, default=True): cv.boolean,
    vol.Optional(ATTR_DURATION_MINUTES): vol.All(
        _strict_float,
        vol.Range(min=_MIN_EXCLUSION_DURATION_MINUTES, max=_MAX_EXCLUSION_DURATION_MINUTES),
    ),
    vol.Optional(ATTR_EXTEND, default=False): cv.boolean,
}
SET_ACTUATOR_EXCLUSION_SCHEMA: Final = vol.Schema(_SET_ACTUATOR_EXCLUSION_FIELDS)

_SHIFT_LIGHTS_ON_TIME_FIELDS: Final[VolDictType] = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(ATTR_TARGET_TIME): cv.time,
    vol.Optional(ATTR_MAX_MINUTES_PER_DAY, default=DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES): vol.All(
        _strict_int,
        vol.Range(min=MIN_LIGHTS_ON_SHIFT_STEP_MINUTES, max=MAX_LIGHTS_ON_SHIFT_STEP_MINUTES),
    ),
    vol.Optional(ATTR_CANCEL, default=False): cv.boolean,
}
SHIFT_LIGHTS_ON_TIME_SCHEMA: Final = vol.Schema(_SHIFT_LIGHTS_ON_TIME_FIELDS)

_ACKNOWLEDGE_FIRE_SHUTDOWN_FIELDS: Final[VolDictType] = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(ATTR_ALLOW_UNAVAILABLE, default=False): cv.boolean,
}
ACKNOWLEDGE_FIRE_SHUTDOWN_SCHEMA: Final = vol.Schema(_ACKNOWLEDGE_FIRE_SHUTDOWN_FIELDS)


def _parse_bool(data: Mapping[str, object], key: str, *, default: bool) -> bool:
    """Return a ``cv.boolean``-coerced flag value, or ``default`` when omitted/``None``."""
    raw = data.get(key)
    if raw is None:
        return default
    return cv.boolean(raw)


def _parse_duration_minutes(data: Mapping[str, object]) -> float | None:
    """Return a strictly validated optional exclusion duration within service bounds."""
    duration = _opt_float(data, ATTR_DURATION_MINUTES)
    if duration is None:
        return None
    if not _MIN_EXCLUSION_DURATION_MINUTES <= duration <= _MAX_EXCLUSION_DURATION_MINUTES:
        raise vol.Invalid(
            f"duration_minutes must be between {_MIN_EXCLUSION_DURATION_MINUTES:g} "
            f"and {_MAX_EXCLUSION_DURATION_MINUTES:g}"
        )
    return duration


def _parse_max_minutes_per_day(data: Mapping[str, object]) -> int:
    """Return a strictly validated daily lights-on shift step cap in minutes."""
    parsed = _opt_int(data, ATTR_MAX_MINUTES_PER_DAY)
    if parsed is None:
        return DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES
    if not MIN_LIGHTS_ON_SHIFT_STEP_MINUTES <= parsed <= MAX_LIGHTS_ON_SHIFT_STEP_MINUTES:
        raise vol.Invalid(
            f"max_minutes_per_day must be between {MIN_LIGHTS_ON_SHIFT_STEP_MINUTES} "
            f"and {MAX_LIGHTS_ON_SHIFT_STEP_MINUTES}"
        )
    return parsed


def _parse_target_time(data: Mapping[str, object]) -> time | None:
    """Return an optional ``datetime.time`` parsed via ``cv.time``."""
    raw = data.get(ATTR_TARGET_TIME)
    if raw is None:
        return None
    return cv.time(raw)


async def _handle_set_actuator_exclusion(hass: HomeAssistant, call: ServiceCall) -> None:
    """Exclude or resume one managed tent or Lung-Room actuator on targeted growboxes."""
    await async_require_admin_if_user(hass, call.context)
    actuator_id = opt_str(call.data.get(ATTR_ACTUATOR_ENTITY_ID))
    excluded = _parse_bool(call.data, ATTR_EXCLUDED, default=True)
    duration_minutes = _parse_duration_minutes(call.data)
    extend = _parse_bool(call.data, ATTR_EXTEND, default=False)
    coords = _resolve_target_coordinators(hass, call)
    if actuator_id is None:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="actuator_not_managed",
            translation_placeholders={
                "actuator": "",
                "growbox": entry_display_name(coords[0].entry),
            },
        )
    for coord in coords:
        await coord.async_set_actuator_exclusion(
            actuator_id,
            excluded=excluded,
            duration_minutes=duration_minutes,
            extend=extend,
        )


async def _handle_shift_lights_on_time(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    """Start, update, or cancel a gradual daily ``lights_on_time`` shift on targeted growboxes."""
    await async_require_admin_if_user(hass, call.context)
    cancel = _parse_bool(call.data, ATTR_CANCEL, default=False)
    target_time = _parse_target_time(call.data)
    max_minutes = _parse_max_minutes_per_day(call.data)
    if not cancel and target_time is None:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="shift_target_time_required",
        )
    results: list[JsonValueType] = []
    for coord in _resolve_target_coordinators(hass, call):
        shift_res = await coord.async_shift_lights_on_time(
            target_time=target_time,
            max_minutes_per_day=max_minutes,
            cancel=cancel,
        )
        entry_payload = cast(
            JsonObjectType,
            {"growbox": entry_display_name(coord.entry), **shift_res},
        )
        results.append(entry_payload)
    response: JsonObjectType = {"shifts": results}
    if len(results) == 1:
        response["shift"] = results[0]
    return response


async def _handle_acknowledge_fire_shutdown(hass: HomeAssistant, call: ServiceCall) -> None:
    """Manually acknowledge and clear a latched P0 fire shutdown on targeted growboxes."""
    await async_require_admin_if_user(hass, call.context)
    allow_unavailable = _parse_bool(call.data, ATTR_ALLOW_UNAVAILABLE, default=False)
    for coord in _resolve_target_coordinators(hass, call):
        await coord.async_acknowledge_fire_shutdown(allow_unavailable=allow_unavailable)
