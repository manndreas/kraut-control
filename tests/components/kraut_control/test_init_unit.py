"""Unit tests for KrautControl integration setup, reload, unload, and removal lifecycle."""

from __future__ import annotations

import asyncio
import math
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import cast
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.const import EVENT_HOMEASSISTANT_FINAL_WRITE, Platform
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import ConfigEntryNotReady
from homeassistant.helpers import entity_platform
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

import custom_components.kraut_control as kc_init
from custom_components.kraut_control import (
    CONFIG_SCHEMA,
    PLATFORMS,
    async_remove_entry,
    async_setup,
    async_setup_entry,
    async_unload_entry,
)
from custom_components.kraut_control.adapters import ManualOverrideTracker
from custom_components.kraut_control.const import (
    CONF_FUSION_STRATEGY,
    CONF_INITIAL_PHASE,
    CONF_MANUAL_HOLD_MINUTES,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_PROPAGATION_DOME_USED,
    DEFAULT_MANUAL_HOLD_MINUTES,
    DOMAIN,
    OPT_MANUAL_TARGET_RH_PCT,
    OPT_MANUAL_TARGET_TEMP_C,
    OPT_MANUAL_TARGET_VPD_KPA,
)
from custom_components.kraut_control.coordinator import KrautControlCoordinator
from custom_components.kraut_control.engine.models import GrowthPhase, OperatingMode
from custom_components.kraut_control.frontend.const import SIGNAL_FRONTEND_UPDATE
from custom_components.kraut_control.media_source import store_ephemeral_ai_photo
from custom_components.kraut_control.models import (
    KrautControlConfigEntry,
    KrautControlRuntimeData,
)
from custom_components.kraut_control.persistence import KrautControlStore
from custom_components.kraut_control.repairs import ISSUE_EMPTY_TANK_PREFIX

from ._helpers import make_growbox_entry, make_jpeg_bytes


def _as_kc_entry(entry: MockConfigEntry) -> KrautControlConfigEntry:
    """Cast a ``MockConfigEntry`` to ``KrautControlConfigEntry`` for direct lifecycle calls."""
    return cast(KrautControlConfigEntry, entry)


def _as_object_entry(entry: MockConfigEntry) -> ConfigEntry[object]:
    """Cast a ``MockConfigEntry`` to ``ConfigEntry[object]`` to verify generic removal typing."""
    return cast(ConfigEntry[object], entry)


def test_public_exports_and_schema_contract() -> None:
    """Verify ``__all__``, platform list, and config-entry-only schema contract."""
    assert kc_init.__all__ == [
        "CONFIG_SCHEMA",
        "PLATFORMS",
        "async_migrate_entry",
        "async_remove_entry",
        "async_setup",
        "async_setup_entry",
        "async_unload_entry",
    ]
    assert PLATFORMS == (
        Platform.SELECT,
        Platform.SENSOR,
        Platform.BINARY_SENSOR,
        Platform.NUMBER,
        Platform.SWITCH,
        Platform.BUTTON,
        Platform.CLIMATE,
        Platform.CALENDAR,
    )
    assert CONFIG_SCHEMA({}) == {}


def test_get_runtime_data_validates_type(hass: HomeAssistant) -> None:
    """``_get_runtime_data`` returns ``None`` for absent or non-runtime payloads."""
    entry = make_growbox_entry(name="Runtime Check", unique_id="runtime_check")
    assert kc_init._get_runtime_data(entry) is None

    entry.runtime_data = "not_runtime_data"
    assert kc_init._get_runtime_data(entry) is None

    store = KrautControlStore(hass, entry.entry_id)
    tracker = ManualOverrideTracker(hass)
    runtime = KrautControlRuntimeData(
        store=store,
        state=MagicMock(),
        startup_grace=MagicMock(),
        override_tracker=tracker,
        adapters={},
        coordinator=MagicMock(spec=KrautControlCoordinator),
    )
    entry.runtime_data = runtime
    assert kc_init._get_runtime_data(entry) is runtime


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        (None, float(DEFAULT_MANUAL_HOLD_MINUTES)),
        (True, float(DEFAULT_MANUAL_HOLD_MINUTES)),
        (False, float(DEFAULT_MANUAL_HOLD_MINUTES)),
        ("invalid", float(DEFAULT_MANUAL_HOLD_MINUTES)),
        (float("nan"), float(DEFAULT_MANUAL_HOLD_MINUTES)),
        (float("inf"), float(DEFAULT_MANUAL_HOLD_MINUTES)),
        (float("-inf"), float(DEFAULT_MANUAL_HOLD_MINUTES)),
        (-1, float(DEFAULT_MANUAL_HOLD_MINUTES)),
        (-30.5, float(DEFAULT_MANUAL_HOLD_MINUTES)),
        (0, 0.0),
        (0.0, 0.0),
        (-0.0, 0.0),
        (45, 45.0),
        ("60", 60.0),
        (999, 240.0),
    ],
)
def test_resolve_manual_hold_minutes_clamps_and_sanitizes(raw: object, expected: float) -> None:
    """Manual-hold option rejects negative/non-finite inputs, preserves 0, and clamps to max."""
    resolved = kc_init._resolve_manual_hold_minutes(raw)
    assert resolved == expected
    if resolved == 0.0:
        assert math.copysign(1.0, resolved) == 1.0


def test_merge_exclusion_expiry_and_persisted_override_resolution(hass: HomeAssistant) -> None:
    """Persisted holds and exclusions normalize casing/whitespace, merge safely, and drop stale."""
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    t_early = now + timedelta(minutes=10)
    t_mid = now + timedelta(minutes=20)
    t_late = now + timedelta(minutes=35)
    t_expired = now - timedelta(minutes=5)

    assert kc_init._merge_exclusion_expiry(None, t_early) is None
    assert kc_init._merge_exclusion_expiry(t_early, None) is None
    assert kc_init._merge_exclusion_expiry(t_late, t_early) == t_late
    assert kc_init._merge_exclusion_expiry(t_early, t_late) == t_late

    adapter_by_lower = {
        "fan.exh": "fan.exh",
        "heater.tent": "heater.tent",
        "humidifier.tent": "humidifier.tent",
        "light.led": "light.led",
    }
    holds = kc_init._resolve_persisted_holds(
        {
            "  FAN.EXH ": t_early.replace(tzinfo=None),
            "fan.exh": t_late,
            "Fan.Exh": t_mid,
            "fan.removed": t_late,
        },
        adapter_by_lower,
    )
    assert holds == {"fan.exh": t_late}

    exclusions = kc_init._resolve_persisted_exclusions(
        {
            " FAN.EXH ": t_early,
            "fan.exh": t_mid,
            "HEATER.TENT": t_late,
            "heater.tent": None,
            "HUMIDIFIER.TENT": None,
            "humidifier.tent": t_mid,
            "light.led": t_expired,
            "switch.removed": None,
        },
        adapter_by_lower,
    )
    assert exclusions == {
        "fan.exh": t_mid,
        "heater.tent": None,
        "humidifier.tent": None,
        "light.led": t_expired,
    }

    tracker = ManualOverrideTracker(hass, hold_minutes=30.0)
    state = MagicMock(
        manual_holds={"fan.exh": t_late, "LIGHT.LED": t_mid, "fan.removed": t_late},
        excluded_actuators={"FAN.EXH": t_mid, "heater.tent": None, "light.led": t_expired},
    )
    adapters = {aid: MagicMock() for aid in adapter_by_lower.values()}
    kc_init._restore_persisted_overrides(tracker, state, adapters, now_utc=now)

    # Active exclusion on fan.exh suppresses the overlapping persisted hold.
    assert tracker.active_exclusions(now_utc=now) == {"fan.exh": t_mid, "heater.tent": None}
    assert tracker.active_holds(now_utc=now) == {"light.led": t_mid}


@pytest.mark.parametrize(
    ("raw_phase_day", "expected_day_offset"),
    [
        (None, 0),
        (True, 0),
        (False, 0),
        ("not-a-number", 0),
        (float("nan"), 0),
        (float("inf"), 0),
        (0, 0),
        (-5, 0),
        ("14.0", 13),
        (10, 9),
    ],
)
async def test_load_and_seed_state_sanitizes_corrupt_phase_day(
    hass: HomeAssistant,
    raw_phase_day: object,
    expected_day_offset: int,
) -> None:
    """Corrupt or out-of-range ``CONF_PHASE_DAY`` never crashes state loading or seeding."""
    fixed_now = datetime(2026, 7, 1, 12, 0, tzinfo=UTC)
    entry = make_growbox_entry(
        name="Phase Day Tent",
        unique_id=f"phase_day_{raw_phase_day!r}",
        extra_data={CONF_PHASE_DAY: raw_phase_day},
    )
    entry.add_to_hass(hass)

    with patch("custom_components.kraut_control.dt_util.utcnow", return_value=fixed_now):
        _store, state = await kc_init._async_load_and_seed_state(hass, _as_kc_entry(entry))

    expected_start = fixed_now - timedelta(days=expected_day_offset)
    assert state.counters.phase_started_at == expected_start
    assert state.counters.run_started_at == expected_start

    # Second load finds already-seeded timestamps/history and skips redundant disk writes.
    with patch.object(KrautControlStore, "async_save", autospec=True) as save_spy:
        _store2, state2 = await kc_init._async_load_and_seed_state(hass, _as_kc_entry(entry))
    save_spy.assert_not_awaited()
    assert state2.counters.phase_started_at == expected_start


async def test_async_setup_initializes_domain_services_and_frontend(hass: HomeAssistant) -> None:
    """``async_setup`` initializes domain data, registers services, and sets up frontend."""
    with (
        patch("custom_components.kraut_control.async_get_domain_data") as get_domain_mock,
        patch("custom_components.kraut_control.async_setup_services") as setup_services_mock,
        patch(
            "custom_components.kraut_control.async_setup_frontend",
            new=AsyncMock(),
        ) as setup_frontend_mock,
    ):
        assert await async_setup(hass, {}) is True

    get_domain_mock.assert_called_once_with(hass)
    setup_services_mock.assert_called_once_with(hass)
    setup_frontend_mock.assert_awaited_once_with(hass)


async def test_setup_entry_manual_mode_and_hold_refresh_callback(hass: HomeAssistant) -> None:
    """MANUAL mode seeds missing targets and hold callbacks respect ``is_unloading``."""
    hass.states.async_set("sensor.m_temp", "24.0")
    hass.states.async_set("sensor.m_rh", "55.0")
    entry = make_growbox_entry(
        name="Manual Mode Tent",
        unique_id="manual_mode_tent",
        temp_sensors=("sensor.m_temp",),
        humidity_sensors=("sensor.m_rh",),
        operating_mode=OperatingMode.MANUAL.value,
        options={CONF_MANUAL_HOLD_MINUTES: 0},
    )
    entry.add_to_hass(hass)

    assert await hass.config_entries.async_setup(entry.entry_id) is True
    await hass.async_block_till_done()

    assert OPT_MANUAL_TARGET_TEMP_C in entry.options
    assert OPT_MANUAL_TARGET_RH_PCT in entry.options
    assert OPT_MANUAL_TARGET_VPD_KPA in entry.options
    runtime = entry.runtime_data
    assert runtime.override_tracker.hold_minutes == 0.0

    # Trigger registered hold callback while active, then again while unloading.
    on_hold = runtime.override_tracker._on_hold_changed
    assert on_hold is not None
    with patch.object(
        runtime.coordinator,
        "async_request_refresh",
        new=AsyncMock(),
    ) as refresh_spy:
        on_hold()
        await hass.async_block_till_done()
        assert refresh_spy.await_count == 1

        runtime.coordinator._unloading = True
        on_hold()
        await hass.async_block_till_done()
        assert refresh_spy.await_count == 1
        runtime.coordinator._unloading = False

    assert await hass.config_entries.async_unload(entry.entry_id) is True


async def test_teardown_runtime_stops_tracker_and_cancels_pending_store_on_error(
    hass: HomeAssistant,
) -> None:
    """``_async_teardown_runtime`` stops listeners and disarms Store even if shutdown raises."""
    entry = make_growbox_entry(name="Teardown Error Tent", unique_id="teardown_error_tent")
    entry.add_to_hass(hass)
    store = KrautControlStore(hass, entry.entry_id)
    state = await store.async_load()
    state.run_counter = 9
    store.async_delay_save(state, delay=300.0)
    assert store.is_closed is False

    tracker = MagicMock(spec=ManualOverrideTracker)
    domain_arbiter = MagicMock()
    coordinator = MagicMock(spec=KrautControlCoordinator)
    coordinator.store = store
    coordinator.room_key = "room_a"
    coordinator.domain_arbiter = domain_arbiter
    coordinator.async_shutdown_entry = AsyncMock(side_effect=RuntimeError("shutdown failed"))

    with pytest.raises(RuntimeError, match="shutdown failed"):
        await kc_init._async_teardown_runtime(
            _as_kc_entry(entry),
            coordinator=coordinator,
            override_tracker=tracker,
            persist_state=False,
        )

    tracker.set_on_hold_changed.assert_called_once_with(None)
    domain_arbiter.set_member_refresh_callback.assert_called_once_with(
        "room_a", entry.entry_id, None
    )
    tracker.async_stop.assert_called_once_with()
    assert store.is_closed is True

    # Triggering FINAL_WRITE or subsequent saves on the closed store must not persist to disk.
    hass.bus.async_fire(EVENT_HOMEASSISTANT_FINAL_WRITE)
    await hass.async_block_till_done()
    await store.async_save(state)
    store.async_delay_save(state, delay=0.0)
    await hass.async_block_till_done()
    reloaded = await KrautControlStore(hass, entry.entry_id).async_load()
    assert reloaded.run_counter == 1

    # With persist_state=True, tracker.async_stop still runs on error and store stays open.
    store_persist = KrautControlStore(hass, f"{entry.entry_id}_persist")
    coordinator.store = store_persist
    tracker.reset_mock()
    with pytest.raises(RuntimeError, match="shutdown failed"):
        await kc_init._async_teardown_runtime(
            _as_kc_entry(entry),
            coordinator=coordinator,
            override_tracker=tracker,
            persist_state=True,
        )
    tracker.async_stop.assert_called_once_with()
    assert store_persist.is_closed is False


async def test_failed_setup_disarms_delayed_store_save_and_preserves_original_error(
    hass: HomeAssistant,
) -> None:
    """Aborted setup cancels queued delayed writes and never masks ``ConfigEntryNotReady``."""
    entry = make_growbox_entry(
        name="Delayed Save Abort Tent",
        unique_id="delayed_save_abort_tent",
        temp_sensors=("sensor.ds_t",),
        humidity_sensors=("sensor.ds_h",),
        exhaust_fan="fan.ds_exh",
    )
    entry.add_to_hass(hass)
    captured_stores: list[KrautControlStore] = []
    orig_store_init = KrautControlStore.__init__

    def _capture_store_init(self: KrautControlStore, hass_arg: HomeAssistant, eid: str) -> None:
        orig_store_init(self, hass_arg, eid)
        captured_stores.append(self)

    async def _first_refresh_schedules_delay(self: KrautControlCoordinator) -> None:
        self.store.async_delay_save(self.stored_state, delay=300.0)

    with (
        patch.object(KrautControlStore, "__init__", _capture_store_init),
        patch.object(
            KrautControlCoordinator,
            "async_config_entry_first_refresh",
            _first_refresh_schedules_delay,
        ),
        patch.object(
            hass.config_entries,
            "async_forward_entry_setups",
            new=AsyncMock(side_effect=ConfigEntryNotReady("transient bridge timeout")),
        ),
        patch(
            "custom_components.kraut_control.async_sync_sidebar_dashboard",
            new=AsyncMock(side_effect=RuntimeError("sidebar failure must not mask")),
        ),
        pytest.raises(ConfigEntryNotReady, match="transient bridge timeout"),
    ):
        await async_setup_entry(hass, _as_kc_entry(entry))

    assert len(captured_stores) == 1
    closed_store = captured_stores[0]
    assert closed_store.is_closed is True
    assert not hasattr(entry, "runtime_data")

    # Firing FINAL_WRITE or invoking saves after aborted setup must not write to disk.
    with patch.object(closed_store._store, "_async_write_data", new=AsyncMock()) as write_spy:
        hass.bus.async_fire(EVENT_HOMEASSISTANT_FINAL_WRITE)
        await hass.async_block_till_done()
        await closed_store.async_save(await KrautControlStore(hass, entry.entry_id).async_load())
        closed_store.async_delay_save(
            await KrautControlStore(hass, entry.entry_id).async_load(), delay=0.0
        )
        await hass.async_block_till_done()
    write_spy.assert_not_awaited()


async def test_failed_setup_after_platform_forward_unloads_platforms_and_handles_cleanup_errors(
    hass: HomeAssistant,
) -> None:
    """Late setup errors unload already-forwarded platforms and survive secondary cleanup faults."""
    hass.states.async_set("sensor.late_t", "24.0")
    hass.states.async_set("sensor.late_h", "55.0")
    entry = make_growbox_entry(
        name="Late Fail Tent",
        unique_id="late_fail_tent",
        temp_sensors=("sensor.late_t",),
        humidity_sensors=("sensor.late_h",),
    )
    entry.add_to_hass(hass)

    # 1) Sidebar sync fails AFTER all platforms were forwarded -> platforms are unloaded cleanly.
    with (
        patch(
            "custom_components.kraut_control.async_sync_sidebar_dashboard",
            new=AsyncMock(side_effect=RuntimeError("sidebar exploded")),
        ),
        patch.object(
            hass.config_entries,
            "async_unload_platforms",
            wraps=hass.config_entries.async_unload_platforms,
        ) as unload_spy,
    ):
        assert await hass.config_entries.async_setup(entry.entry_id) is False
        await hass.async_block_till_done()

    unload_spy.assert_awaited_once()
    assert unload_spy.await_args is not None
    unloaded_domains = unload_spy.await_args.args[1]
    assert set(unloaded_domains) == {p.value for p in PLATFORMS}
    assert not hasattr(entry, "runtime_data")
    assert all(
        getattr(p.config_entry, "entry_id", None) != entry.entry_id
        for p in entity_platform.async_get_platforms(hass, DOMAIN)
    )

    # 2) Direct cleanup coverage: platform unload error + teardown error + foreign platforms.
    fake_platforms = [
        SimpleNamespace(domain="sensor", config_entry=None),
        SimpleNamespace(domain="sensor", config_entry=SimpleNamespace(entry_id="other_entry")),
        SimpleNamespace(domain="sensor", config_entry=entry),
        SimpleNamespace(domain="sensor", config_entry=entry),
        SimpleNamespace(domain="switch", config_entry=entry),
    ]
    entry.runtime_data = "stale"
    with (
        patch(
            "custom_components.kraut_control.entity_platform.async_get_platforms",
            return_value=fake_platforms,
        ),
        patch.object(
            hass.config_entries,
            "async_unload_platforms",
            new=AsyncMock(side_effect=RuntimeError("unload boom")),
        ) as unload_err_spy,
        patch(
            "custom_components.kraut_control._async_teardown_runtime",
            new=AsyncMock(side_effect=RuntimeError("teardown boom")),
        ) as teardown_err_spy,
        patch(
            "custom_components.kraut_control.async_sync_sidebar_dashboard",
            new=AsyncMock(side_effect=RuntimeError("sidebar boom")),
        ) as sidebar_err_spy,
    ):
        await kc_init._async_cleanup_failed_setup(
            hass,
            _as_kc_entry(entry),
            coordinator=MagicMock(spec=KrautControlCoordinator),
            override_tracker=MagicMock(spec=ManualOverrideTracker),
        )

    unload_err_spy.assert_awaited_once_with(entry, ("sensor", "switch"))
    teardown_err_spy.assert_awaited_once()
    sidebar_err_spy.assert_awaited_once_with(hass)
    assert not hasattr(entry, "runtime_data")


async def test_failed_setup_preserves_cancelled_error_without_runtime_data(
    hass: HomeAssistant,
) -> None:
    """``asyncio.CancelledError`` during first refresh cleans up and propagates unmasked."""
    entry = make_growbox_entry(
        name="Cancelled Tent",
        unique_id="cancelled_tent",
        temp_sensors=("sensor.c_t",),
        humidity_sensors=("sensor.c_h",),
    )
    entry.add_to_hass(hass)

    with (
        patch.object(
            KrautControlCoordinator,
            "async_config_entry_first_refresh",
            new=AsyncMock(side_effect=asyncio.CancelledError()),
        ),
        pytest.raises(asyncio.CancelledError),
    ):
        await async_setup_entry(hass, _as_kc_entry(entry))

    assert not hasattr(entry, "runtime_data")


async def test_unload_entry_guards_runtime_data_and_ephemeral_photo_cleanup(
    hass: HomeAssistant,
) -> None:
    """``async_unload_entry`` excludes unloading siblings and clears photos on last unload."""
    hass.states.async_set("sensor.u_t", "24.0")
    hass.states.async_set("sensor.u_h", "55.0")
    entry_a = make_growbox_entry(
        name="Unload Tent A",
        unique_id="unload_tent_a",
        temp_sensors=("sensor.u_t",),
        humidity_sensors=("sensor.u_h",),
    )
    entry_b = make_growbox_entry(
        name="Unload Tent B",
        unique_id="unload_tent_b",
        temp_sensors=("sensor.u_t",),
        humidity_sensors=("sensor.u_h",),
    )
    entry_idle = make_growbox_entry(
        name="Idle Tent",
        unique_id="idle_tent",
        temp_sensors=("sensor.u_t",),
        humidity_sensors=("sensor.u_h",),
    )
    entry_broken = make_growbox_entry(
        name="Broken Runtime Tent",
        unique_id="broken_runtime_tent",
        temp_sensors=("sensor.u_t",),
        humidity_sensors=("sensor.u_h",),
    )
    entry_a.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_a.entry_id) is True
    entry_b.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_b.entry_id) is True
    entry_idle.add_to_hass(hass)
    entry_broken.add_to_hass(hass)
    entry_broken.mock_state(hass, ConfigEntryState.LOADED)
    entry_broken.runtime_data = "invalid_runtime"

    # Unloading entry_a while entry_b is still loaded and active keeps ephemeral AI photos.
    store_ephemeral_ai_photo(hass, make_jpeg_bytes())
    with patch("custom_components.kraut_control.clear_ephemeral_ai_photos") as clear_spy:
        assert await hass.config_entries.async_unload(entry_a.entry_id) is True
    clear_spy.assert_not_called()

    # Marking entry_b as unloading makes entry_b excluded, so unloading entry_broken clears photos.
    entry_b.runtime_data.coordinator._unloading = True
    with (
        patch.object(
            hass.config_entries,
            "async_unload_platforms",
            new=AsyncMock(return_value=True),
        ),
        patch("custom_components.kraut_control.clear_ephemeral_ai_photos") as clear_last_spy,
    ):
        assert await async_unload_entry(hass, _as_kc_entry(entry_broken)) is True
    clear_last_spy.assert_called_once_with(hass)

    # Clean up entry_b normally as well.
    entry_b.runtime_data.coordinator._unloading = False
    assert await hass.config_entries.async_unload(entry_b.entry_id) is True


async def test_unload_entry_returns_false_without_side_effects_when_platforms_fail(
    hass: HomeAssistant,
) -> None:
    """When platform unload returns False, teardown and notifications are skipped."""
    entry = make_growbox_entry(name="Failed Unload Tent", unique_id="failed_unload_tent")
    entry.add_to_hass(hass)
    with (
        patch.object(
            hass.config_entries,
            "async_unload_platforms",
            new=AsyncMock(return_value=False),
        ),
        patch("custom_components.kraut_control.clear_ephemeral_ai_photos") as clear_spy,
    ):
        assert await async_unload_entry(hass, _as_kc_entry(entry)) is False
    clear_spy.assert_not_called()


async def test_async_remove_entry_cleans_repairs_store_sidebar_and_notifies_frontend(
    hass: HomeAssistant,
) -> None:
    """``async_remove_entry`` removes entry repairs and storage, syncs sidebar, and broadcasts."""
    entry = make_growbox_entry(name="Remove Tent", unique_id="remove_tent")
    other = make_growbox_entry(name="Keep Tent", unique_id="keep_tent")
    entry.add_to_hass(hass)
    other.add_to_hass(hass)

    # Seed persisted store and entry-scoped repair issue alongside an unrelated sibling issue.
    store = KrautControlStore(hass, entry.entry_id)
    state = await store.async_load()
    await store.async_save(state)
    ir.async_create_issue(
        hass,
        DOMAIN,
        f"{ISSUE_EMPTY_TANK_PREFIX}{entry.entry_id}",
        is_fixable=False,
        severity=ir.IssueSeverity.WARNING,
        translation_key="empty_appliance_tank",
        data={"entry_id": entry.entry_id},
    )
    ir.async_create_issue(
        hass,
        DOMAIN,
        f"{ISSUE_EMPTY_TANK_PREFIX}{other.entry_id}",
        is_fixable=False,
        severity=ir.IssueSeverity.WARNING,
        translation_key="empty_appliance_tank",
        data={"entry_id": other.entry_id},
    )

    signals: list[tuple[str | None, str]] = []

    @callback
    def _on_frontend_update(eid: str | None, topic: str) -> None:
        signals.append((eid, topic))

    unsub = async_dispatcher_connect(
        hass,
        SIGNAL_FRONTEND_UPDATE,
        _on_frontend_update,
    )
    try:
        with patch(
            "custom_components.kraut_control.async_sync_sidebar_dashboard",
            new=AsyncMock(),
        ) as sync_spy:
            await async_remove_entry(hass, _as_object_entry(entry))
    finally:
        unsub()

    issue_reg = ir.async_get(hass)
    assert (DOMAIN, f"{ISSUE_EMPTY_TANK_PREFIX}{entry.entry_id}") not in issue_reg.issues
    assert (DOMAIN, f"{ISSUE_EMPTY_TANK_PREFIX}{other.entry_id}") in issue_reg.issues
    assert await store._store.async_load() is None
    sync_spy.assert_awaited_once_with(hass, removing_entry_id=entry.entry_id)
    assert (None, "config") in signals


async def test_reload_entry_guards_runtime_unloading_and_suppression(hass: HomeAssistant) -> None:
    """``_async_reload_entry`` skips reload while unloading or suppressed, else reloads."""
    entry = make_growbox_entry(name="Reload Guard Tent", unique_id="reload_guard_tent")
    entry.add_to_hass(hass)

    # 1) Missing or non-runtime data -> reloads.
    with patch.object(hass.config_entries, "async_reload", new=AsyncMock()) as reload_spy:
        await kc_init._async_reload_entry(hass, _as_kc_entry(entry))
        reload_spy.assert_awaited_once_with(entry.entry_id)

    coordinator = MagicMock(spec=KrautControlCoordinator)
    coordinator.is_unloading = True
    coordinator.consume_reload_suppression = MagicMock(return_value=False)
    entry.runtime_data = KrautControlRuntimeData(
        store=KrautControlStore(hass, entry.entry_id),
        state=MagicMock(),
        startup_grace=MagicMock(),
        override_tracker=ManualOverrideTracker(hass),
        adapters={},
        coordinator=coordinator,
    )

    # 2) Unloading coordinator -> skips reload without consuming suppression token.
    with patch.object(hass.config_entries, "async_reload", new=AsyncMock()) as reload_spy:
        await kc_init._async_reload_entry(hass, _as_kc_entry(entry))
        reload_spy.assert_not_awaited()
        coordinator.consume_reload_suppression.assert_not_called()

    # 3) Active coordinator with suppression token -> skips reload.
    coordinator.is_unloading = False
    coordinator.consume_reload_suppression.return_value = True
    with patch.object(hass.config_entries, "async_reload", new=AsyncMock()) as reload_spy:
        await kc_init._async_reload_entry(hass, _as_kc_entry(entry))
        reload_spy.assert_not_awaited()
        coordinator.consume_reload_suppression.assert_called_once_with()

    # 4) Active coordinator without stored snapshot -> reloads entry.
    coordinator.consume_reload_suppression.return_value = False
    with patch.object(hass.config_entries, "async_reload", new=AsyncMock()) as reload_spy:
        await kc_init._async_reload_entry(hass, _as_kc_entry(entry))
        reload_spy.assert_awaited_once_with(entry.entry_id)

    # 5) Stored snapshot matches after non-structural edit -> refreshes live without reload.
    kc_init._store_entry_snapshots(hass, entry)
    hass.config_entries.async_update_entry(entry, options={CONF_FUSION_STRATEGY: "median"})
    coordinator.bump_state_revision = MagicMock()
    coordinator.async_refresh = AsyncMock()
    with (
        patch.object(hass.config_entries, "async_reload", new=AsyncMock()) as reload_spy,
        patch(
            "custom_components.kraut_control.async_sync_sidebar_dashboard",
            new=AsyncMock(),
        ) as sidebar_spy,
        patch("custom_components.kraut_control.async_notify_frontend_update") as notify_spy,
    ):
        await kc_init._async_reload_entry(hass, _as_kc_entry(entry))
        reload_spy.assert_not_awaited()
        coordinator.bump_state_revision.assert_called_once_with()
        coordinator.async_refresh.assert_awaited_once_with()
        sidebar_spy.assert_not_awaited()
        notify_spy.assert_called_once_with(hass, entry_id=entry.entry_id, topic="config")

    # 6) Unloading mid-refresh aborts post-refresh sidebar/frontend notifications safely.
    hass.config_entries.async_update_entry(
        entry,
        options={CONF_FUSION_STRATEGY: "median", CONF_PROPAGATION_DOME_USED: True},
    )

    async def _unload_during_refresh() -> None:
        coordinator.is_unloading = True

    coordinator.async_refresh = AsyncMock(side_effect=_unload_during_refresh)
    with (
        patch.object(hass.config_entries, "async_reload", new=AsyncMock()) as reload_spy,
        patch(
            "custom_components.kraut_control.async_sync_sidebar_dashboard",
            new=AsyncMock(),
        ) as sidebar_spy,
        patch("custom_components.kraut_control.async_notify_frontend_update") as notify_spy,
    ):
        await kc_init._async_reload_entry(hass, _as_kc_entry(entry))
        reload_spy.assert_not_awaited()
        sidebar_spy.assert_not_awaited()
        notify_spy.assert_not_called()

    # 7) Suppressed reload with a stored snapshot refreshes the baseline snapshot.
    coordinator.is_unloading = False
    coordinator.consume_reload_suppression.return_value = True
    hass.config_entries.async_update_entry(entry, title="In-Place Updated Title")
    with patch.object(hass.config_entries, "async_reload", new=AsyncMock()) as reload_spy:
        await kc_init._async_reload_entry(hass, _as_kc_entry(entry))
        reload_spy.assert_not_awaited()
    assert kc_init._entry_snapshots(hass)[entry.entry_id].setup.title == "In-Place Updated Title"

    # 8) Clearing snapshots removes the stored entry cleanly (idempotent when already absent).
    kc_init._clear_entry_snapshots(hass, entry.entry_id)
    assert entry.entry_id not in kc_init._entry_snapshots(hass)
    hass.data.pop(kc_init._ENTRY_SNAPSHOTS_KEY, None)
    kc_init._clear_entry_snapshots(hass, entry.entry_id)


async def test_setup_entry_falls_back_on_unknown_enums_and_corrupt_options(
    hass: HomeAssistant,
) -> None:
    """Invalid phase/mode/hold-minutes in config entry fall back cleanly during setup."""
    entry = make_growbox_entry(
        name="Corrupt Defaults Tent",
        unique_id="corrupt_defaults_tent",
        extra_data={
            CONF_INITIAL_PHASE: "invalid_phase",
            CONF_OPERATING_MODE: 999,
            CONF_PHASE_DAY: "bad",
        },
        options={CONF_MANUAL_HOLD_MINUTES: -15},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id) is True
    assert entry.runtime_data.state.active_phase is GrowthPhase.EARLY_VEG
    assert entry.runtime_data.state.operating_mode is OperatingMode.AUTOPILOT
    assert entry.runtime_data.override_tracker.hold_minutes == float(DEFAULT_MANUAL_HOLD_MINUTES)
    assert await hass.config_entries.async_unload(entry.entry_id) is True


async def test_setup_entry_restores_case_variant_holds_and_exclusions(hass: HomeAssistant) -> None:
    """Full setup restores case/whitespace-padded holds and drops stale actuator IDs."""
    entry = make_growbox_entry(
        name="Case Restore Tent",
        unique_id="case_restore_tent",
        exhaust_fan="fan.case_exh",
        heater="switch.case_heat",
        operating_mode=OperatingMode.ADVISOR.value,
    )
    entry.add_to_hass(hass)
    store = KrautControlStore(hass, entry.entry_id)
    st = await store.async_load()
    future = dt_util.utcnow() + timedelta(minutes=20)
    st.manual_holds = {" FAN.CASE_EXH ": future, "fan.removed": future}
    st.excluded_actuators = {" SWITCH.CASE_HEAT ": None}
    await store.async_save(st)

    assert await hass.config_entries.async_setup(entry.entry_id) is True
    tracker = entry.runtime_data.override_tracker
    assert "fan.case_exh" in tracker.active_holds()
    assert "fan.removed" not in tracker.active_holds()
    assert tracker.active_exclusions() == {"switch.case_heat": None}
    assert await hass.config_entries.async_unload(entry.entry_id) is True
