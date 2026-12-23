"""Camera snapshot capture convenience service schema and handler."""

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
from .const import (
    ATTR_ALLOW_DARK,
    ATTR_CAMERA_ENTITY_ID,
    ATTR_JOURNAL_TAGS,
    ATTR_JOURNAL_TEXT,
)
from .targeting import _resolve_target_coordinators

_CAPTURE_SNAPSHOT_FIELDS: VolDictType = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(ATTR_ALLOW_DARK, default=False): cv.boolean,
    vol.Optional(ATTR_CAMERA_ENTITY_ID): cv.entity_id,
    vol.Optional(ATTR_JOURNAL_TEXT, default=""): cv.string,
    vol.Optional(ATTR_JOURNAL_TAGS): vol.All(cv.ensure_list, [cv.string]),
}
CAPTURE_SNAPSHOT_SCHEMA: Final = vol.Schema(_CAPTURE_SNAPSHOT_FIELDS)


async def _handle_capture_snapshot(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    allow_dark = bool(call.data.get(ATTR_ALLOW_DARK, False))
    raw_cam = call.data.get(ATTR_CAMERA_ENTITY_ID)
    camera_entity_id = str(raw_cam).strip() if raw_cam is not None else None
    text = str(call.data.get(ATTR_JOURNAL_TEXT, ""))
    raw_tags = call.data.get(ATTR_JOURNAL_TAGS)
    tags = [str(t) for t in raw_tags] if isinstance(raw_tags, list) else None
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
            entry = await coord.async_capture_snapshot(
                allow_dark=allow_dark,
                camera_entity_id=camera_entity_id,
                text=text,
                tags=tags,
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
        if entry is None or not entry.media:
            raise ServiceValidationError(
                translation_domain=DOMAIN,
                translation_key="snapshot_capture_failed",
                translation_placeholders={"growbox": gb_name},
            )
        media = entry.media[0]
        captured.append(
            {
                "growbox": gb_name,
                "run_id": coord.stored_state.current_run_id,
                "entry_id": entry.entry_id,
                "file_path": media.file_path,
                "captured_at": media.captured_at.isoformat(),
                "run_day": entry.run_day,
                "phase": entry.phase,
                "phase_day": entry.phase_day,
                "camera_id": media.camera_id,
                "camera_label": media.camera_label,
                "tags": list(entry.tags),
            }
        )
    response: dict[str, Any] = {"snapshots": captured}
    return response
