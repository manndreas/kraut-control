"""Integration lifecycle tests for KrautControl."""

from __future__ import annotations

from pathlib import Path

from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType

from custom_components.kraut_control import adapters, async_setup, engine, frontend
from custom_components.kraut_control.const import (
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_GENETICS_TYPE,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_LIGHTS_ON_TIME,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_TEMP_SENSORS,
    DEFAULT_NAME,
    DOMAIN,
)
from custom_components.kraut_control.engine.models import GrowthPhase, OperatingMode

from ._helpers import has_shared_room, make_growbox_entry


async def test_three_step_setup_multi_tent_and_entry_lifecycle(hass: HomeAssistant) -> None:
    """Verify 3-step setup, multi-tent coexistence, reload, unload, and storage cleanup."""
    assert adapters is not None
    assert engine is not None
    assert frontend is not None
    assert await async_setup(hass, {}) is True

    hass.states.async_set("sensor.tent_temp", "24.5")
    hass.states.async_set("sensor.tent_rh", "58.0")

    step1 = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    assert step1.get("type") is FlowResultType.FORM
    assert step1.get("step_id") == "user"

    flow_id = str(step1["flow_id"])
    step2 = await hass.config_entries.flow.async_configure(
        flow_id,
        {
            CONF_NAME: DEFAULT_NAME,
            CONF_TEMP_SENSORS: ["sensor.tent_temp"],
            CONF_HUMIDITY_SENSORS: ["sensor.tent_rh"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_flower",
            CONF_PHASE_DAY: 14,
        },
    )
    assert step2.get("type") is FlowResultType.FORM
    assert step2.get("step_id") == "actuators"

    step3 = await hass.config_entries.flow.async_configure(
        flow_id,
        {
            CONF_LIGHTS_ON_TIME: "20:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
        },
    )
    assert step3.get("type") is FlowResultType.FORM
    assert step3.get("step_id") == "climate"

    done = await hass.config_entries.flow.async_configure(
        flow_id,
        {CONF_OPERATING_MODE: "advisor"},
    )
    assert done.get("type") is FlowResultType.CREATE_ENTRY
    entry = done.get("result")
    assert entry is not None
    assert entry.state is ConfigEntryState.LOADED
    assert entry.runtime_data.state.active_phase is GrowthPhase.EARLY_FLOWER
    assert entry.runtime_data.state.operating_mode is OperatingMode.ADVISOR

    # Duplicate growbox name aborts immediately at Step 1
    dup = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    dup_res = await hass.config_entries.flow.async_configure(
        str(dup["flow_id"]),
        {
            CONF_NAME: DEFAULT_NAME,
            CONF_TEMP_SENSORS: ["sensor.tent_temp"],
            CONF_HUMIDITY_SENSORS: ["sensor.tent_rh"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
        },
    )
    assert dup_res.get("type") is FlowResultType.ABORT
    assert dup_res.get("reason") == "already_configured"

    # Second growbox with a distinct name coexists cleanly (multi-tent freedom)
    tent2 = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    t2_id = str(tent2["flow_id"])
    await hass.config_entries.flow.async_configure(
        t2_id,
        {
            CONF_NAME: "Veg Cabinet",
            CONF_TEMP_SENSORS: ["sensor.tent_temp"],
            CONF_HUMIDITY_SENSORS: ["sensor.tent_rh"],
            CONF_GENETICS_TYPE: "autoflower",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
        },
    )
    await hass.config_entries.flow.async_configure(
        t2_id,
        {
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
        },
    )
    tent2_done = await hass.config_entries.flow.async_configure(
        t2_id,
        {CONF_OPERATING_MODE: "autopilot"},
    )
    assert tent2_done.get("type") is FlowResultType.CREATE_ENTRY

    # Options update triggers clean reload via update listener
    hass.config_entries.async_update_entry(entry, options={"manual_hold_minutes": 45})
    await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.LOADED
    assert entry.runtime_data.override_tracker.hold_minutes == 45.0

    # Unload and remove entry cleans up store without error
    assert await hass.config_entries.async_remove(entry.entry_id)


async def test_setup_entry_falls_back_on_unknown_enum_values(hass: HomeAssistant) -> None:
    """Invalid phase/mode strings in entry data fall back safely without crashing setup."""
    entry = make_growbox_entry(
        name="Fallback Tent",
        unique_id="fallback_tent",
        temp_sensors=("sensor.t",),
        humidity_sensors=("sensor.h",),
        initial_phase="not_a_phase",
        operating_mode="not_a_mode",
        phase_day=1,
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    assert entry.runtime_data.state.active_phase is GrowthPhase.EARLY_VEG
    assert entry.runtime_data.state.operating_mode is OperatingMode.AUTOPILOT

    # Non-string phase/mode also falls back cleanly
    entry2 = make_growbox_entry(
        name="Numeric Tent",
        unique_id="numeric_tent",
        temp_sensors=("sensor.t",),
        humidity_sensors=("sensor.h",),
        extra_data={
            CONF_INITIAL_PHASE: 123,
            CONF_OPERATING_MODE: 456,
        },
    )
    entry2.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry2.entry_id)
    assert entry2.runtime_data.state.active_phase is GrowthPhase.EARLY_VEG
    assert entry2.runtime_data.state.operating_mode is OperatingMode.AUTOPILOT


async def test_setup_failure_cleans_up_lung_room_and_filters_stale_holds(
    hass: HomeAssistant,
) -> None:
    """Verify no Lung-Room leak on failed setup and stale manual holds are pruned."""
    from datetime import timedelta
    from types import MappingProxyType
    from unittest.mock import patch

    from homeassistant.util import dt as dt_util

    from custom_components.kraut_control.const import (
        CONF_ROOM_NAME,
        CONF_ROOM_VENTILATION_ENTITY,
        SUBENTRY_TYPE_LUNG_ROOM,
    )
    from custom_components.kraut_control.lung_room import LungRoomDomainCoordinator
    from custom_components.kraut_control.persistence import KrautControlStore

    # Failed first refresh must clean up Lung-Room registration & room tracker!
    bad_entry = make_growbox_entry(
        name="Failing Setup Tent",
        unique_id="failing_setup_tent",
        temp_sensors=("sensor.t",),
        humidity_sensors=("sensor.h",),
        initial_phase="early_veg",
        operating_mode="autopilot",
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Leak Check Room",
                "unique_id": "leak_check_room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Leak Check Room",
                        CONF_ROOM_VENTILATION_ENTITY: "select.leak_check_hrv",
                    }
                ),
            }
        ],
    )
    bad_entry.add_to_hass(hass)
    domain_arbiter = LungRoomDomainCoordinator.async_get(hass)
    before_rooms = domain_arbiter.shared_room_count

    with patch(
        "custom_components.kraut_control.coordinator.KrautControlCoordinator."
        "async_config_entry_first_refresh",
        side_effect=RuntimeError("boom on first refresh"),
    ):
        assert await hass.config_entries.async_setup(bad_entry.entry_id) is False

    assert domain_arbiter.shared_room_count == before_rooms
    assert not has_shared_room(domain_arbiter, "leak_check_room")

    # Persisted manual_holds for removed actuators are not restored on setup
    entry_holds = make_growbox_entry(
        name="Hold Filter Tent",
        unique_id="hold_filter_tent",
        temp_sensors=("sensor.t",),
        humidity_sensors=("sensor.h",),
        exhaust_fan="fan.live_exh",
        initial_phase="early_veg",
        operating_mode="advisor",
    )
    entry_holds.add_to_hass(hass)
    store = KrautControlStore(hass, entry_holds.entry_id)
    st = await store.async_load()
    future = dt_util.utcnow() + timedelta(minutes=25)
    st.manual_holds = {"fan.live_exh": future, "fan.removed_exh": future}
    await store.async_save(st)

    assert await hass.config_entries.async_setup(entry_holds.entry_id) is True
    active_holds = entry_holds.runtime_data.override_tracker.active_holds()
    assert "fan.live_exh" in active_holds
    assert "fan.removed_exh" not in active_holds
    assert await hass.config_entries.async_unload(entry_holds.entry_id) is True


async def test_failed_setup_and_reload_sync_and_remove_orphaned_sidebar(
    hass: HomeAssistant,
) -> None:
    """Failed setup after runtime creation calls async_sync_sidebar_dashboard and clears panel."""
    from types import SimpleNamespace
    from typing import Any, cast
    from unittest.mock import AsyncMock, patch

    from homeassistant.components import frontend as ha_frontend
    from homeassistant.components.lovelace.const import LOVELACE_DATA

    from custom_components.kraut_control.frontend.const import DASHBOARD_URL_PATH
    from custom_components.kraut_control.frontend.panel import (
        KrautControlLovelaceDashboard,
        async_sync_sidebar_dashboard,
    )

    lovelace_data = SimpleNamespace(dashboards={})
    cast(dict[Any, Any], hass.data)[LOVELACE_DATA] = lovelace_data

    hass.states.async_set("sensor.fail_t", "24.0")
    hass.states.async_set("sensor.fail_h", "55.0")
    entry = make_growbox_entry(
        name="Reload Fail Tent",
        unique_id="reload_fail_tent",
        temp_sensors=("sensor.fail_t",),
        humidity_sensors=("sensor.fail_h",),
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id) is True
    await hass.async_block_till_done()
    assert isinstance(
        lovelace_data.dashboards.get(DASHBOARD_URL_PATH), KrautControlLovelaceDashboard
    )
    assert ha_frontend.async_panel_exists(hass, DASHBOARD_URL_PATH)

    # Simulate a reload whose platform setup fails after runtime_data has been attached.
    with (
        patch.object(
            hass.config_entries,
            "async_forward_entry_setups",
            AsyncMock(side_effect=RuntimeError("platform setup failed")),
        ),
        patch(
            "custom_components.kraut_control.async_sync_sidebar_dashboard",
            wraps=async_sync_sidebar_dashboard,
        ) as sync_spy,
    ):
        assert await hass.config_entries.async_reload(entry.entry_id) is False
        await hass.async_block_till_done()

    # Called during unload AND again during async_setup_entry's failure cleanup path.
    assert sync_spy.await_count >= 2
    assert not hasattr(entry, "runtime_data")
    assert DASHBOARD_URL_PATH not in lovelace_data.dashboards
    assert not ha_frontend.async_panel_exists(hass, DASHBOARD_URL_PATH)


async def test_config_entry_changed_signal_removes_orphaned_sidebar_panel(
    hass: HomeAssistant,
) -> None:
    """SIGNAL_CONFIG_ENTRY_CHANGED clears an orphaned sidebar when the last entry stops running."""
    from types import SimpleNamespace
    from typing import Any, cast

    from homeassistant.components import frontend as ha_frontend
    from homeassistant.components.lovelace.const import LOVELACE_DATA
    from homeassistant.config_entries import (
        SIGNAL_CONFIG_ENTRY_CHANGED,
        ConfigEntryChange,
    )
    from homeassistant.helpers.dispatcher import async_dispatcher_send
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.frontend.const import DASHBOARD_URL_PATH
    from custom_components.kraut_control.frontend.panel import (
        KrautControlLovelaceDashboard,
        async_sync_sidebar_dashboard,
    )

    lovelace_data = SimpleNamespace(dashboards={})
    cast(dict[Any, Any], hass.data)[LOVELACE_DATA] = lovelace_data

    hass.states.async_set("sensor.sig_t", "24.0")
    hass.states.async_set("sensor.sig_h", "55.0")
    entry = make_growbox_entry(
        name="Signal Guard Tent",
        unique_id="signal_guard_tent",
        temp_sensors=("sensor.sig_t",),
        humidity_sensors=("sensor.sig_h",),
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id) is True
    await hass.async_block_till_done()
    assert isinstance(
        lovelace_data.dashboards.get(DASHBOARD_URL_PATH), KrautControlLovelaceDashboard
    )

    # Foreign domain updates and non-unloaded updates must leave the sidebar panel intact.
    foreign = MockConfigEntry(domain="other_integration", title="Foreign")
    foreign.mock_state(hass, ConfigEntryState.SETUP_ERROR)
    async_dispatcher_send(hass, SIGNAL_CONFIG_ENTRY_CHANGED, ConfigEntryChange.UPDATED, foreign)
    async_dispatcher_send(hass, SIGNAL_CONFIG_ENTRY_CHANGED, ConfigEntryChange.ADDED, entry)
    async_dispatcher_send(hass, SIGNAL_CONFIG_ENTRY_CHANGED, ConfigEntryChange.UPDATED, entry)
    await hass.async_block_till_done()
    assert DASHBOARD_URL_PATH in lovelace_data.dashboards

    # Transitioning the last KrautControl entry to SETUP_ERROR removes the sidebar panel.
    entry.mock_state(hass, ConfigEntryState.SETUP_ERROR)
    async_dispatcher_send(hass, SIGNAL_CONFIG_ENTRY_CHANGED, ConfigEntryChange.UPDATED, entry)
    await hass.async_block_till_done()
    assert DASHBOARD_URL_PATH not in lovelace_data.dashboards
    assert not ha_frontend.async_panel_exists(hass, DASHBOARD_URL_PATH)

    # Re-sync while LOADED, then verify NOT_LOADED transition also removes the panel.
    entry.mock_state(hass, ConfigEntryState.LOADED)
    await async_sync_sidebar_dashboard(hass)
    assert DASHBOARD_URL_PATH in lovelace_data.dashboards

    entry.mock_state(hass, ConfigEntryState.NOT_LOADED)
    async_dispatcher_send(hass, SIGNAL_CONFIG_ENTRY_CHANGED, ConfigEntryChange.UPDATED, entry)
    await hass.async_block_till_done()
    assert DASHBOARD_URL_PATH not in lovelace_data.dashboards
    assert not ha_frontend.async_panel_exists(hass, DASHBOARD_URL_PATH)

    # Restore LOADED, verify unload_ok=False leaves teardown skipped, then unload cleanly.
    from unittest.mock import AsyncMock, patch

    from custom_components.kraut_control import async_unload_entry

    entry.mock_state(hass, ConfigEntryState.LOADED)
    with patch.object(hass.config_entries, "async_unload_platforms", AsyncMock(return_value=False)):
        assert await async_unload_entry(hass, entry) is False
    assert await hass.config_entries.async_unload(entry.entry_id) is True


async def test_frontend_setup_retries_static_and_extra_js_and_skips_missing_chunks(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Decoupled frontend flags allow retrying static/extra-JS setup and skip missing chunks."""
    from types import SimpleNamespace
    from unittest.mock import AsyncMock, MagicMock, patch

    from homeassistant.components.frontend import DATA_EXTRA_MODULE_URL, UrlManager

    from custom_components.kraut_control.frontend import async_setup_frontend
    from custom_components.kraut_control.frontend.const import (
        FRONTEND_CHUNKS_STATIC_URL,
        FRONTEND_FIELD_GUIDE_LOCALE_URL,
        FRONTEND_STATIC_URL,
    )
    from custom_components.kraut_control.frontend.panel import (
        _EXTRA_JS_REGISTERED_KEY,
        _STATIC_PATHS_REGISTERED_KEY,
        _read_manifest_version,
        async_register_static_assets,
    )

    # 1) Initial setup without hass.http or DATA_EXTRA_MODULE_URL leaves both asset flags unset.
    setattr(hass, "http", None)
    await async_setup_frontend(hass)
    assert not hass.data.get(_STATIC_PATHS_REGISTERED_KEY)
    assert not hass.data.get(_EXTRA_JS_REGISTERED_KEY)

    # 2) Once hass.http appears, static paths and views register; missing _CHUNKS_DIR is skipped.
    mock_http = SimpleNamespace(
        async_register_static_paths=AsyncMock(),
        register_view=MagicMock(),
    )
    setattr(hass, "http", mock_http)
    missing_chunks = tmp_path / "no_chunks"
    with patch("custom_components.kraut_control.frontend.panel._CHUNKS_DIR", missing_chunks):
        await async_setup_frontend(hass)

    assert hass.data.get(_STATIC_PATHS_REGISTERED_KEY) is True
    assert not hass.data.get(_EXTRA_JS_REGISTERED_KEY)
    mock_http.async_register_static_paths.assert_awaited_once()
    registered_paths = mock_http.async_register_static_paths.await_args.args[0]
    registered_urls = [cfg.url_path for cfg in registered_paths]
    assert registered_urls == [FRONTEND_STATIC_URL, FRONTEND_FIELD_GUIDE_LOCALE_URL]
    assert FRONTEND_CHUNKS_STATIC_URL not in registered_urls
    assert mock_http.register_view.call_count == 2

    # 3) Once DATA_EXTRA_MODULE_URL appears later, extra JS registers without duplicating HTTP.
    url_mgr = UrlManager(lambda _act, _url: None, [])
    hass.data[DATA_EXTRA_MODULE_URL] = url_mgr
    with patch(
        "custom_components.kraut_control.frontend.panel._JS_FILE",
        tmp_path / "missing.js",
    ):
        await async_setup_frontend(hass)

    assert hass.data.get(_EXTRA_JS_REGISTERED_KEY) is True
    assert mock_http.async_register_static_paths.await_count == 1
    assert mock_http.register_view.call_count == 2
    assert list(url_mgr.urls) == [f"{FRONTEND_STATIC_URL}?v={_read_manifest_version()}"]

    # 4) Calling again once both flags are set is an immediate no-op.
    await async_register_static_assets(hass)
    assert mock_http.async_register_static_paths.await_count == 1
    assert len(url_mgr.urls) == 1


async def test_domain_and_runtime_data_invariants(hass: HomeAssistant) -> None:
    """Verify domain data singleton, failure cleanup, and frozen runtime containers."""
    from dataclasses import FrozenInstanceError
    from typing import Any, cast
    from unittest.mock import patch

    import pytest

    from custom_components.kraut_control.adapters import StartupGraceTracker
    from custom_components.kraut_control.models import (
        DATA_DOMAIN,
        KrautControlDomainData,
        KrautControlRuntimeData,
        async_get_domain_data,
    )

    # A failed LungRoomDomainCoordinator init must not start startup_grace or pollute hass.data.
    with (
        patch(
            "custom_components.kraut_control.lung_room.LungRoomDomainCoordinator",
            side_effect=RuntimeError("arbiter init failed"),
        ),
        patch.object(StartupGraceTracker, "async_start") as start_spy,
        pytest.raises(RuntimeError, match="arbiter init failed"),
    ):
        async_get_domain_data(hass)
    start_spy.assert_not_called()
    assert DATA_DOMAIN not in hass.data

    # Unexpected pre-existing value under DATA_DOMAIN is replaced with a valid singleton.
    cast(dict[Any, Any], hass.data)[DATA_DOMAIN] = {}
    domain_data = async_get_domain_data(hass)
    assert isinstance(domain_data, KrautControlDomainData)
    assert async_get_domain_data(hass) is domain_data
    assert hass.data[DATA_DOMAIN] is domain_data

    # Domain and entry runtime containers reject accidental attribute rebinding.
    with pytest.raises(FrozenInstanceError):
        domain_data.startup_grace = domain_data.startup_grace  # type: ignore[misc]

    entry = make_growbox_entry(
        name="Frozen Runtime Tent",
        unique_id="frozen_runtime_tent",
        temp_sensors=("sensor.t",),
        humidity_sensors=("sensor.h",),
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id) is True
    runtime_data = entry.runtime_data
    assert isinstance(runtime_data, KrautControlRuntimeData)
    with pytest.raises(FrozenInstanceError):
        runtime_data.state = runtime_data.state  # type: ignore[misc]
    assert await hass.config_entries.async_unload(entry.entry_id) is True
