"""Integration lifecycle tests for KrautControl."""

from __future__ import annotations

from collections.abc import MutableMapping, Sequence
from dataclasses import FrozenInstanceError
from datetime import timedelta
from pathlib import Path
from types import MappingProxyType, SimpleNamespace
from typing import cast
from unittest.mock import AsyncMock, MagicMock, call, patch

import pytest
from homeassistant.components import frontend as ha_frontend
from homeassistant.components.frontend import DATA_EXTRA_MODULE_URL, UrlManager
from homeassistant.components.lovelace import LovelaceData
from homeassistant.components.lovelace.const import LOVELACE_DATA
from homeassistant.components.lovelace.dashboard import LovelaceConfig
from homeassistant.components.media_source import MediaSourceItem
from homeassistant.config_entries import (
    SIGNAL_CONFIG_ENTRY_CHANGED,
    ConfigEntryChange,
    ConfigEntryState,
)
from homeassistant.const import CONF_NAME, Platform
from homeassistant.core import HomeAssistant, callback
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.exceptions import ConfigEntryNotReady
from homeassistant.helpers import entity_platform
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry

import custom_components.kraut_control as kc_init
from custom_components.kraut_control import (
    PLATFORMS,
    async_setup,
    async_unload_entry,
)
from custom_components.kraut_control.adapters import ManualOverrideTracker, StartupGraceTracker
from custom_components.kraut_control.const import (
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_CO2_SENSOR,
    CONF_FUSION_STRATEGY,
    CONF_GENETICS_TYPE,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_MANUAL_HOLD_MINUTES,
    CONF_MIN_DIM_PERCENT,
    CONF_NOMINAL_PPFD_UMOL,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_PROPAGATION_DOME_USED,
    CONF_QUIET_MAX_FAN_PCT,
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_ROOM_NAME,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHOW_FIELD_GUIDE,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERAS,
    CONF_TENT_DOOR_SENSOR,
    CONFIG_ENTRY_MINOR_VERSION,
    CONFIG_ENTRY_VERSION,
    DEFAULT_MANUAL_HOLD_MINUTES,
    DEFAULT_MIN_DIM_PERCENT,
    DEFAULT_NAME,
    DOMAIN,
    OPT_MANUAL_TARGET_RH_PCT,
    OPT_MANUAL_TARGET_TEMP_C,
    OPT_MANUAL_TARGET_VPD_KPA,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.coordinator import KrautControlCoordinator
from custom_components.kraut_control.engine.models import GrowthPhase, OperatingMode
from custom_components.kraut_control.frontend import async_setup_frontend
from custom_components.kraut_control.frontend.const import (
    DASHBOARD_URL_PATH,
    FRONTEND_CHUNKS_STATIC_URL,
    FRONTEND_FIELD_GUIDE_LOCALE_URL,
    FRONTEND_STATIC_URL,
)
from custom_components.kraut_control.frontend.panel import (
    _EXTRA_JS_REGISTERED_KEY,
    _STATIC_PATHS_REGISTERED_KEY,
    KrautControlLovelaceDashboard,
    _read_manifest_version,
    async_register_static_assets,
    async_sync_sidebar_dashboard,
)
from custom_components.kraut_control.lung_room import LungRoomDomainCoordinator
from custom_components.kraut_control.media_source import (
    KrautControlMediaSource,
    store_ephemeral_ai_photo,
)
from custom_components.kraut_control.models import (
    DATA_DOMAIN,
    KrautControlConfigEntry,
    KrautControlDomainData,
    KrautControlRuntimeData,
    async_get_domain_data,
)
from custom_components.kraut_control.persistence import KrautControlStore
from custom_components.kraut_control.repairs import ISSUE_EMPTY_TANK_PREFIX

from ._helpers import has_shared_room, make_growbox_entry, make_jpeg_bytes


def _as_kc_entry(entry: MockConfigEntry) -> KrautControlConfigEntry:
    """Narrow a ``MockConfigEntry`` to ``KrautControlConfigEntry`` for lifecycle entrypoints."""
    return cast(KrautControlConfigEntry, entry)


def _install_lovelace_dashboards(hass: HomeAssistant) -> dict[str | None, LovelaceConfig]:
    """Attach a minimal Lovelace data container to ``hass.data`` and return its dashboards map."""
    dashboards: dict[str | None, LovelaceConfig] = {}
    hass.data[LOVELACE_DATA] = cast(LovelaceData, SimpleNamespace(dashboards=dashboards))
    return dashboards


async def test_three_step_setup_multi_tent_and_entry_lifecycle(hass: HomeAssistant) -> None:
    """Verify 3-step setup, multi-tent coexistence, reload, unload, and removal cleanup."""
    assert await async_setup(hass, {}) is True
    assert isinstance(hass.data.get(DATA_DOMAIN), KrautControlDomainData)
    assert hass.services.async_services_for_domain(DOMAIN)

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
    assert isinstance(entry.runtime_data, KrautControlRuntimeData)
    assert entry.runtime_data.state.active_phase is GrowthPhase.EARLY_FLOWER
    assert entry.runtime_data.state.operating_mode is OperatingMode.ADVISOR

    # Duplicate growbox name aborts immediately at Step 1.
    dup = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    assert dup.get("type") is FlowResultType.FORM
    assert dup.get("step_id") == "user"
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

    # Second growbox with a distinct name coexists cleanly (multi-tent freedom).
    tent2 = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    assert tent2.get("type") is FlowResultType.FORM
    assert tent2.get("step_id") == "user"
    t2_id = str(tent2["flow_id"])
    tent2_step2 = await hass.config_entries.flow.async_configure(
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
    assert tent2_step2.get("type") is FlowResultType.FORM
    assert tent2_step2.get("step_id") == "actuators"
    tent2_step3 = await hass.config_entries.flow.async_configure(
        t2_id,
        {
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
        },
    )
    assert tent2_step3.get("type") is FlowResultType.FORM
    assert tent2_step3.get("step_id") == "climate"
    tent2_done = await hass.config_entries.flow.async_configure(
        t2_id,
        {CONF_OPERATING_MODE: "autopilot"},
    )
    assert tent2_done.get("type") is FlowResultType.CREATE_ENTRY
    tent2_entry = tent2_done.get("result")
    assert tent2_entry is not None
    assert tent2_entry.state is ConfigEntryState.LOADED
    assert isinstance(tent2_entry.runtime_data, KrautControlRuntimeData)
    assert tent2_entry.runtime_data.state.active_phase is GrowthPhase.EARLY_VEG
    assert tent2_entry.runtime_data.state.operating_mode is OperatingMode.AUTOPILOT

    # Options update triggers clean reload via update listener.
    hass.config_entries.async_update_entry(entry, options={CONF_MANUAL_HOLD_MINUTES: 45})
    await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.LOADED
    assert entry.runtime_data.override_tracker.hold_minutes == 45.0
    assert tent2_entry.state is ConfigEntryState.LOADED

    # Seed entry-scoped repair issues and confirm removal cleans up only the deleted growbox.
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
        f"{ISSUE_EMPTY_TANK_PREFIX}{tent2_entry.entry_id}",
        is_fixable=False,
        severity=ir.IssueSeverity.WARNING,
        translation_key="empty_appliance_tank",
        data={"entry_id": tent2_entry.entry_id},
    )
    assert await KrautControlStore(hass, entry.entry_id)._store.async_load() is not None

    remove_result = await hass.config_entries.async_remove(entry.entry_id)
    assert remove_result == {"require_restart": False}
    assert hass.config_entries.async_get_entry(entry.entry_id) is None
    assert await KrautControlStore(hass, entry.entry_id)._store.async_load() is None
    issue_reg = ir.async_get(hass)
    assert (DOMAIN, f"{ISSUE_EMPTY_TANK_PREFIX}{entry.entry_id}") not in issue_reg.issues
    assert (DOMAIN, f"{ISSUE_EMPTY_TANK_PREFIX}{tent2_entry.entry_id}") in issue_reg.issues
    assert tent2_entry.state is ConfigEntryState.LOADED

    assert await hass.config_entries.async_unload(tent2_entry.entry_id) is True


async def test_setup_entry_migrates_minor_version_and_rejects_downgrade(
    hass: HomeAssistant,
) -> None:
    """Older minor versions migrate transparently on setup while downgrades fail cleanly."""
    legacy_entry = make_growbox_entry(
        name="Legacy Minor Tent",
        unique_id="legacy_minor_tent",
        temp_sensors=("sensor.mig_t",),
        humidity_sensors=("sensor.mig_h",),
        version=CONFIG_ENTRY_VERSION,
        minor_version=0,
    )
    legacy_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(legacy_entry.entry_id) is True
    assert legacy_entry.state is ConfigEntryState.LOADED
    assert legacy_entry.minor_version == CONFIG_ENTRY_MINOR_VERSION
    assert await hass.config_entries.async_unload(legacy_entry.entry_id) is True

    future_entry = make_growbox_entry(
        name="Future Minor Tent",
        unique_id="future_minor_tent",
        temp_sensors=("sensor.mig_t",),
        humidity_sensors=("sensor.mig_h",),
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION + 1,
    )
    future_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(future_entry.entry_id) is False
    assert future_entry.state is ConfigEntryState.MIGRATION_ERROR


async def test_setup_entry_falls_back_on_unknown_enum_values_and_invalid_options(
    hass: HomeAssistant,
) -> None:
    """Invalid phase/mode/options in entry data fall back safely without crashing setup."""
    entry = make_growbox_entry(
        name="Fallback Tent",
        unique_id="fallback_tent",
        temp_sensors=("sensor.t",),
        humidity_sensors=("sensor.h",),
        initial_phase="not_a_phase",
        operating_mode="not_a_mode",
        phase_day=1,
        options={CONF_MANUAL_HOLD_MINUTES: -10},
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id) is True
    assert entry.state is ConfigEntryState.LOADED
    assert entry.runtime_data.state.active_phase is GrowthPhase.EARLY_VEG
    assert entry.runtime_data.state.operating_mode is OperatingMode.AUTOPILOT
    assert entry.runtime_data.override_tracker.hold_minutes == float(DEFAULT_MANUAL_HOLD_MINUTES)
    assert await hass.config_entries.async_unload(entry.entry_id) is True

    # Non-string phase/mode and corrupt phase_day also fall back cleanly.
    entry2 = make_growbox_entry(
        name="Numeric Tent",
        unique_id="numeric_tent",
        temp_sensors=("sensor.t",),
        humidity_sensors=("sensor.h",),
        extra_data={
            CONF_INITIAL_PHASE: 123,
            CONF_OPERATING_MODE: 456,
            CONF_PHASE_DAY: "invalid",
        },
    )
    entry2.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry2.entry_id) is True
    assert entry2.state is ConfigEntryState.LOADED
    assert entry2.runtime_data.state.active_phase is GrowthPhase.EARLY_VEG
    assert entry2.runtime_data.state.operating_mode is OperatingMode.AUTOPILOT
    assert await hass.config_entries.async_unload(entry2.entry_id) is True


async def test_setup_failure_cleans_up_lung_room_and_restores_persisted_overrides(
    hass: HomeAssistant,
) -> None:
    """Verify no Lung-Room leak on failed setup and persisted overrides normalize/merge cleanly."""
    # Failed first refresh must clean up Lung-Room registration and room tracker.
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

    assert bad_entry.state is ConfigEntryState.SETUP_ERROR
    assert not hasattr(bad_entry, "runtime_data")
    assert domain_arbiter.shared_room_count == before_rooms
    assert not has_shared_room(domain_arbiter, "leak_check_room")

    # Persisted holds & exclusions normalize case/whitespace, merge duplicates, and drop stale IDs.
    entry_holds = make_growbox_entry(
        name="Hold Filter Tent",
        unique_id="hold_filter_tent",
        temp_sensors=("sensor.t",),
        humidity_sensors=("sensor.h",),
        exhaust_fan="fan.live_exh",
        heater="switch.live_heat",
        humidifier="humidifier.live_hum",
        dehumidifier="humidifier.live_dehum",
        cooler="switch.live_cool",
        initial_phase="early_veg",
        operating_mode="advisor",
    )
    entry_holds.add_to_hass(hass)
    store = KrautControlStore(hass, entry_holds.entry_id)
    st = await store.async_load()
    now = dt_util.utcnow()
    early = now + timedelta(minutes=15)
    mid = now + timedelta(minutes=25)
    late = now + timedelta(minutes=40)
    st.manual_holds = {
        " FAN.LIVE_EXH ": late,
        "fan.live_exh": early,
        "switch.live_heat": late,
        "fan.removed_exh": late,
    }
    st.excluded_actuators = {
        " SWITCH.LIVE_HEAT ": early,
        "switch.live_heat": mid,
        "switch.live_cool": mid,
        "SWITCH.LIVE_COOL": early,
        "HUMIDIFIER.LIVE_HUM": late,
        "humidifier.live_hum": None,
        "HUMIDIFIER.LIVE_DEHUM": None,
        "humidifier.live_dehum": mid,
        "switch.removed": None,
    }
    await store.async_save(st)

    assert await hass.config_entries.async_setup(entry_holds.entry_id) is True
    tracker = entry_holds.runtime_data.override_tracker
    active_holds = tracker.active_holds()
    active_exclusions = tracker.active_exclusions()

    # Duplicate-case holds keep the latest expiry; active exclusions suppress overlapping holds.
    assert active_holds == {"fan.live_exh": late}
    assert active_exclusions == {
        "switch.live_heat": mid,
        "switch.live_cool": mid,
        "humidifier.live_hum": None,
        "humidifier.live_dehum": None,
    }
    assert await hass.config_entries.async_unload(entry_holds.entry_id) is True


async def test_manual_mode_setup_seeds_targets_and_hold_refresh_callback(
    hass: HomeAssistant,
) -> None:
    """MANUAL setup seeds default manual targets and hold-refresh callbacks stop on unload."""
    hass.states.async_set("sensor.man_t", "24.0")
    hass.states.async_set("sensor.man_h", "55.0")
    entry = make_growbox_entry(
        name="Manual Lifecycle Tent",
        unique_id="manual_lifecycle_tent",
        temp_sensors=("sensor.man_t",),
        humidity_sensors=("sensor.man_h",),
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
    assert isinstance(runtime, KrautControlRuntimeData)
    assert runtime.override_tracker.hold_minutes == 0.0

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


async def test_failed_setup_and_reload_sync_and_remove_orphaned_sidebar(
    hass: HomeAssistant,
) -> None:
    """Failed reload after runtime creation syncs sidebar dashboard and clears orphaned panel."""
    dashboards = _install_lovelace_dashboards(hass)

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
    assert isinstance(dashboards.get(DASHBOARD_URL_PATH), KrautControlLovelaceDashboard)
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
    assert sync_spy.await_args_list == [
        call(hass, unloading_entry_id=entry.entry_id),
        call(hass),
    ]
    assert entry.state is ConfigEntryState.SETUP_ERROR
    assert not hasattr(entry, "runtime_data")
    assert DASHBOARD_URL_PATH not in dashboards
    assert not ha_frontend.async_panel_exists(hass, DASHBOARD_URL_PATH)


async def test_late_setup_failure_unloads_forwarded_platforms_and_handles_cleanup_faults(
    hass: HomeAssistant,
) -> None:
    """Late setup errors roll back forwarded platforms and never mask the original exception."""
    hass.states.async_set("sensor.late_t", "24.0")
    hass.states.async_set("sensor.late_h", "55.0")
    entry = make_growbox_entry(
        name="Late Fail Tent",
        unique_id="late_fail_tent",
        temp_sensors=("sensor.late_t",),
        humidity_sensors=("sensor.late_h",),
    )
    entry.add_to_hass(hass)

    # 1) Failure after platforms forward unloads every forwarded platform cleanly.
    with (
        patch(
            "custom_components.kraut_control.async_sync_sidebar_dashboard",
            new=AsyncMock(side_effect=RuntimeError("sidebar sync exploded")),
        ),
        patch.object(
            hass.config_entries,
            "async_unload_platforms",
            wraps=hass.config_entries.async_unload_platforms,
        ) as unload_spy,
    ):
        assert await hass.config_entries.async_setup(entry.entry_id) is False
        await hass.async_block_till_done()

    assert entry.state is ConfigEntryState.SETUP_ERROR
    assert not hasattr(entry, "runtime_data")
    unload_spy.assert_awaited_once()
    assert unload_spy.await_args is not None
    assert set(unload_spy.await_args.args[1]) == {platform.value for platform in PLATFORMS}
    assert all(
        getattr(platform.config_entry, "entry_id", None) != entry.entry_id
        for platform in entity_platform.async_get_platforms(hass, DOMAIN)
    )

    # 2) Secondary failures inside platform unload, runtime teardown, and sidebar cleanup
    # must be swallowed without masking the original ConfigEntryNotReady error.
    entry2 = make_growbox_entry(
        name="Cleanup Fault Tent",
        unique_id="cleanup_fault_tent",
        temp_sensors=("sensor.late_t",),
        humidity_sensors=("sensor.late_h",),
    )
    entry2.add_to_hass(hass)

    real_unload = hass.config_entries.async_unload_platforms
    real_teardown = kc_init._async_teardown_runtime

    async def _unload_then_fail(
        target_entry: KrautControlConfigEntry,
        platforms: Sequence[Platform | str],
    ) -> bool:
        await real_unload(target_entry, platforms)
        raise RuntimeError("unload cleanup boom")

    async def _teardown_then_fail(
        target_entry: KrautControlConfigEntry,
        *,
        coordinator: KrautControlCoordinator,
        override_tracker: ManualOverrideTracker,
        persist_state: bool,
    ) -> None:
        await real_teardown(
            target_entry,
            coordinator=coordinator,
            override_tracker=override_tracker,
            persist_state=persist_state,
        )
        raise RuntimeError("teardown cleanup boom")

    with (
        patch(
            "custom_components.kraut_control.async_sync_sidebar_dashboard",
            new=AsyncMock(side_effect=ConfigEntryNotReady("transient sidebar outage")),
        ) as sidebar_mock,
        patch.object(
            hass.config_entries,
            "async_unload_platforms",
            side_effect=_unload_then_fail,
        ),
        patch(
            "custom_components.kraut_control._async_teardown_runtime",
            side_effect=_teardown_then_fail,
        ),
    ):
        assert await hass.config_entries.async_setup(entry2.entry_id) is False

    # Secondary RuntimeErrors during cleanup must not mask ConfigEntryNotReady (SETUP_RETRY).
    assert entry2.state is ConfigEntryState.SETUP_RETRY
    assert sidebar_mock.await_count == 2
    assert not hasattr(entry2, "runtime_data")
    assert await hass.config_entries.async_unload(entry2.entry_id) is True


async def test_config_entry_changed_signal_removes_orphaned_sidebar_panel(
    hass: HomeAssistant,
) -> None:
    """SIGNAL_CONFIG_ENTRY_CHANGED clears an orphaned sidebar when the last entry stops running."""
    dashboards = _install_lovelace_dashboards(hass)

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
    assert isinstance(dashboards.get(DASHBOARD_URL_PATH), KrautControlLovelaceDashboard)

    # Foreign domain updates and non-unloaded updates must leave the sidebar panel intact.
    foreign = MockConfigEntry(domain="other_integration", title="Foreign")
    foreign.mock_state(hass, ConfigEntryState.SETUP_ERROR)
    async_dispatcher_send(hass, SIGNAL_CONFIG_ENTRY_CHANGED, ConfigEntryChange.UPDATED, foreign)
    async_dispatcher_send(hass, SIGNAL_CONFIG_ENTRY_CHANGED, ConfigEntryChange.ADDED, entry)
    async_dispatcher_send(hass, SIGNAL_CONFIG_ENTRY_CHANGED, ConfigEntryChange.UPDATED, entry)
    await hass.async_block_till_done()
    assert DASHBOARD_URL_PATH in dashboards

    # Transitioning the last KrautControl entry to SETUP_ERROR removes the sidebar panel.
    entry.mock_state(hass, ConfigEntryState.SETUP_ERROR)
    async_dispatcher_send(hass, SIGNAL_CONFIG_ENTRY_CHANGED, ConfigEntryChange.UPDATED, entry)
    await hass.async_block_till_done()
    assert DASHBOARD_URL_PATH not in dashboards
    assert not ha_frontend.async_panel_exists(hass, DASHBOARD_URL_PATH)

    # Re-sync while LOADED, then verify NOT_LOADED transition also removes the panel.
    entry.mock_state(hass, ConfigEntryState.LOADED)
    await async_sync_sidebar_dashboard(hass)
    assert DASHBOARD_URL_PATH in dashboards

    entry.mock_state(hass, ConfigEntryState.NOT_LOADED)
    async_dispatcher_send(hass, SIGNAL_CONFIG_ENTRY_CHANGED, ConfigEntryChange.UPDATED, entry)
    await hass.async_block_till_done()
    assert DASHBOARD_URL_PATH not in dashboards
    assert not ha_frontend.async_panel_exists(hass, DASHBOARD_URL_PATH)

    # Restore LOADED + panel, verify unload_ok=False skips teardown & sidebar removal, then unload.
    entry.mock_state(hass, ConfigEntryState.LOADED)
    await async_sync_sidebar_dashboard(hass)
    assert DASHBOARD_URL_PATH in dashboards
    with patch.object(hass.config_entries, "async_unload_platforms", AsyncMock(return_value=False)):
        assert await async_unload_entry(hass, _as_kc_entry(entry)) is False
    assert entry.runtime_data.coordinator.is_unloading is False
    assert DASHBOARD_URL_PATH in dashboards
    assert await hass.config_entries.async_unload(entry.entry_id) is True


async def test_reload_suppression_and_unload_ephemeral_photo_cleanup(
    hass: HomeAssistant,
) -> None:
    """Reload suppression skips redundant reloads; ephemeral AI photos clear on last unload."""
    hass.states.async_set("sensor.rel_t", "24.0")
    hass.states.async_set("sensor.rel_h", "55.0")
    entry_a = make_growbox_entry(
        name="Reload Tent A",
        unique_id="reload_tent_a",
        temp_sensors=("sensor.rel_t",),
        humidity_sensors=("sensor.rel_h",),
    )
    entry_b = make_growbox_entry(
        name="Reload Tent B",
        unique_id="reload_tent_b",
        temp_sensors=("sensor.rel_t",),
        humidity_sensors=("sensor.rel_h",),
    )
    entry_a.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_a.entry_id) is True
    entry_b.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry_b.entry_id) is True
    await hass.async_block_till_done()

    # In-place config updates suppress the next reload once, then resume normal reloads.
    entry_a.runtime_data.coordinator.suppress_next_reload()
    with patch.object(
        hass.config_entries,
        "async_reload",
        new=AsyncMock(),
    ) as reload_spy:
        hass.config_entries.async_update_entry(entry_a, options={CONF_MANUAL_HOLD_MINUTES: 20})
        await hass.async_block_till_done()
        reload_spy.assert_not_awaited()

        hass.config_entries.async_update_entry(entry_a, options={CONF_MANUAL_HOLD_MINUTES: 25})
        await hass.async_block_till_done()
        reload_spy.assert_awaited_once_with(entry_a.entry_id)

    # Ephemeral AI photos survive unloading while another active growbox remains loaded.
    media_id, _mime = store_ephemeral_ai_photo(hass, make_jpeg_bytes())
    media_source = KrautControlMediaSource(hass)
    media_item = MediaSourceItem(hass, DOMAIN, media_id, None)
    assert await media_source.async_get_media_image(media_item) is not None

    assert await hass.config_entries.async_unload(entry_a.entry_id) is True
    assert await media_source.async_get_media_image(media_item) is not None

    # A loaded sibling that is already unloading does not count as active; unloading an entry
    # with missing runtime_data skips runtime teardown and clears ephemeral AI photos.
    entry_no_runtime = make_growbox_entry(
        name="No Runtime Tent",
        unique_id="no_runtime_tent",
        temp_sensors=("sensor.rel_t",),
        humidity_sensors=("sensor.rel_h",),
    )
    entry_no_runtime.add_to_hass(hass)
    entry_no_runtime.mock_state(hass, ConfigEntryState.LOADED)
    entry_b.runtime_data.coordinator._unloading = True
    with patch.object(
        hass.config_entries,
        "async_unload_platforms",
        new=AsyncMock(return_value=True),
    ):
        assert await async_unload_entry(hass, _as_kc_entry(entry_no_runtime)) is True
    assert await media_source.async_get_media_image(media_item) is None

    entry_b.runtime_data.coordinator._unloading = False
    assert await hass.config_entries.async_unload(entry_b.entry_id) is True


async def test_frontend_setup_retries_static_and_extra_js_and_skips_missing_chunks(
    hass: HomeAssistant,
    tmp_path: Path,
) -> None:
    """Decoupled frontend flags allow retrying static/extra-JS setup and skip missing chunks."""
    # Initial setup without hass.http or DATA_EXTRA_MODULE_URL leaves both asset flags unset.
    setattr(hass, "http", None)
    await async_setup_frontend(hass)
    assert not hass.data.get(_STATIC_PATHS_REGISTERED_KEY)
    assert not hass.data.get(_EXTRA_JS_REGISTERED_KEY)

    # Once hass.http appears, static paths and views register; missing _CHUNKS_DIR is skipped.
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
    assert mock_http.async_register_static_paths.await_args is not None
    registered_paths = mock_http.async_register_static_paths.await_args.args[0]
    registered_urls = [cfg.url_path for cfg in registered_paths]
    assert registered_urls == [FRONTEND_STATIC_URL, FRONTEND_FIELD_GUIDE_LOCALE_URL]
    assert FRONTEND_CHUNKS_STATIC_URL not in registered_urls
    assert mock_http.register_view.call_count == 2

    # Once DATA_EXTRA_MODULE_URL appears later, extra JS registers without duplicating HTTP.
    url_events: list[tuple[str, str]] = []

    @callback
    def _on_url_change(action: str, url: str) -> None:
        url_events.append((action, url))

    url_mgr = UrlManager(_on_url_change, [])
    hass.data[DATA_EXTRA_MODULE_URL] = url_mgr
    with patch(
        "custom_components.kraut_control.frontend.panel._JS_FILE",
        tmp_path / "missing.js",
    ):
        await async_setup_frontend(hass)

    expected_url = f"{FRONTEND_STATIC_URL}?v={_read_manifest_version()}"
    assert hass.data.get(_EXTRA_JS_REGISTERED_KEY) is True
    assert mock_http.async_register_static_paths.await_count == 1
    assert mock_http.register_view.call_count == 2
    assert list(url_mgr.urls) == [expected_url]
    assert url_events == [("added", expected_url)]

    # Calling again once both flags are set is an immediate no-op.
    await async_register_static_assets(hass)
    assert mock_http.async_register_static_paths.await_count == 1
    assert len(url_mgr.urls) == 1


async def test_domain_and_runtime_data_invariants(hass: HomeAssistant) -> None:
    """Verify domain data singleton, failure cleanup, and frozen runtime containers."""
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
    cast(MutableMapping[object, object], hass.data)[DATA_DOMAIN] = {}
    domain_data = async_get_domain_data(hass)
    assert isinstance(domain_data, KrautControlDomainData)
    assert async_get_domain_data(hass) is domain_data
    assert hass.data[DATA_DOMAIN] is domain_data

    # Domain and entry runtime containers reject accidental attribute rebinding.
    with pytest.raises(FrozenInstanceError):
        setattr(domain_data, "startup_grace", domain_data.startup_grace)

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
        setattr(runtime_data, "state", runtime_data.state)
    assert await hass.config_entries.async_unload(entry.entry_id) is True


async def test_non_structural_options_refresh_live_and_preserve_override_tracker(
    hass: HomeAssistant,
) -> None:
    """Non-structural option edits skip reload, preserve holds, and sync sidebar only when needed."""
    dashboards = _install_lovelace_dashboards(hass)
    hass.states.async_set("sensor.live_t", "24.0")
    hass.states.async_set("sensor.live_h", "55.0")
    entry = make_growbox_entry(
        name="Live Options Tent",
        unique_id="live_options_tent",
        temp_sensors=("sensor.live_t",),
        humidity_sensors=("sensor.live_h",),
        exhaust_fan="fan.live_exh",
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id) is True
    await hass.async_block_till_done()

    orig_runtime = entry.runtime_data
    orig_tracker = orig_runtime.override_tracker
    orig_grace = orig_runtime.startup_grace
    hold_until = dt_util.utcnow() + timedelta(minutes=20)
    orig_tracker.restore_holds({"fan.live_exh": hold_until}, now_utc=dt_util.utcnow())

    # 1) Materializing untouched defaults alongside non-structural tuning options skips reload
    #    and skips unnecessary sidebar sync while refreshing coordinator live.
    with (
        patch.object(hass.config_entries, "async_reload", new=AsyncMock()) as reload_spy,
        patch(
            "custom_components.kraut_control.async_sync_sidebar_dashboard",
            new=AsyncMock(),
        ) as sidebar_spy,
        patch(
            "custom_components.kraut_control.async_notify_frontend_update",
        ) as notify_spy,
    ):
        hass.config_entries.async_update_entry(
            entry,
            options={
                CONF_FUSION_STRATEGY: "median",
                CONF_QUIET_MAX_FAN_PCT: 35.0,
                CONF_MANUAL_HOLD_MINUTES: DEFAULT_MANUAL_HOLD_MINUTES,
                CONF_MIN_DIM_PERCENT: DEFAULT_MIN_DIM_PERCENT,
                CONF_REGISTER_SIDEBAR_DASHBOARD: True,
                CONF_SHOW_FIELD_GUIDE: True,
            },
        )
        await hass.async_block_till_done()

    reload_spy.assert_not_awaited()
    sidebar_spy.assert_not_awaited()
    assert entry.runtime_data is orig_runtime
    assert entry.runtime_data.override_tracker is orig_tracker
    assert entry.runtime_data.startup_grace is orig_grace
    assert orig_tracker.active_holds() == {"fan.live_exh": hold_until}
    assert entry.runtime_data.coordinator.controller_config().quiet_max_fan_pct == 35.0
    assert call(hass, entry_id=entry.entry_id, topic="config") in notify_spy.call_args_list

    # 2) Updating a sidebar-affecting option (e.g. propagation dome or cameras) skips reload
    #    and invokes async_sync_sidebar_dashboard + global config broadcast.
    with (
        patch.object(hass.config_entries, "async_reload", new=AsyncMock()) as reload_spy,
        patch(
            "custom_components.kraut_control.async_sync_sidebar_dashboard",
            new=AsyncMock(),
        ) as sidebar_spy,
        patch(
            "custom_components.kraut_control.async_notify_frontend_update",
        ) as notify_spy,
    ):
        hass.config_entries.async_update_entry(
            entry,
            options={
                **entry.options,
                CONF_PROPAGATION_DOME_USED: True,
                CONF_TENT_CAMERAS: [{"entity_id": "camera.tent_cam", "label": "Canopy"}],
            },
        )
        await hass.async_block_till_done()

    reload_spy.assert_not_awaited()
    sidebar_spy.assert_awaited_once_with(hass)
    assert entry.runtime_data is orig_runtime
    assert entry.runtime_data.override_tracker is orig_tracker
    assert call(hass, entry_id=None, topic="config") in notify_spy.call_args_list

    # 3) Toggling sidebar dashboard off via options removes the panel live without reload.
    assert DASHBOARD_URL_PATH in dashboards
    with patch.object(hass.config_entries, "async_reload", new=AsyncMock()) as reload_spy:
        hass.config_entries.async_update_entry(
            entry,
            options={**entry.options, CONF_REGISTER_SIDEBAR_DASHBOARD: False},
        )
        await hass.async_block_till_done()
    reload_spy.assert_not_awaited()
    assert DASHBOARD_URL_PATH not in dashboards

    # 4) Suppressed in-place entry.data update keeps the snapshot aligned so a subsequent
    #    non-structural option update still skips reload.
    entry.runtime_data.coordinator._sync_active_entry_lights_on_time(
        dt_util.parse_time("07:00:00") or dt_util.utcnow().time()
    )
    await hass.async_block_till_done()
    with patch.object(hass.config_entries, "async_reload", new=AsyncMock()) as reload_spy:
        hass.config_entries.async_update_entry(
            entry,
            options={**entry.options, CONF_QUIET_MAX_FAN_PCT: 40.0},
        )
        await hass.async_block_till_done()
    reload_spy.assert_not_awaited()
    assert entry.runtime_data is orig_runtime

    # 5) Structural changes (entity-gating options, adapter/tracker options, entry data/title)
    #    trigger full reload; tuning positive nominal PPFD stays live once already configured.
    with patch.object(
        hass.config_entries,
        "async_reload",
        wraps=hass.config_entries.async_reload,
    ) as reload_spy:
        # Setting nominal_ppfd_umol from unset -> positive creates DLI capability -> reloads.
        hass.config_entries.async_update_entry(
            entry,
            options={**entry.options, CONF_NOMINAL_PPFD_UMOL: 750.0},
        )
        await hass.async_block_till_done()
        assert reload_spy.await_count == 1

        # Tuning positive nominal_ppfd_umol 750 -> 850 keeps DLI capability -> live refresh.
        hass.config_entries.async_update_entry(
            entry,
            options={**entry.options, CONF_NOMINAL_PPFD_UMOL: 850.0},
        )
        await hass.async_block_till_done()
        assert reload_spy.await_count == 1

        # Adding a capability/listener/adapter option reloads the entry cleanly.
        for key, value in (
            (CONF_MIN_DIM_PERCENT, 15.0),
            (CONF_POWER_SENSOR, "sensor.tent_watts"),
            (CONF_TENT_DOOR_SENSOR, "binary_sensor.tent_door"),
            (CONF_LEAK_SENSOR, "binary_sensor.tent_leak"),
            (CONF_CO2_SENSOR, "sensor.tent_co2"),
            (CONF_PPFD_SENSOR, "sensor.tent_ppfd"),
        ):
            before = reload_spy.await_count
            hass.config_entries.async_update_entry(entry, options={**entry.options, key: value})
            await hass.async_block_till_done()
            assert reload_spy.await_count == before + 1

        # Renaming the entry title or mutating entry.data also reloads.
        before = reload_spy.await_count
        hass.config_entries.async_update_entry(entry, title="Renamed Live Tent")
        await hass.async_block_till_done()
        assert reload_spy.await_count == before + 1

    assert await hass.config_entries.async_unload(entry.entry_id) is True
