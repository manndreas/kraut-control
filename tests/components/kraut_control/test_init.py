"""Integration lifecycle tests for KrautControl."""

from __future__ import annotations

from homeassistant.config_entries import ConfigEntryState
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from pytest_homeassistant.common import MockConfigEntry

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
    CONFIG_ENTRY_MINOR_VERSION,
    CONFIG_ENTRY_VERSION,
    DEFAULT_NAME,
    DOMAIN,
)
from custom_components.kraut_control.engine.models import GrowthPhase, OperatingMode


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
    entry = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Fallback Tent",
        unique_id="fallback_tent",
        data={
            CONF_NAME: "Fallback Tent",
            CONF_TEMP_SENSORS: ["sensor.t"],
            CONF_HUMIDITY_SENSORS: ["sensor.h"],
            CONF_INITIAL_PHASE: "not_a_phase",
            CONF_OPERATING_MODE: "not_a_mode",
            CONF_PHASE_DAY: 1,
        },
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    assert entry.runtime_data.state.active_phase is GrowthPhase.EARLY_VEG
    assert entry.runtime_data.state.operating_mode is OperatingMode.AUTOPILOT

    # Non-string phase/mode also falls back cleanly
    entry2 = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Numeric Tent",
        unique_id="numeric_tent",
        data={
            CONF_NAME: "Numeric Tent",
            CONF_TEMP_SENSORS: ["sensor.t"],
            CONF_HUMIDITY_SENSORS: ["sensor.h"],
            CONF_INITIAL_PHASE: 123,
            CONF_OPERATING_MODE: 456,
        },
    )
    entry2.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry2.entry_id)
    assert entry2.runtime_data.state.active_phase is GrowthPhase.EARLY_VEG
    assert entry2.runtime_data.state.operating_mode is OperatingMode.AUTOPILOT


async def test_r4_setup_failure_cleans_up_lung_room_and_filters_stale_holds(
    hass: HomeAssistant,
) -> None:
    """Verify R4-04 (no Lung-Room leak on failed setup) and R4-09 (stale manual holds pruned)."""
    from datetime import timedelta
    from types import MappingProxyType
    from unittest.mock import patch

    from homeassistant.util import dt as dt_util

    from custom_components.kraut_control.const import (
        CONF_EXHAUST_FAN,
        CONF_ROOM_NAME,
        CONF_ROOM_VENTILATION_ENTITY,
        SUBENTRY_TYPE_LUNG_ROOM,
    )
    from custom_components.kraut_control.lung_room import LungRoomDomainCoordinator
    from custom_components.kraut_control.persistence import KrautControlStore

    # R4-04: Failed first refresh must clean up Lung-Room registration & room tracker!
    bad_entry = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Failing Setup Tent",
        unique_id="failing_setup_tent",
        data={
            CONF_NAME: "Failing Setup Tent",
            CONF_TEMP_SENSORS: ["sensor.t"],
            CONF_HUMIDITY_SENSORS: ["sensor.h"],
            CONF_INITIAL_PHASE: "early_veg",
            CONF_OPERATING_MODE: "autopilot",
        },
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
    assert "leak_check_room" not in domain_arbiter._rooms

    # R4-09: Persisted manual_holds for removed actuators are not restored on setup
    entry_holds = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Hold Filter Tent",
        unique_id="hold_filter_tent",
        data={
            CONF_NAME: "Hold Filter Tent",
            CONF_TEMP_SENSORS: ["sensor.t"],
            CONF_HUMIDITY_SENSORS: ["sensor.h"],
            CONF_EXHAUST_FAN: "fan.live_exh",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_OPERATING_MODE: "advisor",
        },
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
