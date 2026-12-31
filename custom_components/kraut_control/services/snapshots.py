"""Camera snapshot capture convenience service schema and handler."""

from __future__ import annotations

from collections.abc import Sequence
from typing import TYPE_CHECKING, Any, Final

import probatio as vol
from homeassistant.core import HomeAssistant, ServiceCall, ServiceResponse
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import VolDictType

from ..cameras import resolve_configured_cameras
from ..coercion import ensure_utc, opt_str
from ..const import DOMAIN, MAX_JOURNAL_TEXT_LENGTH
from ..identifiers import entry_display_name
from .const import (
    ATTR_ALLOW_DARK,
    ATTR_CAMERA_ENTITY_ID,
    ATTR_JOURNAL_TAGS,
    ATTR_JOURNAL_TEXT,
)
from .targeting import bounded_text, opt_str_list, resolve_target_coordinators
from .targeting import opt_str as opt_field_str

if TYPE_CHECKING:
    from ..coordinator import KrautControlCoordinator
    from ..persistence import JournalMedia, RunJournalEntry

__all__ = [
    "CAPTURE_SNAPSHOT_SCHEMA",
    "_handle_capture_snapshot",
]

_DARK_BLOCK_TRANSLATION_KEYS: Final[frozenset[str]] = frozenset(
    {
        "dark_period_flowering_snapshot_blocked",
        "dark_period_snapshot_blocked",
    }
)
_DEFAULT_DARK_BLOCK_TRANSLATION_KEY: Final = "dark_period_snapshot_blocked"
_MAX_TAG_INPUT_LENGTH: Final = 256
_SNAPSHOT_TEXT_VALIDATOR: Final = bounded_text(MAX_JOURNAL_TEXT_LENGTH, allow_newlines=True)
_SNAPSHOT_TAG_VALIDATOR: Final = bounded_text(_MAX_TAG_INPUT_LENGTH)

_CAPTURE_SNAPSHOT_FIELDS: Final[VolDictType] = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(ATTR_ALLOW_DARK, default=False): cv.boolean,
    vol.Optional(ATTR_CAMERA_ENTITY_ID): cv.entity_id,
    vol.Optional(ATTR_JOURNAL_TEXT, default=""): _SNAPSHOT_TEXT_VALIDATOR,
    vol.Optional(ATTR_JOURNAL_TAGS): vol.All(cv.ensure_list, [_SNAPSHOT_TAG_VALIDATOR]),
}
CAPTURE_SNAPSHOT_SCHEMA: Final = vol.Schema(_CAPTURE_SNAPSHOT_FIELDS)


def _dark_block_translation_key(err: PermissionError) -> str:
    """Return an allowlisted dark-period translation key for a policy ``PermissionError``."""
    err_key = str(err).strip()
    if err_key in _DARK_BLOCK_TRANSLATION_KEYS:
        return err_key
    return _DEFAULT_DARK_BLOCK_TRANSLATION_KEY


def _select_captured_media(
    media_items: Sequence[JournalMedia],
    *,
    camera_entity_id: str | None,
) -> JournalMedia | None:
    """Return the media item matching ``camera_entity_id`` when present, else the first item."""
    if not media_items:
        return None
    if camera_entity_id is not None:
        wanted = camera_entity_id.lower()
        for item in media_items:
            if item.camera_id is not None and item.camera_id.strip().lower() == wanted:
                return item
    return media_items[0]


def _serialize_captured_snapshot(
    *,
    growbox: str,
    run_id: str,
    entry: RunJournalEntry,
    media: JournalMedia,
) -> dict[str, Any]:
    """Serialize one captured snapshot entry into a ``capture_snapshot`` response item."""
    return {
        "growbox": growbox,
        "run_id": run_id,
        "entry_id": entry.entry_id,
        "file_path": media.file_path,
        "captured_at": ensure_utc(media.captured_at).isoformat(),
        "run_day": entry.run_day,
        "phase": entry.phase,
        "phase_day": entry.phase_day,
        "camera_id": media.camera_id,
        "camera_label": media.camera_label,
        "tags": list(entry.tags),
    }


async def _async_capture_for_coordinator(
    coord: KrautControlCoordinator,
    *,
    allow_dark: bool,
    camera_entity_id: str | None,
    text: str,
    tags: list[str] | None,
) -> dict[str, Any]:
    """Capture one snapshot for ``coord`` and serialize the service response item."""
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
        # Propagate OS filesystem permission errors instead of masking them as dark-period blocks.
        if err.errno is not None:
            raise
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key=_dark_block_translation_key(err),
            translation_placeholders={"growbox": gb_name},
        ) from err
    if (
        entry is None
        or (media := _select_captured_media(entry.media, camera_entity_id=camera_entity_id)) is None
    ):
        raise ServiceValidationError(
            translation_domain=DOMAIN,
            translation_key="snapshot_capture_failed",
            translation_placeholders={"growbox": gb_name},
        )
    return _serialize_captured_snapshot(
        growbox=gb_name,
        run_id=coord.stored_state.current_run_id,
        entry=entry,
        media=media,
    )


async def _handle_capture_snapshot(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    """Handle ``kraut_control.capture_snapshot`` across all targeted growboxes."""
    allow_dark = bool(call.data.get(ATTR_ALLOW_DARK, False))
    camera_entity_id = opt_str(call.data.get(ATTR_CAMERA_ENTITY_ID))
    raw_text = opt_field_str(call.data, ATTR_JOURNAL_TEXT)
    text = _SNAPSHOT_TEXT_VALIDATOR(raw_text) if raw_text is not None else ""
    raw_tags = opt_str_list(call.data, ATTR_JOURNAL_TAGS)
    tags = [_SNAPSHOT_TAG_VALIDATOR(tag) for tag in raw_tags] if raw_tags is not None else None
    captured = [
        await _async_capture_for_coordinator(
            coord,
            allow_dark=allow_dark,
            camera_entity_id=camera_entity_id,
            text=text,
            tags=tags,
        )
        for coord in resolve_target_coordinators(hass, call)
    ]
    response: dict[str, Any] = {"snapshots": captured}
    return response
