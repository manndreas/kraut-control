"""Tests for OptionsFlow tuning, auxiliary sensors, run management, and unloaded lifecycle."""

from __future__ import annotations

from homeassistant import config_entries
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType

from custom_components.kraut_control.const import (
    CAMERA_VIEW_LIVE,
    CONF_AUTO_EXPORT_FORMAT,
    CONF_AUTO_EXPORT_ON_FINISH,
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_CAMERA_VIEW,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_ELECTRICITY_PRICE_PER_KWH,
    CONF_EXHAUST_FAN,
    CONF_EXHAUST_MODE_SELECT,
    CONF_EXHAUST_POWER_SENSOR,
    CONF_FUSION_STRATEGY,
    CONF_GENETICS_TYPE,
    CONF_GROW_LIGHT,
    CONF_GROW_LIGHT_POWER_SWITCH,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_MANUAL_HOLD_MINUTES,
    CONF_MAX_ROOM_RH_PCT,
    CONF_MIN_DIM_PERCENT,
    CONF_NEXT_PHASE,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_PROPAGATION_DOME_USED,
    CONF_QUIET_HOURS_ENABLED,
    CONF_QUIET_HOURS_END,
    CONF_QUIET_HOURS_START,
    CONF_QUIET_MAX_FAN_PCT,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_RUN_NAME,
    CONF_RUN_NOTES,
    CONF_SAVE_EXPORT,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERA,
    DOMAIN,
    EXPORT_FORMAT_MARKDOWN,
    SECTION_ADVANCED_EXHAUST,
    SECTION_ADVANCED_LIGHT,
    SECTION_DASHBOARD_EXPORT,
    SECTION_EXPERT_OFFSETS,
    SECTION_LUNG_ROOM_LIMITS,
    SECTION_POWER_AND_LUX,
    SECTION_QUIET_HOURS,
    SUBENTRY_TYPE_LUNG_ROOM,
)

from ._helpers import create_growbox_entry


async def test_options_flow_tuning_and_auxiliary_sensor_clearing(hass: HomeAssistant) -> None:
    """Verify OptionsFlow menu and setting/clearing optional tent sensors and camera."""
    entry = await create_growbox_entry(hass, "Options Tent")

    menu = await hass.config_entries.options.async_init(entry.entry_id)
    assert menu.get("type") is FlowResultType.MENU
    assert menu.get("menu_options") == [
        "tuning",
        "sensor_placements",
        "auxiliary_sensors",
        "camera",
        "manage_run",
    ]

    tuning_form = await hass.config_entries.options.async_configure(
        str(menu["flow_id"]),
        {"next_step_id": "tuning"},
    )
    assert tuning_form.get("step_id") == "tuning"
    # Photoperiod tents intentionally hide autoflower_hours_on in the Tuning schema
    tuning_schema = tuning_form.get("data_schema")
    assert tuning_schema is not None
    assert CONF_AUTOFLOWER_HOURS_ON not in {k.schema for k in tuning_schema.schema}
    tuning_done = await hass.config_entries.options.async_configure(
        str(tuning_form["flow_id"]),
        {
            CONF_FUSION_STRATEGY: "canopy_priority",
            CONF_PROPAGATION_DOME_USED: True,
            CONF_MANUAL_HOLD_MINUTES: 45,
            CONF_ELECTRICITY_PRICE_PER_KWH: 0.34,
            SECTION_QUIET_HOURS: {
                CONF_QUIET_HOURS_ENABLED: True,
                CONF_QUIET_HOURS_START: "22:30:00",
                CONF_QUIET_HOURS_END: "06:30:00",
                CONF_QUIET_MAX_FAN_PCT: 40.0,
            },
            SECTION_EXPERT_OFFSETS: {
                CONF_DAY_LEAF_TEMP_OFFSET_C: -1.8,
                CONF_NIGHT_LEAF_TEMP_OFFSET_C: -0.2,
                CONF_MIN_DIM_PERCENT: 12.0,
            },
        },
    )
    assert tuning_done.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    assert entry.options[CONF_FUSION_STRATEGY] == "canopy_priority"
    assert entry.options[CONF_QUIET_HOURS_ENABLED] is True
    assert entry.options[CONF_DAY_LEAF_TEMP_OFFSET_C] == -1.8
    assert SECTION_QUIET_HOURS not in entry.options
    assert SECTION_EXPERT_OFFSETS not in entry.options
    assert SECTION_DASHBOARD_EXPORT not in entry.options

    # Dedicated camera step: native HA camera options & cleanup of legacy WebRTC keys
    hass.config_entries.async_update_entry(
        entry,
        options={
            **entry.options,
            "camera_card_type": "webrtc_camera",
            "camera_stream_url": "rtsp://go2rtc:8554/tent",
        },
    )
    menu_cam = await hass.config_entries.options.async_init(entry.entry_id)
    cam_form = await hass.config_entries.options.async_configure(
        str(menu_cam["flow_id"]),
        {"next_step_id": "camera"},
    )
    assert cam_form.get("step_id") == "camera"
    await hass.config_entries.options.async_configure(
        str(cam_form["flow_id"]),
        {
            CONF_TENT_CAMERA: "camera.tent_cam",
            CONF_CAMERA_VIEW: CAMERA_VIEW_LIVE,
        },
    )
    await hass.async_block_till_done()
    assert entry.options[CONF_TENT_CAMERA] == "camera.tent_cam"
    assert entry.options[CONF_CAMERA_VIEW] == CAMERA_VIEW_LIVE
    assert "camera_card_type" not in entry.options
    assert "camera_stream_url" not in entry.options

    # Auxiliary sensors: set then clear — camera options remain intact
    menu2 = await hass.config_entries.options.async_init(entry.entry_id)
    aux_form = await hass.config_entries.options.async_configure(
        str(menu2["flow_id"]),
        {"next_step_id": "auxiliary_sensors"},
    )
    await hass.config_entries.options.async_configure(
        str(aux_form["flow_id"]),
        {
            CONF_IR_LEAF_TEMP_SENSOR: "sensor.ir_leaf",
            CONF_LEAK_SENSOR: "binary_sensor.leak",
        },
    )
    await hass.async_block_till_done()
    assert entry.options[CONF_LEAK_SENSOR] == "binary_sensor.leak"
    assert entry.options[CONF_TENT_CAMERA] == "camera.tent_cam"
    assert SECTION_POWER_AND_LUX not in entry.options

    menu3 = await hass.config_entries.options.async_init(entry.entry_id)
    aux_form2 = await hass.config_entries.options.async_configure(
        str(menu3["flow_id"]),
        {"next_step_id": "auxiliary_sensors"},
    )
    await hass.config_entries.options.async_configure(str(aux_form2["flow_id"]), {})
    await hass.async_block_till_done()
    assert CONF_LEAK_SENSOR not in entry.options
    assert entry.options[CONF_TENT_CAMERA] == "camera.tent_cam"

    menu_cam_clear = await hass.config_entries.options.async_init(entry.entry_id)
    cam_form2 = await hass.config_entries.options.async_configure(
        str(menu_cam_clear["flow_id"]),
        {"next_step_id": "camera"},
    )
    await hass.config_entries.options.async_configure(
        str(cam_form2["flow_id"]),
        {},
    )
    await hass.async_block_till_done()
    assert CONF_TENT_CAMERA not in entry.options

    # Collapsed advanced light/exhaust sections flatten into entry.data
    init_adv = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": config_entries.SOURCE_USER}
    )
    adv_s2 = await hass.config_entries.flow.async_configure(
        str(init_adv["flow_id"]),
        {
            CONF_NAME: "Advanced Exhaust Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
        },
    )
    assert adv_s2.get("step_id") == "actuators"
    adv_s3 = await hass.config_entries.flow.async_configure(
        str(adv_s2["flow_id"]),
        {
            CONF_GROW_LIGHT: "number.led_dimmer",
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_EXHAUST_FAN: "number.uis_speed",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: [],
            SECTION_ADVANCED_LIGHT: {
                CONF_GROW_LIGHT_POWER_SWITCH: "switch.led_relay",
            },
            SECTION_ADVANCED_EXHAUST: {
                CONF_EXHAUST_MODE_SELECT: "select.uis_mode",
                CONF_EXHAUST_POWER_SENSOR: "sensor.uis_power",
            },
        },
    )
    assert adv_s3.get("step_id") == "climate"
    adv_done = await hass.config_entries.flow.async_configure(
        str(adv_s3["flow_id"]),
        {CONF_OPERATING_MODE: "advisor"},
    )
    assert adv_done.get("type") is FlowResultType.CREATE_ENTRY
    adv_data = adv_done.get("data", {})
    assert SECTION_ADVANCED_LIGHT not in adv_data
    assert SECTION_ADVANCED_EXHAUST not in adv_data
    from custom_components.kraut_control.bindings import get_role_binding
    from custom_components.kraut_control.engine.models import ActuatorRole

    adv_light = get_role_binding(adv_data, ActuatorRole.GROW_LIGHT)
    adv_exh = get_role_binding(adv_data, ActuatorRole.EXHAUST_FAN)
    assert adv_light is not None and adv_light.power_switch == "switch.led_relay"
    assert adv_exh is not None
    assert adv_exh.mode_select == "select.uis_mode"
    assert adv_exh.power_sensor == "sensor.uis_power"
    assert CONF_GROW_LIGHT_POWER_SWITCH not in adv_data
    assert CONF_EXHAUST_MODE_SELECT not in adv_data
    assert CONF_EXHAUST_POWER_SENSOR not in adv_data


async def test_options_flow_manage_run_and_auto_export_options(
    hass: HomeAssistant,
    tmp_path: object,
) -> None:
    """Verify interactive OptionsFlow manage_run forms (finish & start new) and auto-export."""
    hass.config.config_dir = str(tmp_path)
    hass.states.async_set("sensor.t1", "24.0")
    hass.states.async_set("sensor.h1", "55.0")
    entry = await create_growbox_entry(hass, "Lifecycle Tent")
    await hass.async_block_till_done()

    menu = await hass.config_entries.options.async_init(entry.entry_id)
    tuning = await hass.config_entries.options.async_configure(
        str(menu["flow_id"]),
        {"next_step_id": "tuning"},
    )
    await hass.config_entries.options.async_configure(
        str(tuning["flow_id"]),
        {
            SECTION_DASHBOARD_EXPORT: {
                CONF_AUTO_EXPORT_ON_FINISH: True,
                CONF_AUTO_EXPORT_FORMAT: EXPORT_FORMAT_MARKDOWN,
            },
        },
    )
    await hass.async_block_till_done()
    assert entry.options[CONF_AUTO_EXPORT_ON_FINISH] is True
    assert entry.options[CONF_AUTO_EXPORT_FORMAT] == EXPORT_FORMAT_MARKDOWN

    menu_fin = await hass.config_entries.options.async_init(entry.entry_id)
    manage_fin = await hass.config_entries.options.async_configure(
        str(menu_fin["flow_id"]),
        {"next_step_id": "manage_run"},
    )
    assert manage_fin.get("type") is FlowResultType.MENU
    fin_form = await hass.config_entries.options.async_configure(
        str(manage_fin["flow_id"]),
        {"next_step_id": "finish_run"},
    )
    assert fin_form.get("step_id") == "finish_run"
    fin_done = await hass.config_entries.options.async_configure(
        str(fin_form["flow_id"]),
        {
            CONF_NEXT_PHASE: "drying",
            CONF_RUN_NOTES: "Harvested at milky trichomes",
            CONF_SAVE_EXPORT: True,
        },
    )
    assert fin_done.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    coord = entry.runtime_data.coordinator  # type: ignore[attr-defined]
    assert coord.stored_state.active_phase.value == "drying"
    assert coord.stored_state.last_run_summary is not None
    assert coord.stored_state.last_run_summary.notes == "Harvested at milky trichomes"
    assert coord.stored_state.last_run_summary.export_path is not None

    # Starting a new run from drying records drying_days on last_run_summary
    menu_new = await hass.config_entries.options.async_init(entry.entry_id)
    manage_new = await hass.config_entries.options.async_configure(
        str(menu_new["flow_id"]),
        {"next_step_id": "manage_run"},
    )
    new_form = await hass.config_entries.options.async_configure(
        str(manage_new["flow_id"]),
        {"next_step_id": "start_new_run"},
    )
    assert new_form.get("step_id") == "start_new_run"
    new_done = await hass.config_entries.options.async_configure(
        str(new_form["flow_id"]),
        {
            CONF_RUN_NAME: "Amnesia Haze #2",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 4,
            CONF_OPERATING_MODE: "autopilot",
        },
    )
    assert new_done.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    assert coord.stored_state.active_phase.value == "early_veg"
    assert coord.stored_state.current_run_name == "Amnesia Haze #2"
    assert coord.stored_state.run_counter == 2
    assert coord.stored_state.last_run_summary.drying_days == 1

    # Starting a new run from Advisor mode preserves Advisor mode
    await coord.async_set_operating_mode(coord.stored_state.operating_mode.__class__("advisor"))
    menu_adv = await hass.config_entries.options.async_init(entry.entry_id)
    manage_adv = await hass.config_entries.options.async_configure(
        str(menu_adv["flow_id"]),
        {"next_step_id": "manage_run"},
    )
    adv_form = await hass.config_entries.options.async_configure(
        str(manage_adv["flow_id"]),
        {"next_step_id": "start_new_run"},
    )
    assert adv_form.get("step_id") == "start_new_run"
    await hass.config_entries.options.async_configure(
        str(adv_form["flow_id"]),
        {
            CONF_INITIAL_PHASE: "seedling",
            CONF_PHASE_DAY: 1,
            CONF_OPERATING_MODE: "advisor",
        },
    )
    await hass.async_block_till_done()
    assert coord.stored_state.operating_mode.value == "advisor"

    # Unloaded fallback path also completes cleanly
    assert await hass.config_entries.async_unload(entry.entry_id)
    await hass.async_block_till_done()
    entry.runtime_data = None
    menu_unloaded = await hass.config_entries.options.async_init(entry.entry_id)
    m_unloaded = await hass.config_entries.options.async_configure(
        str(menu_unloaded["flow_id"]),
        {"next_step_id": "manage_run"},
    )
    f_unloaded = await hass.config_entries.options.async_configure(
        str(m_unloaded["flow_id"]),
        {"next_step_id": "finish_run"},
    )
    done_unloaded = await hass.config_entries.options.async_configure(
        str(f_unloaded["flow_id"]),
        {CONF_NEXT_PHASE: "curing", CONF_SAVE_EXPORT: False},
    )
    assert done_unloaded.get("type") is FlowResultType.CREATE_ENTRY

    menu_unloaded2 = await hass.config_entries.options.async_init(entry.entry_id)
    m_unloaded2 = await hass.config_entries.options.async_configure(
        str(menu_unloaded2["flow_id"]),
        {"next_step_id": "manage_run"},
    )
    s_unloaded = await hass.config_entries.options.async_configure(
        str(m_unloaded2["flow_id"]),
        {"next_step_id": "start_new_run"},
    )
    done_unloaded2 = await hass.config_entries.options.async_configure(
        str(s_unloaded["flow_id"]),
        {
            CONF_RUN_NAME: "Offline Start",
            CONF_INITIAL_PHASE: "seedling",
            CONF_PHASE_DAY: 1,
            CONF_OPERATING_MODE: "advisor",
        },
    )
    assert done_unloaded2.get("type") is FlowResultType.CREATE_ENTRY


async def test_unloaded_options_lifecycle_and_shared_lung_room_repair_sync(
    hass: HomeAssistant,
) -> None:
    """Verify unloaded OptionsFlow run lifecycle preserves lifetime kWh & Repair syncs siblings."""
    tent_a = await create_growbox_entry(hass, "Lifecycle Tent A")
    tent_b = await create_growbox_entry(hass, "Lifecycle Tent B")

    lung_init = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(lung_init["flow_id"]),
        {
            CONF_ROOM_NAME: "Shared Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_t_old"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 60.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    await hass.async_block_till_done()

    share_init = await hass.config_entries.subentries.async_init(
        (tent_b.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(share_init["flow_id"]),
        {"shared_lung_room_source": f"{tent_a.entry_id}:{next(iter(tent_a.subentries))}"},
    )
    await hass.async_block_till_done()

    # Rebind missing sensor via Repair flow on A -> B's shared Lung Room subentry updates too
    from custom_components.kraut_control.repairs import (
        CONF_REPLACEMENT_ENTITY,
        ISSUE_MISSING_ENTITY_PREFIX,
        RebindMissingEntityRepairFlow,
    )

    hass.states.async_set("sensor.room_t_new", "21.5", {"unit_of_measurement": "°C"})
    flow = RebindMissingEntityRepairFlow(
        {"entry_id": tent_a.entry_id, "missing_entity_id": "sensor.room_t_old"}
    )
    flow.hass = hass
    flow.issue_id = f"{ISSUE_MISSING_ENTITY_PREFIX}{tent_a.entry_id}_sensor.room_t_old"
    res = await flow.async_step_init({CONF_REPLACEMENT_ENTITY: "sensor.room_t_new"})
    assert res.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    sub_b = next(iter(tent_b.subentries.values()))
    assert sub_b.data[CONF_ROOM_TEMP_SENSORS] == ["sensor.room_t_new"]

    assert await hass.config_entries.async_unload(tent_a.entry_id)
    from custom_components.kraut_control.persistence import KrautControlStore

    store = KrautControlStore(hass, tent_a.entry_id)
    st = await store.async_load()
    st.counters = st.counters.__class__(
        run_started_at=st.counters.run_started_at,
        phase_started_at=st.counters.phase_started_at,
        energy_kwh_current_run=12.5,
        lifetime_energy_kwh=42.5,
        last_tick_utc=st.counters.last_tick_utc,
    )
    await store.async_save(st)

    opt_init = await hass.config_entries.options.async_init(tent_a.entry_id)
    opt_manage = await hass.config_entries.options.async_configure(
        str(opt_init["flow_id"]),
        {"next_step_id": "manage_run"},
    )
    opt_done = await hass.config_entries.options.async_configure(
        str(opt_manage["flow_id"]),
        {"next_step_id": "start_new_run"},
    )
    await hass.config_entries.options.async_configure(
        str(opt_done["flow_id"]),
        {
            CONF_INITIAL_PHASE: "seedling",
            CONF_PHASE_DAY: 1,
            CONF_OPERATING_MODE: "autopilot",
        },
    )
    reloaded = await store.async_load()
    assert reloaded.counters.lifetime_energy_kwh == 42.5
    assert reloaded.run_counter >= 2
    assert len(reloaded.run_history) >= 1


async def test_options_flow_unloaded_advisor_default_finish_export_and_corrupt_defaults(
    hass: HomeAssistant,
    tmp_path: object,
) -> None:
    """Verify unloaded run defaults, export phase context, and corrupt-option schema resilience."""
    from unittest.mock import AsyncMock, patch

    from custom_components.kraut_control.const import (
        CONF_CAMERA_SNAPSHOTS_PER_DAY,
        CONF_LUX_TO_PPFD_FACTOR,
        CONF_NOMINAL_PPFD_UMOL,
        CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
    )
    from custom_components.kraut_control.engine.models import GrowthPhase, OperatingMode
    from custom_components.kraut_control.flows.options_schemas import (
        build_options_auxiliary_sensors_schema,
        build_options_camera_schema,
        build_options_tuning_schema,
    )
    from custom_components.kraut_control.persistence import KrautControlStore

    hass.config.config_dir = str(tmp_path)
    entry = await create_growbox_entry(hass, "Unloaded Advisor Tent")
    coord = entry.runtime_data.coordinator  # type: ignore[attr-defined]
    await coord.async_select_phase_option("late_flower")
    await coord.async_set_operating_mode(OperatingMode.ADVISOR)
    assert await hass.config_entries.async_unload(entry.entry_id)
    entry.runtime_data = None

    # 1) Unloaded start_new_run form defaults to Advisor mode from persisted store
    m1 = await hass.config_entries.options.async_init(entry.entry_id)
    m2 = await hass.config_entries.options.async_configure(
        str(m1["flow_id"]), {"next_step_id": "manage_run"}
    )
    s_form = await hass.config_entries.options.async_configure(
        str(m2["flow_id"]), {"next_step_id": "start_new_run"}
    )
    schema = s_form.get("data_schema")
    assert schema is not None
    markers = {k.schema: k for k in schema.schema}
    assert markers[CONF_OPERATING_MODE].default() == OperatingMode.ADVISOR.value

    # 2) Unloaded finish_run passes pre-finish active_phase to async_maybe_auto_export
    m3 = await hass.config_entries.options.async_init(entry.entry_id)
    m4 = await hass.config_entries.options.async_configure(
        str(m3["flow_id"]), {"next_step_id": "manage_run"}
    )
    f_form = await hass.config_entries.options.async_configure(
        str(m4["flow_id"]), {"next_step_id": "finish_run"}
    )
    with patch(
        "custom_components.kraut_control.runs.entry_runs.async_maybe_auto_export",
        new_callable=AsyncMock,
    ) as mock_export:
        await hass.config_entries.options.async_configure(
            str(f_form["flow_id"]),
            {CONF_NEXT_PHASE: "drying", CONF_SAVE_EXPORT: True},
        )
    assert mock_export.await_count == 1
    assert mock_export.await_args is not None
    assert mock_export.await_args.kwargs["advisor_phase_override"] is GrowthPhase.LATE_FLOWER

    # 3) Option schemas tolerate None / non-numeric corrupt stored values without crashing
    corrupt_opts = {
        CONF_DAY_LEAF_TEMP_OFFSET_C: None,
        CONF_NIGHT_LEAF_TEMP_OFFSET_C: "bad",
        CONF_MIN_DIM_PERCENT: float("nan"),
        CONF_MANUAL_HOLD_MINUTES: None,
        CONF_ELECTRICITY_PRICE_PER_KWH: "oops",
        CONF_AUTOFLOWER_HOURS_ON: None,
        CONF_QUIET_MAX_FAN_PCT: None,
        CONF_TENT_DOOR_OPEN_DELAY_SECONDS: None,
        CONF_LUX_TO_PPFD_FACTOR: None,
        CONF_NOMINAL_PPFD_UMOL: float("inf"),
        CONF_CAMERA_VIEW: "invalid_view",
        CONF_CAMERA_SNAPSHOTS_PER_DAY: None,
    }
    assert build_options_tuning_schema(corrupt_opts, genetics_type="autoflower") is not None
    assert build_options_auxiliary_sensors_schema(corrupt_opts) is not None
    assert build_options_camera_schema(corrupt_opts) is not None

    st = await KrautControlStore(hass, entry.entry_id).async_load()
    assert st.active_phase is GrowthPhase.DRYING


async def test_options_flow_multi_camera_save_reopen_dedupe_and_clear(
    hass: HomeAssistant,
) -> None:
    """Options -> Camera & Timelapse saves up to 4 labeled cameras, deduplicates, and mirrors primary."""
    from custom_components.kraut_control.const import (
        CONF_CAMERA_SNAPSHOTS_PER_DAY,
        CONF_CAMERA_TIMELAPSE_GIF,
        CONF_EXTRA_CAMERA_2,
        CONF_EXTRA_CAMERA_2_LABEL,
        CONF_EXTRA_CAMERA_3,
        CONF_EXTRA_CAMERA_3_LABEL,
        CONF_TENT_CAMERA,
        CONF_TENT_CAMERA_LABEL,
        CONF_TENT_CAMERAS,
        SECTION_ADDITIONAL_CAMERAS,
    )

    hass.states.async_set("camera.tent_primary", "idle")
    hass.states.async_set("image.tent_canopy", "2026-01-01T12:00:00+00:00")
    hass.states.async_set("camera.tent_side", "idle")
    entry = await create_growbox_entry(hass, "Multi Cam Options Tent")

    # 1) Save primary + 2 extras (with one duplicate of primary that must be deduplicated).
    init_res = await hass.config_entries.options.async_init(entry.entry_id)
    cam_form = await hass.config_entries.options.async_configure(
        str(init_res["flow_id"]), {"next_step_id": "camera"}
    )
    assert cam_form["type"] == FlowResultType.FORM
    saved = await hass.config_entries.options.async_configure(
        str(cam_form["flow_id"]),
        {
            CONF_TENT_CAMERA: "camera.tent_primary",
            CONF_TENT_CAMERA_LABEL: "Main View",
            SECTION_ADDITIONAL_CAMERAS: {
                CONF_EXTRA_CAMERA_2: "image.tent_canopy",
                CONF_EXTRA_CAMERA_2_LABEL: "Canopy Close",
                CONF_EXTRA_CAMERA_3: "camera.tent_primary",
                CONF_EXTRA_CAMERA_3_LABEL: "Ignored Dup",
            },
            CONF_CAMERA_VIEW: "live",
            CONF_CAMERA_SNAPSHOTS_PER_DAY: "2",
            CONF_CAMERA_TIMELAPSE_GIF: True,
        },
    )
    assert saved["type"] == FlowResultType.CREATE_ENTRY
    assert entry.options[CONF_TENT_CAMERA] == "camera.tent_primary"
    assert entry.options[CONF_TENT_CAMERAS] == [
        {"entity_id": "camera.tent_primary", "label": "Main View"},
        {"entity_id": "image.tent_canopy", "label": "Canopy Close"},
    ]
    assert CONF_TENT_CAMERA_LABEL not in entry.options
    assert SECTION_ADDITIONAL_CAMERAS not in entry.options

    # 2) Re-opening the Camera options form populates primary + extras without crashing.
    init2 = await hass.config_entries.options.async_init(entry.entry_id)
    cam_form2 = await hass.config_entries.options.async_configure(
        str(init2["flow_id"]), {"next_step_id": "camera"}
    )
    assert cam_form2["type"] == FlowResultType.FORM

    # 3) Clearing all cameras while requesting snapshots/day triggers validation error,
    #    then clearing with 0/day removes both tent_camera and tent_cameras cleanly.
    err_res = await hass.config_entries.options.async_configure(
        str(cam_form2["flow_id"]),
        {
            SECTION_ADDITIONAL_CAMERAS: {},
            CONF_CAMERA_VIEW: "auto",
            CONF_CAMERA_SNAPSHOTS_PER_DAY: "1",
            CONF_CAMERA_TIMELAPSE_GIF: True,
        },
    )
    assert err_res["type"] == FlowResultType.FORM
    assert err_res["errors"] == {CONF_CAMERA_SNAPSHOTS_PER_DAY: "camera_required_for_snapshots"}

    cleared = await hass.config_entries.options.async_configure(
        str(err_res["flow_id"]),
        {
            SECTION_ADDITIONAL_CAMERAS: {},
            CONF_CAMERA_VIEW: "auto",
            CONF_CAMERA_SNAPSHOTS_PER_DAY: "0",
            CONF_CAMERA_TIMELAPSE_GIF: False,
        },
    )
    assert cleared["type"] == FlowResultType.CREATE_ENTRY
    assert CONF_TENT_CAMERA not in entry.options
    assert CONF_TENT_CAMERAS not in entry.options
