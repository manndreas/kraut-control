"""Compatibility facade re-exporting modular ConfigSubentryFlow selector schemas."""

from __future__ import annotations

from .subentries.curing_container import build_curing_container_schema
from .subentries.device_binding import (
    build_device_binding_schema,
    collect_bindable_control_entities,
)
from .subentries.irrigation_zone import (
    IRRIGATION_SCHEDULE_DEFAULTS,
    build_irrigation_zone_schema,
)
from .subentries.lung_room import (
    build_lung_room_schema,
    build_lung_room_standby_schema,
)
from .subentries.phase_recipe import (
    PHASE_RECIPE_NUMERIC_DEFAULTS,
    build_phase_recipe_schema,
)

__all__ = [
    "IRRIGATION_SCHEDULE_DEFAULTS",
    "PHASE_RECIPE_NUMERIC_DEFAULTS",
    "build_curing_container_schema",
    "build_device_binding_schema",
    "build_irrigation_zone_schema",
    "build_lung_room_schema",
    "build_lung_room_standby_schema",
    "build_phase_recipe_schema",
    "collect_bindable_control_entities",
]
