"""Compatibility facade re-exporting modular ConfigSubentryFlow classes and helpers."""

from __future__ import annotations

from .subentries import common as _common
from .subentries import device_binding as _device_binding
from .subentries import irrigation_zone as _irrigation_zone
from .subentries import lung_room as _lung_room
from .subentries import phase_recipe as _phase_recipe
from .subentries.curing_container import CuringContainerSubentryFlow
from .subentries.device_binding import DeviceBindingSubentryFlow
from .subentries.irrigation_zone import IrrigationZoneSubentryFlow
from .subentries.lung_room import LungRoomSubentryFlow
from .subentries.phase_recipe import PhaseRecipeSubentryFlow

__all__ = [
    "CuringContainerSubentryFlow",
    "DeviceBindingSubentryFlow",
    "IrrigationZoneSubentryFlow",
    "LungRoomSubentryFlow",
    "PhaseRecipeSubentryFlow",
]

# Legacy private helper aliases retained for existing unit tests importing from flows.subentry.
_clamped_int = _common.clamped_int
_has_duplicate_subentry_name = _common.has_duplicate_subentry_name
_is_present = _common.is_present
_live_coordinator = _common.live_coordinator
_next_default_subentry_name = _common.next_default_subentry_name
_normalize_time_value = _common.normalize_time_value

_check_lung_room_uniqueness = _lung_room.check_lung_room_uniqueness
_copy_shared_room_calibrations = _lung_room.copy_shared_room_calibrations
_discover_shareable_lung_rooms = _lung_room.discover_shareable_lung_rooms
_has_conflicting_lung_room_name = _lung_room.has_conflicting_lung_room_name
_normalize_lung_room_commit_data = _lung_room.normalize_lung_room_commit_data

_has_duplicate_irrigation_actuator = _irrigation_zone.has_duplicate_irrigation_actuator
_merge_irrigation_zone_input = _irrigation_zone.merge_irrigation_zone_input
_validate_irrigation_zone = _irrigation_zone.validate_irrigation_zone

_merge_phase_recipe_input = _phase_recipe.merge_phase_recipe_input
_validate_phase_recipe = _phase_recipe.validate_phase_recipe

_validate_device_binding = _device_binding.validate_device_binding
