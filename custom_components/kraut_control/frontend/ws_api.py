"""Declarative Home Assistant WebSocket API command registration for KrautControl."""

from __future__ import annotations

import re
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from types import MappingProxyType
from typing import Any, Final, TypedDict

import probatio as vol
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import entity_registry as er

from ..auth import connection_is_admin
from ..coercion import is_strict_int, opt_str
from ..const import (
    EXPORT_DIR_NAME,
    MAX_JOURNAL_BODY_LENGTH,
    MAX_JOURNAL_CONTENT_LENGTH,
    MAX_JOURNAL_TEXT_LENGTH,
    MAX_JOURNAL_TITLE_LENGTH,
)
from ..lung_room_siblings import lung_room_key
from ..models import KrautControlConfigEntry
from ..runs.snapshots import unique_run_media
from ..settings_catalog import VALID_GROUP_KEYS
from .const import (
    WS_TYPE_ACKNOWLEDGE_FIRE_SHUTDOWN,
    WS_TYPE_ACTIVITY_HISTORY,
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
    WS_TYPE_ISSUE_REPORT,
    WS_TYPE_JOURNAL,
    WS_TYPE_LIGHT_CYCLE,
    WS_TYPE_NAV_SUMMARY,
    WS_TYPE_PHASE_TIP,
    WS_TYPE_RESET_SETUP_RECOMMENDATIONS,
    WS_TYPE_RUN_OVERVIEW,
    WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL,
    WS_TYPE_SET_SENSOR_CALIBRATION,
    WS_TYPE_SETTINGS_CATALOG,
    WS_TYPE_SNOOZE_ACTION_HINT,
    WS_TYPE_STATUS_TELEMETRY,
    WS_TYPE_SUBSCRIBE_ACTIVITY_HISTORY,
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
from .dashboard import build_field_guide_payload
from .subscriptions import (
    ALL_SUBSCRIPTION_TOPICS,
    FRONTEND_TOPIC_ACTIVITY,
    FRONTEND_TOPIC_ACTIVITY_MARKER,
    FRONTEND_TOPIC_CONFIG,
    FRONTEND_TOPIC_JOURNAL,
    FRONTEND_TOPIC_TICK,
    FrontendUpdateTopic,
    subscribe_widget_payload,
)
from .widgets import (
    async_build_activity_history_response,
    build_actuator_overview_response,
    build_camera_overview_response,
    build_climate_targets_response,
    build_curing_overview_response,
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
from .widgets.activity_history import (
    MAX_ACTIVITY_MAX_EVENTS,
    MIN_ACTIVITY_MAX_EVENTS,
    VALID_ACTIVITY_RANGES,
    VALID_ACTIVITY_SCOPES,
    resolve_activity_history_entry_ids,
)
from .widgets.climate import resolve_default_lung_room_entry
from .widgets.common import (
    _loaded_entries,
    _resolve_entry_for_widget,
    _resolve_entry_in_list,
)
from .ws_actions import (
    _MAX_COLUMN_SPAN as _MAX_COLUMN_SPAN,
)
from .ws_actions import (
    _MIN_COLUMN_SPAN as _MIN_COLUMN_SPAN,
)
from .ws_actions import (
    _decode_base64_payload as _decode_base64_payload,
)
from .ws_actions import (
    _decode_uploaded_photos as _decode_uploaded_photos,
)
from .ws_actions import (
    _decode_validated_base64_image as _decode_validated_base64_image,
)
from .ws_actions import (
    _live_coordinator as _live_coordinator,
)
from .ws_actions import (
    _send_ws_action_error as _send_ws_action_error,
)
from .ws_actions import (
    _SnoozeActionHintPayload as _SnoozeActionHintPayload,
)
from .ws_actions import (
    _strip_data_uri_prefix as _strip_data_uri_prefix,
)
from .ws_actions import (
    _ws_action_boundary as _ws_action_boundary,
)
from .ws_actions import (
    _ws_handle_acknowledge_fire_shutdown as _ws_handle_acknowledge_fire_shutdown,
)
from .ws_actions import (
    _ws_handle_ai_upload_photo as _ws_handle_ai_upload_photo,
)
from .ws_actions import (
    _ws_handle_dashboard_config as _ws_handle_dashboard_config,
)
from .ws_actions import (
    _ws_handle_export_settings as _ws_handle_export_settings,
)
from .ws_actions import (
    _ws_handle_import_settings as _ws_handle_import_settings,
)
from .ws_actions import (
    _ws_handle_issue_report as _ws_handle_issue_report,
)
from .ws_actions import (
    _ws_handle_reset_setup_recommendations as _ws_handle_reset_setup_recommendations,
)
from .ws_actions import (
    _ws_handle_save_ai_check_to_journal as _ws_handle_save_ai_check_to_journal,
)
from .ws_actions import (
    _ws_handle_set_sensor_calibration as _ws_handle_set_sensor_calibration,
)
from .ws_actions import (
    _ws_handle_snooze_action_hint as _ws_handle_snooze_action_hint,
)
from .ws_actions import (
    _ws_handle_update_setting as _ws_handle_update_setting,
)

__all__ = [
    "WIDGET_COMMAND_SPECS",
    "WidgetCommandSpec",
    "register_ws_commands",
]

_TICK_ONLY_TOPICS: Final[frozenset[FrontendUpdateTopic]] = frozenset({FRONTEND_TOPIC_TICK})
_TICK_AND_JOURNAL_TOPICS: Final[frozenset[FrontendUpdateTopic]] = frozenset(
    {FRONTEND_TOPIC_TICK, FRONTEND_TOPIC_JOURNAL}
)
_CONFIG_ONLY_TOPICS: Final[frozenset[FrontendUpdateTopic]] = frozenset({FRONTEND_TOPIC_CONFIG})
_ACTIVITY_ONLY_TOPICS: Final[frozenset[FrontendUpdateTopic]] = frozenset({FRONTEND_TOPIC_ACTIVITY})
_ACTIVITY_MARKER_ONLY_TOPICS: Final[frozenset[FrontendUpdateTopic]] = frozenset(
    {FRONTEND_TOPIC_ACTIVITY_MARKER}
)

_MAX_INT_STR_DIGITS: Final = 12
_MAX_LANGUAGE_LENGTH: Final = 32
_MAX_IDENTIFIER_LENGTH: Final = 256
_MAX_SELECTOR_LENGTH: Final = 64
_CONTROL_CHAR_RE: Final = re.compile(r"[\x00-\x1f\x7f]")
_MULTILINE_CONTROL_CHAR_RE: Final = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")

_DASHBOARD_VIEWS: Final[frozenset[str]] = frozenset(
    {
        "overview",
        "growbox",
        "journal",
        "devices",
        "activity",
        "lung_rooms",
        "field_guide",
        "settings",
    }
)
_DASHBOARD_SECTIONS: Final[frozenset[str]] = frozenset(
    {
        "overview",
        "cockpit",
        "camera",
        "canopy",
        "lighting",
        "light_cycle",
        "airflow",
        "actuators",
        "offsets",
        "irrigation",
        "drying_curing",
        "telemetry",
        "energy",
        "journal",
        "phase_tip",
        "activity",
        "field_guide",
        "lung_room",
        "settings",
    }
)
_ACTUATOR_SCOPES: Final[frozenset[str]] = frozenset({"all", "tent", "lung_room"})
_CLIMATE_TARGETS_SCOPES: Final[frozenset[str]] = frozenset({"growbox", "tent", "lung_room"})
_SETTINGS_CATALOG_SCOPES: Final[frozenset[str]] = (
    frozenset({"all", "global", "growbox"}) | VALID_GROUP_KEYS
)


def _bounded_ws_str(max_length: int, *, allow_newlines: bool = False) -> Callable[[object], str]:
    """Validate bounded string length and forbid unsafe ASCII control characters."""
    pattern = _MULTILINE_CONTROL_CHAR_RE if allow_newlines else _CONTROL_CHAR_RE

    def _validate(value: object) -> str:
        if not isinstance(value, str):
            raise vol.Invalid("Expected a string value")
        if len(value) > max_length:
            raise vol.Invalid(f"String exceeds maximum length of {max_length} characters")
        if pattern.search(value) is not None:
            raise vol.Invalid("String must not contain control characters")
        return value

    return _validate


def _optional_enum_str(allowed: frozenset[str], label: str) -> Callable[[object], str]:
    """Validate an optional selector string against ``allowed`` (normalizing case and hyphens)."""
    base = _bounded_ws_str(_MAX_SELECTOR_LENGTH)

    def _validate(value: object) -> str:
        text = base(value)
        cleaned = text.strip().lower().replace("-", "_")
        if cleaned and cleaned not in allowed:
            raise vol.Invalid(f"Unsupported {label}: {cleaned!r}")
        return text

    return _validate


_LANGUAGE_SCHEMA: Final = _bounded_ws_str(_MAX_LANGUAGE_LENGTH)
_IDENTIFIER_SCHEMA: Final = _bounded_ws_str(_MAX_IDENTIFIER_LENGTH)
_SELECTOR_SCHEMA: Final = _bounded_ws_str(_MAX_SELECTOR_LENGTH)
_VIEW_SCHEMA: Final = _optional_enum_str(_DASHBOARD_VIEWS, "view")
_SECTION_SCHEMA: Final = _optional_enum_str(_DASHBOARD_SECTIONS, "section")
_JOURNAL_TITLE_SCHEMA: Final = _bounded_ws_str(MAX_JOURNAL_TITLE_LENGTH)
_JOURNAL_CONTENT_SCHEMA: Final = _bounded_ws_str(MAX_JOURNAL_CONTENT_LENGTH, allow_newlines=True)
_JOURNAL_TEXT_SCHEMA: Final = _bounded_ws_str(MAX_JOURNAL_TEXT_LENGTH, allow_newlines=True)
_JOURNAL_BODY_SCHEMA: Final = _bounded_ws_str(MAX_JOURNAL_BODY_LENGTH, allow_newlines=True)

type _TimelapseCacheKey = tuple[tuple[str, ...], int]


class _TimelapseCache(TypedDict, total=False):
    """Per-subscription stat cache invalidated when non-tick signals bump ``epoch``."""

    epoch: int
    cached_epoch: int
    key: _TimelapseCacheKey | None
    paths: tuple[str, ...]


def _strict_int_validator(value: object) -> int:
    """Accept strict ``int`` values in probatio schemas while rejecting booleans."""
    if is_strict_int(value):
        return value
    raise vol.Invalid("expected integer")


def _coerce_strict_int(value: object) -> int:
    """Coerce an ``int`` or short ASCII digit string while rejecting booleans and floats."""
    if is_strict_int(value):
        return value
    if isinstance(value, str):
        stripped = value.strip()
        if (
            stripped
            and len(stripped) <= _MAX_INT_STR_DIGITS
            and stripped.isascii()
            and stripped.isdigit()
        ):
            return int(stripped)
    raise vol.Invalid("expected integer")


def _entry_lung_room_key(entry: KrautControlConfigEntry) -> str | None:
    """Return the canonical Lung Room key for a live entry, or ``None`` if unconfigured."""
    coord = _live_coordinator(entry)
    if coord is None or (lung_sub := coord.lung_room_subentry) is None:
        return None
    return opt_str(coord.room_key) or lung_room_key(lung_sub)


def _lung_room_member_entry_ids(
    loaded: Sequence[KrautControlConfigEntry],
    entry: KrautControlConfigEntry,
) -> frozenset[str]:
    """Return ``entry`` plus all loaded siblings sharing its Lung Room."""
    target_key = _entry_lung_room_key(entry)
    if target_key is None:
        return frozenset({entry.entry_id})
    return frozenset(
        {
            entry.entry_id,
            *(member.entry_id for member in loaded if _entry_lung_room_key(member) == target_key),
        }
    )


def _resolve_default_widget_entry_id(
    hass: HomeAssistant,
    kwargs: Mapping[str, object],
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
    kwargs: Mapping[str, object],
) -> frozenset[str] | None:
    """Scope climate_targets to one tent, or to all tents sharing the target Lung Room."""
    loaded = _loaded_entries(hass)
    if not loaded:
        return None
    growbox = opt_str(kwargs.get("growbox"))
    entity_id = opt_str(kwargs.get("entity_id"))
    entity_reg = er.async_get(hass) if entity_id is not None else None
    entry = _resolve_entry_in_list(
        loaded,
        growbox=growbox,
        entity_id=entity_id,
        entity_reg=entity_reg,
    )
    raw_scope = (opt_str(kwargs.get("scope")) or "growbox").lower().replace("-", "_")
    if raw_scope != "lung_room":
        return frozenset({entry.entry_id}) if entry is not None else None
    if (
        entry is not None
        and _entry_lung_room_key(entry) is None
        and growbox is None
        and entity_id is None
    ):
        entry = resolve_default_lung_room_entry(loaded)
    if entry is None:
        return None
    return _lung_room_member_entry_ids(loaded, entry)


def _resolve_settings_catalog_entry_id(
    hass: HomeAssistant,
    kwargs: Mapping[str, object],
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


def _is_existing_file(path: Path) -> bool:
    try:
        return path.is_file()
    except OSError:
        return False


def _existing_files(export_root: Path, rel_paths: tuple[str, ...]) -> set[str]:
    return {rel for rel in rel_paths if _is_existing_file(export_root / rel)}


def _active_timelapse_cache_key(
    hass: HomeAssistant,
    *,
    growbox: str | None = None,
    entity_id: str | None = None,
) -> _TimelapseCacheKey | None:
    rel_paths = resolve_active_timelapse_rel_paths(hass, growbox=growbox, entity_id=entity_id)
    if not rel_paths:
        return None
    entry = _resolve_entry_for_widget(hass, growbox=growbox, entity_id=entity_id)
    coord = _live_coordinator(entry) if entry is not None else None
    count = (
        len(unique_run_media(coord.stored_state.current_run_journal)) if coord is not None else 0
    )
    return rel_paths, count


async def _resolve_existing_active_timelapses(
    hass: HomeAssistant,
    *,
    growbox: str | None = None,
    entity_id: str | None = None,
    timelapse_cache: _TimelapseCache | None = None,
) -> set[str]:
    """Probe active timelapse GIF existence off the event loop with per-subscription caching."""
    cache_key = _active_timelapse_cache_key(hass, growbox=growbox, entity_id=entity_id)
    if cache_key is None:
        if timelapse_cache is not None:
            timelapse_cache["key"] = None
            timelapse_cache["paths"] = ()
            timelapse_cache["cached_epoch"] = timelapse_cache.get("epoch", 0)
        return set()

    rel_paths = cache_key[0]
    if timelapse_cache is None:
        export_root = Path(hass.config.path(EXPORT_DIR_NAME))
        return await hass.async_add_executor_job(_existing_files, export_root, rel_paths)

    start_epoch = timelapse_cache.get("epoch", 0)
    if (
        timelapse_cache.get("cached_epoch") == start_epoch
        and timelapse_cache.get("key") == cache_key
    ):
        return set(timelapse_cache.get("paths", ()))

    export_root = Path(hass.config.path(EXPORT_DIR_NAME))
    active_tl_paths = await hass.async_add_executor_job(_existing_files, export_root, rel_paths)
    # Only populate cache if no concurrent non-tick signal bumped epoch while stat() ran.
    if timelapse_cache.get("epoch", 0) == start_epoch:
        timelapse_cache["key"] = cache_key
        timelapse_cache["paths"] = tuple(sorted(active_tl_paths))
        timelapse_cache["cached_epoch"] = start_epoch
    return active_tl_paths


@dataclass(frozen=True, slots=True)
class WidgetCommandSpec:
    """Declarative specification generating both one-shot and push-subscription WS commands."""

    ws_type: str
    builder: Callable[..., Mapping[str, object]]
    subscribe_type: str | None = None
    include_entity_id: bool = True
    extra_fields: tuple[tuple[str, str | None], ...] = ()
    topics: frozenset[FrontendUpdateTopic] = ALL_SUBSCRIPTION_TOPICS
    cache_timelapse: bool = False
    require_admin: bool = False
    pass_is_admin: bool = False
    scope_allowlist: frozenset[str] | None = None
    entry_id_resolver: Callable[[HomeAssistant, Mapping[str, object]], str | None] | None = None
    entry_ids_resolver: (
        Callable[[HomeAssistant, Mapping[str, object]], frozenset[str] | None] | None
    ) = None


WIDGET_COMMAND_SPECS: Final[tuple[WidgetCommandSpec, ...]] = (
    WidgetCommandSpec(
        ws_type=WS_TYPE_FIELD_GUIDE_CONFIG,
        builder=build_field_guide_payload,
        include_entity_id=False,
        pass_is_admin=True,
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
        pass_is_admin=True,
        scope_allowlist=_ACTUATOR_SCOPES,
    ),
    WidgetCommandSpec(
        ws_type=WS_TYPE_JOURNAL,
        subscribe_type=WS_TYPE_SUBSCRIBE_JOURNAL,
        builder=build_journal_response,
        extra_fields=(("run_id", None),),
        topics=_TICK_AND_JOURNAL_TOPICS,
        cache_timelapse=True,
        pass_is_admin=True,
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
        scope_allowlist=_CLIMATE_TARGETS_SCOPES,
        entry_ids_resolver=_resolve_climate_targets_entry_ids,
    ),
    WidgetCommandSpec(
        ws_type=WS_TYPE_IRRIGATION_OVERVIEW,
        subscribe_type=WS_TYPE_SUBSCRIBE_IRRIGATION_OVERVIEW,
        builder=build_irrigation_overview_response,
        topics=_TICK_ONLY_TOPICS,
        pass_is_admin=True,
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
        pass_is_admin=True,
    ),
    WidgetCommandSpec(
        ws_type=WS_TYPE_GROWBOX_OVERVIEW,
        subscribe_type=WS_TYPE_SUBSCRIBE_GROWBOX_OVERVIEW,
        builder=build_growbox_overview_response,
        topics=_TICK_AND_JOURNAL_TOPICS,
        pass_is_admin=True,
    ),
    WidgetCommandSpec(
        ws_type=WS_TYPE_STATUS_TELEMETRY,
        subscribe_type=WS_TYPE_SUBSCRIBE_STATUS_TELEMETRY,
        builder=build_status_telemetry_response,
        topics=_TICK_ONLY_TOPICS,
        pass_is_admin=True,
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
        scope_allowlist=_SETTINGS_CATALOG_SCOPES,
        entry_id_resolver=_resolve_settings_catalog_entry_id,
    ),
)


def _widget_command_schema(ws_type: str, spec: WidgetCommandSpec) -> vol.Schema:
    fields: dict[vol.Marker, object] = {
        vol.Required("type"): ws_type,
        vol.Optional("language"): _LANGUAGE_SCHEMA,
        vol.Optional("growbox"): _IDENTIFIER_SCHEMA,
    }
    if spec.include_entity_id:
        fields[vol.Optional("entity_id")] = _IDENTIFIER_SCHEMA
    for field_name, _default in spec.extra_fields:
        if field_name == "scope" and spec.scope_allowlist is not None:
            fields[vol.Optional(field_name)] = _optional_enum_str(spec.scope_allowlist, "scope")
        else:
            fields[vol.Optional(field_name)] = _IDENTIFIER_SCHEMA
    return websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(fields)


def _extract_widget_kwargs(
    spec: WidgetCommandSpec, msg: Mapping[str, object]
) -> dict[str, str | None]:
    kwargs: dict[str, str | None] = {
        "language": opt_str(msg.get("language")),
        "growbox": opt_str(msg.get("growbox")),
    }
    if spec.include_entity_id:
        kwargs["entity_id"] = opt_str(msg.get("entity_id"))
    for field_name, default in spec.extra_fields:
        cleaned = opt_str(msg.get(field_name))
        kwargs[field_name] = cleaned if cleaned is not None else default
    return kwargs


async def _build_with_active_timelapses[T: Mapping[str, object]](
    hass: HomeAssistant,
    builder: Callable[..., T],
    kwargs: Mapping[str, object],
    *,
    timelapse_cache: _TimelapseCache | None = None,
    pass_is_admin: bool = False,
    connection: websocket_api.ActiveConnection | None = None,
) -> T:
    """Probe active timelapse files off the event loop and pass them to ``builder``."""
    active_tl_paths = await _resolve_existing_active_timelapses(
        hass,
        growbox=opt_str(kwargs.get("growbox")),
        entity_id=opt_str(kwargs.get("entity_id")),
        timelapse_cache=timelapse_cache,
    )
    if pass_is_admin and connection is not None:
        return builder(
            hass,
            **kwargs,
            active_timelapse_rel_paths=active_tl_paths,
            is_admin=connection_is_admin(connection),
        )
    return builder(hass, **kwargs, active_timelapse_rel_paths=active_tl_paths)


def _build_sync_widget_payload(
    spec: WidgetCommandSpec,
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    kwargs: Mapping[str, object],
) -> Mapping[str, object]:
    """Invoke a sync widget builder, re-evaluating live admin status on every build."""
    if spec.pass_is_admin:
        return spec.builder(hass, **kwargs, is_admin=connection_is_admin(connection))
    return spec.builder(hass, **kwargs)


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
                await _build_with_active_timelapses(
                    hass,
                    builder,
                    kwargs,
                    pass_is_admin=spec.pass_is_admin,
                    connection=connection,
                ),
            )

        handler: websocket_api.WebSocketCommandHandler = _async_handler
    else:

        @callback
        def _sync_handler(
            hass: HomeAssistant,
            connection: websocket_api.ActiveConnection,
            msg: dict[str, Any],
        ) -> None:
            if spec.require_admin and not connection_is_admin(connection):
                connection.send_error(msg["id"], websocket_api.ERR_UNAUTHORIZED, "Unauthorized")
                return
            kwargs = _extract_widget_kwargs(spec, msg)
            connection.send_result(
                msg["id"], _build_sync_widget_payload(spec, hass, connection, kwargs)
            )

        handler = _sync_handler

    return websocket_api.require_admin(handler) if spec.require_admin else handler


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
        if spec.require_admin and not connection_is_admin(connection):
            connection.send_error(msg["id"], websocket_api.ERR_UNAUTHORIZED, "Unauthorized")
            return
        kwargs = _extract_widget_kwargs(spec, msg)
        resolve_ids = (lambda: ids_resolver(hass, kwargs)) if ids_resolver is not None else None
        resolve_id = None if ids_resolver is not None else (lambda: resolver(hass, kwargs))
        is_authorized = (lambda: connection_is_admin(connection)) if spec.require_admin else None
        if spec.cache_timelapse:
            tl_cache: _TimelapseCache = {"epoch": 0, "cached_epoch": -1}

            def _mark_dirty() -> None:
                tl_cache["epoch"] = tl_cache.get("epoch", 0) + 1

            subscribe_widget_payload(
                hass,
                connection,
                msg["id"],
                async_build_payload=lambda: _build_with_active_timelapses(
                    hass,
                    builder,
                    kwargs,
                    timelapse_cache=tl_cache,
                    pass_is_admin=spec.pass_is_admin,
                    connection=connection,
                ),
                topics=spec.topics,
                on_non_tick_signal=_mark_dirty,
                resolve_target_entry_id=resolve_id,
                resolve_target_entry_ids=resolve_ids,
                is_authorized=is_authorized,
            )
            return

        subscribe_widget_payload(
            hass,
            connection,
            msg["id"],
            build_payload=lambda: _build_sync_widget_payload(spec, hass, connection, kwargs),
            topics=spec.topics,
            resolve_target_entry_id=resolve_id,
            resolve_target_entry_ids=resolve_ids,
            is_authorized=is_authorized,
        )

    return websocket_api.require_admin(_sub_handler) if spec.require_admin else _sub_handler


_ACTIVITY_HISTORY_SCHEMA_FIELDS: Final[Mapping[vol.Marker, object]] = MappingProxyType(
    {
        vol.Optional("scope"): _optional_enum_str(VALID_ACTIVITY_SCOPES, "scope"),
        vol.Optional("range"): _optional_enum_str(VALID_ACTIVITY_RANGES, "range"),
        vol.Optional("growbox"): _IDENTIFIER_SCHEMA,
        vol.Optional("room"): _IDENTIFIER_SCHEMA,
        vol.Optional("entity_id"): _IDENTIFIER_SCHEMA,
        vol.Optional("include_linked_lung_room"): bool,
        vol.Optional("markers_only"): bool,
        vol.Optional("max_events"): vol.All(
            _strict_int_validator,
            vol.Range(min=MIN_ACTIVITY_MAX_EVENTS, max=MAX_ACTIVITY_MAX_EVENTS),
        ),
        vol.Optional("language"): _LANGUAGE_SCHEMA,
    }
)


def _extract_activity_history_kwargs(msg: Mapping[str, object]) -> dict[str, object]:
    """Extract normalized parameters for ``activity_history`` one-shot and subscription calls."""
    raw_max = msg.get("max_events")
    return {
        "scope": opt_str(msg.get("scope")),
        "range_key": opt_str(msg.get("range")),
        "growbox": opt_str(msg.get("growbox")),
        "room": opt_str(msg.get("room")),
        "entity_id": opt_str(msg.get("entity_id")),
        "include_linked_lung_room": bool(msg.get("include_linked_lung_room", False)),
        "markers_only": bool(msg.get("markers_only", False)),
        "max_events": raw_max if is_strict_int(raw_max) else None,
        "language": opt_str(msg.get("language")),
    }


@websocket_api.async_response
@_ws_action_boundary(WS_TYPE_ACTIVITY_HISTORY)
async def _ws_handle_activity_history(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Return one-shot unified activity history or compact climate-chart markers."""
    kwargs = _extract_activity_history_kwargs(msg)
    payload = await async_build_activity_history_response(
        hass,
        scope=opt_str(kwargs["scope"]),
        range_key=opt_str(kwargs["range_key"]),
        growbox=opt_str(kwargs["growbox"]),
        room=opt_str(kwargs["room"]),
        entity_id=opt_str(kwargs["entity_id"]),
        include_linked_lung_room=bool(kwargs["include_linked_lung_room"]),
        markers_only=bool(kwargs["markers_only"]),
        max_events=kwargs["max_events"] if is_strict_int(kwargs["max_events"]) else None,
        language=opt_str(kwargs["language"]),
    )
    connection.send_result(msg["id"], payload)


@callback
def _ws_handle_subscribe_activity_history(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Subscribe to live activity-history or chart-marker push updates."""
    kwargs = _extract_activity_history_kwargs(msg)
    markers_only = bool(kwargs["markers_only"])
    topics = _ACTIVITY_MARKER_ONLY_TOPICS if markers_only else _ACTIVITY_ONLY_TOPICS
    subscribe_widget_payload(
        hass,
        connection,
        msg["id"],
        async_build_payload=lambda: async_build_activity_history_response(
            hass,
            scope=opt_str(kwargs["scope"]),
            range_key=opt_str(kwargs["range_key"]),
            growbox=opt_str(kwargs["growbox"]),
            room=opt_str(kwargs["room"]),
            entity_id=opt_str(kwargs["entity_id"]),
            include_linked_lung_room=bool(kwargs["include_linked_lung_room"]),
            markers_only=markers_only,
            max_events=kwargs["max_events"] if is_strict_int(kwargs["max_events"]) else None,
            language=opt_str(kwargs["language"]),
        ),
        topics=topics,
        resolve_target_entry_ids=lambda: resolve_activity_history_entry_ids(hass, kwargs),
    )


@dataclass(frozen=True, slots=True)
class _CustomCommandSpec:
    """Declarative registration spec for non-widget action and dashboard WS commands."""

    ws_type: str
    handler: websocket_api.WebSocketCommandHandler
    schema_fields: Mapping[vol.Marker, object]


_CUSTOM_COMMAND_SPECS: Final[tuple[_CustomCommandSpec, ...]] = (
    _CustomCommandSpec(
        ws_type=WS_TYPE_DASHBOARD_CONFIG,
        handler=_ws_handle_dashboard_config,
        schema_fields=MappingProxyType(
            {
                vol.Required("type"): WS_TYPE_DASHBOARD_CONFIG,
                vol.Optional("language"): _LANGUAGE_SCHEMA,
                vol.Optional("view"): _VIEW_SCHEMA,
                vol.Optional("section"): _SECTION_SCHEMA,
                vol.Optional("growbox"): _IDENTIFIER_SCHEMA,
                vol.Optional("room"): _IDENTIFIER_SCHEMA,
                vol.Optional("column_span"): vol.All(
                    _coerce_strict_int,
                    vol.Range(min=_MIN_COLUMN_SPAN, max=_MAX_COLUMN_SPAN),
                ),
            }
        ),
    ),
    _CustomCommandSpec(
        ws_type=WS_TYPE_AI_UPLOAD_PHOTO,
        handler=_ws_handle_ai_upload_photo,
        schema_fields=MappingProxyType(
            {
                vol.Required("type"): WS_TYPE_AI_UPLOAD_PHOTO,
                vol.Required("data"): str,
                vol.Optional("language"): _LANGUAGE_SCHEMA,
            }
        ),
    ),
    _CustomCommandSpec(
        ws_type=WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL,
        handler=_ws_handle_save_ai_check_to_journal,
        schema_fields=MappingProxyType(
            {
                vol.Required("type"): WS_TYPE_SAVE_AI_CHECK_TO_JOURNAL,
                vol.Optional("title"): vol.Any(None, _JOURNAL_TITLE_SCHEMA),
                vol.Optional("content"): _JOURNAL_CONTENT_SCHEMA,
                vol.Optional("text"): _JOURNAL_TEXT_SCHEMA,
                vol.Optional("body"): _JOURNAL_BODY_SCHEMA,
                vol.Optional("ai_metadata"): dict,
                vol.Optional("growbox"): _IDENTIFIER_SCHEMA,
                vol.Optional("entity_id"): _IDENTIFIER_SCHEMA,
                vol.Optional("attach_camera_snapshot"): bool,
                vol.Optional("uploaded_photos"): [str],
                vol.Optional("language"): _LANGUAGE_SCHEMA,
            }
        ),
    ),
    _CustomCommandSpec(
        ws_type=WS_TYPE_SNOOZE_ACTION_HINT,
        handler=_ws_handle_snooze_action_hint,
        schema_fields=MappingProxyType(
            {
                vol.Required("type"): WS_TYPE_SNOOZE_ACTION_HINT,
                vol.Required("code"): _SELECTOR_SCHEMA,
                vol.Optional("growbox"): _IDENTIFIER_SCHEMA,
                vol.Optional("entity_id"): _IDENTIFIER_SCHEMA,
                vol.Optional("snooze_minutes"): _strict_int_validator,
                vol.Optional("dismiss"): bool,
                vol.Optional("language"): _LANGUAGE_SCHEMA,
            }
        ),
    ),
    _CustomCommandSpec(
        ws_type=WS_TYPE_UPDATE_SETTING,
        handler=_ws_handle_update_setting,
        schema_fields=MappingProxyType(
            {
                vol.Required("type"): WS_TYPE_UPDATE_SETTING,
                vol.Required("key"): _IDENTIFIER_SCHEMA,
                vol.Optional("value"): object,
                vol.Optional("reset"): bool,
                vol.Optional("entry_id"): _IDENTIFIER_SCHEMA,
                vol.Optional("growbox"): _IDENTIFIER_SCHEMA,
                vol.Optional("language"): _LANGUAGE_SCHEMA,
            }
        ),
    ),
    _CustomCommandSpec(
        ws_type=WS_TYPE_SET_SENSOR_CALIBRATION,
        handler=_ws_handle_set_sensor_calibration,
        schema_fields=MappingProxyType(
            {
                vol.Required("type"): WS_TYPE_SET_SENSOR_CALIBRATION,
                vol.Optional("entry_id"): _IDENTIFIER_SCHEMA,
                vol.Optional("growbox"): _IDENTIFIER_SCHEMA,
                vol.Required("entity_id"): _IDENTIFIER_SCHEMA,
                vol.Optional("offset"): vol.Any(None, int, float),
                vol.Optional("calibrated_at"): vol.Any(None, _SELECTOR_SCHEMA),
                vol.Optional("clear", default=False): bool,
                vol.Optional("language"): _LANGUAGE_SCHEMA,
            }
        ),
    ),
    _CustomCommandSpec(
        ws_type=WS_TYPE_EXPORT_SETTINGS,
        handler=_ws_handle_export_settings,
        schema_fields=MappingProxyType(
            {
                vol.Required("type"): WS_TYPE_EXPORT_SETTINGS,
                vol.Optional("entry_id"): _IDENTIFIER_SCHEMA,
                vol.Optional("growbox"): _IDENTIFIER_SCHEMA,
                vol.Optional("language"): _LANGUAGE_SCHEMA,
            }
        ),
    ),
    _CustomCommandSpec(
        ws_type=WS_TYPE_IMPORT_SETTINGS,
        handler=_ws_handle_import_settings,
        schema_fields=MappingProxyType(
            {
                vol.Required("type"): WS_TYPE_IMPORT_SETTINGS,
                vol.Required("settings"): dict,
                vol.Optional("dry_run"): bool,
                vol.Optional("entry_id"): _IDENTIFIER_SCHEMA,
                vol.Optional("growbox"): _IDENTIFIER_SCHEMA,
                vol.Optional("language"): _LANGUAGE_SCHEMA,
            }
        ),
    ),
    _CustomCommandSpec(
        ws_type=WS_TYPE_RESET_SETUP_RECOMMENDATIONS,
        handler=_ws_handle_reset_setup_recommendations,
        schema_fields=MappingProxyType(
            {
                vol.Required("type"): WS_TYPE_RESET_SETUP_RECOMMENDATIONS,
                vol.Optional("entry_id"): _IDENTIFIER_SCHEMA,
                vol.Optional("growbox"): _IDENTIFIER_SCHEMA,
                vol.Optional("entity_id"): _IDENTIFIER_SCHEMA,
                vol.Optional("language"): _LANGUAGE_SCHEMA,
            }
        ),
    ),
    _CustomCommandSpec(
        ws_type=WS_TYPE_ACKNOWLEDGE_FIRE_SHUTDOWN,
        handler=_ws_handle_acknowledge_fire_shutdown,
        schema_fields=MappingProxyType(
            {
                vol.Required("type"): WS_TYPE_ACKNOWLEDGE_FIRE_SHUTDOWN,
                vol.Optional("entry_id"): _IDENTIFIER_SCHEMA,
                vol.Optional("growbox"): _IDENTIFIER_SCHEMA,
                vol.Optional("entity_id"): _IDENTIFIER_SCHEMA,
                vol.Optional("allow_unavailable"): bool,
                vol.Optional("language"): _LANGUAGE_SCHEMA,
            }
        ),
    ),
    _CustomCommandSpec(
        ws_type=WS_TYPE_ISSUE_REPORT,
        handler=_ws_handle_issue_report,
        schema_fields=MappingProxyType(
            {
                vol.Required("type"): WS_TYPE_ISSUE_REPORT,
                vol.Optional("language"): _LANGUAGE_SCHEMA,
            }
        ),
    ),
    _CustomCommandSpec(
        ws_type=WS_TYPE_ACTIVITY_HISTORY,
        handler=_ws_handle_activity_history,
        schema_fields=MappingProxyType(
            {
                vol.Required("type"): WS_TYPE_ACTIVITY_HISTORY,
                **_ACTIVITY_HISTORY_SCHEMA_FIELDS,
            }
        ),
    ),
    _CustomCommandSpec(
        ws_type=WS_TYPE_SUBSCRIBE_ACTIVITY_HISTORY,
        handler=_ws_handle_subscribe_activity_history,
        schema_fields=MappingProxyType(
            {
                vol.Required("type"): WS_TYPE_SUBSCRIBE_ACTIVITY_HISTORY,
                **_ACTIVITY_HISTORY_SCHEMA_FIELDS,
            }
        ),
    ),
)


def register_ws_commands(hass: HomeAssistant) -> None:
    """Register all one-shot and push-subscription KrautControl WebSocket commands."""
    for custom_spec in _CUSTOM_COMMAND_SPECS:
        websocket_api.async_register_command(
            hass,
            custom_spec.ws_type,
            custom_spec.handler,
            websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(dict(custom_spec.schema_fields)),
        )
    for spec in WIDGET_COMMAND_SPECS:
        websocket_api.async_register_command(
            hass,
            spec.ws_type,
            _make_oneshot_handler(spec),
            _widget_command_schema(spec.ws_type, spec),
        )
        if spec.subscribe_type is not None:
            websocket_api.async_register_command(
                hass,
                spec.subscribe_type,
                _make_subscribe_handler(spec),
                _widget_command_schema(spec.subscribe_type, spec),
            )
