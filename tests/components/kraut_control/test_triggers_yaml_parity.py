"""Schema, parity, and live HA target-lookup tests for triggers.yaml."""

from __future__ import annotations

import json
from datetime import timedelta
from pathlib import Path
from typing import Any

import probatio
from homeassistant.components.binary_sensor import (
    BinarySensorDeviceClass,
    BinarySensorEntityDescription,
)
from homeassistant.components.binary_sensor.const import DOMAIN as BINARY_SENSOR_DOMAIN
from homeassistant.components.websocket_api.automation import async_get_triggers_for_target
from homeassistant.config_entries import ConfigSubentryData
from homeassistant.const import CONF_SELECTOR, STATE_OFF
from homeassistant.core import HomeAssistant
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import selector
from homeassistant.helpers import trigger as trigger_helper
from homeassistant.helpers.entity import entity_sources
from homeassistant.helpers.trigger.descriptions import _TRIGGERS_DESCRIPTION_SCHEMA
from homeassistant.util.yaml import load_yaml_dict
from pytest_homeassistant.common import MockConfigEntry

from custom_components.kraut_control.automation import AUTOMATION_SPECS
from custom_components.kraut_control.binary_sensor import (
    CURING_BURP_DESCRIPTION,
    GROWBOX_BINARY_SENSOR_DESCRIPTIONS,
    IRRIGATION_LOCKOUT_DESCRIPTION,
    IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION,
    LUNG_ROOM_FIRE_SHUTDOWN_DESCRIPTION,
    LUNG_ROOM_MOLD_RISK_DESCRIPTION,
)
from custom_components.kraut_control.const import (
    CONF_CONTAINER_HUMIDITY_SENSOR,
    CONF_CONTAINER_NAME,
    CONF_IRRIGATION_ACTUATOR,
    CONF_ROOM_HUMIDITY_SENSORS,
    CONF_ROOM_NAME,
    CONF_ROOM_TEMP_SENSORS,
    CONF_SOIL_MOISTURE_SENSOR,
    CONF_ZONE_NAME,
    DOMAIN,
    SUBENTRY_TYPE_CURING_CONTAINER,
    SUBENTRY_TYPE_IRRIGATION_ZONE,
    SUBENTRY_TYPE_LUNG_ROOM,
)
from custom_components.kraut_control.identifiers import (
    entity_unique_id,
    growbox_device_identifier,
    subentry_device_identifier,
)
from custom_components.kraut_control.trigger import TRIGGERS

from ._helpers import make_growbox_entry

_COMPONENT_DIR = Path(__file__).resolve().parents[3] / "custom_components" / "kraut_control"
_TRIGGERS_YAML_PATH = _COMPONENT_DIR / "triggers.yaml"

# Mirrors Hassfest's strict triggers.yaml schema (script/hassfest/triggers.py).
_HASSFEST_FIELD_SCHEMA = probatio.Schema(
    {
        probatio.Optional("default"): object,
        probatio.Optional("example"): object,
        probatio.Optional("required"): bool,
        probatio.Optional(CONF_SELECTOR): selector.validate_selector,
    }
)
_HASSFEST_TRIGGER_SCHEMA = probatio.Schema(
    {
        probatio.Required("target"): selector.TargetSelector.CONFIG_SCHEMA,
        probatio.Required("fields"): probatio.Schema({str: _HASSFEST_FIELD_SCHEMA}),
    }
)
_HASSFEST_TRIGGERS_SCHEMA = probatio.Schema({cv.underscore_slug: _HASSFEST_TRIGGER_SCHEMA})


def _all_binary_sensor_descriptions() -> dict[str, BinarySensorEntityDescription]:
    """Return every growbox and subentry binary sensor description keyed by ``key``."""
    descriptions: tuple[BinarySensorEntityDescription, ...] = (
        *GROWBOX_BINARY_SENSOR_DESCRIPTIONS,
        LUNG_ROOM_MOLD_RISK_DESCRIPTION,
        LUNG_ROOM_FIRE_SHUTDOWN_DESCRIPTION,
        CURING_BURP_DESCRIPTION,
        IRRIGATION_LOCKOUT_DESCRIPTION,
        IRRIGATION_NUTRIENT_DRIFT_DESCRIPTION,
    )
    return {desc.key: desc for desc in descriptions}


def test_triggers_yaml_matches_specs_binary_sensors_strings_and_ha_schema() -> None:
    """Verify triggers.yaml conforms to HA/Hassfest schemas and mirrors all specs 1:1."""
    raw_yaml = load_yaml_dict(str(_TRIGGERS_YAML_PATH))
    parsed_ha: dict[str, Any] = _TRIGGERS_DESCRIPTION_SCHEMA(raw_yaml)
    parsed_hassfest: dict[str, Any] = _HASSFEST_TRIGGERS_SCHEMA(raw_yaml)
    assert parsed_ha == parsed_hassfest

    spec_keys = [spec.key for spec in AUTOMATION_SPECS]
    assert list(raw_yaml) == spec_keys == list(TRIGGERS)

    for rel_path in ("strings.json", "translations/en.json", "translations/de.json"):
        data: dict[str, Any] = json.loads((_COMPONENT_DIR / rel_path).read_text(encoding="utf-8"))
        assert list(data["triggers"]) == spec_keys

    descriptions_by_key = _all_binary_sensor_descriptions()

    for spec in AUTOMATION_SPECS:
        raw_entry: dict[str, Any] = raw_yaml[spec.key]
        raw_target: dict[str, Any] = raw_entry["target"]
        parsed_target: dict[str, Any] = parsed_ha[spec.key]["target"]

        # target.device is ignored by HA's get_triggers_for_target lookup and must stay absent.
        assert "device" not in raw_target
        assert "device" not in parsed_target

        entity_filters: list[dict[str, Any]] = parsed_target["entity"]
        assert len(entity_filters) == 1
        entity_filter = entity_filters[0]
        assert entity_filter["integration"] == DOMAIN
        assert entity_filter["domain"] == [BINARY_SENSOR_DOMAIN]

        if spec.problem_only:
            assert entity_filter["device_class"] == [BinarySensorDeviceClass.PROBLEM]
        else:
            assert "device_class" not in entity_filter

        suffixes = (
            (spec.unique_id_suffix,)
            if isinstance(spec.unique_id_suffix, str)
            else spec.unique_id_suffix
        )
        has_categorized_sensor = any(
            descriptions_by_key[s.removeprefix("_")].entity_category is not None for s in suffixes
        )
        if has_categorized_sensor:
            assert raw_target.get("primary_entities_only") is False
            assert parsed_target.get("primary_entities_only") is False
        else:
            assert "primary_entities_only" not in raw_target
            assert parsed_target.get("primary_entities_only", True) is True

        raw_fields: dict[str, Any] = raw_entry["fields"]
        assert raw_fields == {
            "behavior": {
                "required": True,
                "default": "each",
                "selector": {"automation_behavior": {"mode": "trigger"}},
            },
            "for": {
                "required": True,
                "default": "00:00:00",
                "selector": {"duration": None},
            },
        }


async def test_all_triggers_yaml_defaults_pass_ha_trigger_validation(hass: HomeAssistant) -> None:
    """Verify every trigger's YAML defaults validate against its runtime HA trigger schema."""
    raw_yaml = load_yaml_dict(str(_TRIGGERS_YAML_PATH))
    configs: list[dict[str, Any]] = [
        {
            "platform": f"{DOMAIN}.{trigger_key}",
            "target": {"device_id": "dummy_growbox_device"},
            "options": {
                field_key: field_spec["default"]
                for field_key, field_spec in trigger_spec["fields"].items()
            },
        }
        for trigger_key, trigger_spec in raw_yaml.items()
    ]

    validated = await trigger_helper.async_validate_trigger_config(hass, configs)
    assert len(validated) == len(AUTOMATION_SPECS)
    for item in validated:
        assert item["options"]["behavior"] == "each"
        assert item["options"]["for"] == timedelta(0)


async def test_triggers_yaml_live_descriptions_and_target_lookup_filtering(
    hass: HomeAssistant,
) -> None:
    """Verify HA loads triggers.yaml cleanly and filters get_triggers_for_target accurately."""
    hass.states.async_set("sensor.t1", "23.0")
    hass.states.async_set("sensor.h1", "55.0")
    hass.states.async_set("light.grow_led", STATE_OFF)
    hass.states.async_set("sensor.room_t", "21.0")
    hass.states.async_set("sensor.room_h", "50.0")
    hass.states.async_set("sensor.jar_rh", "62.0")
    hass.states.async_set("sensor.soil_vwc", "45.0")
    hass.states.async_set("switch.irr_pump", STATE_OFF)

    await trigger_helper.async_setup(hass)

    entry = make_growbox_entry(
        name="Trigger Lookup Tent",
        temp_sensors=("sensor.t1",),
        humidity_sensors=("sensor.h1",),
        grow_light="light.grow_led",
        operating_mode="advisor",
        subentries_data=(
            ConfigSubentryData(
                data={
                    CONF_ROOM_NAME: "Lookup Room",
                    CONF_ROOM_TEMP_SENSORS: ["sensor.room_t"],
                    CONF_ROOM_HUMIDITY_SENSORS: ["sensor.room_h"],
                },
                subentry_type=SUBENTRY_TYPE_LUNG_ROOM,
                title="Lookup Room",
                unique_id="lookup_room_uid",
            ),
            ConfigSubentryData(
                data={
                    CONF_CONTAINER_NAME: "Lookup Jar",
                    CONF_CONTAINER_HUMIDITY_SENSOR: "sensor.jar_rh",
                },
                subentry_type=SUBENTRY_TYPE_CURING_CONTAINER,
                title="Lookup Jar",
                unique_id="lookup_jar_uid",
            ),
            ConfigSubentryData(
                data={
                    CONF_ZONE_NAME: "Lookup Zone",
                    CONF_IRRIGATION_ACTUATOR: "switch.irr_pump",
                    CONF_SOIL_MOISTURE_SENSOR: "sensor.soil_vwc",
                },
                subentry_type=SUBENTRY_TYPE_IRRIGATION_ZONE,
                title="Lookup Zone",
                unique_id="lookup_zone_uid",
            ),
        ),
    )
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()

    descriptions = await trigger_helper.async_get_all_descriptions(hass)
    expected_full_keys = {f"{DOMAIN}.{spec.key}" for spec in AUTOMATION_SPECS}
    for full_key in expected_full_keys:
        assert descriptions.get(full_key) is not None

    dev_reg = dr.async_get(hass)
    ent_reg = er.async_get(hass)
    subs = {sub.subentry_type: sub.subentry_id for sub in entry.subentries.values()}

    growbox_dev = dev_reg.async_get_device_by_identifier(
        growbox_device_identifier(entry.entry_id), entry.entry_id
    )
    lung_dev = dev_reg.async_get_device_by_identifier(
        subentry_device_identifier(entry.entry_id, subs[SUBENTRY_TYPE_LUNG_ROOM]),
        entry.entry_id,
    )
    jar_dev = dev_reg.async_get_device_by_identifier(
        subentry_device_identifier(entry.entry_id, subs[SUBENTRY_TYPE_CURING_CONTAINER]),
        entry.entry_id,
    )
    irr_dev = dev_reg.async_get_device_by_identifier(
        subentry_device_identifier(entry.entry_id, subs[SUBENTRY_TYPE_IRRIGATION_ZONE]),
        entry.entry_id,
    )
    assert growbox_dev is not None
    assert lung_dev is not None
    assert jar_dev is not None
    assert irr_dev is not None

    # Register an unrelated third-party device with a primary problem binary sensor and light.
    foreign_entry = MockConfigEntry(domain="other_integration", entry_id="foreign_entry_1")
    foreign_entry.add_to_hass(hass)
    foreign_dev = dev_reg.async_get_or_create(
        config_entry_id=foreign_entry.entry_id,
        identifiers={("other_integration", "foreign_dev_1")},
        name="Foreign Sensor Device",
    )
    foreign_bin = ent_reg.async_get_or_create(
        BINARY_SENSOR_DOMAIN,
        "other_integration",
        "foreign_problem_uid",
        config_entry=foreign_entry,
        device_id=foreign_dev.id,
        original_device_class=BinarySensorDeviceClass.PROBLEM,
    )
    foreign_light = ent_reg.async_get_or_create(
        "light",
        "other_integration",
        "foreign_light_uid",
        config_entry=foreign_entry,
        device_id=foreign_dev.id,
    )
    hass.states.async_set(
        foreign_bin.entity_id,
        STATE_OFF,
        {"device_class": BinarySensorDeviceClass.PROBLEM},
    )
    hass.states.async_set(foreign_light.entity_id, STATE_OFF)
    # Populate entity_sources so websocket_api.automation evaluates target filters on foreign entities.
    sources = entity_sources(hass)
    sources[foreign_bin.entity_id] = {"domain": "other_integration"}
    sources[foreign_light.entity_id] = {"domain": "other_integration"}

    # Foreign devices and entities must never be polluted by KrautControl triggers.
    foreign_dev_triggers = await async_get_triggers_for_target(
        hass, {"device_id": foreign_dev.id}, expand_group=True
    )
    assert expected_full_keys.isdisjoint(foreign_dev_triggers)

    foreign_entity_triggers = await async_get_triggers_for_target(
        hass, {"entity_id": foreign_bin.entity_id}, expand_group=True
    )
    assert expected_full_keys.isdisjoint(foreign_entity_triggers)

    # A non-binary KrautControl sensor must not match binary-sensor triggers.
    vpd_entity_id = ent_reg.async_get_entity_id(
        "sensor", DOMAIN, entity_unique_id(entry.entry_id, "leaf_vpd")
    )
    assert vpd_entity_id is not None
    vpd_triggers = await async_get_triggers_for_target(
        hass, {"entity_id": vpd_entity_id}, expand_group=True
    )
    assert expected_full_keys.isdisjoint(vpd_triggers)

    # Growbox device has DIAGNOSTIC binary sensors only: must return exactly the 8 growbox triggers.
    growbox_triggers = await async_get_triggers_for_target(
        hass, {"device_id": growbox_dev.id}, expand_group=True
    )
    assert (growbox_triggers & expected_full_keys) == {
        f"{DOMAIN}.condensation_risk",
        f"{DOMAIN}.dark_period_light_leak",
        f"{DOMAIN}.device_fault",
        f"{DOMAIN}.drying_equilibrium_ready",
        f"{DOMAIN}.device_at_capacity",
        f"{DOMAIN}.action_hint_active",
        f"{DOMAIN}.phase_plan_due",
        f"{DOMAIN}.harvest_slot_open",
    }

    # Non-problem KrautControl binary sensor must only match the problem_only=False triggers.
    drying_entity_id = ent_reg.async_get_entity_id(
        BINARY_SENSOR_DOMAIN, DOMAIN, entity_unique_id(entry.entry_id, "drying_equilibrium_ready")
    )
    assert drying_entity_id is not None
    drying_triggers = await async_get_triggers_for_target(
        hass, {"entity_id": drying_entity_id}, expand_group=True
    )
    assert (drying_triggers & expected_full_keys) == {
        f"{DOMAIN}.drying_equilibrium_ready",
        f"{DOMAIN}.action_hint_active",
        f"{DOMAIN}.phase_plan_due",
        f"{DOMAIN}.harvest_slot_open",
        f"{DOMAIN}.fire_shutdown",
    }

    # Subentry devices must surface their corresponding triggers.
    lung_triggers = await async_get_triggers_for_target(
        hass, {"device_id": lung_dev.id}, expand_group=True
    )
    assert f"{DOMAIN}.condensation_risk" in lung_triggers

    jar_triggers = await async_get_triggers_for_target(
        hass, {"device_id": jar_dev.id}, expand_group=True
    )
    assert f"{DOMAIN}.curing_burp_needed" in jar_triggers

    irr_triggers = await async_get_triggers_for_target(
        hass, {"device_id": irr_dev.id}, expand_group=True
    )
    assert f"{DOMAIN}.irrigation_lockout" in irr_triggers
