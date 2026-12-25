"""Tests for ConfigSubentryFlows: Lung Room, Irrigation, Phase Recipes, and Curing."""

from __future__ import annotations

from typing import cast

from homeassistant import config_entries
from homeassistant.const import CONF_NAME
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType

from custom_components.kraut_control.const import (
    CONF_AUTOFLOWER_HOURS_ON,
    CONF_BASE_PHASE,
    CONF_BURP_ALERT_RH_PCT,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_DAILY_MAX_SECONDS,
    CONF_DAY_TEMP_HIGH_C,
    CONF_DAY_TEMP_LOW_C,
    CONF_GENETICS_TYPE,
    CONF_HUMIDITY_SENSORS,
    CONF_INITIAL_PHASE,
    CONF_INTERVAL_HOURS,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_MAX_PULSE_WATCHDOG_SECONDS,
    CONF_MAX_ROOM_RH_PCT,
    CONF_MAX_ROOM_TEMP_C,
    CONF_MAX_ROOM_VENTILATION_PCT,
    CONF_MIN_ROOM_TEMP_C,
    CONF_MIN_ROOM_VENTILATION_PCT,
    CONF_NIGHT_TEMP_HIGH_C,
    CONF_NIGHT_TEMP_LOW_C,
    CONF_OPERATING_MODE,
    CONF_PHASE_DAY,
    CONF_PHOTOPERIOD_HOURS_ON,
    CONF_PULSE_SECONDS,
    CONF_RECIPE_NAME,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_ROOM_VENTILATION_ENTITY,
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
    CONF_ZONE_NAME,
    DOMAIN,
    IRRIGATION_MODE_INTERVAL,
    IRRIGATION_MODE_MOISTURE_AUTOPILOT,
    SECTION_IRRIGATION_SCHEDULE,
    SECTION_IRRIGATION_SENSORS,
    SECTION_LUNG_ROOM_APPLIANCES,
    SECTION_LUNG_ROOM_LIMITS,
    SECTION_LUNG_ROOM_VENTILATION,
    SECTION_RECIPE_HUMIDITY_VPD,
    SECTION_RECIPE_TEMPERATURES,
    SHARED_LUNG_ROOM_NEW,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
    SUBENTRY_TYPE_PHASE_RECIPE,
)
from custom_components.kraut_control.models import KrautControlConfigEntry

from ._helpers import create_growbox_entry, make_growbox_entry


async def _setup_shared_lung_room_tents(
    hass: HomeAssistant,
) -> tuple[
    config_entries.ConfigEntry[object],
    config_entries.ConfigEntry[object],
    config_entries.ConfigEntry[object],
    config_entries.ConfigSubentry,
]:
    """Create Veg & Flower tents sharing Basement Lung Room plus Drying Tent with Attic Room."""
    hass.states.async_set(
        "select.meltem_basement",
        "medium",
        {"options": ["inactive", "low", "medium", "high", "intensive"]},
    )
    tent_a = await create_growbox_entry(hass, "Veg Tent")
    tent_b = await create_growbox_entry(hass, "Flower Tent")
    tent_c = await create_growbox_entry(hass, "Drying Tent")

    sub_init = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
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
    await hass.config_entries.subentries.async_configure(
        str(sub_init["flow_id"]),
        {CONF_STANDBY_BASELINE_PRESET: "low"},
    )
    await hass.async_block_till_done()
    sub_a = next(iter(tent_a.subentries.values()))

    share_init = await hass.config_entries.subentries.async_init(
        (tent_b.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(share_init["flow_id"]),
        {CONF_SHARED_LUNG_ROOM_SOURCE: f"{tent_a.entry_id}:{sub_a.subentry_id}"},
    )
    await hass.async_block_till_done()

    hass.states.async_set(
        "fan.attic_preset_fan",
        "on",
        {"supported_features": 8, "preset_modes": ["eco", "low", "boost"]},
    )
    new_init = await hass.config_entries.subentries.async_init(
        (tent_c.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(new_init["flow_id"]),
        {CONF_SHARED_LUNG_ROOM_SOURCE: SHARED_LUNG_ROOM_NEW},
    )
    await hass.config_entries.subentries.async_configure(
        str(new_init["flow_id"]),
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
    await hass.config_entries.subentries.async_configure(
        str(new_init["flow_id"]),
        {CONF_STANDBY_BASELINE_PRESET: "eco"},
    )
    await hass.async_block_till_done()
    return tent_a, tent_b, tent_c, sub_a


async def test_lung_room_subentry_creation_sharing_and_fan_reconfigure(
    hass: HomeAssistant,
) -> None:
    """Verify Lung Room creation validation, 1-per-tent limit, 1-click sharing, and fan reconfigure."""
    hass.states.async_set(
        "select.meltem_basement",
        "medium",
        {"options": ["inactive", "low", "medium", "high", "intensive"]},
    )
    tent_a = await create_growbox_entry(hass, "Veg Tent")
    tent_b = await create_growbox_entry(hass, "Flower Tent")
    tent_c = await create_growbox_entry(hass, "Drying Tent")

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

    # Tent B gets the 1-click "Share existing Lung Room" prompt and links Basement Lung Room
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


async def test_lung_room_reconfigure_sibling_sync_clamping_and_dashboard_dedup(
    hass: HomeAssistant,
) -> None:
    """Verify Lung Room reconfigure sibling sync, live number clamping, and dashboard deduplication."""
    tent_a, tent_b, _tent_c, sub_a = await _setup_shared_lung_room_tents(hass)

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
    # Shared Lung Room sibling Tent B automatically synced to updated limits and ventilation
    synced_sub_b = next(iter(tent_b.subentries.values()))
    assert synced_sub_b.data[CONF_MAX_ROOM_RH_PCT] == 58.0
    assert synced_sub_b.data[CONF_MIN_ROOM_TEMP_C] == 20.0
    assert synced_sub_b.data[CONF_MAX_ROOM_TEMP_C] == 22.0
    assert synced_sub_b.data[CONF_MIN_ROOM_VENTILATION_PCT] == 15.0
    assert synced_sub_b.data[CONF_MAX_ROOM_VENTILATION_PCT] == 65.0

    # Live Lung-Room number entities clamp crossed bounds (0.5 C temp gap) and sync siblings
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

    # Shared Lung Room deduplicates across Tent A & Tent B (2 rooms -> 6 sections, not 9)
    from custom_components.kraut_control.frontend import build_dashboard_config

    shared_dash = build_dashboard_config(hass)
    lr_view = next(v for v in shared_dash["views"] if v["path"] == "lung-rooms")
    assert lr_view["title"] == "Lung Rooms"
    assert len(lr_view["sections"]) == 6
    room_status_card = next(
        c
        for c in lr_view["sections"][0]["cards"]
        if c.get("type") == "custom:kraut-control-status-card"
    )
    assert "Veg Tent" in room_status_card["context_subtitle"]
    assert "Flower Tent" in room_status_card["context_subtitle"]
    # Shared Lung Room Activity card (Col 3, including shared room actuator) + both tents' Journal Activity cards
    shared_lr_logbook = next(
        c for c in lr_view["sections"][2]["cards"] if c.get("type") == "logbook"
    )
    assert "select.meltem_basement" in shared_lr_logbook["entities"]
    shared_status_eids = [
        eid for eid in shared_lr_logbook["entities"] if eid != "select.meltem_basement"
    ]
    assert len(shared_status_eids) == 2
    veg_journal = next(v for v in shared_dash["views"] if v["path"] == "veg_tent-journal")
    flower_journal = next(v for v in shared_dash["views"] if v["path"] == "flower_tent-journal")
    veg_lb = next(
        c for s in veg_journal["sections"] for c in s["cards"] if c.get("type") == "logbook"
    )
    flower_lb = next(
        c for s in flower_journal["sections"] for c in s["cards"] if c.get("type") == "logbook"
    )
    assert set(shared_status_eids) <= set(veg_lb["entities"])
    assert set(shared_status_eids) <= set(flower_lb["entities"])


async def test_irrigation_zone_subentry_validation_create_and_reconfigure(
    hass: HomeAssistant,
) -> None:
    """Verify validation, creation, flat storage, and reconfiguration of Irrigation Zones."""
    tent = await create_growbox_entry(hass, "Irrigation Modular Tent")

    # Irrigation Zone: test safety-cap & moisture-sensor validation, then create & reconfigure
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


async def test_phase_recipe_and_curing_container_subentries(hass: HomeAssistant) -> None:
    """Verify validation, creation, and reconfiguration of Phase Recipes and Curing Jars."""
    tent = await create_growbox_entry(hass, "Full Modular Tent")

    # 1) Custom Phase Recipe: test min > max validation, create, and reconfigure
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


async def _create_autoflower_tent(hass: HomeAssistant) -> config_entries.ConfigEntry[object]:
    """Create an autoflower growbox entry via the 3-step ConfigFlow."""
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
    return hass.config_entries.async_entries(DOMAIN)[-1]


async def test_options_flow_autoflower_door_debounce_and_camera_guard(
    hass: HomeAssistant,
) -> None:
    """Verify autoflower tuning hours, tent door debounce delay, and camera snapshot guard."""
    from custom_components.kraut_control.const import (
        CONF_CAMERA_SNAPSHOTS_PER_DAY,
        CONF_TENT_DOOR_OPEN_DELAY_SECONDS,
    )

    af_entry = await _create_autoflower_tent(hass)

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


async def test_subentry_duplicate_name_guards_and_dynamic_defaults(
    hass: HomeAssistant,
) -> None:
    """Verify subentry duplicate name errors (user + reconfigure) and dynamic Zone/Jar defaults."""
    af_entry = await _create_autoflower_tent(hass)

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

    # Phase recipe & curing container duplicate checks (cross-type name reuse stays allowed)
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


async def test_reconfigure_phase_revert_and_flower_day_clamping(
    hass: HomeAssistant,
) -> None:
    """Verify reconfigure phase revert refreshes coordinator and flower-day bounds clamp safely."""
    from datetime import UTC, datetime, timedelta

    from custom_components.kraut_control.engine import GrowthPhase
    from custom_components.kraut_control.persistence import StoredGrowboxState
    from custom_components.kraut_control.runs.lifecycle import (
        apply_phase_change,
        apply_set_phase_day,
    )

    af_entry = await _create_autoflower_tent(hass)

    # Reconfigure reverting phase back to original entry.data refreshes live coordinator
    coord = cast(KrautControlConfigEntry, af_entry).runtime_data.coordinator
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

    # Flower-day bounce out of flower and back must not double-count +1 day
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

    from custom_components.kraut_control.const import (
        CONF_LUNG_ROOM_QUIET_HOURS_ENABLED,
        CONF_LUNG_ROOM_QUIET_HOURS_END,
        CONF_LUNG_ROOM_QUIET_HOURS_START,
        CONF_LUNG_ROOM_QUIET_MAX_VENTILATION_PCT,
        CONF_LUNG_ROOM_QUIET_PAUSE_APPLIANCES,
        SECTION_LUNG_ROOM_QUIET_HOURS,
    )

    entry = make_growbox_entry(name="Bedroom Tent")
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
    from custom_components.kraut_control.flows import (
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

    # 2) Irrigation Zone: defaults collapse all 3 sections; custom settings expand them
    from custom_components.kraut_control.const import (
        CONF_CUSTOM_VWC_HIGH_PCT,
        CONF_CUSTOM_VWC_LOW_PCT,
        SECTION_IRRIGATION_CUSTOM_VWC,
    )

    irr_default = {k.schema: v for k, v in build_irrigation_zone_schema({}).schema.items()}
    assert list(irr_default) == [
        CONF_ZONE_NAME,
        CONF_IRRIGATION_ACTUATOR,
        CONF_SUBSTRATE_TYPE,
        CONF_IRRIGATION_MODE,
        CONF_SOIL_MOISTURE_SENSOR,
        SECTION_IRRIGATION_SCHEDULE,
        SECTION_IRRIGATION_CUSTOM_VWC,
        SECTION_IRRIGATION_SENSORS,
    ]
    assert irr_default[SECTION_IRRIGATION_SCHEDULE].options["collapsed"] is True
    assert irr_default[SECTION_IRRIGATION_CUSTOM_VWC].options["collapsed"] is True
    assert irr_default[SECTION_IRRIGATION_SENSORS].options["collapsed"] is True

    irr_custom = {
        k.schema: v
        for k, v in build_irrigation_zone_schema(
            {
                CONF_PULSE_SECONDS: 25,
                CONF_CUSTOM_VWC_LOW_PCT: 30.0,
                CONF_CUSTOM_VWC_HIGH_PCT: 50.0,
                CONF_EC_SENSOR: "sensor.ec",
            }
        ).schema.items()
    }
    assert irr_custom[SECTION_IRRIGATION_SCHEDULE].options["collapsed"] is False
    assert irr_custom[SECTION_IRRIGATION_CUSTOM_VWC].options["collapsed"] is False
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


async def test_lung_room_collision_vent_range_and_standby_cleanup(
    hass: HomeAssistant,
) -> None:
    """Verify Lung Room validation, duplicate name collisions, and standby preset cleanup."""
    from custom_components.kraut_control.const import (
        CONF_ODOR_NEGATIVE_PRESSURE_ENABLED,
        CONF_ROOM_EXTRACT_FAN,
        CONF_SHADING_COVERS,
    )
    from custom_components.kraut_control.lung_room import LungRoomDomainCoordinator

    tent_a = await create_growbox_entry(hass, "Room Tent A")
    tent_b = await create_growbox_entry(hass, "Room Tent B")

    # 1) Create Lung Room "Basement" on Tent A with apply_baseline_preset
    hass.states.async_set(
        "select.kwl_mode",
        "low",
        {"options": ["low", "medium", "high"]},
    )
    lr_a = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    # Test distinct ventilation range error & identical supply/extract fan rejection
    vent_err = await hass.config_entries.subentries.async_configure(
        str(lr_a["flow_id"]),
        {
            CONF_ROOM_NAME: "Basement",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MIN_ROOM_TEMP_C: 18.0,
                CONF_MAX_ROOM_TEMP_C: 24.0,
                CONF_MIN_ROOM_VENTILATION_PCT: 70.0,
                CONF_MAX_ROOM_VENTILATION_PCT: 40.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    assert vent_err.get("errors") == {"base": "invalid_ventilation_range"}

    same_fan_err = await hass.config_entries.subentries.async_configure(
        str(lr_a["flow_id"]),
        {
            CONF_ROOM_NAME: "Basement",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "fan.kwl_same",
                CONF_ROOM_EXTRACT_FAN: "fan.kwl_same",
                CONF_ODOR_NEGATIVE_PRESSURE_ENABLED: True,
            },
        },
    )
    assert same_fan_err.get("errors") == {"base": "extract_fan_required"}

    sb_a = await hass.config_entries.subentries.async_configure(
        str(lr_a["flow_id"]),
        {
            CONF_ROOM_NAME: "Basement",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "select.kwl_mode",
                CONF_ODOR_NEGATIVE_PRESSURE_ENABLED: False,
            },
            SECTION_LUNG_ROOM_APPLIANCES: {
                CONF_SHADING_COVERS: ["cover.east"],
            },
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_STANDBY_RELEASE_POLICY: "apply_baseline_preset",
            },
        },
    )
    assert sb_a.get("step_id") == "standby_baseline"
    # Blank custom standby preset is rejected
    blank_preset = await hass.config_entries.subentries.async_configure(
        str(lr_a["flow_id"]),
        {CONF_STANDBY_BASELINE_PRESET: "   "},
    )
    assert blank_preset.get("errors") == {CONF_STANDBY_BASELINE_PRESET: "invalid_preset"}
    await hass.config_entries.subentries.async_configure(
        str(lr_a["flow_id"]),
        {CONF_STANDBY_BASELINE_PRESET: "medium"},
    )
    await hass.async_block_till_done()
    sub_a = next(iter(tent_a.subentries.values()))
    assert sub_a.data[CONF_STANDBY_BASELINE_PRESET] == "medium"

    # 2) Tent B chooses "new room" -> colliding name "Basement" is rejected
    lr_b = await hass.config_entries.subentries.async_init(
        (tent_b.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    lr_b_det = await hass.config_entries.subentries.async_configure(
        str(lr_b["flow_id"]),
        {CONF_SHARED_LUNG_ROOM_SOURCE: SHARED_LUNG_ROOM_NEW},
    )
    assert lr_b_det.get("step_id") == "details"
    dup_room = await hass.config_entries.subentries.async_configure(
        str(lr_b["flow_id"]),
        {
            CONF_ROOM_NAME: "Basement",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt2"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh2"],
        },
    )
    assert dup_room.get("errors") == {CONF_ROOM_NAME: "name_already_exists"}

    await hass.config_entries.subentries.async_configure(
        str(lr_b["flow_id"]),
        {
            CONF_ROOM_NAME: "Office",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt2"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh2"],
        },
    )
    await hass.async_block_till_done()
    sub_b = next(iter(tent_b.subentries.values()))

    # 3) Tent B reconfigure cannot rename "Office" into existing "Basement"
    rec_b = await hass.config_entries.subentries.async_init(
        (tent_b.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_RECONFIGURE, "subentry_id": sub_b.subentry_id},
    )
    rec_b_dup = await hass.config_entries.subentries.async_configure(
        str(rec_b["flow_id"]),
        {
            CONF_ROOM_NAME: "Basement",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt2"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh2"],
        },
    )
    assert rec_b_dup.get("errors") == {CONF_ROOM_NAME: "name_already_exists"}

    # 4) Tent A reconfigure: clearing shading_covers stays cleared on validation error,
    #    and switching to release_only strips stale standby_baseline_preset
    rec_a = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_RECONFIGURE, "subentry_id": sub_a.subentry_id},
    )
    rec_a_err = await hass.config_entries.subentries.async_configure(
        str(rec_a["flow_id"]),
        {
            CONF_ROOM_NAME: "Basement",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
            SECTION_LUNG_ROOM_APPLIANCES: {},
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MIN_ROOM_TEMP_C: 25.0,
                CONF_MAX_ROOM_TEMP_C: 20.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    assert rec_a_err.get("errors") == {"base": "invalid_range"}
    err_schema = rec_a_err.get("data_schema")
    assert err_schema is not None
    app_sec = {k.schema: v for k, v in err_schema.schema.items()}[SECTION_LUNG_ROOM_APPLIANCES]
    app_markers = {k.schema: k for k in app_sec.schema.schema}
    assert app_markers[CONF_SHADING_COVERS].description is None

    rec_a_ok = await hass.config_entries.subentries.async_configure(
        str(rec_a["flow_id"]),
        {
            CONF_ROOM_NAME: "Basement",
            CONF_ROOM_TEMP_SENSORS: ["sensor.rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.rh"],
            SECTION_LUNG_ROOM_VENTILATION: {
                CONF_ROOM_VENTILATION_ENTITY: "select.kwl_mode",
            },
            SECTION_LUNG_ROOM_APPLIANCES: {},
            SECTION_LUNG_ROOM_LIMITS: {
                CONF_MIN_ROOM_TEMP_C: 18.0,
                CONF_MAX_ROOM_TEMP_C: 24.0,
                CONF_STANDBY_RELEASE_POLICY: "release_only",
            },
        },
    )
    assert rec_a_ok.get("reason") == "reconfigure_successful"
    await hass.async_block_till_done()
    assert CONF_STANDBY_BASELINE_PRESET not in sub_a.data
    assert CONF_STANDBY_BASELINE_FAN_PCT not in sub_a.data
    # Verify _RoomConfigSignature neutralizes stale standby preset for release_only too
    from types import MappingProxyType

    arbiter = LungRoomDomainCoordinator.async_get(hass)
    legacy_sub = config_entries.ConfigSubentry(
        subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
        title="Basement",
        unique_id="lung_room:basement",
        data=MappingProxyType(
            {
                CONF_ROOM_NAME: "Basement",
                CONF_ROOM_VENTILATION_ENTITY: "select.kwl_mode",
                CONF_STANDBY_RELEASE_POLICY: "release_only",
                CONF_STANDBY_BASELINE_PRESET: "stale_eco",
            }
        ),
    )
    sig_legacy, *_ = arbiter._parse_room_config_signature("basement", legacy_sub)
    sig_clean, *_ = arbiter._parse_room_config_signature("basement", sub_a)
    assert sig_legacy == sig_clean


async def test_irrigation_curing_reconfigure_errors_and_schema_resilience(
    hass: HomeAssistant,
) -> None:
    """Verify Irrigation/Curing validation errors and subentry schema None/corrupt resilience."""
    from custom_components.kraut_control.flows import (
        build_curing_container_schema,
        build_irrigation_zone_schema,
        build_lung_room_schema,
        build_lung_room_standby_schema,
        build_phase_recipe_schema,
    )
    from custom_components.kraut_control.flows.subentry import (
        CuringContainerSubentryFlow,
        _validate_irrigation_zone,
    )

    tent_a = await create_growbox_entry(hass, "Schema Tent A")

    # 1) Irrigation reconfigure keeps cleared moisture sensor on error & rejects empty actuator

    assert _validate_irrigation_zone(
        {
            CONF_ZONE_NAME: "Zone Empty",
            CONF_IRRIGATION_ACTUATOR: "",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
            CONF_PULSE_SECONDS: 15,
            CONF_MAX_PULSE_WATCHDOG_SECONDS: 45,
            CONF_DAILY_MAX_SECONDS: 180,
        }
    ) == {CONF_IRRIGATION_ACTUATOR: "actuator_required"}

    irr_i = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    await hass.config_entries.subentries.async_configure(
        str(irr_i["flow_id"]),
        {
            CONF_ZONE_NAME: "Zone Clear",
            CONF_IRRIGATION_ACTUATOR: "switch.pump_clear",
            CONF_SUBSTRATE_TYPE: "coco_rockwool",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
            CONF_SOIL_MOISTURE_SENSOR: "sensor.vwc_1",
        },
    )
    await hass.async_block_till_done()
    irr_sub = next(
        s for s in tent_a.subentries.values() if s.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE
    )
    irr_rec = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_RECONFIGURE, "subentry_id": irr_sub.subentry_id},
    )
    irr_rec_err = await hass.config_entries.subentries.async_configure(
        str(irr_rec["flow_id"]),
        {
            CONF_ZONE_NAME: "Zone Clear",
            CONF_IRRIGATION_ACTUATOR: "switch.pump_clear",
            CONF_SUBSTRATE_TYPE: "coco_rockwool",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
        },
    )
    assert irr_rec_err.get("errors") == {CONF_SOIL_MOISTURE_SENSOR: "moisture_sensor_required"}
    irr_err_schema = irr_rec_err.get("data_schema")
    assert irr_err_schema is not None
    irr_markers = {k.schema: k for k in irr_err_schema.schema}
    assert irr_markers[CONF_SOIL_MOISTURE_SENSOR].description is None

    # 2) Curing container rejects empty humidity sensor (defensive handler validation)
    jar_flow = CuringContainerSubentryFlow()
    jar_flow.hass = hass
    jar_flow.handler = (tent_a.entry_id, SUBENTRY_TYPE_CURING_CONTAINER)
    jar_err = await jar_flow.async_step_user(
        {
            CONF_CONTAINER_NAME: "Jar Empty",
            CONF_CONTAINER_HUMIDITY_SENSOR: "   ",
            CONF_BURP_ALERT_RH_PCT: 64.0,
        }
    )
    assert jar_err.get("errors") == {CONF_CONTAINER_HUMIDITY_SENSOR: "sensor_required"}

    # 7) Subentry schemas survive None / corrupt attributes without crashing
    hass.states.async_set("fan.none_features", "on", {"supported_features": None})
    assert (
        build_lung_room_standby_schema(
            hass,
            {
                CONF_ROOM_VENTILATION_ENTITY: "fan.none_features",
                CONF_STANDBY_BASELINE_FAN_PCT: None,
            },
        )
        is not None
    )
    assert (
        build_lung_room_schema({CONF_MAX_ROOM_RH_PCT: None, CONF_MIN_ROOM_TEMP_C: "bad"})
        is not None
    )
    assert (
        build_irrigation_zone_schema({CONF_IRRIGATION_ACTUATOR: "", CONF_PULSE_SECONDS: None})
        is not None
    )
    assert (
        build_phase_recipe_schema({CONF_DAY_TEMP_LOW_C: None, CONF_PHOTOPERIOD_HOURS_ON: "bad"})
        is not None
    )
    assert (
        build_curing_container_schema(
            {CONF_CONTAINER_HUMIDITY_SENSOR: "", CONF_BURP_ALERT_RH_PCT: None}
        )
        is not None
    )


async def test_irrigation_duplicate_actuator_guard_and_custom_vwc_band(
    hass: HomeAssistant,
) -> None:
    """Verify duplicate-actuator guard & per-zone custom VWC band flow."""
    from custom_components.kraut_control.const import (
        CONF_CUSTOM_VWC_HIGH_PCT,
        CONF_CUSTOM_VWC_LOW_PCT,
        SECTION_IRRIGATION_CUSTOM_VWC,
    )
    from custom_components.kraut_control.flows.subentry import (
        _has_duplicate_irrigation_actuator,
        _validate_irrigation_zone,
    )

    tent_a = await create_growbox_entry(hass, "Multi-Plant Tent A")
    tent_b = await create_growbox_entry(hass, "Multi-Plant Tent B")

    assert (
        _has_duplicate_irrigation_actuator(hass, "   ", exclude_entry_id=tent_a.entry_id) is False
    )

    # Pure validator checks for custom VWC bounds
    base_payload = {
        CONF_ZONE_NAME: "Pot 1",
        CONF_IRRIGATION_ACTUATOR: "switch.mp_pump_1",
        CONF_SUBSTRATE_TYPE: "coco_rockwool",
        CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
        CONF_PULSE_SECONDS: 15,
        CONF_MAX_PULSE_WATCHDOG_SECONDS: 45,
        CONF_DAILY_MAX_SECONDS: 180,
    }
    assert _validate_irrigation_zone({**base_payload, CONF_CUSTOM_VWC_LOW_PCT: 30.0}) == {
        "base": "custom_vwc_pair_required"
    }
    assert _validate_irrigation_zone({**base_payload, CONF_CUSTOM_VWC_HIGH_PCT: 50.0}) == {
        "base": "custom_vwc_pair_required"
    }
    assert _validate_irrigation_zone(
        {**base_payload, CONF_CUSTOM_VWC_LOW_PCT: 45.0, CONF_CUSTOM_VWC_HIGH_PCT: 47.0}
    ) == {"base": "invalid_custom_vwc_range"}
    assert _validate_irrigation_zone(
        {**base_payload, CONF_CUSTOM_VWC_LOW_PCT: 3.0, CONF_CUSTOM_VWC_HIGH_PCT: 50.0}
    ) == {"base": "invalid_custom_vwc_range"}
    assert _validate_irrigation_zone(
        {**base_payload, CONF_CUSTOM_VWC_LOW_PCT: "bad", CONF_CUSTOM_VWC_HIGH_PCT: 50.0}
    ) == {"base": "invalid_custom_vwc_range"}
    assert (
        _validate_irrigation_zone(
            {**base_payload, CONF_CUSTOM_VWC_LOW_PCT: 28.0, CONF_CUSTOM_VWC_HIGH_PCT: 44.0}
        )
        == {}
    )

    # 1) Create Zone 1 with custom VWC band via flow (after rejecting incomplete/narrow bounds)
    z1_init = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    z1_pair_err = await hass.config_entries.subentries.async_configure(
        str(z1_init["flow_id"]),
        {
            CONF_ZONE_NAME: "Pot 1",
            CONF_IRRIGATION_ACTUATOR: "switch.mp_pump_1",
            CONF_SUBSTRATE_TYPE: "coco_rockwool",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
            CONF_SOIL_MOISTURE_SENSOR: "sensor.mp_vwc_1",
            SECTION_IRRIGATION_CUSTOM_VWC: {CONF_CUSTOM_VWC_LOW_PCT: 28.0},
        },
    )
    assert z1_pair_err.get("errors") == {"base": "custom_vwc_pair_required"}

    z1_ok = await hass.config_entries.subentries.async_configure(
        str(z1_init["flow_id"]),
        {
            CONF_ZONE_NAME: "Pot 1",
            CONF_IRRIGATION_ACTUATOR: "switch.mp_pump_1",
            CONF_SUBSTRATE_TYPE: "coco_rockwool",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
            CONF_SOIL_MOISTURE_SENSOR: "sensor.mp_vwc_1",
            SECTION_IRRIGATION_CUSTOM_VWC: {
                CONF_CUSTOM_VWC_LOW_PCT: 28.0,
                CONF_CUSTOM_VWC_HIGH_PCT: 44.0,
            },
        },
    )
    assert z1_ok.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    z1 = next(
        s for s in tent_a.subentries.values() if s.subentry_type == SUBENTRY_TYPE_IRRIGATION_ZONE
    )
    assert SECTION_IRRIGATION_CUSTOM_VWC not in z1.data
    assert z1.data[CONF_CUSTOM_VWC_LOW_PCT] == 28.0
    assert z1.data[CONF_CUSTOM_VWC_HIGH_PCT] == 44.0

    # 2) Same-growbox duplicate actuator is rejected (case-insensitive)
    z2_init = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    z2_dup = await hass.config_entries.subentries.async_configure(
        str(z2_init["flow_id"]),
        {
            CONF_ZONE_NAME: "Pot 2",
            CONF_IRRIGATION_ACTUATOR: "SWITCH.MP_PUMP_1",
            CONF_SUBSTRATE_TYPE: "standard_soil",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
        },
    )
    assert z2_dup.get("errors") == {CONF_IRRIGATION_ACTUATOR: "actuator_already_assigned"}

    # Distinct actuator succeeds on Tent A
    z2_ok = await hass.config_entries.subentries.async_configure(
        str(z2_init["flow_id"]),
        {
            CONF_ZONE_NAME: "Pot 2",
            CONF_IRRIGATION_ACTUATOR: "switch.mp_pump_2",
            CONF_SUBSTRATE_TYPE: "standard_soil",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
        },
    )
    assert z2_ok.get("type") is FlowResultType.CREATE_ENTRY
    await hass.async_block_till_done()
    z2 = next(s for s in tent_a.subentries.values() if s.title == "Pot 2")

    # 3) Cross-growbox duplicate actuator is also rejected
    tb_init = await hass.config_entries.subentries.async_init(
        (tent_b.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_USER},
    )
    tb_dup = await hass.config_entries.subentries.async_configure(
        str(tb_init["flow_id"]),
        {
            CONF_ZONE_NAME: "Tent B Pot",
            CONF_IRRIGATION_ACTUATOR: "switch.mp_pump_1",
            CONF_SUBSTRATE_TYPE: "standard_soil",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
        },
    )
    assert tb_dup.get("errors") == {CONF_IRRIGATION_ACTUATOR: "actuator_already_assigned"}

    # 4) Reconfigure Zone 2 trying to steal Zone 1's actuator -> rejected
    z2_rec = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_RECONFIGURE, "subentry_id": z2.subentry_id},
    )
    z2_steal = await hass.config_entries.subentries.async_configure(
        str(z2_rec["flow_id"]),
        {
            CONF_ZONE_NAME: "Pot 2",
            CONF_IRRIGATION_ACTUATOR: "switch.mp_pump_1",
            CONF_SUBSTRATE_TYPE: "standard_soil",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_INTERVAL,
        },
    )
    assert z2_steal.get("errors") == {CONF_IRRIGATION_ACTUATOR: "actuator_already_assigned"}

    # 5) Reconfigure Zone 1 keeping its own actuator and clearing custom VWC band -> succeeds
    z1_rec = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_IRRIGATION_ZONE),
        context={"source": config_entries.SOURCE_RECONFIGURE, "subentry_id": z1.subentry_id},
    )
    z1_rec_schema = z1_rec.get("data_schema")
    assert z1_rec_schema is not None
    z1_rec_sections = {k.schema: v for k, v in z1_rec_schema.schema.items()}
    assert z1_rec_sections[SECTION_IRRIGATION_CUSTOM_VWC].options["collapsed"] is False

    z1_rec_ok = await hass.config_entries.subentries.async_configure(
        str(z1_rec["flow_id"]),
        {
            CONF_ZONE_NAME: "Pot 1",
            CONF_IRRIGATION_ACTUATOR: "switch.mp_pump_1",
            CONF_SUBSTRATE_TYPE: "coco_rockwool",
            CONF_IRRIGATION_MODE: IRRIGATION_MODE_MOISTURE_AUTOPILOT,
            CONF_SOIL_MOISTURE_SENSOR: "sensor.mp_vwc_1",
            SECTION_IRRIGATION_CUSTOM_VWC: {},
        },
    )
    assert z1_rec_ok.get("reason") == "reconfigure_successful"
    assert CONF_CUSTOM_VWC_LOW_PCT not in z1.data
    assert CONF_CUSTOM_VWC_HIGH_PCT not in z1.data


async def test_lung_room_key_normalization_syncs_unknown_room_and_avoids_punctuation_collision(
    hass: HomeAssistant,
) -> None:
    """Verify Lung-Room reconfigure sibling sync and name-conflict checks use lung_room_key."""
    from types import MappingProxyType

    for eid, val in (
        ("sensor.lrk_t1", "23.0"),
        ("sensor.lrk_h1", "55.0"),
        ("sensor.lrk_t2", "23.0"),
        ("sensor.lrk_h2", "55.0"),
        ("sensor.lrk_rt", "21.0"),
        ("sensor.lrk_rh", "48.0"),
    ):
        hass.states.async_set(eid, val)

    # 1. Two tents sharing a Lung Room literally named "Unknown" stay linked on reconfigure.
    room_data = {
        CONF_ROOM_NAME: "Unknown",
        CONF_ROOM_TEMP_SENSORS: ["sensor.lrk_rt"],
        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lrk_rh"],
        CONF_MAX_ROOM_RH_PCT: 62.0,
    }
    tent_a = make_growbox_entry(
        name="LRK Tent A",
        temp_sensors=("sensor.lrk_t1",),
        humidity_sensors=("sensor.lrk_h1",),
        subentries_data=[
            {
                "subentry_id": "sub_lr_a",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Unknown",
                "unique_id": "lung_room:growbox",
                "data": MappingProxyType(room_data),
            }
        ],
    )
    tent_b = make_growbox_entry(
        name="LRK Tent B",
        temp_sensors=("sensor.lrk_t2",),
        humidity_sensors=("sensor.lrk_h2",),
        subentries_data=[
            {
                "subentry_id": "sub_lr_b",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Unknown",
                "unique_id": "lung_room:growbox",
                "data": MappingProxyType(room_data),
            }
        ],
    )
    tent_a.add_to_hass(hass)
    tent_b.add_to_hass(hass)

    rec_init = await hass.config_entries.subentries.async_init(
        (tent_a.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_RECONFIGURE, "subentry_id": "sub_lr_a"},
    )
    rec_done = await hass.config_entries.subentries.async_configure(
        str(rec_init["flow_id"]),
        {
            CONF_ROOM_NAME: "Basement",
            CONF_ROOM_TEMP_SENSORS: ["sensor.lrk_rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lrk_rh"],
            SECTION_LUNG_ROOM_LIMITS: {CONF_MAX_ROOM_RH_PCT: 58.0},
        },
    )
    assert rec_done.get("reason") == "reconfigure_successful"
    sib_sub = tent_b.subentries["sub_lr_b"]
    assert sib_sub.title == "Basement"
    assert sib_sub.data[CONF_MAX_ROOM_RH_PCT] == 58.0

    # 2. Punctuation-only Lung Room names do not falsely collide on a shared fallback key.
    tent_c = make_growbox_entry(
        name="LRK Tent C",
        temp_sensors=("sensor.lrk_t1",),
        humidity_sensors=("sensor.lrk_h1",),
        subentries_data=[
            {
                "subentry_id": "sub_lr_c",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "!!!",
                "unique_id": "lung_room:growbox",
                "data": MappingProxyType(
                    {
                        CONF_ROOM_NAME: "!!!",
                        CONF_ROOM_TEMP_SENSORS: ["sensor.lrk_rt"],
                        CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lrk_rh"],
                    }
                ),
            }
        ],
    )
    tent_d = make_growbox_entry(
        name="LRK Tent D",
        temp_sensors=("sensor.lrk_t2",),
        humidity_sensors=("sensor.lrk_h2",),
    )
    tent_c.add_to_hass(hass)
    tent_d.add_to_hass(hass)

    d_init = await hass.config_entries.subentries.async_init(
        (tent_d.entry_id, SUBENTRY_TYPE_LUNG_ROOM),
        context={"source": config_entries.SOURCE_USER},
    )
    d_details = await hass.config_entries.subentries.async_configure(
        str(d_init["flow_id"]),
        {CONF_SHARED_LUNG_ROOM_SOURCE: SHARED_LUNG_ROOM_NEW},
    )
    d_created = await hass.config_entries.subentries.async_configure(
        str(d_details["flow_id"]),
        {
            CONF_ROOM_NAME: "???",
            CONF_ROOM_TEMP_SENSORS: ["sensor.lrk_rt"],
            CONF_ROOM_HUMIDITY_SENSORS: ["sensor.lrk_rh"],
        },
    )
    assert d_created.get("type") is FlowResultType.CREATE_ENTRY
