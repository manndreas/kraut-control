"""Domain service registration for KrautControl."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Final

import probatio as vol
from homeassistant.core import (
    HomeAssistant,
    ServiceCall,
    ServiceResponse,
    SupportsResponse,
    callback,
)

from ..auth import async_require_admin_if_user
from ..const import (
    DOMAIN,
    SERVICE_ACKNOWLEDGE_FIRE_SHUTDOWN,
    SERVICE_ADD_JOURNAL_ENTRY,
    SERVICE_ANALYZE_GROWBOX,
    SERVICE_CAPTURE_SNAPSHOT,
    SERVICE_DELETE_JOURNAL_ENTRY,
    SERVICE_EXPORT_DASHBOARD_CONFIG,
    SERVICE_EXPORT_RUN_DATA,
    SERVICE_FINISH_RUN,
    SERVICE_GET_DAILY_DIGEST,
    SERVICE_RESET_CARBON_FILTER_WEAR,
    SERVICE_RESET_SETUP_RECOMMENDATIONS,
    SERVICE_SET_ACTUATOR_EXCLUSION,
    SERVICE_SET_PHASE_DAY,
    SERVICE_SET_PHASE_PLAN,
    SERVICE_SHIFT_LIGHTS_ON_TIME,
    SERVICE_START_NEW_RUN,
    SERVICE_UPDATE_JOURNAL_ENTRY,
    SERVICE_UPDATE_RUN_METADATA,
)
from .ai import ANALYZE_GROWBOX_SCHEMA, _handle_analyze_growbox
from .climate import (
    ACKNOWLEDGE_FIRE_SHUTDOWN_SCHEMA,
    SET_ACTUATOR_EXCLUSION_SCHEMA,
    SHIFT_LIGHTS_ON_TIME_SCHEMA,
    _handle_acknowledge_fire_shutdown,
    _handle_set_actuator_exclusion,
    _handle_shift_lights_on_time,
)
from .digest import GET_DAILY_DIGEST_SCHEMA, _handle_get_daily_digest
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
    RESET_SETUP_RECOMMENDATIONS_SCHEMA,
    SET_PHASE_DAY_SCHEMA,
    SET_PHASE_PLAN_SCHEMA,
    START_NEW_RUN_SCHEMA,
    UPDATE_RUN_METADATA_SCHEMA,
    _handle_export_dashboard,
    _handle_export_run_data,
    _handle_finish_run,
    _handle_reset_carbon_filter_wear,
    _handle_reset_setup_recommendations,
    _handle_set_phase_day,
    _handle_set_phase_plan,
    _handle_start_new_run,
    _handle_update_run_metadata,
)
from .snapshots import (
    CAPTURE_SNAPSHOT_SCHEMA,
    _handle_capture_snapshot,
)

type _ServiceHandler = Callable[[HomeAssistant, ServiceCall], Awaitable[ServiceResponse]]


@dataclass(frozen=True, slots=True)
class _ServiceRegistration:
    """Declarative registration spec for one KrautControl domain service."""

    service: str
    handler: _ServiceHandler
    schema: vol.Schema
    supports_response: SupportsResponse
    require_admin: bool = False


_SERVICE_REGISTRATIONS: Final[tuple[_ServiceRegistration, ...]] = (
    _ServiceRegistration(
        service=SERVICE_START_NEW_RUN,
        handler=_handle_start_new_run,
        schema=START_NEW_RUN_SCHEMA,
        supports_response=SupportsResponse.NONE,
        require_admin=True,
    ),
    _ServiceRegistration(
        service=SERVICE_SET_PHASE_DAY,
        handler=_handle_set_phase_day,
        schema=SET_PHASE_DAY_SCHEMA,
        supports_response=SupportsResponse.NONE,
        require_admin=True,
    ),
    _ServiceRegistration(
        service=SERVICE_FINISH_RUN,
        handler=_handle_finish_run,
        schema=FINISH_RUN_SCHEMA,
        supports_response=SupportsResponse.NONE,
        require_admin=True,
    ),
    _ServiceRegistration(
        service=SERVICE_UPDATE_RUN_METADATA,
        handler=_handle_update_run_metadata,
        schema=UPDATE_RUN_METADATA_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
        require_admin=True,
    ),
    _ServiceRegistration(
        service=SERVICE_EXPORT_DASHBOARD_CONFIG,
        handler=_handle_export_dashboard,
        schema=EXPORT_DASHBOARD_SCHEMA,
        supports_response=SupportsResponse.ONLY,
        require_admin=True,
    ),
    _ServiceRegistration(
        service=SERVICE_EXPORT_RUN_DATA,
        handler=_handle_export_run_data,
        schema=EXPORT_RUN_DATA_SCHEMA,
        supports_response=SupportsResponse.ONLY,
    ),
    _ServiceRegistration(
        service=SERVICE_CAPTURE_SNAPSHOT,
        handler=_handle_capture_snapshot,
        schema=CAPTURE_SNAPSHOT_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
    ),
    _ServiceRegistration(
        service=SERVICE_ANALYZE_GROWBOX,
        handler=_handle_analyze_growbox,
        schema=ANALYZE_GROWBOX_SCHEMA,
        supports_response=SupportsResponse.ONLY,
    ),
    _ServiceRegistration(
        service=SERVICE_SET_ACTUATOR_EXCLUSION,
        handler=_handle_set_actuator_exclusion,
        schema=SET_ACTUATOR_EXCLUSION_SCHEMA,
        supports_response=SupportsResponse.NONE,
        require_admin=True,
    ),
    _ServiceRegistration(
        service=SERVICE_ADD_JOURNAL_ENTRY,
        handler=_handle_add_journal_entry,
        schema=ADD_JOURNAL_ENTRY_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
    ),
    _ServiceRegistration(
        service=SERVICE_UPDATE_JOURNAL_ENTRY,
        handler=_handle_update_journal_entry,
        schema=UPDATE_JOURNAL_ENTRY_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
    ),
    _ServiceRegistration(
        service=SERVICE_DELETE_JOURNAL_ENTRY,
        handler=_handle_delete_journal_entry,
        schema=DELETE_JOURNAL_ENTRY_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
    ),
    _ServiceRegistration(
        service=SERVICE_RESET_CARBON_FILTER_WEAR,
        handler=_handle_reset_carbon_filter_wear,
        schema=RESET_CARBON_FILTER_WEAR_SCHEMA,
        supports_response=SupportsResponse.NONE,
        require_admin=True,
    ),
    _ServiceRegistration(
        service=SERVICE_RESET_SETUP_RECOMMENDATIONS,
        handler=_handle_reset_setup_recommendations,
        schema=RESET_SETUP_RECOMMENDATIONS_SCHEMA,
        supports_response=SupportsResponse.NONE,
        require_admin=True,
    ),
    _ServiceRegistration(
        service=SERVICE_SHIFT_LIGHTS_ON_TIME,
        handler=_handle_shift_lights_on_time,
        schema=SHIFT_LIGHTS_ON_TIME_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
        require_admin=True,
    ),
    _ServiceRegistration(
        service=SERVICE_SET_PHASE_PLAN,
        handler=_handle_set_phase_plan,
        schema=SET_PHASE_PLAN_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
        require_admin=True,
    ),
    _ServiceRegistration(
        service=SERVICE_ACKNOWLEDGE_FIRE_SHUTDOWN,
        handler=_handle_acknowledge_fire_shutdown,
        schema=ACKNOWLEDGE_FIRE_SHUTDOWN_SCHEMA,
        supports_response=SupportsResponse.NONE,
        require_admin=True,
    ),
    _ServiceRegistration(
        service=SERVICE_GET_DAILY_DIGEST,
        handler=_handle_get_daily_digest,
        schema=GET_DAILY_DIGEST_SCHEMA,
        supports_response=SupportsResponse.ONLY,
    ),
)

__all__ = [
    "async_setup_services",
]


@callback
def _register_service(hass: HomeAssistant, registration: _ServiceRegistration) -> None:
    """Register one service action with ``hass`` bound to its handler."""
    handler = registration.handler
    require_admin = registration.require_admin

    # Wrap in an async def so HA registers a coroutine job for any Awaitable handler.
    async def _async_handler(call: ServiceCall) -> ServiceResponse:
        if require_admin:
            await async_require_admin_if_user(hass, call.context)
        return await handler(hass, call)

    hass.services.async_register(
        DOMAIN,
        registration.service,
        _async_handler,
        schema=registration.schema,
        supports_response=registration.supports_response,
    )


@callback
def async_setup_services(hass: HomeAssistant) -> None:
    """Register domain-level KrautControl service actions idempotently."""
    for registration in _SERVICE_REGISTRATIONS:
        # Check per service so partial registration or single-service removal recovers cleanly.
        if hass.services.has_service(DOMAIN, registration.service):
            continue
        _register_service(hass, registration)
