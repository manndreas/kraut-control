"""Service registration and public re-exports for KrautControl."""

from __future__ import annotations

from collections.abc import Callable, Coroutine
from functools import partial
from typing import Any, Final

import probatio as vol
from homeassistant.core import (
    HomeAssistant,
    ServiceCall,
    ServiceResponse,
    SupportsResponse,
    callback,
)

from ..const import (
    DOMAIN,
    SERVICE_ADD_JOURNAL_ENTRY,
    SERVICE_ANALYZE_GROWBOX,
    SERVICE_CAPTURE_SNAPSHOT,
    SERVICE_DELETE_JOURNAL_ENTRY,
    SERVICE_DELETE_SNAPSHOT,
    SERVICE_EXPORT_DASHBOARD_CONFIG,
    SERVICE_EXPORT_RUN_DATA,
    SERVICE_FINISH_RUN,
    SERVICE_RESET_CARBON_FILTER_WEAR,
    SERVICE_SET_ACTUATOR_EXCLUSION,
    SERVICE_SET_PHASE_DAY,
    SERVICE_SET_PHASE_PLAN,
    SERVICE_SHIFT_LIGHTS_ON_TIME,
    SERVICE_START_NEW_RUN,
    SERVICE_UPDATE_JOURNAL_ENTRY,
    SERVICE_UPDATE_RUN_METADATA,
    SERVICE_UPDATE_SNAPSHOT,
)
from .ai import ANALYZE_GROWBOX_SCHEMA, _handle_analyze_growbox
from .climate import (
    SET_ACTUATOR_EXCLUSION_SCHEMA,
    SHIFT_LIGHTS_ON_TIME_SCHEMA,
    _handle_set_actuator_exclusion,
    _handle_shift_lights_on_time,
)
from .journal import (
    ADD_JOURNAL_ENTRY_SCHEMA,
    DELETE_JOURNAL_ENTRY_SCHEMA,
    UPDATE_JOURNAL_ENTRY_SCHEMA,
    _handle_add_journal_entry,
    _handle_delete_journal_entry,
    _handle_update_journal_entry,
)
from .runs import (
    EXPORT_DASHBOARD_SCHEMA,
    EXPORT_RUN_DATA_SCHEMA,
    FINISH_RUN_SCHEMA,
    RESET_CARBON_FILTER_WEAR_SCHEMA,
    SET_PHASE_DAY_SCHEMA,
    SET_PHASE_PLAN_SCHEMA,
    START_NEW_RUN_SCHEMA,
    UPDATE_RUN_METADATA_SCHEMA,
    _handle_export_dashboard,
    _handle_export_run_data,
    _handle_finish_run,
    _handle_reset_carbon_filter_wear,
    _handle_set_phase_day,
    _handle_set_phase_plan,
    _handle_start_new_run,
    _handle_update_run_metadata,
)
from .snapshots import (
    CAPTURE_SNAPSHOT_SCHEMA,
    DELETE_SNAPSHOT_SCHEMA,
    UPDATE_SNAPSHOT_SCHEMA,
    _handle_capture_snapshot,
    _handle_delete_snapshot,
    _handle_update_snapshot,
)

type _ServiceHandler = Callable[[HomeAssistant, ServiceCall], Coroutine[Any, Any, ServiceResponse]]

_SERVICE_REGISTRATIONS: Final[
    tuple[tuple[str, _ServiceHandler, vol.Schema, SupportsResponse], ...]
] = (
    (SERVICE_START_NEW_RUN, _handle_start_new_run, START_NEW_RUN_SCHEMA, SupportsResponse.NONE),
    (SERVICE_SET_PHASE_DAY, _handle_set_phase_day, SET_PHASE_DAY_SCHEMA, SupportsResponse.NONE),
    (SERVICE_FINISH_RUN, _handle_finish_run, FINISH_RUN_SCHEMA, SupportsResponse.NONE),
    (
        SERVICE_UPDATE_RUN_METADATA,
        _handle_update_run_metadata,
        UPDATE_RUN_METADATA_SCHEMA,
        SupportsResponse.OPTIONAL,
    ),
    (
        SERVICE_EXPORT_DASHBOARD_CONFIG,
        _handle_export_dashboard,
        EXPORT_DASHBOARD_SCHEMA,
        SupportsResponse.ONLY,
    ),
    (
        SERVICE_EXPORT_RUN_DATA,
        _handle_export_run_data,
        EXPORT_RUN_DATA_SCHEMA,
        SupportsResponse.ONLY,
    ),
    (
        SERVICE_CAPTURE_SNAPSHOT,
        _handle_capture_snapshot,
        CAPTURE_SNAPSHOT_SCHEMA,
        SupportsResponse.OPTIONAL,
    ),
    (
        SERVICE_UPDATE_SNAPSHOT,
        _handle_update_snapshot,
        UPDATE_SNAPSHOT_SCHEMA,
        SupportsResponse.OPTIONAL,
    ),
    (
        SERVICE_DELETE_SNAPSHOT,
        _handle_delete_snapshot,
        DELETE_SNAPSHOT_SCHEMA,
        SupportsResponse.OPTIONAL,
    ),
    (
        SERVICE_ANALYZE_GROWBOX,
        _handle_analyze_growbox,
        ANALYZE_GROWBOX_SCHEMA,
        SupportsResponse.ONLY,
    ),
    (
        SERVICE_SET_ACTUATOR_EXCLUSION,
        _handle_set_actuator_exclusion,
        SET_ACTUATOR_EXCLUSION_SCHEMA,
        SupportsResponse.NONE,
    ),
    (
        SERVICE_ADD_JOURNAL_ENTRY,
        _handle_add_journal_entry,
        ADD_JOURNAL_ENTRY_SCHEMA,
        SupportsResponse.OPTIONAL,
    ),
    (
        SERVICE_UPDATE_JOURNAL_ENTRY,
        _handle_update_journal_entry,
        UPDATE_JOURNAL_ENTRY_SCHEMA,
        SupportsResponse.OPTIONAL,
    ),
    (
        SERVICE_DELETE_JOURNAL_ENTRY,
        _handle_delete_journal_entry,
        DELETE_JOURNAL_ENTRY_SCHEMA,
        SupportsResponse.OPTIONAL,
    ),
    (
        SERVICE_RESET_CARBON_FILTER_WEAR,
        _handle_reset_carbon_filter_wear,
        RESET_CARBON_FILTER_WEAR_SCHEMA,
        SupportsResponse.NONE,
    ),
    (
        SERVICE_SHIFT_LIGHTS_ON_TIME,
        _handle_shift_lights_on_time,
        SHIFT_LIGHTS_ON_TIME_SCHEMA,
        SupportsResponse.OPTIONAL,
    ),
    (
        SERVICE_SET_PHASE_PLAN,
        _handle_set_phase_plan,
        SET_PHASE_PLAN_SCHEMA,
        SupportsResponse.OPTIONAL,
    ),
)

__all__ = [
    "ADD_JOURNAL_ENTRY_SCHEMA",
    "ANALYZE_GROWBOX_SCHEMA",
    "CAPTURE_SNAPSHOT_SCHEMA",
    "DELETE_JOURNAL_ENTRY_SCHEMA",
    "DELETE_SNAPSHOT_SCHEMA",
    "EXPORT_DASHBOARD_SCHEMA",
    "EXPORT_RUN_DATA_SCHEMA",
    "FINISH_RUN_SCHEMA",
    "RESET_CARBON_FILTER_WEAR_SCHEMA",
    "SET_ACTUATOR_EXCLUSION_SCHEMA",
    "SET_PHASE_DAY_SCHEMA",
    "SET_PHASE_PLAN_SCHEMA",
    "SHIFT_LIGHTS_ON_TIME_SCHEMA",
    "START_NEW_RUN_SCHEMA",
    "UPDATE_JOURNAL_ENTRY_SCHEMA",
    "UPDATE_RUN_METADATA_SCHEMA",
    "UPDATE_SNAPSHOT_SCHEMA",
    "async_setup_services",
]


@callback
def async_setup_services(hass: HomeAssistant) -> None:
    """Register domain-level KrautControl service actions idempotently."""
    if hass.services.has_service(DOMAIN, SERVICE_START_NEW_RUN):
        return

    for service_name, handler, schema, supports_response in _SERVICE_REGISTRATIONS:
        hass.services.async_register(
            DOMAIN,
            service_name,
            partial(handler, hass),
            schema=schema,
            supports_response=supports_response,
        )
