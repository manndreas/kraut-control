"""Run lifecycle, phase-plan, filter maintenance, and export service handlers."""

from __future__ import annotations

from typing import Any, Final, cast

import probatio as vol
from homeassistant.core import HomeAssistant, ServiceCall, ServiceResponse
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import VolDictType
from homeassistant.util.yaml import dump as yaml_dump

from ..coercion import opt_str
from ..const import (
    CONF_BREEDER,
    CONF_CULTIVAR,
    CONF_DRY_YIELD_GRAMS,
    CONF_EXPECTED_HARVEST_DAY,
    CONF_GENETICS_TYPE,
    CONF_HARVEST_READY_MARKED,
    CONF_HARVEST_SLOT_PREFERENCE,
    CONF_INITIAL_PHASE,
    CONF_NEXT_PHASE,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_PLANT_COUNT,
    CONF_RUN_NAME,
    CONF_RUN_NOTES,
    CONF_SAVE_EXPORT,
    CONF_SUBSTRATE_NOTE,
    DOMAIN,
    EXPORT_FORMAT_JSON,
    EXPORT_FORMAT_MARKDOWN,
    EXPORT_FORMATS,
    HARVEST_SLOT_PREFERENCES,
    MAX_EXPECTED_HARVEST_DAY,
    MIN_EXPECTED_HARVEST_DAY,
    STATISTICS_RESOLUTION_DAY,
    STATISTICS_RESOLUTIONS,
)
from ..engine import PLAN_PHASES, GeneticsType, GrowthPhase, OperatingMode
from ..frontend import build_dashboard_config
from ..identifiers import entry_display_name
from ..runs.export import (
    RUN_SELECTION_LATEST,
    async_build_growbox_export,
    async_save_export_file,
    format_export_markdown,
)
from ..runs.export_schema import ExportPayload, ExportStatisticsResolution
from ..runs.lifecycle import UNSET
from .const import (
    ATTR_FORMAT,
    ATTR_INCLUDE_STATISTICS,
    ATTR_INCLUDE_TIMELAPSE,
    ATTR_KEEP_PHASE_PLAN,
    ATTR_LANGUAGE,
    ATTR_RESET_TO_DEFAULTS,
    ATTR_RUN_ID,
    ATTR_RUN_SELECTION,
    ATTR_SAVE_TO_FILE,
    ATTR_STATISTICS_RESOLUTION,
)
from .targeting import (
    _opt_float,
    _opt_int,
    _opt_str,
    _resolve_target_coordinators,
    _strict_float,
    _strict_int,
)

_START_NEW_RUN_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(CONF_INITIAL_PHASE, default=GrowthPhase.SEEDLING.value): vol.In(
        [p.value for p in GrowthPhase]
    ),
    vol.Optional(CONF_RUN_NAME): cv.string,
    vol.Optional(CONF_GENETICS_TYPE): vol.In([g.value for g in GeneticsType]),
    vol.Optional(CONF_CULTIVAR): cv.string,
    vol.Optional(CONF_BREEDER): cv.string,
    vol.Optional(CONF_PLANT_COUNT): vol.All(_strict_int, vol.Range(min=1, max=500)),
    vol.Optional(CONF_SUBSTRATE_NOTE): cv.string,
    vol.Optional(CONF_PHASE_DAY, default=1): vol.All(_strict_int, vol.Range(min=1, max=365)),
    vol.Optional(CONF_OPERATING_MODE): vol.In([m.value for m in OperatingMode]),
    vol.Optional(ATTR_KEEP_PHASE_PLAN, default=False): cv.boolean,
}
START_NEW_RUN_SCHEMA: Final = vol.Schema(_START_NEW_RUN_FIELDS)

_SET_PHASE_DAY_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Required(CONF_PHASE_DAY): vol.All(_strict_int, vol.Range(min=1, max=365)),
}
SET_PHASE_DAY_SCHEMA: Final = vol.Schema(_SET_PHASE_DAY_FIELDS)

_FINISH_RUN_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(CONF_NEXT_PHASE, default=GrowthPhase.DRYING.value): vol.In(
        [GrowthPhase.DRYING.value, GrowthPhase.CURING.value]
    ),
    vol.Optional(CONF_DRY_YIELD_GRAMS): vol.All(_strict_float, vol.Range(min=0.0, max=10000.0)),
    vol.Optional(CONF_RUN_NOTES): cv.string,
    vol.Optional(CONF_SAVE_EXPORT): cv.boolean,
}
FINISH_RUN_SCHEMA: Final = vol.Schema(_FINISH_RUN_FIELDS)

_UPDATE_RUN_METADATA_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(ATTR_RUN_ID): cv.string,
    vol.Optional(CONF_RUN_NAME): vol.Any(None, cv.string),
    vol.Optional(CONF_CULTIVAR): vol.Any(None, cv.string),
    vol.Optional(CONF_BREEDER): vol.Any(None, cv.string),
    vol.Optional(CONF_GENETICS_TYPE): vol.In([g.value for g in GeneticsType]),
    vol.Optional(CONF_PLANT_COUNT): vol.Any(None, vol.All(_strict_int, vol.Range(min=0, max=500))),
    vol.Optional(CONF_SUBSTRATE_NOTE): vol.Any(None, cv.string),
    vol.Optional(CONF_DRY_YIELD_GRAMS): vol.Any(
        None, vol.All(_strict_float, vol.Range(min=0.0, max=10000.0))
    ),
    vol.Optional(CONF_EXPECTED_HARVEST_DAY): vol.Any(
        None,
        0,
        vol.All(
            _strict_int,
            vol.Range(min=MIN_EXPECTED_HARVEST_DAY, max=MAX_EXPECTED_HARVEST_DAY),
        ),
    ),
    vol.Optional(CONF_HARVEST_SLOT_PREFERENCE): vol.In(list(HARVEST_SLOT_PREFERENCES)),
    vol.Optional(CONF_HARVEST_READY_MARKED): cv.boolean,
}
UPDATE_RUN_METADATA_SCHEMA: Final = vol.Schema(_UPDATE_RUN_METADATA_FIELDS)

EXPORT_DASHBOARD_SCHEMA: Final = vol.Schema(
    {
        vol.Optional(ATTR_FORMAT, default="yaml"): vol.In(["yaml", "json"]),
        vol.Optional(ATTR_LANGUAGE): cv.string,
    }
)

_EXPORT_RUN_DATA_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(ATTR_RUN_SELECTION, default=RUN_SELECTION_LATEST): cv.string,
    vol.Optional(ATTR_FORMAT, default=EXPORT_FORMAT_JSON): vol.In(list(EXPORT_FORMATS)),
    vol.Optional(ATTR_INCLUDE_STATISTICS, default=True): cv.boolean,
    vol.Optional(ATTR_STATISTICS_RESOLUTION, default=STATISTICS_RESOLUTION_DAY): vol.In(
        list(STATISTICS_RESOLUTIONS)
    ),
    vol.Optional(ATTR_INCLUDE_TIMELAPSE, default=True): cv.boolean,
    vol.Optional(ATTR_SAVE_TO_FILE, default=False): cv.boolean,
}
EXPORT_RUN_DATA_SCHEMA: Final = vol.Schema(_EXPORT_RUN_DATA_FIELDS)

RESET_CARBON_FILTER_WEAR_SCHEMA: Final = vol.Schema({**cv.TARGET_SERVICE_FIELDS})

_SET_PHASE_PLAN_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    **{
        vol.Optional(phase.value): vol.All(_strict_int, vol.Range(min=1, max=365))
        for phase in PLAN_PHASES
    },
    vol.Optional(ATTR_RESET_TO_DEFAULTS, default=False): cv.boolean,
}
SET_PHASE_PLAN_SCHEMA: Final = vol.Schema(_SET_PHASE_PLAN_FIELDS)


async def _handle_start_new_run(hass: HomeAssistant, call: ServiceCall) -> None:
    data = call.data
    phase = GrowthPhase(str(data[CONF_INITIAL_PHASE]))
    raw_mode = data.get(CONF_OPERATING_MODE)
    op_mode = OperatingMode(str(raw_mode)) if raw_mode is not None else None
    run_name = _opt_str(data, CONF_RUN_NAME)
    phase_day = int(data.get(CONF_PHASE_DAY, 1))
    genetics_type = _opt_str(data, CONF_GENETICS_TYPE)
    cultivar = _opt_str(data, CONF_CULTIVAR)
    breeder = _opt_str(data, CONF_BREEDER)
    plant_count = _opt_int(data, CONF_PLANT_COUNT)
    substrate_note = _opt_str(data, CONF_SUBSTRATE_NOTE)
    keep_phase_plan = bool(data.get(ATTR_KEEP_PHASE_PLAN, False))
    for coord in _resolve_target_coordinators(hass, call):
        await coord.async_start_new_run(
            initial_phase=phase,
            run_name=run_name,
            phase_day=phase_day,
            operating_mode=op_mode,
            genetics_type=genetics_type,
            cultivar=cultivar,
            breeder=breeder,
            plant_count=plant_count,
            substrate_note=substrate_note,
            keep_phase_plan=keep_phase_plan,
        )


async def _handle_set_phase_day(hass: HomeAssistant, call: ServiceCall) -> None:
    day = int(call.data[CONF_PHASE_DAY])
    for coord in _resolve_target_coordinators(hass, call):
        await coord.async_set_phase_day(day)


async def _handle_finish_run(hass: HomeAssistant, call: ServiceCall) -> None:
    data = call.data
    next_phase = GrowthPhase(str(data[CONF_NEXT_PHASE]))
    notes = _opt_str(data, CONF_RUN_NOTES)
    dry_yield_grams = _opt_float(data, CONF_DRY_YIELD_GRAMS)
    save_export: bool | None = bool(data[CONF_SAVE_EXPORT]) if CONF_SAVE_EXPORT in data else None
    for coord in _resolve_target_coordinators(hass, call):
        await coord.async_finish_run(
            next_phase=next_phase,
            notes=notes,
            save_export=save_export,
            dry_yield_grams=dry_yield_grams,
        )


async def _handle_update_run_metadata(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    data = call.data
    run_id = _opt_str(data, ATTR_RUN_ID)
    # Distinguish omitted keys (UNSET = keep existing) from explicit None (= clear field).
    updated: list[dict[str, Any]] = []
    for coord in _resolve_target_coordinators(hass, call):
        gb_name = entry_display_name(coord.entry)
        target_run_id, meta, g_per_kwh = await coord.async_update_run_metadata(
            run_id=run_id,
            run_name=data.get(CONF_RUN_NAME, UNSET),
            cultivar=data.get(CONF_CULTIVAR, UNSET),
            breeder=data.get(CONF_BREEDER, UNSET),
            genetics_type=data.get(CONF_GENETICS_TYPE, UNSET),
            plant_count=data.get(CONF_PLANT_COUNT, UNSET),
            substrate_note=data.get(CONF_SUBSTRATE_NOTE, UNSET),
            dry_yield_grams=data.get(CONF_DRY_YIELD_GRAMS, UNSET),
            expected_harvest_day=data.get(CONF_EXPECTED_HARVEST_DAY, UNSET),
            harvest_slot_preference=data.get(CONF_HARVEST_SLOT_PREFERENCE, UNSET),
            harvest_ready_marked=data.get(CONF_HARVEST_READY_MARKED, UNSET),
        )
        updated.append(
            {
                "growbox": gb_name,
                "run_id": target_run_id,
                "run_name": meta.run_name,
                "cultivar": meta.cultivar,
                "breeder": meta.breeder,
                "genetics_type": meta.genetics_type,
                "plant_count": meta.plant_count,
                "substrate_note": meta.substrate_note,
                "dry_yield_grams": meta.dry_yield_grams,
                "expected_harvest_day": meta.expected_harvest_day,
                "harvest_slot_preference": meta.harvest_slot_preference,
                "harvest_ready_marked": (
                    coord.stored_state.harvest_ready_marked
                    if target_run_id == coord.stored_state.current_run_id
                    else False
                ),
                "yield_grams_per_kwh": g_per_kwh,
            }
        )
    response: dict[str, Any] = {"runs": updated}
    if len(updated) == 1:
        response["run"] = updated[0]
    return response


async def _handle_export_dashboard(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    fmt = str(call.data.get(ATTR_FORMAT, "yaml"))
    language = opt_str(call.data.get(ATTR_LANGUAGE))
    config: dict[str, Any] = build_dashboard_config(hass, language=language)
    if fmt == "json":
        return {"format": "json", "dashboard": config}
    return {
        "format": "yaml",
        "yaml": yaml_dump(config),
        "dashboard": config,
    }


async def _handle_export_run_data(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    run_selection = str(call.data.get(ATTR_RUN_SELECTION, RUN_SELECTION_LATEST))
    fmt = str(call.data.get(ATTR_FORMAT, EXPORT_FORMAT_JSON))
    include_stats = bool(call.data.get(ATTR_INCLUDE_STATISTICS, True))
    stats_resolution = cast(
        ExportStatisticsResolution,
        str(call.data.get(ATTR_STATISTICS_RESOLUTION, STATISTICS_RESOLUTION_DAY)),
    )
    include_timelapse = bool(call.data.get(ATTR_INCLUDE_TIMELAPSE, True))
    save_to_file = bool(call.data.get(ATTR_SAVE_TO_FILE, False))

    coords = _resolve_target_coordinators(hass, call)
    growbox_exports: list[ExportPayload] = []
    saved_paths: list[str] = []

    for coord in coords:
        try:
            gb_payload = await async_build_growbox_export(
                hass,
                coord.entry,
                coord.stored_state,
                run_selection=run_selection,
                include_statistics=include_stats,
                statistics_resolution=stats_resolution,
                # Avoid generating timelapse GIFs on disk for inline-only service responses.
                include_timelapse=include_timelapse and save_to_file,
            )
        except KeyError as err:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="run_not_found",
                translation_placeholders={"run_id": run_selection},
            ) from err
        growbox_exports.append(gb_payload)

        if save_to_file:
            gb_name = entry_display_name(coord.entry)
            runs = gb_payload.get("runs") or []
            label = (
                str(
                    runs[0].get("display_name")
                    or runs[0].get("run_name")
                    or runs[0].get("run_id")
                    or run_selection
                )
                if len(runs) == 1
                else run_selection
            )
            saved = await async_save_export_file(
                hass,
                growbox_name=gb_name,
                run_label=label,
                export_format=fmt,
                payload=gb_payload,
            )
            saved_paths.append(saved)
            if include_timelapse:
                # Notify journal subscribers so cached active timelapse paths invalidate immediately.
                coord.async_notify_journal_updated()

    response: dict[str, Any] = {
        "format": fmt,
        "run_selection": run_selection,
        "growboxes": growbox_exports,
    }
    if fmt == EXPORT_FORMAT_MARKDOWN:
        response["content"] = format_export_markdown(growbox_exports)
    if save_to_file:
        response["saved_paths"] = saved_paths
    return response


async def _handle_reset_carbon_filter_wear(hass: HomeAssistant, call: ServiceCall) -> None:
    for coord in _resolve_target_coordinators(hass, call):
        await coord.async_reset_carbon_filter_wear()


async def _handle_set_phase_plan(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    reset_to_defaults = bool(call.data.get(ATTR_RESET_TO_DEFAULTS, False))
    phase_days = {
        phase.value: int(call.data[phase.value])
        for phase in PLAN_PHASES
        if phase.value in call.data
    }
    plans: list[dict[str, Any]] = []
    for coord in _resolve_target_coordinators(hass, call):
        resolved = await coord.async_set_phase_plan(
            phase_days=phase_days,
            reset_to_defaults=reset_to_defaults,
        )
        plans.append({"growbox": entry_display_name(coord.entry), "phase_plan": resolved})
    response: dict[str, Any] = {"plans": plans}
    if len(plans) == 1:
        response["plan"] = plans[0]
    return response
