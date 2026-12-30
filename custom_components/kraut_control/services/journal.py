"""Unified Grow Journal CRUD service schemas and handlers."""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from datetime import datetime
from typing import Any, Final

import probatio as vol
from homeassistant.core import HomeAssistant, ServiceCall, ServiceResponse
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import VolDictType

from ..const import (
    MAX_CUTTINGS_COUNT,
    MAX_JOURNAL_BODY_LENGTH,
    MAX_JOURNAL_CONTENT_LENGTH,
    MAX_JOURNAL_TEXT_LENGTH,
    MAX_JOURNAL_TITLE_LENGTH,
)
from ..identifiers import entry_display_name
from ..runs.journal import journal_entry_to_dict
from ..runs.lifecycle import UNSET
from .const import (
    ATTR_ATTACH_SNAPSHOT,
    ATTR_CAMERA_ENTITY_ID,
    ATTR_CURING_CONTAINER_IDS,
    ATTR_CUTTINGS_COUNT,
    ATTR_ENTRY_ID,
    ATTR_EXCLUDE_FROM_TIMELAPSE,
    ATTR_JOURNAL_BODY,
    ATTR_JOURNAL_CATEGORY,
    ATTR_JOURNAL_CONTENT,
    ATTR_JOURNAL_TAGS,
    ATTR_JOURNAL_TEXT,
    ATTR_JOURNAL_TITLE,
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
from .targeting import _bounded_text, _resolve_target_coordinators, _strict_int

__all__ = [
    "ADD_JOURNAL_ENTRY_SCHEMA",
    "DELETE_JOURNAL_ENTRY_SCHEMA",
    "UPDATE_JOURNAL_ENTRY_SCHEMA",
    "_handle_add_journal_entry",
    "_handle_delete_journal_entry",
    "_handle_update_journal_entry",
]


_MAX_IDENTIFIER_LENGTH: Final = 256
_MAX_CATEGORY_LENGTH: Final = 64
_MAX_TIMESTAMP_LENGTH: Final = 64
_JOURNAL_TITLE_VALIDATOR: Final = _bounded_text(MAX_JOURNAL_TITLE_LENGTH)
_JOURNAL_CONTENT_VALIDATOR: Final = _bounded_text(MAX_JOURNAL_CONTENT_LENGTH, allow_newlines=True)
_JOURNAL_TEXT_VALIDATOR: Final = _bounded_text(MAX_JOURNAL_TEXT_LENGTH, allow_newlines=True)
_JOURNAL_BODY_VALIDATOR: Final = _bounded_text(MAX_JOURNAL_BODY_LENGTH, allow_newlines=True)
_IDENTIFIER_VALIDATOR: Final = _bounded_text(_MAX_IDENTIFIER_LENGTH)
_CATEGORY_VALIDATOR: Final = _bounded_text(_MAX_CATEGORY_LENGTH)
_TIMESTAMP_STR_VALIDATOR: Final = _bounded_text(_MAX_TIMESTAMP_LENGTH, strict_str=True)


def _non_empty_str(value: object) -> str:
    """Validate a required non-empty ID string (rejecting booleans, floats, and containers)."""
    if isinstance(value, (bool, float, bytes, bytearray, memoryview, tuple, set, frozenset)):
        raise vol.Invalid("Expected a non-empty string")
    text = _IDENTIFIER_VALIDATOR(value).strip()
    if not text:
        raise vol.Invalid("Value must not be empty")
    return text


def _trichome_pct(value: object) -> int:
    """Validate a single trichome percentage as an exact integer in ``0..100``."""
    pct = _strict_int(value)
    if not 0 <= pct <= 100:
        raise vol.Invalid("Trichome percentage must be between 0 and 100")
    return pct


def _cuttings_count(value: object) -> int:
    """Validate cuttings count as an exact integer in ``1..MAX_CUTTINGS_COUNT``."""
    count = _strict_int(value)
    if not 1 <= count <= MAX_CUTTINGS_COUNT:
        raise vol.Invalid(f"Cuttings count must be between 1 and {MAX_CUTTINGS_COUNT}")
    return count


def _str_list(value: object) -> list[str]:
    """Validate a string or non-bytes sequence of bounded clean strings, stripping whitespace."""
    if isinstance(value, str):
        stripped = _IDENTIFIER_VALIDATOR(value).strip()
        return [stripped] if stripped else []
    if not isinstance(value, Sequence) or isinstance(value, (bytes, bytearray, memoryview)):
        raise vol.Invalid("Expected a string or list of strings")
    result: list[str] = []
    for item in value:
        if not isinstance(item, str):
            raise vol.Invalid("Expected a list of strings")
        if stripped := _IDENTIFIER_VALIDATOR(item).strip():
            result.append(stripped)
    return result


def _timestamp_value(value: object) -> datetime | str:
    """Validate a bounded clean ISO timestamp string or ``datetime`` object."""
    if isinstance(value, datetime):
        return value
    if isinstance(value, str):
        return _TIMESTAMP_STR_VALIDATOR(value)
    raise vol.Invalid("Expected an ISO timestamp string or datetime")


def _media_timelapse_map(value: object) -> dict[str, bool]:
    """Validate a ``{snapshot_path: exclude_bool}`` mapping with non-empty bounded clean keys."""
    if not isinstance(value, Mapping):
        raise vol.Invalid("Expected a mapping of snapshot paths to booleans")
    result: dict[str, bool] = {}
    for raw_path, raw_flag in value.items():
        if not isinstance(raw_path, str):
            raise vol.Invalid("Snapshot path key must be a string")
        clean_path = _IDENTIFIER_VALIDATOR(raw_path).strip().lstrip("/")
        if not clean_path:
            raise vol.Invalid("Snapshot path key must not be empty")
        result[clean_path] = cv.boolean(raw_flag)
    return result


def _opt_validated[T](
    data: Mapping[str, object],
    key: str,
    validator: Callable[[object], T],
) -> T | None:
    """Validate optional field ``key`` when present and non-null, else return ``None``."""
    raw = data.get(key)
    return None if raw is None else validator(raw)


def _opt_stripped_str(data: Mapping[str, object], key: str) -> str | None:
    """Return a stripped non-empty bounded string for ``key`` when non-null, else ``None``."""
    raw = _opt_validated(data, key, _IDENTIFIER_VALIDATOR)
    if raw is None:
        return None
    return raw.strip() or None


def _unset_or_validated[T](
    data: Mapping[str, object],
    key: str,
    validator: Callable[[object], T],
    *,
    allow_none: bool = False,
) -> T | None | object:
    """Distinguish omitted keys (``UNSET``) from explicit ``None`` clears and validated patches."""
    if key not in data:
        return UNSET
    raw = data[key]
    if raw is None and allow_none:
        return None
    return validator(raw)


def _entries_response(items: list[dict[str, Any]]) -> dict[str, Any]:
    """Build the canonical single-or-multi growbox journal entry response mapping."""
    response: dict[str, Any] = {"entries": items}
    if len(items) == 1:
        response["entry"] = items[0]
    return response


_MEDIA_TIMELAPSE_MAP_SCHEMA: Final = vol.Schema(_media_timelapse_map)

_ADD_JOURNAL_ENTRY_FIELDS: Final[VolDictType] = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Optional(ATTR_JOURNAL_TITLE): _JOURNAL_TITLE_VALIDATOR,
    vol.Optional(ATTR_JOURNAL_CONTENT, default=""): _JOURNAL_CONTENT_VALIDATOR,
    vol.Optional(ATTR_JOURNAL_TEXT): _JOURNAL_TEXT_VALIDATOR,
    vol.Optional(ATTR_JOURNAL_BODY): _JOURNAL_BODY_VALIDATOR,
    vol.Optional(ATTR_JOURNAL_TAGS): _str_list,
    vol.Optional(ATTR_JOURNAL_CATEGORY): _CATEGORY_VALIDATOR,
    vol.Optional(ATTR_STARRED, default=False): cv.boolean,
    vol.Optional(ATTR_TRICHOME_CLEAR_PCT): _trichome_pct,
    vol.Optional(ATTR_TRICHOME_CLOUDY_PCT): _trichome_pct,
    vol.Optional(ATTR_TRICHOME_AMBER_PCT): _trichome_pct,
    vol.Optional(ATTR_CUTTINGS_COUNT): _cuttings_count,
    vol.Optional(ATTR_ATTACH_SNAPSHOT, default=False): cv.boolean,
    vol.Optional(ATTR_USE_LATEST_SNAPSHOT, default=False): cv.boolean,
    vol.Optional(ATTR_SNAPSHOT_PATHS): _str_list,
    vol.Optional(ATTR_EXCLUDE_FROM_TIMELAPSE, default=False): cv.boolean,
    vol.Optional(ATTR_CAMERA_ENTITY_ID): cv.entity_id,
    vol.Optional(ATTR_TIMESTAMP): _timestamp_value,
    vol.Optional(ATTR_RUN_ID): _IDENTIFIER_VALIDATOR,
    vol.Optional(ATTR_CURING_CONTAINER_IDS): _str_list,
}
ADD_JOURNAL_ENTRY_SCHEMA: Final = vol.Schema(_ADD_JOURNAL_ENTRY_FIELDS)

_UPDATE_JOURNAL_ENTRY_FIELDS: Final[VolDictType] = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Required(ATTR_ENTRY_ID): _non_empty_str,
    vol.Optional(ATTR_RUN_ID): _IDENTIFIER_VALIDATOR,
    vol.Optional(ATTR_JOURNAL_TITLE): vol.Any(None, _JOURNAL_TITLE_VALIDATOR),
    vol.Optional(ATTR_JOURNAL_CONTENT): vol.Any(None, _JOURNAL_CONTENT_VALIDATOR),
    vol.Optional(ATTR_JOURNAL_TEXT): _JOURNAL_TEXT_VALIDATOR,
    vol.Optional(ATTR_JOURNAL_BODY): vol.Any(None, _JOURNAL_BODY_VALIDATOR),
    vol.Optional(ATTR_JOURNAL_TAGS): vol.Any(None, _str_list),
    vol.Optional(ATTR_JOURNAL_CATEGORY): vol.Any(None, _CATEGORY_VALIDATOR),
    vol.Optional(ATTR_STARRED): cv.boolean,
    vol.Optional(ATTR_TRICHOME_CLEAR_PCT): vol.Any(None, _trichome_pct),
    vol.Optional(ATTR_TRICHOME_CLOUDY_PCT): vol.Any(None, _trichome_pct),
    vol.Optional(ATTR_TRICHOME_AMBER_PCT): vol.Any(None, _trichome_pct),
    vol.Optional(ATTR_CUTTINGS_COUNT): vol.Any(None, _cuttings_count),
    vol.Optional(ATTR_TIMESTAMP): _timestamp_value,
    vol.Optional(ATTR_SNAPSHOT_PATHS): vol.Any(None, _str_list),
    vol.Optional(ATTR_EXCLUDE_FROM_TIMELAPSE): cv.boolean,
    vol.Optional(ATTR_MEDIA_EXCLUDE_FROM_TIMELAPSE): _MEDIA_TIMELAPSE_MAP_SCHEMA,
}
UPDATE_JOURNAL_ENTRY_SCHEMA: Final = vol.Schema(_UPDATE_JOURNAL_ENTRY_FIELDS)

_DELETE_JOURNAL_ENTRY_FIELDS: Final[VolDictType] = {
    **cv.TARGET_SERVICE_FIELDS,
    vol.Required(ATTR_ENTRY_ID): _non_empty_str,
    vol.Optional(ATTR_RUN_ID): _IDENTIFIER_VALIDATOR,
}
DELETE_JOURNAL_ENTRY_SCHEMA: Final = vol.Schema(_DELETE_JOURNAL_ENTRY_FIELDS)


async def _handle_add_journal_entry(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    """Create a journal entry across all targeted growboxes."""
    data = call.data
    title = _opt_validated(data, ATTR_JOURNAL_TITLE, _JOURNAL_TITLE_VALIDATOR)
    content = _opt_validated(data, ATTR_JOURNAL_CONTENT, _JOURNAL_CONTENT_VALIDATOR) or ""
    text = _opt_validated(data, ATTR_JOURNAL_TEXT, _JOURNAL_TEXT_VALIDATOR)
    body = _opt_validated(data, ATTR_JOURNAL_BODY, _JOURNAL_BODY_VALIDATOR)
    raw_tags = _opt_validated(data, ATTR_JOURNAL_TAGS, _str_list)
    tags: object = UNSET if raw_tags is None else raw_tags
    raw_category = _opt_validated(data, ATTR_JOURNAL_CATEGORY, _CATEGORY_VALIDATOR)
    category: object = UNSET if raw_category is None else raw_category
    starred = bool(_opt_validated(data, ATTR_STARRED, cv.boolean))
    trichome_clear = _opt_validated(data, ATTR_TRICHOME_CLEAR_PCT, _trichome_pct)
    trichome_cloudy = _opt_validated(data, ATTR_TRICHOME_CLOUDY_PCT, _trichome_pct)
    trichome_amber = _opt_validated(data, ATTR_TRICHOME_AMBER_PCT, _trichome_pct)
    cuttings_count = _opt_validated(data, ATTR_CUTTINGS_COUNT, _cuttings_count)
    attach_snapshot = bool(_opt_validated(data, ATTR_ATTACH_SNAPSHOT, cv.boolean))
    use_latest_snapshot = bool(_opt_validated(data, ATTR_USE_LATEST_SNAPSHOT, cv.boolean))
    snapshot_paths = _opt_validated(data, ATTR_SNAPSHOT_PATHS, _str_list)
    exclude_from_timelapse = bool(_opt_validated(data, ATTR_EXCLUDE_FROM_TIMELAPSE, cv.boolean))
    camera_entity_id = _opt_stripped_str(data, ATTR_CAMERA_ENTITY_ID)
    timestamp = _opt_validated(data, ATTR_TIMESTAMP, _timestamp_value)
    run_id = _opt_stripped_str(data, ATTR_RUN_ID)
    curing_container_ids = _opt_validated(data, ATTR_CURING_CONTAINER_IDS, _str_list)

    created: list[dict[str, Any]] = []
    for coord in _resolve_target_coordinators(hass, call):
        gb_name = entry_display_name(coord.entry)
        entry, snap_status, resolved_run_id = await coord.async_add_journal_entry(
            title=title,
            content=content,
            text=text,
            body=body,
            tags=tags,
            category=category,
            starred=starred,
            trichome_clear_pct=trichome_clear,
            trichome_cloudy_pct=trichome_cloudy,
            trichome_amber_pct=trichome_amber,
            cuttings_count=cuttings_count,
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
    return _entries_response(created)


async def _handle_update_journal_entry(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    """Patch an existing journal entry across all targeted growboxes."""
    data = call.data
    entry_id = _non_empty_str(data.get(ATTR_ENTRY_ID))
    run_id = _opt_stripped_str(data, ATTR_RUN_ID)

    # UNSET preserves existing fields; explicit None on nullable fields clears them.
    title = _unset_or_validated(data, ATTR_JOURNAL_TITLE, _JOURNAL_TITLE_VALIDATOR, allow_none=True)
    content = _unset_or_validated(
        data, ATTR_JOURNAL_CONTENT, _JOURNAL_CONTENT_VALIDATOR, allow_none=True
    )
    text = _unset_or_validated(data, ATTR_JOURNAL_TEXT, _JOURNAL_TEXT_VALIDATOR)
    body = _unset_or_validated(data, ATTR_JOURNAL_BODY, _JOURNAL_BODY_VALIDATOR, allow_none=True)
    tags = _unset_or_validated(data, ATTR_JOURNAL_TAGS, _str_list, allow_none=True)
    category = _unset_or_validated(
        data, ATTR_JOURNAL_CATEGORY, _CATEGORY_VALIDATOR, allow_none=True
    )
    starred = _unset_or_validated(data, ATTR_STARRED, cv.boolean)
    trichome_clear = _unset_or_validated(
        data, ATTR_TRICHOME_CLEAR_PCT, _trichome_pct, allow_none=True
    )
    trichome_cloudy = _unset_or_validated(
        data, ATTR_TRICHOME_CLOUDY_PCT, _trichome_pct, allow_none=True
    )
    trichome_amber = _unset_or_validated(
        data, ATTR_TRICHOME_AMBER_PCT, _trichome_pct, allow_none=True
    )
    cuttings_count = _unset_or_validated(
        data, ATTR_CUTTINGS_COUNT, _cuttings_count, allow_none=True
    )
    timestamp = _unset_or_validated(data, ATTR_TIMESTAMP, _timestamp_value)
    snapshot_paths = _unset_or_validated(data, ATTR_SNAPSHOT_PATHS, _str_list, allow_none=True)
    exclude_from_timelapse = _unset_or_validated(data, ATTR_EXCLUDE_FROM_TIMELAPSE, cv.boolean)
    media_exclude_from_timelapse = _unset_or_validated(
        data, ATTR_MEDIA_EXCLUDE_FROM_TIMELAPSE, _media_timelapse_map
    )

    updated: list[dict[str, Any]] = []
    for coord in _resolve_target_coordinators(hass, call):
        gb_name = entry_display_name(coord.entry)
        entry, resolved_run_id = await coord.async_update_journal_entry(
            entry_id=entry_id,
            title=title,
            content=content,
            text=text,
            body=body,
            tags=tags,
            category=category,
            starred=starred,
            trichome_clear_pct=trichome_clear,
            trichome_cloudy_pct=trichome_cloudy,
            trichome_amber_pct=trichome_amber,
            cuttings_count=cuttings_count,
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
    return _entries_response(updated)


async def _handle_delete_journal_entry(hass: HomeAssistant, call: ServiceCall) -> ServiceResponse:
    """Delete an existing journal entry across all targeted growboxes."""
    data = call.data
    entry_id = _non_empty_str(data.get(ATTR_ENTRY_ID))
    run_id = _opt_stripped_str(data, ATTR_RUN_ID)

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
