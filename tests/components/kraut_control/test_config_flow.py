"""Integration tests for the 3-step ConfigFlow, validation, selector clearing, and reconfigure."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from types import MappingProxyType
from unittest.mock import AsyncMock, PropertyMock, patch

import probatio as vol
from freezegun.api import FrozenDateTimeFactory
from homeassistant import config_entries
from homeassistant.config_entries import ConfigEntry, ConfigEntryState, ConfigFlowResult
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType

from custom_components.kraut_control.const import (
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_DEVICE_BINDINGS,
    CONF_EXHAUST_FAN,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_GROW_LIGHT_POWER_SWITCH,
    CONF_HEATER,
    CONF_HUMIDIFIER,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_IRRIGATION_ACTUATOR,
    CONF_LIGHTS_ON_TIME,
    CONF_MAX_ROOM_RH_PCT,
    CONF_OPERATING_MODE,
    CONF_OUTDOOR_HUMIDITY_SENSOR,
    CONF_OUTDOOR_WEATHER_ENTITY,
    CONF_PHASE_DAY,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SHADING_COVERS,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_TEMP_SENSORS,
    CONF_WINDOW_SENSORS,
    CONF_ZONE_NAME,
    DOMAIN,
    SECTION_ADVANCED_LIGHT,
    SECTION_LUNG_ROOM_APPLIANCES,
    SECTION_LUNG_ROOM_LIMITS,
    SECTION_LUNG_ROOM_VENTILATION,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.engine.models import OperatingMode
from custom_components.kraut_control.models import KrautControlRuntimeData
from custom_components.kraut_control.runs.entry_runs import async_load_live_entry_state

from ._helpers import create_growbox_entry, make_growbox_entry, require_state


def _require_runtime(entry: ConfigEntry[object]) -> KrautControlRuntimeData:
    """Return typed runtime data for a loaded entry, failing fast if absent."""
    assert isinstance(entry.runtime_data, KrautControlRuntimeData)
    return entry.runtime_data


def _binding_roles(entry: ConfigEntry[object]) -> list[str]:
    """Return stored canonical binding role names from ``entry.data``."""
    raw = entry.data.get(CONF_DEVICE_BINDINGS)
    assert isinstance(raw, list)
    return [str(item["role"]) for item in raw]


async def _run_reconfigure_flow(
    hass: HomeAssistant,
    entry_id: str,
    *,
    step1: Mapping[str, object],
    step2: Mapping[str, object],
    step3: Mapping[str, object],
) -> ConfigFlowResult:
    """Drive a valid 3-step ConfigFlow reconfigure while verifying each form transition."""
    rc1 = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": config_entries.SOURCE_RECONFIGURE, "entry_id": entry_id},
    )
    assert rc1.get("type") is FlowResultType.FORM
    assert rc1.get("step_id") == "reconfigure"
    assert rc1.get("last_step") is False
    flow_id = str(rc1["flow_id"])

    rc2 = await hass.config_entries.flow.async_configure(flow_id, dict(step1))
    assert rc2.get("type") is FlowResultType.FORM
    assert rc2.get("step_id") == "actuators"
    assert rc2.get("last_step") is False
    assert not rc2.get("errors")

    rc3 = await hass.config_entries.flow.async_configure(flow_id, dict(step2))
    assert rc3.get("type") is FlowResultType.FORM
    assert rc3.get("step_id") == "climate"
    assert rc3.get("last_step") is True
    assert not rc3.get("errors")

    return await hass.config_entries.flow.async_configure(flow_id, dict(step3))


async def test_user_flow_validation_dedup_climate_bindings_and_duplicate_abort(
    hass: HomeAssistant,
) -> None:
    """Validate Step 1 errors, sensor dedup, Step 3 climate bindings, and duplicate abort."""
    init = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": config_entries.SOURCE_USER}
    )
    assert init.get("type") is FlowResultType.FORM
    assert init.get("step_id") == "user"
    assert init.get("last_step") is False
    fid = str(init["flow_id"])

    bad = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_NAME: "   ",
            CONF_TEMP_SENSORS: [],
            CONF_HUMIDITY_SENSORS: [],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
        },
    )
    assert bad.get("type") is FlowResultType.FORM
    assert bad.get("step_id") == "user"
    assert bad.get("errors") == {
        CONF_NAME: "invalid_name",
        CONF_TEMP_SENSORS: "sensors_required",
        CONF_HUMIDITY_SENSORS: "sensors_required",
    }

    s2 = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_NAME: "  Bloom Box  ",
            CONF_TEMP_SENSORS: ["sensor.t1", "SENSOR.T1", "sensor.t2"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1", "sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 4,
        },
    )
    assert s2.get("type") is FlowResultType.FORM
    assert s2.get("step_id") == "actuators"
    assert s2.get("last_step") is False
    assert not s2.get("errors")

    s3 = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_GROW_LIGHT: "light.bloom_led",
            SECTION_ADVANCED_LIGHT: {CONF_GROW_LIGHT_POWER_SWITCH: "switch.bloom_relay"},
            CONF_LIGHTS_ON_TIME: "07:00:00",
            CONF_EXHAUST_FAN: "fan.bloom_exh",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: ["fan.clip_1"],
        },
    )
    assert s3.get("type") is FlowResultType.FORM
    assert s3.get("step_id") == "climate"
    assert s3.get("last_step") is True
    assert not s3.get("errors")

    created = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_HUMIDIFIER: "humidifier.bloom_hum",
            CONF_HEATER: "climate.bloom_heat",
            CONF_OPERATING_MODE: "advisor",
        },
    )
    assert created.get("type") is FlowResultType.CREATE_ENTRY
    assert created.get("title") == "Bloom Box"
    entry = created.get("result")
    assert entry is not None
    assert entry.data[CONF_TEMP_SENSORS] == ["sensor.t1", "sensor.t2"]
    assert entry.data[CONF_HUMIDITY_SENSORS] == ["sensor.h1"]
    assert entry.data[CONF_OPERATING_MODE] == "advisor"
    assert entry.data[CONF_DEVICE_BINDINGS] == [
        {
            "role": "grow_light",
            "control": "light.bloom_led",
            "power_switch": "switch.bloom_relay",
        },
        {"role": "exhaust_fan", "control": "fan.bloom_exh"},
        {"role": "circulation_fan", "control": "fan.clip_1"},
        {"role": "humidifier", "control": "humidifier.bloom_hum"},
        {"role": "heater", "control": "climate.bloom_heat"},
    ]
    await hass.async_block_till_done()

    # Normalized unique_id collision aborts immediately on Step 1.
    dup_init = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": config_entries.SOURCE_USER}
    )
    assert dup_init.get("type") is FlowResultType.FORM
    dup_res = await hass.config_entries.flow.async_configure(
        str(dup_init["flow_id"]),
        {
            CONF_NAME: "  bloom-box  ",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
        },
    )
    assert dup_res.get("type") is FlowResultType.ABORT
    assert dup_res.get("reason") == "already_configured"


async def test_config_flow_reconfigure_validation_state_sync_and_unloaded_reload(
    hass: HomeAssistant,
) -> None:
    """Verify reconfigure validation recovery, binding clearing, state sync, and unloaded reload."""
    entry = await create_growbox_entry(hass, "Tent Alpha")
    await create_growbox_entry(hass, "Tent Beta")
    assert "grow_light" in _binding_roles(entry)
    assert "circulation_fan" in _binding_roles(entry)

    # Reconfigure Tent Alpha with another entry present; verify validation error recovery.
    reconf = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": config_entries.SOURCE_RECONFIGURE, "entry_id": entry.entry_id},
    )
    assert reconf.get("type") is FlowResultType.FORM
    assert reconf.get("step_id") == "reconfigure"
    rfid = str(reconf["flow_id"])

    bad_reconf = await hass.config_entries.flow.async_configure(
        rfid,
        {
            CONF_NAME: " ",
            CONF_TEMP_SENSORS: [],
            CONF_HUMIDITY_SENSORS: [],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_flower",
            CONF_PHASE_DAY: 10,
        },
    )
    assert bad_reconf.get("type") is FlowResultType.FORM
    assert bad_reconf.get("step_id") == "reconfigure"
    assert bad_reconf.get("errors") == {
        CONF_NAME: "invalid_name",
        CONF_TEMP_SENSORS: "sensors_required",
        CONF_HUMIDITY_SENSORS: "sensors_required",
    }

    s2 = await hass.config_entries.flow.async_configure(
        rfid,
        {
            CONF_NAME: "Tent Alpha Renamed",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "autoflower",
            CONF_INITIAL_PHASE: "late_flower",
            CONF_PHASE_DAY: 42,
        },
    )
    assert s2.get("type") is FlowResultType.FORM
    assert s2.get("step_id") == "actuators"
    assert not s2.get("errors")

    # Omit grow_light and clear circulation_fans to verify optional bindings are removed cleanly.
    s3 = await hass.config_entries.flow.async_configure(
        rfid,
        {
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: False,
            CONF_CIRCULATION_FANS: [],
        },
    )
    assert s3.get("type") is FlowResultType.FORM
    assert s3.get("step_id") == "climate"
    assert not s3.get("errors")

    finished = await hass.config_entries.flow.async_configure(
        rfid,
        {CONF_OPERATING_MODE: "advisor"},
    )
    assert finished.get("type") is FlowResultType.ABORT
    assert finished.get("reason") == "reconfigure_successful"
    await hass.async_block_till_done()
    assert entry.title == "Tent Alpha Renamed"
    assert CONF_GROW_LIGHT not in entry.data
    assert entry.data[CONF_DEVICE_BINDINGS] == []
    runtime = _require_runtime(entry)
    assert runtime.state.operating_mode.value == "advisor"
    assert runtime.state.active_phase.value == "late_flower"
    assert runtime.state.flower_started_at is not None

    # Reconfiguring out of flowering preserves completed_flower_days and appends phase history.
    runtime.state.completed_flower_days = 14
    done2 = await _run_reconfigure_flow(
        hass,
        entry.entry_id,
        step1={
            CONF_NAME: "Tent Alpha Renamed",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 3,
        },
        step2={
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: False,
            CONF_CIRCULATION_FANS: [],
        },
        step3={CONF_OPERATING_MODE: "autopilot"},
    )
    assert done2.get("type") is FlowResultType.ABORT
    assert done2.get("reason") == "reconfigure_successful"
    await hass.async_block_till_done()
    runtime = _require_runtime(entry)
    assert runtime.state.active_phase.value == "early_veg"
    assert runtime.state.flower_started_at is None
    assert runtime.state.completed_flower_days >= 14
    assert runtime.state.current_run_phase_history[-1].phase == "early_veg"

    # Reconfiguring only phase_day (same phase) updates the phase_day sensor.
    done3 = await _run_reconfigure_flow(
        hass,
        entry.entry_id,
        step1={
            CONF_NAME: "Tent Alpha Renamed",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 9,
        },
        step2={
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: False,
            CONF_CIRCULATION_FANS: [],
        },
        step3={CONF_OPERATING_MODE: "autopilot"},
    )
    assert done3.get("type") is FlowResultType.ABORT
    assert done3.get("reason") == "reconfigure_successful"
    await hass.async_block_till_done()
    assert int(require_state(hass, "sensor.tent_alpha_phase_day").state) == 9

    # Reconfiguring while unloaded exercises disk-backed state sync and reload fallback.
    assert await hass.config_entries.async_unload(entry.entry_id)
    entry.runtime_data = None
    done_u = await _run_reconfigure_flow(
        hass,
        entry.entry_id,
        step1={
            CONF_NAME: "Tent Alpha Renamed",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 9,
        },
        step2={
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: False,
            CONF_CIRCULATION_FANS: [],
        },
        step3={CONF_OPERATING_MODE: "autopilot"},
    )
    assert done_u.get("type") is FlowResultType.ABORT
    assert done_u.get("reason") == "reconfigure_successful"


async def test_reconfigure_unchanged_entry_refreshes_only_loaded_active_coordinator(
    hass: HomeAssistant,
) -> None:
    """Push runtime store edits live only when entry is unchanged, loaded, and not unloading."""
    entry = make_growbox_entry(
        name="Refresh Tent",
        unique_id="refresh_tent",
        initial_phase="early_veg",
        phase_day=1,
        lights_on_time="06:00:00",
        carbon_filter_installed=True,
        operating_mode="autopilot",
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    assert entry.state is ConfigEntryState.LOADED

    same_step1 = {
        CONF_NAME: "Refresh Tent",
        CONF_TEMP_SENSORS: ["sensor.t1"],
        CONF_HUMIDITY_SENSORS: ["sensor.h1"],
        CONF_GENETICS_TYPE: "photoperiod",
        CONF_INITIAL_PHASE: "early_veg",
        CONF_PHASE_DAY: 1,
    }
    same_step2 = {
        CONF_LIGHTS_ON_TIME: "06:00:00",
        CONF_CARBON_FILTER_INSTALLED: True,
    }
    same_step3 = {CONF_OPERATING_MODE: "autopilot"}

    # 1) Loaded + active: live mode diverged from entry.data -> entry_unchanged + store_changed
    #    must refresh the coordinator directly since HA skips entry reload.
    runtime = _require_runtime(entry)
    runtime.state.operating_mode = OperatingMode.ADVISOR
    with patch.object(
        runtime.coordinator,
        "async_refresh",
        wraps=runtime.coordinator.async_refresh,
    ) as refresh_spy:
        res_live = await _run_reconfigure_flow(
            hass, entry.entry_id, step1=same_step1, step2=same_step2, step3=same_step3
        )
    assert res_live.get("type") is FlowResultType.ABORT
    assert res_live.get("reason") == "reconfigure_successful"
    refresh_spy.assert_awaited_once()
    assert runtime.state.operating_mode is OperatingMode.AUTOPILOT

    # 2) Loaded + coordinator unloading -> skip async_refresh safely.
    # Persist diverged mode to disk so unloading-safe state loading still observes store_changed.
    runtime.state.operating_mode = OperatingMode.ADVISOR
    await runtime.store.async_save(runtime.state)
    with (
        patch.object(
            type(runtime.coordinator),
            "is_unloading",
            new_callable=PropertyMock,
            return_value=True,
        ),
        patch.object(
            runtime.coordinator,
            "async_refresh",
            new=AsyncMock(),
        ) as refresh_unloading,
    ):
        res_unloading = await _run_reconfigure_flow(
            hass, entry.entry_id, step1=same_step1, step2=same_step2, step3=same_step3
        )
    assert res_unloading.get("type") is FlowResultType.ABORT
    assert res_unloading.get("reason") == "reconfigure_successful"
    refresh_unloading.assert_not_awaited()

    # 3) Unloaded entry with diverged disk store -> updates disk store without refreshing.
    runtime.state.operating_mode = OperatingMode.ADVISOR
    await runtime.store.async_save(runtime.state)
    assert await hass.config_entries.async_unload(entry.entry_id)
    unloaded_entry = hass.config_entries.async_get_entry(entry.entry_id)
    assert unloaded_entry is not None
    assert unloaded_entry.state is ConfigEntryState.NOT_LOADED
    res_unloaded = await _run_reconfigure_flow(
        hass, entry.entry_id, step1=same_step1, step2=same_step2, step3=same_step3
    )
    assert res_unloaded.get("type") is FlowResultType.ABORT
    assert res_unloaded.get("reason") == "reconfigure_successful"
    reloaded_state = await async_load_live_entry_state(hass, entry)
    assert reloaded_state.operating_mode is OperatingMode.AUTOPILOT


async def test_actuator_uniqueness_across_steps_sibling_pumps_and_preserved_aux(
    hass: HomeAssistant,
) -> None:
    """Enforce actuator uniqueness in Step 2 & Step 3 against sibling pumps and preserved aux."""
    sibling = make_growbox_entry(
        name="Sibling Pump Tent",
        unique_id="sibling_pump_tent",
        subentries_data=[
            {
                "subentry_id": "sub_sib_irr",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Bed 1",
                "unique_id": "irrigation_zone:bed_1",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Bed 1",
                        CONF_IRRIGATION_ACTUATOR: "switch.sib_pump",
                    }
                ),
            }
        ],
    )
    sibling.add_to_hass(hass)

    # Fresh setup: Step 2 & Step 3 reject sibling pump and intra-tent collisions.
    init = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": config_entries.SOURCE_USER}
    )
    assert init.get("type") is FlowResultType.FORM
    fid = str(init["flow_id"])
    step2_form = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_NAME: "Unique Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
        },
    )
    assert step2_form.get("type") is FlowResultType.FORM
    assert step2_form.get("step_id") == "actuators"

    err_pump = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_GROW_LIGHT: "switch.sib_pump",
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
        },
    )
    assert err_pump.get("type") is FlowResultType.FORM
    assert err_pump.get("step_id") == "actuators"
    assert err_pump.get("errors") == {CONF_GROW_LIGHT: "actuator_already_assigned"}

    err_section = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_GROW_LIGHT: "light.unique_led",
            SECTION_ADVANCED_LIGHT: {CONF_GROW_LIGHT_POWER_SWITCH: "switch.sib_pump"},
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
        },
    )
    assert err_section.get("type") is FlowResultType.FORM
    assert err_section.get("step_id") == "actuators"
    assert err_section.get("errors") == {"base": "actuator_already_assigned"}

    step3_form = await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_GROW_LIGHT: "light.unique_led",
            CONF_EXHAUST_FAN: "fan.unique_exh",
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
        },
    )
    assert step3_form.get("type") is FlowResultType.FORM
    assert step3_form.get("step_id") == "climate"

    err_clim_exh = await hass.config_entries.flow.async_configure(
        fid,
        {CONF_HUMIDIFIER: "fan.unique_exh", CONF_OPERATING_MODE: "autopilot"},
    )
    assert err_clim_exh.get("type") is FlowResultType.FORM
    assert err_clim_exh.get("step_id") == "climate"
    assert err_clim_exh.get("errors") == {CONF_HUMIDIFIER: "actuator_already_assigned"}

    created = await hass.config_entries.flow.async_configure(
        fid,
        {CONF_HUMIDIFIER: "humidifier.unique_hum", CONF_OPERATING_MODE: "autopilot"},
    )
    assert created.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    # Reconfigure entry with stored non-form aux slots on circulation_fan and heater.
    aux_entry = make_growbox_entry(
        name="Aux Wiring Tent",
        unique_id="aux_wiring_tent",
        device_bindings=[
            {"role": "grow_light", "control": "light.aux_orig"},
            {
                "role": "circulation_fan",
                "control": "fan.clip_kept",
                "power_switch": "switch.clip_plug",
            },
            {
                "role": "circulation_fan",
                "control": "fan.clip_mode_only",
                "mode_select": "select.clip_mode",
            },
            {
                "role": "heater",
                "control": "climate.heat_1",
                "mode_select": "select.heat_mode",
                "power_switch": "switch.heat_plug",
            },
        ],
    )
    aux_entry.add_to_hass(hass)

    rc1 = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": config_entries.SOURCE_RECONFIGURE, "entry_id": aux_entry.entry_id},
    )
    assert rc1.get("type") is FlowResultType.FORM
    rfid = str(rc1["flow_id"])
    rc2 = await hass.config_entries.flow.async_configure(
        rfid,
        {
            CONF_NAME: "Aux Wiring Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
        },
    )
    assert rc2.get("step_id") == "actuators"

    # Keeping fan.clip_kept blocks reusing its preserved power_switch as grow_light.
    err_clip_aux = await hass.config_entries.flow.async_configure(
        rfid,
        {
            CONF_GROW_LIGHT: "switch.clip_plug",
            CONF_CIRCULATION_FANS: ["fan.clip_kept", "fan.clip_mode_only"],
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
        },
    )
    assert err_clip_aux.get("type") is FlowResultType.FORM
    assert err_clip_aux.get("step_id") == "actuators"
    assert err_clip_aux.get("errors") == {CONF_GROW_LIGHT: "actuator_already_assigned"}

    # Claiming switch.heat_plug in Step 2 conflicts if heater stays configured in Step 3.
    rc3 = await hass.config_entries.flow.async_configure(
        rfid,
        {
            CONF_GROW_LIGHT: "switch.heat_plug",
            CONF_CIRCULATION_FANS: ["fan.clip_kept", "fan.clip_mode_only"],
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
        },
    )
    assert rc3.get("type") is FlowResultType.FORM
    assert rc3.get("step_id") == "climate"

    err_heat_aux = await hass.config_entries.flow.async_configure(
        rfid,
        {CONF_HEATER: "climate.heat_1", CONF_OPERATING_MODE: "autopilot"},
    )
    assert err_heat_aux.get("type") is FlowResultType.FORM
    assert err_heat_aux.get("step_id") == "climate"
    assert err_heat_aux.get("errors") == {CONF_HEATER: "actuator_already_assigned"}

    # Clearing heater frees switch.heat_plug and commits cleanly.
    done = await hass.config_entries.flow.async_configure(
        rfid,
        {CONF_OPERATING_MODE: "autopilot"},
    )
    assert done.get("type") is FlowResultType.ABORT
    assert done.get("reason") == "reconfigure_successful"
    assert "heater" not in _binding_roles(aux_entry)


async def test_reconfigure_toctou_unique_id_collision_aborts_before_state_sync(
    hass: HomeAssistant,
) -> None:
    """Abort reconfigure on Step 3 if a sibling claims the target unique_id mid-flow."""
    entry = await create_growbox_entry(hass, "Race Source Tent")
    runtime = _require_runtime(entry)
    assert runtime.state.operating_mode is OperatingMode.AUTOPILOT

    rc1 = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": config_entries.SOURCE_RECONFIGURE, "entry_id": entry.entry_id},
    )
    assert rc1.get("type") is FlowResultType.FORM
    rfid = str(rc1["flow_id"])
    rc2 = await hass.config_entries.flow.async_configure(
        rfid,
        {
            CONF_NAME: "Claimed Mid Flow",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_flower",
            CONF_PHASE_DAY: 10,
        },
    )
    assert rc2.get("step_id") == "actuators"
    rc3 = await hass.config_entries.flow.async_configure(
        rfid,
        {
            CONF_LIGHTS_ON_TIME: "20:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
        },
    )
    assert rc3.get("step_id") == "climate"

    # Sibling claims the unique_id after Step 1 passed and before Step 3 commits.
    make_growbox_entry(name="Claimed Mid Flow", unique_id="claimed_mid_flow").add_to_hass(hass)

    aborted = await hass.config_entries.flow.async_configure(
        rfid,
        {CONF_OPERATING_MODE: "advisor"},
    )
    assert aborted.get("type") is FlowResultType.ABORT
    assert aborted.get("reason") == "already_configured"
    assert entry.title == "Race Source Tent"
    assert runtime.state.operating_mode is OperatingMode.AUTOPILOT


async def test_optional_entity_lists_cleared_without_placeholder_default(
    hass: HomeAssistant,
) -> None:
    """Verify clearing multi-entity selectors uses suggested_value (no stale placeholder default)."""
    tent = await create_growbox_entry(hass, "Shutter Tent")
    assert "circulation_fan" in _binding_roles(tent)

    lung_init = await hass.config_entries.subentries.async_init(
        (tent.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    assert lung_init.get("type") is FlowResultType.FORM
    lung_created = await hass.config_entries.subentries.async_configure(
        str(lung_init["flow_id"]),
        {
            CONF_ROOM_NAME: "Living Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_WINDOW_SENSORS: ["binary_sensor.win_1"],
            },
            SECTION_LUNG_ROOM_APPLIANCES: {
                CONF_SHADING_COVERS: [
                    "cover.andi_room_shutter_east_window",
                    "cover.andi_room_shutter_south_window",
                ],
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 60.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    assert lung_created.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    sub = next(iter(tent.subentries.values()))

    # HA quirk: optional selectors must use suggested_value (not default) so clearing persists.
    reconf = await hass.config_entries.subentries.async_init(
        (tent.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={
            "source": config_entries.SOURCE_RECONFIGURE,
            "subentry_id": sub.subentry_id,
        },
    )
    assert reconf.get("type") is FlowResultType.FORM
    schema = reconf.get("data_schema")
    assert schema is not None
    sections_by_key = {k.schema: v for k, v in schema.schema.items()}
    vent_sec = sections_by_key[SECTION_LUNG_ROOM_VENTILATION]
    app_sec = sections_by_key[SECTION_LUNG_ROOM_APPLIANCES]
    assert vent_sec.options["collapsed"] is False
    assert app_sec.options["collapsed"] is False
    vent_markers = {k.schema: k for k in vent_sec.schema.schema}
    app_markers = {k.schema: k for k in app_sec.schema.schema}
    for marker, expected in (
        (
            app_markers[CONF_SHADING_COVERS],
            [
                "cover.andi_room_shutter_east_window",
                "cover.andi_room_shutter_south_window",
            ],
        ),
        (vent_markers[CONF_WINDOW_SENSORS], ["binary_sensor.win_1"]),
    ):
        assert marker.default is vol.UNDEFINED
        assert marker.description == {"suggested_value": expected}

    reconf_done = await hass.config_entries.subentries.async_configure(
        str(reconf["flow_id"]),
        {
            CONF_ROOM_NAME: "Living Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 60.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    assert reconf_done.get("type") is FlowResultType.ABORT
    assert reconf_done.get("reason") == "reconfigure_successful"
    await hass.async_block_till_done()
    assert CONF_SHADING_COVERS not in sub.data
    assert CONF_WINDOW_SENSORS not in sub.data

    # Main ConfigFlow reconfigure uses suggested_value so cleared circulation_fans are removed.
    step1 = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": config_entries.SOURCE_RECONFIGURE, "entry_id": tent.entry_id},
    )
    assert step1.get("type") is FlowResultType.FORM
    step2 = await hass.config_entries.flow.async_configure(
        str(step1["flow_id"]),
        {
            CONF_NAME: "Shutter Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
        },
    )
    assert step2.get("type") is FlowResultType.FORM
    assert step2.get("step_id") == "actuators"
    step2_schema = step2.get("data_schema")
    assert step2_schema is not None
    step2_markers = {k.schema: k for k in step2_schema.schema}
    assert step2_markers[CONF_CIRCULATION_FANS].default is vol.UNDEFINED
    assert step2_markers[CONF_CIRCULATION_FANS].description == {"suggested_value": ["fan.clip"]}

    step3 = await hass.config_entries.flow.async_configure(
        str(step2["flow_id"]),
        {
            CONF_GROW_LIGHT: "light.led",
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_EXHAUST_FAN: "fan.exhaust",
            CONF_CARBON_FILTER_INSTALLED: True,
        },
    )
    assert step3.get("type") is FlowResultType.FORM
    assert step3.get("step_id") == "climate"
    done = await hass.config_entries.flow.async_configure(
        str(step3["flow_id"]),
        {CONF_OPERATING_MODE: "autopilot"},
    )
    assert done.get("type") is FlowResultType.ABORT
    assert done.get("reason") == "reconfigure_successful"
    await hass.async_block_till_done()
    assert CONF_CIRCULATION_FANS not in tent.data
    assert tent.data[CONF_DEVICE_BINDINGS] == [
        {"role": "grow_light", "control": "light.led"},
        {"role": "exhaust_fan", "control": "fan.exhaust"},
    ]


async def test_config_flow_last_step_flags_and_reconfigure_safety(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory
) -> None:
    """Verify multi-step last_step flags, flowering inspection-light clear, and corrupt fallback."""
    # Freeze during the 08:00-20:00 local dark window for create_growbox_entry (lights_on 20:00).
    freezer.move_to("2026-06-15T18:00:00Z")

    s1 = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": config_entries.SOURCE_USER}
    )
    assert s1.get("type") is FlowResultType.FORM
    assert s1.get("step_id") == "user"
    assert s1.get("last_step") is False
    s2 = await hass.config_entries.flow.async_configure(
        str(s1["flow_id"]),
        {
            CONF_NAME: "Step Flag Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
        },
    )
    assert s2.get("type") is FlowResultType.FORM
    assert s2.get("step_id") == "actuators"
    assert s2.get("last_step") is False
    s3 = await hass.config_entries.flow.async_configure(str(s2["flow_id"]), {})
    assert s3.get("type") is FlowResultType.FORM
    assert s3.get("step_id") == "climate"
    assert s3.get("last_step") is True

    # Reconfiguring into flowering clears any active inspection_light_until.
    entry = await create_growbox_entry(hass, "Lock Safe Tent")
    runtime = _require_runtime(entry)
    runtime.coordinator.stored_state.inspection_light_until = datetime.now(UTC) + timedelta(
        minutes=15
    )
    done_lock = await _run_reconfigure_flow(
        hass,
        entry.entry_id,
        step1={
            CONF_NAME: "Lock Safe Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_flower",
            CONF_PHASE_DAY: 2,
        },
        step2={},
        step3={CONF_OPERATING_MODE: "autopilot"},
    )
    assert done_lock.get("type") is FlowResultType.ABORT
    assert done_lock.get("reason") == "reconfigure_successful"
    await hass.async_block_till_done()
    assert _require_runtime(entry).state.inspection_light_until is None

    # Unloaded entry with obsolete enums, phase_day=None, and invalid lights_on_time recovers.
    corrupt = make_growbox_entry(
        name="Corrupt Data Tent",
        unique_id="corrupt_data_tent",
        initial_phase="obsolete_phase",
        operating_mode="obsolete_mode",
        lights_on_time="not-a-valid-time",
        extra_data={CONF_PHASE_DAY: None},
    )
    corrupt.add_to_hass(hass)
    corrupt_done = await _run_reconfigure_flow(
        hass,
        corrupt.entry_id,
        step1={
            CONF_NAME: "Corrupt Data Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
        },
        step2={
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
        },
        step3={CONF_OPERATING_MODE: "autopilot"},
    )
    assert corrupt_done.get("type") is FlowResultType.ABORT
    assert corrupt_done.get("reason") == "reconfigure_successful"
    assert corrupt.data[CONF_LIGHTS_ON_TIME] == "06:00:00"
    assert corrupt.data[CONF_INITIAL_PHASE] == "early_veg"


async def test_options_flow_auxiliary_outdoor_humidity_sensor_roundtrip(
    hass: HomeAssistant,
) -> None:
    """OptionsFlow auxiliary_sensors saves and clears outdoor_humidity_sensor cleanly."""
    entry = make_growbox_entry(
        name="Aux Outdoor Tent",
        options={CONF_OUTDOOR_WEATHER_ENTITY: "sensor.outdoor_t"},
    )
    entry.add_to_hass(hass)

    init_res = await hass.config_entries.options.async_init(entry.entry_id)
    assert init_res.get("type") is FlowResultType.MENU
    aux_form = await hass.config_entries.options.async_configure(
        init_res["flow_id"],
        {"next_step_id": "auxiliary_sensors"},
    )
    assert aux_form.get("type") is FlowResultType.FORM
    assert aux_form.get("step_id") == "auxiliary_sensors"
    saved = await hass.config_entries.options.async_configure(
        aux_form["flow_id"],
        {
            CONF_OUTDOOR_WEATHER_ENTITY: "sensor.outdoor_t",
            CONF_OUTDOOR_HUMIDITY_SENSOR: "sensor.outdoor_rh",
        },
    )
    assert saved.get("type") is FlowResultType.CREATE_ENTRY
    assert saved["data"][CONF_OUTDOOR_HUMIDITY_SENSOR] == "sensor.outdoor_rh"
    assert entry.options[CONF_OUTDOOR_HUMIDITY_SENSOR] == "sensor.outdoor_rh"

    # Re-open auxiliary_sensors, verify suggested_value, and omit sensor to clear it cleanly.
    init_clear = await hass.config_entries.options.async_init(entry.entry_id)
    assert init_clear.get("type") is FlowResultType.MENU
    clear_form = await hass.config_entries.options.async_configure(
        init_clear["flow_id"],
        {"next_step_id": "auxiliary_sensors"},
    )
    assert clear_form.get("type") is FlowResultType.FORM
    clear_schema = clear_form.get("data_schema")
    assert clear_schema is not None
    clear_markers = {k.schema: k for k in clear_schema.schema}
    assert clear_markers[CONF_OUTDOOR_HUMIDITY_SENSOR].default is vol.UNDEFINED
    assert clear_markers[CONF_OUTDOOR_HUMIDITY_SENSOR].description == {
        "suggested_value": "sensor.outdoor_rh"
    }

    cleared = await hass.config_entries.options.async_configure(
        clear_form["flow_id"],
        {CONF_OUTDOOR_WEATHER_ENTITY: "sensor.outdoor_t"},
    )
    assert cleared.get("type") is FlowResultType.CREATE_ENTRY
    assert CONF_OUTDOOR_HUMIDITY_SENSOR not in cleared["data"]
    assert CONF_OUTDOOR_HUMIDITY_SENSOR not in entry.options
    assert entry.options[CONF_OUTDOOR_WEATHER_ENTITY] == "sensor.outdoor_t"


async def test_reconfigure_uses_integration_abort_translations(
    hass: HomeAssistant,
) -> None:
    """Reconfiguring entries or subentries sets reason without HA Core translation_domain."""
    entry = await create_growbox_entry(hass, "Translation Tent")
    tent_step1 = {
        CONF_NAME: "Translation Tent",
        CONF_TEMP_SENSORS: ["sensor.t1"],
        CONF_HUMIDITY_SENSORS: ["sensor.h1"],
        CONF_GENETICS_TYPE: "photoperiod",
        CONF_INITIAL_PHASE: "early_veg",
        CONF_PHASE_DAY: 2,
    }

    # 1) Loaded ConfigFlow reconfigure uses async_update_and_abort with integration translations.
    loaded_res = await _run_reconfigure_flow(
        hass,
        entry.entry_id,
        step1=tent_step1,
        step2={},
        step3={CONF_OPERATING_MODE: "autopilot"},
    )
    assert loaded_res.get("type") is FlowResultType.ABORT
    assert loaded_res["reason"] == "reconfigure_successful"
    assert loaded_res.get("translation_domain") is None

    # 2) Loaded ConfigSubentryFlow reconfigure also preserves integration abort translations.
    lung_init = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    assert lung_init.get("type") is FlowResultType.FORM
    lung_created = await hass.config_entries.subentries.async_configure(
        str(lung_init["flow_id"]),
        {
            CONF_ROOM_NAME: "Cellar",
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 60.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    assert lung_created.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    sub = next(iter(entry.subentries.values()))

    sub_loaded_init = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={
            "source": config_entries.SOURCE_RECONFIGURE,
            "subentry_id": sub.subentry_id,
        },
    )
    assert sub_loaded_init.get("type") is FlowResultType.FORM
    sub_loaded_res = await hass.config_entries.subentries.async_configure(
        str(sub_loaded_init["flow_id"]),
        {
            CONF_ROOM_NAME: "Cellar Updated",
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 62.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    assert sub_loaded_res.get("type") is FlowResultType.ABORT
    assert sub_loaded_res["reason"] == "reconfigure_successful"
    assert sub_loaded_res.get("translation_domain") is None
    assert entry.subentries[sub.subentry_id].title == "Cellar Updated"

    # 3) Unloaded ConfigFlow and ConfigSubentryFlow use async_update_reload_and_abort with
    #    translation_domain=None as well.
    assert await hass.config_entries.async_unload(entry.entry_id)
    sub_unloaded_init = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={
            "source": config_entries.SOURCE_RECONFIGURE,
            "subentry_id": sub.subentry_id,
        },
    )
    assert sub_unloaded_init.get("type") is FlowResultType.FORM
    sub_unloaded_res = await hass.config_entries.subentries.async_configure(
        str(sub_unloaded_init["flow_id"]),
        {
            CONF_ROOM_NAME: "Cellar Unloaded",
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 62.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    assert sub_unloaded_res.get("type") is FlowResultType.ABORT
    assert sub_unloaded_res["reason"] == "reconfigure_successful"
    assert sub_unloaded_res.get("translation_domain") is None
    assert entry.subentries[sub.subentry_id].title == "Cellar Unloaded"

    # Re-unload because the subentry reload above scheduled setup for the parent entry.
    await hass.async_block_till_done()
    assert await hass.config_entries.async_unload(entry.entry_id)
    unloaded_res = await _run_reconfigure_flow(
        hass,
        entry.entry_id,
        step1=tent_step1,
        step2={},
        step3={CONF_OPERATING_MODE: "autopilot"},
    )
    assert unloaded_res.get("type") is FlowResultType.ABORT
    assert unloaded_res["reason"] == "reconfigure_successful"
    assert unloaded_res.get("translation_domain") is None
