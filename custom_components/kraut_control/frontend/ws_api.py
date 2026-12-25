"""Declarative Home Assistant WebSocket API command registration for KrautControl."""

from __future__ import annotations

import base64
import binascii
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import probatio as vol
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import entity_registry as er

from ..advisors.ai import AI_UPLOAD_MAX_BYTES, AI_UPLOAD_MAX_PHOTOS
from ..coercion import is_finite_number, is_strict_int, opt_str
from ..const import (
    DEFAULT_ACTION_HINT_SNOOZE_MINUTES,
    EXPORT_DIR_NAME,
    JOURNAL_TAG_AI_CHECK,
)
from ..engine import ACTION_HINT_CODE_SET
from ..i18n import t
from ..lung_room_siblings import lung_room_key
from ..media_source import store_ephemeral_ai_photo, validate_image_magic_bytes
from ..runs.snapshots import unique_run_media
from ..settings_catalog import SettingValidationError
from .const import (
    WS_TYPE_ACTUATOR_OVERVIEW,
    WS_TYPE_AI_UPLOAD_PHOTO,
    WS_TYPE_CAMERA_OVERVIEW,
    WS_TYPE_CLIMATE_TARGETS,
    WS_TYPE_CURING_OVERVIEW,
    WS_TYPE_DASHBOARD_CONFIG,
    WS_TYPE_EXPORT_SETTINGS,
    WS_TYPE_FIELD_GUIDE_CONFIG,
    WS_TYPE_GROWBOX_OVERVIEW,
    WS_TYPE_IMPORT_SETTINGS,
    WS_TYPE_IRRIGATION_OVERVIEW,
    WS_TYPE_JOURNAL,
    WS_TYPE_LIGHT_CYCLE,
    WS_TYPE_NAV_SUMMARY,
    WS_TYPE_PHASE_TIP,
    WS_TYPE_RUN_OVERVIEW,
    WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL,
    WS_TYPE_SETTINGS_CATALOG,
    WS_TYPE_SNOOZE_ACTION_HINT,
    WS_TYPE_STATUS_TELEMETRY,
    WS_TYPE_SUBSCRIBE_ACTUATOR_OVERVIEW,
    WS_TYPE_SUBSCRIBE_CAMERA_OVERVIEW,
    WS_TYPE_SUBSCRIBE_CLIMATE_TARGETS,
    WS_TYPE_SUBSCRIBE_CURING_OVERVIEW,
    WS_TYPE_SUBSCRIBE_GROWBOX_OVERVIEW,
    WS_TYPE_SUBSCRIBE_IRRIGATION_OVERVIEW,
    WS_TYPE_SUBSCRIBE_JOURNAL,
    WS_TYPE_SUBSCRIBE_LIGHT_CYCLE,
    WS_TYPE_SUBSCRIBE_NAV_SUMMARY,
    WS_TYPE_SUBSCRIBE_PHASE_TIP,
    WS_TYPE_SUBSCRIBE_RUN_OVERVIEW,
    WS_TYPE_SUBSCRIBE_SETTINGS_CATALOG,
    WS_TYPE_SUBSCRIBE_STATUS_TELEMETRY,
    WS_TYPE_UPDATE_SETTING,
)
from .dashboard import (
    build_dashboard_config,
    build_field_guide_payload,
    build_section_config,
    build_view_config,
)
from .subscriptions import (
    ALL_SUBSCRIPTION_TOPICS,
    FRONTEND_TOPIC_CONFIG,
    FRONTEND_TOPIC_JOURNAL,
    FRONTEND_TOPIC_TICK,
    FrontendUpdateTopic,
    subscribe_widget_payload,
)
from .widgets import (
    async_import_settings_action,
    async_update_setting_action,
    build_actuator_overview_response,
    build_camera_overview_response,
    build_climate_targets_response,
    build_curing_overview_response,
    build_export_settings_response,
    build_growbox_overview_response,
    build_irrigation_overview_response,
    build_journal_response,
    build_light_cycle_response,
    build_nav_summary_response,
    build_phase_tip_response,
    build_run_overview_response,
    build_settings_catalog_response,
    build_status_telemetry_response,
    resolve_active_timelapse_rel_paths,
)
from .widgets.climate import resolve_default_lung_room_entry
from .widgets.common import (
    _loaded_entries,
    _resolve_entry_for_widget,
    _resolve_entry_in_list,
    resolve_widget_language,
)

_TICK_ONLY_TOPICS: frozenset[FrontendUpdateTopic] = frozenset({FRONTEND_TOPIC_TICK})
_TICK_AND_JOURNAL_TOPICS: frozenset[FrontendUpdateTopic] = frozenset(
    {FRONTEND_TOPIC_TICK, FRONTEND_TOPIC_JOURNAL}
)
_CONFIG_ONLY_TOPICS: frozenset[FrontendUpdateTopic] = frozenset({FRONTEND_TOPIC_CONFIG})


def _resolve_default_widget_entry_id(
    hass: HomeAssistant,
    kwargs: Mapping[str, Any],
) -> str | None:
    """Resolve the target growbox entry_id synchronously for a widget subscription."""
    entry = _resolve_entry_for_widget(
        hass,
        growbox=opt_str(kwargs.get("growbox")),
        entity_id=opt_str(kwargs.get("entity_id")),
    )
    return entry.entry_id if entry is not None else None


def _resolve_climate_targets_entry_ids(
    hass: HomeAssistant,
    kwargs: Mapping[str, Any],
) -> frozenset[str] | None:
    """Scope climate_targets to one tent, or to all tents sharing the target Lung Room."""
    raw_scope = (opt_str(kwargs.get("scope")) or "growbox").lower().replace("-", "_")
    loaded = _loaded_entries(hass)
    if not loaded:
        return None
    growbox = opt_str(kwargs.get("growbox"))
    entity_id = opt_str(kwargs.get("entity_id"))
    entity_reg = er.async_get(hass) if entity_id else None
    entry = _resolve_entry_in_list(
        loaded,
        growbox=growbox,
        entity_id=entity_id,
        entity_reg=entity_reg,
    )
    if raw_scope != "lung_room":
        return frozenset({entry.entry_id}) if entry is not None else None
    if (
        entry is not None
        and entry.runtime_data.coordinator.lung_room_subentry is None
        and growbox is None
        and entity_id is None
    ):
        entry = resolve_default_lung_room_entry(loaded)
    if entry is None:
        return None
    lung_sub = entry.runtime_data.coordinator.lung_room_subentry
    if lung_sub is None:
        return frozenset({entry.entry_id})
    target_key = entry.runtime_data.coordinator.room_key or lung_room_key(lung_sub)
    members = frozenset(
        member.entry_id
        for member in loaded
        if (m_sub := member.runtime_data.coordinator.lung_room_subentry) is not None
        and (member.runtime_data.coordinator.room_key or lung_room_key(m_sub)) == target_key
    )
    return members or frozenset({entry.entry_id})


def _resolve_settings_catalog_entry_id(
    hass: HomeAssistant,
    kwargs: Mapping[str, Any],
) -> str | None:
    """Scope settings_catalog subscriptions to one growbox when growbox/scope='growbox' is set."""
    growbox = opt_str(kwargs.get("growbox"))
    if growbox is not None:
        entry = _resolve_entry_for_widget(hass, growbox=growbox)
        return entry.entry_id if entry is not None else None
    raw_scope = (opt_str(kwargs.get("scope")) or "all").lower().replace("-", "_")
    if raw_scope == "growbox":
        loaded = _loaded_entries(hass)
        return loaded[0].entry_id if loaded else None
    return None


def _existing_files(export_root: Path, rel_paths: tuple[str, ...]) -> set[str]:
    return {rel for rel in rel_paths if (export_root / rel).is_file()}


def _active_timelapse_cache_key(
    hass: HomeAssistant,
    *,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> tuple[tuple[str, ...], int] | None:
    rel_paths = resolve_active_timelapse_rel_paths(hass, growbox=growbox, entity_id=entity_id)
    if not rel_paths:
        return None
    entry = _resolve_entry_for_widget(hass, growbox=growbox, entity_id=entity_id)
    count = (
        len(unique_run_media(entry.runtime_data.coordinator.stored_state.current_run_journal))
        if entry is not None
        else 0
    )
    return rel_paths, count


async def _resolve_existing_active_timelapses(
    hass: HomeAssistant,
    *,
    growbox: str | None = None,
    entity_id: str | None = None,
    timelapse_cache: dict[str, Any] | None = None,
) -> set[str]:
    """Probe active timelapse GIF existence off the event loop with per-subscription caching."""
    active_tl_paths: set[str] = set()
    cache_key = _active_timelapse_cache_key(
        hass,
        growbox=growbox,
        entity_id=entity_id,
    )
    if cache_key is not None:
        rel_paths = cache_key[0]
        start_epoch = int(timelapse_cache.get("epoch", 0)) if timelapse_cache is not None else 0
        if (
            timelapse_cache is not None
            and timelapse_cache.get("cached_epoch") == start_epoch
            and timelapse_cache.get("key") == cache_key
        ):
            active_tl_paths = set(timelapse_cache.get("paths") or ())
        else:
            export_root = Path(hass.config.path(EXPORT_DIR_NAME))
            active_tl_paths = await hass.async_add_executor_job(
                _existing_files, export_root, rel_paths
            )
            # Only populate cache if no concurrent non-tick signal bumped epoch while stat() ran.
            if timelapse_cache is not None and int(timelapse_cache.get("epoch", 0)) == start_epoch:
                timelapse_cache["key"] = cache_key
                timelapse_cache["paths"] = tuple(sorted(active_tl_paths))
                timelapse_cache["cached_epoch"] = start_epoch
    elif timelapse_cache is not None:
        timelapse_cache["key"] = None
        timelapse_cache["paths"] = ()
        timelapse_cache["cached_epoch"] = int(timelapse_cache.get("epoch", 0))
    return active_tl_paths


@dataclass(frozen=True, slots=True)
class WidgetCommandSpec:
    """Declarative specification generating both one-shot and push-subscription WS commands."""

    ws_type: str
    builder: Callable[..., Mapping[str, Any]]
    subscribe_type: str | None = None
    include_entity_id: bool = True
    extra_fields: tuple[tuple[str, str | None], ...] = ()
    topics: frozenset[FrontendUpdateTopic] = ALL_SUBSCRIPTION_TOPICS
    cache_timelapse: bool = False
    require_admin: bool = False
    entry_id_resolver: Callable[[HomeAssistant, Mapping[str, Any]], str | None] | None = None
    entry_ids_resolver: (
        Callable[[HomeAssistant, Mapping[str, Any]], frozenset[str] | None] | None
    ) = None


WIDGET_COMMAND_SPECS: tuple[WidgetCommandSpec, ...] = (
    WidgetCommandSpec(
        ws_type=WS_TYPE_FIELD_GUIDE_CONFIG,
        builder=build_field_guide_payload,
        include_entity_id=False,
    ),
    WidgetCommandSpec(
        ws_type=WS_TYPE_PHASE_TIP,
        subscribe_type=WS_TYPE_SUBSCRIBE_PHASE_TIP,
        builder=build_phase_tip_response,
        topics=_TICK_ONLY_TOPICS,
    ),
    WidgetCommandSpec(
        ws_type=WS_TYPE_LIGHT_CYCLE,
        subscribe_type=WS_TYPE_SUBSCRIBE_LIGHT_CYCLE,
        builder=build_light_cycle_response,
        topics=_TICK_ONLY_TOPICS,
    ),
    WidgetCommandSpec(
        ws_type=WS_TYPE_ACTUATOR_OVERVIEW,
        subscribe_type=WS_TYPE_SUBSCRIBE_ACTUATOR_OVERVIEW,
        builder=build_actuator_overview_response,
        extra_fields=(("scope", "all"),),
        topics=_TICK_ONLY_TOPICS,
    ),
    WidgetCommandSpec(
        ws_type=WS_TYPE_JOURNAL,
        subscribe_type=WS_TYPE_SUBSCRIBE_JOURNAL,
        builder=build_journal_response,
        extra_fields=(("run_id", None),),
        topics=_TICK_AND_JOURNAL_TOPICS,
        cache_timelapse=True,
    ),
    WidgetCommandSpec(
        ws_type=WS_TYPE_NAV_SUMMARY,
        subscribe_type=WS_TYPE_SUBSCRIBE_NAV_SUMMARY,
        builder=build_nav_summary_response,
        topics=_TICK_AND_JOURNAL_TOPICS,
    ),
    WidgetCommandSpec(
        ws_type=WS_TYPE_CLIMATE_TARGETS,
        subscribe_type=WS_TYPE_SUBSCRIBE_CLIMATE_TARGETS,
        builder=build_climate_targets_response,
        extra_fields=(("scope", "growbox"),),
        topics=_TICK_ONLY_TOPICS,
        entry_ids_resolver=_resolve_climate_targets_entry_ids,
    ),
    WidgetCommandSpec(
        ws_type=WS_TYPE_IRRIGATION_OVERVIEW,
        subscribe_type=WS_TYPE_SUBSCRIBE_IRRIGATION_OVERVIEW,
        builder=build_irrigation_overview_response,
        topics=_TICK_ONLY_TOPICS,
    ),
    WidgetCommandSpec(
        ws_type=WS_TYPE_CURING_OVERVIEW,
        subscribe_type=WS_TYPE_SUBSCRIBE_CURING_OVERVIEW,
        builder=build_curing_overview_response,
        topics=_TICK_AND_JOURNAL_TOPICS,
    ),
    WidgetCommandSpec(
        ws_type=WS_TYPE_RUN_OVERVIEW,
        subscribe_type=WS_TYPE_SUBSCRIBE_RUN_OVERVIEW,
        builder=build_run_overview_response,
        topics=_TICK_AND_JOURNAL_TOPICS,
    ),
    WidgetCommandSpec(
        ws_type=WS_TYPE_GROWBOX_OVERVIEW,
        subscribe_type=WS_TYPE_SUBSCRIBE_GROWBOX_OVERVIEW,
        builder=build_growbox_overview_response,
        topics=_TICK_AND_JOURNAL_TOPICS,
    ),
    WidgetCommandSpec(
        ws_type=WS_TYPE_STATUS_TELEMETRY,
        subscribe_type=WS_TYPE_SUBSCRIBE_STATUS_TELEMETRY,
        builder=build_status_telemetry_response,
        topics=_TICK_ONLY_TOPICS,
    ),
    WidgetCommandSpec(
        ws_type=WS_TYPE_CAMERA_OVERVIEW,
        subscribe_type=WS_TYPE_SUBSCRIBE_CAMERA_OVERVIEW,
        builder=build_camera_overview_response,
        topics=_TICK_AND_JOURNAL_TOPICS,
        cache_timelapse=True,
    ),
    WidgetCommandSpec(
        ws_type=WS_TYPE_SETTINGS_CATALOG,
        subscribe_type=WS_TYPE_SUBSCRIBE_SETTINGS_CATALOG,
        builder=build_settings_catalog_response,
        include_entity_id=False,
        extra_fields=(("scope", "all"),),
        topics=_CONFIG_ONLY_TOPICS,
        require_admin=True,
        entry_id_resolver=_resolve_settings_catalog_entry_id,
    ),
)


def _widget_command_schema(ws_type: str, spec: WidgetCommandSpec) -> vol.Schema:
    fields: dict[Any, Any] = {
        vol.Required("type"): ws_type,
        vol.Optional("language"): str,
        vol.Optional("growbox"): str,
    }
    if spec.include_entity_id:
        fields[vol.Optional("entity_id")] = str
    for field_name, _default in spec.extra_fields:
        fields[vol.Optional(field_name)] = str
    return websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(fields)


def _extract_widget_kwargs(spec: WidgetCommandSpec, msg: Mapping[str, Any]) -> dict[str, Any]:
    kwargs: dict[str, Any] = {
        "language": opt_str(msg.get("language")),
        "growbox": opt_str(msg.get("growbox")),
    }
    if spec.include_entity_id:
        kwargs["entity_id"] = opt_str(msg.get("entity_id"))
    for field_name, default in spec.extra_fields:
        cleaned = opt_str(msg.get(field_name))
        kwargs[field_name] = cleaned if cleaned is not None else default
    return kwargs


async def _build_with_active_timelapses(
    hass: HomeAssistant,
    builder: Callable[..., Mapping[str, Any]],
    kwargs: Mapping[str, Any],
    *,
    timelapse_cache: dict[str, Any] | None = None,
) -> Mapping[str, Any]:
    """Probe active timelapse files off the event loop and pass them to ``builder``."""
    active_tl_paths = await _resolve_existing_active_timelapses(
        hass,
        growbox=kwargs.get("growbox"),
        entity_id=kwargs.get("entity_id"),
        timelapse_cache=timelapse_cache,
    )
    return builder(hass, **kwargs, active_timelapse_rel_paths=active_tl_paths)


def _make_oneshot_handler(
    spec: WidgetCommandSpec,
) -> websocket_api.WebSocketCommandHandler:
    builder = spec.builder
    if spec.cache_timelapse:

        @websocket_api.async_response
        async def _async_handler(
            hass: HomeAssistant,
            connection: websocket_api.ActiveConnection,
            msg: dict[str, Any],
        ) -> None:
            kwargs = _extract_widget_kwargs(spec, msg)
            connection.send_result(
                msg["id"],
                await _build_with_active_timelapses(hass, builder, kwargs),
            )

        return _async_handler

    @callback
    def _sync_handler(
        hass: HomeAssistant,
        connection: websocket_api.ActiveConnection,
        msg: dict[str, Any],
    ) -> None:
        kwargs = _extract_widget_kwargs(spec, msg)
        connection.send_result(msg["id"], builder(hass, **kwargs))

    return _sync_handler


def _make_subscribe_handler(
    spec: WidgetCommandSpec,
) -> websocket_api.WebSocketCommandHandler:
    resolver = spec.entry_id_resolver or _resolve_default_widget_entry_id
    ids_resolver = spec.entry_ids_resolver
    builder = spec.builder

    @callback
    def _sub_handler(
        hass: HomeAssistant,
        connection: websocket_api.ActiveConnection,
        msg: dict[str, Any],
    ) -> None:
        kwargs = _extract_widget_kwargs(spec, msg)
        resolve_ids = (lambda: ids_resolver(hass, kwargs)) if ids_resolver is not None else None
        resolve_id = None if ids_resolver is not None else (lambda: resolver(hass, kwargs))
        if spec.cache_timelapse:
            tl_cache: dict[str, Any] = {"epoch": 0, "cached_epoch": -1}

            def _mark_dirty() -> None:
                tl_cache["epoch"] = int(tl_cache.get("epoch", 0)) + 1

            subscribe_widget_payload(
                hass,
                connection,
                msg["id"],
                async_build_payload=lambda: _build_with_active_timelapses(
                    hass, builder, kwargs, timelapse_cache=tl_cache
                ),
                topics=spec.topics,
                on_non_tick_signal=_mark_dirty,
                resolve_target_entry_id=resolve_id,
                resolve_target_entry_ids=resolve_ids,
            )
            return

        subscribe_widget_payload(
            hass,
            connection,
            msg["id"],
            build_payload=lambda: builder(hass, **kwargs),
            topics=spec.topics,
            resolve_target_entry_id=resolve_id,
            resolve_target_entry_ids=resolve_ids,
        )

    return _sub_handler


@callback
def _ws_handle_dashboard_config(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Serve full dashboard, single view, or single section Lovelace configuration."""
    language = opt_str(msg.get("language"))
    growbox = opt_str(msg.get("growbox"))
    if (section := opt_str(msg.get("section"))) is not None:
        room = opt_str(msg.get("room"))
        raw_span = msg.get("column_span")
        col_span = raw_span if is_strict_int(raw_span) and raw_span > 0 else None
        connection.send_result(
            msg["id"],
            build_section_config(
                hass,
                section=section,
                growbox=growbox,
                room=room,
                language=language,
                column_span=col_span,
            ),
        )
        return
    if (view := opt_str(msg.get("view"))) is not None:
        connection.send_result(
            msg["id"],
            build_view_config(
                hass,
                view=view,
                growbox=growbox,
                language=language,
            ),
        )
        return
    ws_user = getattr(connection, "user", None)
    is_admin = bool(getattr(ws_user, "is_admin", False))
    connection.send_result(
        msg["id"],
        build_dashboard_config(hass, language=language, include_settings=is_admin),
    )


def _decode_base64_payload(raw_payload: str) -> bytes:
    return base64.b64decode(raw_payload, validate=True)


@websocket_api.async_response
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
    if err_code is not None or raw_bytes is None:
        connection.send_error(
            msg["id"],
            err_code or "invalid_image_format",
            err_msg or t(lang, "backend_widgets.errors.unsupported_or_oversized_image"),
        )
        return
    # Bind the ephemeral photo to the uploading HA user so other users cannot reference it.
    ws_user = getattr(connection, "user", None)
    owner_id = str(ws_user.id) if ws_user is not None and getattr(ws_user, "id", None) else None
    try:
        media_content_id, mime_type = store_ephemeral_ai_photo(
            hass,
            raw_bytes,
            owner_id=owner_id,
        )
    except ValueError as err:
        connection.send_error(
            msg["id"],
            str(err),
            t(lang, "backend_widgets.errors.unsupported_or_oversized_image"),
        )
        return
    connection.send_result(
        msg["id"],
        {
            "media_content_id": media_content_id,
            "media_content_type": mime_type,
            "bytes": len(raw_bytes),
        },
    )


async def _decode_validated_base64_image(
    hass: HomeAssistant,
    raw_in: Any,
    *,
    lang: str = "en",
) -> tuple[bytes | None, str | None, str | None]:
    """Decode and validate one base64/data-URI image payload under ``AI_UPLOAD_MAX_BYTES``."""
    max_encoded = ((AI_UPLOAD_MAX_BYTES * 4) // 3) + 16
    if not isinstance(raw_in, str) or len(raw_in) > max_encoded + 128:
        return None, "photo_size_exceeded", t(lang, "backend_widgets.errors.image_too_large")
    raw_payload = raw_in.strip()
    if raw_payload.startswith("data:") and ";base64," in raw_payload:
        raw_payload = raw_payload.split(";base64,", 1)[1].strip()
    if not raw_payload or len(raw_payload) > max_encoded:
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


@websocket_api.async_response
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

    text = str(msg.get("text") or "").strip()
    raw_body = msg.get("body")
    body = str(raw_body) if isinstance(raw_body, str) else None
    raw_meta = msg.get("ai_metadata")
    ai_metadata = raw_meta if isinstance(raw_meta, Mapping) else None
    attach_camera = bool(msg.get("attach_camera_snapshot", False))
    raw_uploads = msg.get("uploaded_photos")
    decoded_uploads: list[bytes] = []
    if isinstance(raw_uploads, list):
        if len(raw_uploads) > AI_UPLOAD_MAX_PHOTOS:
            connection.send_error(
                msg["id"],
                "photo_limit_exceeded",
                t(lang, "backend_widgets.errors.photo_limit_exceeded", max=AI_UPLOAD_MAX_PHOTOS),
            )
            return
        for raw_img in raw_uploads:
            raw_bytes, err_code, err_msg = await _decode_validated_base64_image(
                hass, raw_img, lang=lang
            )
            if err_code is not None or raw_bytes is None:
                connection.send_error(
                    msg["id"],
                    err_code or "invalid_image_format",
                    err_msg or t(lang, "backend_widgets.errors.unsupported_or_oversized_image"),
                )
                return
            decoded_uploads.append(raw_bytes)

    coord = entry.runtime_data.coordinator
    try:
        j_entry, snap_status, resolved_run_id = await coord.async_add_journal_entry(
            text=text,
            body=body,
            tags=(JOURNAL_TAG_AI_CHECK,),
            ai_metadata=ai_metadata if ai_metadata is not None else {"source": "ai"},
            attach_snapshot=attach_camera,
            uploaded_photos=decoded_uploads or None,
        )
    except ServiceValidationError as err:
        connection.send_error(
            msg["id"],
            err.translation_key or "validation_error",
            str(err),
        )
        return

    connection.send_result(
        msg["id"],
        {
            "entry_id": j_entry.entry_id,
            "run_id": resolved_run_id,
            "timestamp_utc": j_entry.timestamp_utc.isoformat(),
            "run_day": j_entry.run_day,
            "text": j_entry.text,
            "snapshot_status": snap_status,
            "snapshot_paths": list(j_entry.snapshot_paths),
        },
    )


@websocket_api.async_response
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
    if entry is None:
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
    dismiss = bool(msg.get("dismiss", False))
    await entry.runtime_data.coordinator.async_snooze_action_hint(
        code,
        snooze_minutes=snooze_minutes,
        dismiss=dismiss,
    )
    connection.send_result(
        msg["id"],
        {
            "ok": True,
            "code": code,
            "dismissed": dismiss,
        },
    )


@websocket_api.require_admin
@websocket_api.async_response
async def _ws_handle_update_setting(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Validate and apply a single scalar setting edit or reset (admin-only)."""
    key = opt_str(msg.get("key"))
    if key is None:
        connection.send_error(msg["id"], "unknown_setting", "Missing setting key.")
        return
    try:
        payload = await async_update_setting_action(
            hass,
            key=key,
            value=msg.get("value"),
            reset=bool(msg.get("reset", False)),
            entry_id=opt_str(msg.get("entry_id")),
            growbox=opt_str(msg.get("growbox")),
            language=opt_str(msg.get("language")),
        )
    except SettingValidationError as err:
        connection.send_error(msg["id"], err.code, err.message)
        return
    connection.send_result(msg["id"], payload)


@websocket_api.require_admin
@callback
def _ws_handle_export_settings(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Export pure scalar growbox settings without hardware entity IDs (admin-only)."""
    try:
        payload = build_export_settings_response(
            hass,
            entry_id=opt_str(msg.get("entry_id")),
            growbox=opt_str(msg.get("growbox")),
            language=opt_str(msg.get("language")),
        )
    except SettingValidationError as err:
        connection.send_error(msg["id"], err.code, err.message)
        return
    connection.send_result(msg["id"], payload)


@websocket_api.require_admin
@websocket_api.async_response
async def _ws_handle_import_settings(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Validate, preview, or apply imported scalar growbox settings (admin-only)."""
    raw_settings: Mapping[str, Any] = msg["settings"]
    try:
        payload = await async_import_settings_action(
            hass,
            settings=raw_settings,
            dry_run=bool(msg.get("dry_run", True)),
            entry_id=opt_str(msg.get("entry_id")),
            growbox=opt_str(msg.get("growbox")),
            language=opt_str(msg.get("language")),
        )
    except SettingValidationError as err:
        connection.send_error(msg["id"], err.code, err.message)
        return
    connection.send_result(msg["id"], payload)


def register_ws_commands(hass: HomeAssistant) -> None:
    """Register all one-shot and push-subscription KrautControl WebSocket commands."""
    websocket_api.async_register_command(
        hass,
        WS_TYPE_DASHBOARD_CONFIG,
        _ws_handle_dashboard_config,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_DASHBOARD_CONFIG,
                vol.Optional("language"): str,
                vol.Optional("view"): str,
                vol.Optional("section"): str,
                vol.Optional("growbox"): str,
                vol.Optional("room"): str,
                vol.Optional("column_span"): vol.All(vol.Coerce(int), vol.Range(min=1, max=4)),
            }
        ),
    )
    websocket_api.async_register_command(
        hass,
        WS_TYPE_AI_UPLOAD_PHOTO,
        _ws_handle_ai_upload_photo,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_AI_UPLOAD_PHOTO,
                vol.Required("data"): str,
                vol.Optional("language"): str,
            }
        ),
    )
    websocket_api.async_register_command(
        hass,
        WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL,
        _ws_handle_save_ai_check_to_journal,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL,
                vol.Required("text"): str,
                vol.Optional("body"): str,
                vol.Optional("ai_metadata"): dict,
                vol.Optional("growbox"): str,
                vol.Optional("entity_id"): str,
                vol.Optional("attach_camera_snapshot"): bool,
                vol.Optional("uploaded_photos"): [str],
                vol.Optional("language"): str,
            }
        ),
    )
    websocket_api.async_register_command(
        hass,
        WS_TYPE_SNOOZE_ACTION_HINT,
        _ws_handle_snooze_action_hint,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_SNOOZE_ACTION_HINT,
                vol.Required("code"): str,
                vol.Optional("growbox"): str,
                vol.Optional("entity_id"): str,
                vol.Optional("snooze_minutes"): int,
                vol.Optional("dismiss"): bool,
                vol.Optional("language"): str,
            }
        ),
    )
    websocket_api.async_register_command(
        hass,
        WS_TYPE_UPDATE_SETTING,
        _ws_handle_update_setting,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_UPDATE_SETTING,
                vol.Required("key"): str,
                vol.Optional("value"): object,
                vol.Optional("reset"): bool,
                vol.Optional("entry_id"): str,
                vol.Optional("growbox"): str,
                vol.Optional("language"): str,
            }
        ),
    )
    websocket_api.async_register_command(
        hass,
        WS_TYPE_EXPORT_SETTINGS,
        _ws_handle_export_settings,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_EXPORT_SETTINGS,
                vol.Optional("entry_id"): str,
                vol.Optional("growbox"): str,
                vol.Optional("language"): str,
            }
        ),
    )
    websocket_api.async_register_command(
        hass,
        WS_TYPE_IMPORT_SETTINGS,
        _ws_handle_import_settings,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_IMPORT_SETTINGS,
                vol.Required("settings"): dict,
                vol.Optional("dry_run"): bool,
                vol.Optional("entry_id"): str,
                vol.Optional("growbox"): str,
                vol.Optional("language"): str,
            }
        ),
    )
    for spec in WIDGET_COMMAND_SPECS:
        oneshot = _make_oneshot_handler(spec)
        if spec.require_admin:
            oneshot = websocket_api.require_admin(oneshot)
        websocket_api.async_register_command(
            hass,
            spec.ws_type,
            oneshot,
            _widget_command_schema(spec.ws_type, spec),
        )
        if spec.subscribe_type is not None:
            sub_handler = _make_subscribe_handler(spec)
            if spec.require_admin:
                sub_handler = websocket_api.require_admin(sub_handler)
            websocket_api.async_register_command(
                hass,
                spec.subscribe_type,
                sub_handler,
                _widget_command_schema(spec.subscribe_type, spec),
            )
