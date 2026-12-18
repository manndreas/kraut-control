"""Built-in Lovelace dashboard strategy and frontend helpers for KrautControl."""

from __future__ import annotations

import base64
import binascii
import json
from pathlib import Path
from typing import Any, override

import probatio as vol
from homeassistant.components import frontend, websocket_api
from homeassistant.components.frontend import DATA_EXTRA_MODULE_URL, add_extra_js_url
from homeassistant.components.http import StaticPathConfig
from homeassistant.components.lovelace.const import LOVELACE_DATA, MODE_YAML
from homeassistant.components.lovelace.dashboard import LovelaceConfig
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.json import cached_json_fragment, json_fragment

from ..const import (
    AI_UPLOAD_MAX_BYTES,
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    DASHBOARD_URL_PATH,
    DEFAULT_REGISTER_SIDEBAR_DASHBOARD,
    DOMAIN,
    EXPORT_DIR_NAME,
    FRONTEND_CHUNKS_STATIC_URL,
    FRONTEND_FIELD_GUIDE_LOCALE_URL,
    FRONTEND_FIELD_GUIDE_STATIC_URL,
    FRONTEND_STATIC_URL,
    WS_TYPE_ACTUATOR_OVERVIEW,
    WS_TYPE_AI_UPLOAD_PHOTO,
    WS_TYPE_CLIMATE_TARGETS,
    WS_TYPE_CURING_OVERVIEW,
    WS_TYPE_DASHBOARD_CONFIG,
    WS_TYPE_FIELD_GUIDE_CONFIG,
    WS_TYPE_GROWBOX_OVERVIEW,
    WS_TYPE_IRRIGATION_OVERVIEW,
    WS_TYPE_JOURNAL,
    WS_TYPE_LIGHT_CYCLE,
    WS_TYPE_NAV_SUMMARY,
    WS_TYPE_PHASE_TIP,
    WS_TYPE_RUN_OVERVIEW,
)
from ..media_source import store_ephemeral_ai_photo
from .dashboard import (
    build_dashboard_config,
    build_field_guide_payload,
    build_phase_tip_response,
    build_section_config,
    build_view_config,
    export_dashboard_yaml,
    status_tile_color,
)
from .export_zip_view import KrautControlExportZipView
from .snapshots_view import KrautControlSnapshotView
from .subscriptions import async_notify_frontend_update, register_subscription_commands
from .widgets import (
    build_actuator_overview_response,
    build_climate_targets_response,
    build_curing_overview_response,
    build_growbox_overview_response,
    build_irrigation_overview_response,
    build_journal_response,
    build_light_cycle_response,
    build_nav_summary_response,
    build_run_overview_response,
    resolve_active_timelapse_rel_path,
)

__all__ = [
    "KrautControlExportZipView",
    "KrautControlLovelaceDashboard",
    "KrautControlSnapshotView",
    "async_notify_frontend_update",
    "async_setup_frontend",
    "async_sync_sidebar_dashboard",
    "build_actuator_overview_response",
    "build_climate_targets_response",
    "build_curing_overview_response",
    "build_dashboard_config",
    "build_field_guide_payload",
    "build_growbox_overview_response",
    "build_irrigation_overview_response",
    "build_journal_response",
    "build_light_cycle_response",
    "build_nav_summary_response",
    "build_phase_tip_response",
    "build_run_overview_response",
    "build_section_config",
    "build_view_config",
    "export_dashboard_yaml",
    "status_tile_color",
]

_FRONTEND_DIR = Path(__file__).resolve().parent
_BUNDLE_DIR = _FRONTEND_DIR / "bundle"
_JS_FILE = _BUNDLE_DIR / "kraut-control-strategy.js"
_CHUNKS_DIR = _BUNDLE_DIR / "chunks"
_FIELD_GUIDE_LOCALE_DIR = _FRONTEND_DIR.parent / "locale" / "field_guide"
_REGISTERED_KEY = "kraut_control_frontend_registered"


def _read_manifest_version() -> str:
    """Read integration version from ``manifest.json`` inside an executor thread."""
    return str(
        json.loads((_FRONTEND_DIR.parent / "manifest.json").read_text(encoding="utf-8")).get(
            "version", "0"
        )
    )


class KrautControlLovelaceDashboard(LovelaceConfig):
    """Auto-updating Python-backed Lovelace dashboard registered in the HA sidebar."""

    @property
    @override
    def mode(self) -> str:
        """Return Lovelace configuration mode."""
        # MODE_YAML makes HA treat the Python-backed dashboard as read-only in the UI.
        return MODE_YAML

    @override
    async def async_get_info(self) -> dict[str, Any]:
        """Return dashboard metadata summary."""
        config = build_dashboard_config(self.hass)
        return {"mode": self.mode, "views": len(config.get("views", []))}

    @override
    async def async_load(self, force: bool) -> dict[str, Any]:
        """Generate the latest multi-tent Lovelace configuration."""
        del force
        return build_dashboard_config(self.hass)

    @override
    async def async_json(self, force: bool) -> json_fragment:
        """Return JSON-serialized Lovelace configuration fragment."""
        del force
        return cached_json_fragment(build_dashboard_config(self.hass))

    @callback
    def notify_updated(self) -> None:
        """Broadcast Lovelace update event so open browser tabs refresh immediately."""
        self._config_updated()


async def async_setup_frontend(hass: HomeAssistant) -> None:
    """Register WebSocket commands, HTTP views, and static frontend assets once."""
    if hass.data.get(_REGISTERED_KEY):
        return
    hass.data[_REGISTERED_KEY] = True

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
            }
        ),
    )
    websocket_api.async_register_command(
        hass,
        WS_TYPE_FIELD_GUIDE_CONFIG,
        _ws_handle_field_guide_config,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_FIELD_GUIDE_CONFIG,
                vol.Optional("language"): str,
                vol.Optional("growbox"): str,
            }
        ),
    )
    websocket_api.async_register_command(
        hass,
        WS_TYPE_PHASE_TIP,
        _ws_handle_phase_tip,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_PHASE_TIP,
                vol.Optional("language"): str,
                vol.Optional("growbox"): str,
                vol.Optional("entity_id"): str,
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
            }
        ),
    )
    websocket_api.async_register_command(
        hass,
        WS_TYPE_LIGHT_CYCLE,
        _ws_handle_light_cycle,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_LIGHT_CYCLE,
                vol.Optional("language"): str,
                vol.Optional("growbox"): str,
                vol.Optional("entity_id"): str,
            }
        ),
    )
    websocket_api.async_register_command(
        hass,
        WS_TYPE_ACTUATOR_OVERVIEW,
        _ws_handle_actuator_overview,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_ACTUATOR_OVERVIEW,
                vol.Optional("language"): str,
                vol.Optional("growbox"): str,
                vol.Optional("entity_id"): str,
                vol.Optional("scope"): str,
            }
        ),
    )
    websocket_api.async_register_command(
        hass,
        WS_TYPE_JOURNAL,
        _ws_handle_journal,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_JOURNAL,
                vol.Optional("language"): str,
                vol.Optional("growbox"): str,
                vol.Optional("entity_id"): str,
                vol.Optional("run_id"): str,
            }
        ),
    )
    websocket_api.async_register_command(
        hass,
        WS_TYPE_NAV_SUMMARY,
        _ws_handle_nav_summary,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_NAV_SUMMARY,
                vol.Optional("language"): str,
                vol.Optional("growbox"): str,
                vol.Optional("entity_id"): str,
            }
        ),
    )
    websocket_api.async_register_command(
        hass,
        WS_TYPE_CLIMATE_TARGETS,
        _ws_handle_climate_targets,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_CLIMATE_TARGETS,
                vol.Optional("language"): str,
                vol.Optional("growbox"): str,
                vol.Optional("entity_id"): str,
            }
        ),
    )
    websocket_api.async_register_command(
        hass,
        WS_TYPE_IRRIGATION_OVERVIEW,
        _ws_handle_irrigation_overview,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_IRRIGATION_OVERVIEW,
                vol.Optional("language"): str,
                vol.Optional("growbox"): str,
                vol.Optional("entity_id"): str,
            }
        ),
    )
    websocket_api.async_register_command(
        hass,
        WS_TYPE_CURING_OVERVIEW,
        _ws_handle_curing_overview,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_CURING_OVERVIEW,
                vol.Optional("language"): str,
                vol.Optional("growbox"): str,
                vol.Optional("entity_id"): str,
            }
        ),
    )
    websocket_api.async_register_command(
        hass,
        WS_TYPE_RUN_OVERVIEW,
        _ws_handle_run_overview,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_RUN_OVERVIEW,
                vol.Optional("language"): str,
                vol.Optional("growbox"): str,
                vol.Optional("entity_id"): str,
            }
        ),
    )
    websocket_api.async_register_command(
        hass,
        WS_TYPE_GROWBOX_OVERVIEW,
        _ws_handle_growbox_overview,
        websocket_api.BASE_COMMAND_MESSAGE_SCHEMA.extend(
            {
                vol.Required("type"): WS_TYPE_GROWBOX_OVERVIEW,
                vol.Optional("language"): str,
                vol.Optional("growbox"): str,
                vol.Optional("entity_id"): str,
            }
        ),
    )
    register_subscription_commands(hass)

    if getattr(hass, "http", None) is not None:
        hass.http.register_view(KrautControlSnapshotView())
        hass.http.register_view(KrautControlExportZipView())
        # Entrypoint JS and locales disable HTTP caching (cache-busted via ?v=); chunks are
        # content-hashed so immutable caching is safe. Field-guide URL aliases the same bundle.
        await hass.http.async_register_static_paths(
            [
                StaticPathConfig(
                    FRONTEND_STATIC_URL,
                    str(_JS_FILE),
                    cache_headers=False,
                ),
                StaticPathConfig(
                    FRONTEND_FIELD_GUIDE_STATIC_URL,
                    str(_JS_FILE),
                    cache_headers=False,
                ),
                StaticPathConfig(
                    FRONTEND_CHUNKS_STATIC_URL,
                    str(_CHUNKS_DIR),
                    cache_headers=True,
                ),
                StaticPathConfig(
                    FRONTEND_FIELD_GUIDE_LOCALE_URL,
                    str(_FIELD_GUIDE_LOCALE_DIR),
                    cache_headers=False,
                ),
            ]
        )

    # Only present when HA's frontend component is loaded; ?v= busts the unhashed entry JS.
    if DATA_EXTRA_MODULE_URL in hass.data:
        manifest_version = await hass.async_add_executor_job(_read_manifest_version)
        add_extra_js_url(hass, f"{FRONTEND_STATIC_URL}?v={manifest_version}")


async def async_sync_sidebar_dashboard(
    hass: HomeAssistant,
    *,
    unloading_entry_id: str | None = None,
    removing_entry_id: str | None = None,
) -> None:
    """Register, refresh, or remove the built-in KrautControl sidebar dashboard."""
    if LOVELACE_DATA not in hass.data:
        return

    lovelace_data = hass.data[LOVELACE_DATA]
    # Keep an enabled unloading entry while UNLOAD_IN_PROGRESS so config reloads do not
    # tear down and flicker the sidebar panel; removals and disables still exclude it.
    candidate_entries = [
        entry
        for entry in hass.config_entries.async_entries(DOMAIN)
        if entry.entry_id != removing_entry_id
        and entry.disabled_by is None
        and (
            (
                entry.entry_id != unloading_entry_id
                and getattr(entry, "runtime_data", None) is not None
            )
            or (
                entry.entry_id == unloading_entry_id
                and entry.state is ConfigEntryState.UNLOAD_IN_PROGRESS
            )
        )
    ]
    want_sidebar = any(
        bool(
            entry.options.get(
                CONF_REGISTER_SIDEBAR_DASHBOARD,
                DEFAULT_REGISTER_SIDEBAR_DASHBOARD,
            )
        )
        for entry in candidate_entries
    )

    existing = lovelace_data.dashboards.get(DASHBOARD_URL_PATH)
    if want_sidebar:
        # Never clobber a user-defined Lovelace dashboard or foreign panel at this URL path.
        if existing is not None and not isinstance(existing, KrautControlLovelaceDashboard):
            return
        if existing is None and frontend.async_panel_exists(hass, DASHBOARD_URL_PATH):
            return
        if isinstance(existing, KrautControlLovelaceDashboard):

            @callback
            def _notify_if_still_registered() -> None:
                current = lovelace_data.dashboards.get(DASHBOARD_URL_PATH)
                if isinstance(current, KrautControlLovelaceDashboard):
                    current.notify_updated()

            # Defer until panel sync finishes; re-check in case teardown won the same turn.
            hass.loop.call_soon(_notify_if_still_registered)
        else:
            lovelace_data.dashboards[DASHBOARD_URL_PATH] = KrautControlLovelaceDashboard(
                hass,
                DASHBOARD_URL_PATH,
                {
                    "title": "KrautControl",
                    "icon": "mdi:sprout",
                    "show_in_sidebar": True,
                    "require_admin": False,
                },
            )
        frontend.async_register_built_in_panel(
            hass,
            "lovelace",
            sidebar_title="KrautControl",
            sidebar_icon="mdi:sprout",
            frontend_url_path=DASHBOARD_URL_PATH,
            config={"mode": MODE_YAML},
            require_admin=False,
            show_in_sidebar=True,
            update=frontend.async_panel_exists(hass, DASHBOARD_URL_PATH),
        )
        return

    if isinstance(existing, KrautControlLovelaceDashboard):
        lovelace_data.dashboards.pop(DASHBOARD_URL_PATH, None)
        if frontend.async_panel_exists(hass, DASHBOARD_URL_PATH):
            frontend.async_remove_panel(hass, DASHBOARD_URL_PATH)


def _clean_opt_str(value: Any) -> str | None:
    return value.strip() if isinstance(value, str) and value.strip() else None


@callback
def _ws_handle_dashboard_config(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Serve full dashboard, single view, or single section Lovelace configuration."""
    language = _clean_opt_str(msg.get("language"))
    growbox = _clean_opt_str(msg.get("growbox"))
    if (section := _clean_opt_str(msg.get("section"))) is not None:
        room = _clean_opt_str(msg.get("room"))
        connection.send_result(
            msg["id"],
            build_section_config(
                hass,
                section=section,
                growbox=growbox,
                room=room,
                language=language,
            ),
        )
        return
    if (view := _clean_opt_str(msg.get("view"))) is not None:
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
    connection.send_result(msg["id"], build_dashboard_config(hass, language=language))


@callback
def _ws_handle_field_guide_config(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Serve live hydration config for standalone ``custom:kraut-control-field-guide-card``."""
    connection.send_result(
        msg["id"],
        build_field_guide_payload(
            hass,
            language=_clean_opt_str(msg.get("language")),
            growbox=_clean_opt_str(msg.get("growbox")),
        ),
    )


@callback
def _ws_handle_phase_tip(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Serve live contextual phase tips for ``custom:kraut-control-phase-tip-card``."""
    connection.send_result(
        msg["id"],
        build_phase_tip_response(
            hass,
            language=_clean_opt_str(msg.get("language")),
            growbox=_clean_opt_str(msg.get("growbox")),
            entity_id=_clean_opt_str(msg.get("entity_id")),
        ),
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
    # Reject oversized base64 / data-URI payloads before allocating or decoding in executor
    # (+16 for base64 padding/whitespace, +128 for an optional data:<mime>;base64, prefix).
    max_encoded = ((AI_UPLOAD_MAX_BYTES * 4) // 3) + 16
    raw_in = msg.get("data")
    if not isinstance(raw_in, str) or len(raw_in) > max_encoded + 128:
        connection.send_error(
            msg["id"],
            "photo_size_exceeded",
            "Image exceeds the 2 MB upload limit.",
        )
        return
    raw_payload = raw_in.strip()
    if raw_payload.startswith("data:") and ";base64," in raw_payload:
        raw_payload = raw_payload.split(";base64,", 1)[1].strip()
    if not raw_payload or len(raw_payload) > max_encoded:
        connection.send_error(
            msg["id"],
            "photo_size_exceeded",
            "Image exceeds the 2 MB upload limit.",
        )
        return
    try:
        raw_bytes = await hass.async_add_executor_job(_decode_base64_payload, raw_payload)
    except ValueError, binascii.Error:
        connection.send_error(
            msg["id"],
            "invalid_base64",
            "Invalid base64 image payload.",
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
            "Unsupported or oversized image (must be JPEG, PNG, or WebP <= 2 MB).",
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


@callback
def _ws_handle_light_cycle(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Serve live 24-hour photoperiod data for ``custom:kraut-control-light-cycle-card``."""
    connection.send_result(
        msg["id"],
        build_light_cycle_response(
            hass,
            language=_clean_opt_str(msg.get("language")),
            growbox=_clean_opt_str(msg.get("growbox")),
            entity_id=_clean_opt_str(msg.get("entity_id")),
        ),
    )


@callback
def _ws_handle_actuator_overview(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Serve live regulated devices & exclusion state for ``custom:kraut-control-actuators-card``."""
    connection.send_result(
        msg["id"],
        build_actuator_overview_response(
            hass,
            language=_clean_opt_str(msg.get("language")),
            growbox=_clean_opt_str(msg.get("growbox")),
            entity_id=_clean_opt_str(msg.get("entity_id")),
            scope=_clean_opt_str(msg.get("scope")) or "all",
        ),
    )


def _file_exists(path: Path) -> bool:
    return path.is_file()


@websocket_api.async_response
async def _ws_handle_journal(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Serve grow-journal entries, phase milestones, and authenticated photo URLs."""
    growbox = _clean_opt_str(msg.get("growbox"))
    entity_id = _clean_opt_str(msg.get("entity_id"))
    active_tl_exists = False
    rel_path = resolve_active_timelapse_rel_path(
        hass,
        growbox=growbox,
        entity_id=entity_id,
    )
    # Probe timelapse existence off the event loop before the sync response builder runs.
    if rel_path is not None:
        tl_file = Path(hass.config.path(EXPORT_DIR_NAME, rel_path))
        active_tl_exists = await hass.async_add_executor_job(_file_exists, tl_file)
    connection.send_result(
        msg["id"],
        build_journal_response(
            hass,
            language=_clean_opt_str(msg.get("language")),
            growbox=growbox,
            entity_id=entity_id,
            run_id=_clean_opt_str(msg.get("run_id")),
            active_timelapse_exists=active_tl_exists,
        ),
    )


@callback
def _ws_handle_nav_summary(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Serve live subview navigation counters for ``custom:kraut-control-nav-card``."""
    connection.send_result(
        msg["id"],
        build_nav_summary_response(
            hass,
            language=_clean_opt_str(msg.get("language")),
            growbox=_clean_opt_str(msg.get("growbox")),
            entity_id=_clean_opt_str(msg.get("entity_id")),
        ),
    )


@callback
def _ws_handle_climate_targets(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Serve live target bands and photoperiod windows for ``climate-chart-card``."""
    connection.send_result(
        msg["id"],
        build_climate_targets_response(
            hass,
            language=_clean_opt_str(msg.get("language")),
            growbox=_clean_opt_str(msg.get("growbox")),
            entity_id=_clean_opt_str(msg.get("entity_id")),
        ),
    )


@callback
def _ws_handle_irrigation_overview(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Serve live multi-zone irrigation & root-zone telemetry for ``irrigation-card``."""
    connection.send_result(
        msg["id"],
        build_irrigation_overview_response(
            hass,
            language=_clean_opt_str(msg.get("language")),
            growbox=_clean_opt_str(msg.get("growbox")),
            entity_id=_clean_opt_str(msg.get("entity_id")),
        ),
    )


@callback
def _ws_handle_curing_overview(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Serve live drying 60/60 & curing jar telemetry for ``curing-card``."""
    connection.send_result(
        msg["id"],
        build_curing_overview_response(
            hass,
            language=_clean_opt_str(msg.get("language")),
            growbox=_clean_opt_str(msg.get("growbox")),
            entity_id=_clean_opt_str(msg.get("entity_id")),
        ),
    )


@callback
def _ws_handle_run_overview(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Serve live run, energy/cost, and carbon-filter telemetry for ``run-card``."""
    connection.send_result(
        msg["id"],
        build_run_overview_response(
            hass,
            language=_clean_opt_str(msg.get("language")),
            growbox=_clean_opt_str(msg.get("growbox")),
            entity_id=_clean_opt_str(msg.get("entity_id")),
        ),
    )


@callback
def _ws_handle_growbox_overview(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Serve compact Mission-Control growbox telemetry for ``overview-card``."""
    connection.send_result(
        msg["id"],
        build_growbox_overview_response(
            hass,
            language=_clean_opt_str(msg.get("language")),
            growbox=_clean_opt_str(msg.get("growbox")),
            entity_id=_clean_opt_str(msg.get("entity_id")),
        ),
    )
