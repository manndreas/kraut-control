"""Service actions for KrautControl run lifecycle and dashboard export."""

from __future__ import annotations

from functools import partial
from typing import Any, Final

import probatio as vol
from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import CONF_NAME
from homeassistant.core import (
    HomeAssistant,
    ServiceCall,
    ServiceResponse,
    SupportsResponse,
    callback,
)
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.typing import VolDictType

from .ai_advisor import (
    available_ai_sections,
    build_ai_grow_check_instructions,
    build_live_context_markdown,
    is_ai_max_tokens_error,
    resolve_selected_ai_sections,
)
from .const import (
    AI_SECTION_CAMERA,
    AI_SECTION_ENERGY,
    AI_SECTION_IRRIGATION,
    AI_SECTION_LUNG_ROOM,
    AI_SECTION_STATISTICS,
    AI_UPLOAD_MAX_PHOTOS,
    AI_UPLOAD_MEDIA_SOURCE_PREFIX,
    ALL_AI_SECTIONS,
    CONF_AI_TASK_ENTITY,
    CONF_BREEDER,
    CONF_CULTIVAR,
    CONF_DRY_YIELD_GRAMS,
    CONF_GENETICS_TYPE,
    CONF_NEXT_PHASE,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_PLANT_COUNT,
    CONF_RUN_NAME,
    CONF_RUN_NOTES,
    CONF_SAVE_EXPORT,
    CONF_SUBSTRATE_NOTE,
    CONF_TENT_CAMERA,
    DEFAULT_NAME,
    DOMAIN,
    EXPORT_FORMAT_JSON,
    EXPORT_FORMAT_MARKDOWN,
    EXPORT_FORMATS,
    JOURNAL_CATEGORIES,
    JOURNAL_CATEGORY_NOTE,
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
    SERVICE_START_NEW_RUN,
    SERVICE_UPDATE_JOURNAL_ENTRY,
    SERVICE_UPDATE_RUN_METADATA,
)
from .coordinator import KrautControlCoordinator
from .engine import GeneticsType, GrowthPhase, OperatingMode
from .export import (
    RUN_SELECTION_CURRENT,
    RUN_SELECTION_LATEST,
    async_build_growbox_export,
    async_save_export_file,
    format_export_markdown,
)
from .frontend import build_dashboard_config, export_dashboard_yaml
from .media_source import delete_ephemeral_ai_photo
from .models import KrautControlConfigEntry
from .run_lifecycle import UNSET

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
ATTR_INCLUDE_TIMELAPSE: Final = "include_timelapse"
ATTR_SAVE_TO_FILE: Final = "save_to_file"
ATTR_ALLOW_DARK: Final = "allow_dark"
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
ATTR_JOURNAL_CATEGORY: Final = "category"
ATTR_ATTACH_SNAPSHOT: Final = "attach_snapshot"
ATTR_USE_LATEST_SNAPSHOT: Final = "use_latest_snapshot"
ATTR_TIMESTAMP: Final = "timestamp"
ATTR_RUN_ID: Final = "run_id"
ATTR_CURING_CONTAINER_IDS: Final = "curing_container_ids"
ATTR_ENTRY_ID: Final = "entry_id"
ATTR_SNAPSHOT_PATH: Final = "snapshot_path"
ATTR_FILE_PATH: Final = "file_path"
ATTR_GENETICS_TYPE: Final = CONF_GENETICS_TYPE
ATTR_CULTIVAR: Final = CONF_CULTIVAR
ATTR_BREEDER: Final = CONF_BREEDER
ATTR_PLANT_COUNT: Final = CONF_PLANT_COUNT
ATTR_SUBSTRATE_NOTE: Final = CONF_SUBSTRATE_NOTE
ATTR_DRY_YIELD_GRAMS: Final = CONF_DRY_YIELD_GRAMS


def _strict_int(value: Any) -> int:
    """Coerce non-boolean numeric values to ``int``."""
    if isinstance(value, bool):
        raise vol.Invalid("Boolean value is not a valid integer")
    return int(vol.Coerce(int)(value))


def _strict_float(value: Any) -> float:
    """Coerce non-boolean numeric values to ``float``."""
    if isinstance(value, bool):
        raise vol.Invalid("Boolean value is not a valid number")
    return float(vol.Coerce(float)(value))


_AI_ATTACHMENT_SCHEMA: Final = vol.Schema(
    {
        vol.Required("media_content_id"): cv.string,
        vol.Optional("media_content_type", default="image/jpeg"): cv.string,
    },
    extra=vol.ALLOW_EXTRA,
)

_ANALYZE_GROWBOX_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(ATTR_AI_TASK_ENTITY): cv.entity_domain("ai_task"),
    vol.Optional(ATTR_FOCUS): cv.string,
    vol.Optional(ATTR_INCLUDE_CAMERA, default=True): cv.boolean,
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
    vol.Optional(ATTR_INCLUDE_TIMELAPSE, default=True): cv.boolean,
    vol.Optional(ATTR_SAVE_TO_FILE, default=False): cv.boolean,
}
EXPORT_RUN_DATA_SCHEMA: Final = vol.Schema(_EXPORT_RUN_DATA_FIELDS)

_CAPTURE_SNAPSHOT_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(ATTR_ALLOW_DARK, default=False): cv.boolean,
}
CAPTURE_SNAPSHOT_SCHEMA: Final = vol.Schema(_CAPTURE_SNAPSHOT_FIELDS)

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
    vol.Optional(ATTR_JOURNAL_CATEGORY, default=JOURNAL_CATEGORY_NOTE): vol.In(
        list(JOURNAL_CATEGORIES)
    ),
    vol.Optional(ATTR_ATTACH_SNAPSHOT, default=False): cv.boolean,
    vol.Optional(ATTR_USE_LATEST_SNAPSHOT, default=False): cv.boolean,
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
    vol.Optional(ATTR_JOURNAL_CATEGORY): vol.In(list(JOURNAL_CATEGORIES)),
    vol.Optional(ATTR_TIMESTAMP): cv.string,
    vol.Optional(ATTR_SNAPSHOT_PATH): vol.Any(None, cv.string),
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


def _loaded_coordinators(hass: HomeAssistant) -> dict[str, KrautControlCoordinator]:
    loaded: dict[str, KrautControlCoordinator] = {}
    for entry in hass.config_entries.async_entries(DOMAIN):
        if entry.state is not ConfigEntryState.LOADED:
            continue
        typed: KrautControlConfigEntry = entry
        runtime = getattr(typed, "runtime_data", None)
        if runtime is not None:
            loaded[entry.entry_id] = runtime.coordinator
    return loaded


def _add_device_entries(
    dev: dr.BaseDeviceEntry | None,
    loaded: dict[str, KrautControlCoordinator],
    matched: set[str],
) -> None:
    if dev is not None:
        for entry_id in dev.config_entries:
            if entry_id in loaded:
                matched.add(entry_id)


def _add_area_entries(
    area_id: str,
    dev_reg: dr.DeviceRegistry,
    ent_reg: er.EntityRegistry,
    loaded: dict[str, KrautControlCoordinator],
    matched: set[str],
) -> None:
    for dev in dr.async_entries_for_area(dev_reg, area_id):
        _add_device_entries(dev, loaded, matched)
    for ent in er.async_entries_for_area(ent_reg, area_id):
        if ent.config_entry_id in loaded:
            matched.add(ent.config_entry_id)


def _add_label_entries(
    label_id: str,
    area_reg: ar.AreaRegistry,
    dev_reg: dr.DeviceRegistry,
    ent_reg: er.EntityRegistry,
    loaded: dict[str, KrautControlCoordinator],
    matched: set[str],
) -> None:
    for area in ar.async_entries_for_label(area_reg, label_id):
        _add_area_entries(area.id, dev_reg, ent_reg, loaded, matched)
    for dev in dr.async_entries_for_label(dev_reg, label_id):
        _add_device_entries(dev, loaded, matched)
    for ent in er.async_entries_for_label(ent_reg, label_id):
        if ent.config_entry_id in loaded:
            matched.add(ent.config_entry_id)


def _resolve_target_coordinators(
    hass: HomeAssistant,
    call: ServiceCall,
) -> list[KrautControlCoordinator]:
    """Resolve targeted growbox coordinators from HA service target fields."""
    loaded = _loaded_coordinators(hass)
    matched_entry_ids: set[str] = set()
    area_reg = ar.async_get(hass)
    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)

    for dev_id in _as_str_list(call.data.get("device_id")):
        _add_device_entries(dev_reg.async_get(dev_id), loaded, matched_entry_ids)

    for ent_id in _as_str_list(call.data.get("entity_id")):
        ent = ent_reg.async_get(ent_id)
        if ent is not None and ent.config_entry_id in loaded:
            matched_entry_ids.add(ent.config_entry_id)

    for area_id in _as_str_list(call.data.get("area_id")):
        _add_area_entries(area_id, dev_reg, ent_reg, loaded, matched_entry_ids)

    for floor_id in _as_str_list(call.data.get("floor_id")):
        for area in ar.async_entries_for_floor(area_reg, floor_id):
            _add_area_entries(area.id, dev_reg, ent_reg, loaded, matched_entry_ids)

    for label_id in _as_str_list(call.data.get("label_id")):
        _add_label_entries(label_id, area_reg, dev_reg, ent_reg, loaded, matched_entry_ids)

    if not matched_entry_ids:
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="no_target_growbox_found",
        )

    return [loaded[eid] for eid in sorted(matched_entry_ids)]


def _as_str_list(raw: Any) -> list[str]:
    if isinstance(raw, str):
        return [raw]
    return [str(item) for item in (raw or ())]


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
    updated: list[dict[str, Any]] = []
    for coord in _resolve_target_coordinators(hass, call):
        gb_name = str(coord.entry.data.get(CONF_NAME, coord.entry.title or DEFAULT_NAME))
        target_run_id, meta, g_per_kwh = await coord.async_update_run_metadata(
            run_id=run_id,
            run_name=run_name,
            cultivar=cultivar,
            breeder=breeder,
            genetics_type=genetics_type,
            plant_count=plant_count,
            substrate_note=substrate_note,
            dry_yield_grams=dry_yield_grams,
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
    include_timelapse = bool(call.data.get(ATTR_INCLUDE_TIMELAPSE, True))
    save_to_file = bool(call.data.get(ATTR_SAVE_TO_FILE, False))

    coords = _resolve_target_coordinators(hass, call)
    growbox_exports: list[dict[str, Any]] = []
    saved_paths: list[str] = []

    for coord in coords:
        try:
            gb_payload = await async_build_growbox_export(
                hass,
                coord.entry,
                coord.stored_state,
                run_selection=run_selection,
                include_statistics=include_stats,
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
            gb_name = str(coord.entry.data.get(CONF_NAME, coord.entry.title or DEFAULT_NAME))
            runs = gb_payload.get("runs") or []
            label = (
                str(runs[0].get("run_name") or runs[0].get("run_id") or run_selection)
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
    captured: list[dict[str, Any]] = []
    for coord in _resolve_target_coordinators(hass, call):
        gb_name = str(coord.entry.data.get(CONF_NAME, coord.entry.title or DEFAULT_NAME))
        if not coord.entry.options.get(CONF_TENT_CAMERA):
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="no_camera_configured",
                translation_placeholders={"growbox": gb_name},
            )
        try:
            rec = await coord.async_capture_snapshot(allow_dark=allow_dark)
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
            }
        )
    response: dict[str, Any] = {"snapshots": captured}
    return response


async def _async_build_ai_statistics_markdown(
    hass: HomeAssistant,
    coord: KrautControlCoordinator,
    selected: list[str],
) -> str:
    if AI_SECTION_STATISTICS not in selected:
        return ""
    gb_payload = await async_build_growbox_export(
        hass,
        coord.entry,
        coord.stored_state,
        run_selection=RUN_SELECTION_CURRENT,
        include_statistics=True,
        include_timelapse=False,
    )
    # Keep section opt-outs airtight: hardware, journal, snapshots, notes, energy,
    # lung room, and irrigation are only sent when explicitly enabled via their sections.
    gb_payload.pop("setup_advisor", None)
    for run_item in gb_payload.get("runs") or ():
        if isinstance(run_item, dict):
            run_item.pop("journal", None)
            run_item.pop("snapshots", None)
            run_item.pop("timelapse_path", None)
            run_item.pop("notes", None)
            stats = run_item.get("statistics")
            if AI_SECTION_ENERGY not in selected:
                run_item.pop("total_energy_kwh", None)
                run_item.pop("estimated_cost", None)
                run_item.pop("drying_energy_kwh", None)
                run_item.pop("yield_grams_per_kwh", None)
                if isinstance(stats, dict):
                    stats.pop("run_energy", None)
            if isinstance(stats, dict):
                if AI_SECTION_LUNG_ROOM not in selected:
                    stats.pop("lung_room_temperature", None)
                    stats.pop("lung_room_humidity", None)
                if AI_SECTION_IRRIGATION not in selected:
                    for key in [k for k in stats if k.startswith("soil_moisture_")]:
                        stats.pop(key, None)
    return format_export_markdown([gb_payload])


def _resolve_ai_attachments(
    coord: KrautControlCoordinator,
    *,
    gb_name: str,
    want_camera: bool,
    user_attachments: list[dict[str, str]],
) -> tuple[list[dict[str, str]], bool, str | None]:
    # Fail-closed dark-period camera guard: require BOTH live photoperiod clock and last tick
    # lights-on (plus non-standby/non-shutoff) so a dark transition never triggers camera IR.
    cam_raw = coord.entry.options.get(CONF_TENT_CAMERA)
    cam_entity = (
        cam_raw.strip()
        if isinstance(cam_raw, str) and cam_raw.strip().startswith("camera.")
        else None
    )
    is_lights_on = (
        coord.stored_state.operating_mode is not OperatingMode.STANDBY
        and not coord.stored_state.counters.thermal_shutoff_latched
        and coord.is_currently_lights_on()
        and bool(coord.data is not None and coord.data.result.is_lights_on)
    )
    # Block caller-supplied camera media-source URIs during dark periods to prevent bypass.
    if not is_lights_on and any(
        att["media_content_id"].lower().startswith("media-source://camera/")
        for att in user_attachments
    ):
        targets = coord.build_effective_targets()
        err_key = (
            "dark_period_flowering_snapshot_blocked"
            if targets.dark_period_light_leak_guard
            else "dark_period_snapshot_blocked"
        )
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key=err_key,
            translation_placeholders={"growbox": gb_name},
        )
    camera_attached = False
    camera_skipped_reason: str | None = None
    attachments: list[dict[str, str]] = []
    if not want_camera:
        camera_skipped_reason = "disabled"
    elif cam_entity is None:
        camera_skipped_reason = "no_camera"
    elif not is_lights_on:
        camera_skipped_reason = "dark_period_guard"
    else:
        camera_attached = True
        attachments.append(
            {
                "media_content_id": f"media-source://camera/{cam_entity}",
                "media_content_type": "image/jpeg",
            }
        )
    # User-uploaded photos are always independent of the tent camera dark-period guard.
    attachments.extend(user_attachments)
    return attachments, camera_attached, camera_skipped_reason


async def _handle_analyze_growbox(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    override_ai = call.data.get(ATTR_AI_TASK_ENTITY)
    raw_focus = call.data.get(ATTR_FOCUS)
    focus = str(raw_focus).strip() if isinstance(raw_focus, str) else ""
    include_camera = bool(call.data.get(ATTR_INCLUDE_CAMERA, True))
    include_stats = bool(call.data.get(ATTR_INCLUDE_STATISTICS, True))
    raw_sections: list[str] | None = call.data.get(ATTR_INCLUDE_SECTIONS)
    raw_user_attachments: list[dict[str, Any]] = list(call.data.get(ATTR_ATTACHMENTS) or ())
    user_attachments: list[dict[str, str]] = [
        {
            "media_content_id": str(item["media_content_id"]).strip(),
            "media_content_type": str(item.get("media_content_type") or "image/jpeg").strip(),
        }
        for item in raw_user_attachments
        if str(item.get("media_content_id") or "").strip()
    ]
    ephemeral_ids = [
        item["media_content_id"]
        for item in user_attachments
        if item["media_content_id"].startswith(AI_UPLOAD_MEDIA_SOURCE_PREFIX)
    ]

    # Wrap even early validation so ephemeral uploaded photos are always deleted on exit.
    try:
        if not hass.services.has_service("ai_task", "generate_data"):
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="ai_task_unavailable",
            )

        coords = _resolve_target_coordinators(hass, call)
        results: list[dict[str, Any]] = []

        for coord in coords:
            gb_name = str(coord.entry.data.get(CONF_NAME, coord.entry.title or DEFAULT_NAME))
            ai_entity = (
                str(override_ai).strip()
                if isinstance(override_ai, str) and override_ai.strip()
                else str(coord.entry.options.get(CONF_AI_TASK_ENTITY) or "").strip()
            )
            if not ai_entity:
                raise ServiceValidationError(
                    translation_domain=DOMAIN,
                    translation_key="no_ai_task_configured",
                    translation_placeholders={"growbox": gb_name},
                )
            if not ai_entity.startswith("ai_task."):
                raise ServiceValidationError(
                    translation_domain=DOMAIN,
                    translation_key="invalid_ai_task_entity",
                    translation_placeholders={"ai_entity": ai_entity},
                )

            available = available_ai_sections(coord.entry)
            selected = resolve_selected_ai_sections(
                include_sections=raw_sections,
                include_statistics=include_stats,
                include_camera=include_camera,
                available=available,
            )

            live_context_md = build_live_context_markdown(
                hass,
                coord,
                selected_sections=selected,
            )
            statistics_md = await _async_build_ai_statistics_markdown(hass, coord, selected)
            # Check raw_sections (not selected) so _resolve_ai_attachments can distinguish
            # "no_camera" from "disabled" when the user requested camera but none is configured.
            want_camera = (
                (AI_SECTION_CAMERA in raw_sections) if raw_sections is not None else include_camera
            )
            attachments, camera_attached, camera_skipped_reason = _resolve_ai_attachments(
                coord,
                gb_name=gb_name,
                want_camera=want_camera,
                user_attachments=user_attachments,
            )

            instructions = build_ai_grow_check_instructions(
                language=hass.config.language,
                focus=focus,
                live_context_md=live_context_md,
                statistics_md=statistics_md,
                camera_attached=camera_attached,
                user_photo_count=len(user_attachments),
            )
            svc_data: dict[str, Any] = {
                "entity_id": ai_entity,
                "task_name": f"KrautControl AI Grow Check — {gb_name}",
                "instructions": instructions,
            }
            if attachments:
                svc_data["attachments"] = attachments

            try:
                ai_resp = await hass.services.async_call(
                    "ai_task",
                    "generate_data",
                    svc_data,
                    blocking=True,
                    return_response=True,
                    context=call.context,
                )
            except HomeAssistantError as err:
                if is_ai_max_tokens_error(err):
                    raise HomeAssistantError(
                        translation_domain=DOMAIN,
                        translation_key="ai_max_output_tokens_reached",
                        translation_placeholders={"ai_entity": ai_entity},
                    ) from err
                raise
            raw_data = ai_resp.get("data") if isinstance(ai_resp, dict) else None
            analysis_text = (
                str(raw_data).strip() if raw_data is not None else "No AI response returned."
            )
            # Drop camera from reported sections if dark-period guard or missing cam skipped it.
            effective_sections = [
                sec for sec in selected if sec != AI_SECTION_CAMERA or camera_attached
            ]
            results.append(
                {
                    "growbox": gb_name,
                    "ai_task_entity": ai_entity,
                    "camera_attached": camera_attached,
                    "camera_skipped_reason": camera_skipped_reason,
                    "user_photos_attached": len(user_attachments),
                    "included_sections": effective_sections,
                    "analysis": analysis_text,
                }
            )
    finally:
        for media_id in ephemeral_ids:
            delete_ephemeral_ai_photo(hass, media_id)

    if len(results) == 1:
        return results[0]
    multi_resp: dict[str, Any] = {
        "results": results,
        "analysis": results[0]["analysis"],
    }
    return multi_resp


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
    category = str(call.data.get(ATTR_JOURNAL_CATEGORY, JOURNAL_CATEGORY_NOTE))
    attach_snapshot = bool(call.data.get(ATTR_ATTACH_SNAPSHOT, False))
    use_latest_snapshot = bool(call.data.get(ATTR_USE_LATEST_SNAPSHOT, False))
    raw_ts = call.data.get(ATTR_TIMESTAMP)
    timestamp = str(raw_ts) if raw_ts is not None else None
    raw_run_id = call.data.get(ATTR_RUN_ID)
    run_id = str(raw_run_id) if raw_run_id is not None else None
    raw_cids = call.data.get(ATTR_CURING_CONTAINER_IDS)
    curing_container_ids = [str(cid) for cid in raw_cids] if isinstance(raw_cids, list) else None

    created: list[dict[str, Any]] = []
    for coord in _resolve_target_coordinators(hass, call):
        gb_name = str(coord.entry.data.get(CONF_NAME, coord.entry.title or DEFAULT_NAME))
        entry, snap_status, resolved_run_id = await coord.async_add_journal_entry(
            text=text,
            category=category,
            attach_snapshot=attach_snapshot,
            use_latest_snapshot=use_latest_snapshot,
            timestamp=timestamp,
            run_id=run_id,
            curing_container_ids=curing_container_ids,
        )
        created.append(
            {
                "growbox": gb_name,
                "run_id": resolved_run_id,
                "entry_id": entry.entry_id,
                "timestamp_utc": entry.timestamp_utc.isoformat(),
                "run_day": entry.run_day,
                "phase": entry.phase,
                "phase_day": entry.phase_day,
                "category": entry.category,
                "text": entry.text,
                "canopy_temp_c": entry.canopy_temp_c,
                "canopy_rh_pct": entry.canopy_rh_pct,
                "leaf_vpd_kpa": entry.leaf_vpd_kpa,
                "snapshot_path": entry.snapshot_path,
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
    # UNSET preserves existing fields; explicit None on snapshot_path clears the attachment.
    text = call.data[ATTR_JOURNAL_TEXT] if ATTR_JOURNAL_TEXT in call.data else UNSET
    category = call.data[ATTR_JOURNAL_CATEGORY] if ATTR_JOURNAL_CATEGORY in call.data else UNSET
    timestamp = call.data[ATTR_TIMESTAMP] if ATTR_TIMESTAMP in call.data else UNSET
    snapshot_path = call.data[ATTR_SNAPSHOT_PATH] if ATTR_SNAPSHOT_PATH in call.data else UNSET

    updated: list[dict[str, Any]] = []
    for coord in _resolve_target_coordinators(hass, call):
        gb_name = str(coord.entry.data.get(CONF_NAME, coord.entry.title or DEFAULT_NAME))
        entry, resolved_run_id = await coord.async_update_journal_entry(
            entry_id=entry_id,
            text=text,
            category=category,
            timestamp=timestamp,
            snapshot_path=snapshot_path,
            run_id=run_id,
        )
        updated.append(
            {
                "growbox": gb_name,
                "run_id": resolved_run_id,
                "entry_id": entry.entry_id,
                "timestamp_utc": entry.timestamp_utc.isoformat(),
                "run_day": entry.run_day,
                "phase": entry.phase,
                "phase_day": entry.phase_day,
                "category": entry.category,
                "text": entry.text,
                "canopy_temp_c": entry.canopy_temp_c,
                "canopy_rh_pct": entry.canopy_rh_pct,
                "leaf_vpd_kpa": entry.leaf_vpd_kpa,
                "snapshot_path": entry.snapshot_path,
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
        gb_name = str(coord.entry.data.get(CONF_NAME, coord.entry.title or DEFAULT_NAME))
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
