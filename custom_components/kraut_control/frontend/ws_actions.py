"""WebSocket action and dashboard command handlers for KrautControl."""

from __future__ import annotations

import base64
import binascii
import functools
import inspect
import logging
from collections.abc import Awaitable, Callable, Mapping, Sequence
from typing import TYPE_CHECKING, Any, Final, TypedDict, cast, overload

from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError

from ..advisors.ai import AI_UPLOAD_MAX_BYTES, AI_UPLOAD_MAX_PHOTOS
from ..auth import connection_is_admin
from ..coercion import is_finite_number, is_strict_int, opt_str
from ..const import DEFAULT_ACTION_HINT_SNOOZE_MINUTES, JOURNAL_TAG_AI_CHECK
from ..engine import ACTION_HINT_CODE_SET
from ..i18n import t
from ..issue_report import async_ensure_installation_type_cached, build_issue_report_url
from ..media_source import store_ephemeral_ai_photo, validate_image_magic_bytes
from ..models import KrautControlConfigEntry, KrautControlRuntimeData
from ..settings_catalog import SettingValidationError
from .const import (
    WS_TYPE_ACKNOWLEDGE_FIRE_SHUTDOWN,
    WS_TYPE_AI_UPLOAD_PHOTO,
    WS_TYPE_EXPORT_SETTINGS,
    WS_TYPE_IMPORT_SETTINGS,
    WS_TYPE_RESET_SETUP_RECOMMENDATIONS,
    WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL,
    WS_TYPE_SET_SENSOR_CALIBRATION,
    WS_TYPE_SNOOZE_ACTION_HINT,
    WS_TYPE_UPDATE_SETTING,
)
from .dashboard import (
    build_dashboard_config,
    build_section_config,
    build_view_config,
)
from .schemas import (
    AcknowledgeFireShutdownPayload,
    AiUploadPhotoPayload,
    IssueReportPayload,
    ResetSetupRecommendationsPayload,
    SaveAiCheckJournalPayload,
)
from .widgets import (
    async_import_settings_action,
    async_set_sensor_calibration_action,
    async_update_setting_action,
    build_export_settings_response,
)
from .widgets.common import (
    _loaded_entries,
    _resolve_entry_for_widget,
    resolve_widget_language,
)

if TYPE_CHECKING:
    from ..coordinator import KrautControlCoordinator

__all__ = [
    "_MAX_BASE64_ENCODED_LEN",
    "_MAX_COLUMN_SPAN",
    "_MAX_DATA_URI_PREFIX_LEN",
    "_MIN_COLUMN_SPAN",
    "_SnoozeActionHintPayload",
    "_decode_base64_payload",
    "_decode_uploaded_photos",
    "_decode_validated_base64_image",
    "_live_coordinator",
    "_send_ws_action_error",
    "_strip_data_uri_prefix",
    "_ws_action_boundary",
    "_ws_handle_acknowledge_fire_shutdown",
    "_ws_handle_ai_upload_photo",
    "_ws_handle_dashboard_config",
    "_ws_handle_export_settings",
    "_ws_handle_import_settings",
    "_ws_handle_issue_report",
    "_ws_handle_reset_setup_recommendations",
    "_ws_handle_save_ai_check_to_journal",
    "_ws_handle_set_sensor_calibration",
    "_ws_handle_snooze_action_hint",
    "_ws_handle_update_setting",
]

_LOGGER: Final = logging.getLogger(__name__)

# Exact base64 character length for AI_UPLOAD_MAX_BYTES plus bounded RFC 2397 data-URI header.
_MAX_BASE64_ENCODED_LEN: Final = ((AI_UPLOAD_MAX_BYTES + 2) // 3) * 4
_MAX_DATA_URI_PREFIX_LEN: Final = 128
_MIN_COLUMN_SPAN: Final = 1
_MAX_COLUMN_SPAN: Final = 4

type _AsyncWsActionHandler = Callable[
    [HomeAssistant, websocket_api.ActiveConnection, dict[str, Any]],
    Awaitable[None],
]
type _SyncWsActionHandler = Callable[
    [HomeAssistant, websocket_api.ActiveConnection, dict[str, Any]],
    None,
]


class _SnoozeActionHintPayload(TypedDict):
    """Typed WebSocket result for ``kraut_control/snooze_action_hint``."""

    ok: bool
    code: str
    dismissed: bool


def _live_coordinator(entry: KrautControlConfigEntry) -> KrautControlCoordinator | None:
    """Return the coordinator for a live, non-unloading config entry, or ``None``."""
    runtime: object = getattr(entry, "runtime_data", None)
    if not isinstance(runtime, KrautControlRuntimeData):
        return None
    coord = runtime.coordinator
    return None if coord.is_unloading else coord


def _send_ws_action_error(
    connection: websocket_api.ActiveConnection,
    msg_id: int,
    err: Exception,
    *,
    command: str,
    lang: str | None = None,
) -> None:
    """Map action exceptions to safe localized WS error codes without leaking internals."""
    if isinstance(err, SettingValidationError):
        connection.send_error(msg_id, err.code, err.message)
        return
    if isinstance(err, ServiceValidationError):
        err_key = opt_str(err.translation_key)
        localized_msg: str | None = None
        if err_key is not None:
            try:
                tpl = t(lang, f"backend_widgets.errors.{err_key}")
            except KeyError:
                tpl = None
            if tpl is not None:
                placeholders = getattr(err, "translation_placeholders", None) or {}
                try:
                    localized_msg = tpl.format(**placeholders)
                except KeyError, ValueError, IndexError:
                    localized_msg = tpl
        connection.send_error(
            msg_id,
            err_key or "validation_error",
            localized_msg
            or opt_str(str(err))
            or t(lang, "backend_widgets.errors.validation_error"),
        )
        return
    if isinstance(err, HomeAssistantError):
        connection.send_error(
            msg_id,
            opt_str(err.translation_key) or websocket_api.ERR_HOME_ASSISTANT_ERROR,
            opt_str(str(err)) or t(lang, "backend_widgets.errors.home_assistant_error"),
        )
        return
    _LOGGER.error("Unexpected error handling WebSocket command %s", command, exc_info=err)
    connection.send_error(
        msg_id,
        websocket_api.ERR_UNKNOWN_ERROR,
        t(lang, "backend_widgets.errors.unknown_error"),
    )


class _WsActionBoundary:
    """Decorator mapping unhandled exceptions in sync or async WS action handlers safely."""

    __slots__ = ("_ws_type",)

    def __init__(self, ws_type: str) -> None:
        self._ws_type = ws_type

    @overload
    def __call__(self, handler: _AsyncWsActionHandler) -> _AsyncWsActionHandler: ...

    @overload
    def __call__(self, handler: _SyncWsActionHandler) -> _SyncWsActionHandler: ...

    def __call__(
        self,
        handler: _AsyncWsActionHandler | _SyncWsActionHandler,
    ) -> _AsyncWsActionHandler | _SyncWsActionHandler:
        ws_type = self._ws_type
        if inspect.iscoroutinefunction(handler):
            async_handler: _AsyncWsActionHandler = handler

            @functools.wraps(async_handler)
            async def _async_wrapped(
                hass: HomeAssistant,
                connection: websocket_api.ActiveConnection,
                msg: dict[str, Any],
            ) -> None:
                try:
                    await async_handler(hass, connection, msg)
                except Exception as err:  # noqa: BLE001 - WS boundary maps unexpected errors safely
                    lang = resolve_widget_language(hass, opt_str(msg.get("language")))
                    _send_ws_action_error(connection, msg["id"], err, command=ws_type, lang=lang)

            return _async_wrapped

        sync_handler = cast(_SyncWsActionHandler, handler)

        @functools.wraps(sync_handler)
        def _sync_wrapped(
            hass: HomeAssistant,
            connection: websocket_api.ActiveConnection,
            msg: dict[str, Any],
        ) -> None:
            try:
                sync_handler(hass, connection, msg)
            except Exception as err:  # noqa: BLE001 - WS boundary maps unexpected errors safely
                lang = resolve_widget_language(hass, opt_str(msg.get("language")))
                _send_ws_action_error(connection, msg["id"], err, command=ws_type, lang=lang)

        return _sync_wrapped


def _ws_action_boundary(ws_type: str) -> _WsActionBoundary:
    """Create a WS action exception boundary decorator for ``ws_type``."""
    return _WsActionBoundary(ws_type)


@callback
def _ws_handle_dashboard_config(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Serve full dashboard, single view, or single section Lovelace configuration."""
    language = opt_str(msg.get("language"))
    growbox = opt_str(msg.get("growbox"))
    is_admin = connection_is_admin(connection)
    if (section := opt_str(msg.get("section"))) is not None:
        if section.lower().replace("-", "_") == "settings" and not is_admin:
            connection.send_error(msg["id"], websocket_api.ERR_UNAUTHORIZED, "Unauthorized")
            return
        room = opt_str(msg.get("room"))
        raw_span = msg.get("column_span")
        col_span = (
            raw_span
            if is_strict_int(raw_span) and _MIN_COLUMN_SPAN <= raw_span <= _MAX_COLUMN_SPAN
            else None
        )
        connection.send_result(
            msg["id"],
            build_section_config(
                hass,
                section=section,
                growbox=growbox,
                room=room,
                language=language,
                column_span=col_span,
                include_settings=is_admin,
            ),
        )
        return
    if (view := opt_str(msg.get("view"))) is not None:
        if view.lower().replace("-", "_") == "settings" and not is_admin:
            connection.send_error(msg["id"], websocket_api.ERR_UNAUTHORIZED, "Unauthorized")
            return
        connection.send_result(
            msg["id"],
            build_view_config(
                hass,
                view=view,
                growbox=growbox,
                language=language,
                include_settings=is_admin,
            ),
        )
        return
    connection.send_result(
        msg["id"],
        build_dashboard_config(hass, language=language, include_settings=is_admin),
    )


def _decode_base64_payload(raw_payload: str) -> bytes:
    return base64.b64decode(raw_payload, validate=True)


def _strip_data_uri_prefix(raw_payload: str) -> str:
    """Strip a bounded ASCII RFC 2397 ``data:...;base64,`` prefix without scanning large bodies."""
    header_window = raw_payload[:_MAX_DATA_URI_PREFIX_LEN]
    # Check ASCII before lowercasing so Unicode case-folding cannot shift slice indices.
    if header_window[:5].isascii() and header_window[:5].lower() == "data:":
        comma_idx = header_window.find(",")
        if comma_idx != -1:
            header = header_window[:comma_idx]
            if header.isascii() and header.lower().endswith(";base64"):
                return raw_payload[comma_idx + 1 :].strip()
    return raw_payload


async def _decode_validated_base64_image(
    hass: HomeAssistant,
    raw_in: object,
    *,
    lang: str = "en",
) -> tuple[bytes | None, str | None, str | None]:
    """Decode and validate one base64/data-URI image payload under ``AI_UPLOAD_MAX_BYTES``."""
    if (
        not isinstance(raw_in, str)
        or len(raw_in) > _MAX_BASE64_ENCODED_LEN + _MAX_DATA_URI_PREFIX_LEN
    ):
        return None, "photo_size_exceeded", t(lang, "backend_widgets.errors.image_too_large")
    raw_payload = _strip_data_uri_prefix(raw_in.strip())
    if not raw_payload or len(raw_payload) > _MAX_BASE64_ENCODED_LEN:
        return None, "photo_size_exceeded", t(lang, "backend_widgets.errors.image_too_large")
    try:
        raw_bytes = await hass.async_add_executor_job(_decode_base64_payload, raw_payload)
    except ValueError, binascii.Error:
        return None, "invalid_base64", t(lang, "backend_widgets.errors.unsupported_image_format")
    if not raw_bytes or len(raw_bytes) > AI_UPLOAD_MAX_BYTES:
        return None, "photo_size_exceeded", t(lang, "backend_widgets.errors.image_too_large")
    if validate_image_magic_bytes(raw_bytes) is None:
        return (
            None,
            "invalid_image_format",
            t(lang, "backend_widgets.errors.unsupported_image_format"),
        )
    return raw_bytes, None, None


async def _decode_uploaded_photos(
    hass: HomeAssistant,
    raw_uploads: object,
    *,
    lang: str,
) -> tuple[list[bytes] | None, str | None, str | None]:
    """Decode and validate up to ``AI_UPLOAD_MAX_PHOTOS`` uploaded photo payloads."""
    if not isinstance(raw_uploads, Sequence) or isinstance(raw_uploads, (str, bytes, bytearray)):
        return [], None, None
    if len(raw_uploads) > AI_UPLOAD_MAX_PHOTOS:
        return (
            None,
            "photo_limit_exceeded",
            t(lang, "backend_widgets.errors.photo_limit_exceeded", max=AI_UPLOAD_MAX_PHOTOS),
        )
    decoded: list[bytes] = []
    for raw_img in raw_uploads:
        raw_bytes, err_code, err_msg = await _decode_validated_base64_image(
            hass, raw_img, lang=lang
        )
        if raw_bytes is None:
            return (
                None,
                err_code or "invalid_image_format",
                err_msg or t(lang, "backend_widgets.errors.unsupported_or_oversized_image"),
            )
        decoded.append(raw_bytes)
    return decoded, None, None


@websocket_api.async_response
@_ws_action_boundary(WS_TYPE_AI_UPLOAD_PHOTO)
async def _ws_handle_ai_upload_photo(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Store a temporary user photo in memory for one ``analyze_growbox`` call."""
    lang = resolve_widget_language(hass, opt_str(msg.get("language")))
    raw_bytes, err_code, err_msg = await _decode_validated_base64_image(
        hass, msg.get("data"), lang=lang
    )
    if raw_bytes is None:
        connection.send_error(
            msg["id"],
            err_code or "invalid_image_format",
            err_msg or t(lang, "backend_widgets.errors.unsupported_or_oversized_image"),
        )
        return
    # Bind the ephemeral photo to the uploading HA user so other users cannot reference it.
    ws_user = getattr(connection, "user", None)
    owner_id = opt_str(getattr(ws_user, "id", None))
    try:
        media_content_id, mime_type = store_ephemeral_ai_photo(
            hass,
            raw_bytes,
            owner_id=owner_id,
        )
    except ValueError as err:
        connection.send_error(
            msg["id"],
            opt_str(str(err)) or "invalid_image_format",
            t(lang, "backend_widgets.errors.unsupported_or_oversized_image"),
        )
        return
    result: AiUploadPhotoPayload = {
        "media_content_id": media_content_id,
        "media_content_type": mime_type,
        "bytes": len(raw_bytes),
    }
    connection.send_result(msg["id"], result)


@websocket_api.async_response
@_ws_action_boundary(WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL)
async def _ws_handle_save_ai_check_to_journal(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Save an AI Grow Check result (and optional opt-in photos) as an ``ai_check`` journal entry."""
    lang = resolve_widget_language(hass, opt_str(msg.get("language")))
    entry = _resolve_entry_for_widget(
        hass,
        growbox=opt_str(msg.get("growbox")),
        entity_id=opt_str(msg.get("entity_id")),
    )
    if entry is None:
        connection.send_error(
            msg["id"],
            "growbox_not_found",
            t(lang, "backend_widgets.errors.growbox_not_found"),
        )
        return

    decoded_uploads, err_code, err_msg = await _decode_uploaded_photos(
        hass, msg.get("uploaded_photos"), lang=lang
    )
    if decoded_uploads is None:
        connection.send_error(
            msg["id"],
            err_code or "invalid_image_format",
            err_msg or t(lang, "backend_widgets.errors.unsupported_or_oversized_image"),
        )
        return

    # Re-verify live runtime_data after awaiting base64 executor jobs in case entry unloaded.
    coord = _live_coordinator(entry)
    if coord is None:
        connection.send_error(
            msg["id"],
            "growbox_not_found",
            t(lang, "backend_widgets.errors.growbox_not_found"),
        )
        return

    raw_title = msg.get("title")
    title = raw_title if isinstance(raw_title, str) else None
    raw_content = msg.get("content")
    content = raw_content if isinstance(raw_content, str) else ""
    raw_text = msg.get("text")
    text = raw_text if isinstance(raw_text, str) else None
    raw_body = msg.get("body")
    body = raw_body if isinstance(raw_body, str) else None
    raw_meta = msg.get("ai_metadata")
    ai_metadata: Mapping[str, object] = (
        raw_meta if isinstance(raw_meta, Mapping) else {"source": "ai"}
    )
    attach_camera = msg.get("attach_camera_snapshot") is True

    j_entry, snap_status, resolved_run_id = await coord.async_add_journal_entry(
        title=title,
        content=content,
        text=text,
        body=body,
        tags=(JOURNAL_TAG_AI_CHECK,),
        ai_metadata=ai_metadata,
        attach_snapshot=attach_camera,
        uploaded_photos=decoded_uploads or None,
    )

    result: SaveAiCheckJournalPayload = {
        "entry_id": j_entry.entry_id,
        "run_id": resolved_run_id,
        "timestamp_utc": j_entry.timestamp_utc.isoformat(),
        "run_day": j_entry.run_day,
        "content": j_entry.content,
        "snapshot_status": snap_status,
        "snapshot_paths": list(j_entry.snapshot_paths),
    }
    if j_entry.title is not None:
        result["title"] = j_entry.title
    connection.send_result(msg["id"], result)


@websocket_api.async_response
@_ws_action_boundary(WS_TYPE_SNOOZE_ACTION_HINT)
async def _ws_handle_snooze_action_hint(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Snooze or dismiss a live action hint for the resolved growbox."""
    lang = resolve_widget_language(hass, opt_str(msg.get("language")))
    code = opt_str(msg.get("code"))
    if code is None or code not in ACTION_HINT_CODE_SET:
        connection.send_error(
            msg["id"],
            "invalid_action_hint_code",
            t(lang, "backend_widgets.errors.unknown_action_hint"),
        )
        return
    entry = _resolve_entry_for_widget(
        hass,
        growbox=opt_str(msg.get("growbox")),
        entity_id=opt_str(msg.get("entity_id")),
    )
    coord = _live_coordinator(entry) if entry is not None else None
    if coord is None:
        connection.send_error(
            msg["id"],
            "growbox_not_found",
            t(lang, "backend_widgets.errors.growbox_not_found"),
        )
        return
    raw_mins = msg.get("snooze_minutes", DEFAULT_ACTION_HINT_SNOOZE_MINUTES)
    snooze_minutes = (
        int(raw_mins) if is_finite_number(raw_mins) else DEFAULT_ACTION_HINT_SNOOZE_MINUTES
    )
    dismiss = msg.get("dismiss") is True
    await coord.async_snooze_action_hint(
        code,
        snooze_minutes=snooze_minutes,
        dismiss=dismiss,
    )
    result: _SnoozeActionHintPayload = {
        "ok": True,
        "code": code,
        "dismissed": dismiss,
    }
    connection.send_result(msg["id"], result)


@websocket_api.require_admin
@websocket_api.async_response
@_ws_action_boundary(WS_TYPE_UPDATE_SETTING)
async def _ws_handle_update_setting(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Validate and apply a single scalar setting edit or reset (admin-only)."""
    if not connection_is_admin(connection):
        connection.send_error(msg["id"], websocket_api.ERR_UNAUTHORIZED, "Unauthorized")
        return
    lang = resolve_widget_language(hass, opt_str(msg.get("language")))
    key = opt_str(msg.get("key"))
    if key is None:
        connection.send_error(
            msg["id"],
            "unknown_setting",
            t(lang, "backend_widgets.errors.missing_setting_key"),
        )
        return
    payload = await async_update_setting_action(
        hass,
        key=key,
        value=msg.get("value"),
        reset=msg.get("reset") is True,
        entry_id=opt_str(msg.get("entry_id")),
        growbox=opt_str(msg.get("growbox")),
        language=lang,
    )
    connection.send_result(msg["id"], payload)


@websocket_api.require_admin
@websocket_api.async_response
@_ws_action_boundary(WS_TYPE_SET_SENSOR_CALIBRATION)
async def _ws_handle_set_sensor_calibration(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Validate and apply or clear a sensor calibration offset (admin-only)."""
    if not connection_is_admin(connection):
        connection.send_error(msg["id"], websocket_api.ERR_UNAUTHORIZED, "Unauthorized")
        return
    lang = resolve_widget_language(hass, opt_str(msg.get("language")))
    entity_id = opt_str(msg.get("entity_id"))
    if entity_id is None:
        connection.send_error(
            msg["id"],
            "unknown_sensor",
            t(lang, "backend_widgets.errors.unknown_sensor", entity_id=""),
        )
        return
    payload = await async_set_sensor_calibration_action(
        hass,
        entity_id=entity_id,
        offset=msg.get("offset"),
        calibrated_at=msg.get("calibrated_at"),
        clear=msg.get("clear") is True,
        entry_id=opt_str(msg.get("entry_id")),
        growbox=opt_str(msg.get("growbox")),
        language=lang,
    )
    connection.send_result(msg["id"], payload)


@websocket_api.require_admin
@callback
@_ws_action_boundary(WS_TYPE_EXPORT_SETTINGS)
def _ws_handle_export_settings(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Export pure scalar growbox settings without hardware entity IDs (admin-only)."""
    if not connection_is_admin(connection):
        connection.send_error(msg["id"], websocket_api.ERR_UNAUTHORIZED, "Unauthorized")
        return
    lang = resolve_widget_language(hass, opt_str(msg.get("language")))
    payload = build_export_settings_response(
        hass,
        entry_id=opt_str(msg.get("entry_id")),
        growbox=opt_str(msg.get("growbox")),
        language=lang,
    )
    connection.send_result(msg["id"], payload)


@websocket_api.require_admin
@websocket_api.async_response
@_ws_action_boundary(WS_TYPE_IMPORT_SETTINGS)
async def _ws_handle_import_settings(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Validate, preview, or apply imported scalar growbox settings (admin-only)."""
    if not connection_is_admin(connection):
        connection.send_error(msg["id"], websocket_api.ERR_UNAUTHORIZED, "Unauthorized")
        return
    lang = resolve_widget_language(hass, opt_str(msg.get("language")))
    raw_settings = msg.get("settings")
    if not isinstance(raw_settings, Mapping):
        connection.send_error(
            msg["id"],
            websocket_api.ERR_INVALID_FORMAT,
            t(lang, "backend_widgets.errors.invalid_settings_payload"),
        )
        return
    # Default to dry-run whenever dry_run is omitted or non-boolean so callers fail safe.
    raw_dry_run = msg.get("dry_run")
    dry_run = raw_dry_run if isinstance(raw_dry_run, bool) else True
    payload = await async_import_settings_action(
        hass,
        settings=raw_settings,
        dry_run=dry_run,
        entry_id=opt_str(msg.get("entry_id")),
        growbox=opt_str(msg.get("growbox")),
        language=lang,
    )
    connection.send_result(msg["id"], payload)


@websocket_api.require_admin
@websocket_api.async_response
@_ws_action_boundary(WS_TYPE_RESET_SETUP_RECOMMENDATIONS)
async def _ws_handle_reset_setup_recommendations(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Reset Setup Advisor hardware observation counters for one growbox (admin-only)."""
    if not connection_is_admin(connection):
        connection.send_error(msg["id"], websocket_api.ERR_UNAUTHORIZED, "Unauthorized")
        return
    lang = resolve_widget_language(hass, opt_str(msg.get("language")))
    entry = _resolve_entry_for_widget(
        hass,
        entry_id=opt_str(msg.get("entry_id")),
        growbox=opt_str(msg.get("growbox")),
        entity_id=opt_str(msg.get("entity_id")),
    )
    coord = _live_coordinator(entry) if entry is not None else None
    if entry is None or coord is None:
        connection.send_error(
            msg["id"],
            "growbox_not_found",
            t(lang, "backend_widgets.errors.growbox_not_found"),
        )
        return
    cleared_roles = await coord.async_reset_setup_recommendations()
    result: ResetSetupRecommendationsPayload = {
        "ok": True,
        "entry_id": entry.entry_id,
        "cleared_roles": cleared_roles,
    }
    connection.send_result(msg["id"], result)


@websocket_api.require_admin
@websocket_api.async_response
@_ws_action_boundary(WS_TYPE_ACKNOWLEDGE_FIRE_SHUTDOWN)
async def _ws_handle_acknowledge_fire_shutdown(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Manually acknowledge and clear a latched P0 fire shutdown (admin-only)."""
    if not connection_is_admin(connection):
        connection.send_error(msg["id"], websocket_api.ERR_UNAUTHORIZED, "Unauthorized")
        return
    lang = resolve_widget_language(hass, opt_str(msg.get("language")))
    entry = _resolve_entry_for_widget(
        hass,
        entry_id=opt_str(msg.get("entry_id")),
        growbox=opt_str(msg.get("growbox")),
        entity_id=opt_str(msg.get("entity_id")),
    )
    coord = _live_coordinator(entry) if entry is not None else None
    if entry is None or coord is None:
        connection.send_error(
            msg["id"],
            "growbox_not_found",
            t(lang, "backend_widgets.errors.growbox_not_found"),
        )
        return
    allow_unavailable = msg.get("allow_unavailable") is True
    await coord.async_acknowledge_fire_shutdown(allow_unavailable=allow_unavailable)
    result: AcknowledgeFireShutdownPayload = {"acknowledged": True}
    connection.send_result(msg["id"], result)


@websocket_api.require_admin
@websocket_api.async_response
async def _ws_handle_issue_report(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Build a strictly redacted GitHub bug-report URL (admin-only)."""
    if not connection_is_admin(connection):
        connection.send_error(msg["id"], websocket_api.ERR_UNAUTHORIZED, "Unauthorized")
        return
    await async_ensure_installation_type_cached(hass)
    url = build_issue_report_url(hass)
    result: IssueReportPayload = {
        "url": url,
        "growbox_count": len(_loaded_entries(hass)),
    }
    connection.send_result(msg["id"], result)
