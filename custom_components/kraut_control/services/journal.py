"""Unified Grow Journal CRUD service schemas and handlers."""

from __future__ import annotations

from typing import Any, Final

import probatio as vol
from homeassistant.core import HomeAssistant, ServiceCall, ServiceResponse
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import VolDictType

from ..identifiers import entry_display_name
from ..runs.journal import journal_entry_to_dict
from ..runs.lifecycle import UNSET
from .const import (
    ATTR_ATTACH_SNAPSHOT,
    ATTR_CAMERA_ENTITY_ID,
    ATTR_CURING_CONTAINER_IDS,
    ATTR_ENTRY_ID,
    ATTR_EXCLUDE_FROM_TIMELAPSE,
    ATTR_JOURNAL_BODY,
    ATTR_JOURNAL_CATEGORY,
    ATTR_JOURNAL_TAGS,
    ATTR_JOURNAL_TEXT,
    ATTR_MEDIA_EXCLUDE_FROM_TIMELAPSE,
    ATTR_RUN_ID,
    ATTR_SNAPSHOT_PATHS,
    ATTR_STARRED,
    ATTR_TIMESTAMP,
    ATTR_TRICHOME_AMBER_PCT,
    ATTR_TRICHOME_CLEAR_PCT,
    ATTR_TRICHOME_CLOUDY_PCT,
    ATTR_USE_LATEST_SNAPSHOT,
)
from .targeting import (
    _opt_int,
    _opt_str,
    _opt_str_list,
    _resolve_target_coordinators,
    _strict_int,
)

_MEDIA_TIMELAPSE_MAP_SCHEMA: Final = vol.Schema({cv.string: cv.boolean})

_ADD_JOURNAL_ENTRY_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(ATTR_JOURNAL_TEXT, default=""): cv.string,
    vol.Optional(ATTR_JOURNAL_BODY): cv.string,
    vol.Optional(ATTR_JOURNAL_TAGS): vol.All(cv.ensure_list, [cv.string]),
    vol.Optional(ATTR_JOURNAL_CATEGORY): cv.string,
    vol.Optional(ATTR_STARRED, default=False): cv.boolean,
    vol.Optional(ATTR_TRICHOME_CLEAR_PCT): vol.All(_strict_int, vol.Range(min=0, max=100)),
    vol.Optional(ATTR_TRICHOME_CLOUDY_PCT): vol.All(_strict_int, vol.Range(min=0, max=100)),
    vol.Optional(ATTR_TRICHOME_AMBER_PCT): vol.All(_strict_int, vol.Range(min=0, max=100)),
    vol.Optional(ATTR_ATTACH_SNAPSHOT, default=False): cv.boolean,
    vol.Optional(ATTR_USE_LATEST_SNAPSHOT, default=False): cv.boolean,
    vol.Optional(ATTR_SNAPSHOT_PATHS): vol.All(cv.ensure_list, [cv.string]),
    vol.Optional(ATTR_EXCLUDE_FROM_TIMELAPSE, default=False): cv.boolean,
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
    vol.Optional(ATTR_JOURNAL_TAGS): vol.Any(None, vol.All(cv.ensure_list, [cv.string])),
    vol.Optional(ATTR_JOURNAL_CATEGORY): vol.Any(None, cv.string),
    vol.Optional(ATTR_STARRED): cv.boolean,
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
    vol.Optional(ATTR_SNAPSHOT_PATHS): vol.Any(None, vol.All(cv.ensure_list, [cv.string])),
    vol.Optional(ATTR_EXCLUDE_FROM_TIMELAPSE): cv.boolean,
    vol.Optional(ATTR_MEDIA_EXCLUDE_FROM_TIMELAPSE): _MEDIA_TIMELAPSE_MAP_SCHEMA,
}
UPDATE_JOURNAL_ENTRY_SCHEMA: Final = vol.Schema(_UPDATE_JOURNAL_ENTRY_FIELDS)

_DELETE_JOURNAL_ENTRY_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Required(ATTR_ENTRY_ID): cv.string,
    vol.Optional(ATTR_RUN_ID): cv.string,
}
DELETE_JOURNAL_ENTRY_SCHEMA: Final = vol.Schema(_DELETE_JOURNAL_ENTRY_FIELDS)


async def _handle_add_journal_entry(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    data = call.data
    text = str(data.get(ATTR_JOURNAL_TEXT, ""))
    body = _opt_str(data, ATTR_JOURNAL_BODY)
    tags = data.get(ATTR_JOURNAL_TAGS, UNSET)
    category = data.get(ATTR_JOURNAL_CATEGORY, UNSET)
    starred = bool(data.get(ATTR_STARRED, False))
    trichome_clear = _opt_int(data, ATTR_TRICHOME_CLEAR_PCT)
    trichome_cloudy = _opt_int(data, ATTR_TRICHOME_CLOUDY_PCT)
    trichome_amber = _opt_int(data, ATTR_TRICHOME_AMBER_PCT)
    attach_snapshot = bool(data.get(ATTR_ATTACH_SNAPSHOT, False))
    use_latest_snapshot = bool(data.get(ATTR_USE_LATEST_SNAPSHOT, False))
    snapshot_paths = _opt_str_list(data, ATTR_SNAPSHOT_PATHS)
    exclude_from_timelapse = bool(data.get(ATTR_EXCLUDE_FROM_TIMELAPSE, False))
    camera_entity_id = _opt_str(data, ATTR_CAMERA_ENTITY_ID, strip=True)
    timestamp = _opt_str(data, ATTR_TIMESTAMP)
    run_id = _opt_str(data, ATTR_RUN_ID)
    curing_container_ids = _opt_str_list(data, ATTR_CURING_CONTAINER_IDS)

    created: list[dict[str, Any]] = []
    for coord in _resolve_target_coordinators(hass, call):
        gb_name = entry_display_name(coord.entry)
        entry, snap_status, resolved_run_id = await coord.async_add_journal_entry(
            text=text,
            body=body,
            tags=tags,
            category=category,
            starred=starred,
            trichome_clear_pct=trichome_clear,
            trichome_cloudy_pct=trichome_cloudy,
            trichome_amber_pct=trichome_amber,
            attach_snapshot=attach_snapshot,
            use_latest_snapshot=use_latest_snapshot,
            snapshot_paths=snapshot_paths,
            exclude_from_timelapse=exclude_from_timelapse,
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
    data = call.data
    entry_id = str(data[ATTR_ENTRY_ID]).strip()
    run_id = _opt_str(data, ATTR_RUN_ID)

    # UNSET preserves existing fields; explicit None on snapshot_paths/tags/body clears them.
    updated: list[dict[str, Any]] = []
    for coord in _resolve_target_coordinators(hass, call):
        gb_name = entry_display_name(coord.entry)
        entry, resolved_run_id = await coord.async_update_journal_entry(
            entry_id=entry_id,
            text=data.get(ATTR_JOURNAL_TEXT, UNSET),
            body=data.get(ATTR_JOURNAL_BODY, UNSET),
            tags=data.get(ATTR_JOURNAL_TAGS, UNSET),
            category=data.get(ATTR_JOURNAL_CATEGORY, UNSET),
            starred=data.get(ATTR_STARRED, UNSET),
            trichome_clear_pct=data.get(ATTR_TRICHOME_CLEAR_PCT, UNSET),
            trichome_cloudy_pct=data.get(ATTR_TRICHOME_CLOUDY_PCT, UNSET),
            trichome_amber_pct=data.get(ATTR_TRICHOME_AMBER_PCT, UNSET),
            timestamp=data.get(ATTR_TIMESTAMP, UNSET),
            snapshot_paths=data.get(ATTR_SNAPSHOT_PATHS, UNSET),
            exclude_from_timelapse=data.get(ATTR_EXCLUDE_FROM_TIMELAPSE, UNSET),
            media_exclude_from_timelapse=data.get(ATTR_MEDIA_EXCLUDE_FROM_TIMELAPSE, UNSET),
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
    run_id = _opt_str(call.data, ATTR_RUN_ID)

    deleted: list[dict[str, Any]] = []
    for coord in _resolve_target_coordinators(hass, call):
        gb_name = entry_display_name(coord.entry)
        resolved_run_id, deleted_files = await coord.async_delete_journal_entry(
            entry_id=entry_id,
            run_id=run_id,
        )
        deleted.append(
            {
                "growbox": gb_name,
                "run_id": resolved_run_id,
                "entry_id": entry_id,
                "deleted_files": deleted_files,
            }
        )
    response: dict[str, Any] = {"deleted": deleted}
    return response
