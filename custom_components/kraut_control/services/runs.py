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
    ATTR_BREEDER,
    ATTR_CULTIVAR,
    ATTR_DRY_YIELD_GRAMS,
    ATTR_EXPECTED_HARVEST_DAY,
    ATTR_FORMAT,
    ATTR_GENETICS_TYPE,
    ATTR_HARVEST_READY_MARKED,
    ATTR_HARVEST_SLOT_PREFERENCE,
    ATTR_INCLUDE_STATISTICS,
    ATTR_INCLUDE_TIMELAPSE,
    ATTR_INITIAL_PHASE,
    ATTR_KEEP_PHASE_PLAN,
    ATTR_LANGUAGE,
    ATTR_NEXT_PHASE,
    ATTR_NOTES,
    ATTR_OPERATING_MODE,
    ATTR_PHASE_DAY,
    ATTR_PLANT_COUNT,
    ATTR_RESET_TO_DEFAULTS,
    ATTR_RUN_ID,
    ATTR_RUN_NAME,
    ATTR_RUN_SELECTION,
    ATTR_SAVE_EXPORT,
    ATTR_SAVE_TO_FILE,
    ATTR_STATISTICS_RESOLUTION,
    ATTR_SUBSTRATE_NOTE,
)
from .targeting import _resolve_target_coordinators, _strict_float, _strict_int

_START_NEW_RUN_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(ATTR_INITIAL_PHASE, default=GrowthPhase.SEEDLING.value): vol.In(
        [p.value for p in GrowthPhase]
    ),
    vol.Optional(ATTR_RUN_NAME): cv.string,
    vol.Optional(ATTR_GENETICS_TYPE): vol.In([g.value for g in GeneticsType]),
    vol.Optional(ATTR_CULTIVAR): cv.string,
    vol.Optional(ATTR_BREEDER): cv.string,
    vol.Optional(ATTR_PLANT_COUNT): vol.All(_strict_int, vol.Range(min=1, max=500)),
    vol.Optional(ATTR_SUBSTRATE_NOTE): cv.string,
    vol.Optional(ATTR_PHASE_DAY, default=1): vol.All(_strict_int, vol.Range(min=1, max=365)),
    vol.Optional(ATTR_OPERATING_MODE): vol.In([m.value for m in OperatingMode]),
    vol.Optional(ATTR_KEEP_PHASE_PLAN, default=False): cv.boolean,
}
START_NEW_RUN_SCHEMA: Final = vol.Schema(_START_NEW_RUN_FIELDS)

_SET_PHASE_DAY_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Required(ATTR_PHASE_DAY): vol.All(_strict_int, vol.Range(min=1, max=365)),
}
SET_PHASE_DAY_SCHEMA: Final = vol.Schema(_SET_PHASE_DAY_FIELDS)

_FINISH_RUN_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(ATTR_NEXT_PHASE, default=GrowthPhase.DRYING.value): vol.In(
        [GrowthPhase.DRYING.value, GrowthPhase.CURING.value]
    ),
    vol.Optional(ATTR_DRY_YIELD_GRAMS): vol.All(_strict_float, vol.Range(min=0.0, max=10000.0)),
    vol.Optional(ATTR_NOTES): cv.string,
    vol.Optional(ATTR_SAVE_EXPORT): cv.boolean,
}
FINISH_RUN_SCHEMA: Final = vol.Schema(_FINISH_RUN_FIELDS)

_UPDATE_RUN_METADATA_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(ATTR_RUN_ID): cv.string,
    vol.Optional(ATTR_RUN_NAME): vol.Any(None, cv.string),
    vol.Optional(ATTR_CULTIVAR): vol.Any(None, cv.string),
    vol.Optional(ATTR_BREEDER): vol.Any(None, cv.string),
    vol.Optional(ATTR_GENETICS_TYPE): vol.In([g.value for g in GeneticsType]),
    vol.Optional(ATTR_PLANT_COUNT): vol.Any(None, vol.All(_strict_int, vol.Range(min=0, max=500))),
    vol.Optional(ATTR_SUBSTRATE_NOTE): vol.Any(None, cv.string),
    vol.Optional(ATTR_DRY_YIELD_GRAMS): vol.Any(
        None, vol.All(_strict_float, vol.Range(min=0.0, max=10000.0))
    ),
    vol.Optional(ATTR_EXPECTED_HARVEST_DAY): vol.Any(
        None,
        0,
        vol.All(
            _strict_int,
            vol.Range(min=MIN_EXPECTED_HARVEST_DAY, max=MAX_EXPECTED_HARVEST_DAY),
        ),
    ),
    vol.Optional(ATTR_HARVEST_SLOT_PREFERENCE): vol.In(list(HARVEST_SLOT_PREFERENCES)),
    vol.Optional(ATTR_HARVEST_READY_MARKED): cv.boolean,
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
    phase = GrowthPhase(str(call.data[ATTR_INITIAL_PHASE]))
    run_name_raw = call.data.get(ATTR_RUN_NAME)
    run_name = str(run_name_raw) if run_name_raw is not None else None
    phase_day = int(call.data.get(ATTR_PHASE_DAY, 1))
    raw_mode = call.data.get(ATTR_OPERATING_MODE)
    op_mode = OperatingMode(str(raw_mode)) if raw_mode is not None else None
    raw_genetics = call.data.get(ATTR_GENETICS_TYPE)
    genetics_type = str(raw_genetics) if raw_genetics is not None else None
    raw_cultivar = call.data.get(ATTR_CULTIVAR)
    cultivar = str(raw_cultivar) if raw_cultivar is not None else None
    raw_breeder = call.data.get(ATTR_BREEDER)
    breeder = str(raw_breeder) if raw_breeder is not None else None
    raw_plants = call.data.get(ATTR_PLANT_COUNT)
    plant_count = int(raw_plants) if raw_plants is not None else None
    raw_sub = call.data.get(ATTR_SUBSTRATE_NOTE)
    substrate_note = str(raw_sub) if raw_sub is not None else None
    keep_phase_plan = bool(call.data.get(ATTR_KEEP_PHASE_PLAN, False))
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
    day = int(call.data[ATTR_PHASE_DAY])
    for coord in _resolve_target_coordinators(hass, call):
        await coord.async_set_phase_day(day)


async def _handle_finish_run(hass: HomeAssistant, call: ServiceCall) -> None:
    next_phase = GrowthPhase(str(call.data[ATTR_NEXT_PHASE]))
    raw_notes = call.data.get(ATTR_NOTES)
    notes = str(raw_notes) if raw_notes is not None else None
    raw_yield = call.data.get(ATTR_DRY_YIELD_GRAMS)
    dry_yield_grams = float(raw_yield) if raw_yield is not None else None
    save_export: bool | None = (
        bool(call.data[ATTR_SAVE_EXPORT]) if ATTR_SAVE_EXPORT in call.data else None
    )
    for coord in _resolve_target_coordinators(hass, call):
        await coord.async_finish_run(
            next_phase=next_phase,
            notes=notes,
            save_export=save_export,
            dry_yield_grams=dry_yield_grams,
        )


async def _handle_update_run_metadata(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    raw_run_id = call.data.get(ATTR_RUN_ID)
    run_id = str(raw_run_id) if raw_run_id is not None else None
    # Distinguish omitted keys (UNSET = keep existing) from explicit None (= clear field).
    run_name = call.data[ATTR_RUN_NAME] if ATTR_RUN_NAME in call.data else UNSET
    cultivar = call.data[ATTR_CULTIVAR] if ATTR_CULTIVAR in call.data else UNSET
    breeder = call.data[ATTR_BREEDER] if ATTR_BREEDER in call.data else UNSET
    genetics_type = call.data[ATTR_GENETICS_TYPE] if ATTR_GENETICS_TYPE in call.data else UNSET
    plant_count = call.data[ATTR_PLANT_COUNT] if ATTR_PLANT_COUNT in call.data else UNSET
    substrate_note = call.data[ATTR_SUBSTRATE_NOTE] if ATTR_SUBSTRATE_NOTE in call.data else UNSET
    dry_yield_grams = (
        call.data[ATTR_DRY_YIELD_GRAMS] if ATTR_DRY_YIELD_GRAMS in call.data else UNSET
    )
    expected_harvest_day = (
        call.data[ATTR_EXPECTED_HARVEST_DAY] if ATTR_EXPECTED_HARVEST_DAY in call.data else UNSET
    )
    harvest_slot_preference = (
        call.data[ATTR_HARVEST_SLOT_PREFERENCE]
        if ATTR_HARVEST_SLOT_PREFERENCE in call.data
        else UNSET
    )
    harvest_ready_marked = (
        call.data[ATTR_HARVEST_READY_MARKED] if ATTR_HARVEST_READY_MARKED in call.data else UNSET
    )
    updated: list[dict[str, Any]] = []
    for coord in _resolve_target_coordinators(hass, call):
        gb_name = entry_display_name(coord.entry)
        target_run_id, meta, g_per_kwh = await coord.async_update_run_metadata(
            run_id=run_id,
            run_name=run_name,
            cultivar=cultivar,
            breeder=breeder,
            genetics_type=genetics_type,
            plant_count=plant_count,
            substrate_note=substrate_note,
            dry_yield_grams=dry_yield_grams,
            expected_harvest_day=expected_harvest_day,
            harvest_slot_preference=harvest_slot_preference,
            harvest_ready_marked=harvest_ready_marked,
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
