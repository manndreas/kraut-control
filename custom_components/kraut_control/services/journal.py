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
from .targeting import _resolve_target_coordinators, _strict_int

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
    text = str(call.data.get(ATTR_JOURNAL_TEXT, ""))
    raw_body = call.data.get(ATTR_JOURNAL_BODY)
    body = str(raw_body) if raw_body is not None else None
    tags = call.data[ATTR_JOURNAL_TAGS] if ATTR_JOURNAL_TAGS in call.data else UNSET
    category = call.data[ATTR_JOURNAL_CATEGORY] if ATTR_JOURNAL_CATEGORY in call.data else UNSET
    starred = bool(call.data.get(ATTR_STARRED, False))
    raw_clear = call.data.get(ATTR_TRICHOME_CLEAR_PCT)
    raw_cloudy = call.data.get(ATTR_TRICHOME_CLOUDY_PCT)
    raw_amber = call.data.get(ATTR_TRICHOME_AMBER_PCT)
    trichome_clear = int(raw_clear) if raw_clear is not None else None
    trichome_cloudy = int(raw_cloudy) if raw_cloudy is not None else None
    trichome_amber = int(raw_amber) if raw_amber is not None else None
    attach_snapshot = bool(call.data.get(ATTR_ATTACH_SNAPSHOT, False))
    use_latest_snapshot = bool(call.data.get(ATTR_USE_LATEST_SNAPSHOT, False))
    raw_snap_paths = call.data.get(ATTR_SNAPSHOT_PATHS)
    snapshot_paths = [str(p) for p in raw_snap_paths] if isinstance(raw_snap_paths, list) else None
    exclude_from_timelapse = bool(call.data.get(ATTR_EXCLUDE_FROM_TIMELAPSE, False))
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
    entry_id = str(call.data[ATTR_ENTRY_ID]).strip()
    raw_run_id = call.data.get(ATTR_RUN_ID)
    run_id = str(raw_run_id) if raw_run_id is not None else None
    # UNSET preserves existing fields; explicit None on snapshot_paths/tags/body clears them.
    text = call.data[ATTR_JOURNAL_TEXT] if ATTR_JOURNAL_TEXT in call.data else UNSET
    body = call.data[ATTR_JOURNAL_BODY] if ATTR_JOURNAL_BODY in call.data else UNSET
    tags = call.data[ATTR_JOURNAL_TAGS] if ATTR_JOURNAL_TAGS in call.data else UNSET
    category = call.data[ATTR_JOURNAL_CATEGORY] if ATTR_JOURNAL_CATEGORY in call.data else UNSET
    starred = call.data[ATTR_STARRED] if ATTR_STARRED in call.data else UNSET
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
    snapshot_paths = call.data[ATTR_SNAPSHOT_PATHS] if ATTR_SNAPSHOT_PATHS in call.data else UNSET
    exclude_from_timelapse = (
        call.data[ATTR_EXCLUDE_FROM_TIMELAPSE]
        if ATTR_EXCLUDE_FROM_TIMELAPSE in call.data
        else UNSET
    )
    media_exclude_from_timelapse = (
        call.data[ATTR_MEDIA_EXCLUDE_FROM_TIMELAPSE]
        if ATTR_MEDIA_EXCLUDE_FROM_TIMELAPSE in call.data
        else UNSET
    )

    updated: list[dict[str, Any]] = []
    for coord in _resolve_target_coordinators(hass, call):
        gb_name = entry_display_name(coord.entry)
        entry, resolved_run_id = await coord.async_update_journal_entry(
            entry_id=entry_id,
            text=text,
            body=body,
            tags=tags,
            category=category,
            starred=starred,
            trichome_clear_pct=trichome_clear,
            trichome_cloudy_pct=trichome_cloudy,
            trichome_amber_pct=trichome_amber,
            timestamp=timestamp,
            snapshot_paths=snapshot_paths,
            exclude_from_timelapse=exclude_from_timelapse,
            media_exclude_from_timelapse=media_exclude_from_timelapse,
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
