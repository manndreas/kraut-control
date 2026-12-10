"""Service actions for KrautControl run lifecycle and dashboard export."""

from __future__ import annotations

from typing import Any, Final

import probatio as vol
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import (
    HomeAssistant,
    ServiceCall,
    ServiceResponse,
    SupportsResponse,
    callback,
)
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.typing import VolDictType

from .const import (
    DOMAIN,
    SERVICE_EXPORT_DASHBOARD_CONFIG,
    SERVICE_FINISH_RUN,
    SERVICE_SET_PHASE_DAY,
    SERVICE_START_NEW_RUN,
)
from .coordinator import KrautControlCoordinator
from .engine import GrowthPhase
from .frontend import build_dashboard_config, export_dashboard_yaml
from .models import KrautControlConfigEntry

ATTR_INITIAL_PHASE: Final = "initial_phase"
ATTR_PHASE_DAY: Final = "phase_day"
ATTR_NEXT_PHASE: Final = "next_phase"
ATTR_FORMAT: Final = "format"

_START_NEW_RUN_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(ATTR_INITIAL_PHASE, default=GrowthPhase.SEEDLING.value): vol.In(
        [p.value for p in GrowthPhase]
    ),
}
START_NEW_RUN_SCHEMA: Final = vol.Schema(_START_NEW_RUN_FIELDS)

_SET_PHASE_DAY_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Required(ATTR_PHASE_DAY): vol.All(vol.Coerce(int), vol.Range(min=1, max=365)),
}
SET_PHASE_DAY_SCHEMA: Final = vol.Schema(_SET_PHASE_DAY_FIELDS)

_FINISH_RUN_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(ATTR_NEXT_PHASE, default=GrowthPhase.DRYING.value): vol.In(
        [GrowthPhase.DRYING.value, GrowthPhase.CURING.value]
    ),
}
FINISH_RUN_SCHEMA: Final = vol.Schema(_FINISH_RUN_FIELDS)

EXPORT_DASHBOARD_SCHEMA: Final = vol.Schema(
    {
        vol.Optional(ATTR_FORMAT, default="yaml"): vol.In(["yaml", "json"]),
    }
)


def _resolve_target_coordinators(
    hass: HomeAssistant,
    call: ServiceCall,
) -> list[KrautControlCoordinator]:
    """Resolve targeted growbox coordinators from ``device_id`` or ``entity_id``."""
    loaded: dict[str, KrautControlCoordinator] = {}
    for entry in hass.config_entries.async_entries(DOMAIN):
        if entry.state is not ConfigEntryState.LOADED:
            continue
        typed: KrautControlConfigEntry = entry
        runtime = getattr(typed, "runtime_data", None)
        if runtime is not None:
            loaded[entry.entry_id] = runtime.coordinator

    matched_entry_ids: set[str] = set()
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)

    raw_devs = call.data.get("device_id")
    dev_ids = [raw_devs] if isinstance(raw_devs, str) else list(raw_devs or ())
    for dev_id in dev_ids:
        dev = dev_reg.async_get(str(dev_id))
        if dev is not None:
            for entry_id in dev.config_entries:
                if entry_id in loaded:
                    matched_entry_ids.add(entry_id)

    raw_ents = call.data.get("entity_id")
    ent_ids = [raw_ents] if isinstance(raw_ents, str) else list(raw_ents or ())
    for ent_id in ent_ids:
        ent = ent_reg.async_get(str(ent_id))
        if ent is not None and ent.config_entry_id in loaded:
            matched_entry_ids.add(ent.config_entry_id)

    raw_areas = call.data.get("area_id")
    area_ids = [raw_areas] if isinstance(raw_areas, str) else list(raw_areas or ())
    for area_id in area_ids:
        for dev in dr.async_entries_for_area(dev_reg, str(area_id)):
            for entry_id in dev.config_entries:
                if entry_id in loaded:
                    matched_entry_ids.add(entry_id)
        for ent in er.async_entries_for_area(ent_reg, str(area_id)):
            if ent.config_entry_id in loaded:
                matched_entry_ids.add(ent.config_entry_id)

    if not matched_entry_ids:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="no_target_growbox_found",
        )

    return [loaded[eid] for eid in sorted(matched_entry_ids)]


@callback
def async_setup_services(hass: HomeAssistant) -> None:
    """Register domain-level KrautControl service actions idempotently."""
    if hass.services.has_service(DOMAIN, SERVICE_START_NEW_RUN):
        return

    async def _handle_start_new_run(call: ServiceCall) -> None:
        phase = GrowthPhase(str(call.data[ATTR_INITIAL_PHASE]))
        for coord in _resolve_target_coordinators(hass, call):
            await coord.async_start_new_run(initial_phase=phase)

    async def _handle_set_phase_day(call: ServiceCall) -> None:
        day = int(call.data[ATTR_PHASE_DAY])
        for coord in _resolve_target_coordinators(hass, call):
            await coord.async_set_phase_day(day)

    async def _handle_finish_run(call: ServiceCall) -> None:
        next_phase = GrowthPhase(str(call.data[ATTR_NEXT_PHASE]))
        for coord in _resolve_target_coordinators(hass, call):
            await coord.async_finish_run(next_phase=next_phase)

    async def _handle_export_dashboard(call: ServiceCall) -> ServiceResponse:
        fmt = str(call.data.get(ATTR_FORMAT, "yaml"))
        config: dict[str, Any] = build_dashboard_config(hass)
        if fmt == "json":
            return {"format": "json", "dashboard": config}
        return {
            "format": "yaml",
            "yaml": export_dashboard_yaml(hass),
            "dashboard": config,
        }

    hass.services.async_register(
        DOMAIN,
        SERVICE_START_NEW_RUN,
        _handle_start_new_run,
        schema=START_NEW_RUN_SCHEMA,
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_SET_PHASE_DAY,
        _handle_set_phase_day,
        schema=SET_PHASE_DAY_SCHEMA,
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_FINISH_RUN,
        _handle_finish_run,
        schema=FINISH_RUN_SCHEMA,
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_EXPORT_DASHBOARD_CONFIG,
        _handle_export_dashboard,
        schema=EXPORT_DASHBOARD_SCHEMA,
        supports_response=SupportsResponse.ONLY,
    )
