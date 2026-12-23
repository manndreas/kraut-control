"""Camera snapshot capture, annotation, and deletion service schemas and handlers."""

from __future__ import annotations

from typing import Any, Final

import probatio as vol
from homeassistant.core import HomeAssistant, ServiceCall, ServiceResponse
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import VolDictType

from ..cameras import resolve_configured_cameras
from ..const import DOMAIN
from ..identifiers import entry_display_name
from ..runs.lifecycle import UNSET
from .const import (
    ATTR_ALLOW_DARK,
    ATTR_CAMERA_ENTITY_ID,
    ATTR_EXCLUDE_FROM_TIMELAPSE,
    ATTR_FILE_PATH,
    ATTR_NOTE,
    ATTR_RUN_ID,
    ATTR_STARRED,
)
from .targeting import _resolve_target_coordinators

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

_DELETE_SNAPSHOT_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Required(ATTR_FILE_PATH): cv.string,
    vol.Optional(ATTR_RUN_ID): cv.string,
}
DELETE_SNAPSHOT_SCHEMA: Final = vol.Schema(_DELETE_SNAPSHOT_FIELDS)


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
