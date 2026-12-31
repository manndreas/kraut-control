"""Tests for generated Lovelace dashboard layout, sidebar registration, and capability gating."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from types import MappingProxyType, SimpleNamespace
from typing import Any, cast
from unittest.mock import patch

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant import config_entries
from homeassistant.components import frontend as ha_frontend
from homeassistant.components.fan import FanEntityFeature
from homeassistant.components.lovelace import LovelaceData
from homeassistant.components.lovelace.const import LOVELACE_DATA, MODE_STORAGE
from homeassistant.components.lovelace.dashboard import LovelaceConfig
from homeassistant.components.lovelace.resources import ResourceYAMLCollection
from homeassistant.const import ATTR_ENTITY_ID, ATTR_OPTION
from homeassistant.core import Context, Event, HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.json import json_bytes
from homeassistant.util import dt as dt_util
from homeassistant.util.yaml import dump as yaml_dump
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.advisors.capabilities import (
    has_dimmable_grow_light,
    has_variable_circulation_fan,
)
from custom_components.kraut_control.const import (
    CARBON_FILTER_WEAR_RECOMMENDED_HOURS,
    CONF_AI_TASK_ENTITY,
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_BASE_PHASE,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_DAILY_MAX_SECONDS,
    CONF_DAY_LEAF_TEMP_OFFSET_C,
    CONF_DEVICE_BINDINGS,
    CONF_EC_SENSOR,
    CONF_INTERVAL_HOURS,
    CONF_IR_LEAF_TEMP_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_LUX_TO_PPFD_FACTOR,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_MAX_ROOM_RH_PCT,
    CONF_NIGHT_LEAF_TEMP_OFFSET_C,
    CONF_PH_SENSOR,
    CONF_POWER_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_PULSE_SECONDS,
    CONF_RECIPE_NAME,
    CONF_REGISTER_SIDEBAR_DASHBOARD,
    CONF_ROOM_DEHUMIDIFIER,
    CONF_ROOM_EXTRACT_FAN,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
    CONF_SHOW_FIELD_GUIDE,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_STANDBY_BASELINE_FAN_PCT,
    CONF_STANDBY_RELEASE_POLICY,
    CONF_SUBSTRATE_TYPE,
    CONF_TENT_CAMERAS,
    CONF_WATER_TEMP_SENSOR,
    CONF_WINDOW_SENSORS,
    CONF_ZONE_NAME,
    DOMAIN,
    IRRIGATION_MODE_INTERVAL,
    OPT_LIGHT_INTENSITY_MODE,
    SECTION_IRRIGATION_SCHEDULE,
    SECTION_LUNG_ROOM_LIMITS,
    SECTION_LUNG_ROOM_VENTILATION,
    SECTION_POWER_AND_LUX,
    SERVICE_EXPORT_DASHBOARD_CONFIG,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.coordinator import LungRoomDomainCoordinator
from custom_components.kraut_control.engine import OperatingMode
from custom_components.kraut_control.engine.models import GrowthPhase, SubstrateType
from custom_components.kraut_control.flows.options_schemas import FORM_PRIMARY_CAMERA
from custom_components.kraut_control.frontend import (
    KrautControlLovelaceDashboard,
    async_sync_sidebar_dashboard,
    build_curing_overview_response,
    build_dashboard_config,
    build_field_guide_payload,
    build_phase_tip_response,
    build_section_config,
    build_view_config,
)
from custom_components.kraut_control.frontend.const import DASHBOARD_URL_PATH
from custom_components.kraut_control.frontend.dashboard.common import (
    _ENTITY_REG_CACHE,
    _build_status_tiles,
    _button_tile_if_present,
    _external_entity_tile,
    _guarded_more_info_action,
    _meaningful_slug,
    _pick_unique_view_path,
    _resolve_dashboard_nav_path,
    _resolve_entry_for_widget,
    _resolve_entry_in_list,
    _tile_if_present,
)
from custom_components.kraut_control.frontend.dashboard.guide_context import (
    _build_field_guide_kwargs,
    _build_tent_guide_context,
    _entry_effective_targets,
    _parse_substrate,
)
from custom_components.kraut_control.frontend.dashboard.lung_rooms_view import (
    _build_lung_rooms_view,
)
from custom_components.kraut_control.frontend.dashboard.sections_climate import (
    _build_actuators_section,
    _build_fine_offsets_section,
    _has_tent_climate_sensors,
)
from custom_components.kraut_control.frontend.ws_api import _ws_handle_dashboard_config
from custom_components.kraut_control.i18n import t_section
from custom_components.kraut_control.identifiers import entity_unique_id
from custom_components.kraut_control.persistence import AiJournalMetadata, RunJournalEntry
from custom_components.kraut_control.telemetry import read_sensor_list

from ._helpers import (
    FakeWsConnection,
    as_ws_conn,
    create_tent,
    get_shared_room,
    has_shared_room,
    make_growbox_entry,
    register_recording_services,
    require_state,
)


def _make_lovelace_data() -> LovelaceData:
    """Create a typed in-memory ``LovelaceData`` container for sidebar lifecycle tests."""
    return LovelaceData(
        resource_mode=MODE_STORAGE,
        dashboards={},
        resources=ResourceYAMLCollection([]),
        yaml_dashboards={},
    )


async def test_sidebar_dashboard_lifecycle_camera_card_and_lux_conversion(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify sidebar Lovelace registration, camera card, Lux->PPFD scaling, and unregistration."""
    freezer.move_to(datetime(2026, 6, 15, 12, 0, tzinfo=dt_util.get_default_time_zone()))

    # Initialize LOVELACE_DATA in hass.data so sidebar auto-registration is exercised end-to-end
    hass.data[LOVELACE_DATA] = _make_lovelace_data()

    hass.states.async_set(
        "sensor.lux_meter",
        "30000",
        {"device_class": "illuminance", "unit_of_measurement": "lx"},
    )
    hass.states.async_set("camera.tent_live", "streaming")
    hass.states.async_set("valve.z_one", "closed", {"supported_features": 0})
    hass.states.async_set("valve.z_two", "closed", {"supported_features": 0})

    t1 = await create_tent(hass, "Cam Tent")
    t2 = await create_tent(hass, "Second Cam Tent")

    # Sidebar dashboard was registered automatically and updates on second tent!
    kc_dash = hass.data[LOVELACE_DATA].dashboards.get(DASHBOARD_URL_PATH)
    assert isinstance(kc_dash, KrautControlLovelaceDashboard)
    assert kc_dash.mode == "yaml"
    info = await kc_dash.async_get_info()
    # Overview + Global Activity + 2*(main + journal + devices + activity) + Field Guide = 11 views
    assert info["views"] == 11
    loaded_cfg = await kc_dash.async_load(False)
    assert loaded_cfg == {
        "title": "KrautControl",
        "strategy": {"type": "custom:kraut-control"},
    }
    frag = await kc_dash.async_json(False)
    assert json.loads(json_bytes(frag)) == loaded_cfg

    # Link Lux sensor + camera on Cam Tent, plus 2 irrigation zones to exercise zone subtitles
    opt_m = await hass.config_entries.options.async_init(t1.entry_id)
    assert opt_m.get("type") == FlowResultType.MENU, opt_m
    opt_aux = await hass.config_entries.options.async_configure(
        str(opt_m["flow_id"]),
        {"next_step_id": "auxiliary_sensors"},
    )
    assert opt_aux.get("type") == FlowResultType.FORM, opt_aux
    opt_aux_done = await hass.config_entries.options.async_configure(
        str(opt_aux["flow_id"]),
        {
            CONF_PPFD_SENSOR: "sensor.lux_meter",
            SECTION_POWER_AND_LUX: {
                CONF_LUX_TO_PPFD_FACTOR: 0.02,
            },
        },
    )
    assert opt_aux_done.get("type") == FlowResultType.CREATE_ENTRY, opt_aux_done
    await hass.async_block_till_done()

    opt_cam_m = await hass.config_entries.options.async_init(t1.entry_id)
    assert opt_cam_m.get("type") == FlowResultType.MENU, opt_cam_m
    opt_cam = await hass.config_entries.options.async_configure(
        str(opt_cam_m["flow_id"]),
        {"next_step_id": "camera"},
    )
    assert opt_cam.get("type") == FlowResultType.FORM, opt_cam
    opt_cam_done = await hass.config_entries.options.async_configure(
        str(opt_cam["flow_id"]),
        {
            FORM_PRIMARY_CAMERA: "camera.tent_live",
        },
    )
    assert opt_cam_done.get("type") == FlowResultType.CREATE_ENTRY, opt_cam_done
    await hass.async_block_till_done()

    for z_name, z_act in (("Zone Left", "valve.z_one"), ("Zone Right", "valve.z_two")):
        iz = await hass.config_entries.subentries.async_init(
            (t1.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
            context={"source": config_entries.SOURCE_USER},
        )
        assert iz.get("type") == FlowResultType.FORM, iz
        iz_done = await hass.config_entries.subentries.async_configure(
            str(iz["flow_id"]),
            {
                CONF_ZONE_NAME: z_name,
                CONF_IRRIGATION_ACTUATOR: z_act,
                CONF_SUBSTRATE_TYPE: "standard_soil",
                CONF_IRRIGATION_MODE: "interval",
                SECTION_IRRIGATION_SCHEDULE: {
                    CONF_INTERVAL_HOURS: 24,
                    CONF_PULSE_SECONDS: 15,
                    CONF_MAX_PULSE_WATCHDOG_SECONDS: 45,
                    CONF_DAILY_MAX_SECONDS: 120,
                },
            },
        )
        assert iz_done.get("type") == FlowResultType.CREATE_ENTRY, iz_done
    await hass.async_block_till_done()

    # 30,000 lx * 0.02 = 600.0 µmol/m²/s!
    coord1 = t1.runtime_data.coordinator
    assert coord1.data.snapshot.growbox.ppfd_umol == pytest.approx(600.0)

    # Overview renders unified overview-card with camera preview enabled; Growbox tab places
    # dedicated camera-card in Column 3 below Lighting (keeping Cockpit calm and improving mobile order)
    dash_cfg = build_dashboard_config(hass)
    overview_cards = [c for sec in dash_cfg["views"][0]["sections"][1:] for c in sec["cards"]]
    assert len(overview_cards) == 2
    assert all(c.get("type") == "custom:kraut-control-overview-card" for c in overview_cards)
    assert overview_cards[0].get("show_camera") is True
    first_section_cards = dash_cfg["views"][2]["sections"][0]["cards"]
    assert first_section_cards[0].get("type") == "heading"
    assert first_section_cards[1].get("type") == "custom:kraut-control-status-card"
    assert first_section_cards[1].get("show_telemetry") is True
    assert first_section_cards[1].get("devices_path") == "cam_tent-devices"
    assert first_section_cards[1].get("journal_path") == "cam_tent-journal"
    # Devices & Control navigation is folded into status-card footer instead of a separate 1-row nav-card.
    assert all(c.get("type") != "custom:kraut-control-nav-card" for c in first_section_cards)
    assert first_section_cards[-2].get("type") == "heading"
    assert first_section_cards[-2].get("heading") == "Run & journal"
    assert first_section_cards[-1].get("type") == "custom:kraut-control-run-card"
    assert first_section_cards[-1].get("compact") is True
    assert first_section_cards[-1].get("show_header") is False
    assert first_section_cards[-1].get("navigation_path") == "cam_tent-journal"
    inspect_tile = next(
        c
        for c in first_section_cards
        if c.get("entity") == "button.cam_tent_inspection_light_10_min"
    )
    assert inspect_tile.get("color") == "amber"
    col3_cards = dash_cfg["views"][2]["sections"][2]["cards"]
    assert col3_cards[-2].get("type") == "heading"
    assert col3_cards[-2].get("heading") == "Tent camera"
    assert col3_cards[-1].get("type") == "custom:kraut-control-camera-card"
    assert col3_cards[-1].get("show_header") is False
    assert col3_cards[-1].get("growbox") == "Cam Tent"
    assert col3_cards[-1].get("journal_path") == "cam_tent-journal"
    # Standalone section: camera emits heading + compact camera-card; section: cockpit preserves inline camera
    cam_sec = build_section_config(hass, section="camera", growbox="Cam Tent", language="en")
    assert cam_sec["cards"][0].get("type") == "heading"
    assert cam_sec["cards"][1].get("type") == "custom:kraut-control-camera-card"
    assert cam_sec["cards"][1].get("show_header") is False
    cockpit_sec = build_section_config(hass, section="cockpit", growbox="Cam Tent", language="en")
    assert cockpit_sec["cards"][-1].get("type") == "custom:kraut-control-camera-card"
    assert cockpit_sec["cards"][-1].get("show_header") is True
    assert all(c.get("type") != "custom:kraut-control-run-card" for c in cockpit_sec["cards"])

    # Coordinator live window contact open-delay wakeup scheduling: opening room window schedules
    # exact wakeup timer without immediately pausing room until 30s debounce elapses!
    hass.states.async_set("binary_sensor.cam_win", "off")
    lr_cam = await hass.config_entries.subentries.async_init(
        (t1.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    assert lr_cam.get("type") == FlowResultType.FORM, lr_cam
    lr_cam_done = await hass.config_entries.subentries.async_configure(
        str(lr_cam["flow_id"]),
        {
            CONF_ROOM_NAME: "Cam Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.t1"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.h1"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_WINDOW_SENSORS: ["binary_sensor.cam_win"],
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 62.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    assert lr_cam_done.get("type") == FlowResultType.CREATE_ENTRY, lr_cam_done
    await hass.async_block_till_done()
    hass.states.async_set("binary_sensor.cam_win", "on")
    await hass.async_block_till_done()
    assert t1.runtime_data.coordinator._unsub_pulse_timer is not None

    # Dashboard builds cleanly even if all entities for a tent are removed from EntityRegistry
    ent_reg = er.async_get(hass)
    for item in list(er.async_entries_for_config_entry(ent_reg, t2.entry_id)):
        ent_reg.async_remove(item.entity_id)
    sparse_dash = build_dashboard_config(hass, include_settings=True)
    # Overview + Global Activity + 2*(main + journal + devices + activity) + Lung Rooms + LR Activity + Guide + Settings = 14
    assert len(sparse_dash["views"]) == 14
    lung_view = next(v for v in sparse_dash["views"] if v["path"] == "lung-rooms")
    assert lung_view["title"] == "Cam Room"

    # Sidebar dashboard unregisters only once every tent disables register_sidebar_dashboard
    for entry in (t1, t2):
        hass.config_entries.async_update_entry(
            entry,
            options={**entry.options, CONF_REGISTER_SIDEBAR_DASHBOARD: False},
        )
    await hass.async_block_till_done()
    assert DASHBOARD_URL_PATH not in hass.data[LOVELACE_DATA].dashboards

    # Non-clobbering guard if user registered their own custom dashboard at kraut-control
    hass.data[LOVELACE_DATA].dashboards[DASHBOARD_URL_PATH] = cast(LovelaceConfig, object())
    hass.config_entries.async_update_entry(
        t1,
        options={**t1.options, CONF_REGISTER_SIDEBAR_DASHBOARD: True},
    )
    await hass.async_block_till_done()
    await async_sync_sidebar_dashboard(hass)
    assert not isinstance(
        hass.data[LOVELACE_DATA].dashboards[DASHBOARD_URL_PATH],
        KrautControlLovelaceDashboard,
    )

    assert await hass.config_entries.async_unload(t1.entry_id)
    assert await hass.config_entries.async_unload(t2.entry_id)


async def test_light_mode_select_validation_fallback_and_dimmability_detection(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify light intensity mode select validation, fallback, and grow-light dimmability."""
    freezer.move_to(datetime(2026, 6, 15, 12, 0, tzinfo=dt_util.get_default_time_zone()))
    hass.states.async_set(
        "sensor.lux_meter",
        "30000",
        {"device_class": "illuminance", "unit_of_measurement": "lx"},
    )
    t1 = await create_tent(hass, "Cam Tent")

    opt_m = await hass.config_entries.options.async_init(t1.entry_id)
    assert opt_m.get("type") == FlowResultType.MENU, opt_m
    opt_aux = await hass.config_entries.options.async_configure(
        str(opt_m["flow_id"]),
        {"next_step_id": "auxiliary_sensors"},
    )
    assert opt_aux.get("type") == FlowResultType.FORM, opt_aux
    opt_aux_done = await hass.config_entries.options.async_configure(
        str(opt_aux["flow_id"]),
        {
            CONF_PPFD_SENSOR: "sensor.lux_meter",
            SECTION_POWER_AND_LUX: {
                CONF_LUX_TO_PPFD_FACTOR: 0.02,
            },
        },
    )
    assert opt_aux_done.get("type") == FlowResultType.CREATE_ENTRY, opt_aux_done
    await hass.async_block_till_done()

    # Light intensity mode select: ppfd_target unlocked because CONF_PPFD_SENSOR is set!
    lm_eid = "select.cam_tent_light_intensity_mode"
    await hass.services.async_call(
        "select",
        "select_option",
        {ATTR_ENTITY_ID: lm_eid, ATTR_OPTION: "ppfd_target"},
        blocking=True,
    )
    assert require_state(hass, lm_eid).state == "ppfd_target"

    lm_entity = hass.data["entity_components"]["select"].get_entity(lm_eid)
    assert lm_entity is not None
    with pytest.raises(ServiceValidationError) as lm_err:
        await lm_entity.async_select_option("bogus_mode")
    assert lm_err.value.translation_key == "invalid_light_intensity_mode"
    assert lm_err.value.translation_placeholders == {"option": "bogus_mode", "growbox": "Cam Tent"}

    om_entity = hass.data["entity_components"]["select"].get_entity(
        "select.cam_tent_operating_mode"
    )
    assert om_entity is not None
    with pytest.raises(ServiceValidationError) as om_err:
        await om_entity.async_select_option("bogus_operating_mode")
    assert om_err.value.translation_key == "invalid_operating_mode"
    assert om_err.value.translation_placeholders == {
        "option": "bogus_operating_mode",
        "growbox": "Cam Tent",
    }

    # If ppfd_sensor is removed while stored option is ppfd_target, current_option falls back safely
    hass.config_entries.async_update_entry(
        t1,
        options={OPT_LIGHT_INTENSITY_MODE: "ppfd_target"},
    )
    await hass.async_block_till_done()
    lm_entity_reloaded = hass.data["entity_components"]["select"].get_entity(lm_eid)
    assert lm_entity_reloaded is not None
    assert lm_entity_reloaded.current_option == "manual_percent"

    def _with_light(control: str) -> dict[str, object]:
        rest = [b for b in t1.data.get("device_bindings", ()) if b.get("role") != "grow_light"]
        return {**t1.data, "device_bindings": [{"role": "grow_light", "control": control}, *rest]}

    hass.config_entries.async_update_entry(t1, data=_with_light("switch.plug"))
    await hass.async_block_till_done()
    assert has_dimmable_grow_light(t1.runtime_data.coordinator) is False

    hass.config_entries.async_update_entry(t1, data=_with_light("number.pwm"))
    await hass.async_block_till_done()
    assert has_dimmable_grow_light(t1.runtime_data.coordinator) is True

    hass.states.async_set("light.only_onoff", "on", {"supported_color_modes": ["onoff"]})
    hass.config_entries.async_update_entry(t1, data=_with_light("light.only_onoff"))
    await hass.async_block_till_done()
    assert has_dimmable_grow_light(t1.runtime_data.coordinator) is False

    assert await hass.config_entries.async_unload(t1.entry_id)


async def test_standby_fan_pct_room_holds_panel_guard_and_capability_gating(
    hass: HomeAssistant,
) -> None:
    """Verify standby_fan_pct, room holds, non-lovelace panel guard, & fan gating."""
    calls = register_recording_services(
        hass,
        {
            "fan": ("turn_on", "turn_off", "set_percentage", "set_preset_mode"),
            "switch": ("turn_on", "turn_off"),
            "number": ("set_value",),
        },
    )

    # Foreign non-lovelace panel at kraut-control must never be clobbered!
    hass.data[LOVELACE_DATA] = _make_lovelace_data()
    ha_frontend.async_register_built_in_panel(
        hass,
        "custom_panel",
        sidebar_title="Foreign Panel",
        frontend_url_path=DASHBOARD_URL_PATH,
    )

    hass.states.async_set("sensor.standby_t", "24.0")
    hass.states.async_set("sensor.standby_h", "55.0")
    hass.states.async_set("sensor.standby_rt", "21.0")
    hass.states.async_set("sensor.standby_rh", "50.0")
    hass.states.async_set("switch.standby_circ_plug", "on")
    hass.states.async_set(
        "fan.standby_hrv",
        "on",
        {
            "percentage": 50,
            "preset_modes": ["low", "high"],
            "supported_features": int(FanEntityFeature.SET_SPEED | FanEntityFeature.PRESET_MODE),
        },
    )
    hass.states.async_set("number.standby_kwl", "2", {"min": 0, "max": 4, "step": 1})

    # Tent 1: binary switch.* circulation fan only (no exhaust) -> quiet_hours created,
    # min/max_circulation_speed omitted; standby_baseline_fan_pct=40% without preset!
    t1 = make_growbox_entry(
        name="Binary Circ Tent",
        temp_sensors=("sensor.standby_t",),
        humidity_sensors=("sensor.standby_h",),
        circulation_fans=("switch.standby_circ_plug",),
        initial_phase="early_veg",
        operating_mode="autopilot",
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Shared Standby Room",
                "unique_id": "shared_standby_room",
                "data": {
                    CONF_ROOM_NAME: "Shared Standby Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.standby_rt"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.standby_rh"],
                    CONF_ROOM_VENTILATION_ENTITY: "number.standby_kwl",
                    CONF_ROOM_EXTRACT_FAN: "fan.standby_hrv",
                    CONF_STANDBY_RELEASE_POLICY: "apply_baseline_preset",
                    CONF_STANDBY_BASELINE_FAN_PCT: 40.0,
                },
            }
        ],
    )
    t1.add_to_hass(hass)
    assert await hass.config_entries.async_setup(t1.entry_id)
    await hass.async_block_till_done()

    assert DASHBOARD_URL_PATH not in hass.data[LOVELACE_DATA].dashboards
    await async_sync_sidebar_dashboard(hass)
    assert DASHBOARD_URL_PATH not in hass.data[LOVELACE_DATA].dashboards

    # Quiet hours exists for circ-only tent; speed sliders are omitted for binary switch.* fans
    assert hass.states.get("switch.binary_circ_tent_quiet_hours_schedule") is not None
    assert hass.states.get("number.binary_circ_tent_minimum_circulation_speed") is None
    assert hass.states.get("number.binary_circ_tent_maximum_circulation_speed") is None

    hass.states.async_set("fan.standby_onoff_only", "on", {"supported_features": 0})
    fake_coord = SimpleNamespace(
        hass=hass,
        entry=SimpleNamespace(
            data={
                CONF_DEVICE_BINDINGS: [{"role": "circulation_fan", "control": "number.standby_kwl"}]
            }
        ),
    )
    assert has_variable_circulation_fan(fake_coord) is True
    fake_coord.entry.data = {
        CONF_DEVICE_BINDINGS: [{"role": "circulation_fan", "control": "fan.standby_onoff_only"}]
    }
    assert has_variable_circulation_fan(fake_coord) is False
    fake_coord.entry.data = {
        CONF_DEVICE_BINDINGS: [{"role": "circulation_fan", "control": "fan.standby_hrv"}]
    }
    assert has_variable_circulation_fan(fake_coord) is True
    fake_coord.entry.data = {CONF_DEVICE_BINDINGS: []}
    assert has_variable_circulation_fan(fake_coord) is False

    # Standby honors standby_baseline_fan_pct=40% on fan.standby_hrv instead of preset "low"
    arbiter = LungRoomDomainCoordinator.async_get(hass)
    room_rt = get_shared_room(arbiter, "shared_standby_room")
    room_rt.was_standby = False
    calls.clear()
    await t1.runtime_data.coordinator.async_set_operating_mode(OperatingMode.STANDBY)
    await hass.async_block_till_done()
    assert any(
        c.domain == "fan" and c.service == "set_percentage" and c.data.get("percentage") == 40
        for c in calls
    )
    assert not any(c.service == "set_preset_mode" for c in calls)

    # Lung-room manual override surfaces on growbox manual_hold_ends_at & status attributes
    hass.states.async_set(
        "fan.standby_hrv",
        "on",
        {
            "percentage": 80,
            "preset_modes": ["low", "high"],
            "supported_features": int(FanEntityFeature.SET_SPEED | FanEntityFeature.PRESET_MODE),
        },
        context=Context(user_id="grower"),
    )
    await hass.async_block_till_done()
    await t1.runtime_data.coordinator.async_refresh()
    hold_st = hass.states.get("sensor.binary_circ_tent_manual_hold_ends")
    assert hold_st is not None and hold_st.state not in ("unknown", "unavailable")
    st = hass.states.get("sensor.binary_circ_tent_controller_status")
    assert st is not None
    assert st.attributes["manual_override_active"] is True
    assert "number.standby_kwl" in st.attributes["manual_override_actuators"]

    # Second tent joins shared room -> existing ventilation adapter instance is preserved
    orig_vent_adapter = room_rt.ventilation_adapter
    t2 = make_growbox_entry(
        name="Partner Tent",
        temp_sensors=("sensor.standby_t",),
        humidity_sensors=("sensor.standby_h",),
        initial_phase="early_veg",
        operating_mode="autopilot",
        subentries_data=[
            {
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Shared Standby Room",
                "unique_id": "shared_standby_room",
                "data": {
                    CONF_ROOM_NAME: "Shared Standby Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.standby_rt"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.standby_rh"],
                    CONF_ROOM_VENTILATION_ENTITY: "number.standby_kwl",
                    CONF_ROOM_EXTRACT_FAN: "fan.standby_hrv",
                    CONF_STANDBY_RELEASE_POLICY: "apply_baseline_preset",
                    CONF_STANDBY_BASELINE_FAN_PCT: 40.0,
                },
            }
        ],
    )
    t2.add_to_hass(hass)
    assert await hass.config_entries.async_setup(t2.entry_id)
    await hass.async_block_till_done()
    assert get_shared_room(arbiter, "shared_standby_room").ventilation_adapter is orig_vent_adapter

    # Shared room stays registered until the last participating tent unloads
    assert await hass.config_entries.async_unload(t1.entry_id)
    assert has_shared_room(arbiter, "shared_standby_room")
    assert await hass.config_entries.async_unload(t2.entry_id)
    assert not has_shared_room(arbiter, "shared_standby_room")


async def test_dashboard_tabs_and_short_card_names(hass: HomeAssistant) -> None:
    """Verify views show icon+title and cards omit the growbox prefix."""
    t1 = await create_tent(hass, "Growbox Andi")
    t2 = await create_tent(hass, "Drying Tent")

    # Add two curing containers to verify subtitle headings when >1 jar exists
    for idx, jar_name in enumerate(("Jar Alpha", "Jar Beta"), start=1):
        hass.states.async_set(f"sensor.jar_{idx}_rh", "61.0")
        sub = await hass.config_entries.subentries.async_init(
            (t1.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
            context={"source": "user"},
        )
        assert sub.get("type") == FlowResultType.FORM, sub
        res = await hass.config_entries.subentries.async_configure(
            sub["flow_id"],
            {
                CONF_CONTAINER_NAME: jar_name,
                CONF_CONTAINER_HUMIDITY_SENSOR: f"sensor.jar_{idx}_rh",
                CONF_BURP_ALERT_RH_PCT: 62.0,
            },
        )
        assert res.get("type") == FlowResultType.CREATE_ENTRY, res
    await hass.async_block_till_done()

    # Customize one entity's name in the registry to verify user overrides win
    ent_reg = er.async_get(hass)
    ent_reg.async_update_entity("select.growbox_andi_operating_mode", name="Custom Mode")

    dash = build_dashboard_config(hass, include_settings=True)
    # Overview + Global Activity + 2*(main + journal + devices + activity) + Field Guide + Settings = 12 views
    assert len(dash["views"]) == 12
    assert dash["views"][-1]["path"] == "settings"
    assert dash["views"][-1]["icon"] == "mdi:cog-outline"
    assert (
        dash["views"][-1]["sections"][0]["cards"][0]["type"] == "custom:kraut-control-settings-card"
    )
    for view in dash["views"]:
        assert view.get("icon")
        assert view.get("title")
        if not view.get("subview"):
            expected_titled = view.get("path") != "settings"
            assert view.get("show_icon_and_title") is expected_titled

    tent_view = dash["views"][2]
    devices_subview = dash["views"][4]
    all_cards = [card for sec in tent_view["sections"] for card in sec["cards"]]
    by_entity = {
        (c.get("type"), c.get("entity")): c for c in all_cards if isinstance(c.get("entity"), str)
    }

    # Main tent Cockpit heading omits redundant growbox name prefix
    assert tent_view["sections"][0]["cards"][0]["heading"] == "Cockpit"
    # No duplicate Temp/RH/VPD tiles in Cockpit (kept in Multi-Tent Overview & Canopy)
    cockpit_entities = {c.get("entity") for c in tent_view["sections"][0]["cards"]}
    assert "sensor.growbox_andi_canopy_temperature" not in cockpit_entities
    assert "sensor.growbox_andi_canopy_humidity" not in cockpit_entities
    assert "sensor.growbox_andi_leaf_vpd" not in cockpit_entities

    status_card = by_entity[
        ("custom:kraut-control-status-card", "sensor.growbox_andi_controller_status")
    ]
    assert status_card["resume_entity"] == "button.growbox_andi_resume_autopilot"
    st_obj = hass.states.get("sensor.growbox_andi_controller_status")
    assert st_obj is not None
    assert isinstance(st_obj.attributes.get("status_reason"), str)
    assert st_obj.attributes["status_reason"] != ""
    assert by_entity[("tile", "select.growbox_andi_operating_mode")]["name"] == "Custom Mode"
    # Climate history chart integrates the horizontal target Bullet-Gauge directly, omitting
    # both the separate semicircular Leaf VPD gauge and unnamed standard sensor sparklines
    canopy_cards = tent_view["sections"][1]["cards"]
    assert all(c.get("type") != "gauge" for c in canopy_cards)
    assert all(c.get("type") != "sensor" for c in canopy_cards)
    chart_cards = [
        c for c in canopy_cards if c.get("type") == "custom:kraut-control-climate-chart-card"
    ]
    assert len(chart_cards) == 1
    assert chart_cards[0]["growbox"] == "Growbox Andi"
    assert chart_cards[0]["show_header"] is False

    # Fine Offsets live in Settings Hub (and opt-in `section: offsets`); Devices & Control focuses
    # strictly on Regulated Devices & Climate Sensors without duplicating CONFIG tiles
    assert ("tile", "climate.growbox_andi_climate") not in by_entity
    devices_cards = [card for sec in devices_subview["sections"] for card in sec["cards"]]
    assert all(c.get("entity") != "climate.growbox_andi_climate" for c in devices_cards)
    assert any(c.get("type") == "custom:kraut-control-actuators-card" for c in devices_cards)
    offsets_sec = build_section_config(
        hass, section="offsets", growbox="Growbox Andi", language="en"
    )
    climate_card = next(
        c for c in offsets_sec["cards"] if c.get("entity") == "climate.growbox_andi_climate"
    )
    assert climate_card["name"] == "Temporary phase offset"
    assert climate_card["features"] == [{"type": "target-temperature"}]

    # Explicit language override yields German labels regardless of hass.config.language
    dash_de_override = build_dashboard_config(hass, language="de", include_settings=True)
    assert dash_de_override["views"][0]["title"] == "Alle Growboxen"
    assert dash_de_override["views"][-2]["title"] == "Kraut-Guide"
    assert dash_de_override["views"][-1]["title"] == "Einstellungen"

    # Multi-tent overview renders full-width header + one unified custom:kraut-control-overview-card per tent
    assert dash["views"][0]["max_columns"] == 2
    assert dash["views"][0]["sections"][0]["column_span"] == 2
    assert dash["views"][0]["sections"][0]["cards"][0]["type"] == "heading"
    overview_cards = [c for sec in dash["views"][0]["sections"][1:] for c in sec["cards"]]
    assert len(overview_cards) == 2
    assert all(c.get("type") == "custom:kraut-control-overview-card" for c in overview_cards)
    assert overview_cards[0]["growbox"] == "Growbox Andi"
    assert overview_cards[0]["navigation_path"] == "growbox_andi"
    assert overview_cards[1]["growbox"] == "Drying Tent"
    assert overview_cards[1]["navigation_path"] == "drying_tent"

    # Curing phase hides Leaf VPD gauge & sparkline (no target VPD band in curing)
    await t2.runtime_data.coordinator.async_select_phase_option("curing")
    await hass.async_block_till_done()
    dash_curing = build_dashboard_config(hass)
    t2_view = next(v for v in dash_curing["views"] if v["title"] == "Drying Tent")
    t2_canopy_cards = t2_view["sections"][1]["cards"]
    assert all(c.get("type") != "gauge" for c in t2_canopy_cards)
    assert all(
        not (c.get("type") == "sensor" and "leaf_vpd" in str(c.get("entity")))
        for c in t2_canopy_cards
    )

    # Multi-line reactive status card replaces single-line truncated status tiles
    status_cards = [
        c
        for c in dash["views"][2]["sections"][0]["cards"]
        if c.get("entity") == "sensor.growbox_andi_controller_status"
    ]
    assert len(status_cards) == 1
    st_card = status_cards[0]
    assert st_card["type"] == "custom:kraut-control-status-card"
    assert st_card["resume_entity"] == "button.growbox_andi_resume_autopilot"
    assert st_card["maintenance_pause_ends_entity"] == "sensor.growbox_andi_maintenance_pause_ends"
    assert st_card["manual_hold_ends_entity"] == "sensor.growbox_andi_manual_hold_ends"
    assert st_card["grid_options"] == {"columns": "full", "rows": "auto"}

    fault_alert = next(
        a
        for a in st_card.get("alerts", [])
        if a["entity"] == "binary_sensor.growbox_andi_device_or_sensor_fault"
    )
    assert fault_alert["kind"] == "device_fault"
    assert fault_alert["severity"] == "error"
    assert fault_alert["detail_attribute"] == "fault_summary"

    for (ctype, _eid), card in by_entity.items():
        if ctype in ("tile", "gauge", "sensor", "thermostat"):
            assert not str(card.get("name", "")).startswith("Growbox Andi")

    curing_cards = [c for c in all_cards if c.get("type") == "custom:kraut-control-curing-card"]
    assert len(curing_cards) == 1
    assert curing_cards[0]["growbox"] == "Growbox Andi"
    assert curing_cards[0]["show_header"] is False
    assert curing_cards[0]["suppress_redundant_alerts"] is True
    standalone_drying = build_section_config(
        hass, section="drying_curing", growbox="Growbox Andi", language="en"
    )
    assert "suppress_redundant_alerts" not in standalone_drying["cards"][1]
    curing_data = build_curing_overview_response(hass, growbox="Growbox Andi", language="en")
    jar_names = [jar["name"] for jar in curing_data["containers"]]
    assert "Jar Alpha" in jar_names
    assert "Jar Beta" in jar_names

    assert await hass.config_entries.async_unload(t1.entry_id)
    assert await hass.config_entries.async_unload(t2.entry_id)


async def test_dashboard_omits_disabled_entities(hass: HomeAssistant) -> None:
    """Verify disabled KrautControl entities are omitted from the generated dashboard."""
    hass.states.async_set("sensor.dash_dis_t", "24.0")
    hass.states.async_set("sensor.dash_dis_h", "55.0")
    entry = make_growbox_entry(
        name="Disabled Entity Tent",
        temp_sensors=("sensor.dash_dis_t",),
        humidity_sensors=("sensor.dash_dis_h",),
        initial_phase="early_veg",
        operating_mode="autopilot",
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    ent_reg = er.async_get(hass)
    temp_eid = "sensor.disabled_entity_tent_canopy_temperature"
    mode_eid = "select.disabled_entity_tent_operating_mode"

    dash_before = build_dashboard_config(hass)
    cockpit_before = dash_before["views"][0]["sections"][0]["cards"]
    assert any(c.get("entity") == mode_eid for c in cockpit_before)
    guide_before = next(v for v in dash_before["views"] if v["path"] == "field-guide")
    assert guide_before["sections"][0]["cards"][0]["tent_contexts"][0]["entities"]["temp"] == (
        temp_eid
    )

    ent_reg.async_update_entity(temp_eid, disabled_by=er.RegistryEntryDisabler.USER)
    ent_reg.async_update_entity(mode_eid, disabled_by=er.RegistryEntryDisabler.USER)

    dash_after = build_dashboard_config(hass)
    cockpit_after = dash_after["views"][0]["sections"][0]["cards"]
    assert all(c.get("entity") != mode_eid for c in cockpit_after)
    guide_after = next(v for v in dash_after["views"] if v["path"] == "field-guide")
    assert "temp" not in guide_after["sections"][0]["cards"][0]["tent_contexts"][0]["entities"]
    assert temp_eid not in str(dash_after)
    assert await hass.config_entries.async_unload(entry.entry_id)


def _simulate_section_rows(cards: list[dict[str, Any]]) -> dict[str, tuple[int, int, int]]:
    """Map entity_id -> (row_idx, col_offset, col_span) for non-visibility-gated cards."""
    positions: dict[str, tuple[int, int, int]] = {}
    row = 0
    col = 0
    for card in cards:
        if card.get("visibility") is not None:
            continue
        ctype = card.get("type")
        if ctype in ("heading", "markdown", "gauge", "logbook", "picture-entity"):
            span = 12
        else:
            raw_cols = card.get("grid_options", {}).get("columns", 6)
            span = 12 if raw_cols == "full" else int(raw_cols)
        if col + span > 12:
            row += 1
            col = 0
        eid = card.get("entity")
        if isinstance(eid, str):
            positions[eid] = (row, col, span)
        col += span
        if col >= 12:
            row += 1
            col = 0
    return positions


async def _build_two_tent_layout_dashboard(
    hass: HomeAssistant,
) -> tuple[dict[str, Any], MockConfigEntry, MockConfigEntry]:
    """Set up Flower Box + Dry Box + shared Lung Room and return generated DE dashboard config."""
    # Register external entities in entity registry with generic sub-names to verify no stripping
    ent_reg = er.async_get(hass)
    ent_reg.async_get_or_create(
        "number",
        "ac_infinity",
        "exh_lvl",
        suggested_object_id="exhaust_lvl",
        original_name="On power level",
    )
    ent_reg.async_get_or_create(
        "binary_sensor", "zigbee", "win_1", suggested_object_id="win_left", original_name="Contact"
    )
    ent_reg.async_get_or_create(
        "binary_sensor", "zigbee", "win_2", suggested_object_id="win_right", original_name="Contact"
    )
    ent_reg.async_get_or_create(
        "binary_sensor",
        "zigbee",
        "win_3",
        suggested_object_id="balcony_door",
        original_name="Contact",
    )

    hass.states.async_set("sensor.grid_t", "24.0")
    hass.states.async_set("sensor.grid_h", "55.0")
    hass.states.async_set("light.grid_led", "on", {"supported_color_modes": ["brightness"]})
    hass.states.async_set("number.exhaust_lvl", "4", {"min": 0, "max": 10})
    hass.states.async_set("fan.grid_circ_1", "on", {"percentage": 40, "supported_features": 1})
    hass.states.async_set("fan.grid_circ_2", "on", {"percentage": 40, "supported_features": 1})
    hass.states.async_set("switch.grid_hum", "off")
    hass.states.async_set("sensor.grid_ppfd", "500.0")
    hass.states.async_set("sensor.grid_power", "220.0")
    hass.states.async_set("sensor.grid_room_t", "21.0")
    hass.states.async_set("sensor.grid_room_h", "48.0")
    hass.states.async_set("select.grid_kwl", "inactive", {"options": ["inactive", "low", "high"]})
    hass.states.async_set("switch.grid_room_dehum", "off")
    hass.states.async_set("binary_sensor.win_left", "off")
    hass.states.async_set("binary_sensor.win_right", "off")
    hass.states.async_set("binary_sensor.balcony_door", "off")
    hass.states.async_set("valve.grid_irr", "closed")
    hass.states.async_set("sensor.grid_vwc", "45.0")
    hass.states.async_set("sensor.grid_ec", "1.4")
    hass.states.async_set("sensor.grid_ph", "6.1")
    hass.states.async_set("sensor.grid_wtemp", "20.0")

    # Tent 1: full setup (3 windows exercises odd-count packing); Tent 2: drying tent without
    # a grow light (exercises omitted Lighting section and full-width Pause button).
    t1 = make_growbox_entry(
        name="Flower Box",
        temp_sensors=("sensor.grid_t",),
        humidity_sensors=("sensor.grid_h",),
        initial_phase="early_flower",
        operating_mode="autopilot",
        grow_light="light.grid_led",
        exhaust_fan="number.exhaust_lvl",
        circulation_fans=("fan.grid_circ_1", "fan.grid_circ_2"),
        humidifier="switch.grid_hum",
        options={
            CONF_PPFD_SENSOR: "sensor.grid_ppfd",
            CONF_POWER_SENSOR: "sensor.grid_power",
        },
        subentries_data=[
            {
                "subentry_id": "01KRAUTGRIDLR000000001",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Andis Room",
                "unique_id": "andis_room",
                "data": {
                    CONF_ROOM_NAME: "Andis Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.grid_room_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.grid_room_h"],
                    CONF_ROOM_VENTILATION_ENTITY: "select.grid_kwl",
                    CONF_ROOM_DEHUMIDIFIER: "switch.grid_room_dehum",
                    CONF_WINDOW_SENSORS: [
                        "binary_sensor.win_left",
                        "binary_sensor.win_right",
                        "binary_sensor.balcony_door",
                    ],
                    CONF_MAX_ROOM_RH_PCT: 62.0,
                },
            },
            {
                "subentry_id": "01KRAUTGRIDIRR00000001",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Bed A",
                "unique_id": "bed_a",
                "data": {
                    CONF_ZONE_NAME: "Bed A",
                    CONF_IRRIGATION_ACTUATOR: "valve.grid_irr",
                    CONF_SUBSTRATE_TYPE: "coco_rockwool",
                    CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
                    CONF_SOIL_MOISTURE_SENSOR: "sensor.grid_vwc",
                    CONF_EC_SENSOR: "sensor.grid_ec",
                    CONF_PH_SENSOR: "sensor.grid_ph",
                    CONF_WATER_TEMP_SENSOR: "sensor.grid_wtemp",
                },
            },
        ],
    )
    t2 = make_growbox_entry(
        name="Dry Box",
        temp_sensors=("sensor.grid_t",),
        humidity_sensors=("sensor.grid_h",),
        initial_phase="drying",
        operating_mode="autopilot",
        exhaust_fan="number.exhaust_lvl",
    )
    t1.add_to_hass(hass)
    assert await hass.config_entries.async_setup(t1.entry_id)
    t2.add_to_hass(hass)
    assert await hass.config_entries.async_setup(t2.entry_id)
    await hass.async_block_till_done()
    return build_dashboard_config(hass, language="de"), t1, t2


async def test_dashboard_external_names_split_sections_and_dew_point_dedup(
    hass: HomeAssistant,
) -> None:
    """Verify external names, split lighting/airflow sections, dew-point badge, and dedup."""
    dash, t1, t2 = await _build_two_tent_layout_dashboard(hass)
    views_by_title = {v["title"]: v for v in dash["views"]}
    t1_view = views_by_title["Flower Box"]
    t1_devices = next(v for v in dash["views"] if v["path"] == "flower_box-devices")
    t2_view = views_by_title["Dry Box"]
    room_view = next(v for v in dash["views"] if v["path"] == "lung-rooms")

    # 1) External window tiles must omit `name` so HA renders full friendly_name; raw hardware
    # actuator toggles stay off Autopilot main tabs and live in scoped actuators cards instead.
    all_dash_cards = [card for v in dash["views"] for sec in v["sections"] for card in sec["cards"]]
    for win_eid in (
        "binary_sensor.win_left",
        "binary_sensor.win_right",
        "binary_sensor.balcony_door",
    ):
        ext_cards = [c for c in all_dash_cards if c.get("entity") == win_eid]
        assert ext_cards, f"Missing external tile for {win_eid}"
        for c in ext_cards:
            assert "name" not in c, f"External tile {win_eid} must not strip device name"

    for hw_eid in ("light.grid_led", "number.exhaust_lvl", "fan.grid_circ_1", "switch.grid_hum"):
        assert not any(c.get("entity") == hw_eid for c in all_dash_cards)

    t1_act_card = next(
        c
        for sec in t1_devices["sections"]
        for c in sec["cards"]
        if c.get("type") == "custom:kraut-control-actuators-card"
    )
    assert t1_act_card["scope"] == "tent"
    assert t1_devices["sections"][0]["column_span"] == 2
    room_act_card = next(
        c
        for sec in room_view["sections"]
        for c in sec["cards"]
        if c.get("type") == "custom:kraut-control-actuators-card"
    )
    assert room_act_card["scope"] == "lung_room"

    # 2) No invalid numeric-input style: "box" anywhere in dashboard
    for card in all_dash_cards:
        for feat in card.get("features", ()):
            if feat.get("type") == "numeric-input":
                assert feat.get("style") == "buttons"

    # 3) Cockpit folds Devices & Control navigation into status-card footer; Column 3 pairs
    #    Lighting + Irrigation (when no Camera is configured); Airflow & Light CONFIG tiles live in Settings Hub
    t1_all_headings = [
        c.get("heading")
        for sec in t1_view["sections"]
        for c in sec["cards"]
        if c.get("type") == "heading"
    ]
    assert "Cockpit" in t1_all_headings
    assert "Beleuchtung" in t1_all_headings
    assert "Bewässerung & Substrat" in t1_all_headings
    assert "Luftstrom" not in t1_all_headings
    assert "Weitere Ansichten" not in t1_all_headings
    assert "Abluft" not in t1_all_headings
    assert "Umluft" not in t1_all_headings
    assert all("Lung Room" not in str(h) for h in t1_all_headings)
    t1_col3_eids = {c.get("entity") for c in t1_view["sections"][2]["cards"]}
    assert "select.flower_box_light_intensity_mode" not in t1_col3_eids
    assert "number.flower_box_maximum_grow_light_intensity" not in t1_col3_eids
    assert all(
        c.get("type") != "custom:kraut-control-nav-card" for c in t1_view["sections"][0]["cards"]
    )
    t1_run_compact = next(
        c
        for c in t1_view["sections"][0]["cards"]
        if c.get("type") == "custom:kraut-control-run-card"
    )
    assert t1_run_compact["compact"] is True
    assert t1_run_compact["navigation_path"] == "flower_box-journal"

    # Built-in growbox view wires relative lung_room_path when a Lung Room is linked,
    # devices_path into status-card footer, and omits lung_room_path on tents without a Lung Room.
    t1_status = next(
        c
        for c in t1_view["sections"][0]["cards"]
        if c.get("type") == "custom:kraut-control-status-card"
    )
    assert t1_status["lung_room_path"] == "lung-rooms"
    assert t1_status["devices_path"] == "flower_box-devices"
    t2_status = next(
        c
        for c in t2_view["sections"][0]["cards"]
        if c.get("type") == "custom:kraut-control-status-card"
    )
    assert "lung_room_path" not in t2_status

    t2_all_headings = [
        c.get("heading")
        for sec in t2_view["sections"]
        for c in sec["cards"]
        if c.get("type") == "heading"
    ]
    assert "Beleuchtung" not in t2_all_headings
    assert "Luftstrom" not in t2_all_headings
    # Pause button expands to full width when no inspection_light exists on Dry Box
    t2_cockpit_pos = _simulate_section_rows(t2_view["sections"][0]["cards"])
    assert t2_cockpit_pos["button.dry_box_maintenance_pause_30_min"][2] == 12

    # 4) Integrated Lung Room mold alert inside Cockpit status card with navigation to lung-rooms
    t1_cockpit_cards = t1_view["sections"][0]["cards"]
    t1_status_card = next(
        c for c in t1_cockpit_cards if c.get("type") == "custom:kraut-control-status-card"
    )
    room_mold_alert = next(
        a
        for a in t1_status_card.get("alerts", [])
        if a["entity"] == "binary_sensor.andis_room_condensation_mold_risk"
    )
    assert room_mold_alert["kind"] == "lung_room_mold_risk"
    assert room_mold_alert["severity"] == "error"
    assert room_mold_alert["navigation_path"] == "lung-rooms"
    assert all(
        c.get("entity") != "binary_sensor.andis_room_condensation_mold_risk"
        for c in t1_cockpit_cards
    )

    # 5) Zero duplicates & context-sensitive dew-point spread badge (ΔT)
    t1_json = str(t1_view)
    assert t1_json.count("sensor.flower_box_daily_light_integral_dli") == 1
    assert "sensor.flower_box_dew_point'" not in t1_json
    canopy_heading = t1_view["sections"][1]["cards"][0]
    assert canopy_heading["badges"][0]["entity"] == "sensor.flower_box_leaf_dew_point_spread"
    dp_vis = canopy_heading["badges"][0]["visibility"][0]
    assert dp_vis["condition"] == "or"
    assert dp_vis["conditions"][0]["condition"] == "numeric_state"
    assert dp_vis["conditions"][0]["below"] == 4.0
    room_chart_cards = [
        c
        for sec in room_view["sections"]
        for c in sec["cards"]
        if c.get("type") == "custom:kraut-control-climate-chart-card"
    ]
    assert len(room_chart_cards) == 1
    assert room_chart_cards[0] == {
        "type": "custom:kraut-control-climate-chart-card",
        "growbox": "Flower Box",
        "scope": "lung_room",
        "default_metric": "temp",
        "language": "de",
        "show_header": False,
        "suppress_mold_alert_banner": True,
        "activity_path": "lung-rooms-activity",
        "grid_options": {"columns": "full", "rows": "auto"},
    }
    room_status_card = next(
        c
        for sec in room_view["sections"]
        for c in sec["cards"]
        if c.get("type") == "custom:kraut-control-status-card"
    )
    assert "show_telemetry" not in room_status_card
    assert room_status_card["context_links"] == [{"label": "Flower Box", "path": "flower_box"}]

    # 6) Native logbook cards are retired; unified custom:kraut-control-activity-card subviews
    #    exist per growbox, globally, and for Lung Rooms, linked via native button heading badges.
    all_logbooks = [
        c
        for v in dash["views"]
        for sec in v["sections"]
        for c in sec["cards"]
        if c.get("type") == "logbook"
    ]
    assert all_logbooks == []
    assert room_view["max_columns"] == 2
    assert room_view["sections"][0]["cards"][0]["badges"][0]["type"] == "button"
    assert room_view["sections"][0]["cards"][0]["badges"][0]["tap_action"]["navigation_path"] == (
        "lung-rooms-activity"
    )
    lr_activity_view = next(v for v in dash["views"] if v["path"] == "lung-rooms-activity")
    assert lr_activity_view["subview"] is True
    assert lr_activity_view["back_path"] == "lung-rooms"
    assert lr_activity_view["sections"][0]["column_span"] == 2
    assert (
        lr_activity_view["sections"][0]["cards"][1]["type"] == "custom:kraut-control-activity-card"
    )
    assert lr_activity_view["sections"][0]["cards"][1]["scope"] == "lung_room"
    flower_activity_view = next(v for v in dash["views"] if v["path"] == "flower_box-activity")
    assert flower_activity_view["subview"] is True
    assert flower_activity_view["back_path"] == "flower_box"
    assert flower_activity_view["sections"][0]["cards"][1]["scope"] == "growbox"
    assert flower_activity_view["sections"][0]["cards"][1]["include_linked_lung_room"] is True

    assert await hass.config_entries.async_unload(t1.entry_id)
    assert await hass.config_entries.async_unload(t2.entry_id)


async def test_dashboard_12col_grid_alignment_and_lung_room_layout(
    hass: HomeAssistant,
) -> None:
    """Verify systemic 12-column grid alignment across Cockpit, Journal, and Lung Room tabs."""
    dash, t1, t2 = await _build_two_tent_layout_dashboard(hass)
    views_by_title = {v["title"]: v for v in dash["views"]}
    t1_view = views_by_title["Flower Box"]
    t1_journal = next(v for v in dash["views"] if v["path"] == "flower_box-journal")
    room_view = next(v for v in dash["views"] if v["path"] == "lung-rooms")

    # Systemic 12-column grid alignment: every semantic pair sits side-by-side at col 0 & 6
    def _assert_pair_aligned(
        sec_cards: list[dict[str, Any]], left_eid: str, right_eid: str
    ) -> None:
        pos = _simulate_section_rows(sec_cards)
        l_row, l_col, l_span = pos[left_eid]
        r_row, r_col, r_span = pos[right_eid]
        assert l_row == r_row, f"{left_eid} (row {l_row}) and {right_eid} (row {r_row}) split!"
        assert (l_col, l_span) == (0, 6)
        assert (r_col, r_span) == (6, 6)

    t1_by_heading = {sec["cards"][0]["heading"]: sec["cards"] for sec in t1_view["sections"]}
    _assert_pair_aligned(
        t1_by_heading["Cockpit"],
        "select.flower_box_operating_mode",
        "select.flower_box_growth_phase",
    )
    _assert_pair_aligned(
        t1_by_heading["Cockpit"],
        "button.flower_box_maintenance_pause_30_min",
        "button.flower_box_inspection_light_10_min",
    )
    # Without a camera, Column 3 pairs Lighting + Irrigation so all 3 desktop columns stay balanced
    assert len(t1_view["sections"]) == 3
    col3_cards = t1_view["sections"][2]["cards"]
    irr_heading_idx = next(
        idx
        for idx, card in enumerate(col3_cards)
        if card.get("type") == "heading" and card.get("heading") == "Bewässerung & Substrat"
    )
    assert col3_cards[irr_heading_idx + 1] == {
        "type": "custom:kraut-control-irrigation-card",
        "growbox": "Flower Box",
        "language": "de",
        "show_header": False,
        "suppress_redundant_alerts": True,
        "grid_options": {"columns": "full", "rows": "auto"},
    }
    # Lighting heading badge includes explicit "DLI" label matching Phase day / Dew spread
    light_heading = col3_cards[0]
    assert light_heading["badges"][0]["name"] == "DLI"
    assert light_heading["badges"][0]["state_content"] == ["name", "state"]

    # Standalone section: irrigation omits suppress_redundant_alerts
    standalone_irr = build_section_config(
        hass, section="irrigation", growbox="Flower Box", language="de"
    )
    assert "suppress_redundant_alerts" not in standalone_irr["cards"][1]

    # Opt-in standalone `section: airflow` remains backwards-compatible for custom YAML dashboards
    airflow_sec = build_section_config(hass, section="airflow", growbox="Flower Box", language="de")
    assert airflow_sec["cards"][0]["heading"] == "Luftstrom"
    _assert_pair_aligned(
        airflow_sec["cards"],
        "number.flower_box_minimum_exhaust_speed",
        "number.flower_box_maximum_exhaust_speed",
    )
    _assert_pair_aligned(
        airflow_sec["cards"],
        "number.flower_box_minimum_circulation_speed",
        "number.flower_box_maximum_circulation_speed",
    )

    # Journal subview: wide column_span=2 log + sidebar consolidating Run, Energy & Maintenance
    assert t1_journal["sections"][0]["column_span"] == 2
    journal_sidebar_cards = t1_journal["sections"][1]["cards"]
    sidebar_headings = [
        c.get("heading") for c in journal_sidebar_cards if c.get("type") == "heading"
    ]
    assert "Durchgang & Wartung" in sidebar_headings
    assert "Energie & Kosten" not in sidebar_headings
    run_cards = [
        c for c in journal_sidebar_cards if c.get("type") == "custom:kraut-control-run-card"
    ]
    assert len(run_cards) == 1
    assert run_cards[0]["growbox"] == "Flower Box"
    assert run_cards[0]["show_header"] is False
    assert run_cards[0]["grid_options"]["columns"] == "full"

    # Standalone section: energy remains backwards-compatible for custom YAML dashboards
    energy_sec = build_section_config(hass, section="energy", growbox="Flower Box", language="de")
    assert energy_sec["cards"][0]["heading"] == "Energie & Kosten"
    _assert_pair_aligned(
        energy_sec["cards"],
        "sensor.flower_box_run_energy",
        "sensor.flower_box_lifetime_energy",
    )
    _assert_pair_aligned(
        energy_sec["cards"],
        "sensor.flower_box_run_electricity_cost",
        "sensor.flower_box_projected_run_electricity_cost",
    )

    # Single Lung Room: 2 balanced columns (Status+Windows+Devices | Climate);
    # Room Tuning lives in Settings Hub, Activity lives on its dedicated subview, and 3rd window expands full-width.
    assert len(room_view["sections"]) == 2
    room_by_heading = {sec["cards"][0]["heading"]: sec["cards"] for sec in room_view["sections"]}
    assert list(room_by_heading) == ["Raumstatus", "Raumklima & Verlauf"]
    room_status_pos = _simulate_section_rows(room_by_heading["Raumstatus"])
    assert room_status_pos["binary_sensor.balcony_door"][2] == 12
    assert any(
        c.get("type") == "custom:kraut-control-actuators-card"
        for c in room_by_heading["Raumstatus"]
    )
    room_all_cards = [c for sec in room_view["sections"] for c in sec["cards"]]
    assert all(c.get("heading") != "Raum-Feintuning" for c in room_all_cards)
    assert all(c.get("entity") != "number.andis_room_mold_ceiling_max_rh" for c in room_all_cards)

    assert await hass.config_entries.async_unload(t1.entry_id)
    assert await hass.config_entries.async_unload(t2.entry_id)


async def test_dashboard_strategy_edge_cases_live_tips_and_grid_alignment(
    hass: HomeAssistant,
) -> None:
    """Verify lung_room missing guard, tile packing, live phase tips, and registry cache."""
    dash, t1, t2 = await _build_two_tent_layout_dashboard(hass)
    assert len(dash["views"]) > 0

    # Explicit nonexistent growbox on lung_room section must return not-found markdown
    missing_lr = build_section_config(
        hass, section="lung_room", growbox="No Such Tent", language="en"
    )
    assert len(missing_lr["cards"]) == 1
    assert missing_lr["cards"][0]["type"] == "markdown"
    assert "No Such Tent" in missing_lr["cards"][0]["content"]

    # Disabling lung_room_humidity keeps the Lung Room climate chart card; disabling all 3 room
    # climate sensors omits the climate section cleanly (no orphan heading).
    ent_reg = er.async_get(hass)
    lr_rh_eid = ent_reg.async_get_entity_id(
        "sensor",
        DOMAIN,
        entity_unique_id(t1.entry_id, "lung_room_humidity", subentry_id="01KRAUTGRIDLR000000001"),
    )
    assert lr_rh_eid is not None
    ent_reg.async_update_entity(lr_rh_eid, disabled_by=er.RegistryEntryDisabler.USER)
    lr_view = build_view_config(hass, view="lung_rooms", language="en")
    lr_status = next(
        c
        for c in lr_view["sections"][0]["cards"]
        if c.get("type") == "custom:kraut-control-status-card"
    )
    assert lr_status["context_links"] == [
        {"label": "Flower Box", "path": "/kraut-control/flower_box"}
    ]
    assert "show_telemetry" not in lr_status
    climate_sec = lr_view["sections"][1]
    chart_cards = [
        c
        for c in climate_sec["cards"]
        if c.get("type") == "custom:kraut-control-climate-chart-card"
    ]
    assert len(chart_cards) == 1
    assert chart_cards[0]["scope"] == "lung_room"
    assert chart_cards[0]["default_metric"] == "temp"
    assert chart_cards[0]["grid_options"] == {"columns": "full", "rows": "auto"}
    assert all(c.get("type") != "sensor" for c in climate_sec["cards"])

    # Standalone section: lung_room also carries the Lung Room climate chart and absolute context_links
    lr_sec = build_section_config(hass, section="lung_room", growbox="Flower Box", language="en")
    lr_sec_status = next(
        c for c in lr_sec["cards"] if c.get("type") == "custom:kraut-control-status-card"
    )
    assert lr_sec_status["context_links"] == [
        {"label": "Flower Box", "path": "/kraut-control/flower_box"}
    ]
    assert any(
        c.get("type") == "custom:kraut-control-climate-chart-card" and c.get("scope") == "lung_room"
        for c in lr_sec["cards"]
    )

    # Disabling remaining room climate sensors omits the climate section without orphan heading
    for key in ("lung_room_temperature", "lung_room_vpd"):
        eid = ent_reg.async_get_entity_id(
            "sensor",
            DOMAIN,
            entity_unique_id(t1.entry_id, key, subentry_id="01KRAUTGRIDLR000000001"),
        )
        assert eid is not None
        ent_reg.async_update_entity(eid, disabled_by=er.RegistryEntryDisabler.USER)
    lr_no_climate = build_view_config(hass, view="lung_rooms", language="en")
    assert all(
        c.get("type") != "custom:kraut-control-climate-chart-card"
        for sec in lr_no_climate["sections"]
        for c in sec["cards"]
    )
    for key in ("lung_room_temperature", "lung_room_humidity", "lung_room_vpd"):
        eid = ent_reg.async_get_entity_id(
            "sensor",
            DOMAIN,
            entity_unique_id(t1.entry_id, key, subentry_id="01KRAUTGRIDLR000000001"),
        )
        if eid is not None:
            ent_reg.async_update_entity(eid, disabled_by=None)

    # Overview view renders full-width header + full-width custom:kraut-control-overview-card per tent
    ov_view = build_view_config(hass, view="overview", language="en")
    assert len(ov_view["sections"]) == 3
    assert ov_view["sections"][0]["column_span"] == 2
    assert ov_view["sections"][0]["cards"][0]["type"] == "heading"
    assert ov_view["sections"][1]["cards"] == [
        {
            "type": "custom:kraut-control-overview-card",
            "growbox": "Flower Box",
            "language": "en",
            "navigation_path": "/kraut-control/flower_box",
            "field_guide_path": "/kraut-control/field-guide",
            "show_camera": True,
            "grid_options": {"columns": "full", "rows": "auto"},
        }
    ]
    ov_sec = build_section_config(hass, section="overview", growbox="Flower Box", language="de")
    assert ov_sec["cards"] == [
        {
            "type": "custom:kraut-control-overview-card",
            "growbox": "Flower Box",
            "language": "de",
            "field_guide_path": "/kraut-control/field-guide",
            "show_camera": True,
            "grid_options": {"columns": "full", "rows": "auto"},
        }
    ]

    # drying_curing section uses full-width custom:kraut-control-curing-card
    hass.states.async_set("sensor.cure_jar_rh", "61.0")
    jar_flow = await hass.config_entries.subentries.async_init(
        (t1.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
        context={"source": "user"},
    )
    assert jar_flow.get("type") == FlowResultType.FORM, jar_flow
    jar_done = await hass.config_entries.subentries.async_configure(
        jar_flow["flow_id"],
        {
            CONF_CONTAINER_NAME: "Cure Jar",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.cure_jar_rh",
            CONF_BURP_ALERT_RH_PCT: 62.0,
        },
    )
    assert jar_done.get("type") == FlowResultType.CREATE_ENTRY, jar_done
    await hass.async_block_till_done()
    cure_sec = build_section_config(
        hass, section="drying_curing", growbox="Flower Box", language="en"
    )
    assert cure_sec["cards"][0]["type"] == "heading"
    assert cure_sec["cards"][1]["type"] == "custom:kraut-control-curing-card"
    assert cure_sec["cards"][1]["growbox"] == "Flower Box"
    assert cure_sec["cards"][1]["show_header"] is False
    assert cure_sec["cards"][1]["grid_options"]["columns"] == "full"

    # Dedicated drying tent without grow light promotes Drying & Curing into Column 3 without Airflow tiles
    hass.states.async_set("sensor.dry_col3_t", "19.0")
    hass.states.async_set("sensor.dry_col3_h", "59.0")
    hass.states.async_set("fan.dry_col3_ex", "on", {"percentage": 35})
    dry_entry = make_growbox_entry(
        name="Dry Col3 Tent",
        temp_sensors=("sensor.dry_col3_t",),
        humidity_sensors=("sensor.dry_col3_h",),
        exhaust_fan="fan.dry_col3_ex",
        initial_phase="drying",
        operating_mode="autopilot",
    )
    dry_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(dry_entry.entry_id)
    await hass.async_block_till_done()
    dry_view = build_view_config(hass, view="growbox", growbox="Dry Col3 Tent", language="en")
    assert len(dry_view["sections"]) == 3
    col3_types = [c["type"] for c in dry_view["sections"][2]["cards"]]
    assert col3_types == ["heading", "custom:kraut-control-curing-card"]
    # Standalone section: camera returns empty fallback when no camera is configured
    no_cam_sec = build_section_config(
        hass, section="camera", growbox="Dry Col3 Tent", language="en"
    )
    assert no_cam_sec["cards"][0]["type"] == "markdown"

    # phase_tip uses live effective_targets() when coord.data is None and tolerates
    # None numeric options without crashing.
    hass.config_entries.async_update_entry(
        t1,
        options={
            **t1.options,
            CONF_SHOW_FIELD_GUIDE: True,
            CONF_AUTOFLOWER_HOURS_ON: None,
            CONF_DAY_LEAF_TEMP_OFFSET_C: None,
            CONF_NIGHT_LEAF_TEMP_OFFSET_C: None,
        },
    )
    t1.runtime_data.coordinator.data = None
    tip_sec = build_section_config(hass, section="phase_tip", growbox="Flower Box", language="en")
    assert tip_sec["cards"][1]["type"] == "custom:kraut-control-phase-tip-card"
    assert tip_sec["cards"][1]["growbox"] == "Flower Box"
    assert tip_sec["cards"][1]["show_header"] is False
    # Also verify live WS phase_tip payload handles coord.data is None + None options cleanly
    tip_payload = build_phase_tip_response(hass, growbox="Flower Box", language="en")
    assert tip_payload["found"] is True
    assert tip_payload["targets"]
    assert tip_payload["tips"]

    # EntityRegistry cache stays clean outside build_view_config/build_section_config
    assert _ENTITY_REG_CACHE.get() is None

    assert await hass.config_entries.async_unload(dry_entry.entry_id)
    assert await hass.config_entries.async_unload(t1.entry_id)
    assert await hass.config_entries.async_unload(t2.entry_id)


async def test_cockpit_mode_phase_guardrails_and_overview_readonly(
    hass: HomeAssistant,
) -> None:
    """Verify confirmation-guarded mode/phase tiles in Cockpit and read-only navigation on Overview."""
    dash, t1, t2 = await _build_two_tent_layout_dashboard(hass)

    # 1) All Growboxes overview: top header with Activity button + unified read-only overview-card per tent
    overview = next(v for v in dash["views"] if v["path"] == "overview")
    assert overview["sections"][0]["column_span"] == 2
    assert overview["sections"][0]["cards"][0]["type"] == "heading"
    expected_paths = {"Flower Box": "flower_box", "Dry Box": "dry_box"}
    for sec in overview["sections"][1:]:
        assert len(sec["cards"]) == 1
        card = sec["cards"][0]
        assert card["type"] == "custom:kraut-control-overview-card"
        assert card["navigation_path"] == expected_paths[card["growbox"]]
        assert card["show_camera"] is True

    # 2) Tent Cockpit (DE): operating_mode & growth_phase guard both tap and icon tap with confirmation
    t1_view = next(v for v in dash["views"] if v["path"] == "flower_box")
    cockpit_tiles = {
        c["entity"]: c for c in t1_view["sections"][0]["cards"] if c.get("type") == "tile"
    }
    mode_tile = cockpit_tiles["select.flower_box_operating_mode"]
    phase_tile = cockpit_tiles["select.flower_box_growth_phase"]
    for tile, expected_phrase in (
        (mode_tile, "Betriebsmodus für Flower Box ändern?"),
        (phase_tile, "Wachstumsphase für Flower Box ändern?"),
    ):
        assert tile["tap_action"]["action"] == "more-info"
        assert expected_phrase in tile["tap_action"]["confirmation"]["text"]
        assert tile["icon_tap_action"] == tile["tap_action"]
        assert tile["tap_action"] is not tile["icon_tap_action"]
        assert tile["tap_action"]["confirmation"] is not tile["icon_tap_action"]["confirmation"]

    # Tending tiles remain immediate 1-tap actions without confirmation
    for btn_eid in (
        "button.flower_box_maintenance_pause_30_min",
        "button.flower_box_inspection_light_10_min",
    ):
        assert "confirmation" not in cockpit_tiles[btn_eid]["tap_action"]

    # 3) English standalone cockpit section + YAML export has zero anchors/aliases
    en_cockpit = build_section_config(hass, section="cockpit", growbox="Flower Box", language="en")
    en_tiles = {c["entity"]: c for c in en_cockpit["cards"] if c.get("type") == "tile"}
    assert (
        "Change operating mode for Flower Box?"
        in en_tiles["select.flower_box_operating_mode"]["tap_action"]["confirmation"]["text"]
    )
    assert (
        "Change growth phase for Flower Box?"
        in en_tiles["select.flower_box_growth_phase"]["tap_action"]["confirmation"]["text"]
    )
    exported_yaml = yaml_dump(build_dashboard_config(hass))
    assert "&id" not in exported_yaml
    assert "*id" not in exported_yaml

    assert await hass.config_entries.async_unload(t1.entry_id)
    assert await hass.config_entries.async_unload(t2.entry_id)


async def test_standalone_dashboard_navigation_urls_and_subview_flags(
    hass: HomeAssistant,
) -> None:
    """Built-in views keep relative paths/subviews; standalone strategies resolve absolute paths or omit when sidebar disabled."""
    dash, t1, t2 = await _build_two_tent_layout_dashboard(hass)

    # 1. Built-in sidebar dashboard keeps relative paths and subview=True + back_path.
    builtin_journal = next(v for v in dash["views"] if v["path"] == "flower_box-journal")
    builtin_devices = next(v for v in dash["views"] if v["path"] == "flower_box-devices")
    assert builtin_journal["subview"] is True
    assert builtin_journal["back_path"] == "flower_box"
    assert builtin_devices["subview"] is True
    assert builtin_devices["back_path"] == "flower_box"

    # 2. Standalone strategies with sidebar enabled emit /kraut-control/... URLs and subview=False.
    standalone_journal = build_view_config(
        hass, view="journal", growbox="Flower Box", language="en"
    )
    standalone_devices = build_view_config(
        hass, view="devices", growbox="Flower Box", language="en"
    )
    assert standalone_journal["subview"] is False
    assert "back_path" not in standalone_journal
    assert standalone_devices["subview"] is False
    assert "back_path" not in standalone_devices

    growbox_view = build_view_config(hass, view="growbox", growbox="Flower Box", language="en")
    assert all(
        c.get("type") != "custom:kraut-control-nav-card"
        for sec in growbox_view["sections"]
        for c in sec["cards"]
    )
    status_card = next(
        c
        for sec in growbox_view["sections"]
        for c in sec["cards"]
        if c.get("type") == "custom:kraut-control-status-card"
    )
    assert status_card["devices_path"] == "/kraut-control/flower_box-devices"
    assert status_card["journal_path"] == "/kraut-control/flower_box-journal"
    run_card = next(
        c
        for sec in growbox_view["sections"]
        for c in sec["cards"]
        if c.get("type") == "custom:kraut-control-run-card"
    )
    assert run_card["navigation_path"] == "/kraut-control/flower_box-journal"

    tip_sec = build_section_config(hass, section="phase_tip", growbox="Flower Box", language="en")
    assert tip_sec["cards"][0]["tap_action"]["navigation_path"] == "/kraut-control/field-guide"

    # 3. Standalone with sidebar disabled omits broken navigation links and nav_card.
    for entry in (t1, t2):
        hass.config_entries.async_update_entry(
            entry,
            options={
                **entry.options,
                CONF_REGISTER_SIDEBAR_DASHBOARD: False,
                CONF_SHOW_FIELD_GUIDE: True,
            },
        )
    await hass.async_block_till_done()

    ov_disabled = build_view_config(hass, view="overview", language="en")
    assert "navigation_path" not in ov_disabled["sections"][0]["cards"][0]

    growbox_disabled = build_view_config(hass, view="growbox", growbox="Flower Box", language="en")
    assert all(
        c.get("type") != "custom:kraut-control-nav-card"
        for sec in growbox_disabled["sections"]
        for c in sec["cards"]
    )

    tip_disabled = build_section_config(
        hass, section="phase_tip", growbox="Flower Box", language="en"
    )
    assert "tap_action" not in tip_disabled["cards"][0]

    # Built-in dashboard still emits relative paths when constructed explicitly.
    explicit_dash = build_dashboard_config(hass, language="en")
    explicit_ov = next(v for v in explicit_dash["views"] if v["path"] == "overview")
    assert explicit_ov["sections"][0]["cards"][0]["badges"][0]["tap_action"]["navigation_path"] == (
        "activity"
    )
    assert explicit_ov["sections"][1]["cards"][0]["navigation_path"] == "flower_box"

    assert await hass.config_entries.async_unload(t1.entry_id)
    assert await hass.config_entries.async_unload(t2.entry_id)


async def test_cockpit_status_alerts_parity_and_device_binding_power_badges(
    hass: HomeAssistant,
) -> None:
    """Cockpit status card wires all alert kinds and energy section reads device_bindings power."""
    for eid, val, attrs in (
        ("sensor.alert_t", "24.0", {"unit_of_measurement": "°C"}),
        ("sensor.alert_h", "55.0", {"unit_of_measurement": "%"}),
        ("fan.alert_ex", "on", {"percentage": 40}),
        ("light.alert_led", "on", {"brightness": 200, "supported_color_modes": ["brightness"]}),
        ("binary_sensor.alert_leak", "off", {}),
        ("switch.alert_pump", "off", {}),
        ("sensor.alert_ec", "1.4", {"unit_of_measurement": "mS/cm"}),
        ("sensor.alert_ph", "6.0", {}),
        ("sensor.alert_jar_rh", "61.0", {"unit_of_measurement": "%"}),
        ("sensor.alert_led_power", "240.0", {"unit_of_measurement": "W"}),
    ):
        hass.states.async_set(eid, val, attrs)

    entry = make_growbox_entry(
        entry_id="01KRAUTALERTPARITY00001",
        unique_id="alert_parity_box",
        name="Alert Parity Box",
        temp_sensors=("sensor.alert_t",),
        humidity_sensors=("sensor.alert_h",),
        exhaust_fan="fan.alert_ex",
        exhaust_power_sensor="sensor.alert_led_power",
        grow_light="light.alert_led",
        carbon_filter_installed=True,
        initial_phase="early_flower",
        operating_mode="autopilot",
        options={CONF_LEAK_SENSOR: "binary_sensor.alert_leak"},
        subentries_data=[
            {
                "subentry_id": "sub_irr_parity",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Drip Zone",
                "unique_id": "drip_zone_parity",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Drip Zone",
                        CONF_IRRIGATION_ACTUATOR: "switch.alert_pump",
                        CONF_SUBSTRATE_TYPE: "coco_rockwool",
                        CONF_IRRIGATION_MODE: "interval",
                        CONF_EC_SENSOR: "sensor.alert_ec",
                        CONF_PH_SENSOR: "sensor.alert_ph",
                    }
                ),
            },
            {
                "subentry_id": "sub_cure_parity",
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Cure Jar",
                "unique_id": "cure_jar_parity",
                "data": MappingProxyType(
                    {
                        CONF_CONTAINER_NAME: "Cure Jar",
                        CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.alert_jar_rh",
                        CONF_BURP_ALERT_RH_PCT: 62.0,
                    }
                ),
            },
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Enable carbon_filter_wear_hours so the carbon_filter_replace alert is wired.
    ent_reg = er.async_get(hass)
    akf_eid = ent_reg.async_get_entity_id(
        "sensor", DOMAIN, entity_unique_id(entry.entry_id, "carbon_filter_wear_hours")
    )
    assert akf_eid is not None
    ent_reg.async_update_entity(akf_eid, disabled_by=None)

    cockpit_sec = build_section_config(
        hass, section="cockpit", growbox="Alert Parity Box", language="en"
    )
    status_card = next(
        c for c in cockpit_sec["cards"] if c.get("type") == "custom:kraut-control-status-card"
    )
    alerts_by_kind = {a["kind"]: a for a in status_card["alerts"]}
    assert "leak_sensor_unavailable" in alerts_by_kind
    assert alerts_by_kind["leak_sensor_unavailable"]["active_state"] == "leak_sensor_unavailable"
    assert "reservoir_nutrient_drift" in alerts_by_kind
    assert alerts_by_kind["reservoir_nutrient_drift"]["context"] == "Drip Zone"
    assert "curing_burp_needed" in alerts_by_kind
    assert alerts_by_kind["curing_burp_needed"]["context"] == "Cure Jar"
    assert "carbon_filter_replace" in alerts_by_kind
    assert alerts_by_kind["carbon_filter_replace"]["above"] == pytest.approx(7600.0)
    assert alerts_by_kind["carbon_filter_replace"]["navigation_path"] == (
        "/kraut-control/alert_parity_box-journal"
    )
    # device_fault & sensor_degraded route directly into Devices & Control
    assert alerts_by_kind["device_fault"]["navigation_path"] == (
        "/kraut-control/alert_parity_box-devices"
    )
    assert alerts_by_kind["sensor_degraded"]["navigation_path"] == (
        "/kraut-control/alert_parity_box-devices"
    )

    # When sidebar is disabled, standalone cockpit carbon_filter_replace omits navigation_path.
    hass.config_entries.async_update_entry(
        entry,
        options={**entry.options, CONF_REGISTER_SIDEBAR_DASHBOARD: False},
    )
    cockpit_no_sb = build_section_config(
        hass, section="cockpit", growbox="Alert Parity Box", language="en"
    )
    status_no_sb = next(
        c for c in cockpit_no_sb["cards"] if c.get("type") == "custom:kraut-control-status-card"
    )
    akf_no_sb = next(a for a in status_no_sb["alerts"] if a["kind"] == "carbon_filter_replace")
    assert "navigation_path" not in akf_no_sb

    # Energy section includes device_bindings power sensor in heading badges without CONF_POWER_SENSOR.
    energy_sec = build_section_config(
        hass, section="energy", growbox="Alert Parity Box", language="en"
    )
    heading = energy_sec["cards"][0]
    assert heading["type"] == "heading"
    badge_entities = [b["entity"] for b in heading.get("badges", [])]
    assert "sensor.alert_led_power" in badge_entities

    assert await hass.config_entries.async_unload(entry.entry_id)


async def test_fine_offsets_two_column_packs_climate_and_single_offset_side_by_side(
    hass: HomeAssistant,
) -> None:
    """In a 2-column-span section, 1 Climate tile + 1 Offset tile pack flush at 12 cols each."""
    hass.states.async_set("sensor.pack_t", "24.0")
    hass.states.async_set("sensor.pack_h", "55.0")
    entry = make_growbox_entry(
        name="Pack Tent",
        temp_sensors=("sensor.pack_t",),
        humidity_sensors=("sensor.pack_h",),
        initial_phase="early_veg",
        operating_mode="autopilot",
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    entity_reg = er.async_get(hass)
    # Disable 2 of the 3 offset entities so exactly 1 Climate + 1 Offset tile remain enabled.
    for item in er.async_entries_for_config_entry(entity_reg, entry.entry_id):
        if item.unique_id.endswith(("night_temp_offset", "vpd_offset")):
            entity_reg.async_update_entity(
                item.entity_id, disabled_by=er.RegistryEntryDisabler.USER
            )

    def _non_manual_tiles(section: dict[str, Any]) -> list[dict[str, Any]]:
        return [
            c
            for c in section["cards"]
            if c.get("type") == "tile"
            and not any(v.get("state") == "manual" for v in c.get("visibility", []))
        ]

    sec = _build_fine_offsets_section(
        entity_reg,
        entry,
        labels=t_section("en", "dashboard"),
        column_span=2,
    )
    assert sec is not None
    tiles = _non_manual_tiles(sec)
    assert len(tiles) == 2
    assert [t["grid_options"]["columns"] for t in tiles] == [12, 12]
    assert any(
        c.get("type") == "tile" and any(v.get("state") == "manual" for v in c.get("visibility", []))
        for c in sec["cards"]
    )

    # Disabling remaining offset leaves 1 Climate tile -> full-width (24 cols)
    for item in er.async_entries_for_config_entry(entity_reg, entry.entry_id):
        if item.unique_id.endswith("day_temp_offset"):
            entity_reg.async_update_entity(
                item.entity_id, disabled_by=er.RegistryEntryDisabler.USER
            )
    sec_one = _build_fine_offsets_section(
        entity_reg,
        entry,
        labels=t_section("en", "dashboard"),
        column_span=2,
    )
    assert sec_one is not None
    tiles_one = _non_manual_tiles(sec_one)
    assert [t["grid_options"]["columns"] for t in tiles_one] == ["full"]

    # Disabling Climate + 1 offset leaves 2 Offsets -> flush 12+12 (24 cols)
    for item in er.async_entries_for_config_entry(entity_reg, entry.entry_id):
        if item.unique_id.endswith(("day_temp_offset", "night_temp_offset")):
            entity_reg.async_update_entity(item.entity_id, disabled_by=None)
        elif item.unique_id.endswith("growbox_climate"):
            entity_reg.async_update_entity(
                item.entity_id, disabled_by=er.RegistryEntryDisabler.USER
            )
    sec_two_off = _build_fine_offsets_section(
        entity_reg,
        entry,
        labels=t_section("en", "dashboard"),
        column_span=2,
    )
    assert sec_two_off is not None
    tiles_two_off = _non_manual_tiles(sec_two_off)
    assert [t["grid_options"]["columns"] for t in tiles_two_off] == [12, 12]

    # Re-enabling Climate with 2 Offsets leaves 3 total tiles -> flush 8+8+8 (24 cols)
    for item in er.async_entries_for_config_entry(entity_reg, entry.entry_id):
        if item.unique_id.endswith("growbox_climate"):
            entity_reg.async_update_entity(item.entity_id, disabled_by=None)
    sec_three = _build_fine_offsets_section(
        entity_reg,
        entry,
        labels=t_section("en", "dashboard"),
        column_span=2,
    )
    assert sec_three is not None
    tiles_three = _non_manual_tiles(sec_three)
    assert [t["grid_options"]["columns"] for t in tiles_three] == [8, 8, 8]

    assert await hass.config_entries.async_unload(entry.entry_id)


def _make_prec_tent_dash_entry() -> MockConfigEntry:
    """Build ``Tent-1`` with flowering and veg phase recipes for dashboard sync/precedence tests."""
    return make_growbox_entry(
        entry_id="01KRAUTPRECDASH0000001",
        unique_id="prec_tent_dash",
        name="Tent-1",
        temp_sensors=("sensor.prec_t",),
        humidity_sensors=("sensor.prec_h",),
        exhaust_fan="fan.prec_ex",
        carbon_filter_installed=True,
        initial_phase="early_flower",
        operating_mode="autopilot",
        subentries_data=[
            {
                "subentry_id": "rec_flower_1",
                "subentry_type": SUBENTRY_TYPE_PHASE_RECIPE,
                "title": "Flower Boost",
                "unique_id": "rec_flower_1",
                "data": MappingProxyType(
                    {
                        CONF_RECIPE_NAME: "Flower Boost",
                        CONF_BASE_PHASE: "early_flower",
                    }
                ),
            },
            {
                "subentry_id": "rec_veg_1",
                "subentry_type": SUBENTRY_TYPE_PHASE_RECIPE,
                "title": "Veg Boost",
                "unique_id": "rec_veg_1",
                "data": MappingProxyType(
                    {
                        CONF_RECIPE_NAME: "Veg Boost",
                        CONF_BASE_PHASE: "early_veg",
                    }
                ),
            },
        ],
    )


async def test_dashboard_panel_sync_reload_guard_and_entity_registry_updates(
    hass: HomeAssistant,
) -> None:
    """Verify no empty reload flash, no panel-event spam, and coalesced ER/option live sync."""
    # Empty dashboard fallback carries mdi:sprout icon
    empty_dash = build_dashboard_config(hass, language="en")
    assert empty_dash["views"][0]["icon"] == "mdi:sprout"

    hass.data[LOVELACE_DATA] = _make_lovelace_data()
    panel_events: list[Event[dict[str, object]]] = []
    lovelace_events: list[Event[dict[str, object]]] = []
    hass.bus.async_listen("panels_updated", panel_events.append)
    hass.bus.async_listen("lovelace_updated", lovelace_events.append)

    hass.states.async_set("sensor.prec_t", "24.0")
    hass.states.async_set("sensor.prec_h", "55.0")
    hass.states.async_set("fan.prec_ex", "on", {"percentage": 40})
    t_dash = _make_prec_tent_dash_entry()
    t_dash.add_to_hass(hass)
    assert await hass.config_entries.async_setup(t_dash.entry_id)
    await hass.async_block_till_done()

    # Initial setup fires EVENT_PANELS_UPDATED twice: once when HA's built-in calendar component
    # registers its sidebar panel on first Platform.CALENDAR load, and once for KrautControl.
    # Routine syncs must not re-fire it.
    assert len(panel_events) == 2
    panel_events.clear()
    lovelace_events.clear()
    await async_sync_sidebar_dashboard(hass)
    await hass.async_block_till_done()
    assert panel_events == []
    assert len(lovelace_events) == 1

    # Mid-reload UNLOAD_IN_PROGRESS keeps panel alive without broadcasting lovelace_updated early.
    lovelace_events.clear()
    t_dash.mock_state(hass, config_entries.ConfigEntryState.UNLOAD_IN_PROGRESS)
    await async_sync_sidebar_dashboard(hass, unloading_entry_id=t_dash.entry_id)
    await hass.async_block_till_done()
    assert lovelace_events == []
    t_dash.mock_state(hass, config_entries.ConfigEntryState.LOADED)

    # Enabling carbon_filter_wear_hours in EntityRegistry triggers coalesced lovelace_updated;
    # foreign platform updates or non-dashboard metadata updates (e.g. icon) are ignored.
    ent_reg = er.async_get(hass)
    akf_eid = ent_reg.async_get_entity_id(
        "sensor", DOMAIN, entity_unique_id(t_dash.entry_id, "carbon_filter_wear_hours")
    )
    assert akf_eid is not None
    foreign = ent_reg.async_get_or_create("sensor", "other_integration", "foreign_1")
    lovelace_events.clear()
    ent_reg.async_update_entity(foreign.entity_id, name="Foreign Renamed")
    ent_reg.async_update_entity(akf_eid, icon="mdi:air-filter")
    await hass.async_block_till_done()
    assert lovelace_events == []

    ent_reg.async_update_entity(akf_eid, disabled_by=None)
    await hass.async_block_till_done()
    assert len(lovelace_events) == 1

    # Leaf-temperature offset and active-run genetics edits refresh the sidebar dashboard.
    lovelace_events.clear()
    await t_dash.runtime_data.coordinator.async_update_option_value(
        CONF_DAY_LEAF_TEMP_OFFSET_C, -2.0
    )
    await hass.async_block_till_done()
    assert len(lovelace_events) >= 1

    lovelace_events.clear()
    await t_dash.runtime_data.coordinator.async_update_run_metadata(genetics_type="autoflower")
    await hass.async_block_till_done()
    assert len(lovelace_events) >= 1

    assert await hass.config_entries.async_unload(t_dash.entry_id)


async def test_dashboard_entry_precedence_recipe_badges_fallbacks_and_export(
    hass: HomeAssistant,
) -> None:
    """Verify exact name resolution, recipe badge visibility, sparse fallbacks, and YAML export."""
    hass.states.async_set("sensor.prec_t", "24.0")
    hass.states.async_set("sensor.prec_h", "55.0")
    hass.states.async_set("fan.prec_ex", "on", {"percentage": 40})
    t_dash = _make_prec_tent_dash_entry()
    t_dash.add_to_hass(hass)
    assert await hass.config_entries.async_setup(t_dash.entry_id)
    await hass.async_block_till_done()

    # Second tent named "Tent 1" (same slug as "Tent-1") resolves accurately by exact name.
    t_space = make_growbox_entry(
        entry_id="01KRAUTPRECSPACE000002",
        unique_id="prec_tent_space",
        name="Tent 1",
        temp_sensors=("sensor.prec_t",),
        humidity_sensors=("sensor.prec_h",),
        initial_phase="drying",
        operating_mode="autopilot",
    )
    t_space.add_to_hass(hass)
    assert await hass.config_entries.async_setup(t_space.entry_id)
    await hass.async_block_till_done()
    resolved_space = _resolve_entry_in_list([t_dash, t_space], growbox="Tent 1")
    resolved_dash = _resolve_entry_in_list([t_dash, t_space], growbox="Tent-1")
    resolved_id = _resolve_entry_in_list([t_dash, t_space], growbox=t_space.entry_id)
    assert resolved_space is not None and resolved_space.entry_id == t_space.entry_id
    assert resolved_dash is not None and resolved_dash.entry_id == t_dash.entry_id
    assert resolved_id is not None and resolved_id.entry_id == t_space.entry_id

    # Strategy dashboard cards carry consistent language, journal_path, field_guide_path, and
    # custom flowering recipe states in the Canopy ΔT dew-point spread badge visibility.
    dash_de = build_dashboard_config(hass, language="de")
    tent1_view = next(v for v in dash_de["views"] if v["title"] == "Tent-1")
    tent1_journal = next(v for v in dash_de["views"] if v["path"] == "tent_1-journal")
    tent2_view = next(v for v in dash_de["views"] if v["title"] == "Tent 1")
    t1_status = next(
        c
        for c in tent1_view["sections"][0]["cards"]
        if c.get("type") == "custom:kraut-control-status-card"
    )
    assert t1_status["language"] == "de"
    assert t1_status["field_guide_path"] == "field-guide"
    t1_canopy_badge_conds = tent1_view["sections"][1]["cards"][0]["badges"][0]["visibility"][0][
        "conditions"
    ]
    cond_states = {c.get("state") for c in t1_canopy_badge_conds if c.get("condition") == "state"}
    assert "recipe:rec_flower_1" in cond_states
    assert "recipe:rec_veg_1" not in cond_states

    t1_tip_card = next(
        c
        for sec in tent1_journal["sections"]
        for c in sec["cards"]
        if c.get("type") == "custom:kraut-control-phase-tip-card"
    )
    assert t1_tip_card["field_guide_path"] == "field-guide"

    t2_curing = next(
        c
        for sec in tent2_view["sections"]
        for c in sec["cards"]
        if c.get("type") == "custom:kraut-control-curing-card"
    )
    assert t2_curing["journal_path"] == f"{tent2_view['path']}-journal"

    # Disabling all canopy sensors omits the Canopy section (no orphan heading);
    # monitor-only tents still populate Devices & Control with Regulated Devices (Climate Sensors),
    # while a truly empty entry (no adapters and no climate probes) falls back to markdown.
    ent_reg = er.async_get(hass)
    for item in er.async_entries_for_config_entry(ent_reg, t_space.entry_id):
        if item.unique_id.endswith(("leaf_vpd", "canopy_temperature", "canopy_humidity")):
            ent_reg.async_update_entity(item.entity_id, disabled_by=er.RegistryEntryDisabler.USER)
    dash_sparse = build_dashboard_config(hass, language="en")
    t2_sparse_view = next(v for v in dash_sparse["views"] if v["title"] == "Tent 1")
    assert all(
        sec["cards"][0].get("heading") != "Canopy & Leaf VPD" for sec in t2_sparse_view["sections"]
    )
    t2_sparse_dev = next(
        v for v in dash_sparse["views"] if v["path"] == f"{t2_sparse_view['path']}-devices"
    )
    # Both monitor-only and actuated tents show Regulated Devices with an Activity heading button
    # and get their own <growbox>-activity subview without native logbook cards.
    assert len(t2_sparse_dev["sections"]) == 1
    assert t2_sparse_dev["sections"][0]["cards"][1]["type"] == "custom:kraut-control-actuators-card"
    assert t2_sparse_dev["sections"][0]["cards"][0]["badges"][0]["type"] == "button"
    assert any(v["path"] == f"{t2_sparse_view['path']}-activity" for v in dash_sparse["views"])
    t1_dev = next(v for v in dash_sparse["views"] if v["path"] == "tent_1-devices")
    assert len(t1_dev["sections"]) == 1
    assert t1_dev["sections"][0]["cards"][0]["badges"][0]["tap_action"]["navigation_path"] == (
        "tent_1-activity"
    )
    assert any(v["path"] == "tent_1-activity" for v in dash_sparse["views"])

    hass.config_entries.async_update_entry(
        t_space,
        data={
            **t_space.data,
            "temp_sensors": [],
            "humidity_sensors": [],
        },
    )
    for item in er.async_entries_for_config_entry(ent_reg, t_space.entry_id):
        if item.unique_id.endswith("_status"):
            ent_reg.async_update_entity(item.entity_id, disabled_by=er.RegistryEntryDisabler.USER)
    t2_empty_dev = build_view_config(hass, view="devices", growbox="Tent 1", language="en")
    assert len(t2_empty_dev["sections"]) == 1
    assert t2_empty_dev["sections"][0]["cards"][0]["type"] == "markdown"

    # Explicit unknown growbox on field_guide view/section returns not-found fallback.
    fg_missing_v = build_view_config(hass, view="field_guide", growbox="Ghost", language="en")
    assert "Ghost" in fg_missing_v["sections"][0]["cards"][0]["content"]
    fg_missing_s = build_section_config(hass, section="field_guide", growbox="Ghost", language="en")
    assert "Ghost" in fg_missing_s["cards"][0]["content"]

    # Unknown section fallback lists `overview`.
    unk_sec = build_section_config(hass, section="nope", growbox="Tent-1", language="en")
    assert "`overview`" in unk_sec["cards"][0]["content"]

    # export_dashboard_config service supports language override and calls build_dashboard_config once.
    with patch(
        "custom_components.kraut_control.services.runs.build_dashboard_config",
        wraps=build_dashboard_config,
    ) as build_spy:
        res = await hass.services.async_call(
            DOMAIN,
            SERVICE_EXPORT_DASHBOARD_CONFIG,
            {"format": "yaml", "language": "de"},
            blocking=True,
            return_response=True,
        )
    assert build_spy.call_count == 1
    assert isinstance(res, dict)
    assert res["format"] == "yaml"
    assert "Alle Growboxen" in str(res["yaml"])

    # Disable sidebar & guide on both tents -> field_guide_path becomes None cleanly.
    for entry in (t_dash, t_space):
        hass.config_entries.async_update_entry(
            entry,
            options={
                **entry.options,
                CONF_REGISTER_SIDEBAR_DASHBOARD: False,
                CONF_SHOW_FIELD_GUIDE: False,
            },
        )
    await hass.async_block_till_done()
    dash_no_guide = build_dashboard_config(hass, language="en")
    ov_card = dash_no_guide["views"][0]["sections"][1]["cards"][0]
    assert ov_card["field_guide_path"] is None

    assert await hass.config_entries.async_unload(t_dash.entry_id)
    assert await hass.config_entries.async_unload(t_space.entry_id)


async def test_dashboard_column_rebalancing_topologies_and_edge_branches(
    hass: HomeAssistant,
) -> None:
    """Verify balanced 3-column growbox placement across all optional subsystem combinations."""
    hass.states.async_set("sensor.reb_t", "24.0")
    hass.states.async_set("sensor.reb_h", "55.0")
    hass.states.async_set("light.reb_led", "on", {"brightness": 200})
    hass.states.async_set("camera.reb_cam", "idle")
    hass.states.async_set("sensor.reb_jar_rh", "60.0")
    hass.states.async_set("switch.reb_pump", "off")
    hass.states.async_set("switch.reb_pump_2", "off")

    # 1) Light + Camera + Drying/Curing (no Irrigation) -> Drying/Curing sits in Col 2 under Chart
    light_entry = make_growbox_entry(
        name="Rebal Light",
        temp_sensors=("sensor.reb_t",),
        humidity_sensors=("sensor.reb_h",),
        grow_light="light.reb_led",
        options={CONF_TENT_CAMERAS: [{"entity_id": "camera.reb_cam"}]},
        initial_phase="early_flower",
    )
    light_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(light_entry.entry_id)
    await hass.async_block_till_done()

    jar_sub = await hass.config_entries.subentries.async_init(
        (light_entry.entry_id, SUBENTRY_TYPE_CURING_CONTAINER),
        context={"source": "user"},
    )
    assert jar_sub.get("type") == FlowResultType.FORM, jar_sub
    jar_done = await hass.config_entries.subentries.async_configure(
        str(jar_sub["flow_id"]),
        {
            CONF_CONTAINER_NAME: "Rebal Jar",
            CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.reb_jar_rh",
        },
    )
    assert jar_done.get("type") == FlowResultType.CREATE_ENTRY, jar_done
    await hass.async_block_till_done()

    view_lc_cure = build_view_config(hass, view="growbox", growbox="Rebal Light", language="en")
    assert len(view_lc_cure["sections"]) == 3
    assert any(
        c.get("type") == "custom:kraut-control-curing-card"
        for c in view_lc_cure["sections"][1]["cards"]
    )
    assert view_lc_cure["sections"][2]["cards"][-1]["type"] == "custom:kraut-control-camera-card"

    # 2) Add Irrigation too -> Col 2 keeps Irrigation, Col 3 keeps Camera, Drying/Curing wraps cleanly
    irr_sub = await hass.config_entries.subentries.async_init(
        (light_entry.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": "user"},
    )
    assert irr_sub.get("type") == FlowResultType.FORM, irr_sub
    irr_done = await hass.config_entries.subentries.async_configure(
        str(irr_sub["flow_id"]),
        {
            CONF_ZONE_NAME: "Rebal Zone",
            CONF_IRRIGATION_ACTUATOR: "switch.reb_pump",
            CONF_SUBSTRATE_TYPE: "standard_soil",
            CONF_IRRIGATION_MODE: "interval",
        },
    )
    assert irr_done.get("type") == FlowResultType.CREATE_ENTRY, irr_done
    await hass.async_block_till_done()

    view_all = build_view_config(hass, view="growbox", growbox="Rebal Light", language="en")
    assert len(view_all["sections"]) == 4
    assert any(
        c.get("type") == "custom:kraut-control-irrigation-card"
        for c in view_all["sections"][1]["cards"]
    )
    assert view_all["sections"][2]["cards"][-1]["type"] == "custom:kraut-control-camera-card"
    assert view_all["sections"][3]["cards"][1]["type"] == "custom:kraut-control-curing-card"

    # 2b) Entering Drying/Curing promotes Drying & Curing into Col 2 beneath Canopy & Leaf VPD
    #     and demotes idle Irrigation to Section 4 (never demoting Drying & Curing below Camera/Irrigation!)
    await light_entry.runtime_data.coordinator.async_select_phase_option("drying")
    await hass.async_block_till_done()
    view_drying_all = build_view_config(hass, view="growbox", growbox="Rebal Light", language="en")
    assert len(view_drying_all["sections"]) == 4
    assert any(
        c.get("type") == "custom:kraut-control-curing-card"
        for c in view_drying_all["sections"][1]["cards"]
    )
    assert view_drying_all["sections"][2]["cards"][-1]["type"] == "custom:kraut-control-camera-card"
    assert (
        view_drying_all["sections"][3]["cards"][1]["type"] == "custom:kraut-control-irrigation-card"
    )
    # Without a camera during Drying, Drying & Curing stays in Col 2 while Irrigation moves to Col 3
    hass.config_entries.async_update_entry(
        light_entry,
        options={k: v for k, v in light_entry.options.items() if k != CONF_TENT_CAMERAS},
    )
    await hass.async_block_till_done()
    view_drying_no_cam = build_view_config(
        hass, view="growbox", growbox="Rebal Light", language="en"
    )
    assert len(view_drying_no_cam["sections"]) == 3
    assert any(
        c.get("type") == "custom:kraut-control-curing-card"
        for c in view_drying_no_cam["sections"][1]["cards"]
    )
    assert any(
        c.get("type") == "custom:kraut-control-irrigation-card"
        for c in view_drying_no_cam["sections"][2]["cards"]
    )
    # Restore camera & early_flower for subsequent assertions
    hass.config_entries.async_update_entry(
        light_entry,
        options={**light_entry.options, CONF_TENT_CAMERAS: [{"entity_id": "camera.reb_cam"}]},
    )
    await light_entry.runtime_data.coordinator.async_select_phase_option("early_flower")
    await hass.async_block_till_done()

    # 3) Lightless tent with Irrigation only -> Irrigation moves into Column 3
    lightless = make_growbox_entry(
        name="Rebal Lightless",
        temp_sensors=("sensor.reb_t",),
        humidity_sensors=("sensor.reb_h",),
        initial_phase="early_veg",
    )
    lightless.add_to_hass(hass)
    assert await hass.config_entries.async_setup(lightless.entry_id)
    await hass.async_block_till_done()

    irr2 = await hass.config_entries.subentries.async_init(
        (lightless.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": "user"},
    )
    assert irr2.get("type") == FlowResultType.FORM, irr2
    irr2_done = await hass.config_entries.subentries.async_configure(
        str(irr2["flow_id"]),
        {
            CONF_ZONE_NAME: "Lightless Zone",
            CONF_IRRIGATION_ACTUATOR: "switch.reb_pump_2",
            CONF_SUBSTRATE_TYPE: "standard_soil",
            CONF_IRRIGATION_MODE: "interval",
        },
    )
    assert irr2_done.get("type") == FlowResultType.CREATE_ENTRY, irr2_done
    await hass.async_block_till_done()

    view_ll_irr = build_view_config(hass, view="growbox", growbox="Rebal Lightless", language="en")
    assert len(view_ll_irr["sections"]) == 3
    assert view_ll_irr["sections"][2]["cards"][1]["type"] == "custom:kraut-control-irrigation-card"

    # 4) Lightless tent with Camera -> Camera section (heading + compact card) lands in Column 3
    #    and Irrigation returns to Column 2; disabling sidebar omits dangling journal_path.
    hass.config_entries.async_update_entry(
        lightless,
        options={**lightless.options, CONF_TENT_CAMERAS: [{"entity_id": "camera.reb_cam"}]},
    )
    await hass.async_block_till_done()
    view_ll_cam = build_view_config(hass, view="growbox", growbox="Rebal Lightless", language="en")
    assert len(view_ll_cam["sections"]) == 3
    assert any(
        c.get("type") == "custom:kraut-control-irrigation-card"
        for c in view_ll_cam["sections"][1]["cards"]
    )
    assert view_ll_cam["sections"][2]["cards"][0]["type"] == "heading"
    assert view_ll_cam["sections"][2]["cards"][0]["heading"] == "Tent camera"
    assert view_ll_cam["sections"][2]["cards"][-1]["type"] == "custom:kraut-control-camera-card"
    assert view_ll_cam["sections"][2]["cards"][-1]["show_header"] is False

    # 5) Lightless tent with PPFD sensor renders DLI tile under Lighting (never a heading-only section)
    hass.states.async_set("sensor.reb_ppfd", "450.0")
    hass.config_entries.async_update_entry(
        lightless,
        options={
            CONF_PPFD_SENSOR: "sensor.reb_ppfd",
            CONF_TENT_CAMERAS: [{"entity_id": "camera.reb_cam"}],
            CONF_REGISTER_SIDEBAR_DASHBOARD: False,
        },
    )
    await hass.async_block_till_done()
    ll_lighting = build_section_config(
        hass, section="lighting", growbox="Rebal Lightless", language="en"
    )
    assert len(ll_lighting["cards"]) == 2
    assert ll_lighting["cards"][0]["type"] == "heading"
    assert "badges" not in ll_lighting["cards"][0]
    assert ll_lighting["cards"][1]["type"] == "tile"
    assert ll_lighting["cards"][1]["entity"].endswith("_daily_light_integral_dli")

    # Standalone section: camera omits journal_path when sidebar dashboard is disabled on all entries
    hass.config_entries.async_update_entry(
        light_entry,
        options={**light_entry.options, CONF_REGISTER_SIDEBAR_DASHBOARD: False},
    )
    await hass.async_block_till_done()
    cam_no_sidebar = build_section_config(
        hass, section="camera", growbox="Rebal Lightless", language="en"
    )
    assert "journal_path" not in cam_no_sidebar["cards"][1]

    # Standalone view: growbox omits nav_card, run heading tap_action, run navigation_path, and
    # lung_room_path when sidebar is disabled; emits absolute /kraut-control/... paths when enabled.
    lr_reb = await hass.config_entries.subentries.async_init(
        (light_entry.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    assert lr_reb.get("type") == FlowResultType.FORM, lr_reb
    lr_reb_done = await hass.config_entries.subentries.async_configure(
        str(lr_reb["flow_id"]),
        {
            CONF_ROOM_NAME: "Rebal Room",
            CONF_ROOM_TEMP_SENSORS: ["sensor.reb_t"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.reb_h"],
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MAX_ROOM_RH_PCT: 62.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    assert lr_reb_done.get("type") == FlowResultType.CREATE_ENTRY, lr_reb_done
    await hass.async_block_till_done()

    standalone_no_sb = build_view_config(hass, view="growbox", growbox="Rebal Light", language="en")
    no_sb_cards = standalone_no_sb["sections"][0]["cards"]
    no_sb_status = next(
        c for c in no_sb_cards if c.get("type") == "custom:kraut-control-status-card"
    )
    assert "lung_room_path" not in no_sb_status
    assert all(c.get("type") != "custom:kraut-control-nav-card" for c in no_sb_cards)
    no_sb_run_heading = next(c for c in no_sb_cards if c.get("heading") == "Run & journal")
    assert "tap_action" not in no_sb_run_heading
    no_sb_run_card = next(
        c for c in no_sb_cards if c.get("type") == "custom:kraut-control-run-card"
    )
    assert "navigation_path" not in no_sb_run_card

    hass.config_entries.async_update_entry(
        light_entry,
        options={**light_entry.options, CONF_REGISTER_SIDEBAR_DASHBOARD: True},
    )
    await hass.async_block_till_done()
    standalone_sb = build_view_config(hass, view="growbox", growbox="Rebal Light", language="en")
    sb_cards = standalone_sb["sections"][0]["cards"]
    sb_status = next(c for c in sb_cards if c.get("type") == "custom:kraut-control-status-card")
    assert sb_status["lung_room_path"] == "/kraut-control/lung-rooms"
    sb_run_heading = next(c for c in sb_cards if c.get("heading") == "Run & journal")
    assert sb_run_heading["tap_action"]["navigation_path"] == "/kraut-control/rebal_light-journal"
    sb_run_card = next(c for c in sb_cards if c.get("type") == "custom:kraut-control-run-card")
    assert sb_run_card["navigation_path"] == "/kraut-control/rebal_light-journal"

    # 5b) Settings tab hidden for non-admin WS users & when include_settings=False
    non_admin_dash = build_dashboard_config(hass, language="en", include_settings=False)
    assert all(v["path"] != "settings" for v in non_admin_dash["views"])

    non_admin_conn = FakeWsConnection(is_admin=False)
    _ws_handle_dashboard_config(
        hass,
        as_ws_conn(non_admin_conn),
        {"id": 101, "type": "kraut_control/dashboard_config", "language": "en"},
    )
    assert all(v["path"] != "settings" for v in non_admin_conn.results[0][1]["views"])
    none_user_conn = FakeWsConnection(is_admin=None)
    _ws_handle_dashboard_config(
        hass,
        as_ws_conn(none_user_conn),
        {"id": 102, "type": "kraut_control/dashboard_config", "language": "en"},
    )
    assert all(v["path"] != "settings" for v in none_user_conn.results[0][1]["views"])
    admin_conn = FakeWsConnection(is_admin=True)
    _ws_handle_dashboard_config(
        hass,
        as_ws_conn(admin_conn),
        {"id": 103, "type": "kraut_control/dashboard_config", "language": "en"},
    )
    assert admin_conn.results[0][1]["views"][-1]["path"] == "settings"

    # 6) column_span=2 forwarded through WS handler produces 24-column packing for section: offsets
    offsets_conn = FakeWsConnection(is_admin=True)
    _ws_handle_dashboard_config(
        hass,
        as_ws_conn(offsets_conn),
        {
            "id": 99,
            "type": "kraut_control/dashboard_config",
            "section": "offsets",
            "growbox": "Rebal Light",
            "column_span": 2,
            "language": "en",
        },
    )
    assert offsets_conn.results[0][0] == 99
    offsets_payload = offsets_conn.results[0][1]
    assert offsets_payload["column_span"] == 2
    assert all(
        c["grid_options"]["columns"] == 12
        for c in offsets_payload["cards"]
        if c.get("type") == "tile"
    )

    # 7) Single-string sensor data stays consistent across _has_tent_climate_sensors and read_sensor_list
    single_samples = read_sensor_list(hass, "sensor.reb_t", is_temperature=True)
    assert len(single_samples) == 1
    assert single_samples[0].sensor_id == "sensor.reb_t"

    # 8) Helper edge branches: string sensor data and lung_room scope without room_adapters
    labels = t_section("en", "dashboard")
    assert (
        _build_actuators_section(
            light_entry,
            name="Rebal Light",
            labels=labels,
            language="en",
            scope="lung_room",
        )
        is None
    )
    single_str_entry = make_growbox_entry(
        name="Single Str Probe",
        extra_data={"temp_sensors": "sensor.single_str"},
    )
    assert _has_tent_climate_sensors(single_str_entry)

    assert await hass.config_entries.async_unload(light_entry.entry_id)
    assert await hass.config_entries.async_unload(lightless.entry_id)


async def test_monitor_only_tent_layout_and_lung_room_context_links_fallback(
    hass: HomeAssistant,
) -> None:
    """Monitor-only tents omit Pause 30 min, use max_columns=2, and Lung Room falls back cleanly."""
    hass.states.async_set("sensor.mon_t", "23.5")
    hass.states.async_set("sensor.mon_h", "54.0")
    hass.states.async_set("sensor.mon_rt", "20.8")
    hass.states.async_set("sensor.mon_rh", "46.5")
    mon = make_growbox_entry(
        name="Monitor Tent",
        temp_sensors=("sensor.mon_t",),
        humidity_sensors=("sensor.mon_h",),
        initial_phase="early_veg",
        operating_mode="advisor",
        subentries_data=[
            {
                "subentry_id": "01KRAUTMONLR0000000001",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Study Room",
                "unique_id": "study_room",
                "data": {
                    CONF_ROOM_NAME: "Study Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.mon_rt"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.mon_rh"],
                    CONF_MAX_ROOM_RH_PCT: 62.0,
                },
            }
        ],
    )
    mon.add_to_hass(hass)
    assert await hass.config_entries.async_setup(mon.entry_id)
    await hass.async_block_till_done()

    assert not mon.runtime_data.coordinator.adapters
    dash = build_dashboard_config(hass, language="en")
    mon_view = next(v for v in dash["views"] if v["title"] == "Monitor Tent")
    # 2 active sections (Cockpit + Canopy & Leaf VPD) -> balanced 2-column desktop layout
    assert len(mon_view["sections"]) == 2
    assert mon_view["max_columns"] == 2
    cockpit_cards = mon_view["sections"][0]["cards"]
    cockpit_eids = [c.get("entity") for c in cockpit_cards if isinstance(c.get("entity"), str)]
    assert "button.monitor_tent_maintenance_pause_30_min" not in cockpit_eids
    assert "select.monitor_tent_operating_mode" in cockpit_eids
    assert "select.monitor_tent_growth_phase" in cockpit_eids

    # Built-in Lung Room status card has static context_links and NEVER show_telemetry
    lr_view = next(v for v in dash["views"] if v["path"] == "lung-rooms")
    lr_status = next(
        c
        for c in lr_view["sections"][0]["cards"]
        if c.get("type") == "custom:kraut-control-status-card"
    )
    assert lr_status["context_links"] == [{"label": "Monitor Tent", "path": "monitor_tent"}]
    assert "Monitor Tent" in lr_status["context_subtitle"]
    assert "show_telemetry" not in lr_status

    # Direct _build_lung_rooms_view call with missing entry_id in entry_paths skips cleanly
    direct_lr = _build_lung_rooms_view(
        er.async_get(hass),
        [mon],
        labels=t_section("en", "dashboard"),
        language="en",
        entry_paths={"other_id": "other"},
    )
    direct_status = next(
        c
        for c in direct_lr["sections"][0]["cards"]
        if c.get("type") == "custom:kraut-control-status-card"
    )
    assert "context_links" not in direct_status
    assert "Monitor Tent" in direct_status["context_subtitle"]

    # Standalone Lung Room view with sidebar disabled omits context_links & falls back to subtitle
    hass.config_entries.async_update_entry(
        mon,
        options={**mon.options, CONF_REGISTER_SIDEBAR_DASHBOARD: False},
    )
    await hass.async_block_till_done()
    standalone_no_sb = build_view_config(hass, view="lung_rooms", language="en")
    no_sb_status = next(
        c
        for c in standalone_no_sb["sections"][0]["cards"]
        if c.get("type") == "custom:kraut-control-status-card"
    )
    assert "context_links" not in no_sb_status
    assert "Monitor Tent" in no_sb_status["context_subtitle"]

    assert await hass.config_entries.async_unload(mon.entry_id)


async def test_four_growboxes_compact_utility_tabs(hass: HomeAssistant) -> None:
    """With 4+ growboxes, compact utility tabs to icon-only while keeping Overview & tents titled."""
    entries = []
    for idx in range(1, 5):
        t_eid = f"sensor.multi4_t{idx}"
        h_eid = f"sensor.multi4_h{idx}"
        hass.states.async_set(t_eid, "24.0")
        hass.states.async_set(h_eid, "55.0")
        subentries = (
            [
                {
                    "subentry_id": "01KRAUTMULTI4LR0000001",
                    "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                    "title": "Shared Room",
                    "unique_id": "shared_room",
                    "data": {
                        CONF_ROOM_NAME: "Shared Room",
                        CONF_ROOM_TEMP_SENSORS: [t_eid],
                        CONF_ROOM_HUMIDITY_SENSORS: [h_eid],
                        CONF_MAX_ROOM_RH_PCT: 62.0,
                    },
                }
            ]
            if idx == 1
            else None
        )
        entry = make_growbox_entry(
            name=f"Tent {idx}",
            temp_sensors=(t_eid,),
            humidity_sensors=(h_eid,),
            subentries_data=subentries,
        )
        entries.append(entry)

    # With 3 growboxes, every top-level tab retains show_icon_and_title=True.
    for entry in entries[:3]:
        entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entries[0].entry_id)
    await hass.async_block_till_done()

    dash_3 = build_dashboard_config(hass, language="en", include_settings=True)
    top_3 = {v["path"]: v for v in dash_3["views"] if not v.get("subview")}
    assert {"overview", "tent_1", "tent_2", "tent_3", "lung-rooms", "field-guide", "settings"} <= (
        top_3.keys()
    )
    for path, view in top_3.items():
        expected_titled = path != "settings"
        assert view.get("show_icon_and_title") is expected_titled, (
            f"3-tent {path} show_icon_and_title mismatch"
        )

    # Once a 4th growbox is loaded, utility tabs switch to icon-only while Overview & tents stay titled.
    entries[3].add_to_hass(hass)
    assert await hass.config_entries.async_setup(entries[3].entry_id)
    await hass.async_block_till_done()

    dash_4 = build_dashboard_config(hass, language="en", include_settings=True)
    top_4 = {v["path"]: v for v in dash_4["views"] if not v.get("subview")}
    for titled_path in ("overview", "tent_1", "tent_2", "tent_3", "tent_4"):
        assert top_4[titled_path]["show_icon_and_title"] is True
        assert top_4[titled_path].get("icon")
        assert top_4[titled_path].get("title")
    for compact_path in ("lung-rooms", "field-guide", "settings"):
        assert top_4[compact_path]["show_icon_and_title"] is False
        assert top_4[compact_path].get("icon")
        assert top_4[compact_path].get("title")

    for entry in entries:
        assert await hass.config_entries.async_unload(entry.entry_id)


async def test_emoji_lung_rooms_room_adapter_pause_sidebar_disabled_and_non_admin_guide(
    hass: HomeAssistant,
) -> None:
    """Verify canonical emoji lung_room_key, room-adapter pause, sidebar-disabled paths, and non-admin guide."""
    hass.states.async_set("sensor.em_t1", "24.0")
    hass.states.async_set("sensor.em_h1", "55.0")
    hass.states.async_set("sensor.em_t2", "23.0")
    hass.states.async_set("sensor.em_h2", "52.0")
    hass.states.async_set("sensor.em_rt1", "20.5")
    hass.states.async_set("sensor.em_rh1", "48.0")
    hass.states.async_set("sensor.em_rt2", "19.5")
    hass.states.async_set("sensor.em_rh2", "45.0")
    hass.states.async_set("switch.em_room_dehum", "off")
    hass.states.async_set("fan.em_exh", "on", {"percentage": 40})

    # Tent 1 has no tent actuators, only a Lung Room actuator, so maintenance_pause stays visible
    e1 = make_growbox_entry(
        name="Emoji Tent 1",
        temp_sensors=("sensor.em_t1",),
        humidity_sensors=("sensor.em_h1",),
        options={CONF_REGISTER_SIDEBAR_DASHBOARD: False},
        subentries_data=[
            {
                "subentry_id": "01KRAUTEMOJIROOM000001",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "🌿",
                "unique_id": "emoji_room_1",
                "data": {
                    CONF_ROOM_NAME: "🌿",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.em_rt1"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.em_rh1"],
                    CONF_ROOM_DEHUMIDIFIER: "switch.em_room_dehum",
                    CONF_MAX_ROOM_RH_PCT: 62.0,
                },
            }
        ],
    )
    # Tent 2 has a different emoji-only Lung Room ("🔥") + exhaust/AKF for error_above verification
    e2 = make_growbox_entry(
        name="Emoji Tent 2",
        temp_sensors=("sensor.em_t2",),
        humidity_sensors=("sensor.em_h2",),
        exhaust_fan="fan.em_exh",
        extra_data={CONF_CARBON_FILTER_INSTALLED: True},
        options={CONF_REGISTER_SIDEBAR_DASHBOARD: False},
        subentries_data=[
            {
                "subentry_id": "01KRAUTEMOJIROOM000002",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "🔥",
                "unique_id": "emoji_room_2",
                "data": {
                    CONF_ROOM_NAME: "🔥",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.em_rt2"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.em_rh2"],
                    CONF_MAX_ROOM_RH_PCT: 62.0,
                },
            }
        ],
    )
    e1.add_to_hass(hass)
    e2.add_to_hass(hass)
    assert await hass.config_entries.async_setup(e1.entry_id)
    await hass.async_block_till_done()

    # Enable carbon_filter_wear_hours on Tent 2 so the entity-only AKF alert config is emitted
    ent_reg = er.async_get(hass)
    akf_ent = next(
        item
        for item in er.async_entries_for_config_entry(ent_reg, e2.entry_id)
        if item.unique_id.endswith("_carbon_filter_wear_hours")
    )
    ent_reg.async_update_entity(akf_ent.entity_id, disabled_by=None)

    # 1) Both emoji rooms stay strictly separated in Lung Rooms view (not collapsed to "growbox")
    dash_admin = build_dashboard_config(hass, language="en", include_settings=True)
    lr_view = next(v for v in dash_admin["views"] if v["path"] == "lung-rooms")
    room_headings = [
        c["heading"]
        for sec in lr_view["sections"]
        for c in sec["cards"]
        if c.get("type") == "heading" and c.get("icon") == "mdi:home-thermometer-outline"
    ]
    assert room_headings == ["🌿", "🔥"]

    # Standalone section: lung_room with room="🔥" matches ONLY "🔥" (never collides with "🌿")
    fire_sec = build_section_config(hass, section="lung_room", room="🔥", language="en")
    fire_headings = [
        c["heading"]
        for c in fire_sec["cards"]
        if c.get("type") == "heading" and c.get("icon") == "mdi:home-thermometer-outline"
    ]
    assert fire_headings == ["🔥"]

    # 2) Tent 1 (room_adapters only, zero tent adapters) keeps maintenance_pause tile
    t1_view = next(v for v in dash_admin["views"] if v["path"] == "emoji_tent_1")
    t1_cockpit = t1_view["sections"][0]["cards"]
    assert any(
        c.get("type") == "tile" and str(c.get("entity", "")).endswith("_maintenance_pause_30_min")
        for c in t1_cockpit
    )

    # 3) Built-in dashboard preserves relative devices_path & journal_path on Cockpit status-card
    #    even when sidebar_enabled=False, and AKF alert includes error_above
    t2_view = next(v for v in dash_admin["views"] if v["path"] == "emoji_tent_2")
    t2_status = next(
        c
        for c in t2_view["sections"][0]["cards"]
        if c["type"] == "custom:kraut-control-status-card"
    )
    assert t2_status["devices_path"] == "emoji_tent_2-devices"
    assert t2_status["journal_path"] == "emoji_tent_2-journal"
    akf_alert = next(a for a in t2_status["alerts"] if a["kind"] == "carbon_filter_replace")
    assert akf_alert["above"] == pytest.approx(CARBON_FILTER_WEAR_RECOMMENDED_HOURS * 0.95)
    assert akf_alert["error_above"] == pytest.approx(CARBON_FILTER_WEAR_RECOMMENDED_HOURS)

    # 4) include_settings=False omits settings_view_path on Field Guide card
    fg_admin = next(v for v in dash_admin["views"] if v["path"] == "field-guide")
    assert fg_admin["sections"][0]["cards"][0]["settings_view_path"] == "settings"

    dash_user = build_dashboard_config(hass, language="en", include_settings=False)
    fg_user = next(v for v in dash_user["views"] if v["path"] == "field-guide")
    assert "settings_view_path" not in fg_user["sections"][0]["cards"][0]

    assert await hass.config_entries.async_unload(e1.entry_id)
    assert await hass.config_entries.async_unload(e2.entry_id)


async def test_standalone_strategy_empty_settings_scoping_and_section_fallbacks(
    hass: HomeAssistant,
) -> None:
    """Verify standalone strategy empty states, settings scoping, and section fallbacks."""
    # 1) Zero loaded growboxes: field_guide stays functional; other views/sections fall back cleanly
    fg_empty_view = build_view_config(hass, view="field_guide", language="en")
    assert fg_empty_view["path"] == "field-guide"
    assert (
        fg_empty_view["sections"][0]["cards"][0]["type"] == "custom:kraut-control-field-guide-card"
    )
    fg_empty_sec = build_section_config(hass, section="field_guide", language="en")
    assert fg_empty_sec["column_span"] == 2
    assert fg_empty_sec["cards"][0]["type"] == "custom:kraut-control-field-guide-card"

    empty_view = build_view_config(hass, view="growbox", language="en")
    assert empty_view["sections"][0]["cards"][0]["type"] == "markdown"
    empty_sec = build_section_config(hass, section="cockpit", language="en")
    assert empty_sec["cards"][0]["type"] == "markdown"

    # 2) Two growboxes without Lung Rooms: test settings scoping, view/section dispatch, and fallbacks
    hass.states.async_set("sensor.strat_t", "24.0")
    hass.states.async_set("sensor.strat_h", "55.0")
    hass.states.async_set("light.strat_led", "on", {"brightness": 180})
    hass.states.async_set("fan.strat_exh", "on", {"percentage": 45, "supported_features": 1})
    hass.states.async_set("fan.strat_circ", "on", {"percentage": 35, "supported_features": 1})

    lit = make_growbox_entry(
        name="Strat Lit",
        temp_sensors=("sensor.strat_t",),
        humidity_sensors=("sensor.strat_h",),
        grow_light="light.strat_led",
        exhaust_fan="fan.strat_exh",
        initial_phase="early_flower",
    )
    unlit = make_growbox_entry(
        name="Strat Unlit",
        temp_sensors=("sensor.strat_t",),
        humidity_sensors=("sensor.strat_h",),
        circulation_fans=("fan.strat_circ",),
        initial_phase="early_veg",
    )
    lit.add_to_hass(hass)
    assert await hass.config_entries.async_setup(lit.entry_id)
    unlit.add_to_hass(hass)
    assert await hass.config_entries.async_setup(unlit.entry_id)
    await hass.async_block_till_done()

    # Settings view & section: unscoped, scoped to one growbox, and missing growbox fallback
    settings_all_v = build_view_config(hass, view="settings", language="en")
    assert settings_all_v["path"] == "settings"
    assert settings_all_v["sections"][0]["cards"][0]["scope"] == "all"
    settings_box_v = build_view_config(hass, view="settings", growbox="Strat Unlit", language="en")
    assert settings_box_v["sections"][0]["cards"][0]["scope"] == "growbox"
    assert settings_box_v["sections"][0]["cards"][0]["growbox"] == "Strat Unlit"
    settings_miss_v = build_view_config(hass, view="settings", growbox="Ghost", language="en")
    assert settings_miss_v["sections"][0]["cards"][0]["type"] == "markdown"
    assert "Ghost" in settings_miss_v["sections"][0]["cards"][0]["content"]

    settings_all_s = build_section_config(hass, section="settings", language="en")
    assert settings_all_s["cards"][0]["scope"] == "all"
    settings_box_s = build_section_config(
        hass, section="settings", growbox="Strat Lit", language="en"
    )
    assert settings_box_s["cards"][0]["scope"] == "growbox"
    assert settings_box_s["cards"][0]["growbox"] == "Strat Lit"
    settings_miss_s = build_section_config(hass, section="settings", growbox="Ghost", language="en")
    assert settings_miss_s["cards"][0]["type"] == "markdown"

    # Lung Rooms view & section without configured Lung Rooms fall back to markdown
    no_lr_view = build_view_config(hass, view="lung_rooms", language="en")
    assert no_lr_view["sections"][0]["cards"][0]["type"] == "markdown"
    no_lr_sec = build_section_config(hass, section="lung_room", language="en")
    assert no_lr_sec["cards"][0]["type"] == "markdown"

    # Field Guide view & section promote explicit growbox to index 0
    fg_focus_v = build_view_config(hass, view="field_guide", growbox="Strat Unlit", language="en")
    assert fg_focus_v["sections"][0]["cards"][0]["tent_contexts"][0]["name"] == "Strat Unlit"
    fg_focus_s = build_section_config(
        hass, section="field_guide", growbox="Strat Unlit", language="en"
    )
    assert fg_focus_s["cards"][0]["tent_contexts"][0]["name"] == "Strat Unlit"

    # Unknown view and missing growbox fallbacks
    unknown_v = build_view_config(hass, view="nonexistent_view", language="en")
    assert "nonexistent_view" in unknown_v["sections"][0]["cards"][0]["content"]
    missing_gb_v = build_view_config(hass, view="growbox", growbox="Ghost", language="en")
    assert "Ghost" in missing_gb_v["sections"][0]["cards"][0]["content"]
    missing_gb_s = build_section_config(hass, section="cockpit", growbox="Ghost", language="en")
    assert "Ghost" in missing_gb_s["cards"][0]["content"]

    # Standalone section builders: light_cycle, actuators, telemetry, journal, activity, airflow
    lc_lit = build_section_config(hass, section="light_cycle", growbox="Strat Lit", language="en")
    assert lc_lit["cards"][1]["type"] == "custom:kraut-control-light-cycle-card"
    lc_unlit = build_section_config(
        hass, section="light_cycle", growbox="Strat Unlit", language="en"
    )
    assert lc_unlit["cards"][0]["type"] == "markdown"

    act_sec = build_section_config(
        hass, section="actuators", growbox="Strat Lit", column_span=2, language="en"
    )
    assert act_sec["column_span"] == 2
    assert act_sec["cards"][1]["type"] == "custom:kraut-control-actuators-card"
    assert "scope" not in act_sec["cards"][1]

    tel_sec = build_section_config(hass, section="telemetry", growbox="Strat Lit", language="en")
    assert tel_sec["cards"][1]["type"] == "custom:kraut-control-run-card"
    jrn_sec = build_section_config(
        hass, section="journal", growbox="Strat Lit", column_span=2, language="en"
    )
    assert jrn_sec["column_span"] == 2
    assert jrn_sec["cards"][1]["type"] == "custom:kraut-control-journal-card"
    act_log_sec = build_section_config(hass, section="activity", growbox="Strat Lit", language="en")
    assert act_log_sec["cards"][1]["type"] == "custom:kraut-control-activity-card"
    assert act_log_sec["cards"][1]["scope"] == "growbox"
    assert act_log_sec["cards"][1]["growbox"] == "Strat Lit"

    # Exhaust-only and circulation-only airflow sections omit subgroup subtitles
    af_exh = build_section_config(hass, section="airflow", growbox="Strat Lit", language="en")
    assert all(c.get("heading_style") != "subtitle" for c in af_exh["cards"])
    af_circ = build_section_config(hass, section="airflow", growbox="Strat Unlit", language="en")
    assert all(c.get("heading_style") != "subtitle" for c in af_circ["cards"])

    # Disabling all energy / offset / airflow entities falls back cleanly to markdown
    ent_reg = er.async_get(hass)
    for item in er.async_entries_for_config_entry(ent_reg, unlit.entry_id):
        if item.unique_id.endswith(
            (
                "run_energy",
                "lifetime_energy",
                "run_electricity_cost",
                "projected_run_electricity_cost",
                "growbox_climate",
                "day_temp_offset",
                "night_temp_offset",
                "vpd_offset",
                "operating_mode",
                "min_circulation_speed",
                "max_circulation_speed",
                "circulation_breeze_variation",
                "quiet_hours_enabled",
            )
        ):
            ent_reg.async_update_entity(item.entity_id, disabled_by=er.RegistryEntryDisabler.USER)

    assert (
        build_section_config(hass, section="energy", growbox="Strat Unlit", language="en")["cards"][
            0
        ]["type"]
        == "markdown"
    )
    assert (
        build_section_config(hass, section="offsets", growbox="Strat Unlit", language="en")[
            "cards"
        ][0]["type"]
        == "markdown"
    )
    assert (
        build_section_config(hass, section="airflow", growbox="Strat Unlit", language="en")[
            "cards"
        ][0]["type"]
        == "markdown"
    )

    assert await hass.config_entries.async_unload(lit.entry_id)
    assert await hass.config_entries.async_unload(unlit.entry_id)


async def test_guide_context_live_telemetry_ai_check_custom_recipe_and_gating(
    hass: HomeAssistant,
    freezer: FrozenDateTimeFactory,
) -> None:
    """Verify Field Guide live telemetry, AI summary, custom recipes, and ER entity gating."""
    freezer.move_to(datetime(2026, 6, 15, 12, 0, tzinfo=dt_util.get_default_time_zone()))
    hass.states.async_set("sensor.gc_t", "25.0")
    hass.states.async_set("sensor.gc_h", "55.0")
    hass.states.async_set("sensor.gc_leaf_t", "23.2")
    hass.states.async_set("sensor.gc_ppfd", "650.0")
    hass.states.async_set("sensor.gc_rt", "21.4")
    hass.states.async_set("sensor.gc_rh", "48.6")
    hass.states.async_set("camera.gc_cam", "idle")
    hass.states.async_set("valve.gc_valve", "closed")
    hass.states.async_set("sensor.gc_vwc", "42.0")
    hass.states.async_set("sensor.gc_jar_rh", "61.5")

    ent_reg = er.async_get(hass)
    ppfd_reg = ent_reg.async_get_or_create(
        "sensor", "test_ppfd", "gc_ppfd", suggested_object_id="gc_ppfd"
    )
    hass.states.async_set(ppfd_reg.entity_id, "650.0", {"unit_of_measurement": "µmol/s/m²"})
    hass.states.async_set("light.gc_led", "on", {"brightness": 200})

    entry = make_growbox_entry(
        entry_id="01KRAUTGUIDEBOX0000001",
        unique_id="guide_ctx_box",
        name="Guide Tent",
        temp_sensors=("sensor.gc_t",),
        humidity_sensors=("sensor.gc_h",),
        grow_light="light.gc_led",
        initial_phase="early_flower",
        options={
            CONF_IR_LEAF_TEMP_SENSOR: "sensor.gc_leaf_t",
            CONF_PPFD_SENSOR: ppfd_reg.entity_id,
            CONF_AI_TASK_ENTITY: "ai_task.grow_coach",
            CONF_TENT_CAMERAS: [{"entity_id": "camera.gc_cam"}],
        },
        subentries_data=[
            {
                "subentry_id": "gc_lr_1",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Guide Room",
                "unique_id": "guide_room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Guide Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.gc_rt"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.gc_rh"],
                        CONF_MAX_ROOM_RH_PCT: 62.0,
                    }
                ),
            },
            {
                "subentry_id": "gc_irr_1",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Coco Zone",
                "unique_id": "gc_coco_zone",
                "data": MappingProxyType(
                    {
                        CONF_ZONE_NAME: "Coco Zone",
                        CONF_IRRIGATION_ACTUATOR: "valve.gc_valve",
                        CONF_SUBSTRATE_TYPE: "coco_rockwool",
                        CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
                        CONF_SOIL_MOISTURE_SENSOR: "sensor.gc_vwc",
                        CONF_PULSE_SECONDS: 25,
                    }
                ),
            },
            {
                "subentry_id": "gc_jar_1",
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Guide Jar",
                "unique_id": "gc_jar",
                "data": MappingProxyType(
                    {
                        CONF_CONTAINER_NAME: "Guide Jar",
                        CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.gc_jar_rh",
                        CONF_BURP_ALERT_RH_PCT: 64.0,
                    }
                ),
            },
            {
                "subentry_id": "gc_rec_1",
                "subentry_type": SUBENTRY_TYPE_PHASE_RECIPE,
                "title": "Custom Bloom",
                "unique_id": "gc_rec_1",
                "data": MappingProxyType(
                    {
                        CONF_RECIPE_NAME: "Custom Bloom",
                        CONF_BASE_PHASE: "early_flower",
                    }
                ),
            },
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Activate custom recipe & attach two AI journal entries so latest timestamp wins
    coord = entry.runtime_data.coordinator
    await coord.async_select_phase_option("recipe:gc_rec_1")
    coord.stored_state.current_run_journal.extend(
        [
            RunJournalEntry(
                entry_id="j_note",
                timestamp_utc=datetime(2026, 6, 15, 11, 0, tzinfo=UTC),
                run_day=5,
                phase="early_flower",
                phase_day=2,
                content="Plain note",
            ),
            RunJournalEntry(
                entry_id="j_ai_old",
                timestamp_utc=datetime(2026, 6, 15, 9, 0, tzinfo=UTC),
                run_day=5,
                phase="early_flower",
                phase_day=2,
                content="Older AI check",
                ai_metadata=AiJournalMetadata(ai_task_entity="ai_task.grow_coach"),
            ),
            RunJournalEntry(
                entry_id="j_ai_new",
                timestamp_utc=datetime(2026, 6, 15, 11, 30, tzinfo=UTC),
                run_day=5,
                phase="early_flower",
                phase_day=2,
                title="AI Check",
                content="Latest AI check",
                ai_metadata=AiJournalMetadata(ai_task_entity="ai_task.grow_coach"),
            ),
        ]
    )

    payload = build_field_guide_payload(hass, growbox="Guide Tent", language="en")
    live = payload["live_telemetry"]
    assert live["air_temp_c"] == pytest.approx(25.0)
    assert live["leaf_offset_c"] == pytest.approx(-1.8)
    assert live["ppfd"] == 650
    assert live["room_temp_c"] == pytest.approx(21.4)
    assert live["room_rh_pct"] == 49

    ctx = payload["tent_contexts"][0]
    assert ctx["ai_task_entity"] == "ai_task.grow_coach"
    assert ctx["camera_count"] == 1
    assert ctx["can_capture_snapshot_now"] is True
    assert ctx["last_ai_check"]["entry_id"] == "j_ai_new"
    assert ctx["last_ai_check"]["title"] == "AI Check"
    assert ctx["last_ai_check"]["content"] == "Latest AI check"
    assert ctx["entities"]["ppfd"] == ppfd_reg.entity_id
    assert ctx["entities"]["zones"][0]["name"] == "Coco Zone"
    assert ctx["entities"]["jars"][0]["name"] == "Guide Jar"
    assert payload["active_entries"][0]["deviations"]

    # Disabling external PPFD sensor in ER omits it from tent guide entities
    ent_reg.async_update_entity(ppfd_reg.entity_id, disabled_by=er.RegistryEntryDisabler.USER)
    ctx_no_ppfd = _build_tent_guide_context(ent_reg, entry)
    assert ctx_no_ppfd is not None
    assert "ppfd" not in cast(dict[str, object], ctx_no_ppfd["entities"])

    # Helper edge coverage: substrate enum pass-through and unloaded entry fallback
    assert _parse_substrate(SubstrateType.COCO_ROCKWOOL) is SubstrateType.COCO_ROCKWOOL
    assert _parse_substrate("nonexistent_substrate") is None
    assert await hass.config_entries.async_unload(entry.entry_id)

    assert _build_tent_guide_context(ent_reg, entry) is None
    fallback_targets = _entry_effective_targets(entry)
    assert fallback_targets.phase is GrowthPhase.EARLY_FLOWER
    empty_kwargs = _build_field_guide_kwargs(hass, ent_reg, [entry], language="en")
    assert empty_kwargs == {"language": "en", "settings_view_path": None}
    empty_kwargs_admin = _build_field_guide_kwargs(
        hass, ent_reg, [entry], language="en", include_settings=True
    )
    assert empty_kwargs_admin == {"language": "en", "settings_view_path": "settings"}


async def test_lung_room_filtering_disabled_status_and_common_helper_edges(
    hass: HomeAssistant,
) -> None:
    """Verify Lung Room filter/fallback branches and common entry/tile helper edge cases."""
    # Empty hass returns None from _resolve_entry_for_widget
    assert _resolve_entry_for_widget(hass) is None

    hass.states.async_set("sensor.cm_t", "24.0")
    hass.states.async_set("sensor.cm_h", "55.0")
    hass.states.async_set("sensor.cm_rt", "21.0")
    hass.states.async_set("sensor.cm_rh", "50.0")
    hass.states.async_set("binary_sensor.cm_win", "off")

    entry = make_growbox_entry(
        entry_id="01KRAUTCOMMONEDGE00001",
        unique_id="common_edge_tent",
        name="Alpha Tent",
        temp_sensors=("sensor.cm_t",),
        humidity_sensors=("sensor.cm_h",),
        initial_phase="early_veg",
        subentries_data=[
            {
                "subentry_id": "01KRAUTCOMMONLR0000001",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Utility Room",
                "unique_id": "utility_room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Utility Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.cm_rt"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.cm_rh"],
                        CONF_WINDOW_SENSORS: "binary_sensor.cm_win",
                        CONF_MAX_ROOM_RH_PCT: 62.0,
                    }
                ),
            }
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    ent_reg = er.async_get(hass)

    # Lung Room section: missing room returns markdown; default (no filter) picks first room;
    # single-string window_sensors is normalized into a tile
    missing_room = build_section_config(
        hass, section="lung_room", room="No Such Room", language="en"
    )
    assert missing_room["cards"][0]["type"] == "markdown"
    assert "No Such Room" in missing_room["cards"][0]["content"]

    default_lr = build_section_config(hass, section="lung_room", language="en")
    assert any(c.get("entity") == "binary_sensor.cm_win" for c in default_lr["cards"])

    # Disabling lung_room_status falls back to markdown summary card cleanly
    lr_status_eid = ent_reg.async_get_entity_id(
        "sensor",
        DOMAIN,
        entity_unique_id(entry.entry_id, "lung_room_status", subentry_id="01KRAUTCOMMONLR0000001"),
    )
    assert lr_status_eid is not None
    ent_reg.async_update_entity(lr_status_eid, disabled_by=er.RegistryEntryDisabler.USER)
    lr_fallback = build_section_config(hass, section="lung_room", language="en")
    assert any(c.get("type") == "markdown" for c in lr_fallback["cards"])

    # Common entry resolution: blank entry_id fails closed, uppercase entity_id resolves, slug matches
    assert _resolve_entry_in_list([], growbox="Alpha Tent") is None
    assert _resolve_entry_for_widget(hass, entry_id="   ") is None
    by_id = _resolve_entry_for_widget(hass, entry_id=entry.entry_id)
    assert by_id is not None and by_id.entry_id == entry.entry_id
    by_slug = _resolve_entry_for_widget(hass, growbox="alpha-tent")
    assert by_slug is not None and by_slug.entry_id == entry.entry_id
    assert _resolve_entry_for_widget(hass, growbox="!!!") is None
    mode_eid = "select.alpha_tent_operating_mode"
    by_entity = _resolve_entry_for_widget(hass, entity_id=mode_eid.upper())
    assert by_entity is not None and by_entity.entry_id == entry.entry_id
    fallback_default = _resolve_entry_for_widget(hass, entity_id="sensor.nonexistent_entity")
    assert fallback_default is not None and fallback_default.entry_id == entry.entry_id
    assert (
        _resolve_entry_for_widget(
            hass,
            entity_id="sensor.nonexistent_entity",
            growbox="Missing",
        )
        is None
    )

    # Meaningful slug, nav path blank guard, and collision counter fallback
    assert _meaningful_slug("Unknown") == "unknown"
    assert _meaningful_slug("!!!") is None
    assert _resolve_dashboard_nav_path("  /  ", standalone=True, sidebar_enabled=True) is None
    used = {"dup", "dup-abcdef", "dup-012345abcdef"}
    assert _pick_unique_view_path("dup", "012345abcdef", used) == "dup-012345abcdef-2"

    # Tile, button, action, external tile, and status card edge options
    assert _guarded_more_info_action("   ") == {"action": "more-info"}
    custom_tile = _tile_if_present(
        ent_reg,
        entry.entry_id,
        "operating_mode",
        vertical=True,
        state_content=("state", "  "),
        columns=6,
    )
    assert custom_tile[0]["vertical"] is True
    assert custom_tile[0]["state_content"] == ["state"]
    assert custom_tile[0]["grid_options"] == {"columns": 6, "rows": "auto"}

    confirm_btn = _button_tile_if_present(
        ent_reg,
        entry.entry_id,
        "resume_autopilot",
        confirmation_text="Resume now?",
    )
    assert confirm_btn[0]["tap_action"]["confirmation"] == {"text": "Resume now?"}

    ext_tile = _external_entity_tile("binary_sensor.cm_win", color="amber", columns=6)
    assert ext_tile == {
        "type": "tile",
        "entity": "binary_sensor.cm_win",
        "color": "amber",
        "grid_options": {"columns": 6, "rows": "auto"},
    }

    # Status card with show_telemetry=False, language=None, and all core alerts disabled omits alerts
    for alert_key in (
        "dark_period_light_leak",
        "device_fault",
        "sensor_degraded",
        "condensation_risk",
    ):
        aid = ent_reg.async_get_entity_id(
            "binary_sensor", DOMAIN, entity_unique_id(entry.entry_id, alert_key)
        )
        if aid is not None:
            ent_reg.async_update_entity(aid, disabled_by=er.RegistryEntryDisabler.USER)
    lr_mold_eid = ent_reg.async_get_entity_id(
        "binary_sensor",
        DOMAIN,
        entity_unique_id(
            entry.entry_id, "lung_room_mold_risk", subentry_id="01KRAUTCOMMONLR0000001"
        ),
    )
    if lr_mold_eid is not None:
        ent_reg.async_update_entity(lr_mold_eid, disabled_by=er.RegistryEntryDisabler.USER)

    minimal_status = _build_status_tiles(ent_reg, entry, show_telemetry=False, language=None)
    assert len(minimal_status) == 1
    assert "show_telemetry" not in minimal_status[0]
    assert "language" not in minimal_status[0]
    assert "alerts" not in minimal_status[0]

    assert await hass.config_entries.async_unload(entry.entry_id)


async def test_lung_room_status_card_includes_fire_shutdown_alert_first(
    hass: HomeAssistant,
) -> None:
    """Lung Room status card pins ``lung_room_fire_shutdown`` first and preserves zero-WS invariant."""
    from custom_components.kraut_control.const import CONF_ROOM_FIRE_DETECTORS

    hass.states.async_set("sensor.lrf_t", "24.0")
    hass.states.async_set("sensor.lrf_h", "55.0")
    hass.states.async_set("sensor.lrf_rt", "21.0")
    hass.states.async_set("sensor.lrf_rh", "50.0")
    hass.states.async_set("binary_sensor.lrf_smoke", "off")

    entry = make_growbox_entry(
        entry_id="01KRAUTLRFIREALERT000001",
        unique_id="lr_fire_alert_tent",
        name="LR Fire Tent",
        temp_sensors=("sensor.lrf_t",),
        humidity_sensors=("sensor.lrf_h",),
        subentries_data=[
            {
                "subentry_id": "01KRAUTLRFIRESUB00000001",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Basement Room",
                "unique_id": "lr_fire_room",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "Basement Room",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.lrf_rt"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lrf_rh"],
                        CONF_ROOM_FIRE_DETECTORS: ["binary_sensor.lrf_smoke"],
                    }
                ),
            }
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    ent_reg = er.async_get(hass)
    cfg = build_dashboard_config(hass, language="en")
    lung_view = next(v for v in cfg["views"] if v["path"] == "lung-rooms")
    room_status_card = next(
        c
        for sec in lung_view["sections"]
        for c in sec["cards"]
        if c.get("type") == "custom:kraut-control-status-card"
    )
    assert "show_telemetry" not in room_status_card
    alerts = room_status_card.get("alerts", [])
    assert len(alerts) == 2
    fire_eid = ent_reg.async_get_entity_id(
        "binary_sensor",
        DOMAIN,
        entity_unique_id(
            entry.entry_id,
            "lung_room_fire_shutdown",
            subentry_id="01KRAUTLRFIRESUB00000001",
        ),
    )
    mold_eid = ent_reg.async_get_entity_id(
        "binary_sensor",
        DOMAIN,
        entity_unique_id(
            entry.entry_id,
            "lung_room_mold_risk",
            subentry_id="01KRAUTLRFIRESUB00000001",
        ),
    )
    assert alerts[0] == {
        "entity": fire_eid,
        "kind": "fire_shutdown",
        "severity": "error",
    }
    assert alerts[1]["entity"] == mold_eid
    assert alerts[1]["kind"] == "lung_room_mold_risk"

    assert await hass.config_entries.async_unload(entry.entry_id)
