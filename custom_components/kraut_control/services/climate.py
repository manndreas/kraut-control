"""Actuator exclusion and photoperiod schedule-shift service schemas and handlers."""

from __future__ import annotations

from typing import Any, Final

import probatio as vol
from homeassistant.core import HomeAssistant, ServiceCall, ServiceResponse
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import VolDictType

from ..const import (
    DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
    MAX_LIGHTS_ON_SHIFT_STEP_MINUTES,
    MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
)
from ..identifiers import entry_display_name
from .const import (
    ATTR_ACTUATOR_ENTITY_ID,
    ATTR_CANCEL,
    ATTR_DURATION_MINUTES,
    ATTR_EXCLUDED,
    ATTR_EXTEND,
    ATTR_MAX_MINUTES_PER_DAY,
    ATTR_TARGET_TIME,
)
from .targeting import _resolve_target_coordinators, _strict_float, _strict_int

_SET_ACTUATOR_EXCLUSION_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Required(ATTR_ACTUATOR_ENTITY_ID): cv.entity_id,
    vol.Optional(ATTR_EXCLUDED, default=True): cv.boolean,
    vol.Optional(ATTR_DURATION_MINUTES): vol.All(
        _strict_float,
        vol.Range(min=1.0, max=43200.0),
    ),
    vol.Optional(ATTR_EXTEND, default=False): cv.boolean,
}
SET_ACTUATOR_EXCLUSION_SCHEMA: Final = vol.Schema(_SET_ACTUATOR_EXCLUSION_FIELDS)

_SHIFT_LIGHTS_ON_TIME_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(ATTR_TARGET_TIME): cv.time,
    vol.Optional(ATTR_MAX_MINUTES_PER_DAY, default=DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES): vol.All(
        _strict_int,
        vol.Range(min=MIN_LIGHTS_ON_SHIFT_STEP_MINUTES, max=MAX_LIGHTS_ON_SHIFT_STEP_MINUTES),
    ),
    vol.Optional(ATTR_CANCEL, default=False): cv.boolean,
}
SHIFT_LIGHTS_ON_TIME_SCHEMA: Final = vol.Schema(_SHIFT_LIGHTS_ON_TIME_FIELDS)


async def _handle_set_actuator_exclusion(hass: HomeAssistant, call: ServiceCall) -> None:
    actuator_id = str(call.data[ATTR_ACTUATOR_ENTITY_ID]).strip()
    excluded = bool(call.data.get(ATTR_EXCLUDED, True))
    raw_duration = call.data.get(ATTR_DURATION_MINUTES)
    duration_minutes = float(raw_duration) if raw_duration is not None else None
    extend = bool(call.data.get(ATTR_EXTEND, False))
    for coord in _resolve_target_coordinators(hass, call):
        await coord.async_set_actuator_exclusion(
            actuator_id,
            excluded=excluded,
            duration_minutes=duration_minutes,
            extend=extend,
        )


async def _handle_shift_lights_on_time(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    cancel = bool(call.data.get(ATTR_CANCEL, False))
    target_time = call.data.get(ATTR_TARGET_TIME)
    max_minutes = int(call.data.get(ATTR_MAX_MINUTES_PER_DAY, DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES))
    results: list[dict[str, Any]] = []
    for coord in _resolve_target_coordinators(hass, call):
        shift_res = await coord.async_shift_lights_on_time(
            target_time=target_time,
            max_minutes_per_day=max_minutes,
            cancel=cancel,
        )
        results.append({"growbox": entry_display_name(coord.entry), **shift_res})
    response: dict[str, Any] = {"shifts": results}
    if len(results) == 1:
        response["shift"] = results[0]
    return response
