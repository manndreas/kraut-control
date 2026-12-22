"""Service actions for KrautControl run lifecycle and dashboard export."""

from __future__ import annotations

from functools import partial
from typing import Any, Final, cast

import probatio as vol
from homeassistant.core import (
    HomeAssistant,
    ServiceCall,
    ServiceResponse,
    SupportsResponse,
    callback,
)
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import VolDictType

from ..advisors.ai import (
    AI_CAMERA_SCOPE_PRIMARY,
    AI_CAMERA_SCOPES,
    AI_UPLOAD_MAX_PHOTOS,
    ALL_AI_SECTIONS,
)
from ..cameras import resolve_configured_cameras
from ..const import (
    CONF_AI_TASK_ENTITY,
    CONF_BREEDER,
    CONF_CULTIVAR,
    CONF_DRY_YIELD_GRAMS,
    CONF_EXPECTED_HARVEST_DAY,
    CONF_GENETICS_TYPE,
    CONF_HARVEST_READY_MARKED,
    CONF_HARVEST_SLOT_PREFERENCE,
    CONF_NEXT_PHASE,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_PLANT_COUNT,
    CONF_RUN_NAME,
    CONF_RUN_NOTES,
    CONF_SAVE_EXPORT,
    CONF_SUBSTRATE_NOTE,
    DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
    DOMAIN,
    EXPORT_FORMAT_JSON,
    EXPORT_FORMAT_MARKDOWN,
    EXPORT_FORMATS,
    HARVEST_SLOT_PREFERENCES,
    JOURNAL_CATEGORIES,
    JOURNAL_CATEGORY_NOTE,
    MAX_EXPECTED_HARVEST_DAY,
    MAX_LIGHTS_ON_SHIFT_STEP_MINUTES,
    MIN_EXPECTED_HARVEST_DAY,
    MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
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
    STATISTICS_RESOLUTION_DAY,
    STATISTICS_RESOLUTIONS,
)
from ..engine import PLAN_PHASES, GeneticsType, GrowthPhase, OperatingMode
from ..frontend import build_dashboard_config, export_dashboard_yaml
from ..identifiers import entry_display_name
from ..runs.export import (
    RUN_SELECTION_LATEST,
    async_build_growbox_export,
    async_save_export_file,
    format_export_markdown,
)
from ..runs.export_schema import ExportPayload, ExportStatisticsResolution
from ..runs.journal import journal_entry_to_dict
from ..runs.lifecycle import UNSET
from .ai import (
    ATTR_CAMERA_SCOPE,
    ATTR_FROZEN_CONTEXT,
    ATTR_HISTORY,
    ATTR_REFRESH_CONTEXT,
    _handle_analyze_growbox,
)
from .targeting import (
    _resolve_target_coordinators,
    _strict_float,
    _strict_int,
)

ATTR_INITIAL_PHASE: Final = "initial_phase"
ATTR_PHASE_DAY: Final = CONF_PHASE_DAY
ATTR_NEXT_PHASE: Final = CONF_NEXT_PHASE
ATTR_FORMAT: Final = "format"
ATTR_RUN_NAME: Final = CONF_RUN_NAME
ATTR_OPERATING_MODE: Final = CONF_OPERATING_MODE
ATTR_NOTES: Final = CONF_RUN_NOTES
ATTR_SAVE_EXPORT: Final = CONF_SAVE_EXPORT
ATTR_RUN_SELECTION: Final = "run_selection"
ATTR_INCLUDE_STATISTICS: Final = "include_statistics"
ATTR_STATISTICS_RESOLUTION: Final = "statistics_resolution"
ATTR_INCLUDE_TIMELAPSE: Final = "include_timelapse"
ATTR_SAVE_TO_FILE: Final = "save_to_file"
ATTR_ALLOW_DARK: Final = "allow_dark"
ATTR_CAMERA_ENTITY_ID: Final = "camera_entity_id"
ATTR_AI_TASK_ENTITY: Final = CONF_AI_TASK_ENTITY
ATTR_FOCUS: Final = "focus"
ATTR_INCLUDE_CAMERA: Final = "include_camera"
ATTR_INCLUDE_SECTIONS: Final = "include_sections"
ATTR_ATTACHMENTS: Final = "attachments"
ATTR_ACTUATOR_ENTITY_ID: Final = "actuator_entity_id"
ATTR_EXCLUDED: Final = "excluded"
ATTR_DURATION_MINUTES: Final = "duration_minutes"
ATTR_EXTEND: Final = "extend"
ATTR_JOURNAL_TEXT: Final = "text"
ATTR_JOURNAL_BODY: Final = "body"
ATTR_JOURNAL_CATEGORY: Final = "category"
ATTR_TRICHOME_CLEAR_PCT: Final = "trichome_clear_pct"
ATTR_TRICHOME_CLOUDY_PCT: Final = "trichome_cloudy_pct"
ATTR_TRICHOME_AMBER_PCT: Final = "trichome_amber_pct"
ATTR_ATTACH_SNAPSHOT: Final = "attach_snapshot"
ATTR_USE_LATEST_SNAPSHOT: Final = "use_latest_snapshot"
ATTR_TIMESTAMP: Final = "timestamp"
ATTR_RUN_ID: Final = "run_id"
ATTR_CURING_CONTAINER_IDS: Final = "curing_container_ids"
ATTR_ENTRY_ID: Final = "entry_id"
ATTR_SNAPSHOT_PATH: Final = "snapshot_path"
ATTR_SNAPSHOT_PATHS: Final = "snapshot_paths"
ATTR_FILE_PATH: Final = "file_path"
ATTR_NOTE: Final = "note"
ATTR_STARRED: Final = "starred"
ATTR_EXCLUDE_FROM_TIMELAPSE: Final = "exclude_from_timelapse"
ATTR_GENETICS_TYPE: Final = CONF_GENETICS_TYPE
ATTR_CULTIVAR: Final = CONF_CULTIVAR
ATTR_BREEDER: Final = CONF_BREEDER
ATTR_PLANT_COUNT: Final = CONF_PLANT_COUNT
ATTR_SUBSTRATE_NOTE: Final = CONF_SUBSTRATE_NOTE
ATTR_DRY_YIELD_GRAMS: Final = CONF_DRY_YIELD_GRAMS
ATTR_EXPECTED_HARVEST_DAY: Final = CONF_EXPECTED_HARVEST_DAY
ATTR_HARVEST_SLOT_PREFERENCE: Final = CONF_HARVEST_SLOT_PREFERENCE
ATTR_HARVEST_READY_MARKED: Final = CONF_HARVEST_READY_MARKED
ATTR_KEEP_PHASE_PLAN: Final = "keep_phase_plan"
ATTR_TARGET_TIME: Final = "target_time"
ATTR_MAX_MINUTES_PER_DAY: Final = "max_minutes_per_day"
ATTR_CANCEL: Final = "cancel"
ATTR_RESET_TO_DEFAULTS: Final = "reset_to_defaults"


_AI_ATTACHMENT_SCHEMA: Final = vol.Schema(
    {
        vol.Required("media_content_id"): cv.string,
        vol.Optional("media_content_type", default="image/jpeg"): cv.string,
    },
    extra=vol.ALLOW_EXTRA,
)

_AI_HISTORY_ITEM_SCHEMA: Final = vol.Schema(
    {
        vol.Required("role"): vol.In(["user", "assistant"]),
        vol.Required("content"): cv.string,
    },
    extra=vol.ALLOW_EXTRA,
)

_ANALYZE_GROWBOX_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(ATTR_AI_TASK_ENTITY): cv.entity_domain("ai_task"),
    vol.Optional(ATTR_FOCUS): cv.string,
    # Omit voluptuous default so follow-up turns can distinguish omitted vs explicit include_camera.
    vol.Optional(ATTR_INCLUDE_CAMERA): cv.boolean,
    vol.Optional(ATTR_CAMERA_SCOPE, default=AI_CAMERA_SCOPE_PRIMARY): vol.In(
        list(AI_CAMERA_SCOPES)
    ),
    vol.Optional(ATTR_INCLUDE_STATISTICS, default=True): cv.boolean,
    vol.Optional(ATTR_INCLUDE_SECTIONS): vol.All(
        cv.ensure_list,
        [vol.In(list(ALL_AI_SECTIONS))],
    ),
    vol.Optional(ATTR_ATTACHMENTS): vol.All(
        cv.ensure_list,
        vol.Length(max=AI_UPLOAD_MAX_PHOTOS),
        [_AI_ATTACHMENT_SCHEMA],
    ),
    vol.Optional(ATTR_HISTORY): vol.All(
        cv.ensure_list,
        [_AI_HISTORY_ITEM_SCHEMA],
    ),
    vol.Optional(ATTR_FROZEN_CONTEXT): cv.string,
    vol.Optional(ATTR_REFRESH_CONTEXT, default=False): cv.boolean,
}
ANALYZE_GROWBOX_SCHEMA: Final = vol.Schema(_ANALYZE_GROWBOX_FIELDS)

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

_CAPTURE_SNAPSHOT_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(ATTR_ALLOW_DARK, default=False): cv.boolean,
    vol.Optional(ATTR_CAMERA_ENTITY_ID): cv.entity_id,
}
CAPTURE_SNAPSHOT_SCHEMA: Final = vol.Schema(_CAPTURE_SNAPSHOT_FIELDS)

_UPDATE_SNAPSHOT_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Required(ATTR_FILE_PATH): cv.string,
    vol.Optional(ATTR_RUN_ID): cv.string,
    vol.Optional(ATTR_NOTE): vol.Any(None, cv.string),
    vol.Optional(ATTR_STARRED): cv.boolean,
    vol.Optional(ATTR_EXCLUDE_FROM_TIMELAPSE): cv.boolean,
}
UPDATE_SNAPSHOT_SCHEMA: Final = vol.Schema(_UPDATE_SNAPSHOT_FIELDS)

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

_ADD_JOURNAL_ENTRY_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Required(ATTR_JOURNAL_TEXT): cv.string,
    vol.Optional(ATTR_JOURNAL_BODY): cv.string,
    vol.Optional(ATTR_JOURNAL_CATEGORY, default=JOURNAL_CATEGORY_NOTE): vol.In(
        list(JOURNAL_CATEGORIES)
    ),
    vol.Optional(ATTR_TRICHOME_CLEAR_PCT): vol.All(_strict_int, vol.Range(min=0, max=100)),
    vol.Optional(ATTR_TRICHOME_CLOUDY_PCT): vol.All(_strict_int, vol.Range(min=0, max=100)),
    vol.Optional(ATTR_TRICHOME_AMBER_PCT): vol.All(_strict_int, vol.Range(min=0, max=100)),
    vol.Optional(ATTR_ATTACH_SNAPSHOT, default=False): cv.boolean,
    vol.Optional(ATTR_USE_LATEST_SNAPSHOT, default=False): cv.boolean,
    vol.Optional(ATTR_SNAPSHOT_PATH): vol.Any(None, cv.string),
    vol.Optional(ATTR_SNAPSHOT_PATHS): vol.All(cv.ensure_list, [cv.string]),
    vol.Optional(ATTR_CAMERA_ENTITY_ID): cv.entity_id,
    vol.Optional(ATTR_TIMESTAMP): cv.string,
    vol.Optional(ATTR_RUN_ID): cv.string,
    vol.Optional(ATTR_CURING_CONTAINER_IDS): vol.All(cv.ensure_list, [cv.string]),
}
ADD_JOURNAL_ENTRY_SCHEMA: Final = vol.Schema(_ADD_JOURNAL_ENTRY_FIELDS)

_UPDATE_JOURNAL_ENTRY_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Required(ATTR_ENTRY_ID): cv.string,
    vol.Optional(ATTR_RUN_ID): cv.string,
    vol.Optional(ATTR_JOURNAL_TEXT): cv.string,
    vol.Optional(ATTR_JOURNAL_BODY): vol.Any(None, cv.string),
    vol.Optional(ATTR_JOURNAL_CATEGORY): vol.In(list(JOURNAL_CATEGORIES)),
    vol.Optional(ATTR_TRICHOME_CLEAR_PCT): vol.Any(
        None, vol.All(_strict_int, vol.Range(min=0, max=100))
    ),
    vol.Optional(ATTR_TRICHOME_CLOUDY_PCT): vol.Any(
        None, vol.All(_strict_int, vol.Range(min=0, max=100))
    ),
    vol.Optional(ATTR_TRICHOME_AMBER_PCT): vol.Any(
        None, vol.All(_strict_int, vol.Range(min=0, max=100))
    ),
    vol.Optional(ATTR_TIMESTAMP): cv.string,
    vol.Optional(ATTR_SNAPSHOT_PATH): vol.Any(None, cv.string),
    vol.Optional(ATTR_SNAPSHOT_PATHS): vol.Any(None, vol.All(cv.ensure_list, [cv.string])),
}
UPDATE_JOURNAL_ENTRY_SCHEMA: Final = vol.Schema(_UPDATE_JOURNAL_ENTRY_FIELDS)

_DELETE_JOURNAL_ENTRY_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Required(ATTR_ENTRY_ID): cv.string,
    vol.Optional(ATTR_RUN_ID): cv.string,
}
DELETE_JOURNAL_ENTRY_SCHEMA: Final = vol.Schema(_DELETE_JOURNAL_ENTRY_FIELDS)

_DELETE_SNAPSHOT_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Required(ATTR_FILE_PATH): cv.string,
    vol.Optional(ATTR_RUN_ID): cv.string,
}
DELETE_SNAPSHOT_SCHEMA: Final = vol.Schema(_DELETE_SNAPSHOT_FIELDS)

RESET_CARBON_FILTER_WEAR_SCHEMA: Final = vol.Schema({**cv.TARGET_SERVICE_FIELDS})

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
    config: dict[str, Any] = build_dashboard_config(hass)
    if fmt == "json":
        return {"format": "json", "dashboard": config}
    return {
        "format": "yaml",
        "yaml": export_dashboard_yaml(hass),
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
                # Notify journal subscribers so cached active_timelapse_exists invalidates immediately.
                coord.async_notify_journal_updated()

    response: dict[str, Any] = {
        "format": fmt,
        "run_selection": run_selection,
        "growboxes": growbox_exports,
    }
    if fmt == EXPORT_FORMAT_MARKDOWN:
        md = format_export_markdown(growbox_exports)
        response["markdown"] = md
        response["content"] = md
    if save_to_file:
        response["saved_paths"] = saved_paths
    return response


async def _handle_capture_snapshot(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    allow_dark = bool(call.data.get(ATTR_ALLOW_DARK, False))
    raw_cam = call.data.get(ATTR_CAMERA_ENTITY_ID)
    camera_entity_id = str(raw_cam).strip() if raw_cam is not None else None
    captured: list[dict[str, Any]] = []
    for coord in _resolve_target_coordinators(hass, call):
        gb_name = entry_display_name(coord.entry)
        if not resolve_configured_cameras(coord.entry.options):
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="no_camera_configured",
                translation_placeholders={"growbox": gb_name},
            )
        try:
            rec = await coord.async_capture_snapshot(
                allow_dark=allow_dark,
                camera_entity_id=camera_entity_id,
            )
        except PermissionError as err:
            err_key = str(err)
            translation_key = (
                err_key
                if err_key
                in ("dark_period_flowering_snapshot_blocked", "dark_period_snapshot_blocked")
                else "dark_period_snapshot_blocked"
            )
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key=translation_key,
                translation_placeholders={"growbox": gb_name},
            ) from err
        if rec is None:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="snapshot_capture_failed",
                translation_placeholders={"growbox": gb_name},
            )
        captured.append(
            {
                "growbox": gb_name,
                "run_id": coord.stored_state.current_run_id,
                "file_path": rec.file_path,
                "captured_at": rec.captured_at.isoformat(),
                "run_day": rec.run_day,
                "phase": rec.phase,
                "phase_day": rec.phase_day,
                "camera_id": rec.camera_id,
                "camera_label": rec.camera_label,
            }
        )
    response: dict[str, Any] = {"snapshots": captured}
    return response


async def _handle_update_snapshot(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    file_path = str(call.data[ATTR_FILE_PATH]).strip()
    raw_run_id = call.data.get(ATTR_RUN_ID)
    run_id = str(raw_run_id) if raw_run_id is not None else None
    note = call.data[ATTR_NOTE] if ATTR_NOTE in call.data else UNSET
    starred = call.data[ATTR_STARRED] if ATTR_STARRED in call.data else UNSET
    exclude_from_timelapse = (
        call.data[ATTR_EXCLUDE_FROM_TIMELAPSE]
        if ATTR_EXCLUDE_FROM_TIMELAPSE in call.data
        else UNSET
    )
    updated: list[dict[str, Any]] = []
    for coord in _resolve_target_coordinators(hass, call):
        result = await coord.async_update_snapshot(
            file_path=file_path,
            run_id=run_id,
            note=note,
            starred=starred,
            exclude_from_timelapse=exclude_from_timelapse,
        )
        updated.append(result)
    response: dict[str, Any] = {"snapshots": updated}
    if len(updated) == 1:
        response["snapshot"] = updated[0]
    return response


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


async def _handle_add_journal_entry(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    text = str(call.data[ATTR_JOURNAL_TEXT])
    raw_body = call.data.get(ATTR_JOURNAL_BODY)
    body = str(raw_body) if raw_body is not None else None
    category = str(call.data.get(ATTR_JOURNAL_CATEGORY, JOURNAL_CATEGORY_NOTE))
    raw_clear = call.data.get(ATTR_TRICHOME_CLEAR_PCT)
    raw_cloudy = call.data.get(ATTR_TRICHOME_CLOUDY_PCT)
    raw_amber = call.data.get(ATTR_TRICHOME_AMBER_PCT)
    trichome_clear = int(raw_clear) if raw_clear is not None else None
    trichome_cloudy = int(raw_cloudy) if raw_cloudy is not None else None
    trichome_amber = int(raw_amber) if raw_amber is not None else None
    attach_snapshot = bool(call.data.get(ATTR_ATTACH_SNAPSHOT, False))
    use_latest_snapshot = bool(call.data.get(ATTR_USE_LATEST_SNAPSHOT, False))
    raw_snap_path = call.data.get(ATTR_SNAPSHOT_PATH)
    snapshot_path = str(raw_snap_path) if raw_snap_path is not None else None
    raw_snap_paths = call.data.get(ATTR_SNAPSHOT_PATHS)
    snapshot_paths = [str(p) for p in raw_snap_paths] if isinstance(raw_snap_paths, list) else None
    raw_cam = call.data.get(ATTR_CAMERA_ENTITY_ID)
    camera_entity_id = str(raw_cam).strip() if raw_cam is not None else None
    raw_ts = call.data.get(ATTR_TIMESTAMP)
    timestamp = str(raw_ts) if raw_ts is not None else None
    raw_run_id = call.data.get(ATTR_RUN_ID)
    run_id = str(raw_run_id) if raw_run_id is not None else None
    raw_cids = call.data.get(ATTR_CURING_CONTAINER_IDS)
    curing_container_ids = [str(cid) for cid in raw_cids] if isinstance(raw_cids, list) else None

    created: list[dict[str, Any]] = []
    for coord in _resolve_target_coordinators(hass, call):
        gb_name = entry_display_name(coord.entry)
        entry, snap_status, resolved_run_id = await coord.async_add_journal_entry(
            text=text,
            body=body,
            category=category,
            trichome_clear_pct=trichome_clear,
            trichome_cloudy_pct=trichome_cloudy,
            trichome_amber_pct=trichome_amber,
            attach_snapshot=attach_snapshot,
            use_latest_snapshot=use_latest_snapshot,
            snapshot_path=snapshot_path,
            snapshot_paths=snapshot_paths,
            camera_entity_id=camera_entity_id,
            timestamp=timestamp,
            run_id=run_id,
            curing_container_ids=curing_container_ids,
        )
        created.append(
            {
                "growbox": gb_name,
                "run_id": resolved_run_id,
                **journal_entry_to_dict(entry),
                "snapshot_status": snap_status,
            }
        )
    response: dict[str, Any] = {"entries": created}
    if len(created) == 1:
        response["entry"] = created[0]
    return response


async def _handle_update_journal_entry(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    entry_id = str(call.data[ATTR_ENTRY_ID]).strip()
    raw_run_id = call.data.get(ATTR_RUN_ID)
    run_id = str(raw_run_id) if raw_run_id is not None else None
    # UNSET preserves existing fields; explicit None on snapshot_path(s) clears the attachment(s).
    text = call.data[ATTR_JOURNAL_TEXT] if ATTR_JOURNAL_TEXT in call.data else UNSET
    body = call.data[ATTR_JOURNAL_BODY] if ATTR_JOURNAL_BODY in call.data else UNSET
    category = call.data[ATTR_JOURNAL_CATEGORY] if ATTR_JOURNAL_CATEGORY in call.data else UNSET
    trichome_clear = (
        call.data[ATTR_TRICHOME_CLEAR_PCT] if ATTR_TRICHOME_CLEAR_PCT in call.data else UNSET
    )
    trichome_cloudy = (
        call.data[ATTR_TRICHOME_CLOUDY_PCT] if ATTR_TRICHOME_CLOUDY_PCT in call.data else UNSET
    )
    trichome_amber = (
        call.data[ATTR_TRICHOME_AMBER_PCT] if ATTR_TRICHOME_AMBER_PCT in call.data else UNSET
    )
    timestamp = call.data[ATTR_TIMESTAMP] if ATTR_TIMESTAMP in call.data else UNSET
    snapshot_path = call.data[ATTR_SNAPSHOT_PATH] if ATTR_SNAPSHOT_PATH in call.data else UNSET
    snapshot_paths = call.data[ATTR_SNAPSHOT_PATHS] if ATTR_SNAPSHOT_PATHS in call.data else UNSET

    updated: list[dict[str, Any]] = []
    for coord in _resolve_target_coordinators(hass, call):
        gb_name = entry_display_name(coord.entry)
        entry, resolved_run_id = await coord.async_update_journal_entry(
            entry_id=entry_id,
            text=text,
            body=body,
            category=category,
            trichome_clear_pct=trichome_clear,
            trichome_cloudy_pct=trichome_cloudy,
            trichome_amber_pct=trichome_amber,
            timestamp=timestamp,
            snapshot_path=snapshot_path,
            snapshot_paths=snapshot_paths,
            run_id=run_id,
        )
        updated.append(
            {
                "growbox": gb_name,
                "run_id": resolved_run_id,
                **journal_entry_to_dict(entry),
            }
        )
    response: dict[str, Any] = {"entries": updated}
    if len(updated) == 1:
        response["entry"] = updated[0]
    return response


async def _handle_delete_journal_entry(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    entry_id = str(call.data[ATTR_ENTRY_ID]).strip()
    raw_run_id = call.data.get(ATTR_RUN_ID)
    run_id = str(raw_run_id) if raw_run_id is not None else None

    deleted: list[dict[str, Any]] = []
    for coord in _resolve_target_coordinators(hass, call):
        gb_name = entry_display_name(coord.entry)
        resolved_run_id = await coord.async_delete_journal_entry(
            entry_id=entry_id,
            run_id=run_id,
        )
        deleted.append(
            {
                "growbox": gb_name,
                "run_id": resolved_run_id,
                "entry_id": entry_id,
            }
        )
    response: dict[str, Any] = {"deleted": deleted}
    return response


async def _handle_delete_snapshot(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    file_path = str(call.data[ATTR_FILE_PATH]).strip()
    raw_run_id = call.data.get(ATTR_RUN_ID)
    run_id = str(raw_run_id) if raw_run_id is not None else None

    deleted: list[dict[str, Any]] = []
    for coord in _resolve_target_coordinators(hass, call):
        result = await coord.async_delete_snapshot(file_path=file_path, run_id=run_id)
        deleted.append(result)
    response: dict[str, Any] = {"deleted": deleted}
    if len(deleted) == 1:
        response["snapshot"] = deleted[0]
    return response


async def _handle_reset_carbon_filter_wear(hass: HomeAssistant, call: ServiceCall) -> None:
    for coord in _resolve_target_coordinators(hass, call):
        await coord.async_reset_carbon_filter_wear()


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


@callback
def async_setup_services(hass: HomeAssistant) -> None:
    """Register domain-level KrautControl service actions idempotently."""
    if hass.services.has_service(DOMAIN, SERVICE_START_NEW_RUN):
        return

    hass.services.async_register(
        DOMAIN,
        SERVICE_START_NEW_RUN,
        partial(_handle_start_new_run, hass),
        schema=START_NEW_RUN_SCHEMA,
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_SET_PHASE_DAY,
        partial(_handle_set_phase_day, hass),
        schema=SET_PHASE_DAY_SCHEMA,
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_FINISH_RUN,
        partial(_handle_finish_run, hass),
        schema=FINISH_RUN_SCHEMA,
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_UPDATE_RUN_METADATA,
        partial(_handle_update_run_metadata, hass),
        schema=UPDATE_RUN_METADATA_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_EXPORT_DASHBOARD_CONFIG,
        partial(_handle_export_dashboard, hass),
        schema=EXPORT_DASHBOARD_SCHEMA,
        supports_response=SupportsResponse.ONLY,
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_EXPORT_RUN_DATA,
        partial(_handle_export_run_data, hass),
        schema=EXPORT_RUN_DATA_SCHEMA,
        supports_response=SupportsResponse.ONLY,
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_CAPTURE_SNAPSHOT,
        partial(_handle_capture_snapshot, hass),
        schema=CAPTURE_SNAPSHOT_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_UPDATE_SNAPSHOT,
        partial(_handle_update_snapshot, hass),
        schema=UPDATE_SNAPSHOT_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_DELETE_SNAPSHOT,
        partial(_handle_delete_snapshot, hass),
        schema=DELETE_SNAPSHOT_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_ANALYZE_GROWBOX,
        partial(_handle_analyze_growbox, hass),
        schema=ANALYZE_GROWBOX_SCHEMA,
        supports_response=SupportsResponse.ONLY,
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_SET_ACTUATOR_EXCLUSION,
        partial(_handle_set_actuator_exclusion, hass),
        schema=SET_ACTUATOR_EXCLUSION_SCHEMA,
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_ADD_JOURNAL_ENTRY,
        partial(_handle_add_journal_entry, hass),
        schema=ADD_JOURNAL_ENTRY_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_UPDATE_JOURNAL_ENTRY,
        partial(_handle_update_journal_entry, hass),
        schema=UPDATE_JOURNAL_ENTRY_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_DELETE_JOURNAL_ENTRY,
        partial(_handle_delete_journal_entry, hass),
        schema=DELETE_JOURNAL_ENTRY_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_RESET_CARBON_FILTER_WEAR,
        partial(_handle_reset_carbon_filter_wear, hass),
        schema=RESET_CARBON_FILTER_WEAR_SCHEMA,
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_SHIFT_LIGHTS_ON_TIME,
        partial(_handle_shift_lights_on_time, hass),
        schema=SHIFT_LIGHTS_ON_TIME_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_SET_PHASE_PLAN,
        partial(_handle_set_phase_plan, hass),
        schema=SET_PHASE_PLAN_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
    )
