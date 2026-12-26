"""Unit tests for ``custom_components.kraut_control.frontend.panel``."""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
from pathlib import Path
from types import SimpleNamespace
from typing import cast
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from homeassistant.components import frontend as ha_frontend
from homeassistant.components.frontend import (
    DATA_EXTRA_MODULE_URL,
    UrlManager,
)
from homeassistant.components.http import StaticPathConfig
from homeassistant.components.lovelace import LovelaceData
from homeassistant.components.lovelace.const import (
    LOVELACE_DATA,
    MODE_STORAGE,
    MODE_YAML,
)
from homeassistant.config_entries import ConfigEntryDisabler, ConfigEntryState
from homeassistant.core import Event, HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.json import json_bytes
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.const import (
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    DOMAIN,
)
from custom_components.kraut_control.frontend import panel as panel_mod
from custom_components.kraut_control.frontend.const import (
    DASHBOARD_URL_PATH,
    FRONTEND_CHUNKS_STATIC_URL,
    FRONTEND_FIELD_GUIDE_LOCALE_URL,
    FRONTEND_STATIC_URL,
    SIGNAL_FRONTEND_UPDATE,
)
from custom_components.kraut_control.frontend.export_zip_view import KrautControlExportZipView
from custom_components.kraut_control.frontend.panel import (
    _EXTRA_JS_REGISTERED_KEY,
    _REGISTERED_VIEWS_KEY,
    _STATIC_PATHS_REGISTERED_KEY,
    KrautControlLovelaceDashboard,
    _read_bundle_metadata,
    _read_manifest_version,
    async_register_static_assets,
    async_sync_sidebar_dashboard,
    register_entity_registry_sync,
)
from custom_components.kraut_control.frontend.snapshots_view import KrautControlSnapshotView


def _make_lovelace_data() -> LovelaceData:
    """Create a minimal in-memory ``LovelaceData`` container for sidebar panel tests."""
    return LovelaceData(
        resource_mode=MODE_STORAGE,
        dashboards={},
        resources=None,  # type: ignore[arg-type]
        yaml_dashboards={},
    )


def _make_mock_http(
    *,
    static_side_effect: object = None,
    view_side_effect: object = None,
) -> SimpleNamespace:
    """Create a lightweight HTTP stub supporting static paths and view registration."""
    return SimpleNamespace(
        async_register_static_paths=AsyncMock(side_effect=static_side_effect),
        register_view=MagicMock(side_effect=view_side_effect),
    )


def _make_sidebar_entry(
    hass: HomeAssistant,
    *,
    entry_id: str,
    state: ConfigEntryState = ConfigEntryState.LOADED,
    register_sidebar: bool | None = None,
    has_runtime_data: bool = True,
    disabled_by: ConfigEntryDisabler | None = None,
) -> MockConfigEntry:
    """Register a lightweight KrautControl config entry with configurable sidebar state."""
    options: dict[str, object] = {}
    if register_sidebar is not None:
        options[CONF_REGISTER_SIDEBAR_DASHBOARD] = register_sidebar
    entry = MockConfigEntry(
        domain=DOMAIN,
        entry_id=entry_id,
        title=f"Tent {entry_id}",
        options=options,
        disabled_by=disabled_by,
    )
    entry.add_to_hass(hass)
    entry.mock_state(hass, state)
    if has_runtime_data:
        entry.runtime_data = SimpleNamespace()
    return entry


def test_read_manifest_version_defensive_fallbacks(
    tmp_path: Path,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify ``_read_manifest_version`` handles missing, corrupt, and invalid manifests."""
    default_version = _read_manifest_version()
    assert default_version != "0"
    assert default_version == default_version.strip()

    with caplog.at_level(logging.WARNING, logger=panel_mod.__name__):
        assert _read_manifest_version(tmp_path / "missing.json") == "0"
        assert _read_manifest_version(tmp_path) == "0"

        bad_json = tmp_path / "bad.json"
        bad_json.write_text("{not-json", encoding="utf-8")
        assert _read_manifest_version(bad_json) == "0"

        bad_utf8 = tmp_path / "bad_utf8.json"
        bad_utf8.write_bytes(b"\xff\xfe")
        assert _read_manifest_version(bad_utf8) == "0"

    assert len(caplog.records) == 4

    for idx, payload in enumerate(
        (
            "[]",
            '"1.0.0"',
            "42",
            "null",
            "{}",
            '{"version": null}',
            '{"version": 123}',
            '{"version": true}',
            '{"version": []}',
            '{"version": ""}',
            '{"version": "   \\t\\n"}',
        )
    ):
        candidate = tmp_path / f"invalid_{idx}.json"
        candidate.write_text(payload, encoding="utf-8")
        assert _read_manifest_version(candidate) == "0"

    padded = tmp_path / "valid.json"
    padded.write_text('{"version": "  2.4.6-rc.1  "}', encoding="utf-8")
    assert _read_manifest_version(padded) == "2.4.6-rc.1"


def test_read_bundle_metadata_hashing_missing_and_read_error(
    tmp_path: Path,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify bundle hashing, directory presence probes, and ``OSError`` fallback."""
    manifest = tmp_path / "manifest.json"
    manifest.write_text('{"version": "1.2.3"}', encoding="utf-8")
    js_file = tmp_path / "kraut-control-strategy.js"
    js_bytes = b"export const strategy = true;\n"
    js_file.write_bytes(js_bytes)
    chunks_dir = tmp_path / "chunks"
    chunks_dir.mkdir()
    locale_dir = tmp_path / "field_guide"
    locale_dir.mkdir()

    expected_hash = hashlib.sha256(js_bytes).hexdigest()[:8]
    with (
        patch.object(panel_mod, "_MANIFEST_FILE", manifest),
        patch.object(panel_mod, "_JS_FILE", js_file),
        patch.object(panel_mod, "_CHUNKS_DIR", chunks_dir),
        patch.object(panel_mod, "_FIELD_GUIDE_LOCALE_DIR", locale_dir),
    ):
        meta = _read_bundle_metadata()

    assert meta.version_token == f"1.2.3-{expected_hash}"
    assert meta.has_js_file is True
    assert meta.has_chunks_dir is True
    assert meta.has_locale_dir is True

    with (
        patch.object(panel_mod, "_MANIFEST_FILE", manifest),
        patch.object(panel_mod, "_JS_FILE", tmp_path / "missing.js"),
        patch.object(panel_mod, "_CHUNKS_DIR", tmp_path / "missing_chunks"),
        patch.object(panel_mod, "_FIELD_GUIDE_LOCALE_DIR", tmp_path / "missing_locale"),
    ):
        missing_meta = _read_bundle_metadata()

    assert missing_meta.version_token == "1.2.3"
    assert missing_meta.has_js_file is False
    assert missing_meta.has_chunks_dir is False
    assert missing_meta.has_locale_dir is False

    with (
        caplog.at_level(logging.WARNING, logger=panel_mod.__name__),
        patch.object(panel_mod, "_MANIFEST_FILE", manifest),
        patch.object(panel_mod, "_JS_FILE", js_file),
        patch.object(panel_mod, "_CHUNKS_DIR", chunks_dir),
        patch.object(panel_mod, "_FIELD_GUIDE_LOCALE_DIR", locale_dir),
        patch.object(Path, "read_bytes", side_effect=PermissionError("denied")),
    ):
        unreadable_meta = _read_bundle_metadata()

    assert unreadable_meta.version_token == "1.2.3"
    assert unreadable_meta.has_js_file is False
    assert any("Failed reading frontend bundle" in rec.message for rec in caplog.records)


async def test_lovelace_dashboard_interface_and_mutation_isolation(hass: HomeAssistant) -> None:
    """Verify ``KrautControlLovelaceDashboard`` metadata, strategy envelope, cache, and events."""
    dash = KrautControlLovelaceDashboard(
        hass,
        DASHBOARD_URL_PATH,
        {"title": "KrautControl", "icon": "mdi:sprout"},
    )
    assert dash.mode == MODE_YAML
    assert dash.url_path == DASHBOARD_URL_PATH

    info = await dash.async_get_info()
    assert info == {"mode": MODE_YAML, "views": 1}

    loaded = await dash.async_load(False)
    assert loaded == {
        "title": "KrautControl",
        "strategy": {"type": f"custom:{DASHBOARD_URL_PATH}"},
    }
    loaded["title"] = "Mutated"
    strategy = loaded["strategy"]
    assert isinstance(strategy, dict)
    strategy["type"] = "custom:other"

    reloaded = await dash.async_load(True)
    assert reloaded == {
        "title": "KrautControl",
        "strategy": {"type": f"custom:{DASHBOARD_URL_PATH}"},
    }

    frag_first = await dash.async_json(False)
    frag_second = await dash.async_json(True)
    assert frag_first is frag_second
    assert json.loads(json_bytes(frag_first)) == reloaded

    events: list[Event[dict[str, object]]] = []
    unsub = hass.bus.async_listen("lovelace_updated", events.append)
    try:
        dash.notify_updated()
        await hass.async_block_till_done()
    finally:
        unsub()

    assert len(events) == 1
    assert events[0].data == {"url_path": DASHBOARD_URL_PATH}


async def test_async_register_static_assets_staged_availability_and_idempotency(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify staged HTTP/frontend arrival, cache-header flags, and fast-path idempotency."""
    manifest = tmp_path / "manifest.json"
    manifest.write_text('{"version": "0.14.0"}', encoding="utf-8")
    js_file = tmp_path / "kraut-control-strategy.js"
    js_bytes = b"console.log('kc');\n"
    js_file.write_bytes(js_bytes)
    chunks_dir = tmp_path / "chunks"
    chunks_dir.mkdir()
    locale_dir = tmp_path / "field_guide"
    locale_dir.mkdir()
    expected_digest = hashlib.sha256(js_bytes).hexdigest()[:8]

    with (
        patch.object(panel_mod, "_MANIFEST_FILE", manifest),
        patch.object(panel_mod, "_JS_FILE", js_file),
        patch.object(panel_mod, "_CHUNKS_DIR", chunks_dir),
        patch.object(panel_mod, "_FIELD_GUIDE_LOCALE_DIR", locale_dir),
        patch.object(
            panel_mod, "_read_bundle_metadata", wraps=_read_bundle_metadata
        ) as metadata_spy,
    ):
        # 1) Neither HTTP nor frontend extra-module registry available yet -> no executor work.
        setattr(hass, "http", None)
        await async_register_static_assets(hass)
        assert not hass.data.get(_STATIC_PATHS_REGISTERED_KEY)
        assert not hass.data.get(_REGISTERED_VIEWS_KEY)
        assert not hass.data.get(_EXTRA_JS_REGISTERED_KEY)
        metadata_spy.assert_not_called()

        # Explicit None under DATA_EXTRA_MODULE_URL is treated as unavailable.
        cast(dict[object, object], hass.data)[DATA_EXTRA_MODULE_URL] = None
        await async_register_static_assets(hass)
        metadata_spy.assert_not_called()

        # 2) HTTP becomes available -> static paths (with chunks) and both HTTP views register.
        mock_http = _make_mock_http()
        setattr(hass, "http", mock_http)
        await async_register_static_assets(hass)

        assert hass.data.get(_STATIC_PATHS_REGISTERED_KEY) is True
        assert hass.data.get(_REGISTERED_VIEWS_KEY) == {
            KrautControlSnapshotView.name,
            KrautControlExportZipView.name,
        }
        assert not hass.data.get(_EXTRA_JS_REGISTERED_KEY)
        assert metadata_spy.call_count == 1
        mock_http.async_register_static_paths.assert_awaited_once()
        configs: list[StaticPathConfig] = mock_http.async_register_static_paths.await_args.args[0]
        assert [(cfg.url_path, cfg.path, cfg.cache_headers) for cfg in configs] == [
            (FRONTEND_STATIC_URL, str(js_file), False),
            (FRONTEND_FIELD_GUIDE_LOCALE_URL, str(locale_dir), False),
            (FRONTEND_CHUNKS_STATIC_URL, str(chunks_dir), True),
        ]
        registered_views = [call.args[0] for call in mock_http.register_view.call_args_list]
        assert [type(view) for view in registered_views] == [
            KrautControlSnapshotView,
            KrautControlExportZipView,
        ]

        # Calling again while DATA_EXTRA_MODULE_URL is still unavailable does not re-probe disk.
        await async_register_static_assets(hass)
        assert metadata_spy.call_count == 1
        assert mock_http.async_register_static_paths.await_count == 1
        assert mock_http.register_view.call_count == 2

        # 3) Frontend UrlManager becomes available -> only extra JS registers.
        url_mgr = UrlManager(lambda _action, _url: None, [])
        hass.data[DATA_EXTRA_MODULE_URL] = url_mgr
        await async_register_static_assets(hass)

        assert hass.data.get(_EXTRA_JS_REGISTERED_KEY) is True
        assert list(url_mgr.urls) == [f"{FRONTEND_STATIC_URL}?v=0.14.0-{expected_digest}"]
        assert mock_http.async_register_static_paths.await_count == 1
        assert mock_http.register_view.call_count == 2
        assert metadata_spy.call_count == 2

        # 4) Once all assets are registered, subsequent calls exit on fast path without I/O.
        await async_register_static_assets(hass)
        assert metadata_spy.call_count == 2
        assert mock_http.async_register_static_paths.await_count == 1
        assert mock_http.register_view.call_count == 2


async def test_async_register_static_assets_missing_files_and_dirs(
    hass: HomeAssistant,
    tmp_path: Path,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Verify missing bundle/locale paths are skipped cleanly without false registration flags."""
    manifest = tmp_path / "manifest.json"
    manifest.write_text('{"version": "0.14.0"}', encoding="utf-8")
    js_file = tmp_path / "kraut-control-strategy.js"
    missing_chunks = tmp_path / "no_chunks"
    missing_locale = tmp_path / "no_locale"

    mock_http = _make_mock_http()
    setattr(hass, "http", mock_http)
    url_mgr = UrlManager(lambda _action, _url: None, [])
    hass.data[DATA_EXTRA_MODULE_URL] = url_mgr

    # 1) When all static files/dirs are absent, static path registration is skipped and left unset,
    # while HTTP views and extra-JS fallback URL still register.
    with (
        caplog.at_level(logging.WARNING, logger=panel_mod.__name__),
        patch.object(panel_mod, "_MANIFEST_FILE", manifest),
        patch.object(panel_mod, "_JS_FILE", js_file),
        patch.object(panel_mod, "_CHUNKS_DIR", missing_chunks),
        patch.object(panel_mod, "_FIELD_GUIDE_LOCALE_DIR", missing_locale),
    ):
        await async_register_static_assets(hass)

    mock_http.async_register_static_paths.assert_not_awaited()
    assert not hass.data.get(_STATIC_PATHS_REGISTERED_KEY)
    assert mock_http.register_view.call_count == 2
    assert hass.data.get(_EXTRA_JS_REGISTERED_KEY) is True
    assert list(url_mgr.urls) == [f"{FRONTEND_STATIC_URL}?v=0.14.0"]
    assert any("Frontend bundle missing" in rec.message for rec in caplog.records)
    assert any("Field Guide locale directory missing" in rec.message for rec in caplog.records)

    # 2) Once the JS bundle file appears, retrying registers it without duplicating views/extra JS.
    js_file.write_bytes(b"export {};\n")
    with (
        patch.object(panel_mod, "_MANIFEST_FILE", manifest),
        patch.object(panel_mod, "_JS_FILE", js_file),
        patch.object(panel_mod, "_CHUNKS_DIR", missing_chunks),
        patch.object(panel_mod, "_FIELD_GUIDE_LOCALE_DIR", missing_locale),
    ):
        await async_register_static_assets(hass)

    assert hass.data.get(_STATIC_PATHS_REGISTERED_KEY) is True
    mock_http.async_register_static_paths.assert_awaited_once()
    configs: list[StaticPathConfig] = mock_http.async_register_static_paths.await_args.args[0]
    assert [cfg.url_path for cfg in configs] == [FRONTEND_STATIC_URL]
    assert mock_http.register_view.call_count == 2
    assert len(url_mgr.urls) == 1


async def test_async_register_static_assets_failure_recovery(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify failed static-path, view, or extra-JS steps stay unmarked and recover on retry."""
    manifest = tmp_path / "manifest.json"
    manifest.write_text('{"version": "1.0.0"}', encoding="utf-8")
    js_file = tmp_path / "kraut-control-strategy.js"
    js_file.write_bytes(b"console.log(1);\n")
    locale_dir = tmp_path / "field_guide"
    locale_dir.mkdir()
    missing_chunks = tmp_path / "no_chunks"

    fail_static = True
    fail_export_view = True
    fail_extra_js = True
    registered_view_names: list[str] = []

    async def _static_handler(configs: list[StaticPathConfig]) -> None:
        del configs
        if fail_static:
            raise RuntimeError("static registration failed")

    def _view_handler(view: KrautControlSnapshotView | KrautControlExportZipView) -> None:
        if isinstance(view, KrautControlExportZipView) and fail_export_view:
            raise RuntimeError("export view registration failed")
        registered_view_names.append(view.name)

    def _url_on_change(_action: str, _url: str) -> None:
        if fail_extra_js:
            raise RuntimeError("extra js registration failed")

    mock_http = _make_mock_http(static_side_effect=_static_handler, view_side_effect=_view_handler)
    setattr(hass, "http", mock_http)
    url_mgr = UrlManager(_url_on_change, [])
    hass.data[DATA_EXTRA_MODULE_URL] = url_mgr

    with (
        patch.object(panel_mod, "_MANIFEST_FILE", manifest),
        patch.object(panel_mod, "_JS_FILE", js_file),
        patch.object(panel_mod, "_CHUNKS_DIR", missing_chunks),
        patch.object(panel_mod, "_FIELD_GUIDE_LOCALE_DIR", locale_dir),
    ):
        # 1) Static path failure leaves all registration flags unset.
        with pytest.raises(RuntimeError, match="static registration failed"):
            await async_register_static_assets(hass)
        assert not hass.data.get(_STATIC_PATHS_REGISTERED_KEY)
        assert not hass.data.get(_REGISTERED_VIEWS_KEY)
        assert not hass.data.get(_EXTRA_JS_REGISTERED_KEY)

        # 2) Static paths and SnapshotView succeed; ExportZipView fails -> partial progress kept.
        fail_static = False
        with pytest.raises(RuntimeError, match="export view registration failed"):
            await async_register_static_assets(hass)
        assert hass.data.get(_STATIC_PATHS_REGISTERED_KEY) is True
        assert hass.data.get(_REGISTERED_VIEWS_KEY) == {KrautControlSnapshotView.name}
        assert not hass.data.get(_EXTRA_JS_REGISTERED_KEY)
        assert mock_http.async_register_static_paths.await_count == 2
        assert registered_view_names == [KrautControlSnapshotView.name]

        # 3) ExportZipView succeeds; extra JS fails -> static & views not duplicated on retry.
        fail_export_view = False
        with pytest.raises(RuntimeError, match="extra js registration failed"):
            await async_register_static_assets(hass)
        assert mock_http.async_register_static_paths.await_count == 2
        assert registered_view_names == [
            KrautControlSnapshotView.name,
            KrautControlExportZipView.name,
        ]
        assert not hass.data.get(_EXTRA_JS_REGISTERED_KEY)

        # 4) Extra JS succeeds on retry without touching static paths or views again.
        fail_extra_js = False
        await async_register_static_assets(hass)
        assert hass.data.get(_EXTRA_JS_REGISTERED_KEY) is True
        assert mock_http.async_register_static_paths.await_count == 2
        assert registered_view_names == [
            KrautControlSnapshotView.name,
            KrautControlExportZipView.name,
        ]

    # 5) View-only recovery when static paths and extra JS are already registered skips disk I/O.
    hass.data[_REGISTERED_VIEWS_KEY] = {KrautControlSnapshotView.name}
    with patch.object(panel_mod, "_read_bundle_metadata") as metadata_mock:
        await async_register_static_assets(hass)
    metadata_mock.assert_not_called()
    assert hass.data[_REGISTERED_VIEWS_KEY] == {
        KrautControlSnapshotView.name,
        KrautControlExportZipView.name,
    }


async def test_async_register_static_assets_serializes_concurrent_calls(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Verify concurrent setup calls serialize under lock and recover when the first fails."""
    manifest = tmp_path / "manifest.json"
    manifest.write_text('{"version": "2.0.0"}', encoding="utf-8")
    js_file = tmp_path / "kraut-control-strategy.js"
    js_file.write_bytes(b"export const ok = 1;\n")
    locale_dir = tmp_path / "field_guide"
    locale_dir.mkdir()
    missing_chunks = tmp_path / "no_chunks"

    entered_static = asyncio.Event()
    release_static = asyncio.Event()

    async def _gated_static(configs: list[StaticPathConfig]) -> None:
        del configs
        entered_static.set()
        await release_static.wait()

    mock_http = _make_mock_http(static_side_effect=_gated_static)
    setattr(hass, "http", mock_http)
    url_mgr = UrlManager(lambda _action, _url: None, [])
    hass.data[DATA_EXTRA_MODULE_URL] = url_mgr

    with (
        patch.object(panel_mod, "_MANIFEST_FILE", manifest),
        patch.object(panel_mod, "_JS_FILE", js_file),
        patch.object(panel_mod, "_CHUNKS_DIR", missing_chunks),
        patch.object(panel_mod, "_FIELD_GUIDE_LOCALE_DIR", locale_dir),
        patch.object(
            panel_mod, "_read_bundle_metadata", wraps=_read_bundle_metadata
        ) as metadata_spy,
    ):
        task_a = asyncio.create_task(async_register_static_assets(hass))
        await entered_static.wait()
        task_b = asyncio.create_task(async_register_static_assets(hass))
        await asyncio.sleep(0)
        release_static.set()
        await asyncio.gather(task_a, task_b)

    assert metadata_spy.call_count == 1
    assert mock_http.async_register_static_paths.await_count == 1
    assert mock_http.register_view.call_count == 2
    assert len(url_mgr.urls) == 1

    # Also verify a failing first waiter releases the lock so a concurrent second caller succeeds.
    hass.data.pop(_STATIC_PATHS_REGISTERED_KEY, None)
    hass.data.pop(_REGISTERED_VIEWS_KEY, None)
    hass.data.pop(_EXTRA_JS_REGISTERED_KEY, None)
    attempts = 0
    entered_fail = asyncio.Event()
    release_fail = asyncio.Event()

    async def _fail_once(configs: list[StaticPathConfig]) -> None:
        nonlocal attempts
        del configs
        attempts += 1
        if attempts == 1:
            entered_fail.set()
            await release_fail.wait()
            raise RuntimeError("transient http failure")

    retry_http = _make_mock_http(static_side_effect=_fail_once)
    setattr(hass, "http", retry_http)
    retry_urls = UrlManager(lambda _action, _url: None, [])
    hass.data[DATA_EXTRA_MODULE_URL] = retry_urls

    with (
        patch.object(panel_mod, "_MANIFEST_FILE", manifest),
        patch.object(panel_mod, "_JS_FILE", js_file),
        patch.object(panel_mod, "_CHUNKS_DIR", missing_chunks),
        patch.object(panel_mod, "_FIELD_GUIDE_LOCALE_DIR", locale_dir),
    ):
        first = asyncio.create_task(async_register_static_assets(hass))
        await entered_fail.wait()
        second = asyncio.create_task(async_register_static_assets(hass))
        await asyncio.sleep(0)
        release_fail.set()
        results = await asyncio.gather(first, second, return_exceptions=True)

    assert isinstance(results[0], RuntimeError)
    assert results[1] is None
    assert hass.data.get(_STATIC_PATHS_REGISTERED_KEY) is True
    assert hass.data.get(_EXTRA_JS_REGISTERED_KEY) is True
    assert retry_http.async_register_static_paths.await_count == 2
    assert retry_http.register_view.call_count == 2
    assert len(retry_urls.urls) == 1


async def test_register_entity_registry_sync_filtering_coalescing_and_unsub(
    hass: HomeAssistant,
) -> None:
    """Verify ER listener filtering, multi-entry coalescing, Lovelace notify, and unsubscribe."""
    entry_a = _make_sidebar_entry(hass, entry_id="entry_a")
    entry_b = _make_sidebar_entry(hass, entry_id="entry_b")
    ent_reg = er.async_get(hass)
    ent_a = ent_reg.async_get_or_create("sensor", DOMAIN, "uid_a", config_entry=entry_a)
    ent_b = ent_reg.async_get_or_create("sensor", DOMAIN, "uid_b", config_entry=entry_b)
    foreign_ent = ent_reg.async_get_or_create("sensor", "other_domain", "uid_foreign")

    lovelace_events: list[Event[dict[str, object]]] = []
    frontend_signals: list[tuple[str | None, str]] = []
    unsub_lovelace = hass.bus.async_listen("lovelace_updated", lovelace_events.append)
    unsub_signal = async_dispatcher_connect(
        hass,
        SIGNAL_FRONTEND_UPDATE,
        lambda entry_id, topic: frontend_signals.append((entry_id, topic)),
    )
    unsub_er = register_entity_registry_sync(hass)

    try:
        # 1) Non-update, malformed, non-synced field, missing entity, and foreign platform ignored.
        er_event = str(er.EVENT_ENTITY_REGISTRY_UPDATED)
        hass.bus.async_fire(
            er_event,
            {"action": "create", "entity_id": ent_a.entity_id},
        )
        hass.bus.async_fire(
            er_event,
            {"action": "update", "entity_id": ent_a.entity_id, "changes": None},
        )
        hass.bus.async_fire(
            er_event,
            {"action": "update", "entity_id": ent_a.entity_id, "changes": {"icon": "mdi:leaf"}},
        )
        hass.bus.async_fire(
            er_event,
            {"action": "update", "entity_id": 123, "changes": {"name": "Old"}},
        )
        hass.bus.async_fire(
            er_event,
            {"action": "update", "entity_id": "sensor.does_not_exist", "changes": {"name": "Old"}},
        )
        ent_reg.async_update_entity(foreign_ent.entity_id, name="Foreign Name")
        await hass.async_block_till_done()
        assert lovelace_events == []
        assert frontend_signals == []

        # 2) Single-entry update without LOVELACE_DATA still emits scoped config signal cleanly.
        ent_reg.async_update_entity(ent_a.entity_id, name="Renamed A")
        await hass.async_block_till_done()
        assert lovelace_events == []
        assert frontend_signals == [("entry_a", "config")]

        # 3) Foreign dashboard at DASHBOARD_URL_PATH is never notified.
        frontend_signals.clear()
        lovelace_data = _make_lovelace_data()
        lovelace_data.dashboards[DASHBOARD_URL_PATH] = object()  # type: ignore[assignment]
        hass.data[LOVELACE_DATA] = lovelace_data
        ent_reg.async_update_entity(ent_a.entity_id, disabled_by=er.RegistryEntryDisabler.USER)
        await hass.async_block_till_done()
        assert lovelace_events == []
        assert frontend_signals == [("entry_a", "config")]

        # 4) KrautControl dashboard receives one coalesced refresh; multi-entry burst widens scope.
        frontend_signals.clear()
        lovelace_data.dashboards[DASHBOARD_URL_PATH] = KrautControlLovelaceDashboard(
            hass, DASHBOARD_URL_PATH, {"title": "KrautControl"}
        )
        ent_reg.async_update_entity(ent_a.entity_id, disabled_by=None)
        ent_reg.async_update_entity(ent_b.entity_id, name="Renamed B")
        await hass.async_block_till_done()
        assert len(lovelace_events) == 1
        assert frontend_signals == [(None, "config")]

        # 5) Unsubscribing while a flush is queued cancels the pending handle and is idempotent.
        lovelace_events.clear()
        frontend_signals.clear()
        ent_reg.async_update_entity(ent_b.entity_id, name="Cancelled Update")
        unsub_er()
        unsub_er()
        await hass.async_block_till_done()
        assert lovelace_events == []
        assert frontend_signals == []

        # Subsequent entity updates after unsubscribe are ignored.
        ent_reg.async_update_entity(ent_b.entity_id, name="After Unsub")
        await hass.async_block_till_done()
        assert lovelace_events == []
        assert frontend_signals == []
    finally:
        unsub_er()
        unsub_signal()
        unsub_lovelace()


async def test_async_sync_sidebar_dashboard_lifecycle_guards_and_rollback(
    hass: HomeAssistant,
) -> None:
    """Verify sidebar candidate selection, foreign guards, rollback, reload, and removal."""
    panel_events: list[Event[dict[str, object]]] = []
    lovelace_events: list[Event[dict[str, object]]] = []
    unsub_panels = hass.bus.async_listen("panels_updated", panel_events.append)
    unsub_lovelace = hass.bus.async_listen("lovelace_updated", lovelace_events.append)

    try:
        # 1) Missing or None LOVELACE_DATA is an immediate no-op.
        await async_sync_sidebar_dashboard(hass)
        assert not ha_frontend.async_panel_exists(hass, DASHBOARD_URL_PATH)
        cast(dict[object, object], hass.data)[LOVELACE_DATA] = None
        await async_sync_sidebar_dashboard(hass)
        assert not ha_frontend.async_panel_exists(hass, DASHBOARD_URL_PATH)

        lovelace_data = _make_lovelace_data()
        hass.data[LOVELACE_DATA] = lovelace_data

        # 2) Non-candidates (NOT_LOADED, missing runtime_data, disabled, sidebar=False) stay empty.
        _make_sidebar_entry(hass, entry_id="not_loaded", state=ConfigEntryState.NOT_LOADED)
        _make_sidebar_entry(hass, entry_id="no_runtime", has_runtime_data=False)
        _make_sidebar_entry(hass, entry_id="disabled", disabled_by=ConfigEntryDisabler.USER)
        _make_sidebar_entry(hass, entry_id="opt_off", register_sidebar=False)
        await async_sync_sidebar_dashboard(hass)
        assert DASHBOARD_URL_PATH not in lovelace_data.dashboards
        assert not ha_frontend.async_panel_exists(hass, DASHBOARD_URL_PATH)

        # 3) SETUP_IN_PROGRESS with runtime_data activates sidebar; foreign dashboard is preserved.
        active = _make_sidebar_entry(
            hass,
            entry_id="active",
            state=ConfigEntryState.SETUP_IN_PROGRESS,
        )
        foreign_dashboard = object()
        lovelace_data.dashboards[DASHBOARD_URL_PATH] = foreign_dashboard  # type: ignore[assignment]
        await async_sync_sidebar_dashboard(hass)
        assert lovelace_data.dashboards[DASHBOARD_URL_PATH] is foreign_dashboard
        assert not ha_frontend.async_panel_exists(hass, DASHBOARD_URL_PATH)
        lovelace_data.dashboards.pop(DASHBOARD_URL_PATH)

        # 4) Foreign non-lovelace panel at DASHBOARD_URL_PATH is never clobbered.
        ha_frontend.async_register_built_in_panel(
            hass,
            "custom_panel",
            sidebar_title="User Panel",
            frontend_url_path=DASHBOARD_URL_PATH,
        )
        await async_sync_sidebar_dashboard(hass)
        assert DASHBOARD_URL_PATH not in lovelace_data.dashboards
        ha_frontend.async_remove_panel(hass, DASHBOARD_URL_PATH)
        await hass.async_block_till_done()
        panel_events.clear()
        lovelace_events.clear()

        # 5) Failed built-in panel registration rolls back the newly inserted dashboard object.
        with (
            patch.object(
                ha_frontend,
                "async_register_built_in_panel",
                side_effect=RuntimeError("panel registration failed"),
            ),
            pytest.raises(RuntimeError, match="panel registration failed"),
        ):
            await async_sync_sidebar_dashboard(hass)
        assert DASHBOARD_URL_PATH not in lovelace_data.dashboards
        assert not ha_frontend.async_panel_exists(hass, DASHBOARD_URL_PATH)

        # 6) Successful initial sync registers dashboard + panel once without lovelace_updated.
        active.mock_state(hass, ConfigEntryState.LOADED)
        await async_sync_sidebar_dashboard(hass)
        await hass.async_block_till_done()
        assert isinstance(
            lovelace_data.dashboards.get(DASHBOARD_URL_PATH), KrautControlLovelaceDashboard
        )
        assert ha_frontend.async_panel_exists(hass, DASHBOARD_URL_PATH)
        assert len(panel_events) == 1
        assert lovelace_events == []

        # 7) Routine sync skips re-registering panel and fires deferred lovelace_updated.
        panel_events.clear()
        await async_sync_sidebar_dashboard(hass)
        await hass.async_block_till_done()
        assert panel_events == []
        assert len(lovelace_events) == 1

        # 8) If the dashboard is removed before the deferred callback runs, notify is skipped.
        lovelace_events.clear()
        await async_sync_sidebar_dashboard(hass)
        saved_dash = lovelace_data.dashboards.pop(DASHBOARD_URL_PATH)
        await hass.async_block_till_done()
        assert lovelace_events == []
        lovelace_data.dashboards[DASHBOARD_URL_PATH] = saved_dash

        # 9) Existing dashboard with externally removed panel: failure preserves existing dashboard,
        # and subsequent retry re-registers the missing panel.
        ha_frontend.async_remove_panel(hass, DASHBOARD_URL_PATH)
        with (
            patch.object(
                ha_frontend,
                "async_register_built_in_panel",
                side_effect=RuntimeError("panel re-register failed"),
            ),
            pytest.raises(RuntimeError, match="panel re-register failed"),
        ):
            await async_sync_sidebar_dashboard(hass)
        assert lovelace_data.dashboards[DASHBOARD_URL_PATH] is saved_dash

        await async_sync_sidebar_dashboard(hass)
        await hass.async_block_till_done()
        assert ha_frontend.async_panel_exists(hass, DASHBOARD_URL_PATH)
        assert len(lovelace_events) == 1

        # 10) Reloading entry (UNLOAD_IN_PROGRESS) keeps panel registered without broadcasting.
        lovelace_events.clear()
        active.mock_state(hass, ConfigEntryState.UNLOAD_IN_PROGRESS)
        await async_sync_sidebar_dashboard(hass, unloading_entry_id=active.entry_id)
        await hass.async_block_till_done()
        assert DASHBOARD_URL_PATH in lovelace_data.dashboards
        assert ha_frontend.async_panel_exists(hass, DASHBOARD_URL_PATH)
        assert lovelace_events == []

        # 11) Unloading entry that already settled to NOT_LOADED removes dashboard and panel.
        active.mock_state(hass, ConfigEntryState.NOT_LOADED)
        await async_sync_sidebar_dashboard(hass, unloading_entry_id=active.entry_id)
        await hass.async_block_till_done()
        assert DASHBOARD_URL_PATH not in lovelace_data.dashboards
        assert not ha_frontend.async_panel_exists(hass, DASHBOARD_URL_PATH)

        # 12) Re-register, then remove when panel was already gone externally (no remove warning).
        active.mock_state(hass, ConfigEntryState.LOADED)
        await async_sync_sidebar_dashboard(hass)
        assert DASHBOARD_URL_PATH in lovelace_data.dashboards
        ha_frontend.async_remove_panel(hass, DASHBOARD_URL_PATH)
        await async_sync_sidebar_dashboard(hass, removing_entry_id=active.entry_id)
        assert DASHBOARD_URL_PATH not in lovelace_data.dashboards

        # 13) Removing when no KrautControl dashboard exists (or foreign exists) is a clean no-op.
        cast(dict[str | None, object], lovelace_data.dashboards)[DASHBOARD_URL_PATH] = (
            foreign_dashboard
        )
        await async_sync_sidebar_dashboard(hass, removing_entry_id=active.entry_id)
        assert lovelace_data.dashboards[DASHBOARD_URL_PATH] is foreign_dashboard
    finally:
        unsub_lovelace()
        unsub_panels()
