"""Unit tests for ``custom_components.kraut_control.frontend`` setup and lifecycle hooks."""

from __future__ import annotations

import asyncio
import logging
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from homeassistant.components import frontend as ha_frontend
from homeassistant.components.lovelace import LovelaceData
from homeassistant.components.lovelace.const import LOVELACE_DATA, MODE_STORAGE
from homeassistant.config_entries import (
    SIGNAL_CONFIG_ENTRY_CHANGED,
    ConfigEntryChange,
    ConfigEntryState,
)
from homeassistant.const import EVENT_HOMEASSISTANT_STOP
from homeassistant.core import CoreState, Event, EventBus, HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.dispatcher import async_dispatcher_connect, async_dispatcher_send
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control import frontend as frontend_init
from custom_components.kraut_control.const import DOMAIN
from custom_components.kraut_control.frontend import (
    KrautControlLovelaceDashboard,
    async_setup_frontend,
)
from custom_components.kraut_control.frontend.const import (
    DASHBOARD_URL_PATH,
    SIGNAL_FRONTEND_UPDATE,
)


def _make_lovelace_data() -> LovelaceData:
    """Create a minimal in-memory ``LovelaceData`` container for sidebar lifecycle tests."""
    return LovelaceData(
        resource_mode=MODE_STORAGE,
        dashboards={},
        resources=None,  # type: ignore[arg-type]
        yaml_dashboards={},
    )


def _stop_listener_count(hass: HomeAssistant) -> int:
    """Return active Home Assistant bus listener count for ``EVENT_HOMEASSISTANT_STOP``."""
    return hass.bus.async_listeners().get(EVENT_HOMEASSISTANT_STOP, 0)


def _make_kc_entry(
    hass: HomeAssistant,
    *,
    entry_id: str,
    state: ConfigEntryState = ConfigEntryState.LOADED,
) -> MockConfigEntry:
    """Register a lightweight KrautControl config entry with runtime data."""
    entry = MockConfigEntry(domain=DOMAIN, entry_id=entry_id, title=f"Tent {entry_id}")
    entry.add_to_hass(hass)
    entry.mock_state(hass, state)
    entry.runtime_data = SimpleNamespace()
    return entry


def test_public_exports_and_unloaded_states_contract() -> None:
    """Verify ``__all__`` exports are sorted and valid, and all non-running states trigger sync."""
    expected_all = [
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
        "build_settings_catalog_response",
        "build_status_telemetry_response",
        "build_view_config",
    ]
    assert frontend_init.__all__ == expected_all
    for name in expected_all:
        assert hasattr(frontend_init, name)

    assert frontend_init._UNLOADED_SYNC_STATES == frozenset(
        {
            ConfigEntryState.NOT_LOADED,
            ConfigEntryState.SETUP_ERROR,
            ConfigEntryState.SETUP_RETRY,
            ConfigEntryState.FAILED_UNLOAD,
            ConfigEntryState.MIGRATION_ERROR,
        }
    )


async def test_async_setup_frontend_idempotency_and_stop_teardown(hass: HomeAssistant) -> None:
    """Verify one-time setup hooks are idempotent, disconnect on stop, and can re-register."""
    baseline_stop_listeners = _stop_listener_count(hass)
    er_unsub = MagicMock()

    with (
        patch.object(frontend_init, "register_ws_commands") as ws_mock,
        patch.object(
            frontend_init, "register_entity_registry_sync", return_value=er_unsub
        ) as er_mock,
        patch.object(frontend_init, "async_register_static_assets", new=AsyncMock()) as static_mock,
        patch.object(
            frontend_init, "async_cleanup_stale_export_temp_files", new=AsyncMock(return_value=0)
        ) as cleanup_mock,
        patch.object(frontend_init, "async_sync_sidebar_dashboard", new=AsyncMock()) as sync_mock,
    ):
        await async_setup_frontend(hass)
        await async_setup_frontend(hass)

        ws_mock.assert_called_once_with(hass)
        er_mock.assert_called_once_with(hass)
        assert static_mock.await_count == 2
        cleanup_mock.assert_awaited_once_with(hass)
        assert _stop_listener_count(hass) == baseline_stop_listeners + 2
        assert hass.data.get(frontend_init._WS_REGISTERED_KEY) is True
        assert hass.data.get(frontend_init._LIFECYCLE_LISTENER_KEY) is True
        assert hass.data.get(frontend_init._ER_SYNC_REGISTERED_KEY) is True
        assert hass.data.get(frontend_init._EXPORT_CLEANUP_DONE_KEY) is True

        # Firing HA stop unsubscribes both lifecycle and entity-registry hooks and clears flags.
        hass.bus.async_fire(EVENT_HOMEASSISTANT_STOP)
        await hass.async_block_till_done()

        er_unsub.assert_called_once_with()
        assert _stop_listener_count(hass) == 0
        assert frontend_init._LIFECYCLE_LISTENER_KEY not in hass.data
        assert frontend_init._ER_SYNC_REGISTERED_KEY not in hass.data
        assert hass.data.get(frontend_init._WS_REGISTERED_KEY) is True
        assert hass.data.get(frontend_init._EXPORT_CLEANUP_DONE_KEY) is True

        # After stop, config-entry change signals no longer schedule sidebar syncs.
        entry = _make_kc_entry(hass, entry_id="post_stop", state=ConfigEntryState.NOT_LOADED)
        async_dispatcher_send(hass, SIGNAL_CONFIG_ENTRY_CHANGED, ConfigEntryChange.UPDATED, entry)
        await hass.async_block_till_done()
        sync_mock.assert_not_awaited()

        # Re-running setup while running re-registers stop-cleaned hooks without duplicating WS.
        await async_setup_frontend(hass)
        ws_mock.assert_called_once_with(hass)
        assert er_mock.call_count == 2
        cleanup_mock.assert_awaited_once_with(hass)
        assert _stop_listener_count(hass) == 2


async def test_entity_registry_sync_stop_cancels_pending_flush_and_unsubscribes(
    hass: HomeAssistant,
) -> None:
    """``EVENT_HOMEASSISTANT_STOP`` cancels queued ER ``call_soon`` callbacks and unsubscribes."""
    entry = _make_kc_entry(hass, entry_id="er_stop_entry")
    ent_reg = er.async_get(hass)
    entity = ent_reg.async_get_or_create("sensor", DOMAIN, "er_stop_uid", config_entry=entry)

    lovelace_data = _make_lovelace_data()
    lovelace_data.dashboards[DASHBOARD_URL_PATH] = KrautControlLovelaceDashboard(
        hass, DASHBOARD_URL_PATH, {"title": "KrautControl"}
    )
    hass.data[LOVELACE_DATA] = lovelace_data

    lovelace_events: list[Event[dict[str, object]]] = []
    frontend_signals: list[tuple[str | None, str]] = []

    @callback
    def _on_lovelace(event: Event[dict[str, object]]) -> None:
        lovelace_events.append(event)

    @callback
    def _on_signal(entry_id: str | None, topic: str) -> None:
        frontend_signals.append((entry_id, topic))

    unsub_lovelace = hass.bus.async_listen("lovelace_updated", _on_lovelace)
    unsub_signal = async_dispatcher_connect(hass, SIGNAL_FRONTEND_UPDATE, _on_signal)

    try:
        with (
            patch.object(frontend_init, "async_register_static_assets", new=AsyncMock()),
            patch.object(
                frontend_init,
                "async_cleanup_stale_export_temp_files",
                new=AsyncMock(return_value=0),
            ),
        ):
            await async_setup_frontend(hass)

        # Live rename triggers coalesced dashboard + frontend config update.
        ent_reg.async_update_entity(entity.entity_id, name="Live Name")
        await hass.async_block_till_done()
        assert len(lovelace_events) == 1
        assert frontend_signals == [("er_stop_entry", "config")]

        # Rename followed synchronously by HA stop cancels the queued call_soon flush.
        lovelace_events.clear()
        frontend_signals.clear()
        ent_reg.async_update_entity(entity.entity_id, name="Pending Before Stop")
        hass.bus.async_fire(EVENT_HOMEASSISTANT_STOP)
        await hass.async_block_till_done()
        assert lovelace_events == []
        assert frontend_signals == []

        # Subsequent entity-registry updates after stop are ignored.
        ent_reg.async_update_entity(entity.entity_id, name="After Stop")
        await hass.async_block_till_done()
        assert lovelace_events == []
        assert frontend_signals == []
    finally:
        unsub_signal()
        unsub_lovelace()


async def test_lifecycle_listener_filters_events_and_handles_migration_error(
    hass: HomeAssistant,
) -> None:
    """Lifecycle listener syncs on all non-running states (incl. MIGRATION_ERROR) only."""
    with (
        patch.object(frontend_init, "async_register_static_assets", new=AsyncMock()),
        patch.object(
            frontend_init, "async_cleanup_stale_export_temp_files", new=AsyncMock(return_value=0)
        ),
        patch.object(frontend_init, "async_sync_sidebar_dashboard", new=AsyncMock()) as sync_mock,
    ):
        await async_setup_frontend(hass)

        foreign = MockConfigEntry(domain="other_domain", title="Foreign")
        foreign.mock_state(hass, ConfigEntryState.SETUP_ERROR)
        entry = _make_kc_entry(hass, entry_id="lifecycle_entry")
        unloaded_entry = MockConfigEntry(domain=DOMAIN, entry_id="unloaded_entry")

        # Ignored cases: foreign domain, non-UPDATED change, and active/transitioning states.
        async_dispatcher_send(hass, SIGNAL_CONFIG_ENTRY_CHANGED, ConfigEntryChange.UPDATED, foreign)
        for non_update in (ConfigEntryChange.ADDED, ConfigEntryChange.REMOVED):
            async_dispatcher_send(hass, SIGNAL_CONFIG_ENTRY_CHANGED, non_update, unloaded_entry)
        for active_state in (
            ConfigEntryState.LOADED,
            ConfigEntryState.SETUP_IN_PROGRESS,
            ConfigEntryState.UNLOAD_IN_PROGRESS,
        ):
            entry.mock_state(hass, active_state)
        await hass.async_block_till_done()
        sync_mock.assert_not_awaited()

        # Stopping HA ignores even unloaded updates before EVENT_HOMEASSISTANT_STOP runs.
        hass.set_state(CoreState.stopping)
        try:
            async_dispatcher_send(
                hass, SIGNAL_CONFIG_ENTRY_CHANGED, ConfigEntryChange.UPDATED, unloaded_entry
            )
            await hass.async_block_till_done()
        finally:
            hass.set_state(CoreState.running)
        sync_mock.assert_not_awaited()

        # Every non-running state (including MIGRATION_ERROR) schedules sidebar sync via real HA
        # state transitions.
        expected_calls = 0
        for state in (
            ConfigEntryState.NOT_LOADED,
            ConfigEntryState.SETUP_ERROR,
            ConfigEntryState.SETUP_RETRY,
            ConfigEntryState.FAILED_UNLOAD,
            ConfigEntryState.MIGRATION_ERROR,
        ):
            entry.mock_state(hass, state)
            await hass.async_block_till_done()
            expected_calls += 1
            assert sync_mock.await_count == expected_calls

    # End-to-end check: MIGRATION_ERROR on the last entry removes an orphaned sidebar dashboard.
    lovelace_data = _make_lovelace_data()
    hass.data[LOVELACE_DATA] = lovelace_data
    entry.mock_state(hass, ConfigEntryState.LOADED)
    await frontend_init.async_sync_sidebar_dashboard(hass)
    assert ha_frontend.async_panel_exists(hass, DASHBOARD_URL_PATH)

    entry.mock_state(hass, ConfigEntryState.MIGRATION_ERROR)
    await hass.async_block_till_done()
    assert DASHBOARD_URL_PATH not in lovelace_data.dashboards
    assert not ha_frontend.async_panel_exists(hass, DASHBOARD_URL_PATH)


async def test_async_setup_frontend_skips_when_stopping_at_entry_or_mid_setup(
    hass: HomeAssistant,
) -> None:
    """Setup exits early when HA is stopping on entry, after asset setup, or under cleanup lock."""
    # 1) Already stopping when async_setup_frontend starts -> no work performed.
    hass.set_state(CoreState.stopping)
    try:
        with (
            patch.object(frontend_init, "register_ws_commands") as ws_mock,
            patch.object(frontend_init, "register_entity_registry_sync") as er_mock,
            patch.object(
                frontend_init, "async_register_static_assets", new=AsyncMock()
            ) as static_mock,
            patch.object(
                frontend_init, "async_cleanup_stale_export_temp_files", new=AsyncMock()
            ) as cleanup_mock,
        ):
            await async_setup_frontend(hass)
    finally:
        hass.set_state(CoreState.running)

    ws_mock.assert_not_called()
    er_mock.assert_not_called()
    static_mock.assert_not_awaited()
    cleanup_mock.assert_not_awaited()
    assert frontend_init._WS_REGISTERED_KEY not in hass.data
    assert frontend_init._LIFECYCLE_LISTENER_KEY not in hass.data
    assert frontend_init._ER_SYNC_REGISTERED_KEY not in hass.data
    assert frontend_init._EXPORT_CLEANUP_DONE_KEY not in hass.data

    # 2) HA enters stopping state while async_register_static_assets is awaiting -> skip cleanup.
    async def _stop_during_static(_hass: HomeAssistant) -> None:
        hass.set_state(CoreState.stopping)

    try:
        with (
            patch.object(
                frontend_init,
                "async_register_static_assets",
                new=AsyncMock(side_effect=_stop_during_static),
            ),
            patch.object(
                frontend_init, "async_cleanup_stale_export_temp_files", new=AsyncMock()
            ) as cleanup_mock,
        ):
            await async_setup_frontend(hass)
    finally:
        hass.set_state(CoreState.running)

    cleanup_mock.assert_not_awaited()
    assert frontend_init._EXPORT_CLEANUP_DONE_KEY not in hass.data

    # 3) HA enters stopping state while a caller waits on the export cleanup lock -> skip cleanup.
    lock = frontend_init._get_export_cleanup_lock(hass)
    await lock.acquire()
    try:
        with (
            patch.object(frontend_init, "async_register_static_assets", new=AsyncMock()),
            patch.object(
                frontend_init, "async_cleanup_stale_export_temp_files", new=AsyncMock()
            ) as cleanup_mock,
        ):
            waiter = asyncio.create_task(async_setup_frontend(hass))
            await asyncio.sleep(0)
            hass.set_state(CoreState.stopping)
            lock.release()
            await waiter
    finally:
        if lock.locked():
            lock.release()
        hass.set_state(CoreState.running)

    cleanup_mock.assert_not_awaited()
    assert frontend_init._EXPORT_CLEANUP_DONE_KEY not in hass.data


async def test_async_setup_frontend_partial_failure_recovery_and_rollback(
    hass: HomeAssistant,
) -> None:
    """Failed setup stages stay unmarked, roll back attached listeners, and recover on retry."""
    # 1) WS command registration failure leaves all flags unset.
    with (
        patch.object(frontend_init, "register_ws_commands", side_effect=RuntimeError("ws boom")),
        pytest.raises(RuntimeError, match="ws boom"),
    ):
        await async_setup_frontend(hass)
    assert frontend_init._WS_REGISTERED_KEY not in hass.data

    # 2) Stop-listener bind failure during lifecycle setup rolls back dispatcher unsub.
    lifecycle_unsub = MagicMock()
    with (
        patch.object(frontend_init, "register_ws_commands") as ws_mock,
        patch.object(frontend_init, "async_dispatcher_connect", return_value=lifecycle_unsub),
        patch.object(
            EventBus, "async_listen_once", side_effect=RuntimeError("lifecycle stop bind boom")
        ),
        pytest.raises(RuntimeError, match="lifecycle stop bind boom"),
    ):
        await async_setup_frontend(hass)
    ws_mock.assert_called_once_with(hass)
    lifecycle_unsub.assert_called_once_with()
    assert hass.data.get(frontend_init._WS_REGISTERED_KEY) is True
    assert frontend_init._LIFECYCLE_LISTENER_KEY not in hass.data

    # 3) ER sync registration error leaves _ER_SYNC_REGISTERED_KEY unset while keeping lifecycle.
    with (
        patch.object(frontend_init, "register_ws_commands") as ws_mock,
        patch.object(
            frontend_init,
            "register_entity_registry_sync",
            side_effect=RuntimeError("er init boom"),
        ),
        pytest.raises(RuntimeError, match="er init boom"),
    ):
        await async_setup_frontend(hass)
    ws_mock.assert_not_called()
    assert hass.data.get(frontend_init._LIFECYCLE_LISTENER_KEY) is True
    assert frontend_init._ER_SYNC_REGISTERED_KEY not in hass.data

    # 4) Stop-listener bind failure during ER sync rolls back ER unsub.
    er_unsub = MagicMock()
    with (
        patch.object(frontend_init, "register_entity_registry_sync", return_value=er_unsub),
        patch.object(EventBus, "async_listen_once", side_effect=RuntimeError("er stop bind boom")),
        pytest.raises(RuntimeError, match="er stop bind boom"),
    ):
        await async_setup_frontend(hass)
    er_unsub.assert_called_once_with()
    assert frontend_init._ER_SYNC_REGISTERED_KEY not in hass.data

    # 5) Static asset failure keeps ER registered, skips export cleanup, and recovers on retry.
    with (
        patch.object(frontend_init, "register_entity_registry_sync", return_value=er_unsub),
        patch.object(
            frontend_init,
            "async_register_static_assets",
            new=AsyncMock(side_effect=RuntimeError("static boom")),
        ),
        patch.object(
            frontend_init, "async_cleanup_stale_export_temp_files", new=AsyncMock()
        ) as cleanup_mock,
        pytest.raises(RuntimeError, match="static boom"),
    ):
        await async_setup_frontend(hass)
    assert hass.data.get(frontend_init._ER_SYNC_REGISTERED_KEY) is True
    cleanup_mock.assert_not_awaited()
    assert frontend_init._EXPORT_CLEANUP_DONE_KEY not in hass.data

    # 6) Final retry finishes static assets and export cleanup without re-running steps 1-3.
    with (
        patch.object(frontend_init, "register_ws_commands") as ws_mock,
        patch.object(frontend_init, "register_entity_registry_sync") as er_mock,
        patch.object(frontend_init, "async_register_static_assets", new=AsyncMock()) as static_mock,
        patch.object(
            frontend_init, "async_cleanup_stale_export_temp_files", new=AsyncMock(return_value=1)
        ) as cleanup_mock,
    ):
        await async_setup_frontend(hass)
    ws_mock.assert_not_called()
    er_mock.assert_not_called()
    static_mock.assert_awaited_once_with(hass)
    cleanup_mock.assert_awaited_once_with(hass)
    assert hass.data.get(frontend_init._EXPORT_CLEANUP_DONE_KEY) is True


async def test_export_cleanup_failure_non_fatal_and_cancellation_propagates(
    hass: HomeAssistant,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Cleanup ``Exception`` logs a warning without aborting setup; ``CancelledError`` reraises."""
    # 1) Cleanup OSError does not abort setup, logs warning, and retries cleanly on next setup.
    with (
        caplog.at_level(logging.WARNING, logger=frontend_init.__name__),
        patch.object(frontend_init, "async_register_static_assets", new=AsyncMock()),
        patch.object(
            frontend_init,
            "async_cleanup_stale_export_temp_files",
            new=AsyncMock(side_effect=OSError("export dir unavailable")),
        ) as failing_cleanup,
    ):
        await async_setup_frontend(hass)

    failing_cleanup.assert_awaited_once_with(hass)
    assert frontend_init._EXPORT_CLEANUP_DONE_KEY not in hass.data
    assert any(
        "Failed cleaning up stale export temp files" in record.message for record in caplog.records
    )

    # 2) CancelledError propagates without marking cleanup done.
    with (
        patch.object(frontend_init, "async_register_static_assets", new=AsyncMock()),
        patch.object(
            frontend_init,
            "async_cleanup_stale_export_temp_files",
            new=AsyncMock(side_effect=asyncio.CancelledError()),
        ),
        pytest.raises(asyncio.CancelledError),
    ):
        await async_setup_frontend(hass)
    assert frontend_init._EXPORT_CLEANUP_DONE_KEY not in hass.data

    # 3) Next setup retries cleanup and marks done on success.
    with (
        patch.object(frontend_init, "async_register_static_assets", new=AsyncMock()),
        patch.object(
            frontend_init, "async_cleanup_stale_export_temp_files", new=AsyncMock(return_value=2)
        ) as ok_cleanup,
    ):
        await async_setup_frontend(hass)
    ok_cleanup.assert_awaited_once_with(hass)
    assert hass.data.get(frontend_init._EXPORT_CLEANUP_DONE_KEY) is True


async def test_export_cleanup_serializes_concurrent_setups_and_recovers(
    hass: HomeAssistant,
) -> None:
    """Concurrent multi-tent setups serialize export cleanup and recover after a first failure."""
    entered = asyncio.Event()
    release = asyncio.Event()

    async def _gated_cleanup(_hass: HomeAssistant) -> int:
        entered.set()
        await release.wait()
        return 1

    with (
        patch.object(frontend_init, "async_register_static_assets", new=AsyncMock()),
        patch.object(
            frontend_init,
            "async_cleanup_stale_export_temp_files",
            new=AsyncMock(side_effect=_gated_cleanup),
        ) as cleanup_spy,
    ):
        task_a = asyncio.create_task(async_setup_frontend(hass))
        await entered.wait()
        task_b = asyncio.create_task(async_setup_frontend(hass))
        await asyncio.sleep(0)
        release.set()
        await asyncio.gather(task_a, task_b)

    cleanup_spy.assert_awaited_once_with(hass)
    assert hass.data.get(frontend_init._EXPORT_CLEANUP_DONE_KEY) is True

    # Reset flag: when first concurrent caller fails with OSError, waiting caller retries & wins.
    hass.data.pop(frontend_init._EXPORT_CLEANUP_DONE_KEY, None)
    attempts = 0
    entered_fail = asyncio.Event()
    release_fail = asyncio.Event()

    async def _fail_then_succeed(_hass: HomeAssistant) -> int:
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            entered_fail.set()
            await release_fail.wait()
            raise OSError("transient cleanup failure")
        return 3

    with (
        patch.object(frontend_init, "async_register_static_assets", new=AsyncMock()),
        patch.object(
            frontend_init,
            "async_cleanup_stale_export_temp_files",
            new=AsyncMock(side_effect=_fail_then_succeed),
        ) as retry_spy,
    ):
        first = asyncio.create_task(async_setup_frontend(hass))
        await entered_fail.wait()
        second = asyncio.create_task(async_setup_frontend(hass))
        await asyncio.sleep(0)
        release_fail.set()
        await asyncio.gather(first, second)

    assert retry_spy.await_count == 2
    assert hass.data.get(frontend_init._EXPORT_CLEANUP_DONE_KEY) is True

    # Reset flag: when first concurrent caller is cancelled mid-cleanup, waiter still succeeds.
    hass.data.pop(frontend_init._EXPORT_CLEANUP_DONE_KEY, None)
    entered_cancel = asyncio.Event()
    cancel_calls = 0

    async def _block_first_then_ok(_hass: HomeAssistant) -> int:
        nonlocal cancel_calls
        cancel_calls += 1
        if cancel_calls == 1:
            entered_cancel.set()
            await asyncio.Future()
        return 1

    with (
        patch.object(frontend_init, "async_register_static_assets", new=AsyncMock()),
        patch.object(
            frontend_init,
            "async_cleanup_stale_export_temp_files",
            new=AsyncMock(side_effect=_block_first_then_ok),
        ) as cancel_retry_spy,
    ):
        first_c = asyncio.create_task(async_setup_frontend(hass))
        await entered_cancel.wait()
        second_c = asyncio.create_task(async_setup_frontend(hass))
        await asyncio.sleep(0)
        first_c.cancel()
        results = await asyncio.gather(first_c, second_c, return_exceptions=True)

    assert isinstance(results[0], asyncio.CancelledError)
    assert results[1] is None
    assert cancel_retry_spy.await_count == 2
    assert hass.data.get(frontend_init._EXPORT_CLEANUP_DONE_KEY) is True


async def test_lifecycle_listener_coalesces_burst_suppresses_reload_and_cancels_on_stop(
    hass: HomeAssistant,
) -> None:
    """Lifecycle listener debounces burst signals by one tick and cancels pending handle on stop."""
    with (
        patch.object(frontend_init, "async_register_static_assets", new=AsyncMock()),
        patch.object(
            frontend_init, "async_cleanup_stale_export_temp_files", new=AsyncMock(return_value=0)
        ),
        patch.object(frontend_init, "async_sync_sidebar_dashboard", new=AsyncMock()) as sync_mock,
    ):
        await async_setup_frontend(hass)

        entry_a = _make_kc_entry(hass, entry_id="burst_a", state=ConfigEntryState.LOADED)
        entry_b = _make_kc_entry(hass, entry_id="burst_b", state=ConfigEntryState.LOADED)

        # 1) Synchronous burst across multiple entries coalesces into a single sidebar sync.
        entry_a.mock_state(hass, ConfigEntryState.NOT_LOADED)
        entry_b.mock_state(hass, ConfigEntryState.SETUP_ERROR)
        entry_a.mock_state(hass, ConfigEntryState.SETUP_RETRY)
        await hass.async_block_till_done()
        sync_mock.assert_awaited_once_with(hass)

        # 2) Same-turn reload (NOT_LOADED -> SETUP_IN_PROGRESS) skips sidebar sync completely.
        sync_mock.reset_mock()
        entry_a.mock_state(hass, ConfigEntryState.NOT_LOADED)
        entry_a.mock_state(hass, ConfigEntryState.SETUP_IN_PROGRESS)
        await hass.async_block_till_done()
        sync_mock.assert_not_awaited()

        # 3) Entering CoreState.stopping before the deferred tick runs suppresses the flush.
        entry_a.mock_state(hass, ConfigEntryState.NOT_LOADED)
        hass.set_state(CoreState.stopping)
        try:
            await hass.async_block_till_done()
        finally:
            hass.set_state(CoreState.running)
        sync_mock.assert_not_awaited()

        # 4) EVENT_HOMEASSISTANT_STOP cancels a queued call_soon handle synchronously.
        entry_a.mock_state(hass, ConfigEntryState.SETUP_ERROR)
        hass.bus.async_fire(EVENT_HOMEASSISTANT_STOP)
        await hass.async_block_till_done()
        sync_mock.assert_not_awaited()
