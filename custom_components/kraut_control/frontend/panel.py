"""Lovelace sidebar dashboard, HTTP views, and static asset registration for KrautControl."""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Final, Protocol, override, runtime_checkable

from homeassistant.components import frontend
from homeassistant.components.frontend import DATA_EXTRA_MODULE_URL, add_extra_js_url
from homeassistant.components.http import HomeAssistantView, StaticPathConfig
from homeassistant.components.lovelace.const import LOVELACE_DATA, MODE_YAML
from homeassistant.components.lovelace.dashboard import LovelaceConfig
from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.core import CALLBACK_TYPE, Event, HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.json import cached_json_fragment, json_fragment
from homeassistant.util.hass_dict import HassKey

from ..const import (
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    DEFAULT_REGISTER_SIDEBAR_DASHBOARD,
    DOMAIN,
)
from .const import (
    DASHBOARD_URL_PATH,
    FRONTEND_CHUNKS_STATIC_URL,
    FRONTEND_FIELD_GUIDE_LOCALE_URL,
    FRONTEND_STATIC_URL,
)
from .dashboard import build_dashboard_config
from .export_zip_view import KrautControlExportZipView
from .snapshots_view import KrautControlSnapshotView
from .subscriptions import async_notify_frontend_update

if TYPE_CHECKING:
    from homeassistant.components.lovelace import LovelaceData

_LOGGER: Final = logging.getLogger(__name__)
_FALLBACK_VERSION: Final = "0"
_SIDEBAR_TITLE: Final = "KrautControl"
_SIDEBAR_ICON: Final = "mdi:sprout"
_SIDEBAR_STRATEGY_TYPE: Final = f"custom:{DASHBOARD_URL_PATH}"

_FRONTEND_DIR: Final = Path(__file__).resolve().parent
_BUNDLE_DIR: Final = _FRONTEND_DIR / "bundle"
_JS_FILE: Path = _BUNDLE_DIR / "kraut-control-strategy.js"
_CHUNKS_DIR: Path = _BUNDLE_DIR / "chunks"
_FIELD_GUIDE_LOCALE_DIR: Path = _FRONTEND_DIR.parent / "locale" / "field_guide"
_MANIFEST_FILE: Path = _FRONTEND_DIR.parent / "manifest.json"

_STATIC_PATHS_REGISTERED_KEY: Final[HassKey[bool]] = HassKey(
    "kraut_control_frontend_static_paths_registered"
)
_REGISTERED_VIEWS_KEY: Final[HassKey[set[str]]] = HassKey("kraut_control_frontend_registered_views")
_EXTRA_JS_REGISTERED_KEY: Final[HassKey[bool]] = HassKey(
    "kraut_control_frontend_extra_js_registered"
)
_ASSET_REGISTRATION_LOCK_KEY: Final[HassKey[asyncio.Lock]] = HassKey(
    "kraut_control_frontend_asset_registration_lock"
)
_HTTP_VIEW_TYPES: Final[
    tuple[type[KrautControlSnapshotView] | type[KrautControlExportZipView], ...]
] = (
    KrautControlSnapshotView,
    KrautControlExportZipView,
)
_HTTP_VIEW_NAMES: Final[frozenset[str]] = frozenset(view_cls.name for view_cls in _HTTP_VIEW_TYPES)
_ER_SYNC_FIELDS: Final[frozenset[str]] = frozenset({"disabled_by", "name", "entity_id"})

# Delegate sidebar dashboard rendering to `ll-strategy-dashboard-kraut-control` so every
# connected browser builds views in its own Home Assistant profile language (`hass.locale.language`).
_SIDEBAR_STRATEGY_CONFIG: Final[dict[str, object]] = {
    "title": _SIDEBAR_TITLE,
    "strategy": {"type": _SIDEBAR_STRATEGY_TYPE},
}
_SIDEBAR_STRATEGY_JSON: Final[json_fragment] = cached_json_fragment(_SIDEBAR_STRATEGY_CONFIG)


@dataclass(frozen=True, slots=True)
class _BundleMetadata:
    """Filesystem probe results collected off the event loop for static asset setup."""

    version_token: str
    has_js_file: bool
    has_chunks_dir: bool
    has_locale_dir: bool


@runtime_checkable
class _SupportsStaticPaths(Protocol):
    """HTTP server subset exposing ``async_register_static_paths``."""

    async def async_register_static_paths(self, configs: list[StaticPathConfig]) -> None: ...


@runtime_checkable
class _SupportsRegisterView(Protocol):
    """HTTP server subset exposing ``register_view``."""

    def register_view(self, view: HomeAssistantView) -> None: ...


def _read_manifest_version(manifest_path: Path | None = None) -> str:
    """Read integration version from ``manifest.json`` inside an executor thread."""
    path = manifest_path if manifest_path is not None else _MANIFEST_FILE
    try:
        raw: object = json.loads(path.read_text(encoding="utf-8"))
    except OSError, ValueError:
        _LOGGER.warning("Failed reading integration manifest at %s", path)
        return _FALLBACK_VERSION
    if not isinstance(raw, dict):
        return _FALLBACK_VERSION
    version: object = raw.get("version")
    if not isinstance(version, str):
        return _FALLBACK_VERSION
    cleaned = version.strip()
    return cleaned or _FALLBACK_VERSION


def _read_bundle_metadata() -> _BundleMetadata:
    """Read cache-busting token (version + bundle hash) and asset presence in an executor."""
    manifest_version = _read_manifest_version()
    has_js_file = False
    digest = ""
    if _JS_FILE.is_file():
        try:
            digest = hashlib.sha256(_JS_FILE.read_bytes()).hexdigest()[:8]
            has_js_file = True
        except OSError:
            _LOGGER.warning("Failed reading frontend bundle at %s", _JS_FILE, exc_info=True)
    token = f"{manifest_version}-{digest}" if digest else manifest_version
    return _BundleMetadata(
        version_token=token,
        has_js_file=has_js_file,
        has_chunks_dir=_CHUNKS_DIR.is_dir(),
        has_locale_dir=_FIELD_GUIDE_LOCALE_DIR.is_dir(),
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
    async def async_get_info(self) -> dict[str, object]:
        """Return dashboard metadata summary."""
        config = build_dashboard_config(self.hass)
        return {"mode": self.mode, "views": len(config.get("views", ()))}

    @override
    async def async_load(self, force: bool) -> dict[str, object]:
        """Return the client-side Lovelace strategy envelope for per-user language rendering."""
        del force
        return {
            "title": _SIDEBAR_TITLE,
            "strategy": {"type": _SIDEBAR_STRATEGY_TYPE},
        }

    @override
    async def async_json(self, force: bool) -> json_fragment:
        """Return JSON-serialized Lovelace strategy envelope fragment."""
        del force
        return _SIDEBAR_STRATEGY_JSON

    @callback
    def notify_updated(self) -> None:
        """Broadcast Lovelace update event so open browser tabs refresh immediately."""
        self._config_updated()


def _get_asset_registration_lock(hass: HomeAssistant) -> asyncio.Lock:
    """Return the per-HA lock serializing static asset, view, and extra-JS registration."""
    lock = hass.data.get(_ASSET_REGISTRATION_LOCK_KEY)
    if lock is None:
        lock = asyncio.Lock()
        hass.data[_ASSET_REGISTRATION_LOCK_KEY] = lock
    return lock


def _views_registered(hass: HomeAssistant) -> bool:
    """Return True when every KrautControl HTTP view has been registered on ``hass``."""
    registered = hass.data.get(_REGISTERED_VIEWS_KEY)
    return registered is not None and _HTTP_VIEW_NAMES.issubset(registered)


def _needs_asset_registration(hass: HomeAssistant) -> bool:
    """Return True when static paths, HTTP views, or extra-JS URL still need registration."""
    return not (
        bool(hass.data.get(_STATIC_PATHS_REGISTERED_KEY))
        and _views_registered(hass)
        and bool(hass.data.get(_EXTRA_JS_REGISTERED_KEY))
    )


def _build_static_paths(metadata: _BundleMetadata) -> list[StaticPathConfig]:
    """Build static path registrations for bundle and locale assets present on disk."""
    # Entrypoint JS and locales disable HTTP caching (cache-busted via ?v=); chunks are
    # content-hashed so immutable caching is safe.
    static_paths: list[StaticPathConfig] = []
    if metadata.has_js_file:
        static_paths.append(
            StaticPathConfig(
                FRONTEND_STATIC_URL,
                str(_JS_FILE),
                cache_headers=False,
            )
        )
    else:
        _LOGGER.warning("Frontend bundle missing at %s; skipping static JS route", _JS_FILE)

    if metadata.has_locale_dir:
        static_paths.append(
            StaticPathConfig(
                FRONTEND_FIELD_GUIDE_LOCALE_URL,
                str(_FIELD_GUIDE_LOCALE_DIR),
                cache_headers=False,
            )
        )
    else:
        _LOGGER.warning(
            "Field Guide locale directory missing at %s; skipping static locale route",
            _FIELD_GUIDE_LOCALE_DIR,
        )

    if metadata.has_chunks_dir:
        static_paths.append(
            StaticPathConfig(
                FRONTEND_CHUNKS_STATIC_URL,
                str(_CHUNKS_DIR),
                cache_headers=True,
            )
        )
    return static_paths


async def _async_register_static_paths(
    hass: HomeAssistant,
    http: _SupportsStaticPaths,
    metadata: _BundleMetadata,
) -> None:
    """Register present static paths and mark registered only after HTTP succeeds."""
    static_paths = _build_static_paths(metadata)
    if not static_paths:
        return
    await http.async_register_static_paths(static_paths)
    hass.data[_STATIC_PATHS_REGISTERED_KEY] = True


def _register_pending_views(hass: HomeAssistant, http: object) -> None:
    """Register KrautControl HTTP views idempotently, recording each view only on success."""
    if not isinstance(http, _SupportsRegisterView):
        return
    registered = hass.data.get(_REGISTERED_VIEWS_KEY)
    if registered is None:
        registered = set()
        hass.data[_REGISTERED_VIEWS_KEY] = registered
    for view_cls in _HTTP_VIEW_TYPES:
        if view_cls.name in registered:
            continue
        http.register_view(view_cls())
        registered.add(view_cls.name)


async def _async_register_assets_locked(hass: HomeAssistant) -> None:
    """Register any pending HTTP static paths, views, and extra-JS URL under lock."""
    http: object = getattr(hass, "http", None)
    static_http = (
        http
        if not hass.data.get(_STATIC_PATHS_REGISTERED_KEY)
        and isinstance(http, _SupportsStaticPaths)
        else None
    )
    can_register_extra_js = (
        not hass.data.get(_EXTRA_JS_REGISTERED_KEY)
        and hass.data.get(DATA_EXTRA_MODULE_URL) is not None
    )

    if static_http is not None or can_register_extra_js:
        metadata = await hass.async_add_executor_job(_read_bundle_metadata)
        if static_http is not None:
            await _async_register_static_paths(hass, static_http, metadata)
        _register_pending_views(hass, http)
        if can_register_extra_js:
            # Only present when HA's frontend component is loaded; ?v= busts unhashed entry JS.
            add_extra_js_url(hass, f"{FRONTEND_STATIC_URL}?v={metadata.version_token}")
            hass.data[_EXTRA_JS_REGISTERED_KEY] = True
        return

    _register_pending_views(hass, http)


async def async_register_static_assets(hass: HomeAssistant) -> None:
    """Register HTTP views, static bundle paths, and the extra Lovelace JS module URL."""
    if not _needs_asset_registration(hass):
        return
    # Serialize concurrent setups across multi-tent entries so static routes, views, and
    # extra-JS URLs are registered once without duplicate aiohttp route collisions.
    async with _get_asset_registration_lock(hass):
        await _async_register_assets_locked(hass)


@callback
def _notify_registered_dashboard(hass: HomeAssistant) -> None:
    """Broadcast Lovelace update when KrautControl's sidebar dashboard is still registered."""
    lovelace_data = hass.data.get(LOVELACE_DATA)
    if lovelace_data is None:
        return
    current = lovelace_data.dashboards.get(DASHBOARD_URL_PATH)
    if isinstance(current, KrautControlLovelaceDashboard):
        current.notify_updated()


def _resolve_synced_entity_entry_id(
    hass: HomeAssistant,
    data: Mapping[str, object],
) -> tuple[bool, str | None]:
    """Return ``(matched, config_entry_id)`` when an ER update requires a dashboard refresh."""
    if data.get("action") != "update":
        return False, None
    changes = data.get("changes")
    if not isinstance(changes, Mapping) or changes.keys().isdisjoint(_ER_SYNC_FIELDS):
        return False, None
    entity_id = data.get("entity_id")
    if not isinstance(entity_id, str):
        return False, None
    reg_entry = er.async_get(hass).async_get(entity_id)
    if reg_entry is None or reg_entry.platform != DOMAIN:
        return False, None
    return True, reg_entry.config_entry_id


def register_entity_registry_sync(hass: HomeAssistant) -> CALLBACK_TYPE:
    """Refresh the sidebar dashboard when a KrautControl entity is enabled, disabled, or renamed."""
    pending_handle: asyncio.Handle | None = None
    pending_entry_ids: set[str | None] = set()

    @callback
    def _flush_er_sync() -> None:
        nonlocal pending_handle
        pending_handle = None
        entry_ids = set(pending_entry_ids)
        pending_entry_ids.clear()
        _notify_registered_dashboard(hass)
        scoped_entry = next(iter(entry_ids)) if len(entry_ids) == 1 else None
        async_notify_frontend_update(hass, entry_id=scoped_entry, topic="config")

    @callback
    def _on_entity_registry_updated(
        event: Event[er.EventEntityRegistryUpdatedData],
    ) -> None:
        nonlocal pending_handle
        matched, config_entry_id = _resolve_synced_entity_entry_id(hass, event.data)
        if not matched:
            return
        pending_entry_ids.add(config_entry_id)
        if pending_handle is None:
            pending_handle = hass.loop.call_soon(_flush_er_sync)

    unsub_bus: CALLBACK_TYPE | None = hass.bus.async_listen(
        er.EVENT_ENTITY_REGISTRY_UPDATED,
        _on_entity_registry_updated,
    )

    @callback
    def _unsub() -> None:
        nonlocal pending_handle, unsub_bus
        if pending_handle is not None:
            pending_handle.cancel()
            pending_handle = None
        pending_entry_ids.clear()
        if unsub_bus is not None:
            unsub_bus()
            unsub_bus = None

    return _unsub


def _is_sidebar_candidate[T](
    entry: ConfigEntry[T],
    *,
    unloading_entry_id: str | None,
    removing_entry_id: str | None,
) -> bool:
    """Return True when ``entry`` counts toward sidebar dashboard visibility."""
    if entry.entry_id == removing_entry_id or entry.disabled_by is not None:
        return False
    if entry.entry_id == unloading_entry_id:
        # Keep an enabled unloading entry while UNLOAD_IN_PROGRESS so config reloads do not
        # tear down and flicker the sidebar panel; removals and disables still exclude it.
        return entry.state is ConfigEntryState.UNLOAD_IN_PROGRESS
    return (
        entry.state in (ConfigEntryState.LOADED, ConfigEntryState.SETUP_IN_PROGRESS)
        and getattr(entry, "runtime_data", None) is not None
    )


def _evaluate_sidebar_intent(
    hass: HomeAssistant,
    *,
    unloading_entry_id: str | None,
    removing_entry_id: str | None,
) -> tuple[bool, bool]:
    """Return ``(want_sidebar, reloading_unloaded)`` for active KrautControl entries."""
    want_sidebar = False
    reloading_unloaded = False
    for entry in hass.config_entries.async_entries(DOMAIN):
        if not _is_sidebar_candidate(
            entry,
            unloading_entry_id=unloading_entry_id,
            removing_entry_id=removing_entry_id,
        ):
            continue
        if entry.entry_id == unloading_entry_id:
            reloading_unloaded = True
        if entry.options.get(
            CONF_REGISTER_SIDEBAR_DASHBOARD,
            DEFAULT_REGISTER_SIDEBAR_DASHBOARD,
        ):
            want_sidebar = True
    return want_sidebar, reloading_unloaded


def _sync_registered_sidebar(
    hass: HomeAssistant,
    lovelace_data: LovelaceData,
    *,
    suppress_update_notify: bool,
) -> None:
    """Ensure the built-in KrautControl sidebar dashboard and panel are registered."""
    existing = lovelace_data.dashboards.get(DASHBOARD_URL_PATH)
    # Never clobber a user-defined Lovelace dashboard or foreign panel at this URL path.
    if existing is not None and not isinstance(existing, KrautControlLovelaceDashboard):
        return
    if existing is None and frontend.async_panel_exists(hass, DASHBOARD_URL_PATH):
        return

    created = not isinstance(existing, KrautControlLovelaceDashboard)
    if created:
        lovelace_data.dashboards[DASHBOARD_URL_PATH] = KrautControlLovelaceDashboard(
            hass,
            DASHBOARD_URL_PATH,
            {
                "title": _SIDEBAR_TITLE,
                "icon": _SIDEBAR_ICON,
                "show_in_sidebar": True,
                "require_admin": False,
            },
        )

    # Only register the built-in panel when missing; calling with update=True on every routine
    # phase/offset change unnecessarily fires EVENT_PANELS_UPDATED across all connected clients.
    if not frontend.async_panel_exists(hass, DASHBOARD_URL_PATH):
        try:
            frontend.async_register_built_in_panel(
                hass,
                "lovelace",
                sidebar_title=_SIDEBAR_TITLE,
                sidebar_icon=_SIDEBAR_ICON,
                frontend_url_path=DASHBOARD_URL_PATH,
                config={"mode": MODE_YAML},
                require_admin=False,
                show_in_sidebar=True,
                update=False,
            )
        except BaseException:
            if created:
                lovelace_data.dashboards.pop(DASHBOARD_URL_PATH, None)
            raise

    # During an active config-entry reload (UNLOAD_IN_PROGRESS), keep the panel registered
    # without broadcasting lovelace_updated mid-unload; setup or remove will broadcast once
    # the transition settles, preventing single-tent empty flashes or dropped tent tabs.
    if not created and not suppress_update_notify:
        # Defer until panel sync finishes; re-check in case teardown won the same turn.
        hass.loop.call_soon(_notify_registered_dashboard, hass)


def _remove_sidebar_dashboard(hass: HomeAssistant, lovelace_data: LovelaceData) -> None:
    """Remove the built-in KrautControl sidebar dashboard and panel if KrautControl owns them."""
    existing = lovelace_data.dashboards.get(DASHBOARD_URL_PATH)
    if not isinstance(existing, KrautControlLovelaceDashboard):
        return
    lovelace_data.dashboards.pop(DASHBOARD_URL_PATH, None)
    if frontend.async_panel_exists(hass, DASHBOARD_URL_PATH):
        frontend.async_remove_panel(hass, DASHBOARD_URL_PATH)


async def async_sync_sidebar_dashboard(
    hass: HomeAssistant,
    *,
    unloading_entry_id: str | None = None,
    removing_entry_id: str | None = None,
) -> None:
    """Register, refresh, or remove the built-in KrautControl sidebar dashboard."""
    lovelace_data = hass.data.get(LOVELACE_DATA)
    if lovelace_data is None:
        return

    want_sidebar, reloading_unloaded = _evaluate_sidebar_intent(
        hass,
        unloading_entry_id=unloading_entry_id,
        removing_entry_id=removing_entry_id,
    )
    if want_sidebar:
        _sync_registered_sidebar(
            hass,
            lovelace_data,
            suppress_update_notify=reloading_unloaded,
        )
        return

    _remove_sidebar_dashboard(hass, lovelace_data)
