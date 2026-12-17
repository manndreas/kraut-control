"""Tests for ConfigFlow, Reconfigure, OptionsFlow, and all 4 ConfigSubentryFlows."""

from __future__ import annotations

import probatio as vol
from homeassistant import config_entries
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType

from custom_components.kraut_control.const import (
    CAMERA_VIEW_LIVE,
    CONF_AUTO_EXPORT_FORMAT,
    CONF_AUTO_EXPORT_ON_FINISH,
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_BASE_PHASE,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CAMERA_VIEW,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CIRCULATION_FANS,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_DAILY_MAX_SECONDS,
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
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
    CONF_INTERVAL_HOURS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_LIGHTS_ON_TIME,
    CONF_MANUAL_HOLD_MINUTES,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_MAX_ROOM_RH_PCT,
    CONF_MAX_ROOM_TEMP_C,
    CONF_MAX_ROOM_VENTILATION_PCT,
    CONF_MIN_DIM_PERCENT,
    CONF_MIN_ROOM_TEMP_C,
    CONF_MIN_ROOM_VENTILATION_PCT,
    CONF_NEXT_PHASE,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
    CONF_NIGHT_TEMP_HIGH_C,
    CONF_NIGHT_TEMP_LOW_C,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_PHOTOPERIOD_HOURS_ON,
    CONF_PROPAGATION_DOME_USED,
    CONF_PULSE_SECONDS,
    CONF_QUIET_HOURS_ENABLED,
    CONF_QUIET_HOURS_END,
    CONF_QUIET_HOURS_START,
    CONF_QUIET_MAX_FAN_PCT,
    CONF_RECIPE_NAME,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_RUN_NAME,
    CONF_RUN_NOTES,
    CONF_SAVE_EXPORT,
    CONF_SHADING_COVERS,
    CONF_SHARED_LUNG_ROOM_SOURCE,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_STANDBY_BASELINE_FAN_PCT,
    CONF_STANDBY_BASELINE_PRESET,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_SUBSTRATE_TYPE,
    CONF_TARGET_RH_HIGH_PCT,
    CONF_TARGET_RH_LOW_PCT,
    CONF_TARGET_VPD_HIGH_KPA,
    CONF_TARGET_VPD_LOW_KPA,
    CONF_TEMP_SENSORS,
    CONF_TENT_CAMERA,
    CONF_WINDOW_SENSORS,
    CONF_ZONE_NAME,
    DOMAIN,
    EXPORT_FORMAT_MARKDOWN,
    IRRIGATION_MODE_INTERVAL,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    SECTION_ADVANCED_EXHAUST,
    SECTION_ADVANCED_LIGHT,
    SECTION_DASHBOARD_EXPORT,
    SECTION_EXPERT_OFFSETS,
    SECTION_IRRIGATION_SCHEDULE,
    SECTION_IRRIGATION_SENSORS,
    SECTION_LUNG_ROOM_APPLIANCES,
    SECTION_LUNG_ROOM_LIMITS,
    SECTION_LUNG_ROOM_VENTILATION,
    SECTION_POWER_AND_LUX,
    SECTION_QUIET_HOURS,
    SECTION_RECIPE_HUMIDITY_VPD,
    SECTION_RECIPE_TEMPERATURES,
    SHARED_LUNG_ROOM_NEW,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)


async def _create_growbox_entry(
    hass: HomeAssistant,
    name: str = "Flower Tent",
) -> ConfigEntry[object]:
    s1 = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
    fid = str(s1.get("flow_id"))
    await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_NAME: name,
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_flower",
            CONF_PHASE_DAY: 10,
        },
    )
    await hass.config_entries.flow.async_configure(
        fid,
        {
            CONF_GROW_LIGHT: "light.led",
            CONF_LIGHTS_ON_TIME: "20:00:00",
            CONF_CARBON_FILTER_INSTALLED: True,
            CONF_CIRCULATION_FANS: ["fan.clip"],
        },
    )
    done = await hass.config_entries.flow.async_configure(
        fid,
        {CONF_OPERATING_MODE: "autopilot"},
    )
    entry = done.get("result")
    assert entry is not None
    return entry


async def test_config_flow_validation_and_full_reconfigure(hass: HomeAssistant) -> None:
    """Test input validation errors in Step 1 and 3-step reconfiguration of an entry."""
    init = await hass.config_entries.flow.async_init(DOMAIN, context={"source": "user"})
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
    assert bad.get("errors") == {
        CONF_NAME: "invalid_name",
        CONF_TEMP_SENSORS: "sensors_required",
        CONF_HUMIDITY_SENSORS: "sensors_required",
    }

    entry = await _create_growbox_entry(hass, "Tent Alpha")
    await _create_growbox_entry(hass, "Tent Beta")

    # Start reconfigure on Tent Alpha; verify collision check against Tent Beta + error recovery
    reconf = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": config_entries.SOURCE_RECONFIGURE, "entry_id": entry.entry_id},
    )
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
    assert bad_reconf.get("errors") is not None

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
    assert s2.get("step_id") == "actuators"

    # Omit grow_light on reconfigure to verify cleared optional actuators are removed cleanly
    s3 = await hass.config_entries.flow.async_configure(
        rfid,
        {
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: False,
            CONF_CIRCULATION_FANS: [],
        },
    )
    assert s3.get("step_id") == "climate"

    finished = await hass.config_entries.flow.async_configure(
        rfid,
        {CONF_OPERATING_MODE: "advisor"},
    )
    assert finished.get("type") is FlowResultType.ABORT
    assert finished.get("reason") == "reconfigure_successful"
    await hass.async_block_till_done()
    assert entry.title == "Tent Alpha Renamed"
    assert CONF_GROW_LIGHT not in entry.data
    # Persisted runtime state reflects reconfigured mode, phase, and phase_day!
    assert entry.runtime_data.state.operating_mode.value == "advisor"  # type: ignore[attr-defined]
    assert entry.runtime_data.state.active_phase.value == "late_flower"  # type: ignore[attr-defined]
    assert entry.runtime_data.state.flower_started_at is not None  # type: ignore[attr-defined]

    # Reconfiguring back out of flowering preserves completed_flower_days (>= 1h) & phase history!
    entry.runtime_data.state.completed_flower_days = 14  # type: ignore[attr-defined]
    reconf2 = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": config_entries.SOURCE_RECONFIGURE, "entry_id": entry.entry_id},
    )
    rfid2 = str(reconf2["flow_id"])
    await hass.config_entries.flow.async_configure(
        rfid2,
        {
            CONF_NAME: "Tent Alpha Renamed",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 3,
        },
    )
    await hass.config_entries.flow.async_configure(
        rfid2,
        {
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: False,
            CONF_CIRCULATION_FANS: [],
        },
    )
    done2 = await hass.config_entries.flow.async_configure(
        rfid2,
        {CONF_OPERATING_MODE: "autopilot"},
    )
    assert done2.get("reason") == "reconfigure_successful"
    await hass.async_block_till_done()
    assert entry.runtime_data.state.active_phase.value == "early_veg"  # type: ignore[attr-defined]
    assert entry.runtime_data.state.flower_started_at is None  # type: ignore[attr-defined]
    assert entry.runtime_data.state.completed_flower_days >= 14  # type: ignore[attr-defined]
    assert entry.runtime_data.state.current_run_phase_history[-1].phase == "early_veg"  # type: ignore[attr-defined]

    # Pure phase_day reconfigure (same phase) adjusts phase_day without resetting counters
    reconf3 = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": config_entries.SOURCE_RECONFIGURE, "entry_id": entry.entry_id},
    )
    rfid3 = str(reconf3["flow_id"])
    await hass.config_entries.flow.async_configure(
        rfid3,
        {
            CONF_NAME: "Tent Alpha Renamed",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 9,
        },
    )
    await hass.config_entries.flow.async_configure(
        rfid3,
        {
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: False,
            CONF_CIRCULATION_FANS: [],
        },
    )
    done3 = await hass.config_entries.flow.async_configure(
        rfid3,
        {CONF_OPERATING_MODE: "autopilot"},
    )
    assert done3.get("reason") == "reconfigure_successful"
    await hass.async_block_till_done()
    assert int(hass.states.get("sensor.tent_alpha_phase_day").state) == 9  # type: ignore[union-attr]

    # Reconfiguring while unloaded exercises disk-backed _async_load_live_state & fallback reload
    assert await hass.config_entries.async_unload(entry.entry_id)
    entry.runtime_data = None
    reconf_unloaded = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": config_entries.SOURCE_RECONFIGURE, "entry_id": entry.entry_id},
    )
    rfid_u = str(reconf_unloaded["flow_id"])
    await hass.config_entries.flow.async_configure(
        rfid_u,
        {
            CONF_NAME: "Tent Alpha Renamed",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "photoperiod",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 9,
        },
    )
    await hass.config_entries.flow.async_configure(
        rfid_u,
        {
            CONF_LIGHTS_ON_TIME: "06:00:00",
            CONF_CARBON_FILTER_INSTALLED: False,
            CONF_CIRCULATION_FANS: [],
        },
    )
    done_u = await hass.config_entries.flow.async_configure(
        rfid_u,
        {CONF_OPERATING_MODE: "autopilot"},
    )
    assert done_u.get("reason") == "reconfigure_successful"


async def test_options_flow_tuning_and_auxiliary_sensor_clearing(hass: HomeAssistant) -> None:
    """Verify OptionsFlow 2-branch menu and setting/clearing optional tent sensors."""
    entry = await _create_growbox_entry(hass, "Options Tent")

    menu = await hass.config_entries.options.async_init(entry.entry_id)
    assert menu.get("type") is FlowResultType.MENU
    assert menu.get("menu_options") == ["tuning", "auxiliary_sensors", "camera", "manage_run"]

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

    # Clearing camera step removes camera entity cleanly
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

    # Step 2 collapsed advanced_exhaust section flattens into entry.data cleanly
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
    assert adv_data[CONF_GROW_LIGHT_POWER_SWITCH] == "switch.led_relay"
    assert adv_data[CONF_EXHAUST_MODE_SELECT] == "select.uis_mode"
    assert adv_data[CONF_EXHAUST_POWER_SENSOR] == "sensor.uis_power"


async def test_options_flow_manage_run_and_auto_export_options(
    hass: HomeAssistant,
    tmp_path: object,
) -> None:
    """Verify interactive OptionsFlow manage_run forms (finish & start new) and auto-export."""
    hass.config.config_dir = str(tmp_path)
    hass.states.async_set("sensor.t1", "24.0")
    hass.states.async_set("sensor.h1", "55.0")
    entry = await _create_growbox_entry(hass, "Lifecycle Tent")
    await hass.async_block_till_done()

    # Enable auto_export_on_finish via tuning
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

    # Finish active run via manage_run -> finish_run (creates Markdown backup file!)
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

    # Start new run via manage_run -> start_new_run (preserves drying metrics & names new run)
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

    # When in Advisor mode, start_new_run form defaults to Advisor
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


async def test_lung_room_subentry_one_click_sharing_and_reconfigure(
    hass: HomeAssistant,
) -> None:
    """Verify Lung Room creation, 1-per-tent limit, 1-click multi-tent sharing, and reconfigure."""
    hass.states.async_set(
        "select.meltem_basement",
        "medium",
        {"options": ["inactive", "low", "medium", "high", "intensive"]},
    )
    tent_a = await _create_growbox_entry(hass, "Veg Tent")
    tent_b = await _create_growbox_entry(hass, "Flower Tent")
    tent_c = await _create_growbox_entry(hass, "Drying Tent")

    # Tent A: first Lung Room goes directly to details; validate errors first
    sub_init = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    assert sub_init.get("step_id") == "details"

    bad = await hass.config_entries.subentries.async_configure(
        str(sub_init["flow_id"]),
        {
            CONF_ROOM_NAME: " ",
            CONF_ROOM_TEMP_SENSORS: [],
            CONF_ROOM_HUMIDITY_SENSORS: [],
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 62.0,
                CONF_MIN_ROOM_TEMP_C: 24.0,
                CONF_MAX_ROOM_TEMP_C: 20.0,
                CONF_MIN_ROOM_VENTILATION_PCT: 80.0,
                CONF_MAX_ROOM_VENTILATION_PCT: 50.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    assert bad.get("errors") == {
        CONF_ROOM_NAME: "invalid_name",
        CONF_ROOM_TEMP_SENSORS: "sensors_required",
        CONF_ROOM_HUMIDITY_SENSORS: "sensors_required",
        "base": "invalid_range",
    }

    sb_step = await hass.config_entries.subentries.async_configure(
        str(sub_init["flow_id"]),
        {
            CONF_ROOM_NAME: "Basement Lung Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "select.meltem_basement",
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 60.0,
                CONF_MIN_ROOM_TEMP_C: 18.0,
                CONF_MAX_ROOM_TEMP_C: 24.0,
                CONF_MIN_ROOM_VENTILATION_PCT: 10.0,
                CONF_MAX_ROOM_VENTILATION_PCT: 70.0,
                CONF_STANDBY_RELEASE_POLICY: "apply_baseline_preset",
            },
        },
    )
    assert sb_step.get("step_id") == "standby_baseline"
    created = await hass.config_entries.subentries.async_configure(
        str(sub_init["flow_id"]),
        {CONF_STANDBY_BASELINE_PRESET: "low"},
    )
    assert created.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()

    # Adding a second Lung Room on Tent A aborts cleanly
    dup = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    assert dup.get("type") is FlowResultType.ABORT
    assert dup.get("reason") == "already_configured"

    # Tent B: gets 1-click "Share existing Lung Room" prompt and links Basement Lung Room!
    sub_a = next(iter(tent_a.subentries.values()))
    share_init = await hass.config_entries.subentries.async_init(
        (tent_b.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    assert share_init.get("step_id") == "user"
    share_done = await hass.config_entries.subentries.async_configure(
        str(share_init["flow_id"]),
        {CONF_SHARED_LUNG_ROOM_SOURCE: f"{tent_a.entry_id}:{sub_a.subentry_id}"},
    )
    assert share_done.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    sub_b = next(iter(tent_b.subentries.values()))
    assert sub_b.data[CONF_ROOM_VENTILATION_ENTITY] == "select.meltem_basement"

    # Tent C: chooses SHARED_LUNG_ROOM_NEW and configures a percentage fan with standby %
    hass.states.async_set("fan.attic_fan", "on", {"percentage": 40, "supported_features": 1})
    new_init = await hass.config_entries.subentries.async_init(
        (tent_c.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    step_details = await hass.config_entries.subentries.async_configure(
        str(new_init["flow_id"]),
        {CONF_SHARED_LUNG_ROOM_SOURCE: SHARED_LUNG_ROOM_NEW},
    )
    assert step_details.get("step_id") == "details"
    step_sb_pct = await hass.config_entries.subentries.async_configure(
        str(new_init["flow_id"]),
        {
            CONF_ROOM_NAME: "Attic Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "fan.attic_fan",
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 62.0,
                CONF_STANDBY_RELEASE_POLICY: "apply_baseline_preset",
            },
        },
    )
    assert step_sb_pct.get("step_id") == "standby_baseline"
    attic_created = await hass.config_entries.subentries.async_configure(
        str(new_init["flow_id"]),
        {CONF_STANDBY_BASELINE_FAN_PCT: 30.0},
    )
    assert attic_created.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    sub_c = next(iter(tent_c.subentries.values()))
    assert sub_c.data[CONF_STANDBY_BASELINE_FAN_PCT] == 30.0

    # Reconfigure Lung Room on Tent C with a preset-capable fan (tests preset_modes + reconfigure)
    hass.states.async_set(
        "fan.attic_preset_fan",
        "on",
        {"supported_features": 8, "preset_modes": ["eco", "low", "boost"]},
    )
    reconf_c = await hass.config_entries.subentries.async_init(
        (tent_c.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={
            "source": config_entries.SOURCE_RECONFIGURE,
            "subentry_id": sub_c.subentry_id,
        },
    )
    rec_c_sb = await hass.config_entries.subentries.async_configure(
        str(reconf_c["flow_id"]),
        {
            CONF_ROOM_NAME: "Attic Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "fan.attic_preset_fan",
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 62.0,
                CONF_STANDBY_RELEASE_POLICY: "apply_baseline_preset",
            },
        },
    )
    assert rec_c_sb.get("step_id") == "standby_baseline"
    rec_c_done = await hass.config_entries.subentries.async_configure(
        str(reconf_c["flow_id"]),
        {CONF_STANDBY_BASELINE_PRESET: "eco"},
    )
    assert rec_c_done.get("reason") == "reconfigure_successful"
    await hass.async_block_till_done()
    assert sub_c.data[CONF_STANDBY_BASELINE_PRESET] == "eco"
    assert CONF_STANDBY_BASELINE_FAN_PCT not in sub_c.data

    # Reconfigure Lung Room on Tent A (with validation check + direct release_only completion)
    reconf = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={
            "source": config_entries.SOURCE_RECONFIGURE,
            "subentry_id": sub_a.subentry_id,
        },
    )
    bad_rec = await hass.config_entries.subentries.async_configure(
        str(reconf["flow_id"]),
        {
            CONF_ROOM_NAME: "",
            CONF_ROOM_TEMP_SENSORS: [],
            CONF_ROOM_HUMIDITY_SENSORS: [],
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 60.0,
                CONF_MIN_ROOM_TEMP_C: 24.0,
                CONF_MAX_ROOM_TEMP_C: 20.0,
                CONF_MIN_ROOM_VENTILATION_PCT: 80.0,
                CONF_MAX_ROOM_VENTILATION_PCT: 50.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    bad_rec_errors = bad_rec.get("errors")
    assert bad_rec_errors is not None
    assert bad_rec_errors["base"] == "invalid_range"

    ok_rec = await hass.config_entries.subentries.async_configure(
        str(reconf["flow_id"]),
        {
            CONF_ROOM_NAME: "Basement Lung Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "select.meltem_basement",
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 58.0,
                CONF_MIN_ROOM_TEMP_C: 20.0,
                CONF_MAX_ROOM_TEMP_C: 22.0,
                CONF_MIN_ROOM_VENTILATION_PCT: 15.0,
                CONF_MAX_ROOM_VENTILATION_PCT: 65.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    assert ok_rec.get("type") is FlowResultType.ABORT
    assert ok_rec.get("reason") == "reconfigure_successful"
    await hass.async_block_till_done()
    # Shared Lung Room sibling Tent B automatically synced to max_room_rh_pct + comfort + KWL!
    synced_sub_b = next(iter(tent_b.subentries.values()))
    assert synced_sub_b.data[CONF_MAX_ROOM_RH_PCT] == 58.0
    assert synced_sub_b.data[CONF_MIN_ROOM_TEMP_C] == 20.0
    assert synced_sub_b.data[CONF_MAX_ROOM_TEMP_C] == 22.0
    assert synced_sub_b.data[CONF_MIN_ROOM_VENTILATION_PCT] == 15.0
    assert synced_sub_b.data[CONF_MAX_ROOM_VENTILATION_PCT] == 65.0

    # Live CONFIG Lung-Room number entities update in-place & sync across shared siblings!
    await hass.services.async_call(
        "number",
        "set_value",
        {
            "entity_id": "number.basement_lung_room_maximum_room_ventilation_speed",
            "value": 10.0,
        },
        blocking=True,
    )
    await hass.services.async_call(
        "number",
        "set_value",
        {
            "entity_id": "number.basement_lung_room_minimum_room_ventilation_speed",
            "value": 30.0,
        },
        blocking=True,
    )
    await hass.services.async_call(
        "number",
        "set_value",
        {
            "entity_id": "number.basement_lung_room_minimum_room_comfort_temperature",
            "value": 23.0,
        },
        blocking=True,
    )
    await hass.services.async_call(
        "number",
        "set_value",
        {
            "entity_id": "number.basement_lung_room_maximum_room_comfort_temperature",
            "value": 22.0,
        },
        blocking=True,
    )
    await hass.async_block_till_done()
    synced_sub_b2 = next(iter(tent_b.subentries.values()))
    assert synced_sub_b2.data[CONF_MIN_ROOM_VENTILATION_PCT] == 30.0
    assert synced_sub_b2.data[CONF_MAX_ROOM_VENTILATION_PCT] == 30.0
    assert synced_sub_b2.data[CONF_MIN_ROOM_TEMP_C] == 21.5
    assert synced_sub_b2.data[CONF_MAX_ROOM_TEMP_C] == 22.0

    # Shared Lung Room is deduplicated across Tent A & Tent B (2 distinct rooms -> 6 balanced sections, not 9)
    from custom_components.kraut_control.frontend import build_dashboard_config

    shared_dash = build_dashboard_config(hass)
    lr_view = next(v for v in shared_dash["views"] if v["path"] == "lung-rooms")
    assert lr_view["title"] == "Lung Rooms"
    assert len(lr_view["sections"]) == 6
    tents_md = next(
        c["content"] for c in lr_view["sections"][0]["cards"] if c.get("type") == "markdown"
    )
    assert "Veg Tent" in tents_md and "Flower Tent" in tents_md
    # Shared Lung Room Activity card (inline in Col 1) + both tents' Journal subview Activity cards
    shared_lr_logbook = next(
        c for c in lr_view["sections"][0]["cards"] if c.get("type") == "logbook"
    )
    assert len(shared_lr_logbook["entities"]) == 2
    veg_journal = next(v for v in shared_dash["views"] if v["path"] == "veg_tent-journal")
    flower_journal = next(v for v in shared_dash["views"] if v["path"] == "flower_tent-journal")
    veg_lb = next(
        c for s in veg_journal["sections"] for c in s["cards"] if c.get("type") == "logbook"
    )
    flower_lb = next(
        c for s in flower_journal["sections"] for c in s["cards"] if c.get("type") == "logbook"
    )
    assert set(shared_lr_logbook["entities"]) <= set(veg_lb["entities"])
    assert set(shared_lr_logbook["entities"]) <= set(flower_lb["entities"])


async def test_irrigation_recipe_and_curing_subentries(hass: HomeAssistant) -> None:
    """Verify validation, creation, and reconfiguration of Irrigation, Recipes, and Jars."""
    tent = await _create_growbox_entry(hass, "Full Modular Tent")

    # 1) Irrigation Zone: test safety-cap & moisture-sensor validation, then create & reconfigure
    irr_init = await hass.config_entries.subentries.async_init(
        (tent.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    irr_bad = await hass.config_entries.subentries.async_configure(
        str(irr_init["flow_id"]),
        {
            CONF_ZONE_NAME: " ",
            CONF_IRRIGATION_ACTUATOR: "valve.pot1",
            CONF_SUBSTRATE_TYPE: "coco_rockwool",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
            SECTION_IRRIGATION_SCHEDULE: {
                CONF_INTERVAL_HOURS: 24,
                CONF_PULSE_SECONDS: 40,
                CONF_MAX_PULSE_WATCHDOG_SECONDS: 20,
                CONF_DAILY_MAX_SECONDS: 30,
            },
        },
    )
    assert irr_bad.get("errors") == {
        CONF_ZONE_NAME: "invalid_name",
        CONF_SOIL_MOISTURE_SENSOR: "moisture_sensor_required",
        "base": "watchdog_below_pulse",
    }
    irr_bad_daily = await hass.config_entries.subentries.async_configure(
        str(irr_init["flow_id"]),
        {
            CONF_ZONE_NAME: "Pot 1",
            CONF_IRRIGATION_ACTUATOR: "valve.pot1",
            CONF_SUBSTRATE_TYPE: "coco_rockwool",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
            CONF_SOIL_MOISTURE_SENSOR: "sensor.pot1_vwc",
            SECTION_IRRIGATION_SCHEDULE: {
                CONF_INTERVAL_HOURS: 24,
                CONF_PULSE_SECONDS: 40,
                CONF_MAX_PULSE_WATCHDOG_SECONDS: 60,
                CONF_DAILY_MAX_SECONDS: 30,
            },
        },
    )
    assert irr_bad_daily.get("errors") == {"base": "daily_cap_below_pulse"}

    irr_ok = await hass.config_entries.subentries.async_configure(
        str(irr_init["flow_id"]),
        {
            CONF_ZONE_NAME: "Pot 1",
            CONF_IRRIGATION_ACTUATOR: "valve.pot1",
            CONF_SUBSTRATE_TYPE: "coco_rockwool",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
            CONF_SOIL_MOISTURE_SENSOR: "sensor.pot1_vwc",
            SECTION_IRRIGATION_SCHEDULE: {
                CONF_INTERVAL_HOURS: 24,
                CONF_PULSE_SECONDS: 15,
                CONF_MAX_PULSE_WATCHDOG_SECONDS: 45,
                CONF_DAILY_MAX_SECONDS: 180,
            },
        },
    )
    assert irr_ok.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    irr_sub = next(
        s for s in tent.subentries.values() if s.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE
    )
    assert SECTION_IRRIGATION_SCHEDULE not in irr_sub.data
    assert SECTION_IRRIGATION_SENSORS not in irr_sub.data

    irr_rec = await hass.config_entries.subentries.async_init(
        (tent.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={
            "source": config_entries.SOURCE_RECONFIGURE,
            "subentry_id": irr_sub.subentry_id,
        },
    )
    irr_rec_done = await hass.config_entries.subentries.async_configure(
        str(irr_rec["flow_id"]),
        {
            CONF_ZONE_NAME: "Pot 1 Updated",
            CONF_IRRIGATION_ACTUATOR: "valve.pot1",
            CONF_SUBSTRATE_TYPE: "living_soil",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
            SECTION_IRRIGATION_SCHEDULE: {
                CONF_INTERVAL_HOURS: 48,
                CONF_PULSE_SECONDS: 20,
                CONF_MAX_PULSE_WATCHDOG_SECONDS: 60,
                CONF_DAILY_MAX_SECONDS: 120,
            },
        },
    )
    assert irr_rec_done.get("reason") == "reconfigure_successful"
    assert SECTION_IRRIGATION_SCHEDULE not in irr_sub.data
    assert SECTION_IRRIGATION_SENSORS not in irr_sub.data

    # 2) Custom Phase Recipe: test min > max validation, create, and reconfigure
    rec_init = await hass.config_entries.subentries.async_init(
        (tent.entry_id, SUBENTRY_TYPE_PHASE_RECIPE),
        context={"source": config_entries.SOURCE_USER},
    )
    rec_bad = await hass.config_entries.subentries.async_configure(
        str(rec_init["flow_id"]),
        {
            CONF_RECIPE_NAME: " ",
            CONF_BASE_PHASE: "late_flower",
            CONF_PHOTOPERIOD_HOURS_ON: 12.0,
            SECTION_RECIPE_TEMPERATURES: {
                CONF_DAY_TEMP_LOW_C: 25.0,
                CONF_DAY_TEMP_HIGH_C: 22.0,
                CONF_NIGHT_TEMP_LOW_C: 21.0,
                CONF_NIGHT_TEMP_HIGH_C: 18.0,
            },
            SECTION_RECIPE_HUMIDITY_VPD: {
                CONF_TARGET_RH_LOW_PCT: 55.0,
                CONF_TARGET_RH_HIGH_PCT: 45.0,
                CONF_TARGET_VPD_LOW_KPA: 1.6,
                CONF_TARGET_VPD_HIGH_KPA: 1.2,
            },
        },
    )
    assert rec_bad.get("errors") == {
        CONF_RECIPE_NAME: "invalid_name",
        "base": "min_above_max",
    }

    rec_ok = await hass.config_entries.subentries.async_configure(
        str(rec_init["flow_id"]),
        {
            CONF_RECIPE_NAME: "Autumn Terp Finish",
            CONF_BASE_PHASE: "late_flower",
            CONF_PHOTOPERIOD_HOURS_ON: 11.5,
            SECTION_RECIPE_TEMPERATURES: {
                CONF_DAY_TEMP_LOW_C: 21.0,
                CONF_DAY_TEMP_HIGH_C: 23.0,
                CONF_NIGHT_TEMP_LOW_C: 17.0,
                CONF_NIGHT_TEMP_HIGH_C: 19.0,
            },
            SECTION_RECIPE_HUMIDITY_VPD: {
                CONF_TARGET_RH_LOW_PCT: 42.0,
                CONF_TARGET_RH_HIGH_PCT: 47.0,
                CONF_TARGET_VPD_LOW_KPA: 1.35,
                CONF_TARGET_VPD_HIGH_KPA: 1.55,
            },
        },
    )
    assert rec_ok.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    recipe_sub = next(
        s for s in tent.subentries.values() if s.subentry_type == SUBENTRY_TYPE_PHASE_RECIPE
    )
    assert SECTION_RECIPE_TEMPERATURES not in recipe_sub.data
    assert SECTION_RECIPE_HUMIDITY_VPD not in recipe_sub.data
    rec_edit = await hass.config_entries.subentries.async_init(
        (tent.entry_id, SUBENTRY_TYPE_PHASE_RECIPE),
        context={
            "source": config_entries.SOURCE_RECONFIGURE,
            "subentry_id": recipe_sub.subentry_id,
        },
    )
    rec_edit_done = await hass.config_entries.subentries.async_configure(
        str(rec_edit["flow_id"]),
        {
            CONF_RECIPE_NAME: "Autumn Terp Finish v2",
            CONF_BASE_PHASE: recipe_sub.data[CONF_BASE_PHASE],
            CONF_PHOTOPERIOD_HOURS_ON: recipe_sub.data[CONF_PHOTOPERIOD_HOURS_ON],
            SECTION_RECIPE_TEMPERATURES: {
                CONF_DAY_TEMP_LOW_C: recipe_sub.data[CONF_DAY_TEMP_LOW_C],
                CONF_DAY_TEMP_HIGH_C: recipe_sub.data[CONF_DAY_TEMP_HIGH_C],
                CONF_NIGHT_TEMP_LOW_C: recipe_sub.data[CONF_NIGHT_TEMP_LOW_C],
                CONF_NIGHT_TEMP_HIGH_C: recipe_sub.data[CONF_NIGHT_TEMP_HIGH_C],
            },
            SECTION_RECIPE_HUMIDITY_VPD: {
                CONF_TARGET_RH_LOW_PCT: recipe_sub.data[CONF_TARGET_RH_LOW_PCT],
                CONF_TARGET_RH_HIGH_PCT: recipe_sub.data[CONF_TARGET_RH_HIGH_PCT],
                CONF_TARGET_VPD_LOW_KPA: recipe_sub.data[CONF_TARGET_VPD_LOW_KPA],
                CONF_TARGET_VPD_HIGH_KPA: recipe_sub.data[CONF_TARGET_VPD_HIGH_KPA],
            },
        },
    )
    assert rec_edit_done.get("reason") == "reconfigure_successful"
    assert SECTION_RECIPE_TEMPERATURES not in recipe_sub.data
    assert SECTION_RECIPE_HUMIDITY_VPD not in recipe_sub.data

    # 3) Curing Container: test empty name, create, and reconfigure
    jar_init = await hass.config_entries.subentries.async_init(
        (tent.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
        context={"source": config_entries.SOURCE_USER},
    )
    jar_bad = await hass.config_entries.subentries.async_configure(
        str(jar_init["flow_id"]),
        {
            CONF_CONTAINER_NAME: " ",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar1_rh",
            CONF_BURP_ALERT_RH_PCT: 64.0,
        },
    )
    assert jar_bad.get("errors") == {CONF_CONTAINER_NAME: "invalid_name"}

    jar_ok = await hass.config_entries.subentries.async_configure(
        str(jar_init["flow_id"]),
        {
            CONF_CONTAINER_NAME: "Jar #1 — Super Lemon Haze",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar1_rh",
            CONF_BURP_ALERT_RH_PCT: 63.5,
        },
    )
    assert jar_ok.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    jar_sub = next(
        s for s in tent.subentries.values() if s.subentry_type == SUBENTRY_TYPE_CURING_CONTAINER
    )
    jar_edit = await hass.config_entries.subentries.async_init(
        (tent.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
        context={
            "source": config_entries.SOURCE_RECONFIGURE,
            "subentry_id": jar_sub.subentry_id,
        },
    )
    jar_edit_bad = await hass.config_entries.subentries.async_configure(
        str(jar_edit["flow_id"]),
        {
            CONF_CONTAINER_NAME: "",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar1_rh",
            CONF_BURP_ALERT_RH_PCT: 63.5,
        },
    )
    assert jar_edit_bad.get("errors") == {CONF_CONTAINER_NAME: "invalid_name"}
    jar_edit_ok = await hass.config_entries.subentries.async_configure(
        str(jar_edit["flow_id"]),
        {
            CONF_CONTAINER_NAME: "Grove Bag #1",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar1_rh",
            CONF_BURP_ALERT_RH_PCT: 64.0,
        },
    )
    assert jar_edit_ok.get("reason") == "reconfigure_successful"

    # Reconfiguring a subentry while parent entry is unloaded uses async_update_reload_and_abort
    assert await hass.config_entries.async_unload(tent.entry_id)
    unloaded_edit = await hass.config_entries.subentries.async_init(
        (tent.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
        context={
            "source": config_entries.SOURCE_RECONFIGURE,
            "subentry_id": jar_sub.subentry_id,
        },
    )
    unloaded_done = await hass.config_entries.subentries.async_configure(
        str(unloaded_edit["flow_id"]),
        {
            CONF_CONTAINER_NAME: "Grove Bag #1 Reloaded",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar1_rh",
            CONF_BURP_ALERT_RH_PCT: 64.0,
        },
    )
    assert unloaded_done.get("reason") == "reconfigure_successful"


async def test_optional_entity_lists_cleared_without_placeholder_default(
    hass: HomeAssistant,
) -> None:
    """Verify clearing multi-entity selectors uses suggested_value (no stale placeholder default)."""
    tent = await _create_growbox_entry(hass, "Shutter Tent")

    # 1) Create a Lung Room with shading_covers and window_sensors populated
    lung_init = await hass.config_entries.subentries.async_init(
        (tent.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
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

    # 2) Reconfigure: section markers must use suggested_value, NOT default (and auto-expand)
    reconf = await hass.config_entries.subentries.async_init(
        (tent.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={
            "source": config_entries.SOURCE_RECONFIGURE,
            "subentry_id": sub.subentry_id,
        },
    )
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

    # 3) Submitting reconfigure with shutters & windows omitted clears them from subentry.data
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
    assert reconf_done.get("reason") == "reconfigure_successful"
    await hass.async_block_till_done()
    assert CONF_SHADING_COVERS not in sub.data
    assert CONF_WINDOW_SENSORS not in sub.data

    # 4) Main ConfigFlow reconfigure: clearing circulation_fans removes stale fans too
    step1 = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": config_entries.SOURCE_RECONFIGURE, "entry_id": tent.entry_id},
    )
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
    done = await hass.config_entries.flow.async_configure(
        str(step3["flow_id"]),
        {CONF_OPERATING_MODE: "autopilot"},
    )
    assert done.get("reason") == "reconfigure_successful"
    await hass.async_block_till_done()
    assert CONF_CIRCULATION_FANS not in tent.data


async def test_unloaded_options_lifecycle_and_shared_lung_room_repair_sync(
    hass: HomeAssistant,
) -> None:
    """Verify unloaded OptionsFlow run lifecycle preserves lifetime kWh & Repair syncs siblings."""
    tent_a = await _create_growbox_entry(hass, "Lifecycle Tent A")
    tent_b = await _create_growbox_entry(hass, "Lifecycle Tent B")

    # Configure shared Lung Room on A and share with B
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

    # Unload Tent A, record lifetime_energy_kwh, and run OptionsFlow start_new_run
    assert await hass.config_entries.async_unload(tent_a.entry_id)
    from custom_components.kraut_control.store import KrautControlStore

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


async def test_subentry_duplicate_names_options_ux_reconfigure_and_flower_days(
    hass: HomeAssistant,
) -> None:
    """Verify subentry duplicate errors, dynamic defaults, options UX, and lifecycle fixes."""
    from datetime import UTC, datetime, timedelta

    from custom_components.kraut_control.const import (
        CONF_CAMERA_SNAPSHOTS_PER_DAY,
        CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
    )
    from custom_components.kraut_control.engine import GrowthPhase
    from custom_components.kraut_control.run_lifecycle import (
        apply_phase_change,
        apply_set_phase_day,
    )
    from custom_components.kraut_control.store import StoredGrowboxState

    # 1) Autoflower tent exposes autoflower_hours_on in Tuning; camera rejects snapshots w/o cam
    init_af = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": config_entries.SOURCE_USER}
    )
    s2 = await hass.config_entries.flow.async_configure(
        str(init_af["flow_id"]),
        {
            CONF_NAME: "Autoflower Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "autoflower",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
        },
    )
    s3 = await hass.config_entries.flow.async_configure(str(s2["flow_id"]), {})
    await hass.config_entries.flow.async_configure(
        str(s3["flow_id"]), {CONF_OPERATING_MODE: "autopilot"}
    )
    await hass.async_block_till_done()
    af_entry = hass.config_entries.async_entries(DOMAIN)[-1]

    opt_m = await hass.config_entries.options.async_init(af_entry.entry_id)
    af_tune = await hass.config_entries.options.async_configure(
        str(opt_m["flow_id"]), {"next_step_id": "tuning"}
    )
    await hass.config_entries.options.async_configure(
        str(af_tune["flow_id"]),
        {CONF_AUTOFLOWER_HOURS_ON: 20.0},
    )
    await hass.async_block_till_done()
    assert af_entry.options[CONF_AUTOFLOWER_HOURS_ON] == 20.0

    # Tent door debounce delay saved via auxiliary_sensors
    opt_m2 = await hass.config_entries.options.async_init(af_entry.entry_id)
    aux_f = await hass.config_entries.options.async_configure(
        str(opt_m2["flow_id"]), {"next_step_id": "auxiliary_sensors"}
    )
    await hass.config_entries.options.async_configure(
        str(aux_f["flow_id"]),
        {CONF_TENT_DOOR_OPEN_DELAY_SECONDS: 25},
    )
    await hass.async_block_till_done()
    assert af_entry.options[CONF_TENT_DOOR_OPEN_DELAY_SECONDS] == 25

    # Camera snapshots > 0 without tent_camera yields form error
    opt_m3 = await hass.config_entries.options.async_init(af_entry.entry_id)
    cam_f = await hass.config_entries.options.async_configure(
        str(opt_m3["flow_id"]), {"next_step_id": "camera"}
    )
    cam_err = await hass.config_entries.options.async_configure(
        str(cam_f["flow_id"]),
        {CONF_CAMERA_SNAPSHOTS_PER_DAY: "2"},
    )
    assert cam_err.get("errors") == {CONF_CAMERA_SNAPSHOTS_PER_DAY: "camera_required_for_snapshots"}

    # 2) Subentry duplicate name detection (user + reconfigure) & dynamic default ("Zone 2", "Jar 2")
    z1_init = await hass.config_entries.subentries.async_init(
        (af_entry.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(z1_init["flow_id"]),
        {
            CONF_ZONE_NAME: "Zone 1",
            CONF_IRRIGATION_ACTUATOR: "switch.pump1",
            CONF_SUBSTRATE_TYPE: "standard_soil",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
            SECTION_IRRIGATION_SCHEDULE: {
                CONF_INTERVAL_HOURS: 24,
                CONF_PULSE_SECONDS: 15,
                CONF_MAX_PULSE_WATCHDOG_SECONDS: 45,
                CONF_DAILY_MAX_SECONDS: 180,
            },
        },
    )
    await hass.async_block_till_done()

    z2_init = await hass.config_entries.subentries.async_init(
        (af_entry.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    z2_schema = z2_init.get("data_schema")
    assert z2_schema is not None
    z2_markers = {k.schema: k for k in z2_schema.schema}
    assert z2_markers[CONF_ZONE_NAME].default() == "Zone 2"
    z2_dup = await hass.config_entries.subentries.async_configure(
        str(z2_init["flow_id"]),
        {
            CONF_ZONE_NAME: "Zone 1",
            CONF_IRRIGATION_ACTUATOR: "switch.pump2",
            CONF_SUBSTRATE_TYPE: "standard_soil",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
            SECTION_IRRIGATION_SCHEDULE: {
                CONF_INTERVAL_HOURS: 24,
                CONF_PULSE_SECONDS: 15,
                CONF_MAX_PULSE_WATCHDOG_SECONDS: 45,
                CONF_DAILY_MAX_SECONDS: 180,
            },
        },
    )
    assert z2_dup.get("errors") == {CONF_ZONE_NAME: "name_already_exists"}
    await hass.config_entries.subentries.async_configure(
        str(z2_init["flow_id"]),
        {
            CONF_ZONE_NAME: "Zone 2",
            CONF_IRRIGATION_ACTUATOR: "switch.pump2",
            CONF_SUBSTRATE_TYPE: "standard_soil",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
            SECTION_IRRIGATION_SCHEDULE: {
                CONF_INTERVAL_HOURS: 24,
                CONF_PULSE_SECONDS: 15,
                CONF_MAX_PULSE_WATCHDOG_SECONDS: 45,
                CONF_DAILY_MAX_SECONDS: 180,
            },
        },
    )
    await hass.async_block_till_done()
    zones = [
        s for s in af_entry.subentries.values() if s.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE
    ]
    z2_rec = await hass.config_entries.subentries.async_init(
        (af_entry.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_RECONFIGURE, "subentry_id": zones[1].subentry_id},
    )
    z2_rec_dup = await hass.config_entries.subentries.async_configure(
        str(z2_rec["flow_id"]),
        {
            CONF_ZONE_NAME: "Zone 1",
            CONF_IRRIGATION_ACTUATOR: zones[1].data[CONF_IRRIGATION_ACTUATOR],
            CONF_SUBSTRATE_TYPE: zones[1].data[CONF_SUBSTRATE_TYPE],
            CONF_IRRIGATION_MODE: zones[1].data[CONF_IRRIGATION_MODE],
            SECTION_IRRIGATION_SCHEDULE: {
                CONF_INTERVAL_HOURS: zones[1].data[CONF_INTERVAL_HOURS],
                CONF_PULSE_SECONDS: zones[1].data[CONF_PULSE_SECONDS],
                CONF_MAX_PULSE_WATCHDOG_SECONDS: zones[1].data[CONF_MAX_PULSE_WATCHDOG_SECONDS],
                CONF_DAILY_MAX_SECONDS: zones[1].data[CONF_DAILY_MAX_SECONDS],
            },
        },
    )
    assert z2_rec_dup.get("errors") == {CONF_ZONE_NAME: "name_already_exists"}

    # Phase recipe & curing container duplicate checks + cross-type name reuse allowed cleanly!
    r1 = await hass.config_entries.subentries.async_init(
        (af_entry.entry_id, SUBENTRY_TYPE_PHASE_RECIPE),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(r1["flow_id"]),
        {
            CONF_RECIPE_NAME: "Zone 1",
            CONF_BASE_PHASE: "early_flower",
            CONF_PHOTOPERIOD_HOURS_ON: 12.0,
            SECTION_RECIPE_TEMPERATURES: {
                CONF_DAY_TEMP_LOW_C: 23.0,
                CONF_DAY_TEMP_HIGH_C: 25.0,
                CONF_NIGHT_TEMP_LOW_C: 19.0,
                CONF_NIGHT_TEMP_HIGH_C: 21.0,
            },
            SECTION_RECIPE_HUMIDITY_VPD: {
                CONF_TARGET_RH_LOW_PCT: 48.0,
                CONF_TARGET_RH_HIGH_PCT: 54.0,
                CONF_TARGET_VPD_LOW_KPA: 1.1,
                CONF_TARGET_VPD_HIGH_KPA: 1.4,
            },
        },
    )
    await hass.async_block_till_done()
    r2 = await hass.config_entries.subentries.async_init(
        (af_entry.entry_id, SUBENTRY_TYPE_PHASE_RECIPE),
        context={"source": config_entries.SOURCE_USER},
    )
    r2_dup = await hass.config_entries.subentries.async_configure(
        str(r2["flow_id"]),
        {
            CONF_RECIPE_NAME: "Zone 1",
            CONF_BASE_PHASE: "early_flower",
            CONF_PHOTOPERIOD_HOURS_ON: 12.0,
            SECTION_RECIPE_TEMPERATURES: {
                CONF_DAY_TEMP_LOW_C: 23.0,
                CONF_DAY_TEMP_HIGH_C: 25.0,
                CONF_NIGHT_TEMP_LOW_C: 19.0,
                CONF_NIGHT_TEMP_HIGH_C: 21.0,
            },
            SECTION_RECIPE_HUMIDITY_VPD: {
                CONF_TARGET_RH_LOW_PCT: 48.0,
                CONF_TARGET_RH_HIGH_PCT: 54.0,
                CONF_TARGET_VPD_LOW_KPA: 1.1,
                CONF_TARGET_VPD_HIGH_KPA: 1.4,
            },
        },
    )
    assert r2_dup.get("errors") == {CONF_RECIPE_NAME: "name_already_exists"}
    await hass.config_entries.subentries.async_configure(
        str(r2["flow_id"]),
        {
            CONF_RECIPE_NAME: "Recipe 2",
            CONF_BASE_PHASE: "early_flower",
            CONF_PHOTOPERIOD_HOURS_ON: 12.0,
            SECTION_RECIPE_TEMPERATURES: {
                CONF_DAY_TEMP_LOW_C: 23.0,
                CONF_DAY_TEMP_HIGH_C: 25.0,
                CONF_NIGHT_TEMP_LOW_C: 19.0,
                CONF_NIGHT_TEMP_HIGH_C: 21.0,
            },
            SECTION_RECIPE_HUMIDITY_VPD: {
                CONF_TARGET_RH_LOW_PCT: 48.0,
                CONF_TARGET_RH_HIGH_PCT: 54.0,
                CONF_TARGET_VPD_LOW_KPA: 1.1,
                CONF_TARGET_VPD_HIGH_KPA: 1.4,
            },
        },
    )
    await hass.async_block_till_done()
    recipes = [
        s for s in af_entry.subentries.values() if s.subentry_type == SUBENTRY_TYPE_PHASE_RECIPE
    ]
    r2_rec = await hass.config_entries.subentries.async_init(
        (af_entry.entry_id, SUBENTRY_TYPE_PHASE_RECIPE),
        context={
            "source": config_entries.SOURCE_RECONFIGURE,
            "subentry_id": recipes[1].subentry_id,
        },
    )
    r2_rec_dup = await hass.config_entries.subentries.async_configure(
        str(r2_rec["flow_id"]),
        {
            CONF_RECIPE_NAME: "Zone 1",
            CONF_BASE_PHASE: recipes[1].data[CONF_BASE_PHASE],
            CONF_PHOTOPERIOD_HOURS_ON: recipes[1].data[CONF_PHOTOPERIOD_HOURS_ON],
            SECTION_RECIPE_TEMPERATURES: {
                CONF_DAY_TEMP_LOW_C: recipes[1].data[CONF_DAY_TEMP_LOW_C],
                CONF_DAY_TEMP_HIGH_C: recipes[1].data[CONF_DAY_TEMP_HIGH_C],
                CONF_NIGHT_TEMP_LOW_C: recipes[1].data[CONF_NIGHT_TEMP_LOW_C],
                CONF_NIGHT_TEMP_HIGH_C: recipes[1].data[CONF_NIGHT_TEMP_HIGH_C],
            },
            SECTION_RECIPE_HUMIDITY_VPD: {
                CONF_TARGET_RH_LOW_PCT: recipes[1].data[CONF_TARGET_RH_LOW_PCT],
                CONF_TARGET_RH_HIGH_PCT: recipes[1].data[CONF_TARGET_RH_HIGH_PCT],
                CONF_TARGET_VPD_LOW_KPA: recipes[1].data[CONF_TARGET_VPD_LOW_KPA],
                CONF_TARGET_VPD_HIGH_KPA: recipes[1].data[CONF_TARGET_VPD_HIGH_KPA],
            },
        },
    )
    assert r2_rec_dup.get("errors") == {CONF_RECIPE_NAME: "name_already_exists"}

    j1 = await hass.config_entries.subentries.async_init(
        (af_entry.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(j1["flow_id"]),
        {
            CONF_CONTAINER_NAME: "Jar 1",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar1",
            CONF_BURP_ALERT_RH_PCT: 64.0,
        },
    )
    await hass.async_block_till_done()
    j2 = await hass.config_entries.subentries.async_init(
        (af_entry.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
        context={"source": config_entries.SOURCE_USER},
    )
    j2_schema = j2.get("data_schema")
    assert j2_schema is not None
    assert {k.schema: k for k in j2_schema.schema}[CONF_CONTAINER_NAME].default() == "Jar 2"
    j2_dup = await hass.config_entries.subentries.async_configure(
        str(j2["flow_id"]),
        {
            CONF_CONTAINER_NAME: "Jar 1",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar2",
            CONF_BURP_ALERT_RH_PCT: 64.0,
        },
    )
    assert j2_dup.get("errors") == {CONF_CONTAINER_NAME: "name_already_exists"}
    await hass.config_entries.subentries.async_configure(
        str(j2["flow_id"]),
        {
            CONF_CONTAINER_NAME: "Jar 2",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar2",
            CONF_BURP_ALERT_RH_PCT: 64.0,
        },
    )
    await hass.async_block_till_done()
    jars = [
        s for s in af_entry.subentries.values() if s.subentry_type == SUBENTRY_TYPE_CURING_CONTAINER
    ]
    j2_rec = await hass.config_entries.subentries.async_init(
        (af_entry.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
        context={"source": config_entries.SOURCE_RECONFIGURE, "subentry_id": jars[1].subentry_id},
    )
    j2_rec_dup = await hass.config_entries.subentries.async_configure(
        str(j2_rec["flow_id"]),
        {
            CONF_CONTAINER_NAME: "Jar 1",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar2",
            CONF_BURP_ALERT_RH_PCT: 64.0,
        },
    )
    assert j2_rec_dup.get("errors") == {CONF_CONTAINER_NAME: "name_already_exists"}

    # 3) Reconfigure reverting phase back to original entry.data refreshes live coordinator
    coord = af_entry.runtime_data.coordinator
    await coord.async_select_phase_option("late_flower")
    assert coord.stored_state.active_phase is GrowthPhase.LATE_FLOWER
    rc1 = await hass.config_entries.flow.async_init(
        DOMAIN,
        context={"source": config_entries.SOURCE_RECONFIGURE, "entry_id": af_entry.entry_id},
    )
    rc2 = await hass.config_entries.flow.async_configure(
        str(rc1["flow_id"]),
        {
            CONF_NAME: "Autoflower Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
            CONF_GENETICS_TYPE: "autoflower",
            CONF_INITIAL_PHASE: "early_veg",
            CONF_PHASE_DAY: 1,
        },
    )
    rc3 = await hass.config_entries.flow.async_configure(str(rc2["flow_id"]), {})
    await hass.config_entries.flow.async_configure(
        str(rc3["flow_id"]), {CONF_OPERATING_MODE: "autopilot"}
    )
    await hass.async_block_till_done()
    assert coord.data.snapshot.targets.phase is GrowthPhase.EARLY_VEG

    # 4) Flower-day bounce does NOT double-count +1 day, and set_phase_day keeps run_start <= flower_start
    now = datetime(2026, 6, 15, 12, 0, tzinfo=UTC)
    st = StoredGrowboxState(active_phase=GrowthPhase.EARLY_FLOWER)
    st.flower_started_at = now - timedelta(days=20, hours=4)
    st.counters = st.counters.__class__(
        run_started_at=now - timedelta(days=30),
        phase_started_at=now - timedelta(days=10),
    )
    apply_phase_change(st, now=now, next_phase=GrowthPhase.EARLY_VEG)
    assert st.completed_flower_days == 20
    apply_phase_change(st, now=now + timedelta(seconds=10), next_phase=GrowthPhase.EARLY_FLOWER)
    assert st.completed_flower_days == 20
    assert st.flower_started_at == now + timedelta(seconds=10)

    # Shifting phase_day earlier than run_started_at clamps run_started_at <= flower_started_at
    st2 = StoredGrowboxState(active_phase=GrowthPhase.LATE_FLOWER)
    st2.flower_started_at = now - timedelta(days=25)
    st2.counters = st2.counters.__class__(
        run_started_at=now - timedelta(days=28),
        phase_started_at=now - timedelta(days=5),
    )
    apply_set_phase_day(st2, now=now, phase_day=15)
    assert st2.flower_started_at is not None
    assert st2.counters.run_started_at is not None
    assert st2.counters.run_started_at <= st2.flower_started_at


async def test_lung_room_subentry_quiet_hours_section_flattens_and_reconfigures(
    hass: HomeAssistant,
) -> None:
    """Verify collapsible Lung-Room quiet hours section flattens into subentry.data cleanly."""
    from pytest_homeassistant.common import MockConfigEntry

    from custom_components.kraut_control.const import (
        CONF_LUNG_ROOM_QUIET_HOURS_ENABLED,
        CONF_LUNG_ROOM_QUIET_HOURS_END,
        CONF_LUNG_ROOM_QUIET_HOURS_START,
        CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
        CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES,
        CONFIG_ENTRY_MINOR_VERSION,
        CONFIG_ENTRY_VERSION,
        SECTION_LUNG_ROOM_QUIET_HOURS,
    )

    entry = MockConfigEntry(
        domain=DOMAIN,
        version=CONFIG_ENTRY_VERSION,
        minor_version=CONFIG_ENTRY_MINOR_VERSION,
        title="Bedroom Tent",
        data={
            CONF_NAME: "Bedroom Tent",
            CONF_TEMP_SENSORS: ["sensor.t1"],
            CONF_HUMIDITY_SENSORS: ["sensor.h1"],
        },
    )
    entry.add_to_hass(hass)

    res = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    assert res.get("type") is FlowResultType.FORM
    assert res.get("step_id") == "details"

    created = await hass.config_entries.subentries.async_configure(
        res["flow_id"],
        {
            CONF_ROOM_NAME: "Bedroom",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "select.meltem_mode",
            },
            SECTION_LUNG_ROOM_QUIET_HOURS: {
                CONF_LUNG_ROOM_QUIET_HOURS_ENABLED: True,
                CONF_LUNG_ROOM_QUIET_HOURS_START: "22:30:00",
                CONF_LUNG_ROOM_QUIET_HOURS_END: "06:30:00",
                CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT: 25.0,
                CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES: True,
            },
        },
    )
    assert created.get("type") is FlowResultType.CREATE_ENTRY
    sub = next(iter(entry.subentries.values()))
    assert SECTION_LUNG_ROOM_VENTILATION not in sub.data
    assert SECTION_LUNG_ROOM_APPLIANCES not in sub.data
    assert SECTION_LUNG_ROOM_LIMITS not in sub.data
    assert SECTION_LUNG_ROOM_QUIET_HOURS not in sub.data
    assert sub.data[CONF_ROOM_VENTILATION_ENTITY] == "select.meltem_mode"
    assert sub.data[CONF_LUNG_ROOM_QUIET_HOURS_ENABLED] is True
    assert sub.data[CONF_LUNG_ROOM_QUIET_HOURS_START] == "22:30:00"
    assert sub.data[CONF_LUNG_ROOM_QUIET_HOURS_END] == "06:30:00"
    assert sub.data[CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT] == 25.0
    assert sub.data[CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES] is True

    # Reconfigure preserves flat storage and updates quiet hours cleanly
    reconf = await hass.config_entries.subentries.async_init(
        (entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_RECONFIGURE, "subentry_id": sub.subentry_id},
    )
    assert reconf.get("type") is FlowResultType.FORM
    updated = await hass.config_entries.subentries.async_configure(
        reconf["flow_id"],
        {
            CONF_ROOM_NAME: "Bedroom",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "select.meltem_mode",
            },
            SECTION_LUNG_ROOM_QUIET_HOURS: {
                CONF_LUNG_ROOM_QUIET_HOURS_ENABLED: False,
                CONF_LUNG_ROOM_QUIET_HOURS_START: "23:00:00",
                CONF_LUNG_ROOM_QUIET_HOURS_END: "07:00:00",
                CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT: 20.0,
                CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES: False,
            },
        },
    )
    assert updated.get("type") is FlowResultType.ABORT
    refreshed = entry.subentries[sub.subentry_id]
    assert refreshed.data[CONF_LUNG_ROOM_QUIET_HOURS_ENABLED] is False
    assert refreshed.data[CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT] == 20.0


def test_subentry_sections_collapse_defaults_and_flat_storage() -> None:
    """Verify collapse defaults and legacy flat-data expansion for all 3 grouped subentry forms."""
    from custom_components.kraut_control.const import (
        CONF_EC_SENSOR,
        CONF_TARGET_LIGHT_INTENSITY_PCT,
        SECTION_LUNG_ROOM_QUIET_HOURS,
    )
    from custom_components.kraut_control.flow_helpers import (
        build_irrigation_zone_schema,
        build_lung_room_schema,
        build_phase_recipe_schema,
    )

    # 1) Lung Room: defaults collapse all 4 sections; flat legacy data expands matching sections
    lr_default = {k.schema: v for k, v in build_lung_room_schema({}).schema.items()}
    assert list(lr_default) == [
        CONF_ROOM_NAME,
        CONF_ROOM_TEMP_SENSORS,
        CONF_ROOM_HUMIDITY_SENSORS,
        SECTION_LUNG_ROOM_VENTILATION,
        SECTION_LUNG_ROOM_APPLIANCES,
        SECTION_LUNG_ROOM_LIMITS,
        SECTION_LUNG_ROOM_QUIET_HOURS,
    ]
    for sec_key in (
        SECTION_LUNG_ROOM_VENTILATION,
        SECTION_LUNG_ROOM_APPLIANCES,
        SECTION_LUNG_ROOM_LIMITS,
        SECTION_LUNG_ROOM_QUIET_HOURS,
    ):
        assert lr_default[sec_key].options["collapsed"] is True

    lr_custom = {
        k.schema: v
        for k, v in build_lung_room_schema(
            {
                CONF_ROOM_VENTILATION_ENTITY: "select.meltem",
                CONF_MAX_ROOM_RH_PCT: 58.0,
            }
        ).schema.items()
    }
    assert lr_custom[SECTION_LUNG_ROOM_VENTILATION].options["collapsed"] is False
    assert lr_custom[SECTION_LUNG_ROOM_APPLIANCES].options["collapsed"] is True
    assert lr_custom[SECTION_LUNG_ROOM_LIMITS].options["collapsed"] is False
    assert lr_custom[SECTION_LUNG_ROOM_QUIET_HOURS].options["collapsed"] is True

    # 2) Irrigation Zone: defaults collapse both sections; custom schedule / sensors expand them
    irr_default = {k.schema: v for k, v in build_irrigation_zone_schema({}).schema.items()}
    assert list(irr_default) == [
        CONF_ZONE_NAME,
        CONF_IRRIGATION_ACTUATOR,
        CONF_SUBSTRATE_TYPE,
        CONF_IRRIGATION_MODE,
        CONF_SOIL_MOISTURE_SENSOR,
        SECTION_IRRIGATION_SCHEDULE,
        SECTION_IRRIGATION_SENSORS,
    ]
    assert irr_default[SECTION_IRRIGATION_SCHEDULE].options["collapsed"] is True
    assert irr_default[SECTION_IRRIGATION_SENSORS].options["collapsed"] is True

    irr_custom = {
        k.schema: v
        for k, v in build_irrigation_zone_schema(
            {CONF_PULSE_SECONDS: 25, CONF_EC_SENSOR: "sensor.ec"}
        ).schema.items()
    }
    assert irr_custom[SECTION_IRRIGATION_SCHEDULE].options["collapsed"] is False
    assert irr_custom[SECTION_IRRIGATION_SENSORS].options["collapsed"] is False

    # 3) Phase Recipe: 4 core fields on top + 2 always-open visual sections
    rec_default = {k.schema: v for k, v in build_phase_recipe_schema({}).schema.items()}
    assert list(rec_default) == [
        CONF_RECIPE_NAME,
        CONF_BASE_PHASE,
        CONF_PHOTOPERIOD_HOURS_ON,
        CONF_TARGET_LIGHT_INTENSITY_PCT,
        SECTION_RECIPE_TEMPERATURES,
        SECTION_RECIPE_HUMIDITY_VPD,
    ]
    assert rec_default[SECTION_RECIPE_TEMPERATURES].options["collapsed"] is False
    assert rec_default[SECTION_RECIPE_HUMIDITY_VPD].options["collapsed"] is False
