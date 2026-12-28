"""Parity tests for ``custom_components/kraut_control/frontend/schemas/guide.py``."""

from __future__ import annotations

import typing
from typing import Any

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er

from custom_components.kraut_control.const import (
    CARBON_FILTER_WEAR_RECOMMENDED_HOURS,
    CONF_CARBON_FILTER_INSTALLED,
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_EC_SENSOR,
    CONF_IRRIGATION_ACTUATOR,
    CONF_IRRIGATION_MODE,
    CONF_LEAK_SENSOR,
    CONF_PH_SENSOR,
    CONF_PPFD_SENSOR,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_SUBSTRATE_TYPE,
    CONF_WATER_TEMP_SENSOR,
    CONF_ZONE_NAME,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.frontend import (
    build_field_guide_payload,
    build_phase_tip_response,
)
from custom_components.kraut_control.frontend.schemas import (
    FieldGuideConfig,
    PhaseTipPayload,
    StatusAlertConfigPayload,
    TentZoneEntityRef,
)
from tools.generate_ws_types import generate_ts_source

from ._helpers import assert_matches_typeddict, make_growbox_entry


async def test_phase_tip_status_alerts_with_enabled_akf_match_schema(hass: HomeAssistant) -> None:
    """Enabled carbon-filter wear sensor emits ``error_above`` matching ``StatusAlertConfigPayload``."""
    hass.states.async_set("sensor.sg_t", "24.0")
    hass.states.async_set("sensor.sg_h", "50.0")
    hass.states.async_set("fan.sg_exh", "on", {"percentage": 40})
    hass.states.async_set("binary_sensor.sg_leak", "off")
    hass.states.async_set("sensor.sg_rt", "20.5")
    hass.states.async_set("sensor.sg_rh", "48.0")
    hass.states.async_set("sensor.sg_vwc", "52.0")
    hass.states.async_set("sensor.sg_ec", "1.5")
    hass.states.async_set("sensor.sg_ph", "6.0")
    hass.states.async_set("sensor.sg_wt", "19.5")
    hass.states.async_set("switch.sg_pump", "off")
    hass.states.async_set("sensor.sg_jar_rh", "61.0")
    hass.states.async_set("sensor.sg_ppfd", "720")

    entry = make_growbox_entry(
        name="Schema Guide Tent",
        temp_sensors=("sensor.sg_t",),
        humidity_sensors=("sensor.sg_h",),
        exhaust_fan="fan.sg_exh",
        extra_data={CONF_CARBON_FILTER_INSTALLED: True},
        options={
            CONF_LEAK_SENSOR: "binary_sensor.sg_leak",
            CONF_PPFD_SENSOR: "sensor.sg_ppfd",
        },
        subentries_data=[
            {
                "subentry_id": "01KRAUTSCHEMALUNG001",
                "subentry_type": SUBENTRY_TYPE_LUNG_ROOM,
                "title": "Schema Room",
                "unique_id": "schema_guide_room_1",
                "data": {
                    CONF_ROOM_NAME: "Schema Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.sg_rt"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.sg_rh"],
                },
            },
            {
                "subentry_id": "01KRAUTSCHEMAIRR0001",
                "subentry_type": SUBENTRY_TYPE_IRRIGATION_ZONE,
                "title": "Coco Zone",
                "unique_id": "schema_guide_irr_1",
                "data": {
                    CONF_ZONE_NAME: "Coco Zone",
                    CONF_SUBSTRATE_TYPE: "coco_rockwool",
                    CONF_IRRIGATION_MODE: "moisture_autopilot",
                    CONF_IRRIGATION_ACTUATOR: "switch.sg_pump",
                    CONF_SOIL_MOISTURE_SENSOR: "sensor.sg_vwc",
                    CONF_EC_SENSOR: "sensor.sg_ec",
                    CONF_PH_SENSOR: "sensor.sg_ph",
                    CONF_WATER_TEMP_SENSOR: "sensor.sg_wt",
                },
            },
            {
                "subentry_id": "01KRAUTSCHEMAJAR0001",
                "subentry_type": SUBENTRY_TYPE_CURING_CONTAINER,
                "title": "Jar Alpha",
                "unique_id": "schema_guide_jar_1",
                "data": {
                    CONF_CONTAINER_NAME: "Jar Alpha",
                    CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.sg_jar_rh",
                },
            },
        ],
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    # Enable carbon_filter_wear_hours so _build_status_alert_configs emits above + error_above.
    ent_reg = er.async_get(hass)
    akf_ent = next(
        item
        for item in er.async_entries_for_config_entry(ent_reg, entry.entry_id)
        if item.unique_id.endswith("_carbon_filter_wear_hours")
    )
    ent_reg.async_update_entity(akf_ent.entity_id, disabled_by=None)

    tip = build_phase_tip_response(hass, growbox="Schema Guide Tent", language="en")
    visited: set[type[Any]] = set()
    assert_matches_typeddict(tip, PhaseTipPayload, label="phase_tip.enabled_akf", visited=visited)
    assert StatusAlertConfigPayload in visited

    alerts = tip.get("status_alerts", [])
    akf_alert = next(a for a in alerts if a.get("kind") == "carbon_filter_replace")
    assert akf_alert["above"] == pytest.approx(CARBON_FILTER_WEAR_RECOMMENDED_HOURS * 0.95)
    assert akf_alert["error_above"] == pytest.approx(CARBON_FILTER_WEAR_RECOMMENDED_HOURS)
    assert any(a.get("kind") == "leak_sensor_unavailable" and "active_state" in a for a in alerts)

    guide = build_field_guide_payload(hass, growbox="Schema Guide Tent", language="en")
    assert_matches_typeddict(guide, FieldGuideConfig, label="field_guide.full", visited=visited)
    assert TentZoneEntityRef in visited
    zone_ref = guide["tent_contexts"][0]["entities"]["zones"][0]
    assert "label" not in zone_ref


def test_field_guide_empty_payload_and_schema_codegen_parity(hass: HomeAssistant) -> None:
    """Zero-growbox Field Guide config matches schema and AST codegen emits updated TS fields."""
    empty_guide = build_field_guide_payload(hass, language="en")
    assert_matches_typeddict(empty_guide, FieldGuideConfig, label="field_guide.empty")

    zone_hints = typing.get_type_hints(TentZoneEntityRef, include_extras=True)
    assert "label" not in zone_hints

    alert_hints = typing.get_type_hints(StatusAlertConfigPayload, include_extras=True)
    assert "error_above" in alert_hints

    ts_source = generate_ts_source()
    alert_block = ts_source.split("export interface StatusAlertConfigPayload {", 1)[1].split(
        "}", 1
    )[0]
    assert "above?: number;" in alert_block
    assert "error_above?: number;" in alert_block

    zone_block = ts_source.split("export interface TentZoneEntityRef {", 1)[1].split("}", 1)[0]
    assert "name: string;" in zone_block
    assert "label?:" not in zone_block
